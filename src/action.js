/** Splits a line of options into words: spaces separate, quotes hold a word together. */
export function words(line) {
  const found = [];
  for (const [, double, single, bare] of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) found.push(double ?? single ?? bare);
  return found;
}

/**
 * The homeleak command line for the inputs of the GitHub Action:
 * `run` is the command line to check, `each` holds one pattern per line,
 * `options` is a line of other homeleak options.
 */
export function actionArgs({ run = '', each = '', options = '' } = {}) {
  const line = run.trim();
  if (!line) throw new Error('the "run" input is empty. Give it the command to check, like: npm test');
  if (/[\r\n]/.test(line)) throw new Error('the "run" input takes one command line. Join commands with &&, or call a script.');
  const patterns = each.split(/\r?\n/).map(pattern => pattern.trim()).filter(Boolean);
  return [...patterns.flatMap(pattern => ['--each', pattern]), ...words(options), '--shell', '--', line];
}
