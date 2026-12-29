// slow.mjs <path under home> [pause]: creates the file empty, waits, then writes into it.
import { appendFileSync, closeSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const target = join(homedir(), process.argv[2]);
const pause = Number(process.argv[3] ?? 300);
closeSync(openSync(target, 'w'));
await wait(pause);
appendFileSync(target, 'written late\n');
await wait(pause);
