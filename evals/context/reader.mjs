import * as ai from '@earendil-works/pi-ai';

// This function runs INSIDE Codemode. It only sees the public question and
// whatever the selected memory interface returns. No seed or scoring key.
async function readDesk(question, arm) {
  const rows = [];
  function ingest(items) {
    for (const m of items) {
      if (!['user', 'toolResult'].includes(m.role) || !m.content.startsWith('[')) continue;
      for (const row of JSON.parse(m.content)) rows.push({ ...row, author: m.role });
    }
  }
  if (arm === 'history') {
    let before;
    const pages = [];
    do {
      const page = await tools.context.history(before ? { before } : {});
      pages.push(page.items);
      before = page.nextBefore;
    } while (before);
    for (const items of pages.reverse()) ingest(items);
  } else ingest((await tools.context.load()).items);
  if (arm === 'plain') ingest(load('desk'));
  if (arm === 'store') for (const i of [0, 1, 2]) ingest(load('shift' + i));
  if (arm === 'fold') {
    for (const f of (await tools.context.zoom()).items) {
      ingest((await tools.context.zoom({ id: f.fold })).items);
    }
  }

  const account = question.match(/org-\w+/)[0];
  const route = rows.find(r => r.kind === 'route' && r.account === account && r.env === 'prod');
  if (!route) return 'UNKNOWN';
  const ledger = rows.filter(r => r.ledger === route.ledger);
  const service = rows.filter(r => r.service === route.service);
  const sources = [route.id];
  let value;
  if (question.includes('Reconcile')) {
    const tariff = ledger.find(r => r.kind === 'tariff');
    const days = new Map();
    for (const row of ledger.filter(r => r.kind === 'usage')) {
      if (!days.has(row.day) || row.rev > days.get(row.day).rev) days.set(row.day, row);
    }
    const units = [...days.values()].reduce((sum, d) => sum + d.units, 0);
    sources.push(tariff.id, ...[...days.values()].map(d => d.id));
    value = { units, cents: (units - tariff.free) * tariff.cents };
  } else if (question.includes('deployment')) {
    const withdrawn = service.filter(r => r.kind === 'withdraw');
    const cap = service.find(r => r.kind === 'ceiling');
    const deploy = service.filter(r => r.kind === 'deploy' && r.status === 'ok' && r.seq <= cap.maxSeq &&
      !withdrawn.some(w => w.build === r.build)).sort((a,b) => b.seq - a.seq)[0];
    sources.push(cap.id, deploy.id, ...withdrawn.map(r => r.id));
    value = { service: route.service, build: deploy.build };
  } else if (question.includes('region limits')) {
    const region = question.match(/(east|west) region/)[1];
    const rules = service.filter(r => r.kind === 'limit' && r.author === 'user').sort((a,b) => b.rev - a.rev);
    value = {};
    for (const field of ['workers', 'timeout']) {
      const local = rules.find(r => r.region === region && field in r);
      const effective = local[field] === null ? rules.find(r => r.region === '*' && field in r) : local;
      value[field] = effective[field];
      sources.push(local.id, effective.id);
    }
  } else {
    const missing = [];
    for (const team of ['finance', 'ops', 'privacy']) {
      const decision = service.findLast(r => r.kind === 'sign' && r.author === 'user' &&
        r.release === route.release && r.team === team);
      if (decision) sources.push(decision.id);
      if (decision?.decision !== 'yes') missing.push(team);
    }
    value = { decision: missing.length ? 'HOLD' : 'SHIP', missing };
  }
  return JSON.stringify({ value, sources: [...new Set(sources)] });
}

// A scripted reader establishes a solvability ceiling, not model accuracy.
export function reader(question, arm) {
  const mock = ai.fauxProvider({ tokensPerSecond: 1000000 });
  const code = 'return await (' + readDesk.toString() + ')(' + JSON.stringify(question) + ',' + JSON.stringify(arm) + ')';
  mock.setResponses([
    ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' }),
    ctx => {
      const result = ctx.messages.at(-1);
      if (result.isError) throw Error(JSON.stringify(result.content));
      return ai.fauxAssistantMessage(result.content.at(-1).text);
    },
  ]);
  return mock;
}
