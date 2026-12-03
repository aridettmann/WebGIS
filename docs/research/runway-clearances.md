# Wind turbines near runways: what limits them, by direction and height

Research for the Airports runway choices (26 Nov 2026). Preliminary prospecting information only: nothing here says a
turbine is permitted, compliant or safe. Every real case needs an aviation assessment and the aerodrome operator's own
surfaces.

## Short answers to the two hunches

**1. "Turbines can be much closer off the sides than off the ends."** Partly true.

- Right next to the runway, yes: off the sides the obstacle surface (the *transitional* surface) rises steeply, 20 %
  (1 in 5) for small runways and 14.3 % (1 in 7) for instrument runways, from the edge of the runway strip, so it is
  45 m up only 225-315 m out. Off the ends the *approach* and *take-off* surfaces rise only 2-5 %, so they stay low
  for kilometres.
- But at a certified or registered aerodrome a flat surface 45 m up (the *inner horizontal*) and a cone above it
  surround the whole runway, 2.5-4 km round the strip ends plus 1.1-2 km of cone. Modern turbines (150-250 m to the
  tip) are taller than all of that, so they are limited about as far off the sides as off the ends: about 3.6 km round
  a small aerodrome and 5.5-6 km round a regional or large one.
- The ends only reach further for instrument runways with tall turbines: the approach surface there levels off at
  150 m above the runway and runs out to 15 km. A turbine taller than 150 m (above runway level) is under it all the
  way: **about 15 km past each end against about 5.5-6 km to the sides**, in a fan 300 m wide at the start and about
  4.8 km wide at 15 km.
- At a farm strip (an aircraft landing area, no inner horizontal surface in the guidance) the hunch holds strongly:
  about **250 m to the sides against about 1.6 km past the ends** (any turbine taller than 80 m).

**2. "It is a 3D shape, so it depends on turbine height."** True. Each surface is a height limit above the runway's
own level; a turbine counts when its blade tip (ground + hub + half the rotor) is above it, so ground higher than the
runway counts as well. On level ground, with this app's sizes:

| Size option | 80 m tip | 100 m | 150 m | 200 m | 240 m |
| --- | --- | --- | --- | --- | --- |
| Farm strip: past the ends / to the sides | 1.6 / 0.25 km | 1.6 / 0.25 | 1.6 / 0.25 | 1.6 / 0.25 | 1.6 / 0.25 |
| Small aerodrome | 3.3 / 3.2 | 3.7 / 3.6 | 3.7 / 3.6 | 3.7 / 3.6 | 3.7 / 3.6 |
| Regional aerodrome | 4.8 / 4.7 | 5.2 / 5.1 | 7.6 / 5.5 | 15.1 / 5.5 | 15.1 / 5.5 |
| Large or busy airport | 4.8 / 4.7 | 5.2 / 5.1 | 7.6 / 6.0 | 15.1 / 6.0 | 15.1 / 6.0 |

(Worked out by `zoneReach` in app/geometry/src/runways.ts for a 1 km runway; "past the ends" from the runway end,
"to the sides" from the centreline at the middle.) Height matters most between about 45 m and 150 m above the runway:
below 45 m only the area right by the runway counts; above about 145-150 m every surface of a small or regional
aerodrome is exceeded and the zone stops growing (except that some aerodromes also have an outer horizontal surface at
150 m out to 15 km, not modelled here).

## The surfaces (ICAO Annex 14 / CASA Part 139 MOS)

Source read: Irish Aviation Authority, *Guidance Material on Aerodrome Annex 14 Surfaces*, ASAM 014 issue 3,
21 Jan 2015 ([link](https://www.iaa.ie/docs/default-source/publications/advisory-memoranda/aeronautical-services-advisory-memoranda-(asam)/guidance-material-on-aerodrome-icao-annex-14-surfaces.pdf)),
which reproduces ICAO Annex 14 Vol I tables 4-1 and 4-2. CASA's *Part 139 (Aerodromes) Manual of Standards 2019*,
chapter 7 (sections 7.03-7.16, tables 7.15(1) and 7.16(1)) sets the Australian version of the same surfaces
([legislation.gov.au, F2019L01146](https://www.legislation.gov.au/F2019L01146/latest/text)). I could read its runway
strip widths (tables 6.17(1), 6.17(4) and 6.17(6)) but not its chapter 7 tables (too large to fetch), so the
dimensions below are ICAO's. **Australian differences, if any, are not checked** (for example, CASA may use an
approach inner edge equal to its 280 m strip, not ICAO's 300 m). Status: **a rule** for certified aerodromes (the
operator must monitor and protect these surfaces); a planning guide everywhere else; not a ban by itself (a structure
through a surface is assessed and may need lighting, marking or changed procedures).

| Surface | Code 1 visual | Code 2 visual | Code 3 non-precision | Code 3-4 precision |
| --- | --- | --- | --- | --- |
| Inner horizontal: height / radius round the runway ends (racetrack) | 45 m / 2,000 m | 45 m / 2,500 m | 45 m / 4,000 m | 45 m / 4,000 m |
| Conical: slope / rises | 5 % / 35 m | 5 % / 55 m | 5 % / 75 m | 5 % / 100 m |
| Approach: inner edge, start past threshold, splay each side | 60 m, 30 m, 10 % | 80 m, 60 m, 10 % | 300 m, 60 m, 15 % | 300 m, 60 m, 15 % |
| Approach slope and length | 5 %, 1,600 m | 4 %, 2,500 m | 2 % for 3,000 m, 2.5 % for 3,600 m, level 8,400 m (15 km) | same |
| Transitional (sides) slope | 20 % | 20 % | 14.3 % (20 % for code 1-2) | 14.3 % |
| Take-off climb: inner edge, start, splay, final width, length, slope | 60 m, 30 m, 10 %, 380 m, 1,600 m, 5 % | 80 m, 60 m, 10 %, 580 m, 2,500 m, 4 % | 180 m, 60 m, 12.5 %, 1,800 m*, 15,000 m, 2 % | same |

Inner horizontal height is above an elevation datum (often the middle of the runway ends); the approach starts at the
threshold's elevation; the transitional surface rises from the strip edge at the elevation of the nearest centreline
point. *The ASAM copy shows only the 1,800 m final width (for departures that turn more than 15°); ICAO's straight-out
figure (1,200 m) was not confirmed in what I read, so the app uses 1,800 m (wider, so more cautious).

CASA MOS 2019 strip widths (read): graded strip 60 m (code 1), 80 m (code 2), 90 m or 150 m (code 3), 150 m (code 4);
with the fly-over area, non-precision and precision runways 140 m (code 1-2) and 280 m (code 3-4).

What it does NOT settle: the actual surfaces of a given aerodrome (its code, approach type, datum and any outer
horizontal surface are in its aerodrome manual / OLS chart); whether an object through a surface is acceptable.

## Uncertified strips (aircraft landing areas)

- CASA *CAAP 92-1(1) Guidelines for aeroplane landing areas*, July 1992 (read; [copy](https://www.denmark.wa.gov.au/council-meetings/meeting/ordinary-council-meeting/215/documents/19-oct-21-attach-1131a-casa-guideline-for-aeroplane-landing-area.pdf)):
  "advisory only". Both ends should have approach and take-off areas clear of objects above **5 % by day, 3.3 % by
  night**; a "lateral transitional slope" round the strip is desirable (its figure was an image I could not read; the
  conversion table lists 20 % = 1:5). Runway at least 15 m wide (10 m for light aircraft). **Guidance, not a rule.**
- CAAP 92-1 was withdrawn and replaced by CASA **AC 91-02** v1.2 (Nov 2022), *Guidelines for aeroplanes with MTOW not
  exceeding 5,700 kg - suitable places to take off and land* ([CASA](https://www.casa.gov.au/guidelines-aeroplanes-mtow-not-exceeding-5-700-kg-suitable-places-take-and-land)).
  I could not read its figures (the CASA site timed out), so **the farm strip option uses CAAP 92-1's 5 % slope with
  ICAO code 1 shapes (judgement)**.
- What it does NOT settle: farm strips have no protected airspace in law; the risk is to the pilots who use them
  (circuits, crop dusting), so the owner's and local pilots' views matter more than any surface.

## Consultation triggers (not limits)

- NASF **Guideline D**, *Managing the risk of wind turbine farms as physical obstacles to air navigation*
  ([PDF](https://www.infrastructure.gov.au/sites/default/files/documents/4.1.3_Guideline_D_Wind_Turbines.pdf)); the
  page timed out, so these are from search extracts of it and of an older copy: notify CASA and Airservices of turbines
  over **150 m** above ground within **30 km** of a certified or registered aerodrome (Defence for a military one);
  register structures **30 m+** within 30 km of an aerodrome (45 m elsewhere) with the RAAF Aeronautical Information
  Service; turbulence "noticeable up to **16 rotor diameters**". **Guidance.**
- CASA: a potential hazard **100 m or more** above ground must be notified to CASA's airspace protection section
  (from search extracts of CASA's "Hazardous objects and structures" page; not read in full). **Rule (notification).**
- NSW *Aviation Safeguarding Guidelines - Western Sydney Aerotropolis*, May 2026 (read; [PDF](https://www.planning.nsw.gov.au/sites/default/files/2026-05/aviation-safeguarding-guidelines.pdf)):
  applies Guideline D; early consultation with nearby airports, **unlicensed airstrip owners and agricultural pilots**,
  an aviation consultant's assessment, confirming the OLS; RAAF AIS registration of structures 30 m+; for one major
  airport, turbines prohibited within 3 km and referred within 30 km. A NSW example only.
- Victoria: the Victorian wind energy guidelines (Sep 2023, clauses 19.01-2S and 52.32-6) and the state's NASF pages
  refused automated reading (HTTP 403), so their aviation wording is **not checked**. A search extract of a Victorian
  aviation advice says aircraft generally operate within about **3 nautical miles (5.6 km)** of a landing area during
  take-off and landing, and that turbine turbulence can reach the circuit area in some winds.
- Not researched in the time: Airservices and Defence radar/navaid areas (Guideline G), instrument procedure (PANS-OPS)
  surfaces and minimum sector altitudes. They are aerodrome-specific and can be **more** restrictive than the OLS
  (often the deciding factor for tall turbines near instrument aerodromes); the app does not model them.

## Turbulence behind turbines (wake)

- Guideline D: noticeable up to **16 rotor diameters** (from a UK CAA study of a 30 m rotor, per a Victorian document
  quoting it; search extract).
- Georgia Tech preprint (2024, WES-2024-51): a light aircraft flown through a Vestas V136 wake from 15.6 to 1.6 rotor
  diameters; closer than about **6 diameters** the effects were small and like light-to-moderate turbulence (search
  extract).
- TU Delft simulation: noticeable effects up to about **20 diameters** downstream, case dependent (search extract).
- Sources disagree (6-20 D). The app offers a "turbulence gap" per runway (rotor diameters from the runway, any
  height), **off by default** in every option; the card says Guideline D's 16.

## What the app does with this (choices and their basis)

| Option | Basis | Status |
| --- | --- | --- |
| Farm strip | CAAP 92-1 5 % day approach and take-off; ICAO code 1 shapes (60 m inner edge, 10 % splay, 1.6 km); 20 % sides to 45 m; no inner horizontal | Guidance + judgement |
| Small aerodrome | ICAO code 2 visual | Rule at certified aerodromes; guide elsewhere |
| Regional aerodrome | ICAO code 3 non-precision instrument | Rule at certified aerodromes |
| Large or busy airport | ICAO code 3-4 precision (conical 100 m) | Rule at certified aerodromes |
| Custom size | Any number edited | User's own |
| Not an airport / not relevant | No zone; the round buffer is removed for it | User's choice |

Suggestion: from the nearest Vicmap airport point within 3 km (its `hierarchy`: 1 large, 2 regional, 3 small, or farm
strip under 600 m; no point: farm strip). Judgement; only a suggestion, never applied by itself.

Not modelled: outer horizontal surface, PANS-OPS, radar and navaid areas, inner approach / balked landing surfaces
(obstacle-free zone), curved departures, an aerodrome's actual datum (the app uses the average of the two runway ends'
ground elevation from the 1-second DEM-H), runway end elevations along a sloping runway beyond a straight line.
