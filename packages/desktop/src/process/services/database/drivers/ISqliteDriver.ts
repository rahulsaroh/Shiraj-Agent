// src/process/services/database/drivers/ISqliteDriver.ts

export interface IStatement {
  get(...args: unknown[]): unknown;
  all(...args: unknown[]): unknown[];
  run(...args: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface ISqliteDriver {
  prepare(sql: string): IStatement;
  exec(sql: string): void;
  pragma(sql: string, options?: { simple?: boolean }): unknown;
  transaction<T>(fn: (...args: unknown[]) => T): (...args: unknown[]) => T;
  /** Begin a manual transaction (supports async operations) */
  beginTransaction(): void;
  /** Commit a manual transaction */
  commitTransaction(): void;
  /** Rollback a manual transaction */
  rollbackTransaction(): void;
  close(): void;
}
