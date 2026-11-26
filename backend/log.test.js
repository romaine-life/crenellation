const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { parse } = require('@romaine-life/logline');
const { log, outside, errorText, entries, OUTSIDE_LIMIT } = require('./log');

// The lines the backend writes to stdout while fn runs, each read back with logline's parse:
// a line that doesn't fit the standard fails the test.
function captured(fn) {
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (chunk) => { lines.push(String(chunk)); return true; };
  try { fn(); } finally { process.stdout.write = write; }
  return lines.join('').split('\n').filter(Boolean).map((line) => {
    const entry = parse(line);
    return { ...entry, fields: Object.fromEntries(entry.fields) };
  });
}

test('log writes standard lines, leaving out absent fields', () => {
  const [entry] = captured(() => log.warn('bgm playlist unavailable', { source: 'index', status: 502, extra: undefined, none: null }));
  assert.equal(entry.level, 'warn');
  assert.equal(entry.message, 'bgm playlist unavailable');
  assert.deepEqual(entry.fields, { source: 'index', status: '502' });
  assert.equal(entry.pid, process.pid);
});

test('outside and errorText mask credentials and cap the text', () => {
  assert.equal(outside('refresh failed: /token?refresh_token=abc123&x=1'), 'refresh failed: /token?refresh_token=***&x=1');
  assert.equal(outside('x'.repeat(OUTSIDE_LIMIT + 10)).length, OUTSIDE_LIMIT + 3);
  assert.equal(errorText(new Error('Authorization: Bearer abc.def'), { stack: false }), 'Error: Authorization: Bearer ***');
  assert.match(errorText(new Error('boom')), /^Error: boom\n {4}at /);
  assert.equal(errorText({ message: 'password=hunter2' }), 'password=***');
});

test('an error field keeps its stack on one line', () => {
  const [entry] = captured(() => log.error('auth session check failed', { error: errorText(new Error('upstream said password=hunter2')) }));
  assert.match(entry.fields.error, /^Error: upstream said password=\*\*\*\n {4}at /);
});

test('the server starts writing only standard lines', async (t) => {
  // No database configured: the server says so and serves anyway, the path a startup takes
  // with the database down.
  const env = { ...process.env, PORT: '0' };
  for (const key of ['DATABASE_URL', 'POSTGRES_HOST', 'POSTGRES_DATABASE', 'POSTGRES_USER']) delete env[key];
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  await new Promise((resolve, reject) => {
    child.on('message', (message) => { if (message.type === 'listening') resolve(); });
    child.once('exit', (code) => reject(new Error(`server exited ${code}: ${stderr}`)));
  });
  child.kill('SIGTERM');
  await new Promise((resolve) => child.once('exit', resolve));
  const lines = stdout.split('\n').filter(Boolean);
  assert.equal(entries(stdout).length, lines.length, `every line is a standard line:\n${stdout}`);
  const found = entries(stdout);
  assert.ok(found.some((e) => e.level === 'warn' && e.message === 'no database configured; persistence endpoints will return 503'));
  assert.ok(found.some((e) => e.message === 'crenellation listening' && /^\d+$/.test(e.fields.port)));
  assert.equal(stderr, '', 'loading logline with require() warns nothing');
});
