// Writes where a well-behaved app keeps its settings: XDG_CONFIG_HOME, or APPDATA on Windows.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME;
mkdirSync(join(base, 'fixture-app'), { recursive: true });
writeFileSync(join(base, 'fixture-app', 'config.json'), '{}\n');
