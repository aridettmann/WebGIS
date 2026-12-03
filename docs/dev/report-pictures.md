# Report pictures from the Web GIS (recipe for an agent with a browser pane)

How to make map pictures of an AOI for a written report or a PowerPoint without a person at the screen, and without
leaving anything in anyone's own "My slides". Tried end to end on a scratch copy (port 8801) on 21 Nov 2026.
Preliminary prospecting information only.

## What a picture is

"Add this view" in the AOI's Slides panel captures the map as a JPEG (quality 0.86), **always 1920 pixels wide**; the
height follows the window's shape (1080 px for a 16:9 window such as 1600 x 900). The map is re-rendered at a higher
pixel ratio for the capture, so the picture is sharp whatever the window size. Drawn onto the picture:

- top left: the AOI name, the section in front and the date;
- top right: a legend of what is drawn (the AOI, its land, dwellings, turbines, the catalogue layers that are on, the
  wind map), at most 12 rows;
- bottom left: a scale bar; bottom right: a north arrow and "Preliminary prospecting information only".

The satellite background is in the picture (checked with Google satellite).

## Recipe

1. **Use a named report deck**, never "My slides": open the app with `?slidesDeck=<name>` (lower-case letters, digits
   and dashes, at most 40), for example `http://127.0.0.1:8800/?slidesDeck=report#aoi=<aoiId>`.
   The Slides panel then says *Report deck "report" (not in My slides)*. Its slides are saved apart, in
   `<shared>/slides/<aoiId>/<variationId>/named-decks/<name>.json`; they never appear as anyone's slides or under
   "Other people's slides".
2. **Window size**: emulate a 1600 x 900 window (`resize_window 1600 900`) and **reload** so the AOI fits that window.
   In the Claude browser pane the emulation is cleared now and then (when the pane's width changes or a turn ends):
   set it again right before each capture (a `browser_batch` that starts with `resize_window` works well).
3. **Put the section in front**: click its tile in the AOI's section grid (tiles add up: Layout stays on unless it is
   clicked off). Wait about 3-5 s for its layers to draw.
4. Click **Slides…** (under the section grid) to open the panel, then **Add this view**. The capture takes 1-5 s; the
   line under the buttons then reads "N slides · Saved".
5. **Read the picture** (no browser needed):
   `GET /api/aois/<aoiId>/variations/<variationId>/slides/<n>/image?deck=<name>` returns the JPEG of slide `n`
   (1 = the first) or of a slide id, with `content-type: image/jpeg` and an `x-image-size: 1920x1080` header.
   The variation id is `activeVariationId` in `GET /api/aois/<aoiId>`.
   The same bytes are stored in the deck file as `slides[i].image`, a `data:image/jpeg;base64,...` URL.
6. **Everything at once**:
   - `GET .../slides/pptx?deck=<name>`: a PowerPoint (16:9 title slide, then one slide per picture with title,
     picture and caption, the caption also as speaker notes);
   - `GET .../slides/pictures?deck=<name>`: a zip of `01 <title>.jpg` ... plus `slides.txt` (titles, captions, sizes).
   Titles and captions can be typed in the panel first (they are ordinary text boxes).
7. **Clean up**: `DELETE /api/aois/<aoiId>/variations/<variationId>/slides?deck=<name>` removes the named deck
   (answers `{"deleted": true}`). It refuses without `?deck=`, so nobody's own slides can be deleted this way.

Nothing in this recipe goes outside this computer.

## Measured on the scratch copy (21 Nov 2026)

- Site H, Layout and Planning on, Planning in front, Google satellite, emulated 1600 x 900 window: one picture,
  1920 x 1080 px, 393,783 bytes (JPEG).
- Eight pictures, one per section in front (Layout, Dwellings, Brolga & wetlands, Wind, Turbines, Grid, Planning,
  Landowners): 1920 x 1080 px each, 300,685-499,586 bytes; the PowerPoint 3,144,042 bytes (9 slides); the pictures
  zip 3,118,200 bytes.
- `DELETE ...?deck=report` answered `{"deleted":true}`; a later `GET ...?deck=report` returned an empty deck.

## Limits

- Sections add up on the map (several tiles on at once draw together): switch off the ones that should not show.
- With the strong layout fills, translucent overlays in front (planning overlays, vegetation) are hard to read where
  they sit over a property: switch Layout off for such a picture if the overlay matters more than the properties.
- The legend names each layer once (a category layer shows one colour and "(coloured by category)"). Owner names are
  not written into the legend; Brolga and wetland shapes are not in the legend yet.
- A download started by a click in the browser pane is not saved anywhere the agent can read: use the GET routes.
