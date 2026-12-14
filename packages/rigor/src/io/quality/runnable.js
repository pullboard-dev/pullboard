/** Which changed test files Node's own test runner can run, for the rigor quality rules that run tests [C7,#64]. */

/** A JavaScript file, the only kind `node --test` runs. */
const NODE_SCRIPT = /\.[cm]?js$/u;

/** An import or require of another test runner's package: such a file runs under that runner, never under `node --test`. */
const OTHER_RUNNER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"](?:@playwright\/test|playwright\/test|vitest|@jest\/globals|ava|uvu|@japa\/runner|cypress)(?:\/[^'"]*)?['"]/u;

/**
 * The test files `node --test` can run: JavaScript files that load no other test runner's package. Why: a fix whose
 * tests are Playwright, Vitest or Python files was run with `node --test`, failed at the fix itself, and was named a
 * root-cause-control breach it never had (#64). A file left out is not run, so no rule reports on it.
 *
 * @param {string[]} files - Repo-relative test files.
 * @param {(path: string) => string | null} read - The file's text at the commit under test, or null when absent.
 * @returns {string[]}
 */
export function nodeRunnableTests(files, read) {
  return files.filter((path) => NODE_SCRIPT.test(path) && !OTHER_RUNNER.test(read(path) ?? ''));
}
