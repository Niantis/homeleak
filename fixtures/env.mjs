// env.mjs <NAME>...: prints each variable as NAME=value, one per line.
for (const name of process.argv.slice(2)) console.log(`${name}=${process.env[name] ?? ''}`);
