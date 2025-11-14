const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const DEFAULT_HOME = process.env.QUEUECTL_HOME || path.join(os.homedir(), '.queuectl');
const DB_FILENAME = process.env.QUEUECTL_DB || path.join(DEFAULT_HOME, 'queuectl.db');

let instance;

function initialize(db) {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      command TEXT NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      backoff_base REAL NOT NULL DEFAULT 2,
      available_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      processing_worker_id TEXT,
      processing_started_at INTEGER,
      last_error TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_state_available ON jobs(state, available_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_processing_worker ON jobs(processing_worker_id);

    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      pid INTEGER NOT NULL,
      hostname TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      stopped_at INTEGER,
      last_heartbeat INTEGER NOT NULL
    );
  `);
}

function ensureDefaults(db) {
  const defaults = {
    'max_retries': '3',
    'backoff_base': '2',
    'poll_interval_ms': '1000',
    'heartbeat_interval_ms': '3000',
    'stale_job_timeout_ms': '60000'
  };

  const select = db.prepare('SELECT key FROM config WHERE key = ?');
  const insert = db.prepare('INSERT INTO config(key, value) VALUES(?, ?)');

  for (const [key, value] of Object.entries(defaults)) {
    const row = select.get(key);
    if (!row) {
      insert.run(key, value);
    }
  }
}

function getDb() {
  if (instance) {
    return instance;
  }

  const dbPath = DB_FILENAME;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  instance = new Database(dbPath);
  initialize(instance);
  ensureDefaults(instance);
  return instance;
}

module.exports = {
  getDb,
  dbPath: DB_FILENAME
};
