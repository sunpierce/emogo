// Uploads to the FastAPI backend. Records stay in SQLite until the server confirms them;
// the server ignores duplicates (same client_id), so retrying is always safe.
import { loadConfig } from './config';
import { markError, markSynced, pendingRecords } from './db';

const TIMEOUT_MS = 75000;            // a free Render server can take ~50 s to wake up

async function request (url, options = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: ac.signal });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${data?.detail ? JSON.stringify(data.detail) : text.slice(0, 120)}`);
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Server did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function uploadOne (rec, apiBase) {
  const p = rec.payload;
  if (rec.type === 'sentiment') {
    return request(`${apiBase}/api/sentiments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: rec.id, participant: p.participant, client_time: rec.client_time, mood: p.mood, energy: p.energy, note: p.note || null })
    });
  }
  if (rec.type === 'gps') {
    return request(`${apiBase}/api/gps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: rec.id, participant: p.participant, client_time: rec.client_time, lat: p.lat, lng: p.lng, accuracy: p.accuracy ?? null, source: 'check-in' })
    });
  }
  if (rec.type === 'vlog') {
    const uri = rec.file_uri;
    const isMov = /\.mov$/i.test(uri || '');
    const form = new FormData();
    form.append('file', { uri, name: `vlog_${rec.id}${isMov ? '.mov' : '.mp4'}`, type: isMov ? 'video/quicktime' : 'video/mp4' });
    form.append('client_id', rec.id);
    form.append('client_time', rec.client_time);
    form.append('participant', p.participant);
    form.append('duration_s', String(p.duration_s ?? 1));
    return request(`${apiBase}/api/vlogs`, { method: 'POST', body: form });
  }
  throw new Error(`Unknown record type ${rec.type}`);
}

let running = null;

/** Upload everything that is not on the server yet. Returns {sent, failed, lastError}. */
export function syncPending () {
  if (running) return running;              // one sync at a time
  running = (async () => {
    const { apiBase } = await loadConfig();
    const rows = await pendingRecords();
    let sent = 0; let failed = 0; let lastError = '';
    for (const rec of rows) {
      try {
        await uploadOne(rec, apiBase);
        await markSynced(rec.id);
        sent++;
      } catch (e) {
        failed++; lastError = e.message || String(e);
        await markError(rec.id, lastError);
        if (/did not answer|Network request failed/i.test(lastError)) break;   // offline: try again later
      }
    }
    return { sent, failed, lastError, total: rows.length };
  })().finally(() => { running = null; });
  return running;
}

export async function pingServer () {
  const { apiBase } = await loadConfig();
  return request(`${apiBase}/healthz`);
}
