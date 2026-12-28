#!/usr/bin/env node
import { main } from '../src/cli.js';

// On an interrupt, leave through the normal exit, which stops the command and removes the scratch homes.
for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => process.exit(status));
}

process.exitCode = await main(process.argv.slice(2));
