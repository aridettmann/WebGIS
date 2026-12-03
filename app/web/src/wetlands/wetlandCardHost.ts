// The element the wetland card is drawn into: the map shows it in a popup beside the wetland (MapController), and
// React renders the card's content into it with a portal (WetlandCard).
let host: HTMLDivElement | null = null;

export function wetlandCardHost(): HTMLDivElement {
  if (!host) {
    host = document.createElement('div');
    host.className = 'wetland-card__host';
  }
  return host;
}
