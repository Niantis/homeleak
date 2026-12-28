import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  BAIT, commandEnv, createScratchHome, homeEnv, javaEnv, lookAtRealFiles, realFilesChanged, toolHomes,
} from '../src/home.js';

let made;
beforeEach(() => { made = []; });
afterEach(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'homeleak-home-')); made.push(dir); return dir; };
const scratch = options => { const home = createScratchHome(options); made.push(home); return home; };

test('a scratch home holds the bait files and nothing else', () => {
  const home = scratch();
  assert.deepEqual(readdirSync(home).sort(), Object.keys(BAIT).sort());
  assert.match(readFileSync(join(home, '.gitconfig'), 'utf8'), /email = homeleak@example\.invalid/);
});

test('without bait a scratch home is empty', () => {
  assert.deepEqual(readdirSync(scratch({ bait: false })), []);
});

test('a seed is copied over the bait', () => {
  const seed = temp();
  writeFileSync(join(seed, '.zshrc'), "alias mytool='old'\n");
  mkdirSync(join(seed, '.config', 'mytool'), { recursive: true });
  writeFileSync(join(seed, '.config', 'mytool', 'settings.json'), '{}');
  const home = scratch({ seed });
  assert.equal(readFileSync(join(home, '.zshrc'), 'utf8'), "alias mytool='old'\n");
  assert.ok(existsSync(join(home, '.config', 'mytool', 'settings.json')));
  assert.ok(existsSync(join(home, '.bashrc')));
});

test('on Linux and macOS, HOME and the XDG folders point at the scratch home', () => {
  assert.deepEqual(homeEnv('/scratch/home', 'linux'), {
    HOME: '/scratch/home',
    XDG_CONFIG_HOME: '/scratch/home/.config',
    XDG_DATA_HOME: '/scratch/home/.local/share',
    XDG_STATE_HOME: '/scratch/home/.local/state',
    XDG_CACHE_HOME: '/scratch/home/.cache',
  });
});

test('on Windows, the profile and AppData folders point at the scratch home', () => {
  assert.deepEqual(homeEnv('C:\\Temp\\home', 'win32'), {
    HOME: 'C:\\Temp\\home',
    USERPROFILE: 'C:\\Temp\\home',
    HOMEDRIVE: 'C:',
    HOMEPATH: '\\Temp\\home',
    APPDATA: 'C:\\Temp\\home\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Temp\\home\\AppData\\Local',
  });
});

test('the caller\'s variables are kept, and its home is replaced', () => {
  const env = commandEnv('/scratch/home', { env: { PATH: '/bin', HOME: '/real', XDG_CONFIG_HOME: '/real/elsewhere' }, platform: 'linux' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.HOME, '/scratch/home');
  assert.equal(env.XDG_CONFIG_HOME, '/scratch/home/.config');
});

test('on Windows, a variable is replaced whatever its spelling', () => {
  const env = commandEnv('C:\\Temp\\home', { env: { UserProfile: 'C:\\Users\\me', Path: 'C:\\bin' }, platform: 'win32' });
  assert.equal(env.USERPROFILE, 'C:\\Temp\\home');
  assert.ok(!('UserProfile' in env));
  assert.equal(env.Path, 'C:\\bin');
});

test('a tool keeps its real folder, when it has one and nothing was chosen', () => {
  const realHome = temp();
  mkdirSync(join(realHome, '.cargo'));
  mkdirSync(join(realHome, '.bun'));
  const env = commandEnv('/scratch/home', { env: { BUN_INSTALL: '/chosen/bun' }, realHome, platform: 'linux' });
  assert.equal(env.CARGO_HOME, join(realHome, '.cargo'));
  assert.equal(env.BUN_INSTALL, '/chosen/bun');
  assert.ok(!('RUSTUP_HOME' in env), 'no real ~/.rustup, so nothing is set');
});

test('tools can be left to look in the scratch home', () => {
  const realHome = temp();
  mkdirSync(join(realHome, '.cargo'));
  const env = commandEnv('/scratch/home', { env: {}, realHome, platform: 'linux', keepTools: false });
  assert.ok(!('CARGO_HOME' in env));
});

test('with java, Java programs are told about the scratch home, and Gradle to do without its daemon', () => {
  const env = commandEnv('/scratch/home', { env: {}, platform: 'linux', java: true });
  assert.equal(env.JAVA_TOOL_OPTIONS, '-Duser.home=/scratch/home');
  assert.equal(env.GRADLE_OPTS, '-Dorg.gradle.daemon=false');
});

test('without java, those variables are left as they were', () => {
  const env = commandEnv('/scratch/home', { env: { JAVA_TOOL_OPTIONS: '-Xmx1g' }, platform: 'linux' });
  assert.equal(env.JAVA_TOOL_OPTIONS, '-Xmx1g');
  assert.ok(!('GRADLE_OPTS' in env));
});

test('the Java options the caller had come first, so the scratch home wins over a home set there', () => {
  const env = commandEnv('/scratch/home', {
    env: { JAVA_TOOL_OPTIONS: '-Xmx1g -Duser.home=/elsewhere', GRADLE_OPTS: '-Xmx2g' }, platform: 'linux', java: true,
  });
  assert.equal(env.JAVA_TOOL_OPTIONS, '-Xmx1g -Duser.home=/elsewhere -Duser.home=/scratch/home');
  assert.equal(env.GRADLE_OPTS, '-Xmx2g -Dorg.gradle.daemon=false');
});

test('a scratch home with a space in its path is quoted for Java', () => {
  assert.equal(javaEnv('/tmp/a b/home').JAVA_TOOL_OPTIONS, '"-Duser.home=/tmp/a b/home"');
});

test('on Windows, the Java options are found whatever their spelling', () => {
  const env = commandEnv('C:\\T\\home', { env: { Java_Tool_Options: '-Xmx1g' }, platform: 'win32', java: true });
  assert.equal(env.JAVA_TOOL_OPTIONS, '-Xmx1g -Duser.home=C:\\T\\home');
  assert.ok(!('Java_Tool_Options' in env));
});

test('every tool folder names a variable and a place under home', () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    for (const [name, parts] of toolHomes(platform)) {
      assert.match(name, /^[A-Za-z_]+$/);
      assert.ok(parts.length > 0 && parts.every(part => part && !part.includes('/')));
    }
  }
});

test('a real file that changes, appears or goes is noticed', () => {
  const realHome = temp();
  writeFileSync(join(realHome, '.zshrc'), 'one\n');
  writeFileSync(join(realHome, '.profile'), 'x\n');
  const before = lookAtRealFiles(realHome);
  writeFileSync(join(realHome, '.zshrc'), 'one\ntwo, and longer\n');
  writeFileSync(join(realHome, '.gitconfig'), '[user]\n');
  rmSync(join(realHome, '.profile'));
  assert.deepEqual(realFilesChanged(before, lookAtRealFiles(realHome)).sort((a, b) => a.path.localeCompare(b.path)), [
    { change: 'created', path: '.gitconfig' },
    { change: 'deleted', path: '.profile' },
    { change: 'modified', path: '.zshrc' },
  ]);
});

test('real files left alone raise nothing', () => {
  const realHome = temp();
  writeFileSync(join(realHome, '.zshrc'), 'one\n');
  assert.deepEqual(realFilesChanged(lookAtRealFiles(realHome), lookAtRealFiles(realHome)), []);
});
