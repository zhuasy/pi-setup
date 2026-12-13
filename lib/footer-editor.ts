import { CustomEditor } from '@earendil-works/pi-coding-agent';

import { visibleWidth } from '@earendil-works/pi-tui';

export class FooterEditor extends CustomEditor {
  directory?: (width: number) => string;

  protected override renderTopBorder(width: number, hidden: number) {
    const label = hidden ? '' : this.directory?.(width);
    if (!label) return super.renderTopBorder(width, hidden);
    const left = super.renderTopBorder(width - visibleWidth(label) - 5, hidden);
    return left + ' ' + label + this.borderColor(' ───');
  }

  footer?: (width: number, border: (s: string) => string) => string;

  protected override renderBottomBorder(width: number, hidden: number) {
    return this.footer && !hidden && width >= 8
      ? this.footer(width, (s) => this.borderColor(s))
      : super.renderBottomBorder(width, hidden);
  }
}
