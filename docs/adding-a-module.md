# Adding a module

1. Create `packages/<name>` with a lowercase kebab-case name. Copy the build scripts, exports, repository directory and distribution file list from a similar module. Set the npm name to `@up-nuxt/<name>`.
2. Depend on `@up-nuxt/kit` through `workspace:^`. Declare Nuxt as a peer and select `catalog:` for development. When runtime code imports Vue, expose it as a peer and import it directly. Keep build helpers out of client and Nitro runtime entry points.
3. Export a module from `src/module.ts` with [defineUpNuxtModule](../packages/kit/README.md). Use `@up-nuxt/kit/contracts` for typed metadata and load `@up-nuxt/kit/devtools` only in an enabled inspector. The workspace provides the Module Builder CLI, TypeScript and Vitest.
4. Add the package to `packages/up-nuxt/package.json` with `workspace:*`. Register the public options type, key, package name and any dependencies in [the registry](../packages/up-nuxt/src/modules/index.ts). Preserve existing presets unless the change explicitly alters defaults.
5. Add unit and Nuxt fixture coverage. Test standalone use, explicit selection, disabled modules, option forwarding and duplicate registration. Add a private playground under `playgrounds/` when a separate example helps.
6. Run `pnpm install`, `pnpm check` and `pnpm changeset`. Update the package table and document any runtime requirements.

The workspace globs include new direct children of `packages/` and `playgrounds/`. Declare local dependencies explicitly so recursive builds run in dependency order.
