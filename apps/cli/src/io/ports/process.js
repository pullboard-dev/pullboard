/** @pullboard-module-loads apps/cli/src/io/hook/work.js */
/**
 * The process capabilities the CLI entry hands to apps/cli/src/io/main.js. The in-process entry and the resident board
 * process run commands with the same capabilities, so both compose them here [C7].
 */

/** Load the native board only when a command asks for it; the CLI process opens boards and reads ports, so it skips the library barrel's workers (gate, landing) [C7]. */
export function loadNativeBoard() {
  return import('../../../../lib/light.js').then(light => light.nativeBoard);
}

/** The queue-wait reporter is composed here so the CLI never imports the gate; the gate loads on the first wait line. */
export function gateWaitReporter(io) {
  let report;
  let ready;
  return (wait) => {
    if (report) return report(wait);
    // Lines queue on one shared load, so they print in the order they arrived.
    ready ??= import('../../../../../packages/gate/heavy.js').then(({ gateWaitReporter: reporter }) => { report = reporter(io); });
    return ready.then(() => report(wait));
  };
}

/** Compose process-only capabilities after a command actually requests them. */
export function loadProcessPorts() {
  return import('node:url').then(({ fileURLToPath }) => ({
    hookWorker: fileURLToPath(new URL('../hook/work.js', import.meta.url)),
  }));
}
