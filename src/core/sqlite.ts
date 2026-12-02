import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';

let sqlPromise: ReturnType<typeof initSqlJs> | null = null;

function sql(): Promise<Awaited<ReturnType<typeof initSqlJs>>> {
  if (!sqlPromise) sqlPromise = initSqlJs();
  return sqlPromise;
}

export interface SqliteRows {
  columns: string[];
  values: unknown[][];
}

/** Run a read-only query against an installed SQLite file. */
export async function querySqlite(bytes: Uint8Array, sqlText: string): Promise<SqliteRows[]> {
  const SQL = await sql();
  const database = new SQL.Database(bytes);
  try {
    return database.exec(sqlText) as SqliteRows[];
  } finally {
    database.close();
  }
}
