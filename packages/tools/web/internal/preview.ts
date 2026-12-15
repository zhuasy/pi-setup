export const previewChars = 8000;

export function excerpt(text: string, max: number) {
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max;
  return text.slice(0, end) + `\n[Preview: ${end} of ${text.length} characters]`;
}
