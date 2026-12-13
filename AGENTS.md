# Up Nuxt workspace

- Run pnpm 12 from the repository root. Keep a single lockfile and centralize shared versions in the workspace catalog.
- Build Kit before the modules and modules before the umbrella with `pnpm build`.
- Share Nuxt build helpers through Kit. Keep runtime dependencies explicit and scope-specific.
- Preserve standalone package behavior and the defaults of existing presets.
- Follow package-specific instructions, including `packages/features/AGENTS.md`.
- Run the affected tests before committing and `pnpm check` for workspace changes. Include a changeset for release-facing changes.
- See `CONTRIBUTING.md` and `docs/adding-a-module.md` for workflows.
