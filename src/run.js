import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { commandEnv, createScratchHome, DEFAULT_IGNORES, lookAtRealFiles, realFilesChanged } from './home.js';
import { matcher } from './glob.js';
import { compare, snapshot } from './snapshot.js';

/** Scratch homes still on disk and commands still running, so an interrupted run can sweep up. */
const homes = new Set();
const running = new Set();

function remove(home) {
  try {
    // Windows refuses to delete a file that a dying process still holds: try a few times.
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // It lives in the temp folder; the system will clear it.
  }
}

process.on('exit', () => {
  for (const child of running) child.kill();
  for (const home of homes) remove(home);
});

/** cmd.exe quoting for one argument. */
const quoteForCmd = arg => (/^[\w./:=@\\-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '""')}"`);

/** Where the command's output goes: straight through, all to our stderr, or into the result. */
const STDIO = {
  inherit: 'inherit',
  stderr: ['inherit', 2, 2],
  capture: ['ignore', 'pipe', 'pipe'],
};

/**
 * Starts the command and waits for it. On Windows the command goes through
 * cmd.exe, because npm, npx and friends are .cmd files there. With `shell`,
 * the command is one line that the shell reads as it is: sh, or cmd on Windows.
 */
function start(command, { cwd, env, output: mode, platform, shell }) {
  return new Promise(resolve => {
    const stdio = STDIO[mode] ?? STDIO.inherit;
    const child = shell ? spawn(command.join(' '), { cwd, env, stdio, shell: true })
      : platform === 'win32' ? spawn(command.map(quoteForCmd).join(' '), { cwd, env, stdio, shell: true })
      : spawn(command[0], command.slice(1), { cwd, env, stdio });
    running.add(child);
    let output = '';
    const keep = chunk => {
      output = (output + chunk).slice(-64_000); // the end is where a failure explains itself
    };
    for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', keep);
    const done = result => {
      running.delete(child);
      resolve({ ...result, output });
    };
    child.on('error', error => done({ exitCode: null, signal: null, error: error.message }));
    child.on('close', (exitCode, signal) => done({ exitCode, signal }));
  });
}

/**
 * Looks at the scratch home every `every` milliseconds while the command
 * runs, and hands each change to `tell` once, with the seconds since the
 * start. New directories are left for the final report: their files speak
 * first. Returns the function that stops it, after one last look.
 */
function watch(home, ignored, tell, every) {
  const began = Date.now(), told = new Set();
  let last = snapshot(home, ignored, { quick: true }), timer;
  const look = () => {
    const at = Date.now(), now = snapshot(home, ignored, { quick: true });
    for (const change of compare(last, now, ignored)) {
      const key = `${change.change} ${change.path}`;
      if (told.has(key) || (change.change === 'created' && change.type === 'dir')) continue;
      // A file caught while it was being written is created, then modified: one line says it.
      if (change.change === 'modified' && told.has(`created ${change.path}`)) continue;
      told.add(key);
      tell({ ...change, after: (at - began) / 1000 });
    }
    last = now;
    return Date.now() - at;
  };
  // A home that takes long to walk is looked at less often, so the watching stays cheap.
  const again = wait => { timer = setTimeout(() => again(Math.max(every, look() * 10)), wait); };
  again(every);
  return () => { clearTimeout(timer); look(); };
}

/**
 * Runs `command` (an array: the program, then its arguments) once with a
 * scratch home, and reports what it left there.
 *
 * `options.output` says where the command's own output goes: 'inherit'
 * (the default), 'stderr', or 'capture' to get its last 64,000 characters
 * back in the result. `options.onChange` is called with each change as soon
 * as it is seen, while the command still runs. `options.homeIn` is the
 * directory the scratch home is made in (the temp folder when left out).
 *
 * Returns { command, exitCode, signal, error, output, changes, real, home }:
 * `changes` is what changed in the scratch home, `real` the real files that
 * changed meanwhile, `home` the scratch home when it was kept.
 */
export async function check(command, options = {}) {
  const {
    cwd = process.cwd(),
    env = process.env,
    realHome = homedir(),
    bait = true,
    seed,
    homeIn,
    ignore = [],
    defaultIgnore = true,
    realCheck = true,
    keepTools = true,
    java = false,
    shell = false,
    keep = false,
    output = 'inherit',
    onChange,
    interval = 50,
    platform = process.platform,
  } = options;

  const home = createScratchHome({ bait, seed, parent: homeIn });
  homes.add(home);
  try {
    const ignored = matcher([...(defaultIgnore ? DEFAULT_IGNORES : []), ...ignore]);
    const before = snapshot(home, ignored);
    const realBefore = realCheck ? lookAtRealFiles(realHome) : null;

    const stopWatching = onChange ? watch(home, ignored, onChange, interval) : () => {};
    let ran;
    try {
      ran = await start(command, {
        cwd,
        env: commandEnv(home, { env, realHome, platform, keepTools, java }),
        output,
        platform,
        shell,
      });
    } finally {
      stopWatching();
    }

    const changes = compare(before, snapshot(home, ignored), ignored);
    const real = realBefore ? realFilesChanged(realBefore, lookAtRealFiles(realHome)) : [];
    const kept = keep && changes.length > 0;
    if (kept) homes.delete(home);
    return { command, ...ran, changes, real, home: kept ? home : null };
  } finally {
    if (homes.delete(home)) remove(home);
  }
}

/** The exit status a shell would give for this run: 128 + the signal's number when a signal ended it. */
export function statusOf(run) {
  if (run.exitCode !== null) return run.exitCode;
  return 128 + (constants.signals[run.signal] ?? 0);
}

/** Runs `task` over `items`, at most `limit` at a time, and keeps the results in order. */
export async function pool(items, limit, task, onDone = () => {}) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
      onDone(results[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
