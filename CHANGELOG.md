# Changelog

## 0.1.0 (2026-12-29)

First version.

- Runs a command with a scratch home directory and lists what it created,
  changed or deleted there.
- `--each` runs the command once per file and names the files that wrote.
- Bait files, `--seed`, `--ignore`, default ignores for package-manager caches.
- Tool folders (`CARGO_HOME`, `BUN_INSTALL`, ...) stay where they really are.
- A check of a few real files, for commands that don't read `HOME`.
- Text and JSON reports.
