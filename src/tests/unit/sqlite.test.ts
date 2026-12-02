import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { querySqlite } from '../../core/sqlite.js';

test('SQLite translations can be queried through sql.js', async () => {
  const SQL = await initSqlJs();
  const database = new SQL.Database();
  database.run('create table translations (id integer, sura integer, aya integer, translation text, footnotes text)');
  database.run("insert into translations values (1, 1, 1, 'Hello', '[1] Note'), (2, 1, 2, 'World', null)");
  const bytes = database.export();
  database.close();

  const result = await querySqlite(bytes, 'select sura, aya, translation from translations order by aya');
  assert.deepEqual(result[0]?.columns, ['sura', 'aya', 'translation']);
  assert.deepEqual(result[0]?.values, [[1, 1, 'Hello'], [1, 2, 'World']]);
});
