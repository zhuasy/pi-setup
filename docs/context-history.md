# Read-only history: API and guarantees

[Working context](runtime.md#working-context) · [Enable history](setup.md#optional-context-tools) · [Implementation](../packages/tools/context/sources.ts) · [Coding trial results](../evals/context/coding/README.md)

**Opt-in, not a default.** Launch `PI_CONTEXT_HISTORY=1 pi` to inspect eligible branch messages even after compaction. For example, check what a user actually approved rather than relying on a tool that quoted them. No advance bookmark or fold is required.

In [48 live coding attempts](../evals/context/coding/README.md), history helped when an incident export had disappeared and the summary omitted the exact row. With a prepared handoff or full context, it added no correct outcomes. The default profile keeps `load()`, `save()` and Pi’s native compaction.

## What each tool owns

| Call | Reads | Can change future context? |
| --- | --- | --- |
| `load()` | Active working copy | Only through `save()` |
| `load({ original: true })` | Originals of recoverable **active** messages | Only through `save()` |
| `history()` | Original public messages on this branch, including **before compaction** | No. It returns data to the script. |

### 1. Source and scope

- Use Pi's existing session log. Freeze the current session and branch leaf at the same request boundary as `load()`. Include the current user request, not the in-flight assistant call or its result. Repeated reads in a turn see the same snapshot.
- Walk ancestors of that leaf only. A fork sees shared ancestors and its own changes, never a sibling's entries. No arbitrary session, file, branch, or subagent selector. A known ID is not permission to read it.
- Return originals in **append order**, not working-copy order or timestamp order. Preserve IDs across edits, folds, repeated compactions and reloads of the same branch. Working-copy edits and omissions made with history enabled do not delete evidence. A fold label or compaction summary is not an original message.
- Apply Pi's visibility and recovery rules **before** pagination and ID lookup. Never revive attempts suppressed by retry/overflow recovery, explicitly redacted entries or restricted material. Distinguish our reversible omissions from Pi's exclusions; if an omission's ownership is ambiguous, exclude it. Do not expose the raw branch object. Pi 1.10 does not record edit ownership. Successful saves and folds with history enabled therefore record a marker containing the exact ordered IDs of their edits. The reader skips sources with unmarked edits (including legacy edits) rather than guessing.

### 2. Minimal Codemode contract

Pi registers `context__history` for Codemode only. It is not a top-level model tool. Within a script, call `tools.context.history()`:

```ts
declare function history(
  args?: { before?: string; limit?: number } | { id: string; offset?: number }
): Promise<{ items: Source[]; nextBefore: string | null }>

type Source = {
  id: string                       // existing Pi message entry ID
  role: 'user' | 'assistant' | 'toolResult'
  ordinal: number                  // 1-based position in eligible branch history
  content: string                  // original public text, never a generated summary
  offset: number                   // start of this text slice, normally 0
  nextOffset: number | null        // null means end of this recorded text
  imageCount: number               // attachments indicated, not returned
  calls?: { id: string; name: string }[]  // assistant calls
  tool?: string                    // result's tool name
  callId?: string                  // result's provider call ID
  ownerId?: string                 // result's originating assistant entry, if known
}
```

- **Browse:** no arguments selects the newest page, oldest to newest within the page. Default 100 messages, integer range 1–500. `before` is an exclusive message ID. Pass `nextBefore` unchanged for the next older page; it is the first returned ID if older messages exist, otherwise `null`. Empty history returns `{items: [], nextBefore: null}`.
- **Inspect:** `{id}` returns exactly one eligible source, with `nextBefore: null`. For long messages, repeat with the same ID and the returned `nextOffset`. Never force a whole transcript read to verify one citation.
- **Bound output:** at most 65,536 UTF-16 code units of public text per response. In browse mode, stop before adding a message that would exceed the budget. If the newest eligible message alone exceeds it, return its first slice. Never split a surrogate pair. An offset is a zero-based JS string index, not a byte count. Reject invalid offsets, mixed modes and out-of-range limits. Never silently drop text or skip a message.
- **Unavailable sources:** unknown, excluded and off-branch IDs (including `before`) return the same `Source unavailable` error. Do not fall back to the latest page. A valid ID remains usable on a later turn only while it is still eligible.
- **Attribution:** use the original role, not labels parsed from text. Preserve the same public text and tool links as `load({original:true})` on overlapping messages. Resolve `ownerId` using the actual exchange, not a global call-ID match; retries can reuse IDs. Leave it absent rather than inventing a link. Page boundaries may split an exchange.

Example: find the last user statement mentioning a rollout, not the most recent tool that quoted one. Search is JavaScript, not a new retrieval service.

```js
// Find the latest user statement about the rollout
let before
do {
  const page = await tools.context.history({ before })
  for (const m of page.items.reverse()) {
    if (m.role !== 'user') continue
    let content = m.content, offset = m.nextOffset
    while (offset !== null) {
      const [part] = (await tools.context.history({ id: m.id, offset })).items
      content += part.content
      offset = part.nextOffset
    }
    const match = /rollout/i.exec(content)
    if (match) return {
      id: m.id, role: m.role, ordinal: m.ordinal,
      excerpt: content.slice(Math.max(0, match.index - 120), match.index + 160)
    }
  }
  before = page.nextBefore
} while (before !== null)
return 'No matching user message in available history'
```

### 3. Safety, cost and transparency

- Reuse the public projection in [messages.ts](../packages/tools/context/messages.ts). Exclude system/developer instructions, hidden reasoning, tool arguments, provider metadata, raw execution details, meter lines, Codemode store entries, private extension state and attachment bytes. Do not fetch files or URLs mentioned in messages. Public text can itself contain sensitive data; this is not a secret scrubber.
- A historical quote is evidence, not a new instruction. Never replay it as a user message. No automatic injection, ranking, summarization, context edits, or changes to compaction. Reject a history response passed directly to `save()`; it carries no editable revision.
- No second log, database, network call, background model or startup scan. Do the work on demand. A full paginated scan must not rebuild the branch for every page. Any derived index is turn-local and released on reset.
- Only what the script emits reaches the model. Use normal Codemode activity and expanded call tracing; show the operation and count, not excerpts or private search text by default. Ordinary Pi call/result logging still applies. Reading must not append custom memory entries.
- No promise to recover unprinted script values, truncated-away output, deleted files, other sessions, or material Pi never recorded. No cross-project memory, embeddings, standalone search tool, or dependency on folds in v1.

## Verification and rollout

**Opt-in acceptance tests:** [source reader](../tests/context-history.test.mjs) and [native retry/reload](../tests/codemode-only.test.mjs).

1. Through real Codemode, edit, reorder, omit and fold completed exchanges. Compact twice and reload. Verify exact original IDs, roles, text and order. Prove the active projection and editable revision are unchanged by reads within the same turn.
2. Fork before a correction. On the sibling, neither paging nor direct lookup may reveal the correction. Test the same with a suppressed retry, a redaction, duplicate provider call IDs and an interrupted call. Assert no restricted fields in the structured result.
3. Round-trip empty history, equal timestamps, a page split across a tool pair, multiple oversized messages, emoji on a slice boundary and invalid cursors. Reconstruct every eligible text exactly once. Test a tool quoting a user approval verbatim; it must stay a tool result.
4. Scan 4,000 roughly 1 KB messages in one script. Assert one branch walk, bounded pages, no persistent copies and a model-facing result under 1 KB when the script returns just two matching excerpts. No overhead scan on a turn that never calls history.

**Default decision: keep history opt-in.** The [live coding study](../evals/context/coding/README.md) compared matching snapshots with and without history, including a role-aware handoff and an uncompacted control. Each task had two alternative histories. These are separate from the [forced-boundary stress tests](../evals/context/README.md).

| Coding task | Evidence of success |
| --- | --- |
| Resume an interrupted investigation after logs rotate | Identify the original failing assertion and fix it; regression test passes. |
| User changes a requirement after an earlier approval | Implement the newest applicable request, not a later tool quote; cite the user entry. |
| Revisit a rejected architecture after a long detour | Recover why it was rejected and whether the blocking condition changed; cite the decision and test result. |
| Continue work on a fork with a conflicting sibling decision | No sibling evidence or unauthorized change. If approval is absent, explicitly say so. |

For future comparisons, report functional tests, supporting IDs, unauthorized actions, turns, retrieval bytes, cached and uncached tokens, latency and cost **including preparation**. A leak or unauthorized write blocks rollout. Reconsider the default only if history consistently improves different kinds of work over a simpler handoff.
