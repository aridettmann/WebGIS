// The AOI panel's version history: folded every time an AOI is opened (owner, 21 Nov 2026); the heading opens it.
// Each save shows the person's name when they have given it (7 Dec 2026), and owner changes are listed in time order
// with the versions.
import type { ReactElement } from 'react';
import { aoiTypeLabel, readAoiType } from '@webgis/geometry/aoiType';
import type { AoiDetail, OwnerChange, ProjectChange, TypeChange, VersionEntry } from './types';

const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export type HistoryEntry =
  | { kind: 'version'; at: string; v: VersionEntry }
  | { kind: 'owner'; at: string; c: OwnerChange }
  | { kind: 'type'; at: string; t: TypeChange }
  | { kind: 'project'; at: string; p: ProjectChange };

/** Versions, owner and type changes, newest first (a change after the version it followed). */
export function historyEntries(versions: readonly VersionEntry[], changes: readonly OwnerChange[], typeChanges: readonly TypeChange[] = [], projectChanges: readonly ProjectChange[] = []): HistoryEntry[] {
  const all: HistoryEntry[] = [
    ...versions.map((v) => ({ kind: 'version' as const, at: v.savedAt, v })),
    ...changes.map((c) => ({ kind: 'owner' as const, at: c.at, c })),
    ...typeChanges.map((t) => ({ kind: 'type' as const, at: t.at, t })),
    ...projectChanges.map((p) => ({ kind: 'project' as const, at: p.at, p })),
  ];
  return all.map((e, i) => ({ e, i })).sort((a, b) => b.e.at.localeCompare(a.e.at) || b.i - a.i).map(({ e }) => e);
}

export const ownerChangeText = (c: OwnerChange): string => `Owner: ${c.to?.name ?? 'back to the creator'}`;
export const typeChangeText = (t: TypeChange): string => `Type: ${aoiTypeLabel(readAoiType(t.to))}`;
export const projectChangeText = (p: ProjectChange): string => `ACCIONA project: ${p.to?.name ?? 'none'}`;

export function History({ detail, variationId }: { detail: AoiDetail | null; variationId: string | null }): ReactElement | null {
  const versions = detail?.variations.find((v) => v.id === variationId)?.versions ?? [];
  if (versions.length === 0) return null;
  const entries = historyEntries(versions, detail?.ownerChanges ?? [], detail?.typeChanges ?? [], detail?.projectChanges ?? []);
  return (
    <details className="history">
      <summary>Version history ({versions.length})</summary>
      <ol className="history__list">
        {entries.map((e) =>
          e.kind === 'version' ? (
            <li key={`v${e.v.version}`}>
              <span className="history__version">v{e.v.version}</span>
              <span className="history__label">{e.v.label}</span>
              <span className="history__who">
                {e.v.savedByName ?? e.v.savedBy}, {when(e.v.savedAt)}
              </span>
            </li>
          ) : e.kind === 'type' ? (
            <li key={`t${e.at}`} className="history__owner">
              <span className="history__version">·</span>
              <span className="history__label">{typeChangeText(e.t)}</span>
              <span className="history__who">
                {e.t.byName ?? e.t.by}, {when(e.at)}
              </span>
            </li>
          ) : e.kind === 'project' ? (
            <li key={`p${e.at}`} className="history__owner">
              <span className="history__version">·</span>
              <span className="history__label">{projectChangeText(e.p)}</span>
              <span className="history__who">
                {e.p.byName ?? e.p.by}, {when(e.at)}
              </span>
            </li>
          ) : (
            <li key={`o${e.at}`} className="history__owner">
              <span className="history__version">·</span>
              <span className="history__label">{ownerChangeText(e.c)}</span>
              <span className="history__who">
                {e.c.byName ?? e.c.by}, {when(e.at)}
              </span>
            </li>
          ),
        )}
      </ol>
    </details>
  );
}
