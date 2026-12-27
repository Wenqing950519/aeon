// A table as a file that a spreadsheet opens: with the mark that keeps Chinese readable, and every text as a text.
// A spreadsheet takes a cell that begins like this for a formula, and what an AI wrote must never run there.
const FORMULA = /^[=+\-@\t\r]/;

function cell(value) {
  const text = String(value);
  const harmless = typeof value !== 'number' && FORMULA.test(text) ? `'${text}` : text;
  return `"${harmless.replaceAll('"', '""')}"`;
}

export const asSpreadsheet = ({ columns, rows }) => `\uFEFF${[columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
