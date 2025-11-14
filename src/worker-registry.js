const os = require('os');
const { getDb } = require('./db');

function nowMs() {
  return Date.now();
}

function registerWorker({ id, pid }) {
  const db = getDb();
  const now = nowMs();
  db.prepare(`
    INSERT INTO workers (id, pid, hostname, status, started_at, last_heartbeat)
    VALUES (?, ?, ?, 'online', ?, ?)
    ON CONFLICT(id) DO UPDATE SET pid = excluded.pid, hostname = excluded.hostname, status = 'online', started_at = excluded.started_at, last_heartbeat = excluded.last_heartbeat, stopped_at = NULL
  `).run(id, pid, os.hostname(), now, now);
}

function heartbeat(id) {
  const db = getDb();
  const now = nowMs();
  db.prepare("UPDATE workers SET last_heartbeat = ?, status = 'online' WHERE id = ?").run(now, id);
}

function markStopped(id) {
  const db = getDb();
  const now = nowMs();
  db.prepare("UPDATE workers SET status = 'stopped', stopped_at = ?, last_heartbeat = ? WHERE id = ?").run(now, now, id);
}

function listWorkers() {
  const db = getDb();
  return db.prepare('SELECT * FROM workers ORDER BY started_at DESC').all();
}

function getActiveWorkers(thresholdMs) {
  const db = getDb();
  const cutoff = nowMs() - thresholdMs;
  return db.prepare("SELECT * FROM workers WHERE last_heartbeat >= ? AND status = 'online'").all(cutoff);
}

function getWorkerPids() {
  const db = getDb();
  return db.prepare("SELECT id, pid FROM workers WHERE status = 'online'").all();
}

module.exports = {
  registerWorker,
  heartbeat,
  markStopped,
  listWorkers,
  getActiveWorkers,
  getWorkerPids
};
