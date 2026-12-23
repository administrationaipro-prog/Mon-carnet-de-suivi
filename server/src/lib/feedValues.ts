import { FORAGES } from './forages.js';
/**
 * Valeurs nutritives moyennes (repères) : ms = matière sèche en % du brut, ufl = UFL par kg de MS,
 * mat = matières azotées totales (protéines) en g par kg de MS.
 * Sources : tables INRA-CIRAD-AFZ / Feedipedia (fourrages tropicaux), étiquettes moyennes des aliments du commerce.
 * Les valeurs réelles varient (stade de coupe, saison, analyse) : l'éleveur peut saisir les siennes.
 */
/** Ce qui est écrit sur l'étiquette d'un produit du commerce (en % du produit brut), tel quel. */
export type FeedLabel = {
  maker: string;
  kind_fr: string; kind_en: string;
  facts: { k: 'pb' | 'cb' | 'mg' | 'ash' | 'moist' | 'na' | 'p' | 'ca'; v: number }[];
  extra_fr?: string; extra_en?: string;
  compo_fr?: string; compo_en?: string;
  dose_fr?: string; dose_en?: string;
};
export type FeedValue = {
  code: string; group: 'hay' | 'fresh' | 'conc'; name_fr: string; name_en: string; ms: number; ufl: number; mat: number; dom?: boolean;
  label?: FeedLabel; est?: ('ms' | 'ufl' | 'mat')[]; // produits du commerce : chiffres absents de l'étiquette = estimés
  /** Herbes des Antilles : valeurs mesurées selon l'âge de coupe (semaines), la valeur par défaut est celle de 6 semaines. */
  ages?: { w: number; ufl: number; mat: number }[];
  src?: 'antilles'; // INRA – Cemagref, Antilles, 2003
};
/** Fourrage frais d'après une herbe des Antilles : valeur à 6 semaines (ou à l'âge mesuré le plus proche) et tous les âges mesurés. */
const grass = (code: string, key: string, name_fr: string, name_en: string): FeedValue => {
  const f = FORAGES.find((x) => x.key === key)!;
  const pts = f.points!;
  const six = pts.find((x) => x.w === 6) ?? pts[Math.min(1, pts.length - 1)];
  return { code, group: 'fresh', name_fr, name_en, ms: f.ms!, ufl: six.ufl, mat: six.mat, dom: true, src: 'antilles', ages: pts.map((x) => ({ w: x.w, ufl: x.ufl, mat: x.mat })) };
};

const v = (code: string, group: FeedValue['group'], name_fr: string, name_en: string, ms: number, ufl: number, mat: number, dom = false): FeedValue =>
  ({ code, group, name_fr, name_en, ms, ufl, mat, ...(dom ? { dom } : {}) });

export const FEED_VALUES: FeedValue[] = [
  v('HAY_NAT1', 'hay', 'Foin de prairie naturelle (1re coupe)', 'Natural meadow hay (1st cut)', 85, 0.65, 90),
  v('HAY_REGAIN', 'hay', 'Foin de regain (2e coupe)', 'Aftermath hay (2nd cut)', 85, 0.72, 125),
  v('HAY_PT', 'hay', 'Foin de prairie temporaire', 'Temporary grassland hay', 85, 0.68, 100),
  v('HAY_LUZ', 'hay', 'Foin de luzerne', 'Alfalfa hay', 85, 0.65, 170),
  v('HAY_CRAU', 'hay', 'Foin de Crau', 'Crau hay', 87, 0.70, 110),
  v('HAY_FLEOLE', 'hay', 'Foin de fléole', 'Timothy hay', 85, 0.62, 80),
  v('HAY_SAINF', 'hay', 'Foin de sainfoin', 'Sainfoin hay', 85, 0.65, 140),
  v('HAY_TREFLE', 'hay', 'Foin de trèfle / multi-espèces', 'Clover / multi-species hay', 85, 0.68, 140),
  v('HAY_PANGOLA', 'hay', 'Foin de pangola', 'Pangola grass hay', 88, 0.55, 70, true),
  v('HAY_BRACH', 'hay', 'Foin de brachiaria / herbe de Guinée', 'Brachiaria / Guinea grass hay', 88, 0.52, 65, true),
  v('HAY_ENRUB', 'hay', 'Enrubannage', 'Haylage', 55, 0.75, 120),
  v('HAY_LUZDES', 'hay', 'Luzerne déshydratée', 'Dehydrated alfalfa', 90, 0.65, 180),
  v('HAY_PAILLE', 'hay', 'Paille alimentaire', 'Feeding straw', 88, 0.42, 35),
  v('F_LUZ', 'fresh', 'Luzerne fraîche (verte)', 'Fresh alfalfa (green)', 20, 0.80, 200),
  grass('F_PANGOLA', 'pangola', 'Pangola (frais)', 'Pangola grass, fresh'),
  grass('F_GUINEE', 'guinee', 'Herbe de Guinée (fraîche)', 'Guinea grass, fresh'),
  grass('F_BRACH', 'bdec', 'Brachiaria decumbens (frais)', 'Brachiaria decumbens, fresh'),
  grass('F_BHUM', 'bhum', 'Brachiaria humidicola (frais)', 'Brachiaria humidicola, fresh'),
  grass('F_PFOIN', 'petitfoin', 'Petit foin (frais)', 'Petit foin (Dichanthium), fresh'),
  grass('F_STAR', 'star', 'Star grass (frais)', 'Star grass, fresh'),
  grass('F_MERKER', 'merker', 'Merker (frais)', 'Elephant grass (Merker), fresh'),
  v('F_CANNE', 'fresh', 'Canne fourragère', 'Forage sugarcane', 28, 0.55, 50, true),
  { code: 'F_GLYR', group: 'fresh', name_fr: 'Feuilles de glyricidia', name_en: 'Gliricidia leaves', ms: 35, ufl: 0.84, mat: 264, dom: true, src: 'antilles' },
  { code: 'F_DESMO', group: 'fresh', name_fr: 'Desmodium (frais)', name_en: 'Desmodium, fresh', ms: 25, ufl: 0.65, mat: 181, dom: true, src: 'antilles', est: ['ms'] },
  { code: 'F_POIS', group: 'fresh', name_fr: 'Pois d’angole (feuilles et gousses)', name_en: 'Pigeon pea (leaves and pods)', ms: 45, ufl: 0.75, mat: 160, dom: true, src: 'antilles', est: ['ufl'] },
  v('F_LEUC', 'fresh', 'Feuilles de leucaena', 'Leucaena leaves', 30, 0.80, 230, true),
  v('F_BANANE', 'fresh', 'Bananes vertes', 'Green bananas', 22, 1.05, 45, true),
  v('F_BAGASSE', 'fresh', 'Bagasse de canne', 'Sugarcane bagasse', 50, 0.30, 20, true),
  v('F_HERBE', 'fresh', 'Herbe de prairie jeune', 'Young pasture grass', 18, 0.90, 160),
  v('FEED_BREBIS', 'conc', 'Granulés brebis (entretien)', 'Ewe pellets', 88, 1.02, 180),
  v('FEED_BREB_L', 'conc', 'Granulés brebis allaitantes', 'Lactating ewe pellets', 88, 1.08, 205),
  v('FEED_AGN_D', 'conc', 'Granulés agneaux démarrage', 'Lamb starter pellets', 88, 1.14, 205),
  v('FEED_AGN_C', 'conc', 'Granulés agneaux croissance', 'Lamb grower pellets', 88, 1.08, 185),
  v('FEED_CHEV', 'conc', 'Granulés chèvres', 'Goat pellets', 88, 1.02, 180),
  v('FEED_CHEV_L', 'conc', 'Granulés chèvres laitières', 'Dairy goat pellets', 88, 1.08, 200),
  v('FEED_CHVX', 'conc', 'Granulés chevreaux', 'Kid pellets', 88, 1.14, 205),
  v('FEED_MIXTE', 'conc', 'Granulés ovins-caprins', 'Sheep & goat pellets', 88, 1.02, 180),
  v('FEED_FLOC', 'conc', 'Aliment floconné', 'Flaked feed', 88, 1.10, 170),
  v('FEED_BOUCH', 'conc', 'Bouchons de luzerne', 'Alfalfa pellets', 90, 0.70, 170),
  v('FEED_PULPE', 'conc', 'Pulpe de betterave', 'Beet pulp', 89, 1.03, 95),
  v('GR_ORGE', 'conc', 'Orge', 'Barley', 87, 1.15, 115),
  v('GR_AVOINE', 'conc', 'Avoine', 'Oats', 87, 0.95, 110),
  v('GR_MAIS', 'conc', 'Maïs grain', 'Grain maize', 86, 1.22, 95),
  v('GR_TRITI', 'conc', 'Triticale', 'Triticale', 87, 1.17, 115),
  v('GR_BLE', 'conc', 'Blé', 'Wheat', 87, 1.20, 125),
  v('GR_MELANGE', 'conc', 'Mélange fermier', 'Farm mix', 87, 1.10, 160),
  v('GR_FEVER', 'conc', 'Féverole', 'Faba bean', 87, 1.17, 300),
  v('GR_POIS', 'conc', 'Pois protéagineux', 'Field peas', 87, 1.18, 240),
  v('GR_T_SOJA', 'conc', 'Tourteau de soja', 'Soybean meal', 88, 1.20, 520),
  v('GR_T_COLZA', 'conc', 'Tourteau de colza', 'Rapeseed meal', 89, 1.00, 380),
  v('GR_T_TOURN', 'conc', 'Tourteau de tournesol', 'Sunflower meal', 90, 0.85, 340),
  v('GR_SON', 'conc', 'Son de blé', 'Wheat bran', 87, 0.90, 170),
  // Produits du commerce : protéines reprises de l'étiquette (ramenées à la matière sèche), le reste estimé.
  { code: 'BR_NALOVI', group: 'conc', name_fr: 'Nalovi Nourrice NO TC G25 (Terrena)', name_en: 'Nalovi Nourrice NO TC G25 (Terrena)', ms: 88, ufl: 1.05, mat: 191, est: ['ms', 'ufl'],
    label: { maker: 'Terrena', kind_fr: 'Aliment complémentaire destiné aux ovins', kind_en: 'Complementary feed for sheep',
      facts: [{ k: 'pb', v: 16.8 }, { k: 'cb', v: 11.7 }, { k: 'mg', v: 3.8 }, { k: 'ash', v: 7.8 }, { k: 'na', v: 0.26 }],
      extra_fr: 'Vitamines A 8 000, D3 1 600, E 20 UI/kg ; zinc, manganèse, iode, sélénium, cobalt', extra_en: 'Vitamins A 8,000, D3 1,600, E 20 IU/kg; zinc, manganese, iodine, selenium, cobalt',
      compo_fr: 'Pulpe de betterave, son de blé, tourteaux de colza et de tournesol, maïs, triticale, luzerne déshydratée, blé, drêches de maïs, orge, mélasse, sels de palme, carbonate de calcium, sel, phosphate',
      compo_en: 'Beet pulp, wheat bran, rapeseed and sunflower meal, maize, triticale, dehydrated alfalfa, wheat, maize distillers grains, barley, molasses, palm fat salts, calcium carbonate, salt, phosphate',
      dose_fr: '500 à 1 500 g par brebis et par jour, en fin de gestation et en lactation, en complément de la ration de base', dose_en: '500 to 1,500 g per ewe per day, in late pregnancy and lactation, alongside the basic ration' } },
  { code: 'BR_LUZP19', group: 'hay', name_fr: 'Luzerne déshydratée LUZ P19 F26 (Alfalor)', name_en: 'Dehydrated alfalfa LUZ P19 F26 (Alfalor)', ms: 90, ufl: 0.68, mat: 211, est: ['ms', 'ufl', 'mat'],
    label: { maker: 'Alfalor', kind_fr: 'Matière première destinée à l’alimentation animale', kind_en: 'Feed material',
      facts: [{ k: 'pb', v: 19 }, { k: 'cb', v: 26 }],
      extra_fr: '« P19 F26 » : 19 % de protéines et 26 % de fibres, d’après le nom du produit. À conserver 1 an après ensachage. Garanti non OGM (< 0,9 %)',
      extra_en: '“P19 F26”: 19% protein and 26% fibre, going by the product name. Keeps 1 year after bagging. Non-GMO (< 0.9%)',
      compo_fr: 'Luzerne déshydratée', compo_en: 'Dehydrated alfalfa' } },
  { code: 'BR_FLOC425', group: 'conc', name_fr: 'Flocons 425 (Dynavena)', name_en: 'Flocons 425 (Dynavena)', ms: 89, ufl: 1.15, mat: 135, est: ['ufl'],
    label: { maker: 'Dynavena', kind_fr: 'Aliment complémentaire pour chevaux', kind_en: 'Complementary feed for horses',
      facts: [{ k: 'pb', v: 12 }, { k: 'cb', v: 6 }, { k: 'mg', v: 3 }, { k: 'ash', v: 2.2 }, { k: 'moist', v: 11 }, { k: 'p', v: 0.3 }, { k: 'ca', v: 0.05 }, { k: 'na', v: 0.001 }],
      compo_fr: 'Flocons d’orge, avoine noire cuite, flocons de pois, flocons de maïs, disaccharides', compo_en: 'Barley flakes, cooked black oats, pea flakes, maize flakes, disaccharides',
      dose_fr: 'Non indiquée (le sac renvoie au technicien de la marque)', dose_en: 'Not stated (the bag refers to the brand’s adviser)' } },
];
