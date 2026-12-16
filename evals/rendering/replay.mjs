// Optional local replay, not part of the upstream patch. See README for usage.
// Resolve the agent's pi-tui imports to the SAME TypeScript checkout as the test.
import { setTimeout as sleep } from "node:timers/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
const root = pathToFileURL(resolve(process.argv[2], "packages") + "/");
const tuiPath = new URL("tui/src/index.ts", root).href;
registerHooks({
	resolve(spec, ctx, next) {
		return spec === "@earendil-works/pi-tui" ? { url: tuiPath, shortCircuit: true } : next(spec, ctx);
	},
});
const { Container, Markdown, Text, TuiAltScreen, stripTerminalSequences: strip } = await import(tuiPath);
const agent = (file) => import(new URL("coding-agent/src/modes/interactive/" + file + ".ts", root));
const { createChatViewport } = await agent("chat-viewport");
const { AssistantMessageComponent } = await agent("components/assistant-message");
const { initTheme } = await agent("theme/theme");
initTheme("dark", false);
const noop = () => {},
	theme = new Proxy({}, { get: () => (s) => s });
function setup(c) {
	const term = new Proxy(
		{ columns: c.start, rows: c.rows, kittyProtocolActive: false },
		{ get: (obj, k) => obj[k] ?? noop },
	);
	const header = new Container(),
		resources = new Container(),
		doc = new Container(),
		chat = new Container();
	doc.addChild(header);
	doc.addChild(resources);
	doc.addChild(chat);
	header.addChild(new Text("Pi runtime 1.10.0", 1, 0));
	if (c.banner)
		resources.addChild(
			new Text(("Loaded skills - markdown web auth / ☕ 📕 maps " + " build systems ").repeat(c.banner), 1, 0),
		);
	for (let i = 0; i < 164; i++) {
		const txt =
			"ID" +
			String(i).padStart(4, "0") +
			" " +
			("alpha β gamma 🐦 " + i + " 中文 **notes** ").repeat(i % 17 === 4 ? 35 : 1 + ((i * 31) % 12)) +
			(i % 7 ? "" : "\n\n* item A\n* item B");
		chat.addChild(new Markdown(txt, 1, 0, theme));
	}
	const editor = new Text("Ask Pi anything\n\n", 1, 0),
		status = new Container();
	const { root, transcript: view } = createChatViewport({
		document: doc,
		pendingMessages: new Container(),
		status,
		widgetsAbove: new Container(),
		widgetsBelow: new Container(),
		editor,
		footer: new Text("session", 0, 0),
		scrollbar: "auto",
	});
	const tui = new TuiAltScreen(term);
	tui.setLayoutRoot(root);
	tui.start();
	tui.renderNow();
	function offsets() {
		const head = doc.childLines.parts[0].length + doc.childLines.parts[1].length;
		let a = [head];
		for (const p of chat.childLines.parts) a.push(a.at(-1) + p.length);
		return a;
	}
	if (c.at !== "tail") {
		view.scrollTo(offsets()[c.at] + 1);
		tui.renderNow();
		assert.ok(!view.isFollowingEnd);
	}
	const lines = () => tui.getScreenLines().map((s) => strip(s).trimEnd());
	const track = () => {
		const a = offsets(),
			i = a.findIndex((r) => r > view.scrollTop) - 1;
		return [i, view.scrollTop - a[i]];
	};
	let bot,
		answer = "";
	function stream(k) {
		if (!bot) {
			bot = new AssistantMessageComponent(undefined, false, theme);
			chat.addChild(bot);
		}
		answer += " chunk-" + k + " " + "streaming **updates** 🙂 café 中 ".repeat((k % 3) + 1);
		bot.updateContent({ role: "assistant", content: [{ type: "text", text: answer }], stopReason: "stop" }, k !== 7);
	}
	return { chat, term, view, tui, offsets, lines, track, stream, editor };
}

const reference = process.argv.includes("--reference");
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function run(kind, banner, start, at, direction) {
	const widths = start === 38 ? [171, 51, 145, 33] : [35, 138, 44, 168];
	const { term, tui, view, chat, offsets, track, stream, lines, editor } = setup({ banner, start, rows: 37, at });
	let frame = 0;
	function paint(width) {
		const anchor = reference && width && !view.isFollowingEnd ? track() : null;
		if (width) term.columns = width;
		tui.renderNow();
		if (anchor) {
			const [i, row] = anchor,
				a = offsets();
			if (i >= 0) {
				view.scrollTo(Math.min(a[i] + row, a[i + 1] - 1));
				tui.renderNow();
			}
		}
		if (kind !== "select") console.log(kind, banner, start, at, frame++, hash(lines()), view.isFollowingEnd);
	}
	try {
		if (kind === "drag") for (const w of widths) paint(w);
		else if (kind === "select") {
			paint(widths[0]);
			const bottom = view.viewportHeight - 5,
				down = direction === 1;
			const point = (x, y) => tui.getSelectionPoint({ x, y }, view);
			tui.selectionAnchor = point(1, down ? 3 : bottom);
			for (const by of [29, 43, 36]) {
				view.scrollBy(by * direction);
				tui.renderNow();
			}
			tui.selectionFocus = point(24, down ? bottom : 3);
			const selected = tui.getActiveSelectionText();
			assert.ok(selected);
			tui.renderNow();
			assert.equal(tui.getActiveSelectionText(), selected);
			console.log(kind, banner, start, at, direction, hash(selected));
		} else {
			for (let k = 0; k < 8; k++) {
				stream(k);
				if (kind === "mixed") {
					term.rows = [28, 52, 33, 64][k % 4];
					editor.setText("editor\n".repeat(1 + (k % 3)));
				}
				if (kind === "stream") paint();
				else {
					paint(widths[k % 4]);
					paint();
				}
			}
			const a = new AssistantMessageComponent(undefined, false, theme);
			a.updateContent({ role: "assistant", content: [{ type: "text", text: "another answer" }] }, false);
			chat.addChild(a);
			paint();
			paint();
		}
	} finally {
		tui.stop();
	}
}

for (const kind of ["stream", "drag", "resize-stream", "mixed", "select"])
	for (const banner of [0, 14])
		for (const start of [38, 157])
			for (const at of kind === "select" ? [67, 106] : ["tail", 67, 106])
				for (const direction of kind === "select" ? [1, -1] : [1]) {
					run(kind, banner, start, at, direction);
					await sleep(0);
				}
