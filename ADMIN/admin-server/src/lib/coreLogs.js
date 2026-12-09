/**
 * Read-only access to the main server's on-disk log files (server/logs/universal_<timestamp>.log).
 *
 * Line format written by server.js:   `<ISO timestamp> [LEVEL]: <message>`   (messages may span several lines)
 * A new file is started on every process start and on UTC day rollover, which appends `--- Log rotated on <ISO> ---`.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_LOG_DIR = path.resolve(__dirname, '../../../server/logs');
const LOG_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.log$/;
const TAIL_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_CHARS = 10000;
const MAX_LIMIT = 500;
const LEVELS = ['info', 'warn', 'error'];

const LINE_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) \[([A-Za-z]+)\]: ?(.*)$/;
const ROTATION_RE = /^--- Log rotated on (\S+) ---$/;

class LogError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Logs live in the directory of ADMIN_LOG_FILE when configured, otherwise in <repo>/server/logs. */
function resolveLogSource(config = {}) {
  if (config.logFilePath) {
    const file = path.resolve(config.logFilePath);
    return { dir: path.dirname(file), preferred: path.basename(file) };
  }
  return { dir: DEFAULT_LOG_DIR, preferred: null };
}

async function listLogFiles(dir) {
  let names;
  try {
    names = await fs.promises.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') throw new LogError(404, 'Log directory not found');
    throw err;
  }
  const files = [];
  for (const name of names) {
    if (!LOG_FILE_NAME.test(name)) continue;
    try {
      const stat = await fs.promises.lstat(path.join(dir, name));
      if (stat.isFile()) files.push({ name, size: stat.size, modified: stat.mtime.toISOString() });
    } catch {
      // file vanished between readdir and stat
    }
  }
  files.sort((a, b) => (a.modified === b.modified ? (a.name < b.name ? 1 : -1) : a.modified < b.modified ? 1 : -1));
  return files;
}

/**
 * Maps a client supplied file name to an absolute path inside `dir`. Only plain `*.log` file names are accepted
 * (no separators, no dot-dot, no hidden files) and the real path must still be inside the real log directory.
 */
async function resolveLogFile(dir, name) {
  if (typeof name !== 'string' || name.length > 200 || !LOG_FILE_NAME.test(name) || name !== path.basename(name)) {
    throw new LogError(400, 'Invalid log file name');
  }
  const candidate = path.join(dir, name);
  let realDir;
  let real;
  try {
    realDir = await fs.promises.realpath(dir);
    real = await fs.promises.realpath(candidate);
  } catch {
    throw new LogError(404, 'Log file not found');
  }
  if (path.dirname(real) !== realDir) throw new LogError(400, 'Invalid log file name');
  const stat = await fs.promises.stat(real);
  if (!stat.isFile()) throw new LogError(404, 'Log file not found');
  return { path: real, size: stat.size, modified: stat.mtime.toISOString() };
}

/** Reads at most `maxBytes` from the end of the file, dropping the first (possibly cut) line when truncated. */
async function readTail(file, maxBytes = TAIL_BYTES) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    if (length > 0) await handle.read(buffer, 0, length, size - length);
    let text = buffer.toString('utf8');
    const truncated = size > length;
    if (truncated) {
      const newline = text.indexOf('\n');
      text = newline === -1 ? '' : text.slice(newline + 1);
    }
    return { text, truncated, size };
  } finally {
    await handle.close();
  }
}

function clip(message) {
  return message.length > MAX_MESSAGE_CHARS ? `${message.slice(0, MAX_MESSAGE_CHARS)}… [truncated]` : message;
}

/**
 * Parses log text into entries in file order. Lines that do not start a new entry (stack traces, multi-line
 * messages, garbage) are appended to the previous entry; leading orphans become an `unknown` entry.
 */
function parseLogText(text) {
  const entries = [];
  let current = null;
  const flush = () => {
    if (current) entries.push({ ...current, message: clip(current.message.replace(/\s+$/, '')) });
    current = null;
  };

  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const match = LINE_RE.exec(line);
    if (match) {
      flush();
      const level = match[2].toLowerCase();
      current = { timestamp: match[1], level: LEVELS.includes(level) ? level : 'info', message: match[3] };
      continue;
    }
    const rotation = ROTATION_RE.exec(line);
    if (rotation) {
      flush();
      const parsed = new Date(rotation[1]);
      entries.push({ timestamp: Number.isNaN(parsed.getTime()) ? null : parsed.toISOString(), level: 'info', message: line });
      continue;
    }
    if (current) {
      if (current.message.length <= MAX_MESSAGE_CHARS) current.message += `\n${line}`;
    } else if (line.trim()) {
      current = { timestamp: null, level: 'unknown', message: line };
    }
  }
  flush();
  return entries;
}

function parseLimit(value) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return 100;
  return Math.min(n, MAX_LIMIT);
}

/** Newest-first filtered view plus level counts for the whole window (counts ignore the filters, like the legacy cards). */
function filterEntries(entries, { level = 'all', search = '', limit = 100 } = {}) {
  const counts = { total: entries.length, info: 0, warn: 0, error: 0 };
  for (const entry of entries) if (entry.level in counts) counts[entry.level] += 1;

  const needle = String(search).trim().toLowerCase();
  let matched = entries;
  if (level !== 'all') matched = matched.filter((entry) => entry.level === level);
  if (needle) matched = matched.filter((entry) => entry.message.toLowerCase().includes(needle));
  const shown = matched.slice(-limit).reverse();
  return { counts, matched: matched.length, entries: shown };
}

module.exports = {
  LogError,
  LEVELS,
  MAX_LIMIT,
  TAIL_BYTES,
  resolveLogSource,
  listLogFiles,
  resolveLogFile,
  readTail,
  parseLogText,
  parseLimit,
  filterEntries,
};
