# Pi setup

Run `./install.sh` with Node and Pi installed, then `/reload` in Pi. The installer registers `packages/` as one local Pi package, replacing the three original package registrations. It backs up changed settings and preserves unrelated packages. Keep this checkout in place. No account credentials or session history are bundled.

The installer does not yet link the standalone `extensions/` or `config/` files. It does not remove old checkouts or install `pi-web-access`.

## Lean prompt

To opt in, back up any existing `~/.pi/agent/{SYSTEM.md,APPEND_SYSTEM.md,AGENTS.md}` outside the active paths, then run `ln -s "$PWD/SYSTEM.md" ~/.pi/agent/SYSTEM.md` from this checkout. Start a fresh session. `packages/lean-prompt.ts` omits user-scoped skill descriptions before inference when the prompt names `tools.context.stats()`. Project instructions, project skills and manual `/skill:` commands remain available. The optional picker is callable as `tools.ask_user(...)` in codemode.

## Local source

Edit these sources directly. Pi updates do not pull changes into them; review upstream updates manually. Pi supplies peer dependencies through its extension loader.

| Directory | Source (MIT) | Local changes |
| --- | --- | --- |
| `packages/pi-ask-user` | [edlsh/pi-ask-user](https://github.com/edlsh/pi-ask-user) 0.17.2 | Inline single-choice UI, editable answers and tradeoffs |
| `packages/pi-better-devin-auth` | [zhuasy/pi-better-devin-auth](https://github.com/zhuasy/pi-better-devin-auth) `30795c0` | Publishes weekly allowance data for Compact UI |
| `packages/pi-morph` | [abhi-reducto/pi-morph](https://github.com/abhi-reducto/pi-morph) by Abhi Reducto, [fork](https://github.com/zhuasy/pi-morph) `a79a3ca` | Automatic catalog refresh with offline defaults |

## Shell and browser

The installer uses the current Node installation’s global npm prefix for Agent Browser 0.45.0 and respects an existing browser configuration. Otherwise it prefers system Google Chrome on Linux and installs Chrome for Testing if needed. In codemode, `await sh(command, {timeout: 30})` returns combined shell output unchanged. Timeout is optional, in seconds. Use `tools.bash({command})` for exit codes or truncated output metadata. Shell commands run independently; use the same named browser session across calls and close it when done.

```js
await sh('agent-browser --session research open https://example.com');
try {
  const response = JSON.parse(await sh(`agent-browser --session research eval --json 'document.title'`));
  return response.data.result;
} finally {
  await sh('agent-browser --session research close');
}
```

## Reducto Office (optional)

Requires `pi mcp add reducto_office --url https://office.reducto.ai/mcp/app --exposure codemode` and `pi mcp login reducto_office`. After `/reload`, use codemode:

```js
const {url} = await office.create({name:'Example.xlsx', kind:'xlsx'});
const range = 'A1';
const values = await office.exec(url, ({range}) =>
  workbook.worksheets.getItemAt(0).getRange(range).values, {range}, 'Read first cell');
return {url, values};
```

`office.exec(file, callback, args?, intent?)` sends a self-contained callback. Pass local data explicitly as JSON in argument three. A local check rejects unknown names before dispatch, but cannot detect collisions with remote globals. Use `tools.office.exec({file, code, intent})` for raw JS bodies. `file` accepts an editor URL or ID. Code runs remotely against `doc`, `presentation` or `workbook`. Return JSON-safe values. If the script also emits text or images, the result is `{value, logs, images}`. Live edits can persist even if a script fails. Calls are never cached or retried by the adapter. `office.export(file)` returns short-lived private download links. Use the underlying MCP for other commands and SDK guides.

## Universal footer

`extensions/compact-ui.ts` installs the shared single-line footer in `lib/footer.ts`. Devin publishes weekly quota updates. Other providers show their estimated cost on the current session branch when usage is available. No provider installs or resets the footer.

## Linux credentials (optional)

Run `./scripts/set-reducto-key` in an interactive SSH terminal to provision or replace the Reducto key. Input is hidden. Requires user-scoped `systemd-creds` support. The encrypted file lives at `${XDG_CONFIG_HOME:-$HOME/.config}/pi/credentials.encrypted/pi-reducto-api-key`, outside Git. Reprovision on a new machine. This protects storage at rest, not against processes running as your user. Provisioning does not export the key. To parse a public document, run `node scripts/reducto-parse.mjs PUBLIC_HTTPS_URL [PAGE] > result.json`. This sends the URL to Reducto and returns the full response. The helper always requests `r-1-latest` with citations, without fallback. Keep results outside Git.

## Rex session recovery

The installer checks for native Pi recovery and skips unsupported builds. Where necessary it adds a rule for `pi --session <UUID>`, backing up existing regular configs and restoring them if reload fails.
