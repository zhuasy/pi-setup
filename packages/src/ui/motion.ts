import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, truncateToWidth, type Component } from "@earendil-works/pi-tui";

const styles = ["Pixel orbit", "Arc", "Shimmer", "Bloom", "Static"] as const;
type Motion = typeof styles[number];
const frames: Record<Motion, string> = {
	"Pixel orbit": "⠖⠲⠴⠦",
	Arc: "◜◠◝◞◡◟",
	Shimmer: "●",
	Bloom: "✶✶✷✸✹✺✹✸✷✶✶✶",
	Static: "●",
};
const graphemes = new Intl.Segmenter();

function action(style: Motion, label: string, theme: Theme, time: number) {
	const glyphs = frames[style];
	const icon = theme.fg("accent", glyphs[Math.floor(time / 160) % glyphs.length]);
	if (style !== "Shimmer") return icon + " " + theme.fg("toolTitle", label);

	// Sweep a highlight across whole characters, never across ANSI sequences.
	const chars = Array.from(graphemes.segment(label), part => part.segment);
	const center = (time % 1920) / 1920 * (chars.length + 16) - 8;
	return icon + " " + chars.map((char, i) => {
		const light = Math.max(0, 1 - Math.abs(i - center) / 7);
		return theme.style(char, { fg: mixColors(theme.colors.muted, theme.colors.toolTitle, 0.3 + 0.7 * light, "srgb") });
	}).join("");
}

export function registerMotion(pi: ExtensionAPI) {
	let selected: Motion = "Static";
	pi.on("session_start", () => { selected = "Static"; });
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
								theme.fg(i === index ? "accent" : "muted", (i === index ? "› " : "  ") + style.padEnd(13))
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
