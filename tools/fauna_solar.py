"""The threatened fauna that matter for SOLAR farms (and batteries), for the "Solar species (VBA)" map layer.

A second named set beside tools/fauna_concern.py (the bird and bat set for wind stays exactly as it was). Solar's
fauna issues are habitat loss and fencing on grassland, grassy woodland, wetland edges and creek lines, so this set is
ground-dwelling and grassland/woodland fauna: reptiles, frogs, invertebrates, small ground mammals and grassland or
woodland birds. Bats and wind-collision raptors are left out on purpose.

How it was picked (7 Dec 2026): species named in the solar research note (web-gis-solar-setbacks-research.md, section 4:
Striped Legless Lizard, Golden Sun Moth, Growling Grass Frog, Plains-wanderer, Grassland Earless Dragon, Regent and
Painted Honeyeater, Swift and Superb Parrot, Pink-tailed Worm-lizard ...) plus other EPBC- or FFG-listed Victorian
species of grassland, grassy woodland, mallee and wetland-edge habitat. Filtering the service on its epbc/ffg listing
fields instead was rejected: for these taxon groups that is every listed species (forest, alpine, coastal and marine
ones too, hundreds of thousands of records), far larger than the question needs and not specific to solar.

EVERY name below was checked against the Victorian Biodiversity Atlas's own taxon names on opendata.maps.vic.gov.au
(layers vba_fauna25 and vba_fauna100, one small count query per name, 7 Dec 2026), not taken from memory. The VBA's
spelling is used, including subspecies where the VBA records the species only as a subspecies (bandicoot, Common
Dunnart, Eltham Copper). Some names the VBA's open layers do not hold at all (the service withholds records of
some sensitive species): they are listed in NOT_IN_VBA_OPEN_DATA, are never sent in a request and have no points.

"Status" is what the VBA record itself says (EPBC and FFG fields); it is shown on each record, not hard-coded here.
Fat-tailed Dunnart is not EPBC-listed but is Vulnerable under the Victorian FFG Act (named by the owner).
"""
import re

GROUPS = [  # (key, label, legend colour); the legend order
    ("reptiles", "Reptiles", "#8c510a"),
    ("frogs", "Frogs", "#1a9850"),
    ("insects", "Insects", "#c79a00"),
    ("mammals", "Ground mammals", "#6a3d9a"),
    ("birds", "Grassland and woodland birds", "#1f78b4"),
]
GROUP_LABEL = {k: label for k, label, _ in GROUPS}
GROUP_COLOR = {k: c for k, _, c in GROUPS}
GROUP_ORDER = {k: i for i, (k, _, _) in enumerate(GROUPS)}

# (scientific name exactly as the VBA writes it, common name, group)
SPECIES = [
    ("Delma impar", "Striped Legless Lizard", "reptiles"),
    ("Tympanocryptis pinguicolla", "Victorian Grassland Earless Dragon", "reptiles"),
    ("Chelodina expansa", "Broad-shelled Turtle", "reptiles"),
    ("Litoria raniformis", "Growling Grass Frog", "frogs"),
    ("Crinia sloanei", "Sloane's Froglet", "frogs"),
    ("Pseudophryne bibronii", "Brown Toadlet", "frogs"),
    ("Pseudophryne semimarmorata", "Southern Toadlet", "frogs"),
    ("Synemon plana", "Golden Sun Moth", "insects"),
    ("Synemon selene", "Pale Sun Moth", "insects"),
    ("Acrodipsas myrmecophila", "Small Ant Blue Butterfly", "insects"),
    ("Paralucia pyrodiscus lucida", "Eltham Copper Butterfly", "insects"),
    ("Sminthopsis crassicaudata", "Fat-tailed Dunnart", "mammals"),
    ("Sminthopsis leucopus", "White-footed Dunnart", "mammals"),
    ("Sminthopsis murina murina", "Common Dunnart", "mammals"),
    ("Perameles gunnii", "Eastern Barred Bandicoot", "mammals"),
    ("Isoodon obesulus obesulus", "Southern Brown Bandicoot", "mammals"),
    ("Pseudomys novaehollandiae", "New Holland Mouse", "mammals"),
    ("Pseudomys shortridgei", "Heath Mouse", "mammals"),
    ("Petaurus norfolcensis", "Squirrel Glider", "mammals"),
    ("Burhinus grallarius", "Bush Stone-curlew", "birds"),
    ("Anthochaera phrygia", "Regent Honeyeater", "birds"),
    ("Grantiella picta", "Painted Honeyeater", "birds"),
    ("Lathamus discolor", "Swift Parrot", "birds"),
    ("Polytelis swainsonii", "Superb Parrot", "birds"),
    ("Neophema pulchella", "Turquoise Parrot", "birds"),
    ("Neophema elegans", "Elegant Parrot", "birds"),
    ("Neophema splendida", "Scarlet-chested Parrot", "birds"),
    ("Lophochroa leadbeateri", "Major Mitchell's Cockatoo", "birds"),
    ("Pomatostomus temporalis", "Grey-crowned Babbler", "birds"),
    ("Melanodryas cucullata", "Hooded Robin", "birds"),
    ("Stagonopleura guttata", "Diamond Firetail", "birds"),
    ("Climacteris picumnus", "Brown Treecreeper", "birds"),
    ("Pyrrholaemus sagittatus", "Speckled Warbler", "birds"),
    ("Pachycephala rufogularis", "Red-lored Whistler", "birds"),
    ("Stipiturus mallee", "Mallee Emu-wren", "birds"),
    ("Ninox connivens", "Barking Owl", "birds"),
    ("Tyto novaehollandiae", "Masked Owl", "birds"),
    ("Leipoa ocellata", "Malleefowl", "birds"),
    ("Falco hypoleucos", "Grey Falcon", "birds"),
    ("Ardeotis australis", "Australian Bustard", "birds"),
    ("Turnix pyrrhothorax", "Red-chested Button-quail", "birds"),
]

# Wanted for solar, but the VBA's open Fauna 25 / Fauna 100 layers hold no record under these names (checked by exact
# name, by genus and by common name on 7 Dec 2026; the service withholds records of some sensitive species). They are
# not sent in any request and cannot appear on the map; a "no record" here is the data, not an absence of the species.
NOT_IN_VBA_OPEN_DATA = [
    ("Pedionomus torquatus", "Plains-wanderer"),
    ("Aprasia parapulchella", "Pink-tailed Worm-lizard"),
    ("Varanus rosenbergi", "Rosenberg's Goanna"),
    ("Antechinomys laniger", "Kultarr"),
]


def normal(value):
    return " ".join(str(value or "").split()).casefold()


def species():
    """The solar species in legend order (group, then list order), each with its group colour."""
    rows = [{"sci": s, "common": c, "group": g, "label": GROUP_LABEL[g], "rank": GROUP_ORDER[g], "color": GROUP_COLOR[g]} for s, c, g in SPECIES]
    return sorted(rows, key=lambda r: r["rank"])  # stable: list order inside a group


LOOKUP = {normal(s["sci"]): s for s in species()}


def concern_of(props):
    """The species entry for a record (None when its scientific name is not in the solar set; matched exactly,
    spaces and case ignored, so a different subspecies of the same species is not picked up by accident)."""
    return LOOKUP.get(normal((props or {}).get("sci_name")))


def request_names():
    """Exact names for the download filter."""
    return [s["sci"] for s in species()]


def sql_filter():
    """The CQL filter sent to the service: only the public scientific names above."""
    names = request_names()
    for n in names:
        if not re.fullmatch(r"[A-Z][a-z]+ [a-z]+( [a-z]+)?", n):
            raise ValueError(n)
    return "sci_name IN (" + ",".join(f"'{n}'" for n in names) + ")"
