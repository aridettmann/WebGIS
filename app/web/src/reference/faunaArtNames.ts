// Line drawings of the birds and bats of concern, shown beside each species in the Birds & bats section. Antigravity
// (Gemini) drew them for the owner on 23 Nov 2026 (code/bird-icons/gemini, original single-colour art, 32 x 32 viewBox,
// fill="currentColor"). Matched by scientific name (the records' `species`), else by common name.

/** Scientific name -> drawing file name in ./fauna-art (without .svg). */
export const FAUNA_ART: Readonly<Record<string, string>> = {
  'Botaurus poiciloptilus': 'australasian-bittern',
  'Ardeotis australis': 'australian-bustard',
  'Ixobrychus dubius': 'australian-little-bittern',
  'Rostratula australis': 'australian-painted-snipe',
  'Limosa lapponica': 'bar-tailed-godwit',
  'Ninox connivens': 'barking-owl',
  'Falco subniger': 'black-falcon',
  'Limosa limosa': 'black-tailed-godwit',
  'Antigone rubicunda': 'brolga',
  'Burhinus grallarius': 'bush-stone-curlew',
  'Sterna hirundo': 'common-tern',
  'Nyctophilus corbeni': 'corbens-long-eared-bat',
  'Miniopterus orianae oceanensis': 'eastern-bent-winged-bat',
  'Numenius madagascariensis': 'eastern-curlew',
  'Ardea alba modesta': 'eastern-great-egret',
  'Neophema elegans': 'elegant-parrot',
  'Sternula nereis': 'fairy-tern',
  'Apus pacificus': 'fork-tailed-swift',
  'Stictonetta naevosa': 'freckled-duck',
  'Callocephalon fimbriatum': 'gang-gang-cockatoo',
  'Calyptorhynchus lathami': 'glossy-black-cockatoo',
  'Plegadis falcinellus': 'glossy-ibis',
  'Calidris tenuirostris': 'great-knot',
  'Falco hypoleucos': 'grey-falcon',
  'Accipiter novaehollandiae': 'grey-goshawk',
  'Pteropus poliocephalus': 'grey-headed-flying-fox',
  'Tringa brevipes': 'grey-tailed-tattler',
  'Gelochelidon nilotica': 'gull-billed-tern',
  'Peltohyas australis': 'inland-dotterel',
  'Charadrius mongolus': 'lesser-sand-plover',
  'Hieraaetus morphnoides': 'little-eagle',
  'Egretta garzetta nigripes': 'little-egret',
  'Sternula albifrons': 'little-tern',
  'Anseranas semipalmata': 'magpie-goose',
  'Lophochroa leadbeateri': 'major-mitchells-cockatoo',
  'Tringa stagnatilis': 'marsh-sandpiper',
  'Tyto novaehollandiae': 'masked-owl',
  'Pezoporus occidentalis': 'night-parrot',
  'Neophema chrysogaster': 'orange-bellied-parrot',
  'Pandion haliaetus': 'osprey',
  'Pedionomus torquatus': 'plains-wanderer',
  'Ardea intermedia plumifera': 'plumed-egret',
  'Calidris canutus': 'red-knot',
  'Turnix pyrrhothorax': 'red-chested-button-quail',
  'Anthochaera phrygia': 'regent-honeyeater',
  'Neophema splendida': 'scarlet-chested-parrot',
  'Tyto tenebricosa': 'sooty-owl',
  'Calyptorhynchus banksii graptogyne': 'south-eastern-red-tailed-black-cockatoo',
  'Miniopterus orianae bassanii': 'southern-bent-winged-bat',
  'Lophoictinia isura': 'square-tailed-kite',
  'Polytelis swainsonii': 'superb-parrot',
  'Lathamus discolor': 'swift-parrot',
  'Xenus cinereus': 'terek-sandpiper',
  'Numenius phaeopus': 'whimbrel',
  'Haliaeetus leucogaster': 'white-bellied-sea-eagle',
  'Hirundapus caudacutus': 'white-throated-needletail',
  'Tringa glareola': 'wood-sandpiper',
  'Saccolaimus flaviventris': 'yellow-bellied-sheathtail-bat',
};

const SLUGS = new Set(Object.values(FAUNA_ART));
const BY_SCI = new Map(Object.entries(FAUNA_ART).map(([sci, slug]) => [squash(sci), slug]));

function squash(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** "Major Mitchell's Cockatoo" -> "major-mitchells-cockatoo". */
export function artSlug(common: string): string {
  return common
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The drawing for a species (scientific name first, then common name), or null when it has none. */
export function faunaArtSlug(sci: string, common?: string): string | null {
  const bySci = BY_SCI.get(squash(sci));
  if (bySci) return bySci;
  const byName = common ? artSlug(common) : '';
  return byName && SLUGS.has(byName) ? byName : null;
}
