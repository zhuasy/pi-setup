import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';

export class FooterEditor extends CustomEditor {
  footer?: (width: number, border: (s: string) => string) => string;

  working?: (width: number) => string;
  private isWorking = false;
  private bottomBorder = '';
  private bottomRow = 0;

  override render(width: number) {
    const lines = super.render(width);
    // Pi appends completion suggestions after the bottom border.
    this.bottomRow = this.tui.terminal.rows >= 16 ? lines.lastIndexOf(this.bottomBorder) : 0;
    if (this.bottomRow > 0) {
      const space = ' '.repeat(width);
      lines.splice(this.bottomRow, 0, space);
      lines.splice(1, 0, space);
    }
    return lines;
  }

  override handleMouse(event: Parameters<CustomEditor['handleMouse']>[0]) {
    if (this.bottomRow <= 0 || event.y === 0) return super.handleMouse(event);
    // Map both padding rows to their adjacent borders, not to editable text.
    const offset = event.y > this.bottomRow + 1 ? 2 : 1;
    return super.handleMouse({ ...event, y: event.y - offset, height: event.height - 2 });
  }

  override setWorkingStatusIndicator(indicator: Parameters<CustomEditor['setWorkingStatusIndicator']>[0]) {
    super.setWorkingStatusIndicator(indicator);
    this.isWorking = indicator?.kind === 'working';
  }

  protected override renderTopBorder(width: number, hidden: number) {
    // Keep Pi's redraw cadence, scroll hints, retry and compaction indicators.
    if (!this.isWorking || !this.working || hidden || width < 6) return super.renderTopBorder(width, hidden);
    const status = this.working(width - 5);
    return this.borderColor('── ') + status + this.borderColor(' ' + '─'.repeat(width - visibleWidth(status) - 4));
  }

  protected override renderBottomBorder(width: number, hidden: number) {
    this.bottomBorder = this.footer && !hidden && width >= 8
      ? this.footer(width, (s) => this.borderColor(s))
      : super.renderBottomBorder(width, hidden);
    return this.bottomBorder;
  }
}
