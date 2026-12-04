/**
 * Whether a widget may not fit in the memory this machine has free, from
 * what it declares (`resources.memoryMb`, plugin point 26). Kept apart from
 * the editor's state so it can be tested with Node alone.
 */
import type { ResourcesInfo, Status } from './api.ts';

/** How many times what a widget declares the machine should have free before the editor stays quiet. */
export const ROOM = 4;

/** The memory a widget declares it adds while painting, in MB: its own figure, or else its plugin's; null when neither says. */
export function declaredMb(w: { resources?: ResourcesInfo | undefined; plugin?: { resources?: ResourcesInfo | undefined } | undefined }): number | null {
  const mb = w.resources?.memoryMb ?? w.plugin?.resources?.memoryMb;
  return typeof mb === 'number' && mb > 0 ? mb : null;
}

/**
 * The free memory, in MB, when `mb` may not fit in it: less than four times
 * what it declares. Where the machine can't tell what is free (macOS), half
 * of all it has stands for it. Null when it fits, or nothing is known.
 */
export function tightOn(mb: number | null, machine: Status['machine'] | undefined): { freeMb: number } | null {
  if (!mb || !machine || !(machine.totalBytes > 0)) return null;
  const free = machine.availableBytes ?? machine.totalBytes / 2;
  return mb * ROOM * 1048576 > free ? { freeMb: Math.max(0, Math.round(free / 1048576)) } : null;
}
