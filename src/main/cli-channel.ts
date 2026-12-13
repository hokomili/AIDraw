import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { once } from 'node:events';
import { z } from 'zod';
import type { McpHost } from './mcp-host';
import { preparePrivateRuntimeDirectory, readPrivateJson, validateRunStateDirectory } from './mcp-run-state';
import { replacePrivateJsonFile } from './private-json-file';
import { createCliSession, type CliSession, type Reply } from './cli-session';
import { lines } from './agent-cli';

const nonce = () => randomBytes(32).toString('hex');
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const proof = (key: string, message: string) => createHmac('sha256', key).update(message).digest('hex');
const endpoint = (key: string) => {
  const name = 'aidraw-' + proof(key, 'pipe').slice(0, 40);
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : '/tmp/' + name + '.sock';
};
const credential = z.strictObject({ version: z.literal(1), key: hex });
const handshake = z.strictObject({ nonce: hex, proof: hex, studio: z.boolean() });

async function receive(input: AsyncIterator<string>) {
  const line = await input.next();
  if (line.done) throw new Error('CLI connection closed.');
  return JSON.parse(line.value);
}

function send(socket: Socket, data: unknown) {
  return new Promise<void>((resolve, reject) => socket.write(JSON.stringify(data) + '\n', error => error ? reject(error) : resolve()));
}

function verify(actual: string, expected: string) {
  if (!timingSafeEqual(Buffer.from(hex.parse(actual)), Buffer.from(expected))) throw new Error('CLI authentication failed.');
}

// The pipe name is public. Prove knowledge of the per-run key in both
// directions, with fresh challenges, before sending any document data.
async function serve(socket: Socket, key: string, host: McpHost) {
  socket.setTimeout(5000, () => socket.destroy());
  const input = lines(socket);
  const challenge = nonce();
  await send(socket, challenge);
  const hello = handshake.parse(await receive(input));
  const context = [challenge, hello.nonce, hello.studio].join('/');
  verify(hello.proof, proof(key, 'client/' + context));
  await send(socket, proof(key, 'engine/' + context));
  socket.setTimeout(0);
  const session = createCliSession(host, hello.studio, uri => {
    if (socket.writableLength > 2 * 1024 * 1024) socket.destroy();
    else void send(socket, { event: 'updated', uri }).catch(() => socket.destroy());
  });
  try {
    for await (const line of input) {
      if (socket.destroyed) break;
      await send(socket, await session.execute(JSON.parse(line)));
    }
  } finally { session.close(); }
}

export async function listenForCli(profile: string, host: McpHost) {
  const directory = join(profile, 'runtime');
  const path = join(directory, 'cli.json');
  await preparePrivateRuntimeDirectory(directory);
  const key = nonce();
  const sockets = new Set<Socket>();
  const tasks = new Set<Promise<void>>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    const task = serve(socket, key, host).catch(() => socket.destroy()).then(() => {
      sockets.delete(socket);
      tasks.delete(task);
      socket.destroy();
    });
    tasks.add(task);
  });
  server.maxConnections = 32;
  server.listen(endpoint(key));
  await once(server, 'listening');
  try { await replacePrivateJsonFile(path, { version: 1, key }); }
  catch (error) { server.close(); throw error; }
  return async () => {
    server.close();
    for (const socket of sockets) socket.destroy();
    await Promise.all(tasks);
    await unlink(path).catch(() => undefined);
  };
}

export async function connectCli(profile: string, studio: boolean, notify: (uri: string) => void): Promise<CliSession> {
  const directory = join(profile, 'runtime');
  await validateRunStateDirectory(directory, {});
  const { key } = credential.parse(await readPrivateJson(join(directory, 'cli.json'), process.platform));
  const socket = createConnection(endpoint(key));
  socket.on('error', () => socket.destroy());
  socket.setTimeout(5000, () => socket.destroy());
  const input = lines(socket, 512 * 1024 * 1024);
  try {
    const challenge = hex.parse(await receive(input));
    const client = nonce();
    const context = [challenge, client, studio].join('/');
    await send(socket, { nonce: client, studio, proof: proof(key, 'client/' + context) });
    verify(await receive(input), proof(key, 'engine/' + context));
    socket.setTimeout(0);
  } catch (error) {
    socket.destroy();
    throw error;
  }

  let pending: ((reply: Reply) => void) | undefined;
  let closed = false;
  const disconnected: Reply = { code: 3, data: { error: 'disconnected', outcome: 'unknown',
    message: 'Connection lost. Inspect the document and any edit receipt before retrying.' } };
  function close() {
    closed = true;
    socket.destroy();
    pending?.(disconnected);
    pending = undefined;
  }
  async function readReplies() {
    for await (const line of input) {
      const reply = JSON.parse(line);
      if (reply.event === 'updated') notify(reply.uri);
      else {
        pending?.(reply);
        pending = undefined;
      }
    }
  }
  void readReplies().then(close, close);
  return {
    close,
    execute(request) {
      if (closed || pending) return Promise.resolve(disconnected);
      return new Promise(resolve => {
        pending = resolve;
        void send(socket, request).catch(close);
      });
    },
  };
}
