import { useEffect, type ReactElement } from 'react';
import { stopStrayDrops } from './localFiles/strayDrop';
import { AllAois } from './aoi/AllAois';
import { AoiView } from './aoi/AoiView';
import { DwellingCard } from './dwellings/DwellingsSection';
import { TurbineCard } from './turbines/TurbinesSection';
import { WetlandCard } from './wetlands/WetlandsSection';
import { GridCard } from './grid/GridSection';
import { RunwayCard } from './airports/RunwayCard';
import { TrackCard } from './tracks/TrackCard';
import { CreateAoiDialog } from './editor/CreateAoiDialog';
import { EditorHint, EditorPanel } from './editor/EditorPanel';
import { IdentifyPanel } from './identify/IdentifyPanel';
import { AppearanceDialog } from './layers/AppearanceDialog';
import { PanelResizer } from './ui/PanelResizer';
import { GlossaryPage } from './glossary/GlossaryPage';
import { LayersPanel } from './layers/LayersPanel';
import { Legend } from './legend/LegendPanel';
import { BasemapSwitcher } from './map/BasemapSwitcher';
import { MapView } from './map/MapView';
import { actions, useStore } from './state/store';
import { formatLatLng } from './tools/googleEarth';
import { MapToolbar } from './tools/MapToolbar';
import { SafetyNotices } from './safety/SafetyNotices';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Icon } from './ui/icons';
import { ExportDialog } from './export/ExportDialog';
import { AddressSearch } from './tools/AddressSearch';
import { PresentBar } from './slides/SlidesPanel';
import { SuggestBox, openFromLink, useLinkNote } from './team/Team';
import { placeRestored, readPlace, startPlace, watchPlace } from './state/place';
import { isRedoKey, isUndoKey, redoLast, undoLast } from './state/undo';
import { isTyping } from './dwellings/verifyInteraction';
import { api } from './api';
import { aoiActions } from './aoi/aoiActions';
import { UpdateNotice } from './update/UpdateNotice';
import { WhatsNewButton } from './whatsNew/WhatsNew';
import { NamePrompt } from './team/NamePrompt';
import { ProfileButton } from './team/ProfileButton';
import { TeamActivity } from './team/TeamActivity';
import { startHeartbeat } from './team/heartbeat';
import { StateSwitch } from './states/StateSwitch';
import { DEFAULT_STATE, PICK_STATE, currentState, goToState, hashState, withState } from './state/states';

export function App(): ReactElement {
  const tab = useStore((s) => s.tab);
  const aoiOpen = useStore((s) => s.openAoi !== null);
  const panelOpen = useStore((s) => s.panelOpen);
  const editing = useStore((s) => s.editor !== null);
  const mapSeq = useStore((s) => s.mapSeq);

  // A link to an AOI ("#aoi=…&s=…", Copy link to this AOI) opens it once the app has started.
  useEffect(() => {
    // A reload comes back where the user was (state/place.ts); a link in the address bar wins.
    const stop = watchPlace();
    void restorePlace();
    return stop;
  }, []);

  useEffect(() => {
    // A link pasted into the address bar of a tab that already shows the app only changes the hash.
    // A link to another state (#state=qld), to the start page, or an AOI link (Victorian) while another state is shown:
    // the page reloads into that state.
    const onHash = (): void => {
      const hash = window.location.hash;
      const wanted = hashState(hash);
      if (new URLSearchParams(hash.replace(/^#/, '')).has(PICK_STATE)) return goToState(PICK_STATE);
      if (wanted && wanted !== currentState().id && !hash.includes('aoi=')) return goToState(wanted);
      if (hash.includes('aoi=') && currentState().id !== DEFAULT_STATE) return window.location.reload();
      if (hash.includes('aoi=')) void openFromLink();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // A file dropped where nothing takes it must not make the browser leave the app.
  useEffect(() => stopStrayDrops(), []);

  // Team activity: this computer's server notes when the app is open and in front (team/heartbeat.ts).
  useEffect(() => startHeartbeat(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y: the open AOI's one undo and redo (state/undo.ts); never while typing in a
      // box, never during a layout edit.
      const undoKey = isUndoKey(e);
      if ((undoKey || isRedoKey(e)) && useStore.getState().openAoi && !useStore.getState().editor && !isTyping(e.target)) {
        if (undoKey ? undoLast() : redoLast()) e.preventDefault();
        return;
      }
      if (e.key === 'Escape') actions.setTool('none');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app${panelOpen ? '' : ' is-panel-closed'}`}>
      <ErrorBoundary what="The map" className="error-box--map">
        <MapView key={mapSeq} />
      </ErrorBoundary>
      <ErrorBoundary what="The side panel" className="error-box--panel">
        <SidePanel />
      </ErrorBoundary>
      <ErrorBoundary what="The state switch" className="error-box--dialog">
        <StateSwitch />
      </ErrorBoundary>
      {/* "What's your name?" the first time Web GIS is opened on a computer (team/NamePrompt.tsx). */}
      <ErrorBoundary what="The name question" className="error-box--dialog">
        <NamePrompt />
      </ErrorBoundary>
      {/* Initials in the top-right corner: click to see or change your name (team/ProfileButton.tsx). */}
      <ErrorBoundary what="The name menu" className="error-box--dialog">
        <ProfileButton />
      </ErrorBoundary>
      {/* The owner's "Team activity" screen, opened from the initials menu (owner's computer only). */}
      <ErrorBoundary what="Team activity" className="error-box--dialog">
        <TeamActivity />
      </ErrorBoundary>
      <div className="top-right">
        <ErrorBoundary what="The map tools">
          {(currentState().addressSearch || currentState().locator) && <AddressSearch />}
          <MapToolbar />
          <IdentifyPanel />
        </ErrorBoundary>
      </div>
      {/* No legend on the AOIs list (spec 01, feature 1). */}
      <ErrorBoundary what="The legend" className="error-box--legend">
        {editing ? <EditorHint /> : (tab === 'layers' || aoiOpen) && <Legend />}
      </ErrorBoundary>
      <div className="map-footer">
        <ErrorBoundary what="The background map choice">
          <BasemapSwitcher />
          <ClickReadout />
        </ErrorBoundary>
        <p className="disclaimer">Preliminary prospecting information only</p>
        <ErrorBoundary what="What's new or Request a change">
          <WhatsNewButton />
          <SuggestBox />
        </ErrorBoundary>
      </div>
      <ErrorBoundary what="The update message" className="error-box--dialog">
        <UpdateNotice />
      </ErrorBoundary>
      <ErrorBoundary what="The presentation bar" className="error-box--dialog">
        <PresentBar />
      </ErrorBoundary>
      <Notice />
      <ErrorBoundary what="The dwelling card">
        <DwellingCard />
      </ErrorBoundary>
      <ErrorBoundary what="The turbine card">
        <TurbineCard />
        <WetlandCard />
        <GridCard />
        <RunwayCard />
        <TrackCard />
      </ErrorBoundary>
      <SafetyNotices />
      <ErrorBoundary what="This dialog" className="error-box--dialog">
        <AppearanceDialog />
        <CreateAoiDialog />
        <ExportDialog />
      </ErrorBoundary>
      <ErrorBoundary what="The layer glossary" className="error-box--dialog">
        <GlossaryPage />
      </ErrorBoundary>
    </div>
  );
}

function SidePanel(): ReactElement {
  const open = useStore((s) => s.panelOpen);
  const tab = useStore((s) => s.tab);
  const openAoi = useStore((s) => s.openAoi);
  const me = useStore((s) => s.me);
  const myName = useStore((s) => s.myName);
  const editor = useStore((s) => s.editor);

  if (!open) {
    return (
      <button className="panel-reopen card" onClick={actions.togglePanel}>
        <Icon name="layers" />
        <span>{editor ? 'Selection' : openAoi ? 'AOI' : 'Layers'}</span>
      </button>
    );
  }
  return (
    <aside className="panel card">
      <PanelResizer />
      <header className="panel__header">
        {editor ? (
          <span className="panel__heading">{editor.draft.mode === 'create' ? 'Create AOI' : 'Edit layout'}</span>
        ) : openAoi ? (
          <span className="panel__heading">AOI</span>
        ) : (
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'layers'} className="tabs__tab" onClick={() => actions.setTab('layers')}>
              Layers
            </button>
            <button role="tab" aria-selected={tab === 'aois'} className="tabs__tab" onClick={() => actions.setTab('aois')}>
              AOIs
            </button>
          </div>
        )}
        <button className="icon-button" aria-label="Collapse panel" title="Collapse panel" onClick={actions.togglePanel}>
          <Icon name="collapse" />
        </button>
      </header>
      <div className="panel__body">
        {/* Its own box per view, so the tabs still work and another AOI or tab starts clean. */}
        <ErrorBoundary key={editor ? 'editor' : openAoi ? openAoi.id : tab} what="This panel">
          {editor ? (
            <EditorPanel editor={editor} />
          ) : openAoi ? (
            <AoiView key={openAoi.id} open={openAoi} />
          ) : tab === 'layers' ? (
            <LayersPanel />
          ) : (
            <AllAois />
          )}
        </ErrorBoundary>
      </div>
      {me && <p className="panel__user">Signed in as {myName ? `${myName} (${me})` : me}</p>}
    </aside>
  );
}

function Notice(): ReactElement | null {
  const notice = useStore((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="toast card" role="alert">
      <span>{notice}</span>
      <button className="icon-button" aria-label="Dismiss" onClick={() => actions.setNotice(null)}>
        <Icon name="close" />
      </button>
    </div>
  );
}

function ClickReadout(): ReactElement | null {
  const click = useStore((s) => s.lastClick);
  if (!click) return null;
  return (
    <p className="readout card" title="Latitude, longitude of the last map click">
      {formatLatLng(click.lat, click.lng)}
    </p>
  );
}

/** The start: follow a link, or come back to the stored place (an AOI that no longer exists: the home map). */
async function restorePlace(): Promise<void> {
  try {
    const stored = readPlace();
    let ids: string[] = [];
    if (stored?.aoiId && !window.location.hash.includes('aoi=')) {
      try {
        ids = (await api<{ aois: { id: string }[] }>(withState('/api/aois'))).aois.map((a) => a.id);
      } catch {
        ids = [];
      }
    }
    const start = startPlace(window.location.hash, stored, ids);
    if (start.kind === 'link') {
      await openFromLink();
      return;
    }
    if (start.kind === 'home') {
      if (start.tab !== useStore.getState().tab) actions.setTab(start.tab);
      actions.showHomeLayers();
      return;
    }
    const p = start.place;
    actions.setTab(p.tab);
    const loading = aoiActions.open(p.aoiId!, true);
    // The sections at once (the AOI opens synchronously; its files arrive afterwards and keep them).
    const first = useStore.getState().openAoi;
    if (first && p.sections.length) useStore.setState({ openAoi: { ...first, sections: p.sections, focus: p.focus && p.sections.includes(p.focus) ? p.focus : (p.sections.at(-1) ?? null) } });
    await loading;
    const open = useStore.getState().openAoi;
    if (!open || open.id !== p.aoiId) return;
    const notes: string[] = [];
    if (p.editing) notes.push('The unfinished layout edit was not kept.');
    if (p.variationId && open.variationId && p.variationId !== open.variationId) notes.push("The AOI's active variation has changed since; it is shown.");
    if (notes.length) useLinkNote.setState({ note: notes.join(' ') });
  } finally {
    placeRestored();
  }
}
