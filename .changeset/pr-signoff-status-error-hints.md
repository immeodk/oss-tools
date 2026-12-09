---
'@immeodk/pr-signoff': patch
---

When posting a status check fails, the error now includes the HTTP status and the response body (with secrets removed) on both Azure DevOps and GitHub. Before, the commit-status errors only showed `statusText`, which is often empty. On 401/403, signoff adds a hint: "Contribute to pull requests" for the Build Service on Azure DevOps, or `statuses: write` and token scopes on GitHub. The README's Troubleshooting entry for this error now matches the actual output.
