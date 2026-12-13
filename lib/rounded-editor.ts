import { CustomEditor } from '@earendil-works/pi-coding-agent';
import type { TuiMouseEvent } from '@earendil-works/pi-tui';

// Preserve Pi's text, cursor markers, history, status and completion rendering.
export class RoundedEditor extends CustomEditor {
  footer?: (width: number, border: (s: string) => string) => string;
  private bottom = '';
  private inset = 0;

  protected override renderBottomBorder(width: number, hidden: number) {
    this.bottom =
      this.footer && !hidden && this.inset
        ? this.footer(width, (s) => this.borderColor(s))
        : super.renderBottomBorder(width, hidden);
    return this.bottom;
  }

  override render(width: number) {
    this.inset = width >= 8 ? 1 : 0;
    const lines = super.render(width - this.inset * 2);
    if (!this.inset) return lines;
    const end = lines.indexOf(this.bottom, 1);
    const edge = (s: string) => this.borderColor(s);
    return lines.map((line, i) => {
      if (i === 0) return edge('╭') + line + edge('╮');
      if (i === end) return edge('╰') + line + edge('╯');
      if (i > end) return ' ' + line + ' ';
      return edge('│') + line + edge('│');
    });
  }

  override handleMouse(event: TuiMouseEvent) {
    const width = event.width - this.inset * 2;
    return super.handleMouse({ ...event, width, x: Math.max(0, Math.min(width - 1, event.x - this.inset)) });
  }
}
