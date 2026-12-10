// The left panel during Create AOI / Edit layout: name, live numbers, tools (Draw extra land, Split
// property), "other land" rows, map tick boxes, Undo, Finish, Cancel.
import { useEffect, useMemo, type ReactElement } from 'react';
import { approxAreaM2 } from '@webgis/geometry/drawing';
import { mayBeHouse } from '@webgis/geometry/dwellings';
import type { MultiPolygon, Polygon } from 'geojson';
import { formatHa, propertyText } from '../aoi/AoiRow';
import { BASEMAP_LAYER_ID } from '../catalog/tree';
import type { Catalog, Category } from '../catalog/types';
import { actions, useResolvedLayers, useStore } from '../state/store';
import { editorLayersOf } from '../state/view';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Icon } from '../ui/icons';
import { LayerSwatch } from '../ui/Swatch';
import { NumberBox } from '../turbines/TurbinesSection';
import { MAX_GAP_JOIN_M } from './draft';
import { editorActions } from './editorActions';
import { BUFFER_LAYER_ID, PARCEL_LAYER_ID, PROPERTY_LAYER_ID, SPLIT_SIDE_COLORS } from './editorMap';
import { hasChanges, legacyArea, otherLandRows, unhandledCount, type EditorState } from './editorState';
import { FinishDialog } from './FinishDialog';
import { useSketchCursor } from './sketchCursor';
import { RESERVE_ABOUT } from './reserves';
import { currentState, type StateInfo } from '../state/states';

/** Approximate area of a stored shape in hectares (for the "other land" rows). */
function shapeHa(geometry: Polygon | MultiPolygon | null): number {
  if (!geometry) return 0;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let m2 = 0;
  for (const rings of polygons) rings.forEach((ring, i) => (m2 += (i === 0 ? 1 : -1) * approxAreaM2(ring)));
  return m2 / 10_000;
}

/** "0.42 ha" for small areas, otherwise as elsewhere in the app. */
export const areaText = (ha: number): string =>
  ha < 1 ? `${ha.toLocaleString('en-AU', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} ha` : formatHa(ha);

const typing = (e: KeyboardEvent): boolean =>
  e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;

/** Keys while editing: Ctrl+Z undo; while drawing Backspace, Enter and Escape. */
function useEditorKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (typing(e)) return;
      const editor = useStore.getState().editor;
      if (!editor || editor.dialog) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        editorActions.undo();
      } else if (e.key === 'Escape' && editor.tool !== 'select') {
        e.preventDefault();
        editorActions.cancelTool();
      } else if (e.key === 'Backspace' && editor.sketch.length) {
        e.preventDefault();
        editorActions.removeLastPoint();
      } else if (e.key === 'Enter' && editor.sketch.length) {
        e.preventDefault();
        editorActions.finishSketch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** What to do next while drawing or splitting, in plain words. */
function toolInstructions(editor: EditorState): string {
  if (editor.tool === 'draw') {
    return editor.sketch.length === 0
      ? 'Click on the map to place the first corner of the area.'
      : 'Keep clicking to add corners. Double-click, press Enter or click the first corner to finish.';
  }
  switch (editor.split?.stage) {
    case 'pick':
      return 'Click the property, or part of a property, to split. It must be in the layout (shaded).';
    case 'line':
      return 'Draw a line right across the property: start outside it, click to add points, finish outside it. Double-click or press Enter to finish.';
    case 'working':
      return 'Working out both sides…';
    case 'choose':
      return 'Click the side to keep on the map, or use a button below.';
    default:
      return '';
  }
}

/** "Use part of a property": the property's parcels with tick boxes, and Use / Cancel. */
function ParcelsBox({ editor }: { editor: EditorState }): ReactElement {
  const step = editor.parcels;
  const chosenHa = step?.stage === 'choose' ? step.parcels.filter((p) => step.chosen.includes(p.parcelPfi)).reduce((s, p) => s + p.areaHa, 0) : 0;
  return (
    <div className="editor-tool" role="region" aria-label="Using part of a property">
      <p className="editor-tool__title">Use part of a property</p>
      <p className="editor-tool__text">
        {step?.stage === 'pick'
          ? 'Click a property on the map. Its parcels are listed here; tick the ones to keep in the layout.'
          : step?.stage === 'loading'
            ? 'Reading the property’s parcels…'
            : 'Tick the parcels to keep (or click them on the map). The rest of the property is left out of the layout.'}
      </p>
      {editor.toolMessage && (
        <p className="notice notice--warning" role="status">
          {editor.toolMessage}
        </p>
      )}
      {step?.stage === 'choose' && (
        <>
          <p className="field__hint">
            Property {step.pfi}: {step.parcels.length} parcels.{' '}
            <button className="link-button" onClick={() => editorActions.setAllParcels(true)}>
              Tick all
            </button>{' '}
            ·{' '}
            <button className="link-button" onClick={() => editorActions.setAllParcels(false)}>
              Untick all
            </button>
          </p>
          <ul className="editor-parcels">
            {step.parcels.map((p) => (
              <li key={p.parcelPfi}>
                <label className="editor__check">
                  <input type="checkbox" className="checkbox" checked={step.chosen.includes(p.parcelPfi)} onChange={() => editorActions.toggleParcel(p.parcelPfi)} />
                  {p.spi || `Parcel ${p.parcelPfi}`} <span className="dwellings__muted">({areaText(p.areaHa)}{p.crown ? ', crown' : ''})</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="editor-tool__actions">
        {step?.stage === 'choose' && (
          <button className="button button--primary" onClick={editorActions.useChosenParcels} disabled={!step.chosen.length}>
            {step.chosen.length === step.parcels.length ? 'Use the whole property' : `Use ${step.chosen.length} of ${step.parcels.length} parcels (${areaText(chosenHa)})`}
          </button>
        )}
        <span className="spacer" />
        <button className="button" onClick={editorActions.cancelTool} title="Escape">
          Cancel
        </button>
      </div>
      <p className="field__hint">Parcel areas are from the parcel map; the layout's area comes from the joined parcels. Escape cancels; Undo brings back what was there.</p>
    </div>
  );
}

function ToolBox({ editor }: { editor: EditorState }): ReactElement {
  if (editor.tool === 'parcels') return <ParcelsBox editor={editor} />;
  const step = editor.split;
  return (
    <div className="editor-tool" role="region" aria-label={editor.tool === 'draw' ? 'Drawing an area' : 'Splitting a property'}>
      <p className="editor-tool__title">{editor.tool === 'draw' ? 'Drawing an area' : 'Split property'}</p>
      <p className="editor-tool__text">{toolInstructions(editor)}</p>
      {editor.toolMessage && (
        <p className="notice notice--warning" role="status">
          {editor.toolMessage}
        </p>
      )}
      {step?.stage === 'choose' && (
        <div className="editor-tool__sides">
          {(['left', 'right'] as const).map((side) => (
            <button key={side} className="button editor-tool__side" onClick={() => editorActions.chooseSplitSide(side)}>
              <span className="editor-tool__swatch" style={{ background: SPLIT_SIDE_COLORS[side] }} />
              Keep the {side === 'left' ? 'orange' : 'blue'} side ({areaText(step[side].areaHa)})
            </button>
          ))}
        </div>
      )}
      <div className="editor-tool__actions">
        {editor.sketch.length > 0 && (
          <button className="button" onClick={editorActions.removeLastPoint} title="Backspace">
            Remove last point
          </button>
        )}
        <span className="spacer" />
        <button className="button" onClick={editorActions.cancelTool} title="Escape">
          {editor.tool === 'draw' ? 'Cancel drawing' : 'Cancel split'}
        </button>
      </div>
      <p className="field__hint">
        {editor.sketch.length > 0 ? 'Backspace removes the last point. ' : ''}Escape cancels; the layout is not changed.
      </p>
    </div>
  );
}

function OtherLand({ editor }: { editor: EditorState }): ReactElement | null {
  const rows = useMemo(() => otherLandRows(editor.draft.pieces).map((r) => ({ ...r, ha: shapeHa(r.geometry) })), [editor.draft.pieces]);
  if (rows.length === 0) return null;
  return (
    <section className="editor-other" aria-label="Other land">
      <p className="field__label">Other land (not a property)</p>
      <ul className="editor-other__list" onMouseLeave={() => editorActions.hoverPiece(null)}>
        {rows.map((r) => (
          <li
            key={r.key}
            className={`editor-other__row${editor.hoverKey === r.key ? ' is-hover' : ''}`}
            onMouseEnter={() => editorActions.hoverPiece(r.key)}
          >
            <span className="editor-other__name">{r.label}</span>
            <span className="editor-other__area">{areaText(r.ha)}</span>
            <button
              className="button button--small"
              onClick={() => editorActions.removePiece(r.key)}
              disabled={editor.tool !== 'select'}
              aria-label={`Remove ${r.label}`}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p className="field__hint">Point at a row to see it on the map. Undo brings a removed area back.</p>
    </section>
  );
}

/** The layers the person has added to "On the map" for this AOI, and "Add a layer…" (any built layer of the layer list). */
function AddedLayers({ aoiId }: { aoiId: string | null | undefined }): ReactElement {
  const catalog = useStore((s) => s.catalog);
  const list = useStore((s) => editorLayersOf(s.view, aoiId));
  const resolved = new Map(useResolvedLayers().map((r) => [r.layer.id, r]));
  const rows = Object.keys(list).flatMap((id) => resolved.get(id) ?? []).filter((r) => r.layer.built);
  // The editor has its own ticks for these.
  const own = new Set([PROPERTY_LAYER_ID, PARCEL_LAYER_ID, BUFFER_LAYER_ID, BASEMAP_LAYER_ID]);
  const choices = [...resolved.values()].map((r) => r.layer).filter((l) => l.built && !own.has(l.id) && !(l.id in list));
  const groupName = (id: string | null | undefined): string => {
    const g = catalog?.groups.find((x) => x.id === id);
    return g ? (g.parent ? `${groupName(g.parent)} › ${g.name}` : g.name) : 'Other layers';
  };
  const groups = [...new Set(choices.map((l) => groupName(l.group)))];
  return (
    <>
      {rows.map((r) => (
        <div key={r.layer.id} className="editor__added">
          <span className="editor__check">
            <input type="checkbox" className="checkbox" aria-label={`Show ${r.layer.name}`} checked={list[r.layer.id] === true} onChange={(e) => actions.setEditorLayer(aoiId, r.layer.id, e.target.checked)} />
            <button type="button" className="layer-look-button" title="Change colour and transparency" onClick={() => actions.clickLayer(r.layer.id)}>
              <LayerSwatch r={r} /> {r.layer.name}
            </button>
          </span>
          <button type="button" className="icon-button" aria-label={`Take ${r.layer.name} off this list`} title="Take off this list" onClick={() => actions.setEditorLayer(aoiId, r.layer.id, null)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <select className="input editor__add-layer" aria-label="Add a layer to the map" value="" onChange={(e) => e.target.value && actions.setEditorLayer(aoiId, e.target.value, true)}>
        <option value="">Add a layer…</option>
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {choices
              .filter((l) => groupName(l.group) === g)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </>
  );
}

/** What the distance does, in plain words (also in the Layout section). */
export const GAP_HINT = 'Roads and other gaps up to this wide between the properties are joined into one outline. 0 joins nothing.';

const NO_BANDS: Category[] = [];
/**
 * The property size bands. Always the same empty list when there are none: an unfinished draft reopens the editor at
 * start-up, sometimes before the catalogue is in, and a new list on each read makes React re-render until the panel fails.
 */
export const sizeBandsOf = (catalog: Catalog | null): Category[] =>
  catalog?.layers.find((l) => l.id === PROPERTY_LAYER_ID)?.style?.categories?.values ?? NO_BANDS;

export function EditorPanel({ editor }: { editor: EditorState }): ReactElement {
  const buffersBuilt = useStore((s) => s.catalog?.layers.find((l) => l.id === BUFFER_LAYER_ID)?.built ?? false);
  const parcelsBuilt = useStore((s) => s.catalog?.layers.find((l) => l.id === PARCEL_LAYER_ID)?.built ?? false);
  const sizeBands = useStore((s) => sizeBandsOf(s.catalog));
  const { draft, derived } = editor;
  const changed = hasChanges(editor);
  const unhandled = unhandledCount(editor);
  const legacy = legacyArea(editor);
  const creating = draft.mode === 'create';
  const splitProblems = Object.values(editor.splitProblems);
  const choosing = editor.tool === 'select';

  useEditorKeys();

  return (
    <div className="editor">
      {creating ? (
        <label className="field">
          <span className="field__label">Name</span>
          <input
            className="input editor__name-input"
            value={draft.name}
            placeholder="Unnamed AOI"
            maxLength={120}
            onChange={(e) => editorActions.setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
          />
        </label>
      ) : (
        <p className="editor__name">{draft.name || 'Unnamed AOI'}</p>
      )}
      {!creating && editor.base && <p className="editor__variation">Variation: {editor.base.variationName}</p>}
      <p className="editor__tag">Preliminary layout</p>

      <div className="editor__numbers" aria-live="polite">
        <span className="editor__big">{derived ? propertyText(derived.propertyCount, derived.hasOtherLand) : editor.previewError ? '–' : '…'}</span>
        <span className="editor__big">{derived ? formatHa(derived.areaHa) || '0 ha' : editor.previewError ? '–' : '…'}</span>
      </div>
      {!editor.ready && <p className="aoi-section__note">Loading property shapes…</p>}
      {editor.previewError && <p className="notice notice--warning">{editor.previewError}</p>}
      {editor.ready && editor.computing && <p className="aoi-section__note">Working out the outline…</p>}
      {editor.noEngine && (
        <p className="notice notice--warning">The outline and area preview cannot run in this browser. Selections are kept.</p>
      )}

      <ul className="editor__facts">
        <li title={GAP_HINT}>
          Gap joining: <NumberBox label="Gap joining, metres" value={draft.settings.gapJoinM} min={0} max={MAX_GAP_JOIN_M} onCommit={editorActions.setGapJoin} /> m
        </li>
        {legacy != null && (
          <li>
            Old app's saved area: {formatHa(legacy)}
            {editor.startDerived && <> · recalculated: {formatHa(editor.startDerived.areaHa)}</>}
          </li>
        )}
        {!creating && changed && editor.startDerived && derived && (
          <li>
            Area: {formatHa(editor.startDerived.areaHa)} → {formatHa(derived.areaHa)}
          </li>
        )}
        {derived?.hasOtherLand && <li>* the layout also has land that is not a whole property (part of a property, split, drawn or other land)</li>}
        {unhandled > 0 && (
          <li>
            {unhandled} saved {unhandled === 1 ? 'piece' : 'pieces'} of a kind this version cannot show yet: kept in the layout
          </li>
        )}
        {splitProblems.length > 0 && (
          <li className="is-warning">
            {splitProblems.length === 1 ? 'A split property' : `${splitProblems.length} split properties`} could not be cut again and{' '}
            {splitProblems.length === 1 ? 'is' : 'are'} left out of the preview: {splitProblems[0]}
          </li>
        )}
        {derived?.repaired?.length ? (
          <li className="is-warning">
            {derived.repaired.length} stored {derived.repaired.length === 1 ? 'shape was' : 'shapes were'} not a valid outline and{' '}
            {derived.repaired.length === 1 ? 'was' : 'were'} repaired for the calculation (area change{' '}
            {Math.round(derived.repaired.reduce((sum, r) => sum + r.areaChangeM2, 0)).toLocaleString('en-AU')} m²)
          </li>
        ) : null}
        {editor.unknownPfis.length > 0 && (
          <li className="is-warning">
            {editor.unknownPfis.length} saved {editor.unknownPfis.length === 1 ? 'property is' : 'properties are'} not in the current
            property map: kept, but not drawn
          </li>
        )}
      </ul>

      {editor.message && (
        <p className="notice notice--warning editor__message" role="status">
          <span>{editor.message}</span>
          <button className="icon-button" aria-label="Dismiss" onClick={editorActions.dismissMessage}>
            <Icon name="close" size={14} />
          </button>
        </p>
      )}

      {choosing && (
        <div className="editor__select-by" role="group" aria-label="Select by">
          <span className="field__label">Select by</span>
          <button className={`chip${editor.selectBy === 'property' ? ' is-active' : ''}`} aria-pressed={editor.selectBy === 'property'} onClick={() => editorActions.setSelectBy('property')}>
            Property
          </button>
          <button
            className={`chip${editor.selectBy === 'parcel' ? ' is-active' : ''}`}
            aria-pressed={editor.selectBy === 'parcel'}
            disabled={!parcelsBuilt}
            title={parcelsBuilt ? 'A click adds or removes a single parcel (zoom in until the parcel outlines show)' : 'The parcel map is not on this computer'}
            onClick={() => editorActions.setSelectBy('parcel')}
          >
            Parcel
          </button>
        </div>
      )}

      {choosing && <ReservesNote />}

      {choosing ? (
        <div className="editor__tools">
          <button className="button" onClick={editorActions.startDraw} disabled={!editor.ready} title="Draw a shape on the map to add land">
            <Icon name="pencil" /> {creating && draft.pieces.length === 0 ? 'Draw an area' : 'Draw extra land'}
          </button>
          <button
            className="button"
            onClick={editorActions.startSplit}
            disabled={!editor.ready || !draft.pieces.some((p) => p.kind === 'property')}
            title="Keep only part of a property: draw a line across it and choose a side"
          >
            <Icon name="split" /> Split property
          </button>
          <button className="button" onClick={editorActions.startParcels} disabled={!editor.ready} title="Keep only some parcels of a property">
            Use part of a property
          </button>
        </div>
      ) : (
        <ToolBox editor={editor} />
      )}

      <OtherLand editor={editor} />

      <fieldset className="editor__layers">
        <legend className="field__label">On the map</legend>
        <label className="editor__check">
          <input
            type="checkbox"
            className="checkbox"
            checked={editor.showProperties}
            onChange={(e) => editorActions.setShowProperties(e.target.checked)}
          />
          Property boundaries
        </label>
        {parcelsBuilt && (
          <label className="editor__check">
            <input type="checkbox" className="checkbox" checked={editor.selectBy === 'parcel' || editor.showParcels} disabled={editor.selectBy === 'parcel'} onChange={(e) => editorActions.setShowParcels(e.target.checked)} />
            Parcel boundaries
          </label>
        )}
        <label className="editor__check">
          <input type="checkbox" className="checkbox" checked={editor.colourBySize} onChange={(e) => editorActions.setColourBySize(e.target.checked)} />
          Colour properties by size
        </label>
        {editor.colourBySize && sizeBands.length > 0 && (
          <div className="editor__size-bands" aria-label="Property size bands">
            {sizeBands.map((b) => (
              <span key={String(b.value)} className="editor__size-band">
                <span className="editor__size-swatch" style={{ background: b.color, borderColor: b.outline ?? b.color }} aria-hidden="true" />
                {b.label}
              </span>
            ))}
          </div>
        )}
        <label className={`editor__check${buffersBuilt ? '' : ' is-disabled'}`}>
          <input
            type="checkbox"
            className="checkbox"
            disabled={!buffersBuilt}
            checked={buffersBuilt && editor.showBuffers}
            onChange={(e) => editorActions.setShowBuffers(e.target.checked)}
          />
          1 km dwelling buffers (reference)
        </label>
        {!buffersBuilt && <p className="field__hint">The 1 km dwelling-buffer layer has not been built yet.</p>}
        <DwellingChecks editor={editor} />
        <AddedLayers aoiId={draft.aoiId} />
      </fieldset>

      <div className="editor__actions">
        <button
          className="button"
          onClick={editorActions.undo}
          disabled={draft.undo.length === 0 && choosing}
          title="Undo the last change (Ctrl+Z)"
        >
          <Icon name="undo" /> Undo
        </button>
        <span className="spacer" />
        <button className="button" onClick={editorActions.cancel}>
          Cancel
        </button>
        <button
          className="button button--primary"
          onClick={editorActions.finish}
          disabled={creating && draft.pieces.length === 0}
          title={creating && draft.pieces.length === 0 ? 'Add some land first' : undefined}
        >
          Finish
        </button>
      </div>
      <p className="aoi-section__note">Your layout is saved as a draft as you work. Preliminary prospecting information only.</p>

      {editor.dialog === 'finish' && <FinishDialog editor={editor} />}
      {editor.dialog === 'cancel' && (
        <ConfirmDialog
          title="Throw away your changes?"
          message={
            creating
              ? 'The land you chose is discarded and no AOI is created.'
              : 'The layout goes back to how it was saved. Nothing saved is changed.'
          }
          confirmLabel="Throw away"
          onCancel={editorActions.closeDialog}
          onConfirm={editorActions.discard}
        />
      )}
    </div>
  );
}

/** Running area of the shape being drawn, including a corner at the mouse. */
function SketchArea(): ReactElement | null {
  const sketch = useStore((s) => s.editor?.sketch);
  const cursor = useSketchCursor((s) => s.cursor);
  if (!sketch || sketch.length === 0) return null;
  const ha = editorActions.sketchAreaM2(sketch, cursor) / 10_000;
  return (
    <p className="editor-hint__area">
      Area so far: <strong>{areaText(ha)}</strong>
    </p>
  );
}

/** Short instructions at the bottom right of the map, for what a click does right now. */
/** Dwelling points and their internal / external setback circles follow the preview outline (feature 4). */
function DwellingChecks({ editor }: { editor: EditorState }): ReactElement {
  const list = editor.dwellings ?? [];
  const internal = list.filter((d) => d.internal && mayBeHouse(d.class)).length;
  const external = list.filter((d) => !d.internal && mayBeHouse(d.class)).length;
  return (
    <>
      <label className="editor__check">
        <input
          type="checkbox"
          className="checkbox"
          checked={editor.showDwellings}
          onChange={(e) => editorActions.setShowDwellings({ showDwellings: e.target.checked })}
        />
        Houses {editor.dwellings ? `(${internal} inside, ${external} nearby)` : ''}
      </label>
      <label className="editor__check">
        <input
          type="checkbox"
          className="checkbox"
          checked={editor.showInternal}
          onChange={(e) => editorActions.setShowDwellings({ showInternal: e.target.checked })}
        />
        Setback circles, inside
      </label>
      <label className="editor__check">
        <input
          type="checkbox"
          className="checkbox"
          checked={editor.showExternal}
          onChange={(e) => editorActions.setShowDwellings({ showExternal: e.target.checked })}
        />
        Setback circles, nearby
      </label>
      {editor.dwellingMessage && <p className="field__hint">{editor.dwellingMessage}</p>}
    </>
  );
}

export function EditorHint(): ReactElement {
  const tool = useStore((s) => s.editor?.tool ?? 'select');
  const stage = useStore((s) => s.editor?.split?.stage ?? null);
  const selectBy = useStore((s) => s.editor?.selectBy ?? 'property');
  const zoom = useStore((s) => s.view.camera?.zoom ?? 0);
  const parcelZoom = useStore((s) => s.catalog?.layers.find((l) => l.id === PARCEL_LAYER_ID)?.minzoom ?? 11);
  if (tool === 'draw') {
    return (
      <div className="editor-hint card" role="note">
        <p>
          <strong>Click</strong> to add a corner.
        </p>
        <p>
          <strong>Double-click</strong> or click the first corner to finish.
        </p>
        <p>
          <strong>Backspace</strong> removes the last corner, <strong>Escape</strong> cancels.
        </p>
        <SketchArea />
      </div>
    );
  }
  if (tool === 'parcels') {
    return (
      <div className="editor-hint card" role="note">
        <p>
          <strong>Click a property</strong>, then <strong>click its parcels</strong> to tick or untick them.
        </p>
        <p>
          <strong>Escape</strong> cancels.
        </p>
      </div>
    );
  }
  if (tool === 'split') {
    return (
      <div className="editor-hint card" role="note">
        {stage === 'pick' && (
          <p>
            <strong>Click a shaded property</strong> (or part of one) to split it.
          </p>
        )}
        {stage === 'line' && (
          <>
            <p>
              <strong>Click</strong> to add points of the cut line, from outside the property to outside it.
            </p>
            <p>
              <strong>Double-click</strong> or <strong>Enter</strong> to finish the line.
            </p>
          </>
        )}
        {stage === 'choose' && (
          <p>
            <strong>Click the side to keep.</strong>
          </p>
        )}
        <p>
          <strong>Escape</strong> cancels the split.
        </p>
      </div>
    );
  }
  if (selectBy === 'parcel') {
    return (
      <div className="editor-hint card" role="note">
        {zoom < parcelZoom ? (
          <p>
            <strong>Zoom in</strong> to see the parcel outlines (they show from zoom {parcelZoom}).
          </p>
        ) : (
          <>
            <p>
              <strong>Click a parcel</strong> to add it.
            </p>
            <p>
              <strong>Click a selected one</strong> to remove it.
            </p>
          </>
        )}
        <p>
          <strong>Ctrl+Z</strong> undoes the last change.
        </p>
      </div>
    );
  }
  return (
    <div className="editor-hint card" role="note">
      <p>
        <strong>Click a property</strong> to add it.
      </p>
      <p>
        <strong>Click a selected one</strong> to remove it.
      </p>
      <p>
        <strong>Ctrl+Z</strong> undoes the last change.
      </p>
    </div>
  );
}

/** Queensland: reserves are greyed on the map and cannot be chosen, with a short "About" line on what they are. */
export function ReservesNote({ state = currentState() }: { state?: StateInfo }): ReactElement | null {
  // NSW (8 Dec 2026): reserves would be refused too, but its property copy has no reserves yet, and the wording is Queensland's.
  if (!state.reservesNotSelectable || state.id !== 'qld') return null;
  return (
    <details className="how-to-edit editor__reserves">
      <summary>Grey dashed lots are reserves: they cannot be part of an AOI</summary>
      <p className="field__hint">{RESERVE_ABOUT} Freehold, lease, state land and protected land can be chosen.</p>
    </details>
  );
}
