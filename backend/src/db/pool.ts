import mysql from 'mysql2/promise';
import { config } from '../config.js';

// One pool for all tenants (shared schema, T03 Part 2). Nothing tenant-specific is ever stored in a
// connection's session state (no SET @tenant), so a pooled connection can't leak one tenant into
// the next request (T03 slide 6).
export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  timezone: 'Z',                // every DATETIME is UTC
  dateStrings: false,
  supportBigNumbers: true,      // BIGINT ids come back as numbers while they fit in 2^53
  bigNumberStrings: false,
  decimalNumbers: false,        // DECIMAL money stays a string: no float rounding
  namedPlaceholders: false,
});

export type Db = mysql.Pool | mysql.PoolConnection;
export type Row = mysql.RowDataPacket;
export type Result = mysql.ResultSetHeader;
