import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { splitSql } from './schemaSql.js'

const quoted = splitSql("SELECT 'a;b'; SELECT 1;")
assert.deepEqual(quoted, ["SELECT 'a;b'", 'SELECT 1'])

const block = splitSql(`DO $$
BEGIN
  PERFORM 1;
END $$;
SELECT 2;`)
assert.equal(block.length, 2)
assert.match(block[0], /^DO \$\$/)
assert.match(block[0], /PERFORM 1;/)
assert.equal(block[1], 'SELECT 2')

const schema = splitSql(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
assert.ok(schema.length > 40, 'schema runs as separate statements')
assert.equal(schema.filter((statement) => statement.startsWith('DO $$')).length, 2)
const reviews = schema.find((statement) => statement.includes('ALTER TABLE reviews DROP CONSTRAINT'))
assert.match(reviews ?? '', /ALTER TABLE reviews DROP CONSTRAINT/)
const rangeSnapshot = schema.find((statement) => statement.includes('range_snapshot_pkey'))
assert.match(rangeSnapshot ?? '', /range_snapshot_site_fkey/)
assert.ok(schema.every((statement) => !statement.includes('CREATE TABLE IF NOT EXISTS users') || statement.startsWith('CREATE TABLE IF NOT EXISTS users')))
assert.equal(schema.filter((statement) => statement.includes('CREATE TABLE IF NOT EXISTS users (')).length, 1)
assert.ok(schema.some((statement) => statement.startsWith('CREATE INDEX IF NOT EXISTS reviews_user_built')))

console.log('schema sql checks passed')
