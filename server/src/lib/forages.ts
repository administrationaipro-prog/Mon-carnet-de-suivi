/**
 * Herbes des parcelles aux Antilles : repères tirés de « Gestion, intérêts et limites des principales espèces
 * fourragères utilisables dans les Antilles » (M. Gayalin et al., INRA – Cemagref, 2003 ; HAL hal-02831126).
 * Valeurs alimentaires mesurées selon l'âge de repousse (UFL et MAT par kg de matière sèche, classe INRA 1991 :
 * 1 = bon fourrage, 2 = riche en énergie / pauvre en protéines, 3 = riche en protéines / énergie moyenne, 4 = pauvre).
 * Ce sont des constats publiés, pas des conseils : les produits de désherbage cités par la source ne sont pas repris
 * (réglementation changée depuis).
 */
export type GrassPoint = { w: number; ufl: number; mat: number; cls: 1 | 2 | 3 | 4 };
export type SmallRuminants = 'yes' | 'possible' | 'not_recommended' | 'no' | 'cut' | 'unknown';
export type Level = 'good' | 'medium' | 'low';
export type Forage = {
  key: string; name_fr: string; name_en: string; latin: string;
  ms: number | null; // matière sèche (% du frais), mesurée à environ 4 semaines
  points: GrassPoint[] | null; // par âge de repousse croissant ; le dernier vaut « au-delà »
  small: SmallRuminants; dry: Level | null; wet: Level | null;
  load_fr: string | null; load_en: string | null; // repère de charge
  rest_days: number | null; rhythm_fr: string | null; rhythm_en: string | null;
  facts_fr: string[]; facts_en: string[]; warn_fr: string | null; warn_en: string | null;
  look_fr?: string[]; look_en?: string[]; // pour la reconnaître (d'après les descriptions de la source)
};

const p = (w: number, ufl: number, mat: number, cls: GrassPoint['cls']): GrassPoint => ({ w, ufl, mat, cls });
const GENERAL_FR = 'Repère général de la source : 1,5 à 2 t de poids vif / ha avec irrigation et engrais.';
const GENERAL_EN = 'General figure from the source: 1.5 to 2 t live weight / ha with irrigation and fertiliser.';

export const FORAGES: Forage[] = [
  { key: 'pangola', name_fr: 'Pangola', name_en: 'Pangola grass', latin: 'Digitaria decumbens', ms: 21,
    points: [p(4, 0.73, 121, 1), p(6, 0.68, 90, 3), p(12, 0.64, 57, 4)], small: 'yes', dry: 'medium', wet: 'low',
    load_fr: 'Pâturage libre : 1 000 à 1 500 kg de poids vif / ha selon la source.', load_en: 'Set stocking: 1,000 to 1,500 kg live weight / ha according to the source.',
    rest_days: 30, rhythm_fr: 'Repousse d’environ 30 jours, 1 à 5 jours de présence.', rhythm_en: 'About 30 days of regrowth, 1 to 5 days of grazing.',
    facts_fr: ['Préfère les sols drainés, ne supporte pas l’eau qui stagne.', 'Pousse peu de novembre à mars.', 'Convient à toutes les espèces, foin possible.'],
    facts_en: ['Prefers drained soils, does not tolerate standing water.', 'Grows little from November to March.', 'Suits every species, can be made into hay.'], warn_fr: null, warn_en: null,
    look_fr: ["Touffes qui s’étendent par de longs stolons rampants.", "Feuilles vert-bleu, sans poils, de 10 à 25 cm de long.", "Épi en forme de main : plusieurs « doigts » partent du même point."],
    look_en: ["Tufts spreading by long creeping runners.", "Blue-green hairless leaves, 10 to 25 cm long.", "Hand-shaped seed head: several “fingers” from one point."] },
  { key: 'petitfoin', name_fr: 'Petit foin / Elibouro', name_en: 'Petit foin / Elibouro', latin: 'Dichanthium, Botriochloa', ms: 22,
    points: [p(4, 0.71, 134, 1), p(6, 0.65, 117, 3), p(12, 0.51, 67, 4)], small: 'yes', dry: 'good', wet: 'low',
    load_fr: '1 000 kg de poids vif / ha si le carême dure 4 mois, 1 400 kg s’il dure 2 mois.', load_en: '1,000 kg live weight / ha with a 4-month dry season, 1,400 kg with a 2-month one.',
    rest_days: 28, rhythm_fr: 'Environ 1 mois entre deux passages ; 28 jours, bon compromis pour les petits ruminants selon la source.', rhythm_en: 'About 1 month between grazings; 28 days, a good compromise for small ruminants according to the source.',
    facts_fr: ['S’installe seul, savanes sèches du sud.', 'Très résistant à la sécheresse et au surpâturage.', 'Pousse le plus en décembre–janvier.'],
    facts_en: ['Establishes by itself, dry savannas of the south.', 'Very resistant to drought and overgrazing.', 'Grows most in December–January.'], warn_fr: null, warn_en: null,
    look_fr: ["Petites touffes de 15 à 35 cm, au port plus ou moins couché.", "Feuilles courtes (2 à 8 cm), rêches au toucher.", "Tiges fines avec un anneau de poils courts aux nœuds ; 1 ou 2 épis ciliés d’environ 5 cm.", "Elibouro : poils plus longs aux nœuds et à la base des feuilles."],
    look_en: ["Small tufts, 15 to 35 cm, more or less lying down.", "Short leaves (2 to 8 cm), rough to the touch.", "Thin stems with a ring of short hairs at the nodes; 1 or 2 hairy spikes about 5 cm long.", "Elibouro: longer hairs at the nodes and leaf bases."] },
  { key: 'bhum', name_fr: 'Brachiaria humidicola', name_en: 'Brachiaria humidicola', latin: 'creeping signal grass', ms: 22,
    points: [p(4, 0.77, 107, 1), p(6, 0.77, 99, 1), p(7, 0.73, 91, 3)], small: 'possible', dry: 'medium', wet: 'medium',
    load_fr: GENERAL_FR, load_en: GENERAL_EN,
    rest_days: 30, rhythm_fr: 'Environ 1 mois de repousse, 1 à 5 jours de présence.', rhythm_en: 'About 1 month of regrowth, 1 to 5 days of grazing.',
    facts_fr: ['Tapis très dense, résiste au piétinement.', 'Pâturé par toutes les espèces.', 'Réserve sur pied déconseillée : la valeur se dégrade.'],
    facts_en: ['Very dense sward, withstands trampling.', 'Grazed by every species.', 'Standing reserve not advised: its value drops.'], warn_fr: null, warn_en: null,
    look_fr: ["Tapis très dense de tiges rampantes.", "Tiges sans poils, jusqu’à 1 m.", "Feuilles vert intense, dressées, un peu coriaces, d’environ 12 cm."],
    look_en: ["Very dense mat of creeping stems.", "Hairless stems, up to 1 m.", "Deep green, upright, slightly tough leaves, about 12 cm long."] },
  { key: 'bdec', name_fr: 'Signal grass', name_en: 'Signal grass', latin: 'Brachiaria decumbens', ms: 24,
    points: [p(4, 0.78, 105, 1), p(6, 0.74, 79, 2), p(12, 0.67, 55, 2)], small: 'not_recommended', dry: 'medium', wet: 'low',
    load_fr: GENERAL_FR, load_en: GENERAL_EN,
    rest_days: 30, rhythm_fr: 'Environ 30 jours de repousse, 1 à 5 jours de présence, jamais sous 12 cm.', rhythm_en: 'About 30 days of regrowth, 1 to 5 days of grazing, never below 12 cm.',
    facts_fr: ['Semé, pérenne s’il est bien conduit.', 'Ne supporte pas le surpâturage, même une seule fois.', 'N’aime pas l’excès d’eau.'],
    facts_en: ['Sown, long-lived when well managed.', 'Does not withstand overgrazing, even once.', 'Dislikes excess water.'],
    warn_fr: 'La source le réserve plutôt aux bovins (pâturage par petits ruminants « non recommandé »).', warn_en: 'The source reserves it rather for cattle (grazing by small ruminants “not recommended”).',
    look_fr: ["Tapis dense : tiges couchées qui s’enracinent aux nœuds, pousses de 30 à 60 cm.", "Feuilles vert tendre, velues des deux côtés, 20 à 30 cm de long sur 12 à 15 mm.", "Épi de 2 à 5 branches."],
    look_en: ["Dense mat: lying stems rooting at the nodes, shoots 30 to 60 cm tall.", "Light green leaves, hairy on both sides, 20 to 30 cm long and 12 to 15 mm wide.", "Seed head with 2 to 5 branches."] },
  { key: 'star', name_fr: 'Star grass', name_en: 'Star grass', latin: 'Cynodon plectostachius', ms: 30,
    points: [p(4, 0.75, 120, 3), p(6, 0.67, 88, 4), p(12, 0.65, 66, 4)], small: 'no', dry: 'medium', wet: 'low',
    load_fr: '1 200 à 1 500 kg de poids vif / ha en prairie irriguée et fertilisée.', load_en: '1,200 to 1,500 kg live weight / ha on irrigated, fertilised pasture.',
    rest_days: 20, rhythm_fr: 'Repousse d’environ 20 jours ; sortie à 15–20 cm.', rhythm_en: 'About 20 days of regrowth; leave 15–20 cm.',
    facts_fr: ['Longs stolons très envahissants.', 'Supporte mal la fauche.', 'Demande des rotations courtes, environ 20 jours.'],
    facts_en: ['Long, very invasive stolons.', 'Copes poorly with cutting.', 'Needs short rotations, about 20 days.'],
    warn_fr: 'La source déconseille les petits ruminants : ils se déplacent mal dans les stolons et risquent de s’y étrangler.', warn_en: 'The source advises against small ruminants: they move badly through the stolons and may get strangled.',
    look_fr: ["Longs stolons rampants (jusqu’à 4 m) qui couvrent vite le sol.", "Nœuds de couleur pourpre, caractéristiques.", "Épi en étoile ; tiges dressées de 30 à 70 cm, feuilles fines (2 à 5 mm)."],
    look_en: ["Long creeping runners (up to 4 m) that cover the ground fast.", "Purple nodes, typical of this grass.", "Star-shaped seed head; upright stems 30 to 70 cm, thin leaves (2 to 5 mm)."] },
  { key: 'guinee', name_fr: 'Herbe de Guinée', name_en: 'Guinea grass', latin: 'Panicum maximum', ms: 24,
    points: [p(4, 0.70, 110, 3), p(6, 0.67, 88, 4), p(12, 0.49, 21, 4)], small: 'not_recommended', dry: 'medium', wet: 'low',
    load_fr: GENERAL_FR, load_en: GENERAL_EN,
    rest_days: 35, rhythm_fr: 'Repousse d’environ 35 jours, 1 à 5 jours de présence.', rhythm_en: 'About 35 days of regrowth, 1 to 5 days of grazing.',
    facts_fr: ['Supporte l’ombre (vergers, cocotiers).', 'Sols drainés ; vieillit assez vite.', 'Réserve sur pied possible pour le début du carême.'],
    facts_en: ['Tolerates shade (orchards, coconut groves).', 'Drained soils; ages fairly fast.', 'Can be kept standing for the start of the dry season.'],
    warn_fr: 'Pâturage « non recommandé » pour les petits ruminants, sauf les variétés Green Panic et Blue Panic, plus petites.', warn_en: 'Grazing “not recommended” for small ruminants, except the smaller Green Panic and Blue Panic varieties.',
    look_fr: ["Grosses touffes dressées, de 0,5 à plus de 2 m, sans stolons.", "Feuilles longues et larges (8 à plus de 35 mm), sans poils.", "Panicule lâche et diffuse de 12 à 40 cm. Fréquente au bord des routes ombragées."],
    look_en: ["Large upright tufts, 0.5 to over 2 m, no runners.", "Long, wide (8 to over 35 mm) hairless leaves.", "Loose, open panicle 12 to 40 cm long. Common along shaded roadsides."] },
  { key: 'para', name_fr: 'Herbe de Para', name_en: 'Para grass', latin: 'Brachiaria purpurescens', ms: null, points: null, small: 'unknown', dry: null, wet: 'good',
    load_fr: null, load_en: null, rest_days: null, rhythm_fr: null, rhythm_en: null,
    facts_fr: ['La seule qui produit vraiment en sol mal drainé.'], facts_en: ['The only one that really yields on poorly drained soil.'], warn_fr: null, warn_en: null,
    look_fr: ["Longues tiges couchées qui s’enracinent aux nœuds.", "Pousse dans les zones humides et inondables, où elle prend le dessus sur les autres herbes."],
    look_en: ["Long lying stems rooting at the nodes.", "Grows in wet and flooded areas, where it takes over from other grasses."] },
  { key: 'merker', name_fr: 'Merker', name_en: 'Elephant grass (Merker)', latin: 'Pennisetum purpureum', ms: 18,
    points: [p(4, 0.71, 104, 1), p(6, 0.68, 87, 2), p(12, 0.64, 59, 4)], small: 'cut', dry: 'low', wet: 'low',
    load_fr: 'Herbe à couper : pas de repère de charge au pâturage.', load_en: 'A cutting grass: no grazing stocking figure.',
    rest_days: 42, rhythm_fr: 'Coupe tous les 42 jours.', rhythm_en: 'Cut every 42 days.',
    facts_fr: ['Herbe à couper, tous les 42 jours.', 'Très productive, mais peu sèche (18 %) : pas de foin.'],
    facts_en: ['A cutting grass, every 42 days.', 'Very productive but watery (18 %): no hay.'], warn_fr: null, warn_en: null,
    look_fr: ["Grandes touffes de 2 à 3 m, comme une petite canne.", "Feuilles vert tendre, très longues (30 à 120 cm), larges de 1 à 5 cm."],
    look_en: ["Large tufts 2 to 3 m tall, like a small cane.", "Light green, very long leaves (30 to 120 cm), 1 to 5 cm wide."] },
  { key: 'guatemala', name_fr: 'Herbe de Guatemala', name_en: 'Guatemala grass', latin: 'Tripsacum laxum', ms: null, points: null, small: 'cut', dry: 'low', wet: 'low',
    load_fr: null, load_en: null, rest_days: null, rhythm_fr: 'Coupe tous les 3 à 4 mois.', rhythm_en: 'Cut every 3 to 4 months.',
    facts_fr: ['Coupée tous les 3 à 4 mois, pâturée de temps en temps.', 'Bonne réserve sur pied pour le carême.'],
    facts_en: ['Cut every 3 to 4 months, grazed now and then.', 'Good standing reserve for the dry season.'], warn_fr: null, warn_en: null,
    look_fr: ["Touffes très hautes (jusqu’à 3,50 m) aux tiges épaisses et sans poils.", "Feuilles vert soutenu, jusqu’à 80 cm de long et 9 cm de large."],
    look_en: ["Very tall tufts (up to 3.5 m) with thick hairless stems.", "Deep green leaves, up to 80 cm long and 9 cm wide."] },
  { key: 'canne', name_fr: 'Canne fourragère', name_en: 'Forage sugarcane', latin: 'Saccharum officinarum', ms: null, points: null, small: 'cut', dry: 'good', wet: 'low',
    load_fr: null, load_en: null, rest_days: null, rhythm_fr: null, rhythm_en: null,
    facts_fr: ['Garde sa valeur tout le carême (sucre).', 'Complément en protéines indispensable selon la source.'],
    facts_en: ['Keeps its value through the dry season (sugar).', 'Protein supplement essential according to the source.'], warn_fr: null, warn_en: null,
    look_fr: ["La canne à sucre : tiges épaisses à nœuds marqués.", "Longues feuilles aux bords coupants."],
    look_en: ["Sugarcane: thick stems with clear nodes.", "Long leaves with sharp edges."] },
];
export const FORAGE_KEYS = FORAGES.map((f) => f.key) as [string, ...string[]];
export const forageOf = (key: string | null | undefined) => (key ? FORAGES.find((f) => f.key === key) ?? null : null);

export type GrassZone = 'young' | 'peak' | 'declining' | 'old';
/**
 * Valeur estimée d'une herbe à un âge de repousse (jours) : interpolée entre les âges mesurés,
 * bornée par le premier (repousse plus jeune) et le dernier (« au-delà »). Classe : celle de l'âge mesuré le plus proche.
 */
export function grassQuality(f: Forage, days: number) {
  if (!f.points || !(days >= 0)) return null;
  const pts = f.points, d = Math.round(days);
  let ufl: number, mat: number;
  if (d <= pts[0].w * 7) { ufl = pts[0].ufl; mat = pts[0].mat; }
  else if (d >= pts[pts.length - 1].w * 7) { ufl = pts[pts.length - 1].ufl; mat = pts[pts.length - 1].mat; }
  else {
    const i = pts.findIndex((x, j) => d >= x.w * 7 && d < pts[j + 1].w * 7);
    const a = pts[i], b = pts[i + 1], t = (d - a.w * 7) / ((b.w - a.w) * 7);
    ufl = a.ufl + t * (b.ufl - a.ufl); mat = a.mat + t * (b.mat - a.mat);
  }
  const near = pts.reduce((best, x) => (Math.abs(x.w * 7 - d) < Math.abs(best.w * 7 - d) ? x : best), pts[0]);
  const zone: GrassZone = d < 28 ? 'young' : d <= 35 ? 'peak' : d <= 42 ? 'declining' : 'old';
  return { days: d, ufl: Math.round(ufl * 100) / 100, mat: Math.round(mat), cls: near.cls, zone };
}
