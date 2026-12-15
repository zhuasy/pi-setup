import { localPath, snapshot } from "./write-preview.ts";
import { generateDiffString, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";

export type Change = { lines: string[]; label?: string; totals?: string };

function clean(line: string) {
	return line.replace(/\t/g, "    ").replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

// Bound both stored live previews and work on long/minified lines. Never read a
// file after the operation and mistake the new content for the previous version.
export function changeFor(name: string, args: any, details?: any): Change | undefined {
	if (name !== "edit" && name !== "write") return;
	const diff = details?.diff ?? details?.patch;
	if (typeof diff === "string" && diff) {
		const lines = diff.split("\n", 201).map(line => clean(line.slice(0, 512)));
		if (lines.length > 200) lines[200] = "…";
		// Only Pi's numbered display diff gives actual line changes. Replay may
		// only supply replacement text, and a write may overwrite an existing file.
		if (details.diff && lines.length <= 200) {
			const added = lines.filter(line => /^\+ *\d+ /.test(line)).length;
			const removed = lines.filter(line => /^- *\d+ /.test(line)).length;
			if (added || removed) return { lines, totals: "+" + added + " −" + removed };
		}
		return { lines };
	}
	if (name === "write" && typeof args?.content === "string") {
		// Pi's write replaces files too. Don't claim these are all additions.
		return { label: "written content", lines: args.content.split("\n", 201).map((s: string, i: number) =>
			i === 200 ? "…" : "│ " + clean(s.slice(0, 512))) };
	}
	if (name === "edit") {
		const lines: string[] = [];
		for (const edit of Array.isArray(args?.edits) ? args.edits : [args]) {
			if (typeof edit?.oldText !== "string" || typeof edit.newText !== "string") continue;
			for (const [sign, value] of [["-", edit.oldText], ["+", edit.newText]]) {
				if (!value) continue;
				for (const line of value.split("\n", 201)) {
					if (lines.length === 200) return { lines: [...lines, "…"] };
					lines.push(sign + " " + clean(line.slice(0, 512)));
				}
			}
		}
		if (lines.length) return { lines };
	}
}

export function changeLines(change: Change | undefined, theme: Theme, expanded = false): string[] {
	if (!change) return [];
	const { lines, label } = change;
	const result = label ? ["    " + theme.fg("dim", label)] : [];
	const shown = expanded || lines.length <= 10 ? lines : [...lines.slice(0, 5), "…", ...lines.slice(-4)];
	for (const line of shown) {
		const color = /^[+│]/.test(line) ? "toolDiffAdded" : line.startsWith("-") ? "toolDiffRemoved" : "toolDiffContext";
		result.push("    " + theme.fg(color, line));
	}
	return result;
}

export type Row = { key: string; previews: string[]; count: number };

// Pi owns one independently expandable component per call. Keep only adjacency
// across uninterrupted runs. Compute visibility at paint time so parallel
// completions and per-row clicks do not require invalidating sibling components.
export class CallGroups {
	private links = new Map<string, { prev?: string; next?: string }>();
	private rows = new Map<string, Row>();
	private tail?: string;
	private ambiguous = new Set<string>();

	clear() {
		this.links.clear();
		this.rows.clear();
		this.ambiguous.clear();
		this.tail = undefined;
	}

	index(content: readonly { type: string; id?: string }[]) {
		let prev = this.tail;
		for (const part of content) {
			const id = part.type === "toolCall" ? part.id : undefined;
			if (id && this.links.has(id)) {
				// A reused provider ID cannot reliably identify a row.
				this.ambiguous.add(id);
				this.rows.delete(id);
				prev = undefined;
				continue;
			}
			if (id) {
				this.links.set(id, { prev });
				if (prev) this.links.get(prev)!.next = id;
			}
			prev = id;
		}
		this.tail = prev;
	}

	boundary() {
		this.tail = undefined;
	}

	set(id: string, row?: Row) {
		if (row && this.links.has(id) && !this.ambiguous.has(id)) this.rows.set(id, row);
		else this.rows.delete(id);
	}

	// An empty run belongs to the preceding row. Undefined means render normally.
	run(id: string): Row[] | undefined {
		const row = this.rows.get(id);
		if (!row) return;
		const { prev, next } = this.links.get(id)!;
		if (prev && this.rows.get(prev)?.key === row.key) return [];
		const rows = [row];
		let cursor = next;
		while (cursor && this.rows.get(cursor)?.key === row.key) {
			rows.push(this.rows.get(cursor)!);
			cursor = this.links.get(cursor)?.next;
		}
		return rows;
	}
}

export function registerPolish(pi: ExtensionAPI) {
	const groups = new CallGroups();
	const changes = new Map<string, Change>();
	const pending = new Map<string, { path: string; before?: string }>();
	function remember(id: string, change?: Change) {
		if (!change) return;
		changes.set(id, change);
		if (changes.size > 64) changes.delete(changes.keys().next().value!);
	}
	function reset() {
		groups.clear();
		changes.clear();
		pending.clear();
	}
	const restore = (ctx: ExtensionContext) => {
		reset();
		if (!ctx.hasUI) return;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "message") {
				if (entry.type === "custom_message" || entry.type === "compaction" || entry.type === "branch_summary") groups.boundary();
				continue;
			}
			const msg = entry.message;
			if (msg.role === "assistant") groups.index(msg.content);
			else if (msg.role !== "toolResult") groups.boundary();
			if (msg.role === "toolResult") {
				for (const call of msg.nestedCalls?.calls ?? []) {
					if (call.status === "ok") remember(call.id, changeFor(call.name, call.arguments));
				}
			}
		}
	};
	pi.on("session_start", (_, ctx) => restore(ctx));
	pi.on("session_tree", (_, ctx) => restore(ctx));
	pi.on("session_shutdown", reset);
	pi.on("agent_end", () => groups.boundary());
	pi.on("message_end", ({ message }, ctx) => {
		if (!ctx.hasUI) return;
		if (message.role === "assistant") groups.index(message.content);
		else if (message.role !== "toolResult") groups.boundary();
	});
	// Only preview small interactive writes. No restore history.
	pi.on("tool_call", (event, ctx) => {
		if (!ctx.hasUI || (event.toolName !== "write" && event.toolName !== "edit")) return;
		const path = event.input.path;
		if (typeof path !== "string") return;
		try {
			const file = localPath(ctx.cwd, path);
			const entry: { path: string; before?: string } = { path: file };
			let overlap = false;
			for (const other of pending.values()) {
				if (other.path === file) {
					delete other.before;
					overlap = true;
				}
			}
			pending.set(event.toolCallId, entry);
			if (!event.parentToolCallId || overlap || event.toolName !== "write" || pending.size > 32) return;
			const content = event.input.content;
			if (typeof content !== "string" || content.length > 32768 || content.includes("\0")) return;
			const data = snapshot(ctx.cwd, file)?.data;
			if (data && (data.length > 32768 || data.includes(0))) return;
			const before = data?.toString() ?? "";
			if (before.split("\n", 501).length <= 500 && content.split("\n", 501).length <= 500) entry.before = before;
		} catch { /* Unsupported path: show written content only. */ }
	});
	pi.on("tool_execution_end", ({ toolCallId }) => { pending.delete(toolCallId); });
	// Codemode's result only carries a truncated argument preview. Match the
	// original nested tool result by ID, never by path or completion order.
	pi.on("tool_result", (event, ctx) => {
		const write = pending.get(event.toolCallId);
		pending.delete(event.toolCallId);
		if (!ctx.hasUI || !event.parentToolCallId || event.isError) return;
		let details = event.details;
		if (write?.before !== undefined && !details && typeof event.input.content === "string") {
			details = generateDiffString(write.before, event.input.content, 2);
		}
		remember(event.toolCallId, changeFor(event.toolName, event.input, details));
	});
	return { groups, changes };
}
