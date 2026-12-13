import type { CallToolResult, McpServer, ToolAnnotations } from '@modelcontextprotocol/server';
import { z } from 'zod';

type Data = Record<string, unknown>;
interface Definition {
  title?: string;
  description: string;
  inputSchema: z.ZodObject;
  outputSchema?: z.ZodObject;
  annotations: ToolAnnotations;
}
type Handler = (input: Data) => Promise<CallToolResult>;

/** One set of per-actor definitions. Only install() needs an MCP server. */
export class AgentTools {
  private readonly entries = new Map<string, { definition: Definition; handle: Handler }>();

  registerTool(name: string, definition: Definition, handle: Handler) {
    if (this.entries.has(name)) throw new Error(`Duplicate agent tool: ${name}`);
    this.entries.set(name, { definition, handle });
  }

  install(server: McpServer) {
    for (const [name, { definition, handle }] of this.entries) server.registerTool(name, definition, handle);
  }

  list() {
    return [...this.entries].map(([name, { definition: { description, annotations } }]) => ({ name, description, annotations }));
  }

  private get(name: string) {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`Unknown tool '${name}'. Use tools to list commands.`);
    return entry;
  }

  schema(name: string) {
    const { inputSchema, outputSchema, ...metadata } = this.get(name).definition;
    const options = { target: 'draft-7', unrepresentable: 'any' } as const;
    return { name, ...metadata, inputSchema: z.toJSONSchema(inputSchema, { ...options, io: 'input' }),
      outputSchema: outputSchema && z.toJSONSchema(outputSchema, options) };
  }

  async call(name: string, input: Data) {
    const { definition, handle } = this.get(name);
    const result = await handle(definition.inputSchema.parse(input));
    const text = result.content.find(block => block.type === 'text');
    const data: Data = result.structuredContent ?? JSON.parse(text?.text ?? '{}');
    const images = result.content.filter(block => block.type === 'image');
    if (images.length) data.images = images;
    return { data, isError: !!result.isError };
  }
}
