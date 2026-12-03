// The Landowners section (docs/spec/05-section-rethink.md "Landowners (with Contact details folded in)"): the answer
// in words ("54 properties · 31 owners known · 9 titles to get"), the owner groups list, one property page at a time
// (parcels with SPIs, titles, owners, notes, links, files, contacts — all saving by themselves), "Get titles" (the
// order list for Terrain, then "Add what you bought"), and under More: alternative references, plan list, research
// import and the titles export. The app never buys anything. Personal information: shown here, never logged.
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { CONTACT_STATUSES, RESEARCH_STATUSES, cleanOwners, type Contact } from '@webgis/geometry/titles';
import { formatHa } from '../aoi/AoiRow';
import { landownerActions, saveText, useLandowners, type ImportResult, type PropertyRow, type ResearchRecord, type TitleSummary } from './landownerActions';
import { ownerGroups, titleColour } from './landownerMap';
import { importPreview, type ImportRow } from './researchImport';
import { openExport } from '../export/ExportDialog';
import { PICK_COLOURS, PICK_EDGE, QUICK_CHOICES, neededParcels, pickList, pickTotals, quickPick } from './getTitlesPick';
import { TerrainInstructions } from './TerrainSteps';
import { clickedProperty, useClickedProperty } from '../map/clickedProperty';

const n = (v: number): string => v.toLocaleString('en-AU');
const plural = (k: number, one: string, many = `${one}s`): string => `${n(k)} ${k === 1 ? one : many}`;
const OWNER_TYPE: Record<string, string> = { individual: 'individual', company: 'company', crown: 'Crown / State', public_authority: 'public authority', other: 'other entity', mixed: 'mixed', unknown: 'owner type unknown' };
const TENURE: Record<string, string> = { freehold_fee_simple: 'freehold', crown_land: 'Crown land', crown_lease: 'Crown lease', leasehold: 'leasehold', other: 'other tenure', unknown: 'tenure unknown' };
const CO: Record<string, string> = { sole: 'sole owner', joint_tenants: 'joint tenants', tenants_in_common: 'tenants in common', other: 'other co-ownership', unknown: '' };

export function LandownersSection(): ReactElement {
  const { status, message, data, selected, getTitles, results, busy } = useLandowners();
  if (status === 'loading' && !data) return <p className="aoi-section__note">Loading the owners…</p>;
  if (status === 'error' && !data) return <p className="notice notice--warning">{message}</p>;
  if (!data) return <p className="aoi-section__note">The owners load once the layout is open.</p>;
  const c = data.counts;
  return (
    <div className="dwellings landowners">
      <p className="section-headline">
        {c.unknownProperties > 0 ? `${plural(c.unknownProperties, 'property', 'properties')} with no owner known yet` : 'Every property has a known owner'}
      </p>
      <Stats
        items={[
          { value: c.properties.toLocaleString('en-AU'), label: 'properties' },
          { value: c.ownersKnown.toLocaleString('en-AU'), label: 'owners known' },
          { value: c.titlesToGet.toLocaleString('en-AU'), label: 'titles to get' },
        ]}
      />
      {!c.parcelsAvailable && <p className="notice notice--warning">The parcel data is not on this computer, so parcels and SPIs cannot be listed.</p>}
      {message && (
        <p className="notice notice--warning" role="alert">
          {message}{' '}
          <button className="button button--small button--quiet" onClick={landownerActions.dismissMessage}>
            OK
          </button>
        </p>
      )}
      {busy && <p className="dwellings__muted">{busy}</p>}
      {results && <Results results={results} />}
      {selected ? <PropertyPage pfi={selected} /> : getTitles ? <GetTitles ticked={getTitles} /> : <Overview />}
    </div>
  );
}

function Results({ results }: { results: ImportResult[] }): ReactElement {
  const words: Record<string, string> = { attached: 'attached', 'needs-property': 'needs you to choose the property', 'already-held': 'already held', skipped: 'skipped', 'not-a-pdf': 'not a PDF', failed: 'not added' };
  return (
    <div className="landowners__results">
      <p>
        <strong>Documents added</strong>{' '}
        <button className="link-button" onClick={landownerActions.dismissResults}>
          close
        </button>
      </p>
      <ul>
        {results.map((r, i) => (
          <li key={`${r.file}-${i}`}>
            {r.file}: <strong>{words[r.outcome] ?? r.outcome}</strong>
            {r.reason && <span className="dwellings__muted"> — {r.reason}</span>}
            {r.outcome === 'needs-property' && r.titleId && <ChooseProperty titleId={r.titleId} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Needs you to choose the property": file the title under one of the AOI's properties. */
function ChooseProperty({ titleId }: { titleId: string }): ReactElement {
  const props = useLandowners((s) => s.data?.properties ?? []);
  const [pfi, setPfi] = useState('');
  return (
    <span>
      {' '}
      <select className="input input--small" value={pfi} onChange={(e) => setPfi(e.target.value)} aria-label="Property">
        <option value="">Choose the property…</option>
        {props.map((p) => (
          <option key={p.pfi} value={p.pfi}>
            {p.propnum ? `Property ${p.propnum}` : `PFI ${p.pfi}`} ({formatHa(p.areaHa ?? 0)})
          </option>
        ))}
      </select>{' '}
      <button
        className="button button--small"
        disabled={!pfi}
        onClick={() => void landownerActions.changeTitle({ id: titleId, revision: 1 } as TitleSummary, { pfi })}
      >
        File it there
      </button>
    </span>
  );
}

function Overview(): ReactElement {
  const data = useLandowners((s) => s.data)!;
  const groups = useMemo(() => ownerGroups(data), [data]);
  const unknown = data.properties.filter((p) => !p.owners.owners.length).sort((a, b) => (b.areaHa ?? 0) - (a.areaHa ?? 0));
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const byPfi = new Map(data.properties.map((p) => [p.pfi, p]));
  return (
    <>
      <div className="dwellings__actions">
        <button className="button button--primary" onClick={landownerActions.openGetTitles}>
          Get titles
        </button>
      </div>
      {(groups.length > 6 || t) && <input className="input" placeholder="Search owners" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search owners" />}
      <ul className="landowners__list">
        {groups
          .filter((g) => !t || g.names.join(' ').toLowerCase().includes(t))
          .map((g) => {
            const ps = g.pfis.map((p) => byPfi.get(p)!).filter(Boolean);
            const ha = ps.reduce((s, p) => s + (p.areaHa ?? 0), 0);
            return (
              <li key={g.key}>
                <span className="landowners__swatch" style={{ borderColor: g.color, background: `color-mix(in srgb, ${g.color} 60%, transparent)` }} />
                <button className="link-button" onClick={() => void landownerActions.select(ps[0]!.pfi)}>
                  {g.names.join(' & ')}
                </button>{' '}
                <span className="dwellings__muted">
                  {plural(ps.length, 'property', 'properties')} · {formatHa(ha)}
                  {g.basis === 'user-confirmed' && ' · confirmed by the team, not registry-verified'}
                  {g.conflict && ' · titles disagree'}
                </span>
              </li>
            );
          })}
        {unknown.length > 0 && !t && (
          <li>
            <span className="landowners__swatch" />
            Owner not known yet: {unknown.slice(0, 12).map((p, i) => (
              <span key={p.pfi}>
                {i > 0 && ', '}
                <button className="link-button" onClick={() => void landownerActions.select(p.pfi)}>
                  {p.propnum ? `Property ${p.propnum}` : `PFI ${p.pfi}`}
                </button>
              </span>
            ))}
            {unknown.length > 12 && ` and ${n(unknown.length - 12)} more`}
          </li>
        )}
      </ul>
      <More />
      <MoreFold>
        <HowToEdit>
          Click a property on the map for its page. Drop a title PDF on a property to attach it. Colour the map by owner, title status or contact
          status in the legend. Research notes and contacts save by themselves; Ctrl+Z (outside a text box) undoes an edit and Ctrl+Shift+Z (or
          Ctrl+Y) redoes it.
        </HowToEdit>
      </MoreFold>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Get titles: step 1, the order list for Terrain; step 2, add what you bought.
// ---------------------------------------------------------------------------------------------
function GetTitles({ ticked }: { ticked: string[] }): ReactElement {
  const data = useLandowners((s) => s.data)!;
  const hoverPfi = useLandowners((s) => s.hoverPfi);
  const hoverFrom = useLandowners((s) => s.hoverFrom);
  const clicked = useClickedProperty((s) => s.pfi);
  const [done, setDone] = useState<{ titleRows: number; notIncluded: number; alreadyHeld: number } | null>(null);
  const [keyShown, setKeyShown] = useState(true);
  const list = pickList(data.properties);
  const tickedSet = new Set(ticked);
  const totals = pickTotals(data.properties, tickedSet);
  const biggest = Math.max(1, ...list.map((p) => p.areaHa ?? 0));
  const last = data.orders.find((o) => o.kind === 'download');
  const listRef = useRef<HTMLUListElement>(null);
  // The pointer on a property on the map: its row lights up and scrolls into view.
  useEffect(() => {
    if (!hoverPfi || hoverFrom !== 'map') return;
    listRef.current?.querySelector(`[data-pfi="${CSS.escape(hoverPfi)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hoverPfi, hoverFrom]);
  // A property clicked on the map: its row is marked and scrolled into view too.
  useEffect(() => {
    if (clicked) listRef.current?.querySelector(`[data-pfi="${CSS.escape(clicked)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [clicked]);
  useEffect(() => () => landownerActions.hover(null, 'list'), []);
  return (
    <div className="landowners__get">
      <p>
        <button className="link-button" onClick={landownerActions.closeGetTitles}>
          ← Back
        </button>
      </p>
      <h4>Get titles</h4>
      <p className="get-titles__total">
        <strong>
          {n(totals.chosen)} of {plural(totals.offered, 'property', 'properties')}, {plural(totals.parcels, 'parcel')} chosen
        </strong>
      </p>
      <p className="get-titles__quick" role="group" aria-label="Quick choices">
        {QUICK_CHOICES.map((q) => (
          <button key={q.id} className="chip" onClick={() => landownerActions.setTicks(quickPick(data.properties, q.id))}>
            {q.label}
          </button>
        ))}
      </p>
      <p className="field__hint">Click a property on the map or tick it here. Biggest first. You buy in Dye & Durham Terrain; this app never buys.</p>
      <ul className="landowners__ticklist get-titles__list" ref={listRef} onMouseLeave={() => landownerActions.hover(null, 'list')}>
        {list.map((p) => {
          const need = neededParcels(p);
          const on = tickedSet.has(p.pfi);
          return (
            <li
              key={p.pfi}
              data-pfi={p.pfi}
              className={`get-titles__row${on ? ' is-ticked' : ''}${hoverPfi === p.pfi ? ' is-hovered' : ''}${clicked === p.pfi ? ' is-clicked' : ''}`}
              onMouseEnter={() => landownerActions.hover(p.pfi, 'list')}
            >
              <input type="checkbox" className="checkbox" checked={on} onChange={(e) => landownerActions.tick(p.pfi, e.target.checked)} aria-label={`Tick ${p.propnum ? `property ${p.propnum}` : `PFI ${p.pfi}`}`} />
              <button
                className="link-button get-titles__name"
                onClick={() => {
                  clickedProperty.show(p.pfi);
                  landownerActions.zoomTo(p.pfi);
                }}
                title="Zoom to this property"
              >
                {p.propnum ? `Property ${p.propnum}` : `PFI ${p.pfi}`}
              </button>
              <span className="get-titles__area" title={formatHa(p.areaHa ?? 0)}>
                <span className="get-titles__bar" style={{ width: `${Math.max(4, ((p.areaHa ?? 0) / biggest) * 100)}%` }} />
                <span className="get-titles__ha">{formatHa(p.areaHa ?? 0)}</span>
              </span>
              <span className="get-titles__parcels" title={`${plural(need, 'title')} to get${p.owners.titleStatus === 'partial' ? '; some parcels already have a title (left out)' : ''}`}>
                {n(need)}
                {p.owners.titleStatus === 'partial' && '*'}
              </span>
            </li>
          );
        })}
      </ul>
      {list.some((p) => p.owners.titleStatus === 'partial') && <p className="dwellings__muted">* some parcels already have a title (left out)</p>}
      <p className="get-titles__step">
        <strong>Step 1.</strong>{' '}
        <button className="button button--primary" disabled={!ticked.length} onClick={() => void landownerActions.downloadOrder().then(setDone)}>
          Download the order list for Terrain
        </button>{' '}
        <TerrainInstructions rows={done?.titleRows ?? null} />
      </p>
      {done && (
        <p className="dwellings__muted">
          Saved: {plural(done.titleRows, 'row')} for Terrain
          {done.notIncluded > 0 && `; ${plural(done.notIncluded, 'reference')} Terrain cannot take are in "References not included.csv"`}
          {done.alreadyHeld > 0 && `; ${plural(done.alreadyHeld, 'parcel')} already titled were left out`}. Upload the list in Terrain, check the parcels and the price there, and buy there. Nothing is marked as bought here.
        </p>
      )}
      {last && !done && (
        <p className="dwellings__muted">
          Last list: {last.at.slice(0, 10)} by {last.by} ({plural(last.titleRows, 'row')}).
        </p>
      )}
      <div className="get-titles__key">
        <button className="link-button" aria-expanded={keyShown} onClick={() => setKeyShown(!keyShown)}>
          {keyShown ? 'Hide the key' : 'Show the key'}
        </button>
        {keyShown && (
          <ul>
            {(Object.keys(PICK_COLOURS) as (keyof typeof PICK_COLOURS)[]).map((k) => (
              <li key={k}>
                <span className={`get-titles__swatch is-${k}`} style={{ borderColor: k === 'held' ? PICK_COLOURS.held.color : PICK_EDGE, background: `color-mix(in srgb, ${PICK_COLOURS[k].color} ${Math.round(PICK_COLOURS[k].opacity * 100)}%, transparent)` }} />
                {PICK_COLOURS[k].label}
              </li>
            ))}
            <li>
              <span className="title-badge title-badge--key">3</span> titles to get (on the map when there is room, or on hover)
            </li>
          </ul>
        )}
      </div>
      <p>
        <strong>Step 2. Add what you bought:</strong> drop the PDFs or the zip from Terrain here, or{' '}
        <FilePick label="choose files" accept=".pdf,.zip,application/pdf,application/zip" multiple onPick={(fs) => void landownerActions.importDocuments(fs)} />. Each title attaches itself to its
        property; anything that does not match is listed for you to place.
      </p>
      <DropZone onDrop={(fs) => void landownerActions.importDocuments(fs)} />
    </div>
  );
}

function FilePick({ label, accept, multiple, onPick }: { label: string; accept: string; multiple?: boolean; onPick: (files: File[]) => void }): ReactElement {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="link-button" onClick={() => ref.current?.click()}>
        {label}
      </button>
      <input
        ref={ref}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onPick(files);
        }}
      />
    </>
  );
}

function DropZone({ onDrop, label = 'Drop files here' }: { onDrop: (files: File[]) => void; label?: string }): ReactElement {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`landowners__drop${over ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onDrop(files);
      }}
    >
      {label}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The property page.
// ---------------------------------------------------------------------------------------------
function PropertyPage({ pfi }: { pfi: string }): ReactElement {
  const row = useLandowners((s) => s.data?.properties.find((p) => p.pfi === pfi));
  if (!row) return <p className="aoi-section__note">This property is not in the current layout.</p>;
  const o = row.owners;
  const titled = new Set(o.titledParcels);
  const live = row.titles.filter((t) => !t.binned);
  const binned = row.titles.filter((t) => t.binned);
  return (
    <div className="landowners__page">
      <p>
        <button className="link-button" onClick={() => void landownerActions.select(null)}>
          ← All owners
        </button>
      </p>
      <h4>
        {row.propnum ? `Property ${row.propnum}` : 'Property'} <span className="dwellings__muted">PFI {row.pfi}</span>
      </h4>
      <p className="dwellings__muted">
        {formatHa(row.areaHa ?? 0)}
        {row.addresses.length ? ` · ${row.addresses[0]}${row.addresses.length > 1 ? ` (+${row.addresses.length - 1} more)` : ''}` : live.find((t) => t.address)?.address ? ` · ${live.find((t) => t.address)!.address} (from its title)` : ''}
      </p>
      <section className="landowners__block">
        <h5>Owners</h5>
        {o.owners.length ? (
          <>
            {o.ownerSets.map((set, i) => (
              <p key={i}>
                <strong>{set.join(' & ')}</strong>
                {i === 0 && o.basis === 'user-confirmed' && <span className="dwellings__muted"> — confirmed by the team, not registry-verified</span>}
                {i === 0 && o.basis === 'title' && <span className="dwellings__muted"> — {OWNER_TYPE[o.ownerType] ?? o.ownerType}</span>}
              </p>
            ))}
            {o.conflict && <p className="notice notice--warning">The titles name different owners. They are shown apart, never combined; bin the wrong title or check with Terrain.</p>}
            {(o.ownerType === 'company' || o.ownerType === 'mixed') && <CompanyLookup names={o.owners} />}
          </>
        ) : (
          <p className="dwellings__muted">No owner known yet. Drop the title PDF here or on the property on the map.</p>
        )}
        <ConfirmOwner row={row} />
      </section>
      <section className="landowners__block">
        <h5>
          Parcels ({titled.size} of {row.parcels.length} with a title)
        </h5>
        {row.parcels.length === 0 && <p className="dwellings__muted">No parcels found for this property.</p>}
        <ul className="landowners__parcels">
          {row.parcels.map((p) => (
            <li key={p.parcelPfi}>
              <code>{p.spi || '(no SPI)'}</code>{' '}
              {p.spi && (
                <button className="link-button" onClick={() => void navigator.clipboard?.writeText(p.spi)} title="Copy the SPI">
                  Copy SPI
                </button>
              )}{' '}
              <span className="dwellings__muted">
                {titled.has(p.spi.toUpperCase()) ? 'title held' : 'no title'} · {p.areaHa.toLocaleString('en-AU', { maximumFractionDigits: 2 })} ha
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="landowners__block">
        <h5>Titles</h5>
        {live.map((t) => (
          <TitleRow key={t.id} t={t} />
        ))}
        <p>
          <FilePick label="Add a title PDF" accept=".pdf,application/pdf" multiple onPick={(fs) => void landownerActions.uploadTitles(row.pfi, fs)} />
        </p>
        <DropZone label="Drop a title PDF here" onDrop={(fs) => void landownerActions.uploadTitles(row.pfi, fs)} />
        {binned.length > 0 && (
          <details>
            <summary>In the bin ({binned.length})</summary>
            {binned.map((t) => (
              <p key={t.id}>
                {t.filename}{' '}
                <button className="link-button" onClick={() => void landownerActions.changeTitle(t, { binned: false })}>
                  Restore
                </button>
              </p>
            ))}
          </details>
        )}
      </section>
      <Research row={row} />
    </div>
  );
}

function CompanyLookup({ names }: { names: string[] }): ReactElement {
  const company = names.find((x) => /\b(PTY|LTD|LIMITED)\b/i.test(x)) ?? names[0]!;
  return (
    <p>
      <a className="link-button" href="https://connectonline.asic.gov.au/RegistrySearch/faces/landing/SearchRegisters.jspx" target="_blank" rel="noopener noreferrer">
        Look up on ASIC
      </a>{' '}
      ·{' '}
      <button className="link-button" onClick={() => void navigator.clipboard?.writeText(company)}>
        Copy company name
      </button>
    </p>
  );
}

function TitleRow({ t }: { t: TitleSummary }): ReactElement {
  const [editing, setEditing] = useState(!t.readable && !t.owners.length);
  const [text, setText] = useState(t.owners.join('\n'));
  useEffect(() => setText(t.owners.join('\n')), [t.owners]);
  const facts = [t.volume ? `Volume ${t.volume} Folio ${t.folio}` : 'title number not read', OWNER_TYPE[t.ownerType], TENURE[t.tenure], CO[t.coOwnership]].filter(Boolean).join(' · ');
  return (
    <div className="landowners__title">
      <p>
        <a href={`/api/titles/${t.id}/pdf`} target="_blank" rel="noopener noreferrer">
          {t.filename}
        </a>{' '}
        <span className="dwellings__muted">{facts}</span>
      </p>
      <p className="dwellings__muted">
        {t.confirmed ? `Covers ${t.parcels.join(', ')} (that parcel only, not the whole property unless every parcel has a title).` : t.reason}
        {t.ownersFrom === 'typed' && ' Names typed by the team.'}
      </p>
      {editing ? (
        <div>
          <textarea className="input" rows={Math.max(2, text.split('\n').length)} value={text} onChange={(e) => setText(e.target.value)} aria-label="Owner names, one per line" placeholder="Owner names, one per line" />
          <button
            className="button button--small"
            onClick={() => {
              setEditing(false);
              const owners = cleanOwners(text.split('\n'));
              if (owners.join('|') !== t.owners.join('|')) void landownerActions.changeTitle(t, { owners });
            }}
          >
            Done
          </button>
        </div>
      ) : (
        <p>
          {t.owners.length ? t.owners.join(' & ') : <span className="dwellings__muted">No names read</span>}{' '}
          <button className="link-button" onClick={() => setEditing(true)}>
            correct names
          </button>{' '}
          ·{' '}
          <button className="link-button" onClick={() => void landownerActions.changeTitle(t, { binned: true })}>
            put in the bin
          </button>
        </p>
      )}
    </div>
  );
}

/** "Confirm owner": ownership known by other means (not registry-verified). */
function ConfirmOwner({ row }: { row: PropertyRow }): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const entries = row.confirmations;
  return (
    <div>
      {entries.map((e) => (
        <p key={e.id} className="dwellings__muted">
          Confirmed by {e.by} on {e.at.slice(0, 10)} (not registry-verified): {e.owners.join(' & ')}{' '}
          <button className="link-button" onClick={() => void landownerActions.confirmOwners(row, entries.filter((x) => x.id !== e.id))}>
            remove
          </button>
        </p>
      ))}
      {open ? (
        <div>
          <textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Owner names, one per line" aria-label="Confirmed owner names" />
          <button
            className="button button--small"
            disabled={!cleanOwners(text.split('\n')).length}
            onClick={() => {
              setOpen(false);
              void landownerActions.confirmOwners(row, [...entries, { id: '', owners: cleanOwners(text.split('\n')), parcels: row.parcels.map((p) => p.spi), by: '', at: '', note: '' }]);
              setText('');
            }}
          >
            Confirm owner
          </button>{' '}
          <button className="link-button" onClick={() => setOpen(false)}>
            cancel
          </button>
        </div>
      ) : (
        <button className="link-button" onClick={() => setOpen(true)} title="Owner known by other means, e.g. the same company as another title. Shown as not registry-verified.">
          Confirm owner…
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Research: one notes box per owner, links, files, contacts.
// ---------------------------------------------------------------------------------------------
function Research({ row }: { row: PropertyRow }): ReactElement {
  const r = useLandowners((s) => s.research);
  if (!r) return <p className="dwellings__muted">Loading the notes…</p>;
  const rec = r.record;
  const shared = rec.pfis.length > 1;
  return (
    <section className="landowners__block">
      <h5>
        Notes and contacts {row.owners.owners.length ? <span className="dwellings__muted">(for this owner{shared ? `, shared by ${rec.pfis.length} properties` : ''})</span> : <span className="dwellings__muted">(for this property until its owner is known)</span>}
      </h5>
      {r.message && <p className="notice notice--warning">{r.message}</p>}
      <label className="field">
        <span className="field__label">Status</span>
        <select className="input" value={rec.status} onChange={(e) => landownerActions.editResearch({ status: e.target.value })}>
          {RESEARCH_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <textarea className="input landowners__notes" rows={5} value={rec.notes} placeholder="Notes" aria-label="Notes" onChange={(e) => landownerActions.editResearch({ notes: e.target.value })} />
      <label className="field">
        <span className="field__label">Reported owner (not from a title)</span>
        <input className="input" value={rec.reportedOwner} onChange={(e) => landownerActions.editResearch({ reportedOwner: e.target.value })} />
      </label>
      <Links links={rec.links} />
      <Contacts contacts={rec.contacts} />
      <Files rec={rec} />
      <p className="dwellings__muted">{r.saving ? 'Saving…' : r.dirty ? 'Saving in a moment' : rec.updatedAt ? `Saved ${rec.updatedAt.slice(0, 16).replace('T', ' ')} by ${rec.updatedBy}` : ''}</p>
      <History rec={rec} />
    </section>
  );
}

function Links({ links }: { links: string[] }): ReactElement {
  const [text, setText] = useState('');
  return (
    <div>
      <span className="field__label">Links</span>
      <ul className="landowners__links">
        {links.map((l, i) => (
          <li key={`${l}-${i}`}>
            {/^https?:\/\//i.test(l) ? (
              <a href={l} target="_blank" rel="noopener noreferrer">
                {l}
              </a>
            ) : (
              l
            )}{' '}
            <button className="link-button" onClick={() => landownerActions.editResearch({ links: links.filter((_, j) => j !== i) })}>
              remove
            </button>
          </li>
        ))}
      </ul>
      <input
        className="input"
        placeholder="Paste a link and press Enter"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && text.trim()) {
            landownerActions.editResearch({ links: [...links, text.trim()] });
            setText('');
          }
        }}
        aria-label="Add a link"
      />
    </div>
  );
}

const newContact = (): Contact => ({ id: `ct-${Math.random().toString(16).slice(2, 12)}`, name: '', business: '', phone: '', email: '', status: 'unverified lead', source: '', checked: new Date().toISOString().slice(0, 10), note: '' });

function Contacts({ contacts }: { contacts: Contact[] }): ReactElement {
  const edit = (i: number, patch: Partial<Contact>): void => landownerActions.editResearch({ contacts: contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <div>
      <span className="field__label">Contacts</span>
      {contacts.map((c, i) => (
        <div key={c.id} className="landowners__contact">
          <input className="input" placeholder="Name" value={c.name} onChange={(e) => edit(i, { name: e.target.value })} aria-label="Contact name" />
          <input className="input" placeholder="Business" value={c.business} onChange={(e) => edit(i, { business: e.target.value })} aria-label="Business" />
          <input className="input" placeholder="Phone" value={c.phone} onChange={(e) => edit(i, { phone: e.target.value })} aria-label="Phone" />
          <input className="input" placeholder="Email" value={c.email} onChange={(e) => edit(i, { email: e.target.value })} aria-label="Email" />
          <select className="input" value={c.status} onChange={(e) => edit(i, { status: e.target.value as Contact['status'] })} aria-label="Contact status">
            {CONTACT_STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <input className="input" placeholder="Source (link)" value={c.source} onChange={(e) => edit(i, { source: e.target.value })} aria-label="Source" />
          <input className="input" type="date" value={c.checked} onChange={(e) => edit(i, { checked: e.target.value })} aria-label="Date checked" />
          <input className="input" placeholder="Note" value={c.note} onChange={(e) => edit(i, { note: e.target.value })} aria-label="Contact note" />
          <button className="link-button" onClick={() => landownerActions.editResearch({ contacts: contacts.filter((_, j) => j !== i) })}>
            remove
          </button>
        </div>
      ))}
      <button className="link-button" onClick={() => landownerActions.editResearch({ contacts: [...contacts, newContact()] })}>
        Add a contact
      </button>
    </div>
  );
}

function Files({ rec }: { rec: ResearchRecord }): ReactElement {
  const live = rec.files.filter((f) => !f.binned);
  const binned = rec.files.filter((f) => f.binned);
  return (
    <div>
      <span className="field__label">Files</span>
      <ul className="landowners__links">
        {live.map((f) => (
          <li key={f.id}>
            <a href={`/api/research/${rec.key}/files/${f.id}`}>{f.filename}</a>{' '}
            <button className="link-button" onClick={() => void landownerActions.binResearchFile(f.id, true)}>
              bin
            </button>
          </li>
        ))}
      </ul>
      <FilePick label="Add a file" accept="*/*" onPick={(fs) => fs.forEach((f) => void landownerActions.addResearchFile(f))} />
      {binned.length > 0 && (
        <details>
          <summary>In the bin ({binned.length})</summary>
          {binned.map((f) => (
            <p key={f.id}>
              {f.filename}{' '}
              <button className="link-button" onClick={() => void landownerActions.binResearchFile(f.id, false)}>
                Restore
              </button>
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

function History({ rec }: { rec: ResearchRecord }): ReactElement | null {
  const [list, setList] = useState<{ revision: number; updatedBy: string; updatedAt: string }[] | null>(null);
  if (rec.revision < 2) return null;
  return (
    <details onToggle={(e) => (e.target as HTMLDetailsElement).open && !list && void fetch(`/api/research/${rec.key}/history`).then((r) => r.json()).then((d: { revisions: typeof list }) => setList(d.revisions ?? []))}>
      <summary>Earlier versions</summary>
      {(list ?? []).map((h) => (
        <p key={h.revision}>
          {h.updatedAt.slice(0, 16).replace('T', ' ')} by {h.updatedBy}{' '}
          <button className="link-button" onClick={() => void landownerActions.restoreResearch(h.revision)}>
            restore this version
          </button>
        </p>
      ))}
    </details>
  );
}

// ---------------------------------------------------------------------------------------------
// More: alternative references, plans, research import, export.
// ---------------------------------------------------------------------------------------------
function More(): ReactElement {
  const [open, setOpen] = useState(false);
  const data = useLandowners((s) => s.data)!;
  return (
    <div className="turbines__more">
      <button className="link-button" onClick={() => setOpen(!open)}>
        {open ? 'Less' : 'More'}
      </button>
      {open && (
        <div className="turbines__more-body">
          <details>
            <summary>Not found in Terrain? Other references for the parcels</summary>
            <ul>
              {data.properties.flatMap((p) =>
                p.parcels.map((x) => (
                  <li key={x.parcelPfi}>
                    <code>{x.spi || '(no SPI)'}</code> — {x.alternatives.length ? x.alternatives.join('; ') : 'no other reference in the parcel data'}
                  </li>
                )),
              )}
            </ul>
          </details>
          <p>
            Plans:{' '}
            <button className="link-button" onClick={() => void landownerActions.downloadPlans(data.properties.map((p) => p.pfi))}>
              download the plan list for Terrain
            </button>{' '}
            <span className="dwellings__muted">(survey plans of every parcel in the layout; parish plans are not survey plans)</span>{' '}
            <TerrainInstructions rows={null} />
          </p>
          <ResearchImport />
          <p>
            <button className="button button--small" onClick={() => openExport(['properties', 'titles'])}>
              Export titles and SPIs…
            </button>{' '}
            <span className="dwellings__muted">(one row per parcel; owner names only when ticked; PDFs never included)</span>
          </p>
          <History2 />
        </div>
      )}
    </div>
  );
}

function History2(): ReactElement | null {
  const orders = useLandowners((s) => s.data?.orders ?? []);
  if (!orders.length) return null;
  return (
    <details>
      <summary>Order lists and documents received ({orders.length})</summary>
      <ul>
        {orders.slice(0, 30).map((o, i) => (
          <li key={i}>
            {o.at.slice(0, 10)} {o.by}:{' '}
            {o.kind === 'download'
              ? `order list, ${plural(o.titleRows, 'row')}`
              : o.kind === 'received'
                ? `documents added: ${n(o.attached ?? 0)} attached, ${n(o.needsProperty ?? 0)} to place, ${n(o.alreadyHeld ?? 0)} already held`
                : `old app order (history only)${o.note ? `: ${o.note}` : ''}`}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Research done elsewhere, from a CSV: what would change, then add it (notes are appended, never overwritten). */
function ResearchImport(): ReactElement {
  const data = useLandowners((s) => s.data)!;
  const [preview, setPreview] = useState<ImportRow[] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <div>
      <p>
        Research from a spreadsheet (CSV with prop_pfi, notes, link, contact_name, business, phone, email, status, source, checked, contact_note):{' '}
        <FilePick
          label="choose a CSV"
          accept=".csv,text/csv"
          onPick={(fs) =>
            void fs[0]!.text().then((t) => {
              setDone(null);
              setPreview(importPreview(t, data));
            })
          }
        />
      </p>
      {preview && (
        <div>
          <ul>
            {preview.map((r, i) => (
              <li key={i}>{r.summary}</li>
            ))}
          </ul>
          <button
            className="button button--small"
            disabled={!preview.some((r) => r.apply)}
            onClick={() =>
              void (async () => {
                let ok = 0;
                for (const r of preview) if (r.apply && (await r.apply())) ok++;
                setPreview(null);
                setDone(`${n(ok)} records updated.`);
                await landownerActions.reload();
              })()
            }
          >
            Add this research
          </button>{' '}
          <button className="link-button" onClick={() => setPreview(null)}>
            cancel
          </button>
        </div>
      )}
      {done && <p className="dwellings__muted">{done}</p>}
    </div>
  );
}

export { titleColour, saveText };
