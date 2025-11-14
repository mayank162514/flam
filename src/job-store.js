const { v4: uuidv4 } = require('uuid');
const { getDb } = require('./db');
const { getConfig, DEFAULTS } = require('./config-store');

function nowMs() {
  return Date.now();
}

function toMs(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return parsed;
}

function enqueue(jobInput) {
  const db = getDb();
  const id = jobInput.id ? String(jobInput.id) : uuidv4();
  const command = jobInput.command;
  if (!command || typeof command !== 'string') {
    throw new Error('Job command must be a non-empty string');
  }

  const maxRetries = jobInput.max_retries !== undefined ? Number(jobInput.max_retries) : getConfig('max_retries');
  const backoffBase = jobInput.backoff_base !== undefined ? Number(jobInput.backoff_base) : getConfig('backoff_base');
  const createdAt = nowMs();
  const availableAt = toMs(jobInput.available_at, createdAt);

  const insert = db.prepare(`
    INSERT INTO jobs (id, command, state, attempts, max_retries, backoff_base, available_at, created_at, updated_at)
    VALUES (@id, @command, 'pending', 0, @max_retries, @backoff_base, @available_at, @created_at, @updated_at)
  `);

  try {
    insert.run({
      id,
      command,
      max_retries: maxRetries,
      backoff_base: backoffBase,
      available_at: availableAt,
      created_at: createdAt,
      updated_at: createdAt
    });
  } catch (err) {
    if (err && err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      throw new Error(`Job with id ${id} already exists`);
    }
    throw err;
  }

  return getJobById(id);
}

function getJobById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
}

function listJobs({ state, limit = 50 } = {}) {
  const db = getDb();
  if (state) {
    return db.prepare('SELECT * FROM jobs WHERE state = ? ORDER BY created_at ASC LIMIT ?').all(state, limit);
  }
  return db.prepare('SELECT * FROM jobs ORDER BY created_at ASC LIMIT ?').all(limit);
}

function countsByState() {
  const db = getDb();
  const rows = db.prepare('SELECT state, COUNT(*) as count FROM jobs GROUP BY state').all();
  const counts = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    dead: 0
  };
  for (const row of rows) {
    counts[row.state] = row.count;
  }
  return counts;
}

function selectNextRunnable() {
  const db = getDb();
  const now = nowMs();
  return db.prepare(`
    SELECT * FROM jobs
    WHERE state IN ('pending', 'failed') AND available_at <= ?
    ORDER BY created_at ASC
    LIMIT 1
  `).get(now);
}

function markProcessing(jobId, workerId) {
  const db = getDb();
  const now = nowMs();
  const result = db.prepare(`
    UPDATE jobs
    SET state = 'processing', processing_worker_id = ?, processing_started_at = ?, updated_at = ?
    WHERE id = ? AND state IN ('pending', 'failed')
  `).run(workerId, now, now, jobId);
  return result.changes === 1;
}

function markCompleted(jobId) {
  const db = getDb();
  const now = nowMs();
  db.prepare(`
    UPDATE jobs
    SET state = 'completed', processing_worker_id = NULL, processing_started_at = NULL, updated_at = ?, last_error = NULL
    WHERE id = ?
  `).run(now, jobId);
}

function markForRetry(job, errorMessage) {
  const db = getDb();
  const now = nowMs();
  const attempts = job.attempts + 1;
  const delaySeconds = Math.pow(job.backoff_base || DEFAULTS.backoff_base, attempts);
  const availableAt = now + delaySeconds * 1000;
  db.prepare(`
    UPDATE jobs
    SET state = 'failed', attempts = ?, available_at = ?, updated_at = ?, last_error = ?
    WHERE id = ?
  `).run(attempts, availableAt, now, errorMessage, job.id);
}

function markDead(jobId, errorMessage, attempts) {
  const db = getDb();
  const now = nowMs();
  db.prepare(`
    UPDATE jobs
    SET state = 'dead', attempts = ?, processing_worker_id = NULL, processing_started_at = NULL, updated_at = ?, last_error = ?
    WHERE id = ?
  `).run(attempts, now, errorMessage, jobId);
}

function markFailed(jobId, errorMessage) {
  const db = getDb();
  const now = nowMs();
  db.prepare(`
    UPDATE jobs
    SET state = 'failed', processing_worker_id = NULL, processing_started_at = NULL, updated_at = ?, last_error = ?
    WHERE id = ?
  `).run(now, errorMessage, jobId);
}

function resetJob(jobId, overrides = {}) {
  const db = getDb();
  const job = getJobById(jobId);
  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }
  const now = nowMs();
  const maxRetries = overrides.max_retries !== undefined ? Number(overrides.max_retries) : job.max_retries;
  const backoffBase = overrides.backoff_base !== undefined ? Number(overrides.backoff_base) : job.backoff_base;
  db.prepare(`
    UPDATE jobs
    SET state = 'pending', attempts = 0, available_at = ?, updated_at = ?, max_retries = ?, backoff_base = ?, last_error = NULL
    WHERE id = ?
  `).run(now, now, maxRetries, backoffBase, jobId);
  return getJobById(jobId);
}

function requeueStaleProcessingJobs(staleAfterMs) {
  const db = getDb();
  const cutoff = nowMs() - staleAfterMs;
  const rows = db.prepare(`
    SELECT id FROM jobs
    WHERE state = 'processing' AND processing_started_at IS NOT NULL AND processing_started_at < ?
  `).all(cutoff);
  const update = db.prepare(`
    UPDATE jobs
    SET state = 'pending', processing_worker_id = NULL, processing_started_at = NULL, updated_at = ?, available_at = ?
    WHERE id = ?
  `);
  const now = nowMs();
  for (const row of rows) {
    update.run(now, now, row.id);
  }
  return rows.length;
}

module.exports = {
  enqueue,
  getJobById,
  listJobs,
  countsByState,
  selectNextRunnable,
  markProcessing,
  markCompleted,
  markForRetry,
  markDead,
  markFailed,
  resetJob,
  requeueStaleProcessingJobs
};
