/**
 * "Change with the time of day": a theme schedule (core's config/theme-schedule.ts),
 * for the whole config in Settings or for one screen. Rows of a time (a clock
 * time, or sunrise or sunset give or take some minutes) and the theme from
 * then on; under them, the theme now and the next change, worked out with the
 * same code the panels use.
 */
import { useEffect, useId, useState } from 'preact/hooks';
import { formatAt, MAX_SUN_OFFSET, parseAt, SUN_FALLBACK, themeChoice, usesSun, type ParsedAt, type ScreenThemeSettings, type ThemePoint, type ThemeSettings } from '@kiosko/core/theme-schedule';
import { Icon } from '../icons.tsx';
import { clock, t, tr } from '../i18n.ts';
import { Toggle } from './SchemaForm.tsx';

type Kind = ParsedAt['kind'];
const KINDS: readonly Kind[] = ['time', 'sunrise', 'sunset'];
const hhmm = (min: number) => formatAt({ kind: 'time', minutes: min });

/** What a new schedule starts with: a light theme by day, Midnight at night. */
export const STARTER_SCHEDULE: ThemePoint[] = [{ at: 'sunrise', theme: 'paper' }, { at: 'sunset', theme: 'midnight' }];

export function ThemeSchedule({ value, set, cfg, screen, limited = false, themes, editKey }: {
  value: ThemePoint[] | undefined;
  /** Changes the schedule in the config being edited; undefined takes it out. */
  set: (fn: (list: ThemePoint[] | undefined) => ThemePoint[] | undefined, key?: string) => void;
  /** The config as it is now (for the location, and the theme without a schedule). */
  cfg: ThemeSettings;
  /** The screen it belongs to; none: the config's own. */
  screen?: ScreenThemeSettings;
  limited?: boolean;
  themes: readonly { id: string; name: string }[];
  /** Tells this schedule's typing apart from another's in the undo history. */
  editKey: string;
}) {
  const on = !!value?.length;
  // The status line follows the clock: a look every half minute.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [on]);
  const name = (id: string) => themes.find((x) => x.id === id)?.name ?? id;
  const put = (i: number, p: ThemePoint, key?: string) => set((l) => (l ?? []).map((x, j) => (j === i ? p : x)), key);
  const choice = on ? themeChoice(cfg, screen ?? null, limited, now) : null;
  const state = choice?.state ?? null;
  const id = useId();
  return (
    <div class="theme-schedule">
      <div class="field field-row">
        <Toggle id={id} checked={on} onChange={(v) => set(() => (v ? STARTER_SCHEDULE.map((p) => ({ ...p })) : undefined))} />
        <label for={id}>{tr('schedule.title')}</label>
      </div>
      {on && (
        <>
          <p class="muted small">{tr(screen ? 'schedule.screenHint' : 'schedule.hint')}</p>
          {value!.map((p, i) => {
            const at = parseAt(p.at);
            const kind: Kind = at?.kind ?? 'time';
            return (
              <div class="row schedule-row">
                <select class="input inline-select" value={kind} aria-label={tr('schedule.when')} onChange={(e) => {
                  const k = (e.target as HTMLSelectElement).value as Kind;
                  put(i, { ...p, at: k === 'time' ? '12:00' : formatAt({ kind: k, offset: at && at.kind !== 'time' ? at.offset : 0 }) });
                }}>
                  {KINDS.map((k) => <option value={k}>{tr(`schedule.${k}`)}</option>)}
                </select>
                {kind === 'time' ? (
                  <input class="input" type="time" value={at?.kind === 'time' ? p.at : ''} aria-label={tr('schedule.time')} onChange={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    if (/^\d\d:\d\d$/.test(v)) put(i, { ...p, at: v });
                  }} />
                ) : (
                  <>
                    <input class="input num" type="number" min={-MAX_SUN_OFFSET} max={MAX_SUN_OFFSET} step={5} value={at && at.kind !== 'time' ? at.offset : 0} aria-label={tr('schedule.offset')} onInput={(e) => {
                      const n = Math.round(Number((e.target as HTMLInputElement).value));
                      if (Number.isFinite(n)) put(i, { ...p, at: formatAt({ kind, offset: Math.max(-MAX_SUN_OFFSET, Math.min(MAX_SUN_OFFSET, n)) }) }, `${editKey}-off-${i}`);
                    }} />
                    <span class="muted small">{tr('schedule.offset')}</span>
                  </>
                )}
                <Icon name="arrow-right" size={14} />
                <select class="input inline-select" value={p.theme} aria-label={tr('schedule.theme')} onChange={(e) => put(i, { ...p, theme: (e.target as HTMLSelectElement).value })}>
                  {!themes.some((x) => x.id === p.theme) && <option value={p.theme}>{p.theme}</option>}
                  {themes.map((x) => <option value={x.id}>{x.name}</option>)}
                </select>
                <button class="icon-btn danger" title={tr('schedule.remove')} aria-label={tr('schedule.remove')} onClick={() => set((l) => {
                  const next = (l ?? []).filter((_, j) => j !== i);
                  return next.length ? next : undefined;
                })}>
                  <Icon name="trash-2" size={14} />
                </button>
              </div>
            );
          })}
          <button class="btn ghost small" onClick={() => set((l) => [...(l ?? []), { at: '12:00', theme: cfg.theme }])}>
            <Icon name="plus" size={13} /> {tr('schedule.add')}
          </button>
          {state && (
            <p class="small schedule-status">
              {t('schedule.now', { theme: name(state.theme) })}
              {state.next && ` · ${t('schedule.next', { time: clock(state.next.at), theme: name(state.next.theme) })}`}
            </p>
          )}
          {!state && <p class="muted small">{tr('schedule.none')}</p>}
          {!cfg.location && usesSun(value) && <p class="muted small">{t('schedule.noLocation', { sunrise: hhmm(SUN_FALLBACK.sunrise), sunset: hhmm(SUN_FALLBACK.sunset) })}</p>}
        </>
      )}
    </div>
  );
}
