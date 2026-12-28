import { cpSync, existsSync, lstatSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const NOTE = '# Bait file planted by homeleak. A command under test should never touch it.\n';

/** Files a careless command likes to edit. Planted so an edit or a delete shows up, not only a new file. */
export const BAIT = {
  '.zshrc': NOTE,
  '.bashrc': NOTE,
  '.bash_profile': NOTE,
  '.profile': NOTE,
  // An identity too, so a suite that commits doesn't fail for want of one.
  '.gitconfig': `${NOTE}[user]\n\tname = homeleak\n\temail = homeleak@example.invalid\n`,
};

/**
 * Caches that package managers and language tools fill on their own. They say
 * nothing about the command under test, so they are left out of the report.
 */
export const DEFAULT_IGNORES = [
  '.npm',
  '.cache',
  '.bun/install/cache',
  '.yarn/berry/cache',
  '.pnpm-store',
  '.local/share/pnpm',
  '.local/share/uv',
  '.local/state/pnpm',
  '.node-gyp',
  '.node_repl_history',
  '.cargo/registry',
  '.cargo/git',
  '.rustup',
  '.gradle/caches',
  '.m2/repository',
  '.nuget/packages',
  'go/pkg',
  'Library/Caches',
  'Library/pnpm',
  'AppData/Local/npm-cache',
  'AppData/Local/pnpm',
  'AppData/Local/Yarn/Cache',
  'AppData/Local/Temp',
  'AppData/Local/Microsoft',
];

const cache = { darwin: ['Library', 'Caches'], win32: ['AppData', 'Local'], other: ['.cache'] };
const pnpm = { darwin: ['Library', 'pnpm'], win32: ['AppData', 'Local', 'pnpm'], other: ['.local', 'share', 'pnpm'] };
const at = (platform, table) => table[platform] ?? table.other;

/**
 * Where tools keep themselves, by the environment variable that moves them.
 * With a scratch home they would look in the wrong place and reinstall, or
 * not start at all, so each variable that is unset is pointed back at the
 * real folder, if that folder exists.
 */
export function toolHomes(platform = process.platform) {
  const caches = at(platform, cache);
  const windows = platform === 'win32';
  return [
    // Toolchains and version managers: without these, their commands don't start.
    ['CARGO_HOME', ['.cargo']],
    ['RUSTUP_HOME', ['.rustup']],
    ['BUN_INSTALL', ['.bun']],
    ['NVM_DIR', ['.nvm']],
    ['VOLTA_HOME', ['.volta']],
    ['PYENV_ROOT', ['.pyenv']],
    ['RBENV_ROOT', ['.rbenv']],
    ['ASDF_DATA_DIR', ['.asdf']],
    ['MISE_DATA_DIR', windows ? ['AppData', 'Local', 'mise'] : ['.local', 'share', 'mise']],
    ['PNPM_HOME', at(platform, pnpm)],
    ['GOPATH', ['go']],
    ['GRADLE_USER_HOME', ['.gradle']],
    ['UV_PYTHON_INSTALL_DIR', windows ? ['AppData', 'Roaming', 'uv', 'python'] : ['.local', 'share', 'uv', 'python']],
    ['PLAYWRIGHT_BROWSERS_PATH', [...caches, 'ms-playwright']],
    // Download caches: without these, every run fetches its packages again.
    ['npm_config_cache', windows ? ['AppData', 'Local', 'npm-cache'] : ['.npm']],
    ['DENO_DIR', [...caches, 'deno']],
    ['GOCACHE', [...caches, 'go-build']],
    ['UV_CACHE_DIR', windows ? ['AppData', 'Local', 'uv', 'cache'] : [...caches, 'uv']],
    ['PIP_CACHE_DIR', windows ? ['AppData', 'Local', 'pip', 'Cache'] : [...caches, 'pip']],
    ['COREPACK_HOME', [...caches, 'node', 'corepack']],
  ];
}

/** The variables a program reads to find the home directory, all pointed at `home`. */
export function homeEnv(home, platform = process.platform) {
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const env = { HOME: home };
  if (platform === 'win32') {
    const drive = path.win32.parse(home).root.replace(/[\\/]+$/, '');
    env.USERPROFILE = home;
    env.HOMEDRIVE = drive;
    env.HOMEPATH = home.slice(drive.length) || '\\';
    env.APPDATA = join(home, 'AppData', 'Roaming');
    env.LOCALAPPDATA = join(home, 'AppData', 'Local');
  } else {
    env.XDG_CONFIG_HOME = join(home, '.config');
    env.XDG_DATA_HOME = join(home, '.local', 'share');
    env.XDG_STATE_HOME = join(home, '.local', 'state');
    env.XDG_CACHE_HOME = join(home, '.cache');
  }
  return env;
}

/**
 * Java asks the system who the user is, so HOME alone leaves it in the real
 * home. Every Java program reads JAVA_TOOL_OPTIONS as it starts, and that can
 * set the home directory it is told about. Gradle keeps a background process
 * between builds: one started here would go on believing in a scratch home
 * that is gone, and one started earlier would know nothing of it, so Gradle
 * is told to do without. `current` holds the values these variables have now.
 */
export function javaEnv(home, current = {}) {
  const option = `-Duser.home=${home}`;
  const add = (name, value) => [current[name], value].filter(Boolean).join(' ');
  return {
    JAVA_TOOL_OPTIONS: add('JAVA_TOOL_OPTIONS', /\s/.test(option) ? `"${option}"` : option),
    GRADLE_OPTS: add('GRADLE_OPTS', '-Dorg.gradle.daemon=false'),
  };
}

/**
 * The environment for the command: the caller's, with the home directory
 * swapped for `home` and the tool folders kept where they really are.
 * With `java`, Java programs are told about the scratch home as well.
 */
export function commandEnv(home, { env = process.env, realHome, platform = process.platform, keepTools = true, java = false } = {}) {
  const out = { ...env };
  const set = (name, value) => {
    // Windows reads names without regard to case: drop any other spelling first.
    if (platform === 'win32') {
      for (const key of Object.keys(out)) if (key.toUpperCase() === name.toUpperCase()) delete out[key];
    }
    out[name] = value;
  };
  const has = name => (platform === 'win32'
    ? Object.keys(out).some(key => key.toUpperCase() === name.toUpperCase() && out[key])
    : Boolean(out[name]));
  if (keepTools && realHome) {
    for (const [name, parts] of toolHomes(platform)) {
      const real = path.join(realHome, ...parts);
      if (!has(name) && existsSync(real)) set(name, real);
    }
  }
  for (const [name, value] of Object.entries(homeEnv(home, platform))) set(name, value);
  if (java) {
    const get = name => (platform === 'win32'
      ? out[Object.keys(out).find(key => key.toUpperCase() === name.toUpperCase())]
      : out[name]);
    const current = { JAVA_TOOL_OPTIONS: get('JAVA_TOOL_OPTIONS'), GRADLE_OPTS: get('GRADLE_OPTS') };
    for (const [name, value] of Object.entries(javaEnv(home, current))) set(name, value);
  }
  return out;
}

/**
 * Makes a scratch home: an empty directory with the bait files in it, then
 * whatever `seed` holds copied over the top. Returns its real path, so a
 * symlinked temp folder (/tmp on macOS) doesn't confuse path comparisons.
 */
export function createScratchHome({ bait = true, seed, parent = tmpdir() } = {}) {
  const home = realpathSync(mkdtempSync(path.join(parent, 'homeleak-')));
  if (bait) {
    for (const [name, text] of Object.entries(BAIT)) writeFileSync(path.join(home, name), text);
  }
  if (seed) cpSync(seed, home, { recursive: true });
  return home;
}

/** Real files worth a second look, because a program that ignores HOME goes straight to them. */
export const REAL_FILES = [
  '.zshrc', '.zshenv', '.zprofile', '.bashrc', '.bash_profile', '.profile',
  '.gitconfig', '.config/git/config', '.npmrc', '.ssh/config', '.ssh/known_hosts',
];

/** Size, time and inode of each real file, or null where there is none. */
export function lookAtRealFiles(realHome, files = REAL_FILES) {
  const seen = {};
  for (const file of files) {
    try {
      const stat = lstatSync(path.join(realHome, file));
      seen[file] = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
    } catch {
      seen[file] = null;
    }
  }
  return seen;
}

/** The real files that are not as they were: [{ change, path }]. */
export function realFilesChanged(before, after) {
  return Object.keys(before)
    .filter(file => before[file] !== after[file])
    .map(file => ({
      change: before[file] === null ? 'created' : after[file] === null ? 'deleted' : 'modified',
      path: file,
    }));
}
