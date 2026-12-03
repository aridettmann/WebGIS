# Handbook ideas, wetland status and bat roost data (27 Nov 2026)

Source: "Handbook for the development of renewable energy in Victoria" (DEECA, May 2025). Page numbers are the
handbook's printed numbers (PDF page = printed + 2). A text copy is published by the Clean Energy Council (CC BY 4.0):
https://cleanenergycouncil.org.au/getmedia/dd8f7111-9316-41f7-9914-4f6bd2b71cc1/handbook-for-the-development-of-renewable-energy-in-victoria.pdf
Read in full on 27 Nov 2026 (both halves) plus web research. Paraphrased; preliminary prospecting information only.

## When a mapped wetland stops counting (Brolga)

- The Brolga rules start from DEECA's Brolga Breeding Habitat Suitability Model wetlands, a starting point only (p33,
  p35); due diligence must also find wetlands the model misses. Boundaries and status are confirmed by field
  assessment, hydraulic/hydrologic modelling, LiDAR and aerial imagery (p36).
- No breeding-wetland buffer is needed (Table 10, p39) where the wetland is under a hardened surface (a road), was
  wrongly mapped so it cannot function as a wetland, or is permanently drained. Evidence: date-stamped aerial or ground
  photos with GPS, or contour maps, making it obvious. Examples: contours show a hill, not a depression; a drain
  affecting the wetland; satellite images from past breeding seasons show no water; trees planted in it; modelling shows
  it cannot hold water. A breeding record older than 20 years also lapses.
- Potential breeding wetlands (Table 11, p41): all of the above, plus it did not hold water for 120 days through the
  breeding season (July-November) in any of the 10 years before assessment; or it is under 0.10 ha; or it is a saline
  swamp/marsh/meadow, estuary, high-country peatland, intertidal flat, or a farm dam with no known breeding record.
  Disregarded wetlands must be shown and labelled on a map.
- Boundaries (p42): measured from the basin's greatest extent when it held water 120+ days; evidence 10 years of
  rainfall, satellite imagery, LiDAR, water-flow and water-balance modelling; submitted as a short report with images (p44).
- The general caution (p12): mapping is not a real-time view; values may have been lost (drained wetlands, cropping).
  Imagery is a starting point, not a substitute for expert advice and field surveys.
- Victorian Wetland Inventory: the current layer maps only "functioning" wetlands; non-functioning ones (major changes
  to landform, hydrology, soils or biota) were removed in the 2013 update, while the 1788 layer keeps the pre-European
  extent. So a wetland in 1788 but not in Current is, by design, lost or no longer functioning (DEECA factsheet:
  https://deeca.essolutions.com.au/wetlandedittool/Files/Wetland%20Inventory%20Update_Factsheet%201_Overview.pdf).
- Panels (from search snippets only, not read in full): Hexham accepted multi-year breeding-season satellite imagery as
  proof of drainage; Willatook rejected drainage claims for lack of definitive evidence.
- Public satellite water history: Digital Earth Australia Water Observations (Landsat, 1986-now, CC BY 4.0), WMS at
  https://ows.dea.ga.gov.au/ (layers ga_ls_wo_3, ga_ls_wo_fq_cyear_3, ga_ls_wo_fq_apr_oct_3, ga_ls_wo_fq_nov_mar_3,
  ga_ls_wo_fq_myear_3). Frequency = share of clear passes that saw water (8-16 day revisits, cloud gaps): supports the
  120-day test, cannot prove it alone.

## Bat roosts

- Southern Bent-wing Bat key roosts (maternity caves near Naracoorte, Warrnambool, Portland, and verified large
  non-breeding roosts): a wind farm within 50 km must treat the roost as important, with higher collision risk (p46;
  average foraging distance, bats can travel 85 km+). Locations are restricted: DEECA gives approximate locations to
  proponents on request, and exact locations must stay out of anything that may become public. No fixed turbine
  buffer: agreed with DTP and DEECA (p51).
- Grey-headed Flying-fox camps (p50): public. Victoria's Flying-fox Map (https://mapshare.vic.gov.au/webmap/flyingfoxmap/,
  https://www.wildlife.vic.gov.au/flying-foxes) and the national monitoring viewer. CSIRO National Flying-fox Monitoring
  Program data 2012-2023, CC BY 4.0, CSVs (https://data.csiro.au/collection/csiro:64370; camp coordinates not yet
  checked). DEECA's own camp dataset is limited distribution. Flight paths: straight lines from camps to food (Sugar Gum
  windbreaks, flowering eucalypts) or along rivers; where one crosses the site, assume flying-foxes are present (p50).
- VBA: sensitive records are shown only approximately; restricted records are published on a 1-minute grid
  (https://discover.data.vic.gov.au/dataset/victorian-biodiversity-atlas-restricted-records-1-minute-grid).
- Caves: no public statewide cave dataset found.
- Bats of concern (p27): Southern Bent-wing (Critically Endangered, deaths recorded), Eastern Bent-wing (CE, FFG),
  South-eastern Long-eared (needs trapping, p47), Yellow-bellied Sheathtail, Grey-headed Flying-fox (deaths recorded).
  Peak deaths January-April; night curtailment at low wind speeds may be imposed (p52).

## Ideas for the app (not built)

1. "Still wet?" per wetland: DEA water observations for July-November over the last 10 years, beside the 120-day test;
   Wetland 1788 vs Current; LiDAR contours and mapped drains; a "disregard with evidence" note per wetland that feeds
   the labelled map the handbook asks for.
2. Possible unmapped Brolga flocking area from VBA records (p34): 2+ records of 10+ Brolgas, in 2+ consecutive
   flocking seasons (December-June), in more than one month; flag with a default 5 km buffer. Flocking areas as a hard
   no-go in Turbines (p37).
3. Bent-wing bat key roost 50 km ring from a point the user enters (DEECA's approximate location), kept private and out
   of exports.
4. Flying-fox camps (public) with distance to the AOI, and camp-to-food flight lines over the site.
5. Bat and bird habitat buffers in Turbines with user-set distances (treed areas, watercourses, wetlands, dams; p18,
   p51): data public (tree cover, Vicmap Hydro).
6. Nearby protected areas checklist with distances (p13): Ramsar and national wetlands, parks, World Heritage; plus a
   note that covenants and offset sites are mostly not public.
7. DEECA Habitat Value Map (NatureKit, 75 m cells) as an overlay with an AOI score (p12; higher value = higher risk, not
   no-go).
8. Cumulative check: other wind farms nearby (p15-16).
9. Species of Concern tiers (Probable / Precautionary, p27-29) checked against Birds & bats' concern levels.
10. Next steps timing: Brolga breeding surveys monthly from July across two seasons (p35); bat monitoring
    November-April, up to 24 months (p47); transitional rule (p9).
11. Brolga permit pack export (Table 13, p44): one map with the 5 km area, records, flocking areas, wetlands, buffers,
    infrastructure and the disregarded records/wetlands with their evidence.
