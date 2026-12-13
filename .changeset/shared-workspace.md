---
'@up-nuxt/kit': patch
'@up-nuxt/features': patch
'@up-nuxt/services': patch
'@up-nuxt/states': patch
'up-nuxt': patch
---

Build all modules against the shared Kit in one workspace. Kit now exposes a dedicated DevTools entry. States loads it only when its inspector is enabled. Services strengthens runtime isolation and SSR cleanup.
