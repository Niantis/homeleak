import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, pool, statusOf } from '../src/run.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = name => join(root, 'fixtures', name);
const node = process.execPath;
// Java can run a source file on its own from version 11 on, with a full kit installed.
const java = spawnSync('java', [fixture('Home.java')], { stdio: 'ignore' }).status === 0;

let realHome;
beforeEach(() => { realHome = mkdtempSync(join(tmpdir(), 'homeleak-real-')); });
afterEach(() => rmSync(realHome, { recursive: true, force: true }));

/** The variables the command saw, from the output of fixtures/env.mjs. */
const seen = output => Object.fromEntries(output.trim().split(/\r?\n/).map(line => {
  const cut = line.indexOf('=');
  return [line.slice(0, cut), line.slice(cut + 1)];
}));

test('the command sees a scratch home, and the scratch home is gone afterwards', async () => {
  const run = await check([node, fixture('env.mjs'), 'HOME', 'USERPROFILE'], { realHome, output: 'capture' });
  assert.equal(run.exitCode, 0);
  const { HOME, USERPROFILE } = seen(run.output);
  assert.match(HOME, /homeleak-/);
  assert.notEqual(HOME, realHome);
  if (process.platform === 'win32') assert.equal(USERPROFILE, HOME);
  assert.ok(!existsSync(HOME));
  assert.deepEqual(run.changes, []);
  assert.equal(run.home, null);
});

test('homeIn says where the scratch home is made', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'homeleak-parent-')));
  try {
    const run = await check([node, fixture('env.mjs'), 'HOME'], { realHome, homeIn: parent, output: 'capture' });
    assert.equal(dirname(seen(run.output).HOME), parent);
    assert.deepEqual(readdirSync(parent), []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('a tool keeps its real folder, unless told otherwise', async () => {
  mkdirSync(join(realHome, '.cargo'));
  const env = { ...process.env };
  delete env.CARGO_HOME;
  const command = [node, fixture('env.mjs'), 'CARGO_HOME'];
  const kept = await check(command, { realHome, env, output: 'capture' });
  assert.equal(seen(kept.output).CARGO_HOME, join(realHome, '.cargo'));
  const left = await check(command, { realHome, env, output: 'capture', keepTools: false });
  assert.equal(seen(left.output).CARGO_HOME, '');
});

test('what the command wrote comes back as changes', async () => {
  const run = await check([node, fixture('write.mjs'), 'deep/down/file.txt'], { realHome, output: 'capture' });
  assert.deepEqual(run.changes, [{ change: 'created', path: 'deep/down/file.txt', type: 'file' }]);
  assert.deepEqual(run.real, []);
});

test('a change of permissions alone is a change', { skip: process.platform === 'win32' }, async () => {
  const run = await check(['sh', '-c', 'chmod 600 "$HOME/.zshrc"'], { realHome, output: 'capture' });
  assert.deepEqual(run.changes, [{ change: 'modified', path: '.zshrc', type: 'file' }]);
});

test('each change is told once, while the command still runs', async () => {
  const told = [];
  const run = await check([node, fixture('steps.mjs'), '500'], {
    realHome, output: 'capture', interval: 20, onChange: change => told.push(change),
  });
  assert.deepEqual(told.map(change => `${change.change} ${change.path}`), ['created one.txt', 'created two.txt', 'deleted .profile']);
  // The first was seen long before the last, so not all at the end.
  assert.ok(told[2].after - told[0].after >= 0.2, JSON.stringify(told));
  assert.equal(run.changes.length, 3);
});

test('a file seen while it is still being written is told once', async () => {
  const told = [];
  const run = await check([node, fixture('slow.mjs'), 'slow.txt', '300'], {
    realHome, output: 'capture', interval: 20, onChange: change => told.push(`${change.change} ${change.path}`),
  });
  assert.deepEqual(told, ['created slow.txt']);
  assert.deepEqual(run.changes, [{ change: 'created', path: 'slow.txt', type: 'file' }]);
});

test('a new folder is told through the files in it', async () => {
  const told = [];
  await check([node, fixture('write.mjs'), 'app/logs/today.log'], { realHome, output: 'capture', interval: 20, onChange: change => told.push(change.path) });
  assert.deepEqual(told, ['app/logs/today.log']);
});

test('an ignored path is not told', async () => {
  const told = [];
  await check([node, fixture('write.mjs'), '.npm/_cacache/index'], { realHome, output: 'capture', interval: 20, onChange: change => told.push(change.path) });
  assert.deepEqual(told, []);
});

test('with java, what a Java program writes in the home directory is seen', { skip: !java && 'no Java on this machine' }, async () => {
  const run = await check(['java', fixture('Home.java'), 'from-java.txt'], { realHome, output: 'capture', java: true });
  // Status 3 is the program finding itself in the real home, where it writes nothing.
  assert.equal(run.exitCode, 0, run.output);
  assert.deepEqual(run.changes, [{ change: 'created', path: 'from-java.txt', type: 'file' }]);
});

test('a command that cannot start says so', { skip: process.platform === 'win32' }, async () => {
  const run = await check(['homeleak-no-such-command-anywhere'], { realHome, output: 'capture' });
  assert.equal(run.exitCode, null);
  assert.match(run.error, /ENOENT/);
});

test('a run ended by a signal gets the status a shell would give', () => {
  assert.equal(statusOf({ exitCode: 3, signal: null }), 3);
  assert.equal(statusOf({ exitCode: 0, signal: null }), 0);
  assert.equal(statusOf({ exitCode: null, signal: 'SIGTERM' }), 143);
});

test('the pool keeps results in order and never runs more than its limit', async () => {
  let now = 0, most = 0;
  const finished = [];
  const results = await pool([30, 5, 20, 1, 10], 2, async wait => {
    most = Math.max(most, ++now);
    await new Promise(resolve => setTimeout(resolve, wait));
    now--;
    return wait * 2;
  }, result => finished.push(result));
  assert.deepEqual(results, [60, 10, 40, 2, 20]);
  assert.equal(most, 2);
  assert.equal(finished.length, 5);
});

test('an empty pool is done at once', async () => {
  assert.deepEqual(await pool([], 4, async () => 1), []);
});
