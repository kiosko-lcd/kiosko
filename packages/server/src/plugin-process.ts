/**
 * The entry point of an isolated plugin's process in Kiosko (see core's
 * isolation/): next to the CLI in the published bundle. Only the process'
 * own module is loaded, not the whole of Kiosko.
 */
import { runPluginProcess } from '@kiosko/core/plugin-process';

await runPluginProcess();
