import { createReadStream } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { maxCommandBytes, refusal, requestSchema, type CliSession, type Data, type Reply } from './cli-session';

export const agentHelp = [
  'AIDraw agent CLI   (no MCP connection or editor required)',
  '  AIDraw --cli tools | schema TOOL | aidraw_help --query KEYWORD',
  '  AIDraw --cli TOOL [JSON | @file.json | -] [--field value ...]',
  '  AIDraw --cli create sprite --width 32 --height 32',
  '  AIDraw --cli list | inspect ID | apply edit.json | open PATH',
  '  AIDraw --cli save ID PATH | export ID PATH --format png',
  '  AIDraw --cli resources | read aidraw://documents',
  '  AIDraw --cli run recipe.json    JSON array of {"tool":"...", "arguments":{...}, "as":"name"}',
  '  AIDraw --cli stream             one JSON request per line with optional id',
  'Use {"$ref":"name.documentId"} in a recipe to reference an earlier result.',
  'Use --preview after or --include-png true to return base64 PNG images.',
  '--user-data-dir=<profile> selects the workspace. --live connects to its running engine.',
  '--trust-folder=<absolute path> grants standalone file access for this run only.',
  '--legacy selects the original nine tools. Exit 1 failure, 2 invalid input, 3 pending or uncertain.',
].join('\n');

const aliases: Record<string, [string, Data, ...string[]]> = {
  list: ['document_manage', { action: 'list' }],
  create: ['document_manage', { action: 'new' }, 'kind'],
  open: ['document_manage', { action: 'open' }, 'path'],
  save: ['document_manage', { action: 'save-as' }, 'documentId', 'path'],
  export: ['document_export', {}, 'documentId', 'path'],
  inspect: ['canvas_observe', {}, 'documentId'],
  apply: ['canvas_apply', {}],
  undo: ['history_manage', { action: 'undo' }, 'documentId'],
  redo: ['history_manage', { action: 'redo' }, 'documentId'],
  schema: ['schema', {}, 'name'],
  read: ['read', {}, 'uri'],
};

export interface AgentCommand {
  verb: string;
  args: string[];
  live: boolean;
  studio: boolean;
  discovery: boolean;
}

export function parseAgentCommand(argv: string[]): AgentCommand | undefined {
  const explicit = argv.includes('--cli');
  const args = argv.filter(arg => !arg.startsWith('--trust-folder=') && !['--cli', '--live', '--legacy'].includes(arg));
  if (!explicit && !(Object.hasOwn(aliases, args[0]) || ['tools', 'resources', 'run', 'stream'].includes(args[0]))) return;
  if (args.some(arg => ['--mcp-bridge', '--batch', '-b', '--quit-engine', '--headless', '--no-mcp'].includes(arg)
    || arg.startsWith('--write-mcp-connection='))) throw new Error('Choose one AIDraw startup mode.');
  const verb = !args.length || args.includes('--help') || args.includes('-h') ? 'help' : args.shift()!;
  if (verb === 'stream' && args.length) throw new Error('stream takes requests on stdin.');
  return { verb, args, live: argv.includes('--live'), studio: !argv.includes('--legacy'),
    discovery: ['tools', 'resources', 'schema', 'help', 'aidraw_help'].includes(verb) };
}

export async function* lines(input: Readable, limit = maxCommandBytes) {
  input.setEncoding('utf8');
  let pending = '';
  for await (const chunk of input) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf('\n', start);
      pending += chunk.slice(start, end < 0 ? undefined : end);
      if (pending.length > limit) throw new Error('CLI line too long.');
      if (end < 0) break;
      if (pending.trim()) yield pending;
      pending = '';
      start = end + 1;
    }
  }
  if (pending.trim()) yield pending;
}

async function readJson(source: string, stdin: Readable, limit: number) {
  if (source.trimStart().startsWith('[') || source.trimStart().startsWith('{')) return JSON.parse(source);
  const input = source === '-' ? stdin : createReadStream(source.replace(/^@/, ''));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > limit) throw new Error(`Input exceeds ${limit} bytes.`);
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
}

function flagValue(value: string): unknown {
  try { return JSON.parse(value); } catch { return value; }
}

async function parseInput({ verb, args }: AgentCommand, stdin: Readable) {
  const [tool, defaults, ...keys] = Object.hasOwn(aliases, verb) ? aliases[verb] : [verb, {}] as [string, Data];
  const input: Data = { ...defaults };
  const set = (key: string, value: unknown) => {
    if (Object.hasOwn(input, key) || key === '__proto__') throw new Error(`Duplicate or invalid field ${key}.`);
    input[key] = value;
  };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg.startsWith('--')) {
      const match = /^--([a-zA-Z][a-zA-Z0-9-]*)(?:=(.*))?$/s.exec(arg);
      if (!match) throw new Error(`Invalid option ${arg}.`);
      const value = match[2] ?? args[++index];
      if (value === undefined || (match[2] === undefined && value.startsWith('--'))) throw new Error(`${arg} needs a value.`);
      set(match[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()), flagValue(value));
    } else if (arg === '-' || arg.startsWith('@') || arg.trimStart().startsWith('{') || verb === 'apply') {
      const data = z.record(z.string(), z.unknown()).parse(await readJson(arg, stdin, maxCommandBytes));
      for (const [key, value] of Object.entries(data)) set(key, value);
    } else {
      const key = keys.shift();
      if (!key) throw new Error('Use inline JSON, @file.json, - for stdin, or --field value.');
      set(key, arg);
    }
  }
  return { tool, arguments: input };
}

const step = requestSchema.extend({ as: z.string().regex(/^[A-Za-z][\w-]*$/).optional() });
const streamRequest = requestSchema.extend({ id: z.union([z.string(), z.number()]).optional() });

function resolveFields(input: Data, prior: Map<string, Data>) {
  let budget = maxCommandBytes;
  function visit(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object') return value;
    if ('$ref' in value && typeof value.$ref === 'string' && Object.keys(value).length === 1) {
      const [name, ...path] = value.$ref.split('.');
      let result: unknown = prior.get(name);
      for (const key of path) {
        if (!result || typeof result !== 'object' || !Object.hasOwn(result, key)) throw new Error(`Missing reference ${value.$ref}.`);
        result = (result as Data)[key];
      }
      if (result === undefined) throw new Error(`Missing reference ${value.$ref}.`);
      budget -= Buffer.byteLength(JSON.stringify(result));
      if (budget < 0) throw new Error('Expanded arguments exceed 2 MiB.');
      return result;
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
  }
  return visit(input) as Data;
}

async function invoke(session: CliSession, tool: string, input: Data): Promise<Reply> {
  if (typeof input.path === 'string' && input.path.length && !isAbsolute(input.path)) input.path = resolve(input.path);
  return session.execute({ tool, arguments: input });
}

async function recipe(command: AgentCommand, stdin: Readable, session: CliSession): Promise<Reply> {
  if (command.args.length !== 1) throw new Error('run needs a JSON array, recipe file, or - for stdin.');
  const steps = z.array(step).min(1).max(10000).parse(await readJson(command.args[0], stdin, 16 * 1024 * 1024));
  const names = steps.flatMap(item => item.as ? [item.as] : []);
  if (new Set(names).size !== names.length) throw new Error('Recipe result names must be unique.');
  const prior = new Map<string, Data>();
  const results: Data[] = [];
  let bytes = 0;
  for (const [index, item] of steps.entries()) {
    if (bytes > 32 * 1024 * 1024) {
      return { code: 2, data: { results, stoppedAt: index, error: 'result_limit',
        message: 'Prior results exceed 32 MiB. Continue with stream for large outputs.' } };
    }
    let reply: Reply;
    try { reply = await invoke(session, item.tool, resolveFields(item.arguments, prior)); }
    catch (error) { reply = refusal(error); }
    results.push(reply.data);
    bytes += Buffer.byteLength(JSON.stringify(reply.data));
    if (reply.code) return { code: reply.code, data: { results, stoppedAt: index, tool: item.tool } };
    prior.set(String(index), reply.data);
    if (item.as) prior.set(item.as, reply.data);
  }
  return { code: 0, data: { results } };
}

export async function runAgentCommand(command: AgentCommand, session: CliSession, stdin: Readable, write: (data: Data) => Promise<void>) {
  if (command.verb === 'stream') {
    for await (const line of lines(stdin)) {
      let reply: Reply;
      let id: string | number | undefined;
      try {
        const request = streamRequest.parse(JSON.parse(line));
        id = request.id;
        reply = await invoke(session, request.tool, request.arguments);
      } catch (error) { reply = refusal(error); }
      await write({ id, code: reply.code, result: reply.data });
    }
    return 0;
  }
  let reply: Reply;
  try {
    if (command.verb === 'run') reply = await recipe(command, stdin, session);
    else {
      const request = await parseInput(command, stdin);
      const file = request.arguments.documentId;
      if (command.verb === 'inspect' && typeof file === 'string' && /\.aidraw$/i.test(file)) {
        const opened = await invoke(session, 'document_manage', { action: 'open', path: file });
        const ids = opened.data.documentIds;
        if (opened.code || !Array.isArray(ids) || ids.length !== 1) {
          await write(opened.data);
          return opened.code || 1;
        }
        request.arguments.documentId = ids[0];
      }
      reply = await invoke(session, request.tool, request.arguments);
    }
  } catch (error) { reply = refusal(error); }
  await write(reply.data);
  return reply.code;
}
