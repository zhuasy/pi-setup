import { estimateTokens, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { frameAt, registerSpinner, spinners } from "./spinners/index.ts";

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
	const chooseSpinner = registerSpinner(pi);
	let spinner = spinners[0];
	let started = 0;
	let firstVerb = verbs.length - 1;
	let tokens = 0;
	let chars = 0;

	pi.on("agent_start", () => {
		started = now();
		spinner = chooseSpinner();
		firstVerb = (firstVerb + 1) % verbs.length;
		tokens = chars = 0;
	});
	// Count only new output, not the whole growing message on every frame.
	pi.on("message_update", ({ assistantMessageEvent: event }) => {
		if (event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta") {
			chars += event.delta.length;
		}
	});
	pi.on("message_end", ({ message }) => {
		if (message.role !== "assistant") return;
		tokens += message.usage.output || estimateTokens(message);
		chars = 0;
	});

	return (theme: Theme, width: number) => {
		const ms = Math.max(0, now() - started);
		const seconds = Math.floor(ms / 1000);
		const elapsed = (seconds >= 60 ? Math.floor(seconds / 60) + "m " : "") + seconds % 60 + "s";
		const count = tokens + Math.ceil(chars / 4);
		const amount = count >= 1000 ? (count / 1000).toFixed(1) + "k" : String(count);
		const usage = count ? " · ↓ " + amount + (count === 1 ? " token" : " tokens") : "";
		const frame = frameAt(spinner, ms);
		const verb = verbs[(firstVerb + Math.floor(ms / 10000)) % verbs.length];
		const icon = frame ? theme.fg("text", frame) : "";
		const title = (icon ? icon + " " : "") + shimmer(verb + "…", theme, ms);
		for (const suffix of [" (" + elapsed + usage + ")", " (" + elapsed + ")", ""]) {
			if (visibleWidth(title + suffix) <= width) return title + theme.fg("muted", suffix);
		}
		return icon || truncateToWidth(title, width, "");
	};
}
