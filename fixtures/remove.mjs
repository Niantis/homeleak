// remove.mjs <path under home>: deletes it.
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

rmSync(join(homedir(), process.argv[2]), { recursive: true });
