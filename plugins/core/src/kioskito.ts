/**
 * `core/kioskito`: Kioskito's face, for a screen that is its head (the desk
 * figure in brand/mascot/desk holds a 1.47" Wi-Fi screen behind its glass) or
 * for any tile that wants company.
 *
 * Its mood follows what is going on, from the data Kiosko already has:
 *
 *   - an AI agent waits for you (a permission, a question): surprised, `wow`;
 *   - one has just finished its turn: pleased, `happy`;
 *   - outside your work hours: asleep;
 *   - otherwise: a smile; now and then it blinks, or winks.
 *
 * The faces are those of the flat drawings (scripts/mascot-art.mjs), in the
 * model's units: the same eyes, mouths and blush, so the figure on the desk
 * and the one on the stickers are the same character.
 */
import { defineWidget, t, type Graphics } from '@kiosko/sdk';

export type KioskitoFace = 'smile' | 'happy' | 'wink' | 'wow' | 'love' | 'sleep';

/** The agents plugin's shared source; its session states (packages/agent-sessions/src/protocol.ts). */
export const AGENTS_SOURCE = 'agents/sessions';
type AgentState = 'permission' | 'waiting' | 'ready' | 'active' | 'idle';

/** Kioskito's colours on its own screen (packages/web/src/mascot/colors.ts). */
export const KIOSKITO_FACE_COLORS = { glass: '#0B1020', face: '#A5F3FC', cheek: '#FF8FAB' } as const;

/** How long a finished turn keeps it pleased. */
export const HAPPY_MS = 10 * 60_000;

/** The mood for this moment: from the agents' sessions and the work hours, unless the options fix one. */
export function kioskitoMood(o: { face: 'auto' | KioskitoFace; sessions?: unknown; working: boolean; now: number; sleepOffHours: boolean }): KioskitoFace {
  if (o.face !== 'auto') return o.face;
  const sessions = (o.sessions as { sessions?: { state?: AgentState; since?: number; updated?: number }[] } | undefined)?.sessions ?? [];
  if (sessions.some((s) => s.state === 'permission' || s.state === 'waiting')) return 'wow';
  if (sessions.some((s) => s.state === 'ready' && o.now - (s.since ?? s.updated ?? o.now) < HAPPY_MS)) return 'happy';
  if (o.sleepOffHours && !o.working) return 'sleep';
  return 'smile';
}

/** What a blink or a wink looks like at progress `t` (0..1): how open each eye is, 1 open, 0 shut. */
export function eyelids(kind: 'blink' | 'wink', t: number): { left: number; right: number } {
  const shut = 1 - Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
  return kind === 'blink' ? { left: shut, right: shut } : { left: 1, right: shut };
}

/**
 * Paints the face centred in the box, as large as it fits. `open` closes the
 * eyes of the open-eyed faces (a blink); `bounce` lifts it (a little hop when
 * the mood changes).
 */
export function drawKioskito(g: Graphics, box: { x: number; y: number; w: number; h: number }, face: KioskitoFace, o: { open?: { left: number; right: number }; bounce?: number; glass?: boolean } = {}): void {
  const C = KIOSKITO_FACE_COLORS;
  if (o.glass !== false) {
    g.fillStyle = C.glass;
    g.fillRect(box.x, box.y, box.w, box.h);
  }
  // The face spans 0.52 × 0.28 model units around (0, 0.68): cheeks, eyes, mouth and the sleep's z.
  const S = Math.min(box.w / 0.6, box.h / 0.34);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2 - (o.bounce ?? 0) * box.h * 0.06;
  const X = (x: number) => cx + x * S;
  const Y = (y: number) => cy - (y - 0.68) * S;
  const L = (v: number) => v * S;
  const stroke = (w: number) => {
    g.strokeStyle = C.face;
    g.lineWidth = L(w);
    g.lineCap = 'round';
    g.lineJoin = 'round';
  };
  const eyeOpen = (side: number, open: number) => {
    if (open < 0.2) return eyeDash(side);
    g.fillStyle = C.face;
    g.beginPath();
    g.ellipse(X(side * 0.12), Y(0.7), L(0.046), L(0.066) * open, 0, 0, Math.PI * 2);
    g.fill();
    if (open > 0.6) {
      g.fillStyle = C.glass;
      g.beginPath();
      g.arc(X(side * 0.12 - 0.014), Y(0.724 - (1 - open) * 0.03), L(0.013), 0, Math.PI * 2);
      g.fill();
    }
  };
  const eyeHappy = (side: number) => {
    stroke(0.028);
    g.beginPath();
    g.arc(X(side * 0.12), Y(0.68), L(0.042), Math.PI, 0);
    g.stroke();
  };
  const eyeDash = (side: number) => {
    stroke(0.026);
    g.beginPath();
    g.moveTo(X(side * 0.12 - 0.04), Y(0.69));
    g.lineTo(X(side * 0.12 + 0.04), Y(0.69));
    g.stroke();
  };
  const heart = (side: number) => {
    const x = X(side * 0.12);
    const y = Y(0.7);
    const s = L(0.05);
    g.fillStyle = C.cheek;
    g.beginPath();
    g.moveTo(x, y + s * 0.9);
    g.bezierCurveTo(x - s * 1.6, y - s * 0.1, x - s * 0.8, y - s * 1.3, x, y - s * 0.45);
    g.bezierCurveTo(x + s * 0.8, y - s * 1.3, x + s * 1.6, y - s * 0.1, x, y + s * 0.9);
    g.fill();
  };
  const smile = (r: number) => {
    stroke(0.032);
    g.beginPath();
    g.arc(X(0), Y(0.62), L(r), 0, Math.PI);
    g.stroke();
  };
  const ring = (r: number, w: number, y: number) => {
    stroke(w);
    g.beginPath();
    g.arc(X(0), Y(y), L(r), 0, Math.PI * 2);
    g.stroke();
  };
  const cheeks = () => {
    g.save();
    g.globalAlpha = 0.85;
    g.fillStyle = C.cheek;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.arc(X(s * 0.2), Y(0.6), L(0.036), 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  };
  const open = o.open ?? { left: 1, right: 1 };
  switch (face) {
    case 'happy':
      eyeHappy(-1);
      eyeHappy(1);
      smile(0.06);
      cheeks();
      break;
    case 'wink':
      eyeOpen(-1, open.left);
      eyeHappy(1);
      smile(0.075);
      cheeks();
      break;
    case 'wow':
      eyeOpen(-1, open.left);
      eyeOpen(1, open.right);
      ring(0.034, 0.028, 0.585);
      cheeks();
      break;
    case 'love':
      heart(-1);
      heart(1);
      smile(0.075);
      break;
    case 'sleep': {
      eyeDash(-1);
      eyeDash(1);
      ring(0.018, 0.02, 0.59);
      stroke(0.016);
      g.beginPath();
      g.moveTo(X(0.17), Y(0.8));
      g.lineTo(X(0.215), Y(0.8));
      g.lineTo(X(0.17), Y(0.755));
      g.lineTo(X(0.215), Y(0.755));
      g.stroke();
      break;
    }
    default:
      eyeOpen(-1, open.left);
      eyeOpen(1, open.right);
      smile(0.075);
      cheeks();
  }
}

const FACES = ['auto', 'smile', 'happy', 'wink', 'wow', 'love', 'sleep'] as const;

export const kioskito = defineWidget({
  id: 'kioskito',
  name: { en: 'Kioskito', es: 'Kioskito', de: 'Kioskito', 'zh-Hant': 'Kioskito', 'zh-Hans': 'Kioskito' },
  description: {
    en: "Kioskito's face. Surprised when an AI agent waits for you, pleased when one finishes, asleep outside your work hours. Made for the desk figure whose head is a small Wi-Fi screen.",
    es: 'La cara de Kioskito. Se sorprende cuando un agente de IA te espera, se alegra cuando uno termina y duerme fuera de tu horario. Pensada para la figura de escritorio cuya cabeza es una pantallita Wi-Fi.',
    de: 'Kioskitos Gesicht. Überrascht, wenn ein KI-Agent auf dich wartet, zufrieden, wenn einer fertig ist, und außerhalb deiner Arbeitszeit schläft es. Gemacht für die Schreibtischfigur, deren Kopf ein kleiner WLAN-Bildschirm ist.',
    'zh-Hant': 'Kioskito 的臉。AI 代理在等你時會驚訝，完成時會開心，下班時間會睡覺。為頭部是一塊小型 Wi-Fi 螢幕的桌上公仔而設計。',
    'zh-Hans': 'Kioskito 的脸。AI 智能体在等你时会惊讶，完成时会开心，下班时间会睡觉。为头部是一块小型 Wi-Fi 屏幕的桌面公仔而设计。',
  },
  icon: 'smile',
  category: 'fun',
  chrome: 'bare',
  size: { min: { w: 60, h: 34 }, preferred: { w: 320, h: 172 } },
  sources: [AGENTS_SOURCE],
  options: t.object({
    face: t.enum(FACES, {
      label: { en: 'Face', es: 'Cara', de: 'Gesicht', 'zh-Hant': '表情', 'zh-Hans': '表情' },
      labels: {
        auto: { en: 'As things go', es: 'Según lo que pase', de: 'Je nach Lage', 'zh-Hant': '依情況', 'zh-Hans': '视情况' },
        smile: { en: 'Smile', es: 'Sonrisa', de: 'Lächeln', 'zh-Hant': '微笑', 'zh-Hans': '微笑' },
        happy: { en: 'Pleased', es: 'Contento', de: 'Zufrieden', 'zh-Hant': '開心', 'zh-Hans': '开心' },
        wink: { en: 'Wink', es: 'Guiño', de: 'Zwinkern', 'zh-Hant': '眨眼', 'zh-Hans': '眨眼' },
        wow: { en: 'Surprised', es: 'Sorprendido', de: 'Überrascht', 'zh-Hant': '驚訝', 'zh-Hans': '惊讶' },
        love: { en: 'In love', es: 'Enamorado', de: 'Verliebt', 'zh-Hant': '戀愛中', 'zh-Hans': '恋爱中' },
        sleep: { en: 'Asleep', es: 'Dormido', de: 'Schlafend', 'zh-Hant': '睡著', 'zh-Hans': '睡着' },
      },
      help: {
        en: 'As things go: surprised while an AI agent waits for you, pleased for 10 minutes after one finishes, otherwise smiling.',
        es: 'Según lo que pase: sorprendido mientras un agente de IA te espera, contento 10 minutos cuando uno termina y, si no, sonriendo.',
        de: 'Je nach Lage: überrascht, solange ein KI-Agent auf dich wartet, 10 Minuten zufrieden, wenn einer fertig ist, sonst lächelnd.',
        'zh-Hant': '依情況：AI 代理在等你時驚訝，有代理完成後開心 10 分鐘，其餘時間微笑。',
        'zh-Hans': '视情况：AI 智能体在等你时惊讶，有智能体完成后开心 10 分钟，其余时间微笑。',
      },
    }),
    sleepOffHours: t.boolean({ default: true, label: { en: 'Asleep outside work hours', es: 'Dormido fuera del horario', de: 'Schläft außerhalb der Arbeitszeit', 'zh-Hant': '下班時間睡覺', 'zh-Hans': '下班时间睡觉' } }),
    glass: t.boolean({ default: true, label: { en: 'Its dark glass behind', es: 'Su cristal oscuro detrás', de: 'Sein dunkles Glas dahinter', 'zh-Hant': '背後是它的深色玻璃', 'zh-Hans': '背后是它的深色玻璃' }, help: { en: "Off: the face on the theme's background.", es: 'Desactivado: la cara sobre el fondo del tema.', de: 'Aus: das Gesicht auf dem Hintergrund des Themas.', 'zh-Hant': '關閉：臉畫在主題的背景上。', 'zh-Hans': '关闭：脸画在主题的背景上。' } }),
  }),
  // The mood turns with the work hours and the 10 minutes of a finished turn.
  redraw: 'minute',
  animationGap: { minMs: 4_000, maxMs: 9_000 },
  animation({ options, sources, working, now, trigger, prev, rnd }) {
    const mood = kioskitoMood({ face: options.face, sessions: sources[AGENTS_SOURCE], working, now, sleepOffHours: options.sleepOffHours });
    if (trigger === 'data' && prev) {
      const before = kioskitoMood({ face: options.face, sessions: prev.sources[AGENTS_SOURCE], working, now, sleepOffHours: options.sleepOffHours });
      if (before !== mood) return { id: 'hop', frames: 9, fps: 12, params: { mood } };
    }
    // Eyes that are open blink; one in five times it winks instead.
    if (mood !== 'smile' && mood !== 'wow') return null;
    return { id: mood === 'smile' && rnd() < 0.2 ? 'wink' : 'blink', frames: 5, fps: 12 };
  },
  render(g, { box, options, sources, working, now, anim }) {
    const face = kioskitoMood({ face: options.face, sessions: sources[AGENTS_SOURCE], working, now, sleepOffHours: options.sleepOffHours });
    const id = anim?.plan.id;
    const bounce = id === 'hop' ? Math.sin(anim!.t * Math.PI) : 0;
    const open = id === 'blink' || id === 'wink' ? eyelids(id, anim!.t) : undefined;
    drawKioskito(g, box, face, { glass: options.glass, bounce, ...(open ? { open } : {}) });
  },
});
