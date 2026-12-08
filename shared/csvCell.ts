/**
 * One CSV cell, neutralised for a spreadsheet.
 *
 * A radio name, a site name, or a device name is chosen by whoever is
 * broadcasting or by another tenant, and a spreadsheet runs a cell that starts
 * with `=`, `+`, `-`, `@`, a tab, or a carriage return as a formula. A leading
 * apostrophe is how a spreadsheet is told the cell is text, so an exported
 * archive cannot run a command or fetch a URL when it is opened.
 *
 * Numbers are written as they are: a negative signal reading is a number, not
 * a formula, and it must stay one for the reader that parses the file back.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let text = value
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
