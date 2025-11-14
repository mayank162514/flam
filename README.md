# queuectl

A production-grade CLI-based background job queue system with worker processes, automatic retries with exponential backoff, and Dead Letter Queue (DLQ) support.

## Features

- ✅ **Job Management**: Enqueue, list, and monitor background jobs
- ✅ **Worker Processes**: Run multiple workers in parallel to process jobs
- ✅ **Automatic Retries**: Failed jobs retry with exponential backoff
- ✅ **Dead Letter Queue**: Permanently failed jobs moved to DLQ
- ✅ **Persistent Storage**: SQLite database for job persistence across restarts
- ✅ **Configuration Management**: Configurable retry counts and backoff settings
- ✅ **Graceful Shutdown**: Workers finish current jobs before stopping
- ✅ **Job Locking**: Prevents duplicate processing across workers

## Installation

```bash
npm install
```

To use globally, you can link the package:

```bash
npm link
```

## Quick Start

### 1. Enqueue a Job

```bash
# Using JSON string
queuectl enqueue '{"id":"job1","command":"echo Hello World"}'

# Using a file
queuectl enqueue --file job.json
```

### 2. Start Workers

```bash
# Start a single worker
queuectl worker start

# Start multiple workers
queuectl worker start --count 3
```

### 3. Check Status

```bash
# View queue status
queuectl status

# List jobs by state
queuectl list --state pending
queuectl list --state completed
queuectl list --state failed
```

### 4. Manage Dead Letter Queue

```bash
# List DLQ jobs
queuectl dlq list

# Retry a DLQ job
queuectl dlq retry job1
```

### 5. Stop Workers

```bash
queuectl worker stop
```

## CLI Commands

### Enqueue Jobs

```bash
queuectl enqueue [payload] [--file <path>]
```

Add a new job to the queue. Provide either a JSON string or use `--file` to load from a file.

**Example:**
```bash
queuectl enqueue '{"id":"my-job","command":"sleep 5","max_retries":3}'
```

### Worker Management

```bash
queuectl worker start [--count <number>]
queuectl worker stop
queuectl worker list [--json]
```

Start, stop, or list worker processes.

**Example:**
```bash
queuectl worker start --count 5
queuectl worker list
```

### Job Listing

```bash
queuectl list [--state <state>] [--limit <number>] [--json]
```

List jobs filtered by state (pending, processing, completed, failed, dead).

**Example:**
```bash
queuectl list --state pending --limit 10
queuectl list --json
```

### Status

```bash
queuectl status [--json]
```

Show summary of job states, active workers, and configuration.

### Dead Letter Queue

```bash
queuectl dlq list [--json]
queuectl dlq retry <jobId>
```

View or retry jobs from the Dead Letter Queue.

### Configuration

```bash
queuectl config set <key> <value>
queuectl config get <key>
queuectl config show [--json]
```

Manage queue configuration settings.

**Available settings:**
- `max_retries`: Default maximum retry attempts (default: 3)
- `backoff_base`: Base for exponential backoff calculation (default: 2)
- `poll_interval_ms`: Worker polling interval in milliseconds (default: 1000)
- `heartbeat_interval_ms`: Worker heartbeat interval (default: 3000)
- `stale_job_timeout_ms`: Timeout for stale processing jobs (default: 60000)

**Example:**
```bash
queuectl config set max_retries 5
queuectl config set backoff_base 2.5
queuectl config show
```

## Job Specification

Each job must contain at least the following fields:

```json
{
  "id": "unique-job-id",
  "command": "echo 'Hello World'",
  "state": "pending",
  "attempts": 0,
  "max_retries": 3,
  "created_at": "2025-11-04T10:30:00Z",
  "updated_at": "2025-11-04T10:30:00Z"
}
```

**Required fields:**
- `command`: The shell command to execute

**Optional fields:**
- `id`: Unique job identifier (auto-generated if not provided)
- `max_retries`: Maximum retry attempts (defaults to config value)
- `backoff_base`: Exponential backoff base (defaults to config value)

## Job Lifecycle

| State | Description |
|-------|-------------|
| `pending` | Waiting to be picked up by a worker |
| `processing` | Currently being executed |
| `completed` | Successfully executed |
| `failed` | Failed, but retryable |
| `dead` | Permanently failed (moved to DLQ) |

## Architecture

### Components

1. **Database Layer** (`src/db.js`): SQLite database with WAL mode for concurrent access
2. **Job Store** (`src/job-store.js`): Job CRUD operations and state management
3. **Worker Loop** (`src/worker-loop.js`): Worker process that polls and executes jobs
4. **Worker Registry** (`src/worker-registry.js`): Tracks active worker processes
5. **Config Store** (`src/config-store.js`): Configuration management
6. **CLI** (`bin/queuectl.js`): Command-line interface

### Data Persistence

Jobs are stored in a SQLite database located at:
- Default: `~/.queuectl/queuectl.db`
- Customizable via `QUEUECTL_HOME` environment variable

The database uses WAL (Write-Ahead Logging) mode for safe concurrent access from multiple workers.

### Retry Mechanism

Failed jobs are automatically retried with exponential backoff:

```
delay = base ^ attempts (seconds)
```

For example, with `backoff_base = 2`:
- Attempt 1: 2 seconds
- Attempt 2: 4 seconds
- Attempt 3: 8 seconds

After exhausting `max_retries`, jobs are moved to the Dead Letter Queue.

### Worker Process

Each worker:
1. Polls for available jobs
2. Locks a job (prevents duplicate processing)
3. Executes the command
4. Updates job state based on exit code
5. Handles retries and DLQ movement
6. Sends heartbeats to registry

Workers can be started/stopped independently and will gracefully finish current jobs before shutting down.

## Testing

Run the basic integration test:

```bash
npm test
```

The test script validates:
- Job enqueueing
- Successful job completion
- Failed job retries
- DLQ functionality

## Environment Variables

- `QUEUECTL_HOME`: Custom directory for database storage (default: `~/.queuectl`)
- `QUEUECTL_DB`: Custom database file path
- `QUEUECTL_LOG_LEVEL`: Logging level (error, warn, info, debug)

## Assumptions & Trade-offs

### Assumptions

1. **Command Execution**: Jobs execute shell commands via `child_process.exec()`
2. **Exit Codes**: Success is determined by exit code 0; non-zero indicates failure
3. **Single Machine**: Designed for single-machine deployment (not distributed)
4. **SQLite**: Chosen for simplicity and zero-configuration persistence

### Trade-offs

1. **SQLite vs. PostgreSQL/Redis**: SQLite provides good performance for single-machine use cases and requires no external dependencies
2. **File-based vs. In-memory**: Persistent storage ensures jobs survive restarts
3. **Polling vs. Event-driven**: Polling is simpler to implement and works reliably across platforms
4. **Process-based Workers**: Each worker is a separate process for isolation and reliability

### Limitations

- No built-in job priority queues (can be added via `available_at` field)
- No job timeout handling (can be added)
- No scheduled/delayed jobs (can be added via `available_at` field)
- No job output logging (stdout/stderr not captured)
- Single-machine only (not distributed)

## Project Structure

```
.
├── bin/
│   └── queuectl.js          # CLI entry point
├── src/
│   ├── db.js                # Database initialization
│   ├── job-store.js         # Job storage operations
│   ├── job-service.js       # High-level job operations
│   ├── worker-loop.js       # Worker process loop
│   ├── worker-process.js    # Worker entry point
│   ├── worker-registry.js   # Worker tracking
│   ├── config-store.js      # Configuration management
│   ├── logger.js            # Logging utility
│   └── index.js             # Public API
├── scripts/
│   └── test-basic.js        # Integration test
├── package.json
└── README.md
```

## Example Workflows

### Basic Job Execution

```bash
# 1. Enqueue a job
queuectl enqueue '{"id":"hello","command":"echo Hello World"}'

# 2. Start a worker
queuectl worker start

# 3. Check status
queuectl status

# 4. List completed jobs
queuectl list --state completed
```

### Handling Failures

```bash
# Enqueue a job that will fail
queuectl enqueue '{"id":"fail-job","command":"exit 1","max_retries":2}'

# Start workers
queuectl worker start --count 2

# Wait for retries to exhaust, then check DLQ
queuectl dlq list

# Retry from DLQ
queuectl dlq retry fail-job
```

### Configuration Management

```bash
# Set custom retry settings
queuectl config set max_retries 5
queuectl config set backoff_base 3

# Verify settings
queuectl config show
```

## Troubleshooting

### Jobs Not Processing

1. Check if workers are running: `queuectl worker list`
2. Verify job state: `queuectl list --state pending`
3. Check database path: `queuectl status` shows DB location
4. Review worker logs (if logging enabled)

### Workers Not Starting

1. Verify Node.js version (requires Node.js 14+)
2. Check database permissions
3. Ensure no port conflicts (if applicable)

### Database Locked Errors

SQLite uses WAL mode for concurrent access. If you see lock errors:
1. Ensure all workers are stopped
2. Check for stale database connections
3. Restart the system

## License

MIT

## Contributing

This is a demonstration project. For production use, consider:
- Adding job priority queues
- Implementing job timeouts
- Adding scheduled/delayed jobs
- Capturing job output
- Building a web dashboard
- Adding distributed queue support

