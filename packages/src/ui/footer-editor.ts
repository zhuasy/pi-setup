import { CustomEditor, type Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, renderFakeCursor } from '@earendil-works/pi-tui';

type Indicator = Parameters<CustomEditor['setWorkingStatusIndicator']>[0];

export class FooterEditor extends CustomEditor {
  palette!: Pick<Theme, 'fg'>;
  working?: (width: number) => string;
  private indicator?: Indicator;
  private statusRows = 0;

  override setPaddingX(padding: number) {
    // Let Pi account for the prompt in wrapping, cursor movement and mouse hits.
    super.setPaddingX(Math.max(3, padding));
  }

  override setWorkingStatusIndicator(indicator: Indicator) {
    this.indicator = indicator;
  }

  protected override renderTopBorder(width: number, hidden: number) {
    return width < 7 ? super.renderTopBorder(width, hidden) : ' ' + super.renderTopBorder(width - 2, hidden);
  }

  protected override renderBottomBorder(width: number, hidden: number) {
    return width < 7 ? super.renderBottomBorder(width, hidden) : ' ' + super.renderBottomBorder(width - 2, hidden);
  }

  override render(width: number) {
    const lines = super.render(width);
    const theme = this.palette;
    const inset = Math.min(this.getPaddingX(), Math.floor((width - 1) / 2));
    if (inset >= 2) {
      const prefix = ' '.repeat(inset - 2) + theme.fg('text', '❯ ');
      let body = lines[1].slice(inset);
      if (!this.getText()) {
        const ghost = 'Ask Pi anything'.slice(0, width - 2 * inset);
        const cursor = (this.focused ? CURSOR_MARKER : '') + renderFakeCursor(ghost[0]);
        body = theme.fg('dim', cursor + ghost.slice(1)) + ' '.repeat(width - inset - ghost.length);
      }
      lines[1] = prefix + body;
    }

    const status = this.indicator;
    this.statusRows = 0;
    if (status && width > 1) {
      const margin = Math.max(0, inset - 2);
      const room = width - 2 * margin;
      const label = status.kind === 'working' && this.working
        ? this.working(room) : status.renderInBorder(room);
      lines.unshift(' '.repeat(margin) + label);
      this.statusRows = 1;
    }
    return lines;
  }

  override handleMouse(event: Parameters<CustomEditor['handleMouse']>[0]) {
    if (event.y < this.statusRows) return;
    return super.handleMouse({ ...event, y: event.y - this.statusRows, height: event.height - this.statusRows });
  }
}
