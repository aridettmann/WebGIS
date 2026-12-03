# Victorian handbook: Brolga rules for wind farms (summary for the app)

Source: "Handbook for the development of renewable energy in Victoria: Guidance to avoid, minimise, mitigate and
compensate for impacts on threatened bird and bat species" (Victorian Government, DEECA), Appendix 2 "Species
Specific Guidance for Onshore Wind Energy Facilities - Victorian Brolga", handbook pages 30-44. Read by the manager
on 20 Nov 2026 from the owner's copy (`OneDrive…\Documents\1 Prospecting\Other\Vic Handbook Wind farms.pdf`, 76
pages, printed to PDF so it has no searchable text). This is a summary in our own words for a preliminary screening
tool, not legal advice; check the handbook itself before relying on any figure.

## What the handbook says

- **Status.** The Brolga guidance replaces the 2011 interim Brolga guidelines (revision 1, February 2012), subject
  to the handbook's transitional provisions (its section 4.6).
- **Where it applies.** Wind farms, and transmission lines directly associated with them, when any part of the
  assessment area falls inside the mapped "Brolga area of interest" (western and south-western Victoria).
- **Assessment area.** 5 km measured from the title boundaries of the wind farm and its transmission line(s). A
  wetland cut by that line is included whole.
- **Flocking areas are to be avoided.** No turbine, building, structure, anemometer or connecting transmission line
  inside a mapped Brolga flocking area. DEECA publishes the flocking areas map (11 named areas). An unmapped
  flocking area found by due diligence is treated the same, with a default 5 km buffer.
- **Brolga Breeding Wetland** = the nest of a breeding pair and the perimeter of the surrounding wetland, and any
  wetland with a verified Brolga breeding record (Victorian Biodiversity Atlas or BirdLife) in the last 20 years.
- **Potential Breeding Wetland** = a wetland in DEECA's Brolga Breeding Habitat Suitability Model that has no
  breeding record in the past 20 years, holds water for 120 days through a breeding season in at least one of the
  last ten years, and has enough emergent vegetation for nesting.
- **Breeding Wetland Buffer: 900 m** from the wetland boundary (600 m foraging plus 300 m disturbance).
  - Every other Breeding or Potential Breeding Wetland within 2 km of a Breeding Wetland (the home range) also
    gets 900 m.
  - **Movement corridors** are applied between all wetlands within 2 km of the Breeding Wetland, drawn with
    straight lines from the widest extent of each wetland. The 900 m buffers plus the corridors make up the
    Breeding Wetland Buffer.
- **Potential Breeding Wetland Buffer: 300 m** from the boundary, for a Potential Breeding Wetland in the model
  that is outside the 2 km home range of any Breeding Wetland. No corridors. It applies unless another
  arrangement is agreed with DEECA.
- **Inside either buffer** wind farm use and development is prohibited, except underground cabling or underground
  transmission, and all-conditions access tracks, each with measures agreed with DEECA.
- **Wetland boundary.** The model's boundary by default; it can be corrected with surveys or hydrological
  analysis (greatest extent when inundated at least 120 days in a breeding season in the last ten years).
- **No Breeding Wetland Buffer needed** when: the breeding record is older than 20 years; a low-accuracy record
  is discounted under the handbook's protocol; the wetland is covered by a hardened surface; it was wrongly
  mapped and cannot function as a wetland; or it has been permanently drained. Evidence is required.
- **No Potential Breeding Wetland Buffer needed** when: it does not meet the inundation test; it is smaller than
  0.10 ha; it is a permanent or temporary saline swamp, saline marsh or meadow, estuary, high-country peatland,
  intertidal flat or farm dam with no known breeding record; it is hardened or drained; or it was wrongly mapped.
- **Low-accuracy breeding records.** A record's accuracy becomes a circle (at least 500 m). One wetland inside:
  the record belongs to it. Several inside: attribute it when the circle is under 1 km, otherwise it may be
  discounted. None inside: discount. Discounted records stay listed in reports.
- **Surveys.** From July through the breeding season, at least monthly, each wetland in the assessment area,
  across two breeding seasons; plus desktop review and talking to residents, council and local groups.
- **Other measures.** Marking transmission lines with bird flight diverters; water, stock and weed management
  around the wetlands.

## How the app lines up (20 Nov 2026)

| Handbook | App today | Gap |
|---|---|---|
| Breeding wetland 900 m | "Brolga breeding" 900 m | none (the 900 m already includes the 300 m disturbance part) |
| Other wetlands within 2 km of a breeding wetland 900 m | possible-breeding within 2 km gets 900 m | plain / unchecked wetlands within 2 km are not raised |
| Movement corridors within the 2 km home range | not modelled | missing |
| Potential breeding wetland 300 m | "Possible Brolga breeding" 300 m | unchecked modelled wetlands default to the plain 50 m, not 300 m |
| Wetlands under 0.10 ha: no potential buffer | not applied | missing |
| Flocking areas prohibited | shown on the map only | missing as a land rule |
| Breeding = record in the last 20 years | owner answers by hand | no suggestion from the records |
| "Plain wetland 50 m" | the app's own general wetland setback | not from the handbook; keep it as a separate, non-Brolga distance |
