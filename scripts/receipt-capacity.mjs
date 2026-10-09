import { Buffer } from 'node:buffer';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, stat, statfs, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

export const RECEIPT_LIMITS = Object.freeze({
  artifactBytes: 64 * 1024 * 1024,
  artifactFiles: 250,
  manifestBytes: 2 * 1024 * 1024,
  toolBytes: 16 * 1024 * 1024,
  reserveBytes: 512 * 1024 * 1024,
  minimumFreeBytes: 1024 * 1024 * 1024,
});

function integer(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${name}.`);
  return value;
}

export async function filesystemCapacity(path) {
  let existing = resolve(path);
  for (;;) {
    try {
      const info = await stat(existing);
      const fs = await statfs(existing, { bigint: true });
      return { device: String(info.dev), availableBytes: Number(fs.bavail * fs.bsize), blockBytes: Number(fs.bsize) };
    } catch (error) {
      if (error.code !== 'ENOENT' || dirname(existing) === existing) throw error;
      existing = dirname(existing);
    }
  }
}

// Charge full independent materialization. APFS clone sharing never lowers admission.
export function receiptCapacityPlan({ sourceBytes, sourceFiles, blockBytes, artifactBytes = RECEIPT_LIMITS.artifactBytes, artifactFiles = RECEIPT_LIMITS.artifactFiles }) {
  for (const [name, value] of Object.entries({ sourceBytes, sourceFiles, blockBytes, artifactBytes, artifactFiles })) integer(value, name);
  if (!blockBytes || !artifactBytes || !artifactFiles || artifactBytes > RECEIPT_LIMITS.artifactBytes || artifactFiles > RECEIPT_LIMITS.artifactFiles) throw new Error('Receipt limits exceed the adopted envelope.');
  // Candidate, partial/replacement, failure copy and one correction; source originals,
  // tool/Git records, index rollback and pessimistic directory/inode allocation.
  const entryBytes = (4 * artifactFiles + sourceFiles + 64) * blockBytes * 4;
  const materializationBytes = 4 * artifactBytes + sourceBytes + RECEIPT_LIMITS.toolBytes + 2 * RECEIPT_LIMITS.manifestBytes + entryBytes;
  const peakBytes = integer(materializationBytes + RECEIPT_LIMITS.reserveBytes, 'peak bytes');
  return { sourceBytes, sourceFiles, artifactBytes, artifactFiles, blockBytes, entryBytes, materializationBytes, reserveBytes: RECEIPT_LIMITS.reserveBytes, peakBytes, requiredFreeBytes: integer(peakBytes + RECEIPT_LIMITS.minimumFreeBytes, 'required free bytes') };
}

export function assertCapacity(actual, plan, allocatedBytes = 0) {
  integer(actual.availableBytes, 'available bytes');
  const required = Math.max(RECEIPT_LIMITS.minimumFreeBytes, plan.requiredFreeBytes - allocatedBytes);
  if (actual.availableBytes < required) throw new Error(`Receipt capacity refused on device ${actual.device}: ${actual.availableBytes} available, ${required} required.`);
  return required;
}

export class ReceiptBudget {
  #verifiedPreservation;
  static async acquire(store, { sourceBytes = 0, sourceFiles = 0, artifactBytes, artifactFiles, capacity = filesystemCapacity } = {}) {
    const directory = resolve(store);
    const actual = await capacity(directory);
    const native = await filesystemCapacity(directory);
    const plan = receiptCapacityPlan({ sourceBytes, sourceFiles, blockBytes: Math.max(actual.blockBytes, native.blockBytes), artifactBytes, artifactFiles });
    assertCapacity(actual, plan);
    assertCapacity(native, plan);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await realpath(directory)) !== directory || !(await lstat(directory)).isDirectory()) throw new Error('Receipt store must have a real, stable directory path.');
    const lockPath = resolve(directory, '.receipt-writer-lock');
    const lock = await open(lockPath, 'wx', 0o600).catch((error) => { throw new Error('Receipt writer is already active or its failed lease needs disposition.', { cause: error }); });
    const session = new ReceiptBudget(directory, lockPath, lock, plan, capacity, native.device);
    // A materialized, checked recovery reserve remains owned by this session until
    // successful completion or independently verified preservation. No sparse file.
    try {
      await lock.writeFile(`${JSON.stringify({ id: session.id, plan, device: native.device })}\n`);
      await lock.sync();
      const reserve = await open(session.reservePath, 'wx', 0o600);
      try {
        const chunk = randomBytes(1024 * 1024);
        for (let offset = 0; offset < plan.reserveBytes; offset += chunk.length) {
          await session.check(plan.reserveBytes - offset);
          let written = 0;
          while (written < chunk.length) written += (await reserve.write(chunk, written, chunk.length - written, offset + written)).bytesWritten;
          session.allocatedBytes += chunk.length;
        }
        await reserve.sync();
        const info = await reserve.stat();
        if (info.size !== plan.reserveBytes || info.nlink !== 1 || info.blocks * 512 < plan.reserveBytes) throw new Error('Recovery reserve was not independently materialized.');
      } finally { await reserve.close(); }
      return session;
    } catch (error) {
      await lock.close();
      // Keep failed lock/reserve/partials; acquisition failure is never success.
      throw new Error(`Receipt reservation failed; retained lease ${lockPath}.`, { cause: error });
    }
  }

  constructor(directory, lockPath, lock, plan, capacity, device) {
    this.directory = directory;
    this.lockPath = lockPath;
    this.lock = lock;
    this.plan = plan;
    this.capacity = capacity;
    this.device = device;
    this.id = randomUUID();
    this.reservePath = resolve(directory, `.receipt-reserve-${this.id}`);
    this.allocatedBytes = 2 * plan.blockBytes * 4; // Lease and recovery-reserve entries.
    this.artifactBytes = 0;
    this.artifactFiles = 0;
    this.recoveryBytes = 0;
    this.recoveryFiles = 0;
    this.failed = false;
    this.closed = false;
  }

  async check(nextBytes = 0) {
    if (this.closed) throw new Error('Receipt lease is closed.');
    integer(nextBytes, 'write bytes');
    const [actual, native] = await Promise.all([this.capacity(this.directory), filesystemCapacity(this.directory)]);
    if (native.device !== this.device) throw new Error('Receipt filesystem identity changed.');
    assertCapacity(actual, this.plan, this.allocatedBytes);
    assertCapacity(native, this.plan, this.allocatedBytes);
    if (this.allocatedBytes + nextBytes > this.plan.peakBytes) throw new Error('Receipt session peak allocation exceeded.');
  }

  async write(path, bytes, { recovery = false, writeChunk } = {}) {
    if (!(bytes instanceof Uint8Array)) throw new Error('Receipt writes require already bounded bytes.');
    const target = resolve(path);
    if (!target.startsWith(`${this.directory}${sep}`) || (await realpath(dirname(target))) !== dirname(target)) throw new Error('Receipt write escapes its real store.');
    if (this.failed && !recovery) throw new Error('Failed receipt requires preservation before correction.');
    if (recovery) {
      if (this.recoveryBytes + bytes.length > this.plan.sourceBytes + this.plan.artifactBytes + RECEIPT_LIMITS.toolBytes || this.recoveryFiles + 1 > this.plan.sourceFiles + this.plan.artifactFiles + 32) throw new Error('Recovery copy envelope exceeded.');
    } else if (this.artifactBytes + bytes.length > this.plan.artifactBytes || this.artifactFiles + 1 > this.plan.artifactFiles) throw new Error('Current artifact envelope exceeded.');
    await this.check(bytes.length);
    const file = await open(target, 'wx', 0o600);
    this.allocatedBytes += this.plan.blockBytes * 4;
    // Charge the entire attempted file even on a partial write. Do not reuse it.
    if (recovery) { this.recoveryBytes += bytes.length; this.recoveryFiles++; }
    else { this.artifactBytes += bytes.length; this.artifactFiles++; }
    try {
      for (let offset = 0; offset < bytes.length;) {
        await this.check(bytes.length - offset);
        const size = Math.min(64 * 1024, bytes.length - offset);
        const result = writeChunk ? await writeChunk(file, bytes, offset, size) : await file.write(bytes, offset, size, offset);
        if (!result.bytesWritten || result.bytesWritten > size) throw new Error('Invalid receipt write completion.');
        offset += result.bytesWritten;
        this.allocatedBytes += result.bytesWritten;
      }
      await file.sync();
    } catch (error) { this.failed = true; throw error; }
    finally { await file.close(); }
    return target;
  }

  async json(path, value, options) {
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
    if (bytes.length > RECEIPT_LIMITS.manifestBytes) throw new Error('Receipt/index metadata envelope exceeded.');
    return this.write(path, bytes, options);
  }

  confirmPreservation(preservation) {
    // Called only by the independent-copy verifier after its entire proof passes.
    this.#verifiedPreservation = preservation;
  }

  async close({ preservation } = {}) {
    if (this.closed) return;
    if (this.failed) {
      if (!preservation || preservation !== this.#verifiedPreservation) throw new Error(`Failed receipt lease retained for preservation: ${this.lockPath}`);
      const info = await lstat(preservation.manifest);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > RECEIPT_LIMITS.manifestBytes || createHash('sha256').update(await readFile(preservation.manifest)).digest('hex') !== preservation.sha256) throw new Error('Verified preservation seal changed; lease retained.');
    }
    await this.lock.close();
    await unlink(this.reservePath);
    await unlink(this.lockPath);
    this.closed = true;
  }
}
