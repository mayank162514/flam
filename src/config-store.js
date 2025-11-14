const { getDb } = require('./db');

const DEFAULTS = {
  max_retries: 3,
  backoff_base: 2,
  poll_interval_ms: 1000,
  heartbeat_interval_ms: 3000,
  stale_job_timeout_ms: 60000
};

function normalizeKey(key) {
  if (!key) {
    throw new Error('Config key is required');
  }
  return String(key).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

function setConfig(key, value) {
  const db = getDb();
  const normalizedKey = normalizeKey(key);
  const serialized = String(value);
  db.prepare('INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(normalizedKey, serialized);
  return { key: normalizedKey, value: serialized };
}

function getConfig(key) {
  const db = getDb();
  const normalizedKey = normalizeKey(key);
  const row = db.prepare('SELECT value FROM config WHERE key = ?').get(normalizedKey);
  if (!row) {
    return DEFAULTS[normalizedKey];
  }
  const raw = row.value;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const num = Number(raw);
  if (!Number.isNaN(num) && raw.trim() !== '') {
    return num;
  }
  return raw;
}

function getAllConfig() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM config').all();
  const merged = { ...DEFAULTS };
  for (const { key, value } of rows) {
    const parsed = getConfig(key);
    merged[key] = parsed;
  }
  return merged;
}

module.exports = {
  DEFAULTS,
  setConfig,
  getConfig,
  getAllConfig
};
