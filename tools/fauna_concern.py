"""The bird and bat species of concern for Birds & bats (docs/spec/03 "Birds & bats"): the Gipps 2024 updated species
of concern list, as the old app (raw_fauna.py, v6.12) copied it: 46 Probable and 12 Precautionary scientific names,
matched exactly (spaces and case ignored). Brolga (taxon 10177, Antigone rubicunda) is on the Probable list but is
removed here: it has its own section (Brolga & wetlands). The groups are a screening order, not a risk score.

Common names are only for the legend; the records' own common names are shown on their cards.
Sources: environment.vic.gov.au "Appendix-1-Updated-Species-of-Concern-list.pdf" and
"Updated-species-of-concern-list-nov-2024.pdf" (via the old app's snapshot, sha256 fe6f213e…).
"""
import colorsys
import re

PROBABLE = [
    ("Miniopterus orianae bassanii", "Southern Bent-winged Bat"),
    ("Miniopterus orianae oceanensis", "Eastern Bent-winged Bat"),
    ("Nyctophilus corbeni", "Corben's Long-eared Bat"),
    ("Saccolaimus flaviventris", "Yellow-bellied Sheathtail Bat"),
    ("Pteropus poliocephalus", "Grey-headed Flying-fox"),
    ("Gelochelidon nilotica", "Gull-billed Tern"),
    ("Sternula albifrons", "Little Tern"),
    ("Sternula nereis", "Fairy Tern"),
    ("Ardeotis australis", "Australian Bustard"),
    ("Burhinus grallarius", "Bush Stone-curlew"),
    ("Pedionomus torquatus", "Plains-wanderer"),
    ("Anthochaera phrygia", "Regent Honeyeater"),
    ("Apus pacificus", "Fork-tailed Swift"),
    ("Hirundapus caudacutus", "White-throated Needletail"),
    ("Lophochroa leadbeateri", "Major Mitchell's Cockatoo"),
    ("Neophema splendida", "Scarlet-chested Parrot"),
    ("Calyptorhynchus banksii graptogyne", "South-eastern Red-tailed Black-Cockatoo"),
    ("Lathamus discolor", "Swift Parrot"),
    ("Neophema chrysogaster", "Orange-bellied Parrot"),
    ("Neophema elegans", "Elegant Parrot"),
    ("Pandion haliaetus", "Osprey"),
    ("Accipiter novaehollandiae", "Grey Goshawk"),
    ("Falco hypoleucos", "Grey Falcon"),
    ("Falco subniger", "Black Falcon"),
    ("Haliaeetus leucogaster", "White-bellied Sea-Eagle"),
    ("Hieraaetus morphnoides", "Little Eagle"),
    ("Lophoictinia isura", "Square-tailed Kite"),
    ("Ninox connivens", "Barking Owl"),
    ("Tyto novaehollandiae", "Masked Owl"),
    ("Calidris canutus", "Red Knot"),
    ("Calidris tenuirostris", "Great Knot"),
    ("Charadrius mongolus", "Lesser Sand Plover"),
    ("Numenius madagascariensis", "Eastern Curlew"),
    ("Numenius phaeopus", "Whimbrel"),
    ("Rostratula australis", "Australian Painted-snipe"),
    ("Tringa brevipes", "Grey-tailed Tattler"),
    ("Tringa glareola", "Wood Sandpiper"),
    ("Tringa stagnatilis", "Marsh Sandpiper"),
    ("Xenus cinereus", "Terek Sandpiper"),
    ("Ardea intermedia plumifera", "Plumed Egret"),
    ("Egretta garzetta nigripes", "Little Egret"),
    ("Ixobrychus dubius", "Australian Little Bittern"),
    ("Anseranas semipalmata", "Magpie Goose"),
    ("Antigone rubicunda", "Brolga"),
    ("Botaurus poiciloptilus", "Australasian Bittern"),
    ("Plegadis falcinellus", "Glossy Ibis"),
]
PRECAUTIONARY = [
    ("Sterna hirundo", "Common Tern"),
    ("Turnix pyrrhothorax", "Red-chested Button-quail"),
    ("Pezoporus occidentalis", "Night Parrot"),
    ("Polytelis swainsonii", "Superb Parrot"),
    ("Callocephalon fimbriatum", "Gang-gang Cockatoo"),
    ("Calyptorhynchus lathami", "Glossy Black-Cockatoo"),
    ("Tyto tenebricosa", "Sooty Owl"),
    ("Limosa lapponica", "Bar-tailed Godwit"),
    ("Limosa limosa", "Black-tailed Godwit"),
    ("Peltohyas australis", "Inland Dotterel"),
    ("Ardea alba modesta", "Eastern Great Egret"),
    ("Stictonetta naevosa", "Freckled Duck"),
]
BROLGA = "Antigone rubicunda"
GROUP_LABEL = {"probable": "Probable concern", "precautionary": "Precautionary concern"}


def normal(value):
    return " ".join(str(value or "").split()).casefold()


def is_brolga(props):
    return (bool(re.fullmatch(r"10177(?:\.0+)?", str(props.get("taxon_id", "")).strip()))
            or normal(props.get("comm_name")) == "brolga" or normal(props.get("sci_name")) in ("antigone rubicunda", "grus rubicunda"))


def _colour(h, s, l):
    r, g, b = colorsys.hls_to_rgb(h / 360, l, s)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def species():
    """The shown species, Probable first then Precautionary (each in list order), with a legend colour:
    Probable in reds to purples, Precautionary in oranges to yellows (lightness varies so neighbours differ)."""
    out = []
    prob = [p for p in PROBABLE if p[0] != BROLGA]
    for i, (sci, common) in enumerate(prob):
        hue = (300 + (i * 97) % 110) % 360  # spread: 300..50 (magenta, red, red-orange)
        out.append({"sci": sci, "common": common, "group": "probable", "rank": 0, "color": _colour(hue, 0.75, (0.38, 0.5, 0.62)[i % 3])})
    for i, (sci, common) in enumerate(PRECAUTIONARY):
        hue = 28 + (i * 7) % 30  # 28..57 (orange to yellow)
        out.append({"sci": sci, "common": common, "group": "precautionary", "rank": 1, "color": _colour(hue, 0.9, (0.45, 0.55, 0.65)[i % 3])})
    return out


LOOKUP = {normal(s["sci"]): s for s in species()}


def concern_of(props):
    """The species entry for a record (None: not a concern species, or Brolga)."""
    if is_brolga(props):
        return None
    return LOOKUP.get(normal(props.get("sci_name")))


def request_names():
    """Exact names for the download filter (Brolga left out)."""
    return [s["sci"] for s in species()]
