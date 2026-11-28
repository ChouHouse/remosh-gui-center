// SQLite 檢視器 (public/js/apps/sqlite) on the server: the copies it reads are closed with the session.
import { sqliteOpen, sqliteClose, sqliteRows, sqliteQuery, dropSqlite } from './sqlite.js';

export const ops = { open: sqliteOpen, close: sqliteClose, rows: sqliteRows, query: sqliteQuery };
export const dispose = dropSqlite;
