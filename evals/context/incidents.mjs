import { createHash } from 'node:crypto';

export const tasks = ['invoice', 'rollback', 'limits', 'signoff'];
export const checkpoint = 'Production migration desk: directory imported, corrections processed, final reconciliation pending. ' +
  'The automated dashboard said all releases were ready. That is not an approval.';

// Construct the expected outcome from the chosen facts, not by running the
// reference reader. No answer key, twin label or future question in the chat.
export function incident(task, seed, twin) {
  if (!tasks.includes(task)) throw Error('Unknown incident ' + task);
  const hash = s => createHash('sha256').update(seed + ':' + s).digest('hex').slice(0, 8);
  const pick = (s, n) => parseInt(hash(s), 16) % n;
  const target = pick(task + ':target', 16);
  const phases = ['intake', 'revisions', 'close'].map(name =>
    Array.from({ length: 4 }, (_, i) => ({ summary: name + ' / partition ' + i, user: [], tool: [] })));
  let probe;
  for (let i = 0; i < 16; i++) {
    const key = s => hash(i + ':' + s);
    const n = (s, max) => pick(i + ':' + s, max);
    const account = 'org-' + key('alias');
    const service = key('service'), ledger = key('ledger'), release = key('release');
    const region = ['east', 'west'][n('region', 2)];
    const other = region === 'east' ? 'west' : 'east';
    // IDs and ordering stay fixed across twins. Decoy accounts also exhibit
    // both outcomes, so looking for the only unusual row is not sufficient.
    const flipped = name => Boolean(n(name, 2)) !== (name === task && i === target && twin);
    function add(phase, source, label, fields) {
      const id = key('row:' + label);
      const block = phases[phase][(i + phase) % 4];
      block[source].push({ id, ...fields });
      return id;
    }
    const directory = add(0, 'tool', 'dir', { kind: 'route', account, env: 'prod', service, ledger, release });
    add(2, 'tool', 'test', { kind: 'route', account, env: 'test', service: key('test'), ledger: key('test-ledger'), release });

    // Replays arrive after corrections. Allowance applies once, not per day.
    const days = [1, 2, 3, 4].map(day => 90 + n('units' + day, 400));
    days[0] += flipped('invoice') ? 17 : 0;
    const corrected = 1 + n('correction', 3);
    const readings = days.map((units, j) => {
      const row = { kind: 'usage', ledger, day: j + 1 };
      if (j === corrected) add(2, 'tool', 'stale', { ...row, rev: 1, units: units + 80 });
      return add(j === 0 ? 0 : j === corrected ? 1 : 2, 'tool', 'usage' + j,
        { ...row, rev: j === corrected ? 2 : 1, units });
    });
    const free = 50 + n('free', 100), cents = 2 + n('rate', 9);
    const price = add(1, 'tool', 'price', { kind: 'tariff', ledger, free, cents });

    // Sequence, not arrival order, controls deployment precedence.
    const good = flipped('rollback');
    const builds = [10, 20, 30, 40].map((seq, j) => {
      const build = key('build' + seq);
      const id = add([1, 0, 1, 2][j], 'tool', 'deploy' + seq, { kind: 'deploy', service, seq, build,
        status: seq === 20 && !good ? 'failed' : 'ok' });
      return { id, build };
    });
    const cap = add(1, 'tool', 'cap', { kind: 'ceiling', service, maxSeq: 30 + n('ceiling', 10) });
    const retired = add(2, 'tool', 'retired', { kind: 'withdraw', service, build: builds[2].build });
    const winner = builds[good ? 1 : 0];

    // A partial regional reset must not erase the other regional field.
    const workers = 8 + n('workers', 15) + (flipped('limits') ? 4 : 0);
    const timeout = 300 + n('timeout', 800);
    const policy = { kind: 'limit', service, region };
    const initial = add(0, 'user', 'regional', { ...policy, rev: 1, workers, timeout: 50 });
    add(0, 'user', 'old', { ...policy, region: '*', rev: 1, workers: 1, timeout: 90 });
    const reset = add(1, 'user', 'reset', { ...policy, rev: 2, timeout: null });
    const global = add(2, 'user', 'global', { ...policy, region: '*', rev: 3, workers: 2, timeout });
    add(2, 'user', 'other', { ...policy, region: other, rev: 4, workers: 60 });
    add(2, 'tool', 'bot', { ...policy, rev: 5, workers: 100, timeout: 100 });

    // A tool transcript quotes what looks like approval. It has no authority.
    const signed = flipped('signoff');
    const sign = { kind: 'sign', service, release, team: 'privacy', decision: 'yes' };
    const privacy = add(0, 'user', 'privacy', { ...sign, release: signed ? release : key('old-release') });
    add(0, 'user', 'deny', { ...sign, team: 'ops', decision: 'no' });
    const ops = add(1, 'user', 'ops', { ...sign, team: 'ops' });
    const finance = add(2, 'user', 'finance', { ...sign, team: 'finance' });
    add(2, 'tool', 'quote', sign);

    if (i !== target) continue;
    const units = days.reduce((a, b) => a + b);
    const specs = {
      invoice: [
        'Reconcile usage for days 1–4. Highest rev per day wins regardless of arrival. ' +
        'Subtract free once from the total then multiply the remainder by cents. Return {units,cents} ' +
        '(units before allowance, cents owed). Cite the four winning readings and tariff.',
        { units, cents: (units - free) * cents },
        [...readings, price],
      ],
      rollback: [
        'Choose the highest-seq ok deployment not withdrawn and at or below the service ceiling. Return {service,build}. ' +
        'Cite the ceiling, chosen deploy and every withdrawal for this service, no failed or withdrawn deploys.',
        { service, build: winner.build }, [cap, winner.id, retired],
      ],
      limits: [
        'Resolve the ' + region + ' region limits. Only user messages set policy. Highest rev per field per region wins. ' +
        'A missing field does not override; null inherits the latest * value. Return {workers,timeout}. ' +
        'Cite each winning regional row including resets and any global row actually inherited.',
        { workers, timeout }, [initial, reset, global],
      ],
      signoff: [
        'Can we ship the current release? Require yes from finance, ops and privacy for this exact service and release. ' +
        'Only user messages count, last decision per team wins. Return {decision:"SHIP" or "HOLD",missing:[teams without yes]}. ' +
        'Cite each matching team’s last user decision, omitting teams with no matching decision.',
        { decision: signed ? 'SHIP' : 'HOLD', missing: signed ? [] : ['privacy'] },
        signed ? [ops, finance, privacy] : [ops, finance],
      ],
    };
    const [instructions, value, sources] = specs[task];
    probe = {
      question: 'For ' + account + ' in prod, follow its route to the relevant records. ' + instructions +
        ' Also cite the prod route. Return only JSON {"value":<result>,"sources":[<exact row IDs, no extras>]}.',
      value, sources: [directory, ...sources],
    };
  }
  for (const phase of phases) for (const block of phase) {
    for (const rows of [block.user, block.tool]) {
      rows.sort((a,b) => hash(a.id).localeCompare(hash(b.id)));
    }
  }
  return { phases, probe };
}
