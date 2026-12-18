# Changelog

## 2.1.2

### Patch Changes

- 9a6bab9: Update runtime dependencies. This includes `semver` 7.8.6, which fixes a regular expression denial of service (ReDoS) in range parsing ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)), and the new majors `ora` 10 and `boxen` 9, which require Node.js 22 or later (already the minimum for these packages). Also updated: `chalk` 6.0.1, `commander` 15.1, `execa` 10.2, `inquirer` 14.3 and `yaml` 2.9.1.
- 9cda0f5: Upgrade `inquirer` from v14 to v15. The minimum Node.js version is raised to match inquirer 15: 22.22.2 or later on Node 22, 24.15.0 or later on Node 24, or Node 26 and later (previously `>=22.13.0`). The prompts behave as before. In the `input` prompt, erasing a prefilled default and pressing Enter now submits an empty value, which pr-signoff's PR-title prompt rejects with "PR title is required".
- Updated dependencies [9a6bab9]
  - @immeodk/git-utils@2.1.1
  - @immeodk/schema-tools@2.0.4

## 2.1.1

### Patch Changes

- fae8183: Azure DevOps authentication no longer changes your active Azure CLI subscription. pr-signoff now requests the token with `az account get-access-token --tenant <azureDevOps.tenantId>` directly instead of first comparing the active account's tenant and running `az login --tenant` on a mismatch. It only logs in when that request fails because you aren't signed in to the tenant (or interaction such as MFA is required), and then switches the Azure CLI back to the subscription that was active before. If switching back fails, it prints a warning with the `az account set` command to run.

## 2.1.0

### Minor Changes

- 3d9e433: Security hardening. Behaviour changes you may notice:

  - **Stricter config validation.** `azureDevOps.organization`, `github.owner` and `github.repo` (including a repo name detected from the `origin` remote) must not start with `.`, so `.` and `..` are rejected. `azureDevOps.project` rejects characters Azure DevOps forbids, `%` and control characters. `azureDevOps.tenantId` must be a GUID or domain name. Every `signoff.commands` entry must be a non-empty string; empty or `null` entries used to be skipped. `pipelineSignoff.pipelineDefinition` must be relative, without `..`, inside the git root and not a symlink. `--id` must be a positive integer, and branch names must be valid git branch names.
  - **Non-zero exit when no status was posted.** If the pull request status can't be posted (for example a `403` on a fork PR), `pr-signoff signoff` now fails instead of printing "Commit status created, but PR status failed" and exiting 0.
  - **No latest-iteration fallback on Azure DevOps.** The PR status is only attached to the iteration whose source commit is the validated commit; otherwise signoff fails with "Commit X is not part of PR #N — push your branch first".
  - **Status bound to the validated commit.** The commit is read before `signoff.commands` run; if `HEAD` moves or a tracked file is modified while they run, nothing is posted. In GitHub Actions `pull_request` runs and Azure DevOps PR builds, a merge commit of the PR head is accepted and the status goes to the PR head; any other checkout is refused.
  - **Tokens removed from `signoff.commands`.** `AZURE_DEVOPS_TOKEN`, `GITHUB_TOKEN` and `GH_TOKEN` are no longer in the environment of your commands. If a command needs one (for example `gh` in a signoff command), pass it to that command under a different variable name in your CI configuration.
  - **Pipeline template.** The skip condition is an exact `signoff-method-local` label match, `persistCredentials` is removed, the install is pinned to `@immeodk/pr-signoff@^<major>`, the config is located by a known path (or must be unique), and the folder name is validated before it is written into the script. Regenerate with `pr-signoff setup pr-signoff-pipeline --force`.
  - **Token output never logged.** `az account show`/`login`/`get-access-token` output is no longer printed in verbose mode, and verbose output, failed-command output, HTTP error bodies and CLI errors are scrubbed of JWTs, Azure DevOps PATs, GitHub tokens and `Authorization` values.
  - **Windows executable lookup.** pr-signoff's own `gh`, `az`, `git` and editor calls no longer pick up a same-named executable from the current directory; `signoff.commands` run through `%ComSpec%` by absolute path.
  - API URLs percent-encode every path segment and query value; PR titles, authors, labels and status descriptions are stripped of control characters before printing.

### Patch Changes

- f896297: When posting a status check fails, the error now includes the HTTP status and the response body (with secrets removed) on both Azure DevOps and GitHub. Before, the commit-status errors only showed `statusText`, which is often empty. On 401/403, signoff adds a hint: "Contribute to pull requests" for the Build Service on Azure DevOps, or `statuses: write` and token scopes on GitHub. The README's Troubleshooting entry for this error now matches the actual output.
- Updated dependencies [aebaca9]
- Updated dependencies [c3cecbd]
  - @immeodk/git-utils@2.1.0
  - @immeodk/schema-tools@2.0.3

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.2]

First public release. This package was previously versioned internally on a
private registry; the major version bump marks the public 1.x line as a
clean break, so a `^1.x` range from that internal feed can never resolve to
this public package. Its dependencies on `@immeodk/git-utils` and
`@immeodk/schema-tools` move in lockstep. Changes prior to this changelog
are not tracked here.
