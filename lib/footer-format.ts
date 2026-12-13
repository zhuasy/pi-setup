type Theme = { fg(color: 'muted' | 'warning' | 'error', text: string): string };

export function formatContext(percent: number | null, theme: Theme, bar = false) {
  if (percent === null || !Number.isFinite(percent)) return theme.fg('muted', '?');
  const tone = percent >= 90 ? 'error' : percent >= 70 ? 'warning' : 'muted';
  const filled = Math.round(Math.max(0, Math.min(100, percent)) * 8 / 100);
  const meter = bar ? '━'.repeat(filled) + '─'.repeat(8 - filled) + '  ' : '';
  return theme.fg(tone, meter + percent.toFixed(1) + '%');
}
