import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { annotations, commandFor, findFiles, looksLikeJava, main, textReport, VERSION } from '../src/cli.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixture = name => join(root, 'fixtures', name);
const node = process.execPath;

let realHome;
beforeEach(() => { realHome = mkdtempSync(join(tmpdir(), 'homeleak-real-')); });
afterEach(() => rmSync(realHome, { recursive: true, force: true }));

/** Runs the tool in this process and collects what it prints. */
async function run(args, options = {}) {
  let out = '', err = '';
  const status = await main(args, {
    cwd: root,
    realHome,
    output: 'capture', // keep the command's own output off the test report
    stdout: { write: text => { out += text; } },
    stderr: { write: text => { err += text; }, isTTY: false },
    ...options,
  });
  return { status, out, err };
}

test('help and version print and succeed', async () => {
  const help = await run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.out, /Usage:/);
  assert.match(help.out, /--each <pattern>/);
  assert.deepEqual(await run(['--version']), { status: 0, out: `${VERSION}\n`, err: '' });
});

test('a missing command, an unknown option and a bad --jobs are usage errors', async () => {
  for (const args of [[], ['--nope', '--', node], ['--jobs', 'many', '--', node], ['--jobs', '0', '--', node]]) {
    const { status, out, err } = await run(args);
    assert.equal(status, 2, args.join(' '));
    assert.equal(out, '');
    assert.match(err, /^homeleak: .+\nTry homeleak --help\.\n$/);
  }
});

test('a command that only uses the temp folder is clean', async () => {
  const { status, out } = await run(['--', node, fixture('temp.mjs')]);
  assert.equal(status, 0);
  assert.equal(out, 'homeleak: nothing written under the home directory.\n');
});

test('a clean command keeps its own exit status', async () => {
  const { status, out } = await run(['--', node, fixture('exit.mjs'), '7']);
  assert.equal(status, 7);
  assert.equal(out, 'homeleak: nothing written under the home directory (the command exited with status 7).\n');
});

test('a new file under home is reported, and the status is 1', async () => {
  const { status, out } = await run(['--', node, fixture('write.mjs'), '.myapp/state.json']);
  assert.equal(status, 1);
  assert.match(out, /^homeleak: `.+write\.mjs \.myapp\/state\.json` wrote under the home directory:\n {2}created {3}\.myapp\/state\.json\n$/);
});

test('an edit and a delete of a bait file are reported', async () => {
  const edited = await run(['--', node, fixture('append.mjs'), '.zshrc']);
  assert.equal(edited.status, 1);
  assert.match(edited.out, / {2}modified {2}\.zshrc\n/);
  const deleted = await run(['--', node, fixture('remove.mjs'), '.gitconfig']);
  assert.equal(deleted.status, 1);
  assert.match(deleted.out, / {2}deleted {3}\.gitconfig\n/);
});

test('without bait there is nothing to edit, so the command fails and nothing is found', async () => {
  const { status, out } = await run(['--no-bait', '--', node, fixture('remove.mjs'), '.gitconfig']);
  assert.notEqual(status, 0);
  assert.match(out, /nothing written/);
});

test('settings written the polite way are found too', async () => {
  const { status, out } = await run(['--', node, fixture('config.mjs')]);
  assert.equal(status, 1);
  assert.match(out, /created {3}(\.config|AppData\/Roaming)\/fixture-app\/config\.json/);
});

test('--ignore leaves a path out', async () => {
  const { status, out } = await run(['--ignore', '.myapp', '--', node, fixture('write.mjs'), '.myapp/state.json']);
  assert.equal(status, 0);
  assert.match(out, /nothing written/);
});

test('package-manager caches are left out unless asked for', async () => {
  const quiet = await run(['--', node, fixture('write.mjs'), '.npm/_cacache/index']);
  assert.equal(quiet.status, 0);
  const loud = await run(['--no-default-ignore', '--', node, fixture('write.mjs'), '.npm/_cacache/index']);
  assert.equal(loud.status, 1);
  assert.match(loud.out, /created {3}\.npm\/_cacache\/index/);
});

test('--seed plants files of your own, and an edit to one is reported', async () => {
  const seed = mkdtempSync(join(tmpdir(), 'homeleak-seed-'));
  try {
    writeFileSync(join(seed, '.toolrc'), 'setting = 1\n');
    const { status, out } = await run(['--seed', seed, '--', node, fixture('append.mjs'), '.toolrc']);
    assert.equal(status, 1);
    assert.match(out, / {2}modified {2}\.toolrc\n/);
  } finally {
    rmSync(seed, { recursive: true, force: true });
  }
});

test('--keep leaves the scratch home of a leaking run to look at', async () => {
  const { out } = await run(['--keep', '--', node, fixture('write.mjs'), 'left.txt', 'kept']);
  const kept = out.match(/ {2}kept: (.+)\n/)?.[1];
  try {
    assert.ok(kept, out);
    assert.equal(readFileSync(join(kept, 'left.txt'), 'utf8'), 'kept');
  } finally {
    if (kept) rmSync(kept, { recursive: true, force: true });
  }
});

test('a clean run with --keep leaves nothing behind', async () => {
  const { out } = await run(['--keep', '--', node, fixture('temp.mjs')]);
  assert.doesNotMatch(out, /kept:/);
});

test('--home-in makes the scratch home in the directory it names, and clears it afterwards', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'homeleak-parent-')));
  try {
    const { status, out } = await run(['--home-in', parent, '--keep', '--', node, fixture('write.mjs'), 'left.txt', 'kept']);
    assert.equal(status, 1);
    const kept = out.match(/ {2}kept: (.+)\n/)?.[1];
    assert.equal(dirname(kept ?? ''), parent, out);
    assert.equal(readFileSync(join(kept, 'left.txt'), 'utf8'), 'kept');
    rmSync(kept, { recursive: true, force: true });

    await run(['--home-in', parent, '--', node, fixture('write.mjs'), 'gone.txt']);
    assert.deepEqual(readdirSync(parent), []);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('--home-in is read from the folder the tool runs in', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'homeleak-parent-')));
  try {
    mkdirSync(join(parent, 'homes'));
    const { out } = await run(['--home-in', 'homes', '--keep', '--', node, fixture('write.mjs'), 'left.txt'], { cwd: parent });
    assert.equal(dirname(out.match(/ {2}kept: (.+)\n/)?.[1] ?? ''), join(parent, 'homes'), out);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('--home-in with something that is not a directory is a usage error', async () => {
  for (const dir of [join(realHome, 'missing'), fixture('temp.mjs')]) {
    const { status, out, err } = await run(['--home-in', dir, '--', node, fixture('temp.mjs')]);
    assert.equal(status, 2);
    assert.equal(out, '');
    assert.equal(err, `homeleak: --home-in takes a directory that exists, not "${dir}"\nTry homeleak --help.\n`);
  }
});

test('a real file that changes while the command runs is reported', async () => {
  const real = join(realHome, '.zshrc');
  writeFileSync(real, '# mine\n');
  const { status, out } = await run(['--', node, fixture('append.mjs'), real]);
  assert.equal(status, 1);
  assert.match(out, /These real files changed while it ran \(the command may not read HOME\):\n {2}modified {2}~\/\.zshrc\n/);
  const unchecked = await run(['--no-real-check', '--', node, fixture('append.mjs'), real]);
  assert.equal(unchecked.status, 0);
});

test('--json gives the same findings to a program', async () => {
  const { status, out } = await run(['--json', '--', node, fixture('write.mjs'), 'a.txt']);
  assert.equal(status, 1);
  const report = JSON.parse(out);
  assert.equal(report.version, VERSION);
  assert.deepEqual(report.summary, { runs: 1, leaked: 1, failed: 0 });
  assert.deepEqual(report.runs[0].changes, [{ change: 'created', path: 'a.txt', type: 'file' }]);
  assert.deepEqual(report.runs[0].command, [node, fixture('write.mjs'), 'a.txt']);
  assert.equal(report.runs[0].exitCode, 0);
  assert.equal(report.runs[0].file, null);
});

test('--each runs the command once per file and names the ones that write', async () => {
  const { status, out } = await run(['--each', 'fixtures/each/*.case.mjs', '--jobs', '2', '--', node]);
  assert.equal(status, 1);
  assert.equal(out, [
    'homeleak: 1 of 3 runs wrote under the home directory.',
    '',
    'fixtures/each/leaky.case.mjs',
    '  created   .leaky-app/state.json',
    '',
    '1 command failed, so its file may not have been checked to the end:',
    '  fixtures/each/failing.case.mjs (exit status 3)',
    'Run one alone to see why: homeleak -- <command> <file>',
    '',
  ].join('\n'));
});

test('--each with only clean files succeeds, whatever the commands returned', async () => {
  const { status, out } = await run(['--each', 'fixtures/each/clean.case.mjs', '--each', 'fixtures/each/failing.case.mjs', '--', node]);
  assert.equal(status, 0);
  assert.match(out, /^homeleak: 0 of 2 runs wrote under the home directory\.\n\n1 command failed/);
});

test('--each that matches nothing is a usage error', async () => {
  const { status, err } = await run(['--each', 'no/such/*.file', '--', node]);
  assert.equal(status, 2);
  assert.match(err, /no file matches no\/such\/\*\.file/);
});

test('--each --json names the file of each run', async () => {
  const { out } = await run(['--each', 'fixtures/each/*.case.mjs', '--json', '--', node]);
  const report = JSON.parse(out);
  assert.deepEqual(report.summary, { runs: 3, leaked: 1, failed: 1 });
  assert.deepEqual(report.runs.map(r => [r.file, r.exitCode, r.changes.length]), [
    ['fixtures/each/clean.case.mjs', 0, 0],
    ['fixtures/each/failing.case.mjs', 3, 0],
    ['fixtures/each/leaky.case.mjs', 0, 1],
  ]);
});

test('a command that cannot start is an error, not a clean run', async () => {
  const { status, out } = await run(['--', 'homeleak-no-such-command-anywhere']);
  assert.notEqual(status, 0);
  if (process.platform !== 'win32') {
    assert.equal(status, 2);
    assert.match(out, /^homeleak: could not start `homeleak-no-such-command-anywhere`: .*ENOENT/);
  }
});

test('the file goes where {} is, or at the end', () => {
  assert.deepEqual(commandFor(['bun', 'test', './{}'], 'tests/a.test.ts'), ['bun', 'test', './tests/a.test.ts']);
  assert.deepEqual(commandFor(['pytest', '-q'], 'tests/test_a.py'), ['pytest', '-q', 'tests/test_a.py']);
  // Added to a line for the shell, a name the shell would cut or read goes in quotes.
  assert.deepEqual(commandFor(['npm test --'], 'tests/a.test.js', { shell: true }), ['npm test --', 'tests/a.test.js']);
  assert.deepEqual(commandFor(['npm test --'], 'tests/my file (1).js', { shell: true }), ['npm test --', '"tests/my file (1).js"']);
  assert.deepEqual(commandFor(['node {} && echo done'], 'tests/my file.js', { shell: true }), ['node tests/my file.js && echo done']);
});

test('files are found by pattern, sorted, and never in node_modules or .git', () => {
  assert.deepEqual(findFiles(['fixtures/each/*.mjs'], root), [
    'fixtures/each/clean.case.mjs',
    'fixtures/each/failing.case.mjs',
    'fixtures/each/leaky.case.mjs',
  ]);
  assert.deepEqual(findFiles(['./test/*.test.js'], root).includes('test/cli.test.js'), true);
  assert.deepEqual(findFiles(['**/HEAD'], root), []);
});

test('with --json, standard output holds the report and nothing else', () => {
  const result = spawnSync(node, [join(root, 'bin', 'homeleak.js'), '--json', '--no-real-check', '--', node, '-e', 'console.log(`from the command`)'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).summary.leaked, 0);
  assert.match(result.stderr, /from the command/);
});

test('a command stopped by a signal is said to be so', () => {
  const run = { command: ['sleep', '9'], exitCode: null, signal: 'SIGTERM', changes: [], real: [], home: null };
  assert.equal(textReport([run], { each: false }), 'homeleak: nothing written under the home directory (the command was stopped by SIGTERM).');
  assert.match(textReport([{ ...run, file: 'a.test.js' }], { each: true }), /\n {2}a\.test\.js \(stopped by SIGTERM\)\n/);
});

test('a long list of findings is cut at twenty', () => {
  const changes = Array.from({ length: 23 }, (_, i) => ({ change: 'created', path: `file-${String(i).padStart(2, '0')}`, type: 'file' }));
  const report = textReport([{ command: ['x'], exitCode: 0, signal: null, changes, real: [], home: null }], { each: false });
  assert.equal(report.split('\n').length, 22);
  assert.match(report, /\n {2}created {3}file-19\n {2}\.\.\. and 3 more$/);
});

test('--live says each change as it happens, on standard error', async () => {
  const { status, out, err } = await run(['--live', '--', node, fixture('steps.mjs'), '150'], { interval: 20 });
  assert.equal(status, 1);
  assert.match(err, /^homeleak: \+\d+\.\ds created {3}one\.txt\nhomeleak: \+\d+\.\ds created {3}two\.txt\nhomeleak: \+\d+\.\ds deleted {3}\.profile\n$/);
  assert.match(out, /wrote under the home directory:\n {2}deleted {3}\.profile\n {2}created {3}one\.txt\n {2}created {3}two\.txt\n$/);
});

test('without --live nothing is said before the report', async () => {
  const { err } = await run(['--', node, fixture('steps.mjs'), '50'], { interval: 20 });
  assert.equal(err, '');
});

test('Java and its build tools are known by name, wherever they are', () => {
  for (const command of [['java', '-jar', 'app.jar'], ['./gradlew', 'test'], ['.\\gradlew.bat', 'test'], ['/opt/maven/bin/mvn', 'verify'], ['C:\\jdk\\bin\\JAVA.EXE']]) {
    assert.ok(looksLikeJava(command), command[0]);
  }
  for (const command of [['node', 'java.js'], ['javascript-tool'], ['npm', 'run', 'gradlew'], []]) {
    assert.ok(!looksLikeJava(command), String(command[0]));
  }
});

test('a Java command is told that --java exists, and not once it is given', async () => {
  const gradlew = join(realHome, 'gradlew'); // not there: the warning comes before the command starts
  const without = await run(['--', gradlew, 'test']);
  assert.match(without.err, /^homeleak: Java does not read HOME.*Pass --java/);
  const withIt = await run(['--java', '--', gradlew, 'test']);
  assert.doesNotMatch(withIt.err, /Java does not read HOME/);
  const other = await run(['--', node, fixture('exit.mjs'), '0']);
  assert.doesNotMatch(other.err, /Java does not read HOME/);
});

// The same line works in sh and in cmd: a quoted program, then && between two commands.
const line = (...commands) => commands.map(words => words.map(word => `"${word}"`).join(' ')).join(' && ');

test('--shell hands the command to the shell as one line', async () => {
  const both = await run(['--shell', '--', line([node, fixture('exit.mjs'), '0'], [node, fixture('write.mjs'), 'second.txt'])]);
  assert.equal(both.status, 1);
  assert.match(both.out, /created {3}second\.txt\n/);

  // The words of a line can come as separate arguments too.
  const pieces = await run(['--shell', '--', `"${node}"`, `"${fixture('exit.mjs')}"`, '4']);
  assert.equal(pieces.status, 4);

  // Without --shell, && is an argument like any other: the second command never runs.
  const plain = await run(['--', node, fixture('exit.mjs'), '0', '&&', node, fixture('write.mjs'), 'second.txt']);
  assert.equal(plain.status, 0);
});

test('--shell with --each puts the file in the line', async () => {
  const added = await run(['--shell', '--each', 'fixtures/each/*.case.mjs', '--', `"${node}"`]);
  assert.match(added.out, /^homeleak: 1 of 3 runs wrote under the home directory\.\n\nfixtures\/each\/leaky\.case\.mjs\n/);
  const placed = await run(['--shell', '--each', 'fixtures/each/leaky.case.mjs', '--', line([node, '{}'], [node, fixture('exit.mjs'), '0'])]);
  assert.match(placed.out, /^homeleak: 1 of 1 run wrote under the home directory\.\n/);
});

test('--shell still says that Java does not read HOME', async () => {
  const gradlew = join(realHome, 'gradlew'); // not there: the warning comes before the command starts
  const java = await run(['--shell', '--', `${gradlew} test && echo done`]);
  assert.match(java.err, /^homeleak: Java does not read HOME/);
});

const created = (...paths) => paths.map(entry => (entry.endsWith('/')
  ? { change: 'created', path: entry.slice(0, -1), type: 'dir' }
  : { change: 'created', path: entry, type: 'file' }));
const leak = (changes, extra = {}) => ({ command: ['npm', 'test'], exitCode: 0, signal: null, changes, real: [], home: null, ...extra });

test('for GitHub Actions, a run that wrote gets one error line and a clean run gets none', () => {
  assert.deepEqual(annotations([leak(created('.app/state.json'))], { each: false }), [
    '::error title=homeleak::`npm test` wrote under the home directory: .app/state.json',
  ]);
  assert.deepEqual(annotations([leak([])], { each: false }), []);
});

test('the error line leaves out a folder that only holds a listed file, and stops after five paths', () => {
  const [folders] = annotations([leak(created('.app/', '.app/state.json', '.empty/'))], { each: false });
  assert.match(folders, /home directory: \.app\/state\.json, \.empty$/);
  const [many] = annotations([leak(created('a', 'b', 'c', 'd', 'e', 'f', 'g'))], { each: false });
  assert.match(many, /home directory: a, b, c, d, e, and 2 more$/);
});

test('the error line names a real file that changed', () => {
  const [line] = annotations([leak([], { real: [{ change: 'modified', path: '.zshrc', type: 'file' }] })], { each: false });
  assert.match(line, /home directory: ~\/\.zshrc$/);
});

test('with --each, the error line is tied to the file, counted from the root of the repository', () => {
  const runs = [leak(created('x'), { file: 'test/a.test.js' }), leak([], { file: 'test/b.test.js' })];
  const workspace = join(tmpdir(), 'repository');
  assert.deepEqual(annotations(runs, { each: true, cwd: workspace, workspace }), [
    '::error file=test/a.test.js,line=1,title=homeleak::This file wrote under the home directory: x',
  ]);
  assert.deepEqual(annotations(runs, { each: true, cwd: join(workspace, 'packages', 'one'), workspace }), [
    '::error file=packages/one/test/a.test.js,line=1,title=homeleak::This file wrote under the home directory: x',
  ]);
  assert.deepEqual(annotations(runs, { each: true, cwd: join(tmpdir(), 'elsewhere'), workspace }), [
    '::error title=homeleak::test/a.test.js wrote under the home directory: x',
  ]);
});

test('the error line escapes what GitHub Actions would read as its own syntax', () => {
  const workspace = join(tmpdir(), 'repository');
  const [line] = annotations([leak(created('100%\nreal'), { file: 'test/a,b:c.test.js' })], { each: true, cwd: workspace, workspace });
  assert.equal(line, '::error file=test/a%2Cb%3Ac.test.js,line=1,title=homeleak::This file wrote under the home directory: 100%25%0Areal');
});

test('the error lines follow the report on GitHub Actions only, and never with --json', async () => {
  const github = { workspace: root };
  const single = await run(['--', node, fixture('write.mjs'), 'ci.txt'], { github });
  assert.match(single.out, /created {3}ci\.txt\n::error title=homeleak::`.+write\.mjs ci\.txt` wrote under the home directory: ci\.txt\n$/);

  const each = await run(['--each', 'fixtures/each/*.case.mjs', '--', node], { github });
  assert.match(each.out, /\n::error file=fixtures\/each\/leaky\.case\.mjs,line=1,title=homeleak::This file wrote under the home directory: \.leaky-app\/state\.json\n$/);
  assert.equal(each.out.match(/^::error /gm).length, 1);

  const clean = await run(['--', node, fixture('temp.mjs')], { github });
  assert.doesNotMatch(clean.out, /::error/);
  const json = await run(['--json', '--', node, fixture('write.mjs'), 'ci.txt'], { github });
  assert.doesNotMatch(json.out, /::error/);
  assert.equal(JSON.parse(json.out).summary.leaked, 1);
  const elsewhere = await run(['--', node, fixture('write.mjs'), 'ci.txt']);
  assert.doesNotMatch(elsewhere.out, /::error/);
});

test('the installed command prints the error lines when GITHUB_ACTIONS says so', () => {
  const { GITHUB_ACTIONS, GITHUB_WORKSPACE, ...env } = process.env;
  const args = [join(root, 'bin', 'homeleak.js'), '--no-real-check', '--each', 'fixtures/each/leaky.case.mjs', '--', node];
  const onActions = spawnSync(node, args, { cwd: root, encoding: 'utf8', env: { ...env, GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: dirname(root) } });
  assert.equal(onActions.status, 1, onActions.stderr);
  assert.match(onActions.stdout, new RegExp(`\\n::error file=${basename(root)}/fixtures/each/leaky\\.case\\.mjs,line=1,title=homeleak::`));
  const elsewhere = spawnSync(node, args, { cwd: root, encoding: 'utf8', env });
  assert.equal(elsewhere.status, 1, elsewhere.stderr);
  assert.doesNotMatch(elsewhere.stdout, /::error/);
});

test('the installed command works end to end', () => {
  const result = spawnSync(node, [join(root, 'bin', 'homeleak.js'), '--no-real-check', '--', node, fixture('write.mjs'), 'e2e.txt'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /created {3}e2e\.txt/);
});
