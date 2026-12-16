import type { ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { Input, matchesKey, replaceControlCharacters, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { Type, type Static } from 'typebox';

const label = Type.String({ pattern: '^(?!.*[\\x00-\\x1f\\x7f-\\x9f])\\S(?:.*\\S)?$', maxLength: 80 });
const parameters = Type.Object({
  prompt: Type.String({ pattern: '\\S', maxLength: 300 }),
  options: Type.Array(label, { minItems: 1, maxItems: 8, uniqueItems: true }),
  multi: Type.Optional(Type.Boolean({ description: 'Allow multiple choices instead of one.' })),
});
const outputSchema = Type.Union([
  Type.Object({
    status: Type.Literal('answered'),
    selected: Type.Array(Type.String()),
    custom: Type.Optional(Type.String()),
  }),
  Type.Object({ status: Type.Literal('cancelled') }),
  Type.Object({ status: Type.Literal('unavailable') }),
]);
type Result = Static<typeof outputSchema>;

async function ask(
  { prompt, options, multi }: Static<typeof parameters>,
  ctx: ExtensionToolContext,
  signal?: AbortSignal,
): Promise<Result> {
  const cancelled = { status: 'cancelled' } as const;
  const unavailable = { status: 'unavailable' } as const;
  if (signal?.aborted) return cancelled;
  if (!ctx.hasUI || ctx.mode !== 'tui') return unavailable;

  const result = await ctx.ui.custom<Result | undefined>((tui, theme, keys, done) => {
    const input = new Input();
    input.focused = true;
    const picked = new Set<string>();
    let cursor = 0;
    let custom = '';
    let stage: 'pick' | 'write' | 'review' = 'pick';
    const selected = () => options.filter(label => picked.has(label));
    const cancel = () => done(cancelled);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();

    input.onEscape = () => { stage = 'pick'; };
    input.onSubmit = value => {
      custom = value.trim();
      if (custom && !multi) picked.clear();
      stage = custom ? 'review' : 'pick';
    };

    return {
      invalidate() {},
      dispose() { signal?.removeEventListener('abort', cancel); },
      handleInput(data) {
        if (signal?.aborted) return;
        if (stage === 'write') {
          input.handleInput(data);
          const clean = replaceControlCharacters(input.getValue());
          if (clean !== input.getValue()) input.setValue(clean);
        } else if (keys.matches(data, 'tui.select.cancel')) {
          return cancel();
        } else if (stage === 'review') {
          // A repeated Enter must never submit, and mouse events have no action.
          if (matchesKey(data, 's')) {
            return done({ status: 'answered', selected: selected(), ...(custom && { custom }) });
          }
          if (matchesKey(data, 'backspace')) stage = 'pick';
        } else if (keys.matches(data, 'tui.select.up')) {
          cursor = (cursor + options.length - 1) % options.length;
        } else if (keys.matches(data, 'tui.select.down')) {
          cursor = (cursor + 1) % options.length;
        } else if (matchesKey(data, 'space')) {
          const label = options[cursor];
          if (!picked.delete(label)) {
            if (!multi) {
              picked.clear();
              custom = '';
            }
            picked.add(label);
          }
        } else if (matchesKey(data, 't')) {
          input.setValue(custom);
          stage = 'write';
        } else if (keys.matches(data, 'tui.select.confirm') && (picked.size || custom)) {
          stage = 'review';
        }
        tui.requestRender();
      },
      render(width) {
        const review = stage === 'review';
        const title = review ? 'Review' : stage === 'write' ? 'Your answer' : multi ? 'Pick one or more' : 'Pick one';
        const lines = [theme.fg('accent', title) + '  ' + replaceControlCharacters(prompt)];
        let hint: string;
        if (stage === 'write') {
          hint = 'Enter Review   Esc Back';
        } else if (review) {
          lines.push(...selected().map(label => '  • ' + label));
          hint = 's Submit   Backspace Edit   Esc Cancel';
        } else {
          options.forEach((label, i) => {
            const row = (picked.has(label) ? '[x] ' : '[ ] ') + label;
            lines.push(i === cursor ? theme.fg('accent', '› ' + row) : '  ' + row);
          });
          hint = '↑↓ Move   Space Toggle   t Type answer   Enter Review   Esc Cancel';
        }
        if (custom && stage !== 'write') lines.push('  Other: ' + custom);
        const wrap = (line: string) => wrapTextWithAnsi(line, Math.max(1, width));
        return [
          ...lines.flatMap(wrap),
          ...(stage === 'write' ? input.render(width) : []),
          ...wrap(theme.fg('muted', hint)),
        ];
      },
    };
  }, { blocked: { kind: 'question', message: 'Waiting for your answer' } });
  return signal?.aborted ? cancelled : result ?? unavailable;
}

export default function choose(pi: ExtensionAPI) {
  if (process.env.PI_CHOOSER !== '1') return;
  pi.registerTool({
    name: 'choose',
    label: 'Choose',
    exposure: 'codemode',
    description:
      'Ask one preference question with short, distinct labels and a free-text alternative. ' +
      'Returns selected labels and/or custom text after review. Never use as authorization. ' +
      'Respect cancellation. If unavailable, ask in chat.',
    parameters,
    outputSchema,
    async execute(_id, args, signal, _update, ctx) {
      const session = ctx.signal;
      const abort = signal && session ? AbortSignal.any([signal, session]) : signal ?? session;
      const result = await ask(args, ctx, abort);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        details: undefined,
      };
    },
  });
}
