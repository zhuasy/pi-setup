import { registerFooter } from "./footer.ts";
import { FooterEditor } from "./footer-editor.ts";
import { changeFor, changeLines, registerPolish, type Change, type CallGroups } from "./polish.ts";
import type { ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Text, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// Keep commands and diffs compact. Diagnostics get their own wrapping budget.
type Detail = string | { error: string };

function diagnostic(text: string): { error: string } {
	return { error: oneLine(stripTerminalSequences(text), 500) };
}

class Details implements Component {
	private lines: Detail[];
	private theme: Theme;
	private cache?: { width: number; rendered: string[] };

	constructor(lines: Detail[], theme: Theme) {
		this.lines = lines;
		this.theme = theme;
	}

	invalidate(): void {
		this.cache = undefined;
	}

	render(width: number): string[] {
		if (this.cache && this.cache.width === width) return this.cache.rendered;
		if (width < 1) return [];
		const rendered: string[] = [];
		for (const line of this.lines) {
			if (typeof line === "string") {
				rendered.push(truncateToWidth(line, width, "…"));
				continue;
			}
			const indent = width >= 16 ? "    " : "";
			const wrapped = wrapTextWithAnsi(line.error, width - indent.length);
			for (const part of wrapped.slice(0, 6)) {
				rendered.push(truncateToWidth(indent + this.theme.fg("error", part.trimEnd()), width, "…"));
			}
			if (wrapped.length > 6) rendered.push(indent + this.theme.fg("dim", "…"));
		}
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

// A leading comment describes the script, not its outcome. Pi reserves line one for @options.
function activityLabel(args: unknown): string | undefined {
	if (!args || typeof args !== "object" || !("code" in args) || typeof args.code !== "string") return;
	const first = args.code.trimStart().split(/\r\n|[\n\r\u2028\u2029]/, 2);
	const line = first[0].startsWith("// @options:") ? first[1]?.trimStart() : first[0];
	const label = line?.match(/^\/\/[ \t]+(.+)$/)?.[1].trim();
	if (!label || /^[@#]/.test(label) || /[\p{Cc}\p{Cf}]/u.test(label)) return;
	return oneLine(label, 120);
}

function statusIcon(status: NestedCall["status"], theme: Theme): string {
	switch (status) {
		case "running":
			return theme.fg("warning", "…");
		case "ok":
			return theme.fg("success", "✓");
		case "error":
			return theme.fg("error", "✗");
		case "cancelled":
			return theme.fg("muted", "⊘");
	}
}

// Counts are per script, not shell subcommands. Use Pi's wall time rather
// than adding nested durations (calls may run in parallel).
function activityRow(label: string, status: NestedCall["status"], calls: NestedCall[], theme: Theme, durationMs?: number): Component {
	const counts = new Map<string, number>();
	for (const { name } of calls) counts.set(name, (counts.get(name) ?? 0) + 1);
	const tools = [...counts].map(([name, n]) => name.replaceAll("__", ".") + (n > 1 ? " ×" + n : "")).join(" · ");
	const elapsed = durationMs !== undefined && durationMs >= 1000 ? formatDuration(durationMs) : "";
	const full = [tools, elapsed].filter(Boolean).join(" · ");
	const total = calls.length > 1 ? calls.length + " calls" : "";
	const options = [full, tools, total].filter(Boolean).map(text => " · " + text);
	const color = status === "running" ? "toolTitle" : status === "error" ? "error" : "muted";
	const title = "  " + statusIcon(status, theme) + " " + theme.fg(color, label);
	const titleWidth = visibleWidth(title);
	return {
		invalidate() {},
		render(width) {
			const meta = options.find(text => titleWidth + visibleWidth(text) <= width);
			return [meta ? title + theme.fg("dim", meta) : truncateToWidth(title, width, "…")];
		},
	};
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
	theme: Theme,
	live: boolean,
	repeatCount = 1,
	preview?: string,
	totals?: string,
	underLabel = false,
): string {
	const args = preview ?? formatNestedArgs(call.name, call.args, live ? 96 : 84);
	const prefix = underLabel ? "    " : "  " + statusIcon(call.status, theme) + " ";
	const tool = call.name + (repeatCount > 1 ? " ×" + repeatCount : "");
	const simpleDetail = underLabel && args && (call.name === "bash" || call.name === "edit" || call.name === "write");
	const detail = [simpleDetail ? "" : tool, args, totals].filter(Boolean).join(" ");
	const color = call.status === "running" ? "toolTitle" : "muted";
	const duration = !underLabel && repeatCount === 1 && (call.durationMs ?? 0) >= 1000 ? " · " + formatDuration(call.durationMs) : "";
	const cost = call.cost ? " · " + formatCost(call.cost) : "";
	return prefix + theme.fg(color, detail) + theme.fg("dim", duration + cost);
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

function previews(calls: NestedCall[], start = 0, end = calls.length) {
	return calls.slice(start, Math.min(end, start + 3)).map(call => formatNestedArgs(call.name, call.args, 64)).filter(Boolean);
}

function groupDetail(items: string[], count: number) {
	const shown = items.slice(0, 3);
	const extra = count - shown.length;
	return shown.join(", ") + (shown.length && extra > 0 ? " +" + extra : "");
}

function formatNestedCalls(calls: NestedCall[], theme: Theme, live: boolean, changes: Map<string, Change>, underLabel = false): Detail[] {
	const lines: Detail[] = [];
	const multipleFailures = underLabel && calls.filter(call => call.error || call.status === "error" || call.status === "cancelled").length > 1;
	for (let i = 0; i < calls.length;) {
		const first = calls[i];
		const key = groupKey(first);
		let end = i + 1;
		let cost = first.cost ?? 0;
		while (key && end < calls.length && groupKey(calls[end]) === key) {
			const next = calls[end++];
			cost += next.cost ?? 0;
		}
		const change = nestedChange(first, changes);
		const detail = end - i > 1 ? groupDetail(previews(calls, i, end), end - i) : undefined;
		const failed = first.error || first.status === "error" || first.status === "cancelled";
		const child = underLabel && !(failed && (multipleFailures || live || !first.error));
		lines.push(formatNestedCallLine({ ...first, cost }, theme, live, end - i, detail, change?.totals, child));
		if (first.error) lines.push(diagnostic(first.error));
		lines.push(...changeLines(change, theme));
		i = end;
	}
	return lines;
}

function codemodeRenderer(fallback: ToolRenderers | undefined, groups: CallGroups, changes: Map<string, Change>): ToolRenderers {
	return {
		renderShell: "self",
		renderCall(args, theme, context) {
			if (context.expanded) {
				return fallback?.renderCall?.(args, theme, { ...context, lastComponent: undefined })
					?? new Text(args && typeof args === "object" && "code" in args ? String(args.code) : "codemode", 0, 0);
			}
			if (!context.isPartial) return new Container();
			const label = activityLabel(args);
			// Pi constructs the call before its result. Once the result has a
			// live header of its own, suppress this initial placeholder.
			const pending = label ? activityRow(label, "running", [], theme) : new Details([theme.fg("toolTitle", "  … codemode")], theme);
			return { invalidate: () => pending.invalidate(), render: width => context.state.hasHeader ? [] : pending.render(width) };
		},

		renderResult(result, options, theme, context) {
			const id = context.toolCallId;
			groups.set(id);
			const calls: NestedCall[] = Array.isArray(result.details?.calls) ? result.details.calls : [];
			if (options.expanded) {
				const expanded = new Container();
				expanded.addChild(fallback?.renderResult?.(result, options, theme, { ...context, lastComponent: undefined })
					?? new Text(extractText(result), 0, 0));
				for (const call of calls) {
					const change = nestedChange(call, changes);
					if (!fallback?.renderResult || change) {
						const lines = [formatNestedCallLine(call, theme, false), ...changeLines(change, theme, true)];
						if (call.error) lines.push(theme.fg("error", call.error));
						expanded.addChild(new Text(lines.join("\n"), 0, 0));
					}
				}
				return expanded;
			}

			const label = activityLabel(context.args);
			context.state.hasHeader = Boolean(label || calls.length);
			const failure = context.isError ? diagnostic(extractText(result) || "script failed") : undefined;
			const distinctFailure = failure && !calls.some(call => call.error && diagnostic(call.error).error === failure.error);
			if (label) {
				// Never replace a failure, a file change or a billed call with the model's description.
				const visible = calls.filter(call => call.error || call.status === "error" || call.status === "cancelled" ||
					call.name === "edit" || call.name === "write" || call.cost);
				const lines = formatNestedCalls(visible, theme, options.isPartial, changes, true);
				const failed = context.isError || calls.some(call => call.error || call.status === "error");
				const status = options.isPartial ? "running" : failed ? "error" : calls.some(call => call.status === "cancelled") ? "cancelled" : "ok";
				if (failure && distinctFailure) lines.push(failure);
				const row = new Container();
				row.addChild(activityRow(label, status, calls, theme, context.durationMs));
				if (lines.length) row.addChild(new Details(lines, theme));
				return row;
			}

			const lines = formatNestedCalls(calls, theme, options.isPartial, changes);
			if (options.isPartial) return new Details(lines, theme);
			if (context.isError || !calls.length) {
				if (failure) {
					if (distinctFailure) lines.push("  " + theme.fg("error", "✗ codemode"), failure);
				} else {
					const text = extractText(result);
					const summary = text.includes("\n") ? text.split("\n").length + " lines" : oneLine(text || "done");
					lines.push("  " + statusIcon("ok", theme) + theme.fg("muted", " codemode " + summary));
				}
				return new Details(lines, theme);
			}

			const component = new Details(lines, theme);
			const key = calls[0].name;
			if (result.content.some(block => block.type !== "text") ||
				!calls.every(call => groupKey(call) === key && !call.cost)) return component;
			groups.set(id, { key, previews: previews(calls), count: calls.length });
			return {
				invalidate: () => component.invalidate(),
				render(width) {
					const run = groups.run(id);
					if (!run || run.length === 1) return component.render(width);
					if (!run.length) return [];
					const label = theme.fg("success", "✓") + " " + theme.fg("muted", key);
					const total = run.reduce((n, row) => n + row.count, 0);
					const count = theme.fg("muted", "×" + total);
					const detail = theme.fg("muted", groupDetail(run.slice(0, 3).flatMap(row => row.previews), total));
					return [truncateToWidth("  " + label + " " + count + " " + detail, width, "…")];
				},
			};
		},
	};
}

export default function compactUiExtension(pi: ExtensionAPI) {
	const footer = registerFooter(pi);
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		// Only suppress collapsed placeholders. Pi owns Ctrl+T and the expanded blocks.
		ctx.ui.setHiddenThinkingLabel("");
		ctx.ui.setEditorComponent((tui, theme, keys) => {
			const editor = new FooterEditor(tui, theme, keys, { embedWorkingStatus: true });
			editor.footer = footer;
			return editor;
		});
	});

	const { groups, changes } = registerPolish(pi);
	pi.registerToolRenderer((name, next) =>
		name === "codemode" ? codemodeRenderer(next(), groups, changes) : next());
}
