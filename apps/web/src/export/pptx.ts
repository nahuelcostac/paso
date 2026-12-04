import { zipSync, type Zippable } from 'fflate';

/** One slide: a PNG that fills it, and the speaker notes. */
export type PptxSlide = { png: Uint8Array; notes: string };

/** PowerPoint's 16:10 on-screen size, 10 × 6.25 inches, in EMU (914,400 per inch). */
export const PPTX_SLIDE = { cx: 9_144_000, cy: 5_715_000 };
/** Portrait notes pages, as PowerPoint makes them. */
const NOTES = { cx: 6_858_000, cy: 9_144_000 };

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument';

/** Text for XML, without the control characters XML 1.0 cannot hold. */
export function xmlText(text: string) {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const relationships = (items: Array<{ id: string; type: string; target: string }>) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(({ id, type, target }) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;

const emptyTree = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const clrMap = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const textLevel = (level: number, size: number) => `<a:lvl${level}pPr marL="${(level - 1) * 457200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${level}pPr>`;
const textLevels = (size: number) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => textLevel(level, size)).join('');
const placeholderBox = (x: number, y: number, cx: number, cy: number) => `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`;

// Office's default theme, reduced to what the format requires. Nothing on the slides uses it: they are pictures.
const theme = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements>`
  + '<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>'
  + '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
  + '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="80000"/></a:schemeClr></a:solidFill></a:fillStyleLst>'
  + '<a:lnStyleLst><a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln></a:lnStyleLst>'
  + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
  + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/></a:schemeClr></a:solidFill><a:solidFill><a:schemeClr val="phClr"><a:shade val="90000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme>'
  + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

const slideMaster = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${emptyTree}</p:spTree></p:cSld>${clrMap}`
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
  + `<p:txStyles><p:titleStyle>${textLevel(1, 4400)}</p:titleStyle><p:bodyStyle>${textLevels(2800)}</p:bodyStyle><p:otherStyle>${textLevels(1800)}</p:otherStyle></p:txStyles></p:sldMaster>`;

const slideLayout = `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${emptyTree}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

// The notes page: the slide's picture on top, the notes under it.
const notesImage = { x: 685_800, y: 1_143_000, cx: 5_486_400, cy: 3_429_000 };
const notesBody = { x: 685_800, y: 4_800_600, cx: 5_486_400, cy: 3_600_450 };
const notesMaster = `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${emptyTree}`
  + `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>${placeholderBox(notesImage.x, notesImage.y, notesImage.cx, notesImage.cy).replace('</p:spPr>', '<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr>')}</p:sp>`
  + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>${placeholderBox(notesBody.x, notesBody.y, notesBody.cx, notesBody.cy)}<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
  + `</p:spTree></p:cSld>${clrMap}<p:notesStyle>${textLevels(1200)}</p:notesStyle></p:notesMaster>`;

/** The notes as paragraphs, one per line. An empty line stays an empty paragraph. */
const notesParagraphs = (notes: string) => notes.split(/\r\n|\r|\n/).map((line) => line
  ? `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlText(line)}</a:t></a:r></a:p>`
  : '<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>').join('');

const notesSlide = (notes: string) => `${XML}<p:notes ${NS}><p:cSld><p:spTree>${emptyTree}`
  + '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
  + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notesParagraphs(notes)}</p:txBody></p:sp>`
  + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>';

const slide = (number: number) => `${XML}<p:sld ${NS}><p:cSld><p:spTree>${emptyTree}`
  + `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Step ${number}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
  + `<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>${placeholderBox(0, 0, PPTX_SLIDE.cx, PPTX_SLIDE.cy)}</p:pic>`
  + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';

const w3cdtf = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;

/**
 * A PowerPoint presentation with one 16:10 slide per picture, each filling its slide, and each slide's notes. Made
 * by hand, part by part, with only what PowerPoint, Keynote and LibreOffice need: a master, a blank layout, a theme
 * and a notes master. Pictures are stored as they are (PNG is already compressed); the XML is deflated.
 */
export function buildPptx({ title, slides, created = new Date() }: { title: string; slides: PptxSlide[]; created?: Date }): Uint8Array {
  if (slides.length === 0) throw new RangeError('A presentation needs at least one slide.');
  const encoder = new TextEncoder();
  // In this realm's Uint8Array, which the zip writer tells apart from a folder.
  const text = (value: string) => { const bytes = encoder.encode(value); return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength); };
  const numbers = slides.map((_, index) => index + 1);
  const files: Zippable = {
    '[Content_Types].xml': text(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
      + `<Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentationml.presentation.main+xml"/>`
      + `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.presentationml.slideMaster+xml"/>`
      + `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.presentationml.slideLayout+xml"/>`
      + `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CT}.presentationml.notesMaster+xml"/>`
      + `<Override PartName="/ppt/theme/theme1.xml" ContentType="${CT}.theme+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="${CT}.theme+xml"/>`
      + `<Override PartName="/ppt/presProps.xml" ContentType="${CT}.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="${CT}.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="${CT}.presentationml.tableStyles+xml"/>`
      + numbers.map((n) => `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="${CT}.presentationml.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="${CT}.presentationml.notesSlide+xml"/>`).join('')
      + `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="${CT}.extended-properties+xml"/></Types>`),
    '_rels/.rels': text(relationships([
      { id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' },
      { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
      { id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml' },
    ])),
    'docProps/core.xml': text(`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${xmlText(title)}</dc:title><dc:creator>Paso</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${w3cdtf(created)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${w3cdtf(created)}</dcterms:modified></cp:coreProperties>`),
    'docProps/app.xml': text(`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Paso</Application><PresentationFormat>On-screen Show (16:10)</PresentationFormat><Slides>${slides.length}</Slides><Notes>${slides.length}</Notes></Properties>`),
    'ppt/presentation.xml': text(`${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>`
      + '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>'
      + `<p:sldIdLst>${numbers.map((n) => `<p:sldId id="${255 + n}" r:id="rId${6 + n}"/>`).join('')}</p:sldIdLst>`
      + `<p:sldSz cx="${PPTX_SLIDE.cx}" cy="${PPTX_SLIDE.cy}" type="screen16x10"/><p:notesSz cx="${NOTES.cx}" cy="${NOTES.cy}"/>`
      + `<p:defaultTextStyle>${textLevels(1800)}</p:defaultTextStyle></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': text(relationships([
      { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
      { id: 'rId2', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' },
      { id: 'rId3', type: 'theme', target: 'theme/theme1.xml' },
      { id: 'rId4', type: 'presProps', target: 'presProps.xml' },
      { id: 'rId5', type: 'viewProps', target: 'viewProps.xml' },
      { id: 'rId6', type: 'tableStyles', target: 'tableStyles.xml' },
      ...numbers.map((n) => ({ id: `rId${6 + n}`, type: 'slide', target: `slides/slide${n}.xml` })),
    ])),
    'ppt/presProps.xml': text(`${XML}<p:presentationPr ${NS}/>`),
    'ppt/viewProps.xml': text(`${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="80000"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`),
    'ppt/tableStyles.xml': text(`${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`),
    'ppt/theme/theme1.xml': text(theme),
    'ppt/theme/theme2.xml': text(theme),
    'ppt/slideMasters/slideMaster1.xml': text(slideMaster),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': text(relationships([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' },
    ])),
    'ppt/slideLayouts/slideLayout1.xml': text(slideLayout),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': text(relationships([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }])),
    'ppt/notesMasters/notesMaster1.xml': text(notesMaster),
    'ppt/notesMasters/_rels/notesMaster1.xml.rels': text(relationships([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }])),
  };
  slides.forEach(({ png, notes }, index) => {
    const n = index + 1;
    files[`ppt/slides/slide${n}.xml`] = text(slide(n));
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = text(relationships([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'image', target: `../media/step${n}.png` },
      { id: 'rId3', type: 'notesSlide', target: `../notesSlides/notesSlide${n}.xml` },
    ]));
    files[`ppt/notesSlides/notesSlide${n}.xml`] = text(notesSlide(notes));
    files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = text(relationships([
      { id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' },
      { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` },
    ]));
    files[`ppt/media/step${n}.png`] = [png, { level: 0 }];
  });
  // [Content_Types].xml first, as Office writes it; some readers expect it there.
  return zipSync(files, { level: 6, mtime: created });
}
