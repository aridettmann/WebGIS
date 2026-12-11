// The Turbines section (section rethink, docs/spec/05-section-rethink.md "Turbines"): one headline, the free land,
// the machine line, one main button (Generate layout, then Edit turbines with "Fill the free land again"), the
// problems walk-through and "What limits the land". No Save buttons: every change saves itself; Undo takes it back.
// Plus the card beside a turbine, a keep-out area or excluded land. Preliminary prospecting information only.
import { HowToEdit, MoreFold, Stats } from '../ui/SectionParts';
import type { AoiSection } from '../dwellings/dwellingState';
import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { EXISTING_SIZE_RANGES, RULE_INFO, TERRAIN_RANGES, existingSize, metres, rulesWithoutData, snapD, terrainLimits } from '@webgis/geometry/rules';
import { currentState, ruleNoteHere, sectionOffered, usesVictorianRules } from '../state/states';
import { TURBINE_LIMITS, capacityMw, spacingOf, type TurbineModel } from '@webgis/geometry/turbines';
import { dwellingActions } from '../dwellings/dwellingActions';
import { loadCapabilities, useCapabilities } from '../state/capabilities';
import { actions, useLegendHoverCleanup, useStore } from '../state/store';
import { useEyeMode } from '../topography/view3d';
import { Icon } from '../ui/icons';
import { useRenameMenu } from '../ui/RenameMenu';
import { turbineActions } from './turbineActions';
import { turbineCardHost } from './turbineCardHost';
import { ImportLayoutButton, ImportLayoutNotes } from './LayoutImport';
import { BomOffer } from '../wind/BomOffer';
import { LIMIT_COLORS } from './turbineMap';
import { openExport } from '../export/ExportDialog';
import { limitHighlight } from '../legend/aoiHighlight';
import { turbineScreens } from './turbineScreens';
import { existingSizeWords, existingWords, typicalRotor } from './existingTurbines';
import './existingTurbineLoader';
import { ACCIONA_LAYOUT_NAME, insideWords, machineOf, machineWords, projectBadge, projectKind, sourceWords } from '@webgis/geometry/accionaProjects';
import { accionaShown, shownView } from './shownLayout';
import { Swatch } from '../ui/Swatch';
import { landLimits, problemTurbines, rollUp, currentLayouts, type TurbineView } from './turbineState';
import { MAX_LAYOUTS, MAX_LAYOUT_NAME, layoutLabel, layoutNameOk, type TurbineLayout } from '@webgis/geometry/turbineLayouts';
import { biggestLimits, freeLandText, headlineText, problemList, problemsText, useTurbineUi, whyWords } from './turbineUi';

const n = (v: number): string => v.toLocaleString('en-AU');

export function TurbinesSection(): ReactElement {
  const tv = useStore((s) => s.turbines);
  const edit = useTurbineUi((u) => u.edit);
  const [more, setMore] = useState(false);
  if (!tv) return <p className="aoi-section__note">Turbines load once the layout is open.</p>;
  const problems = problemTurbines(tv.problems).size;
  const real = accionaShown(tv);
  const showLimits = (): void => {
    setMore(true);
    setTimeout(() => document.getElementById('turbines-limits')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  };
  const messages = (
    <>
      {tv.message && <p className="notice notice--warning" role="alert">{tv.message}</p>}
      {tv.land.message && <p className="notice notice--warning">{tv.land.message}</p>}
      <ProjectMessage tv={tv} />
      <LayoutPicker tv={tv} />
      <ImportLayoutNotes tv={tv} />
    </>
  );
  // A linked AOI's real turbines (RenewMap): looked at, not edited, filled or checked for problems.
  if (real)
    return (
      <div className="turbines">
        {messages}
        <AccionaLayout real={real} />
        <FreeLand tv={tv} showLimits={showLimits} />
        <LandLimits tv={tv} />
        <EllipsesOption />
        <div className="dwellings__actions">
          <SaveState tv={tv} />
        </div>
        <View3d />
        <MoreFold open={more} onToggle={setMore}>
          <RollUp tv={tv} />
        </MoreFold>
      </div>
    );
  return (
    <div className="turbines">
      {messages}
      <BomOffer />
      <p className="section-headline">
        {headlineText(tv.turbines.length, capacityMw(tv.turbines.length, tv.settings.turbine), 0)}
        {problems > 0 && (
          <>
            {' · '}
            <button className="link-button turbines__problems-link" onClick={() => turbineScreens.showProblem(0)}>
              {problemsText(problems)}
            </button>
          </>
        )}
      </p>
      <Stats
        items={[
          { value: n(tv.turbines.length), label: 'turbines' },
          { value: n(Math.round(capacityMw(tv.turbines.length, tv.settings.turbine))), label: 'MW' },
          { value: n(problems), label: problems === 1 ? 'problem' : 'problems', problem: problems > 0 },
        ]}
      />
      <FreeLand tv={tv} showLimits={showLimits} />
      <LandLimits tv={tv} />
      {!tv.settings.turbine.guideSpacing && <EllipsesOption />}
      <MainButtons tv={tv} />
      {tv.turbines.length > 0 && <View3d />}
      {edit && <EditPanel />}
      <ProblemWalk />
      <More tv={tv} open={more} onToggle={setMore} />
    </div>
  );
}

/** Why a linked AOI's real turbines are not on screen: nothing when they are, or when the project has none to show. */
function ProjectMessage({ tv }: { tv: TurbineView }): ReactElement | null {
  const p = tv.project;
  if (!p) return null;
  if (p.status === 'missing') return <p className="notice notice--warning">This AOI is the ACCIONA project {p.name}, but the RenewMap file is not on this computer, so its real turbines cannot be shown here.</p>;
  if (p.status === 'gone') return <p className="notice notice--warning">This AOI is the ACCIONA project {p.name}, but it is not in this computer’s RenewMap file ({sourceWords(p.date)}), so its turbines cannot be shown.</p>;
  if (p.status === 'none' && projectKind(p.project?.technology ?? '') === 'wind') return <p className="notice">RenewMap has no turbine positions for {p.name} yet.</p>;
  return null;
}

/** The read-only ACCIONA layout: how many, how big, which machine, where it comes from. */
function AccionaLayout({ real }: { real: NonNullable<ReturnType<typeof accionaShown>> }): ReactElement {
  const { layout, project } = real;
  const machines = project.machines.map(machineWords).filter(Boolean);
  return (
    <>
      <p className="section-headline">
        {n(layout.turbines.length)} turbines{layout.mw !== null && ` · ${n(layout.mw)} MW`}
      </p>
      <Stats
        items={[
          { value: n(layout.turbines.length), label: 'turbines' },
          ...(layout.mw !== null ? [{ value: n(Math.round(layout.mw)), label: 'MW' }] : []),
          { value: n(layout.inside), label: 'inside the AOI' },
        ]}
      />
      <p className="turbines__land">{insideWords(layout).replace(/^a/, 'A')}.</p>
      <p className="turbines__land">
        {machines.length ? `Turbine: ${machines.join('; ')}.` : 'RenewMap does not give the turbine model or size.'}
        {!layout.sizeKnown && ` Not all of the size is in RenewMap, so 3D, Topography and Airports use a ${n(layout.model.rotorM)} m rotor on a ${n(layout.model.hubM)} m hub.`}
      </p>
      <p className="field__hint">
        {project.name}, from {sourceWords(real.date)}. Read-only: to try your own turbines here, press + New layout.
      </p>
    </>
  );
}

/**
 * Named layouts on the same land (owner, 30 Nov 2026: "Saved layouts to switch"): one button per layout with its
 * turbines and MW, the active one highlighted; click to switch, right-click, double-click or the pencil to rename, × to delete
 * (not the last one; Ctrl+Z brings it back); "+ New layout" copies the active one. Every change saves by itself.
 */
function LayoutPicker({ tv }: { tv: TurbineView }): ReactElement {
  const [renaming, setRenaming] = useState<string | null>(null);
  const all = currentLayouts(tv);
  const busy = !!tv.generation;
  const several = all.layouts.length > 1;
  // A linked AOI: the real layout first, then the AOI's own. An own layout nobody has used yet is not listed with it.
  const real = tv.project?.layout ?? null;
  const shown = !!accionaShown(tv);
  const unused = !several && tv.turbines.length === 0;
  return (
    <div className="turbines__layouts" role="group" aria-label="Turbine layouts">
      {real && (
        <span className={`turbines__layout${shown ? ' is-active' : ''}`}>
          <button
            className="turbines__layout-pick"
            aria-pressed={shown}
            disabled={busy}
            title="The project’s real turbines, from RenewMap (read-only)"
            onClick={() => {
              if (shown) return;
              turbineScreens.layoutChanged();
              turbineActions.showAcciona(true);
            }}
          >
            {[ACCIONA_LAYOUT_NAME, n(real.turbines.length), real.mw !== null ? `${n(Math.round(real.mw))} MW` : ''].filter(Boolean).join(' · ')}
          </button>
        </span>
      )}
      {all.layouts.map((l) => {
        if (shown && unused) return null;
        const active = !shown && l.id === all.active;
        if (renaming === l.id) return <RenameBox key={l.id} id={l.id} name={l.name} others={all.layouts} onDone={() => setRenaming(null)} />;
        return (
          <span key={l.id} className={`turbines__layout${active ? ' is-active' : ''}`}>
            <LayoutPick layout={l} active={active} loaded={l.id === all.active} disabled={busy && !active} rename={() => setRenaming(l.id)} />
            {active && (
              <button className="turbines__layout-icon" aria-label={`Rename ${l.name}`} title="Rename" onClick={() => setRenaming(l.id)}>
                <Icon name="pencil" />
              </button>
            )}
            {several && (
              <button
                className="turbines__layout-icon"
                aria-label={`Delete ${l.name}`}
                title="Delete this layout (Ctrl+Z brings it back)"
                disabled={busy}
                onClick={() => {
                  if (active) turbineScreens.layoutChanged();
                  turbineActions.deleteLayout(l.id);
                }}
              >
                <Icon name="close" />
              </button>
            )}
          </span>
        );
      })}
      <button
        className="button button--small turbines__layout-new"
        disabled={busy || all.layouts.length >= MAX_LAYOUTS}
        title={all.layouts.length >= MAX_LAYOUTS ? `At most ${MAX_LAYOUTS} layouts` : shown ? 'Your own layout on this land; the ACCIONA layout stays as it is' : 'A copy of the layout shown, to change without losing this one'}
        onClick={() => {
          if (shown) turbineScreens.layoutChanged();
          turbineActions.newLayout();
        }}
      >
        + New layout
      </button>
      <ImportLayoutButton disabled={busy} />
    </div>
  );
}

/** One layout's name button: click to switch, right-click (or the Menu key) or double-click to rename. */
/** `loaded`: the AOI's active layout, while the ACCIONA layout may be the one shown. */
function LayoutPick({ layout, active, loaded, disabled, rename }: { layout: TurbineLayout; active: boolean; loaded: boolean; disabled: boolean; rename: () => void }): ReactElement {
  const readOnly = useStore((s) => !!s.openAoi?.detail?.abandoned);
  const { on, menu } = useRenameMenu(readOnly ? null : rename);
  return (
    <>
      <button
        className="turbines__layout-pick"
        aria-pressed={active}
        disabled={disabled}
        title={active ? `${layout.name} is shown. Right-click or double-click to rename.` : `Show ${layout.name} (right-click or double-click to rename)`}
        onClick={() => {
          if (active) return;
          turbineScreens.layoutChanged();
          turbineActions.showAcciona(false);
          if (!loaded) turbineActions.switchLayout(layout.id);
        }}
        onDoubleClick={rename}
        {...on}
      >
        {layoutLabel(layout)}
      </button>
      {menu}
    </>
  );
}

/** Renaming a layout: Enter or leaving the box keeps the name, Escape cancels; a name in use is refused. */
function RenameBox({ id, name, others, onDone }: { id: string; name: string; others: { id: string; name: string }[]; onDone: () => void }): ReactElement {
  const [text, setText] = useState(name);
  const ok = layoutNameOk(others, id, text);
  const commit = (): void => {
    if (ok) turbineActions.renameLayout(id, text);
    onDone();
  };
  return (
    <span className="turbines__layout is-active">
      <input
        className={`input turbines__layout-name${ok ? '' : ' is-invalid'}`}
        value={text}
        maxLength={MAX_LAYOUT_NAME}
        autoFocus
        aria-label="Layout name"
        title={ok ? 'Enter to keep, Escape to cancel' : 'Another layout has this name (or it is empty)'}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation(); // Delete, Backspace and Ctrl+Z belong to the box here, not the map
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') onDone();
        }}
      />
    </span>
  );
}

/** "Show available land constraints" (owner, 24 Nov 2026): every constraint that takes land, each in its own colour. */
export function LandLimits({ tv }: { tv: TurbineView }): ReactElement | null {
  const on = useTurbineUi((u) => !u.hidden.includes('limits'));
  const off = useTurbineUi((u) => u.limitsHidden);
  useLegendHoverCleanup((h) => h.layerId.startsWith('aoi-row:limit-'));
  if (!tv.land.summary) return null;
  const rows = landLimits(tv);
  return (
    <div className="turbines__limits">
      <label className="checkbox-row">
        <input type="checkbox" className="checkbox" checked={on} onChange={() => turbineScreens.toggleRow('limits')} />
        <span>Show available land constraints</span>
      </label>
      {on && (rows.length ? (
        <ul>
          {rows.map((r) => (
            // Resting the pointer on a ticked row lights that constraint on the map (owner, 30 Nov 2026).
            <li
              key={r.key}
              onMouseEnter={() => actions.setLegendHover(off.includes(r.key) ? null : limitHighlight(r.key))}
              onMouseLeave={() => actions.setLegendHover(null)}
            >
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={!off.includes(r.key)}
                  onChange={() => {
                    // Ticked back on lights it at once; unticked drops the highlight with the area.
                    actions.setLegendHover(off.includes(r.key) ? limitHighlight(r.key) : null);
                    turbineScreens.toggleLimit(r.key);
                  }}
                />
                <Swatch kind="area" color={LIMIT_COLORS[r.key]} />
                <span className="turbines__limit-name">{r.name}</span>
                <span className="turbines__rule-ha">{r.ha < 1 ? 'under 1' : n(Math.round(r.ha))} ha</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dwellings__muted">Nothing limits the land here.</p>
      ))}
      {on && (
        <button className="link-button" title="The available land, what each rule takes, the buffers and what makes them, with a legend" onClick={() => openExport(['constraints'])}>
          Export these…
        </button>
      )}
    </div>
  );
}

/** One line: "Free land: 2,163 of 7,071 ha. Biggest limits: houses, transmission lines." (the list is under More). */
export function FreeLand({ tv, showLimits }: { tv: TurbineView; showLimits: () => void }): ReactElement {
  const s = tv.land.summary;
  const busy = tv.land.status === 'loading' || tv.land.status === 'updating';
  if (!s) return <p className="dwellings__muted">{tv.land.status === 'unavailable' ? 'Free land cannot be worked out here.' : 'Working out the free land…'}</p>;
  const top = biggestLimits(rollUp(tv));
  return (
    <p className="turbines__land">
      {freeLandText(s.availableHa, s.boundaryHa)}.{top.length > 0 && ` Biggest limits: ${top.join(', ')}.`}{' '}
      <button className="link-button" onClick={showLimits}>
        What limits the land
      </button>
      {busy && <span className="dwellings__muted"> · updating…</span>}
    </p>
  );
}

/** "Turbine: 6.8 MW · 175 m rotor · 150 m hub — change": three boxes that apply and save by themselves. */
function MachineLine({ model }: { model: TurbineModel }): ReactElement {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <p className="dwellings__setbacks">
        Turbine: {n(model.ratingMw)} MW · {n(model.rotorM)} m rotor · {n(model.hubM)} m hub —{' '}
        <button className="link-button" onClick={() => setOpen(true)}>
          change
        </button>
      </p>
    );
  }
  const L = TURBINE_LIMITS;
  return (
    <p className="dwellings__setbacks">
      Turbine: <NumberBox label="Rating, MW" value={model.ratingMw} min={L.ratingMw[0]} max={L.ratingMw[1]} decimals={2} autoFocus onCommit={(ratingMw) => turbineActions.setTurbineModel({ ...model, ratingMw })} /> MW ·{' '}
      <NumberBox label="Rotor, metres" value={model.rotorM} min={L.rotorM[0]} max={L.rotorM[1]} onCommit={(rotorM) => turbineActions.setTurbineModel({ ...model, rotorM })} /> m rotor ·{' '}
      <NumberBox label="Hub height, metres" value={model.hubM} min={L.hubM[0]} max={L.hubM[1]} onCommit={(hubM) => turbineActions.setTurbineModel({ ...model, hubM })} /> m hub —{' '}
      <button className="link-button" onClick={() => setOpen(false)}>
        close
      </button>
    </p>
  );
}

/** A number box: applies on Enter, on leaving it, and 0.7 s after typing stops; out-of-range values are refused. */
export function NumberBox(props: { label: string; value: number; min: number; max: number; decimals?: number; autoFocus?: boolean; onCommit: (v: number) => void }): ReactElement {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  const f = 10 ** (props.decimals ?? 0);
  const value = Math.round(Number(text) * f) / f;
  const valid = text.trim() !== '' && Number.isFinite(value) && value >= props.min && value <= props.max;
  const { onCommit, value: current } = props;
  useEffect(() => {
    if (!valid || value === current) return;
    const t = setTimeout(() => onCommit(value), 700);
    return () => clearTimeout(t);
  }, [valid, value, current, onCommit]);
  const commit = (): void => {
    if (valid && value !== current) onCommit(value);
    else if (!valid) setText(String(current));
  };
  return (
    <input
      className={`input dwellings__metres${valid ? '' : ' is-invalid'}`}
      inputMode="decimal"
      value={text}
      autoFocus={props.autoFocus}
      aria-label={props.label}
      title={`${props.min.toLocaleString('en-AU')} to ${props.max.toLocaleString('en-AU')}`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(String(current));
      }}
    />
  );
}

export function MainButtons({ tv }: { tv: TurbineView }): ReactElement {
  const g = tv.generation;
  const landReady = tv.land.summary !== null && tv.land.status !== 'loading';
  const kept = tv.turbines.filter((t) => t.kept).length;
  if (g) {
    return (
      <div className="turbines__generating">
        <div className="turbines__progress" role="progressbar" aria-valuenow={Math.round(g.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="turbines__progress-bar" style={{ width: `${Math.round(g.fraction * 100)}%` }} />
        </div>
        <span className="dwellings__muted">{g.message}</span>
        <button className="button button--small" onClick={turbineActions.cancelGenerate}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="dwellings__actions">
      {tv.turbines.length === 0 ? (
        <button className="button button--primary" disabled={!landReady} title={landReady ? 'Fill the free land with turbines' : 'Waiting for the free land'} onClick={() => void turbineActions.generate()}>
          Generate layout
        </button>
      ) : (
        <>
          <button
            className={`button${tv.settings.turbine.guideSpacing ? '' : ' button--primary'}`}
            disabled={!landReady}
            title="Turbines marked “kept” stay; the others are placed again (Undo brings them back)"
            onClick={() => void turbineActions.generate()}
          >
            Fill the free land again
          </button>
          {kept > 0 && (
            <button
              className="button"
              title="Turbines you placed, moved or kept (dark ring) are no longer held in place when you fill the free land again. Nothing moves now."
              onClick={turbineActions.releaseAll}
            >
              Unlock all turbines ({n(kept)})
            </button>
          )}
        </>
      )}
      <SaveState tv={tv} />
    </div>
  );
}

function SaveState({ tv }: { tv: TurbineView }): ReactElement | null {
  if (tv.saving) return <span className="dwellings__muted">Saving…</span>;
  if (tv.dirty) return <span className="dwellings__muted">Saving in a moment</span>;
  return null;
}

/** Shown only while something is selected or a keep-out area is being drawn (the tips are under More, "How to edit"). */
function EditPanel(): ReactElement | null {
  const selection = useTurbineUi((u) => u.selection);
  const drawing = useTurbineUi((u) => u.drawing);
  if (!drawing && selection.length === 0) return null;
  return (
    <div className="check">
      {drawing ? (
        <p className="check__where">
          <strong>Drawing a keep-out area:</strong> click the corners; double-click or Enter to finish, Backspace takes back a corner, Escape
          cancels. {drawing.length > 0 ? `${drawing.length} corner${drawing.length === 1 ? '' : 's'} so far.` : ''}
        </p>
      ) : (
        <p className="check__where">
          <strong>{n(selection.length)} selected</strong> — Delete removes {selection.length === 1 ? 'it' : 'them'}.{' '}
          <button className="link-button" onClick={turbineScreens.removeSelected}>
            Remove selected
          </button>
        </p>
      )}
    </div>
  );
}

/** "3 problems" walks through the problem turbines one at a time. */
function ProblemWalk(): ReactElement | null {
  const at = useTurbineUi((u) => u.problemAt);
  const problems = useStore((s) => s.turbines?.problems);
  if (at === null || !problems) return null;
  const list = problemList(problems);
  if (!list.length) return <p className="dwellings__muted">No problems left.</p>;
  const item = list[Math.min(at, list.length - 1)]!;
  return (
    <div className="turbines__walk">
      <p>
        <strong>
          Problem {Math.min(at, list.length - 1) + 1} of {list.length}: {item.id}
        </strong>
      </p>
      <ul>
        {item.messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      <div className="dwellings__actions">
        <button className="button button--small" onClick={turbineScreens.previousProblem}>
          Previous
        </button>
        <button className="button button--small" onClick={turbineScreens.nextProblem}>
          Next
        </button>
        <button className="button button--small button--quiet" onClick={turbineScreens.closeProblems}>
          Close
        </button>
      </div>
    </div>
  );
}

/** What limits the land, keep-out areas, the machine, spacing, the minimum distance and the wind direction rows face. */
function More({ tv, open, onToggle }: { tv: TurbineView; open: boolean; onToggle: (open: boolean) => void }): ReactElement {
  const edit = useTurbineUi((u) => u.edit);
  const drawing = useTurbineUi((u) => u.drawing);
  const model = tv.settings.turbine;
  const s = spacingOf(model);
  const L = TURBINE_LIMITS;
  return (
    <MoreFold open={open} onToggle={onToggle}>
          <RollUp tv={tv} />
          {edit && (
            <p>
              <button className="button button--small" disabled={!!drawing} onClick={turbineScreens.startDrawing}>
                <Icon name="pencil" /> Draw a keep-out area
              </button>
            </p>
          )}
          <MachineLine model={tv.settings.turbine} />
          <HowToEdit>
            Click a turbine to select it; drag it to move it; double-click empty land to add one; hold Shift and drag over empty map to select
            several; Delete removes the selected ones; Ctrl+Z undoes and Ctrl+Shift+Z (or Ctrl+Y) redoes. A turbine you place or move is kept
            when the free land is filled again.
          </HowToEdit>
          <p>
            Spacing {model.spacing ? 'set by hand' : `from the rotor (8 × along the wind, 3 × across)`}:{' '}
            <NumberBox label="Along the wind, metres" value={s.alongM} min={L.minM[0]} max={L.minM[1]} onCommit={(alongM) => turbineActions.setTurbineModel({ ...model, spacing: { alongM: Math.max(alongM, s.acrossM), acrossM: s.acrossM } })} /> m along ·{' '}
            <NumberBox label="Across the wind, metres" value={s.acrossM} min={L.minM[0]} max={L.minM[1]} onCommit={(acrossM) => turbineActions.setTurbineModel({ ...model, spacing: { alongM: Math.max(s.alongM, acrossM), acrossM } })} /> m across
            {model.spacing && (
              <>
                {' — '}
                <button className="link-button" onClick={() => turbineActions.setTurbineModel({ ...model, spacing: null })}>
                  back to the rotor rule
                </button>
              </>
            )}
          </p>
          <p>
            Minimum distance between turbines: <NumberBox label="Minimum distance, metres" value={model.minM} min={L.minM[0]} max={L.minM[1]} onCommit={(minM) => turbineActions.setTurbineModel({ ...model, minM })} /> m
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              className="checkbox"
              checked={!model.guideSpacing}
              onChange={(e) => {
                const { guideSpacing: _, ...rest } = model;
                turbineActions.setTurbineModel(e.target.checked ? rest : { ...rest, guideSpacing: true });
              }}
            />
            <span>Count a turbine inside another’s spacing ellipse as a problem</span>
          </label>
          <p className="field__hint">Off for imported layouts, which follow more detailed wind data. Turbines closer than the minimum distance are always a problem.</p>
          {model.guideSpacing && <EllipsesOption />}
          {/* The terrain rule needs Victoria's elevations: offered only where it can be on (owner, 7 Dec 2026). */}
          {usesVictorianRules() && <TerrainOption tv={tv} />}
          <p>
            Rows face wind from {Math.round(tv.settings.wind.fromDeg)}° —{' '}
            <button className="link-button" onClick={() => dwellingActions.showSection('wind')}>
              set in Wind
            </button>
          </p>
    </MoreFold>
  );
}

/**
 * "Avoid steep ground and valleys" (spec 03 "Optional terrain screening"), off by default: every site is compared
 * with the ground 250 m away; steeper than the slope limit, or lower than the ground around by the valley depth,
 * keeps turbines off. Among layouts with the same number of turbines, the windier, higher sites win.
 */
/**
 * "Show the spacing ellipse around every turbine" (owner, 22 Nov 2026): the same switch as the legend's "Spacing
 * ellipses" row, offered under "Show available land constraints" (owner, 26 Nov 2026) so the whole wind farm's spacing can be seen at once. Kept for the session.
 */
function EllipsesOption(): ReactElement {
  const on = useTurbineUi((u) => !u.hidden.includes('ellipses'));
  // Also around the turbines of operating (and being-built) wind farms within 10 km (owner, 30 Nov 2026).
  const existing = useStore((s) => shownView(s.turbines)?.existing);
  const existingText = on && existing ? existingWords(existing) : null;
  return (
    <div className="turbines__ellipses">
      <label className="checkbox-row">
        <input type="checkbox" className="checkbox" checked={on} onChange={() => turbineScreens.toggleRow('ellipses')} />
        <span>Show the spacing ellipse around every turbine</span>
      </label>
      {existingText && <p className="field__hint">{existingText}</p>}
      <details className="how-to-edit">
        <summary>What the ellipses mean</summary>
        <p className="field__hint">Each ellipse is the clear space a turbine needs: long along the wind, short across it. No other turbine should sit inside it.</p>
        <p className="field__hint">
          White ellipses are around turbines of existing wind farms (RenewMap): dashed for operating, dotted (light grey) for being built. Each is 8 rotor diameters along the wind and 3 across unless changed in “Existing turbines’ spacing”
          (What limits the land), from that turbine's own rotor when the data has it, else this AOI's rotor, at least the minimum distance, and turned to this AOI's wind. While “Existing turbines’ spacing” is on (What limits the land; on by default), their ellipses are not free land, Generate layout puts no turbine inside them and the problem check flags any turbine that is.
        </p>
      </details>
    </div>
  );
}

function TerrainOption({ tv }: { tv: TurbineView }): ReactElement {
  const caps = useCapabilities((c) => c.caps);
  useEffect(() => void loadCapabilities(), []);
  const rule = tv.settings.rules.terrain;
  const lim = terrainLimits(tv.settings.rules);
  const missing = caps !== null && caps.terrain === false;
  return (
    <div className="turbines__terrain">
      <label className="checkbox-row">
        <input type="checkbox" className="checkbox" checked={rule.on} onChange={(e) => turbineActions.setRule('terrain', { on: e.target.checked })} />
        <span>Avoid steep ground and valleys</span>
      </label>
      {rule.on && (
        <p>
          Keep turbines off ground steeper than{' '}
          <NumberBox label="Steepest slope, percent" value={lim.slopePct} min={TERRAIN_RANGES.slopePct[0]} max={TERRAIN_RANGES.slopePct[1]} onCommit={(slopePct) => turbineActions.setRule('terrain', { slopePct })} />% or{' '}
          <NumberBox label="Deepest valley, metres" value={lim.valleyM} min={TERRAIN_RANGES.valleyM[0]} max={TERRAIN_RANGES.valleyM[1]} onCommit={(valleyM) => turbineActions.setRule('terrain', { valleyM })} /> m or more below the ground 250 m around.
        </p>
      )}
      <p className="field__hint">
        {missing
          ? 'Ground elevations are not on this computer yet, so this cuts nothing for now.'
          : 'From Geoscience Australia’s 1-second elevation model. Among layouts with the same number of turbines, the one on windier, higher ground is kept. Preliminary screening only.'}
      </p>
    </div>
  );
}

const SECTION_WORDS: Record<string, string> = {
  dwellings: 'Dwellings',
  'brolga-wetlands': 'Brolga & wetlands',
  grid: 'Grid',
  airports: 'Airports',
  planning: 'Planning',
  vegetation: 'Native vegetation',
  telecom: 'Telecom',
  heritage: 'Cultural heritage',
};
/** Sections that are built (their rules are set there, with a link); the others are set here for now. */
const BUILT_SECTIONS = new Set(['dwellings', 'brolga-wetlands', 'grid', 'airports', 'planning', 'vegetation', 'telecom', 'heritage']);
/** Where a rule's section lives in the AOI's section tiles. */
const SECTION_TILE: Record<string, AoiSection> = {
  dwellings: 'dwellings',
  'brolga-wetlands': 'wetlands',
  grid: 'grid',
  airports: 'airports',
  planning: 'planning',
  vegetation: 'vegetation',
  telecom: 'telecom',
  heritage: 'heritage',
};

/** "What limits the land": each rule with its distance, an on/off switch and the land it takes. */
function RollUp({ tv }: { tv: TurbineView }): ReactElement {
  // In a state with its own data for some rules (Queensland), those rules are listed even while off, so they can be
  // switched on here (their sections are not offered there).
  const state = currentState();
  const listOff = usesVictorianRules(state) ? [] : (state.stateRules ?? []);
  const rows = rollUp(tv, listOff);
  const [sizing, setSizing] = useState(false);
  return (
    <div className="turbines__rules" id="turbines-limits">
      <span className="field__label">What limits the land</span>
      <ul>
        {rows.map((r) => {
          const info = RULE_INFO[r.key];
          const m = tv.settings.rules[r.key].m ?? info.defaultM;
          // Set in its own section, when that section is built and offered in this state; otherwise here.
          const ownedElsewhere = info.section !== 'turbines' && BUILT_SECTIONS.has(info.section) && sectionOffered(SECTION_TILE[info.section] ?? '');
          const stateNote = ruleNoteHere(r.key);
          return (
            <li key={r.key} className={`turbines__rule${r.on ? '' : ' is-off'}`}>
              {info.always ? (
                <span className="checkbox" aria-hidden="true" />
              ) : (
                <input type="checkbox" className="checkbox" checked={r.on} aria-label={`${r.name} limits the land`} onChange={(e) => turbineActions.setRule(r.key, { on: e.target.checked })} />
              )}
              <span className="turbines__rule-name">{r.name}</span>
              <span className="turbines__rule-m">
                {info.always ? (
                  <span className="dwellings__muted" title="The handbook prohibits turbines inside Brolga flocking areas">
                    always
                  </span>
                ) : ownedElsewhere ? (
                  <button className="link-button" onClick={() => dwellingActions.showSection(SECTION_TILE[info.section] ?? 'dwellings')}>
                    set in {SECTION_WORDS[info.section]}
                  </button>
                ) : info.hasDistance ? (
                  <RuleDistance value={m} onCommit={(v) => turbineActions.setRule(r.key, { m: v })} />
                ) : r.key === 'existingTurbines' ? (
                  <button className="link-button" title="Change the size of existing turbines' ellipses" aria-expanded={sizing} onClick={() => setSizing((v) => !v)}>
                    {n(existingSize(tv.settings.rules).alongD)} × {n(existingSize(tv.settings.rules).acrossD)} rotors
                  </button>
                ) : r.key === 'terrain' ? (
                  <span className="dwellings__muted" title={r.label}>
                    {r.label !== info.name ? 'no elevations here' : `over ${terrainLimits(tv.settings.rules).slopePct}% · ${terrainLimits(tv.settings.rules).valleyM} m dips`}
                  </span>
                ) : null}
              </span>
              <span className="turbines__rule-ha">{r.loading ? '…' : r.excludedHa !== null ? `${n(Math.round(r.excludedHa))} ha` : ''}</span>
              {r.key === 'existingTurbines' && sizing && <ExistingSizeEditor tv={tv} />}
              {stateNote && <span className="field__hint turbines__rule-note">{stateNote}</span>}
              {r.key === 'edge' && r.on && m < tv.settings.turbine.rotorM / 2 && (
                <span className="field__hint turbines__rule-note">Less than half the rotor ({metres(tv.settings.turbine.rotorM / 2)}): blades could hang over the neighbour.</span>
              )}
            </li>
          );
        })}
      </ul>
      <StateRulesNote />
    </div>
  );
}

/**
 * In a state without Victoria's rule data (Queensland, 7 Dec 2026): which rules are off and why, and that the distances
 * and setbacks in use are Victoria's (catalog/states.json `provisionalNote`; for Queensland the owner OK'd them for now, 7 Dec 2026).
 */
export function StateRulesNote(): ReactElement | null {
  const state = currentState();
  if (usesVictorianRules(state)) return null;
  const names = rulesWithoutData(state.stateRules).filter((k) => !RULE_INFO[k].always).map((k) => RULE_INFO[k].name.toLowerCase());
  if (names.length === 0) return null;
  return (
    <p className="field__hint turbines__state-note">
      Not in {state.name} yet (no {state.name} data in the app, so these cut nothing and are off): {names.join(', ')}.{' '}
      {state.provisionalNote ?? `Houses, keep-out areas, the edge of the site and existing turbines' spacing use Victoria's values: Victorian values used for ${state.name} for now.`}
    </p>
  );
}

/**
 * Existing turbines' ellipse size (owner, 30 Nov 2026: "make the operating turbine ellipse size be editable as well"):
 * rotor diameters along and across the wind, the metres that gives for the usual rotor nearby, and whether turbines
 * being built count. Saves and undoes like the other rule edits; the ellipses, free land and problems follow.
 */
function ExistingSizeEditor({ tv }: { tv: TurbineView }): ReactElement {
  const size = existingSize(tv.settings.rules);
  const model = tv.settings.turbine;
  const list = shownView(tv).existing?.list ?? [];
  const rotorM = typicalRotor(list) ?? model.rotorM;
  const anyBuilding = list.some((t) => t.stage === 'building');
  const R = EXISTING_SIZE_RANGES;
  return (
    <span className="field__hint turbines__rule-note turbines__existing-size">
      <span>
        Ellipse:{' '}
        <NumberBox label="Along the wind, rotor diameters" value={size.alongD} min={R.alongD[0]} max={R.alongD[1]} decimals={1} onCommit={(v) => turbineActions.setRule('existingTurbines', { alongD: snapD(v) })} /> rotor
        diameters along the wind ·{' '}
        <NumberBox label="Across the wind, rotor diameters" value={size.acrossD} min={R.acrossD[0]} max={R.acrossD[1]} decimals={1} onCommit={(v) => turbineActions.setRule('existingTurbines', { acrossD: snapD(v) })} /> across ({existingSizeWords(rotorM, model, size)}).
      </span>
      <span>
        Each turbine's own rotor (this AOI's {n(model.rotorM)} m where the data has none); never less than the minimum distance ({metres(model.minM)}), and never shorter along the wind than across. Steps of 0.5;
        defaults 8 and 3.
      </span>
      {anyBuilding && (
        <label className="checkbox-row">
          <input type="checkbox" className="checkbox" checked={size.building} onChange={(e) => turbineActions.setRule('existingTurbines', { building: e.target.checked })} />
          <span>Count turbines being built (operating ones always count)</span>
        </label>
      )}
    </span>
  );
}

/** A rule's distance: shown as text, a box on click; saves by itself. */
function RuleDistance({ value, onCommit }: { value: number; onCommit: (m: number) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button className="link-button" title="Change the distance" onClick={() => setOpen(true)}>
        {metres(value)}
      </button>
    );
  }
  return (
    <span onBlur={() => setOpen(false)}>
      <NumberBox label="Distance, metres" value={value} min={0} max={20_000} autoFocus onCommit={onCommit} /> m
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// The card beside a turbine, a keep-out area, or land that is not free.
// ---------------------------------------------------------------------------------------------
export function TurbineCard(): ReactElement | null {
  const card = useTurbineUi((u) => u.card);
  const tv = useStore((s) => (s.editor ? null : s.turbines));
  if (!card || !tv) return null;
  return createPortal(<CardBody tv={tv} />, turbineCardHost());
}

function CardBody({ tv }: { tv: TurbineView }): ReactElement | null {
  const card = useTurbineUi((u) => u.card)!;
  const edit = useTurbineUi((u) => u.edit);
  if (card.kind === 'why') {
    if (!card.reasons) return <div className="dw-card">Checking this spot…</div>;
    return (
      <div className="dw-card">
        <p className="dw-card__what">No turbine here:</p>
        <ul className="turbines__why">
          {whyWords(card.reasons).map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </div>
    );
  }
  if (card.kind === 'keepOut') {
    return (
      <div className="dw-card">
        <p className="dw-card__what">Keep-out area</p>
        <p className="dw-card__where">No turbines are placed here.</p>
        <div className="dw-card__answers">
          <button
            className="button button--small"
            onClick={() => {
              turbineActions.removeKeepOut(card.id);
              turbineScreens.closeCard();
            }}
          >
            Remove
          </button>
        </div>
      </div>
    );
  }
  const real = accionaShown(tv);
  if (real) {
    const m = machineOf(real.project, card.id);
    if (!m) return null;
    return (
      <div className="dw-card">
        <p className="dw-card__what">{real.name}</p>
        <p className="dw-card__where">{projectBadge(real.project).text}</p>
        <p className="dw-card__where">{machineWords(m) || 'Turbine model and size not in RenewMap'}</p>
        <p className="dwellings__muted">{sourceWords(real.date)}</p>
      </div>
    );
  }
  const t = tv.turbines.find((x) => x.id === card.id);
  if (!t) return null;
  const problems = [...new Set((problemTurbines(tv.problems).get(t.id) ?? []).map((p) => p.message))];
  return (
    <div className="dw-card">
      <p className="dw-card__what">Turbine {t.id}</p>
      <p className="dw-card__where">
        {t.kept ? (
          <>
            Kept when refilling —{' '}
            <button className="link-button" onClick={() => turbineActions.setKept([t.id], false)}>
              release
            </button>
          </>
        ) : (
          <button className="link-button" onClick={() => turbineActions.setKept([t.id], true)}>
            Keep when refilling
          </button>
        )}
      </p>
      {problems.length > 0 && (
        <ul className="turbines__why is-problem">
          {problems.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <div className="dw-card__answers">
        <button
          className="button button--small"
          onClick={() => {
            turbineActions.removeTurbines([t.id]);
            turbineScreens.closeCard();
          }}
        >
          Remove
        </button>
        {!edit && <span className="dwellings__muted">Bring the Turbines section to the front to move it.</span>}
      </div>
    </div>
  );
}

/**
 * The 3D view (owner, 27 Nov 2026): the turbines at true size on the raised ground with the free land, constraints and
 * keep-out areas lying on it; drag a turbine to move it (saved as on the flat map; Ctrl+Z undoes).
 */
function View3d(): ReactElement {
  const on = useTurbineUi((u) => u.view3d);
  const atEye = useEyeMode((e) => e.at);
  const real = useStore((s) => !!accionaShown(s.turbines));
  return (
    <div className="turbines__3d">
      <div className="dwellings__actions">
        <button className={`button button--small${on ? '' : ' button--primary'}`} onClick={() => useTurbineUi.setState({ view3d: !on })}>
          {on ? 'Back to the flat map' : '3D view'}
        </button>
        {on &&
          (atEye ? (
            <button className="button button--small" onClick={() => useTurbineUi.setState((u) => ({ rise: u.rise + 1 }))}>
              Back up in the air
            </button>
          ) : (
            <button className="button button--small" onClick={() => useTurbineUi.setState((u) => ({ eye: u.eye + 1 }))}>
              Down to eye level
            </button>
          ))}
      </div>
      {on && (
        <p className="field__hint">
          {!real && 'Drag a turbine to move it. '}
          {atEye ? 'Drag elsewhere to look round; the mouse wheel walks.' : 'Middle or right drag swings round the spot you press.'}
        </p>
      )}
    </div>
  );
}
