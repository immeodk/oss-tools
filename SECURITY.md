# Security Policy

This workspace publishes four packages: `@immeodk/git-utils`,
`@immeodk/schema-tools`, `@immeodk/pr-signoff`, and `@immeodk/dotpipeline`.
This policy covers all of them; each has its own "scope and threat model"
section below since their attack surfaces differ.

## Supported versions

Security fixes are applied to the latest released version of each package.
Please upgrade before reporting an issue.

| Package                 | Supported | Unsupported |
| ----------------------- | --------- | ----------- |
| `@immeodk/git-utils`    | 2.0.x     | < 2.0       |
| `@immeodk/schema-tools` | 2.0.x     | < 2.0       |
| `@immeodk/pr-signoff`   | 2.0.x     | < 2.0       |
| `@immeodk/dotpipeline`  | 2.0.x     | < 2.0       |

The 2.x line is the first public release of each package.

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, report it privately through GitHub: the repository's **Security** tab
→ **Report a vulnerability**. If you can't use GitHub, email
**klm@immeo.dk**. Include:

- Which package is affected.
- A description of the vulnerability and its impact.
- Steps to reproduce (proof-of-concept if possible).
- The affected version and Node.js version (and, for pr-signoff, the platform
  — Azure DevOps or GitHub; for dotpipeline, the subcommand you ran).

You can expect an initial acknowledgement within a few business days. We will
keep you informed as we work on a fix and will credit you in the release notes
unless you prefer to remain anonymous.

When sharing reproduction steps, **redact any real tokens, tenant IDs, private
repository names, or absolute filesystem paths** that could identify your
environment.

## Scope and threat model — `@immeodk/git-utils`

This library is a thin wrapper around the local `git` binary. It makes no
network calls of its own (`fetchLatestChanges` runs `git fetch`), reads no
credentials, and persists no state.

- **`git` is invoked via `execa` with an argv array** — never an interpolated
  shell string. If you find a code path where a caller-controlled value
  reaches a shell, or where `execa`'s `shell` option is enabled, treat it as a
  security issue.
- **Remote and branch names can't become git options.** An argv array stops
  shell injection but not option injection — git itself would parse
  `--upload-pack=<command>` as an option. Remote and branch names are
  validated (no leading `-`, whitespace, control characters or `..`) before
  git runs. A bypass is in scope.
- **`git` is never resolved from the working directory on Windows.** Every
  call passes `NoDefaultCurrentDirectoryInExePath`, so a `git.exe`/`git.cmd`
  committed to the repository being inspected doesn't run.
- **Credentials embedded in URLs are redacted** (best effort) from verbose
  output and from the errors the library rethrows. Verbose mode otherwise
  echoes the git invocation and its output.
- **`git fetch` can't hang on a credential prompt** (`GIT_TERMINAL_PROMPT=0`)
  and times out after 120 seconds by default.
- **Azure DevOps pipelines skip the up-to-date check** by default (pipeline
  checkouts can't contain unpushed commits). The skip is always printed;
  callers can enforce the check with `skipUpToDateCheckInCi: false`. Because
  it is driven by environment variables, whoever controls the environment can
  trigger it — treat it as a convenience, not a security control.
- **Out of scope:** vulnerabilities in `git` or `execa`. Note that git honours
  the inspected repository's own configuration (`.git/config`, e.g.
  `core.fsmonitor`); a normal clone doesn't carry that file, but a copied or
  pre-populated working directory can — that is git's behaviour, not this
  library's.

## Scope and threat model — `@immeodk/schema-tools`

- **Filesystem writes (installer).** The install and uninstall functions write
  or delete a schema file and edit an editor `settings.json` in paths derived
  from `os.homedir()` (global) and `process.cwd()` (project-local). The
  working directory is treated as untrusted: a checked-out repository may
  contain planted files and links. The installer enforces:
  - `schemaFileName` must be a plain file name (no `/`, `\`, `:`, NUL, `.`,
    `..`, or absolute path), and project-local destinations must resolve
    inside `process.cwd()` (checked with `path.relative`).
  - Project-local: if the destination file, or any directory between
    `process.cwd()` and it (such as `.vscode`), is a symbolic link (dangling
    or not), the operation fails without writing or deleting anything.
    Global: the same applies to the destination file itself; symlinked parent
    directories under the home directory are allowed, since the user owns
    them.
  - Every write goes to a new temp file in the destination directory, opened
    with `O_CREAT|O_EXCL`, and is then renamed over the destination. The
    rename replaces a link at the destination rather than writing through it.
  - Settings are parsed as JSONC and only the schema mapping is changed. A
    file that does not parse, or whose top level is not an object, is left
    unchanged and the call returns `success: false`.
  - `bundledSchemaPath` must be a regular file (a symbolic link at that path
    is refused; directories above it may be links, such as npm workspace
    links) and must contain a JSON object.
  - Uninstall deletes the schema file only if it is a regular file whose
    content matches the installed schema: a JSON object with `$schema`, and
    an `$id` (or, if the bundled schema has none, a `title`) equal to the
    bundled schema's. When the bundled schema cannot be read, its `$id` or
    `title` must mention the tool name instead.

  Residual risk: the checks run just before the write, so a process that can
  already modify the working directory concurrently could swap in a link
  between check and rename (a time-of-check/time-of-use race). That attacker
  already has write access to the project, so this is out of scope. If you
  find another way for a caller-controlled value or repository content to
  make the installer write, overwrite, or delete a file outside the intended
  location, treat it as a security issue.

- **Schema generation via `ts-json-schema-generator`.** `generateSchema` reads
  the caller-supplied `typesPath` and `tsconfigPath` and invokes the
  TypeScript compiler over them. The caller controls these inputs; do not
  pass paths derived from untrusted user input. Vulnerabilities in
  `ts-json-schema-generator` or `typescript` themselves should be reported
  upstream.
- **Out of scope:** vulnerabilities in `chalk`, `jsonc-parser`,
  `ts-json-schema-generator`, `typescript`, Node.js, or the editors whose
  settings files this library edits.

## Scope and threat model — `@immeodk/pr-signoff`

This tool reads short-lived access tokens from the environment and from local
CLI auth (`gh auth token` and `az account get-access-token`) to call the Azure
DevOps and GitHub REST APIs.

- **Tokens are never logged.** Output (including verbose mode) is scrubbed of
  credentials. If you find a path where a token can leak into logs, terminal
  output, or error messages, treat it as a security issue.
- **No tokens are persisted.** They are held in memory for the duration of a
  command and used only as `Authorization` headers over HTTPS.
- **Config is treated as untrusted input.** Repository owner/repo and Azure
  organization/project values are validated to reject path-traversal and
  shell metacharacters. Reports of validation bypasses are in scope.
- **External commands use argument arrays**, never interpolated shell
  strings — **except `signoff.commands`, which is the one deliberate
  exception, and needs care from you when you deploy it:**

  `signoff.commands` entries run via `sh -c`/`cmd /c` — real shell
  interpretation, not an argv array — because the feature's entire purpose is
  letting you write ordinary shell syntax (`npm ci && npm test`). Restricting
  its content would break that; this is not a bug to fix.

  The property to be aware of instead: `pr-signoff` loads `pr-signoff.yaml`
  from the checked-out working tree (`process.cwd()`). For a CI job triggered
  by `pull_request`, that working tree reflects **the PR's own branch** —
  including any change the PR itself makes to `pr-signoff.yaml`. A PR that
  rewrites `signoff.commands` gets that content executed with whatever
  permissions/secrets the invoking CI job holds. This is the well-known
  ["Pwn Request"](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/)
  pattern, applied to this tool specifically.

  **If you run `pr-signoff` against pull requests from forks:**
  - Don't grant that CI job more than a read-only token. GitHub already
    forces `GITHUB_TOKEN` to read-only on a `pull_request` trigger when the
    head repo is a fork, regardless of your workflow's `permissions:` block —
    don't override that guarantee with `pull_request_target` (which checks
    out the base ref by default, but can be configured to check out the
    fork's head) or a broader static token unless you've deliberately decided
    the checked-out code is trusted for that run.
  - This repo's own `.github/workflows/dogfood-signoff.yml` follows this:
    it triggers on plain `pull_request`, so the automatic read-only-for-forks
    protection applies, and the job exposes no secret beyond that token.
  - Prefer running `pr-signoff` with a config pinned to the base branch
    (e.g., check it out from `main` explicitly) rather than whatever the PR
    branch itself provides, if your CI job needs write-scoped credentials to
    do its job (e.g., to actually post the status check).

## Scope and threat model — `@immeodk/dotpipeline`

This tool drives local CLIs (`docker`, `az`, `git`, `npm`) to build images,
push them to Azure Container Registry, deploy Bicep templates, and trigger
Azure DevOps pipelines. It authenticates through your existing Azure CLI
session and stores no credentials of its own. `az acr login` stores a
short-lived registry token in Docker's credential helper or, without one, in
`~/.docker/config.json`; on shared CI runners use an ephemeral
`DOCKER_CONFIG` or run `docker logout` afterwards.

The threat model assumes that whoever can change the checked-out branch
controls `dotpipeline.yaml` and every file it points to, and that a
maintainer or CI job then runs dotpipeline with real credentials.

**What dotpipeline protects against** — a finding that breaks one of these is
in scope:

- **No shell interpretation.** External commands use argument arrays, never
  interpolated shell strings. On Windows, `.cmd`/`.bat` shims (`az`, `npm`)
  run through `cmd.exe` using execa's argument escaping.
- **Config values cannot become additional flags.** Registry names, image
  names, tags/versions, container names, ports, platforms, Dockerfile paths
  and build contexts are validated against their expected format. All other
  config values (tenant, subscription, resource group, Bicep paths) are only
  ever passed as the value of a flag. Bicep parameter names are validated as
  identifiers, duplicates are rejected, and inline parameter values may not
  start with `@` (which the Azure CLI would read as a file).
- **No binaries from the working directory.** On Windows, command lookup is
  restricted to `PATH` (`NoDefaultCurrentDirectoryInExePath` is set), so a
  `git.cmd` or `az.cmd` committed to the repository is never executed.
  dotpipeline re-invokes itself through the running Node binary and entry
  script, never by looking up `dotpipeline` on `PATH`.
- **Files stay inside the repository.** App settings files, Bicep templates
  and parameter files, Dockerfiles and Docker build contexts must resolve —
  after following symbolic links — to a location inside the git repository.
  A symlinked `appsettings.json` pointing at, say, the Azure CLI token cache
  is rejected.
- **The Azure DevOps token is never logged or persisted.** It is obtained
  from `az account get-access-token` per command, held in memory, and sent
  only as an `Authorization` header over HTTPS to `dev.azure.com`.
  Organization and project names are validated and URL-encoded, redirects are
  refused, and requests time out after 30 seconds.
- **Deployment parameters and output are not printed.** The output of
  `az deployment group create` is never written to logs, and when it fails the
  error shows only the command and exit code; the Azure CLI's error text is
  shown only with `--verbose`. Parse errors in app settings files report a
  position, never file content.
- **App settings files passed to Bicep are not left on disk.** They are
  written to a private temporary directory (POSIX mode `0700`, files `0600`;
  on Windows the directory inherits your `%TEMP%` permissions) that is removed
  after the deployment — on success, failure, `process.exit`, and
  SIGINT/SIGTERM/SIGHUP. Only a hard kill (SIGKILL) can leave it behind.
- **The target subscription is explicit.** Every subscription-scoped Azure
  call (deployments, deployment listing, ACR) is passed `--subscription`;
  dotpipeline never runs `az account set`. Account-level calls (`az login`,
  `az account show`, `az account get-access-token`) are not
  subscription-scoped. If `providers.azure.subscriptionId` is omitted, the
  CLI's current subscription is used and named in a warning.
- **Environments are matched exactly.** `-e <name>` must name an environment
  defined in the configuration; an unknown name fails instead of falling back
  to the root configuration without that environment's gates.
- **Release and main-branch checks use what is on `origin`.**
  - Where `main` is required, the commit must be on `origin/main` (a local
    branch merely named `main` is not enough). Releases may run from a
    detached HEAD, e.g. a tag-triggered CI checkout.
  - Tag-strategy releases need a `[v]X.Y.Z[-prerelease]` tag that exists on
    `origin` and points at the current commit.
  - Branch-strategy releases must be on exactly `origin/<release branch>`.
  - A dirty tree never ships under a clean release version, and the
    `--deployment-version` override used by workflows must match the version
    derived from git for releases.
- **`deploy npm-publish` publishes where you configured, not where the branch
  says.** A registry or auth token set by the repository (`.npmrc`,
  `publishConfig.registry`) is refused unless `--allow-repository-registry` is
  passed. For releases, `package.json`'s version must match the release.
- **`deploy docker-local` binds to `127.0.0.1` only.**

**What dotpipeline does not protect against** — by design, not bugs:

- **Config is trusted input with real side effects.** `dotpipeline.yaml`
  decides what gets built, pushed and deployed, and to which subscription and
  resource group, using _your_ Azure identity. Dockerfiles run arbitrary build
  steps, and Bicep files can read files inside the repository and environment
  variables (`readEnvironmentVariable()`). The gate settings live in that same
  file (`requiresRelease`, `allowFeatureBranchDeployment`, `releaseStrategy`,
  `releaseBranchPattern`), so they guard against mistakes, not against
  someone who can edit the config.
- **The checks prove where a commit is, not who put it there.** Protect
  `main`, your release branch pattern (e.g. `release/*`) and your tags:
  anyone who can push a matching branch or tag can produce a release. Releases
  that don't require `main` only need the commit on some branch on `origin`.
  The checks trust whatever `origin` points to; if `origin` is a fork, they
  prove nothing about the upstream repository.
- **Don't run dotpipeline on an untrusted checkout** with credentials that can
  deploy to environments you care about.
- **Verbose mode is for debugging.** `--verbose` logs the commands being run,
  the output of most of them (e.g. `docker build`, `az account show` with
  your account and subscription names) and configuration details. Without
  `--verbose`, failing `docker`/`az` commands other than deployments still
  print their error output. Don't enable `--verbose` in CI logs that untrusted
  people can read.
- **`deploy npm-publish`** runs that package's npm lifecycle scripts with your
  npm credentials, as `npm publish` always does.
- **`schema install`/`update`** write to editor settings files in your home
  directory or the current project. Run them only in checkouts you trust.
- **`--deployed-environments` / `--triggered-by`** (set by pipelines) can mark
  an environment as already deployed and skip it; anyone who can set pipeline
  parameters can suppress a deployment this way, though not cause one.
- **Keep secrets out of `appsettings*.json`.** Values are flattened into
  deployment parameters and are visible in the resource group's deployment
  history. Use Key Vault references instead.

**Out of scope:** vulnerabilities in Docker, the Azure CLI, Bicep, npm, or the
Azure services being deployed to. Report those upstream.
