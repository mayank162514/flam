const { exec } = require('child_process');
const util = require('util');
const jobStore = require('./job-store');
const { getConfig } = require('./config-store');
const workerRegistry = require('./worker-registry');
const logger = require('./logger');
const jobService = require('./job-service');

const execAsync = util.promisify(exec);

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCommand(command) {
  try {
    const result = await execAsync(command, { shell: true });
    return { success: true, code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const code = typeof error.code === 'number' ? error.code : 1;
    return {
      success: false,
      code,
      stdout: error.stdout,
      stderr: error.stderr,
      error
    };
  }
}

async function workerLoop(workerId) {
  const pollInterval = Number(getConfig('poll_interval_ms')) || 1000;
  const heartbeatInterval = Number(getConfig('heartbeat_interval_ms')) || 3000;
  const staleJobTimeout = Number(getConfig('stale_job_timeout_ms')) || 60000;

  logger.info(`Worker ${workerId} starting (pid ${process.pid})`);
  workerRegistry.registerWorker({ id: workerId, pid: process.pid });

  let running = true;
  let currentJobId = null;
  let lastStaleCheck = 0;

  const heartbeatTimer = setInterval(() => {
    try {
      workerRegistry.heartbeat(workerId);
    } catch (err) {
      logger.warn(`Heartbeat failed for worker ${workerId}`, err.message);
    }
  }, heartbeatInterval).unref();

  function requestStop(signal) {
    logger.info(`Worker ${workerId} received ${signal}, draining...`);
    running = false;
  }

  process.on('SIGINT', () => requestStop('SIGINT'));
  process.on('SIGTERM', () => requestStop('SIGTERM'));

  try {
    while (running) {
      const now = Date.now();
      if (now - lastStaleCheck > staleJobTimeout) {
        const reclaimed = jobService.refreshStaleJobs();
        if (reclaimed > 0) {
          logger.warn(`Worker ${workerId} reclaimed ${reclaimed} stale jobs`);
        }
        lastStaleCheck = now;
      }

      const job = jobStore.selectNextRunnable();
      if (!job) {
        await wait(pollInterval);
        continue;
      }

      const locked = jobStore.markProcessing(job.id, workerId);
      if (!locked) {
        continue;
      }

      currentJobId = job.id;
      logger.info(`Worker ${workerId} processing job ${job.id}`);

      const result = await runCommand(job.command);

      if (result.success) {
        jobStore.markCompleted(job.id);
        logger.info(`Job ${job.id} completed successfully`);
      } else {
        const attempts = job.attempts + 1;
        const errorMessage = `Exit code ${result.code}`;
        if (attempts > job.max_retries) {
          jobStore.markDead(job.id, errorMessage, attempts);
          logger.error(`Job ${job.id} exhausted retries and moved to DLQ`, { attempts });
        } else {
          jobStore.markForRetry(job, errorMessage);
          logger.warn(`Job ${job.id} failed attempt ${attempts}/${job.max_retries}, scheduled retry`, {
            delaySeconds: Math.pow(job.backoff_base, attempts)
          });
        }
      }

      currentJobId = null;
    }
  } catch (err) {
    logger.error(`Worker ${workerId} encountered an unrecoverable error`, err);
    if (currentJobId) {
      const job = jobStore.getJobById(currentJobId);
      if (job) {
        const attempts = job.attempts + 1;
        const errorMessage = `Worker crashed: ${err.message}`;
        if (attempts > job.max_retries) {
          jobStore.markDead(job.id, errorMessage, attempts);
        } else {
          jobStore.markForRetry(job, errorMessage);
        }
      }
    }
  } finally {
    clearInterval(heartbeatTimer);
    workerRegistry.markStopped(workerId);
    logger.info(`Worker ${workerId} stopped`);
  }
}

module.exports = workerLoop;
