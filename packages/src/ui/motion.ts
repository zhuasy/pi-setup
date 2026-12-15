import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, rgbColor, truncateToWidth, type Component } from "@earendil-works/pi-tui";

const styles = ["Shimmer", "Pixel orbit", "Bloom", "Static"] as const;
type Motion = typeof styles[number];
const frames: Record<Exclude<Motion, "Shimmer">, string> = {
	"Pixel orbit": "⠖⠲⠴⠦",
	Bloom: "✶✶✷✸✹✺✹✸✷✶✶✶",
	Static: "›",
};
const graphemes = new Intl.Segmenter();
const amber = rgbColor(224, 154, 100);
const gold = rgbColor(230, 195, 106);

function action(style: Motion, label: string, theme: Theme, time: number) {
	if (style !== "Shimmer") {
		const glyphs = frames[style];
		const icon = theme.fg("text", glyphs[Math.floor(time / 160) % glyphs.length]);
		return icon + " " + theme.fg("text", label);
	}

	// Sweep a highlight across whole characters, never across ANSI sequences.
	const chars = Array.from(graphemes.segment(label), part => part.segment);
	const radius = Math.max(4, chars.length / 4);
	const phase = (time % 1600) / 1600;
	const center = phase * (chars.length + 2 * radius) - radius;
	// The pulse and the result mark occupy the same cell.
	const pulse = (1 - Math.cos(2 * Math.PI * phase)) / 2;
	const dot = theme.style(pulse > 0.6 ? "•" : "·", { fg: mixColors(amber, gold, pulse, "srgb") });
	return dot + " " + chars.map((char, i) => {
		const distance = Math.min(1, Math.abs(i + 0.5 - center) / radius);
		const light = (1 + Math.cos(Math.PI * distance)) / 2;
		return theme.style(char, { fg: mixColors(theme.colors.muted, theme.colors.text, light, "srgb") });
	}).join("");
}

export function registerMotion(pi: ExtensionAPI) {
	let selected: Motion = "Shimmer";
	pi.on("session_start", () => { selected = "Shimmer"; });
	pi.registerCommand("motion", {
		description: "Preview running action animations for this session",
		async handler(_, ctx) {
			if (!ctx.hasUI) return;
			selected = await ctx.ui.custom<Motion>((tui, theme, keys, done) => {
				let index = styles.indexOf(selected);
				// The preview can run while Pi is idle, without the editor spinner.
				const timer = setInterval(() => tui.requestRender(), 80);
				return {
					dispose() { clearInterval(timer); },
					invalidate() {},
					handleInput(data) {
						if (keys.matches(data, "tui.select.cancel")) return done(selected);
						if (keys.matches(data, "tui.select.confirm")) return done(styles[index]);
						if (keys.matches(data, "tui.select.up")) index = (index + styles.length - 1) % styles.length;
						if (keys.matches(data, "tui.select.down")) index = (index + 1) % styles.length;
						tui.requestRender();
					},
					render(width) {
						const now = performance.now();
						return [
							theme.fg("muted", "  Running actions · this session"),
							...styles.map((style, i) =>
								theme.fg(i === index ? "text" : "muted", (i === index ? "› " : "  ") + style.padEnd(13))
								+ action(style, "Check project settings", theme, now)),
							theme.fg("muted", "  ↑↓ Move   Enter Apply   Esc Cancel"),
						].map(line => truncateToWidth(line, width, "…"));
					},
				};
			});
		},
	});

	// Pi's editor spinner already redraws the terminal while a tool is running.
	return (label: string, theme: Theme): Component => ({
		invalidate() {},
		render: width => [truncateToWidth("  " + action(selected, label, theme, performance.now()), width, "…")],
	});
}
