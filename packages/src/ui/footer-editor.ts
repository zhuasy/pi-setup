import { CustomEditor } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';

export class FooterEditor extends CustomEditor {
  footer?: (width: number, border: (s: string) => string) => string;

  working?: (width: number) => string;
  private isWorking = false;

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
    return this.footer && !hidden && width >= 8
      ? this.footer(width, (s) => this.borderColor(s))
      : super.renderBottomBorder(width, hidden);
  }
}
