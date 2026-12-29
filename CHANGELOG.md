# Changelog

## 0.5.1 (2026-12-29)

- With `--live`, a file caught while it was still being written was said
  twice, as created and then as modified. It is said once, as created.

## 0.5.0 (2026-12-29)

- `--home-in <dir>` makes the scratch home in a directory of your choice
  instead of the temp folder, for a command that treats a home under the temp
  folder differently. From JavaScript: the `homeIn` option of `check`.

## 0.4.0 (2026-12-29)

- A GitHub Action: `uses: Niantis/homeleak@v0` with the command in `run`, and
  the patterns of the test files in `each` to name the ones that write.
- `--shell` takes the command as one line for the shell (`sh`, or `cmd` on
  Windows), so it can hold `&&`, pipes and redirections. From JavaScript: the
  `shell` option of `check`.

## 0.3.0 (2026-12-29)

- On GitHub Actions, each run that wrote gets an error annotation, so the
  finding shows at the top of the run's page. With `--each` the annotation is
  tied to the test file and shows on that file in the pull request. Nothing
  to turn on: it follows `GITHUB_ACTIONS`. Left out with `--json`.

## 0.2.0 (2026-12-29)

- `--live` says each change as soon as it is seen, between the lines of the
  command's output, so one run of a verbose test suite names the test that
  wrote. From JavaScript: the `onChange` option of `check`.
- `--java` moves the home directory that Java programs see as well. Java does
  not read `HOME`, so without it a Java program wrote in the real home unseen.
  A command that is Java or one of its build tools, going by its name, now
  gets a line saying so. From JavaScript: the `java` option of `check`.

## 0.1.0 (2026-12-29)

First version.

- Runs a command with a scratch home directory and lists what it created,
  changed or deleted there.
- `--each` runs the command once per file and names the files that wrote.
- Bait files, `--seed`, `--ignore`, default ignores for package-manager caches.
- Tool folders (`CARGO_HOME`, `BUN_INSTALL`, ...) stay where they really are.
- A check of a few real files, for commands that don't read `HOME`.
- Text and JSON reports.
