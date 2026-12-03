// Radeaux privés (grille du 27.11.2026) : un prix pour tout le radeau selon la taille du groupe, avec ou sans repas. Une seule règle pour
// tous les chemins qui proposent un prix (message du site, page du carnet, message libre, compte corrigé à la main, carte de l'Assistant) :
// jamais un prix faux sans avertissement. Message libre : la lecture par mots ne peut pas tout comprendre, tout radeau proposé porte donc
// toujours « vérifiez la taille du groupe et le repas » (seconde relecture de la PR 467), et le repas n'écarte une formule que si la
// proposition qui le nomme le dit sans équivoque.
// Logique pure, testée par tests/gestion-radeaux-matrice.test.js.
import { PRODUITS_SITE } from "./site-produits.mjs";
import { cleTexte } from "./carnet-ages.mjs";
import { sansAcc } from "./demande-base.mjs";

// Un radeau se reconnaît à l'option du site qui dit `groupeDes` ; ses lignes sont les tranches « N to M people ».
// `repas` : « avec » ou « sans » quand la sortie vend les deux formules, vide sinon. `rang` : place de l'option sur la page (avec repas d'abord).
const SANS_REPAS = /\bwithout\b/i;
export const TARIFS_RADEAU = PRODUITS_SITE.flatMap((p) => {
  const options = p.options.filter((o) => o.groupeDes !== undefined);
  const deux = options.some((o) => SANS_REPAS.test(o.titre));
  return options.flatMap((o, rang) =>
    (o.tarifs || []).flatMap((t) => {
      const m = /^(\d+) to (\d+) people$/i.exec(t.ligne);
      const repas = deux ? (SANS_REPAS.test(o.titre) ? "sans" : "avec") : "";
      return m ? [{ page: p.id, option: o.id, rang, repas, min: Number(m[1]), max: Number(m[2]), prestation: t.prestation, libelle: t.libelle }] : [];
    })
  );
});
const PAR_ID = new Map(TARIFS_RADEAU.map((t) => [t.prestation, t]));
const PAR_LIBELLE = new Map(TARIFS_RADEAU.map((t) => [cleTexte(t.libelle), t]));
const MAXIMUM = new Map(TARIFS_RADEAU.map((t) => [t.page, Math.max(...TARIFS_RADEAU.filter((x) => x.page === t.page).map((x) => x.max))]));

// La tranche de radeau d'un tarif du catalogue (identifiant, copie d'une autre entreprise, sinon libellé exact), ou null.
export const tarifRadeau = (p) =>
  p ? PAR_ID.get(p.id) || PAR_ID.get(p.details && p.details.copie_de) || PAR_LIBELLE.get(cleTexte(p.libelle_en)) || PAR_LIBELLE.get(cleTexte(p.libelle)) || null : null;
export const formuleRadeau = (page, option) => {
  const t = TARIFS_RADEAU.find((x) => x.page === page && x.option === option);
  return t ? t.repas : null;
};

// ---- Le repas que le message demande : « avec », « sans », ou vide quand il ne le dit pas (ou dit les deux) -------------------------
const PLATS = "(?:lunch|dinner|meals?|food|repas|dejeuner|diner|sea ?food)";
// Ce qui se refuse est un repas : « no seafood » (un goût) ou « no food allergies » ne disent pas « sans repas ».
const PLATS_REFUSES = "(?:lunch|dinner|meals?|food(?!\\s+(?:allerg|restriction|intoleran|preference|problem))|repas|dejeuner|diner)";
const LIAISONS = "(?:\\s+(?:a|an|the|any|our|fresh|sea ?food|le|la|les|un|une|de|des))*";
// « with or without lunch », « lunch or without? » : la question reste ouverte.
const AU_CHOIX = /\b(?:with|avec)\b[^.!?\n]{0,24}\b(?:or|ou|and|et)\s+(?:without|sans)\b|\b(?:without|sans)\b[^.!?\n]{0,24}\b(?:or|ou)\s+(?:with|avec)\b/;
const REFUS = new RegExp(
  `\\b(?:without|no need (?:for|of)|no|sans|pas de|pas besoin d[e']?|aucun|(?:don ?t|do not|not) (?:want|need|wish|include)\\w*|pas (?:inclure|vouloir))${LIAISONS}\\s+${PLATS_REFUSES}\\b|\\b(?:lunch|dinner|meals?|food) (?:is )?not (?:needed|included|wanted)\\b`,
  "g"
);
const VOULU = new RegExp(`\\b(?:with|incl\\w*|avec|plus|and|et)${LIAISONS}\\s+${PLATS}\\b|\\b(?:lunch|dinner|meals?|food|repas|dejeuner|diner) (?:is )?(?:included|compris|inclus)\\b|\\bsea ?food (?:lunch|dinner)\\b`);
// La négation ne se cherche que dans la proposition qui nomme un repas : « no kids » ou « we do not know our hotel » ne disent rien du
// repas. Une proposition s'arrête à la virgule, au point et au point-virgule ; une question garde sa réponse (« dinner? no thanks »).
const PROPOSITIONS = /[.!;,\n]+/;
const REPAS_NOMME = new RegExp(`\\b(?:${PLATS_REFUSES}|sea ?food)\\b`);
// « dont » n'est une négation anglaise que devant un verbe ; en français il compte (« 4 personnes dont 1 bébé »).
const NEGATION = /\b(?:not|no|non|pas|never|jamais|without|sans|cannot|dont (?=want|need|wish|think|like|mind)|doesnt|didnt|wont|cant|isnt|(?:don|doesn|didn|won|wouldn|can|couldn|isn|aren|wasn|shouldn|haven) t)\b/;
// Une proposition : un refus compris (« without lunch ») que rien n'y renverse (négation avant lui, « avec » ailleurs), un « avec » sans
// négation, ou une question ouverte (« not with dinner », « not without dinner »).
function lireProposition(p) {
  const refus = new RegExp(REFUS.source).exec(p);
  const reste = p.replace(REFUS, " ");
  if (refus) return NEGATION.test(p.slice(0, refus.index)) || VOULU.test(reste) ? { ouvert: true } : { sans: true };
  return NEGATION.test(p) ? { ouvert: true } : { avec: VOULU.test(p) };
}
// `repas` : la formule qui reste seule ; `tete` : « sans » quand un refus explicite doit passer devant, même si une autre proposition laisse
// la question ouverte ; `ouvert` : une proposition ne se comprend pas.
function lireRepas(texte) {
  const t = ` ${sansAcc(texte).replace(/[-'’]/g, " ")} `;
  const vide = { repas: "", tete: "", ouvert: true };
  if (AU_CHOIX.test(t)) return vide;
  const lues = t.split(PROPOSITIONS).filter((p) => REPAS_NOMME.test(p)).map((p) => lireProposition(` ${p} `));
  const [sans, avec, ouvert] = ["sans", "avec", "ouvert"].map((cle) => lues.some((x) => x[cle]));
  if (sans && avec) return vide;
  if (sans) return { repas: ouvert ? "" : "sans", tete: "sans", ouvert };
  return { repas: avec && !ouvert ? "avec" : "", tete: "", ouvert };
}
export const repasDemande = (texte) => lireRepas(texte).repas;
// Le repas d'un service d'un message libre. Un message qui ne parle que d'une sorte de radeau se lit en entier : la coupe en services
// retire les virgules, qui séparent les propositions. Sinon la phrase du service. Une proposition non comprise ailleurs dans le message
// laisse les deux formules.
const SORTES = [/\b(?:fishing|peche)\b/, /\b(?:sunset|coucher)\b/, /\b(?:sunrise|lever)\b/];
export function repasLibre(phrase, message = "") {
  const rien = { repas: "", tete: "" };
  const tout = lireRepas(message || phrase);
  const ici = lireRepas(phrase);
  const seule = SORTES.filter((x) => x.test(sansAcc(message))).length <= 1;
  const lu = seule && (tout.repas || tout.tete) ? tout : ici.repas || ici.tete || ici.ouvert ? ici : seule ? tout : rien;
  if (lu.tete === "sans") return { repas: lu.repas, tete: lu.tete };
  return tout.ouvert && !tout.tete ? rien : { repas: lu.repas, tete: "" };
}

// ---- Les âges des enfants d'un message libre ----------------------------------------------------------------------------------
const MOT_ENFANT = /\b(?:child(?:ren)?|kids?|enfants?|son|daughter|boy|girl|toddler|fils|fille|teens?|teenagers?|ados?)\b/;
const LISTE = "\\d{1,2}(?:\\s*(?:,|and|et|&|\\/)\\s*\\d{1,2})*";
const MOTIFS_AGES = [
  [new RegExp(`\\b(?:aged?|ages)(?:\\s+de)?\\s*:?\\s*(${LISTE})(?!\\d|\\s*(?:months?|mois))`, "g"), 1],
  [new RegExp(`(?<!il y a |depuis )\\b(${LISTE})(?:\\s*-\\s*|\\s*)(?:years?[ -]old|yrs?[ -]old|years? of age|yo\\b|y\\.o\\.?|ans\\b)`, "g"), 1],
  [new RegExp(`\\b(?:child(?:ren)?|kids?|enfants?)\\s*\\(\\s*(?:de\\s+)?(${LISTE})\\s*\\)`, "g"), 1],
  [/\b(\d{1,2})[ -]?(?:months?|mois)\b/g, 12],
];
// Les âges dits dans les phrases qui parlent d'enfants ; chaque nombre ne compte qu'une fois.
export function agesLibres(texte) {
  const ages = [];
  for (const phrase of sansAcc(texte).split(/(?<=[!?\n])|(?<=\.)\s+/)) {
    if (!MOT_ENFANT.test(phrase) && !/\b(?:baby|babies|bebes?|infants?)\b/.test(phrase)) continue;
    const vus = new Map();
    for (const [motif, diviseur] of MOTIFS_AGES) {
      for (const m of phrase.matchAll(motif)) {
        const debut = m.index + m[0].indexOf(m[1]);
        for (const n of m[1].matchAll(/\d{1,2}/g)) if (!vus.has(debut + n.index)) vus.set(debut + n.index, Math.floor(Number(n[0]) / diviseur));
      }
    }
    // Un âge d'adulte dans la même phrase n'est pas celui d'un enfant.
    ages.push(...[...vus.values()].filter((a) => a <= 17));
  }
  return ages;
}

// Le groupe d'un radeau pour un message libre, qui choisit la tranche mise en tête (toujours avertie). `enfants` : le compte affiché
// (peut-être corrigé à la main) ; `lus` : celui que le message donne. Un compte corrigé fait foi ; sinon les âges du message disent qui
// compte quand il y en a un par enfant.
export function groupeLibre({ adultes = 0, enfants = 0, lus = 0, texte = "" }) {
  const ages = enfants && enfants === lus ? agesLibres(texte) : [];
  const comptes = enfants && ages.length === enfants ? ages.filter((a) => a >= 3).length : enfants;
  return (adultes || (comptes ? 0 : 1)) + comptes;
}

// ---- La règle, appliquée aux propositions -------------------------------------------------------------------------------------
const hors = (groupe, t) => (groupe > MAXIMUM.get(t.page) ? "groupe_hors_tranche" : groupe < t.min || groupe > t.max ? "radeau_autre_tranche" : "");
const avertie = (offre, codes) => {
  const deja = offre.avertissement === "sur_place" ? ["sur_place"] : [];
  const [premier = "", ...aussi] = [...deja, ...codes].filter(Boolean);
  const { aussi: _, ...reste } = offre;
  return { ...reste, avertissement: premier, ...(aussi.length ? { aussi } : {}) };
};
// Carte de l'Assistant (un tarif déjà choisi) : seulement l'avertissement de tranche, rien n'est remplacé.
export function avertirTranche(offre, groupe) {
  const t = offre && offre.genre === "prestation" ? tarifRadeau(offre.source) : null;
  const code = t ? hors(groupe, t) : "";
  return code ? avertie(offre, [code]) : offre;
}

// `offres` : les propositions d'un chemin, avant la coupe. Pour chaque radeau proposé : toutes les tranches de la formule demandée
// (`construire` ajoute celles qui manquent), l'autre formule retirée, la tranche du groupe en tête (au-delà du maximum, la plus grande),
// et un avertissement sur tout ce qui n'est pas sûr ; `libre` (message libre) : sur chaque radeau, sans exception. Les autres offres ne
// bougent pas.
export function reglerRadeaux(offres, { groupe, repas = "", tete = "", doutes = [], libre = false, construire }) {
  const infos = offres.map((o) => (o.genre === "prestation" ? tarifRadeau(o.source) : null));
  const premier = infos.findIndex(Boolean);
  if (premier < 0) return offres;
  const pages = [...new Set(infos.filter(Boolean).map((t) => t.page))];
  const voulue = (t) => !repas || !t.repas || t.repas === repas;
  // Un refus explicite passe devant même quand les deux formules restent proposées.
  const rang = (t) => (tete === "sans" && t.repas ? Number(t.repas !== "sans") : t.rang);
  const bloc = pages.flatMap((page) => {
    const presentes = offres.map((o, i) => ({ o, t: infos[i] })).filter((x) => x.t && x.t.page === page);
    const manquantes = TARIFS_RADEAU.filter((t) => t.page === page && voulue(t) && !presentes.some((x) => x.t === t))
      .map((t) => ({ t, o: construire ? construire(t, presentes[0].o) : null }))
      .filter((x) => x.o);
    return [...presentes.filter((x) => voulue(x.t)), ...manquantes]
      // La tranche du groupe d'abord, dans chaque formule ; au-delà du maximum, la plus grande de chaque formule : les deux restent en vue.
      .map((x) => ({ ...x, cle: groupe > MAXIMUM.get(page) ? [1, -x.t.min, rang(x.t)] : groupe >= x.t.min && groupe <= x.t.max ? [0, rang(x.t), 0] : [1, rang(x.t), x.t.min] }))
      .sort((a, b) => a.cle[0] - b.cle[0] || a.cle[1] - b.cle[1] || a.cle[2] - b.cle[2])
      .map(({ o, t }) => avertie(o, [hors(groupe, t), ...(libre ? ["radeau_libre"] : [!repas && t.repas ? "radeau_repas" : "", ...doutes])]));
  });
  return [...offres.slice(0, premier), ...bloc, ...offres.slice(premier).filter((_, i) => !infos[premier + i])];
}
