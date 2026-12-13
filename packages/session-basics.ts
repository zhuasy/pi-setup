import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export function bashTimeout(value = process.env.PI_BASH_TIMEOUT_SECONDS) {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 2147483 ? seconds : 120;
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
}
