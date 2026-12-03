// "State: Victoria ▾" at the top of the map: switch to another state (the page reloads into it) or back to the start
// page. Hidden while an AOI layout is being edited, so an unfinished edit is never thrown away by a stray click.
import type { ReactElement } from 'react';
import { useStore } from '../state/store';
import { MenuButton } from '../ui/MenuButton';
import { PICK_STATE, STATES, currentState, goToState } from '../state/states';

export function StateSwitch(): ReactElement | null {
  const editing = useStore((s) => s.editor !== null);
  if (STATES.length < 2 || editing) return null;
  const here = currentState();
  return (
    <div className="state-switch card">
      <MenuButton
        label={`State: ${here.name}`}
        items={[
          ...STATES.map((s) => ({
            label: s.id === here.id ? `${s.name} (shown)` : s.name,
            title: s.id === here.id ? undefined : `Open the ${s.name} map`,
            disabled: s.id === here.id,
            onSelect: () => goToState(s.id),
          })),
          { label: 'Start page', title: 'The page that asks which state to look at', onSelect: () => goToState(PICK_STATE) },
        ]}
      />
    </div>
  );
}
