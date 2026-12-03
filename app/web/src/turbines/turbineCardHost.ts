// The element the turbine card is drawn into: the map shows it in a popup beside the turbine, keep-out area or
// clicked spot (MapController), and React renders the card's content into it with a portal (TurbineCard).
let host: HTMLDivElement | null = null;

export function turbineCardHost(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div');
    host.className = 'turbine-card__host';
  }
  return host;
}
