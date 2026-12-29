#!/usr/bin/env node
// The GitHub Action: turns its inputs into a homeleak command line and runs it.
import { actionArgs } from '../src/action.js';
import { main } from '../src/cli.js';

// On an interrupt, leave through the normal exit, which stops the command and removes the scratch homes.
for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => process.exit(status));
}

let args;
try {
  args = actionArgs({ run: process.env.HOMELEAK_RUN, each: process.env.HOMELEAK_EACH, options: process.env.HOMELEAK_OPTIONS });
} catch (error) {
  console.log(`::error title=homeleak::${error.message}`);
  process.exit(2);
}

process.exitCode = await main(args, { github: { workspace: process.env.GITHUB_WORKSPACE || undefined } });
