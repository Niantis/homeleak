# Contributing

Thanks for looking. This is a small tool and it should stay small: no
dependencies, plain JavaScript, Node.js 20 or later.

## Run it

```sh
git clone https://github.com/Niantis/homeleak
cd homeleak
npm test          # node --test
npm run self      # homeleak on its own tests: they must not write in your home
```

## What helps most

- **A tool that breaks with a scratch home.** If `homeleak -- <your command>`
  fails because a tool can't find itself, and an environment variable moves
  that tool, add it to `toolHomes` in `src/home.js`.
- **A cache that shows up in the report.** If a package manager fills a
  folder under the home directory on its own, add it to `DEFAULT_IGNORES`.
- **A program that ignores `HOME`.** Open an issue saying which one and how
  it finds the home directory.
- **A wrong or missing finding.** Open an issue with the command, your
  system, and what you expected.

## Pull requests

- One change per pull request, with a test that fails without it.
- Say what a person would see go wrong, before saying what the code does.
- The tests must leave the real home directory alone. They take the real home
  as an option (`realHome`) and point it at a temp folder.
- Linux, macOS and Windows all run in CI. If you can only try one, say so.
