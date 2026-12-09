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

- **Token output is not logged, and other output is scrubbed.** The output of
  `gh auth token`, `az account show`, `az login` and
  `az account get-access-token` is never printed, including in verbose mode.
  Verbose log lines, the stdout/stderr of a failed `signoff.commands` entry,
  upstream HTTP error bodies and errors printed by the CLI go through a
  pattern-based scrubber that redacts GitHub tokens (`ghp_`, `gho_`, `ghu_`,
  `ghs_`, `ghr_`, `github_pat_`), JWTs (Azure AD / Azure DevOps access
  tokens), Azure DevOps PATs, a JSON `accessToken` field, and
  `Bearer`/`Authorization` values. Pattern matching can't recognise every
  secret format, and with `--stream-output` your commands write directly to
  the terminal without scrubbing. If you find a path where a pr-signoff token
  reaches logs, terminal output or an error message, treat it as a security
  issue.
- **No tokens are persisted.** They are held in memory for the duration of a
  command and used only as `Authorization` headers over HTTPS.
- **`signoff.commands` don't get pr-signoff's tokens.** They run with a copy
  of the environment without `AZURE_DEVOPS_TOKEN`, `GITHUB_TOKEN` and
  `GH_TOKEN`. Other variables, secrets and files available to the job are
  still visible to them.
- **Config and derived values are validated.** When `pr-signoff.yaml` loads:
  `azureDevOps.organization`, `github.owner` and `github.repo` must be slugs
  (letters, digits, `.`, `_`, `-`, not starting with `.`);
  `azureDevOps.project` must not contain characters Azure DevOps forbids in
  project names, `%` or control characters, or start with `_`, `-` or `.`;
  `azureDevOps.tenantId` must be a GUID or a domain name; every
  `signoff.commands` entry must be a non-empty string; and
  `signoff.pipelineSignoff.pipelineDefinition` must be relative without `..`
  (`setup` also rejects a path that resolves outside the git root or is a
  symlink). A repository name derived from the `origin` remote is held to the
  same slug rule, `--id` must be a positive integer, and branch names must be
  valid git branch names. Every value placed in an API URL is
  percent-encoded as a single path segment or query parameter, and `.`/`..`
  segments are refused. Reports of validation bypasses are in scope.
- **The status is bound to the validated commit.** The commit is read before
  `signoff.commands` run; if `HEAD` moves or a tracked file changes while they
  run, nothing is posted. On Azure DevOps the PR status is only attached to
  the PR iteration whose source commit matches; there is no fallback to the
  latest iteration. In CI, a merge commit of the PR head is accepted and the
  status goes to the PR head; any other checked-out commit is refused. The
  CLI exits non-zero when the PR status could not be posted.
- **git honours the repository's own `.git/config`.** pr-signoff runs `git`
  inside the checked-out repository, and git applies that repository's
  `.git/config` (for example `core.fsmonitor`, `core.sshCommand` or a
  credential helper, which can run programs). A normal checkout can't change
  `.git/config` from PR content, but an earlier CI step, an extracted archive
  or another local process can. Only run pr-signoff in repositories whose
  `.git` directory you trust.
- **External commands use argument arrays**, never interpolated shell
  strings — **except `signoff.commands`, which is the one deliberate
  exception, and needs care from you when you deploy it** (see below). On
  Windows, pr-signoff's own `git`, `gh`, `az` and editor lookups don't search
  the current directory, so a `git.cmd` or `az.cmd` in the checked-out
  repository isn't run in their place; `signoff.commands` run through
  `%ComSpec%` by absolute path and otherwise keep normal `cmd.exe` lookup
  behaviour.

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
  - With that read-only token, `pr-signoff` cannot post a status for a fork's
    pull request, so don't make its status a required check if you accept
    contributions from forks.
  - Don't treat a status posted from a `pull_request` run as a security gate:
    the pull request controls the workflow file, the config and the code that
    produce it. Required code review is what protects the branch; the status
    is a convenience.
  - Pinning the config doesn't make a PR run safe. There is no `--config`
    option: pr-signoff reads the config from the directory it runs in, which
    in a PR job is the PR's version, and swapping in the base branch's copy
    leaves a modified tracked file, which signoff refuses. Even with the
    base branch's commands, `npm test` or `dotnet test` runs the PR's own
    scripts and tests. If the job needs write-scoped credentials to post the
    status, run it only for pull requests whose code you already trust (for
    example same-repository branches from people with write access), and keep
    other credentials out of the job: don't persist checkout credentials
    (`persist-credentials: false` for `actions/checkout`; the generated Azure
    DevOps pipeline already omits `persistCredentials`) and don't expose
    secrets the commands don't need.

  **The Azure DevOps hybrid pipeline label is not an authorization
  boundary.** The generated pipeline skips validation when the PR has the
  exact label `signoff-method-local`, and the PR author can add that label.

  **Known limitations** (unchanged for compatibility; changing them would
  rename status contexts or policies that users rely on):
  - With `scopeToFolder` and no `policyName`, the status context name uses
    only the last folder segment (`apps/web` and `services/web` both become
    `pr-signoff/web`), so two folders can satisfy each other's check.
  - `setup register-pr-signoff-policy` on GitHub replaces any existing
    ruleset with the same name as the context.
  - The GitHub required status check is not bound to a specific integration
    or app, so any actor that can post commit statuses to the repository can
    satisfy it. The Azure DevOps status policy is likewise not restricted to
    a specific author identity.

## Scope and threat model — `@immeodk/dotpipeline`

This tool drives local CLIs (`docker`, `az`, `git`, `npm`) to build images,
push them to Azure Container Registry, deploy Bicep templates, and trigger
Azure DevOps pipelines. It authenticates through your existing Azure CLI
session and stores no credentials of its own. `az acr login` stores a
short-lived registry token in Docker's credential helper or, without one, in
`~/.docker/config.json`; on shared CI runners use an ephemeral
`DOCKER_CONFIG` or run `docker logout` afterwards.

The threat model assumes that whoever can change the checked-out branch
controls `dotpipeline.yaml` and every file in the repository (including
symlinks and `.npmrc` files), and that a maintainer or CI job then runs
dotpipeline with real credentials.

**What dotpipeline protects against** — a finding that breaks one of these is
in scope:

- **No shell interpretation.** External commands use argument arrays, never
  interpolated shell strings. On Windows, `.cmd`/`.bat` shims (`az`, `npm`)
  run through `cmd.exe` using execa's argument escaping.
- **Config values can't become additional flags.** Registry names, image
  names and references, tags/versions, container names, ports, platforms and
  workflow step/environment names are validated against their expected
  format; Dockerfile paths and build contexts are checked for a leading `-`
  and control characters. Other config values (tenant, subscription, resource
  group, Bicep paths) are only ever passed as the value of a flag. Bicep
  parameter names are validated as identifiers, duplicates are rejected, and
  inline parameter values may not start with `@` (which the Azure CLI would
  read as a file).
- **No binaries from the working directory.** On Windows, command lookup is
  restricted to `PATH` (`NoDefaultCurrentDirectoryInExePath` is set), so a
  `git.cmd` or `az.cmd` committed to the repository is never executed.
  dotpipeline re-invokes itself through the running Node binary and entry
  script, never by looking up `dotpipeline` on `PATH`.
- **Paths that dotpipeline reads or hands to tools stay inside the
  repository.** The discovered `dotpipeline.yaml`, app settings files, Bicep
  templates and parameter files, Dockerfiles, Docker build contexts and the
  `package.json` used by `npm-publish` must resolve — after following
  symbolic links — to a location inside the git repository, outside its
  `.git` directory. URLs and `git@host:` references are rejected, and Docker
  receives the resolved local paths, so a remote build context can't be used.
  An explicit `--config` path is the operator's own choice and isn't
  restricted.
- **The Azure DevOps token is never logged or persisted.** It is obtained
  from `az account get-access-token` per command, held in memory, and sent
  only as an `Authorization` header over HTTPS to `dev.azure.com`.
  Organization and project names are validated and URL-encoded, redirects are
  refused, and requests time out after 30 seconds.
- **Deployment parameters and output aren't printed.** The output of
  `az deployment group create` is never written to logs; in verbose mode its
  command line is shown without the parameters, and when it fails the error
  shows only the command and exit code (the Azure CLI's error text is shown
  only with `--verbose`). Parse errors in `dotpipeline.yaml`, app settings
  files and `package.json` report a position, never file content.
- **Config values can't inject CI log commands.** Values from the
  configuration are quoted when printed, so a newline can't start an Azure
  Pipelines `##vso[...]` or GitHub `::` command.
- **App settings files passed to Bicep aren't left on disk.** They are
  written to a private temporary directory (POSIX mode `0700`, files `0600`;
  on Windows the directory inherits your `%TEMP%` permissions) that is removed
  after the deployment — on success, failure, `process.exit`, and termination
  signals (SIGINT, SIGTERM, SIGHUP, and SIGQUIT on POSIX / SIGBREAK on
  Windows). A hard kill (SIGKILL, Windows `TerminateProcess`) or a crash of
  Node itself can leave it behind.
- **The target subscription is explicit.** Every subscription-scoped Azure
  call (deployments, deployment listing, ACR) is passed `--subscription`;
  dotpipeline never runs `az account set`. Account-level calls (`az login`,
  `az account show`, `az account get-access-token`) are not
  subscription-scoped. If `providers.azure.subscriptionId` is omitted, the
  CLI's current subscription is used and named in a warning.
- **Environments are selected explicitly.** `-e <name>` must name an
  environment defined in the configuration (matched case-insensitively; names
  that differ only by case are rejected as ambiguous). An unknown or empty
  name fails instead of falling back to the root configuration without that
  environment's gates, and every environment must define `requiresRelease`
  and `allowFeatureBranchDeployment`.
- **Release and main-branch checks use what is on `origin`.**
  - Where `main` is required, the commit must be reachable from
    `origin/main` (a local branch merely named `main` is not enough).
    Releases may run from a detached HEAD, e.g. a tag-triggered CI checkout.
  - Tag-strategy releases need a `[v]X.Y.Z[-prerelease]` tag that exists on
    `origin` and points at the current commit.
  - Branch-strategy releases need the commit to be reachable from exactly
    `origin/<release branch>`.
  - A dirty tree never ships under a clean version, and the
    `--deployment-version` override that workflows pass to their child
    commands must match the version derived from git.
- **`deploy npm-publish` doesn't let the repository redirect your npm
  credentials.** Any `.npmrc` with settings between the package directory and
  the repository root, and any `publishConfig` key other than `access`, `tag`
  or `provenance`, is refused unless `--allow-repository-registry` is passed.
  For releases, `package.json`'s version must match the release, and dirty
  releases are refused.
- **`deploy docker-local`** binds to `127.0.0.1` only, and stops or removes
  only the container whose name matches exactly.

**What dotpipeline does not protect against** — by design, not bugs:

- **Config is trusted input with real side effects.** `dotpipeline.yaml`
  decides what gets built, pushed and deployed, and to which subscription and
  resource group, using _your_ Azure identity. The gate settings live in that
  same file (`requiresRelease`, `allowFeatureBranchDeployment`,
  `releaseStrategy`, `releaseBranchPattern`), so they guard against mistakes,
  not against someone who can edit the config.
- **Dockerfiles and Bicep files are code.** A Dockerfile runs arbitrary build
  steps and can `COPY` anything in its build context — including `.git/` if
  the context is the repository root and there's no `.dockerignore`. Bicep
  can read files **outside** the repository (`loadTextContent('../..')`),
  environment variables (`readEnvironmentVariable()`), a `.bicepparam` file
  can reference a template anywhere (`using`), and modules can come from
  registries; none of that is confined by dotpipeline. In CI, check out with
  `persist-credentials: false` (GitHub) or without persisting the job token
  (Azure Pipelines) so the token isn't sitting in `.git/config`.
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
  directory or the current project (see the `@immeodk/schema-tools` section).
- **`--deployed-environments` / `--triggered-by`** (set by pipelines) can mark
  an environment as already deployed and skip it; anyone who can set pipeline
  parameters can suppress a deployment this way, though not cause one.
- **Keep secrets out of `appsettings*.json`.** Values are flattened into
  deployment parameters and are visible in the resource group's deployment
  history. Use Key Vault references instead.
- **Time-of-check races.** Paths are checked and then used by another
  process; someone who can modify the working tree _while_ dotpipeline runs
  can swap a file in between. That requires access to the machine, not just
  to the branch.

**Out of scope:** vulnerabilities in Docker, the Azure CLI, Bicep, npm, or the
Azure services being deployed to. Report those upstream.
