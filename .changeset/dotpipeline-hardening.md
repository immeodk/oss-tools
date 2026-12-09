---
'@immeodk/dotpipeline': minor
---

Security hardening from a full review. Behaviour changes you may notice:

- `-e ""` (for example an unset CI variable) now fails instead of loading the configuration without the environment's release and main-branch gates. Environment names that differ only by case are rejected as ambiguous, and `environmentOverrides` entries must also define `requiresRelease` and `allowFeatureBranchDeployment`.
- `deploy npm-publish` refuses any `.npmrc` with settings between the package and the repository root, and any `publishConfig` key other than `access`, `tag` or `provenance`, unless `--allow-repository-registry` is passed. Dirty releases are no longer published.
- Docker build contexts and Dockerfiles are passed to docker as resolved local paths; URL and `git@host:` contexts are rejected. Paths inside `.git/` are rejected everywhere. The discovered `dotpipeline.yaml` and the `package.json` used by `npm-publish` must stay inside the repository (also through symlinks).
- YAML and `package.json` parse errors report a position instead of quoting the file.
- Values from the configuration are quoted when printed, so they can't inject CI log commands; workflow step and environment names are validated.
- The `--deployment-version` override that workflows pass to child commands must match the version derived from git for every build and deploy (not only releases); workflows now pass on their own release decision to child commands.
- `bicep-docker` appends the version to image references with a registry port (`host:5000/app`) instead of deploying them untagged, and validates image references.
- `deploy docker-local` stops and removes only the container whose name matches exactly (not an ID prefix).
- In verbose mode, the `az deployment group create` command line is shown without its parameters.
- `dotpipeline tag` removes the local tag again if pushing it fails.
- Temporary parameter files are also cleaned up on SIGQUIT (POSIX) and SIGBREAK (Windows); `node dist/index` (without extension) runs the CLI; the development wrapper no longer reports success for a child killed by a signal.
