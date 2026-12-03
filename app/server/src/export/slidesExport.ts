// Slides as files (owner, 21 Nov 2026: "a report with images … or it can go into a PowerPoint"):
//  - a PowerPoint deck (.pptx, Office Open XML written by hand, zipped with ./zip.ts): 16:9; a title slide (AOI,
//    variation, date, who, "Preliminary prospecting information only"); then one slide per picture with its title,
//    the picture as large as fits, and the caption as a small line AND as the speaker notes. All text is real text.
//  - a zip of the pictures, numbered and named from the titles, plus slides.txt with the titles and captions.
// Pure: no files are read here. Preliminary prospecting information only.
import { zip } from './zip.ts';

export interface ExportSlide {
  title: string;
  caption: string;
  /** data:image/jpeg;base64,… or data:image/png;base64,… (null: no picture was captured). */
  image: string | null;
}
export interface DeckMeta {
  aoiName: string;
  variationName: string;
  date: string;
  who: string;
  deckTitle: string;
}

export interface Picture {
  ext: 'jpeg' | 'png';
  data: Buffer;
  width: number;
  height: number;
}

/** The picture in a data URL, with its pixel size (JPEG SOF or PNG IHDR), or null. */
export function pictureOf(dataUrl: string | null | undefined): Picture | null {
  const m = /^data:image\/(jpeg|jpg|png);base64,(.+)$/s.exec(dataUrl ?? '');
  if (!m) return null;
  const data = Buffer.from(m[2]!, 'base64');
  const ext = m[1] === 'png' ? 'png' : 'jpeg';
  if (ext === 'png') {
    if (data.length < 24 || data.readUInt32BE(12) !== 0x49484452) return null;
    return { ext, data, width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  let i = 2;
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  while (i + 9 < data.length) {
    if (data[i] !== 0xff) return null;
    const marker = data[i + 1]!;
    const len = data.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { ext, data, height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

const x = (s: string): string =>
  s
    // Characters XML 1.0 does not allow.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const W = 12192000;
const H = 6858000;
const EMU_PT = 12700;

/** Paragraphs of real text (one per line). */
function paras(text: string, sizePt: number, opts: { bold?: boolean; color?: string; align?: 'l' | 'ctr' } = {}): string {
  const lines = text.split(/\r?\n/);
  return lines
    .map(
      (line) =>
        `<a:p>${opts.align ? `<a:pPr algn="${opts.align}"/>` : ''}<a:r><a:rPr lang="en-AU" sz="${Math.round(sizePt * 100)}"${opts.bold ? ' b="1"' : ''} dirty="0">${opts.color ? `<a:solidFill><a:srgbClr val="${opts.color}"/></a:solidFill>` : ''}</a:rPr><a:t>${x(line)}</a:t></a:r></a:p>`,
    )
    .join('');
}

function textBox(id: number, name: string, xE: number, yE: number, wE: number, hE: number, body: string, anchor: 't' | 'ctr' | 'b' = 't'): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${x(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${xE}" y="${yE}"/><a:ext cx="${wE}" cy="${hE}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

const slideXml = (shapes: string): string =>
  `${XML}<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

function notesXml(text: string): string {
  return `${XML}<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras(text || ' ', 12)}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

const rels = (items: { id: string; type: string; target: string }[]): string =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith('http') ? r.type : `${REL}/${r.type}`}" Target="${x(r.target)}"/>`).join('')}</Relationships>`;

const THEME = (name: string): string =>
  `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2328"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="0072B2"/></a:accent1><a:accent2><a:srgbClr val="E69F00"/></a:accent2><a:accent3><a:srgbClr val="009E73"/></a:accent3><a:accent4><a:srgbClr val="D55E00"/></a:accent4><a:accent5><a:srgbClr val="CC79A7"/></a:accent5><a:accent6><a:srgbClr val="56B4E9"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Segoe UI Semibold"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

const EMPTY_TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

/** The .pptx file. */
export function buildPptx(meta: DeckMeta, slides: readonly ExportSlide[], when = new Date()): Buffer {
  const files: { name: string; data: Buffer }[] = [];
  const add = (name: string, text: string): void => {
    files.push({ name, data: Buffer.from(text, 'utf8') });
  };
  const n = slides.length + 1;
  const pics = slides.map((s) => pictureOf(s.image));

  // Package parts.
  add(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${Array.from({ length: n }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
  );
  add(
    '_rels/.rels',
    rels([
      { id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' },
      { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
      { id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml' },
    ]),
  );
  const iso = when.toISOString().replace(/\.\d+Z$/, 'Z');
  add(
    'docProps/core.xml',
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(meta.deckTitle)}</dc:title><dc:creator>${x(meta.who)}</dc:creator><dc:description>Preliminary prospecting information only</dc:description><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`,
  );
  add(
    'docProps/app.xml',
    `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Web GIS prospecting</Application><Slides>${n}</Slides><Notes>${n}</Notes><PresentationFormat>Widescreen</PresentationFormat></Properties>`,
  );

  // Presentation.
  add(
    'ppt/presentation.xml',
    `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${Array.from({ length: n }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-AU"/></a:defPPr></p:defaultTextStyle></p:presentation>`,
  );
  add(
    'ppt/_rels/presentation.xml.rels',
    rels([
      { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
      { id: 'rId2', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' },
      { id: 'rId3', type: 'theme', target: 'theme/theme1.xml' },
      ...Array.from({ length: n }, (_, i) => ({ id: `rId${10 + i}`, type: 'slide', target: `slides/slide${i + 1}.xml` })),
    ]),
  );
  add('ppt/theme/theme1.xml', THEME('Web GIS'));
  add('ppt/theme/theme2.xml', THEME('Web GIS notes'));
  add(
    'ppt/slideMasters/slideMaster1.xml',
    `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${EMPTY_TREE}</p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
  );
  add(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' },
    ]),
  );
  add('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${EMPTY_TREE}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]));
  add(
    'ppt/notesMasters/notesMaster1.xml',
    `${XML}<p:notesMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="381000" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-AU"/></a:p></p:txBody></p:sp></p:spTree></p:cSld>${CLR_MAP}<p:notesStyle><a:lvl1pPr><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`,
  );
  add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]));

  const notesFor = (i: number, text: string): void => {
    add(`ppt/notesSlides/notesSlide${i}.xml`, notesXml(text));
    add(
      `ppt/notesSlides/_rels/notesSlide${i}.xml.rels`,
      rels([
        { id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: 'slide', target: `../slides/slide${i}.xml` },
      ]),
    );
  };
  const slideRels = (i: number, image: string | null): void =>
    add(
      `ppt/slides/_rels/slide${i}.xml.rels`,
      rels([
        { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
        { id: 'rId2', type: 'notesSlide', target: `../notesSlides/notesSlide${i}.xml` },
        ...(image ? [{ id: 'rId3', type: 'image', target: `../media/${image}` }] : []),
      ]),
    );

  // 1: the title slide.
  const M = 685800;
  add(
    'ppt/slides/slide1.xml',
    slideXml(
      textBox(2, 'Title', M, 1600200, W - 2 * M, 1371600, paras(meta.deckTitle || meta.aoiName, 40, { bold: true, color: '1F2328' }), 'b') +
        textBox(3, 'Details', M, 3108960, W - 2 * M, 1645920, paras([`${meta.aoiName}${meta.variationName && meta.variationName !== meta.aoiName ? ` · ${meta.variationName}` : ''}`, meta.date, meta.who].filter(Boolean).join('\n'), 20, { color: '4A525C' })) +
        textBox(4, 'Preliminary', M, H - 1005840, W - 2 * M, 457200, paras('Preliminary prospecting information only', 14, { color: '8A2D2D' })),
    ),
  );
  slideRels(1, null);
  notesFor(1, `${meta.aoiName}. Preliminary prospecting information only.`);

  // One slide per picture.
  slides.forEach((s, k) => {
    const i = k + 2;
    const pic = pics[k];
    const media = pic ? `image${i}.${pic.ext}` : null;
    if (pic && media) files.push({ name: `ppt/media/${media}`, data: pic.data });
    const top = 228600;
    const titleH = 640080;
    const capH = s.caption ? 640080 : 274320;
    const areaY = top + titleH + 91440;
    const areaH = H - areaY - capH - 182880;
    const areaW = W - 2 * 457200;
    let shapes = textBox(2, 'Title', 457200, top, areaW, titleH, paras(s.title || `Slide ${k + 1}`, 24, { bold: true, color: '1F2328' }), 'ctr');
    if (pic) {
      const scale = Math.min(areaW / pic.width, areaH / pic.height);
      const cx = Math.round(pic.width * scale);
      const cy = Math.round(pic.height * scale);
      const ox = Math.round((W - cx) / 2);
      const oy = Math.round(areaY + (areaH - cy) / 2);
      shapes += `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Map ${k + 1}" descr="${x(s.title)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${ox}" y="${oy}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    } else {
      shapes += textBox(3, 'No picture', 457200, areaY, areaW, areaH, paras('No picture was captured for this slide.', 18, { color: '8A8F98', align: 'ctr' }), 'ctr');
    }
    const capText = s.caption ? `${s.caption}` : 'Preliminary prospecting information only';
    shapes += textBox(4, 'Caption', 457200, H - capH - 137160, areaW, capH, paras(capText, s.caption ? 12 : 10, { color: '4A525C' }));
    add(`ppt/slides/slide${i}.xml`, slideXml(shapes));
    slideRels(i, media);
    notesFor(i, s.caption ? `${s.caption}\nPreliminary prospecting information only.` : 'Preliminary prospecting information only.');
  });
  void EMU_PT;
  return zip(files, when);
}

/** File name from a title: letters, digits, spaces and a few marks; never empty. */
export const safeName = (s: string, fallback: string): string =>
  s
    .replace(/[‒-―·]/g, '-')
    .replace(/[‘’“”]/g, "'")
    // ASCII only: some unzip tools ignore the UTF-8 name flag and garble anything else.
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || fallback;

/** A zip of the pictures ("01 Title.jpg" …) and slides.txt listing titles and captions. */
export function buildPicturesZip(meta: DeckMeta, slides: readonly ExportSlide[], when = new Date()): Buffer {
  const files: { name: string; data: Buffer }[] = [];
  const lines = [`${meta.deckTitle || meta.aoiName}`, `${meta.aoiName}${meta.variationName && meta.variationName !== meta.aoiName ? ` · ${meta.variationName}` : ''} · ${meta.date} · ${meta.who}`, 'Preliminary prospecting information only.', ''];
  slides.forEach((s, k) => {
    const pic = pictureOf(s.image);
    const num = String(k + 1).padStart(2, '0');
    const name = pic ? `${num} ${safeName(s.title, `Slide ${k + 1}`)}.${pic.ext === 'png' ? 'png' : 'jpg'}` : null;
    if (pic && name) files.push({ name, data: pic.data });
    lines.push(`${num}. ${s.title || `Slide ${k + 1}`}${name ? ` (${name}, ${pic!.width} x ${pic!.height} px)` : ' (no picture)'}`);
    if (s.caption) lines.push(...s.caption.split(/\r?\n/).map((l) => `    ${l}`));
    lines.push('');
  });
  files.push({ name: 'slides.txt', data: Buffer.from(`﻿${lines.join('\r\n')}`, 'utf8') });
  return zip(files, when);
}
