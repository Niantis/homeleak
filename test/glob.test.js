import assert from 'node:assert/strict';
import { test } from 'node:test';
import { globToRegExp, matcher } from '../src/glob.js';

test('a star stays inside one path segment', () => {
  const glob = globToRegExp('tests/*.test.ts');
  assert.ok(glob.test('tests/a.test.ts'));
  assert.ok(!glob.test('tests/deep/a.test.ts'));
  assert.ok(!glob.test('tests/a.test.tsx'));
});

test('two stars cross segments, and match no directory at all', () => {
  const glob = globToRegExp('tests/**/*.test.ts');
  assert.ok(glob.test('tests/a.test.ts'));
  assert.ok(glob.test('tests/one/two/a.test.ts'));
  assert.ok(!glob.test('src/a.test.ts'));
  assert.ok(globToRegExp('**/*.py').test('test_a.py'));
});

test('a question mark is one character, never a slash', () => {
  const glob = globToRegExp('a?c');
  assert.ok(glob.test('abc'));
  assert.ok(!glob.test('ac'));
  assert.ok(!glob.test('a/c'));
});

test('everything else is taken literally', () => {
  assert.ok(globToRegExp('.npm').test('.npm'));
  assert.ok(!globToRegExp('.npm').test('xnpm'));
  assert.ok(globToRegExp('a+b(c)[d]{e}|f^$').test('a+b(c)[d]{e}|f^$'));
});

test('a pattern covers the path and everything under it, but not its neighbours', () => {
  const ignored = matcher(['.npm', 'Library/Caches/', './.cache']);
  assert.ok(ignored('.npm'));
  assert.ok(ignored('.npm/_cacache/index-v5/aa'));
  assert.ok(!ignored('.npmrc'));
  assert.ok(ignored('Library/Caches/pip/x'));
  assert.ok(!ignored('Library/Preferences/x'));
  assert.ok(ignored('.cache/anything'));
});

test('no pattern, no match', () => {
  assert.ok(!matcher([])('anything'));
});
