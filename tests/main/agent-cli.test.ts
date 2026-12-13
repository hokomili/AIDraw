import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { createCliSession, type CliSession, type Data } from '@main/cli-session';
import { parseAgentCommand, runAgentCommand } from '@main/agent-cli';
import { listenForCli, connectCli } from '@main/cli-channel';

let profile: string;
let host: McpHost;
let session: CliSession;
let stop: (() => Promise<void>) | undefined;
beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'aidraw-cli-'));
  const documents = new DocumentService(new RecoveryJournal(join(profile, 'recovery')), 'test');
  host = new McpHost(documents, 'test', join(profile, 'port.json'));
  await host.initializeWorkspace();
  session = createCliSession(host, true, undefined, true);
});

afterEach(async () => {
  session.close();
  await stop?.();
  stop = undefined;
  await host.stop();
  await rm(profile, { recursive: true, force: true });
});

async function run(args: string[], input = '') {
  const results: Data[] = [];
  const code = await runAgentCommand(parseAgentCommand(['--cli', ...args])!, session,
    Readable.from([Buffer.from(input)]), async data => { results.push(data); });
  return { code, results };
}

const sprite = { tool: 'sprite_create', arguments: { name: 'Spark', rows: ['.x', 'xx'], colors: { x: '#FF5500' } } };
describe('AIDraw CLI without an MCP server', () => {
  it('creates and edits with typed references, stops at a conflict, and retains same-actor undo', async () => {
    const documentId = { $ref: 'spark.documentId' };
    const paint = { tool: 'paint_rows', arguments: { documentId, revision: { $ref: '0.revision' }, rows: ['x'], legend: { x: 1 } } };
    const result = await run(['run', '-'], JSON.stringify([{ ...sprite, as: 'spark' }, paint, paint, sprite]));
    expect(result.code).toBe(1);
    expect(result.results[0]).toMatchObject({ stoppedAt: 2, results: [
      { revision: 1 }, { revision: 2, affected: { x: 0, y: 0 } }, { status: 'conflict' },
    ] });
    const [first] = result.results[0].results as Data[];
    expect(first.images).toBeUndefined();
    const id = String(first.documentId);
    expect((await run(['undo', id])).results[0]).toMatchObject({ status: 'committed' });
    const observation = await run(['inspect', id, '--include-png', 'true']);
    expect(observation.results[0]).toMatchObject({ documentId: id, images: [{ mimeType: 'image/png' }] });
    expect(host.connection().url).toBeUndefined();
  });

  it('keeps a stream usable after malformed JSON, invalid fields and approval refusal', async () => {
    const result = await run(['stream'], ['{', JSON.stringify({ ...sprite, id: 2, actor: 'human' }),
      JSON.stringify({ tool: 'document_manage', arguments: { action: 'open', path: join(profile, 'toy.aidraw') } }),
      JSON.stringify({ id: 'done', tool: 'aidraw_help', arguments: { query: 'terrain' } }),
    ].join('\n'));
    expect(result.results).toMatchObject([
      { code: 2 }, { code: 2 }, { code: 3, result: { error: 'approval_required' } },
      { id: 'done', code: 0, result: { operationKinds: expect.arrayContaining(['pixel.wang-terrain.stroke']) } },
    ]);
  });

  it('connects to an engine without HTTP, delivers resource events and isolates identities', async () => {
    const events: string[] = [];
    stop = await listenForCli(profile, host);
    const remote = await connectCli(profile, true, uri => events.push(uri));
    try {
      const uri = 'aidraw://documents';
      const call = (tool: string, args: Data) => remote.execute({ tool, arguments: args });
      expect((await call('subscribe', { uri })).code).toBe(0);
      const created = await session.execute(sprite);
      const documentId = created.data.documentId;
      const resource = await call('read', { uri: `${uri}/${documentId}/manifest` });
      expect(JSON.parse(String(resource.data.text))).toMatchObject({ id: documentId, revision: 1 });
      expect(events).toContain(uri);
      expect((await call('unsubscribe', { uri })).code).toBe(0);
      const job = await call('document_export', { documentId, format: 'png', path: join(profile, 'test.png') });
      expect(job.data.status).toBe('waiting-for-user');
      const check = { tool: 'job_manage', arguments: { action: 'list' } };
      expect((await session.execute(check)).data.jobs).toEqual([]);
      expect((await remote.execute(check)).data.jobs).toHaveLength(1);
      expect(host.connection().url).toBeUndefined();
    } finally { remote.close(); }
    await stop();
    stop = undefined;
    await expect(access(join(profile, 'runtime', 'cli.json'))).rejects.toThrow();
  });

  it('leaves older modes alone and refuses ambiguous startup and invalid recipe references', async () => {
    expect(parseAgentCommand(['--batch', 'sprite.aidraw'])).toBeUndefined();
    expect(() => parseAgentCommand(['--cli', 'tools', '--mcp-bridge'])).toThrow();
    const result = await run(['run', JSON.stringify([sprite, { tool: 'canvas_observe', arguments: { documentId: { $ref: '0.__proto__' } } }])]);
    expect(result).toMatchObject({ code: 2, results: [{ stoppedAt: 1 }] });
  });
});
