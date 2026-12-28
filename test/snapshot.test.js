import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { matcher } from '../src/glob.js';
import { compare, snapshot } from '../src/snapshot.js';

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'homeleak-snapshot-'));
  writeFileSync(join(root, '.zshrc'), 'one\n');
  mkdirSync(join(root, 'kept'));
  writeFileSync(join(root, 'kept', 'file.txt'), 'x');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const changesAfter = (act, ignored) => {
  const before = snapshot(root);
  act();
  return compare(before, snapshot(root), ignored);
};

test('nothing done, nothing found', () => {
  assert.deepEqual(changesAfter(() => {}), []);
});

test('a new file, a changed file and a deleted file are told apart', () => {
  const changes = changesAfter(() => {
    writeFileSync(join(root, 'new.txt'), 'x');
    writeFileSync(join(root, '.zshrc'), 'two\n');
    rmSync(join(root, 'kept', 'file.txt'));
  });
  assert.deepEqual(changes, [
    { change: 'modified', path: '.zshrc', type: 'file' },
    { change: 'deleted', path: 'kept/file.txt', type: 'file' },
    { change: 'created', path: 'new.txt', type: 'file' },
  ]);
});

test('a file rewritten with the same content has not changed', () => {
  assert.deepEqual(changesAfter(() => writeFileSync(join(root, '.zshrc'), 'one\n')), []);
});

test('a new directory with files is told through its files', () => {
  const changes = changesAfter(() => {
    mkdirSync(join(root, 'app', 'logs'), { recursive: true });
    writeFileSync(join(root, 'app', 'logs', 'today.log'), 'x');
  });
  assert.deepEqual(changes, [{ change: 'created', path: 'app/logs/today.log', type: 'file' }]);
});

test('a new empty directory is a finding of its own', () => {
  const changes = changesAfter(() => mkdirSync(join(root, 'app', 'empty'), { recursive: true }));
  assert.deepEqual(changes, [{ change: 'created', path: 'app/empty', type: 'dir' }]);
});

test('a directory that holds only ignored paths is not a finding', () => {
  const changes = changesAfter(() => {
    mkdirSync(join(root, '.bun', 'install', 'cache'), { recursive: true });
    writeFileSync(join(root, '.bun', 'install', 'cache', 'pkg.tgz'), 'x');
  }, matcher(['.bun/install/cache']));
  assert.deepEqual(changes, []);
});

test('an ignored path hides changes and deletions too', () => {
  const changes = changesAfter(() => {
    writeFileSync(join(root, '.zshrc'), 'two\n');
    rmSync(join(root, 'kept'), { recursive: true });
  }, matcher(['.zshrc', 'kept']));
  assert.deepEqual(changes, []);
});

test('a deleted directory is listed once', () => {
  const changes = changesAfter(() => rmSync(join(root, 'kept'), { recursive: true }));
  assert.deepEqual(changes, [{ change: 'deleted', path: 'kept', type: 'dir' }]);
});

test('a file that becomes a directory has changed', () => {
  const changes = changesAfter(() => {
    rmSync(join(root, '.zshrc'));
    mkdirSync(join(root, '.zshrc'));
  });
  assert.deepEqual(changes, [{ change: 'modified', path: '.zshrc', type: 'dir' }]);
});

test('a symbolic link is recorded and never followed', { skip: process.platform === 'win32' }, () => {
  const outside = mkdtempSync(join(tmpdir(), 'homeleak-outside-'));
  try {
    writeFileSync(join(outside, 'secret.txt'), 'x');
    const changes = changesAfter(() => symlinkSync(outside, join(root, 'link')));
    assert.deepEqual(changes, [{ change: 'created', path: 'link', type: 'link' }]);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
