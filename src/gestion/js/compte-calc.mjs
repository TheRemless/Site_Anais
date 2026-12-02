// Compte de la personne connectée et comptes de l'équipe (lot D, 17.11.2026) : la logique pure, sans DOM, testée dans tests/gestion-lot-d-autonomie.test.js.
import { tr, N_, trDans, langueActive, estLangue } from "./i18n.mjs";
import { EN_NEUTRE } from "./i18n-en-neutre.mjs";
import { libelleAdmin, LIBELLE_ADMIN_NEUTRE, LIBELLES_ADMIN_TRADUITS } from "./noms-calc.mjs";

// Retour d'un lien envoyé par l'outil ou par Supabase : invitation, mot de passe oublié. Le lien ramène sur l'outil avec, après le #,
// « type=invite » ou « type=recovery » (la bibliothèque ouvre alors la session et efface ce morceau), ou une erreur (« error_code=otp_expired »).
// Lu avant que la bibliothèque ne l'efface. Renvoie { type: "invite" | "recovery" | null, erreur: "expire" | "refuse" | null }.
export function lireRetourLien(hash) {
  const brut = String(hash || "").replace(/^#/, "");
  if (!/(^|&)(type|error|error_code)=/.test(brut)) return { type: null, erreur: null };
  const p = new URLSearchParams(brut);
  if (p.get("error") || p.get("error_code")) return { type: null, erreur: /expired/i.test(`${p.get("error_code")} ${p.get("error_description")}`) ? "expire" : "refuse" };
  const type = p.get("type");
  return { type: type === "invite" || type === "recovery" ? type : null, erreur: null };
}

// Douze depuis la migration 247, pour les nouveaux mots de passe seulement : la connexion ne contrôle aucune longueur, un compte existant garde
// le sien tant qu'il ne le change pas.
export const LONGUEUR_MIN_MOT_DE_PASSE = 12;
// Contrôle d'un nouveau mot de passe avant l'envoi. Renvoie null si tout va bien, sinon le texte à afficher (à traduire avec tr).
export function erreurMotDePasse(nouveau, confirmation) {
  const n = String(nouveau || "");
  if (n.length < LONGUEUR_MIN_MOT_DE_PASSE) return N_("Au moins 12 caractères.");
  if (/^\s|\s$/.test(n)) return N_("Pas d'espace au début ni à la fin.");
  if (n !== String(confirmation || "")) return N_("Les deux mots de passe ne sont pas identiques.");
  return null;
}

// Ce qu'un mot de passe vaut à peu près, pour conseiller pendant la saisie : { niveau de 0 à 4, texte à traduire avec tr }. Une estimation faite
// ici, sans envoyer le mot de passe ailleurs. Les suites du clavier, les répétitions, l'année et le nom de l'adresse ne comptent presque pas.
const FACILES = /azerty|qwerty|qwertz|asdf|motdepasse|password|passwort|bonjour|welcome|gestion|voyage|travel|admin|soleil|(?:0123|1234|2345|3456|4567|5678|6789|abcd)\d*|(?:19|20)\d\d|(.)\1{2,}/gi;
export function robustesse(motDePasse, email = "") {
  const brut = String(motDePasse || "");
  if (brut.length < LONGUEUR_MIN_MOT_DE_PASSE) return { niveau: brut ? 1 : 0, texte: N_("Trop court : douze caractères au moins.") };
  const nom = String(email || "").split("@")[0].toLowerCase();
  let reste = brut.replace(FACILES, "#");
  if (nom.length > 2) reste = reste.replace(new RegExp(nom.replace(/[^a-z0-9]/g, "\\$&"), "gi"), "#");
  const differents = new Set(reste.toLowerCase()).size;
  if (reste.length < 8 || differents < 6) return { niveau: 1, texte: N_("Facile à deviner : évitez les suites, les répétitions, l'année et votre nom.") };
  const genres = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((x) => x.test(reste)).length;
  if (reste.length >= 18 || (reste.length >= 14 && genres >= 3)) return { niveau: 4, texte: N_("Très bon mot de passe.") };
  if (reste.length >= 14 || genres >= 3) return { niveau: 3, texte: N_("Bon mot de passe.") };
  return { niveau: 2, texte: N_("Correct. Un mot de plus le rendrait bien meilleur.") };
}

// Réponses de la fonction « invitation » (supabase/functions/invitation) dites en clair.
export const ERREURS_INVITATION = {
  non_connecte: N_("Votre session a expiré : reconnectez-vous, puis recommencez."),
  droit_manquant: N_("Seule l'administration de l'organisation peut faire ce geste."),
  demande_invalide: N_("La demande est incomplète."),
  action_inconnue: N_("La demande est incomplète."),
  email_invalide: N_("Cette adresse e-mail n'est pas valide."),
  acces_invalide: N_("Un des accès choisis ne correspond pas à son entreprise. Rechargez la page et recommencez."),
  retour_refuse: N_("Cette adresse de l'outil n'est pas autorisée pour les liens. Ouvrez l'outil à son adresse habituelle."),
  deja_inscrit: N_("Cette adresse a déjà un compte. Retrouvez la personne dans la liste et réglez ses accès avec « Gérer l'accès »."),
  personne_invalide: N_("Personne introuvable. Rechargez la page."),
  personne_inconnue: N_("Personne introuvable. Rechargez la page."),
  soi_meme: N_("Vous ne pouvez pas supprimer votre propre compte."),
  derniere_administratrice: N_("C'est le seul compte d'administration de l'organisation : donnez d'abord ce rôle à une autre personne."),
  profil_impossible: N_("Le compte est créé, mais son nom et sa langue n'ont pas pu être enregistrés : réglez-les avec « Gérer l'accès »."),
  acces_impossible: N_("Le compte est créé, mais ses accès n'ont pas pu être enregistrés : réglez-les avec « Gérer l'accès »."),
  organisation_invalide: N_("Donnez un nom à l'organisation du client."),
  organisation_impossible: N_("L'organisation n'a pas pu être créée. Le compte a été retiré : réessayez."),
  client_en_service: N_("Quelqu'un de ce client s'est déjà connecté : son administrateur règle la suite lui-même (« Mot de passe oublié » sur l'écran de connexion)."),
  geste_simultane: N_("Un autre changement de compte est en cours. Réessayez dans un instant."),
  suppression_impossible: N_("Le compte n'a pas été supprimé. Réessayez dans un moment."),
  compte_a_verifier: N_("Aucun lien n'a été créé : ce compte est à vérifier. Contactez l'éditeur de l'outil."),
  lien_impossible: N_("Le lien n'a pas pu être créé. Réessayez dans un moment."),
  indisponible: N_("La fonction d'invitation ne répond pas. Elle n'est peut-être pas encore installée (voir docs/gestion/mise-en-route.md)."),
};
// Les deux refus qui nomment le rôle d'administration le nomment comme l'organisation (libelleAdmin, migration 44).
const AVEC_ROLE = {
  droit_manquant: {
    traduit: N_("Seule l'administratrice générale peut faire ce geste."),
    libre: N_("Seul le rôle « {role} » peut faire ce geste."),
  },
  derniere_administratrice: {
    traduit: N_("C'est la seule administratrice générale : donnez d'abord ce rôle à une autre personne."),
    libre: N_("C'est le seul compte avec le rôle « {role} » : donnez d'abord ce rôle à une autre personne."),
  },
};
// Rend le texte à afficher, à passer dans tr() (un texte déjà composé avec un libellé libre en ressort tel quel).
export function messageInvitation(code, organisation = null) {
  const role = libelleAdmin(organisation);
  if (AVEC_ROLE[code] && role !== LIBELLE_ADMIN_NEUTRE) {
    return role === LIBELLES_ADMIN_TRADUITS[0] ? AVEC_ROLE[code].traduit : tr(AVEC_ROLE[code].libre, { role });
  }
  return ERREURS_INVITATION[code] || N_("L'opération n'a pas abouti. Réessayez dans un moment.");
}

// Accès demandés dans la fenêtre « Inviter une personne » : une entreprise, un rôle. Les entreprises laissées sur « Aucun accès » ne comptent pas.
export const accesChoisis = (choix) => (choix || []).filter((c) => c && c.entite_id && c.role_id).map((c) => ({ entite_id: c.entite_id, role_id: c.role_id }));

// La langue de ce qu'on envoie à une personne : la sienne ; sans langue choisie, celle de l'organisation (la fonction d'invitation crée le
// compte ainsi) ; à défaut, celle de l'interface.
const langueEnvoi = (...choix) => choix.find(estLangue) || langueActive();

// Objet de l'e-mail qui porte le message ci-dessous, dans la même langue.
export const objetLien = ({ langue, type = "invite", langueOrganisation }) => trDans(langueEnvoi(langue, langueOrganisation), type === "invite" ? N_("Votre accès à Gestion") : N_("Votre mot de passe Gestion"), null, EN_NEUTRE);

// Durée d'un lien d'invitation ou de mot de passe, en heures (R398-10) : la même que HEURES_LIEN de la fonction « invitation »
// (supabase/functions/invitation/calc.js, test qui les lie) et que le réglage Auth « Email OTP Expiration » (86400 secondes).
export const HEURES_LIEN = 24;

// Message prêt à envoyer avec le lien (WhatsApp ou e-mail), dans la langue de la personne invitée.
export function messageLien({ lien, langue, type = "invite", nom = "", langueOrganisation }) {
  const code = langueEnvoi(langue, langueOrganisation);
  const dire = (fr, vars) => trDans(code, fr, vars, EN_NEUTRE);
  const salut = nom ? dire(N_("Bonjour {nom},"), { nom }) : dire(N_("Bonjour,"));
  const corps = type === "invite"
    ? dire(N_("Voici votre accès à Gestion. Ouvrez ce lien et choisissez votre mot de passe :"))
    : dire(N_("Ouvrez ce lien pour choisir un nouveau mot de passe pour Gestion :"));
  const fin = dire(N_("Le lien ne sert qu'une fois et reste valable {n} heures."), { n: HEURES_LIEN });
  return `${salut}\n\n${corps}\n${lien}\n\n${fin}`;
}
