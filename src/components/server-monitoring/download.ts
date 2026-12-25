/** Files made in the browser. */

/** A spreadsheet runs a cell that begins like a formula; a quote in front keeps it text. Plain numbers stay numbers. */
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) && !/^-?\d[\d,.]*%?$/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};
export const csvLine = (values: readonly unknown[]): string => values.map(cell).join(',');

export function download(name: string, type: string, content: string | Uint8Array<ArrayBuffer>): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
