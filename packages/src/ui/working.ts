import { estimateTokens, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

const stars = "✳✶✻✽✻✶✳✢·✢";
const verbs = ["Cooking", "Tinkering", "Brewing", "Puttering", "Simmering", "Crafting", "Conjuring", "Whittling"];

export function registerWorking(pi: ExtensionAPI, now = () => performance.now()) {
	let started = 0;
	let firstVerb = verbs.length - 1;
	let tokens = 0;
	let estimated = false;
	let chars = 0;

	pi.on("agent_start", () => {
		started = now();
		firstVerb = (firstVerb + 1) % verbs.length;
		tokens = chars = 0;
		estimated = false;
	});
	// Count only new output, not the whole growing message on every frame.
	pi.on("message_update", ({ assistantMessageEvent: event }) => {
		if (event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta") {
			chars += event.delta.length;
		}
	});
	pi.on("message_end", ({ message }) => {
		if (message.role !== "assistant") return;
		const output = message.usage.output;
		const count = output || estimateTokens(message);
		if (!output && count) estimated = true;
		tokens += count;
		chars = 0;
	});

	return (theme: Theme, width: number) => {
		const ms = Math.max(0, now() - started);
		const seconds = Math.floor(ms / 1000);
		const elapsed = (seconds >= 60 ? Math.floor(seconds / 60) + "m " : "") + seconds % 60 + "s";
		const count = tokens + Math.ceil(chars / 4);
		const amount = count >= 1000 ? (count / 1000).toFixed(1) + "k" : String(count);
		const usage = count ? " · ↓ " + (estimated || chars ? "~" : "") + amount + (count === 1 ? " token" : " tokens") : "";
		const star = stars[Math.floor(ms / 160) % stars.length];
		const verb = verbs[(firstVerb + Math.floor(ms / 10000)) % verbs.length];
		const title = theme.fg("syntaxNumber", star + " " + verb + "…");
		for (const suffix of [" (" + elapsed + usage + ")", " (" + elapsed + ")", ""]) {
			if (visibleWidth(title + suffix) <= width) return title + theme.fg("muted", suffix);
		}
		return theme.fg("syntaxNumber", star);
	};
}
