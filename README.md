# CodeRunBot (gaato bot)

[![CI](https://github.com/gaato/coderunbot/actions/workflows/ci.yml/badge.svg)](https://github.com/gaato/coderunbot/actions/workflows/ci.yml)
[![CodeQL](https://github.com/gaato/coderunbot/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/gaato/coderunbot/actions/workflows/codeql-analysis.yml)
[![Container Images](https://github.com/gaato/coderunbot/actions/workflows/container-images.yml/badge.svg)](https://github.com/gaato/coderunbot/actions/workflows/container-images.yml)
[![GitHub Pages](https://github.com/gaato/coderunbot/actions/workflows/pages.yml/badge.svg)](https://github.com/gaato/coderunbot/actions/workflows/pages.yml)
[![Ask DeepWiki](https://img.shields.io/badge/Ask-DeepWiki-blue)](https://deepwiki.com/gaato/coderunbot)
[![License](https://img.shields.io/github/license/gaato/coderunbot)](LICENSE)

## What is this

### CodeRunBot

It can run codes and render LaTeX.

### gaato bot

This is a bot for internal use that adds other functions to CodeRunBot. Also, this is for Japanese speakers.

## Links

- [Privacy Policy](discord/config/privacy-policy.md)
- [Invite Link](https://discord.com/api/oauth2/authorize?client_id=761428259241328680&permissions=0&scope=bot)
- [Discord Server](https://discord.gg/qRpYRTgvXM)

## Requirements

- Node.js >= 26
- [pnpm](https://pnpm.io/)

## How to run (CodeRunBot)

Set `CODERUNBOT_TOKEN` in the environment file.

### with pnpm

```bash
cd discord
pnpm install
pnpm build
pnpm start
```

### with Podman (or Docker)

```bash
podman build -t coderunbot discord
podman run --rm --env-file coderunbot.env coderunbot
```

Add `-v ./discord/data:/app/data` to persist the opt-out list across runs
when using the default local state backend.

## How to run (gaato bot)

Follow the CodeRunBot build steps and set `GAATO_BOT_TOKEN` in the environment
file. Set `WOLFRAM_APPID` to enable Wolfram|Alpha. For a local run, set up the
arithmetic derivative worker using Python 3.10+ with `venv` on Linux.

```bash
cd discord
python3 -m venv .venv
.venv/bin/python -m pip install --require-hashes --only-binary=:all: -r ad/requirements.txt
GAATO_BOT=1 pnpm start
```

The container image already includes Python and SymPy. With Podman, add
`-e GAATO_BOT=1` to the `podman run` command. Only the gaato bot profile
starts the worker, which communicates over stdin and stdout.

### Arithmetic derivative (素微分)

Use `)ad 210` or `/ad` with the expression `210` to get the prime factorization
and the derivative `247`. The line below the image can be copied into another
command. Examples include `3.141`, `3/2`, `1+i`, `2√3`, `(-8)^(1/3)` and
`(2+sqrt(2))^sqrt(2)`. Use `^` or `**` for powers. Products accept `*`, `×`,
`⋅`, `·` or juxtaposition as in `2(3+4)`. Decimals are exact. Odd roots of
negative real numbers use the real branch for reduced rational exponents.

The derivative satisfies `D(0) = 0`, `D(p) = 1` for primes, and the product
rule. Write `L(x) = D(x)/x` for nonzero `x`. For an algebraic number of degree
`d` with field norm `N(x)`, the bot uses `L(x) = L(N(x))/d`. It also supports
products and quotients of powers through `L(a^r) = r L(a)` for positive
algebraic bases and real algebraic exponents. These rules leave `D(e)`
undetermined.

Inputs and copyable results are limited to 512 characters and 128 syntax
nodes. One calculation runs at a time with a five-second timeout and room
for eight waiting requests. To bound memory use, the worker caps the
absolute numerator and denominator of reduced rational exponents at 4096
and intermediate rational components at 4096 bits.

## For developer

Pull requests are welcome.
Please use [pnpm](https://pnpm.io/) to manage dependencies.
Do not rewrite `pnpm-lock.yaml` by hand.
TypeScript is pinned to the 6.x line because dependency-cruiser 18 does not
support TypeScript 7 yet.

The test suite exercises the real worker. After installing both sets of
dependencies, run the following from `discord/`.

```bash
.venv/bin/python -m unittest discover -s ad
pnpm typecheck
pnpm lint
pnpm test
```

## Environment

For containerized or service-manager based deployment, keep secrets outside the repo and point the process at an environment file.

- Example file: [`coderunbot.env.example`](coderunbot.env.example)

## License

Copyright (C) Gakuto Furuya

This program is free software, licensed under the
[GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).
If you run a modified version of this bot as a network service, the AGPL
requires you to offer its source code to the users interacting with it.
