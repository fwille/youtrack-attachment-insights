// Stand-in for `@jetbrains/youtrack-scripting-api/entities`, which only
// exists inside YouTrack's own JVM-hosted script runtime — it isn't an
// installable npm package, so it can't be resolved when backend files are
// imported directly into a Vitest test (see vitest.config.ts's alias).
// Only covers what's actually touched at module-evaluation time by the
// backend files under test: `Issue.onSchedule(...)` is called at the top
// level of src/backend/workflows/refresh-attachment-cache.ts to register
// its rule, so it has to exist and not throw. `Issue`/`IssueAttachment` are
// otherwise only ever used as type annotations elsewhere (erased at
// transpile time), never as real values.
export class Issue {
  static onSchedule(config: unknown): unknown {
    return config;
  }
}

export class IssueAttachment {}
