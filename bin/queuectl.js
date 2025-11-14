#!/usr/bin/env node
const { program } = require('commander');
const fs = require('fs');
const path = require('path');
const os = require('os');
const jobService = require('../src/job-service');
const { setConfig, getConfig, getAllConfig } = require('../src/config-store');
const workerRegistry = require('../src/worker-registry');
const jobStore = require('../src/job-store');
const workerLoopPath = path.resolve(__dirname, '..', 'src', 'worker-process.js');
const { spawn } = require('child_process');
const { dbPath } = require('../src/db');

const pkg = require('../package.json');

program
  .name('queuectl')
  .description('CLI background job queue manager')
  .version(pkg.version);

function parseJobPayload(payload, file) {
  if (file) {
    const filePath = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
    const data = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(data);
  }
  if (!payload || (payload.trim() === '' || payload === '{}')) {
    throw new Error('Job payload is required. Provide JSON string or use --file option.');
  }
  try {
    return JSON.parse(payload);
  } catch (err) {
    throw new Error(`Invalid job payload. Expected JSON. ${err.message}`);
  }
}

function printJobs(jobs, options = {}) {
  if (options.json) {
    console.log(JSON.stringify(jobs, null, 2));
    return;
  }
  if (!jobs.length) {
    console.log('No jobs found.');
    return;
  }
  const columns = ['id', 'state', 'attempts', 'max_retries', 'available_at', 'command', 'last_error'];
  const header = columns.map((c) => c.toUpperCase().padEnd(15)).join(' ');
  console.log(header);
  for (const job of jobs) {
    const line = columns
      .map((col) => {
        let value = job[col];
        if (col === 'available_at' || col === 'created_at' || col === 'updated_at') {
          value = new Date(Number(job[col])).toISOString();
        }
        if (value === null || value === undefined) value = '';
        return String(value).slice(0, 30).padEnd(15);
      })
      .join(' ');
    console.log(line);
  }
}

function startWorkers(count) {
  const started = [];
  for (let i = 0; i < count; i += 1) {
    const child = spawn(process.execPath, [workerLoopPath], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        QUEUECTL_HOME: process.env.QUEUECTL_HOME || path.join(os.homedir(), '.queuectl')
      }
    });
    if (process.platform === 'win32') {
      child.unref();
    } else {
      child.unref();
    }
    started.push(child.pid);
  }
  return started;
}

function stopWorkers() {
  const workers = workerRegistry.getWorkerPids();
  const results = [];
  for (const worker of workers) {
    try {
      process.kill(worker.pid, 'SIGTERM');
      results.push({ id: worker.id, pid: worker.pid, status: 'stopping' });
    } catch (err) {
      results.push({ id: worker.id, pid: worker.pid, status: `error: ${err.message}` });
    }
  }
  return results;
}

program
  .command('enqueue [payload]')
  .description('Add a new job to the queue (payload JSON string or --file)')
  .option('--file <path>', 'Load job payload from file')
  .action((payload, options) => {
    const jobPayload = parseJobPayload(payload || '{}', options.file);
    const job = jobService.enqueueJob(jobPayload);
    console.log('Enqueued job:', job.id);
  });

const workerCmd = program.command('worker').description('Manage worker processes');

workerCmd
  .command('start')
  .description('Start worker processes')
  .option('--count <number>', 'Number of workers to start', '1')
  .action((options) => {
    const count = Number(options.count || 1);
    if (Number.isNaN(count) || count < 1) {
      throw new Error('Count must be a positive integer');
    }
    const pids = startWorkers(count);
    console.log(`Started ${pids.length} worker(s):`, pids.join(', '));
  });

workerCmd
  .command('stop')
  .description('Stop all running workers gracefully')
  .action(() => {
    const results = stopWorkers();
    if (!results.length) {
      console.log('No active workers found.');
      return;
    }
    results.forEach((r) => console.log(`${r.pid} (${r.id}) -> ${r.status}`));
  });

workerCmd
  .command('list')
  .description('List known worker processes and their status')
  .option('--json', 'Output JSON')
  .action((options) => {
    const summary = jobService.workersSummary();
    if (options.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    console.log('Active workers:', summary.active.length);
    summary.all.forEach((w) => {
      console.log(`${w.id} pid=${w.pid} status=${w.status} last_heartbeat=${new Date(w.last_heartbeat).toISOString()}`);
    });
  });

program
  .command('status')
  .description('Show summary of job states and workers')
  .option('--json', 'Output JSON')
  .action((options) => {
    const status = jobService.queueStatus();
    const workers = jobService.workersSummary();
    const payload = {
      db_path: dbPath,
      jobs: status.counts,
      workers: {
        active: workers.active.length,
        total: workers.all.length
      },
      config: status.config
    };
    if (options.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log('Database:', payload.db_path);
    console.log('Jobs:');
    Object.entries(payload.jobs).forEach(([state, count]) => {
      console.log(`  ${state}: ${count}`);
    });
    console.log('Workers:');
    console.log(`  active: ${payload.workers.active}`);
    console.log(`  total seen: ${payload.workers.total}`);
  });

program
  .command('list')
  .description('List jobs by optional state filter')
  .option('--state <state>', 'Filter by state (pending, processing, failed, dead, completed)')
  .option('--limit <number>', 'Maximum number of jobs to display', '50')
  .option('--json', 'Output JSON')
  .action((options) => {
    const limit = Number(options.limit || 50);
    const jobs = jobStore.listJobs({ state: options.state, limit });
    printJobs(jobs, options);
  });

const dlq = program.command('dlq').description('Dead letter queue operations');

dlq
  .command('list')
  .description('List dead letter jobs')
  .option('--json', 'Output JSON')
  .action((options) => {
    const jobs = jobService.dlqList();
    printJobs(jobs, options);
  });

dlq
  .command('retry <jobId>')
  .description('Retry a job from the dead letter queue')
  .action((jobId) => {
    const job = jobService.dlqRetry(jobId);
    console.log(`Job ${job.id} reset to pending state.`);
  });

const configCmd = program.command('config').description('Manage queue configuration');

configCmd
  .command('set <key> <value>')
  .description('Set a configuration value')
  .action((key, value) => {
    const entry = setConfig(key, value);
    console.log(`Config ${entry.key} set to ${entry.value}`);
  });

configCmd
  .command('get <key>')
  .description('Get a configuration value')
  .action((key) => {
    const value = getConfig(key);
    if (value === undefined) {
      console.log('undefined');
    } else {
      console.log(value);
    }
  });

configCmd
  .command('show')
  .description('Show all configuration values')
  .option('--json', 'Output JSON')
  .action((options) => {
    const config = getAllConfig();
    if (options.json) {
      console.log(JSON.stringify(config, null, 2));
      return;
    }
    Object.entries(config).forEach(([key, value]) => {
      console.log(`${key}=${value}`);
    });
  });

program.parseAsync(process.argv).catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
