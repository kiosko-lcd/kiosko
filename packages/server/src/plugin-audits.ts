/**
 * The audit (core's plugin-audit.ts) of the third-party plugins loaded, for
 * the Plugins page's badge: read once per build of a plugin (its entry
 * file's modification time), since reading a bundle takes a few tens of
 * milliseconds and the editor asks for its state often. Kiosko's own plugins
 * (built in or official) are not audited here: the store's index and their
 * tests do it.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { auditPlugin, type AuditFinding, type AuditKind, type AuditReport } from '@kiosko/core';

/** What the editor shows of an audit. */
export interface CatalogAudit {
  /** The kinds it uses without declaring (a warning each). */
  undeclared: AuditKind[];
  /** The kinds it uses, declared or not (not counting what is only possible). */
  uses: AuditKind[];
  /** Each finding, short: what, how sure, about what. */
  findings: Pick<AuditFinding, 'kind' | 'status' | 'level' | 'confidence' | 'message' | 'items'>[];
}

export function catalogAudit(r: Pick<AuditReport, 'findings' | 'undeclared'>): CatalogAudit {
  return {
    undeclared: r.undeclared,
    uses: [...new Set(r.findings.filter((f) => f.status !== 'note' && f.status !== 'allowed' && f.confidence !== 'low').map((f) => f.kind))],
    findings: r.findings.map((f) => ({ kind: f.kind, status: f.status, level: f.level, confidence: f.confidence, message: f.message, items: f.items.slice(0, 8) })),
  };
}

/** What changes when a plugin is rebuilt or updated: its package.json and its entry file. */
function buildKey(folder: string): string | null {
  const mtime = (p: string) => {
    try {
      return statSync(p).mtimeMs;
    } catch {
      return 0;
    }
  };
  try {
    statSync(folder);
  } catch {
    return null;
  }
  let entry = 'index.js';
  try {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { main?: string; kiosko?: { plugin?: string } };
    entry = pkg.kiosko?.plugin ?? pkg.main ?? entry;
  } catch {
    /* no package.json: index.js */
  }
  return `${mtime(join(folder, 'package.json'))}:${mtime(join(folder, entry))}`;
}

/** Audits by plugin folder, kept while its entry file stays the same. */
export class PluginAudits {
  private readonly cache = new Map<string, { key: string; audit: CatalogAudit | null }>();
  private readonly run: (dir: string) => Pick<AuditReport, 'findings' | 'undeclared'>;

  constructor(run: (dir: string) => Pick<AuditReport, 'findings' | 'undeclared'> = (dir) => auditPlugin(dir)) {
    this.run = run;
  }

  /** The audit of the plugin in `folder` (null when it can't be read). */
  of(folder: string): CatalogAudit | null {
    const key = buildKey(folder);
    if (key === null) return null;
    const hit = this.cache.get(folder);
    if (hit && hit.key === key) return hit.audit;
    let audit: CatalogAudit | null = null;
    try {
      audit = catalogAudit(this.run(folder));
    } catch {
      audit = null;
    }
    this.cache.set(folder, { key, audit });
    return audit;
  }

  /** Forget one (reloaded, removed). */
  forget(folder: string): void {
    this.cache.delete(folder);
  }
}
