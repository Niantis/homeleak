import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

mkdirSync(join(homedir(), '.leaky-app'), { recursive: true });
writeFileSync(join(homedir(), '.leaky-app', 'state.json'), '{}\n');
