#!/usr/bin/env node
const { v4: uuidv4 } = require('uuid');
const workerLoop = require('./worker-loop');

const workerId = process.env.QUEUECTL_WORKER_ID || uuidv4();

workerLoop(workerId)
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('Worker failed to start', err);
    process.exit(1);
  });
