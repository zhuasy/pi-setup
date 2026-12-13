import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// Keep the normal Bash tool pipeline, including permission checks and cancellation.
const helper = `globalThis.sh = async (command, {timeout} = {}) => {
  const r = await tools.bash({command, ...(timeout === undefined ? {} : {timeout})});
  if (r.exit_code !== 0 || r.truncated) {
    const status = r.exit_code === 0 ? 'Shell output' : 'Shell exit ' + r.exit_code;
    const note = r.truncated ? ' truncated; ' + (r.full_output_path || 'reduce output') : '';
    throw new Error(status + note + ': ' + r.output.slice(-1000));
  }
  return r.output;
};`;

export function withShell(code: string) {
  if (!/\bsh\b/.test(code)) return code;
  const header = code.match(/^\/\/\s*@options:[^\n]*\n/)?.[0] ?? '';
  return header + helper + '\n' + code.slice(header.length);
}

export default function shell(pi: ExtensionAPI) {
  pi.on('tool_call', (event) => {
    if (event.toolName === 'codemode' && typeof event.input.code === 'string') {
      event.input.code = withShell(event.input.code);
    }
  });
}
