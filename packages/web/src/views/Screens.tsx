/** Screens (physical panels): connection, resolution, rotation, burn-in care and interludes. */
import { typed } from '../forms/ime.ts';
import { useState } from 'preact/hooks';
import { ALERT_CLOSE_MS, ALERT_THRESHOLDS, TEXT_SCALE, detectedPicture, screenAlerts, type ScreenAlerts, isPortrait, newId, newScreen, panelSize, resizePages, setPanelSize, turnScreen, type DeviceConfig, type Screen } from '@kiosko/core/model';
import { api } from '../api.ts';
import { DurationInput, SchemaForm, Toggle } from '../forms/SchemaForm.tsx';
import { ThemeSchedule } from '../forms/ThemeSchedule.tsx';
import { Icon } from '../icons.tsx';
import { clock, count, deviceText, errorText, labelled, listOf, remoteGuideUrl, t, tr } from '../i18n.ts';
import { app, config, draftScreen, edit, go, lastFrame, notify, pageId, screenId, status } from '../store.ts';
import { DemoFrame, dt, exportScreen } from '../demo/ui.tsx';
import { threadText } from './Others.tsx';
import { openWizard } from '../wizard/Wizard.tsx';
import { RemoteFoundItem, RemoteSettings } from './Remote.tsx';
import { AddBrowserItem, BrowserSettings, NetworkScreensCard } from './Browser.tsx';
import type { JsonSchema, PluginDeviceInfo, RemoteFound, TapOutcome, UsbSeen } from '../api.ts';

export function Screens() {
  const cfg = config.value!;
  const add = (preset?: { width: number; height: number; name: string; device?: DeviceConfig; rotate?: number }) => {
    const s = newScreen(preset?.name ?? 'Panel', preset?.width ?? 1920, preset?.height ?? 462, preset?.device);
    // Its first page, named as the editor names a new one (newScreen's is English).
    s.pages[0]!.name = `${tr('inspector.page')} 1`;
    // The angle the panel's firmware asks for: at it, the panel is upright and the picture is the size it reports.
    if (preset?.rotate === 90 || preset?.rotate === 180 || preset?.rotate === 270) s.rotate = preset.rotate;
    edit((d) => d.screens.push(s));
    screenId.value = s.id;
    pageId.value = s.pages[0]!.id;
  };
  return (
    <div class="page-view">
      <header class="view-head">
        <div>
          <h1>{tr('screens.title')}</h1>
          <p class="muted">{tr('screens.subtitle')}</p>
        </div>
        <div class="row">
          <ImportLayout />
          <AddScreen onAdd={add} />
        </div>
      </header>
      {cfg.screens.every((s) => s.device.driver === 'virtual') && (
        <div class="banner connect-banner">
          <Icon name="usb" size={16} />
          <span>{tr('wiz.connectBanner')}</span>
          <button class="ks-button small" onClick={() => openWizard('panel')}>
            <Icon name="radar" size={14} /> {tr('wiz.connectPanel')}
          </button>
        </div>
      )}
      <div class="cards-col">
        {cfg.screens.map((s) => (
          <ScreenCard s={s} key={s.id} />
        ))}
        {!KIOSKO_DEMO && <NetworkScreensCard />}
      </div>
    </div>
  );
}

function AddScreen({ onAdd }: { onAdd: (p?: { width: number; height: number; name: string; device?: DeviceConfig; rotate?: number }) => void }) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ key: string; width: number; height: number }[] | null>(null);
  const [usbFound, setUsbFound] = useState<{ serial: string; key: string; width: number; height: number; rotate?: number; location: string; error?: string }[]>([]);
  const [remoteFound, setRemoteFound] = useState<RemoteFound[]>([]);
  const cfg = config.value!;
  return (
    <div class="add-screen">
      <button class="btn primary" onClick={() => setOpen(!open)}>
        <Icon name="plus" size={16} /> {tr('screens.add')}
      </button>
      {open && (
        <div class="popover">
          <div class="popover-title">{tr('screens.model')}</div>
          {app.value?.presets.map((p) => (
            <button class="menu-item" onClick={() => {
              onAdd(p);
              setOpen(false);
            }}>
              <PanelGlyph w={p.width} h={p.height} />
              <span>
                {p.name}
                {p.maker && !p.tested && (
                  <em class="pill" title={tr('screens.untestedHint')}>
                    {tr('screens.untested')}
                  </em>
                )}
              </span>
              <small>
                {p.width}×{p.height}
              </small>
            </button>
          ))}
          <div class="popover-sep" />
          {KIOSKO_DEMO ? (
            <>
              <button class="menu-item" disabled title={dt('discover')}>
                <Icon name="radar" size={16} /> <span>{tr('screens.detect')}</span> <small>trcc</small>
              </button>
              <div class="muted small pad">{dt('discover')}</div>
            </>
          ) : <button class="menu-item" onClick={async () => {
            const r = await api.discover();
            setFound(r.trcc);
            setUsbFound(r.usb ?? []);
            setRemoteFound(r.remote ?? []);
          }}>
            <Icon name="radar" size={16} /> <span>{tr('screens.detect')}</span> <small>USB · trcc · Wi-Fi</small>
          </button>}
          {!KIOSKO_DEMO && <AddBrowserItem onPaired={(id) => {
            screenId.value = id;
            setOpen(false);
          }} />}
          {found && !found.length && !usbFound.length && !remoteFound.length && (
            <div class="muted small pad">
              {tr('screens.noneDetected')} <a href={remoteGuideUrl()} target="_blank" rel="noreferrer">{tr('remote.guide')}</a>
            </div>
          )}
          {remoteFound.map((f) => (
            <RemoteFoundItem f={f} used={cfg.screens.find((s) => s.device.driver === 'remote' && s.device.uid === f.uid)} onPaired={(id) => {
              // The server made the screen (or keyed an existing one): show it.
              screenId.value = id;
              setOpen(false);
            }} />
          ))}
          {usbFound.map((f) => (
            <button class="menu-item" title={f.error ?? f.location} onClick={() => {
              onAdd({ width: f.width || 1920, height: f.height || 462, name: f.key, device: { driver: 'usb', ...(f.serial ? { serial: f.serial } : {}) }, ...(f.rotate !== undefined ? { rotate: f.rotate } : {}) });
              setOpen(false);
            }}>
              <Icon name="usb" size={16} /> <span>{f.key}</span>
              <small>{f.width ? `${f.width}×${f.height}` : f.error ? '⚠' : 'USB'}</small>
            </button>
          ))}
          {found?.map((f) => (
            <button class="menu-item" onClick={() => {
              onAdd({ width: f.width, height: f.height, name: f.key });
              setOpen(false);
            }}>
              <Icon name="usb" size={16} /> <span>{f.key}</span>
              <small>
                {f.width}×{f.height}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PanelGlyph({ w, h }: { w: number; h: number }) {
  const s = 26 / Math.max(w, h);
  return (
    <span class="panel-glyph">
      <span style={{ width: Math.max(4, w * s), height: Math.max(4, h * s) }} />
    </span>
  );
}

function ScreenCard({ s }: { s: Screen }) {
  const st = status.value?.screens.find((x) => x.id === s.id);
  const set = (fn: (x: Screen) => void, key?: string) => edit((d) => {
    const x = draftScreen(d, s.id);
    if (x) fn(x);
  }, key);
  const setDevice = (dev: DeviceConfig) => set((x) => (x.device = dev));
  // Sizes here are the panel's own (as presets list them and the panel reports them); the screen keeps its orientation.
  const native = panelSize(s);
  const resize = (width: number, height: number) => set((x) => setPanelSize(x, width, height));
  // Orientation is the picture's (portrait when taller than wide): some panels stand upright at 90°.
  const portrait = isPortrait(s);
  const orient = (want: boolean) => want !== portrait && set((x) => turnScreen(x, 90));
  const detected = st?.device.detected;
  const wanted = detected ? detectedPicture(detected, s.rotate) : null;
  const interludes = (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? p.interludes : []));
  const dev = s.device;
  // Kinds of screen the plugins bring (`plugin/device`): offered when there is any, or this screen uses one.
  const pluginDevices = (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? (p.devices ?? []) : []));
  const fromPlugin = dev.driver.includes('/');
  const pluginDev = fromPlugin ? pluginDevices.find((d) => d.type === dev.driver) : undefined;
  return (
    <section class="card screen-card">
      <div class="card-head">
        <PanelGlyph w={s.width} h={s.height} />
        <input class="title-input" value={s.name} {...typed((text) => set((x) => (x.name = text), `sname-${s.id}`))} aria-label={tr('screens.name')} />
        {st?.paused ? (
          <span class="status-pill paused" title={st.presence?.why ?? ''}>
            <span class="dot" /> {tr('screens.paused')}
          </span>
        ) : (
          <span class={`status-pill ${st?.device.ok ? 'ok' : 'bad'}`}>
            <span class="dot" /> {st ? deviceText(st.device) : '—'}
          </span>
        )}
        <div class="tb-spacer" />
        <button class="btn ghost small" onClick={() => {
          screenId.value = s.id;
          pageId.value = s.pages[0]?.id ?? null;
          go('editor');
        }}>
          <Icon name="pencil-ruler" size={14} /> {tr('nav.editor')}
        </button>
        {KIOSKO_DEMO ? (
          <button class="btn ghost small" onClick={() => exportScreen(s.id)}>
            <Icon name="download" size={14} /> {tr('screens.export')}
          </button>
        ) : <a class="btn ghost small" href={`/api/screens/export?id=${encodeURIComponent(s.id)}`} download>
          <Icon name="download" size={14} /> {tr('screens.export')}
        </a>}
        <Toggle checked={s.enabled} onChange={(v) => set((x) => (x.enabled = v))} />
      </div>
      <LiveThumb s={s} />
      <div class="grid-2">
        <div>
          <label class="field-label">{tr('screens.resolution')}</label>
          <div class="row">
            <select class="input" value={app.value?.presets.find((p) => p.width === native.width && p.height === native.height)?.id ?? ''} onChange={(e) => {
              const p = app.value?.presets.find((x) => x.id === (e.target as HTMLSelectElement).value);
              if (p) resize(p.width, p.height);
            }}>
              <option value="">—</option>
              {app.value?.presets.map((p) => (
                <option value={p.id}>{p.name}</option>
              ))}
            </select>
            <input class="input num" type="number" value={native.width} onChange={(e) => resize(Number((e.target as HTMLInputElement).value) || native.width, native.height)} aria-label={tr('screens.width')} />
            <span class="muted">×</span>
            <input class="input num" type="number" value={native.height} onChange={(e) => resize(native.width, Number((e.target as HTMLInputElement).value) || native.height)} aria-label={tr('screens.height')} />
          </div>
          {wanted && (wanted.width !== s.width || wanted.height !== s.height) && (
            <button class="btn ghost small warn" onClick={() => set((x) => {
              resizePages(x, wanted.width, wanted.height);
              x.width = wanted.width;
              x.height = wanted.height;
            })}>
              <Icon name="triangle-alert" size={14} /> {tr('screens.detected')}: {wanted.width}×{wanted.height}
            </button>
          )}
          <label class="field-label">{tr('screens.orientation')}</label>
          <div class="segmented">
            <button class={portrait ? '' : 'on'} onClick={() => orient(false)}>
              <Icon name="rectangle-horizontal" size={14} /> {tr('screens.landscape')}
            </button>
            <button class={portrait ? 'on' : ''} onClick={() => orient(true)}>
              <Icon name="rectangle-vertical" size={14} /> {tr('screens.portrait')}
            </button>
          </div>
          <div class="row">
            <button class="btn ghost small" onClick={() => set((x) => turnScreen(x, 180))}>
              <Icon name="refresh-cw" size={14} /> {tr('screens.flip')}
            </button>
            <span class="muted small">{labelled(tr('screens.angle'), `${s.rotate}°`)}</span>
          </div>
          <p class="muted small">{portrait ? tr('screens.portraitHelp').replace('{w}', String(s.width)).replace('{h}', String(s.height)) : tr('screens.flippedHelp')}</p>
          <label class="field-label">{tr('screens.driver')}</label>
          <div class="segmented">
            {(dev.driver === 'remote' || dev.driver === 'browser' ? (['virtual', 'usb', 'trcc', 'file', dev.driver] as const) : (['virtual', 'usb', 'trcc', 'file'] as const)).map((d) => d === 'remote' || d === 'browser' ? (
              <button class="on">
                <Icon name={d === 'remote' ? 'wifi' : 'tablet-smartphone'} size={13} /> {tr(`driver.${d}`)}
              </button>
            ) : (
              <button class={dev.driver === d ? 'on' : ''} onClick={() => setDevice(d === 'trcc' ? { driver: 'trcc', url: 'http://127.0.0.1:8099' } : d === 'usb' ? { driver: 'usb' } : d === 'file' ? { driver: 'file', dir: '~/.config/kiosko/frames/' + s.id } : { driver: 'virtual' })}>
                <Icon name={d === 'virtual' ? 'monitor' : d === 'trcc' ? 'usb' : 'file-image'} size={13} /> {tr(`driver.${d}`)}
              </button>
            ))}
            {(pluginDevices.length > 0 || fromPlugin) && (
              <button class={fromPlugin ? 'on' : ''} onClick={() => !fromPlugin && pluginDevices[0] && setDevice(pluginDeviceConfig(pluginDevices[0]))}>
                <Icon name="puzzle" size={13} /> {tr('screens.pluginDevice')}
              </button>
            )}
          </div>
          {fromPlugin && <PluginDeviceSettings dev={dev as Record<string, unknown> & { driver: string }} info={pluginDev} all={pluginDevices} setDevice={setDevice} />}
          {dev.driver === 'trcc' && (
            <div class="sub-form">
              <label class="field-label">{tr('screens.trccUrl')}</label>
              <input class="input mono" value={dev.url} onInput={(e) => setDevice({ ...dev, url: (e.target as HTMLInputElement).value })} />
              <label class="field-label">{tr('screens.tokenFile')}</label>
              <input class="input mono" value={dev.tokenFile ?? ''} placeholder="~/.aimonitor/trcc-token" onInput={(e) => setDevice({ ...dev, tokenFile: (e.target as HTMLInputElement).value || undefined })} />
              <label class="field-label">{tr('screens.serial')}</label>
              <input class="input mono" value={dev.serial ?? ''} onInput={(e) => setDevice({ ...dev, serial: (e.target as HTMLInputElement).value || undefined })} />
            </div>
          )}
          {dev.driver === 'usb' && (
            <div class="sub-form">
              <label class="field-label">{tr('screens.serial')}</label>
              <input class="input mono" value={dev.serial ?? ''} onInput={(e) => setDevice({ ...dev, serial: (e.target as HTMLInputElement).value || undefined })} />
              <p class="muted small">{tr('screens.usbHelp')}</p>
            </div>
          )}
          {dev.driver === 'remote' && <RemoteSettings s={s} link={st?.device.remote} setDevice={setDevice} />}
          {dev.driver === 'browser' && <BrowserSettings s={s} link={st?.device.browser} setDevice={setDevice} set={set} />}
          {dev.driver === 'file' && (
            <div class="sub-form">
              <label class="field-label">{tr('screens.dir')}</label>
              <input class="input mono" value={dev.dir} onInput={(e) => setDevice({ ...dev, dir: (e.target as HTMLInputElement).value })} />
              <FilePresence s={s} dev={dev} setDevice={setDevice} />
            </div>
          )}
        </div>
        <div>
          <div class="field field-row">
            <Toggle checked={s.pixelShift.enabled} onChange={(v) => set((x) => (x.pixelShift.enabled = v))} />
            <span>{tr('screens.pixelShift')}</span>
          </div>
          <div class="field field-row">
            <Toggle checked={s.sleepWhenIdle} onChange={(v) => set((x) => (x.sleepWhenIdle = v))} />
            <span>{tr('screens.sleep')}</span>
          </div>
          <label class="field-label">{tr('screens.quality')}</label>
          <div class="slider-row">
            <input type="range" min={0} max={100} value={s.jpegQuality} onInput={(e) => set((x) => (x.jpegQuality = Number((e.target as HTMLInputElement).value)), 'q')} />
            <span class="slider-value">{s.jpegQuality || 'PNG'}</span>
          </div>
          <label class="field-label">{tr('screens.maxKB')}</label>
          <div class="field field-row">
            <input class="input num" type="number" min={0} step={10} value={Math.round(s.maxBytes / 1000)} onChange={(e) => set((x) => (x.maxBytes = Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)) * 1000))} aria-label="KB" />
            <span class="muted small">{tr('screens.maxKBHelp')}</span>
          </div>
          <label class="field-label">{tr('screens.fps')}</label>
          <div class="slider-row">
            <input type="range" min={1} max={30} value={s.maxFps} onInput={(e) => set((x) => (x.maxFps = Number((e.target as HTMLInputElement).value)), 'fps')} />
            <span class="slider-value">{s.maxFps}</span>
          </div>
          <label class="field-label">{tr('screens.theme')}</label>
          <select class="input" value={s.theme ?? ''} onChange={(e) => set((x) => {
            const v = (e.target as HTMLSelectElement).value;
            if (v) x.theme = v;
            else delete x.theme;
          })}>
            <option value="">{tr('screens.themeAuto')}</option>
            {(app.value?.themes ?? []).map((th) => <option value={th.id}>{th.name}</option>)}
          </select>
          <p class="muted small field-hint">{tr('screens.themeAutoHelp')}</p>
          <ThemeSchedule
            value={s.themeSchedule}
            set={(fn, key) => set((x) => {
              const v = fn(x.themeSchedule);
              if (v) x.themeSchedule = v;
              else delete x.themeSchedule;
            }, key)}
            cfg={config.value!}
            screen={s}
            limited={!!pluginDev?.capabilities?.color && pluginDev.capabilities.color.kind !== 'rgb'}
            themes={app.value?.themes ?? []}
            editKey={`ts-${s.id}`}
          />
          {pluginDev?.capabilities?.color && pluginDev.capabilities.color.kind !== 'rgb' && (
            <>
              <label class="field-label">{tr('screens.dither')}</label>
              <select class="input" value={s.dither ?? ''} onChange={(e) => set((x) => {
                const v = (e.target as HTMLSelectElement).value as NonNullable<Screen['dither']> | '';
                if (v) x.dither = v;
                else delete x.dither;
              })}>
                {(['', 'ordered', 'floyd-steinberg', 'atkinson', 'none'] as const).map((d) => <option value={d}>{tr(`dither.${d || 'auto'}`)}</option>)}
              </select>
            </>
          )}
          <label class="field-label">{tr('screens.reading')}</label>
          <div class="segmented">
            {(['near', 'normal', 'far'] as const).map((d) => (
              <button class={(s.readingDistance ?? 'normal') === d ? 'on' : ''} onClick={() => set((x) => (d === 'normal' ? delete x.readingDistance : (x.readingDistance = d)), 'reading')}>
                {tr(`reading.${d}`)}
              </button>
            ))}
          </div>
          <p class="muted small field-hint">{tr('screens.readingHint')}</p>
          <label class="field-label">{tr('screens.textScale')}</label>
          <div class="slider-row">
            <input type="range" min={TEXT_SCALE.min} max={TEXT_SCALE.max} step={TEXT_SCALE.step} value={s.textScale ?? 1} onInput={(e) => set((x) => {
              const v = Number((e.target as HTMLInputElement).value);
              if (Math.abs(v - 1) < 0.001) delete x.textScale;
              else x.textScale = v;
            }, 'text-scale')} />
            <span class="slider-value">{(s.textScale ?? 1).toFixed(2)}×</span>
          </div>
          <span class="muted small">{tr('screens.textScaleHint')}</span>
          {!(app.value?.presets ?? []).some((p) => (p.width === s.width && p.height === s.height) || (p.width === s.height && p.height === s.width)) && (
            <>
              <label class="field-label">{tr('screens.diagonal')}</label>
              <input class="input num" type="number" min={0.5} max={60} step={0.01} value={s.diagonalIn ?? ''} onInput={(e) => set((x) => {
                const v = Number((e.target as HTMLInputElement).value);
                if (v > 0) x.diagonalIn = v;
                else delete x.diagonalIn;
              }, 'diagonal')} aria-label={tr('screens.diagonal')} />
              <span class="muted small">{tr('screens.diagonalHint')}</span>
            </>
          )}
          <label class="field-label">{tr('screens.thread')}</label>
          <div class="segmented">
            {(
              [
                [undefined, tr('screens.threadAuto')],
                ['always', tr('screens.threadAlways')],
                ['never', tr('screens.threadNever')],
              ] as const
            ).map(([v, l]) => (
              <button class={s.thread === v ? 'on' : ''} onClick={() => set((x) => (v ? (x.thread = v) : delete x.thread), 'thread')}>
                {l}
              </button>
            ))}
          </div>
          <span class="muted small">{tr('screens.threadHint')}</span>
          {st && (
            <div class="muted small">
              {count('screens.frames', st.device.framesSent)}
              {st.lastFrameAt ? ` · ${clock(st.lastFrameAt, { seconds: true })}` : ''}
              {st.frames && st.frames.frames > 0 && (
                <div>{t('screens.live', { fps: st.frames.fps, paint: Math.round(st.frames.paintMs), encode: Math.round(st.frames.encodeMs) })}</div>
              )}
              {st.thread && !KIOSKO_DEMO && <div>{threadText(st.thread)}</div>}
            </div>
          )}
        </div>
      </div>
      <h3>
        <Icon name="siren" size={15} /> {tr('screens.alerts')}
      </h3>
      <AlertSettings s={s} set={set} />
      <h3>
        <Icon name="clapperboard" size={15} /> {tr('screens.interludes')}
      </h3>
      <p class="muted small">{tr('screens.interludesHint')}</p>
      {s.interludes.map((slot) => {
        const def = interludes.find((i) => i.type === slot.type);
        const setSlot = (fn: (x: Screen['interludes'][number]) => void, key?: string) => set((x) => {
          const sl = x.interludes.find((y) => y.id === slot.id);
          if (sl) fn(sl);
        }, key);
        return (
          <div class="interlude-row">
            <Toggle checked={slot.enabled} onChange={(v) => setSlot((x) => (x.enabled = v))} />
            <div class="interlude-name">
              <Icon name={def?.icon ?? 'film'} size={15} /> {def?.name ?? slot.type}
            </div>
            <span class="muted small">{tr('screens.every')}</span>
            <DurationInput value={slot.everyMs} min={60_000} onChange={(v) => setSlot((x) => (x.everyMs = v), `ev-${slot.id}`)} />
            <span class="muted small">{tr('screens.maxSeconds')}</span>
            <input class="input num" type="number" min={1} max={600} value={slot.maxSeconds} onChange={(e) => setSlot((x) => (x.maxSeconds = Number((e.target as HTMLInputElement).value) || 30))} />
            {KIOSKO_DEMO ? (
              <button class="btn ghost small" disabled title={dt('interlude')}>
                <Icon name="play" size={14} /> {tr('screens.play')}
              </button>
            ) : <button class="btn ghost small" onClick={() => {
              void api.playInterlude(s.id, slot.id);
              notify(tr('stage.interlude'));
            }}>
              <Icon name="play" size={14} /> {tr('screens.play')}
            </button>}
            <button class="icon-btn danger" onClick={() => set((x) => (x.interludes = x.interludes.filter((y) => y.id !== slot.id)))}>
              <Icon name="trash-2" size={14} />
            </button>
            {def?.options && Object.keys(def.options.properties ?? {}).length > 0 && (
              <div class="interlude-options">
                <SchemaForm schema={def.options} value={slot.options} onChange={(v) => setSlot((x) => (x.options = v), `io-${slot.id}`)} />
              </div>
            )}
          </div>
        );
      })}
      {interludes.length > 0 && (
        <select class="input inline-select" value="" onChange={(e) => {
          const type = (e.target as HTMLSelectElement).value;
          if (type) set((x) => x.interludes.push({ id: newId('interlude'), type, enabled: true, everyMs: 15 * 60_000, maxSeconds: 30, options: {} }));
        }}>
          <option value="">+ {tr('screens.addInterlude')}</option>
          {interludes.map((i) => (
            <option value={i.type}>{i.name}</option>
          ))}
        </select>
      )}
      <div class="card-foot">
        <button class="btn ghost small danger" onClick={() => {
          if (!confirm(tr('confirm.deleteScreen'))) return;
          edit((d) => (d.screens = d.screens.filter((x) => x.id !== s.id)));
          if (screenId.value === s.id) screenId.value = null;
        }}>
          <Icon name="trash-2" size={14} /> {tr('screens.delete')}
        </button>
      </div>
    </section>
  );
}

/** A screen's alerts: from which level they take it over, its quiet hours, and a test. */
function AlertSettings({ s, set }: { s: Screen; set: (fn: (x: Screen) => void, key?: string) => void }) {
  const a = screenAlerts(s);
  const [level, setLevel] = useState<'info' | 'warn' | 'critical'>('critical');
  // Only what differs from the defaults is kept (every level, no quiet hours, info and warn closing at 15 min).
  const put = (fn: (x: ScreenAlerts) => void, key?: string) => set((x) => {
    const next: ScreenAlerts = screenAlerts(x);
    fn(next);
    if (next.closeAfterMs === ALERT_CLOSE_MS) delete next.closeAfterMs;
    if (!next.criticalCloseAfterMs) delete next.criticalCloseAfterMs;
    if (next.minLevel === 'info' && Object.keys(next).length === 1) delete x.alerts;
    else x.alerts = next;
  }, key);
  const quiet = a.quiet ?? { start: '22:00', end: '07:00' };
  return (
    <div class="alert-settings">
      <p class="muted small">{tr('screens.alertsHint')}</p>
      <div class="segmented" role="radiogroup" aria-label={tr('screens.alerts')}>
        {ALERT_THRESHOLDS.map((l) => (
          <button class={`lvl-${l} ${a.minLevel === l ? 'on' : ''}`} role="radio" aria-checked={a.minLevel === l} onClick={() => put((x) => (x.minLevel = l))}>
            {tr(`level.${l}`)}
          </button>
        ))}
      </div>
      {a.minLevel === 'off' && <span class="muted small">{tr('screens.alertsOff')}</span>}
      <div class="field field-row">
        <Toggle checked={!!a.quiet} onChange={(v) => put((x) => (v ? (x.quiet = quiet) : delete x.quiet))} />
        <span>{tr('screens.quiet')}</span>
        {a.quiet && (
          <>
            <span class="muted small">{tr('screens.quietFrom')}</span>
            <input class="input" type="time" value={quiet.start} aria-label={`${tr('screens.quiet')} · ${tr('screens.quietFrom')}`} onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              if (/^\d\d:\d\d$/.test(v) && v !== quiet.end) put((x) => (x.quiet = { ...quiet, start: v }));
            }} />
            <span class="muted small">{tr('screens.quietTo')}</span>
            <input class="input" type="time" value={quiet.end} aria-label={`${tr('screens.quiet')} · ${tr('screens.quietTo')}`} onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              if (/^\d\d:\d\d$/.test(v) && v !== quiet.start) put((x) => (x.quiet = { ...quiet, end: v }));
            }} />
          </>
        )}
      </div>
      <div class="field field-row">
        <Toggle checked={a.closeAfterMs > 0} onChange={(v) => put((x) => (x.closeAfterMs = v ? ALERT_CLOSE_MS : 0))} />
        <span>{tr('screens.closeAfter')}</span>
        {a.closeAfterMs > 0 && <DurationInput value={a.closeAfterMs} min={60_000} onChange={(v) => put((x) => (x.closeAfterMs = v), 'alert-close')} />}
      </div>
      <div class="field field-row">
        <Toggle checked={a.criticalCloseAfterMs > 0} onChange={(v) => put((x) => (x.criticalCloseAfterMs = v ? 60 * 60_000 : 0))} />
        <span>{tr('screens.criticalCloseAfter')}</span>
        {a.criticalCloseAfterMs > 0 && <DurationInput value={a.criticalCloseAfterMs} min={60_000} onChange={(v) => put((x) => (x.criticalCloseAfterMs = v), 'alert-close-critical')} />}
      </div>
      <p class="muted small">{tr('screens.closeAfterHint')}</p>
      <div class="row">
        <select class="input inline-select" value={level} onChange={(e) => setLevel((e.target as HTMLSelectElement).value as typeof level)} aria-label={tr('screens.testAlert')}>
          {(['info', 'warn', 'critical'] as const).map((l) => (
            <option value={l}>{tr(`level.${l}`)}</option>
          ))}
        </select>
        {KIOSKO_DEMO ? (
          <button class="btn ghost small" disabled title={dt('alert')}>
            <Icon name="siren" size={14} /> {tr('screens.testAlert')}
          </button>
        ) : <button class="btn ghost small test-alert" onClick={async () => {
          try {
            await api.testAlert(s.id, level);
            notify(tr('screens.testAlertSent'), 'ok');
          } catch (err) {
            notify(errorText(err), 'error');
          }
        }}>
          <Icon name="siren" size={14} /> {tr('screens.testAlert')}
        </button>}
        <span class="muted small">{tr('screens.testAlertHint')}</span>
      </div>
    </div>
  );
}

/** What the panel is showing right now, refreshed with every new frame. With "Tap", a click taps the screen there. */
function LiveThumb({ s }: { s: Screen }) {
  const f = lastFrame.value[s.id];
  const st = status.value?.screens.find((x) => x.id === s.id);
  const at = f?.at ?? st?.lastFrameAt ?? null;
  const [tapping, setTapping] = useState(false);
  const [mine, setMine] = useState<TapOutcome | null>(null);
  // The last tap, the editor's or a finger's on the screen, for a few seconds.
  const last = [mine, st?.touch?.last ?? null].filter((x): x is TapOutcome => !!x).sort((a, b) => b.at - a.at)[0];
  const shown = last && Date.now() - last.at < 8000 ? last : null;
  const tap = async (e: MouseEvent) => {
    const img = e.currentTarget as HTMLImageElement;
    const r = img.getBoundingClientRect();
    if (!tapping || !at || !r.width || !r.height) return;
    try {
      const o = await api.tap(s.id, ((e.clientX - r.left) / r.width) * (img.naturalWidth || s.width), ((e.clientY - r.top) / r.height) * (img.naturalHeight || s.height), at);
      setMine(o.outcome);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };
  return (
    // A portrait panel stays at most 420 px tall, so the settings under it stay in view.
    <div class={`live-thumb${tapping ? ' tapping' : ''}`} style={{ aspectRatio: `${s.width} / ${s.height}`, maxWidth: s.width >= s.height ? '100%' : `${Math.round(Math.min(320, (420 * s.width) / s.height))}px` }}>
      {KIOSKO_DEMO ? <DemoFrame screen={s} pageId={f?.pageId} at={at} /> : at ? <img src={api.liveFrameUrl(s.id, at)} alt="" onClick={(e) => void tap(e)} /> : <div class="panel-loading" />}
      {!KIOSKO_DEMO && at && (
        <button class={`btn small live-tap${tapping ? ' on' : ''}`} aria-pressed={tapping} title={tr('tap.toggleHint')} onClick={() => setTapping(!tapping)}>
          <Icon name="pointer" size={13} /> {tr('tap.toggle')}
        </button>
      )}
      {shown && <span class="live-tapped">{tapText(shown, s)}</span>}
      {f?.alert && <span class="live-badge alert"><Icon name="siren" size={13} /> {tr('stage.alert')}</span>}
      {f?.interlude && <span class="live-badge"><Icon name="clapperboard" size={13} /> {tr('stage.interlude')}</span>}
      {f?.sleeping && <span class="live-badge"><Icon name="moon" size={13} /> {tr('stage.sleeping')}</span>}
      {status.value?.screens.find((x) => x.id === s.id)?.paused && <span class="live-badge"><Icon name="usb" size={13} /> {tr('screens.paused')}</span>}
    </div>
  );
}

/** What a tap did, in a few words: the page or widget it went to by name. */
function tapText(o: TapOutcome, s: Screen): string {
  const page = (id: string | undefined) => s.pages.find((p) => p.id === id)?.name || id || '';
  const widget = (id: string | undefined) => {
    const w = s.pages.flatMap((p) => p.tiles.flatMap((t) => t.widgets)).find((x) => x.id === id);
    return w?.title || w?.type.split('/').pop() || id || '';
  };
  const to = o.result === 'page' ? page(o.to) : widget(o.to);
  if (o.back && (o.result === 'page' || o.result === 'stack')) return t('tap.back', { to });
  if (o.result === 'page') return t('tap.page', { to });
  if (o.result === 'stack') return t('tap.stack', { to });
  // The widget answered: another view, back to its own, fresh data, or simply taken.
  if (o.result === 'widget') return t(o.view === 'set' ? 'tap.widgetView' : o.view === 'cleared' ? 'tap.widgetBack' : o.refresh ? 'tap.widgetRefresh' : 'tap.widget', { to });
  if (o.result === 'alert') return tr(o.confirm ? 'tap.confirm' : 'tap.alert');
  if (o.result === 'wake') return tr('tap.wake');
  if (o.result === 'interlude') return tr('tap.interlude');
  if (o.why === 'settle') return tr('tap.settle');
  if (o.why === 'onePage') return tr('tap.onePage');
  if (o.why === 'off') return tr('tap.off');
  if (o.why === 'failed') return tr('tap.failed');
  if (o.why === 'tapping') return tr('tap.tapping');
  return tr('tap.ignored');
}

type FileDevice = Extract<DeviceConfig, { driver: 'file' }>;

/**
 * A Frame file screen's `presence`: how Kiosko knows its sender's panel is
 * plugged in, so the screen is paused (no CPU) while it isn't. "Detect
 * serials" lists the USB devices with that VID:PID, read only, and fills the
 * serial; the ones other screens already use say so.
 */
function FilePresence({ s, dev, setDevice }: { s: Screen; dev: FileDevice; setDevice: (d: DeviceConfig) => void }) {
  const [found, setFound] = useState<UsbSeen[] | null>(null);
  const [busy, setBusy] = useState(false);
  const pr = dev.presence;
  type Presence = NonNullable<FileDevice['presence']>;
  const set = (next: Presence | undefined) => {
    const { presence: _, ...rest } = dev;
    setDevice(next && Object.keys(next).length ? { ...rest, presence: next } : rest);
  };
  /** The presence with one probe set, or taken out (not left as undefined). */
  const withProbe = <K extends keyof Presence>(k: K, v: Presence[K] | undefined): Presence => {
    const { [k]: _, ...rest } = pr ?? {};
    return v === undefined ? rest : { ...rest, [k]: v };
  };
  const usb = pr?.usb;
  const hb = pr?.heartbeat;
  const others = (config.value?.screens ?? []).filter((x) => x.id !== s.id);
  const usedBy = (serial: string) => others.find((x) => x.device.driver === 'file' && x.device.presence?.usb?.serial === serial)?.name;
  const detect = async () => {
    if (!usb) return;
    setBusy(true);
    try {
      const r = await api.usbDevices(usb.vendorId, usb.productId);
      setFound(r.devices);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div class="field field-row">
        <Toggle checked={!!pr} onChange={(v) => set(v ? { usb: { vendorId: '0416', productId: '5408' } } : undefined)} />
        <span>{tr('screens.presence')}</span>
      </div>
      {pr && (
        <>
          <p class="muted small">{tr('screens.presenceHelp')}</p>
          <div class="field field-row">
            <Toggle checked={!!usb} onChange={(v) => set(withProbe('usb', v ? { vendorId: '0416', productId: '5408' } : undefined))} />
            <span>{tr('screens.presenceUsb')}</span>
          </div>
          {usb && (
            <>
              <div class="row">
                <input class="input mono num" value={usb.vendorId} aria-label="VID" maxLength={6} onInput={(e) => set({ ...pr, usb: { ...usb, vendorId: (e.target as HTMLInputElement).value.trim() } })} />
                <span class="muted">:</span>
                <input class="input mono num" value={usb.productId} aria-label="PID" maxLength={6} onInput={(e) => set({ ...pr, usb: { ...usb, productId: (e.target as HTMLInputElement).value.trim() } })} />
              </div>
              <label class="field-label">{tr('screens.serial')}</label>
              <div class="row">
                <input class="input mono" value={usb.serial ?? ''} onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value.trim();
                  const { serial: _, ...rest } = usb;
                  set({ ...pr, usb: v ? { ...rest, serial: v } : rest });
                }} />
                {!KIOSKO_DEMO && (
                  <button class="btn ghost small" disabled={busy} onClick={() => void detect()}>
                    <Icon name="usb" size={14} /> {tr('screens.detectSerials')}
                  </button>
                )}
              </div>
              {found && !found.length && <p class="muted small">{t('screens.noUsbDevices', { id: `${usb.vendorId}:${usb.productId}` })}</p>}
              {found && found.length > 0 && (
                <div class="menu-list">
                  {found.map((d) => {
                    const by = d.serial ? usedBy(d.serial) : undefined;
                    return (
                      <button class={`menu-item ${d.serial && d.serial === usb.serial ? 'on' : ''}`} disabled={!d.serial} title={d.error ?? d.location} onClick={() => d.serial && set({ ...pr, usb: { ...usb, serial: d.serial } })}>
                        <Icon name="usb" size={14} /> <span class="mono">{d.serial ?? '?'}</span>
                        <small>{[d.location, by && t('screens.serialUsedBy', { screen: by })].filter(Boolean).join(' · ')}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              <p class="muted small">{tr('screens.presenceUsbHelp')}</p>
            </>
          )}
          <div class="field field-row">
            <Toggle checked={!!hb} onChange={(v) => set(withProbe('heartbeat', v ? { path: '.heartbeat' } : undefined))} />
            <span>{tr('screens.presenceHeartbeat')}</span>
          </div>
          {hb && (
            <>
              <div class="row">
                <input class="input mono" value={hb.path} onInput={(e) => set({ ...pr, heartbeat: { ...hb, path: (e.target as HTMLInputElement).value } })} />
                <span class="muted small">{tr('screens.presenceMaxAge')}</span>
                <input class="input num" type="number" min={1} step={1} value={Math.round((hb.maxAgeMs ?? 5000) / 1000)} onChange={(e) => {
                  const v = Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 5));
                  const { maxAgeMs: _, ...rest } = hb;
                  set({ ...pr, heartbeat: v === 5 ? rest : { ...rest, maxAgeMs: v * 1000 } });
                }} />
              </div>
              <p class="muted small">{tr('screens.presenceHeartbeatHelp')}</p>
            </>
          )}
          {pr.command && <p class="muted small mono">{t('screens.presenceCommand', { cmd: pr.command.argv.join(' ') })}</p>}
        </>
      )}
    </>
  );
}

/** Re-ids everything so an imported layout never collides with what's there. */
function freshIds(s: Screen): Screen {
  const copy = JSON.parse(JSON.stringify(s)) as Screen;
  copy.id = newId('screen');
  for (const p of copy.pages) {
    const old = p.id;
    p.id = newId('page');
    if (copy.pinnedPage === old) copy.pinnedPage = p.id;
    for (const t of p.tiles) {
      t.id = newId('tile');
      for (const w of t.widgets) w.id = newId('w');
    }
  }
  for (const i of copy.interludes ?? []) i.id = newId('interlude');
  return copy;
}

function ImportLayout() {
  return (
    <label class="btn ghost" title={tr('screens.importHint')}>
      <Icon name="upload" size={16} /> {tr('screens.import')}
      <input type="file" accept="application/json,.json" hidden onChange={async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        (e.target as HTMLInputElement).value = '';
        if (!file) return;
        try {
          const j = JSON.parse(await file.text()) as { kiosko?: string; screen?: Screen };
          if (j.kiosko !== 'screen' || !j.screen?.pages) throw new Error(tr('screens.importBad'));
          const s = freshIds({ ...j.screen, device: { driver: 'virtual' }, enabled: true });
          edit((d) => d.screens.push(s));
          screenId.value = s.id;
          pageId.value = s.pages[0]?.id ?? null;
          const missing = [...new Set(s.pages.flatMap((p) => p.tiles.flatMap((t) => t.widgets.map((w) => w.type))))].filter((t) => !app.value?.catalog.some((c) => c.widgets.some((w) => w.type === t)));
          notify(missing.length ? t('screens.importMissing', { list: listOf(missing) }) : tr('screens.imported'), missing.length ? 'error' : 'ok');
        } catch (err) {
          notify(errorText(err), 'error');
        }
      }} />
    </label>
  );
}

/** A new screen config for a plugin's device: its driver and its options' defaults. */
function pluginDeviceConfig(d: PluginDeviceInfo): DeviceConfig {
  const props = (d.options as { properties?: Record<string, { default?: unknown }> } | null)?.properties ?? {};
  const defaults = Object.fromEntries(Object.entries(props).flatMap(([k, v]) => (v.default === undefined ? [] : [[k, v.default]])));
  return { ...defaults, driver: d.type as `${string}/${string}` };
}

/** What a plugin's device shows, in words. */
function colorsText(c: NonNullable<PluginDeviceInfo['capabilities']>['color']): string | null {
  if (!c || c.kind === 'rgb') return null;
  if (c.kind === 'mono') return tr('screens.colorsMono');
  if (c.kind === 'gray') return t('screens.colorsGray', { n: c.levels });
  return t('screens.colorsPalette', { n: c.colors.length });
}

/** A screen from a plugin: which kind, what it shows, and its options (the plugin's schema). */
function PluginDeviceSettings({ dev, info, all, setDevice }: { dev: Record<string, unknown> & { driver: string }; info: PluginDeviceInfo | undefined; all: PluginDeviceInfo[]; setDevice: (d: DeviceConfig) => void }) {
  const { driver, ...options } = dev;
  const colors = colorsText(info?.capabilities?.color);
  return (
    <div class="sub-form">
      <select class="input" value={driver} onChange={(e) => {
        const d = all.find((x) => x.type === (e.target as HTMLSelectElement).value);
        if (d) setDevice(pluginDeviceConfig(d));
      }}>
        {!info && <option value={driver}>{driver}</option>}
        {all.map((d) => <option value={d.type}>{d.name}</option>)}
      </select>
      {info ? (
        <>
          {info.description && <p class="muted small">{info.description}</p>}
          {colors && <p class="muted small">{labelled(tr('screens.colors'), colors)}</p>}
          {info.capabilities?.mode === 'pull' && <p class="muted small">{tr('screens.pull')}</p>}
          {info.options && <SchemaForm schema={info.options as JsonSchema} value={options} idPrefix={`dev-${driver}`} onChange={(v) => setDevice({ ...v, driver: driver as `${string}/${string}` })} />}
        </>
      ) : (
        <p class="muted small">{t('device.pluginMissing', { driver })}</p>
      )}
    </div>
  );
}
