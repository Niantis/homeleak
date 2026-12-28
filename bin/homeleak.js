#!/usr/bin/env node
import { main } from '../src/cli.js';

// On an interrupt, leave through the normal exit, which stops the command and removes the scratch homes.
for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => process.exit(status));
}

// On GitHub Actions, the report is followed by lines that the runner turns into annotations.
const github = process.env.GITHUB_ACTIONS === 'true' ? { workspace: process.env.GITHUB_WORKSPACE || undefined } : null;

process.exitCode = await main(process.argv.slice(2), { github });
