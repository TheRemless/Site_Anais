// Radeaux privés (grille du 27.11.2026) : un prix pour tout le radeau selon la taille du groupe, avec ou sans repas. Une seule règle pour
// tous les chemins qui proposent un prix (message du site, page du carnet, message libre, compte corrigé à la main, carte de l'Assistant) :
// jamais un prix faux sans avertissement, jamais l'autre formule de repas quand le message la précise.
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
export function repasDemande(texte) {
  const t = ` ${sansAcc(texte).replace(/[-'’]/g, " ")} `;
  if (AU_CHOIX.test(t)) return "";
  const reste = t.replace(REFUS, " ");
  const sans = reste !== t;
  const avec = VOULU.test(reste);
  return sans === avec ? "" : sans ? "sans" : "avec";
}
// Le repas d'un service d'un message libre : sa phrase d'abord. À défaut le reste du message, seulement s'il ne parle que d'une sorte de
// radeau, et c'est signalé (`doute`) : le repas d'un autre service ne passe jamais en silence.
const SORTES = [/\b(?:fishing|peche)\b/, /\b(?:sunset|coucher)\b/, /\b(?:sunrise|lever)\b/];
export function repasLibre(phrase, message = "") {
  const dit = repasDemande(phrase);
  if (dit) return { repas: dit, doute: "" };
  const t = sansAcc(message);
  const repas = SORTES.filter((x) => x.test(t)).length <= 1 ? repasDemande(message) : "";
  return { repas, doute: repas ? "radeau_repas" : "" };
}

// ---- Les âges des enfants d'un message libre ----------------------------------------------------------------------------------
const MOT_ENFANT = /\b(?:child(?:ren)?|kids?|enfants?|son|daughter|boy|girl|toddler|fils|fille|teens?|teenagers?|ados?)\b/;
// Des adolescents ne sont pas comptés par la lecture du message (« 1 child and 2 teenagers ») : toujours à vérifier.
const MOT_ADO = /\b(?:teens?|teenagers?|ados?|adolescents?)\b/;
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

// Le groupe d'un radeau pour un message libre. `enfants` : le compte affiché (peut-être corrigé à la main) ; `lus` : celui que le message
// donne. Un compte corrigé fait foi (les bébés ont leur propre case). Sinon les âges du message disent qui compte ; sans eux, tout enfant
// compte et c'est dit.
export function groupeLibre({ adultes = 0, enfants = 0, bebes = 0, lus = 0, texte = "" }) {
  const doutes = [];
  const t = sansAcc(texte);
  let comptes = enfants;
  if (enfants === lus) {
    if (enfants > 0) {
      const ages = agesLibres(texte);
      if (ages.length === enfants) comptes = ages.filter((a) => a >= 3).length;
      else doutes.push("radeau_ages");
    } else if (!bebes && MOT_ENFANT.test(t)) doutes.push("radeau_ages");
    // « 4 people including 1 baby » : le total lu comme adultes compte aussi le bébé. Des adolescents : non comptés.
    if (!doutes.length && (MOT_ADO.test(t) || (bebes && !/\badult/.test(t)))) doutes.push("radeau_ages");
  }
  // Sans adultes lus (« me, my husband and 2 children »), le groupe n'est pas connu.
  if (!adultes) doutes.push("radeau_personnes");
  return { groupe: (adultes || (comptes ? 0 : 1)) + comptes, doutes };
}

// ---- La règle, appliquée aux propositions -------------------------------------------------------------------------------------
const hors = (groupe, t) => (groupe > MAXIMUM.get(t.page) ? "groupe_hors_tranche" : groupe < t.min || groupe > t.max ? "radeau_autre_tranche" : "");
const avertie = (offre, codes) => {
  if (offre.avertissement === "sur_place") return offre;
  const [premier = "", ...aussi] = codes.filter(Boolean);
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
// et un avertissement sur tout ce qui n'est pas sûr. Les autres offres ne bougent pas.
export function reglerRadeaux(offres, { groupe, repas = "", doutes = [], construire }) {
  const infos = offres.map((o) => (o.genre === "prestation" ? tarifRadeau(o.source) : null));
  const premier = infos.findIndex(Boolean);
  if (premier < 0) return offres;
  const pages = [...new Set(infos.filter(Boolean).map((t) => t.page))];
  const voulue = (t) => !repas || !t.repas || t.repas === repas;
  const bloc = pages.flatMap((page) => {
    const presentes = offres.map((o, i) => ({ o, t: infos[i] })).filter((x) => x.t && x.t.page === page);
    const manquantes = TARIFS_RADEAU.filter((t) => t.page === page && voulue(t) && !presentes.some((x) => x.t === t))
      .map((t) => ({ t, o: construire ? construire(t, presentes[0].o) : null }))
      .filter((x) => x.o);
    return [...presentes.filter((x) => voulue(x.t)), ...manquantes]
      .map((x) => ({ ...x, cle: [groupe >= x.t.min && groupe <= x.t.max ? 0 : 1, x.t.rang, groupe > MAXIMUM.get(page) ? -x.t.min : x.t.min] }))
      .sort((a, b) => a.cle[0] - b.cle[0] || a.cle[1] - b.cle[1] || a.cle[2] - b.cle[2])
      .map(({ o, t }) => avertie(o, [hors(groupe, t), !repas && t.repas ? "radeau_repas" : "", ...doutes]));
  });
  return [...offres.slice(0, premier), ...bloc, ...offres.slice(premier).filter((_, i) => !infos[premier + i])];
}
