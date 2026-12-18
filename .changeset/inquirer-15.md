---
'@immeodk/dotpipeline': patch
'@immeodk/pr-signoff': patch
---

Upgrade `inquirer` from v14 to v15. The minimum Node.js version is raised to match inquirer 15: 22.22.2 or later on Node 22, 24.15.0 or later on Node 24, or Node 26 and later (previously `>=22.13.0`). The prompts behave as before. In the `input` prompt, erasing a prefilled default and pressing Enter now submits an empty value, which pr-signoff's PR-title prompt rejects with "PR title is required".
