import { registerPostmortem } from "./postmortem.ts";
import { registerFooter } from "./footer.ts";
import { FooterEditor } from "./footer-editor.ts";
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

// Use Pi's quote rail for wrapping, and literal spans so examples stay verbatim.
const markdown = new Marked();
function textExamples(source: string, theme: Theme) {
	if (!source.includes("```") && !source.includes("~~~")) return source;
	return markdown.lexer(source).map(token => {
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

function activityRow(label: string, status: NestedCall["status"], theme: Theme, summary?: string): Component {
	const color = status === "running" ? "toolTitle" : status === "error" ? "error" : "muted";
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

function codemodeRenderer(fallback: ToolRenderers | undefined, changes: Map<string, Change>, summaries: ReturnType<typeof registerPostmortem>): ToolRenderers {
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
			const pending = activityRow(label ?? "codemode", "running", theme);
			return { invalidate() {}, render: width => context.state.hasHeader ? [] : pending.render(width) };
		},

		renderResult(result, options, theme, context) {
			const calls: NestedCall[] = Array.isArray(result.details?.calls) ? result.details.calls : [];
			if (options.expanded) {
				const expanded = new Container();
				expanded.addChild(fallback?.renderResult?.(result, options, theme, { ...context, lastComponent: undefined })
					?? new Text(extractText(result), 0, 0));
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
			const label = activityLabel(context.args) ?? ([...new Set(calls.map(c => c.name))].join(", ").replaceAll("__", ".") || "codemode");
			if (options.isPartial) return activityRow(label, "running", theme);
			const failed = calls.some(c => c.status === "error" || (c.error && c.status !== "cancelled"));
			if (context.isError || failed) {
				const pending = summaries.get(context.toolCallId);
				if (pending && !context.state.summaryRequested) {
					context.state.summaryRequested = true;
					void pending.then(summary => {
						if (!summary) return;
						context.state.summary = summary;
						context.invalidate();
					});
				}
				return activityRow(label, "error", theme, context.state.summary);
			}
			return activityRow(label, calls.some(c => c.status === "cancelled") ? "cancelled" : "ok", theme);
		},
	};
}

export default function compactUiExtension(pi: ExtensionAPI) {
	const footer = registerFooter(pi);
	let theme: Theme | undefined;
	pi.registerMarkdownTransformer(source => theme ? textExamples(source, theme) : source, { messageTypes: ["assistant"] });
	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		theme = ctx.ui.theme;
		// Only suppress collapsed placeholders. Pi owns Ctrl+T and the expanded blocks.
		ctx.ui.setHiddenThinkingLabel("");
		ctx.ui.setEditorComponent((tui, theme, keys) => {
			const editor = new FooterEditor(tui, theme, keys, { embedWorkingStatus: true });
			editor.footer = footer;
			return editor;
		});
	});

	// Pi owns the spinner. Only change its label on explicit activity signals.
	pi.on("turn_start", (_, ctx) => {
		if (ctx.hasUI) ctx.ui.setWorkingMessage();
	});
	pi.on("message_update", ({ assistantMessageEvent }, ctx) => {
		if (!ctx.hasUI) return;
		switch (assistantMessageEvent.type) {
			case "thinking_start": return ctx.ui.setWorkingMessage("Thinking");
			case "toolcall_start": return ctx.ui.setWorkingMessage("Preparing tool");
			case "text_start": return ctx.ui.setWorkingMessage("Responding");
		}
	});
	pi.on("tool_execution_start", ({ parentToolCallId }, ctx) => {
		if (ctx.hasUI && !parentToolCallId) ctx.ui.setWorkingMessage("Running tools");
	});
	pi.on("agent_end", (_, ctx) => {
		if (ctx.hasUI) ctx.ui.setWorkingMessage();
	});

	const changes = registerPolish(pi);
	const summaries = registerPostmortem(pi);
	pi.registerToolRenderer((name, next) =>
		name === "codemode" ? codemodeRenderer(next(), changes, summaries) : next());
}
