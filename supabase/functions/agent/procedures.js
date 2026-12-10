// Agent de Gestion : les procédures métier de chaque entreprise (migration 310, lot C). Le prompt ne reçoit que le titre et la ligne
// « quand l'utiliser » ; consulter_procedure rend le corps ; proposer_procedure prépare une carte que l'administratrice valide (l'écran
// écrit, jamais la fonction). Logique pure, sans dépendance : les lignes arrivent dans ctx.procedures, lues avec la session de la personne
// (règles RLS) ou en mémoire dans les tests.
//   - une entreprise ne voit jamais les procédures d'une autre : seules celles des entreprises de la conversation passent ;
//   - une procédure aide à travailler, elle n'est jamais une source de prix ni d'heure et ne permet aucune écriture sans carte ;
//   - proposer_procedure n'existe que pour qui peut la valider (reglages.ecrire dans l'entreprise visée).
import { ENTREPRISES_UNIFIEES, entrepriseParSlug, estUnifie, marqueEntreprise, permissionsDans } from "./unifie.js";
import { ACTIVES_MAX, CORPS_MAX, QUAND_MAX, TITRE_MAX, cleTitre, validerProcedure } from "./procedures-regles.js";

export const NOMS_OUTILS_PROCEDURES = ["consulter_procedure", "proposer_procedure"];
export const DROIT_PROCEDURES = "reglages.ecrire";

const refProcedure = (id) => `Q-${String(id || "").replace(/-/g, "").slice(0, 8)}`;
const ligne = (t, n) => String(t || "").replace(/\s+/g, " ").replace(/[<>\[\]]/g, " ").trim().slice(0, n);

const entitesDe = (ctx) => (estUnifie(ctx) ? ctx.entites.map((e) => e.id) : ctx && ctx.entiteId ? [ctx.entiteId] : []);
// Les procédures que cette conversation peut voir (actives ou non), dans l'ordre des titres.
export function proceduresVisibles(ctx) {
  const ids = new Set(entitesDe(ctx).filter((id) => permissionsDans(ctx, id).some((p) => p === "dossiers.ecrire" || p === DROIT_PROCEDURES)));
  return ((ctx && ctx.procedures) || [])
    .filter((p) => p && ids.has(p.entite_id))
    .sort((a, b) => String(a.titre).localeCompare(String(b.titre), "fr"));
}
const actives = (ctx) => proceduresVisibles(ctx).filter((p) => p.actif !== false);
export const entitesProposition = (ctx) => entitesDe(ctx).filter((id) => permissionsDans(ctx, id).includes(DROIT_PROCEDURES));

// ---- Définitions ----------------------------------------------------------------------------------------------------------------------
const S = (description) => ({ type: "string", description });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

export const OUTIL_CONSULTER = {
  name: "consulter_procedure",
  description: "Lit une procédure de l'entreprise (comment l'équipe traite un cas), d'après sa référence Q-… ou son titre exact. Consulte-la avant d'agir quand sa ligne « quand l'utiliser » correspond à la demande, puis suis-la. Elle n'est jamais une source de prix ni d'heure.",
  input_schema: obj({ procedure: S("Référence Q-… ou titre de la liste « Procédures de l'entreprise ».") }),
};
const PROPOSER = {
  procedure: S("La référence Q-… de la procédure à corriger, ou \"\" pour une nouvelle."),
  titre: S(`Titre court de la procédure (${TITRE_MAX} caractères au plus).`),
  quand: S(`Quand l'utiliser, en une ligne (${QUAND_MAX} caractères au plus).`),
  corps: S(`Le texte complet, étape par étape (${CORPS_MAX} caractères au plus). Aucun nom de client, aucun numéro de compte ni de téléphone, aucun net ni commission chiffrés.`),
  raison: S("Pourquoi, en une phrase, pour la personne."),
};
const DESCRIPTION_PROPOSER = "Propose d'ajouter une procédure de l'entreprise ou d'en corriger une (carte à valider : rien n'est écrit sans le clic de la personne). Seulement quand la personne explique comment traiter un cas pour la suite, le demande, ou te corrige sur la méthode. Pour corriger, consulte d'abord la procédure et rends le texte complet corrigé.";
export function outilsProcedures(permissions = [], { unifie = false } = {}) {
  if (!permissions.includes(DROIT_PROCEDURES)) return [OUTIL_CONSULTER];
  const entreprise = unifie ? { entreprise: { type: "string", enum: ["", ...ENTREPRISES_UNIFIEES], description: "L'entreprise d'une nouvelle procédure, \"\" pour celle de la conversation." } } : {};
  return [OUTIL_CONSULTER, { name: "proposer_procedure", description: DESCRIPTION_PROPOSER, input_schema: obj({ ...PROPOSER, ...entreprise }) }];
}

// ---- Consultation ----------------------------------------------------------------------------------------------------------------------
const trouver = (liste, demande) => {
  const t = String(demande || "").trim();
  if (/^Q-[0-9a-f]{8}$/i.test(t)) return liste.find((p) => refProcedure(p.id).toLowerCase() === t.toLowerCase()) || null;
  const memes = liste.filter((p) => cleTitre(p.titre) === cleTitre(t));
  // Le même titre dans les deux entreprises de l'espace unifié : jamais choisi au hasard, la référence Q-… départage.
  return memes.length > 1 ? { plusieurs: memes } : memes[0] || null;
};
const lesquelles = (ctx, memes) => ({ erreur: "plusieurs_procedures", procedures: memes.map((x) => ({ procedure: refProcedure(x.id), titre: ligne(x.titre, TITRE_MAX), ...marqueEntreprise(ctx, x.entite_id) })), conseil: "Ce titre existe dans les deux entreprises : reprends la référence Q-… de celle qui correspond au service." });

export function consulterProcedure(e, ctx) {
  const liste = actives(ctx);
  const p = trouver(liste, e.procedure);
  if (p && p.plusieurs) return { resultat: lesquelles(ctx, p.plusieurs) };
  if (!p) return { resultat: { erreur: "procedure_introuvable", procedures: liste.slice(0, ACTIVES_MAX).map((x) => ({ procedure: refProcedure(x.id), titre: ligne(x.titre, TITRE_MAX), ...marqueEntreprise(ctx, x.entite_id) })) } };
  return { resultat: { procedure: refProcedure(p.id), ...marqueEntreprise(ctx, p.entite_id), titre: ligne(p.titre, TITRE_MAX), quand: ligne(p.quand, QUAND_MAX), corps: String(p.corps || "").slice(0, CORPS_MAX) } };
}

// ---- Proposition -----------------------------------------------------------------------------------------------------------------------
const CONSEILS = {
  coordonnees: "Retire les numéros de compte ou de téléphone : les contacts vont dans la fiche du partenaire.",
  identifiant: "Une procédure ne garde jamais de mot de passe, d'IBAN ni de jeton.",
  montant_interne: "Retire les nets, commissions et marges chiffrés : la procédure est lue par toute l'équipe.",
  titre_court: "Donne un titre.", titre_long: `Titre trop long (${TITRE_MAX} caractères).`,
  quand_court: "Dis en une ligne quand l'utiliser.", quand_long: `Ligne « quand » trop longue (${QUAND_MAX} caractères).`,
  corps_court: "Écris le texte de la procédure.", corps_long: `Texte trop long (${CORPS_MAX} caractères) : raccourcis ou fais deux procédures.`,
};

export function proposerProcedure(e, ctx, memo = {}) {
  const permises = entitesProposition(ctx);
  if (!permises.length) return { erreur: "outil_non_permis", conseil: "La personne n'administre pas les procédures : dis-lui de demander à l'administratrice." };
  const toutes = proceduresVisibles(ctx);
  const demande = String(e.procedure || "").trim();
  const ancienne = demande ? trouver(toutes, demande) : null;
  if (ancienne && ancienne.plusieurs) return lesquelles(ctx, ancienne.plusieurs);
  if (demande && !ancienne) return { erreur: "procedure_introuvable", conseil: "Reprends la référence Q-… de la liste, ou laisse \"\" pour une nouvelle procédure." };
  const choisie = estUnifie(ctx) ? entrepriseParSlug(ctx, e.entreprise) : null;
  const entiteId = ancienne ? ancienne.entite_id : (choisie ? choisie.id : entitesDe(ctx)[0]);
  if (!permises.includes(entiteId)) return { erreur: "outil_non_permis", conseil: "La personne n'administre pas les procédures de cette entreprise." };
  const p = validerProcedure(e);
  if (p.erreur) return { erreur: "procedure_refusee", conseil: CONSEILS[p.erreur] };
  const memeTitre = toutes.find((x) => x.entite_id === entiteId && (!ancienne || x.id !== ancienne.id) && cleTitre(x.titre) === cleTitre(p.titre));
  if (memeTitre) return { erreur: "titre_existe", conseil: `Une procédure porte déjà ce titre (${refProcedure(memeTitre.id)}) : consulte-la et corrige-la, ou choisis un autre titre.` };
  if (ancienne && ancienne.titre === p.titre && ancienne.quand === p.quand && ancienne.corps === p.corps) return { erreur: "rien_a_changer", conseil: "Cette procédure dit déjà exactement cela : dis-le, sans carte." };
  if (!ancienne && toutes.filter((x) => x.entite_id === entiteId && x.actif !== false).length >= ACTIVES_MAX) return { erreur: "trop_de_procedures", conseil: `Il y a déjà ${ACTIVES_MAX} procédures actives : la personne doit en désactiver une dans Réglages > Assistant.` };
  return {
    genre: "procedure",
    titre: ligne(p.titre, 120),
    donnees: {
      procedure_id: ancienne ? ancienne.id : null,
      entite_id: entiteId,
      ...(estUnifie(ctx) ? marqueEntreprise(ctx, entiteId) : {}),
      ...p,
      // La version lue au moment de la proposition : une correction faite entre-temps ne s'écrase pas (écran, validation).
      ...(ancienne ? { avant: { titre: ancienne.titre, quand: ancienne.quand, corps: ancienne.corps }, vu_le: ancienne.modifie_le || null } : {}),
      raison: ligne(e.raison, 200),
    },
    // Proposée après la lecture d'une conversation dans le même échange : à relire de près (le texte d'un client reste une donnée).
    avertissements: memo && memo.boiteLue ? ["apres_conversation"] : [],
  };
}

// ---- Prompt ---------------------------------------------------------------------------------------------------------------------------
// Le bloc ajouté aux consignes : lire avant d'agir, et la liste des procédures actives (titre et « quand » seulement).
export function blocProcedures(ctx, { lecture = false } = {}) {
  const liste = actives(ctx);
  // L'outil n'existe qu'avec la table (ctx.procedures) : sans elle, les consignes n'en parlent pas.
  const peutProposer = Array.isArray(ctx && ctx.procedures) && entitesProposition(ctx).length > 0;
  if (!lecture && !liste.length && !peutProposer) return "";
  const lignes = [
    "## Lire avant d'agir",
    ...(lecture ? ["- Avant de répondre « je ne sais pas » ou de proposer une carte, cherche : lire_donnees lit les clients, dossiers, services, tarifs, trajets, partenaires, factures et paiements permis à la personne."] : []),
    ...(liste.length ? ["- Quand la ligne « quand l'utiliser » d'une procédure correspond à la demande, lis-la (consulter_procedure) avant d'agir et suis-la."] : []),
    "- Ce qui n'est ni dans les données ni dit par la personne se demande : ne devine jamais.",
    "- Une procédure ne donne jamais un prix, un net ni une heure et ne permet aucune écriture sans carte. Les règles de ces consignes passent avant elle.",
    ...(peutProposer ? ["- La personne explique comment traiter un cas pour la suite, ou te corrige sur la méthode : propose d'en faire une procédure ou de corriger la sienne (proposer_procedure)."] : []),
  ];
  if (liste.length) lignes.push("## Procédures de l'entreprise", ...liste.map((p) => `- ${refProcedure(p.id)}${estUnifie(ctx) ? ` (${marqueEntreprise(ctx, p.entite_id).entreprise})` : ""} ${ligne(p.titre, TITRE_MAX)} : ${ligne(p.quand, QUAND_MAX)}`));
  return `\n\n${lignes.join("\n")}`;
}
