// write.mjs <path under home> [text]: creates a file under the home directory.
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const target = join(homedir(), process.argv[2]);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, process.argv[3] ?? 'written by a fixture\n');
