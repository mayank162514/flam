const LEVELS = ['error', 'warn', 'info', 'debug'];
const currentLevel = process.env.QUEUECTL_LOG_LEVEL || 'info';
const currentIndex = LEVELS.indexOf(currentLevel.toLowerCase());

function shouldLog(level) {
  const idx = LEVELS.indexOf(level);
  if (idx === -1) return false;
  if (currentIndex === -1) return idx <= LEVELS.indexOf('info');
  return idx <= currentIndex;
}

function log(level, message, meta) {
  if (!shouldLog(level)) return;
  const timestamp = new Date().toISOString();
  if (meta) {
    console[level](`[${timestamp}] [${level.toUpperCase()}] ${message}`, meta);
  } else {
    console[level](`[${timestamp}] [${level.toUpperCase()}] ${message}`);
  }
}

module.exports = {
  error: (msg, meta) => log('error', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  info: (msg, meta) => log('info', msg, meta),
  debug: (msg, meta) => log('debug', msg, meta)
};
