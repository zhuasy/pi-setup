import { registerPostmortem } from "./postmortem.ts";
import { registerFooter } from "./footer.ts";
import { registerLatency } from "./latency.ts";
import { registerMotion } from "./motion.ts";
import { changeFor, changeLines, registerPolish, type Change } from "./polish.ts";
import type { ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Marked, Text, truncateToWidth } from "@earendil-works/pi-tui";

type NestedCall = {
	id?: string;
	name: string;
	args?: string;
	status: "running" | "ok" | "error" | "cancelled";
	cost?: number;
	error?: string;
};

const SCRIPT_HEADER = /^Script (completed|failed)\nWall time [\d.]+ seconds\nOutput:\n$/;

function formatCost(cost: number): string {
	return `$${cost >= 0.01 ? cost.toFixed(2) : cost.toPrecision(2)}`;
}

function oneLine(s: string, max = 96): string {
	const flat = s.replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	return `${flat.slice(0, max - 1)}…`;
}

// A leading comment describes the script, not its outcome. Pi reserves line one for @options.
function activityLabel(args: unknown, complete = true): string | undefined {
	if (!args || typeof args !== "object" || !("code" in args) || typeof args.code !== "string") return;
	const lines = args.code.trimStart().split(/\r\n|[\n\r\u2028\u2029]/, 3);
	// Only the first two lines can be labels. The last streamed line may still be growing.
	if (!complete) lines.pop();
	const line = lines[0]?.startsWith("// @options:") ? lines[1]?.trimStart() : lines[0];
	const label = line?.match(/^\/\/[ \t]+(.+)$/)?.[1].trim();
	if (!label || /^[@#]/.test(label) || /[\p{Cc}\p{Cf}]/u.test(label)) return;
	return oneLine(label, 120);
}

function statusIcon(status: NestedCall["status"] | "warning", theme: Theme): string {
	switch (status) {
		case "running":
			return theme.fg("muted", "›");
		case "ok":
			return theme.fg("success", "✓");
		case "error":
			return theme.fg("error", "✗");
		case "warning":
			return theme.fg("warning", "!");
		case "cancelled":
			return theme.fg("muted", "⊘");
	}
}

// Use Pi's quote rail for wrapping, and literal spans so examples stay verbatim.
const markdown = new Marked();
function assistantMarkdown(source: string, theme: Theme) {
	if (!source.includes("```") && !source.includes("~~~") && !source.includes("###")) return source;
	// We only need block boundaries. Pi does the inline work when it renders.
	const lexer = new markdown.Lexer(markdown.defaults);
	return lexer.blockTokens(source.replace(/\r\n?/g, "\n"), lexer.tokens).map(token => {
		// Pi prints literal hashes at depths 3–6. Use its H2 style on the display
		// copy only. Don't touch heading-like lines in code, lists or blockquotes.
		if (token.type === "heading" && token.depth >= 3) {
			return token.raw.replace(/^ {0,3}#{3,6}/, "##");
		}
		if (token.type !== "code" || !/^(text|plaintext|txt)$/i.test(token.lang?.trim() ?? "")) return token.raw;
		const rows = token.text.split("\n").map((line: string) => {
			const mark = line[0];
			const row = mark === "✓" || mark === "✗"
				? statusIcon(mark === "✓" ? "ok" : "error", theme) + theme.fg("text", line.slice(1))
				: theme.fg(/^\s/.test(line) ? "muted" : "text", line);
			// Delimiters must be longer than any literal backticks in the row.
			let ticks = "`";
			for (const [run] of line.matchAll(/`+/g)) if (run.length >= ticks.length) ticks = run + "`";
			return "> " + ticks + " " + row + " " + ticks;
		});
		// A blank line prevents following prose from continuing the quote.
		return rows.join("\n") + (token.raw.endsWith("\n") ? "\n\n" : "");
	}).join("");
}

function activityRow(label: string, status: NestedCall["status"] | "warning", theme: Theme, summary?: string): Component {
	const color = status === "error" ? "error" : "muted";
	const lines = ["  " + statusIcon(status, theme) + " " + theme.fg(color, label)];
	const detail = summary?.replace(/^[✗✖]\s*/, "");
	if (detail) lines.push("    " + theme.fg("muted", detail));
	return {
		invalidate() {},
		render: width => lines.map(line => truncateToWidth(line, width, "…")),
	};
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

function nestedChange(call: NestedCall, changes: Map<string, Change>) {
	if (call.status !== "ok" || (call.name !== "edit" && call.name !== "write")) return;
	const saved = call.id && changes.get(call.id);
	if (saved) return saved;
	try { return changeFor(call.name, JSON.parse(call.args ?? "")); }
	catch { return; } // Pi may have truncated the arguments.
}

function codemodeRenderer(
	fallback: ToolRenderers | undefined,
	running: ReturnType<typeof registerMotion>,
	changes: Map<string, Change>,
	summaries: ReturnType<typeof registerPostmortem>,
	latency: ReturnType<typeof registerLatency>,
	historyCounts: Map<string, number>,
): ToolRenderers {
	return {
		renderShell: "self",
		renderCall(args, theme, context) {
			if (context.expanded) {
				return fallback?.renderCall?.(args, theme, { ...context, lastComponent: undefined })
					?? new Text(args && typeof args === "object" && "code" in args ? String(args.code) : "codemode", 0, 0);
			}
			if (!context.isPartial) return new Container();
			const complete = context.argsComplete || context.executionStarted;
			const label = activityLabel(args, complete);
			if (!label && !complete) return new Container();
			// Pi constructs the call before its result. Once the result has a
			// live header of its own, suppress this initial placeholder.
			const pending = running(label ?? "codemode", theme);
			return latency.activity(context.toolCallId, {
				invalidate() {},
				render: width => context.state.hasHeader ? [] : pending.render(width),
			});
		},

		renderResult(result, options, theme, context) {
			const calls: NestedCall[] = Array.isArray(result.details?.calls) ? result.details.calls : [];
			const count = historyCounts.get(context.toolCallId);
			if (count !== undefined) context.state.historyCount = count;
			const n = context.state.historyCount;
			const reads = n === undefined ? "" : `${n} history item${n === 1 ? "" : "s"} read`;
			// Pi's expanded renderer starts a timer on partial results. Give it
			// the final event even if the user collapsed the row in the meantime.
			let native: Component | undefined;
			if (options.expanded || (context.state.nativePartial && !options.isPartial)) {
				native = fallback?.renderResult?.(result, options, theme, { ...context, lastComponent: undefined });
				context.state.nativePartial = options.isPartial;
			}
			if (options.expanded) {
				const expanded = new Container();
				expanded.addChild(native ?? new Text(extractText(result), 0, 0));
				if (reads) expanded.addChild(new Text(theme.fg("muted", reads), 0, 0));
				for (const call of calls) {
					const change = nestedChange(call, changes);
					if (!fallback?.renderResult) {
						const cost = call.cost ? " " + formatCost(call.cost) : "";
						const title = statusIcon(call.status, theme) + " " + call.name + " " + (call.args ?? "") + cost;
						expanded.addChild(new Text(call.error ? title + "\n" + call.error : title, 0, 0));
					}
					if (change) {
						const path = call.args?.match(/"path"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1];
						const title = [call.name, path, change.totals].filter(Boolean).join(" ");
						expanded.addChild(new Text([title, ...changeLines(change, theme)].join("\n"), 0, 0));
					}
				}
				return expanded;
			}

			context.state.hasHeader = true;
			const activity = activityLabel(context.args) ?? ([...new Set(calls.map(c => c.name))].join(", ").replaceAll("__", ".") || "codemode");
			const label = reads ? activity + " · " + reads : activity;
			const observe = (row: Component) => latency.activity(context.toolCallId, row);
			if (options.isPartial) return observe(running(label, theme));
			if (context.isError) {
				const pending = summaries.get(context.toolCallId);
				if (pending && !context.state.summaryRequested) {
					context.state.summaryRequested = true;
					void pending.then(summary => {
						if (!summary) return;
						context.state.summary = summary;
						context.invalidate();
					});
				}
				return observe(activityRow(label, "error", theme, context.state.summary));
			}
			if (calls.some(c => c.status === "error")) return observe(activityRow(label, "warning", theme));
			return observe(activityRow(label, calls.some(c => c.status === "cancelled") ? "cancelled" : "ok", theme));
		},
	};
}

export default function compactUiExtension(pi: ExtensionAPI) {
	registerFooter(pi);
	const latency = registerLatency(pi);
	let theme: Theme | undefined;
	pi.registerMarkdownTransformer((source, context) => {
		if (context && !context.messageId && source.trim()) latency.text();
		return theme ? assistantMarkdown(source, theme) : source;
	}, { messageTypes: ["assistant"] });
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		theme = ctx.ui.theme;
		// Only suppress collapsed placeholders. Pi owns Ctrl+T and the expanded blocks.
		ctx.ui.setHiddenThinkingLabel("");
		ctx.ui.setWorkingMessage("");
	});

	// Count returned items (including repeat reads), never cache the page itself.
	const historyCounts = new Map<string, number>();
	pi.on("turn_start", () => historyCounts.clear());
	pi.on("session_shutdown", () => historyCounts.clear());
	pi.on("tool_execution_end", (event, ctx) => {
		const parent = event.parentToolCallId;
		if (!ctx.hasUI || !parent || event.isError || event.toolName !== "context__history") return;
		const items = event.result.structuredContent?.items;
		if (Array.isArray(items)) historyCounts.set(parent, (historyCounts.get(parent) ?? 0) + items.length);
	});
	const running = registerMotion(pi);
	const changes = registerPolish(pi);
	const summaries = registerPostmortem(pi);
	pi.registerToolRenderer((name, next) =>
		name === "codemode" ? codemodeRenderer(next(), running, changes, summaries, latency, historyCounts) : next());
}
