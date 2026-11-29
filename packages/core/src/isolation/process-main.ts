/**
 * The default entry point of an isolated plugin's process (see child.ts).
 * Kiosko's published bundle has its own, next to the CLI
 * (packages/server/src/plugin-process.ts).
 */
import { runPluginProcess } from './child.ts';

await runPluginProcess();
