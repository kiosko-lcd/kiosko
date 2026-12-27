/**
 * Who has the keys: a permission prompt before the list of agents, but not in
 * the middle of what is being said to one of them, and nobody while the
 * computer's session is locked. Whoever gets them is told, and takes no press
 * meant for the one before.
 */
import type { Graphics } from '@kiosko/sdk';
import type { SessionRecord } from '@loksly/agent-sessions';
import type { Ask } from '@loksly/agent-sessions/asks';
import type { DeckAgents } from './agents.ts';
import type { DeckAnswers } from './answer.ts';
import { COLORS } from './keys.ts';
import { KEY_PX } from './mini.ts';

const LOCK_KEY = 4;

export class DeckPanel {
  private front: 'locked' | 'asks' | 'agents' = 'agents';
  private readonly asks: DeckAnswers;
  private readonly agents: DeckAgents;

  constructor(asks: DeckAnswers, agents: DeckAgents) {
    this.asks = asks;
    this.agents = agents;
  }

  private get shown(): DeckAnswers | DeckAgents | null {
    return this.front === 'locked' ? null : this[this.front];
  }

  get look(): string {
    return `${this.front} ${this.shown?.look}`;
  }

  update(o: { asks: Ask[]; sessions: SessionRecord[]; locked: boolean }, now: number): void {
    this.asks.update(o.asks, now);
    this.agents.update(o.sessions, now);
    const held = this.agents.busy(now);
    this.agents.alert = !!this.asks.ask && held;
    const front = o.locked ? 'locked' : this.asks.ask && !held ? 'asks' : 'agents';
    if (front === this.front) return;
    this.front = front;
    if (front === 'locked') this.hush();
    this.shown?.shown(now);
  }

  press(key: number, now: number): void {
    this.shown?.press(key, now);
  }

  /** To both: a microphone's key that comes up turns it off whoever has the keys. */
  release(key: number, now: number): void {
    this.asks.release(key, now);
    this.agents.release(key, now);
  }

  hush(): void {
    this.asks.hush();
    this.agents.hush();
  }

  drawKey(g: Graphics, key: number): void {
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, KEY_PX, KEY_PX);
    if (this.shown) return this.shown.drawKey(g, key);
    if (key !== LOCK_KEY) return;
    g.strokeStyle = COLORS.dim;
    g.lineWidth = 5;
    g.beginPath();
    g.arc(KEY_PX / 2, 32, 11, Math.PI, 2 * Math.PI);
    g.lineTo(KEY_PX / 2 + 11, 40);
    g.moveTo(KEY_PX / 2 - 11, 32);
    g.lineTo(KEY_PX / 2 - 11, 40);
    g.stroke();
    g.fillStyle = COLORS.dim;
    g.beginPath();
    g.roundRect(KEY_PX / 2 - 18, 38, 36, 26, 5);
    g.fill();
  }
}
