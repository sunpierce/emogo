// Local storage (expo-sqlite). Every check-in is saved on the phone first, then uploaded,
// so nothing is lost when the network or the server is unavailable.
import * as SQLite from 'expo-sqlite';

let dbPromise = null;

export function getDb () {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync('emogo.db').then(async (db) => {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS records (
          id TEXT PRIMARY KEY NOT NULL,      -- UUID, also sent to the server (idempotent uploads)
          checkin_id TEXT NOT NULL,          -- the three records of one check-in share this
          type TEXT NOT NULL,                -- 'sentiment' | 'vlog' | 'gps'
          client_time TEXT NOT NULL,         -- ISO-8601
          payload TEXT NOT NULL,             -- JSON
          file_uri TEXT,                     -- local video file (vlogs)
          synced INTEGER NOT NULL DEFAULT 0,
          error TEXT
        );
        CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT);
      `);
      return db;
    });
  }
  return dbPromise;
}

export function uuid () {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function addRecord ({ checkinId, type, clientTime, payload, fileUri = null }) {
  const db = await getDb();
  const id = uuid();
  await db.runAsync(
    'INSERT INTO records (id, checkin_id, type, client_time, payload, file_uri) VALUES (?, ?, ?, ?, ?, ?)',
    id, checkinId, type, clientTime, JSON.stringify(payload), fileUri
  );
  return id;
}

const parse = (r) => ({ ...r, payload: JSON.parse(r.payload || '{}'), synced: !!r.synced });

export async function listRecords (limit = 300) {
  const db = await getDb();
  const rows = await db.getAllAsync('SELECT * FROM records ORDER BY client_time DESC LIMIT ?', limit);
  return rows.map(parse);
}

export async function pendingRecords () {
  const db = await getDb();
  const rows = await db.getAllAsync('SELECT * FROM records WHERE synced = 0 ORDER BY client_time ASC');
  return rows.map(parse);
}

export async function markSynced (id) {
  const db = await getDb();
  await db.runAsync('UPDATE records SET synced = 1, error = NULL WHERE id = ?', id);
}

export async function markError (id, message) {
  const db = await getDb();
  await db.runAsync('UPDATE records SET error = ? WHERE id = ?', String(message).slice(0, 300), id);
}

export async function stats () {
  const db = await getDb();
  const rows = await db.getAllAsync(
    'SELECT type, COUNT(*) AS n, SUM(synced) AS synced, MIN(client_time) AS first, MAX(client_time) AS last FROM records GROUP BY type'
  );
  const out = { sentiment: null, vlog: null, gps: null, pending: 0 };
  for (const r of rows) {
    out[r.type] = r;
    out.pending += r.n - (r.synced || 0);
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t = await db.getFirstAsync(
    "SELECT COUNT(DISTINCT checkin_id) AS n FROM records WHERE client_time >= ?", today.toISOString()
  );
  out.todayCheckins = t?.n || 0;
  return out;
}

export async function getSetting (key, fallback = '') {
  const db = await getDb();
  const row = await db.getFirstAsync('SELECT v FROM kv WHERE k = ?', key);
  return row?.v ?? fallback;
}

export async function setSetting (key, value) {
  const db = await getDb();
  await db.runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', key, String(value));
}
