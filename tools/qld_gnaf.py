"""Queensland house candidates from G-NAF address points beside the Microsoft building points (pure rules; numpy and
scipy for the distance checks, no GDAL). Used by tools/build_qld_dwelling_index_v2.py and its tests.

Owner, 7 Dec 2026: "fix the house gaps": the building points miss some houses and count sheds and tanks.

1. **Address points fill gaps.** A G-NAF address becomes a house candidate where no building point is within
   `NEAR_M` (150 m) of it, when it is a current principal address, not the secondary address of a complex (unit,
   shop...), not an obvious non-dwelling (flat type such as SHOP, SHED, FACTORY; a building name such as SCHOOL,
   CEMETERY, PUMP STATION) and not on a lot whose tenure is not lived on (reserve, national park, state forest,
   railway, road, water...). Where the address's point is placed matters (G-NAF's geocode type):
     - on a building (building centroid, front door, building access, unit centroid): added where it is;
     - only near the lot (property centroid, frontage, access point, gap geocode, unknown...): added only when its
       lot (G-NAF's legal parcel id = the DCDB lot on plan) is at most APPROX_MAX_LOT_HA and has no building point
       at all, as the point is then a fair guess of where the house is (in Queensland nearly every address is
       placed at its lot's middle, and nearly every address type is "unknown", so these two carry the rule);
     - only a street or a locality: never added.
   Addresses within `NEAR_M` of each other become one candidate (the most precise one's point).
2. **Possible sheds.** A building group with no address within `NEAR_M` (plus its own spread), standing on a lot
   that has no address at all, is kept but marked "possible shed/other": not counted as a house until someone
   says it is one. Nothing is dropped.

Victoria's dwellings are not touched. Preliminary prospecting information only.
"""
import hashlib
import math
import re

NEAR_M = 150.0
# An address placed only at its lot's middle (G-NAF's usual Queensland geocode, the property centroid) is used only
# on lots up to this size: on a bigger lot the middle can be far from the house, and a setback there would be wrong.
APPROX_MAX_LOT_HA = 40.0
R = 6378137.0

# G-NAF geocode types (Authority_Code_GEOCODE_TYPE_AUT).
GEOCODE_ON_BUILDING = {"BC", "BCM", "BAP", "FDA", "UC", "UCM"}
GEOCODE_STREET_ONLY = {"STL", "LOC"}

# Flat types that are not homes (Authority_Code_FLAT_TYPE_AUT).
NON_DWELLING_FLAT = {
    "ANT", "ATM", "BBQ", "BTSD", "CAGE", "CARP", "CARS", "CLUB", "COOL", "FCTY", "GRGE", "HALL", "KSK", "LBBY",
    "MBTH", "OFFC", "RESV", "SHED", "SHOP", "SHRM", "SIGN", "STLL", "STOR", "SUBS", "TNCY", "TWR", "VLT", "WARD",
    "WHSE", "WKSH",
}

# Building names that are plainly not homes ("STATION" alone is a cattle station, a home: only the kinds below).
NON_DWELLING_NAME = re.compile(
    r"\b(SCHOOL|COLLEGE|KINDERGARTEN|KINDY|CHURCH|CHAPEL|CEMETERY|CEMETARY|CREMATORIUM|SHOW ?GROUNDS?|"
    r"SPORTS?|RECREATION|GOLF|RACE ?COURSE|AIRPORT|AERODROME|AIRSTRIP|SUB ?STATION|"
    r"(PUMP|PUMPING|FIRE|POLICE|AMBULANCE|TRANSFER|RADIO|BOOSTER|SEWAGE|SEWERAGE|POWER|RAILWAY|WEATHER|"
    r"RANGER|SERVICE|PETROL|BUS) STATION|TREATMENT PLANT|TELSTRA|DEPOT|QUARRY|MINE|LANDFILL|"
    r"WASTE|DUMP|HALL|HOSPITAL|CLINIC|LIBRARY|MUSEUM|WAREHOUSE|FACTORY|SHED|SILO|RESERVOIR|WEIR|DAM)\b"
)

# Lot tenures that are not lived on (DCDB `tenure`; tools/qld_land.py).
NON_DWELLING_TENURES = {
    "Reserve", "National Park", "State Forest", "Forest Reserve", "Timber Reserve", "Railway", "Main Road",
    "Water Resource", "Mines Tenure", "Port and Harbours Boards", "Boat Harbours", "Industrial Estates",
    "Commonwealth Acquisition",
}

ADDRESS_TYPE_WORDS = {"R": "rural", "UR": "urban", "UN": "unknown type"}

# Why an address is not a house candidate (counted in the index's meta).
WHY_RETIRED = "retired"
WHY_ALIAS = "alias"
WHY_SECONDARY = "secondary-address"
WHY_FLAT = "non-dwelling-flat-type"
WHY_NAME = "non-dwelling-building-name"
WHY_STREET = "street-or-locality-geocode"
WHY_CONFIDENCE = "not-confirmed-by-any-source"
WHY_TENURE = "lot-not-lived-on"


def pid_int(pid):
    """'GAQLD154966343' -> 154966343 (G-NAF pids are a state prefix and digits)."""
    digits = re.sub(r"\D", "", pid or "")
    return int(digits) if digits else -1


def lotplan_of(legal_parcel_id):
    """G-NAF's Queensland legal parcel id ('7/RP208460') -> the DCDB lot on plan ('7RP208460'); '' when none."""
    return (legal_parcel_id or "").replace("/", "").replace(" ", "").strip().upper()


def key64(text):
    """A stable signed 64-bit key for a text (lots on plan in numpy arrays); 0 for ''."""
    if not text:
        return 0
    return int.from_bytes(hashlib.blake2b(text.encode("utf-8"), digest_size=8).digest(), "little", signed=True)


def why_not_house(row, tenure=None):
    """None when a G-NAF ADDRESS_DETAIL row (with GEOCODE_TYPE_CODE added) may be a house; otherwise the reason.
    `tenure`: the DCDB tenure of its lot, when known."""
    if row.get("DATE_RETIRED"):
        return WHY_RETIRED
    if row.get("ALIAS_PRINCIPAL") != "P":
        return WHY_ALIAS
    if row.get("PRIMARY_SECONDARY") == "S":
        return WHY_SECONDARY
    if (row.get("FLAT_TYPE_CODE") or "") in NON_DWELLING_FLAT:
        return WHY_FLAT
    if NON_DWELLING_NAME.search((row.get("BUILDING_NAME") or "").upper()):
        return WHY_NAME
    if (row.get("GEOCODE_TYPE_CODE") or "") in GEOCODE_STREET_ONLY:
        return WHY_STREET
    if str(row.get("CONFIDENCE") or "").strip() == "-1":
        return WHY_CONFIDENCE
    if tenure in NON_DWELLING_TENURES:
        return WHY_TENURE
    return None


def marks_presence(row):
    """Whether an address shows that something is lived in or used there (for the possible-shed check): any current
    principal address placed on or near its lot (not only a street or locality)."""
    return (not row.get("DATE_RETIRED") and row.get("ALIAS_PRINCIPAL") == "P"
            and (row.get("GEOCODE_TYPE_CODE") or "") not in GEOCODE_STREET_ONLY)


def to_xy(lon, lat):
    """Local metres (east-west scaled by each point's own latitude): fine for distances up to a few km."""
    import numpy as np
    lon = np.asarray(lon, dtype=float)
    lat = np.asarray(lat, dtype=float)
    return np.column_stack([np.radians(lon) * R * np.cos(np.radians(lat)), np.radians(lat) * R])


def nearest_within(tree_xy, query_xy, limits):
    """For each query point, whether a point of `tree_xy` is within its limit (metres; a number or one per point)."""
    import numpy as np
    from scipy.spatial import cKDTree
    q = np.asarray(query_xy, dtype=float).reshape(-1, 2)
    if not len(q):
        return np.zeros(0, dtype=bool)
    if not len(tree_xy):
        return np.zeros(len(q), dtype=bool)
    lim = np.broadcast_to(np.asarray(limits, dtype=float), (len(q),))
    d, _ = cKDTree(np.asarray(tree_xy, dtype=float)).query(q, k=1, distance_upper_bound=float(lim.max()) + 1e-6)
    return d <= lim


def group_points(xy, radius=NEAR_M):
    """Group numbers for points joined where two are within `radius` m (single linkage)."""
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree
    xy = np.asarray(xy, dtype=float).reshape(-1, 2)
    n = len(xy)
    if n == 0:
        return np.zeros(0, dtype=int)
    pairs = cKDTree(xy).query_pairs(radius, output_type="ndarray")
    m = coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(n, n)) if len(pairs) else coo_matrix((n, n))
    return connected_components(m, directed=False)[1]


def gap_addresses(addr_xy, precise, lot_has_building, building_xy, near_m=NEAR_M):
    """Indices of house-candidate addresses to add: no building point within `near_m`, and either placed on a
    building (`precise`) or on a lot with no building point (`lot_has_building` False; None = lot unknown, not added)."""
    import numpy as np
    addr_xy = np.asarray(addr_xy, dtype=float).reshape(-1, 2)
    near = nearest_within(building_xy, addr_xy, near_m)
    precise = np.asarray(precise, dtype=bool)
    lot_free = np.array([v is False for v in lot_has_building], dtype=bool)
    return np.flatnonzero(~near & (precise | lot_free))


def address_candidates(addr_xy, precise, picked, radius=NEAR_M):
    """One candidate per group of picked addresses within `radius` m: (index of the address whose point is used,
    number of addresses). The point used is the group's first on-building address, else its first."""
    import numpy as np
    picked = np.asarray(picked, dtype=int)
    if not len(picked):
        return []
    xy = np.asarray(addr_xy, dtype=float)[picked]
    groups = group_points(xy, radius)
    out = []
    for g in np.unique(groups):
        members = picked[groups == g]
        on_building = [i for i in members if precise[i]]
        out.append((int(on_building[0] if on_building else members[0]), int(len(members))))
    out.sort()
    return out


def addressless(cluster_xy, spans, presence_xy, near_m=NEAR_M, max_extra_m=850.0):
    """Building groups with no address within `near_m` plus their own spread (capped), as a mask."""
    import numpy as np
    spans = np.minimum(np.asarray(spans, dtype=float), max_extra_m)
    return ~nearest_within(presence_xy, cluster_xy, near_m + spans)


def class_words(source, geocode=None, address_type=None, count=1):
    """The `class` text of a candidate (shown in exports and the index; the app reads `hint`)."""
    if source == "address":
        where = "on a building" if geocode in GEOCODE_ON_BUILDING else "location approximate: lot point"
        kind = ADDRESS_TYPE_WORDS.get(address_type or "", "unknown type")
        more = "" if count == 1 else f", {count} addresses"
        return f"address point ({kind}, {where}{more})"
    if source == "possible-other":
        return "possible shed/other (no address nearby or on its lot)"
    return "single building" if count == 1 else ("small group" if count <= 4 else "town or large group")


def metres_between(lon1, lat1, lon2, lat2):
    """Haversine metres (checks and reports)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))
