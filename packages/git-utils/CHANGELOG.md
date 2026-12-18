# Changelog

## 2.1.1

### Patch Changes

- 9a6bab9: Update runtime dependencies. This includes `semver` 7.8.6, which fixes a regular expression denial of service (ReDoS) in range parsing ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)), and the new majors `ora` 10 and `boxen` 9, which require Node.js 22 or later (already the minimum for these packages). Also updated: `chalk` 6.0.1, `commander` 15.1, `execa` 10.2, `inquirer` 14.3 and `yaml` 2.9.1.

## 2.1.0

### Minor Changes

- aebaca9: Security hardening:

  - Remote and branch names are validated before git runs, so a value starting with `-` (e.g. `--upload-pack=<command>`) can no longer be parsed by git as an option.
  - On Windows, `git` is no longer resolved from the current directory before `PATH` (every call passes `NoDefaultCurrentDirectoryInExePath`).
  - Credentials embedded in URLs are redacted from verbose output and from rethrown errors (`redactCredentials` is exported).
  - `fetchLatestChanges` disables credential prompts and times out after 120 seconds by default (`options.timeoutMs`).
  - The Azure DevOps pipeline skip of `checkBranchUpToDate` is now always announced and can be disabled with `skipUpToDateCheckInCi: false`.
  - Removed an internal keyword from the package metadata.

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.2]

First public release. This package was previously versioned internally on a
private registry; the major version bump marks the public 1.x line as a
clean break, so a `^1.x` range from that internal feed can never resolve to
this public package. Changes prior to this changelog are not tracked here.

- **`engines.node` raised to `>=22`** — `execa` was bumped to v10, which
  requires Node.js 22. Node 18/20 are not supported.
