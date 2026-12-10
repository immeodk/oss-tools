---
'@immeodk/dotpipeline': patch
---

Upgrade `glob` from v13 to v15. Every glob 13.x release is deprecated on npm, so installing dotpipeline printed `npm warn deprecated glob@13.0.7`. glob 15 keeps the `globSync` API dotpipeline uses, so behaviour is unchanged.
