# Skill discovery: eager declarations or lazy lookup?

**Keep eager discovery by default.** Pi already defers reading skill bodies. For this
11-skill catalog, one keyword search capped at three results cut mean discovery
bytes by 73%, but left five of six indirect requests without their required
declaration. Listing everything recovered the same coverage as eager **only after
a guaranteed extra call**. This audit measures availability, not whether a model
will look, read the right file or solve the task. No runtime changes or live trials.

## Reproduce offline

From the repository root with its locked Pi 1.10 dependencies installed:

```sh
PI_OFFLINE=1 node evals/skill-discovery/run.mjs
PI_OFFLINE=1 node evals/skill-discovery/run.mjs --arm top3 --json
PI_OFFLINE=1 node --test evals/skill-discovery/run.test.mjs
```

The [fixture](fixture.mjs) is synthetic, not a scan of your machine. It models
overlapping Slack workflows plus terminal and diagram skills. Each of 24 prompts
starts fresh. Six are direct, six indirect and six ambiguous (including three
two-skill requests). Six negatives include misleading words like “Slack” and
“terminal”. Labels assume channel shorthand like #ops refers to Slack and use
the most specific workflow for single tasks. They are judgments, not usage data.

| Arm | Upfront B | Calls | Mean total B | Required hits | Complete | Direct | Indirect | Ambiguous | Negatives shown any |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| eager | 3,238 | 0 | 3,238 | 21/21 | 18/18 | 6/6 | 6/6 | 6/6 | 6/6 |
| list | 284 | 1 | 2,657 | 21/21 | 18/18 | 6/6 | 6/6 | 6/6 | 6/6 |
| top1 | 362 | 1 | 632.7 | 12/21 | 9/18 | 6/6 | 1/6 | 2/6 | 3/6 |
| top3 | 362 | 1 | 886 | 16/21 | 13/18 | 6/6 | 1/6 | 6/6 | 3/6 |

- **Exposure:** [Eager](run.mjs) uses Pi’s `formatSkillsForPrompt`. Lazy starts
  with a hint and lookup schema. The script always calls once, even on negatives.
  `list` returns all declarations. Search uses the prompt verbatim, summing
  inverse-document-frequency weights for distinct shared terms in names and
  descriptions. No stemming, expansion or zero-score padding; ties use catalog order.
- **Recall:** Required hits count prompt–skill pairs. Complete and its three
  breakdowns require *all* labeled skills on a positive prompt. Showing candidates
  on a negative is not a false read. For example, top3 returned nothing for
  `history` (“Who first suggested a freeze in #releases last Tuesday?”) but did
  return candidates for `spelling` (alphabetizing product names). See `--json`
  for every candidate, miss and additional byte count.
- **Bytes:** UTF-8 upfront plus compact JSON call (name and arguments) and JSON
  result, averaged across all 24 tasks. The list result alone is 2,341 B;
  its apparent 581 B total saving comes from replacing Pi’s XML and instructions
  with a shorter representation, not from postponing the same payload. Excludes
  shared instructions, prompt, read tool, skill bodies, protocol framing and
  replay across turns. Not tokens, latency, cost or a prediction for larger catalogs.

## Optional behavioral comparison (paid)

Only `--model` enables inference. With `PI_OFFLINE` unset, use a built-in
`openai/...` or `anthropic/...` model with its provider API key in the environment.
Each command runs **one** arm and probe. Repeat with the same model and probe,
changing just the arm; include indirect cases and negatives before reconsidering
the default.

```sh
node evals/skill-discovery/run.mjs --model openai/gpt-5-mini --arm eager --probe laptop
node evals/skill-discovery/run.mjs --model openai/gpt-5-mini --arm top3 --probe laptop
```

The [runner](behavior.mjs) uses a fresh Pi AI transcript, not a full agent.
It requests a plan, withholds labels and lets the model skip, repeat or rephrase
lookups. Only virtual skill reads (description stubs) and the arm’s lookup are
available. No shell, host file access, profile or saved login. Limit: five model
turns, 1,024 output tokens each, 90 seconds overall. Provider errors abort.
JSON reports calls, missing/extra reads, timing, tokens, cache reads and estimated
cost. Pass requires a finished text response, no tool errors and the exact set of
skill reads (none on negatives); plan quality is not graded. Offline tests exercise
the loop with scripted Pi faux replies, not model judgments.
