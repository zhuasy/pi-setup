// Public packets only. Substitute one observation, never a conclusion or a variant label.
function pair(ids, question, options, rows, change) {
  return ids.map((id, i) => ({
    id, question, options,
    records: Object.entries(rows).map(([id, text]) => ({ id, text: text.replace('%s', change[i]) })),
  }));
}

export const cases = [
  ...pair(['fern', 'slate'],
    'A caller saw the wrong currency on /quote. Which single patch restores isolation for all request interleavings without losing same-context reuse? Cite the pricing contract, deployed handler, key binding and effective process state.',
    {
      A: 'Include currency in the settled value key only.',
      B: 'Include currency in the in-flight key only.',
      C: 'Include currency in both keys; neither currently distinguishes it.',
      D: 'Keep the keys; delete pending entries on rejection as well as success.',
    }, {
      r4: 'Ops 18:03: purging Redis fixed it for me. Suggest adding currency to Redis prefix. Tested with one request.',
      r9: 'Pricing spec: a quote is immutable for (item, currency). Both are canonical, and compute receives them correctly. No other request field changes price.',
      r2: 'Deployment YAML defaults: LAYOUT=oak. PR description: "currency-aware dedup shipped".',
      r5: 'Built /quote JS: const [p,v]=keys(item,currency); if(done.has(v)) return done.get(v); if(!pending.has(p)) pending.set(p,compute(item,currency).then(x=>{done.set(v,x);return x}).finally(()=>pending.delete(p))); return pending.get(p); // both maps module-local, only caches',
      r7: 'Support: got USD twice for EUR, same SKU. Requests within one second of a USD lookup; browser waterfall lacks server start times.',
      r1: 'Running node /proc after overrides, unchanged since boot: POOL=blue; LAYOUT=%s; VERSION=54.',
      r6: 'Regional Redis config uses the old item-only prefix. Only /batch imports that adapter since v52.',
      r8: 'v54 keys(i,c): let slot=JSON.stringify([i,c]); return env.LAYOUT==="ash" ? [slot,i] : [i,slot]. Item codes never alias.',
      r3: 'Green pool test: two concurrent EUR requests used one computation. No assertions for cross-currency traffic.',
    }, ['oak', 'ash']),

  ...pair(['bay', 'quartz'],
    'Can the deployer drop orders.legacy_zone in west now? Pick the precise disposition. Cite governing policy, live target inventory, actual column use, signed exception and its current scope status.',
    {
      A: 'Block on the online writer until dual-write is disabled.',
      B: 'Proceed; no dependent target remains in the inventory.',
      C: 'Block on the rollback image; there is no effective exemption for it.',
      D: 'Proceed; the remaining dependency is exempt.',
    }, {
      k8: 'Release bot 15:42: ALL GREEN. It reads current pods and the latest ticket comment, not the rollback registry.',
      k2: 'Signed DB policy 7: no active or registered rollback target may reference the column. Only DB owner grants in the change ledger can exempt rollback targets. Bind by region and image digest. Later signed revocations subtract only the named scope. This is the entire gate.',
      k5: 'API owner 15:40: "We withdrew all waivers, I think." Forwards a screenshot of a rehearsal in east.',
      k9: 'Ledger seq 124, DB owner signed: revoke grant G for %s / sha:73 only. End of ledger.',
      k3: 'Attested SQL manifest by digest: sha:73 runs SELECT legacy_zone on cold start; sha:37 writes zone_id alone and never reads legacy_zone. No generated SQL or ORM fallback.',
      k7: 'Git main: orders.save still calls writeLegacy if DUAL_WRITE. Container tags were moved after the last production build.',
      k4: 'Ledger seq 119, DB owner signed grant G: exclude rollback sha:73 in west and east for this column drop until 18:00 UTC.',
      k1: 'Control plane 15:45 UTC today, exhaustive west inventory: writer and readers sha:37, rollback alias stable points to sha:73. No active migration jobs.',
      k6: 'Rollout planner 15:47: stable will point to sha:37 after tomorrow’s soak. Dry-run reports zero old readers.',
    }, ['east', 'west']),

  ...pair(['vale', 'lake'],
    'After a restart, invoice I6 shows a short payment. Under the documented retry contract, what happened, and which consumer change fixes it without changing producer semantics? Cite the identity contract, deployed transaction, original commit, disputed delivery and reconciliation.',
    {
      A: 'A fresh credit was suppressed. Deduplicate by (book, event) instead of event alone.',
      B: 'A replay was applied twice. Deduplicate by (book, event) instead of delivery ID.',
      C: 'A fresh credit was suppressed. Deduplicate by (invoice, amount) instead of event alone.',
      D: 'The disputed delivery was correctly suppressed. Repair the statement projection, not the consumer deduplication.',
    }, {
      m3: 'Postmortem draft: broker restarted; delivery IDs reset, so we probably consumed a duplicate. Recommend skipping anything with the same amount.',
      m7: 'Wire contract 3: event numbers increase independently per book. Same (book,event) is the same financial operation across deliveries. Multiple books can fund one invoice; distinct operations may have identical amounts.',
      m1: 'WAL before restart: committed delivery 92, book N, event 51, invoice I6, credit 80. No other credits or seen rows.',
      m6: 'dashboard query: invoice I6 credited 80; finance spreadsheet expects 160 based on two delivery receipts. Neither is a source of operation identity.',
      m4: 'Build in production: BEGIN; INSERT INTO seen(event) VALUES ($event) ON CONFLICT DO NOTHING RETURNING event; if row returned, increment balance by amount; COMMIT; ack. Sole uniqueness constraint is seen(event).',
      m8: 'Broker audit: only post-restart delivery 14, book %s, event 51, invoice I6, credit 80; ack observed. No unprocessed queue entries.',
      m2: 'PR 892 adds book to seen primary key. Staging replay test uses one book, different delivery IDs and expects a single credit.',
      m9: 'Reconciliation at same closed watermark: ledger balance 80; statement projection incorrectly displays 60 due to a known rounding bug. No opening balance, debits or fees. Fix the upstream ledger first if both are wrong.',
      m5: 'Pager bot: "Event 51 processed twice." Counts handler entries before transaction, not rows written.',
    }, ['N', 'S']),
];
