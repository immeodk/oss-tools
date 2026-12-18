---
'@immeodk/dotpipeline': patch
'@immeodk/pr-signoff': patch
'@immeodk/git-utils': patch
'@immeodk/schema-tools': patch
---

Update runtime dependencies. This includes `semver` 7.8.6, which fixes a regular expression denial of service (ReDoS) in range parsing ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)), and the new majors `ora` 10 and `boxen` 9, which require Node.js 22 or later (already the minimum for these packages). Also updated: `chalk` 6.0.1, `commander` 15.1, `execa` 10.2, `inquirer` 14.3 and `yaml` 2.9.1.
