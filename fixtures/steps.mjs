// Writes one.txt, waits, writes two.txt, waits, deletes .profile, waits: a command that leaks as it goes.
import { rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const pause = Number(process.argv[2] ?? 400);
writeFileSync(join(homedir(), 'one.txt'), '1');
console.log('wrote one');
await wait(pause);
writeFileSync(join(homedir(), 'two.txt'), '2');
console.log('wrote two');
await wait(pause);
rmSync(join(homedir(), '.profile'));
console.log('deleted .profile');
await wait(pause);
