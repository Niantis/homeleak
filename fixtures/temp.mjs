// Writes in the temp folder only, which is fine.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'homeleak-fixture-'));
writeFileSync(join(dir, 'scratch.txt'), 'x');
rmSync(dir, { recursive: true });
