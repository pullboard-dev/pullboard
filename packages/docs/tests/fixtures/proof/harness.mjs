/**
 * The harness every proof audit shares. It copies the repo's tracked folders to a fresh temporary
 * folder and works only there, so it never changes a real checkout. It checks that each named test
 * is green on the unchanged copy, since a red that was already there proves nothing. Then it makes
 * each change in turn and runs the test that should judge it.
 */
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  join,
  resolve,
} from 'node:path';
import { runChildTests } from '../../../../gate/tests/fixtures/child-tests.js';

const ROOT = resolve(import.meta.dirname, '..', '..', '..', '..', '..');
const COPIED = ['src', 'bin', 'test', 'apps', 'packages', 'skills', 'docs', '.github', 'package.json', 'DOCTRINE.md', 'README.md'];

/**
 * Run an audit and print one line per change. Sets the exit code to 1 if any change comes out other
 * than expected.
 *
 * @param {[string, string, [string, string, string][], [string, string], 'red' | 'green'][]} mutants
 *   Each one: the row, the change in words, its edits as [file, from, to], the test that judges it as
 *   [file, a unique part of its title], and the outcome expected.
 */
export function audit(mutants) {
  const copy = mkdtempSync(join(tmpdir(), 'pullboard-proof-'));
  try {
    for (const entry of COPIED.filter((name) => existsSync(join(ROOT, name)))) cpSync(join(ROOT, entry), join(copy, entry), { recursive: true });
    /**
     * Run one test by name in the copy, through the shared child-test helper so the runner's own test
     * context never leaks in: whether it passed, and how many tests the name matched. Node omits the
     * tests the pattern filters out, so the cases the child ran are the matches. When none match, the
     * helper refuses the empty run; that is still a pass of the file with no test matched, as before.
     */
    const judge = ([file, name]) => {
      let result;
      try {
        result = runChildTests([file], { cwd: copy, args: ['--disable-warning=ExperimentalWarning', `--test-name-pattern=${name}`], timeout: 300_000 });
      } catch (error) {
        const status = /zero tests .*\(status (-?\d+|null)\)/su.exec(error.message)?.[1];
        if (status === undefined) throw error;
        return { green: status === '0', matched: 0 };
      }
      return { green: result.status === 0, matched: result.tests };
    };
    const targets = [...new Set(mutants.map(([, , , target]) => JSON.stringify(target)))].map((target) => JSON.parse(target));
    const unready = targets.filter((target) => {
      const { green, matched } = judge(target);
      return !green || matched !== 1;
    });
    if (unready.length) throw new Error(`not green on the unchanged copy, or not exactly one test: ${unready.map(([file, name]) => `${file}: ${name}`).join('; ')}`);
    let unexpected = 0;
    for (const [row, change, edits, target, expected] of mutants) {
      const before = new Map(edits.map(([file]) => [file, readFileSync(join(copy, file), 'utf8')]));
      const after = new Map(before);
      for (const [file, from, to] of edits) {
        if (!after.get(file).includes(from)) throw new Error(`${row}: the code to change is gone from ${file}; update this audit`);
        after.set(file, after.get(file).replace(from, to));
      }
      for (const [file, text] of after) writeFileSync(join(copy, file), text);
      const { green } = judge(target);
      for (const [file, text] of before) writeFileSync(join(copy, file), text);
      const outcome = green ? 'green' : 'red';
      if (outcome !== expected) unexpected += 1;
      console.log(`${outcome === expected ? 'ok        ' : 'UNEXPECTED'} ${row} ${outcome.padEnd(5)} ${change}  (${target[1]})`);
    }
    console.log(`${mutants.length} changes, ${unexpected} unexpected; the unchanged copy is green on all ${targets.length} targets`);
    process.exitCode = unexpected ? 1 : 0;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
