import { parseArgs } from 'node:util';
import { arms, driver, fixture } from './fixture.mjs';
import { handoff, respond } from './respond.mjs';

// An exhaustive reader tests reachability, NOT whether an agent will find
// the evidence. Never give this reader or the gold answers to the model.
export async function audit(arm, seed) {
  const { manager, probes } = await fixture(arm, seed);
  const { call } = driver(manager);
  const { items } = await call('load');
  const originals = (await call('load', { original: true })).items;
  const checkpoint = manager.buildSessionProjection().messages.find(m => m.role === 'compactionSummary');
  const activeBytes = Buffer.byteLength([checkpoint?.summary ?? '', ...items.map(m => m.content)].join(''));
  const evidence = [...originals];
  if (arm.startsWith('fold')) {
    for (const { fold } of (await call('zoom')).items) {
      const children = (await call('zoom', { id: fold })).items;
      evidence.push(...children.filter(m => m.role));
    }
  }
  const backed = (rows, answer) => answer.match(/\S+ \S+/g).every(pair => {
    const [value, tag] = pair.split(' ');
    return rows.some(m => m.content.split('\n').some(line => line.includes('[' + tag + ']') && line.includes(value)));
  });
  const details = probes.filter(p => p.name !== 'missing' && p.name !== 'summary');
  return {
    arm, activeBytes,
    visible: details.filter(p => backed(items, p.answer)).length,
    reachable: details.filter(p => backed(evidence, p.answer)).length,
    detailProbes: details.length,
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    hard: { type: 'boolean' },
    model: { type: 'string' }, seed: { type: 'string', default: '1' },
    arm: { type: 'string' }, probe: { type: 'string' }, autonomous: { type: 'boolean' },
  } });
  if (values.hard) {
    const { hard } = await import('./hard.mjs');
    await hard(values);
  } else await basic(values);
}

async function basic({ model, seed, arm, probe, autonomous }) {
  const options = autonomous ? arms.filter(a => a.endsWith('-compact')) : arms;
  if (arm && !options.includes(arm)) throw Error('Choose --arm from ' + options.join(', '));
  const selected = arm ? [arm] : options;
  if (model === undefined) {
    if (probe || autonomous) throw Error('--probe and --autonomous require --model');
    console.log('Offline: exact evidence availability, not model accuracy. Bytes = active public text only.');
    console.table(await Promise.all(selected.map(a => audit(a, seed))));
  } else {
    const { probes } = await fixture('full', seed);
    if (probe && !probes.some(p => p.name === probe)) throw Error('Unknown probe: ' + probe);
    for (const p of probes) {
      if (probe && probe !== p.name) continue;
      for (const mode of selected) {
        const folds = mode.startsWith('fold');
        const { manager, prep } = autonomous ? await handoff(seed, folds, model) : await fixture(mode, seed);
        const result = await respond(manager, folds, p.question, model);
        const pass = !prep?.limited && result.answer === p.answer;
        console.log(JSON.stringify({ model, seed, arm: mode, probe: p.name, pass, prep, ...result }));
      }
    }
  }
}
