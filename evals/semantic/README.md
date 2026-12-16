# Disposable reasoning: does a short handoff preserve a decision?

This is an evaluation, not an agent extension. Six synthetic incidents form three counterfactual pairs. Within each pair only one observation changes; the question, choices, record IDs and order stay fixed. Both decisions must be grounded. Cases exercise asynchronous cache key binding (`fern/slate`), conflicting release authority and rollback dependencies (`bay/quartz`), and replay identity versus accounting discrepancies (`vale/lake`).

| Arm | First completion | Second completion |
| --- | --- | --- |
| direct | Judge from question, options and records | none |
| isolated | Summarize question-relevant records without seeing options | Same judge prompt and options, with **only the digest** in place of records |

Each completion gets one new user message and a fixed system prompt, no history, tools, session ID, filesystem, retrieval, extensions or agent loop. The parent gets only visible text, never thinking blocks. The writer knows the question, not future answer choices. No other case, fixture ID, grade, key or reference answer enters a prompt. Isolation is at the Pi request boundary, not a provider-side privacy guarantee. The runner alternates arm order within each pair.

## What the pilot found

**Keep direct reasoning as the default.** In a [blinded subagent pilot](pilot.json), both routes got **6/6 decisions and exact source sets** (three complete pairs each). Digests reduced the six final judgment payloads from 12,208 to 7,955 UTF-8 bytes (35%), but required a separate writer to process all of the evidence first. No answer improved. The original packets are small and the decision criteria are explicit.

These were six fresh Pi subagents, not the single-case runner below. Each role (direct, digest, parent) was split into two batches of three unrelated cases, separating the counterfactual variants. The writers did not see choices, parents saw no original records, and no participant received the key. Task IDs were visible for batching. Participants were instructed not to use tools for reasoning; file writes were used to collect answers. Unlike the runner, isolation was instruction-based, with no enforced inference budgets or per-trial accounting. Counts use the individual JSON payloads, not batch framing, system prompts or total usage. This is not evidence of provider savings.

Re-score the saved judgments without inference:

```sh
node --test evals/semantic/pilot.test.mjs
```

## Offline

From the repository root with Node 24 and the existing Pi 1.10 dependencies:

```sh
PI_OFFLINE=1 node --test evals/semantic/smoke.test.mjs
```

This uses a native Pi faux provider and injected malformed/slow replies. It checks prompt separation, accounting, limits and grading. **Mock successes are not accuracy results.** No login or network is needed.

## Live (opt-in, may incur charges)

```sh
node evals/semantic/run.mjs --model openai/gpt-5-mini --pair fern
```

Use a built-in Pi provider/model with provider environment credentials. Only a `pi:` prefix opts into saved Pi authentication (e.g. `--model pi:openai-codex/gpt-6.3-astra`). Any defined `PI_OFFLINE` blocks live runs. Either member selects the pair (at most six completions); omit `--pair` for all three (at most 18). The same model handles every phase.

- Per completion: 8,192 UTF-8 bytes of system + user text, 60 s deadline with abort, 768 requested output tokens, zero requested retries. Reject reported output above the token cap, digest text over 900 bytes, judgment text over 384 bytes, empty output, unexpected content including tool calls, non-normal stops, missing token usage and malformed judgments. No repair or fallback. Failed digests skip the parent.
- JSON Lines: one row per arm/case with phase usage and elapsed time, then arm totals. Count **both** isolated calls, including failed attempts. `incomplete` flags missing accounting or error/abort; timeouts can leave provider charges unknown. Prices are Pi estimates; zero does not imply free. SDK/provider enforcement of retry, cancellation and generation settings varies. These are harness bounds, not a billing guarantee.
- `correct` scores the decision; `exact` checks the exact unordered set of source IDs; `visible` requires all parent citations to occur in the digest. Unknown IDs and duplicates are invalid. `supported` counts cases passing all three; `pairs` counts pairs where **both** pass. Errors stay in the denominator and cause nonzero runner exit; valid wrong decisions do not. Do not treat transport failures as reasoning evidence.
- Compare supported pairs, unsupported decisions, total tokens, cost and latency, not just final prompt size. This measures fidelity under a lossy handoff with an extra model call, not equal-compute performance. ID checks cannot verify faithful paraphrase. Three synthetic pairs do not establish a deployment benefit.

## Separate blinded trials

Use fresh, tool-free participants with no access to these files, tests, previous responses or scores. Supply only stdout of the relevant command. Keep each writer's raw output as its own digest file, without wrappers or edits:

```sh
node evals/semantic/prompts.mjs fern direct
node evals/semantic/prompts.mjs fern digest
node evals/semantic/prompts.mjs fern parent < digest.txt
```

Judges return a JSON object with `decision` (option letter) and `evidence` (array of original record IDs). After freezing all responses, the coordinator alone can score each:

```sh
node evals/semantic/grade.mjs fern direct < direct.txt
node evals/semantic/grade.mjs fern parent digest.txt < parent.txt
```

The standalone grader checks text and citations only. Enforce the one-shot, timeout, token and no-tool rules separately and record actual usage for every participant, including the writer. Keep these trials separate from Pi runner results.
