/** Observes the real cold import graph of one module in a fresh node process, for the kernel cell's own closure tests [C7,#13103]. */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const OBSERVER = `
import { registerHooks } from 'node:module';
const edges = [];
const loaded = new Set();
globalThis.pullboardKernelClosureObservation = { edges, loaded };
registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    edges.push([context.parentURL ?? null, result.url]);
    return result;
  },
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    loaded.add(url);
    return result;
  },
});
`;

/**
 * Load `entry` in a child whose resolve and load hooks run before any inherited preload, and return what it loaded
 * and the file closure reachable from `entry`. `files` is a private fixture folder the caller owns (privateFixtureFiles).
 *
 * @param {string} entry - file: URL of the module to load cold.
 * @param {{ root: string, write: (name: string, text: string) => void }} files
 * @returns {{ loaded: string[], reachable: string[] }}
 */
export function kernelColdClosure(entry, files) {
  files.write('kernel-observe.mjs', OBSERVER);
  const observer = pathToFileURL(join(files.root, 'kernel-observe.mjs')).href;
  const env = { ...process.env, NODE_OPTIONS: `--import=${observer} ${process.env.NODE_OPTIONS ?? ''}` };
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
await import(${JSON.stringify(entry)});
const { edges, loaded } = globalThis.pullboardKernelClosureObservation;
process.stdout.write(JSON.stringify({ edges, loaded: [...loaded] }));
`], { encoding: 'utf8', env });
  if (run.status !== 0 || run.signal !== null) throw new Error(`cold import child failed: ${String(run.stderr).slice(-2000)}`);
  const observed = JSON.parse(run.stdout);
  const reachable = new Set([entry]);
  let size;
  do {
    size = reachable.size;
    for (const [parent, child] of observed.edges) if (reachable.has(parent) && child.startsWith('file:')) reachable.add(child);
  } while (size !== reachable.size);
  return { loaded: observed.loaded, reachable: [...reachable].sort() };
}
