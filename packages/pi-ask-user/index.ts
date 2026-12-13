import type { ExtensionAPI, ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { picker, summary, type Answer, type Question } from './minimal.ts';

const text = Type.String({ minLength: 1 });
const points = Type.Optional(Type.Array(text, { maxItems: 3 }));
const fields = {
  context: Type.Optional(Type.String()),
  options: Type.Optional(
    Type.Array(
      Type.Object({ title: text, description: Type.Optional(Type.String()), pros: points, cons: points }),
    ),
  ),
  allowMultiple: Type.Optional(Type.Boolean({ description: 'Select any number of options.' })),
  allowFreeform: Type.Optional(Type.Boolean({ description: 'Allow a custom answer (default true).' })),
};
const parameters = Type.Object({
  question: Type.Optional(text),
  ...fields,
  questions: Type.Optional(
    Type.Array(Type.Object({ question: text, ...fields }), {
      minItems: 2,
      maxItems: 4,
      description: 'Independent questions. Top-level question is an optional heading.',
    }),
  ),
  allowComment: Type.Optional(Type.Boolean()),
  timeout: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 2147483647, description: 'Optional timeout in milliseconds.' }),
  ),
});

async function dialogs(
  ui: ExtensionUIContext,
  questions: Question[],
  comments: boolean,
  signal: AbortSignal,
) {
  const answers: Answer[] = [];
  for (const q of questions) {
    const title = [q.question, q.context].filter(Boolean).join('\n');
    const choices = q.options?.map((o) => o.title) ?? [];
    const selections: string[] = [];
    let other = !choices.length;
    while (choices.length) {
      if (signal.aborted) return null;
      const items = choices.map((s, i) => i + 1 + '. ' + s);
      if (q.allowMultiple) items.push('Select all');
      if (q.allowFreeform !== false) items.push('Other…');
      if (selections.length) items.push('Done');
      const selected = await ui.select(title, items, { signal });
      if (!selected) return null;
      if (selected === 'Done') break;
      if (selected === 'Select all') {
        selections.push(...choices);
        break;
      }
      if (selected === 'Other…') {
        other = true;
        break;
      }
      selections.push(...choices.splice(items.indexOf(selected), 1));
      if (!q.allowMultiple) break;
    }
    if (other) {
      const value = (await ui.input(title, 'Your answer', { signal }))?.trim();
      if (!value) return null;
      if (!selections.length) {
        answers.push({ kind: 'freeform', text: value });
        continue;
      }
      selections.push(value);
    }
    const comment = comments ? (await ui.input(title, 'Optional comment', { signal }))?.trim() : undefined;
    answers.push({ kind: 'selection', selections, ...(comment ? { comment } : {}) });
  }
  return answers;
}

export default function register(pi: ExtensionAPI) {
  pi.registerTool({
    name: 'ask_user',
    label: 'Ask User',
    exposure: 'codemode',
    executionMode: 'sequential',
    parameters,
    description:
      'Optional inline picker for single choice, multiple selections or 2–4 questions. Options can include pros and cons. Plain conversation needs no tool.',
    async execute(_id, input, caller, _update, ctx) {
      const { questions: batch, question, timeout, allowComment = false } = input;
      const questions = batch ?? [{ ...input, question: question ?? '' }];
      for (const q of questions) {
        if (!q.question.trim()) throw Error('Provide a nonempty question.');
        if (!q.options?.length && q.allowFreeform === false)
          throw Error('Provide options or enable freeform input.');
      }
      const signal = AbortSignal.any([
        ...(caller ? [caller] : []),
        ...(timeout ? [AbortSignal.timeout(timeout)] : []),
      ]);
      async function ask() {
        if (signal.aborted) return null;
        if (!ctx.hasUI) throw Error('No interactive UI. Ask in chat instead.');
        if (ctx.mode !== 'tui') return dialogs(ctx.ui, questions, allowComment, signal);
        let abort: (() => void) | undefined;
        try {
          return await ctx.ui.custom<Answer[] | null>((tui, theme, _keys, done) => {
            const view = picker(tui, theme, questions, allowComment, done, batch ? question : undefined);
            abort = () => done(null);
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) queueMicrotask(abort);
            return view;
          });
        } finally {
          if (abort) signal.removeEventListener('abort', abort);
        }
      }
      const answers = await ask();
      const cancelled = !answers || signal.aborted;
      const result = cancelled
        ? 'User cancelled the question'
        : batch
          ? 'User answers:\n' +
            questions.map((q, i) => i + 1 + '. ' + q.question + ' → ' + summary(answers[i])).join('\n')
          : 'User answered: ' + summary(answers[0]);
      const details = batch
        ? {
            kind: 'batch',
            questions,
            cancelled,
            answers: cancelled ? [] : answers.map((response) => ({ status: 'answered', response })),
          }
        : {
            question,
            context: input.context,
            options: input.options ?? [],
            response: cancelled ? null : answers[0],
            cancelled,
          };
      return { content: [{ type: 'text', text: result }], details };
    },
  });
}
