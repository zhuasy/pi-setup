import { CustomEditor, type Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, renderFakeCursor } from '@earendil-works/pi-tui';

type Indicator = Parameters<CustomEditor['setWorkingStatusIndicator']>[0];

export class FooterEditor extends CustomEditor {
  palette!: Pick<Theme, 'fg' | 'bg'>;
  working?: (width: number) => string;
  private indicator?: Indicator;
  private statusRows = 0;
  private bottomBorder = '';

  override setPaddingX(padding: number) {
    // Let Pi account for the prompt in wrapping, cursor movement and mouse hits.
    super.setPaddingX(Math.max(4, padding));
  }

  override setWorkingStatusIndicator(indicator: Indicator) {
    this.indicator = indicator;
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

    // Reuse the border rows for padding. Leave scroll indicators and completions intact.
    const bottom = lines.indexOf(this.bottomBorder, 1);
    if (width >= 9 && bottom > 1) {
      for (let i = 1; i < bottom; i++) {
        lines[i] = ' ' + theme.bg('customMessageBg', lines[i].slice(1, -1));
      }
      const pad = ' ' + theme.bg('customMessageBg', ' '.repeat(width - 2));
      lines[0] ||= pad;
      lines[bottom] ||= pad;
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
