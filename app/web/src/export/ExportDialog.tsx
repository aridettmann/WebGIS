// "Export…" (spec 04 feature 15): one dialog for the open AOI — what (tick boxes), formats, this variation or all,
// owner names only when ticked — giving one zip; and "Save AOI file" (a portable .aoi.json copy of the AOI).
// "Open AOI file" (All AOIs tab) creates a new AOI from such a file after showing what it will add.
import { ACCIONA_LAYOUT_NAME } from '@webgis/geometry/accionaProjects';
import { accionaShown } from '../turbines/shownLayout';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { create } from 'zustand';
import { api, errorText } from '../api';
import { aoiActions } from '../aoi/aoiActions';
import { useStore } from '../state/store';

/** Everything that can be ticked, in groups (owner, 24 Nov 2026: every piece on its own; Grid and Turbine constraints stay one). */
export const GROUPS = [
  {
    title: 'Site',
    items: [
      { id: 'boundary', label: 'Boundary' },
      { id: 'properties', label: 'Properties' },
      { id: 'other_land', label: 'Other land (drawn, split or part properties)' },
      { id: 'neighbours', label: 'Neighbouring properties' },
      { id: 'summary', label: 'Site summary (table of key numbers)' },
    ],
  },
  {
    title: 'Turbines',
    items: [
      { id: 'turbine_positions', label: 'Turbines (with ground and tip heights)' },
      { id: 'turbine_spacing', label: 'Spacing ellipses' },
      { id: 'access_tracks', label: 'Access tracks, entrances and problems' },
      { id: 'available_land', label: 'Available land' },
      { id: 'keep_outs', label: 'Keep-out areas' },
      { id: 'constraints', label: 'Turbine constraints (with a legend)' },
    ],
  },
  {
    title: 'Dwellings',
    items: [
      { id: 'dwelling_points', label: 'Dwellings' },
      { id: 'dwelling_setbacks', label: 'Dwelling setbacks' },
      { id: 'dwelling_turbines', label: 'Nearest turbine to each house' },
    ],
  },
  {
    title: 'Wetlands',
    items: [
      { id: 'wetland_areas', label: 'Wetlands' },
      { id: 'wetland_setbacks', label: 'Wetland setbacks' },
    ],
  },
  {
    title: 'Brolga',
    items: [
      { id: 'brolga_records', label: 'Brolga records' },
      { id: 'brolga_corridors', label: 'Movement corridors' },
      { id: 'brolga_flocking', label: 'Flocking areas' },
      { id: 'brolga_published', label: 'Published Brolga areas' },
    ],
  },
  {
    title: 'Environment and heritage',
    items: [
      { id: 'birds_bats', label: 'Bird and bat records' },
      { id: 'vegetation', label: 'Native vegetation' },
      { id: 'watercourses', label: 'Watercourses' },
      { id: 'heritage_sensitivity', label: 'Cultural heritage sensitivity' },
      { id: 'heritage_places', label: 'Listed heritage places' },
    ],
  },
  {
    title: 'Planning and access',
    items: [
      { id: 'planning_zones', label: 'Planning zones' },
      { id: 'planning_overlays', label: 'Planning overlays' },
      { id: 'roads', label: 'Roads' },
      { id: 'airports', label: 'Airports' },
      { id: 'telecom', label: 'Telecommunications buffer' },
    ],
  },
  { title: 'Grid', items: [{ id: 'grid', label: 'Grid (routes, substations, existing lines and stations)' }] },
  {
    title: 'Region and wind',
    items: [
      { id: 'energy_projects', label: 'Other energy projects nearby' },
      { id: 'forestry', label: 'HVP forestry' },
      { id: 'wind_rose', label: 'Wind rose (table)' },
    ],
  },
  {
    title: 'Land and notes',
    items: [
      { id: 'titles', label: 'Titles and parcel references' },
      { id: 'next_steps', label: 'Next steps' },
      { id: 'notes', label: 'Notes' },
    ],
  },
] as const;
export type PartId = (typeof GROUPS)[number]['items'][number]['id'];
const ALL = GROUPS.flatMap((g) => g.items.map((i): PartId => i.id));

/** Ticks for the people who usually ask. */
export const PACKS: { label: string; what: PartId[] }[] = [
  { label: 'Engineering', what: ['boundary', 'turbine_positions', 'turbine_spacing', 'access_tracks', 'available_land', 'constraints', 'roads', 'watercourses', 'airports', 'telecom', 'wind_rose'] },
  { label: 'Planning and environment', what: ['boundary', 'turbine_positions', 'dwelling_points', 'dwelling_turbines', 'wetland_areas', 'wetland_setbacks', 'brolga_records', 'brolga_corridors', 'brolga_flocking', 'brolga_published', 'birds_bats', 'vegetation', 'watercourses', 'heritage_sensitivity', 'heritage_places', 'planning_zones', 'planning_overlays', 'airports'] },
  { label: 'Land and community', what: ['boundary', 'properties', 'other_land', 'neighbours', 'dwelling_points', 'dwelling_turbines', 'titles', 'next_steps'] },
  { label: 'Grid', what: ['boundary', 'turbine_positions', 'grid', 'energy_projects'] },
  { label: 'Management', what: ['boundary', 'summary', 'turbine_positions', 'energy_projects'] },
];

const FORMATS = [
  { id: 'shp', label: 'Shapefile (for ArcGIS)' },
  { id: 'geojson', label: 'GeoJSON' },
  { id: 'csv', label: 'CSV tables' },
  { id: 'kmz', label: 'KMZ for Google Earth' },
  { id: 'html', label: 'HTML report' },
] as const;

interface ExportUi {
  open: boolean;
  what: PartId[];
}
export const useExport = create<ExportUi>(() => ({ open: false, what: ['boundary', 'properties'] }));
/** Opens the dialog with these boxes ticked (default: the boundary and properties). */
export const openExport = (what: PartId[] = ['boundary', 'properties']): void => useExport.setState({ open: true, what });

export function ExportDialog(): ReactElement | null {
  const { open, what } = useExport();
  const aoi = useStore((s) => s.openAoi);
  const name = useStore((s) => s.aois?.find((a) => a.id === s.openAoi?.id)?.name ?? s.openAoi?.detail?.name ?? 'AOI');
  const [formats, setFormats] = useState<string[]>(['shp']);
  const [scope, setScope] = useState<'variation' | 'all'>('variation');
  const [owners, setOwners] = useState(false);
  // The layout on screen is the one exported: a linked AOI's real turbines from RenewMap, or its own layout.
  const real = useStore((s) => accionaShown(s.turbines && s.turbines.aoiId === s.openAoi?.id ? s.turbines : null));
  useEffect(() => {
    if (open) setOwners(false); // off every time the dialog opens
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') useExport.setState({ open: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open || !aoi) return null;
  const toggle = (list: string[], id: string): string[] => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const href = `/api/aois/${aoi.id}/export?what=${what.join(',')}&formats=${formats.join(',')}&scope=${scope}${aoi.variationId ? `&vid=${aoi.variationId}` : ''}${owners ? '&owners=1' : ''}${real ? '&project=1' : ''}`;
  const multi = (aoi.detail?.variations.filter((v) => !v.binned).length ?? 1) > 1;
  return (
    <div className="dialog card export-dialog" role="dialog" aria-labelledby="export-title">
      <header className="dialog__header">
        <h2 id="export-title" className="dialog__title">
          Export {name}
        </h2>
        <p className="dialog__subtitle">One zip with a README. Preliminary prospecting information only.</p>
      </header>
      <div className="export-dialog__packs">
        <span className="field__label">For</span>
        {PACKS.map((p) => (
          <button key={p.label} type="button" className="chip" title="Ticks what this team usually needs" onClick={() => useExport.setState({ what: p.what })}>
            {p.label}
          </button>
        ))}
        <button type="button" className="link-button" onClick={() => useExport.setState({ what: ALL })}>
          all
        </button>
        <button type="button" className="link-button" onClick={() => useExport.setState({ what: [] })}>
          none
        </button>
      </div>
      <fieldset className="field export-dialog__what">
        {GROUPS.map((g) => {
          const ids = g.items.map((i): PartId => i.id);
          const on = ids.filter((id) => what.includes(id)).length;
          return (
            <div key={g.title} className="export-dialog__group">
              <label className="editor__check export-dialog__group-title">
                <input
                  type="checkbox"
                  className="checkbox"
                  aria-label={`All of ${g.title}`}
                  checked={on === ids.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < ids.length;
                  }}
                  onChange={() => useExport.setState({ what: on === ids.length ? what.filter((id) => !ids.includes(id)) : [...new Set([...what, ...ids])] })}
                />{' '}
                {g.title}
              </label>
              {g.items.map((i) => (
                <label key={i.id} className="editor__check export-dialog__item">
                  <input type="checkbox" className="checkbox" checked={what.includes(i.id)} onChange={() => useExport.setState({ what: toggle(what, i.id) as PartId[] })} /> {i.label}
                </label>
              ))}
            </div>
          );
        })}
        {what.includes('titles') && (
          <label className="editor__check export-dialog__owners">
            <input type="checkbox" className="checkbox" checked={owners} onChange={(e) => setOwners(e.target.checked)} /> Include owner names (personal information)
          </label>
        )}
      </fieldset>
      <fieldset className="field">
        <legend className="field__label">Formats</legend>
        {FORMATS.map((x) => (
          <label key={x.id} className="editor__check">
            <input type="checkbox" className="checkbox" checked={formats.includes(x.id)} onChange={() => setFormats(toggle(formats, x.id))} /> {x.label}
          </label>
        ))}
      </fieldset>
      {real && <p className="field__hint">Turbines: the {ACCIONA_LAYOUT_NAME} on screen ({real.name}). To export your own layout, pick it in Turbines first.</p>}
      {multi && (
        <fieldset className="field">
          <legend className="field__label">Scope</legend>
          <label className="editor__check">
            <input type="radio" name="export-scope" checked={scope === 'variation'} onChange={() => setScope('variation')} /> This variation
          </label>
          <label className="editor__check">
            <input type="radio" name="export-scope" checked={scope === 'all'} onChange={() => setScope('all')} /> All variations of this AOI
          </label>
        </fieldset>
      )}
      <div className="dialog__actions">
        <a className={`button button--primary${!what.length || !formats.length ? ' is-disabled' : ''}`} href={what.length && formats.length ? href : undefined} aria-disabled={!what.length || !formats.length} onClick={() => setTimeout(() => useExport.setState({ open: false }), 300)}>
          Download the zip
        </a>
        <a className="button" href={`/api/aois/${aoi.id}/aoi-file${owners ? '?owners=1' : ''}`} title="A copy of the whole AOI (every variation and version) to open in the app elsewhere; no title PDFs, no paths">
          Save AOI file
        </a>
        <button className="button button--quiet" onClick={() => useExport.setState({ open: false })}>
          Close
        </button>
      </div>
    </div>
  );
}

/** "Open AOI file…" on the All AOIs tab: read the file, show what it will add, then create a new AOI. */
export function OpenAoiFile(): ReactElement {
  const ref = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<unknown>(null);
  const [preview, setPreview] = useState<{ name: string; variations: { name: string; versions: number; properties: number; dwellings: number; turbines: number; wetlands: number; nextSteps: number }[]; ownerRows: number; note: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const read = async (f: File): Promise<void> => {
    setMessage(null);
    try {
      const body = JSON.parse(await f.text()) as unknown;
      setFile(body);
      setPreview(await api(`/api/aoi-files?dryRun=1`, { method: 'POST', body }));
    } catch (error) {
      setPreview(null);
      setMessage(error instanceof SyntaxError ? 'That file is not an AOI file (it is not JSON).' : errorText(error));
    }
  };
  return (
    <div className="open-aoi-file">
      <button className="link-button" onClick={() => ref.current?.click()}>
        Open AOI file…
      </button>
      <input
        ref={ref}
        type="file"
        hidden
        accept=".json,.aoi.json,application/json"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void read(f);
        }}
      />
      {message && <p className="notice notice--warning">{message}</p>}
      {preview && (
        <div className="notice">
          <p>
            This adds a new AOI <strong>{preview.name}</strong>:
          </p>
          <ul>
            {preview.variations.map((v, i) => (
              <li key={i}>
                {v.name}: {v.versions} version(s), {v.properties} pieces, {v.dwellings} dwelling records, {v.turbines} turbines, {v.wetlands} wetland answers, {v.nextSteps} next steps
              </li>
            ))}
          </ul>
          <p className="field__hint">{preview.note}</p>
          <button
            className="button button--primary"
            onClick={() =>
              void (async () => {
                try {
                  const made = await api<{ id: string }>(`/api/aoi-files`, { method: 'POST', body: file });
                  setPreview(null);
                  await aoiActions.loadAois();
                  aoiActions.open(made.id);
                } catch (error) {
                  setMessage(errorText(error));
                }
              })()
            }
          >
            Add this AOI
          </button>{' '}
          <button className="link-button" onClick={() => setPreview(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
