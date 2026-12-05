// Référentiels santé proposés aux éleveurs et aux vétérinaires.
// Ce sont des listes de choix (aide à la saisie), pas des recommandations : le choix du produit,
// la dose, la voie et les délais d'attente relèvent de l'ordonnance du vétérinaire et de la notice.

type L = { fr: string; en: string };
type Sp = 'ovine' | 'caprine';

export type AnalysisDef = { code: string; group: string; species: Sp[]; label: L; hint: L; default?: boolean };
export const ANALYSES: AnalysisDef[] = [
  // Parasitisme
  { code: 'copro_strongyles', group: 'parasites', species: ['ovine', 'caprine'], default: true, label: { fr: 'Coproscopie — strongles digestifs (OPG)', en: 'Faecal egg count — gut strongyles (EPG)' }, hint: { fr: 'Décider d’un traitement, suivre l’infestation', en: 'Decide on treatment, monitor infestation' } },
  { code: 'copro_coccidia', group: 'parasites', species: ['ovine', 'caprine'], default: true, label: { fr: 'Coproscopie — coccidies (OoPG)', en: 'Faecal count — coccidia (OPG)' }, hint: { fr: 'Agneaux et chevreaux, diarrhées', en: 'Lambs and kids, diarrhoea' } },
  { code: 'coproculture', group: 'parasites', species: ['ovine', 'caprine'], label: { fr: 'Coproculture (identification des larves, dont Haemonchus)', en: 'Larval culture (larvae identification, incl. Haemonchus)' }, hint: { fr: 'Savoir quels vers dominent', en: 'Know which worms dominate' } },
  { code: 'fecrt', group: 'parasites', species: ['ovine', 'caprine'], default: true, label: { fr: 'Test d’efficacité du vermifuge (réduction d’excrétion, J0/J14)', en: 'Dewormer efficacy test (faecal egg count reduction, D0/D14)' }, hint: { fr: 'Détecter une résistance', en: 'Detect resistance' } },
  { code: 'famacha', group: 'parasites', species: ['ovine', 'caprine'], default: true, label: { fr: 'FAMACHA / examen « 5 points »', en: 'FAMACHA / “5-point check”' }, hint: { fr: 'Anémie (Haemonchus)', en: 'Anaemia (Haemonchus)' } },
  { code: 'hematocrit', group: 'parasites', species: ['ovine', 'caprine'], label: { fr: 'Hématocrite', en: 'Packed cell volume' }, hint: { fr: 'Mesure de l’anémie', en: 'Anaemia measurement' } },
  { code: 'fasciola', group: 'parasites', species: ['ovine', 'caprine'], label: { fr: 'Grande douve (coproscopie ou sérologie)', en: 'Liver fluke (faecal test or serology)' }, hint: { fr: 'Zones humides', en: 'Wet areas' } },
  { code: 'lungworm', group: 'parasites', species: ['ovine', 'caprine'], label: { fr: 'Strongles respiratoires (méthode de Baermann)', en: 'Lungworms (Baermann method)' }, hint: { fr: 'Toux', en: 'Coughing' } },
  { code: 'skin_scraping', group: 'parasites', species: ['ovine', 'caprine'], label: { fr: 'Raclage cutané (gale, teigne)', en: 'Skin scraping (mange, ringworm)' }, hint: { fr: 'Démangeaisons, perte de laine ou de poils', en: 'Itching, wool or hair loss' } },
  // Avortements et reproduction
  { code: 'brucellosis', group: 'repro', species: ['ovine', 'caprine'], label: { fr: 'Brucellose (sérologie)', en: 'Brucellosis (serology)' }, hint: { fr: 'Dépistage réglementaire, avortements', en: 'Regulatory screening, abortions' } },
  { code: 'q_fever', group: 'repro', species: ['ovine', 'caprine'], label: { fr: 'Fièvre Q (Coxiella — sérologie, PCR)', en: 'Q fever (Coxiella — serology, PCR)' }, hint: { fr: 'Avortements ; transmissible à l’humain', en: 'Abortions; transmissible to humans' } },
  { code: 'chlamydia', group: 'repro', species: ['ovine', 'caprine'], label: { fr: 'Chlamydiose', en: 'Chlamydiosis (enzootic abortion)' }, hint: { fr: 'Avortements', en: 'Abortions' } },
  { code: 'toxoplasma', group: 'repro', species: ['ovine', 'caprine'], label: { fr: 'Toxoplasmose', en: 'Toxoplasmosis' }, hint: { fr: 'Avortements, momifications', en: 'Abortions, mummified foetuses' } },
  { code: 'border_disease', group: 'repro', species: ['ovine'], label: { fr: 'Border disease (pestivirus)', en: 'Border disease (pestivirus)' }, hint: { fr: 'Agneaux chétifs, tremblants', en: 'Weak, trembling lambs' } },
  { code: 'abortion_panel', group: 'repro', species: ['ovine', 'caprine'], label: { fr: 'Bilan avortement (avorton, placenta, sang)', en: 'Abortion panel (foetus, placenta, blood)' }, hint: { fr: 'Plusieurs avortements', en: 'Several abortions' } },
  // Maladies chroniques
  { code: 'maedi_visna', group: 'chronic', species: ['ovine'], label: { fr: 'Visna-Maedi (sérologie)', en: 'Maedi-Visna (serology)' }, hint: { fr: 'Amaigrissement, difficultés respiratoires', en: 'Wasting, breathing difficulties' } },
  { code: 'caev', group: 'chronic', species: ['caprine'], label: { fr: 'CAEV — arthrite-encéphalite caprine (sérologie)', en: 'CAEV — caprine arthritis-encephalitis (serology)' }, hint: { fr: 'Gros genoux, mamelle dure', en: 'Swollen knees, hard udder' } },
  { code: 'paratuberculosis', group: 'chronic', species: ['ovine', 'caprine'], label: { fr: 'Paratuberculose', en: 'Paratuberculosis (Johne’s disease)' }, hint: { fr: 'Amaigrissement malgré l’appétit', en: 'Wasting despite appetite' } },
  { code: 'cla', group: 'chronic', species: ['ovine', 'caprine'], label: { fr: 'Lymphadénite caséeuse (abcès)', en: 'Caseous lymphadenitis (abscesses)' }, hint: { fr: 'Abcès des ganglions', en: 'Lymph node abscesses' } },
  { code: 'scrapie_genotype', group: 'chronic', species: ['ovine'], label: { fr: 'Génotypage tremblante (PrP)', en: 'Scrapie genotyping (PrP)' }, hint: { fr: 'Choix des béliers', en: 'Ram selection' } },
  // Lait et mamelle
  { code: 'cmt', group: 'udder', species: ['ovine', 'caprine'], label: { fr: 'Test de mammite (CMT)', en: 'Mastitis test (CMT)' }, hint: { fr: 'Mamelle chaude, lait anormal', en: 'Hot udder, abnormal milk' } },
  { code: 'milk_bacterio', group: 'udder', species: ['ovine', 'caprine'], label: { fr: 'Bactériologie du lait + antibiogramme', en: 'Milk bacteriology + antibiogram' }, hint: { fr: 'Choisir le bon antibiotique', en: 'Choose the right antibiotic' } },
  { code: 'somatic_cells', group: 'udder', species: ['caprine', 'ovine'], label: { fr: 'Comptage des cellules du lait', en: 'Milk somatic cell count' }, hint: { fr: 'Animaux traits', en: 'Milked animals' } },
  { code: 'mycoplasma', group: 'udder', species: ['caprine', 'ovine'], label: { fr: 'Agalactie contagieuse (mycoplasmes)', en: 'Contagious agalactia (mycoplasma)' }, hint: { fr: 'Mamelle, articulations, yeux', en: 'Udder, joints, eyes' } },
  // Nutrition et métabolisme
  { code: 'minerals', group: 'nutrition', species: ['ovine', 'caprine'], label: { fr: 'Bilan oligo-éléments (sélénium, cuivre, iode, zinc)', en: 'Trace element panel (selenium, copper, iodine, zinc)' }, hint: { fr: 'Carences, troubles de croissance', en: 'Deficiencies, poor growth' } },
  { code: 'ketones', group: 'nutrition', species: ['ovine', 'caprine'], label: { fr: 'Corps cétoniques (toxémie de gestation)', en: 'Ketones (pregnancy toxaemia)' }, hint: { fr: 'Fin de gestation', en: 'Late pregnancy' } },
  { code: 'biochemistry', group: 'nutrition', species: ['ovine', 'caprine'], label: { fr: 'Biochimie sanguine (calcium, protéines, foie, rein)', en: 'Blood biochemistry (calcium, proteins, liver, kidney)' }, hint: { fr: 'Bilan général', en: 'General check-up' } },
  { code: 'colostrum', group: 'nutrition', species: ['ovine', 'caprine'], label: { fr: 'Qualité du colostrum (réfractomètre Brix)', en: 'Colostrum quality (Brix refractometer)' }, hint: { fr: 'Avant ou à la mise bas', en: 'Before or at birth' } },
  // Diagnostic
  { code: 'necropsy', group: 'diagnosis', species: ['ovine', 'caprine'], label: { fr: 'Autopsie', en: 'Necropsy' }, hint: { fr: 'Comprendre une mortalité', en: 'Understand a death' } },
  { code: 'bacterio', group: 'diagnosis', species: ['ovine', 'caprine'], label: { fr: 'Bactériologie + antibiogramme', en: 'Bacteriology + antibiogram' }, hint: { fr: 'Infection persistante', en: 'Persistent infection' } },
  { code: 'blood_count', group: 'diagnosis', species: ['ovine', 'caprine'], label: { fr: 'Numération formule sanguine', en: 'Complete blood count' }, hint: { fr: 'Bilan général', en: 'General check-up' } },
];

export type DewormerDef = { code: string; family: string; label: string; targets: L; note?: L; brands?: string[] };
// Molécules (dénomination commune), regroupées par famille, avec quelques noms commerciaux courants (liste indicative :
// vérifier la composition sur la notice ; l'éleveur peut saisir tout autre nom).
export const DEWORMERS: DewormerDef[] = [
  { code: 'albendazole', family: 'benzimidazoles', label: 'Albendazole', targets: { fr: 'Strongles, ténias, douve adulte', en: 'Strongyles, tapeworms, adult fluke' }, note: { fr: 'Contre-indiqué pendant le premier tiers de la gestation', en: 'Contraindicated during the first third of pregnancy' }, brands: ['Valbazen'] },
  { code: 'fenbendazole', family: 'benzimidazoles', label: 'Fenbendazole', targets: { fr: 'Strongles, ténias', en: 'Strongyles, tapeworms' }, brands: ['Panacur'] },
  { code: 'oxfendazole', family: 'benzimidazoles', label: 'Oxfendazole', targets: { fr: 'Strongles, ténias', en: 'Strongyles, tapeworms' }, brands: ['Synanthic'] },
  { code: 'mebendazole', family: 'benzimidazoles', label: 'Mébendazole', targets: { fr: 'Strongles, ténias', en: 'Strongyles, tapeworms' } },
  { code: 'netobimin', family: 'benzimidazoles', label: 'Nétobimin', targets: { fr: 'Strongles, ténias, douve', en: 'Strongyles, tapeworms, fluke' } },
  { code: 'triclabendazole', family: 'benzimidazoles', label: 'Triclabendazole', targets: { fr: 'Grande douve (toutes formes)', en: 'Liver fluke (all stages)' }, brands: ['Fasinex'] },
  { code: 'ivermectin', family: 'macrocyclic_lactones', label: 'Ivermectine', targets: { fr: 'Strongles, œstres, gale', en: 'Strongyles, nasal bots, mange' }, brands: ['Ivomec', 'Oramec'] },
  { code: 'doramectin', family: 'macrocyclic_lactones', label: 'Doramectine', targets: { fr: 'Strongles, œstres, gale', en: 'Strongyles, nasal bots, mange' }, brands: ['Dectomax'] },
  { code: 'moxidectin', family: 'macrocyclic_lactones', label: 'Moxidectine', targets: { fr: 'Strongles (action prolongée), gale', en: 'Strongyles (persistent action), mange' }, brands: ['Cydectine'] },
  { code: 'eprinomectin', family: 'macrocyclic_lactones', label: 'Éprinomectine', targets: { fr: 'Strongles', en: 'Strongyles' }, brands: ['Eprinex'] },
  { code: 'levamisole', family: 'imidazothiazoles', label: 'Lévamisole', targets: { fr: 'Strongles digestifs et respiratoires', en: 'Gut and lung strongyles' }, brands: ['Capizol'] },
  { code: 'closantel', family: 'salicylanilides', label: 'Closantel', targets: { fr: 'Haemonchus, douve, œstres', en: 'Haemonchus, fluke, nasal bots' }, brands: ['Seponver'] },
  { code: 'rafoxanide', family: 'salicylanilides', label: 'Rafoxanide', targets: { fr: 'Haemonchus, douve', en: 'Haemonchus, fluke' } },
  { code: 'nitroxinil', family: 'other', label: 'Nitroxinil', targets: { fr: 'Haemonchus, douve', en: 'Haemonchus, fluke' }, brands: ['Dovenix'] },
  { code: 'monepantel', family: 'aad', label: 'Monépantel', targets: { fr: 'Strongles digestifs (dont souches résistantes)', en: 'Gut strongyles (incl. resistant strains)' }, brands: ['Zolvix'] },
  { code: 'derquantel_abamectin', family: 'spiroindoles', label: 'Derquantel + abamectine', targets: { fr: 'Strongles digestifs (dont souches résistantes)', en: 'Gut strongyles (incl. resistant strains)' }, brands: ['Startect'] },
  { code: 'closantel_mebendazole', family: 'other', label: 'Closantel + mébendazole', targets: { fr: 'Strongles digestifs (dont Haemonchus), grande douve, ténias', en: 'Gut strongyles (incl. Haemonchus), liver fluke, tapeworms' }, brands: ['Supaverm'] },
  { code: 'praziquantel', family: 'other', label: 'Praziquantel', targets: { fr: 'Ténias (Moniezia)', en: 'Tapeworms (Moniezia)' }, brands: ['Cestocur'] },
  { code: 'diclazuril', family: 'anticoccidials', label: 'Diclazuril', targets: { fr: 'Coccidies', en: 'Coccidia' }, brands: ['Vecoxan'] },
  { code: 'toltrazuril', family: 'anticoccidials', label: 'Toltrazuril', targets: { fr: 'Coccidies', en: 'Coccidia' }, brands: ['Baycox'] },
];
export const DEWORMER_FAMILIES: Record<string, L> = {
  benzimidazoles: { fr: 'Benzimidazoles (« blancs »)', en: 'Benzimidazoles (“white drenches”)' },
  macrocyclic_lactones: { fr: 'Lactones macrocycliques', en: 'Macrocyclic lactones' },
  imidazothiazoles: { fr: 'Imidazothiazoles (« jaunes »)', en: 'Imidazothiazoles (“yellow drenches”)' },
  salicylanilides: { fr: 'Salicylanilides', en: 'Salicylanilides' },
  aad: { fr: 'Dérivés d’amino-acétonitrile', en: 'Amino-acetonitrile derivatives' },
  spiroindoles: { fr: 'Spiro-indoles', en: 'Spiroindoles' },
  anticoccidials: { fr: 'Anticoccidiens', en: 'Anticoccidials' },
  other: { fr: 'Autres', en: 'Others' },
};

export type SupplementDef = { code: string; label: L; hint: L; days?: number; warn?: L };
export const SUPPLEMENTS: SupplementDef[] = [
  { code: 'cmv', label: { fr: 'Complément minéral vitaminé (CMV)', en: 'Mineral-vitamin supplement' }, hint: { fr: 'Ration ou à volonté', en: 'In ration or free access' }, days: 30 },
  { code: 'lick_block', label: { fr: 'Pierre ou seau à lécher', en: 'Lick block or tub' }, hint: { fr: 'À volonté', en: 'Free access' }, days: 30 },
  { code: 'vit_ad3e', label: { fr: 'Vitamines A, D3, E', en: 'Vitamins A, D3, E' }, hint: { fr: 'Fin de gestation, croissance', en: 'Late pregnancy, growth' }, days: 1 },
  { code: 'selenium_vite', label: { fr: 'Sélénium + vitamine E', en: 'Selenium + vitamin E' }, hint: { fr: 'Myopathie des agneaux ; sur avis du vétérinaire', en: 'White muscle disease; on veterinary advice' }, days: 1 },
  { code: 'calcium', label: { fr: 'Calcium / phosphore', en: 'Calcium / phosphorus' }, hint: { fr: 'Fin de gestation, lactation', en: 'Late pregnancy, lactation' }, days: 14 },
  { code: 'magnesium', label: { fr: 'Magnésium', en: 'Magnesium' }, hint: { fr: 'Mise à l’herbe, lactation', en: 'Turnout, lactation' }, days: 14 },
  { code: 'iodine', label: { fr: 'Iode', en: 'Iodine' }, hint: { fr: 'Zones carencées, goitre', en: 'Deficient areas, goitre' }, days: 30 },
  { code: 'propylene_glycol', label: { fr: 'Propylène glycol (énergie)', en: 'Propylene glycol (energy)' }, hint: { fr: 'Toxémie de gestation ; sur avis du vétérinaire', en: 'Pregnancy toxaemia; on veterinary advice' }, days: 5 },
  { code: 'vit_b1', label: { fr: 'Vitamine B1 (thiamine)', en: 'Vitamin B1 (thiamine)' }, hint: { fr: 'Troubles nerveux ; sur avis du vétérinaire', en: 'Nervous signs; on veterinary advice' }, days: 3 },
  { code: 'vit_b12_cobalt', label: { fr: 'Vitamine B12 / cobalt', en: 'Vitamin B12 / cobalt' }, hint: { fr: 'Retard de croissance', en: 'Poor growth' }, days: 1 },
  { code: 'iron', label: { fr: 'Fer', en: 'Iron' }, hint: { fr: 'Anémie (après vermifuge)', en: 'Anaemia (after deworming)' }, days: 1 },
  { code: 'copper', label: { fr: 'Cuivre', en: 'Copper' }, hint: { fr: 'Caprins seulement, sur avis du vétérinaire', en: 'Goats only, on veterinary advice' }, warn: { fr: 'Toxique pour les ovins', en: 'Toxic to sheep' } },
  { code: 'probiotics', label: { fr: 'Levures / probiotiques', en: 'Yeasts / probiotics' }, hint: { fr: 'Transition alimentaire, rumen', en: 'Feed transition, rumen' }, days: 21 },
  { code: 'electrolytes', label: { fr: 'Réhydratant (électrolytes)', en: 'Oral rehydration (electrolytes)' }, hint: { fr: 'Diarrhée des jeunes', en: 'Diarrhoea in young animals' }, days: 3 },
  { code: 'colostrum', label: { fr: 'Colostrum ou substitut', en: 'Colostrum or replacer' }, hint: { fr: 'Nouveau-nés', en: 'Newborns' }, days: 1 },
  { code: 'energy_drench', label: { fr: 'Drench énergétique', en: 'Energy drench' }, hint: { fr: 'Animaux faibles', en: 'Weak animals' }, days: 3 },
];

export const TREATMENT_KINDS = ['dewormer', 'anticoccidial', 'antibiotic', 'anti_inflammatory', 'vaccine', 'supplement', 'external_parasites', 'other'] as const;
export const ANALYSIS_CODES = new Set(ANALYSES.map((a) => a.code));
export const DEFAULT_ANALYSES = ANALYSES.filter((a) => a.default).map((a) => a.code);
