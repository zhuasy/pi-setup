import type { ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { checkCallback, withOffice } from './office-callback.ts';

const namespace = {
  name: 'office',
  description: 'Reducto Office: office.exec(file, callback, args), create and export.',
  instructions:
    'In codemode, office.exec(file, ({range}) => workbook.worksheets.getItemAt(0).getRange(range).values, {range}) runs remotely. No closures; pass JSON values as argument three. office.create({name,kind}) and office.export(file) are also available.',
};
const file = Type.String({ description: 'Office editor URL or file ID', minLength: 1 });
const agent = 'Pi';
const prefix = 'pi-office-result:';
const common = { namespace, exposure: 'codemode' as const };

type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Reply = { content: Block[]; structuredContent?: Record<string, unknown>; isError?: boolean };

async function call(ctx: ExtensionToolContext, action: string, args: Record<string, unknown>) {
  const { result, isError } = await ctx.executeTool(`mcp__reducto_office__${action}`, args, {});
  const reply = (result.structuredContent ?? result) as unknown as Reply;
  const lines = reply.content.filter((b) => b.type === 'text').map((b) => b.text);
  if (isError || reply.isError) throw Error(lines.join('\n') || `Office ${action} failed`);
  return { reply, lines };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
function output(value: Json) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    structuredContent: value,
    details: undefined,
  };
}

export default function office(pi: ExtensionAPI) {
  pi.on('tool_call', (event) => {
    if (event.toolName === 'codemode' && typeof event.input.code === 'string') {
      event.input.code = withOffice(event.input.code);
    }
  });
  pi.registerTool({
    ...common,
    name: 'office__create',
    label: 'Create Office file',
    description: 'Create a blank live document. Returns its editor URL and ID.',
    parameters: Type.Object({
      name: Type.String({ minLength: 1 }),
      kind: Type.String({ enum: ['docx', 'pptx', 'xlsx'] }),
    }),
    outputSchema: Type.Object({ url: Type.String(), id: Type.String() }),
    reachesTools: () => ['mcp__reducto_office__create_file'],
    async execute(_id, { name, kind }, _signal, _update, ctx) {
      const { reply, lines } = await call(ctx, 'create_file', { name, kind, blank: true, agent });
      const data = reply.structuredContent ?? JSON.parse(lines[0]);
      if (!data.appUrl || !data.fileId)
        throw Error('Office created a file but returned no editor link. Check list_files before retrying.');
      return output({ url: String(data.appUrl), id: String(data.fileId) });
    },
  });
  pi.registerTool({
    ...common,
    name: 'office__exec',
    label: 'Office JavaScript',
    description:
      'Run a JS body on the live doc, workbook or presentation. Return JSON-safe data. Edits save immediately, even before errors. Optional intent is visible to collaborators. No retries or caching.',
    parameters: Type.Object({
      file,
      code: Type.String({ minLength: 1 }),
      intent: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    }),
    outputSchema: Type.Unknown(),
    reachesTools: () => ['mcp__reducto_office__exec'],
    async execute(_id, { file, code, intent }, _signal, _update, ctx) {
      checkCallback(code);
      const { reply, lines } = await call(ctx, 'exec', {
        fileId: file,
        agent,
        intent: intent ?? 'Run Office script',
        code: `const __piValue = await (async () => {\n${code}\n})();\nreturn '${prefix}' + JSON.stringify({value: __piValue ?? null});`,
      });
      const index = lines.findLastIndex((line) => line.startsWith(prefix));
      if (index < 0)
        throw Error(
          `No structured return from Office. Changes may have been saved. ${lines.join('\n').slice(0, 500)}`,
        );
      let value: Json;
      try {
        ({ value } = JSON.parse(lines.splice(index, 1)[0].slice(prefix.length)));
      } catch {
        throw Error(
          'Office returned incomplete JSON. Check for saved edits before retrying; return less data.',
        );
      }
      const images = reply.content.filter((b) => b.type === 'image');
      return output(images.length || lines.length ? { value, logs: lines, images } : value);
    },
  });
  pi.registerTool({
    ...common,
    name: 'office__export',
    label: 'Export Office file',
    description: 'Get fresh short-lived download links. Keep signed links private.',
    parameters: Type.Object({ file }),
    outputSchema: Type.Object({ url: Type.String(), pdfUrl: Type.Optional(Type.String()) }),
    reachesTools: () => ['mcp__reducto_office__export'],
    async execute(_id, { file }, _signal, _update, ctx) {
      const { reply, lines } = await call(ctx, 'export', { fileId: file });
      const data = reply.structuredContent ?? JSON.parse(lines[0]);
      if (!data.url) throw Error('Office returned no download URL');
      return output({ url: String(data.url), ...(data.pdfUrl ? { pdfUrl: String(data.pdfUrl) } : {}) });
    },
  });
}
