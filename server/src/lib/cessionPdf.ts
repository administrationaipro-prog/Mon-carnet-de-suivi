import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { clean, fr, wrap } from './registerPdf.js';
import { daysBetween, round } from './indicators.js';

/**
 * Fiche de cession remise à l'acheteur : une page par animal, reprise du carnet.
 * Descriptive : ce qui est noté par l'éleveur, sans avis ni diagnostic.
 * Prix et notes de l'éleveur ne figurent que s'ils sont demandés.
 */
export const CESSION_SECTIONS = ['identity', 'origin', 'growth', 'repro', 'health', 'price', 'notes'] as const;
export type CessionSection = (typeof CESSION_SECTIONS)[number];

export type CessionAnimal = {
  a: any; breed: string | null; photo: { mime: string; data: Buffer } | null;
  sire: string | null; dam: string | null; grand: { ss: string | null; sd: string | null; ds: string | null; dd: string | null };
  weights: { date: string; kg: number }[];
  repro: { lambings: number; born_alive: number; born_dead: number; weaned: number; last_mating: string | null; matings: number; offspring: number };
  health: { date: string; kind: string | null; product: string | null; molecule: string | null; treatment: string | null; until: string | null }[];
};

const W = 595.28, H = 841.89, M = 40, violet = rgb(0.23, 0.04, 0.21), plum = rgb(0.35, 0.1, 0.31), grey = rgb(0.42, 0.4, 0.42),
  line = rgb(0.88, 0.84, 0.87), band = rgb(0.95, 0.92, 0.94), mango = rgb(0.99, 0.91, 0.84), mangoInk = rgb(0.48, 0.24, 0.04);

const KIND_FR: Record<string, string> = {
  dewormer: 'Vermifuge', anticoccidial: 'Anticoccidien', antibiotic: 'Antibiotique', anti_inflammatory: 'Anti-inflammatoire',
  vaccine: 'Vaccin', supplement: 'Complément', external_parasites: 'Antiparasitaire externe', other: 'Soin',
};
const OBJ_FR: Record<string, string> = { breeding: 'Reproduction', fattening: 'Engraissement', reproduction: 'Reproduction', meat: 'Viande', dairy: 'Lait', mixed: 'Mixte' };
const SALE_FR: Record<string, string> = { sale_breeding: 'vente pour l’élevage', sale_slaughter: 'vente pour la boucherie' };

/** « 2 ans 9 mois », « 5 mois », « 12 j ». */
export function ageFr(birth: string | null, at: string): string | null {
  if (!birth) return null;
  const d = daysBetween(birth, at);
  if (d < 0) return null;
  if (d === 0) return 'naissance';
  if (d < 61) return `${d} j`;
  const b = new Date(birth + 'T00:00:00Z'), t = new Date(at + 'T00:00:00Z');
  let m = (t.getUTCFullYear() - b.getUTCFullYear()) * 12 + t.getUTCMonth() - b.getUTCMonth();
  if (t.getUTCDate() < b.getUTCDate()) m--;
  const y = Math.floor(m / 12), r = m % 12;
  return y ? `${y} an${y > 1 ? 's' : ''}${r ? ` ${r} mois` : ''}` : `${r} mois`;
}

type Ctx = { doc: PDFDocument; font: PDFFont; bold: PDFFont; page: PDFPage; y: number; title: string };

function text(c: Ctx, s: string, x: number, size = 9.5, f?: PDFFont, color = rgb(0.13, 0.13, 0.13)) {
  c.page.drawText(clean(s), { x, y: c.y, size, font: f ?? c.font, color });
}
function newPage(c: Ctx, cont = false) {
  c.page = c.doc.addPage([W, H]); c.y = H - M;
  if (cont) { text(c, `${c.title} (suite)`, M, 10, c.bold, violet); c.y -= 18; }
}
function need(c: Ctx, h: number) { if (c.y - h < M + 30) newPage(c, true); }
function section(c: Ctx, title: string) {
  need(c, 40);
  c.y -= 8; text(c, title, M, 11, c.bold, plum);
  c.page.drawLine({ start: { x: M, y: c.y - 4 }, end: { x: W - M, y: c.y - 4 }, thickness: 0.7, color: line });
  c.y -= 18;
}
function para(c: Ctx, s: string, size = 9.5, f?: PDFFont) {
  for (const l of wrap(clean(s), f ?? c.font, size, W - 2 * M)) { need(c, 13); text(c, l, M, size, f); c.y -= 13; }
}
function table(c: Ctx, cols: [string, number][], rows: string[][]) {
  const head = () => {
    c.page.drawRectangle({ x: M, y: c.y - 4, width: W - 2 * M, height: 15, color: band });
    let x = M; for (const [h, w] of cols) { text(c, h, x + 4, 8.5, c.bold, violet); x += w; }
    c.y -= 15;
  };
  need(c, 32); head();
  for (const r of rows) {
    const cells = r.map((v, i) => wrap(clean(v), c.font, 9, cols[i][1] - 8));
    const h = Math.max(...cells.map((x) => x.length)) * 11.5 + 4;
    if (c.y - h < M + 30) { newPage(c, true); head(); }
    let x = M;
    cells.forEach((ls, i) => { ls.forEach((l, j) => c.page.drawText(l, { x: x + 4, y: c.y - j * 11.5, size: 9, font: c.font })); x += cols[i][1]; });
    c.y -= h;
    c.page.drawLine({ start: { x: M, y: c.y + 7 }, end: { x: W - M, y: c.y + 7 }, thickness: 0.4, color: line });
  }
  c.y -= 4;
}
function box(c: Ctx, s: string) {
  need(c, 24);
  c.page.drawRectangle({ x: M, y: c.y - 6, width: W - 2 * M, height: 18, color: mango });
  text(c, s, M + 6, 9.5, c.bold, mangoInk); c.y -= 24;
}

export async function buildCessionPdf(o: {
  farm: { name: string; locality: string | null; ede_number: string | null };
  animals: CessionAnimal[]; sections: Set<CessionSection>; buyer: string | null; message: string | null; today: string;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(o.animals.length === 1 ? `Fiche de cession — ${o.animals[0].a.name ?? o.animals[0].a.official_id ?? o.animals[0].a.internal_id}` : 'Fiches de cession');
  doc.setCreator('Carnet de suivi');
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const S = o.sections;
  for (const x of o.animals) {
    const a = x.a, label = a.name ?? a.official_id ?? a.internal_id;
    const c: Ctx = { doc, font, bold, page: null as any, y: 0, title: `Fiche de cession — ${label}` };
    newPage(c);
    // en-tête : titre, date, vendeur
    text(c, c.title, M, 16, bold, violet);
    const farmLines = [`Vendeur : ${o.farm.name}`, o.farm.ede_number ? `N° EDE ${o.farm.ede_number}` : null, o.farm.locality].filter(Boolean) as string[];
    farmLines.forEach((l, i) => { const w = (i ? font : bold).widthOfTextAtSize(clean(l), 8.8); c.page.drawText(clean(l), { x: W - M - w, y: c.y - i * 11, size: 8.8, font: i ? font : bold, color: grey }); });
    c.y -= 15; text(c, `Document établi le ${fr(o.today)} à partir du carnet de suivi de l’élevage`, M, 8.8, font, grey);
    c.y = Math.min(c.y, H - M - farmLines.length * 11) - 10;
    c.page.drawLine({ start: { x: M, y: c.y }, end: { x: W - M, y: c.y }, thickness: 1.6, color: plum });
    c.y -= 18;
    if (S.has('identity')) {
      let img: PDFImage | null = null;
      if (x.photo) {
        try { img = /png/i.test(x.photo.mime) ? await doc.embedPng(x.photo.data) : await doc.embedJpg(x.photo.data); } catch { img = null; }
      }
      const top = c.y + 10, px = img ? 100 : 0;
      if (img) { const s = Math.min(92 / img.width, 92 / img.height); c.page.drawImage(img, { x: M, y: top - img.height * s, width: img.width * s, height: img.height * s }); }
      const sex = a.sex === 'M' ? (a.species === 'caprine' ? 'Mâle (bouc)' : 'Mâle (bélier)') : (a.species === 'caprine' ? 'Femelle (chèvre)' : 'Femelle (brebis)');
      const born = a.birth_date ? `${fr(a.birth_date)}${a.birth_date_approx ? ' (environ)' : ''}${ageFr(a.birth_date, o.today) ? ` — ${ageFr(a.birth_date, o.today)}` : ''}` : 'non indiquée';
      const pairs: [string, string][] = [
        ['Boucle officielle', a.official_id ?? 'non bouclé'], ['N° de travail', a.internal_id],
        ['Espèce', a.species === 'caprine' ? 'Caprin' : 'Ovin'], ['Sexe', sex],
        ['Race', x.breed ?? a.breed_declared ?? 'non indiquée'], ['Naissance', born],
      ];
      if (a.name) pairs.splice(2, 0, ['Nom', a.name], ['', '']);
      if (a.objective) pairs.push(['Objectif', OBJ_FR[a.objective] ?? a.objective]);
      const colW = (W - 2 * M - px) / 2;
      for (let i = 0; i < pairs.length; i += 2) {
        for (let k = 0; k < 2; k++) {
          const p = pairs[i + k]; if (!p || !p[0]) continue;
          const x0 = M + px + k * colW;
          text(c, p[0], x0, 8.5, font, grey);
          const ls = wrap(clean(p[1]), bold, 9.5, colW - 78);
          ls.forEach((l, j) => c.page.drawText(l, { x: x0 + 76, y: c.y - j * 11, size: 9.5, font: bold }));
        }
        c.y -= 15;
      }
      c.y = Math.min(c.y, top - 100);
    }
    if (S.has('origin')) {
      section(c, 'Origine et ascendance');
      const origin = a.origin === 'bought' || a.entry_from || a.entry_date
        ? `Acheté${a.entry_date ? ` le ${fr(a.entry_date)}` : ''}${a.entry_from ? ` — ${a.entry_from}` : ''}`
        : a.origin === 'born' || a.dam_id ? 'Né sur l’exploitation' : 'Origine non indiquée';
      para(c, origin);
      const lines: [string, string | null][] = [['Père', x.sire], ['Mère', x.dam], ['Grand-père paternel', x.grand.ss], ['Grand-mère paternelle', x.grand.sd], ['Grand-père maternel', x.grand.ds], ['Grand-mère maternelle', x.grand.dd]];
      const known = lines.filter(([, v]) => v);
      if (!known.length) para(c, 'Parents non renseignés.', 9, font);
      else table(c, [['Lien', 150], ['Animal', W - 2 * M - 150]], known.map(([k, v]) => [k, v!]));
    }
    if (S.has('growth')) {
      section(c, 'Croissance');
      if (!x.weights.length) para(c, 'Aucune pesée enregistrée.');
      else {
        const rows = x.weights.map((w, i) => {
          const p = x.weights[i - 1]; const dd = p ? daysBetween(p.date, w.date) : 0;
          return [fr(w.date), ageFr(a.birth_date, w.date) ?? '-', `${String(round(w.kg, 1)).replace('.', ',')} kg`, p && dd > 0 ? `${Math.round(((w.kg - p.kg) / dd) * 1000)} g/j` : '-'];
        });
        table(c, [['Date', 90], ['Âge', 110], ['Poids', 90], ['Croissance depuis la pesée précédente', W - 2 * M - 290]], rows);
      }
    }
    if (S.has('repro')) {
      section(c, 'Reproduction');
      const r = x.repro;
      if (a.sex === 'F') {
        para(c, r.lambings ? `${r.lambings} mise(s) bas enregistrée(s) : ${r.born_alive} petit(s) né(s) vivant(s)${r.born_dead ? `, ${r.born_dead} mort-né(s)` : ''}${r.weaned ? `, ${r.weaned} sevré(s)` : ''}.` : 'Aucune mise bas enregistrée.');
        if (r.last_mating) para(c, `Dernière mise à la reproduction notée : ${fr(r.last_mating)}.`);
      } else {
        para(c, `${r.matings ? `${r.matings} mise(s) en lutte enregistrée(s) · ` : ''}${r.offspring} descendant(s) enregistré(s) dans le carnet.`);
      }
    }
    if (S.has('health')) {
      section(c, 'Santé (traitements notés)');
      if (!x.health.length) para(c, 'Aucun traitement enregistré.');
      else table(c, [['Date', 70], ['Acte', 110], ['Produit', 180], ['Délai d’attente viande', W - 2 * M - 360]],
        x.health.map((h) => [fr(h.date), h.kind ? KIND_FR[h.kind] ?? h.kind : h.treatment ?? 'Soin', [h.product, h.molecule].filter(Boolean).join(' — ') || h.treatment || '-',
          h.until ? `jusqu’au ${fr(h.until)}${h.until < o.today ? ' — terminé' : ' — EN COURS'}` : 'aucun']));
      const live = x.health.filter((h) => h.until && h.until >= o.today).map((h) => h.until!).sort();
      box(c, live.length ? `Délai d’attente en cours jusqu’au ${fr(live[live.length - 1])} inclus.` : `Aucun délai d’attente en cours au ${fr(o.today)}.`);
    }
    if (S.has('notes') && a.notes) { section(c, 'Notes de l’éleveur'); para(c, a.notes); }
    // cession
    section(c, 'Cession');
    const date = a.exit_date ?? null, buyer = o.buyer ?? a.exit_buyer ?? null;
    para(c, [date ? `Vendu le ${fr(date)}${a.exit_kind && SALE_FR[a.exit_kind] ? ` (${SALE_FR[a.exit_kind]})` : ''}` : 'Vente en préparation',
      buyer ? `à ${buyer}` : null].filter(Boolean).join(' ') + '.');
    if (S.has('price') && a.exit_price !== null && a.exit_price !== undefined) para(c, `Prix de vente : ${String(round(Number(a.exit_price), 2)).replace('.', ',')} €`);
    if (o.message) para(c, `« ${o.message} »`);
    need(c, 80);
    c.y -= 8;
    const bw = (W - 2 * M - 16) / 2;
    for (const [i, l] of ['Signature du vendeur', 'Signature de l’acheteur'].entries()) {
      const bx = M + i * (bw + 16);
      c.page.drawRectangle({ x: bx, y: c.y - 58, width: bw, height: 62, borderColor: rgb(0.72, 0.72, 0.72), borderWidth: 0.8, borderDashArray: [3, 2] });
      c.page.drawText(clean(l), { x: bx + 6, y: c.y - 8, size: 8.5, font, color: grey });
    }
    c.y -= 72;
    c.page.drawText(clean('Informations déclarées par l’éleveur ; ne remplace pas les documents officiels (passeport, document de circulation).'), { x: M, y: M - 6, size: 7.5, font, color: grey });
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => { const s = `${i + 1} / ${pages.length}`; p.drawText(s, { x: W - M - font.widthOfTextAtSize(s, 7.5), y: M - 6, size: 7.5, font, color: grey }); });
  return doc.save();
}
