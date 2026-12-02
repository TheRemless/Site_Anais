// Administration d'une agence (lot Administration, audit du 29.11.2026, MR-13 et MR-16) : la logique pure de l'écran, sans base ni page.
// Créer une entreprise (code calculé, champs contrôlés, devise proposée), inviter une personne (rôle proposé, ce que voit chaque rôle,
// adresse déjà connue, invitation en attente). Testée par tests/gestion-admin-calc.test.js.
import { N_ } from "./i18n.mjs";
import { PERMISSIONS } from "./defauts.mjs";
import { codeCourt } from "./modeles-metier.mjs";
import { moduleDe, moduleAllume } from "./modules.mjs";

export const NOM_MAX = 120;

// Texte saisi ou reçu, nettoyé (R398-07, PR 393) : caractères de contrôle, de direction et de largeur nulle remplacés par une espace,
// espaces réduites, coupé à `max`. Un texte fait seulement de ces caractères devient vide. Même règle qu'en base (creer_entreprise).
export const nettoyer = (v, max = NOM_MAX) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
export const EMAIL_MAX = 254;

// ---- Créer une entreprise ----------------------------------------------------------------------------------------------------------

// Code interne d'une entreprise, tiré du nom et jamais montré : le premier libre dans l'organisation (« agence-bleue », puis
// « agence-bleue-2 »). `hasard` (R398-11) : suffixe tiré au hasard, pour une reprise après un code pris par un autre onglet.
// Toujours 40 caractères au plus, lettres minuscules, chiffres et tirets, comme la base l'exige.
export const CODE_MAX = 40;
export function codeLibre(nom, entites = [], hasard = null) {
  const pris = new Set(entites.map((e) => e.slug));
  const base = (codeCourt(nom).slice(0, 32).replace(/-+$/, "") || "entreprise").replace(/^-+/, "") || "entreprise";
  if (hasard) return `${base}-${String(hasard).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 7) || "x"}`.slice(0, CODE_MAX);
  if (!pris.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!pris.has(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${Date.now().toString(36).slice(-7)}`.slice(0, CODE_MAX);
}

// Refus de creer_entreprise traduit en phrase de l'écran (R398-11) : jamais un code de la base. `champ` : où le dire.
export function refusCreation(err) {
  const m = String((err && err.message) || "");
  const code = err && err.code;
  if (/nom_pris/.test(m)) return { champ: "nom", texte: N_("Une entreprise de l'agence porte déjà ce nom. Choisissez-en un autre pour les distinguer.") };
  if (/nom_invalide|Nom d'entreprise invalide/.test(m)) return { champ: "nom", texte: N_("Donnez un nom à l'entreprise : il s'imprime sur les devis et les factures.") };
  if (/devise_invalide/.test(m)) return { champ: "devise", texte: N_("Choisissez la devise des devis et des factures.") };
  if (code === "42501" || /Réservé/.test(m)) return { champ: null, texte: N_("Seule l'administration de l'agence peut créer une entreprise.") };
  return { champ: null, texte: N_("L'entreprise n'a pas pu être créée. Vérifiez les champs, puis recommencez.") };
}
export const codePris = (err) => !!err && (/code_pris/.test(String(err.message || "")) || (err.code === "23505" && !/nom_pris/.test(String(err.message || ""))));

const pareil = (a, b) => String(a || "").trim().toLocaleLowerCase() === String(b || "").trim().toLocaleLowerCase();

// Erreurs de la fenêtre « Nouvelle entreprise », champ par champ (textes à traduire avec tr). Objet vide : tout est bon.
export function erreursEntreprise({ nom = "", activite = "", devise = "" } = {}, entites = []) {
  const e = {};
  const n = nettoyer(String(nom), 10000);
  if (!n) e.nom = N_("Donnez un nom à l'entreprise : il s'imprime sur les devis et les factures.");
  else if (n.length > NOM_MAX) e.nom = N_("120 caractères au plus.");
  else if (entites.some((x) => pareil(x.nom, n))) e.nom = N_("Une entreprise de l'agence porte déjà ce nom. Choisissez-en un autre pour les distinguer.");
  if (!activite) e.activite = N_("Choisissez ce que vend cette entreprise.");
  if (!devise) e.devise = N_("Choisissez la devise des devis et des factures.");
  return e;
}

// Devise proposée : celle de l'organisation (réglée à son ouverture), sinon celle qu'ont déjà toutes ses entreprises. Rien sinon :
// la personne choisit, aucune devise n'est devinée.
export function deviseProposee({ organisation = null, entites = [], reglages = {}, proposees = [] } = {}) {
  const dans = (d) => (d && proposees.includes(d) ? d : "");
  const org = dans(String((organisation && organisation.devise) || "").toUpperCase());
  if (org) return org;
  const vues = [...new Set(entites.map((e) => String((reglages[e.id] || {}).devise || "").toUpperCase()).filter(Boolean))];
  return vues.length === 1 ? dans(vues[0]) : "";
}

// Ce que l'agence vend, dans ses mots, et ce que le choix change dans l'outil. « autre » : réglages vides, dans la langue de l'organisation.
export const ACTIVITES = [
  {
    id: "travel_planner",
    titre: N_("Des voyages sur mesure"),
    exemple: N_("Circuits, séjours, lunes de miel préparés pour chaque client."),
    apercu: [N_("Devis, acompte puis facture"), N_("Carnet de voyage à remettre au client"), N_("Catalogue de formules avec vos prix")],
  },
  {
    id: "tour_agency",
    titre: N_("Des excursions et des activités"),
    exemple: N_("Sorties à la journée, visites, activités vendues à l'unité."),
    apercu: [N_("Facture directe, sans devis"), N_("Prestataires avec leurs prix nets et votre marge"), N_("Réservations et vouchers à remettre au client")],
  },
  {
    id: "transfers",
    titre: N_("Des transferts et des trajets"),
    exemple: N_("Navettes, chauffeurs, trajets aéroport et hôtel."),
    apercu: [N_("Confirmation de réservation, sans facture"), N_("Le client paie le chauffeur"), N_("Commissions des chauffeurs suivies")],
  },
  {
    id: "autre",
    titre: N_("Autre chose"),
    exemple: N_("Vous partez de réglages vides et choisissez tout vous-même."),
    apercu: [N_("Devis, acompte puis facture"), N_("Aucun texte de départ : vous écrivez les vôtres"), N_("Réglages à compléter avant le premier document")],
  },
];
export const activite = (id) => ACTIVITES.find((a) => a.id === id) || null;
// Le modèle métier envoyé à la création : aucun pour « autre ».
export const modeleDeLActivite = (id) => (id && id !== "autre" && activite(id) ? id : null);

// ---- Inviter une personne ----------------------------------------------------------------------------------------------------------

// Le rôle proposé dans une entreprise : celui que portent le plus de personnes, hors rôle « tous droits » (l'administration se donne à part).
// À égalité, ou sans personne : l'Éditeur créé avec l'entreprise, sinon le premier rôle sans tous les droits. null s'il n'y en a aucun.
export function rolePropose(entiteId, roles = [], membres = []) {
  const candidats = roles.filter((r) => r.entite_id === entiteId && !r.tous_droits && !(r.systeme && r.nom === "Administrateur"));
  if (!candidats.length) return null;
  const n = (r) => membres.filter((m) => m.entite_id === entiteId && m.role_id === r.id).length;
  // Chez un client installé depuis un modèle, ce rôle porte un nom dans sa langue : c'est celui qui écrit les dossiers.
  const editeur = candidats.find((r) => r.systeme && r.nom === "Éditeur") || candidats.find((r) => (r.permissions || []).includes("dossiers.ecrire"));
  const max = Math.max(...candidats.map(n));
  const premiers = candidats.filter((r) => n(r) === max);
  if (max > 0 && premiers.length === 1) return premiers[0];
  return (max > 0 ? premiers.find((r) => r === editeur) : editeur) || premiers[0] || candidats[0];
}

// Ce qu'un rôle voit et ne voit pas, lu dans ses permissions réelles. `proposes` : les droits qui servent dans cette entreprise
// (droitsProposes). `masques` : groupes jamais nommés (une option payante absente). Rend des groupes (à traduire) et deux drapeaux.
export function resumeRole(role, proposes = PERMISSIONS, { masques = [] } = {}) {
  const tout = !!role.tous_droits || (role.systeme && role.nom === "Administrateur");
  const perms = new Set(tout ? proposes.map((p) => p.code) : role.permissions || []);
  const groupes = [...new Set(proposes.filter((p) => !p.interface && !masques.includes(p.groupe)).map((p) => p.groupe))];
  const voit = groupes.filter((g) => proposes.some((p) => p.groupe === g && perms.has(p.code)));
  return {
    tout,
    voit,
    pas: groupes.filter((g) => !voit.includes(g)),
    montants: perms.has("finances.voir"),
    sesDossiers: !tout && role.portee === "mes_dossiers",
  };
}

// L'adresse saisie est-elle déjà connue de l'agence ? « membre » : compte déjà connecté ; « en_attente » : invitation pas encore ouverte.
// Une adresse d'une autre organisation n'est jamais visible ici (la base ne la montre pas) : la réponse du serveur reste neutre.
export function adresseConnue(email, profils = [], attente = []) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return null;
  const p = profils.find((x) => String(x.email || "").toLowerCase() === e);
  if (!p) return null;
  return attente.some((a) => a.user_id === p.user_id) ? { etat: "en_attente", profil: p } : { etat: "membre", profil: p };
}

export const emailPlausible = (v) => {
  const e = String(v || "").trim();
  return e.length <= EMAIL_MAX && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(e);
};

// Une invitation en attente : encore valable, expirée, ou sans date connue (lien créé avant la migration 230).
export function etatInvitation(ligne, maintenant = new Date()) {
  if (!ligne || !ligne.expire_le) return "inconnue";
  return new Date(ligne.expire_le).getTime() > maintenant.getTime() ? "valable" : "expiree";
}

// R398-01 (MR-04) : les droits d'un module que l'entreprise n'a pas (option payante non prise, module éteint ou absent de sa façon de
// travailler) ne sont ni proposés ni nommés. Le module d'un droit est le début de son code (« banque.voir » : module « banque »). Un droit
// déjà posé sur un rôle de l'entreprise reste proposé, pour qu'il puisse être retiré. `contexte` : { reglages, publieSite, options }.
export function droitsOuverts(proposes = [], contexte = {}, dejaPose = () => false) {
  return proposes.filter((p) => {
    const m = moduleDe(String(p.code).split(".")[0]);
    return !m || moduleAllume(m.id, contexte) || dejaPose(p.code);
  });
}
