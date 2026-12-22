export const ASCII_WHITESPACE = "\t\n\f\r ";
export const HTTP_WHITESPACE = "\t\n\r ";

export function trimmed(text: string, whitespace: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && whitespace.includes(text.charAt(start))) start += 1;
  while (end > start && whitespace.includes(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}
