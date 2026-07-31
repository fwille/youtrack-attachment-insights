// Stand-in for `@jetbrains/youtrack-scripting-api/search` — see
// scripting-api-entities.ts. Never actually called by the functions under
// test (categorize/allCategories/upsertHistory); only exists so the
// module-level `import { search } from '...'` in the real backend files
// resolves at all when those files are imported for testing.
export function search(): never[] {
  return [];
}
