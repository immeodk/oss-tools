---
'@immeodk/pr-signoff': minor
---

Security hardening. Behaviour changes you may notice:

- **Stricter config validation.** `azureDevOps.organization`, `github.owner` and `github.repo` (including a repo name detected from the `origin` remote) must not start with `.`, so `.` and `..` are rejected. `azureDevOps.project` rejects characters Azure DevOps forbids, `%` and control characters. `azureDevOps.tenantId` must be a GUID or domain name. Every `signoff.commands` entry must be a non-empty string; empty or `null` entries used to be skipped. `pipelineSignoff.pipelineDefinition` must be relative, without `..`, inside the git root and not a symlink. `--id` must be a positive integer, and branch names must be valid git branch names.
- **Non-zero exit when no status was posted.** If the pull request status can't be posted (for example a `403` on a fork PR), `pr-signoff signoff` now fails instead of printing "Commit status created, but PR status failed" and exiting 0.
- **No latest-iteration fallback on Azure DevOps.** The PR status is only attached to the iteration whose source commit is the validated commit; otherwise signoff fails with "Commit X is not part of PR #N — push your branch first".
- **Status bound to the validated commit.** The commit is read before `signoff.commands` run; if `HEAD` moves or a tracked file is modified while they run, nothing is posted. In GitHub Actions `pull_request` runs and Azure DevOps PR builds, a merge commit of the PR head is accepted and the status goes to the PR head; any other checkout is refused.
- **Tokens removed from `signoff.commands`.** `AZURE_DEVOPS_TOKEN`, `GITHUB_TOKEN` and `GH_TOKEN` are no longer in the environment of your commands. If a command needs one (for example `gh` in a signoff command), pass it to that command under a different variable name in your CI configuration.
- **Pipeline template.** The skip condition is an exact `signoff-method-local` label match, `persistCredentials` is removed, the install is pinned to `@immeodk/pr-signoff@^<major>`, the config is located by a known path (or must be unique), and the folder name is validated before it is written into the script. Regenerate with `pr-signoff setup pr-signoff-pipeline --force`.
- **Token output never logged.** `az account show`/`login`/`get-access-token` output is no longer printed in verbose mode, and verbose output, failed-command output, HTTP error bodies and CLI errors are scrubbed of JWTs, Azure DevOps PATs, GitHub tokens and `Authorization` values.
- **Windows executable lookup.** pr-signoff's own `gh`, `az`, `git` and editor calls no longer pick up a same-named executable from the current directory; `signoff.commands` run through `%ComSpec%` by absolute path.
- API URLs percent-encode every path segment and query value; PR titles, authors, labels and status descriptions are stripped of control characters before printing.
