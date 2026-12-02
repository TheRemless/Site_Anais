// « Demander un essai » (constat MR-01, migration 194) : la logique pure de l'écran public et de l'écran de l'éditeur, sans navigateur.
// Les mêmes limites que la fonction demande-essai (supabase/functions/demande-essai/calc.js, comparées par tests/gestion-essai-calc.test.js) :
// l'écran prévient avant l'envoi, la fonction refuse de toute façon.
import { PAYS, indicatifValide, numeroLocal } from "./defauts-organisation.mjs";
import { MODELES } from "./modeles-metier.mjs";
import { N_ } from "./i18n.mjs";

export const LIMITES = { nom: 120, agence: 120, email: 254, message: 600, personnes: 500 };
// Pays proposés : ceux de la mise en route, plus « Autre pays » (ZZ, code réservé à l'inconnu) avec un indicatif tapé à la main.
export const AUTRE_PAYS = "ZZ";
export const codesPays = () => [...Object.keys(PAYS), AUTRE_PAYS];
// Type d'activité : les modèles métier de l'outil, puis « Autre ».
export const ACTIVITE_AUTRE = { id: "autre", nom: N_("Autre activité") };
export const activites = () => [...MODELES.map((m) => ({ id: m.id, nom: m.nom })), ACTIVITE_AUTRE];
export const ETATS = [
  { id: "nouvelle", nom: N_("Nouvelle") },
  { id: "rappelee", nom: N_("Rappelée") },
  { id: "essai_ouvert", nom: N_("Essai ouvert") },
  { id: "sans_suite", nom: N_("Sans suite") },
];
export const nomEtat = (id) => (ETATS.find((e) => e.id === id) || ETATS[0]).nom;
export const aTraiter = (d) => d.etat === "nouvelle" || d.etat === "rappelee";

// Même règle que la fonction : pas d'espace ni de caractère de balise ou de liste dans une adresse.
// Même nettoyage que la fonction demande-essai (calc.js, texte()) : la démonstration garde ce que la production garderait (R393-13).
// Caractères de contrôle et de mise en forme invisibles retirés, espaces resserrés ; `lignes` garde les retours à la ligne (message).
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
export function nettoyerSaisie(v, { lignes = false } = {}) {
  if (typeof v !== "string") return v ?? null;
  const s = v.normalize("NFC").replace(/\r\n?/g, "\n").replace(CONTROLE, "");
  const propre = lignes ? s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
  return propre || null;
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/;
const E164 = /^\+[1-9]\d{6,14}$/;
const longueur = (s) => Array.from(String(s || "")).length;

// Le pays proposé d'emblée : celui de la langue du navigateur s'il est dans la liste (« fr-CH » donne CH), sinon aucun.
export function paysDuNavigateur(preferences = []) {
  for (const p of preferences) {
    const region = String(p || "").split("-")[1];
    if (region && PAYS[region.toUpperCase()]) return region.toUpperCase();
  }
  return "";
}

// Le numéro au format international. `numero` tel que tapé, `indicatif` le champ à côté (« +66 »), `pays` le code choisi.
// « +41 79… » ou « 0041 79… » : déjà international. Sinon le numéro local du pays (081… devient +6681…), à défaut l'indicatif devant les chiffres.
// Rend "" si on ne peut pas en faire un numéro international plausible.
export function telephoneInternational(numero, indicatif, pays) {
  const brut = String(numero || "").trim().replace(/[\s.\-()/ ]/g, "");
  if (!brut) return "";
  let n = brut;
  if (n.startsWith("00")) n = `+${n.slice(2)}`;
  if (n.startsWith("+")) return E164.test(n) ? n : "";
  if (!/^\d+$/.test(n)) return "";
  const ind = indicatifValide(String(indicatif || "").replace(/\s/g, ""));
  if (!ind) return "";
  const local = numeroLocal(n, { pays: pays === AUTRE_PAYS ? "" : pays, indicatif: ind });
  const final = local || `${ind}${n.replace(/^0+/, "")}`;
  return E164.test(final) ? final : "";
}

// Contrôle avant l'envoi. `v` : les valeurs du formulaire. Rend { erreurs: { champ: message à traduire }, corps } ; corps est null s'il y a une erreur.
export function validerEssai(v, { langue = "fr", cle, jeton = null } = {}) {
  const erreurs = {};
  const propre = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const nom = propre(v.nom);
  const agence = propre(v.agence);
  const email = String(v.email || "").trim().toLowerCase();
  const message = String(v.message || "").replace(/\r\n?/g, "\n").trim();
  const personnes = Number(v.personnes);
  const telephone = telephoneInternational(v.telephone, v.indicatif, v.pays);
  if (!nom) erreurs.nom = N_("Indiquez votre nom.");
  else if (longueur(nom) > LIMITES.nom) erreurs.nom = N_("120 caractères au plus.");
  if (!agence) erreurs.agence = N_("Indiquez le nom de votre agence.");
  else if (longueur(agence) > LIMITES.agence) erreurs.agence = N_("120 caractères au plus.");
  if (!email || email.length > LIMITES.email || !EMAIL.test(email)) erreurs.email = N_("Adresse e-mail incomplète.");
  if (!v.pays) erreurs.pays = N_("Choisissez un pays.");
  if (!telephone) erreurs.telephone = N_("Numéro incomplet. Vérifiez l'indicatif du pays et le numéro.");
  if (!activites().some((a) => a.id === v.activite)) erreurs.activite = N_("Choisissez un type d'activité.");
  if (!Number.isInteger(personnes) || personnes < 1 || personnes > LIMITES.personnes) erreurs.personnes = N_("Un nombre entre 1 et 500.");
  if (longueur(message) > LIMITES.message) erreurs.message = N_("600 caractères au plus.");
  if (v.consentement !== true) erreurs.consentement = N_("Cochez cette case pour que nous puissions vous rappeler.");
  if (Object.keys(erreurs).length) return { erreurs, corps: null };
  return {
    erreurs,
    corps: { nom, agence, email, telephone, whatsapp: v.whatsapp === true, pays: v.pays, activite: v.activite, personnes, message: message || null, langue: langue === "en" ? "en" : "fr", consentement: true, cle, controle_vide: String(v.controle_vide || ""), turnstile_token: jeton || undefined },
  };
}

// Le message à montrer pour une réponse de la fonction (ou une panne réseau). `type` : « ok », « erreur » (le formulaire reste), « ferme ».
export function issueEnvoi(reponse) {
  if (!reponse) return { type: "erreur", texte: N_("Pas de connexion : la demande n'est pas partie. Vos réponses restent là, renvoyez quand le réseau revient.") };
  if (reponse.ok === true) return { type: "ok" };
  switch (reponse.erreur) {
    case "verification": return { type: "erreur", texte: N_("La vérification anti-robot a échoué ou a expiré. Refaites-la puis renvoyez."), refaire: true };
    case "trop": return { type: "erreur", texte: N_("Trop de demandes depuis cette connexion. Réessayez plus tard.") };
    case "plafond": return { type: "erreur", texte: N_("Nous avons reçu beaucoup de demandes aujourd'hui. Réessayez demain.") };
    case "fermee": return { type: "ferme" };
    case "invalide": return { type: "erreur", texte: N_("Une réponse n'est pas acceptée. Vérifiez les champs puis renvoyez."), champ: reponse.champ };
    default: return { type: "erreur", texte: N_("La demande n'a pas pu être enregistrée. Réessayez dans quelques minutes.") };
  }
}

// Préremplissage de « Nouveau client » (écran Clients de l'éditeur) depuis une demande : nom de l'organisation, type d'activité, langue, pays,
// nom et e-mail de l'administrateur. « autre » laisse le modèle par défaut.
export function preremplissage(d) {
  return {
    organisation: d.agence || "",
    modele: MODELES.some((m) => m.id === d.activite) ? d.activite : "",
    nom: d.nom || "",
    email: d.email || "",
    langue: d.langue === "fr" ? "fr" : "en",
    // V-15 : le pays de la demande, d'où viennent l'indicatif, le format des montants et la devise proposée. « Autre pays » ne propose rien.
    pays: PAYS[d.pays] ? d.pays : "",
  };
}

// Liens de contact de l'écran de l'éditeur, construits sans jamais interpréter le texte saisi.
export const lienAppel = (tel) => (E164.test(tel || "") ? `tel:${tel}` : null);
export const lienWhatsApp = (tel) => (E164.test(tel || "") ? `https://wa.me/${tel.slice(1)}` : null);
export const lienEmail = (email) => (EMAIL.test(email || "") ? `mailto:${encodeURIComponent(email).replace(/%40/g, "@")}` : null);
