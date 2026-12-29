import { readdirSync, readFileSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { globToRegExp } from './glob.js';
import { check, pool, statusOf } from './run.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export const HELP = `homeleak ${VERSION}: find the commands and tests that write in your home directory.

Usage:
  homeleak [options] -- <command> [args...]
  homeleak --each <pattern> [options] -- <command> [args...]

The command runs with HOME (and USERPROFILE, XDG_*, APPDATA) pointed at a
scratch directory. Whatever it creates, changes or deletes there is listed
afterwards.

Options:
  --each <pattern>      Run the command once per matching file, each with a
                        fresh home. The file replaces {} in the command, or is
                        added at the end. Repeatable.
  --jobs <n>            With --each: how many runs at once (default: half the CPUs).
  --seed <dir>          Copy this directory into the scratch home first.
  --home-in <dir>       Make the scratch home in this directory, not in the
                        temp folder: some commands treat a home under the
                        temp folder differently.
  --ignore <pattern>    Leave matching paths out of the report. Repeatable.
  --no-default-ignore   Also report package-manager caches (.npm, .cache, ...).
  --no-bait             Don't plant .zshrc, .bashrc, .profile and .gitconfig.
  --no-real-check       Don't check whether your real shell and git files changed.
  --no-keep-tools       Don't point CARGO_HOME, BUN_INSTALL, ... at the real folders.
  --java                Move the home directory that Java programs see as well.
                        Java does not read HOME.
  --shell               The command is one line for the shell (sh, or cmd on
                        Windows), so it can hold &&, pipes and redirections.
  --live                Say each change as soon as it is seen, between the lines
                        of the command's output.
  --keep                Keep the scratch home of a run that wrote something.
  --json                Print the report as JSON. The command's own output goes to stderr.
  --quiet               No progress line.
  -h, --help            Show this help.
  -v, --version         Show the version.

Patterns: * stays inside one folder, ** crosses folders, ? is one character.

Exit status: 1 when something was written under the home directory, 2 when
homeleak could not run the command. Otherwise the command's own status
(with --each: 0).

On GitHub Actions, each run that wrote also gets an error annotation.
`;

const OPTIONS = {
  each: { type: 'string', multiple: true },
  jobs: { type: 'string' },
  seed: { type: 'string' },
  'home-in': { type: 'string' },
  ignore: { type: 'string', multiple: true },
  'no-default-ignore': { type: 'boolean' },
  'no-bait': { type: 'boolean' },
  'no-real-check': { type: 'boolean' },
  'no-keep-tools': { type: 'boolean' },
  java: { type: 'boolean' },
  shell: { type: 'boolean' },
  live: { type: 'boolean' },
  keep: { type: 'boolean' },
  json: { type: 'boolean' },
  quiet: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

const JAVA = /^(java|javaw|gradle|gradlew|mvn|mvnw|mvnd|sbt|scala|kotlin|lein|ant)(\.(bat|cmd|exe))?$/i;

/** True when the command is Java or one of its build tools, going by its name. */
export function looksLikeJava(command) {
  return JAVA.test(String(command[0] ?? '').split(/[\\/]/).pop());
}

/** Files under `cwd` that match any pattern, sorted. node_modules and .git are never searched. */
export function findFiles(patterns, cwd) {
  const tests = patterns.map(pattern => globToRegExp(pattern.replaceAll('\\', '/').replace(/^\.\//, '')));
  const found = [];
  const walk = relative => {
    let entries;
    try {
      entries = readdirSync(path.join(cwd, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (tests.some(test => test.test(child))) found.push(child);
    }
  };
  walk('');
  return found.sort();
}

/**
 * The command for one file: {} replaced where it appears, else the file added
 * at the end. Added to a line for the shell, a name with a space or another
 * character the shell would read goes in double quotes.
 */
export function commandFor(command, file, { shell = false } = {}) {
  if (command.some(arg => arg.includes('{}'))) return command.map(arg => arg.replaceAll('{}', file));
  return [...command, shell && !/^[\w@%+=:,./-]+$/.test(file) ? `"${file}"` : file];
}

const LIMIT = 20;
function listed(rows) {
  const shown = rows.slice(0, LIMIT);
  if (rows.length > LIMIT) shown.push(`  ... and ${rows.length - LIMIT} more`);
  return shown;
}
const row = (change, prefix = '') => `  ${change.change.padEnd(9)} ${prefix}${change.path}${change.type === 'dir' ? '/' : ''}`;
const leaked = run => run.changes.length > 0 || run.real.length > 0;
const failed = run => run.exitCode !== 0;
const show = command => command.join(' ');
const ending = run => (run.error ? `could not start: ${run.error}`
  : run.signal ? `stopped by ${run.signal}`
  : `exit status ${run.exitCode}`);

/** What one run wrote, as report lines. */
function findings(run) {
  const out = listed(run.changes.map(change => row(change)));
  if (run.real.length) {
    out.push('  These real files changed while it ran (the command may not read HOME):');
    out.push(...listed(run.real.map(change => row(change, '~/'))));
  }
  if (run.home) out.push(`  kept: ${run.home}`);
  return out;
}

/** The report for people. */
export function textReport(runs, { each }) {
  if (!each) {
    const [run] = runs;
    if (leaked(run)) return [`homeleak: \`${show(run.command)}\` wrote under the home directory:`, ...findings(run)].join('\n');
    if (run.error) return `homeleak: could not start \`${show(run.command)}\`: ${run.error}`;
    const note = !failed(run) ? '' : run.signal ? ` (the command was stopped by ${run.signal})` : ` (the command exited with status ${run.exitCode})`;
    return `homeleak: nothing written under the home directory${note}.`;
  }

  const bad = runs.filter(leaked);
  const broken = runs.filter(failed);
  const out = [`homeleak: ${bad.length} of ${runs.length} run${runs.length === 1 ? '' : 's'} wrote under the home directory.`];
  for (const run of bad) out.push('', run.file, ...findings(run));
  if (broken.length) {
    out.push('', broken.length === 1
      ? '1 command failed, so its file may not have been checked to the end:'
      : `${broken.length} commands failed, so their files may not have been checked to the end:`);
    out.push(...listed(broken.map(run => `  ${run.file} (${ending(run)})`)));
    out.push('Run one alone to see why: homeleak -- <command> <file>');
  }
  return out.join('\n');
}

/** The report for programs. */
export function jsonReport(runs) {
  return JSON.stringify({
    version: VERSION,
    summary: { runs: runs.length, leaked: runs.filter(leaked).length, failed: runs.filter(failed).length },
    runs: runs.map(({ command, file, exitCode, signal, error, changes, real, home }) => (
      { command, file: file ?? null, exitCode, signal, error: error ?? null, changes, real, home }
    )),
  }, null, 2);
}

const escapeData = text => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = text => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');
const NAMED = 5;

/** The paths one run touched, without the folders that only hold another listed path. */
function touched(run) {
  const inside = change => run.changes.some(other => other.path.startsWith(`${change.path}/`));
  return [
    ...run.changes.filter(change => change.type !== 'dir' || !inside(change)).map(change => change.path),
    ...run.real.map(change => `~/${change.path}`),
  ];
}

/**
 * One error line per run that wrote, in the form GitHub Actions turns into an
 * annotation. With --each the line is tied to the file, so it shows on that
 * file in the pull request. `workspace` is the root of the repository: GitHub
 * wants paths from there, whatever folder the step runs in.
 */
export function annotations(runs, { each, cwd = process.cwd(), workspace = cwd }) {
  return runs.filter(leaked).map(run => {
    const paths = touched(run);
    const named = paths.slice(0, NAMED).join(', ') + (paths.length > NAMED ? `, and ${paths.length - NAMED} more` : '');
    if (!each) return `::error title=homeleak::${escapeData(`\`${show(run.command)}\` wrote under the home directory: ${named}`)}`;
    const fromRoot = path.relative(workspace, path.resolve(cwd, run.file)).replaceAll('\\', '/');
    const inRepository = fromRoot !== '' && !fromRoot.startsWith('../') && !path.isAbsolute(fromRoot);
    return inRepository
      ? `::error file=${escapeProperty(fromRoot)},line=1,title=homeleak::${escapeData(`This file wrote under the home directory: ${named}`)}`
      : `::error title=homeleak::${escapeData(`${run.file} wrote under the home directory: ${named}`)}`;
  });
}

function isDirectory(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Runs the tool. Returns the exit status. */
export async function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr, github = null, ...overrides } = {}) {
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }));
    if (values.help) { stdout.write(HELP); return 0; }
    if (values.version) { stdout.write(`${VERSION}\n`); return 0; }
    if (!positionals.length) throw new Error('no command given. Put it after --, like: homeleak -- npm test');
    if (values.jobs !== undefined && !(Number.isInteger(Number(values.jobs)) && Number(values.jobs) > 0)) {
      throw new Error(`--jobs takes a whole number above zero, not "${values.jobs}"`);
    }
    if (values['home-in'] !== undefined && !isDirectory(path.resolve(cwd, values['home-in']))) {
      throw new Error(`--home-in takes a directory that exists, not "${values['home-in']}"`);
    }
  } catch (error) {
    stderr.write(`homeleak: ${error.message}\nTry homeleak --help.\n`);
    return 2;
  }

  const options = {
    cwd,
    seed: values.seed,
    homeIn: values['home-in'] === undefined ? undefined : path.resolve(cwd, values['home-in']),
    ignore: values.ignore ?? [],
    defaultIgnore: !values['no-default-ignore'],
    bait: !values['no-bait'],
    realCheck: !values['no-real-check'],
    keepTools: !values['no-keep-tools'],
    java: Boolean(values.java),
    shell: Boolean(values.shell),
    keep: Boolean(values.keep),
    output: values.json ? 'stderr' : 'inherit',
    onChange: values.live ? change => stderr.write(`homeleak: +${change.after.toFixed(1)}s${row(change).slice(1)}\n`) : undefined,
    ...overrides,
  };

  // A line for the shell is one argument, whatever the number of words it was given in.
  const command = values.shell ? [positionals.join(' ')] : positionals;

  if (!values.java && looksLikeJava(values.shell ? command[0].trim().split(/\s+/) : command)) {
    stderr.write('homeleak: Java does not read HOME, so what it writes in your home will not be seen. Pass --java to move its home too.\n');
  }

  let runs;
  if (values.each) {
    const files = findFiles(values.each, cwd);
    if (!files.length) {
      stderr.write(`homeleak: no file matches ${values.each.join(', ')}\n`);
      return 2;
    }
    const jobs = Number(values.jobs ?? Math.max(1, Math.floor(availableParallelism() / 2)));
    const progress = !values.quiet && !values.json && stderr.isTTY;
    let done = 0, found = 0;
    const one = async file => ({ file, ...await check(commandFor(command, file, { shell: values.shell }), { ...options, output: 'capture', onChange: undefined }) });
    runs = await pool(files, jobs, one, run => {
      done++;
      if (leaked(run)) found++;
      if (progress) stderr.write(`\r[${done}/${files.length}] ${found} wrote under home `);
    });
    if (progress) stderr.write('\r\x1b[K');
  } else {
    runs = [await check(command, options)];
  }

  stdout.write(`${values.json ? jsonReport(runs) : textReport(runs, { each: Boolean(values.each) })}\n`);
  if (github && !values.json) {
    for (const line of annotations(runs, { each: Boolean(values.each), cwd, workspace: github.workspace })) stdout.write(`${line}\n`);
  }
  if (runs.some(leaked)) return 1;
  if (runs.some(run => run.error)) return 2;
  return values.each ? 0 : statusOf(runs[0]);
}
