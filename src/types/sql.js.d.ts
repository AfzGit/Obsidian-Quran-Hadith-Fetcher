declare module 'sql.js/dist/sql-wasm-inline.js' {
  export interface SqlJsQueryResult {
    columns: string[];
    values: unknown[][];
  }
  export interface SqlJsDatabase {
    exec(sql: string): SqlJsQueryResult[];
    run(sql: string): void;
    export(): Uint8Array;
    close(): void;
  }
  export interface SqlJsStatic {
    Database: new (data?: Uint8Array) => SqlJsDatabase;
  }
  export default function initSqlJs(config?: unknown): Promise<SqlJsStatic>;
}
