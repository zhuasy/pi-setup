# Evaluations

[← README](../README.md) · [Run the checks](../ARCHITECTURE.md#verification)

| Question | Decision | Evidence |
| --- | --- | --- |
| Should Pi be able to look behind compaction by default? | Keep [read-only history](../docs/runtime.md#read-only-history-opt-in) opt-in. It helped when logs disappeared before a handoff. | [24 matched coding pairs](context/coding/README.md) · [Synthetic replays](context/README.md) |
| Should Pi search for skills instead of listing them? | Keep the descriptions available. The top three keyword matches missed the required skill on five of six indirect requests. | [Discovery coverage, not model accuracy](skill-discovery/README.md) |
| Should a separate model summarize the evidence first? | No default handoff. Both approaches got all six decisions right; the digest needed another model call. | [Counterfactual cases and grades](semantic/README.md) |
| Can the terminal keep the same passage in view? | Ship the [fullscreen adapter](../packages/src/ui/reading-position.ts). The two Pi core patches are separate experiments. | [Terminal replay, benchmarks and patches](rendering/README.md) |

Run `npm ci` and `npm run check` from the repository root with Node 24. The suite uses offline fixtures. It includes the discovery and reasoning smoke tests and, on Linux with Python 3, an interactive Pi terminal replay.

The context benchmarks and upstream patch comparisons have separate instructions. Live model runs are optional, require credentials and can incur charges.
