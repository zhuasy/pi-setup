import { CustomEditor, type Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, renderFakeCursor } from '@earendil-works/pi-tui';

type Indicator = Parameters<CustomEditor['setWorkingStatusIndicator']>[0];

export class FooterEditor extends CustomEditor {
  palette!: Theme;
  working?: (width: number) => string;
  private indicator?: Indicator;
  private bottomBorder = '';

  override setPaddingX(padding: number) {
    // Let Pi account for the rail and inset in wrapping, cursor movement and mouse hits.
    super.setPaddingX(Math.max(4, padding));
  }

  override setWorkingStatusIndicator(indicator: Indicator) {
    this.indicator = indicator;
  }

  status(width: number) {
    if (!this.indicator || width < 1) return '';
    return this.indicator.kind === 'working' && this.working
      ? this.working(width) : this.indicator.renderInBorder(width);
  }

  protected override renderTopBorder(width: number, hidden: number) {
    return hidden ? super.renderTopBorder(width, hidden) : '';
  }

  protected override renderBottomBorder(width: number, hidden: number) {
    this.bottomBorder = hidden ? super.renderBottomBorder(width, hidden) : '';
    return this.bottomBorder;
  }

  override render(width: number) {
    const lines = super.render(width);
    const bottom = lines.indexOf(this.bottomBorder, 1);
    if (width < 9 || bottom < 2) return lines;

    const theme = this.palette;
    const inset = Math.min(this.getPaddingX(), Math.floor((width - 1) / 2));
    const inner = width - 2 * inset;
    const rail = ' ' + theme.fg('accent', '│');
    const row = (s: string) => rail + theme.bg('customMessageBg', s);
    // Paint only the inner half of each padding row, leaving space above the footer.
    const cap = (tip: string, fill: string) => ' ' + theme.fg('accent', tip)
      + theme.style(fill.repeat(width - 3), { fg: theme.colors.customMessageBg });

    if (!this.getText()) {
      const ghost = 'Ask Pi anything'.slice(0, inner);
      const cursor = (this.focused ? CURSOR_MARKER : '') + renderFakeCursor(ghost[0]);
      lines[1] = ' '.repeat(inset) + theme.fg('dim', cursor + ghost.slice(1))
        + ' '.repeat(width - inset - ghost.length);
    }

    // Keep Pi's scroll indicators and replace only the outer cells of its padding.
    lines[0] ||= cap('╷', '▄');
    for (let i = 1; i < bottom; i++) lines[i] = row(lines[i].slice(2, -1));
    lines[bottom] ||= cap('╵', '▀');
    return lines;
  }
}
