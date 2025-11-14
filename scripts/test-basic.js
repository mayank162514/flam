const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const cliPath = path.resolve(__dirname, '..', 'bin', 'queuectl.js');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runCli(args, env) {
  return execFileSync(process.execPath, [cliPath, ...args], {
    env,
    encoding: 'utf8'
  });
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'queuectl-test-'));
  const env = { ...process.env, QUEUECTL_HOME: home, NODE_NO_WARNINGS: '1' };
  console.log(`Using QUEUECTL_HOME=${home}`);

  runCli(['config', 'set', 'max_retries', '2'], env);
  runCli(['config', 'set', 'backoff_base', '1'], env);

  const successJobPath = path.join(home, 'job-success.json');
  // Use a simple command that works on all platforms
  const successCommand = process.platform === 'win32' 
    ? `echo success > nul`
    : `echo success > /dev/null`;
  fs.writeFileSync(successJobPath, JSON.stringify({
    id: 'job-success',
    command: successCommand,
    max_retries: 2,
    backoff_base: 1
  }, null, 2));

  runCli(['enqueue', '--file', successJobPath], env);
  
  // Check job was enqueued
  const pendingRaw = runCli(['list', '--state', 'pending', '--json'], env).trim();
  const pendingJobs = pendingRaw ? JSON.parse(pendingRaw) : [];
  if (!pendingJobs.some((job) => job.id === 'job-success')) {
    throw new Error('job-success was not enqueued');
  }
  
  // Start worker in background
  const workerProc = require('child_process').spawn(process.execPath, [require('path').resolve(__dirname, '..', 'src', 'worker-process.js')], {
    env,
    stdio: 'pipe',
    detached: false
  });
  
  let workerOutput = '';
  workerProc.stdout?.on('data', (data) => { workerOutput += data.toString(); });
  workerProc.stderr?.on('data', (data) => { workerOutput += data.toString(); });
  workerProc.unref();

  // Wait for worker to start and process job - poll until complete
  let attempts = 0;
  let completed = false;
  while (attempts < 20 && !completed) {
    await wait(1000);
    const statusRaw = runCli(['status', '--json'], env).trim();
    const status = JSON.parse(statusRaw);
    const completedRaw = runCli(['list', '--state', 'completed', '--json'], env).trim();
    const completedJobs = completedRaw ? JSON.parse(completedRaw) : [];
    if (completedJobs.some((job) => job.id === 'job-success')) {
      completed = true;
      break;
    }
    attempts++;
  }

  if (!completed) {
    console.error('Worker output:', workerOutput);
    const statusRaw = runCli(['status', '--json'], env).trim();
    console.error('Final status:', statusRaw);
    throw new Error('job-success did not complete within timeout');
  }

  const failingJobPath = path.join(home, 'job-fail.json');
  // Use a command that fails on all platforms
  const failCommand = process.platform === 'win32'
    ? `exit /b 1`
    : `exit 1`;
  fs.writeFileSync(failingJobPath, JSON.stringify({
    id: 'job-fail',
    command: failCommand,
    max_retries: 1,
    backoff_base: 1
  }, null, 2));

  runCli(['enqueue', '--file', failingJobPath], env);

  await wait(5000);

  const dlqRaw = runCli(['dlq', 'list', '--json'], env).trim();
  const dlqJobs = dlqRaw ? JSON.parse(dlqRaw) : [];
  if (!dlqJobs.some((job) => job.id === 'job-fail')) {
    throw new Error('job-fail not found in DLQ');
  }

  // Stop worker
  try {
    process.kill(workerProc.pid, 'SIGTERM');
  } catch (e) {
    // Worker may have already stopped
  }
  
  await wait(1000);
  runCli(['worker', 'stop'], env);

  console.log('All basic tests passed.');
}

main().catch((err) => {
  console.error('Test failed:', err.message);
  process.exit(1);
});
