# homeleak

Find the commands and tests that write in your home directory.

```console
$ npx github:Niantis/homeleak -- npm test
...
homeleak: `npm test` wrote under the home directory:
  created   .myapp/logs/2026-12-29.log
  created   .myapp/settings.json
  modified  .zshrc
```

## Why

A test suite should leave your machine as it found it. Many don't. A test
calls the real installer, a child process misses the variable that pointed it
at a temp folder, and now your settings file is rewritten, a log has grown, or
a line is gone from your `~/.zshrc`. Nothing fails, so nobody notices.

This tool came out of exactly that: a suite of about 2,100 test files in which
13 wrote in the home directory, and one removed a shell alias from the real
`~/.zshrc`. Each fix was a line or two. Finding them was the hard part.

## How it works

`homeleak` runs your command with the home directory swapped for a scratch
one, then lists what changed there:

1. It makes an empty directory and plants a few bait files in it (`.zshrc`,
   `.bashrc`, `.bash_profile`, `.profile`, `.gitconfig`), so that an edit or a
   delete shows up, not only a new file.
2. It points `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and
   `XDG_CACHE_HOME` at it (on Windows: `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`,
   `APPDATA` and `LOCALAPPDATA`).
3. It runs the command, compares the directory before and after, and removes it.

Nothing is installed, patched or traced, so it works with any language and any
test runner. It has no dependencies and needs Node.js 20 or later.

## Use

Run it straight from GitHub (it is not on npm yet):

```sh
npx github:Niantis/homeleak -- npm test
```

or add it to a project:

```sh
npm install --save-dev github:Niantis/homeleak
npx homeleak -- npm test
```

Everything after `--` is your command, exactly as you would type it.

### Which test did it?

`--each` runs the command once per file, each with a fresh home, several at a
time, and names the files that wrote something:

```console
$ homeleak --each 'tests/**/*.test.ts' -- bun test ./{}
homeleak: 2 of 69 runs wrote under the home directory.

tests/history/store.test.ts
  created   .myapp/settings.json

tests/gateway/routes.test.ts
  created   .myapp/gateway/keys/
  created   .myapp/gateway/state/
```

The file replaces `{}` in the command, or goes at the end when there is no `{}`:

```sh
homeleak --each 'test/**/*.test.js' -- node --test
homeleak --each 'tests/**/test_*.py' -- python -m pytest -q
homeleak --each 'spec/**/*_spec.rb' -- bundle exec rspec
```

In a pattern, `*` stays inside one folder, `**` crosses folders and `?` is one
character. Quote the pattern so your shell leaves it alone. `node_modules` and
`.git` are never searched.

### Which test, without running each file alone?

`--each` starts the command once per file, which is slow for a large suite.
`--live` runs it once and says each change the moment it is seen, between the
lines of the command's own output. With a test runner that prints one line per
test, the test that wrote is just above:

```console
$ homeleak --live -- pytest -v
...
tests/test_prs.py::test_detail_only_fetches_the_requested_diff PASSED
homeleak: +352.4s created   .local/state/gh/device-id
tests/test_prs.py::test_detail_for_a_wrong_base PASSED
```

The home is looked at twenty times a second, so where tests take a few
milliseconds each the line comes some tests late. It still narrows the search
to the tests printed just before it; `--each` on those files settles it.

### Java, Gradle, Kotlin

Java asks the system who the user is and never reads `HOME`, so a Java
program writes in your real home and nothing is seen. `--java` tells every
Java program the command starts that the scratch home is its home:

```console
$ homeleak --java -- ./gradlew test
Picked up JAVA_TOOL_OPTIONS: -Duser.home=/tmp/homeleak-Xltb7s
...
homeleak: `./gradlew test` wrote under the home directory:
  created   .myapp/settings.properties
```

It does that through `JAVA_TOOL_OPTIONS`, which is why Java prints the
`Picked up` line each time it starts. Gradle runs without its background
daemon for the length of the command: a daemon started earlier would know
nothing of the scratch home, and one started now would outlive it.

Tried with Java 17 and Gradle 8.8. Not tried with Maven or sbt: they find
`~/.m2` and `~/.ivy2` through the same setting, so expect them to download
their dependencies again, and tell me how it went.

### Does it edit a file I already have?

A test may only misbehave when there is something to break. `--seed` copies a
directory of your own into the scratch home first:

```sh
mkdir -p seed/.config/mytool
echo "alias mytool='old'" > seed/.zshrc
echo '{"theme":"dark"}' > seed/.config/mytool/settings.json
homeleak --seed seed -- npm test
```

### In CI

The exit status is 1 when something was written, so a step is enough:

```yaml
- run: npx github:Niantis/homeleak#v0.3.0 -- npm test
```

On GitHub Actions, each run that wrote also gets an error annotation, so the
finding shows at the top of the run's page and not only in the log. With
`--each` the annotation is tied to the test file, and shows on that file in
the pull request:

```yaml
- run: npx github:Niantis/homeleak#v0.3.0 --each 'test/**/*.test.js' -- node --test
```

```text
Error: test/settings.test.js
homeleak: This file wrote under the home directory: .myapp/settings.json
```

The annotations are left out with `--json`, where standard output holds the
report and nothing else.

### As a GitHub Action

The same check as a step of its own, with nothing to install: the runners of
GitHub come with Node.js.

```yaml
- uses: Niantis/homeleak@v0
  with:
    run: npm test
```

To name the test files that write, give the patterns of the files. The command
then runs once per file, and the file name is added at the end of it (or put
where `{}` is):

```yaml
- uses: Niantis/homeleak@v0
  with:
    run: node --test
    each: |
      test/**/*.test.js
      lib/**/*.spec.js
```

| Input | What it is |
| --- | --- |
| `run` | The command line to check. It runs in `sh`, or in `cmd` on Windows, so it can hold `&&`. One line: for more, call a script. |
| `each` | Patterns of files, one per line. Optional. |
| `options` | Other options of homeleak, as on the command line: `--java --jobs 4`. Optional. |
| `working-directory` | The folder to run in. Default: the root of the repository. |

The step fails when something was written, and the annotations above say where.

## Options

| Option | What it does |
| --- | --- |
| `--each <pattern>` | Run the command once per matching file, each with a fresh home. Repeatable. |
| `--jobs <n>` | With `--each`: how many runs at once. Default: half the CPUs. |
| `--seed <dir>` | Copy this directory into the scratch home first. |
| `--home-in <dir>` | Make the scratch home in this directory, not in the temp folder (see Limits). |
| `--ignore <pattern>` | Leave matching paths out of the report. Repeatable. `--ignore .myapp/cache` covers everything under it. |
| `--no-default-ignore` | Also report package-manager caches (see below). |
| `--no-bait` | Don't plant the bait files. |
| `--no-real-check` | Don't check whether your real shell and git files changed (see below). |
| `--no-keep-tools` | Don't point tools at their real folders (see below). |
| `--java` | Move the home directory that Java programs see as well (see above). |
| `--shell` | The command is one line for the shell (`sh`, or `cmd` on Windows), so it can hold `&&`, pipes and redirections: `homeleak --shell -- 'make build && make test'`. |
| `--live` | Say each change as soon as it is seen, between the lines of the command's output. |
| `--keep` | Keep the scratch home of a run that wrote something, and print where it is. |
| `--json` | Print the report as JSON. The command's own output goes to stderr. |
| `--quiet` | No progress line. |

**Exit status.** 1 when something was written under the home directory. 2 when
`homeleak` could not run the command. Otherwise the command's own status, so a
failing test suite still fails. With `--each` it is 0 when nothing was written,
whatever the commands returned; the ones that failed are listed.

## What it leaves alone

**Caches.** Package managers fill caches in the home directory on their own,
and that says nothing about your tests. These paths are left out of the report
unless you pass `--no-default-ignore`: `.npm`, `.cache`, `.bun/install/cache`,
`.yarn/berry/cache`, `.pnpm-store`, `.cargo/registry`, `.cargo/git`,
`.gradle/caches`, `.m2/repository`, `Library/Caches` and a few more. The full
list is `DEFAULT_IGNORES` in [src/home.js](src/home.js).

**Tools.** With an empty home, `cargo` can't find its toolchain and `npm`
downloads every package again. So for each of these variables that is not set
already, and whose real folder exists, the variable is pointed at the real
folder: `CARGO_HOME`, `RUSTUP_HOME`, `BUN_INSTALL`, `NVM_DIR`, `VOLTA_HOME`,
`PYENV_ROOT`, `RBENV_ROOT`, `ASDF_DATA_DIR`, `MISE_DATA_DIR`, `PNPM_HOME`,
`GOPATH`, `GRADLE_USER_HOME`, `UV_PYTHON_INSTALL_DIR`,
`PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `DENO_DIR`, `GOCACHE`,
`UV_CACHE_DIR`, `PIP_CACHE_DIR` and `COREPACK_HOME`. Pass `--no-keep-tools` for
a home that is empty in every respect.

## Limits

- **A program that doesn't read `HOME` goes to your real home.** Most do read
  it. Code that looks the user up in the password database doesn't, and
  neither does Java: for Java there is `--java`, below. As a safety net,
  `homeleak` looks at a few real files before and after the run (`~/.zshrc`,
  `~/.bashrc`, `~/.profile`, `~/.gitconfig`, `~/.npmrc`, `~/.ssh/config` and
  the like) and says so if one changed. It can't tell you about the rest.
- **Only the home directory is watched.** Writes in the project folder, in
  the temp folder or anywhere else are not reported.
- **With `--each`, runs share the project folder.** If your tests write there,
  use `--jobs 1`.
- **A test that needs your real home will fail.** That is listed, not hidden:
  a command that fails may not have reached the code that writes.
- **The scratch home is in the temp folder.** A few programs treat such a
  home differently: a test helper that wants a folder outside the temp
  folder and looks for one under the home directory, or a tool that refuses
  to keep its settings there. `--home-in <dir>` makes the scratch home in a
  directory of your choice. Pick one outside the project, so that the test
  runner doesn't walk into it.

## From JavaScript

```js
import { check } from 'homeleak';

const run = await check(['npm', 'test'], { output: 'capture' });
run.changes; // [{ change: 'created', path: '.myapp/settings.json', type: 'file' }]
run.exitCode; // 0
```

`check(command, options)` takes the options of the command line in camelCase
(`seed`, `homeIn`, `ignore`, `defaultIgnore`, `bait`, `realCheck`, `keepTools`, `java`, `shell`, `keep`),
plus `cwd`, `env` and `output` (`'inherit'`, `'stderr'` or `'capture'`).

## Found this way

The suite in [Why](#why) is claude-mem's. Its two fixes were found by hand,
with a scratch home and a loop over the test files, before this tool existed.
Run on the same code, `homeleak --each` lists the same files.

- [claude-mem #8347](https://github.com/thedotmack/claude-mem/pull/8347): the
  test suite removed a line from the real `~/.zshrc`.
- [claude-mem #8348](https://github.com/thedotmack/claude-mem/pull/8348): nine
  test files wrote settings and markers in the real `~/.claude-mem`.

Found something with it? Add it here.

## Contributing

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
Good places to start are a tool that breaks with a scratch home, or a cache
that shows up in your report and shouldn't.

## License

[MIT](LICENSE)
