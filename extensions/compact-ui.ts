import { changeFor, changeLines, registerPolish, type Change, type CallGroups } from "../lib/polish.ts";
import { pathLabel, registerFooter } from "../lib/footer.ts";
import { FooterEditor } from "../lib/footer-editor.ts";
import type {
	ExtensionAPI,
	ToolRenderResultOptions,
	ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, Text, truncateToWidth } from "@earendil-works/pi-tui";

type ToolRenderer = ToolRenderers;
type ToolResultRendererContext = Parameters<NonNullable<ToolRenderers["renderResult"]>>[3];

/**
 * Single-line-per-entry text component that truncates each line to the actual
 * rendered width (instead of hard-wrapping onto multiple lines on narrow screens).
 */
class SingleLineList implements Component {
	private lines: string[];
	private ellipsis: string;
	private cache?: { width: number; rendered: string[] };

	constructor(lines: string[], ellipsis = "…") {
		this.lines = lines;
		this.ellipsis = ellipsis;
	}

	setLines(lines: string[]): void {
		this.lines = lines;
		this.cache = undefined;
	}

	invalidate(): void {
		this.cache = undefined;
	}

	render(width: number): string[] {
		if (this.cache && this.cache.width === width) return this.cache.rendered;
		const w = Math.max(1, width);
		const rendered = this.lines.map((line) => truncateToWidth(line, w, this.ellipsis));
		this.cache = { width, rendered };
		return rendered;
	}
}

type NestedCall = {
	id?: string;
	name: string;
	args?: string;
	status: "running" | "ok" | "error" | "cancelled";
	durationMs?: number;
	cost?: number;
	error?: string;
};

const SCRIPT_HEADER = /^Script (completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/;

function formatDuration(ms?: number): string {
	if (ms === undefined) return "";
	return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatCost(cost: number): string {
	return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`;
}

function shortHome(s: string): string {
	const home = process.env.HOME;
	if (!home) return s;
	return s.split(home).join("~");
}

function oneLine(s: string, max = 96): string {
	const flat = s.replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	return `${flat.slice(0, max - 1)}…`;
}

function statusIcon(status: NestedCall["status"], theme: any): string {
	switch (status) {
		case "running":
			return theme.fg("warning", "◐");
		case "ok":
			return theme.fg("success", "✓");
		case "error":
			return theme.fg("error", "✗");
		case "cancelled":
			return theme.fg("muted", "⊘");
	}
}

function summarizeArgs(toolName: string, args: any, max = 88): string {
	if (!args || typeof args !== "object") return "";
	if ((toolName === "web__search" || toolName === "web__open" || toolName === "web_search")) {
		if (toolName === "web__open" || args.type === "open_page") {
			try { return oneLine(`open ${new URL(args.url).hostname}`, max); }
			catch { return "open page"; }
		}
		const n = Array.isArray(args.queries) ? args.queries.length : 1;
		return n === 1 ? "search" : `search ×${n}`;
	}
	if (typeof args.path === "string") {
		const p = shortHome(args.path);
		if (typeof args.offset === "number") {
			const end = typeof args.limit === "number" ? `-${args.offset + args.limit - 1}` : "+";
			return oneLine(`${p}:${args.offset}${end}`, max);
		}
		return oneLine(p, max);
	}
	if (typeof args.command === "string") return oneLine(shortHome(args.command), max);
	if (typeof args.query === "string") return oneLine(args.query, max);
	if (typeof args.url === "string") return oneLine(args.url, max);
	if (Array.isArray(args.questions)) {
		const n = args.questions.length;
		const first = args.questions[0]?.question ? oneLine(String(args.questions[0].question), 64) : "";
		return `${n} question${n === 1 ? "" : "s"}${first ? ` · ${first}` : ""}`;
	}
	if (typeof args.name === "string") return oneLine(args.name, 64);
	if (typeof args.message === "string") return oneLine(args.message, 64);
	if (typeof args.text === "string") return oneLine(args.text, 64);
	const keys = Object.keys(args).filter((k) => args[k] !== undefined);
	if (keys.length === 0) return "";
	const firstVal = args[keys[0]];
	if (typeof firstVal === "string") return oneLine(`${keys[0]}=${shortHome(firstVal)}`, max);
	return `(${keys.slice(0, 3).join(", ")})`;
}

function formatNestedArgs(toolName: string, rawArgs: string | undefined, max: number): string {
	if (!rawArgs) return "";
	if ((toolName === "web__search" || toolName === "web__open" || toolName === "web_search")) {
		try { return summarizeArgs(toolName, JSON.parse(rawArgs), max); }
		catch { return "web"; }
	}
	const trimmed = rawArgs.trim();
	if (trimmed.startsWith("{")) {
		try {
			const parsed = JSON.parse(trimmed);
			const summary = summarizeArgs(toolName, parsed, max);
			if (summary) return summary;
		} catch {
			// Partial/truncated JSON from pi's nested call summary — extract common fields cleanly
			const cmdMatch = trimmed.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)/);
			if (cmdMatch) {
				const cleaned = cmdMatch[1].replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
				return oneLine(shortHome(cleaned), max);
			}
			const pathMatch = trimmed.match(/"path"\s*:\s*"((?:[^"\\]|\\.)*)/);
			if (pathMatch) return oneLine(shortHome(pathMatch[1]), max);
		}
	}
	return oneLine(shortHome(trimmed), max);
}

function extractText(result: any): string {
	const content = Array.isArray(result?.content) ? result.content : [];
	const parts: string[] = [];
	for (let i = 0; i < content.length; i++) {
		const block = content[i];
		if (block?.type !== "text" || typeof block.text !== "string") continue;
		if (i === 0 && SCRIPT_HEADER.test(block.text)) continue;
		parts.push(block.text);
	}
	return parts.join("\n").trim();
}

function formatNestedCallLine(
	call: NestedCall,
	theme: any,
	live: boolean,
	repeatCount = 1,
	totalDurationMs?: number,
): string {
	const icon = statusIcon(call.status, theme);
	const displayName = call.name;
	const cleanArgs = formatNestedArgs(call.name, call.args, live ? 96 : 84);

	const name = theme.fg(call.status === "error" ? "error" : "toolTitle", displayName);
	const argText = cleanArgs ? ` ${theme.fg("muted", cleanArgs)}` : "";
	const countBadge = repeatCount > 1 ? ` ${theme.fg("accent", `×${repeatCount}`)}` : "";
	const durVal = totalDurationMs ?? call.durationMs;
	const dur = durVal !== undefined ? ` ${theme.fg("dim", formatDuration(durVal))}` : "";
	const cost = call.cost ? ` ${theme.fg("dim", formatCost(call.cost))}` : "";
	let line = `  ${icon} ${name}${countBadge}${argText}${dur}${cost}`;
	if (call.error) {
		line += `\n      ${theme.fg("error", oneLine(call.error, 120))}`;
	}
	return line;
}

function nestedChange(call: NestedCall, changes: Map<string, Change>) {
	if (call.status !== "ok" || (call.name !== "edit" && call.name !== "write")) return;
	const saved = call.id && changes.get(call.id);
	if (saved) return saved;
	try { return changeFor(call.name, JSON.parse(call.args ?? "")); }
	catch { return; } // Pi may have truncated the arguments.
}

function groupKey(call: NestedCall) {
	if (call.status !== "ok" || call.error || call.name === "edit" || call.name === "write") return;
	return call.name;
}

function formatNestedCalls(calls: NestedCall[], theme: any, live: boolean, changes: Map<string, Change>): string[] {
	const lines: string[] = [];
	for (let i = 0; i < calls.length;) {
		const first = calls[i];
		const key = groupKey(first);
		let end = i + 1;
		let duration = first.durationMs;
		let cost = first.cost ?? 0;
		while (key && end < calls.length && groupKey(calls[end]) === key) {
			const next = calls[end++];
			if (next.durationMs !== undefined) duration = (duration ?? 0) + next.durationMs;
			cost += next.cost ?? 0;
		}
		lines.push(...formatNestedCallLine({ ...first, cost }, theme, live, end - i, duration).split("\n"));
		lines.push(...changeLines(nestedChange(first, changes), theme));
		i = end;
	}
	return lines;
}

function expandedBgFn(theme: any, isError: boolean, isPending: boolean): (text: string) => string {
	const color = isPending ? "toolPendingBg" : isError ? "toolErrorBg" : "toolSuccessBg";
	return (text: string) => theme.bg(color, text);
}

function wrapExpanded(child: any, theme: any, isError: boolean, isPending: boolean): Box {
	const box = new Box(1, 0, expandedBgFn(theme, isError, isPending));
	box.addChild(child);
	return box;
}

function renderExpandedFallbackCall(toolName: string, args: any, theme: any, context: any, fallback?: ToolRenderer): Box {
	const isPending = Boolean(context.isPartial);
	if (fallback?.renderCall) {
		const inner = fallback.renderCall(args, theme, { ...context, lastComponent: undefined });
		return wrapExpanded(inner, theme, Boolean(context.isError), isPending);
	}
	const argSummary = summarizeArgs(toolName, args, 200);
	const header = new Text(
		`${theme.fg("accent", "▾")} ${theme.fg("toolTitle", theme.bold(toolName))}${argSummary ? ` ${theme.fg("muted", argSummary)}` : ""}`,
		0,
		0,
	);
	return wrapExpanded(header, theme, Boolean(context.isError), isPending);
}

function renderExpandedFallbackResult(
	result: any,
	options: ToolRenderResultOptions,
	theme: any,
	context: ToolResultRendererContext,
	fallback?: ToolRenderer,
): Box {
	const isPending = Boolean(options.isPartial);
	if (fallback?.renderResult) {
		const inner = fallback.renderResult(result, options, theme, { ...context, lastComponent: undefined });
		return wrapExpanded(inner, theme, Boolean(context.isError), isPending);
	}
	const output = extractText(result);
	const body = output
		? theme.fg(context.isError ? "error" : "toolOutput", output)
		: theme.fg("dim", "(no output)");
	return wrapExpanded(new Text(body, 0, 0), theme, Boolean(context.isError), isPending);
}

function buildCodemodeRenderer(fallback: ToolRenderer | undefined, changes: Map<string, Change>): ToolRenderer {
	return {
		renderShell: "self",
		renderCall(args: any, theme: any, context: any) {
			if (context.expanded) {
				return renderExpandedFallbackCall("codemode", args, theme, context, fallback);
			}
			const component =
				context.lastComponent instanceof Container && !(context.lastComponent instanceof Box)
					? context.lastComponent
					: new Container();
			component.clear();

			// Never dump raw JS code in collapsed mode — only show a tiny status while streaming args
			// before nested tool calls appear. Ctrl+O / click still expands the full script.
			if (context.isPartial && !context.argsComplete) {
				component.addChild(
					new SingleLineList(
						[`  ${theme.fg("warning", "◐")} ${theme.fg("muted", "preparing tools…")}`],
						theme.fg("dim", "…"),
					),
				);
			} else if (context.isPartial && !context.state?.hasNestedCalls) {
				component.addChild(
					new SingleLineList(
						[`  ${theme.fg("warning", "◐")} ${theme.fg("muted", "running…")}`],
						theme.fg("dim", "…"),
					),
				);
			}
			return component;
		},

		renderResult(result: any, options: ToolRenderResultOptions, theme: any, context: ToolResultRendererContext) {
			const calls: NestedCall[] = Array.isArray(result?.details?.calls) ? result.details.calls : [];
			if (options.expanded) {
				const box = renderExpandedFallbackResult(result, options, theme, context, fallback);
				for (const call of calls) {
					const change = nestedChange(call, changes);
					if (!fallback?.renderResult || change) {
						const lines = [formatNestedCallLine(call, theme, false), ...changeLines(change, theme, true)];
						box.addChild(new Text(lines.join("\n"), 0, 0));
					}
				}
				return box;
			}
			const component = new Container();
			if (context.state) context.state.hasNestedCalls = calls.length > 0;
			const output = options.isPartial ? "" : extractText(result);
			const outLines = output ? output.split("\n") : [];
			const ell = theme.fg("dim", "…");

			if (options.isPartial) {
				if (calls.length > 0) {
					const lines = formatNestedCalls(calls, theme, true, changes);
					component.addChild(new SingleLineList(lines, ell));
				}
				return component;
			}

			if (calls.length > 0) {
				const lines = formatNestedCalls(calls, theme, false, changes);
				if (context.isError) {
					lines.push("  " + theme.fg("error", "✗ codemode · " + oneLine(output || "script failed", 180)));
				}
				component.addChild(new SingleLineList(lines, ell));
				return component;
			}

			const icon = context.isError ? theme.fg("error", "✗") : theme.fg("success", "✓");
			const summary = context.isError
				? theme.fg("error", oneLine(output || "script failed", 100))
				: outLines.length === 0
					? theme.fg("dim", "done")
					: outLines.length === 1
						? theme.fg("muted", oneLine(outLines[0], 96))
						: theme.fg("dim", `${outLines.length} lines`);
			component.addChild(
				new SingleLineList([`  ${icon} ${theme.fg("toolTitle", "codemode")} ${summary}`], ell),
			);
			return component;
		},
	};
}

function buildGenericCompactRenderer(toolName: string, fallback: ToolRenderer | undefined): ToolRenderer {
	return {
		renderShell: "self",
		renderCall(args: any, theme: any, context: any) {
			if (context.expanded) {
				return renderExpandedFallbackCall(toolName, args, theme, context, fallback);
			}
			const component =
				context.lastComponent instanceof Container && !(context.lastComponent instanceof Box)
					? context.lastComponent
					: new Container();
			component.clear();
			const isRunning = context.isPartial;
			if (!isRunning) return component;
			const argSummary = summarizeArgs(toolName, args);
			component.addChild(
				new SingleLineList(
					[
						`  ${theme.fg("warning", "◐")} ${theme.fg("toolTitle", toolName)}${argSummary ? ` ${theme.fg("muted", argSummary)}` : ""}`,
					],
					theme.fg("dim", "…"),
				),
			);
			return component;
		},
		renderResult(result: any, options: ToolRenderResultOptions, theme: any, context: ToolResultRendererContext) {
			if (options.expanded) {
				return renderExpandedFallbackResult(result, options, theme, context, fallback);
			}
			const component =
				context.lastComponent instanceof Container && !(context.lastComponent instanceof Box)
					? context.lastComponent
					: new Container();
			component.clear();

			const output = extractText(result);
			const outLines = output ? output.split("\n") : [];
			const ell = theme.fg("dim", "…");

			if (options.isPartial) {
				if (outLines.length > 0) {
					const tail = outLines
						.slice(-3)
						.map((l) => `    ${theme.fg("dim", oneLine(l, 200))}`);
					component.addChild(new SingleLineList(tail, ell));
				}
				return component;
			}

			const icon = context.isError ? theme.fg("error", "✗") : theme.fg("success", "✓");
			const argSummary = summarizeArgs(toolName, context.args);
			let meta = "";
			if (context.isError) {
				meta = "\n    " + theme.fg("error", oneLine(output || "failed", 160));
			} else if ((toolName === "web__search" || toolName === "web__open" || toolName === "web_search") && typeof result?.details?.summary === "string") {
				meta = ` ${theme.fg("dim", oneLine(result.details.summary, 100))}`;
			} else if (outLines.length === 1 && outLines[0].length <= 64 && !argSummary) {
				meta = ` ${theme.fg("muted", outLines[0])}`;
			}
			component.addChild(
				new SingleLineList(
					[
						`  ${icon} ${theme.fg(context.isError ? "error" : "toolTitle", toolName)}${argSummary ? ` ${theme.fg("muted", argSummary)}` : ""}${meta}`,
					].flatMap(line => line.split("\n")),
					ell,
				),
			);
			return component;
		},
	};
}

function groupedRenderer(name: string, renderer: ToolRenderer, groups: CallGroups, changes: Map<string, Change>): ToolRenderer {
	return {
		...renderer,
		renderResult(result: any, options, theme, context) {
			const id = context.toolCallId;
			groups.set(id);
			const component = renderer.renderResult!(result, options, theme, context);
			if (options.isPartial || context.isError) return component;
			if (options.expanded && name !== "write") return component;
			if (name === "edit" || name === "write") {
				const change = changes.get(id) ?? changeFor(name, context.args, result.details);
				if (!change || (options.expanded && change.label)) return component;
				const box = new Container();
				box.addChild(component);
				const lines = changeLines(change, theme, options.expanded);
				box.addChild(options.expanded ? new Text(lines.join("\n"), 0, 0) : new SingleLineList(lines));
				return box;
			}
			if (result.content?.some((block: any) => block.type !== "text")) return component;
			let key = name;
			let count = 1;
			let summary = summarizeArgs(name, context.args);
			if (name === "codemode") {
				const calls: NestedCall[] = result.details?.calls ?? [];
				if (!calls.length || !calls.every(call => groupKey(call) === calls[0].name && !call.cost)) return component;
				key = calls[0].name;
				count = calls.length;
				summary = formatNestedArgs(key, calls[0].args, 64);
			}
			groups.set(id, { key, summary, count });
			return {
				invalidate: () => component.invalidate(),
				render(width) {
					const run = groups.run(id);
					if (!run || run.length === 1) return component.render(width);
					if (!run.length) return [];
					const label = theme.fg("success", "✓") + " " + theme.fg("toolTitle", key);
					const count = theme.fg("accent", "×" + run.reduce((n, row) => n + row.count, 0));
					const detail = theme.fg("muted", run.slice(0, 2).map(row => row.summary).filter(Boolean).join(" · "));
					return [truncateToWidth("  " + label + " " + count + " " + detail, width, "…")];
				},
			};
		},
	};
}

function trimWordStart(s: string, max: number): string {
	if (s.length <= max) return s;
	const tail = s.slice(-(max - 1));
	const sp = tail.indexOf(" ");
	return sp > 0 && sp < 24 ? tail.slice(sp + 1).trimStart() : tail.trimStart();
}

function trimWordEnd(s: string, max: number): string {
	if (s.length <= max) return s;
	const head = s.slice(0, max - 1);
	const sp = head.lastIndexOf(" ");
	return sp > max * 0.7 ? head.slice(0, sp).trimEnd() : head.trimEnd();
}

function previewThinking(markdown: string, isStreaming: boolean, availableWidth?: number): string {
	const cleaned = markdown
		.replace(/```[\s\S]*?```/g, "[code]")
		.replace(/\s+/g, " ")
		.trim();
	if (!cleaned) return "";
	const narrow = typeof availableWidth === "number" && availableWidth > 0 && availableWidth < 70;
	if (isStreaming) {
		// While streaming, show a rolling tail scaled to screen width (~2.5-3 lines on mobile)
		const max = narrow ? Math.max(90, Math.min(180, Math.floor(availableWidth * 2.8))) : 420;
		if (cleaned.length <= max) return `· ${cleaned}`;
		return `· …${trimWordStart(cleaned, max)}`;
	}
	// Once finished, keep a readable ~2-3 line preview broken cleanly at word boundaries
	const max = narrow ? Math.max(80, Math.min(140, Math.floor(availableWidth * 2.2))) : 320;
	if (cleaned.length <= max) return `· ${cleaned}`;
	return `· ${trimWordEnd(cleaned, max)}…`;
}

export default function compactUiExtension(pi: ExtensionAPI) {
	const footer = registerFooter(pi);
	// 1. Truncated preview of all thoughts (live tail while streaming, compact summary when done).
	// Ctrl+T still toggles full hide/show if desired.
	const applyThinkingLabel = (ctx: { hasUI: boolean; ui: { setHiddenThinkingLabel: (label?: string) => void } }) => {
		if (!ctx.hasUI) return;
		ctx.ui.setHiddenThinkingLabel("· thought");
	};
	pi.on("session_start", (_event, ctx) => {
		applyThinkingLabel(ctx);
		if (ctx.hasUI) ctx.ui.setEditorComponent((tui, theme, keys) => {
			const editor = new FooterEditor(tui, theme, keys, { embedWorkingStatus: true });
			editor.footer = footer;
			editor.directory = width => {
				const label = pathLabel(ctx.cwd, width);
				return label ? ctx.ui.theme.fg('muted', label) : '';
			};
			return editor;
		});
	});

	pi.registerMarkdownTransformer((markdown, info) => {
		if (info.messageType === "assistant-thinking") {
			return previewThinking(markdown, info.isStreaming, info.availableWidth);
		}
		if (info.messageType === "user") {
			if (!markdown || markdown.startsWith("› ")) return markdown;
			return `› ${markdown}`;
		}
		return markdown;
	});

	// Group completed peers only. Ctrl+O restores each original row.
	const { groups, changes } = registerPolish(pi);
	pi.registerToolRenderer((toolName, next) => {
		const fallback = next();
		if (toolName === "codemode") return groupedRenderer(toolName, buildCodemodeRenderer(fallback, changes), groups, changes);
		return groupedRenderer(toolName, buildGenericCompactRenderer(toolName, fallback), groups, changes);
	});
}
