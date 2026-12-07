"""What counts as a New South Wales "property" in the app (pure rules, no GDAL; used by build_nsw_land_index.py,
build_nsw_property_tiles.py and their tests).

NSW publishes two cadastral layers that matter here (NSW Spatial Services, "NSW Land Parcel Property Theme";
metadata read 7 Dec 2026, nothing downloaded):

  - **Property** (FeatureServer layer 12): one polygon per Valuer General property: the lots of one valuation
    property dissolved together, with `propid`, `propertytype` (1 Property, 2 Crown, 3 National Park, 4 State Forest,
    5 Other, 6 Incomplete), `valnetlotcount` and `dissolveparcelcount`. This is the same idea as Vicmap Property (a
    property groups several parcels), so it is the RECOMMENDED source: an AOI is built from whole farms, as in Victoria.
  - **Lot** (FeatureServer layer 8; also maps.six.nsw.gov.au NSW_Cadastre/MapServer/9): one polygon per lot, with
    `lotidstring` (lot/section/plan, e.g. 1//DP123456), `classsubtype` (1 Standard lot, 2 Standard part lot, 3 Strata,
    4 Stratum) and `stratumlevel`. The fallback when the Property layer is not available: one lot per property, as
    Queensland (parts of the same lot joined).

Roads, water features, easements and unidentified parcels are separate layers in NSW, so neither source contains them;
if a combined file is used, rows that look like them are still left out (no property id / not a lot).

Ids in the app (they must never clash with Victoria's digit-only PFIs or Queensland's lot-on-plan text, and must match
the server's id pattern [0-9A-Za-z_-]):
  - a Property: `nsw-p<propid>` (e.g. nsw-p4123456);
  - a Lot: `nsw-` + the lotidstring with "/" turned into "_" (1//DP123456 -> nsw-1__DP123456).
The plain NSW text (propid, or 1//DP123456) is kept as `propnum`, which the panels show.

Flags (`flag`; '' = ordinary private land):
  - `reserve`: a Crown reserve. Like Queensland's reserves, a reserve can NOT be part of an AOI (owner, 7 Dec 2026, for
    Queensland; the same rule for NSW): the editor greys it and the server refuses it wherever `flag` is 'reserve'. A
    property is a reserve when at least half of it lies in the Crown Reserves layer (NSW Planning Portal
    Crown Land / Crown Reserves) given to the build. Without that file, EVERY Crown property (propertytype 2) is
    treated as a reserve: the safe side, since most unleased Crown land in NSW is reserved.
  - `crown`: other Crown land (propertytype 2 not in a reserve). Selectable, labelled.
  - `protected`: National Park (3) or State Forest (4). Selectable, labelled, as Queensland's protected land.
  - `other`: Other (5), Incomplete (6) or an unknown type. Selectable, labelled.
Lots carry no tenure, so with the Lot source only `reserve` (from the Crown Reserves file) can be set.
Western Lands leases and other Crown leases are valued, rated properties (propertytype 1), so they are offered like
private land, as Queensland's leases are. Preliminary prospecting information only.
"""

SOURCE_PROPERTY = "property"
SOURCE_LOT = "lot"

# propertytype (Property layer) -> flag before the reserve check.
PROPERTY_TYPE_FLAGS = {1: "", 2: "crown", 3: "protected", 4: "protected", 5: "other", 6: "other"}
PROPERTY_TYPE_WORDS = {1: "Property", 2: "Crown", 3: "National Park", 4: "State Forest", 5: "Other", 6: "Incomplete"}

FLAG_WORDS = {
    "": "Private land (valuation property)",
    "reserve": "Crown reserve (not selectable for AOIs)",
    "crown": "Crown land",
    "protected": "National park or state forest",
    "other": "Other or incomplete property",
}

RESERVE = "reserve"
# Share of a property that must lie in Crown reserves for it to count as a reserve.
RESERVE_SHARE = 0.5

# Lot classsubtype codes.
LOT_STANDARD = 1
LOT_PART = 2
LOT_STRATA = 3
LOT_STRATUM = 4

# Why a source row is not a property (the meta table counts each).
SKIP_NO_ID = "no-property-id"
SKIP_STRATA = "strata-or-stratum"
SKIP_NO_GEOMETRY = "no-geometry"
SKIP_ENDED = "ended"
SKIP_OTHER_TYPE = "other-lot-type"


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def lower_keys(props):
    """NSW services spell fields in lower case (portal, SIX) or upper case (mapprod copies): one spelling."""
    return {str(k).lower(): v for k, v in (props or {}).items()}


def _ended(props, now=None):
    """A row whose end date has passed is history, not a current parcel. Current rows have no end date or one in the
    future (some copies use a far-future date), so only a past date counts. Esri dates are epoch milliseconds; a
    GeoPackage or GeoJSON copy may have ISO text."""
    import time
    from datetime import datetime
    v = props.get("enddate")
    if v in (None, "", 0):
        return False
    now_ms = (time.time() if now is None else now) * 1000
    if isinstance(v, (int, float)):
        return v < now_ms
    text = str(v).strip().replace("/", "-")
    try:
        when = datetime.fromisoformat(text[:19].replace("Z", ""))
    except ValueError:
        return False
    return when.timestamp() * 1000 < now_ms


def property_id(propid):
    return f"nsw-p{propid}"


def lot_id(lotidstring):
    return "nsw-" + lotidstring.strip().replace("/", "_").replace(" ", "")


def classify_property(props):
    """(kept, app_id, propnum, flag_or_reason) for a Property-layer row (keys lower case)."""
    if _ended(props):
        return False, None, None, SKIP_ENDED
    propid = _int(props.get("propid"))
    if not propid or propid <= 0:
        return False, None, None, SKIP_NO_ID
    ptype = _int(props.get("propertytype"))
    return True, property_id(propid), str(propid), PROPERTY_TYPE_FLAGS.get(ptype, "other")


def classify_lot(props):
    """(kept, app_id, propnum, flag_or_reason) for a Lot-layer row (keys lower case)."""
    if _ended(props):
        return False, None, None, SKIP_ENDED
    sub = _int(props.get("classsubtype"))
    level = _int(props.get("stratumlevel"))
    if sub in (LOT_STRATA, LOT_STRATUM) or (level not in (None, 0)):
        return False, None, None, SKIP_STRATA
    if sub not in (None, LOT_STANDARD, LOT_PART):
        return False, None, None, SKIP_OTHER_TYPE
    lotid = (props.get("lotidstring") or "").strip()
    if not lotid:
        # Older copies have no lotidstring: lot / section / plan label.
        lot = (props.get("lotnumber") or "").strip()
        plan = (props.get("planlabel") or "").strip()
        if lot and plan:
            lotid = f"{lot}/{(props.get('sectionnumber') or '').strip()}/{plan}"
    if not lotid:
        return False, None, None, SKIP_NO_ID
    return True, lot_id(lotid), lotid, ""


def classify(source, props):
    props = lower_keys(props)
    return classify_property(props) if source == SOURCE_PROPERTY else classify_lot(props)


def reserve_flag(flag, reserve_share, have_reserves):
    """The flag once Crown reserves are known: a property mostly in reserves is a reserve (a national park or state
    forest stays `protected`); without a reserves file every Crown property is a reserve."""
    if flag == "protected":
        return flag
    if have_reserves:
        return RESERVE if reserve_share is not None and reserve_share >= RESERVE_SHARE else flag
    return RESERVE if flag == "crown" else flag


def mga_epsg(lon):
    """GDA2020 MGA zone of a longitude, as an EPSG code, limited to zones 54-56 (NSW; the same rule as the app's
    app/geometry/src/crs.ts epsgForLon: a boundary goes east)."""
    zone = int((lon + 180) // 6) + 1
    return 7800 + min(56, max(54, zone))


# Size bands for the map (the same breaks as Victoria's and Queensland's property layers).
_BAND_LIMITS = [1, 4, 10, 15.848932, 25.118864, 39.810717, 63.095734, 100, 158.489319, 251.188643, 398.107171,
                630.957344, 1000, 1584.893192, 2511.886432, 3981.071706, 6309.573445, 10000, 15848.931925,
                25118.864315, 39810.717055, 63095.734448]


def area_band(area_ha):
    """-3 (< 1 ha) to 19 (63,096 ha or more), as Victoria's `area_band`."""
    for i, limit in enumerate(_BAND_LIMITS):
        if area_ha < limit:
            return i - 3
    return 19
