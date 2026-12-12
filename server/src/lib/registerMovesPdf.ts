import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { clean, fr, wrap } from './registerPdf.js';

export const IN_FR: Record<string, string> = { birth: 'Naissance', purchase: 'Achat', registered: 'Ajouté au carnet' };
export const OUT_FR: Record<string, string> = { sale_breeding: 'Vente (élevage)', sale_slaughter: 'Vente (boucherie)', dead: 'Mort', culled: 'Réforme' };
export const CAUSE_FR: Record<string, string> = { disease: 'maladie', accident: 'accident', lambing: 'mise bas', predator: 'prédateur / chien', unknown: 'cause inconnue' };

/** Identification d'un groupe : boucles officielles (« FR 972 0101 à 0110 ») ou numéros de travail. */
export function idsOf(animals: { official_id: string | null; internal_id: string }[]) {
  const ids = animals.map((a) => a.official_id ?? a.internal_id).sort();
  if (ids.length <= 3) return ids.join(', ');
  const last = ids[ids.length - 1], first = ids[0];
  let p = 0; while (p < first.length && first[p] === last[p]) p++;
  const cut = first.lastIndexOf(' ', p) + 1;
  return `${first} à ${last.slice(cut)}`;
}
export function partyOf(m: any) {
  if (m.dir === 'in') return m.kind === 'birth' ? `Né(e) sur l'exploitation${m.dam ? ` · mère ${m.dam}` : ''}` : m.kind === 'purchase' ? (m.party ?? 'vendeur non indiqué') : '-';
  if (m.kind === 'dead') return [m.cause ? CAUSE_FR[m.cause] : null, m.reason].filter(Boolean).join(' · ') || '-';
  return m.party ?? (m.kind.startsWith('sale') ? 'acheteur non indiqué' : m.reason ?? '-');
}

type Doc = { doc: PDFDocument; font: PDFFont; bold: PDFFont };
const W = 595.28, H = 841.89, M = 32, violet = rgb(0.23, 0.04, 0.21), grey = rgb(0.4, 0.38, 0.4), line = rgb(0.85, 0.82, 0.84), band = rgb(0.95, 0.91, 0.94);

async function open(title: string): Promise<Doc> {
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setCreator('Carnet de suivi');
  return { doc, font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
}
function head(d: Doc, title: string, farm: string, ede: string | null, n: number): { page: PDFPage; y: number } {
  const page = d.doc.addPage([W, H]); let y = H - M;
  page.drawText(clean(title), { x: M, y, size: 13, font: d.bold, color: violet });
  y -= 15;
  page.drawText(clean(`${farm}${ede ? ` · N° de cheptel (EDE) ${ede}` : ''} · édité le ${fr(new Date().toISOString())} · page ${n}`), { x: M, y, size: 8.5, font: d.font, color: grey });
  return { page, y: y - 18 };
}
const NOTE = "Document d'aide à la tenue du registre d'élevage. Il ne remplace pas les déclarations officielles (notification des mouvements, recensement) auprès de l'EDE.";

export async function buildMovesPdf(o: { farm: string; ede: string | null; reg: any }): Promise<Uint8Array> {
  const r = o.reg, title = `Registre des entrées et sorties — ${r.year}`;
  const d = await open(title);
  const cols: [string, number][] = [['Date', 56], ['Mouvement', 96], ['Identification', 150], ['Nb', 24], ['Provenance / destination', W - 2 * M - 326]];
  let n = 0, page!: PDFPage, y = 0;
  const header = () => {
    ({ page, y } = head(d, title, o.farm, o.ede, ++n));
    page.drawRectangle({ x: M, y: y - 4, width: W - 2 * M, height: 15, color: band });
    let x = M; for (const [hd, w] of cols) { page.drawText(clean(hd), { x: x + 2, y, size: 8, font: d.bold, color: violet }); x += w; }
    y -= 8;
  };
  header();
  const sum = clean(`Effectif au 01/01/${r.year} : ${r.opening}  +  ${r.entries} entrées  -  ${r.exits} sorties  =  ${r.closing} au ${fr(r.end)}`);
  const moves = [...r.moves].reverse();
  if (!moves.length) { page.drawText('Aucun mouvement sur la période.', { x: M, y: y - 14, size: 10, font: d.font }); y -= 20; }
  for (const m of moves) {
    const cells = [fr(m.date), m.dir === 'in' ? `Entrée · ${IN_FR[m.kind]}` : `Sortie · ${OUT_FR[m.kind]}`, idsOf(m.animals), String(m.n), partyOf(m)];
    const wrapped = cells.map((c, i) => wrap(c, d.font, 8, cols[i][1] - 4));
    const h = Math.max(...wrapped.map((w) => w.length)) * 10 + 5;
    if (y - h < M + 40) header();
    let x = M;
    wrapped.forEach((ls, i) => { ls.forEach((l, k) => page.drawText(l, { x: x + 2, y: y - 10 - k * 10, size: 8, font: d.font })); x += cols[i][1]; });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: line });
  }
  if (y < M + 60) header();
  page.drawText(sum, { x: M, y: y - 18, size: 9.5, font: d.bold });
  wrap(NOTE, d.font, 8, W - 2 * M).forEach((l, k) => page.drawText(l, { x: M, y: y - 34 - k * 10, size: 8, font: d.font, color: grey }));
  page.drawText('Signature :', { x: W - M - 150, y: M, size: 9, font: d.font, color: grey });
  return d.doc.save();
}

export async function buildInventoryPdf(o: { farm: string; ede: string | null; inv: any }): Promise<Uint8Array> {
  const i = o.inv, title = `Inventaire du cheptel au ${fr(i.date)}`;
  const d = await open(title);
  let { page, y } = head(d, title, o.farm, o.ede, 1);
  const rows: [string, number, boolean][] = [
    ['Ovins', i.ovine.total, true], ['Brebis', i.ovine.ewes, false], ['Agnelles (6 à 12 mois, sans mise bas)', i.ovine.ewe_lambs, false], ['Béliers', i.ovine.rams, false], ['Agneaux (moins de 6 mois)', i.ovine.lambs, false],
    ['Caprins', i.caprine.total, true], ['Chèvres', i.caprine.does, false], ['Boucs', i.caprine.bucks, false], ['Chevreaux (moins de 6 mois)', i.caprine.kids, false],
    ['Total', i.total, true],
  ];
  for (const [label, v, b] of rows) {
    if (b) page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 17, color: band });
    page.drawText(clean(label), { x: M + (b ? 4 : 16), y, size: 10.5, font: b ? d.bold : d.font, color: b ? violet : rgb(0.1, 0.1, 0.1) });
    const s = String(v); page.drawText(s, { x: W - M - 6 - d.bold.widthOfTextAtSize(s, 11), y, size: 11, font: d.bold });
    y -= 22;
  }
  if (i.unknown_age) { page.drawText(clean(`${i.unknown_age} animal(aux) sans date de naissance : comptés comme adultes.`), { x: M, y: y - 4, size: 8.5, font: d.font, color: grey }); y -= 16; }
  wrap(NOTE, d.font, 8, W - 2 * M).forEach((l, k) => page.drawText(l, { x: M, y: y - 12 - k * 10, size: 8, font: d.font, color: grey }));
  page.drawText('Signature :', { x: W - M - 150, y: M, size: 9, font: d.font, color: grey });
  return d.doc.save();
}
