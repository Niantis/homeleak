// A small glob matcher: `*` stays inside one path segment, `**` crosses
// segments, `?` is one character. Paths use forward slashes.

/** Turns a glob into a RegExp that must match the whole path. */
export function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          source += '(?:.*/)?'; // `**/` also matches no directory at all
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

/**
 * A function that says whether a path matches any of the patterns.
 * A pattern with no slash also matches the path's descendants, so `.npm`
 * covers `.npm/_cacache/index`.
 */
export function matcher(patterns) {
  const tests = patterns.flatMap(pattern => {
    const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
    return [globToRegExp(clean), globToRegExp(`${clean}/**`)];
  });
  return path => tests.some(test => test.test(path));
}
