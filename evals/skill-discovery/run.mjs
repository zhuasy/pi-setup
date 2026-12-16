import { parseArgs } from 'node:util';
import { formatSkillsForPrompt } from '@earendil-works/pi-coding-agent';
import { probes, skills } from './fixture.mjs';

export const arms = ['eager', 'list', 'top1', 'top3'];
const stop = new Set('a an and at by for from how i in is it my of on or our the to use what which with'.split(' '));
const words = s => new Set(s.toLowerCase().match(/[a-z0-9]+/g)?.filter(w => !stop.has(w)));
const docs = skills.map(s => words(s.name + ' ' + s.description));

function search(query, k) {
  const scores = skills.map(() => 0);
  for (const term of words(query)) {
    const df = docs.filter(doc => doc.has(term)).length;
    const weight = Math.log((1 + docs.length) / (1 + df)) + 1;
    docs.forEach((doc, i) => { if (doc.has(term)) scores[i] += weight; });
  }
  return skills.map((skill, i) => ({ skill, score: scores[i] }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, k).map(row => row.skill);
}

export function surface(arm) {
  if (!arms.includes(arm)) throw Error('Choose --arm from ' + arms.join(', '));
  if (arm === 'eager') return { hint: formatSkillsForPrompt(skills) };
  const list = arm === 'list';
  const k = arm === 'top1' ? 1 : 3;
  const tool = {
    name: 'lookup',
    description: list ? 'List all available skills.' : `Search skill names and descriptions by keyword. Returns up to ${k} matches.`,
    parameters: {
      type: 'object', additionalProperties: false,
      properties: list ? {} : { query: { type: 'string' } }, required: list ? [] : ['query'],
    },
  };
  return {
    hint: '\n\nSpecialized instructions are available via lookup. Use the read tool to load a skill’s file when the task matches its description.',
    tool, lookup: args => list ? skills : search(args.query, k),
  };
}

// One unconditional lookup, no access to labels. Model-facing payloads, not wire envelopes.
export function audit(arm) {
  const { hint, tool, lookup } = surface(arm);
  const bytes = obj => Buffer.byteLength(JSON.stringify(obj));
  const upfront = Buffer.byteLength(hint) + (tool ? bytes(tool) : 0);
  const rows = probes.map(({ id, kind, prompt, required }) => {
    const args = arm === 'list' ? {} : { query: prompt };
    const matches = lookup ? lookup(args) : skills;
    const extra = lookup ? bytes({ name: tool.name, arguments: args }) + bytes(matches) : 0;
    const shown = matches.map(s => s.name);
    const missing = required.filter(name => !shown.includes(name));
    return { id, kind, shown, missing, extra };
  });
  const positives = rows.filter(r => r.kind !== 'negative');
  const negatives = rows.filter(r => r.kind === 'negative');
  const coverage = subset => subset.filter(r => !r.missing.length).length + '/' + subset.length;
  const total = probes.flatMap(p => p.required).length;
  const meanExtra = rows.reduce((n, r) => n + r.extra, 0) / rows.length;
  const summary = {
    arm, upfront, calls: lookup ? 1 : 0, meanExtra: +meanExtra.toFixed(1), meanBytes: +(upfront + meanExtra).toFixed(1),
    skillHits: (total - rows.flatMap(r => r.missing).length) + '/' + total,
    complete: coverage(positives),
    ...Object.fromEntries(['direct', 'indirect', 'ambiguous'].map(k => [k, coverage(positives.filter(r => r.kind === k))])),
    negativesShown: negatives.filter(r => r.shown.length).length + '/' + negatives.length,
  };
  return { summary, rows };
}

if (import.meta.main) {
  const { values: { model, arm, probe, json } } = parseArgs({ options: {
    model: { type: 'string' }, arm: { type: 'string' }, probe: { type: 'string' }, json: { type: 'boolean' },
  } });
  if (model !== undefined) {
    const task = probes.find(p => p.id === probe);
    if (!task || !arms.includes(arm) || !model) throw Error('Provide --model provider/id --arm ARM --probe ID');
    const { live } = await import('./behavior.mjs');
    console.log(JSON.stringify(await live(model, arm, task, surface(arm))));
  } else {
    if (probe !== undefined) throw Error('--probe requires --model');
    const results = (arm === undefined ? arms : [arm]).map(audit);
    if (json) console.log(JSON.stringify(results, null, 2));
    else {
      console.log('Offline declaration availability, not model accuracy. UTF-8 bytes per fresh task.');
      console.table(results.map(r => r.summary));
    }
  }
}
