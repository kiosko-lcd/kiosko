#!/usr/bin/env node
/**
 * `agent-sessions-hook [--provider claude|gemini|…] [--ask [seconds]] [--wait [seconds] [--wait-apps]]`: reads
 * one hook event from stdin and updates the session's file. Wire it as a
 * command hook in your CLI's settings. It exits 0 whatever happens: a failing
 * hook must never get in the way of the session it observes.
 *
 * `--ask`, on Claude Code's PermissionRequest: also lets a touch panel answer
 * the prompt (see asks.ts). `--wait`, on its SessionStart and Stop with
 * `asyncRewake`: takes the user's messages from a panel (see messages.ts), and
 * is the one thing that ends otherwise, with 2. Both off unless asked for.
 */
import { ASK_WAIT_MS, askFrom, decisionOutput, settleAsks, waitForAnswer } from './asks.ts';
import { MESSAGE_WAIT_MS, mayWait, messageOutput, waitForMessage } from './messages.ts';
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
    /** The option's time in ms; null without it. */
    const time = (name: string, normal: number) => {
      const at = argv.indexOf(name);
      const seconds = Number(argv[at + 1]);
      return at < 0 ? null : seconds > 0 ? seconds * 1000 : normal;
    };
    const waitMs = time('--wait', MESSAGE_WAIT_MS);
    if (waitMs && mayWait(undefined, argv.includes('--wait-apps')) && ['SessionStart', 'Stop'].includes(data.hook_event_name)) {
      const message = await waitForMessage(String(data.session_id ?? ''), undefined, waitMs);
      if (message) {
        process.stderr.write(messageOutput(message));
        process.exitCode = 2;
      }
    }
    const askMs = time('--ask', ASK_WAIT_MS);
    // `claude -p` waits for this hook before it denies: a script nobody looks at would stop for minutes.
    if (askMs && process.env.CLAUDE_CODE_ENTRYPOINT !== 'sdk-cli') {
      const ask = askFrom(provider, data, Date.now(), askMs);
      const answer = ask && (await waitForAnswer(ask));
      if (answer) process.stdout.write(decisionOutput(answer));
    }
  }
} catch {
  // No answer from here: the terminal's prompt decides.
}
