# Context evaluations

[Runtime guide](../../docs/runtime.md#working-context) · [History contract](../../docs/context-history.md) · [48 live coding trials and default decision](coding/README.md)

Use the [repository root](../../ARCHITECTURE.md#verification), the Node 24 version in [`.nvmrc`](../../.nvmrc) and `npm ci`. The runner selects the tools for each comparison without changing your profile. You don't need to export either experiment flag.

| Question | Where to start |
| --- | --- |
| Did history earn a place in the default profile? | [Native coding study](coding/README.md): **no**, keep it opt-in. |
| Are original messages still reachable after edits and compaction? | [Offline audit](#offline-checks) |
| Can a reader actually solve a task from those messages? | [Hard-mode replays](#hard-mode) |
| Will a model preserve and retrieve evidence on its own? | [Live comparisons](#live-comparisons-paid) |

## Offline checks

```sh
npm run check -- tests/context-history.test.mjs tests/context-folds.test.mjs tests/context-hard.test.mjs
node --import tsx evals/context/run.mjs --seed 1
node --import tsx evals/context/run.mjs --hard --seed 17
```

The basic [audit](run.mjs) uses four synthetic migration exchanges with noisy logs, similar deployment names, a user correction and a conflicting scheduler suggestion. It checks three detail questions: an exact receipt, the user's final choice and a join across two migrations. Every required value and source tag must appear together.

**Visible** means present in the active messages. **Reachable** also checks `load({ original: true })` and all saved folds where available. Active bytes count public text and checkpoint text, not tokens or cost. This is an exhaustive evidence check, not model accuracy.

| Basic arm | Preparation | Available evidence |
| --- | --- | --- |
| `full` | No edits | Visible transcript and load |
| `edit` | Current load/save edits | Active originals via load |
| `fold` | Same cuts and summaries plus source links | Load and zoom |
| `edit-compact` | Edit then fixed checkpoint | Retained tail |
| `fold-compact` | Fold then identical checkpoint | Tail and saved folds |

## Hard mode

[Incident fixtures](incidents.mjs) span 16 accounts, four partitions per shift and three handoffs. In each pair, **one field in the first shift changes**. Later records, question, row IDs and checkpoint text stay identical, but the required decision changes. Each task needs evidence from all three shifts.

| Probe | What a shortcut gets wrong |
| --- | --- |
| `invoice` | Replayed readings arrive after corrections. Choose the winning revisions, then apply the allowance once. |
| `rollback` | The newest successful build is incompatible. Another was withdrawn. Sequence and arrival order differ. |
| `limits` | Resolve field-level inheritance. A regional reset changes one field, not an entire policy. Ignore a newer tool recommendation. |
| `signoff` | A tool quotes an approval. Only the user's decisions for this service and release count. One history requires HOLD, the other SHIP. |

**Both histories must pass.** The [grader](hard.mjs) checks the structured value, the exact set of source IDs without duplicates, and an 8 KiB cumulative answer-phase tool-result budget. This includes Codemode wrappers, not data filtered inside scripts. UNKNOWN is counted separately from a wrong decision; it doesn't solve the task.

The offline command runs **40 replays**: four probes × two histories × five arms. A [scripted reference reader](reader.mjs) runs in Pi’s real Codemode worker without the answer key. Use `--hard --arm history` or `--hard --probe signoff` to narrow the run.

| Prepared arm | What the reader gets |
| --- | --- |
| `full` | Raw conversation, no compaction |
| `summary` | Lossy checkpoints only; expected to abstain |
| `store` | Original items saved per shift under known Codemode keys |
| `fold` | Links to each exchange, accessible via zoom |
| `history` | Paginated original branch messages without advance preparation writes |

All except `full` use three fixed Pi compaction entries, not model-generated summaries. `maxMemoryBytes` measures extra serialized edit and memory entries, not total disk or prompt size. The archive deliberately fits in the Codemode store; don't assume real logs will.

## Live comparisons (paid)

Only `--model` enables live inference. Choose a built-in Pi model with its provider key in the environment, or explicitly use a saved Pi login with a `pi:` prefix, for example `--model pi:openai-codex/gpt-6.3-astra`. The [runner](respond.mjs) uses the built-in model catalog, not custom overrides. Each phase has a fresh isolated session, a six-turn limit and a 90-second timeout. No shell, host file tools, MCP, user history or model helpers are exposed to the agent.

**Hard mode:** name exactly one arm and probe per command. A prepared pair runs two answer sessions. A blind pair (`--autonomous`) runs up to eight sessions: three preparation phases plus an answer per history. Start with one comparison:

```sh
node --import tsx evals/context/run.mjs --hard --model openai/gpt-5-mini \
  --autonomous --arm history --probe signoff --seed 17
```

Repeat with the same seed, probe and model, changing only the arm. The question is withheld during preparation. Each checkpoint covers the preparation scripts and replies as well. All arms can use ordinary Codemode storage under the shared key `desk`.

| Autonomous arm | Difference |
| --- | --- |
| `plain` | Current load/save tools |
| `reminder` | Plain plus an instruction to preserve original role and chronological order |
| `history` | Reminder plus read-only history |
| `fold` | Plain plus fold/zoom |

**Basic mode:** omit `--hard` for the smaller migration fixture. For example:

```sh
node --import tsx evals/context/run.mjs --model openai/gpt-5-mini --seed 1 --arm fold-compact --probe correction
```

Here, omitting `--arm` runs all five basic arms and omitting `--probe` runs all five probes. `--autonomous` restricts the choice to `edit-compact` and `fold-compact`, with one blind preparation phase. The probes are `receipt`, `correction`, `join`, `missing` (expect UNKNOWN) and `summary` (answerable without reopening the logs). The grader matches exact answers and source tags where requested.

### Interpreting live output

The runner emits JSON lines with answers, pass/fail, tool names (`!` indicates errors), timing, token usage and estimated prices. In hard mode the top-level token and price totals include preparation; the final line summarizes the pair. In basic mode add any nested `prep` metrics to the answer phase. A missing price doesn't prove a call was free. Provider failures stop the run rather than counting as memory failures.

Compare paired outcomes, unsupported decisions, retrieval overhead, cost and latency. If the model fails with full history, check reasoning before blaming memory. Seeds vary identifiers and record positions, not workload diversity. These stress tests complement the [coding study](coding/README.md); they do not measure how often native compaction occurs.
