# 11. A real type-checking gate, and the generator bug it found

Status: Accepted
Date: 2026-07-31

## Context

No step in this project's build pipeline had ever actually run `tsc`.
ESLint's TypeScript rules here are the syntax-only variant
(`tseslint.configs.recommended`, not `recommendedTypeChecked`), and
Vite/Vitest both transpile via esbuild, which strips types without
checking them.

## Decision

Added `npm run typecheck` (`tsc -b --noEmit`), wired into `npm run
build` right after the backend build (needs the generated `.d.ts` files
to exist) and before lint/test.

## Finding

Running it for the first time surfaced roughly 80 real errors, from two
independent, previously invisible bugs:

1. **`HostAPI` type mismatch**: this project's own `@types/globals.d.ts`
   and `@jetbrains/youtrack-apps-tools`'s internal (unexported) `HostAPI`
   type independently declare structurally incompatible shapes for the
   same real host object. Fixed with a narrow cast at the call site
   (`Parameters<typeof createApiBase>[0]`) rather than trying to
   reconcile two independently-authored types.
2. **`ExtractRPCFromHandler` always resolving to `never`**: the
   generator's own scaffolded utility type
   (`app/src/backend/types/utility.d.ts`, static since scaffolding,
   never regenerated) fixed its handler-scope type parameter to bare
   `string` instead of inferring it. Every real handler instantiates
   that parameter with a literal scope, and under `strictFunctionTypes`
   a function accepting the narrower literal-scope parameter type isn't
   assignable to one expecting the wider `string` version — so the
   whole conditional type fell through to `never` for every handler in
   the codebase, silently, since the project's first commit. This is a
   bug in the generator's own scaffolded contract, not something this
   project introduced; any app built from the same generator template
   almost certainly has the identical dormant bug. Fixed by rewriting
   the type as small, single-purpose composed extractions rather than
   one large compound conditional pattern — the compound version kept
   losing the `Query`/`Res` inference even once the top-level match
   succeeded, and decomposing it is what actually resolved that
   reliably.

Two smaller gaps closed alongside: `tsconfig.app.json` was missing
`vite/client` in its `types` array (so `import.meta.env` had no type
declaration at all), and two custom Vite plugin objects in
`vite.config.ts` used `this.addWatchFile`/`this.meta` inside
`buildStart()` without being typed as Vite's `Plugin`, so `this` didn't
resolve to Rollup's `PluginContext`.

## Consequences

None of this was ever a runtime bug — the app has always worked
correctly, since nothing ever type-checked it. But the type safety this
architecture is nominally built on (a generated, typed API client) had
silently provided none of its guarantees from `tsc`'s perspective.
`typecheck` now gates every local deploy and every CI run alongside
lint and test.
