# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0]

First public release. This package was previously versioned internally on a
private registry; the major version bump marks the public line as a clean
break from that internal 1.x series. It depends on `@immeodk/git-utils` and
`@immeodk/schema-tools` `^2.0.2`. Changes prior to this changelog are not
tracked here.

### Security

Hardened ahead of the public release. Users of the internal 1.x versions should
upgrade:

- The Azure DevOps access token and the output of `az deployment group create`
  (parameters and outputs) are no longer printed — not with `--verbose`, and
  not in the error shown when a deployment fails.
- App settings passed to Bicep as parameter files are written to a private
  temporary directory and removed after the deployment, also on Ctrl+C
  (previously left in the system temp directory).
- App settings files, Bicep templates and parameter files, Dockerfiles and
  build contexts must stay inside the repository, also after following
  symbolic links.
- On Windows, `git`/`az`/`docker`/`npm`/`dotpipeline` are no longer resolved
  from the current directory before `PATH`.
- Azure DevOps organization and project names are validated and URL-encoded,
  `pipelineId` must be numeric, redirects are refused, non-200 responses
  (such as the sign-in page returned for a bad token) are treated as errors,
  and requests time out after 30 seconds. Pipeline parameters are validated,
  and `pipeline azdo` refuses to run from a detached HEAD.
- Registry names, image names, versions, container names, ports, platforms,
  Dockerfile paths and build contexts are validated, so a config value can no
  longer be passed to `docker`/`az` as an additional flag. Bicep parameter
  names must be unique, and inline parameter values may not start with `@`.
- `--verbose` on `pipeline azdo` no longer dumps the resolved configuration.
- App settings JSON errors report a position instead of quoting the file.
- Circular YAML aliases in `dotpipeline.yaml` are rejected with a clear error.
- The CLI no longer silently does nothing when `NODE_ENV=test` or `VITEST` is
  set in the environment.

### Changed

These may require action when upgrading from 1.x:

- **Unknown environments fail:** `-e <name>` must match an environment in
  `dotpipeline.yaml`. Previously a typo fell back to the root configuration
  without that environment's release and main-branch requirements.
- **Subscription handling:** dotpipeline no longer runs `az account set`; it
  passes `--subscription` on every subscription-scoped Azure call and leaves
  your `az` default alone. Without `providers.azure.subscriptionId`, it warns
  and names the subscription it is using.
- **Main-branch requirement:** where `main` is required, the commit must be
  on `origin/main`. Previously a local branch called `main` was enough
  (and on Azure DevOps agents the up-to-date check was skipped).
- **Tag-strategy releases** need the tag pushed to `origin`, pointing at the
  current commit, and may now run from a detached HEAD (tag-triggered CI).
- **Branch-strategy releases** match the remote release branch exactly, and
  `workflow --release` now works with the branch strategy (it previously
  always required `main`).
- **Release tags** must be `[v]X.Y.Z[-prerelease]`; build metadata (`+...`)
  is rejected. If several release tags point at the commit, the highest wins.
  A release built with `--allow-dirty` gets a `-dirty-<timestamp>` suffix
  instead of the clean version. For releases, a `--deployment-version`
  override must match the version derived from git.
- **`dotpipeline tag`** normalizes `v1.0.0`/`=1.0.0` to the tag `v1.0.0`
  (previously `vv1.0.0`), rejects build metadata, requires HEAD to be on
  `origin/main`, and pushes `refs/tags/<tag>` explicitly.
- **`deploy npm-publish`** refuses a registry or auth token set by the
  repository (`.npmrc`, `publishConfig.registry`) unless
  `--allow-repository-registry` is passed, prints the package, version and
  registry it publishes to, and for releases requires `package.json`'s version
  to match the release.
- **`deploy docker-local`** publishes container ports on `127.0.0.1` only.
- **Stricter config values:** `imageNamespace` must be a lowercase Docker
  repository path (local builds may include a registry host such as
  `localhost:5000/app`) and `acrName` must be 5-50 letters or digits. Docker
  and Azure already required this, so it now fails earlier with a clearer
  message.
