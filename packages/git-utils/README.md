# Git Utils

Common git validation utilities for platform engineering tools.

## Purpose

This module provides reusable git operations and validation functions that work with any git repository. It's designed to be shared across multiple platform engineering tools to ensure consistent git state validation.

## Features

- Basic git state validation (unstaged/uncommitted/untracked changes)
- Remote synchronization checks
- Cross-platform git command execution
- Verbose logging support
- Consistent error messages

## Installation

```bash
npm install @immeodk/git-utils
```

## Usage

```javascript
import {
  validateGitState,
  getCurrentBranch,
  getCurrentCommit,
  executeGitCommand,
} from '@immeodk/git-utils';

// Validate git state with options
await validateGitState({
  allowDirty: false,
  allowOutdated: false,
  verbose: true,
});

// Get current branch
const branch = await getCurrentBranch({ verbose: true });

// Execute custom git commands
const output = await executeGitCommand(['status', '--porcelain'], { verbose: true });
```

## Functions

- `validateBasicGitState(options)` - Check for unstaged/uncommitted/untracked changes
- `validateGitState(options)` - Full validation including remote sync
- `getCurrentBranch(options)` - Get current branch name
- `getCurrentCommit(short, options)` - Get current commit hash
- `checkUntrackedFiles(options)` - Check for untracked files (throws error if found)
- `checkBranchUpToDate(branch, remote, options)` - Verify branch is up-to-date
- `fetchLatestChanges(remote, options)` - `git fetch <remote>` with a timeout (`options.timeoutMs`, default 120 s) and credential prompts disabled
- `executeGitCommand(args, options)` - Execute git commands with error handling
- `assertValidRemoteName(remote)` / `assertValidBranchName(branch)` - Validation used by the functions above
- `redactCredentials(text)` - Replace credentials embedded in URLs with `***`

## Safety

- **Remote and branch names are validated.** Values starting with `-` (which git would parse as options, e.g. `--upload-pack=<command>`), whitespace, control characters and `..` are rejected before git runs.
- **Windows:** `git` is never resolved from the current directory. Every call passes `NoDefaultCurrentDirectoryInExePath`, so a `git.exe`/`git.cmd` in the repository being inspected can't run instead of git. `process.env` is not modified.
- **Credentials in URLs are redacted** (best effort) in verbose output and in the messages of errors the library rethrows. Errors keep their `exitCode`.
- **Azure DevOps pipelines:** `checkBranchUpToDate` (and `validateGitState`) skip the up-to-date check when `SYSTEM_TEAMFOUNDATIONCOLLECTIONURI` or `BUILD_BUILDID` is set, because pipeline checkouts can't contain unpushed commits. The skip is always printed; pass `skipUpToDateCheckInCi: false` to enforce the check anyway.

## Dependencies

- `execa` - Cross-platform command execution
