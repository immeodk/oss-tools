# Contributing to oss-tools

Thanks for your interest in improving these tools! This repo is an npm
workspace containing four independently-versioned, independently-published
packages: `@immeodk/git-utils`, `@immeodk/schema-tools`, and the two CLIs
`@immeodk/pr-signoff` and `@immeodk/dotpipeline` (which both depend on the
first two). This document covers the shared setup, checks, and conventions
across all of them. Package-specific notes live in each CLI package's own
`CONTRIBUTING.md` (linking the CLI globally for manual testing, and any
external tooling it needs).

## Prerequisites

- **Node.js 22.22.2+, 24.15.0+ or 26+** (the CLIs' dependency inquirer 15
  requires it; git-utils/schema-tools alone only need >= 22).
- **npm** (this repo uses npm workspaces — not pnpm, yarn, lerna, or
  Turborepo).
- A working **`git`** binary on `PATH` — `git-utils` shells out to it.
- For pr-signoff's end-to-end testing against a real provider: the **GitHub
  CLI** (`gh`) and/or the **Azure CLI** (`az`), authenticated to a repository
  you control.
- For dotpipeline's end-to-end testing: **Docker** and the **Azure CLI**
  (`az`), with access to an Azure subscription and container registry you
  control.

## Setup

Install once, from the **repository root** — this installs all packages and
symlinks the internal dependencies (`pr-signoff`/`dotpipeline` →
`git-utils`/`schema-tools`) automatically via npm workspaces:

```bash
npm install
```

> The root `package.json` pins `"overrides": { "@types/node": "^26.1.2" }`.
> Without it, `@changesets/cli` pulls in an ancient `@types/node@^12.7.1`
> (via `@manypkg/get-packages` → `@manypkg/find-root@1.1.0`) that `npm
install` tolerates but `npm ci` rejects as out of sync. `@types/node` is
> compile-time-only, so forcing one version everywhere is safe — don't
> remove this without verifying `npm ci` (not just `npm install`) still
> passes from a clean `node_modules`.

## Everyday checks

Run from the repository root — these fan out across all packages:

```bash
npm run type-check    # tsc --noEmit, per package
npm run lint          # eslint, workspace-wide
npm run format:check  # prettier --check (use `npm run format` to fix)
npm test              # vitest, per package
npm run build         # tsc -> dist/, per package
```

To scope a command to one package, use npm's `-w` flag, e.g.
`npm test -w @immeodk/git-utils`.

A change is ready for review when type-check, lint, format, tests, and build
all pass. New behaviour must come with tests (see each package's
`src/__tests__`).

## Working across packages (the one real footgun)

`@immeodk/pr-signoff` and `@immeodk/dotpipeline` import `@immeodk/git-utils`
and `@immeodk/schema-tools` from their **compiled `dist/` output**, not their TypeScript source. npm
workspaces symlinks the packages together, but it does not rebuild them for
you. If you edit `packages/git-utils/src/*` or `packages/schema-tools/src/*`
and then run the CLIs' tests without rebuilding, you'll be testing against
stale compiled output.

```bash
npm run build                          # rebuild everything, or:
npm run build -w @immeodk/git-utils    # rebuild just the one you changed
npm test -w @immeodk/pr-signoff -w @immeodk/dotpipeline
```

If a cross-package change doesn't seem to take effect, check
`npm ls @immeodk/git-utils -w @immeodk/pr-signoff` — it should point at the
workspace symlink (`packages/git-utils`), not a registry-resolved copy. It
only falls back to the registry if the workspace package's `version` no
longer satisfies the consumer's declared range.

## Versioning and releases

This repo uses [Changesets](https://github.com/changesets/changesets), not
hand-edited `package.json` versions or `CHANGELOG.md` entries. If your change
affects a published package's behavior — including a docs-only change like a
README edit, since that's what shows on the npm package page — add a
changeset before opening the PR:

```bash
npm run changeset
```

Follow the prompts to pick which package(s) changed and the semver bump
(patch/minor/major — a README-only change with no behavior change is a
`patch`). All packages version independently — they are **not** locked
together. If a changeset bumps `git-utils` or `schema-tools`, Changesets
automatically adds a matching bump to `pr-signoff`'s and `dotpipeline`'s
dependency ranges on merge (see `.changeset/config.json`'s
`updateInternalDependencies`).

Do not hand-edit `CHANGELOG.md` or `version` fields — running
`npm run version-packages` does this from accumulated changesets (see
"Cutting a release" below for when and how that actually runs).

### Cutting a release (maintainers)

Releasing is two merges to `main`, not one — and unlike the standard
Changesets setup, the **second one currently needs a maintainer to run one
command and open one PR by hand.** That's not a missing feature; the
`immeodk` org disables "Actions can create or approve pull requests"
org-wide — a deliberate security control, not an oversight — so
`release.yml` cannot open the version-bump PR itself the way
`changesets/action` normally would. The alternative would be routing around
it with a stored Personal Access Token or GitHub App credential just for
this step; we chose the manual step instead, to avoid reintroducing a
standing credential after already moving publishing itself off one (see
"Publishing itself..." below). Revisit if the manual step becomes a genuine
bottleneck — don't "fix" it by quietly adding a token back without deciding
that trade-off is worth it again.

1. **A PR with a changeset merges** (any contributor can trigger this — see
   "Versioning and releases" above). `release.yml` runs, sees an unreleased
   changeset, logs that a maintainer needs to run the version step, and
   exits cleanly. **Nothing publishes yet, and no PR gets opened
   automatically.**
2. **When ready to release** (this can batch up several merged changesets —
   no need to do this after every single PR), a maintainer runs, from an
   up-to-date `main`:

   ```bash
   git checkout main && git pull
   git checkout -b changeset-release/main
   npm run version-packages   # bumps package.json versions, writes CHANGELOG.md entries, updates the lockfile
   git add -A
   git commit -m "Version Packages"
   git push -u origin changeset-release/main
   gh pr create --title "Version Packages" --base main \
     --body "Release PR — see the CHANGELOG.md diffs for what's included."
   ```

3. **Review and merge that PR** like any other — it's subject to the same
   branch ruleset as everything else (1 approval + code-owner review from
   `oss-maintainers`). Get the other maintainer to approve, or use your
   bypass if you're confident in the diff and reviewing your own release PR
   isn't practical.
4. **That merge re-triggers `release.yml`.** No unreleased changesets remain
   this time, so it publishes every package whose version changed and creates
   a GitHub Release with the changelog notes.

`release.yml` has two jobs so that the job able to publish runs as little
third-party code as possible:

- **`verify`** (read-only token, no publishing rights) installs dependencies,
  builds, runs the tests, generates the config schemas and uploads the build
  output.
- **`publish`** (`environment: NPM`, `id-token: write`, `contents: write`)
  installs with `--ignore-scripts`, downloads that build output and runs
  `changeset publish` with lifecycle scripts disabled, so `prepublishOnly`
  doesn't rebuild there.

Publishing authenticates via npm's **Trusted Publishing (OIDC)**: the
`publish` job's environment must match the environment configured on each
package's Trusted Publisher settings on npmjs.com, and it gets a short-lived
token per run. There is no `NPM_TOKEN` secret involved and no `npm login` step
for anyone to run — only step 2 above is manual, nothing else. All actions are
pinned to commit SHAs; Dependabot updates them.

## Coding style

- **TypeScript, ESM, functional style.** Prefer exported functions over
  classes unless a class provides clear state-management benefits.
- **No `any` in production code.** Catch blocks use `unknown` and narrow
  before reading properties; validate external input (HTTP responses,
  config) at the boundary with zod (pr-signoff) or a type guard.
- **Errors carry a `cause`.** When rethrowing as a new `Error`, attach the
  original via `{ cause }` so the chain is preserved.
- **External commands use argv arrays**, never interpolated shell strings —
  see [SECURITY.md](SECURITY.md).
- Formatting is owned by Prettier and correctness rules by ESLint — run both
  before opening a PR rather than hand-formatting.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit
  messages (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `ci:`).
- Keep the PR description focused on the _why_; the diff shows the _what_.
- Ensure CI is green and the branch is up to date with the target branch
  before requesting review.
- Include a changeset (above) if the change affects a published package.

## Reporting bugs and requesting features

Use the issue templates under `.github/ISSUE_TEMPLATE/`. For security issues,
follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
