# Changelog

Notable changes to this project. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). For the
reasoning behind specific decisions referenced below, see
[`docs/adr/`](docs/adr/README.md).

## [Unreleased]

### Changed

- React bumped to 19.2.8 (paired with `react-dom` and both `@types/*`
  packages — Dependabot proposed them as two separate PRs, which is why
  neither could land alone). `@jetbrains/ring-ui-built` doesn't declare
  React 19 peer support yet; verified with a real deploy and Playwright
  pass (live mode, cached mode, interactive state) rather than trusting
  npm's peer-override warning.
- Routine devDependency bumps: `ts-to-zod`, `@eslint/compat`,
  `vite-tsconfig-paths`, plus GitHub Actions (`actions/checkout`,
  `actions/setup-node`).
- Dependabot now also tracks the Docker image tag in
  `local-youtrack/docker-compose.yml` (previously only npm and
  GitHub Actions were covered).

### Known blocked (not taken, tracked for later)

- ESLint 10 — `eslint-plugin-jsx-a11y` doesn't support it yet.
- Vite 8 — `@jetbrains/youtrack-apps-tools` only declares peer support
  up to `^6.0.0`.
- TypeScript 7 — `typescript-eslint@8.65.0` only declares peer support
  up to `<6.1.0`.

## [1.0.0] - 2026-07-31

A maturity/API-stability marker — the feature set has been stable and
this pass added real hardening. Not a claim that every open item is
resolved; see [Known limitations](ARCHITECTURE.md#known-limitations).

### Added

- Automated tests (Vitest): pure frontend logic and backend
  categorization/history logic, including cross-checks between the
  duplicated categorization implementations.
- `npm run typecheck` (`tsc -b --noEmit`), gating every build and CI run.
- Dependabot config for the npm tree and GitHub Actions.
- MIT `LICENSE`.
- `global/permissions` endpoint and admin-only gating for bulk delete.

### Changed

- Cached mode (read + refresh) gated behind admin-level permissions,
  enforced server-side ([ADR 5](docs/adr/0005-cached-mode-admin-gating.md)).
- Bulk delete restricted to admin-level users at the UI layer
  ([ADR 6](docs/adr/0006-bulk-delete-admin-gating.md)).
- Documented the scheduled workflow's manual project-attachment
  requirement ([ADR 7](docs/adr/0007-workflow-project-attachment-manual.md)).
- `@jetbrains/youtrack-apps-tools` bumped to `0.1.3` (paired with
  `workflow-types` `2026.2.0`) after re-testing confirmed the previous
  ESM build bug no longer reproduces ([ADR 8](docs/adr/0008-pinned-dependency-versions.md)).
- Design documentation restructured: `DESIGN.md` replaced by
  `ARCHITECTURE.md`, `docs/adr/`, and this changelog.

### Fixed

- Unvalidated `project` filter parameter reaching a `search()` query
  string ([ADR 10](docs/adr/0010-input-validation-and-accepted-risk.md)).
- Unhandled exception on a corrupted cache blob in `stats-cache` GET.
- Two dormant TypeScript bugs found by adding a real type-checking
  gate: an incompatible `HostAPI` type mismatch, and a
  generator-scaffolded utility type that silently resolved every
  API-derived type to `never`
  ([ADR 11](docs/adr/0011-type-checking-gate.md)).
- 6 of 14 npm audit advisories — one CVE, reachable via a genuinely
  dead transitive dependency
  ([ADR 10](docs/adr/0010-input-validation-and-accepted-risk.md)).

### Removed

- Unused generator-scaffold example endpoints, extension properties,
  app settings, and logger exports.

## [0.1.0] - 2026-07-30

### Added

- Initial release: live-mode dashboard (storage by type/uploader,
  searchable attachment table), cached mode with scheduled hourly
  refresh, 90-day growth history, duplicate detection, bulk delete with
  dry-run confirmation.
- CI pipeline (build/lint) and tag-triggered GitHub Release publishing.
