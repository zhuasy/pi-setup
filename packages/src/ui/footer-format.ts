type Theme = { fg(color: 'muted' | 'warning' | 'error', text: string): string };

export function formatContext(percent: number | null, theme: Theme, decimals = 1) {
  if (percent === null || !Number.isFinite(percent)) return theme.fg('muted', '?');
  const tone = percent >= 90 ? 'error' : percent >= 70 ? 'warning' : 'muted';
  return theme.fg(tone, percent.toFixed(decimals) + '%');
}
