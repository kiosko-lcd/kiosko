/**
 * V8's garbage collector as a function, turned on from inside the process
 * (what `--expose-gc` gives, without `global.gc` for every module to see);
 * undefined where it can't be. For a process whose JavaScript thread is its
 * own: an isolated plugin's, a measurement's.
 */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

export function exposeGc(): (() => void) | undefined {
  try {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as unknown;
    return typeof gc === 'function' ? (gc as () => void) : undefined;
  } catch {
    return undefined;
  }
}
