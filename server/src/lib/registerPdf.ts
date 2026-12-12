import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

// Registre des traitements : mentions du registre d'élevage (animal, date, médicament, posologie et quantité,
// voie, durée, temps d'attente, ordonnance, décideur). À imprimer et conserver 5 ans.
export const clean = (s: unknown) => String(s ?? '').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
  .replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€]/g, '');
const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : typeof d === 'string' ? d.slice(0, 10) : '');
export const fr = (d: unknown) => { const s = iso(d); return s ? s.split('-').reverse().join('/') : '-'; };
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

export function wrap(s: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of clean(s).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

export async function buildTreatmentRegisterPdf(o: { farm: string; ede: string | null; rows: any[] }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Registre des traitements'); doc.setCreator('Carnet de suivi');
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 841.89, H = 595.28, M = 28, violet = rgb(0.23, 0.04, 0.21), grey = rgb(0.4, 0.38, 0.4), line = rgb(0.85, 0.82, 0.84);
  const cols: [string, number][] = [['Date', 52], ['Animal', 92], ['Médicament (molécule)', 130], ['Posologie / quantité', 104], ['Voie', 70], ['Durée', 38],
    ['Fin attente viande', 62], ['Fin attente lait', 70], ['Décidé par', 110], ['Ordonnance', 58]];
  let page!: PDFPage; let y = 0, n = 0;
  const header = () => {
    page = doc.addPage([W, H]); y = H - M; n++;
    page.drawText('Carnet de suivi — Registre des traitements', { x: M, y, size: 13, font: bold, color: violet });
    const right = clean(`${o.farm}${o.ede ? ` · EDE ${o.ede}` : ''} · page ${n}`);
    page.drawText(right, { x: W - M - font.widthOfTextAtSize(right, 9), y: y + 2, size: 9, font, color: grey });
    y -= 14;
    page.drawText(clean(`Édité le ${fr(new Date().toISOString())}. À conserver 5 ans avec les ordonnances (registre d'élevage).`), { x: M, y, size: 8.5, font, color: grey });
    y -= 16;
    let x = M;
    page.drawRectangle({ x: M, y: y - 4, width: W - 2 * M, height: 15, color: rgb(0.95, 0.91, 0.94) });
    for (const [h, w] of cols) { page.drawText(clean(h), { x: x + 2, y, size: 7.5, font: bold, color: violet }); x += w; }
    y -= 8;
  };
  header();
  if (!o.rows.length) page!.drawText('Aucun traitement enregistré.', { x: M, y: y - 14, size: 10, font });
  for (const r of o.rows) {
    const end = addDays(iso(r.date), (r.duration_days ?? 1) - 1);
    const meat = r.withdrawal_days != null ? fr(addDays(end, r.withdrawal_days)) : '-';
    const milk = r.milk_excluded ? 'Lait exclu (notice)' : r.withdrawal_milk_days != null ? fr(addDays(end, r.withdrawal_milk_days)) : '-';
    const who = r.decided_by === 'farmer' ? `Éleveur (automédication) : ${r.author_name ?? ''}${r.declaration?.hash ? ` · décl. ${String(r.declaration.hash).slice(0, 10)}` : ''}`
      : r.decided_by === 'vet' || r.vet_name ? `Vétérinaire : ${r.vet_name ?? ''}${r.vet_ordinal ? ` n° ${r.vet_ordinal}` : ''}` : (r.author_name ?? '');
    const dose = [r.dose_ml != null ? `${String(r.dose_ml).replace('.', ',')} mL` : r.dose, r.weight_kg != null ? `poids ${String(r.weight_kg).replace('.', ',')} kg` : null].filter(Boolean).join(' · ');
    const cells = [fr(r.date), `${r.official_id ?? r.internal_id}${r.name || r.animal_name ? ` ${r.animal_name ?? ''}` : ''}`, [r.product, r.molecule ? `(${r.molecule})` : ''].filter(Boolean).join(' '),
      dose || '-', r.route ?? r.treatment ?? '-', r.duration_days ? `${r.duration_days} j` : '1 j', meat, milk, who,
      r.delivery === 'none' ? 'Sans ordonnance' : r.delivery === 'care_protocol' ? `Protocole de soins${r.prescription_ref ? ` ${r.prescription_ref}` : ''}` : (r.prescription_ref ?? (r.delivery === 'prescription' ? 'Oui' : '-'))];
    const wrapped = cells.map((c, i) => wrap(String(c), font, 7.5, cols[i][1] - 4));
    const h = Math.max(...wrapped.map((w) => w.length)) * 9 + 5;
    if (y - h < M) header();
    let x = M;
    wrapped.forEach((ls, i) => { ls.forEach((l, k) => page.drawText(l, { x: x + 2, y: y - 9 - k * 9, size: 7.5, font })); x += cols[i][1]; });
    y -= h;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: line });
  }
  return doc.save();
}
