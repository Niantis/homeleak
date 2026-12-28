import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from 'node:fs';
import { join } from 'node:path';

/** SHA-1 of a file, read in pieces so a huge file doesn't have to fit in memory. */
function hashFile(path) {
  const hash = createHash('sha1');
  const file = openSync(path, 'r');
  try {
    const piece = Buffer.allocUnsafe(1 << 16);
    for (let read; (read = readSync(file, piece, 0, piece.length, null)) > 0;) {
      hash.update(piece.subarray(0, read));
    }
  } finally {
    closeSync(file);
  }
  return hash.digest('hex');
}

/**
 * What a path looks like: enough to tell whether it changed. A file is known
 * by its content ('deep'), by its size and time ('quick'), or not looked at
 * at all ('none', for paths nobody will report).
 */
function describe(path, how) {
  const stat = lstatSync(path);
  const mode = (stat.mode & 0o7777).toString(8);
  if (stat.isSymbolicLink()) return { type: 'link', mark: readlinkSync(path) };
  if (stat.isDirectory()) return { type: 'dir', mark: mode };
  if (!stat.isFile()) return { type: 'other', mark: mode };
  if (how === 'none') return { type: 'file', mark: '' };
  return { type: 'file', mark: how === 'quick' ? `${mode}:${stat.size}:${stat.mtimeMs}` : `${mode}:${hashFile(path)}` };
}

/**
 * Every path under `root`, as a Map from its forward-slash relative path to
 * { type, mark }. Symbolic links are recorded, never followed. A path that
 * vanishes or can't be read while we look is left out.
 *
 * A path that `skip` accepts is recorded without being read or entered: it
 * will not be reported, and a cache can hold a great many files. With
 * `quick`, files are told apart by size and time, not by reading them.
 */
export function snapshot(root, skip = () => false, { quick = false } = {}) {
  const seen = new Map();
  const walk = relative => {
    let names;
    try {
      names = readdirSync(relative ? join(root, relative) : root);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      const child = relative ? `${relative}/${name}` : name;
      const skipped = skip(child);
      let entry;
      try {
        entry = describe(join(root, child), skipped ? 'none' : quick ? 'quick' : 'deep');
      } catch {
        continue;
      }
      seen.set(child, entry);
      if (entry.type === 'dir' && !skipped) walk(child);
    }
  };
  walk('');
  return seen;
}

/**
 * What changed between two snapshots: [{ change, path, type }], sorted by path.
 * `change` is created, modified or deleted.
 *
 * A new directory is listed only when it is empty: otherwise what is inside
 * speaks for it, and a directory that holds nothing but ignored paths is not
 * a finding. A deleted directory is listed once, without its contents.
 */
export function compare(before, after, ignored = () => false) {
  const holding = new Set();
  for (const path of after.keys()) {
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
      holding.add(path.slice(0, cut));
    }
  }

  const changes = [];
  for (const [path, entry] of after) {
    if (ignored(path)) continue;
    const old = before.get(path);
    if (!old) {
      if (entry.type === 'dir' && holding.has(path)) continue;
      changes.push({ change: 'created', path, type: entry.type });
    } else if (old.type !== entry.type || old.mark !== entry.mark) {
      changes.push({ change: 'modified', path, type: entry.type });
    }
  }
  for (const [path, entry] of before) {
    if (ignored(path) || after.has(path)) continue;
    if (changes.some(c => c.change === 'deleted' && path.startsWith(`${c.path}/`))) continue;
    changes.push({ change: 'deleted', path, type: entry.type });
  }
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
