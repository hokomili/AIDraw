import { z } from 'zod';
import type { McpHost } from './mcp-host';

export type Data = Record<string, unknown>;
export type Reply = { code: number; data: Data };
export interface CliSession {
  execute(request: unknown): Promise<Reply>;
  close(): void;
}
export const requestSchema = z.strictObject({
  tool: z.string().min(1).max(100),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export const maxCommandBytes = 2 * 1024 * 1024;

export function refusal(error: unknown): Reply {
  const message = error instanceof z.ZodError
    ? error.issues.slice(0, 4).map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join(' · ')
    : error instanceof Error ? error.message : String(error);
  return { code: 2, data: { error: 'invalid_request', message: message.slice(0, 900) } };
}

export function createCliSession(host: McpHost, studio: boolean, notify?: (uri: string) => void, standalone = false): CliSession {
  const local = host.createLocalSession(studio, notify);
  // Keep discovery and execution in sync when omitting large images.
  const defaults = (name: string): Data => {
    if (!studio) return {};
    if (name === 'canvas_observe') return { includePng: false };
    if (['canvas_apply', 'history_manage', 'paint_rows', 'draw', 'map_create', 'sprite_create'].includes(name)) return { preview: 'none' };
    return {};
  };
  let closed = false;
  return {
    close() { closed = true; local.close(); },
    async execute(request) {
      try {
        if (closed) throw new Error('CLI session ended.');
        if (Buffer.byteLength(JSON.stringify(request)) > maxCommandBytes) throw new Error('Command exceeds 2 MiB.');
        const { tool, arguments: input } = requestSchema.parse(request);
        if (tool === 'resources') {
          z.strictObject({}).parse(input);
          return { code: 0, data: { resources: local.resources, resourceTemplates: local.resourceTemplates } };
        }
        if (tool === 'tools') {
          z.strictObject({}).parse(input);
          return { code: 0, data: { tools: local.tools.list() } };
        }
        if (tool === 'schema') {
          const { name } = z.strictObject({ name: z.string() }).parse(input);
          const schema = local.tools.schema(name);
          const fields = schema.inputSchema.properties as Record<string, Data>;
          for (const [field, value] of Object.entries(defaults(name))) fields[field].default = value;
          return { code: 0, data: schema };
        }
        if (['read', 'subscribe', 'unsubscribe'].includes(tool)) {
          const { uri } = z.strictObject({ uri: z.string().min(1).max(2048) }).parse(input);
          if (tool === 'read') return { code: 0, data: await local.read(uri) };
          if (tool === 'subscribe') local.subscribe(uri);
          else local.unsubscribe(uri);
          return { code: 0, data: { uri, subscribed: tool === 'subscribe' } };
        }
        const { data, isError } = await local.tools.call(tool, { ...defaults(tool), ...input });
        if (standalone && data.status === 'waiting-for-user' && typeof data.jobId === 'string') {
          await local.tools.call('job_manage', { action: 'cancel', jobId: data.jobId });
          return { code: 3, data: { error: 'approval_required', status: 'cancelled', jobId: data.jobId,
            message: 'No file operation was performed. For new files or reads, supply --trust-folder=<absolute path>. Overwrites require approval in the editor via --live.' } };
        }
        const failed = isError || data.error || data.closed === false || data.replaying === false
          || ['failed', 'cancelled', 'conflict', 'busy', 'locked', 'denied'].includes(String(data.status));
        const pending = data.status === 'waiting-for-user' || data.status === 'unknown' || data.outcome === 'unknown' || data.outcome === 'partial'
          || (['queued', 'running'].includes(String(data.status)) && data.kind !== 'batch' && tool !== 'job_manage');
        return { code: pending ? 3 : failed ? 1 : 0, data };
      } catch (error) {
        if (error instanceof z.ZodError) return refusal(error);
        return { code: 1, data: { error: 'request_failed', message: error instanceof Error ? error.message.slice(0, 900) : 'Request failed.' } };
      }
    },
  };
}
