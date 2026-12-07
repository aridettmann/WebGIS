# Queensland land rules: scratch run (8 Dec 2026, branch `qld-rules`)

Scratch server on port 8872 with an empty store (`web-gis-data/work/qld-rules/scratch`), reading the new
`web-gis-data/index/land-rules-qld.sqlite`. Test AOI: three freehold lots at Gordonbrook, west of Kingaroy
(72FY1944, 10FY2702, 1SP269042; 1,568 ha). Preliminary prospecting information only.

- `01-gordonbrook-constraints-map.jpg`: Turbines with "Show available land constraints": houses, edge, native
  vegetation (switched on in the list), watercourses (Stuart River tributaries) and the 66 kV Kingaroy to Boondoomba
  line.
- `02-what-limits-the-land-qld.jpg`: the rule list with the Queensland note under each rule, and the rules still off.

Results: watercourses 48 ha, transmission 39 ha, roads 0 ha (nearest state-controlled road 6.4 km), airports 0 ha
(nearest: Kingaroy airport runway 11.7 km, beyond 5.6 km), wetlands 0 ha, native vegetation 225 ha, cultural
heritage 0 ha.

Follow-up (8 Dec 2026, owner's answers):
- `03-old-qld-aoi-rules-switched-on.jpg`: a Queensland AOI made old-style on the scratch store (its version file edited
  to have wetlands, watercourses, transmission, roads and airports off and no `stateRulesVersion`) opens with those
  five on. The automatic Bureau wind-rose save (version 2) did not stamp it, so it still reads them as on.
- Airports now include landing grounds (`qld-lg`, 1,301 points); the note under the rule says so.
