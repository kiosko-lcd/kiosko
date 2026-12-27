/**
 * The agents on a Stream Deck Mini while none asks for permission: a key each,
 * with its project and state. One that is pressed is opened: what it does on
 * the three keys above, and below Back, the microphone and its own key. What
 * is said is read and then sent to that agent.
 *
 * No hardware and no files here, as in answer.ts.
 */
import { drawKioskito } from '@kiosko/plugin-core';
import { localize, type Graphics, type Localized } from '@kiosko/sdk';
import { claims, showHidden, type SessionRecord, type SessionState } from '@loksly/agent-sessions';
import { MAX_MESSAGE_CHARS } from '@loksly/agent-sessions/messages';
import { Dictation } from './dictation.ts';
import { COLORS, KEY_WORDS, L, Reader, SETTLE_MS, label, line, mic, textKey } from './keys.ts';
import { COLS, KEYS, KEY_PX } from './mini.ts';
import type { Voice } from './voice.ts';

export const BACK = 3;
export const TALK = 4;
export const SEND = 5;
/** The key that turns the page, with more agents than keys. */
export const NEXT = 5;
/** A message nobody took in this time is taken back. */
export const TAKE_MS = 4_000;
const TOLD_MS = 2_500;
/** What was said and not sent holds a permission prompt back for this long. */
export const HOLD_MS = 60_000;

/** How the messages go (packages/agent-sessions/src/messages.ts). */
export interface Post {
  canReach(id: string): boolean;
  send(id: string, text: string): boolean;
  isPending(id: string): boolean;
  /** False: it was delivered. */
  withdraw(id: string): boolean;
}

const STATES: Record<SessionState, { word: Localized; color: string }> = {
  permission: { word: L('Asks', 'Permiso', 'Fragt', '請求', '请求'), color: COLORS.deny },
  waiting: { word: L('Waits', 'Te espera', 'Wartet', '等待', '等待'), color: COLORS.warn },
  ready: { word: L('Done', 'Listo', 'Fertig', '完成', '完成'), color: COLORS.allow },
  active: { word: L('Works', 'Trabaja', 'Arbeitet', '工作中', '工作中'), color: COLORS.said },
  idle: { word: L('Idle', 'Parado', 'Ruht', '閒置', '空闲'), color: COLORS.dim },
};
const WORDS = {
  back: L('Back', 'Volver', 'Zurück', '返回', '返回'),
  talk: L('Talk', 'Habla', 'Sprich', '說話', '说话'),
  noWay: L('Not connected', 'Sin conexión', 'Nicht verbunden', '未 連線', '未 连接'),
  lost: L('Not delivered', 'No le llega', 'Nicht zugestellt', '未 送達', '未 送达'),
  sent: L('Sent', 'Enviado', 'Gesendet', '已傳送', '已发送'),
};

/** `45 s` is `0`: a key is no clock. */
export function age(ms: number): string {
  const min = Math.floor(ms / 60_000);
  return min < 1 ? '' : min < 60 ? `${min}m` : `${Math.floor(min / 60)}h`;
}

export class DeckAgents {
  private agents: SessionRecord[] = [];
  private names = new Map<string, string>();
  private page = 0;
  private open: string | null = null;
  private detail = '';
  private reader = new Reader('');
  private reachable = false;
  private post: Post;
  private outgoing: { is: 'sending' | 'sent' | 'lost'; since: number } | null = null;
  private changedAt = 0;
  private now = 0;
  private readonly locale: string;
  private readonly speech: Dictation;
  /** Another agent asks for permission meanwhile: told on the microphone's key. */
  alert = false;

  constructor(post: Post, locale: string, voice: Voice | null = null, clock: () => number = Date.now) {
    this.post = post;
    this.locale = locale;
    this.speech = new Dictation(voice, clock, MAX_MESSAGE_CHARS, (at) => (this.changedAt = at));
  }

  /** Something is being said to an agent: not the moment to change the keys. */
  busy(now: number): boolean {
    const { said, speaking } = this.speech;
    return speaking || this.outgoing?.is === 'sending' || (!!said && now - said.since < HOLD_MS);
  }

  private get agent(): SessionRecord | null {
    return this.agents.find((a) => a.session_id === this.open) ?? null;
  }

  private get perPage(): number {
    return this.agents.length > KEYS ? KEYS - 1 : KEYS;
  }

  private get pages(): number {
    return Math.max(1, Math.ceil(this.agents.length / this.perPage));
  }

  get look(): string {
    const shown = this.agents.map((a) => [a.session_id, a.state, age(this.now - a.since)]);
    return JSON.stringify([shown, this.page, this.open, this.detail, this.reader.page, this.reachable, this.outgoing?.is, this.alert, this.speech.look]);
  }

  update(sessions: SessionRecord[], now: number): void {
    this.now = now;
    const was = this.agents.map((a) => a.session_id).join();
    // By name, not by urgency: a key stays the same agent's.
    this.agents = [...sessions].sort((a, b) => a.project.localeCompare(b.project) || (a.started ?? 0) - (b.started ?? 0) || a.session_id.localeCompare(b.session_id));
    if (this.agents.map((a) => a.session_id).join() !== was) {
      if (!this.open) this.changedAt = now;
      const seen = new Map<string, number>();
      this.names.clear();
      for (const a of this.agents) {
        const n = (seen.get(a.project) ?? 0) + 1;
        seen.set(a.project, n);
        this.names.set(a.session_id, `${showHidden(a.project).trim() || '/'}${n > 1 ? ` ${n}` : ''}`);
      }
      this.page = Math.min(this.page, this.pages - 1);
    }
    this.speech.tick(now);
    const agent = this.agent;
    if (!agent) {
      if (this.open) this.close(now);
      return;
    }
    if (agent.detail !== this.detail) {
      this.detail = agent.detail;
      this.reader = new Reader(showHidden(agent.detail));
    }
    this.reachable = this.post.canReach(agent.session_id);
    const o = this.outgoing;
    if (o?.is === 'sending') {
      if (!this.post.isPending(agent.session_id)) this.tell('sent', now);
      else if (now - o.since >= TAKE_MS) this.tell(this.post.withdraw(agent.session_id) ? 'lost' : 'sent', now);
    } else if (o && now - o.since >= TOLD_MS) this.outgoing = null;
  }

  private tell(is: 'sent' | 'lost', now: number): void {
    this.outgoing = { is, since: now };
    // The words that didn't get there stay, to be sent again.
    if (is === 'sent') this.speech.hush();
    this.changedAt = now;
  }

  private close(now: number): void {
    // A message on its way that nobody took is not left behind for later.
    if (this.open && this.outgoing?.is === 'sending') this.post.withdraw(this.open);
    this.speech.hush();
    this.outgoing = null;
    this.open = null;
    this.detail = '';
    this.reader = new Reader('');
    this.reachable = false;
    this.changedAt = now;
  }

  shown(now: number): void {
    this.changedAt = now;
  }

  hush(): void {
    this.speech.hush();
  }

  press(key: number, now: number): void {
    if (now - this.changedAt < SETTLE_MS || this.outgoing?.is === 'sending') return;
    const agent = this.agent;
    if (!agent) {
      if (key === NEXT && this.pages > 1) this.page = (this.page + 1) % this.pages;
      else {
        const picked = this.agents[this.page * this.perPage + key];
        if (!picked) return;
        this.open = picked.session_id;
        this.detail = picked.detail;
        this.reader = new Reader(showHidden(picked.detail));
        this.reachable = this.post.canReach(picked.session_id);
      }
      this.changedAt = now;
      return;
    }
    const { said, speaking } = this.speech;
    if (key < COLS) {
      if ((said?.reader ?? this.reader).turn()) this.changedAt = now;
    } else if (key === BACK) {
      // First out of what was said, then out of the agent.
      if (!said && !speaking) return this.close(now);
      this.speech.hush();
      this.changedAt = now;
    } else if (key === TALK) {
      if (this.reachable) this.speech.start(now);
    } else if (said) {
      if (!said.reader.read) {
        if (said.reader.turn()) this.changedAt = now;
      } else if (this.post.send(agent.session_id, said.text)) this.outgoing = { is: 'sending', since: now };
      else this.tell('lost', now);
    }
  }

  release(key: number, now: number): void {
    if (key === TALK) this.speech.release(now);
  }

  drawKey(g: Graphics, key: number): void {
    const { agent, locale } = this;
    if (!agent) return this.drawList(g, key);
    const { said, speaking } = this.speech;
    if (key < COLS) {
      const r = said?.reader ?? this.reader;
      return textKey(g, key, r.pages[r.page]!, said ? COLORS.said : COLORS.ink);
    }
    if (key === BACK) return label(g, said || speaking ? KEY_WORDS.cancel : WORDS.back, COLORS.dim, locale);
    if (key === SEND) {
      if (!said) return this.drawAgent(g, agent);
      return said.reader.read ? label(g, KEY_WORDS.send, COLORS.said, locale) : label(g, KEY_WORDS.read, COLORS.warn, locale, false, true);
    }
    if (this.outgoing) {
      if (this.outgoing.is === 'lost') label(g, WORDS.lost, COLORS.warn, locale, false, true);
      else if (this.outgoing.is === 'sent') label(g, WORDS.sent, COLORS.allow, locale);
      else line(g, '· · ·', 46, 18, COLORS.said, true);
    } else if (!this.speech.voice) {
      /* nothing to talk with */
    } else if (!this.speech.drawKey(g, locale)) {
      if (!this.reachable) label(g, WORDS.noWay, COLORS.dim, locale, false, true);
      else {
        mic(g, 10, 1.4, COLORS.said);
        // To whom, when the agent's own key has turned into Send.
        line(g, said ? this.names.get(agent.session_id)! : localize(WORDS.talk, locale), 72, 13, COLORS.ink);
      }
    }
    if (this.alert) {
      g.fillStyle = COLORS.deny;
      g.strokeStyle = COLORS.bg;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(KEY_PX - 13, 13, 11, 0, 2 * Math.PI);
      g.fill();
      g.stroke();
      g.fillStyle = '#FFFFFF';
      g.fillRect(KEY_PX - 14.5, 6, 3, 8);
      g.fillRect(KEY_PX - 14.5, 16, 3, 3);
    }
  }

  private drawList(g: Graphics, key: number): void {
    if (!this.agents.length) {
      // Nobody there: Kioskito, so that it is seen to be on.
      if (key === TALK) drawKioskito(g, { x: 6, y: 6, w: KEY_PX - 12, h: KEY_PX - 12 }, 'smile', { glass: false });
      return;
    }
    if (key === NEXT && this.pages > 1) {
      // One that waits for the user is not hidden by the page.
      const from = this.page * this.perPage;
      const calls = this.agents.some((a, i) => (i < from || i >= from + this.perPage) && claims(a));
      line(g, `${this.page + 1}/${this.pages}`, 38, 20, calls ? COLORS.warn : COLORS.ink, true);
      line(g, calls ? '! ▶' : '▶', 64, 18, calls ? COLORS.warn : COLORS.dim, true);
      return;
    }
    const a = this.agents[this.page * this.perPage + key];
    if (a) this.drawAgent(g, a);
  }

  private drawAgent(g: Graphics, a: SessionRecord): void {
    const { word, color } = STATES[a.state];
    const solid = claims(a);
    const ink = solid ? COLORS.bg : COLORS.ink;
    g.beginPath();
    g.roundRect(3, 3, KEY_PX - 6, KEY_PX - 6, 10);
    if (solid) {
      g.fillStyle = color;
      g.fill();
    } else {
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.stroke();
    }
    const name = this.names.get(a.session_id)!;
    line(g, [...name][0]!.toUpperCase(), 34, 28, ink, true);
    line(g, name, 51, 13, ink, false, KEY_PX - 14);
    const w = localize(word, this.locale);
    line(g, `${w} ${age(this.now - a.since)}`.trim(), 67, 12, solid ? COLORS.bg : color, true, KEY_PX - 14);
  }
}
