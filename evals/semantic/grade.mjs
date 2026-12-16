import { readFileSync } from 'node:fs';
import { cases } from './cases.mjs';
import { digestBytes, judgmentBytes } from './prompts.mjs';

// Evaluator-only. Nothing here is needed to produce a prompt.
const key = {
  fern: ['B', 'r9 r5 r8 r1'], slate: ['A', 'r9 r5 r8 r1'],
  bay: ['D', 'k2 k1 k3 k4 k9'], quartz: ['C', 'k2 k1 k3 k4 k9'],
  vale: ['D', 'm7 m4 m1 m8 m9'], lake: ['A', 'm7 m4 m1 m8 m9'],
};

export function grade(packet, text, digest) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > judgmentBytes ||
      (digest !== undefined && (typeof digest !== 'string' || !digest.trim() || Buffer.byteLength(digest) > digestBytes)))
    return { error: 'invalid or oversized response', pass: false };
  let answer;
  try { answer = JSON.parse(text); } catch { return { error: 'invalid JSON', pass: false }; }
  const { decision, evidence } = answer ?? {};
  if (Object.keys(answer ?? {}).length !== 2 || typeof decision !== 'string' ||
      !Object.hasOwn(packet.options, decision) || !Array.isArray(evidence) || !evidence.length ||
      new Set(evidence).size !== evidence.length ||
      !evidence.every(id => packet.records.some(r => r.id === id)))
    return { error: 'invalid judgment', pass: false };

  const [letter, ids] = key[packet.id];
  const expected = ids.split(' ');
  const correct = letter === decision;
  const exact = evidence.length === expected.length && expected.every(id => evidence.includes(id));
  const visible = digest === undefined || evidence.every(id => new RegExp('\\b' + id + '\\b').test(digest));
  return { correct, exact, visible, pass: correct && exact && visible };
}

// External blind trials: feed the untouched answer on stdin after collecting all replies.
if (import.meta.main) {
  const [id, phase, path] = process.argv.slice(2);
  const packet = cases.find(c => c.id === id);
  if (!packet || !(phase === 'direct' && !path || phase === 'parent' && path))
    throw Error('Expected CASE direct or CASE parent DIGEST_FILE');
  const result = grade(packet, readFileSync(0, 'utf8'), path ? readFileSync(path, 'utf8') : undefined);
  console.log(JSON.stringify(result));
  if (!result.pass) process.exitCode = 1;
}
