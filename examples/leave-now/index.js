/**
 * "Leave now": when to leave for the next meeting, made from two sources
 * that already exist instead of reading them again.
 *
 *   calendar/events      the meetings (kiosko-plugin-calendar)
 *   leave-now/travel     how long the trip takes now: a fake one here, slower
 *                        at rush hour; a real one would ask a routing API
 *   leave-now/leave      derived from both (`sources`), read again by Kiosko
 *                        shortly after either changes
 *   leave-now/card       the widget: "Leave at 8:35 for Standup"
 *   leave-now/log        a background job (off until the user turns it on)
 *                        keeping a week of travel times in `dataDir`
 *
 * Drop this folder in the plugins folder to try it. See docs/plugins.md,
 * "Sources that read other sources" and "Background jobs".
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineJob, definePlugin, defineSource, defineWidget, drawEmpty, t } from '@kiosko/sdk';

const MIN = 60_000;

/** The next meeting that hasn't started, its travel time, and when to leave for it (or null with no meeting). */
export function leaveFor(meetings, travel, marginMin, now) {
  const next = (Array.isArray(meetings) ? meetings : []).filter((m) => !m.allDay && m.startsAt > now).sort((a, b) => a.startsAt - b.startsAt)[0];
  if (!next) return null;
  // No travel time yet (its source is starting, or failing): the meeting with no plan.
  const minutes = typeof travel?.minutes === 'number' ? travel.minutes : null;
  return {
    title: next.private ? null : next.title,
    startsAt: next.startsAt,
    travelMin: minutes,
    leaveAt: minutes === null ? null : next.startsAt - (minutes + marginMin) * MIN,
  };
}

/** A stand-in for a routing API: the usual trip, half as long again at rush hour. */
export function fakeMinutes(usual, now) {
  const h = new Date(now).getHours();
  const rush = (h >= 7 && h < 10) || (h >= 17 && h < 20);
  return { minutes: Math.round(usual * (rush ? 1.5 : 1)), rush };
}

export const travel = defineSource({
  id: 'travel',
  name: { en: 'Travel time (example)', es: 'Tiempo de viaje (ejemplo)' },
  description: { en: 'A made-up travel time: the minutes you set, slower from 7 to 10 and from 17 to 20.', es: 'Un tiempo de viaje inventado: los minutos que pongas, más lento de 7 a 10 y de 17 a 20.' },
  options: t.object({ minutes: t.integer({ default: 25, min: 1, max: 240, label: { en: 'Usual trip, in minutes', es: 'Viaje habitual, en minutos' } }) }),
  intervalMs: 5 * MIN,
  async read({ options, now }) {
    return fakeMinutes(options.minutes, now);
  },
  demo: () => ({ minutes: 25, rush: false }),
});

/** Derived: the calendar and the travel time in, when to leave out. */
export const leave = defineSource({
  id: 'leave',
  name: { en: 'When to leave', es: 'Cuándo salir' },
  description: { en: 'When to leave for your next meeting, from your calendar and the travel time.', es: 'Cuándo salir hacia tu próxima reunión, a partir de tu calendario y del tiempo de viaje.' },
  // Kiosko keeps both running while this one is needed, gives their latest data in
  // ctx.sources and reads this one again shortly after either changes.
  sources: ['calendar/events', 'leave-now/travel'],
  options: t.object({ marginMin: t.integer({ default: 5, min: 0, max: 60, label: { en: 'Margin, in minutes', es: 'Margen, en minutos' } }) }),
  // Also once a minute, so "leave at" moves on to the next meeting without a change upstream.
  intervalMs: MIN,
  async read({ sources, options, now }) {
    return leaveFor(sources?.['calendar/events'], sources?.['leave-now/travel'], options.marginMin, now);
  },
  demo: ({ now }) => ({ title: 'Standup', startsAt: now + 50 * MIN, travelMin: 25, leaveAt: now + 20 * MIN }),
});

export const card = defineWidget({
  id: 'card',
  name: { en: 'Leave now', es: 'Sal ya' },
  description: { en: 'When to leave for your next meeting, taking over its tile when it is time.', es: 'Cuándo salir hacia tu próxima reunión; ocupa su tesela cuando llega la hora.' },
  icon: 'footprints',
  category: 'time',
  size: { min: { w: 200, h: 80 }, preferred: { w: 360, h: 120 } },
  sources: ['leave-now/leave'],
  redraw: 'minute',
  empty: ({ sources }) => !sources['leave-now/leave'],
  urgent: ({ sources, now }) => {
    const l = sources['leave-now/leave'];
    return !!l?.leaveAt && l.leaveAt - now < 10 * MIN && l.startsAt > now;
  },
  render(g, ctx) {
    const l = ctx.sources['leave-now/leave'];
    if (!l) return drawEmpty(g, ctx, ctx.t({ en: 'No meeting ahead', es: 'No hay reuniones' }));
    const { box, kit, theme, fmt, now } = ctx;
    const late = l.leaveAt !== null && l.leaveAt <= now;
    const big = Math.round(Math.min(box.h * 0.42, 56));
    const line =
      l.leaveAt === null
        ? fmt.time(l.startsAt)
        : late
          ? ctx.t({ en: 'Leave now', es: 'Sal ya' })
          : ctx.t({ en: `Leave at ${fmt.time(l.leaveAt)}`, es: `Sal a las ${fmt.time(l.leaveAt)}` });
    kit.drawTracked(g, kit.truncate(g, line, box.w, { size: big, family: theme.fonts.sans }), box.x, box.y + big, { size: big, family: theme.fonts.sans, color: late ? theme.colors.alert : theme.colors.ink });
    const small = Math.round(big * 0.45);
    const what = [l.title, l.travelMin !== null ? ctx.t({ en: `${l.travelMin} min away`, es: `a ${l.travelMin} min` }) : null].filter(Boolean).join(' · ');
    kit.drawTracked(g, kit.truncate(g, what, box.w, { size: small, family: theme.fonts.sans }), box.x, box.y + big + small * 1.6, { size: small, family: theme.fonts.sans, color: theme.colors.inkDim });
  },
  demo: ({ now }) => ({ sources: { 'leave-now/leave': { title: 'Standup', startsAt: now + 50 * MIN, travelMin: 25, leaveAt: now + 20 * MIN } } }),
});

/**
 * A week of travel times, for a chart some day. A job, because it must run
 * even when no tile shows the travel time; cheap: once an hour, one small
 * file, and nothing at all until the user turns it on.
 */
export const log = defineJob({
  id: 'log',
  name: { en: 'Keep a week of travel times', es: 'Guardar una semana de tiempos de viaje' },
  description: { en: 'Once an hour, writes the usual trip time to a small file in the plugin\'s folder.', es: 'Una vez por hora, apunta el tiempo del viaje habitual en un fichero pequeño de la carpeta del plugin.' },
  everyMs: 60 * MIN,
  timeoutMs: 10_000,
  async run({ dataDir, now, signal, plural }) {
    const file = join(dataDir, 'travel-week.json');
    const old = JSON.parse(await readFile(file, 'utf8').catch(() => '[]'));
    // A job gets no ctx.sources (it runs with no widget): it asks for what it needs itself.
    const { minutes } = fakeMinutes(25, now);
    const kept = [...old.filter((x) => x.at > now - 7 * 24 * 60 * MIN), { at: now, minutes }];
    await writeFile(file, JSON.stringify(kept), { signal });
    return plural(kept.length, { en: { one: '{n} time kept', other: '{n} times kept' }, es: { one: '{n} tiempo guardado', other: '{n} tiempos guardados' } });
  },
});

export default definePlugin({
  id: 'leave-now',
  name: { en: 'Leave now (example)', es: 'Sal ya (ejemplo)' },
  version: '1.0.0',
  description: { en: 'Example of a derived source and a background job.', es: 'Ejemplo de fuente derivada y de trabajo en segundo plano.' },
  license: 'MIT',
  // Kiosko 0.2.16 and older don't know capabilities: once 0.2.17 is out, ">=0.2.17" here keeps them from loading it half.
  sdk: '^0.2.0',
  languages: ['en', 'es'],
  // Capabilities of Kiosko (no slash), and the source of another plugin it needs (with one).
  requires: ['source-deps', 'jobs', 'calendar/events'],
  // Reading another plugin's data is declared, and shown in the store: without it Kiosko doesn't hand it over.
  permissions: { sources: ['calendar/events'] },
  sources: [travel, leave],
  widgets: [card],
  jobs: [log],
});
