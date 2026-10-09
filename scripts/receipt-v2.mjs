import { Buffer } from 'node:buffer';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readdir, realpath, rename } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import process from 'node:process';
import { RECEIPT_LIMITS } from './receipt-capacity.mjs';

const execute = promisify(execFile);
const SHA = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const CURRENT_PHASES = new Set(['qualified-before-stage', 'staged', 'complete']);
export const GENESIS_545 = Object.freeze({
  root: 'legacy', path: 'wang-set-click-source-ownership-focused-status.json', kind: 'legacy-v1',
  sha256: '23702abbd272dbff648d7ae8282010d901308bd35c4d3e3de02ce92cc43c06a7',
  bytes: 193589289, commit: 'ceb6048878a3407ddac29e9ed858fab7411bb019', reportCount: 513573,
});
export const LEGACY_INDEX_545 = Object.freeze({
  root: 'legacy', path: 'checkpoint.json', sha256: '17bbebc0c78b19bec52223a225efee5d62fcb8f5bfd7d2142d62b0447c9a3f93', bytes: 926476755, category: 'legacy-index',
});

export const hashBytes = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
const identity = (member) => `${member.root}\0${member.path}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const signature = (info) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String).join(':');

function safePath(path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\\') || path.includes('\0') || Buffer.byteLength(path) > 4096 || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Unsafe receipt member path.');
  return path;
}

function memberValid(member) {
  if (!member || typeof member.root !== 'string' || !/^[a-z][a-z0-9-]*$/.test(member.root) || !SHA.test(member.sha256) || typeof member.category !== 'string' || !/^[a-z][a-z0-9-]*$/.test(member.category)) throw new Error('Invalid receipt member/category seal.');
  safePath(member.path);
  if (member.root === 'current' && member.path === 'checkpoint-v2.json') throw new Error('Mutable current index cannot be an immutable member.');
  if (member.bytes !== undefined && (!Number.isSafeInteger(member.bytes) || member.bytes < 0)) throw new Error('Invalid member size.');
}

export async function inspectFile(path, { sha256, bytes, physicalIdentity, limit = Number.MAX_SAFE_INTEGER, body = false } = {}) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(limit)) throw new Error(`Missing independent regular file or size overflow: ${path}`);
    const hash = createHash('sha256');
    let data;
    if (body) { data = await file.readFile(); hash.update(data); }
    else for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    const after = await file.stat({ bigint: true });
    const digest = hash.digest('hex');
    if (signature(before) !== signature(after) || (physicalIdentity !== undefined && signature(before) !== physicalIdentity) || (sha256 !== undefined && digest !== sha256) || (bytes !== undefined && Number(before.size) !== bytes)) throw new Error(`Changed or mismatched receipt bytes/identity: ${path}`);
    return { sha256: digest, bytes: Number(before.size), signature: signature(before), ...(body ? { body: data } : {}) };
  } finally { await file.close(); }
}

const EMPTY_TREE_HASH = hashBytes(Buffer.from('aidraw-receipt-membership-empty-v2'));
function treeNode(member, left, right, original) {
  if (original?.member && left === original.left && right === original.right) return original;
  const key = identity(member);
  const categories = Object.assign(Object.create(null), left?.categories ?? {});
  for (const [category, count] of Object.entries(right?.categories ?? {})) categories[category] = (categories[category] ?? 0) + count;
  categories[member.category] = (categories[member.category] ?? 0) + 1;
  return {
    key, member, left, right, priority: original?.priority ?? hashBytes(Buffer.from(key)),
    count: 1 + (left?.count ?? 0) + (right?.count ?? 0), categories,
    digest: hashBytes(jsonBytes([left?.digest ?? EMPTY_TREE_HASH, [member.root, member.path, member.sha256, member.bytes ?? null, member.category], right?.digest ?? EMPTY_TREE_HASH])),
  };
}

function splitTree(tree, key) {
  if (!tree) return [undefined, undefined, undefined];
  if (tree.key === key) return [tree.left, tree, tree.right];
  if (key < tree.key) {
    const [left, match, right] = splitTree(tree.left, key);
    return [left, match, treeNode(tree.member, right, tree.right, tree)];
  }
  const [left, match, right] = splitTree(tree.right, key);
  return [treeNode(tree.member, tree.left, left, tree), match, right];
}

function unionTrees(a, b) {
  if (!a || a === b) return b;
  if (!b) return a;
  if (a.priority > b.priority || (a.priority === b.priority && a.key > b.key)) [a, b] = [b, a];
  const [left, match, right] = splitTree(b, a.key);
  if (match && !same(match.member, a.member)) throw new Error(`Conflicting member hash/size/category: ${a.member.path}`);
  return treeNode(a.member, unionTrees(a.left, left), unionTrees(a.right, right), a);
}

function membershipTree(members) {
  // Linear Cartesian-tree construction after one sort; no full-map duplication at
  // each graph node. New deltas copy only changed tree branches.
  const sorted = [...members.values()].sort((a, b) => identity(a) < identity(b) ? -1 : identity(a) > identity(b) ? 1 : 0);
  const stack = [];
  for (const member of sorted) {
    const node = { member, key: identity(member), priority: hashBytes(Buffer.from(identity(member))) };
    let left;
    while (stack.length && stack.at(-1).priority > node.priority) left = stack.pop();
    node.left = left;
    if (stack.length) stack.at(-1).right = node;
    stack.push(node);
  }
  const finish = (node) => node ? treeNode(node.member, finish(node.left), finish(node.right), { priority: node.priority }) : undefined;
  return finish(stack[0]);
}

function treeSummary(tree) {
  return { members: tree?.count ?? 0, categories: Object.fromEntries(Object.entries(tree?.categories ?? {}).sort()), scheme: 'sha256-cartesian-merkle-v1', sha256: tree?.digest ?? EMPTY_TREE_HASH };
}

function treeMembers(tree, members = new Map()) {
  if (tree) { treeMembers(tree.left, members); members.set(tree.key, tree.member); treeMembers(tree.right, members); }
  return members;
}

export function membershipSummary(members) { return treeSummary(membershipTree(members)); }

export class ReceiptResolver {
  constructor({ roots, expectedRoots = {}, legacyAnchors = [GENESIS_545] }) {
    this.roots = roots;
    this.expectedRoots = expectedRoots;
    this.legacyAnchors = legacyAnchors;
  }

  async path(member) {
    const root = Object.hasOwn(this.roots, member.root) ? this.roots[member.root] : undefined;
    if (!root) throw new Error(`Unknown receipt root: ${member.root}`);
    const physical = await realpath(root);
    if (this.expectedRoots[member.root] && physical !== this.expectedRoots[member.root]) throw new Error('Receipt root differs from its adopted physical binding.');
    const path = resolve(physical, safePath(member.path));
    if (!path.startsWith(`${physical}${sep}`) || await realpath(dirname(path)) !== dirname(path)) throw new Error(`Receipt path has an unapproved alias: ${member.path}`);
    return path;
  }

  async resolve(reference) {
    const active = new Set();
    const loaded = new Map();
    const manifests = new Map();
    const canonical = new Map();
    const folded = new Map();
    const visit = async (ref) => {
      if (!ref || !SHA.test(ref.sha256) || !['legacy-v1', 'delta-v2'].includes(ref.kind)) throw new Error('Unsealed manifest reference.');
      const key = identity(ref);
      if (active.has(key)) throw new Error('Cyclic receipt graph.');
      if (loaded.has(key)) {
        if (manifests.get(key).sha256 !== ref.sha256) throw new Error('Conflicting manifest reference.');
        return loaded.get(key);
      }
      let anchor;
      if (ref.kind === 'legacy-v1') {
        anchor = this.legacyAnchors.find((item) => identity(item) === key && item.sha256 === ref.sha256);
        if (!anchor) throw new Error('Mutable or unadopted legacy reference.');
      } else if (ref.path !== `manifests/${ref.sha256}.json`) throw new Error('Mutable manifest reference; a content-addressed path is required.');
      active.add(key);
      const path = await this.path(ref);
      const seal = await inspectFile(path, { limit: anchor?.bytes ?? RECEIPT_LIMITS.manifestBytes, body: true });
      const value = JSON.parse(seal.body.toString('utf8'));
      const members = new Map();
      const add = (member) => {
        memberValid(member);
        const id = identity(member);
        const prior = canonical.get(id);
        if (prior && !same(prior, member)) throw new Error(`Conflicting member hash/size/category: ${member.path}`);
        const normalized = id.normalize('NFC').toLowerCase();
        if (folded.has(normalized) && folded.get(normalized) !== id) throw new Error('Ambiguous case/Unicode member identity.');
        folded.set(normalized, id);
        canonical.set(id, member);
        members.set(id, member);
      };
      let tree;
      const sourceSelection = new Set();
      if (anchor) {
        if (value.status !== 'complete' || value.commit !== anchor.commit || !Array.isArray(value.reports) || !value.reportHashes || value.reports.length !== anchor.reportCount || Object.keys(value.reportHashes).length !== anchor.reportCount || new Set(value.reports).size !== anchor.reportCount || value.reports.some((name) => !Object.hasOwn(value.reportHashes, name))) throw new Error('Legacy genesis membership/count/commit mismatch.');
        if (value.actualReportInventory && value.actualReportInventory.reportCount !== anchor.reportCount) throw new Error('Legacy inventory count mismatch.');
        for (const name of value.reports) add({ root: ref.root, path: name, sha256: value.reportHashes[name], category: 'legacy-report' });
        tree = membershipTree(members);
        for (const source of Object.keys(value.contractInputHashes ?? {})) sourceSelection.add(safePath(source));
      } else {
        if (value.schemaVersion !== 2 || value.kind !== 'aidraw-receipt-delta' || !Array.isArray(value.predecessors) || !Array.isArray(value.members) || value.members.length > RECEIPT_LIMITS.artifactFiles || !value.sources || !Array.isArray(value.sources)) throw new Error('Invalid receipt-v2 schema.');
        const unique = new Set();
        for (const predecessor of value.predecessors) {
          if (unique.has(identity(predecessor))) throw new Error('Duplicate predecessor reference.');
          unique.add(identity(predecessor));
          const parent = await visit(predecessor);
          tree = unionTrees(tree, parent.tree);
          for (const source of parent.sourceSelection) sourceSelection.add(source);
        }
        const own = new Set();
        let newArtifactBytes = 0;
        for (const member of value.members) {
          if (own.has(identity(member))) throw new Error('Duplicate delta member.');
          own.add(identity(member)); add(member);
          if (member.root === 'current') {
            if (!Number.isSafeInteger(member.bytes)) throw new Error('New artifact needs an explicit byte bound.');
            newArtifactBytes += member.bytes;
          }
          tree = unionTrees(tree, treeNode(member));
        }
        if (newArtifactBytes > RECEIPT_LIMITS.artifactBytes) throw new Error('Delta artifact byte envelope exceeded.');
        if (value.preservations !== undefined && (!Array.isArray(value.preservations) || value.preservations.length > 1)) throw new Error('Invalid current preservation reference count.');
        for (const preservation of value.preservations ?? []) {
          if (preservation.kind !== 'failure-preservation-v2' || !SHA.test(preservation.sha256) || preservation.path !== `preservations/${preservation.sha256}.json`) throw new Error('Unsealed/mutable preservation reference.');
          const binding = await inspectFile(await this.path(preservation), { ...preservation, limit: RECEIPT_LIMITS.manifestBytes, body: true });
          const record = JSON.parse(binding.body.toString('utf8'));
          if (record.kind !== 'receipt-v2-independent-failure-preservation' || !Array.isArray(record.copies) || record.newIndependentCopies !== record.copies.length || record.copies.length !== record.sourceOriginalCount + record.currentOriginalCount || record.currentOriginalCount > RECEIPT_LIMITS.artifactFiles || record.copies.length > record.sourceOriginalCount + RECEIPT_LIMITS.artifactFiles) throw new Error('Preservation copy/category count mismatch.');
          const seen = new Set();
          const predecessorKey = identity(record.predecessor ?? {});
          if (!loaded.has(predecessorKey) || manifests.get(predecessorKey).sha256 !== record.predecessor.sha256) throw new Error('Preservation predecessor is outside inherited history.');
          const prior = loaded.get(predecessorKey);
          const priorKeys = new Set(treeMembers(prior.tree).keys());
          const inspected = new Set();
          const inheritedManifests = (key) => {
            if (inspected.has(key)) return;
            inspected.add(key); priorKeys.add(key);
            const node = loaded.get(key);
            if (node?.value.schemaVersion === 2) {
              for (const previous of node.value.predecessors) inheritedManifests(identity(previous));
              for (const catalog of node.value.preservations ?? []) priorKeys.add(identity(catalog));
            }
          };
          inheritedManifests(predecessorKey);
          if (!same(record.inheritedProof?.resolvedMembership, treeSummary(prior.tree)) || record.inheritedProof?.verifiedMembers !== (prior.tree?.count ?? 0) || record.inheritedProof?.sourcePhase !== 'inherited-membership' || record.inheritedImmutableReferences !== priorKeys.size || record.inheritedProof?.verifiedFileIdentities !== priorKeys.size) throw new Error('Preservation inherited proof/count mismatch.');
          let sourceCount = 0, currentCount = 0, sourceBytes = 0, currentBytes = 0;
          for (const copy of record.copies) {
            if (seen.has(identity(copy)) || copy.root !== preservation.root || !/^failure-[a-f0-9-]{36}\/\d+\.original$/.test(copy.path) || typeof copy.physicalIdentity !== 'string' || !['source-original', 'current-original'].includes(copy.category)) throw new Error('Duplicate/invalid preservation copy category/identity.');
            seen.add(identity(copy)); add(copy);
            if (copy.category === 'source-original') { sourceCount++; sourceBytes += copy.bytes; }
            else { currentCount++; currentBytes += copy.bytes; }
            tree = unionTrees(tree, treeNode(copy));
          }
          if (sourceCount !== record.sourceOriginalCount || currentCount !== record.currentOriginalCount || sourceBytes !== record.sourceOriginalBytes || currentBytes !== record.currentOriginalBytes || currentBytes > RECEIPT_LIMITS.artifactBytes) throw new Error('Preservation category/byte count mismatch.');
          const manifestMember = { root: preservation.root, path: preservation.path, sha256: binding.sha256, bytes: binding.bytes, category: 'preservation-manifest' };
          add(manifestMember); tree = unionTrees(tree, treeNode(manifestMember));
          manifests.set(identity(preservation), preservation);
        }
        const sourcePaths = new Set();
        for (const source of value.sources) {
          safePath(source.path);
          if (!SHA.test(source.sha256) || sourcePaths.has(source.path)) throw new Error('Invalid or duplicate current source input.');
          sourcePaths.add(source.path);
        }
        if (CURRENT_PHASES.has(value.phase) && [...sourceSelection].some((path) => !sourcePaths.has(path))) throw new Error('Current qualification omitted an inherited selected source.');
        for (const source of sourcePaths) sourceSelection.add(source);
        if (!same(treeSummary(tree), value.resolvedMembership)) throw new Error('Resolved membership/category/digest mismatch.');
      }
      // Structural cycle detection precedes digest validation, so even a malformed
      // graph cannot hide a cycle behind an incorrectly sealed ancestor.
      if (seal.sha256 !== ref.sha256 || (anchor && seal.bytes !== anchor.bytes)) throw new Error('Manifest seal mismatch.');
      active.delete(key);
      const resolved = { value, tree, sourceSelection };
      loaded.set(key, resolved); manifests.set(key, { ...ref, bytes: seal.bytes });
      return resolved;
    };
    const result = await visit(reference);
    return { ...result, members: treeMembers(result.tree), manifests, summary: treeSummary(result.tree) };
  }

  async verify(reference, { workspace, commit, stage = false, inherited = false, progress } = {}) {
    if (stage && commit) throw new Error('Select one concrete source proof phase.');
    if (inherited && (stage || commit)) throw new Error('Inherited byte proof cannot claim current source qualification.');
    // A new closure and byte pass each time; no prior-proof cache substitutes for it.
    const result = await this.resolve(reference);
    const entries = [...result.members.values()];
    let cursor = 0, verified = 0, verifiedBytes = 0;
    const passes = await Promise.allSettled(Array.from({ length: Math.min(16, entries.length) }, async () => {
      for (;;) {
        const index = cursor++;
        if (index >= entries.length) return;
        const member = entries[index];
        const seal = await inspectFile(await this.path(member), member);
        verified++; verifiedBytes += seal.bytes;
        if (progress && verified % 25000 === 0) progress({ verified, total: entries.length });
      }
    }));
    const failure = passes.find((pass) => pass.status === 'rejected');
    if (failure) throw failure.reason;
    let sourcesVerified = 0;
    if (!inherited && result.value.schemaVersion === 2 && result.value.sources.length) {
      if (!workspace) throw new Error('Current selected source verification requires its workspace.');
      const root = await realpath(workspace);
      for (const source of result.value.sources) {
        const path = resolve(root, source.path);
        if (!path.startsWith(`${root}${sep}`) || await realpath(dirname(path)) !== dirname(path)) throw new Error('Source input escapes the working checkout.');
        await inspectFile(path, source);
        if (commit || stage) {
          if (commit && !COMMIT.test(commit)) throw new Error('A concrete committed source identity is required.');
          const { stdout } = await execute('git', ['show', `${commit ?? ''}:${source.path}`], { cwd: root, encoding: 'buffer', maxBuffer: RECEIPT_LIMITS.artifactBytes });
          if (hashBytes(stdout) !== source.sha256) throw new Error(`Committed source input mismatch: ${source.path}`);
        }
        sourcesVerified++;
      }
    }
    const verifiedFileIdentities = new Set([...result.members.keys(), ...result.manifests.keys()]).size;
    return { kind: 'receipt-v2-full-byte-proof', resolvedMembership: result.summary, verifiedMembers: verified, verifiedBytes, verifiedManifests: result.manifests.size, verifiedFileIdentities, selectedSourcesVerified: sourcesVerified, sourcePhase: inherited ? 'inherited-membership' : commit ? 'committed' : stage ? 'staged' : 'working', ...(commit ? { commit } : {}) };
  }
}

export async function sealDelta(budget, resolver, { predecessors, members, sources = [], preservations = [], ...metadata }) {
  let tree;
  const requiredSources = new Set();
  for (const ref of predecessors) {
    const parent = await resolver.resolve(ref);
    tree = unionTrees(tree, parent.tree);
    for (const source of parent.sourceSelection) requiredSources.add(source);
  }
  const selected = new Set();
  for (const source of sources) {
    safePath(source.path);
    if (!SHA.test(source.sha256) || selected.has(source.path)) throw new Error('Invalid or duplicate current source input.');
    selected.add(source.path);
  }
  if (CURRENT_PHASES.has(metadata.phase) && [...requiredSources].some((path) => !selected.has(path))) throw new Error('Current qualification omitted an inherited selected source.');
  const ownMembers = new Set();
  let newArtifactBytes = 0;
  for (const member of members) {
    memberValid(member);
    if (ownMembers.has(identity(member))) throw new Error('Duplicate delta member.');
    ownMembers.add(identity(member));
    if (member.root === 'current') {
      if (!Number.isSafeInteger(member.bytes)) throw new Error('New artifact needs an explicit byte bound.');
      newArtifactBytes += member.bytes;
    }
    tree = unionTrees(tree, treeNode(member));
  }
  if (newArtifactBytes > RECEIPT_LIMITS.artifactBytes) throw new Error('Delta artifact byte envelope exceeded.');
  for (const preservation of preservations) {
    const binding = await inspectFile(await resolver.path(preservation), { ...preservation, limit: RECEIPT_LIMITS.manifestBytes, body: true });
    const record = JSON.parse(binding.body.toString('utf8'));
    for (const copy of record.copies) tree = unionTrees(tree, treeNode(copy));
    tree = unionTrees(tree, treeNode({ root: preservation.root, path: preservation.path, sha256: binding.sha256, bytes: binding.bytes, category: 'preservation-manifest' }));
  }
  const value = { ...metadata, schemaVersion: 2, kind: 'aidraw-receipt-delta', predecessors, members, sources, preservations, resolvedMembership: treeSummary(tree) };
  const bytes = jsonBytes(value);
  if (bytes.length > RECEIPT_LIMITS.manifestBytes || members.length > RECEIPT_LIMITS.artifactFiles) throw new Error('Delta manifest growth limit exceeded.');
  const sha256 = hashBytes(bytes);
  await budget.check(bytes.length);
  await mkdir(resolve(budget.directory, 'manifests'), { recursive: true });
  const ref = { root: 'current', path: `manifests/${sha256}.json`, sha256, kind: 'delta-v2' };
  await budget.write(resolve(budget.directory, ref.path), bytes);
  // Refuse even internally generated malformed membership/schema before publication.
  await resolver.resolve(ref);
  return ref;
}

export async function preserveBeforeCorrection(budget, resolver, reference, { candidateDirectory, workspace, sources }) {
  const inheritedProof = await resolver.verify(reference, { inherited: true });
  const originals = [];
  let candidateBytes = 0;
  async function inventory(directory) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, item.name);
      const info = await lstat(path);
      if (info.isDirectory()) await inventory(path);
      else {
        if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('Mutable candidate contains an alias/nonregular original.');
        candidateBytes += info.size;
        originals.push({ path, category: 'current-original', logical: relative(candidateDirectory, path).split(sep).join('/') });
      }
    }
  }
  await inventory(candidateDirectory);
  if (originals.length > budget.plan.artifactFiles || candidateBytes > budget.plan.artifactBytes) throw new Error('Current preservation inventory overflow.');
  if (sources.length > budget.plan.sourceFiles || new Set(sources).size !== sources.length) throw new Error('Selected source preservation inventory overflow.');
  const sourceRoot = await realpath(workspace);
  let sourceBytes = 0;
  for (const path of sources) {
    const selected = resolve(sourceRoot, safePath(path));
    if (!selected.startsWith(`${sourceRoot}${sep}`) || await realpath(dirname(selected)) !== dirname(selected)) throw new Error('Selected source original has an unapproved alias.');
    sourceBytes += (await lstat(selected)).size;
    originals.push({ path: selected, category: 'source-original', logical: path });
  }
  if (sourceBytes > budget.plan.sourceBytes) throw new Error('Selected source preservation byte envelope exceeded.');
  const directory = resolve(budget.directory, `failure-${budget.id}`);
  await budget.check();
  await mkdir(directory, { recursive: false });
  const copies = [];
  for (const [index, original] of originals.entries()) {
    const before = await inspectFile(original.path, { limit: budget.plan.artifactBytes, body: true });
    const copy = resolve(directory, `${index}.original`);
    await budget.write(copy, before.body, { recovery: true });
    const copied = await inspectFile(copy, before);
    const after = await inspectFile(original.path, before);
    if (before.signature !== after.signature || copied.signature === before.signature) throw new Error('Original changed during independent preservation.');
    copies.push({ root: 'current', path: relative(budget.directory, copy).split(sep).join('/'), sha256: copied.sha256, bytes: copied.bytes, physicalIdentity: copied.signature, category: original.category, originalPath: original.path, originalIdentity: before.signature, logical: original.logical });
  }
  const preservation = { kind: 'receipt-v2-independent-failure-preservation', predecessor: reference, inheritedProof, inheritedImmutableReferences: inheritedProof.verifiedFileIdentities, newIndependentCopies: copies.length, sourceOriginalCount: sources.length, sourceOriginalBytes: sourceBytes, currentOriginalCount: copies.length - sources.length, currentOriginalBytes: candidateBytes, copies };
  const bytes = jsonBytes(preservation);
  if (bytes.length > RECEIPT_LIMITS.manifestBytes) throw new Error('Preservation manifest overflow.');
  await budget.check(bytes.length);
  await mkdir(resolve(budget.directory, 'preservations'), { recursive: true });
  const manifest = resolve(budget.directory, `preservations/${hashBytes(bytes)}.json`);
  await budget.write(manifest, bytes, { recovery: true });
  await inspectFile(manifest, { sha256: hashBytes(bytes), bytes: bytes.length });
  const result = { ...preservation, manifest, sha256: hashBytes(bytes), reference: { root: 'current', path: relative(budget.directory, manifest).split(sep).join('/'), sha256: hashBytes(bytes), bytes: bytes.length, kind: 'failure-preservation-v2' } };
  budget.confirmPreservation(result);
  return result;
}

export async function publishCurrentIndex(budget, resolver, reference, { workspace, commit, parent, changedPaths, genesis = GENESIS_545, legacyIndex = LEGACY_INDEX_545 }) {
  if (!COMMIT.test(commit) || !COMMIT.test(parent) || !Array.isArray(changedPaths) || new Set(changedPaths).size !== changedPaths.length) throw new Error('Current index requires concrete local commit, parent and changed-path identities.');
  for (const path of changedPaths) safePath(path);
  const git = async (args) => (await execute('git', args, { cwd: workspace, encoding: 'utf8', maxBuffer: RECEIPT_LIMITS.manifestBytes })).stdout;
  if ((await git(['rev-parse', 'HEAD'])).trim() !== commit || (await git(['rev-list', '--parents', '-n', '1', commit])).trim() !== `${commit} ${parent}`) throw new Error('Current checkpoint commit/parent mismatch.');
  const changed = (await git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', commit])).split('\0').filter(Boolean).sort();
  if (!same(changed, [...changedPaths].sort()) || (await git(['status', '--porcelain', '--untracked-files=all'])).trim()) throw new Error('Current checkpoint changed-path/clean-state mismatch.');
  const proof = await resolver.verify(reference, { workspace, commit });
  const receipt = (await resolver.resolve(reference)).value;
  if (receipt.phase !== 'complete' || receipt.commit !== commit || receipt.sourceParent !== parent || !same([...(receipt.changedPaths ?? [])].sort(), [...changedPaths].sort()) || changedPaths.some((path) => !receipt.sources.some((source) => source.path === path))) throw new Error('Current index requires a complete receipt covering its exact committed source and changed paths.');
  await inspectFile(await resolver.path(legacyIndex), legacyIndex);
  const path = resolve(budget.directory, 'checkpoint-v2.json');
  let previous;
  try { previous = await inspectFile(path, { limit: RECEIPT_LIMITS.manifestBytes, body: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (previous) {
    const rollback = resolve(budget.directory, `index-rollback-${budget.id}.json`);
    await budget.write(rollback, previous.body, { recovery: true });
    await inspectFile(rollback, previous);
  }
  const value = { schemaVersion: 2, kind: 'aidraw-current-checkpoint', explicitlySupersedes: legacyIndex, genesis, latest: reference, commit, parent, changedPaths, proof };
  const pending = resolve(budget.directory, `index-pending-${budget.id}.json`);
  await budget.json(pending, value);
  await budget.check();
  await rename(pending, path);
  await inspectFile(path, { sha256: hashBytes(jsonBytes(value)) });
  return value;
}

export function adoptedResolver(workspace = process.cwd()) {
  if (resolve(workspace) !== '/Volumes/Viper Vp4300L/AIDraw/working-checkout') throw new Error('Use the adopted external working-checkout explicitly.');
  const current = resolve(workspace, 'test-results/receipts-v2');
  return new ReceiptResolver({ roots: { legacy: '/Users/hokomili/AIDraw/test-results/autonomous-development-20260930', current }, expectedRoots: { legacy: '/Volumes/Viper Vp4300L/AIDraw/test-results/autonomous-development-20260930', current } });
}

async function main(args) {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Receipt infrastructure requires Node 24.');
  const [command, seal] = args;
  const resolver = adoptedResolver();
  // The current combined-parent gate is an access dependency, never product QA.
  await execute('python3', ['/Users/hokomili/AIDraw/test-results/migration-20261009/check-migration-phase2-current-v1.py', '--envelope-sha256', '95156e92fd5381cf90c83e7242ee318c2f8898c7aca7e7b73bc75706cd67d819'], { cwd: process.cwd(), maxBuffer: RECEIPT_LIMITS.manifestBytes });
  let ref;
  if (seal === 'genesis-545') ref = GENESIS_545;
  else if (SHA.test(seal ?? '')) ref = { root: 'current', path: `manifests/${seal}.json`, sha256: seal, kind: 'delta-v2' };
  else throw new Error('Supply genesis-545 or the exact receipt-v2 manifest SHA-256.');
  if (command !== 'verify') throw new Error('Usage: node scripts/receipt-v2.mjs verify <genesis-545|sha256> [commit]');
  const proof = await resolver.verify(ref, { workspace: process.cwd(), commit: args[2], progress: (p) => process.stderr.write(`${p.verified}/${p.total} receipt members verified\n`) });
  process.stdout.write(`${JSON.stringify(proof)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
}
