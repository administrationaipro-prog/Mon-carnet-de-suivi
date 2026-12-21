import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { EXPENSE_CATS } from './finance.js';

/**
 * Lecture d'une facture d'achat (photo ou PDF) par l'API Claude.
 * Ce n'est qu'une proposition : l'éleveur vérifie et corrige chaque ligne avant l'enregistrement.
 */
export const STOCK_KINDS = ['hay', 'grain', 'feed', 'mineral', 'bedding', 'health', 'other'] as const;

export const InvoiceExtraction = z.object({
  supplier: z.string().nullable(),
  invoice_number: z.string().nullable(),
  date: z.string().nullable(),
  date_confidence: z.enum(['high', 'medium', 'low']),
  lines: z.array(z.object({
    label: z.string(),
    quantity: z.number().nullable(),
    unit: z.string().nullable(),
    amount_ht: z.number().nullable(),
    vat_rate: z.number().nullable(),
    vat: z.number().nullable(),
    amount_ttc: z.number().nullable(),
    category: z.enum(EXPENSE_CATS),
    stock_kind: z.enum(STOCK_KINDS).nullable(),
    matched_stock_item_id: z.string().nullable(),
    confidence: z.enum(['high', 'medium', 'low']),
  })),
  total_ht: z.number().nullable(),
  total_vat: z.number().nullable(),
  total_ttc: z.number().nullable(),
  warnings: z.array(z.string()),
});
export type InvoiceExtractionT = z.infer<typeof InvoiceExtraction>;

export type StockCandidate = { id: string; name: string; unit: string; category: string };
export type InvoiceInput = { data: Buffer; mime: string; stock: StockCandidate[] };
export type InvoiceExtractor = (i: InvoiceInput) => Promise<InvoiceExtractionT>;

const SYSTEM = `Tu lis des factures d'achat d'un élevage de moutons et de chèvres (aliments, foin, soins vétérinaires, matériel, carburant, eau, électricité, assurance…).
Recopie fidèlement ce qui est écrit, sans rien inventer ni corriger. Une valeur absente ou illisible vaut null.
Montants en euros, nombres décimaux (« 1 234,50 » → 1234.5). « vat_rate » en pourcentage (10 pour 10 %).
Pour chaque ligne d'article (frais de livraison compris), donne le montant HT, le taux et le montant de TVA, et le TTC ; calcule seulement ce qui se déduit sans ambiguïté des montants écrits.
« quantity » et « unit » : le nombre et le conditionnement achetés (6 et « sac » pour « 6 sacs de 25 kg »).
« category », poste de charges : feed (aliments, foin, grains, minéraux, litière), health (vétérinaire, médicaments, vaccins), animals (achat d'animaux), equipment (matériel, clôtures, outillage), fuel (carburant, transport, livraison), utilities (eau, électricité), labour (main-d'œuvre), insurance (assurance), other.
« stock_kind » : pour un produit qui se stocke et se consomme (hay = foin et fourrage, grain = céréales et tourteaux, feed = granulés et aliments composés, mineral = minéraux et blocs à lécher, bedding = litière, health = produits de soin), sinon null (service, livraison, matériel).
Si la ligne correspond sans ambiguïté à un article du stock fourni, mets son identifiant dans « matched_stock_item_id », sinon null.
« confidence » : high si la ligne est nette ; medium si elle demande une vérification ; low si c'est très incertain. Même règle pour « date_confidence ».
Date au format AAAA-MM-JJ. Signale dans « warnings » ce que l'éleveur doit vérifier (ligne illisible, total qui ne correspond pas, page manquante, document qui n'est pas une facture).`;

let override: InvoiceExtractor | null = null;
/** Pour les tests : remplace l'appel à l'API par une fonction locale. */
export function setInvoiceExtractor(fn: InvoiceExtractor | null) { override = fn; }

export function invoiceReaderAvailable() {
  return !!override || !!config.anthropicApiKey || process.env.AI_EXTRACT_FAKE === '1';
}

/** Lecteur factice pour la démonstration et les tests de bout en bout (AI_EXTRACT_FAKE=1). */
const fakeExtractor: InvoiceExtractor = async ({ stock }) => {
  const feed = stock.find((s) => ['feed', 'grain', 'hay'].includes(s.category));
  return {
    supplier: 'Coopérative de démonstration', invoice_number: 'DEMO-1187', date: new Date().toISOString().slice(0, 10), date_confidence: 'medium',
    lines: [
      { label: feed ? feed.name : 'Granulés brebis', quantity: 6, unit: feed?.unit ?? 'sac', amount_ht: 168, vat_rate: 10, vat: 16.8, amount_ttc: 184.8, category: 'feed', stock_kind: 'feed', matched_stock_item_id: feed?.id ?? null, confidence: 'high' },
      { label: 'Seau à lécher 22 kg', quantity: 1, unit: 'seau', amount_ht: 29.5, vat_rate: 10, vat: 2.95, amount_ttc: 32.45, category: 'feed', stock_kind: 'mineral', matched_stock_item_id: null, confidence: 'high' },
      { label: 'Livraison', quantity: null, unit: null, amount_ht: 12, vat_rate: 20, vat: 2.4, amount_ttc: 14.4, category: 'fuel', stock_kind: null, matched_stock_item_id: null, confidence: 'high' },
    ],
    total_ht: 209.5, total_vat: 22.15, total_ttc: 231.65, warnings: ['Lecture simulée (mode démonstration).'],
  };
};

const claudeExtractor: InvoiceExtractor = async ({ data, mime, stock }) => {
  const client = new Anthropic({ apiKey: config.anthropicApiKey! });
  const b64 = data.toString('base64');
  const doc: Anthropic.Beta.BetaContentBlockParam = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } }
    : { type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg' | 'image/png', data: b64 } };
  const list = stock.map((s) => `- ${s.id} | ${s.name} | ${s.unit} | ${s.category}`).join('\n');
  try {
    const res = await client.beta.messages.parse({
      model: config.aiModel,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(InvoiceExtraction) },
      system: SYSTEM,
      messages: [{ role: 'user', content: [doc, { type: 'text', text: `Articles du stock de l'exploitation (identifiant | nom | unité | catégorie) :\n${list || '(aucun)'}\n\nExtrais cette facture.` }] }],
    });
    if (res.stop_reason === 'refusal') throw new HttpError(422, 'ai_refused');
    if (res.stop_reason === 'max_tokens' || !res.parsed_output) throw new HttpError(422, 'ai_unreadable');
    return res.parsed_output;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(503, 'ai_not_configured');
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'ai_busy');
    if (e instanceof Anthropic.BadRequestError) throw new HttpError(422, 'ai_unreadable');
    if (e instanceof Anthropic.APIError || e instanceof Anthropic.APIConnectionError) throw new HttpError(502, 'ai_unavailable');
    throw e;
  }
};

export async function extractInvoice(i: InvoiceInput): Promise<InvoiceExtractionT> {
  if (override) return override(i);
  if (process.env.AI_EXTRACT_FAKE === '1' && !config.anthropicApiKey) return fakeExtractor(i);
  if (!config.anthropicApiKey) throw new HttpError(503, 'ai_not_configured');
  return claudeExtractor(i);
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Complète une ligne lue : TTC à partir du HT et du taux, TVA = TTC − HT…
 * Ne remplit que ce qui se déduit des montants écrits ; le reste reste vide.
 */
export function completeLine<T extends { amount_ht: number | null; vat_rate: number | null; vat: number | null; amount_ttc: number | null }>(l: T): T {
  let { amount_ht: ht, vat_rate: rate, vat, amount_ttc: ttc } = l;
  if (ttc === null && ht !== null && vat !== null) ttc = r2(ht + vat);
  if (ttc === null && ht !== null && rate !== null) ttc = r2(ht * (1 + rate / 100));
  if (ht === null && ttc !== null && vat !== null) ht = r2(ttc - vat);
  if (ht === null && ttc !== null && rate !== null) ht = r2(ttc / (1 + rate / 100));
  if (vat === null && ttc !== null && ht !== null) vat = r2(ttc - ht);
  if (rate === null && ht && vat !== null) { const r = r2((vat / ht) * 100); if ([0, 2.1, 5.5, 8.5, 10, 13, 20].some((x) => Math.abs(x - r) < 0.15)) rate = Math.round(r * 10) / 10; }
  return { ...l, amount_ht: ht, vat_rate: rate, vat, amount_ttc: ttc };
}
