import type { ExtensionAPI, SessionEntry } from '@earendil-works/pi-coding-agent';

export function bashTimeout(value = process.env.PI_BASH_TIMEOUT_SECONDS) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 2147483 ? seconds : 120;
}

// Recap uses only visible messages from this branch. Never send the transcript to another model.
export function recap(entries: SessionEntry[]) {
  const lines: string[] = [];
  let failed = 0,
    calls = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.type !== 'message') continue;
    const m = entry.message;
    if (m.role === 'toolResult') {
      calls++;
      if (m.isError) failed++;
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (m.role === 'assistant' && lines.length) continue;
    const raw =
      typeof m.content === 'string'
        ? m.content
        : m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(' ');
    const text = raw.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, ' ').trim();
    if (text) {
      const limit = m.role === 'user' ? 200 : 480;
      lines.unshift(
        (m.role === 'user' ? 'Request: ' : 'Last reply: ') +
          (text.length > limit ? text.slice(0, limit) + '…' : text),
      );
    }
    if (m.role === 'user') break;
  }
  if (calls) lines.push('Tool calls: ' + calls + ' (' + failed + ' failed)');
  return lines.join('\n') || 'No recent messages on this branch.';
}

export default function sessionBasics(pi: ExtensionAPI) {
  pi.on('tool_call', (event) => {
    if (event.toolName !== 'bash') return;
    if (typeof event.input.command === 'string' && event.input.command.includes('\0')) {
      return {
        block: true,
        reason:
          'Bash command contains a NUL byte. Use String.raw for literal backslashes or tools.write for source files.',
      };
    }
    if (event.input.timeout === undefined) event.input.timeout = bashTimeout();
  });
  pi.registerCommand('recap', {
    description: 'Show the last request, reply excerpt and tool counts locally',
    handler: async (_, ctx) => {
      ctx.ui.notify(recap(ctx.sessionManager.getBranch()), 'info');
    },
  });
}
