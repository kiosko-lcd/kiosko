# @loksly/agent-sessions

A tiny file protocol for the state of your AI coding sessions (Claude Code,
Gemini CLI, Codex CLI, Qwen Code, Kimi CLI, …), so that anything can show which session needs you: an LCD
panel, a status bar, a tmux segment, a microcontroller on your desk.

- **A hook** (`agent-sessions-hook`) that your CLI calls on every event. It
  writes one JSON file per session, atomically, with no dependencies and no
  network. It never fails loudly: it exits 0 whatever happens.
- **A protocol**: the record format, versioned, with a
  [JSON Schema](schema/session-record.schema.json) for clients in any language.
- **Helpers to read it**: list sessions, order them by urgency, reap dead
  ones, and optionally enrich them with git data.

## The record

`~/.aimonitor/sessions/<session_id>.json` (see *Where files live* below):

```json
{
  "schemaVersion": 1,
  "session_id": "7377b6e2-…",
  "provider": "claude",
  "state": "permission",
  "detail": "Bash: npm publish",
  "project": "my-repo",
  "cwd": "/home/me/my-repo",
  "since": 1791662627994,
  "updated": 1791662627994,
  "event": "Notification"
}
```

`state`, from most to least urgent:

| State | Meaning |
|---|---|
| `permission` | Blocked on a permission prompt. |
| `waiting` | Idle, waiting for your input. |
| `ready` | Finished its turn. |
| `active` | Working. |
| `idle` | Just started or resumed. |

`since` is when it entered that state, so a client can show *how long it has
been waiting*. Optional fields carry signals for richer clients: `files`
touched, `lastFailed`/`failStreak` for shell commands, `testsFailed`, `todos`
added, `talkStreak`/`duck` (turns spent talking without tools), `compactAt`.
Secrets in `detail` (tokens, `Authorization` headers, credentials in URLs) are
redacted before writing.

## Wiring the hook

```sh
npm install -g @loksly/agent-sessions
```

**Claude Code**, in `~/.claude/settings.json` (one entry per event you want):

```json
{
  "hooks": {
    "SessionStart":       [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "UserPromptSubmit":   [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "PreToolUse":         [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "PostToolUse":        [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "Notification":       [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "PermissionRequest":  [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "Stop":               [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "SubagentStop":       [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "PreCompact":         [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }],
    "SessionEnd":         [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook", "timeout": 5 }] }]
  }
}
```

**Gemini CLI**: the same command with `--provider gemini`.

**Codex CLI**, **Qwen Code** and **Kimi CLI**: the same command with
`--provider codex`, `--provider qwen` or `--provider kimi`, on the events each
one has (see their hooks documentation; kiosko-plugin-agents' README has
ready-to-paste snippets). `PermissionRequest` marks the session as waiting for
your permission, with the tool it wants to run; Codex has no Notification
event, so it is the one to hook there.

## Answering a permission prompt from a panel (experimental)

`agent-sessions-hook --ask`, on Claude Code's `PermissionRequest` only, also
leaves the prompt in `asks/` (next to `sessions/`, readable by you alone) and
waits for an answer; Kiosko's **Answer your agents** widget shows it with
Allow and Deny. The other events keep the plain command: they take away the
prompts you answered in the terminal.

```json
"PermissionRequest": [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook --ask", "timeout": 600 }] }]
```

- The prompt is on the terminal at the same time, and the first answer wins.
- No answer, an error, or no panel listening: the terminal decides. It never
  allows by default.
- A command that is too long, or that has a secret hidden in it, can only be
  denied from the panel. Invisible and text-reordering characters are written
  out (`\u{202e}`).
- A Deny may carry words (`said`): what the user wants instead. They reach the
  agent as the user's; an Allow can't have any.
- Questions and plans (`AskUserQuestion`, `ExitPlanMode`) stay in the terminal.
- In `claude -p` it doesn't ask: Claude Code would wait for the answer there.
- `--ask 120` waits 120 seconds instead of 570. Keep it under the hook's `timeout`.

`@loksly/agent-sessions/asks` has the functions for other clients: `listen`,
`readAsks`, `answerAsk`.

## Telling a session something from a panel (experimental)

`agent-sessions-hook --wait`, on Claude Code's `SessionStart` and `Stop` as a
background hook, waits for a message and wakes the session with it, idle or
at work:

```json
"Stop": [{ "hooks": [{ "type": "command", "command": "agent-sessions-hook --wait", "asyncRewake": true, "timeout": 86400 }] }]
```

- `@loksly/agent-sessions/messages` has `canReach`, `sendMessage`, `isPending`
  and `withdrawMessage`. A message is taken once or withdrawn, never both.
- It doesn't wait in `claude -p`, which would not end. `--wait-apps` also waits in
  the desktop app and VS Code.
- `--wait 3600` waits an hour instead of a day.
- `messages/` is next to `sessions/`, for you alone: who can write there can
  give your agents orders.

## Reading it

```ts
import { readSessions, order, reap, claims } from '@loksly/agent-sessions';

const live = reap(readSessions(), Date.now(), { zombieMs: 15 * 60_000, staleMs: 2 * 3600_000 });
for (const s of order(live)) console.log(claims(s) ? '!' : ' ', s.state, s.project, s.detail);
```

With git data (repository root, HEAD, uncommitted files):

```ts
import { createGitEnricher } from '@loksly/agent-sessions/git';
const enrich = createGitEnricher();
const rich = await Promise.all(live.map(enrich)); // adds repo, dirty, dirtyFiles, detached, lastCommit…
```

From any other language, read the JSON files and validate them against
`schema/session-record.schema.json` (also exported as
`@loksly/agent-sessions/schema.json`).

## Where files live

`$AGENT_SESSIONS_DIR`, or `sessions/` inside `$AIMONITOR_DIR`
(default `~/.aimonitor`).

## Adding a CLI

Each CLI sends its own JSON on stdin. `src/providers.ts` turns it into a
canonical event; adding a provider means an adapter there plus its payloads
replayed through the conformance story in `src/hook.test.ts`. The state
machine does not change.

## Contributing

This package lives in the [aimonitor](https://github.com/Loksly/aimonitor)
repository under `packages/agent-sessions`, whose dashboard for Thermalright
LCD panels is its first client. Issues and pull requests are welcome there.
Run `npm test` from the package directory.

## License

MIT
