// Textes thaïs de l'écran de Mook, modifiables dans Réglages avec le français en regard (lot D, 17.11.2026, section 2 de l'audit).
// Les textes de départ restent dans leur fichier (voucher-rapide-calc.mjs, fiduciaire-textes.mjs). Une entreprise peut en remplacer : ils sont
// enregistrés dans reglages.textes_thai = { voucher: { cle: texte }, fiduciaire: { cle: texte } } et posés sur les textes de départ à chaque
// changement d'entreprise (etat.mjs). Un texte vide ou qui perd une {variable} garde le texte de départ.
import { TH as TH_VOUCHER, dateCourteTh } from "./voucher-rapide-calc.mjs";
import { TH as TH_FIDUCIAIRE } from "./fiduciaire-textes.mjs";
import { N_, tr, enThai, localeActive } from "./i18n.mjs";
import { remplirResponsable } from "./noms-calc.mjs";

// Le français de chaque texte de l'écran « Nouveau voucher » (les commentaires de voucher-rapide-calc.mjs), marqué N_ : il s'affiche
// traduit par tr pour une personne qui n'est pas en thaï (lot L16).
const FR_VOUCHER = {
  titre: N_("Nouveau voucher"),
  titre_modif: N_("Modifier le voucher"),
  marque: N_("Logo sur le voucher"),
  marque_aide: N_("Choisir l'entreprise qui figure sur le voucher. Dans les deux cas, le client paie le chauffeur"),
  nom: N_("Nom du client"),
  telephone: N_("WhatsApp du client"),
  telephone_aide: N_("Facultatif, avec l'indicatif du pays, par exemple +44 7700 900123"),
  client_connu: N_("Client déjà connu"),
  utiliser_client: N_("Utiliser ce client"),
  date: N_("Date"),
  pickup: N_("Lieu de prise en charge"),
  heure: N_("Heure de prise en charge"),
  dropoff: N_("Lieu de dépose"),
  trajet: N_("Type de trajet"),
  trajet_simple: N_("Aller simple, dépose ailleurs"),
  trajet_retour: N_("Aller puis retour au lieu de prise en charge"),
  trajet_aide: N_("Le client fait un tour ou une course, puis le chauffeur le ramène au même endroit"),
  programme: N_("Programme"),
  programme_aide: N_("Où va le client, ce qu'il fait, en anglais, par exemple…"),
  duree: N_("Environ combien d'heures"),
  duree_aide: N_("Facultatif, un nombre, par exemple 3. Si on ne sait pas, laisser vide"),
  vol: N_("Numéro de vol ou de bateau"),
  vol_aide: N_("Si prise en charge ou dépose à l'aéroport ou au port, par exemple FD3217. Sinon, laisser vide"),
  adultes: N_("Adultes"),
  enfants: N_("Enfants"),
  bagages: N_("Bagages"),
  bagages_aide: N_("Un nombre, par exemple 3"),
  sieges: N_("Sièges enfant (child seats)"),
  sieges_aide: N_("Nombre de sièges enfant"),
  sieges_bebe: N_("Sièges bébé (baby seats)"),
  sieges_bebe_aide: N_("Nombre de sièges bébé"),
  sans_siege: N_("Aucun siège enfant ni bébé"),
  prix: N_("Prix total (bahts)"),
  prix_aide: N_("Le client paie en espèces au chauffeur"),
  anglais_aide: N_("Écrire en anglais"),
  apercu: N_("Voir l'aperçu"),
  modifier: N_("Modifier"),
  creer: N_("Créer et envoyer à {responsable}"),
  enregistrer: N_("Enregistrer et envoyer à {responsable}"),
  envoyer: N_("Envoyer l'image à {responsable}"),
  enregistrer_image: N_("Enregistrer l'image"),
  ouvrir_chat: "Ouvrir la conversation {de_responsable}", // colonne française des Réglages seulement (FR_ECRAN à l'écran)
  nouveau: N_("Faire un nouveau voucher"),
  annuler: N_("Annuler"),
  retour: N_("Retour"),
  derniers: N_("Derniers vouchers"),
  aucun: N_("Pas encore de voucher"),
  renvoyer: N_("Renvoyer"),
  annule: N_("Annulé"),
  creation: N_("Création…"),
  preparation: N_("Préparation de l'image…"),
  cree: N_("Voucher créé"),
  modifie: N_("Enregistré"),
  choisir_anais: N_("Dans WhatsApp, choisir {responsable} puis envoyer"),
  partage_impossible: N_("Ce téléphone ne peut pas envoyer l'image directement : enregistrer l'image puis l'envoyer dans WhatsApp"),
  partage_echec: N_("L'envoi de l'image a échoué : enregistrer l'image puis l'envoyer dans WhatsApp"),
  image_copiee: "Image copiée, la coller dans la conversation {de_responsable}", // idem
  echec: N_("Échec, réessayer"),
  image_echec: N_("L'image n'a pas pu être faite"),
  reessayer: N_("Refaire l'image"),
  deconnexion: N_("Se déconnecter"),
  e_vide: N_("Remplir ce champ"),
  e_thai: N_("Écrire en anglais : le client ne lit pas le thaï"),
  e_date: N_("Choisir la date"),
  e_heure: N_("Choisir l'heure"),
  e_adultes: N_("Au moins 1 personne"),
  e_nombre: N_("Écrire un nombre"),
  e_prix: N_("Écrire le prix en chiffres"),
  e_sieges: N_("Plus de sièges que d'enfants"),
  e_sieges_choix: N_("Un enfant : nombre de sièges enfant ou bébé, ou « aucun siège »"),
  e_tel: N_("Numéro incorrect"),
  e_duree: N_("Écrire le nombre d'heures en chiffres, par exemple 3"),
  remarques: N_("Remarque sur la confirmation de réservation"),
  remarques_aide: N_("Facultatif. Le client la voit. Écrire en anglais, par exemple 50th birthday"),
  notes: N_("Note interne"),
  notes_aide: N_("Facultatif. Jamais imprimée, le client ne la voit pas. Le thaï est accepté"),
};

// Textes de départ, relevés une fois au chargement, avant tout changement.
const DEPART_VOUCHER = { ...TH_VOUCHER };
const DEPART_FIDUCIAIRE = Object.fromEntries(Object.entries(TH_FIDUCIAIRE).map(([k, v]) => [k, v.th]));
const FR_FIDUCIAIRE = Object.fromEntries(Object.entries(TH_FIDUCIAIRE).map(([k, v]) => [k, v.fr]));

// `modes` : les façons de travailler où l'écran existe. Le voucher simple n'existe qu'en Taxi ; les factures pour la fiduciaire en Secret et en Taxi.
export const ECRANS_THAI = [
  { id: "voucher", nom: N_("Écran « Nouveau voucher »"), modes: ["taxi"], lignes: Object.keys(DEPART_VOUCHER).map((cle) => ({ cle, fr: FR_VOUCHER[cle] || "", depart: DEPART_VOUCHER[cle] })) },
  { id: "fiduciaire", nom: N_("Écran « Factures pour la fiduciaire »"), modes: ["excursions", "taxi"], lignes: Object.keys(DEPART_FIDUCIAIRE).map((cle) => ({ cle, fr: FR_FIDUCIAIRE[cle], depart: DEPART_FIDUCIAIRE[cle] })) },
];
export const ecransThaiPour = (fonctionnement) => ECRANS_THAI.filter((e) => e.modes.includes(fonctionnement));

// {responsable} et {de_responsable} (le prénom de la personne responsable, migration 44) sont facultatifs : un texte
// enregistré avant, qui écrit le prénom en toutes lettres, reste valable.
const FACULTATIVES = new Set(["responsable", "de_responsable"]);
const variables = (t) => [...String(t || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((v) => !FACULTATIVES.has(v)).sort().join(",");
// Le texte enregistré s'il est utilisable : pas vide, et avec exactement les mêmes {variables} que le texte de départ. Sinon null.
export function texteValide(depart, texte) {
  const t = typeof texte === "string" ? texte.trim() : "";
  if (!t) return null;
  return variables(t) === variables(depart) ? t : null;
}
export const variablesDe = (t) => variables(t).split(",").filter(Boolean);

// Le responsable vu par un texte thaï de la fiduciaire : son prénom écrit en thaï quand il est réglé.
export const prenomThai = (resp) => resp && { ...resp, prenom: resp.prenom_th || resp.prenom };

// Pose les textes d'une entreprise sur les textes de départ (et remet ceux de départ là où elle n'a rien changé).
// `responsable` : { prenom, prenom_th } de responsableDe (noms-calc.mjs), inséré à la place de {responsable} ({de_responsable} :
// « d'Anaïs »). L'écran du voucher écrit le prénom en lettres latines, celui de la fiduciaire en thaï.
export function appliquerTextesThai(textes, responsable = null) {
  responsableVoucher = responsable;
  const v = (textes && textes.voucher) || {};
  const f = (textes && textes.fiduciaire) || {};
  for (const [cle, depart] of Object.entries(DEPART_VOUCHER)) TH_VOUCHER[cle] = remplirResponsable(texteValide(depart, v[cle]) ?? depart, responsable, { thai: true });
  for (const [cle, depart] of Object.entries(DEPART_FIDUCIAIRE)) {
    // Texte thaï : le prénom écrit en thaï quand il est réglé (« อานาอิส »).
    TH_FIDUCIAIRE[cle].th = remplirResponsable(texteValide(depart, f[cle]) ?? depart, prenomThai(responsable), { thai: true });
    TH_FIDUCIAIRE[cle].fr = remplirResponsable(FR_FIDUCIAIRE[cle], responsable);
  }
}

// ---- Langue de la personne (lot L16) --------------------------------------------------------------------------------------------------
// L'écran « Nouveau voucher » suit profils.langue et plus le droit « vouchers.seul » : en thaï pour une personne en « th » (les textes
// réglables ci-dessus), sinon le français de FR_VOUCHER passé par tr (anglais dans i18n-en-thai.mjs). Une clé inconnue rend undefined.
let responsableVoucher = null;
// À l'écran, deux textes disent « avec {responsable} » : « {de_responsable} » (« d'Anaïs ») ne se traduit pas en anglais. La colonne
// française des Réglages (FR_VOUCHER) reste telle quelle.
const FR_ECRAN = { ouvrir_chat: N_("Ouvrir la conversation avec {responsable}"), image_copiee: N_("Image copiée, la coller dans la conversation avec {responsable}") };
export const TEXTES_VOUCHER = new Proxy(
  {},
  {
    get: (_, cle) => {
      if (typeof cle !== "string" || !(cle in DEPART_VOUCHER)) return undefined;
      return enThai() ? TH_VOUCHER[cle] : remplirResponsable(tr(FR_ECRAN[cle] || FR_VOUCHER[cle]), responsableVoucher);
    },
  }
);
// Le français de chaque texte de l'écran « Nouveau voucher » (pour la couverture et les tests de traduction).
export const FRANCAIS_VOUCHER = { ...FR_VOUCHER, ...FR_ECRAN };
// La date courte de la liste des derniers vouchers : « 14 พ.ย. » en thaï, « 14 nov. » ou « 14 Nov » dans la langue de l'interface.
export const dateCourteVoucher = (iso) => {
  if (enThai()) return dateCourteTh(iso);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString(localeActive(), { day: "numeric", month: "short", timeZone: "UTC" }) : "";
};
