/**
 * What a plugin says it costs to run (`resources`, plugin point 26): on its
 * card in the Plugins page, always; and, when a widget is added, a warning
 * only if this machine is short of memory for it (resources-fit.ts).
 */
import type { ResourcesInfo } from './api.ts';
import { Icon } from './icons.tsx';
import { labelled, sentences, t, tr } from './i18n.ts';
import { declaredMb, tightOn } from './resources-fit.ts';
import { notify, status, widgets } from './store.ts';

/** Its memory and processor, as chips; its note under them. Nothing when it declares nothing. */
export function Resources({ r }: { r: ResourcesInfo | undefined }) {
  if (!r || (r.memoryMb === undefined && !r.cpu && !r.note)) return null;
  const help = sentences(tr('res.help'), r.note ?? '');
  return (
    <div class="plugin-perms plugin-resources">
      {r.memoryMb !== undefined && (
        <span class="perm-chip" title={help}>
          <Icon name="memory-stick" size={12} /> {labelled(tr('res.memory'), t('res.memoryValue', { mb: r.memoryMb }))}
        </span>
      )}
      {r.cpu && (
        <span class="perm-chip" title={help}>
          <Icon name="cpu" size={12} /> {tr(`res.cpu.${r.cpu}`)}
        </span>
      )}
      {r.note && <span class="muted small resources-note">{r.note}</span>}
    </div>
  );
}

// Said once per widget while the editor is open: adding it again says nothing new.
const warned = new Set<string>();

/** When a widget is added: says so if this machine has less free memory than it may need (nothing on one with plenty). */
export function warnIfTight(type: string): void {
  if (KIOSKO_DEMO || warned.has(type)) return;
  const w = widgets.value.get(type);
  if (!w) return;
  const mb = declaredMb(w);
  const tight = tightOn(mb, status.value?.machine);
  if (!tight) return;
  warned.add(type);
  notify(t('res.tight', { widget: w.name, mb: mb!, free: tight.freeMb }), 'warn');
}
