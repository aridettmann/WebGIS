// One AOI in the panel: back buttons, name with rename, variation choice, facts, the grid of section buttons
// (owner's choice, like the old app: 3 per row at the top), the content of the sections that are on, and the
// home map layers underneath.
import { MoreFold, Stats } from '../ui/SectionParts';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { MAX_GAP_JOIN_M } from '../editor/draft';
import { GAP_HINT } from '../editor/EditorPanel';
import { LayersPanel } from '../layers/LayersPanel';
import { focusOf, sectionsOf, useStore, type OpenAoi } from '../state/store';
import { dwellingActions } from '../dwellings/dwellingActions';
import { DwellingsSection } from '../dwellings/DwellingsSection';
import { TracksSection } from '../tracks/TracksSection';
import { TurbinesSection } from '../turbines/TurbinesSection';
import { WetlandsSection } from '../wetlands/WetlandsSection';
import { WindSection } from '../wind/WindSection';
import { GridSection } from '../grid/GridSection';
import { ReferenceSection } from '../reference/ReferenceSection';
import { LandownersSection } from '../landowners/LandownersSection';
import { NextStepsSection } from '../nextsteps/NextStepsSection';
import { useLandowners } from '../landowners/landownerActions';
import { isRefSection } from '../reference/referenceActions';
import type { AoiSection } from '../dwellings/dwellingState';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { Icon } from '../ui/icons';
import { isLegacyProperty, isOtherLand, isSplit } from '../editor/draft';
import { editorActions } from '../editor/editorActions';
import { NameBox, useRenameMenu } from '../ui/RenameMenu';
import { aoiActions } from './aoiActions';
import { renameActions } from './renameActions';
import { History } from './History';
import { formatHa, propertyText } from './AoiRow';
import type { AoiDetail, Derived } from './types';
import { openExport } from '../export/ExportDialog';
import { loadCapabilities, useCapabilities } from '../state/capabilities';
import { copyAoiLink, useLinkNote } from '../team/Team';
import { clearUndo, nextUndo, redoLast, undoLast, useUndo } from '../state/undo';
import { SlidesPanel } from '../slides/SlidesPanel';
import { useSlides } from '../slides/slides';
import { TopographySection } from '../topography/TopographySection';
import { OwnerPicker } from './OwnerPicker';
import { AoiTypeIcon, TypeEditor } from './AoiTypeUi';
import { ProjectBadge, ProjectControl } from './ProjectUi';
import { openProjectLink } from './accionaProjects';
import { LandSection } from './LandSection';
import { aoiTypeLabel, readAoiType, sectionsForType } from '@webgis/geometry/aoiType';
import { currentState, sectionNotOfferedWhy, sectionOffered, type StateInfo } from '../state/states';

/** Every section in the owner's order (30 Nov 2026); this list drives everywhere sections are listed. Only those with an id are built (the rest show greyed). */
export const SECTION_TILES: { title: string; id?: AoiSection; why?: string; needs?: 'fauna' }[] = [
  { title: 'Layout', id: 'layout' },
  { title: 'Dwellings', id: 'dwellings' },
  { title: 'Wind', id: 'wind' },
  { title: 'Brolga & wetlands', id: 'wetlands' },
  { title: 'Native vegetation', id: 'vegetation' },
  { title: 'Birds & bats', id: 'birds', needs: 'fauna', why: 'The bird and bat records are not on this computer yet (tools/download_vba_fauna.py, then tools/build_fauna.py)' },
  { title: 'Airports', id: 'airports' },
  { title: 'Telecom', id: 'telecom' },
  { title: 'Cultural heritage', id: 'heritage' },
  { title: 'Turbines', id: 'turbines' },
  { title: 'Access tracks', id: 'tracks' },
  // Solar and Battery AOIs (7 Dec 2026): the free land on its own; with wind it is part of Turbines.
  { title: 'Available land', id: 'land' },
  { title: 'Grid', id: 'grid' }, // shown as "Connection" for part of 30 Nov 2026, then Grid again (owner); the id is 'grid'
  { title: 'Topography', id: 'topography' },
  { title: 'Regional context', id: 'regional' },
  { title: 'Planning', id: 'planning' },
  { title: 'Landowners', id: 'landowners' },
  { title: 'Next steps', id: 'nextsteps' }, // always last (owner, 30 Nov 2026)
];

export function AoiView({ open }: { open: OpenAoi }): ReactElement {
  const summary = useStore((s) => s.aois?.find((a) => a.id === open.id));
  const [layersOpen, setLayersOpen] = useState(false);
  const slidesOpen = useSlides((s) => s.panelOpen);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 3000);
    return () => clearTimeout(t);
  }, [copied]);
  const setSlidesOpen = (panelOpen: boolean): void => useSlides.setState({ panelOpen });
  const linkNote = useLinkNote((n) => n.note);
  // The sections grid starts open with every AOI opened (owner, 24 Nov 2026); folding it lasts while that AOI is open.
  const [gridFolded, setGridFolded] = useState<string | null>(null);
  const gridOpen = gridFolded !== open.id;
  const setGridOpen = (v: boolean): void => setGridFolded(v ? null : open.id);
  const name = open.detail?.name ?? summary?.name ?? 'AOI';
  // An abandoned AOI (reached by a link) cannot be renamed until it is restored.
  const readOnly = !!(open.detail ?? summary)?.abandoned;
  const on = sectionsOf(open);
  const focus = focusOf(open);
  const link = useStore((s) => openProjectLink(s));
  const type = open.detail?.type ?? summary?.type;
  const [typeFor, setTypeFor] = useState<string | null>(null);
  const typeOpen = typeFor === open.id && !readOnly && type !== undefined;

  return (
    <div className="aoi-view">
      <nav className="aoi-view__back">
        <button className="back-button" onClick={() => aoiActions.close('aois')}>
          <Icon name="arrowLeft" /> AOIs
        </button>
        <button className="back-button" onClick={() => aoiActions.close('layers')}>
          <Icon name="arrowLeft" /> Layers
        </button>
      </nav>

      <div className="aoi-header">
        <AoiName id={open.id} name={name} readOnly={readOnly} type={type} typeOpen={typeOpen} onType={() => setTypeFor(typeOpen ? null : open.id)} />
        <OwnerPicker owner={open.detail?.owner ?? summary?.owner} />
        <AoiUndo aoiId={open.id} />
      </div>
      {typeOpen && (
        <TypeEditor key={`type-${open.id}`} type={type} onClose={() => setTypeFor(null)}>
          <ProjectControl open={open} readOnly={readOnly} />
        </TypeEditor>
      )}
      {link && (
        <p className="aoi-header__badge">
          <ProjectBadge link={link} />
        </p>
      )}
      {open.error && <p className="notice notice--warning">{open.error}</p>}
      {!open.detail && !open.error && <p className="notice">Loading…</p>}
      {open.detail && <VariationPicker key={open.id} detail={open.detail} current={open.variationId} readOnly={readOnly} />}
      <Facts open={open} />

      <SectionGrid on={on} focus={focus} expanded={gridOpen} setExpanded={setGridOpen} tiles={tilesFor(open.detail?.type ?? summary?.type)} />
      {/* Big buttons under the sections (owner, 24 Nov 2026: the small Share menu was easy to miss, and was cut off). */}
      <div className="aoi-actions">
        <button className={`aoi-tile aoi-actions__main${slidesOpen ? ' is-open' : ''}`} aria-expanded={slidesOpen} title="Pictures of the map for a presentation, PowerPoint or report" onClick={() => setSlidesOpen(!slidesOpen)}>
          {slidesOpen ? 'Hide presentation' : 'Presentation'}
        </button>
        <button className="aoi-tile" title="Shapefile, GeoJSON, CSV, KMZ or HTML of this AOI" onClick={() => openExport(['boundary', 'properties'])}>
          Export
        </button>
        <button className="aoi-tile" title="A link that opens this AOI and section on any computer running the app with the same shared folder" onClick={() => void copyAoiLink().then((words) => setCopied(words))}>
          Copy link
        </button>
        {copied && <span className="field__hint aoi-actions__note">{copied}</span>}
      </div>
      {linkNote && (
        <p className="notice" role="status">
          {linkNote}{' '}
          <button className="link-button" onClick={() => useLinkNote.setState({ note: null })}>
            OK
          </button>
        </p>
      )}
      {slidesOpen && open.variationId && <SlidesPanel aoiId={open.id} variationId={open.variationId} aoiName={name} />}

      {/* One section's controls at a time (the tile clicked last); other sections that are on shrink to a header
          (or, with the grid folded, to the chips in its one line). */}
      {(!focus || gridOpen) && SECTION_TILES.filter((t) => t.id && on.includes(t.id) && t.id !== focus).map((t) => (
        <button key={t.id} className="aoi-section__collapsed" onClick={() => dwellingActions.focusSection(t.id!)} title="Show this section's controls">
          <Icon name="chevronRight" /> {t.title} <span className="aoi-section__onoff">on the map</span>
        </button>
      ))}

      {focus === 'layout' && (
        <SectionBody title="Layout">
          <LayoutHeadline open={open} />
          <button
            className="button"
            disabled={!open.version || !open.detail}
            title={open.version ? 'Add or remove properties on the map' : undefined}
            onClick={() => {
              // Unsaved dwelling changes are saved first, so the layout edit starts from the latest version.
              void dwellingActions.flush().then(() => {
                const latest = useStore.getState().openAoi;
                if (latest?.id === open.id) editorActions.startEdit(latest);
              });
            }}
          >
            Edit layout
          </button>
          <MoreFold>
            <LayoutSummary open={open} />
            <History key={open.id} detail={open.detail} variationId={open.variationId} />
          </MoreFold>
        </SectionBody>
      )}

      {focus === 'dwellings' && (
        <SectionBody title="Dwellings">
          <DwellingsSection />
        </SectionBody>
      )}

      {focus === 'wetlands' && (
        <SectionBody title="Brolga & wetlands">
          <WetlandsSection />
        </SectionBody>
      )}

      {focus === 'wind' && (
        <SectionBody title="Wind">
          <WindSection />
        </SectionBody>
      )}

      {focus === 'grid' && (
        <SectionBody title="Grid">
          <GridSection />
        </SectionBody>
      )}

      {isRefSection(focus) && (
        <SectionBody title={SECTION_TILES.find((t) => t.id === focus)?.title ?? ''}>
          <ReferenceSection key={focus} section={focus} />
        </SectionBody>
      )}

      {focus === 'landowners' && (
        <SectionBody title="Landowners">
          <LandownersSection />
        </SectionBody>
      )}

      {focus === 'nextsteps' && (
        <SectionBody title="Next steps">
          <NextStepsSection />
        </SectionBody>
      )}

      {focus === 'turbines' && (
        <SectionBody title="Turbines">
          <TurbinesSection />
        </SectionBody>
      )}

      {focus === 'tracks' && (
        <SectionBody title="Access tracks">
          <TracksSection />
        </SectionBody>
      )}

      {focus === 'land' && (
        <SectionBody title="Available land">
          <LandSection />
        </SectionBody>
      )}

      {focus === 'topography' && (
        <SectionBody title="Topography">
          <TopographySection aoiName={name} />
        </SectionBody>
      )}

      {on.length === 0 && <p className="aoi-section__note aoi-sections__none">Choose a section above to see it here and on the map.</p>}

      <section className={`aoi-section${layersOpen ? ' is-open' : ''}`}>
        <button className="aoi-section__toggle" aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>
          <Icon name={layersOpen ? 'chevronDown' : 'chevronRight'} />
          Map layers
        </button>
        {layersOpen && (
          <ErrorBoundary what="The layers list">
            <LayersPanel />
          </ErrorBoundary>
        )}
      </section>
    </div>
  );
}

/**
 * Section buttons, 3 per row (spec 02 feature 10): each switches on and stays on until clicked again; several
 * can be on together; a section that is on has a tick. Switching never moves the map.
 */
/**
 * The section tiles of this AOI's type (@webgis/geometry/aoiType): Wind exactly as before. In a state that offers only
 * some sections (catalog/states.json `sections`, e.g. Queensland), the others stay in the grid, greyed, saying why.
 */
export function tilesFor(type: unknown, state: StateInfo = currentState()): typeof SECTION_TILES {
  const allowed: readonly string[] = sectionsForType(readAoiType(type));
  return SECTION_TILES.filter((t) => !t.id || allowed.includes(t.id)).map((t) =>
    t.id && !sectionOffered(t.id, state) ? { title: t.title, why: sectionNotOfferedWhy(state) } : t,
  );
}

function SectionGrid({ on, focus, expanded, setExpanded, tiles }: { on: AoiSection[]; focus: AoiSection | null; expanded: boolean; setExpanded: (v: boolean) => void; tiles: typeof SECTION_TILES }): ReactElement {
  const caps = useCapabilities((c) => c.caps);
  useEffect(() => {
    void loadCapabilities();
  }, []);
  // With a section in front the grid folds to one line (the sections that are on as chips) unless opened again.
  if (focus && !expanded) {
    return (
      <section className="aoi-sections is-folded" aria-label="AOI sections">
        <button className="link-button aoi-sections__toggle" aria-expanded={false} onClick={() => setExpanded(true)} title="Show every section">
          <Icon name="chevronRight" size={12} /> Sections
        </button>
        {tiles.filter((t) => t.id && on.includes(t.id)).map((t) => (
          <button key={t.id} className={`chip aoi-sections__chip${t.id === focus ? ' is-active' : ''}`} onClick={() => dwellingActions.focusSection(t.id!)} title={t.id === focus ? 'In front' : 'Bring to the front'}>
            {t.title}
          </button>
        ))}
      </section>
    );
  }
  return (
    <section className="aoi-sections" aria-label="AOI sections">
      <h3 className="aoi-sections__heading">
        AOI sections
        {focus && (
          <button className="link-button aoi-sections__fold" onClick={() => setExpanded(false)} title="Fold the sections to one line">
            fold
          </button>
        )}
      </h3>
      <div className="aoi-sections__grid">
        {tiles.map(({ title, id, why, needs }) => {
          if (!id || (needs && !caps?.[needs] && !on.includes(id))) {
            return (
              <button key={title} className="aoi-tile is-disabled" disabled title={why ?? 'Not built yet'}>
                {title}
              </button>
            );
          }
          const active = on.includes(id);
          return (
            <button
              key={title}
              className={`aoi-tile${active ? ' is-on' : ''}`}
              aria-pressed={active}
              title={active ? 'On: click to switch it off' : 'Show this section'}
              onClick={() => dwellingActions.toggleSection(id)}
            >
              {active && <span aria-hidden="true">✓ </span>}
              {title}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function SectionBody({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="aoi-section is-open">
      <h3 className="aoi-section__title">{title}</h3>
      <div className="aoi-section__body">
        <ErrorBoundary key={title} what={`The ${title} section`}>
          {children}
        </ErrorBoundary>
      </div>
    </section>
  );
}

/** The AOI's one Undo and Redo (state/undo.ts): each says what it does; Ctrl+Z and Ctrl+Shift+Z / Ctrl+Y do the same. */
function AoiUndo({ aoiId }: { aoiId: string }): ReactElement {
  useUndo((u) => u.steps);
  const redo = useUndo((u) => u.redo.at(-1)?.label ?? null);
  useEffect(() => () => clearUndo(), [aoiId]);
  const label = nextUndo();
  return (
    <span className="aoi-undo-group">
      <button className="aoi-undo" disabled={!label} onClick={() => undoLast()} title={label ? `Undo: ${label} (Ctrl+Z)` : 'Nothing to undo'}>
        <Icon name="undo" /> {label ? `Undo: ${label}` : 'Undo'}
      </button>
      {redo && (
        <button className="aoi-undo aoi-redo" onClick={() => redoLast()} title={`Redo: ${redo} (Ctrl+Shift+Z or Ctrl+Y)`}>
          <Icon name="redo" /> {`Redo: ${redo}`}
        </button>
      )}
    </span>
  );
}

function AoiName({ id, name, type, readOnly, typeOpen, onType }: { id: string; name: string; type?: unknown; readOnly: boolean; typeOpen: boolean; onType: () => void }): ReactElement {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const start = (): void => {
    setText(name);
    setEditing(true);
  };
  const { on, menu } = useRenameMenu(readOnly ? null : start);
  const save = async (): Promise<void> => {
    if (text.trim() === name) return setEditing(false);
    if (await renameActions.aoi(id, text)) setEditing(false);
  };
  if (editing) {
    return (
      <form
        className="aoi-name"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          className="input aoi-name__input"
          value={text}
          autoFocus
          maxLength={120}
          aria-label="AOI name"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditing(false);
          }}
        />
        <button className="button button--primary" type="submit">
          Save
        </button>
      </form>
    );
  }
  return (
    <div className="aoi-name">
      <h2 className="aoi-name__text" title={readOnly ? undefined : 'Right-click to rename'} {...on}>
        {name}
      </h2>
      {menu}
      {type !== undefined && (
        <button className="aoi-name__type" disabled={readOnly} aria-expanded={typeOpen} title={`Type: ${aoiTypeLabel(readAoiType(type))}${readOnly ? '' : '. Click to change it'}`} onClick={onType}>
          <AoiTypeIcon type={readAoiType(type)} size={14} /> {aoiTypeLabel(readAoiType(type))}
          {!readOnly && <Icon name="chevronDown" size={12} />}
        </button>
      )}
      {!readOnly && (
        <button className="icon-button" aria-label="Rename this AOI" title="Rename" onClick={start}>
          <Icon name="pencil" />
        </button>
      )}
    </div>
  );
}

/** The variations as buttons: click to switch, right-click (or the Menu key) to rename. */
export function VariationPicker({ detail, current, readOnly }: { detail: AoiDetail; current: string | null; readOnly: boolean }): ReactElement | null {
  const variations = detail.variations.filter((v) => !v.binned);
  if (variations.length <= 1) return null;
  return (
    <div className="variations" role="radiogroup" aria-label="Variation">
      <span className="field__label">Variation</span>
      {variations.map((v) => (
        <VariationButton key={v.id} aoiId={detail.id} id={v.id} name={v.name} active={v.id === current} readOnly={readOnly} />
      ))}
    </div>
  );
}

function VariationButton({ aoiId, id, name, active, readOnly }: { aoiId: string; id: string; name: string; active: boolean; readOnly: boolean }): ReactElement {
  const [renaming, setRenaming] = useState(false);
  const [refocus, setRefocus] = useState(false);
  const { on, menu } = useRenameMenu(readOnly ? null : () => setRenaming(true));
  if (renaming) {
    return (
      <NameBox
        name={name}
        label="Variation name"
        className="variation__name"
        save={(to) => renameActions.variation(aoiId, id, to)}
        onDone={(fromKey) => {
          setRefocus(fromKey);
          setRenaming(false);
        }}
      />
    );
  }
  return (
    <>
      <button
        role="radio"
        aria-checked={active}
        className={`variation${active ? ' is-active' : ''}`}
        title={readOnly ? undefined : 'Right-click to rename'}
        autoFocus={refocus}
        onClick={() => !active && void aoiActions.chooseVariation(aoiId, id)}
        {...on}
      >
        {name}
      </button>
      {menu}
    </>
  );
}

function Facts({ open }: { open: OpenAoi }): ReactElement | null {
  const derived = open.version?.derived;
  // "Landowners: N" (spec 04 feature 4): distinct known owner names; properties with no known owner apart.
  const counts = useLandowners((s) => (s.aoiId === open.id ? s.data?.counts : undefined));
  if (!derived) return null;
  return <FactsLine derived={derived} counts={counts} />;
}

/**
 * One line: "5 properties* · 11,061 ha · Landowners: 0 (+3 unknown)", wrapping only if it must. The landowner count
 * shows only in a state whose AOIs have the Landowners section (owner, 7 Dec 2026: Queensland has no landowner data,
 * so "Landowners: 0 (+3 unknown)" there said nothing true).
 */
export function FactsLine({ derived, counts, state = currentState() }: {
  derived: Pick<Derived, 'propertyCount' | 'hasOtherLand' | 'areaHa'>;
  counts: { ownersKnown: number; unknownProperties: number } | undefined;
  state?: StateInfo;
}): ReactElement {
  const owners = counts && sectionOffered('landowners', state) ? counts : undefined;
  return (
    <p className="aoi-facts aoi-facts--line">
      <strong>{propertyText(derived.propertyCount, derived.hasOtherLand)}</strong>
      {' · '}
      <span>{formatHa(derived.areaHa)}</span>
      {owners && (
        <>
          {' · '}
          <span title="Distinct owner names known from titles or confirmations">
            Landowners: {owners.ownersKnown.toLocaleString('en-AU')}
            {owners.unknownProperties > 0 && ` (+${owners.unknownProperties.toLocaleString('en-AU')} unknown)`}
          </span>
        </>
      )}
    </p>
  );
}

/** The layout's answer: version and what it holds, the key figures, and a warning when properties are missing. */
function LayoutHeadline({ open }: { open: OpenAoi }): ReactElement | null {
  const v = open.version;
  const d = v?.derived;
  if (!v || !d) return <p className="aoi-section__note">{open.detail ? 'This variation has no saved layout yet.' : ''}</p>;
  const missing = open.land?.missing.length ?? 0;
  return (
    <>
      <p className="section-headline">
        Version {v.version} · {v.label}
      </p>
      {missing > 0 && <p className="notice notice--warning">{missing} {missing === 1 ? 'property is' : 'properties are'} not found in the current property map.</p>}
      <Stats
        items={[
          { value: (d.propertyCount ?? 0).toLocaleString('en-AU') + (d.hasOtherLand ? '*' : ''), label: 'properties' },
          { value: Math.round(d.areaHa ?? 0).toLocaleString('en-AU'), label: 'ha' },
          { value: (open.detail?.variations.filter((x) => !x.binned).length ?? 1).toLocaleString('en-AU'), label: 'variations' },
        ]}
      />
    </>
  );
}

/** The distance gaps are joined up to; Change sets another (owner, 10 Dec 2026), saved as a new version. */
export function GapJoin({ gapM, readOnly }: { gapM: number; readOnly: boolean }): ReactElement {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (text === null) {
    return (
      <li title={GAP_HINT}>
        Gap joining: {gapM} m{' '}
        {!readOnly && (
          <button className="link-button" onClick={() => setText(String(gapM))}>
            Change
          </button>
        )}
      </li>
    );
  }
  const value = Math.round(Number(text));
  const ok = text.trim() !== '' && Number.isFinite(value) && value >= 0 && value <= MAX_GAP_JOIN_M;
  const apply = (): void => {
    if (!ok || busy) return;
    if (value === gapM) return setText(null);
    setBusy(true);
    void aoiActions.joinGaps(value).finally(() => {
      setBusy(false);
      setText(null);
    });
  };
  return (
    <li title={GAP_HINT}>
      Gap joining:{' '}
      <input
        className={`input dwellings__metres${ok ? '' : ' is-invalid'}`}
        inputMode="numeric"
        aria-label="Gap joining, metres"
        value={text}
        autoFocus
        disabled={busy}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply();
          if (e.key === 'Escape') setText(null);
        }}
      />{' '}
      m{' '}
      <button className="link-button" disabled={!ok || busy} onClick={apply}>
        {busy ? 'Saving…' : 'Save'}
      </button>{' '}
      <button className="link-button" disabled={busy} onClick={() => setText(null)}>
        Cancel
      </button>
      <span className="field__hint"> 0 to {MAX_GAP_JOIN_M.toLocaleString('en-AU')} m. Saves a new version.</span>
    </li>
  );
}

function LayoutSummary({ open }: { open: OpenAoi }): ReactElement {
  const v = open.version;
  if (!v) return <p className="aoi-section__note">{open.detail ? 'This variation has no saved layout yet.' : ''}</p>;
  // Whole properties (and old saved copies of one), split properties, and other land (drawn or unexplained).
  const properties = v.pieces.filter((p) => p.kind === 'property' || isLegacyProperty(p)).length;
  const splits = v.pieces.filter(isSplit).length;
  const shapes = v.pieces.filter(isOtherLand).length;
  const missing = open.land?.missing.length ?? 0;
  return (
    <ul className="aoi-summary">
      <li>{propertyText(properties)} from the property map</li>
      {splits > 0 && <li>{propertyText(splits)} split (part kept)</li>}
      {shapes > 0 && <li>{shapes} other land {shapes === 1 ? 'area' : 'areas'}</li>}
      {v.derived?.hasOtherLand && <li>* includes land that is not a whole property</li>}
      {missing > 0 && <li className="is-warning">{missing} not found in the current property map</li>}
      <GapJoin key={`${open.id}/${open.variationId}/${v.version}`} gapM={v.settings?.gapJoinM ?? 30} readOnly={!!open.detail?.abandoned} />
      <li>
        Version {v.version} · {v.label}
      </li>
    </ul>
  );
}

