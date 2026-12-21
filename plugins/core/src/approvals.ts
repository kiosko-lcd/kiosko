/**
 * `core/approvals`: what your AI agents ask permission for, and Allow and
 * Deny to answer from a touch screen.
 *
 * The hook (`agent-sessions-hook --ask`, packages/agent-sessions/src/asks.ts)
 * leaves each prompt as a file and waits; a tap here writes the answer. The
 * terminal keeps its own prompt, and the first to answer wins.
 *
 * Allow is only there when all of what would run is on the glass: the hook
 * says the text is whole, and it fits the tile at a size that can be read.
 * Otherwise there is Deny, and the terminal. By default Allow takes two taps.
 *
 * The text is laid out on a grid of cells, one or two per character, with no
 * measuring: `render` and `tap` work out the same page from the box alone.
 */
import { watch } from 'node:fs';
import { LISTEN_EVERY_MS, answerAsk, defaultAsksDir, listen, readAsks, stopListening, type Ask, type AskBehavior } from '@loksly/agent-sessions/asks';
import { defineSource, defineWidget, drawEmpty, t, type Box, type Localized } from '@kiosko/sdk';

export const ASKS_SOURCE = 'core/asks';
/** A finger that lands sooner than this after the tile changed was meant for what was there before (or is a double tap). */
export const SETTLE_MS = 500;
const MIN_TEXT = 14;

const L = (en: string, es: string, de: string, hant: string, hans: string): Localized => ({ en, es, de, 'zh-Hant': hant, 'zh-Hans': hans });

export interface AsksData {
  asks: Ask[];
}

export const asksSource = defineSource({
  id: 'asks',
  name: L('Permission prompts', 'Peticiones de permiso', 'Berechtigungsanfragen', '權限請求', '权限请求'),
  description: L(
    'What your AI agents wait for you to allow, left by agent-sessions-hook --ask.',
    'Lo que tus agentes de IA esperan que permitas; lo deja agent-sessions-hook --ask.',
    'Was deine KI-Agenten von dir erlaubt haben möchten, hinterlegt von agent-sessions-hook --ask.',
    'AI 代理等待你允許的操作，由 agent-sessions-hook --ask 寫入。',
    'AI 智能体等待你允许的操作，由 agent-sessions-hook --ask 写入。',
  ),
  watch({ log }, emit: (d: AsksData) => void) {
    const dir = defaultAsksDir();
    let last = '';
    const read = () => {
      const asks = readAsks(dir);
      const key = asks.map((a) => a.id).join();
      if (key === last) return;
      last = key;
      emit({ asks });
    };
    // Its hooks only wait while something says it is here to show them.
    const beat = () => {
      try {
        if (!listen(dir)) log(`${dir} belongs to another user: no prompts from it`);
      } catch (e) {
        log(`${dir}: ${(e as Error).message}`);
      }
    };
    beat();
    emit({ asks: [] });
    read();
    // fs.watch is quick but not to be relied on alone (network folders, a folder made again).
    let watcher: ReturnType<typeof watch> | undefined;
    try {
      watcher = watch(dir, read);
      watcher.on('error', () => watcher?.close());
    } catch {
      /* the timer below reads it */
    }
    const poll = setInterval(read, 1000);
    const beats = setInterval(beat, LISTEN_EVERY_MS);
    return () => {
      watcher?.close();
      clearInterval(poll);
      clearInterval(beats);
      stopListening(dir);
    };
  },
  demo: ({ now }) => ({ asks: demoAsks(now) }),
});

function demoAsks(now: number): Ask[] {
  const ask = (n: number, project: string, text: string, ago: number): Ask => ({
    askVersion: 1,
    id: `00000000-0000-4000-8000-00000000000${n}`,
    session_id: `demo-${n}`,
    provider: 'claude',
    project,
    cwd: `/home/me/${project}`,
    tool: 'Bash',
    text,
    complete: true,
    asked: now - ago,
    expires: now + 500_000,
  });
  return [ask(1, 'web-shop', 'npm test && git push origin feat/checkout', 40_000), ask(2, 'api', 'docker compose up -d db', 8_000)];
}

/** Cells a character takes: Latin, Greek and Cyrillic are one in DejaVu Sans Mono; the rest may come from a wider font, and get two. */
const cells = (ch: string) => (ch.codePointAt(0)! < 0x0530 ? 1 : 2);
const CELL = 0.61;
const LINE = 1.3;

/** `text` cut into rows of `cols` cells, character by character: nothing is dropped, joined or moved. */
export function gridRows(text: string, cols: number): string[] {
  const rows: string[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    let row = '';
    let used = 0;
    // A real line break shows: it is not the same as a line that didn't fit.
    for (const ch of i < lines.length - 1 ? `${line}↵` : line) {
      const c = cells(ch);
      if (used + c > cols) {
        rows.push(row);
        row = '';
        used = 0;
      }
      row += ch;
      used += c;
    }
    rows.push(row);
  });
  return rows;
}

export interface ApprovalLayout {
  head: { y: number; size: number };
  text: { box: Box; size: number; rows: string[] };
  /** The whole text is on the glass. */
  fits: boolean;
  note: { y: number; size: number } | null;
  deny: Box | null;
  allow: Box | null;
}

/** Where everything goes, from the box and the ask alone (the same for `render` and `tap`). */
export function approvalLayout(box: Box, ask: Pick<Ask, 'text' | 'complete'>, touch: boolean): ApprovalLayout {
  const headSize = Math.round(Math.max(14, Math.min(44, box.h * 0.1, box.w * 0.055)));
  const gap = Math.round(headSize * 0.5);
  const btnH = touch ? Math.round(Math.max(44, Math.min(200, box.h * 0.26))) : 0;
  const top = box.y + headSize + gap;
  // Bigger on a phone's many pixels, held as close as a small panel.
  const maxText = Math.round(Math.max(26, Math.min(56, box.w * 0.055)));
  const plan = (note: boolean) => {
    const noteH = note ? headSize + gap : 0;
    const area: Box = { x: box.x, y: top, w: box.w, h: Math.max(0, box.y + box.h - top - (touch ? btnH + gap : 0) - noteH) };
    for (let size = maxText; size >= MIN_TEXT; size--) {
      const rows = gridRows(ask.text, Math.max(2, Math.floor(area.w / (size * CELL))));
      const room = Math.floor(area.h / (size * LINE));
      if (rows.length <= room) return { area, size, rows, fits: true };
      if (size === MIN_TEXT) return { area, size, rows: rows.slice(0, room), fits: false };
    }
    throw new Error('unreachable');
  };
  let p = plan(!touch || !ask.complete);
  const canAllow = touch && ask.complete && p.fits;
  if (touch && !canAllow && ask.complete) p = { ...plan(true), fits: false };
  const y = box.y + box.h - btnH;
  const half = Math.floor((box.w - gap) / 2);
  return {
    head: { y: box.y, size: headSize },
    text: { box: p.area, size: p.size, rows: p.rows },
    fits: p.fits,
    note: canAllow ? null : { y: p.area.y + p.area.h + gap / 2, size: Math.round(headSize * 0.8) },
    deny: touch ? { x: box.x, y, w: canAllow ? half : box.w, h: btnH } : null,
    allow: canAllow ? { x: box.x + box.w - half, y, w: half, h: btnH } : null,
  };
}

/** `arm`: Allow was tapped once. `done`: answered, until the hook takes it away. Both name their ask: never another's. */
type ApprovalView = { arm: string } | { done: string; as: AskBehavior | 'late' };

const inside = (b: Box | null, x: number, y: number) => !!b && x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
const asksOf = (sources: Record<string, unknown>): Ask[] => (sources[ASKS_SOURCE] as AsksData | undefined)?.asks ?? [];

export const approvals = defineWidget({
  id: 'approvals',
  name: L('Answer your agents', 'Responde a tus agentes', 'Deinen Agenten antworten', '回覆你的代理', '回复你的智能体'),
  description: L(
    'What Claude Code asks permission to run, whole, with Allow and Deny. It needs a touch screen whose taps may act (Screens → Touch) and agent-sessions-hook --ask in Claude Code.',
    'Lo que Claude Code pide permiso para ejecutar, entero, con Permitir y Denegar. Necesita una pantalla táctil cuyos toques puedan actuar (Pantallas → Táctil) y agent-sessions-hook --ask en Claude Code.',
    'Was Claude Code ausführen möchte, vollständig, mit Erlauben und Ablehnen. Braucht einen Touchscreen, dessen Tippen etwas auslösen darf (Bildschirme → Touch), und agent-sessions-hook --ask in Claude Code.',
    '完整顯示 Claude Code 請求執行的內容，並可允許或拒絕。需要允許輕觸執行操作的觸控螢幕（螢幕 → 觸控），以及在 Claude Code 中設定 agent-sessions-hook --ask。',
    '完整显示 Claude Code 请求执行的内容，并可允许或拒绝。需要允许轻触执行操作的触摸屏（屏幕 → 触摸），以及在 Claude Code 中设置 agent-sessions-hook --ask。',
  ),
  icon: 'shield-check',
  category: 'dev',
  size: { min: { w: 240, h: 180 }, preferred: { w: 480, h: 320 } },
  sources: [ASKS_SOURCE],
  options: t.object({
    confirm: t.boolean({
      default: true,
      label: L('Two taps to allow', 'Dos toques para permitir', 'Zweimal tippen zum Erlauben', '輕觸兩次才允許', '轻触两次才允许'),
      help: L('Deny always takes one.', 'Denegar siempre es uno.', 'Ablehnen geht immer mit einem.', '拒絕一律只需輕觸一次。', '拒绝始终只需轻触一次。'),
    }),
  }),
  redraw: 'minute',
  empty: ({ sources }) => !asksOf(sources).length,
  urgent: ({ sources }) => asksOf(sources).length > 0,
  idle: ({ sources }) => !asksOf(sources).length,
  tapActs: true,
  viewMs: 5_000,
  tap({ sources, options, view, event, box }) {
    const ask = asksOf(sources)[0];
    if (!ask) return { pass: true };
    const v = view as ApprovalView | undefined;
    if (event.changedMs < SETTLE_MS || (v && 'done' in v && v.done === ask.id)) return {};
    const at = approvalLayout(box, ask, true);
    const answer = (as: AskBehavior): { view: ApprovalView } => ({ view: { done: ask.id, as: answerAsk(ask.id, { behavior: as }) ? as : 'late' } });
    if (inside(at.deny, event.x, event.y)) return answer('deny');
    if (!inside(at.allow, event.x, event.y)) return v ? { view: null } : {};
    if (options.confirm && !(v && 'arm' in v && v.arm === ask.id)) return { view: { arm: ask.id } };
    return answer('allow');
  },
  render(g, ctx) {
    const { box, theme, kit, options } = ctx;
    const asks = asksOf(ctx.sources);
    const ask = asks[0];
    if (!ask) return drawEmpty(g, ctx, ctx.t(L('No agent needs your permission', 'Ningún agente necesita tu permiso', 'Kein Agent braucht deine Erlaubnis', '沒有代理需要你的許可', '没有智能体需要你的许可')));
    const C = theme.colors;
    const v = ctx.view as ApprovalView | undefined;
    const at = approvalLayout(box, ask, !!ctx.touch || ctx.preview);
    const sans = theme.fonts.sans;

    const head = { size: at.head.size, family: theme.fonts.sansBold, color: C.alert };
    const count = asks.length > 1 ? `1/${asks.length}` : '';
    const countW = count ? kit.measureTracked(g, count, head) + at.head.size : 0;
    kit.drawTracked(g, kit.truncate(g, `${ask.project} · ${ask.tool}`, box.w - countW, head), box.x, at.head.y + at.head.size, head);
    if (count) kit.drawTracked(g, count, box.x + box.w, at.head.y + at.head.size, { ...head, color: C.inkDim, align: 'right' });

    const { size, rows, box: area } = at.text;
    g.font = `${size}px "${theme.fonts.mono}"`;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    rows.forEach((row, i) => {
      let x = area.x;
      for (const ch of row) {
        g.fillStyle = ch === '↵' ? C.inkFaint : C.ink;
        if (ch !== ' ') g.fillText(ch, x, area.y + size * LINE * i + size);
        x += cells(ch) * size * CELL;
      }
    });

    if (at.note) {
      const why = !at.fits || !ask.complete ? L('Not all of it can be shown: allow it in the terminal', 'No se puede enseñar entero: permítelo en el terminal', 'Nicht vollständig darstellbar: im Terminal erlauben', '無法完整顯示：請在終端機允許', '无法完整显示：请在终端允许') : L('Answer in the terminal', 'Contesta en el terminal', 'Im Terminal antworten', '請在終端機回覆', '请在终端回复');
      const f = { size: at.note.size, family: sans, color: C.warn };
      const text = ctx.t(why);
      f.size = kit.fitSize(g, text, box.w, f, 10);
      kit.drawTracked(g, kit.truncate(g, text, box.w, f), box.x, at.note.y + f.size, f);
    }

    const button = (b: Box, text: Localized, color: string, solid: boolean) => {
      g.beginPath();
      g.roundRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, Math.min(theme.radius, b.h / 4));
      g.lineWidth = 2;
      g.strokeStyle = color;
      g.fillStyle = solid ? color : C.surface;
      g.fill();
      g.stroke();
      const f = { size: Math.round(Math.min(56, b.h * 0.36)), family: theme.fonts.sansBold, color: solid ? C.bg : color, align: 'center' as const, ink: true };
      const label = ctx.t(text);
      f.size = kit.fitSize(g, label, b.w - 16, f, 11);
      kit.drawTracked(g, kit.truncate(g, label, b.w - 16, f), b.x + b.w / 2, b.y + b.h / 2 + f.size * 0.36, f);
    };
    if (!at.deny) return;
    if (v && 'done' in v && v.done === ask.id) {
      const bar = { x: box.x, y: at.deny.y, w: box.w, h: at.deny.h };
      if (v.as === 'allow') button(bar, L('Allowed', 'Permitido', 'Erlaubt', '已允許', '已允许'), C.ok, true);
      else if (v.as === 'deny') button(bar, L('Denied', 'Denegado', 'Abgelehnt', '已拒絕', '已拒绝'), C.alert, true);
      else button(bar, L('Already answered', 'Ya estaba contestado', 'Schon beantwortet', '已回覆過', '已回复过'), C.inkDim, false);
      return;
    }
    button(at.deny, L('Deny', 'Denegar', 'Ablehnen', '拒絕', '拒绝'), C.alert, false);
    const armed = options.confirm && !!v && 'arm' in v && v.arm === ask.id;
    if (at.allow) button(at.allow, armed ? L('Tap again', 'Toca otra vez', 'Nochmal tippen', '再輕觸一次', '再轻触一次') : L('Allow', 'Permitir', 'Erlauben', '允許', '允许'), C.ok, armed);
  },
  demo: ({ now }) => ({ sources: { [ASKS_SOURCE]: { asks: demoAsks(now) } } }),
});
