"""What counts as a Queensland "property" in the app (pure rules, no GDAL; used by build_qld_land_index.py and its tests).

Queensland's cadastre (DCDB) has lots on plans, not Vicmap-style properties that group several parcels. In the app a
Queensland property is **one lot on plan** (`lotplan`, e.g. 4MCK37107): every base lot polygon with that lot/plan,
merged into one shape when the lot is in several parts (a lot cut by a road or creek). Its id in the app is the
lot/plan text itself (Victorian PFIs are digits only, so the two never clash).

Left out (never properties; counted in the index's meta):
  - roads ("Road Type Parcel"), transport routes, watercourses, easements, and "unlinked" parcels (no lot/plan:
    road intersections and the like);
  - strata and volumetric lots: they sit on top of (or under) a base lot, so their land is already counted.

Kept but flagged (`flag`), so a person sees it is not ordinary freehold:
  - `lease`: Lands Lease (state leasehold such as pastoral term and perpetual leases; often where Queensland wind
    farms sit, so they are offered like freehold, just labelled);
  - `reserve`: Reserve (community and other reserves);
  - `state-land`: unallocated State Land and other state tenures (railway, mines tenure, water resource, ports...);
  - `protected`: National Park, State Forest, Forest Reserve, Timber Reserve.
Freehold has no flag. Preliminary prospecting information only.
"""

# Kept tenures and their flag ('' = ordinary freehold).
TENURE_FLAGS = {
    "Freehold": "",
    "Lands Lease": "lease",
    "Reserve": "reserve",
    "State Land": "state-land",
    "Housing Land": "state-land",
    "Industrial Estates": "state-land",
    "Port and Harbours Boards": "state-land",
    "Boat Harbours": "state-land",
    "Commonwealth Acquisition": "state-land",
    "Water Resource": "state-land",
    "Railway": "state-land",
    "Mines Tenure": "state-land",
    "Main Road": "state-land",
    "National Park": "protected",
    "State Forest": "protected",
    "Forest Reserve": "protected",
    "Timber Reserve": "protected",
}

FLAG_WORDS = {
    "": "Freehold",
    "lease": "State leasehold (Lands Lease)",
    "reserve": "Reserve",
    "state-land": "State land or other state tenure",
    "protected": "National park or state forest",
    "other": "Other tenure",
}

# Why a DCDB row is not a property (the meta table counts each).
SKIP_ROAD = "road"
SKIP_EASEMENT = "easement"
SKIP_WATER = "watercourse"
SKIP_UNLINKED = "unlinked-parcel"
SKIP_TRANSPORT = "transport-route"
SKIP_STRATA = "strata-or-volumetric"
SKIP_NO_LOTPLAN = "no-lot-plan"
SKIP_NO_GEOMETRY = "no-geometry"
SKIP_OTHER_TYPE = "other-parcel-type"

PARCEL_SKIPS = {
    "Road Type Parcel": SKIP_ROAD,
    "Easement": SKIP_EASEMENT,
    "Watercourse": SKIP_WATER,
    "Unlinked parcel or inter": SKIP_UNLINKED,
    "Transport Route": SKIP_TRANSPORT,
}


def classify(props):
    """(kept, flag_or_reason): (True, flag) for a property lot, (False, reason) for anything else."""
    parcel = (props.get("parcel_typ") or "").strip()
    cover = (props.get("cover_typ") or "").strip()
    if cover == "Easement":
        return False, SKIP_EASEMENT
    if parcel in PARCEL_SKIPS:
        return False, PARCEL_SKIPS[parcel]
    if parcel != "Lot Type Parcel":
        return False, SKIP_OTHER_TYPE
    if cover and cover != "Base":
        return False, SKIP_STRATA
    if not (props.get("lotplan") or "").strip():
        return False, SKIP_NO_LOTPLAN
    tenure = (props.get("tenure") or "").strip()
    return True, TENURE_FLAGS.get(tenure, "other")


def mga_epsg(lon):
    """GDA2020 MGA zone of a longitude, as an EPSG code, limited to zones 54-56 (Queensland; same rule as the app's
    app/geometry/src/crs.ts epsgForLon)."""
    zone = int((lon + 180) // 6) + 1
    return 7800 + min(56, max(54, zone))


# Size bands for the map (the same breaks as Victoria's Property boundaries layer, tools/tiles.config.json).
_BAND_LIMITS = [1, 4, 10, 15.848932, 25.118864, 39.810717, 63.095734, 100, 158.489319, 251.188643, 398.107171,
                630.957344, 1000, 1584.893192, 2511.886432, 3981.071706, 6309.573445, 10000, 15848.931925,
                25118.864315, 39810.717055, 63095.734448]


def area_band(area_ha):
    """-3 (< 1 ha) to 19 (63,096 ha or more), as Victoria's `area_band`."""
    for i, limit in enumerate(_BAND_LIMITS):
        if area_ha < limit:
            return i - 3
    return 19
