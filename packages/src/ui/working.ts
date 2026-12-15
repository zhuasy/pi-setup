import { estimateTokens, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, visibleWidth } from "@earendil-works/pi-tui";

const stars = "✳✶✻✽✻✶✳✢·✢";
const verbs = ["Cooking", "Tinkering", "Brewing", "Puttering", "Simmering", "Crafting", "Conjuring", "Whittling"];

// A one-second sweep, then three seconds at rest. Only the verb changes color.
function shimmer(label: string, theme: Theme, ms: number) {
	const phase = (ms - 600) % 4000;
	if (phase <= 0 || phase >= 1000) return theme.fg("muted", label);
	const center = (label.length + 6) * phase / 1000 - 3;
	return Array.from(label, (char, i) => {
		const distance = Math.min(1, Math.abs(i + 0.5 - center) / 3);
		const light = (1 + Math.cos(Math.PI * distance)) / 2;
		return theme.style(char, { fg: mixColors(theme.colors.muted, theme.colors.text, light, "srgb") });
	}).join("");
}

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
		const icon = theme.fg("text", star);
		const title = icon + " " + shimmer(verb + "…", theme, ms);
		for (const suffix of [" (" + elapsed + usage + ")", " (" + elapsed + ")", ""]) {
			if (visibleWidth(title + suffix) <= width) return title + theme.fg("muted", suffix);
		}
		return icon;
	};
}
