/**
 * Guard for the admin "Run Query" box. Strictly read-only and conservative: a single statement that
 * starts with SELECT, SHOW, DESCRIBE/DESC or EXPLAIN SELECT. Anything the guard cannot prove safe is rejected.
 *
 * The legacy router only checked that the text started with SELECT/SHOW/DESCRIBE, which still allowed
 * `SELECT ... INTO OUTFILE`, `SELECT ... FOR UPDATE`, `SELECT SLEEP(...)` and comment tricks.
 */

const ALLOWED_START = new Set(['SELECT', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN']);

// Functions/keywords that read server files, write files, take locks or stall the connection. DML keywords are not listed
// because a second statement is already rejected and REPLACE/INSERT are legitimate string functions.
const FORBIDDEN_WORDS = new Set([
  'INTO', 'OUTFILE', 'DUMPFILE', 'LOAD_FILE',
  'SLEEP', 'BENCHMARK', 'GET_LOCK', 'RELEASE_LOCK', 'RELEASE_ALL_LOCKS', 'IS_FREE_LOCK', 'IS_USED_LOCK',
  'MASTER_POS_WAIT', 'SOURCE_POS_WAIT', 'WAIT_FOR_EXECUTED_GTID_SET', 'WAIT_UNTIL_SQL_THREAD_AFTER_GTIDS',
  'ANALYZE',
]);

const MAX_QUERY_LENGTH = 20000;
const MAX_EXECUTION_MS = 10000;

const reject = (message) => ({ ok: false, status: 403, error: 'Only SELECT, SHOW, DESCRIBE, and EXPLAIN SELECT queries are allowed', message });

/**
 * Replaces string literals, quoted identifiers and comments with neutral placeholders so keyword
 * checks only see real SQL tokens. Returns null if a quote or comment is left unterminated, or if the
 * query uses MySQL executable comments / optimizer hints.
 */
function sanitize(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      let closed = false;
      while (j < sql.length) {
        if (sql[j] === ch) {
          if (sql[j + 1] === ch) { j += 2; continue; } // doubled quote escapes itself
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) return null;
      out += ch === '`' ? ' ident ' : " '' ";
      i = j + 1;
    } else if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) return null;
      const body = sql.slice(i + 2, end);
      // `/*! ... */` is executed by MySQL and `/*+ ... */` is an optimizer hint.
      if (body.startsWith('!') || body.startsWith('+') || /^M!/.test(body)) return null;
      out += ' ';
      i = end + 2;
    } else if (ch === '#' || (ch === '-' && next === '-' && (sql[i + 2] === undefined || /\s/.test(sql[i + 2])))) {
      const end = sql.indexOf('\n', i);
      out += ' ';
      i = end === -1 ? sql.length : end + 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

/**
 * Validates a user supplied query. Returns `{ ok: true, sql }` with the statement that should be executed,
 * or `{ ok: false, status, error, message }`.
 */
function checkReadOnlyQuery(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return { ok: false, status: 400, error: 'Query is required' };
  }
  if (input.length > MAX_QUERY_LENGTH) {
    return { ok: false, status: 400, error: 'Query is too long', message: `Maximum ${MAX_QUERY_LENGTH} characters` };
  }
  // Backslash escaping depends on the sql_mode (NO_BACKSLASH_ESCAPES), which would let the tokenizer disagree with the server.
  if (input.includes('\\') || input.includes('\0')) {
    return reject('Backslashes and null bytes are not allowed');
  }

  const clean = sanitize(input);
  if (clean === null) return reject('Unterminated quote or comment, or a MySQL executable comment/optimizer hint');

  // A single trailing semicolon is fine; any other semicolon would be a second statement.
  const statement = clean.trim().replace(/;\s*$/, '').trim();
  if (statement.includes(';')) return reject('Only one statement is allowed');
  if (statement.includes(':=')) return reject('Variable assignment is not allowed');

  const words = statement.match(/[A-Za-z_][A-Za-z0-9_$]*/g) || [];
  const first = (words[0] || '').toUpperCase();
  if (!ALLOWED_START.has(first) || !/^[A-Za-z]/.test(statement)) {
    return reject('The query must start with SELECT, SHOW, DESCRIBE or EXPLAIN');
  }

  const upper = words.map((w) => w.toUpperCase());
  const bad = upper.find((w) => FORBIDDEN_WORDS.has(w));
  if (bad) return reject(`"${bad}" is not allowed in read-only queries`);

  for (let i = 0; i < upper.length - 1; i += 1) {
    if (upper[i] === 'FOR' && (upper[i + 1] === 'UPDATE' || upper[i + 1] === 'SHARE')) return reject('Locking reads are not allowed');
    if (upper[i] === 'IN' && upper[i + 1] === 'SHARE') return reject('Locking reads are not allowed');
  }

  if (first === 'EXPLAIN') {
    // EXPLAIN ANALYZE would execute the statement, and EXPLAIN is only needed for SELECTs here.
    const rest = statement.replace(/^\s*EXPLAIN\s+(FORMAT\s*=\s*\w+\s+)?/i, '');
    if (!/^SELECT\b/i.test(rest)) return reject('EXPLAIN is only allowed for SELECT statements');
  }

  // Keep a runaway SELECT from holding a pooled connection (MySQL honours this optimizer hint; other servers ignore it).
  const text = input.trim().replace(/;\s*$/, '');
  const sql = first === 'SELECT'
    ? text.replace(/^SELECT\b/i, `SELECT /*+ MAX_EXECUTION_TIME(${MAX_EXECUTION_MS}) */`)
    : text;
  return { ok: true, sql };
}

module.exports = { checkReadOnlyQuery, MAX_QUERY_LENGTH };
