/**
 * Valeurs nutritives moyennes (repères) : ms = matière sèche en % du brut, ufl = UFL par kg de MS,
 * mat = matières azotées totales (protéines) en g par kg de MS.
 * Sources : tables INRA-CIRAD-AFZ / Feedipedia (fourrages tropicaux), étiquettes moyennes des aliments du commerce.
 * Les valeurs réelles varient (stade de coupe, saison, analyse) : l'éleveur peut saisir les siennes.
 */
export type FeedValue = { code: string; group: 'hay' | 'fresh' | 'conc'; name_fr: string; name_en: string; ms: number; ufl: number; mat: number; dom?: boolean };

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
  v('HAY_LOUIS', 'hay', 'Foin d\'herbe Louisiane', 'Carpet grass (Axonopus) hay', 88, 0.50, 60, true),
  v('HAY_ENRUB', 'hay', 'Enrubannage', 'Haylage', 55, 0.75, 120),
  v('HAY_LUZDES', 'hay', 'Luzerne déshydratée', 'Dehydrated alfalfa', 90, 0.65, 180),
  v('HAY_PAILLE', 'hay', 'Paille alimentaire', 'Feeding straw', 88, 0.42, 35),
  v('F_LOUIS', 'fresh', 'Herbe Louisiane (fraîche)', 'Carpet grass (Axonopus), fresh', 31, 0.60, 93, true),
  v('F_PANGOLA', 'fresh', 'Pangola (frais)', 'Pangola grass, fresh', 25, 0.62, 90, true),
  v('F_GUINEE', 'fresh', 'Herbe de Guinée (fraîche)', 'Guinea grass, fresh', 25, 0.62, 100, true),
  v('F_BRACH', 'fresh', 'Brachiaria (frais)', 'Brachiaria, fresh', 27, 0.60, 85, true),
  v('F_CANNE', 'fresh', 'Canne fourragère', 'Forage sugarcane', 28, 0.55, 50, true),
  v('F_GLYR', 'fresh', 'Feuilles de glyricidia', 'Gliricidia leaves', 25, 0.80, 220, true),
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
];
