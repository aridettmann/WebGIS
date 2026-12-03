// "Instructions" beside "Download the order list for Terrain" (owner, 26 Nov 2026: "can you have some instructions on
// how to put these in to Dye & Durham"): a short numbered card with "Copy these steps" for a coworker. Taken only from
// the repo's own records (docs/spec/04 "Document ordering workflow" and the earlier Terrain upload notes); where
// Terrain's exact menu or button name is not recorded the step says so. The app never buys and never contacts Terrain.
import { useRef, useState, type ReactElement } from 'react';

const CHECK = '(check the exact name in Terrain)';

/** The steps in plain words; `rows` is the number of rows in the last list made here, when known. */
export function terrainSteps(rows: number | null): string[] {
  return [
    'Tick the properties, then click "Download the order list for Terrain". Your browser saves "<AOI> - TITLES - Terrain upload.csv" in your Downloads folder (and "References not included.csv" when some parcels cannot go in the list).',
    'Open Dye & Durham Terrain in your browser and sign in yourself.',
    `Choose the job (matter) for this site, then open the Victorian bulk title search, the option for uploading a list ${CHECK}.`,
    'Upload the TITLES file you just downloaded.',
    `Before buying, check in Terrain: every reference is found, the parcels show in the right place on Terrain's map, the number of titles matches${rows !== null ? ` the ${rows.toLocaleString('en-AU')} rows made here` : ' the rows shown here'}, and the full price (Terrain's price is the real one).`,
    'Buy only the titles you want, in Terrain. Nothing is bought or marked as bought in this app.',
    `Download the results from Terrain (the PDFs or the zip) ${CHECK}.`,
    'Come back here and drop the PDFs or the zip into Step 2 ("Add what you bought"). Each title attaches itself to its property.',
    '"References not included.csv" lists parcels Terrain\'s upload cannot take (Crown allotments with "~", consolidation plans, no reference). Look those up by hand in Terrain.',
    'A parcel Terrain does not find: open More > "Not found in Terrain? Other references for the parcels" and search for those instead.',
    `Plans are a separate list: More > "download the plan list for Terrain", then upload it in Terrain's bulk plan search the same way ${CHECK}.`,
  ];
}

export function TerrainInstructions({ rows }: { rows: number | null }): ReactElement {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const steps = terrainSteps(rows);
  const copy = (): void => {
    const text = `How to order titles in Dye & Durham Terrain (from the Web GIS order list)\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nPreliminary prospecting information only.`;
    // Where the browser refuses the clipboard, the steps are selected instead so Ctrl+C copies them.
    const selectSteps = (): void => {
      const range = document.createRange();
      if (listRef.current) range.selectNodeContents(listRef.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      setCopied('no');
    };
    if (!navigator.clipboard) return selectSteps();
    navigator.clipboard.writeText(text).then(() => setCopied('yes'), selectSteps);
  };
  return (
    <>
      <button className="button button--small button--quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        Instructions
      </button>
      {open && (
        <div className="terrain-steps" role="region" aria-label="How to order in Terrain">
          <p className="terrain-steps__title">
            <strong>Ordering in Dye &amp; Durham Terrain</strong>{' '}
            <button className="link-button" onClick={() => setOpen(false)}>
              close
            </button>
          </p>
          <ol ref={listRef}>
            {steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <p>
            <button className="button button--small" onClick={copy}>
              {copied === 'yes' ? 'Copied' : 'Copy these steps'}
            </button>{' '}
            <span className="dwellings__muted">{copied === 'no' ? 'The steps are selected: press Ctrl+C to copy them' : 'to send to a coworker'}</span>
          </p>
        </div>
      )}
    </>
  );
}
