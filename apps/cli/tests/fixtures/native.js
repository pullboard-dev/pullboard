/** Compose the real native board for in-process CLI tests [C7]. */
import {
  main as cliMain,
  nativeBoardOpeners,
} from '../../index.js';
import { nativeBoardPorts } from '../../../lib/index.js';
import { HOOK_WORKER } from '../../index.js';
import * as nativeBoard from '../../../lib/src/logic/native.js';

/** Run the production CLI with the same explicit native capability as its process entry. */
export function main(argv, streams) {
  return cliMain(argv, { ...streams, nativeBoardPorts: streams?.nativeBoardPorts ?? nativeBoardPorts, hookWorker: HOOK_WORKER, loadNativeBoard: streams?.loadNativeBoard ?? (() => Promise.resolve(nativeBoard)) });
}

/** The board ports the production process entry composes [C7]. */
export function nativeOpeners() {
  return nativeBoardOpeners({ nativeBoard });
}
