const jobStore = require('./job-store');
const { getConfig, getAllConfig } = require('./config-store');
const workerRegistry = require('./worker-registry');

function enqueueJob(jobInput) {
  return jobStore.enqueue(jobInput);
}

function listJobsByState(state, limit) {
  return jobStore.listJobs({ state, limit });
}

function getJob(id) {
  return jobStore.getJobById(id);
}

function queueStatus() {
  const counts = jobStore.countsByState();
  const config = getAllConfig();
  return { counts, config };
}

function dlqList(limit = 50) {
  return jobStore.listJobs({ state: 'dead', limit });
}

function dlqRetry(id) {
  const job = jobStore.getJobById(id);
  if (!job) {
    throw new Error(`Job ${id} not found`);
  }
  if (job.state !== 'dead') {
    throw new Error(`Job ${id} is not in the dead letter queue`);
  }
  return jobStore.resetJob(id, { max_retries: getConfig('max_retries') });
}

function refreshStaleJobs() {
  const threshold = getConfig('stale_job_timeout_ms');
  return jobStore.requeueStaleProcessingJobs(Number(threshold));
}

function workersSummary() {
  const heartbeatThreshold = Number(getConfig('heartbeat_interval_ms')) * 2;
  const active = workerRegistry.getActiveWorkers(heartbeatThreshold);
  const all = workerRegistry.listWorkers();
  return { active, all };
}

module.exports = {
  enqueueJob,
  listJobsByState,
  getJob,
  queueStatus,
  dlqList,
  dlqRetry,
  refreshStaleJobs,
  workersSummary
};
