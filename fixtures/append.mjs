// append.mjs <path>: adds a line to a file. A relative path is under the home directory.
import { appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const target = process.argv[2];
appendFileSync(isAbsolute(target) ? target : join(homedir(), target), 'alias added=by-a-fixture\n');
