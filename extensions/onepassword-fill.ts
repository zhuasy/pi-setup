/**
 * 1Password → Chromium form filling for Pi.
 *
 * Tools:
 *   op_list_logins  – search 1Password Login items (titles, URLs, op:// refs; never secrets)
 *   fill_secret     – read an op:// reference with the `op` CLI and type it into the
 *                     focused page element over CDP. The secret never enters model context.
 *
 * Safety:
 *   - The page's host must match one of the 1Password item's saved URLs (like 1Password's
 *     own autofill), so a prompt-injected page can't get credentials for another site.
 *   - In interactive Pi, every fill asks for confirmation unless PI_OP_FILL_NOCONFIRM=1.
 *   - Headless runs (no UI) are refused unless PI_OP_FILL_HEADLESS=1.
 *
 * Needs: Chromium started with `agent-chrome` (CDP on 127.0.0.1:9222, override with
 * PI_CDP_URL), and `op` signed in (desktop-app integration or OP_SERVICE_ACCOUNT_TOKEN).
 */
import { execFile } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const CDP = process.env.PI_CDP_URL ?? "http://127.0.0.1:9222";

function op(args: string[], signal?: AbortSignal): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile("op", args, { signal, maxBuffer: 8 << 20, timeout: 120_000 }, (err, stdout, stderr) => {
			if (err) reject(new Error(`op ${args[0]} ${args[1] ?? ""} failed: ${String(stderr || err.message).trim()}`));
			else resolve(stdout);
		});
	});
}

/** op://vault/item[/section]/field[?attribute=...] → { vault, item } */
function parseRef(ref: string) {
	const m = /^op:\/\/([^/]+)\/([^/]+)\/.+$/.exec(ref);
	if (!m) throw new Error(`Not an op:// secret reference: ${ref}`);
	return { vault: decodeURIComponent(m[1]), item: decodeURIComponent(m[2]) };
}

function hostOf(url: string): string | null {
	try {
		return new URL(/^[a-z][\w+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
	} catch {
		return null;
	}
}

/** page host matches item host exactly or as a subdomain (login.example.com ~ example.com). */
function hostMatches(page: string, item: string) {
	return page === item || page.endsWith(`.${item}`) || item.endsWith(`.${page}`);
}

type CdpTarget = { id: string; type: string; url: string; title: string; webSocketDebuggerUrl: string };

async function listPages(): Promise<CdpTarget[]> {
	let res: Response;
	try {
		res = await fetch(`${CDP}/json/list`);
	} catch {
		throw new Error(`Can't reach Chromium at ${CDP}. Start it with \`agent-chrome\`.`);
	}
	return ((await res.json()) as CdpTarget[]).filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
}

async function cdpSession(wsUrl: string) {
	const ws = new WebSocket(wsUrl);
	await new Promise<void>((ok, fail) => {
		ws.onopen = () => ok();
		ws.onerror = () => fail(new Error("CDP websocket failed to open"));
	});
	let id = 0;
	const pending = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
	ws.onmessage = (ev) => {
		const msg = JSON.parse(String(ev.data));
		const p = msg.id !== undefined && pending.get(msg.id);
		if (!p) return;
		pending.delete(msg.id);
		msg.error ? p.fail(new Error(msg.error.message)) : p.ok(msg.result);
	};
	return {
		send(method: string, params: object = {}): Promise<any> {
			const n = ++id;
			ws.send(JSON.stringify({ id: n, method, params }));
			return new Promise((ok, fail) => pending.set(n, { ok, fail }));
		},
		close: () => ws.close(),
	};
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "op_list_logins",
		label: "1Password: find logins",
		description:
			"Search 1Password Login items. Returns title, vault, URLs and op:// references for the username/password/OTP fields — never secret values. Use the refs with fill_secret.",
		parameters: Type.Object({
			query: Type.String({ description: "Text to match against item title or URL, e.g. 'github'" }),
		}),
		async execute(_id, params, signal) {
			const items = JSON.parse(await op(["item", "list", "--categories", "Login", "--format", "json"], signal)) as any[];
			const q = params.query.toLowerCase();
			const hits = items
				.filter((i) => i.title?.toLowerCase().includes(q) || (i.urls ?? []).some((u: any) => String(u.href).toLowerCase().includes(q)))
				.slice(0, 20)
				.map((i) => {
					const base = `op://${i.vault?.name ?? i.vault?.id}/${i.id}`;
					return {
						title: i.title,
						vault: i.vault?.name,
						urls: (i.urls ?? []).map((u: any) => u.href),
						username: `${base}/username`,
						password: `${base}/password`,
						otp: `${base}/one-time password?attribute=otp`,
					};
				});
			return { content: [{ type: "text", text: hits.length ? JSON.stringify(hits, null, 2) : "No matching logins." }], details: {} };
		},
	});

	pi.registerTool({
		name: "fill_secret",
		label: "1Password: fill field",
		description:
			"Type a 1Password secret into a field in the agent's Chromium (started via `agent-chrome`). Pass an op:// reference (from op_list_logins) and a CSS selector for the input. The secret is typed directly into the page and is NOT returned to you. Fails if the page's site doesn't match the 1Password item's saved URLs. Use your browser tools to navigate to the login page first, and to click submit afterwards.",
		parameters: Type.Object({
			ref: Type.String({ description: "Secret reference, e.g. op://Private/GitHub/password or op://Private/GitHub/one-time password?attribute=otp" }),
			selector: Type.String({ description: "CSS selector of the input, e.g. input[type=password]" }),
			pageUrlContains: Type.Optional(Type.String({ description: "Pick the tab whose URL contains this text (default: first tab whose host matches the item)" })),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { vault, item } = parseRef(params.ref);
			const meta = JSON.parse(await op(["item", "get", item, "--vault", vault, "--format", "json"], signal));
			const itemHosts = ((meta.urls ?? []) as any[]).map((u) => hostOf(String(u.href))).filter(Boolean) as string[];
			if (!itemHosts.length) throw new Error(`1Password item "${meta.title}" has no website URL saved, so it can't be bound to a page. Add one in 1Password.`);

			const pages = await listPages();
			const page = pages.find((p) => {
				const h = hostOf(p.url);
				return h && itemHosts.some((ih) => hostMatches(h, ih)) && (!params.pageUrlContains || p.url.includes(params.pageUrlContains));
			});
			if (!page) {
				throw new Error(`No open tab matches "${meta.title}" (${itemHosts.join(", ")}). Open tabs: ${pages.map((p) => hostOf(p.url)).join(", ") || "none"}`);
			}

			if (!ctx.hasUI) {
				if (process.env.PI_OP_FILL_HEADLESS !== "1") throw new Error("fill_secret is disabled in headless runs. Set PI_OP_FILL_HEADLESS=1 to allow it.");
			} else if (process.env.PI_OP_FILL_NOCONFIRM !== "1") {
				const ok = await ctx.ui.confirm("1Password fill", `Fill "${meta.title}" → ${params.ref.split("/").slice(3).join("/")}\ninto ${params.selector}\non ${page.url}`);
				if (!ok) throw new Error("User declined the fill.");
			}

			const cdp = await cdpSession(page.webSocketDebuggerUrl);
			try {
				const sel = JSON.stringify(params.selector);
				const r = await cdp.send("Runtime.evaluate", {
					returnByValue: true,
					expression: `(() => { const el = document.querySelector(${sel}); if (!el) return null;
						el.scrollIntoView({ block: "center" }); el.focus();
						if ("value" in el) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
						return location.href; })()`,
				});
				const href = r?.result?.value as string | null;
				if (!href) throw new Error(`No element matches ${params.selector} on ${page.url} (iframes aren't searched).`);
				const h = hostOf(href);
				if (!h || !itemHosts.some((ih) => hostMatches(h, ih))) throw new Error(`Page navigated to ${href}; refusing to fill.`);

				let secret = (await op(["read", "--no-newline", params.ref], signal));
				try {
					await cdp.send("Input.insertText", { text: secret });
				} finally {
					secret = "";
				}
				return { content: [{ type: "text", text: `Filled ${params.selector} on ${h} from "${meta.title}". (Value not shown.)` }], details: {} };
			} finally {
				cdp.close();
			}
		},
	});
}
