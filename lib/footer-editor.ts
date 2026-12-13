import { CustomEditor } from '@earendil-works/pi-coding-agent';

export class FooterEditor extends CustomEditor {
  footer?: (width: number, border: (s: string) => string) => string;

  protected override renderBottomBorder(width: number, hidden: number) {
    return this.footer && !hidden && width >= 8
      ? this.footer(width, (s) => this.borderColor(s))
      : super.renderBottomBorder(width, hidden);
  }
}
