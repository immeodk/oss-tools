---
'@immeodk/git-utils': minor
---

Security hardening:

- Remote and branch names are validated before git runs, so a value starting with `-` (e.g. `--upload-pack=<command>`) can no longer be parsed by git as an option.
- On Windows, `git` is no longer resolved from the current directory before `PATH` (every call passes `NoDefaultCurrentDirectoryInExePath`).
- Credentials embedded in URLs are redacted from verbose output and from rethrown errors (`redactCredentials` is exported).
- `fetchLatestChanges` disables credential prompts and times out after 120 seconds by default (`options.timeoutMs`).
- The Azure DevOps pipeline skip of `checkBranchUpToDate` is now always announced and can be disabled with `skipUpToDateCheckInCi: false`.
- Removed an internal keyword from the package metadata.
