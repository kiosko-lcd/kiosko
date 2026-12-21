#!/usr/bin/env node
/**
 * `agent-sessions-hook [--provider claude|gemini|…] [--ask [seconds]]`: reads
 * one hook event from stdin and updates the session's file. Wire it as a
 * command hook in your CLI's settings. It exits 0 whatever happens: a failing
 * hook must never get in the way of the session it observes.
 *
 * `--ask`, on Claude Code's PermissionRequest: also lets a touch panel answer
 * the prompt (see asks.ts). Off unless asked for.
 */
import { ASK_WAIT_MS, askFrom, decisionOutput, settleAsks, waitForAnswer } from './asks.ts';
import { providerFromArgs, runHook } from './hook.ts';

process.on('uncaughtException', () => process.exit(0));

const argv = process.argv.slice(2);
const provider = providerFromArgs(argv);
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
const input = Buffer.concat(chunks).toString('utf8');
try {
  runHook(input, provider);
} catch {
  // Never fail loudly.
}
try {
  // Only Claude Code's way of taking an answer from a hook is known to work.
  if (provider === 'claude') {
    const data = JSON.parse(input);
    settleAsks(provider, data);
    const at = argv.indexOf('--ask');
    if (at >= 0) {
      const seconds = Number(argv[at + 1]);
      const ask = askFrom(provider, data, Date.now(), seconds > 0 ? seconds * 1000 : ASK_WAIT_MS);
      const answer = ask && (await waitForAnswer(ask));
      if (answer) process.stdout.write(decisionOutput(answer));
    }
  }
} catch {
  // No answer from here: the terminal's prompt decides.
}
