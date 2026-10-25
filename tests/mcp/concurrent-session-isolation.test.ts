import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createPixelDocument, createPixelSprite, writePixels, type Actor, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { initializeDirectMcp, parseMcpResponse } from '../../scripts/mcp-direct-client.mjs';

const directories: string[] = [];
const services: DocumentService[] = [];
const hosts: McpHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.stop()));
  await Promise.all(services.splice(0).map(service => service.flushRecovery()));
  const admitted = process.env.AIDRAW_FS_INTEGRATION_ROOT;
  await Promise.all(directories.splice(0).map(directory =>
    process.env.AIDRAW_RC_RETAIN_OUTPUTS === '1' && admitted && directory.startsWith(resolve(admitted) + sep)
      ? undefined : rm(directory, { recursive: true, force: true })));
});

describe('authenticated MCP concurrent session isolation', () => {
  it('keeps simultaneous same-ID requests, attribution and retries on their originating sessions', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-session-isolation-')));
    directories.push(root);
    const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'session-isolation-maintainer');
    services.push(documents);
    const initial = createPixelDocument('project', 'Concurrent agent project');
    documents.addDocument(initial);
    const host = new McpHost(documents, 'session-isolation-maintainer', join(root, 'port.json'));
    hosts.push(host);
    const token = 'C'.repeat(43);
    const started = await host.start(token);
    const connection = { version: 2 as const, authority: 'engine-process' as const, url: started.url, token, pid: process.pid, trustedFolders: [] };
    const names = ['Concurrent left author', 'Concurrent right author'];
    const clients = await Promise.all(names.map(async name => ({
      ...await initializeDirectMcp(connection, { clientInfo: { name, version: '1' } }),
      nextId: 2,
    })));
    expect(new Set(clients.map(client => client.sessionId)).size).toBe(2);
    const tool = async (index: number, name: string, args: Record<string, unknown>) => {
      const client = clients[index], id = client.nextId++;
      const response = await fetch(started.url, {
        method: 'POST', headers: client.headers,
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
      });
      expect(response.status).toBe(200);
      const message = parseMcpResponse(await response.text()) as {
        id?: number; error?: unknown; result?: { content?: Array<{ text?: string }> };
      };
      expect(message.id).toBe(id);
      expect(message.error).toBeUndefined();
      return JSON.parse(message.result?.content?.[0]?.text ?? '{}') as Record<string, unknown>;
    };
    const joined = await Promise.all(names.map((name, index) =>
      tool(index, 'session_manage', { action: 'join', name, color: index ? '#3366cc' : '#cc6633', documentId: initial.id })));
    const actors = joined.map(result => result.actor as Actor);
    expect(actors.map(actor => actor.name)).toEqual(names);
    expect(actors.every(actor => actor.kind === 'agent')).toBe(true);
    expect(new Set(actors.map(actor => actor.id)).size).toBe(2);
    const assets = names.map(name => {
      const sprite = createPixelSprite(name, 1, 1);
      writePixels(Object.values(sprite.cels)[0], [{ x: 0, y: 0, index: 1 }]);
      return sprite;
    });
    const requests = assets.map((asset, index) => ({
      documentId: initial.id, clientOperationId: 'session-isolation-' + index,
      label: names[index], operations: [{ kind: 'pixel.asset.add', asset }],
      playback: { mode: 'instant', speed: 1 },
    }));
    const committed = await Promise.all(requests.map((request, index) => tool(index, 'canvas_apply', request)));
    committed.forEach(result => expect(['committed', 'busy']).toContain(result.status));
    expect(committed.some(result => result.status === 'committed')).toBe(true);
    for (let index = 0; index < committed.length; index++) {
      if (committed[index].status !== 'busy') continue;
      expect(typeof committed[index].message).toBe('string');
      const observed = await tool(index, 'canvas_observe', { documentId: initial.id, includePng: false });
      expect((observed.document as PixelDocument).pixelAssets[assets[index].id]).toBeUndefined();
      committed[index] = await tool(index, 'canvas_apply', requests[index]);
    }
    expect(committed.map(result => result.status)).toEqual(['committed', 'committed']);
    expect(committed.map(result => result.revision).sort()).toEqual([initial.revision + 1, initial.revision + 2]);
    const retried = await Promise.all(requests.map((request, index) => tool(index, 'canvas_apply', request)));
    expect(retried.map(result => result.status)).toEqual(['duplicate', 'duplicate']);
    expect(retried.map(result => result.revision)).toEqual(committed.map(result => result.revision));
    const observations = await Promise.all(clients.map((_, index) =>
      tool(index, 'canvas_observe', { documentId: initial.id, includePng: false })));
    for (const observation of observations) {
      const document = observation.document as PixelDocument;
      expect(document.revision).toBe(initial.revision + 2);
      assets.forEach((asset, index) => {
        expect(document.pixelAssets[asset.id]).toMatchObject({
          id: asset.id, name: names[index], createdBy: actors[index].id,
        });
      });
    }
  });
});
