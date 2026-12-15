import { test } from 'node:test';
import assert from 'node:assert/strict';
import { picker, type Question } from '../packages/tools/ask_user/minimal.ts';
const options = [{ title: 'One', pros: ['First'] }, { title: 'Two' }];
function setup(questions: Question[], comments = false) {
  const answers: unknown[] = [];
  const ui = picker(
    { requestRender() {} } as any,
    { fg: (_: string, s: string) => s, bold: (s: string) => s } as any,
    questions,
    comments,
    (a) => answers.push(a),
  );
  const click = (label: string) =>
    ui.handleMouse({
      type: 'click',
      button: 'left',
      x: 4,
      y: ui.render(90).findIndex((s) => s.includes(label)),
    } as any);
  return { ui, click, answers, key: ui.handleInput };
}
test('select all toggles only choices, then accept a custom answer alongside them', () => {
  const { ui, key, click, answers } = setup([{ question: 'Which?', options, allowMultiple: true }]);
  click('Select all');
  assert.equal(ui.render(90).filter((s) => s.includes('☑')).length, 3);
  click('Select all');
  click('Two');
  key('x');
  key(' ');
  key('y');
  key('\r');
  assert.equal(answers.length, 0);
  key('\r');
  assert.deepEqual(answers, [[{ kind: 'selection', selections: ['Two', 'x y'] }]]);
});
test('Enter, Space and click toggle without advancing until Next', () => {
  const { key, click, answers, ui } = setup([
    { question: 'Pick several', options, allowMultiple: true }, { question: 'Finish', options },
  ]);
  key('\r'); key('\x1b[B'); key(' ');
  assert.equal(ui.render(90).filter(s => s.includes('☑')).length, 3);
  click('One'); key('\r');
  assert.match(ui.render(90)[0], /1\/2/);
  click('Next'); click('Two');
  assert.deepEqual(answers, [[{kind:'selection', selections:['One','Two']}, {kind:'selection',selections:['Two']}] ]);
});
test('single click advances, previous page retains draft, last page submits', () => {
  const { ui, key, click, answers } = setup([
    { question: 'A?', options },
    { question: 'B?', options },
  ]);
  key('z');
  key('\r');
  assert.match(ui.render(90)[0], /2\/2/);
  key('\x1b[Z');
  assert.match(ui.render(90).join(''), /z/);
  click('One');
  click('Two');
  assert.deepEqual(answers, [
    [
      { kind: 'selection', selections: ['One'] },
      { kind: 'selection', selections: ['Two'] },
    ],
  ]);
});
test('inline comments, narrow details, and cancel', () => {
  const { ui, click, key, answers } = setup([{ question: 'A?', options }], true);
  assert.ok(ui.render(40).some((line) => line.trim() === 'First'));
  click('One');
  key('x');
  key('\r');
  assert.deepEqual(answers, [[{ kind: 'selection', selections: ['One'], comment: 'x' }]]);
  const other = setup([{ question: 'Answer' }]);
  other.key('x');
  other.key('\x1b');
  other.key('\x1b');
  assert.deepEqual(other.answers, [null]);
});
