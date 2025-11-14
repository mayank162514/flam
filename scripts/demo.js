#!/usr/bin/env node
/**
 * Demo script showing queuectl usage
 * Run with: node scripts/demo.js
 */

const { execSync, spawnSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const cliPath = path.resolve(__dirname, '..', 'bin', 'queuectl.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'queuectl-demo-'));
const env = { ...process.env, QUEUECTL_HOME: home, NODE_NO_WARNINGS: '1' };

function parseCommand(cmd) {
  // Simple parser that handles single and double quotes
  const parts = [];
  let current = '';
  let inQuotes = false;
  let quoteChar = null;
  
  for (let i = 0; i < cmd.length; i++) {
    const char = cmd[i];
    
    if ((char === '"' || char === "'") && !inQuotes) {
      inQuotes = true;
      quoteChar = char;
      // Don't include the opening quote in the result
    } else if (char === quoteChar && inQuotes) {
      inQuotes = false;
      quoteChar = null;
      // Don't include the closing quote in the result
    } else if (char === ' ' && !inQuotes) {
      if (current.trim()) {
        parts.push(current.trim());
        current = '';
      }
    } else {
      current += char;
    }
  }
  
  if (current.trim()) {
    parts.push(current.trim());
  }
  
  return parts;
}

function run(cmd) {
  console.log(`\n> ${cmd}`);
  try {
    // Parse command properly handling quoted strings
    const cmdParts = parseCommand(cmd);
    const result = spawnSync(process.execPath, [cliPath, ...cmdParts], {
      env,
      encoding: 'utf8',
      stdio: 'inherit'
    });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(`Command failed with exit code ${result.status}`);
    }
    return result.stdout;
  } catch (err) {
    console.error('Error:', err.message);
    throw err;
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log('=== queuectl Demo ===\n');
  console.log(`Using QUEUECTL_HOME: ${home}\n`);

  // 1. Show initial status
  console.log('1. Initial status:');
  run('status');

  // 2. Configure
  console.log('\n2. Setting configuration:');
  run('config set max_retries 3');
  run('config set backoff_base 2');
  run('config show');

  // 3. Enqueue jobs
  console.log('\n3. Enqueueing jobs:');
  const successCmd = process.platform === 'win32' ? 'echo Hello World' : 'echo "Hello World"';
  run(`enqueue '{"id":"demo-1","command":"${successCmd}"}'`);
  
  const delayCmd = process.platform === 'win32' ? 'timeout /t 1 /nobreak > nul' : 'sleep 1';
  run(`enqueue '{"id":"demo-2","command":"${delayCmd}"}'`);

  // 4. List pending jobs
  console.log('\n4. Listing pending jobs:');
  run('list --state pending');

  // 5. Start workers
  console.log('\n5. Starting 2 workers:');
  run('worker start --count 2');

  // 6. Wait and check status
  console.log('\n6. Waiting for jobs to process...');
  await wait(5000);
  run('status');

  // 7. List completed jobs
  console.log('\n7. Listing completed jobs:');
  run('list --state completed');

  // 8. Worker status
  console.log('\n8. Worker status:');
  run('worker list');

  // 9. Enqueue a failing job
  console.log('\n9. Enqueueing a job that will fail:');
  const failCmd = process.platform === 'win32' ? 'exit /b 1' : 'exit 1';
  run(`enqueue '{"id":"demo-fail","command":"${failCmd}","max_retries":2}'`);

  // 10. Wait for retries and DLQ
  console.log('\n10. Waiting for retries to exhaust...');
  await wait(10000);
  run('status');

  // 11. Check DLQ
  console.log('\n11. Dead Letter Queue:');
  run('dlq list');

  // 12. Retry from DLQ (if job is there)
  console.log('\n12. Retrying job from DLQ (if available):');
  try {
    run('dlq retry demo-fail');
    run('list --state pending');
  } catch (err) {
    console.log('Note: Job may not be in DLQ yet, or may have been retried already.');
  }

  // 13. Stop workers
  console.log('\n13. Stopping workers:');
  try {
    run('worker stop');
  } catch (err) {
    console.log('Note: Workers may have already stopped.');
  }

  console.log('\n=== Demo Complete ===');
  console.log(`\nDatabase location: ${home}/queuectl.db`);
  console.log('You can inspect the database or clean up the temp directory.');
}

main().catch((err) => {
  console.error('\nDemo failed:', err.message);
  process.exit(1);
});

