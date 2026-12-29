import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionArgs, words } from '../src/action.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;

test('a line of options is cut into words, and quotes hold a word together', () => {
  assert.deepEqual(words(''), []);
  assert.deepEqual(words('  --java   --jobs 4 '), ['--java', '--jobs', '4']);
  assert.deepEqual(words(`--ignore ".my app/**" --ignore '.other app'`), ['--ignore', '.my app/**', '--ignore', '.other app']);
});

test('the inputs of the action become a homeleak command line', () => {
  assert.deepEqual(actionArgs({ run: ' npm test ' }), ['--shell', '--', 'npm test']);
  assert.deepEqual(actionArgs({ run: 'npm run build && npm test', options: '--java --jobs 2' }), [
    '--java', '--jobs', '2', '--shell', '--', 'npm run build && npm test',
  ]);
  assert.deepEqual(actionArgs({ run: 'node --test', each: 'test/**/*.test.js\r\n\n  lib/*.spec.js  \n' }), [
    '--each', 'test/**/*.test.js', '--each', 'lib/*.spec.js', '--shell', '--', 'node --test',
  ]);
});

test('an empty command or one of several lines is refused, with a way out', () => {
  assert.throws(() => actionArgs({}), /"run" input is empty/);
  assert.throws(() => actionArgs({ run: '  \n ' }), /"run" input is empty/);
  assert.throws(() => actionArgs({ run: 'npm run build\nnpm test' }), /one command line\. Join commands with &&/);
});

/** Runs the action's entry point as the workflow step does. */
function action(inputs) {
  const { GITHUB_ACTIONS, GITHUB_WORKSPACE, ...env } = process.env;
  return spawnSync(node, [join(root, 'action', 'main.js')], {
    cwd: root,
    encoding: 'utf8',
    env: { ...env, GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: root, HOMELEAK_OPTIONS: '--no-real-check', ...inputs },
  });
}

test('the action fails the step and names the file that wrote', () => {
  const result = action({ HOMELEAK_RUN: `"${node}"`, HOMELEAK_EACH: 'fixtures/each/clean.case.mjs\nfixtures/each/leaky.case.mjs' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /^homeleak: 1 of 2 runs wrote under the home directory\.\n/);
  assert.match(result.stdout, /\n::error file=fixtures\/each\/leaky\.case\.mjs,line=1,title=homeleak::This file wrote under the home directory: \.leaky-app\/state\.json\n$/);
});

test('the action passes when nothing is written, and gives the command its own status otherwise', () => {
  const clean = action({ HOMELEAK_RUN: `"${node}" fixtures/exit.mjs 0 && "${node}" fixtures/temp.mjs` });
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /nothing written under the home directory\.\n$/);
  const failing = action({ HOMELEAK_RUN: `"${node}" fixtures/exit.mjs 7` });
  assert.equal(failing.status, 7, failing.stderr);
});

test('the action says what is wrong with its inputs, as an annotation', () => {
  const result = action({ HOMELEAK_RUN: '' });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^::error title=homeleak::the "run" input is empty/);
});
