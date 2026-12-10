# Access tracks

The engine that lays out internal tracks joining every turbine to the public road. Code: `app/geometry/src/accessTracks.ts` (input, settings, result), `accessTracksGround.ts`, `accessTracksNetwork.ts`, `accessTracksLines.ts`. No screen uses it yet. Preliminary prospecting information only: not a road design.

## Method

1. **Ground.** The AOI becomes a grid of 25 m cells (coarser above 2 million cells). Each cell has the price of a metre of track: open paddock 1; dearer on steep or sloping ground, in wetlands and native vegetation, along watercourses and near houses; cheap along a track that exists. No-go shapes, track keep-outs and land outside the AOI are blocked. Outlines are checked exactly, not by cell. A turbine setback is not a no-go for tracks.
2. **Public roads split the ground into parts.** Each part needs its own entrance. Tracks on both sides of a road may share one place, which is then a crossing. Strips of other land up to `crossGapM` wide between two parts (creek or unused road reserves) may be crossed and are reported.
3. **Network.** In each part the nearest turbine joins first and the others join the tracks already there. Stretches, junctions and entrances are then moved while that saves anything. Another entrance is opened where it saves more track and driving than it costs. Last, an entrance that serves fewer than three turbines is given up where the tracks already there, or a place straight across the road, can be reached for at most 2 km of extra track price.
4. **Lines.** Each track is searched again with turns and gradients along it priced, drawn with as few straights as possible and rounded at the corners. Where the first bend inside an entrance would be too tight, the entrance moves along the road so that the track goes straight in. Branches that would double back at a junction are dear.
5. **Numbers.** Every 10 m of track is measured: gradient over `gradientOverM`, side slope, vegetation, wetland, properties.

The dial (`dial`, 0 to 1) multiplies the impact prices: almost nothing at 0 (shortest tracks), as set at 0.5, four times at 1 (least impact).

Locked tracks are kept exactly, cost nothing to use and are joined to the rest. Pass-through points, keep-outs and fixed entrances are respected. The same input always gives the same tracks.

## Settings

All in `AccessTrackSettings`, defaults in `DEFAULT_ACCESS_TRACKS`. **Every default is a typical figure, to be confirmed.** Any of them can be given in `settings`. Company limits are confidential: they are kept outside git, in the data folder (`private/access-track-limits.json`, key `settings`), and the trial script uses them when the file exists.

| Limit | Default |
|---|---|
| Track width; extra cleared each side | 6 m; 0 m |
| Gradient: preferred, flagged above, not allowed above | 8, 12, 14% over 100 m |
| Side slope of the ground (a price, not a block) | 15% |
| Bend radius: preferred, acceptable, smallest | 100, 75, 50 m |
| Hardstand (counted only) | 3,000 m² a turbine |
| Most entrances chosen on one part | 6 |
| Entrance given up when it serves fewer than; for at most | 3 turbines; 2,000 m |
| Reach from the AOI to the road's centre line; widest strip crossed | 60 m; 60 m |

The prices (entrance 500 m of track, watercourse crossing 300 m, wetland 12, vegetation 4 and so on) are beside them in the code. The entrance figures were set by comparing the engine with one built and one designed wind farm, then raised so that a site cut up by many roads does not get a gate for every turbine: `smallEntranceCostM` 0 gives the least track and many more entrances.

## What "not allowed" means

A gradient over the limit or a bend under the smallest radius is never forbidden outright: it is priced so high that any other way wins. Where nothing else reaches a turbine the track is still drawn, and the stretch is listed (`steep` with `overLimit`, `bends.underMinimum`) with a warning. A turbine is only "not reached" when blocked ground or a lack of road cuts it off, and the reason is given.

## Assumptions and limits

- **Lengths come out short.** Against the two real farms the engine was roughly 15 to 20% shorter. Real tracks follow fences and landowners' wishes and go round paddocks, which the engine cannot know. Treat the total as a lower figure.
- Tracks are drawn to the turbine's centre. Hardstands, turning heads, passing bays and laydown areas are not drawn.
- Gradients are today's ground on roughly 30 m elevation data, without cut and fill; small banks and gullies are missed, and vertical curves cannot be checked. Without elevation everything still works and the result says gradients were not checked.
- Not checked: sight distance, road authority consent and public road upgrades at an entrance; turning room at junctions; culvert sizes; soil.
- Road class: the land rules index does not hold it, so whoever calls the engine must mark the roads. The app and the trial script do it from `catalog/road-classes-vic.json` (see In the app). Unmarked roads are all treated alike.
- A bend can occasionally clip the corner of a blocked shape by a metre or two; this is reported as `blocked`.
- Locked tracks are always joined to the road, even when no turbine needs them.

## In the app

The AOI section "Access tracks" (`app/web/src/tracks/`) plans the turbine layout on screen in a web worker.

- **Inputs** (`trackInputs.ts`): the app's own roads, creeks, wetlands, vegetation, houses, keep-out areas, properties and ground heights. Whatever this computer or state does not have is left out and named in the panel and the exports. Vegetation boxes with too many features are read in quarters.
- **Road class:** `catalog/road-classes-vic.json` lists the freeway, highway and 4WD track records of the Victorian land rules index by number. Make it again with `tools/build_road_classes.mjs` whenever that index is rebuilt: a list made for another index version is not used, and the panel says so. Freeways and 4WD tracks are `none`, highways `avoid`.
- **Other states:** the ground height grid covers Victoria and New South Wales south of about -33.5 (so Gunning has gradients); elsewhere the panel says "Gradients not checked". New South Wales has no road, creek or wetland data here yet: no entrance is found until one is placed by hand. Queensland has main roads only.
- **"Fewer entrances / Less track"** has five steps. The middle is the engine as it is. The others change only what an entrance costs (`entranceCostM`, `smallEntranceCostM`, `smallEntranceTurbines`); `dial` stays 0.5, because moving it did not shorten the tracks.

| Step | Gormandale V2, 128 turbines | Mt Gellibrand 2 |
|---|---|---|
| Fewest entrances | 86.5 km, 30 | 38.8 km, 4 |
| 1 | 79.8 km, 36 | 41.4 km, 4 |
| Middle | 75.3 km, 42 | 38.5 km, 5 |
| 3 | 69.9 km, 52 | 37.1 km, 7 |
| Least track | 48.4 km, 85 | 36.1 km, 8 |

  (Entrances here include places where a track goes straight across a road.)
- **Saving:** see "Access tracks (as built)" in `docs/aoi-model.md`.

## Trial script

`app/server/scripts/accessTracksTrial.ts` runs the engine on a copy of an AOI, or on a farm given as a file (`--case`), and writes GeoJSON, a summary and a picture to the data folder. It only reads the app's indexes and never touches the shared store.
