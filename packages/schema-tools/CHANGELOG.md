# Changelog

## 2.0.4

### Patch Changes

- 9a6bab9: Update runtime dependencies. This includes `semver` 7.8.6, which fixes a regular expression denial of service (ReDoS) in range parsing ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)), and the new majors `ora` 10 and `boxen` 9, which require Node.js 22 or later (already the minimum for these packages). Also updated: `chalk` 6.0.1, `commander` 15.1, `execa` 10.2, `inquirer` 14.3 and `yaml` 2.9.1.

## 2.0.3

### Patch Changes

- c3cecbd: Harden the schema installer against settings loss, symbolic links and path traversal.

  - Editor `settings.json` is edited as JSONC (via `jsonc-parser`): only the `yaml.schemas` entry changes, and comments, trailing commas and formatting are kept. A settings file that cannot be parsed, or whose top level is not an object, is no longer replaced with `{}`: the call returns `success: false` and writes nothing.
  - Project-local install and uninstall refuse a symbolic link (including a dangling one) at the destination file or at any directory between the current directory and it, such as `.vscode`. Global installs refuse a symbolic link at the destination file.
  - Schema files, settings files and `generateAndSaveSchema` output are written atomically (temp file plus rename). `generateAndSaveSchema` now creates missing parent directories.
  - `schemaFileName` must be a plain file name; separators, `:`, `.`/`..` and absolute paths are rejected. `bundledSchemaPath` must be a regular file containing a JSON object.
  - Uninstall now removes the editor mapping that install wrote (it previously looked for a `file://` key that install never writes) and returns `success: false` when the settings cannot be updated.
  - Uninstall deletes the schema file only if it is a regular file that matches the bundled schema's `$id` or `title`.
  - The workspace-relative mapping key uses `path.relative`, so a sibling directory such as `proj-evil` is no longer treated as inside `proj`, and the comparison is case-insensitive on Windows. Global installs always use an absolute key.
  - Global mappings no longer get a doubled `**/**/` glob prefix.
  - JetBrains Rider is explicitly manual setup: its settings-path getters return `"manual setup: not supported for automatic install"` instead of descriptive text posing as a path, and install never writes Rider settings.

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.2]

First public release. This package was previously versioned internally on a
private registry; the major version bump marks the public 1.x line as a
clean break, so a `^1.x` range from that internal feed can never resolve to
this public package. Changes prior to this changelog are not tracked here.

- **`engines.node` raised to `>=22`** — `chalk` was bumped to v6, which
  requires Node.js 22. Node 18/20 are not supported.
