/**
 * "Report a problem": a button (Settings → General, and Activity) that opens
 * a dialog where the person says what happened, reads exactly what Kiosko
 * adds about itself (`/api/report`: versions, screens, plugins, failures,
 * the last activity, with names, addresses and keys hidden) and then copies
 * it or opens a new GitHub issue filled in. Nothing is sent on its own.
 */
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { api } from '../api.ts';
import { Icon } from '../icons.tsx';
import { errorText, t, tr } from '../i18n.ts';
import { issueBody, issueUrl } from '@kiosko/core/report-issue';
import { notify } from '../store.ts';

export function ReportButton({ class: cls = 'btn ghost small' }: { class?: string }) {
  const [open, setOpen] = useState(false);
  if (KIOSKO_DEMO) return null;
  return (
    <>
      <button type="button" class={cls} onClick={() => setOpen(true)}>
        <Icon name="bug" size={14} /> {tr('report.button')}
      </button>
      {open && <ReportDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [report, setReport] = useState<{ text: string; logs: string[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [includeLog, setIncludeLog] = useState(true);
  useEffect(() => {
    ref.current?.showModal();
    api.report().then(setReport, (err) => setFailed(errorText(err)));
  }, []);

  const parts = report ? { description, text: report.text, logs: report.logs, includeLog } : null;
  const full = parts ? issueBody(parts) : '';
  const link = parts ? issueUrl(parts) : null;
  const shortened = !!link && !!report && (!link.whole || (includeLog && link.logsKept < report.logs.length));
  const copy = (message: string) => void navigator.clipboard?.writeText(full).then(() => notify(message, 'ok'), () => undefined);

  return (
    <dialog ref={ref} class="store-dialog report-dialog" onClose={onClose}>
      <h3>{tr('report.title')}</h3>
      <p class="small">{tr('report.intro')}</p>
      <label class="field-label" for={`${id}-what`}>{tr('report.what')}</label>
      <textarea id={`${id}-what`} class="input" rows={5} placeholder={tr('report.whatHint')} value={description} onInput={(e) => setDescription((e.target as HTMLTextAreaElement).value)} />
      {failed && <div class="banner error small">{t('report.failed', { error: failed })}</div>}
      {!report && !failed && <p class="muted small"><Icon name="loader" size={13} /> {tr('report.loading')}</p>}
      {report && (
        <>
          {report.logs.length > 0 && (
            <label class="check report-log">
              <input type="checkbox" checked={includeLog} onChange={(e) => setIncludeLog((e.target as HTMLInputElement).checked)} /> {t('report.includeLog', { n: report.logs.length })}
            </label>
          )}
          <details class="report-preview" open>
            <summary>{tr('report.preview')}</summary>
            <pre class="mono">{full}</pre>
          </details>
          {shortened && <p class="small muted">{link!.whole ? t('report.trimmed', { n: link!.logsKept }) : tr('report.tooLong')}</p>}
          <p class="small muted">{tr('report.githubHint')}</p>
        </>
      )}
      <div class="dialog-actions">
        <button type="button" class="btn ghost" onClick={() => ref.current?.close()}>{tr('common.close')}</button>
        <button type="button" class="btn" disabled={!report} onClick={() => copy(tr('common.copied'))}>
          <Icon name="copy" size={14} /> {tr('common.copy')}
        </button>
        {link && description.trim() ? (
          <a class="btn primary" href={link.url} target="_blank" rel="noreferrer noopener" onClick={() => shortened && copy(tr('report.copiedFull'))}>
            <Icon name="external-link" size={14} /> {tr('report.github')}
          </a>
        ) : (
          <button type="button" class="btn primary" disabled title={tr('report.needWords')}>
            <Icon name="external-link" size={14} /> {tr('report.github')}
          </button>
        )}
      </div>
    </dialog>
  );
}
