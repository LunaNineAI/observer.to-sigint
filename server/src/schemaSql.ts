/** Split a SQL script into statements without breaking dollar quotes or string literals. */
export function splitSql(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let i = 0
  while (i < sql.length) {
    const rest = sql.slice(i)
    if (rest.startsWith('--')) {
      const end = sql.indexOf('\n', i)
      i = end === -1 ? sql.length : end + 1
      continue
    }
    if (rest.startsWith('/*')) {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? sql.length : end + 2
      continue
    }
    if (sql[i] === "'") {
      current += readQuote(sql, i)
      i += readQuote(sql, i).length
      continue
    }
    const dollar = /^\$[A-Za-z0-9_]*\$/.exec(rest)
    if (dollar) {
      const tag = dollar[0]
      const close = sql.indexOf(tag, i + tag.length)
      const end = close === -1 ? sql.length : close + tag.length
      current += sql.slice(i, end)
      i = end
      continue
    }
    if (sql[i] === ';') {
      push(statements, current)
      current = ''
      i += 1
      continue
    }
    current += sql[i]
    i += 1
  }
  push(statements, current)
  return statements
}

function readQuote(sql: string, start: number): string {
  let out = "'"
  let i = start + 1
  while (i < sql.length) {
    if (sql[i] === "'" && sql[i + 1] === "'") {
      out += "''"
      i += 2
      continue
    }
    out += sql[i]
    if (sql[i] === "'") return out
    i += 1
  }
  return out
}

function push(statements: string[], current: string): void {
  const statement = current.trim()
  if (statement) statements.push(statement)
}
