---
'@immeodk/pr-signoff': minor
---

`pr-signoff signoff` now fails (exit code 1) when the pull request status check cannot be posted, instead of exiting 0 with the error only visible under `--verbose`. The error shows the HTTP status, the response body and a permission hint for 401/403. Pass `--allow-pr-status-failure` to keep the old lenient behaviour. The result no longer reports `commitStatusCreated: true` when no commit status was created.

In CI, the status is now attached to the commit under review (`System.PullRequest.SourceCommitId` on Azure Pipelines, `pull_request.head.sha` on GitHub Actions) instead of `HEAD`, which is the merge commit in PR builds. On Azure DevOps, signoff fails instead of falling back to the latest PR iteration when no iteration matches that commit.
