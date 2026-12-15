// Banque (module « banque », option payante, migrations 200 à 206, 01.12.2026) : le relevé du mois importé et contrôlé par le code,
// chaque mouvement rapproché (l'IA propose, la personne valide d'un clic ou en lot), ses doutes sous les mouvements concernés, le registre des dépenses et la
// vue du mois prête pour la fiduciaire.
// En tête, l'équation du mois : solde de départ + entrées − sorties = solde final, et où en est le rapprochement.
// Droits : « banque.voir » lit tout ; « banque.rapprocher » importe (avec « salaires.voir »), valide, tient les dépenses ; « banque.regler » gère les comptes.
// Un mouvement classé « salaire » propose de créer la fiche de salaire (module Salaires) : lienSalaire() de banque-calc.mjs.
// Sans « salaires.voir », une ligne de salaire arrive « masque » : le montant seul, aucun geste (la base les refuse, migration 213), et
// l'import d'un relevé est fermé (la fonction « banque » le refuse).
import { etat, naviguer, passerDans, organisationActiveId, permissionsDe, appliquerLignes, reglagesDe, poserGarde, relireNets } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { agentActif, CLE_BROUILLON } from "../agent-calc.mjs";
import { NATURES, naturesDuSens, NOM_CIBLE, ETATS_JUSTIF, justificatif, comptesJustif, parJour } from "../banque-justif.mjs";
import { MOTIFS_CORRECTION, luCorrection } from "../encaisser-calc.mjs";
import { planCorrection, versement } from "../banque-correction.mjs";
import { avecReprise, RELEVE_OCCUPE, RELEVE_PARTI } from "../banque-reprise.mjs";
import { MOYENS_DEFAUT } from "../defauts.mjs";
import { nomMoyen } from "../reglages-calc.mjs";
import { h, modal, toast as afficherMessage, confirmer, champ, depot, puces, squelette, icone } from "../ui.mjs";
import { triColonnes } from "./tri-colonnes.mjs";
import { chargerFeuille } from "./liste-filtrable.mjs";
import { entreeMontant, montrerCompris, montantDuChamp, refuserMontant } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { formatDate, aujourdhui, arrondi } from "../calc.mjs";
import { vide, telecharger } from "./commun.mjs";
import { blocReleveFiduciaire } from "./releve-banque.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import {
  STATUTS_MOUVEMENT, TYPES_PART, TITRES_CONTROLE, propositionsParMouvement, validesParMouvement, mouvementsFiltres, compteParStatut, lotsSurs,
  lienSalaire, lotsIaAffiches, restesFiches, lotsCompatibles, resteMouvement, blocageProposition, syntheseMois, csvMois, texteControle, moisDecale, DETAIL_SALAIRE, adresseBanque, datesLisibles, deviseCompteProposee,
} from "../banque-calc.mjs";
import { contrepartieConnue, nomConnu, partenaireDuCompte, GENRES_CONNUS } from "../banque-connus.mjs";
import { attenduFiche, masquerNumeros, entitesOrganisation, fichesCandidates, paiementsCandidats, AVEC_FICHE, MANQUE_FICHE, refusLisible } from "../banque-fiches.mjs";

const CSS = "css/banque.css";
// Les erreurs restent affichées jusqu'à leur fermeture (ui.mjs). Celles de cet écran, et elles seules, sont retirées quand un geste suivant a réussi.
// Une erreur qui laisse quelque chose à vérifier ou à reprendre porte son mouvement : elle reste jusqu'à ce que CE mouvement soit enregistré.
let avertissements = [];
function toast(message, erreur = false, mouvement = null) {
  afficherMessage(message, erreur);
  if (erreur) avertissements.push({ t: document.getElementById("toasts").lastElementChild, mouvement });
}
function retirerAvertissements(mouvement = null) {
  const partent = avertissements.filter((x) => !x.mouvement || x.mouvement === mouvement);
  avertissements = avertissements.filter((x) => !partent.includes(x) && x.t.isConnected);
  partent.forEach((x) => x.t.dispatchEvent(new Event("toast-partir")));
}
const ERREURS = {
  occupe: RELEVE_OCCUPE,
  compte_introuvable: N_("Ce compte n'est plus accessible."),
  droit: N_("Vos droits ne permettent pas ce geste."),
  nets_invisibles: N_("Le relevé déjà importé concerne un service dont vous ne voyez pas les prix nets. Rien n'a été remplacé. Une personne qui les voit peut le faire."),
  mot_de_passe_manquant: N_("Le fichier est protégé par un mot de passe : posez-le d'abord dans Comptes."),
  mot_de_passe: N_("Le mot de passe enregistré pour ce compte n'ouvre pas ce fichier. Corrigez-le dans Comptes."),
  secret_illisible: N_("Le mot de passe enregistré ne peut plus être relu : saisissez-le de nouveau dans Comptes."),
  pdf_protege_trop_gros: N_("PDF protégé trop gros : 3 Mo au plus. Utilisez l'export Excel."),
  format: N_("Ce fichier n'est pas un export Excel de la banque (.xls) ni un PDF."),
  xlsx_chiffre: N_("Ce fichier Excel récent est chiffré : exportez le relevé au format .xls ou en PDF."),
  chiffrement_non_pris: N_("Le chiffrement de ce fichier n'est pas pris en charge : exportez le relevé en PDF."),
  trop_gros: N_("Fichier trop gros : 8 Mo au plus."),
  releve_titres_absents: N_("Les colonnes du relevé n'ont pas été trouvées : ce fichier n'est pas un relevé de compte."),
  releve_periode_absente: N_("La période du relevé (mois et année) manque dans le fichier."),
  plafond_du_mois: N_("Le plafond du mois de l'IA est atteint : le rapprochement par l'IA reprend le mois prochain."),
  limite_jour: N_("Trop de demandes à l'IA aujourd'hui : réessayez demain."),
  // Lot L9 (migration 231) : le quota IA de l'organisation atteint, ou pas encore réglé (une agence ne voit jamais de montant).
  quota_atteint: N_("Le quota IA du mois est atteint. Le rapprochement par l'IA reprend à la remise à zéro, la saisie manuelle reste ouverte."),
  non_configure: N_("La lecture des fichiers ou l'IA n'est pas encore configurée sur le serveur."),
  migration_manquante: N_("Le module Banque n'est pas encore installé dans la base."),
  deja_importe: N_("Ce mois vient d'être importé par quelqu'un d'autre : rechargez."),
};
// Les refus de la correction d'une commission (correctionCommission, mêmes règles que corriger_commission de la migration 119), en mots.
const REFUS_CORRECTION_BANQUE = {
  commission: N_("Indiquez une commission valable (deux décimales au plus)."),
  sous_recu: N_("La commission ne peut pas être plus basse que ce qui est déjà reçu."),
  au_dessus_prix: N_("La commission ne peut pas dépasser le prix du service."),
  inchange: N_("C'est déjà la commission notée."),
  motif: N_("Choisissez un motif."),
  note: N_("Une note est demandée pour le motif « Autre » (200 signes au plus)."),
  reglee: N_("Ce service est déjà soldé : corrigez-le depuis À encaisser."),
  change: N_("Cette commission vient de changer ailleurs : rechargez l'écran et recommencez."),
  droits: N_("Vos droits ne permettent pas ce geste."),
  autre: N_("La correction n'a pas pu être faite."),
};
const erreurTexte = (code) => (ERREURS[code] ? tr(ERREURS[code]) : String(code || "").startsWith("pdf_") ? tr("Le PDF n'a pas pu être lu : réessayez ou utilisez l'export Excel.") : tr("Le serveur a refusé la demande ({code}).", { code }));

// Refus de la base (migrations 206 et 213) qu'un geste de cet écran peut rencontrer : marqués ici pour leur traduction, l'écran les
// passe par tr() (agir). Défaut du 02.12.2026 : « Cette fiche est déjà rapprochée… » s'affichait en français sur l'interface anglaise.
export const REFUS_BASE = [
  RELEVE_OCCUPE,
  N_("Ce service n'est pas dans vos dossiers : demandez à une personne qui voit toute l'entreprise"),
  RELEVE_PARTI,
  N_("Cette sortie concerne un service dont vous ne voyez pas les prix nets : une personne qui les voit peut la rouvrir"),
  N_("Cette fiche est déjà rapprochée pour tout son montant"),
  N_("Ce montant dépasse celui de la fiche"),
  N_("Cette fiche est dans une autre devise que le compte"),
  N_("Cette sorte de rapprochement ne va pas dans le sens du mouvement"),
  N_("Cette sorte de rapprochement ne prend pas de fiche"),
  N_("Les parts validées dépassent le montant du mouvement"),
  N_("Choix vide ou trop long"),
  N_("Droit « banque.rapprocher » manquant"),
  N_("Montant manquant"),
  N_("Parts invalides"),
  N_("Paiement introuvable"),
  N_("Mouvement déjà rapproché"),
  N_("Mouvement introuvable"),
  N_("Mouvement ignoré : le rouvrir avant de le classer"),
  N_("Relevé annulé ou remplacé"),
  N_("Une dépense est une sortie"),
  N_("Catégorie inconnue"),
  N_("Question introuvable"),
  N_("Question déjà répondue ou close"),
  N_("Réponse vide ou trop longue"),
  N_("Un remboursement client vise un remboursement noté dans le dossier"),
];

// Le montant d'une fiche que vise une proposition, comme la base le compte (banque_valider_ligne, migration 206) ; null si l'écran ne
// la connaît pas (la base reste juge).
const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
function montantFiche(cible, id, depenses, paiementsVises) {
  const b = etat.brut || {};
  const trouver = (t) => (b[t] || []).find((x) => x.id === id);
  if (cible === "paiement" || cible === "rembourse_client") return nombre(((paiementsVises || []).find((x) => x.id === id) || trouver("paiements") || {}).montant);
  if (cible === "net" || cible === "commission") return attenduFiche(cible, trouver("reservations_nets"));
  if (cible === "depense") return nombre(((depenses || []).find((x) => x.id === id) || {}).montant);
  return null;
}

// Un singulier écrit sans nombre (« le mouvement restant ») : pluriel() y collerait « 1 » devant (défaut vu le 02.12.2026 :
// « 1 Ask the AI about the remaining transaction »).
const unOuPlusieurs = (n, un, plusieurs) => (n === 1 ? tr(un) : tr(plusieurs, { n }));

const fichierEnBase64 = (f) =>
  new Promise((ok, ko) => {
    const lecteur = new FileReader();
    lecteur.onload = () => ok(String(lecteur.result).split(",")[1] || "");
    lecteur.onerror = () => ko(lecteur.error);
    lecteur.readAsDataURL(f);
  });

// `integre` : posé par l'écran Comptabilité, qui porte le titre et le mois : { entite (filtre, ou null), entites (les entreprises de l'écran), mois,
// adresse({ mois, compte, vue }), lien(contexte, adresse) }. Tous les comptes de l'organisation sont alors dans le même sélecteur.
export async function vueBanque({ integre = null } = {}) {
  chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  if (!document.querySelector(`link[data-feuille="banque"]`)) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "banque", href: new URL(CSS, document.baseURI).href }));
  const titre = tr("Banque");
  const racine = h("div", { "data-titre": titre, "data-large": true, class: "banque" });
  if (!integre && !permissionsDe(etat.entiteId).includes("banque.voir")) return h("div", { "data-titre": titre }, h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Accès réservé"), tr("Cet écran demande le droit de voir les relevés bancaires.")));
  // Droits lus sur l'entreprise du compte, qui peut être une autre entreprise de l'organisation (la base les vérifie là) : posés plus
  // bas, une fois le compte choisi (relecture indépendante de la PR 424).
  let ecrit = false;
  let regle = false;
  let voitSalaires = false;
  let importe = false;
  const IMPORT_RESERVE = N_("Importer un relevé demande aussi le droit de voir les salaires : le relevé les montre.");
  const categorieProposee = (c) => voitSalaires || c.cle !== "salaires";
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const moisAvant = moisDecale(aujourdhui().slice(0, 7), -1);
  const ecran = { ouvert: null, comptes: null, compteId: params.get("compte") || null, periode: integre ? integre.mois : /^\d{4}-\d{2}$/.test(params.get("mois") || "") ? params.get("mois") : moisAvant, onglet: ["depenses", "mois"].includes(params.get("vue")) ? params.get("vue") : "mouvements", filtre: "a_traiter", recherche: "", choisis: new Set(), d: null, occupe: false };

  // Quitter l'écran avec une explication commencée (menu, recherche, retour) demande d'abord : app.mjs lit cette garde.
  // Un classement préparé par l'Assistant : la ligne s'ouvre avec la nature et la recherche posées, une seule fois. Rien n'est enregistré ici.
  let prepare = params.get("ligne") && params.get("nature") ? { ligne: params.get("ligne").toLowerCase(), nature: params.get("nature"), q: (params.get("q") || "").slice(0, 40), categorie: params.get("categorie") || "" } : null;
  const garde = () => !!ecran.d && saisieEnCours();
  garde.message = N_("Une explication commencée n'est pas enregistrée. Quitter sans enregistrer ?");
  // L'adresse tenue à jour par l'écran (mois, compte) : recliquer « Banque » dans le menu demande aussi, et « Rester » garde le mois affiché.
  const adresse = () => (integre ? integre.adresse({ mois: ecran.periode, compte: ecran.compteId, vue: ecran.onglet === "mouvements" ? null : ecran.onglet }) : adresseBanque(ecran));
  garde.adresse = () => adresse();
  poserGarde(garde);

  racine.append(squelette(5));
  try {
    ecran.comptes = await etat.store.banqueComptes();
  } catch (err) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Lecture impossible"), err.message));
    return racine;
  }
  if (ecran.comptes === null) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Module pas encore installé"), tr(ERREURS.migration_manquante)));
    return racine;
  }
  // Les comptes de l'entreprise active ; sans compte ici, ceux des autres entreprises de l'organisation (défaut du 02.12.2026 : le compte
  // ouvert sous une entreprise reçoit les commissions d'une autre, et l'écran ouvert depuis celle-ci disait « Aucun compte bancaire »).
  const orgActive = organisationActiveId();
  // Dans la Comptabilité, sans filtre, tous les comptes de l'organisation ; avec un filtre, ceux de l'entreprise, sinon tous.
  const comptesIci = () => {
    const propres = integre && !integre.entite ? [] : ecran.comptes.filter((c) => c.entite_id === (integre ? integre.entite : etat.entiteId) && c.actif);
    const organisation = ecran.comptes.filter((c) => c.actif && c.organisation_id && c.organisation_id === orgActive);
    if (!propres.length) return organisation;
    // Argent (refonte fidèle, 07.12.2026) : un lien vers le compte d'une autre entreprise (une commission arrivée sur le compte de l'agence voisine)
    // l'ouvre tel quel, à côté des comptes de l'entreprise du menu.
    const demande = integre && ecran.compteId && !propres.some((c) => c.id === ecran.compteId) ? organisation.find((c) => c.id === ecran.compteId) : null;
    return demande ? [...propres, demande] : propres;
  };
  const ici = comptesIci();
  const premierCompte = () => (ici[0] || {}).id || null;
  const nomEntite = (id) => ((etat.brut.entites || []).find((e) => e.id === id) || {}).nom || "";
  if (!ecran.compteId || !ici.some((c) => c.id === ecran.compteId)) ecran.compteId = premierCompte();
  const compte = () => ecran.comptes.find((c) => c.id === ecran.compteId) || null;
  // Relus à chaque changement de compte : deux comptes peuvent être ceux de deux entreprises où la personne n'a pas les mêmes droits.
  // L'entreprise de ce qui est à l'écran : celle du compte. Sans compte : celle du filtre, ou la première où la personne règle la banque.
  const reglables = () => (integre ? integre.entites.filter((id) => permissionsDe(id).includes("banque.regler")) : [etat.entiteId]);
  const entiteIci = () => (compte() || {}).entite_id || (integre ? integre.entite || reglables()[0] || integre.entites[0] : etat.entiteId);
  const formatMontant = (n, code) => contexteEntreprise(entiteIci()).formatMontant(n, code);
  const lireDroits = () => {
    const droits = permissionsDe(entiteIci());
    const a = (code) => droits.includes(code);
    ecrit = a("banque.rapprocher");
    regle = a("banque.regler");
    voitSalaires = a("salaires.voir");
    importe = ecrit && voitSalaires;
  };
  lireDroits();
  const devise = () => (compte() || {}).devise || "";
  const argent = (n) => formatMontant(n, devise());
  // La devise d'une entreprise (réglages complétés, comme le reste de Gestion). Une proposition (IA, règle) dont la fiche est dans une autre
  // devise que le compte ne se valide pas : la base compare les montants sans conversion (relecture de la PR 429).
  const deviseEntite = (id) => (id ? String((reglagesDe(id) || {}).devise || "") : "");
  // Un paiement est dans la devise de son dossier (banqueMois lit les paiements visés) ; s'il n'est pas lisible, il n'est jugé que si aucun dossier
  // de l'entreprise n'est facturé dans la devise du compte. La base juge dans tous les cas (migration 217).
  const factureDans = (entiteId, code) => (etat.brut.dossiers || []).some((x) => x.entite_id === entiteId && String(x.devise || "").toUpperCase() === code);
  const partAutreDevise = (r, code) => {
    if (!["paiement", "commission", "net", "rembourse_client"].includes(r.cible) || !r.cible_id) return false;
    const pai = ["paiement", "rembourse_client"].includes(r.cible) ? ((ecran.d || {}).paiementsVises || []).find((x) => x.id === r.cible_id) : null;
    const entite = (pai || {}).entite_id || r.cible_entite_id;
    const dossier = pai ? (etat.brut.dossiers || []).find((x) => x.id === pai.dossier_id) : null;
    if (dossier && dossier.devise) return String(dossier.devise).toUpperCase() !== code;
    return !!entite && deviseEntite(entite).toUpperCase() !== code && !(r.cible === "paiement" && factureDans(entite, code));
  };
  const propositionAutreDevise = (p) => {
    const code = devise().toUpperCase();
    return !!code && p.parts.some((r) => partAutreDevise(r, code));
  };
  // La fiche visée est celle d'un service ou d'un dossier annulé : la liste des fiches ne la propose plus, la proposition non plus.
  const partAnnulee = (r) => {
    if (!["commission", "net"].includes(r.cible) || !r.cible_id) return false;
    const n = (etat.brut.reservations_nets || []).find((x) => x.id === r.cible_id);
    const resa = n && (etat.brut.reservations || []).find((x) => x.id === n.reservation_id);
    return !!resa && (resa.statut === "annule" || !!((etat.brut.dossiers || []).find((x) => x.id === resa.dossier_id) || {}).annule);
  };
  // Pour chaque proposition du mois, ce qui empêche de la valider (blocageProposition), calculé une fois par lecture. Une proposition bloquée ne se
  // coche ni ne se valide nulle part (ligne, clavier, lot, panneau).
  let blocages = new Map();
  const blocage = (p) => blocages.get(p.lot) || null;
  const utiles = (parMvt) => new Map([...parMvt].map(([id, lots]) => [id, lots.filter((p) => !blocage(p))]));
  // Les propositions d'un mouvement, celles qu'on peut valider d'abord.
  const propositionsDe = (m) => [...(propositionsParMouvement(ecran.d.rapprochements).get(m.id) || [])].sort((a, b) => !!blocage(a) - !!blocage(b));
  const validesDe = (m) => validesParMouvement(ecran.d.rapprochements).get(m.id) || [];
  const enCentiemes = (c) => argent(c / 100);

  const changerAdresse = () => history.replaceState(history.state, "", adresse());
  // Compte pris par défaut (adresse sans compte, ou compte disparu) : l'adresse le dit aussitôt.
  if (ecran.compteId && params.get("compte") !== ecran.compteId && (integre || location.hash.startsWith("#/banque"))) changerAdresse();
  const lisible = (texte) => datesLisibles(texte, formatDate);
  // Ce que la base et la fonction savent déjà faire (banqueMois) : l'écran ne montre aucun geste sans effet.
  const capacite = (cle) => !!((ecran.d && ecran.d.capacites) || {})[cle];
  // Ce qui reste à rapprocher des fiches visées par les propositions du mois (restesFiches), recalculé à chaque lecture.
  let restes = new Map();

  // Le numéro de la lecture affichée : le panneau gardé d'un rendu à l'autre (saisie en cours) sait s'il est encore à jour.
  let lecture = 0;
  // Les parts des autres relevés, lues une fois par relevé affiché : un geste sur ce mois ne les change pas. Un refus de la base, un import ou de
  // nouvelles propositions les font relire. Sans relevé, rien n'est gardé : le premier import du mois doit les lire.
  let autres = null;
  let cleAffichee = "";
  async function charger({ tout = false } = {}) {
    if (!ecran.compteId) return true;
    if (tout) autres = null;
    const cle = `${ecran.compteId}:${ecran.periode}`;
    const d = await etat.store.banqueMois(ecran.compteId, ecran.periode, autres && autres.cle === cle ? autres.parts : null);
    // Un autre mois ou un autre compte choisi pendant la lecture : cette réponse ne vaut plus.
    if (cle !== `${ecran.compteId}:${ecran.periode}`) return false;
    ecran.d = d;
    if (cleAffichee !== cle) panneaux.clear();
    cleAffichee = cle;
    autres = d.imp ? { cle, parts: d.autresParts || [] } : null;
    lecture++;
    ecran.choisis.clear();
    preparer();
    return true;
  }
  // Ce que l'écran déduit des propositions : ce qui reste sur chaque fiche, ce qui bloque, et l'état vu de chaque mouvement. Un mouvement dont aucune
  // proposition ne peut être validée est « à expliquer » (défaut vu en production : il restait « à valider » sans issue visible).
  function preparer() {
    const d = ecran.d;
    // La préparation de l'Assistant tient tant que rien n'est enregistré sur sa ligne : un refus ou une pièce déposée la gardent ; un
    // enregistrement (même partiel), un « Rouvrir » ou « Ignorer » la retirent.
    const preparee = prepare && d.mouvements.find((m) => String(m.id).replace(/-/g, "").toLowerCase().startsWith(prepare.ligne));
    if (preparee) {
      const n = d.rapprochements.filter((r) => r.mouvement_id === preparee.id && r.statut === "valide").length;
      if (prepare.valides === undefined) prepare.valides = n;
      else if (prepare.valides !== n || preparee.statut === "rapproche" || preparee.statut === "ignore") prepare = null;
    }
    const toutes = [...d.rapprochements, ...(d.autresParts || [])];
    restes = restesFiches(toutes, (cible, id) => montantFiche(cible, id, d.depenses, d.paiementsVises));
    const mvts = new Map(d.mouvements.map((m) => [m.id, m]));
    const parFiche = new Map();
    for (const r of toutes) if (r.statut === "valide" && r.cible_id) parFiche.set(`${r.cible}:${r.cible_id}`, [...(parFiche.get(`${r.cible}:${r.cible_id}`) || []), { ...r, mouvement: mvts.get(r.mouvement_id) || r.mouvement || null }]);
    blocages = new Map();
    const valides = validesParMouvement(d.rapprochements);
    for (const [id, lots] of propositionsParMouvement(d.rapprochements)) {
      const m = mvts.get(id);
      if (!m) continue;
      const resteMvt = resteMouvement(m, valides.get(id) || []);
      const liees = new Set((valides.get(id) || []).filter((r) => r.cible_id).map((r) => `${r.cible}:${r.cible_id}`));
      for (const p of lots) {
        const b = blocageProposition(p, { restes, autreDevise: propositionAutreDevise, annule: partAnnulee, parFiche, resteMvt, liees });
        if (b) blocages.set(p.lot, b);
      }
      m.statutBase = m.statut;
      if (m.statut === "propose" && !m.masque && lots.every((p) => blocages.has(p.lot))) Object.assign(m, { statut: "a_expliquer", bloque: true });
    }
  }

  const ligneEcran = (id) => racine.querySelector(`.banque-ligne[data-id="${id}"] .banque-ligne-ouvrir`);
  // Un geste sur le relevé affiché : interbloqué avec un autre, il se rejoue une fois tout seul, après relecture (R465-D01).
  const rpcReleve = (nom, args) =>
    avecReprise(() => etat.store.banqueRpc(nom, args), {
      rejouer: nom !== "banque_rouvrir",
      vide: nom === "banque_valider" ? (n) => n === 0 : () => false,
      relire: async () => {
        const d = await etat.store.banqueMois(ecran.compteId, ecran.periode, []);
        return !!(d.imp && ecran.d && ecran.d.imp && d.imp.id === ecran.d.imp.id);
      },
    });
  async function agir(travail, succes) {
    if (ecran.occupe) return;
    ecran.occupe = true;
    // Où reprendre le clavier après le geste : le panneau s'il est ouvert, sinon la ligne au même rang (la ligne validée quitte « À traiter »).
    const lignes = [...racine.querySelectorAll(".banque-ligne")];
    const rang = lignes.findIndex((l) => l.contains(document.activeElement));
    const dansPanneau = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest(".banque-panneau"));
    let fait = false;
    const netsVus = () => new Map(((ecran.d && ecran.d.rapprochements) || []).filter((r) => r.cible === "net").map((r) => [r.id, `${r.cible_id}|${r.statut === "valide"}|${r.montant}`]));
    const avant = netsVus();
    try {
      const r = await travail();
      fait = true;
      // Un geste passé : les avertissements d'avant ne valent plus, ils ne restent pas à côté de la réussite.
      retirerAvertissements();
      if (succes) toast(typeof succes === "function" ? succes(r) : succes);
      await charger();
      // Valider ou rouvrir une sortie change le net payé du service en base (migration 255) : ces nets se relisent tout de suite, sinon le
      // dossier proposerait encore « Payer » pour un service que la Banque vient de noter payé (R465-02).
      const apres = netsVus();
      const changes = new Set([...new Set([...avant.keys(), ...apres.keys()])].filter((id) => avant.get(id) !== apres.get(id)).flatMap((id) => [avant.get(id), apres.get(id)]).filter(Boolean).map((x) => x.split("|")[0]));
      if (changes.size) await relireNets(((etat.brut && etat.brut.reservations_nets) || []).filter((n) => changes.has(n.id)).map((n) => n.reservation_id));
    } catch (err) {
      // Les refus de la base arrivent en français (migration 206) : traduits s'ils sont connus du dictionnaire (REFUS_BASE).
      // Une erreur technique de Postgres (contrainte, relation) n'arrive jamais brute (refusLisible, défaut du 02.12.2026).
      toast(tr(refusLisible(err.message || String(err))), true, err.aReprendre || null);
      // Ce que l'écran croyait des fiches était peut-être périmé (rapprochées ailleurs entre-temps) : relu à la prochaine lecture.
      if (!fait) autres = null;
      // Rouvrir, interbloqué : rien n'est rejoué, l'écran montre ce que le mouvement est devenu (R465-E03).
      if (err.relu) fait = await charger().then(() => true, () => false);
    } finally {
      ecran.occupe = false;
      // Un geste refusé n'a rien changé : l'écran n'est pas redessiné, la saisie en cours reste.
      if (fait) {
        rendre();
        if (dansPanneau) racine.querySelector(".banque-panneau")?.focus();
        else if (rang >= 0) [...racine.querySelectorAll(".banque-ligne-ouvrir")][Math.min(rang, racine.querySelectorAll(".banque-ligne").length - 1)]?.focus();
      }
    }
  }

  // ---- En-tête ---------------------------------------------------------------------------------------------------------------
  const libelleMois = (p) => `${moisLong(`${p}-01`)} ${p.slice(0, 4)}`;
  function entete() {
    const c = compte();
    const choixCompte = ici.length > 1
      ? h("select", { class: "banque-compte-choix", "aria-label": tr("Compte"), onchange: (e) => changerPage({ compteId: e.target.value }) }, ici.map((x) => h("option", { value: x.id, selected: x.id === ecran.compteId }, `${x.libelle || x.banque} …${String(x.numero).replace(/\D/g, "").slice(-4)}${integre ? ` ${x.devise}, ${nomEntite(x.entite_id)}` : ""}`)))
      : null;
    const sous = c ? [c.banque, c.libelle, `…${String(c.numero).replace(/\D/g, "").slice(-4)}`, c.devise, integre ? nomEntite(c.entite_id) : c.entite_id !== etat.entiteId ? tr("compte de {entreprise}", { entreprise: nomEntite(c.entite_id) }) : ""].filter(Boolean).join(" · ") : "";
    if (integre) return h("div", { class: "entete banque-entete-integre" }, choixCompte || h("p", { class: "sous" }, sous), h("div", { class: "entete-actions" }, regle ? h("button", { type: "button", class: "secondaire", onclick: fenetreComptes }, tr("Comptes")) : null, boutonConnus(), c && importe ? h("button", { type: "button", class: "principal", onclick: fenetreImport }, icone("telecharger"), tr("Importer le relevé")) : null));
    return h(
      "div",
      { class: "entete" },
      h("div", null, h("h1", null, titre), c ? h("p", { class: "sous" }, sous) : null, choixCompte),
      h(
        "div",
        { class: "entete-actions" },
        c ? h("div", { class: "banque-mois", role: "group", "aria-label": tr("Mois") },
          h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Mois précédent"), onclick: () => changerMois(-1) }, icone("retour")),
          h("span", { class: "banque-mois-nom", "aria-live": "polite" }, libelleMois(ecran.periode)),
          h("button", { type: "button", class: "bouton-icone banque-suivant", "aria-label": tr("Mois suivant"), disabled: ecran.periode >= moisAvant, onclick: () => changerMois(1) }, icone("retour"))) : null,
        regle ? h("button", { type: "button", class: "secondaire", onclick: fenetreComptes }, tr("Comptes")) : null,
        boutonConnus(),
        c && importe ? h("button", { type: "button", class: "principal", onclick: fenetreImport }, icone("telecharger"), tr("Importer le relevé")) : null
      )
    );
  }
  const changerMois = (n) => changerPage({ periode: moisDecale(ecran.periode, n) });
  async function changerPage(vers) {
    // Une explication commencée et pas enregistrée se perdrait avec le mois affiché.
    if (saisieEnCours() && !(await confirmer(tr("Une explication commencée n'est pas enregistrée. Changer de page quand même ?"), tr("Changer de page"), true, tr("Continuer la saisie")))) return rendre();
    const avant = { compteId: ecran.compteId, periode: ecran.periode };
    Object.assign(ecran, vers);
    const vise = `${ecran.compteId}:${ecran.periode}`;
    changerAdresse();
    racine.querySelector(".banque-corps")?.setAttribute("aria-busy", "true");
    try {
      // Une réponse dépassée (deux clics rapides) ne redessine rien : celle du dernier mois choisi le fera.
      if (!(await charger())) return;
    } catch (err) {
      if (vise !== `${ecran.compteId}:${ecran.periode}`) return;
      // Lecture impossible : le titre et l'export restent ceux du mois encore affiché.
      const [compteId, periode] = cleAffichee ? cleAffichee.split(":") : [avant.compteId, avant.periode];
      Object.assign(ecran, { compteId, periode });
      changerAdresse();
      toast(tr(refusLisible(err.message || String(err))), true);
    }
    lireDroits();
    rendre();
  }

  // ---- L'équation du mois ----------------------------------------------------------------------------------------------------
  function equation() {
    const imp = ecran.d.imp;
    const n = compteParStatut(ecran.d.mouvements);
    const total = ecran.d.mouvements.length;
    const bloc = (libelle, valeur, signe) => h("div", { class: "banque-terme" }, h("span", { class: "banque-terme-libelle" }, libelle), h("span", { class: "banque-terme-valeur" }, signe ? h("span", { class: "banque-signe", "aria-hidden": "true" }, signe) : null, argent(valeur)));
    const ok = (imp.controles || []).every((c) => c.etat !== "bloquant");
    const alertes = (imp.controles || []).filter((c) => c.etat === "alerte").length;
    return h(
      "section",
      { class: "banque-equation", "aria-label": tr("Le mois en un coup d'œil") },
      h(
        "div",
        { class: "banque-termes" },
        bloc(tr("Solde au début"), Number(imp.solde_debut)),
        bloc(pluriel(imp.entrees, N_("{n} entrée"), N_("{n} entrées")), Number(imp.montant_entrees), "+"),
        bloc(pluriel(imp.sorties, N_("{n} sortie"), N_("{n} sorties")), Number(imp.montant_sorties), "−"),
        h("div", { class: "banque-terme banque-terme-fin" }, h("span", { class: "banque-terme-libelle" }, tr("Solde à la fin")), h("span", { class: "banque-terme-valeur" }, h("span", { class: "banque-signe", "aria-hidden": "true" }, "="), argent(Number(imp.solde_fin))))
      ),
      (() => {
        // Vers la clôture (retour de la coordination du 02.12.2026) : deux jauges, ce qui est expliqué et ce qui est justifié, et l'état du
        // mois. « Prêt » : tout expliqué et tout justifié (les frais bancaires et les transferts internes sont justifiés par le relevé).
        const j = comptesJustif(ecran.d.mouvements, justifDe);
        const actifs = ecran.d.mouvements.filter((m) => m.statut !== "ignore").length;
        const expliques = n.rapproche + n.ignore;
        const justifies = j.justifie + j.releve;
        const justifs = capacite("justificatifs");
        const pret = n.propose + n.a_expliquer === 0 && (!justifs || j.sans === 0);
        // Chaque segment a sa légende : « proposé, à relire » ne se confond pas avec « expliqué » (retour de la coordination).
        const jauge = (libelle, valeur, totalJ, segments, action) => h("div", { class: "banque-jauge" },
          h("span", { class: "banque-jauge-libelle" }, libelle),
          h("span", { class: "banque-jauge-valeur" }, `${valeur} / ${totalJ}`),
          h("div", { class: "banque-barre", role: "img", "aria-label": `${libelle} : ${segments.filter(([, k]) => k).map(([, k, nom]) => `${k} ${nom}`).join(", ")}` }, segments.map(([classe, k]) => h("span", { class: classe, style: `--part: ${(k / Math.max(totalJ, 1)) * 100}%` }))),
          h("p", { class: "banque-legende" }, segments.filter(([, k]) => k).map(([classe, k, nom]) => h("span", { class: `point ${classe}` }, `${k} ${nom}`)), action));
        return h("div", { class: "banque-avancement" },
          h("div", { class: "banque-cloture-tete" },
            h("span", { class: `banque-etat-cloture ${pret ? "pret" : "ouvert"}` }, !total ? tr("Aucun mouvement") : !pret ? tr("Mois ouvert") : justifs ? tr("Prêt pour la clôture") : tr("Tout est expliqué")),
            h("button", { type: "button", class: "lien banque-controles-lien", onclick: () => fenetreControles(imp) }, ok ? (alertes ? pluriel(alertes, N_("Contrôles passés, {n} alerte"), N_("Contrôles passés, {n} alertes")) : tr("Tous les contrôles sont passés")) : tr("Un contrôle a échoué"))),
          !total ? null : jauge(tr("Expliqués"), expliques, total, [["rapproche", expliques, expliques === 1 ? tr("expliqué") : tr("expliqués")], ["propose", n.propose, n.propose === 1 ? tr("proposé, à relire") : tr("proposés, à relire")], ["a_expliquer", n.a_expliquer, tr("à expliquer")]],
            n.propose + n.a_expliquer ? h("button", { type: "button", class: "lien", onclick: () => ((ecran.onglet = "mouvements"), (ecran.filtre = "a_traiter"), changerAdresse(), rendre()) }, tr("Traiter")) : null),
          !justifs || !actifs ? null : jauge(tr("Justifiés"), justifies, actifs, [["rapproche", justifies, tr("justifiés")], ["a_expliquer", j.sans, tr("sans justificatif")]],
            j.sans ? h("button", { type: "button", class: `lien banque-sans-justif manque`, onclick: () => ((ecran.onglet = "mouvements"), (ecran.filtre = "sans_justif"), changerAdresse(), rendre()) }, tr("Voir")) : null));
      })()
    );
  }

  function fenetreControles(imp) {
    modal(tr("Contrôles du relevé"), h("div", null, listeControles(imp.controles || []), h("p", { class: "aide" }, tr("Importé le {date}{fichier}.", { date: formatDate(imp.importe_le), fichier: imp.fichier ? ` (${imp.fichier})` : "" }))));
  }
  function listeControles(controles) {
    const marque = { ok: ["coche", tr("Passé")], alerte: ["alerte", tr("À lire")], bloquant: ["fermer", tr("Bloque l'import")], sans_objet: ["info", tr("Sans objet")] };
    return h("ul", { class: "banque-controles" }, controles.map((c) => h("li", { class: `controle ${c.etat}` }, h("span", { class: "controle-marque", title: marque[c.etat][1] }, icone(marque[c.etat][0], 16), h("span", { class: "visuellement-cache" }, marque[c.etat][1])), h("span", null, h("strong", null, tr(TITRES_CONTROLE[c.code] || c.code)), h("span", { class: "controle-texte" }, texteControle(c, enCentiemes, { date: formatDate, mois: libelleMois }))))));
  }

  // ---- Mouvements ------------------------------------------------------------------------------------------------------------
  // Refonte du 02.12.2026 : une ligne par mouvement, groupée par jour, qui dit d'un coup d'œil ce qu'est le mouvement (nature), s'il est
  // justifié par un document, son montant et son état. Un clic ou Entrée ouvre le panneau du mouvement (expliquer, justifier, historique).
  // Clavier : j et k (ou flèches) pour se déplacer, Entrée pour ouvrir, x pour cocher la proposition, v pour la valider,
  // Échap pour fermer le panneau.
  function ongletMouvements() {
    const parMvt = propositionsParMouvement(ecran.d.rapprochements);
    const valides = validesParMouvement(ecran.d.rapprochements);
    const lotsParId = new Map([...parMvt.values()].flat().map((p) => [p.lot, p]));
    const n = compteParStatut(ecran.d.mouvements);
    const nj = comptesJustif(ecran.d.mouvements, justifDe);
    const filtre = ["a_traiter", "sans_justif"].includes(ecran.filtre) ? "tous" : ecran.filtre;
    const filtres = puces({
      libelle: tr("Afficher"),
      valeur: ecran.filtre,
      options: [
        { valeur: "a_traiter", libelle: tr("À traiter"), nombre: n.propose + n.a_expliquer },
        ...(capacite("justificatifs") ? [{ valeur: "sans_justif", libelle: tr("Sans justificatif"), nombre: nj.sans }] : []),
        { valeur: "tous", libelle: tr("Tous"), nombre: ecran.d.mouvements.length },
        { valeur: "entrees", libelle: tr("Entrées") },
        { valeur: "sorties", libelle: tr("Sorties") },
        { valeur: "rapproche", libelle: tr("Rapprochés") },
      ],
      onchange: (v) => ((ecran.filtre = v), rendre()),
    });
    // Tri (07.12.2026) : le relevé se lit dans son ordre, groupé par jour ; un tri sur le montant ou le libellé en fait une seule liste.
    const tri = triColonnes({
      id: `banque-mouvements|${ecran.compteId || ""}`,
      colonnes: [{ cle: "montant", titre: tr("Montant"), valeur: (m) => Number(m.montant) }, { cle: "libelle", titre: tr("Libellé"), valeur: (m) => m.description }],
      surChangement: () => rendreListe(),
    });
    const recherche = h("input", { type: "search", class: "banque-recherche", placeholder: tr("Chercher un montant, un compte, un nom"), "aria-label": tr("Chercher dans les mouvements"), value: ecran.recherche, oninput: (e) => ((ecran.recherche = e.target.value), rendreListe()) });
    const zone = h("div", { class: "banque-liste", role: "region", "aria-label": tr("Mouvements du relevé") });
    // La barre de lot suit la liste affichée, recherche comprise : un geste en lot ne prend jamais une ligne que la recherche cache.
    const zoneLot = h("div");
    const zoneGestes = h("span", { class: "banque-gestes-lot" });
    const rendreListe = () => {
      let l = mouvementsFiltres(ecran.d.mouvements, { filtre, recherche: ecran.recherche });
      if (ecran.filtre === "a_traiter") l = l.filter((m) => m.statut === "propose" || m.statut === "a_expliquer");
      if (ecran.filtre === "sans_justif") l = l.filter((m) => m.statut !== "ignore" && ["manque", "attente"].includes(justifDe(m).etat));
      // Dans l'ordre du relevé, groupé par jour : la lecture suit le relevé papier.
      l = tri.actif() ? tri.trier([...l].sort((a, b) => a.rang - b.rang)) : [...l].sort((a, b) => a.rang - b.rang);
      ecran.affiches = l.map((m) => m.id);
      zone.replaceChildren(...(l.length
        ? tri.actif()
          ? [h("div", { "aria-label": tr("Mouvements triés") }, l.map((m) => h("div", { class: "banque-ligne-datee", role: "group", "aria-label": formatDate(m.date) }, h("time", { class: "banque-date-plat", datetime: m.date, "aria-hidden": "true" }, formatDate(m.date)), h("div", { role: "list" }, ligneMouvement(m, propositionsDe(m), valides.get(m.id) || [])))))]
          : parJour(l).map(([jour, ms]) => h("section", { class: "banque-jour" },
          h("h3", { class: "banque-jour-titre", id: `banque-jour-${jour}` }, h("time", { datetime: jour }, jourLong(jour))),
          h("div", { role: "list", "aria-labelledby": `banque-jour-${jour}` }, ms.map((m) => ligneMouvement(m, propositionsDe(m), valides.get(m.id) || [])))))
        : [h("p", { class: "banque-vide" }, !ecran.d.mouvements.length ? tr("Ce relevé n'a aucun mouvement.") : ecran.recherche.trim() ? tr("Aucun mouvement ne correspond.") : ecran.filtre === "a_traiter" ? tr("Tout est rapproché pour ce mois.") : ecran.filtre === "sans_justif" ? tr("Chaque mouvement expliqué a son justificatif.") : tr("Aucun mouvement ne correspond."))]));
      const lot = barreLot();
      zoneLot.replaceChildren(...(lot ? [lot] : []));
      zoneGestes.replaceChildren(...gestesLot(l));
    };
    // Le nombre de mouvements que touchent des lots (le message parle de mouvements, jamais de « parts »).
    const mouvementsDes = (lots) => new Set(ecran.d.rapprochements.filter((r) => lots.includes(r.lot)).map((r) => r.mouvement_id)).size;
    const valider = (lots) => agir(() => validerLots(lots), (r) => r.refus ? tr("{n} sur {total} rapprochés. Les autres restent à relire : {raison}", { n: mouvementsDes(r.faits), total: lots.length, raison: tr(refusLisible(r.refus)) }) : pluriel(mouvementsDes(r.faits), N_("{n} mouvement rapproché"), N_("{n} mouvements rapprochés")));
    // La base valide un lot en entier ou pas du tout : une seule proposition qu'elle refuse (fiche changée ailleurs, ancienne proposition) bloquait les
    // autres. Refus connu : chacune est alors reprise seule, et ce qui ne passe pas est dit.
    async function validerLots(lots) {
      const un = (p_lots) => rpcReleve("banque_valider", { p_lots });
      try {
        await un(lots);
        return { faits: lots, refus: null };
      } catch (err) {
        // Relevé occupé ou parti : déjà rejoué une fois, chaque proposition seule tomberait sur le même conflit.
        if (lots.length < 2 || !refusConnu(err.message) || [RELEVE_OCCUPE, RELEVE_PARTI].includes(err.message)) throw err;
        const faits = [];
        let refus = err.message;
        for (const lot of lots) await un([lot]).then(() => faits.push(lot), (e) => (refus = e.message));
        if (!faits.length) throw new Error(refus);
        return { faits, refus: faits.length < lots.length ? refus : null };
      }
    }
    // Les gestes de lot sans sélection (propositions sûres, propositions de l'IA à cocher), dans la rangée des filtres.
    function gestesLot(liste) {
      if (!ecrit || ecran.choisis.size) return [];
      const surs = lotsSurs(new Map([...utiles(parMvt)].filter(([id]) => liste.some((m) => m.id === id && !m.masque))), 80, restes);
      const ia = lotsIaAffiches(utiles(parMvt), liste, restes);
      return [
        surs.length ? h("button", { type: "button", class: "principal", title: tr("Confiance de 80 % ou plus. Les autres se valident une à une."), onclick: () => valider(surs) }, icone("coche"), tr("Valider les sûres ({n})", { n: surs.length })) : null,
        ia.length ? h("button", { type: "button", class: "lien", title: tr("Coche seulement : relisez, décochez ce qui ne va pas, puis validez."), onclick: () => (ia.forEach((lot) => ecran.choisis.add(lot)), rendre()) }, icone("etincelle"), tr("Cocher les propositions de l'IA ({n})", { n: ia.length })) : null,
      ].filter(Boolean);
    }
    // La barre de la sélection : seulement s'il y a une sélection, avec son nombre (retour de la coordination du 02.12.2026).
    function barreLot() {
      if (!ecrit || !ecran.choisis.size) return null;
      // Un geste ne touche que les lignes affichées : une ligne cochée que le filtre ou la recherche cache attend, et la barre le dit.
      const lots = [...ecran.choisis].filter((lot) => ecran.affiches.includes(((lotsParId.get(lot) || { parts: [] }).parts[0] || {}).mouvement_id));
      const n = lots.length;
      const caches = ecran.choisis.size - n;
      return h("div", { class: "banque-lot", role: "region", "aria-label": tr("Sélection") },
        h("strong", { class: "banque-lot-nombre" }, pluriel(n, N_("{n} sélectionné"), N_("{n} sélectionnés"))),
        h("button", { type: "button", class: "principal", disabled: !n, onclick: () => valider(lots) }, icone("coche"), tr("Valider {n}", { n })),
        h("button", { type: "button", class: "secondaire", disabled: !n, onclick: () => { const k = mouvementsDes(lots); agir(() => rpcReleve("banque_refuser", { p_lots: lots }), () => pluriel(k, N_("{n} proposition refusée"), N_("{n} propositions refusées"))); } }, tr("Refuser {n}", { n })),
        h("button", { type: "button", class: "lien", onclick: () => (ecran.choisis.clear(), rendre()) }, tr("Tout décocher")),
        h("span", { class: "aide" }, caches ? pluriel(caches, N_("{n} ligne cochée est cachée par le filtre ou la recherche : elle attend."), N_("{n} lignes cochées sont cachées par le filtre ou la recherche : elles attendent.")) : tr("Relisez chaque ligne cochée avant de valider.")));
    }
    rendreListe();
    // L'IA ne reçoit ni les lignes masquées, ni celles dont une proposition attend encore un refus (la base les garde « à valider »).
    const pourIa = ecran.d.mouvements.filter((m) => m.statut === "a_expliquer" && !m.bloque && !m.masque).length;
    const relancer = ecrit && (pourIa > 0)
      ? h("button", { type: "button", class: "lien", onclick: rapprocherIa }, icone("etincelle"), unOuPlusieurs(pourIa, N_("Demander à l'IA pour le mouvement restant"), N_("Demander à l'IA pour les {n} mouvements restants")))
      : null;
    return h("div", { class: "banque-mouvements" }, h("div", { class: "banque-filtres" }, filtres.noeud, recherche, tri.selecteur({ partout: true }), // Maquette D : le geste sûr en bouton principal, les deux autres en liens à sa suite.
      h("div", { class: "banque-gestes" }, zoneGestes, relancer)), zoneLot, zone);
  }

  const jourLong = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(document.documentElement.lang || "fr", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  // Ce qui justifie un mouvement (banque-justif.mjs) : pièces déposées, documents de Gestion reliés par ses parts validées, ou le relevé.
  function justifDe(m) {
    const parts = (ecran.d.rapprochements || []).filter((r) => r.mouvement_id === m.id && r.statut === "valide");
    return justificatif(m, parts, { ...(ecran.d.contexte || {}), pieces: (ecran.d.justificatifs || []).filter((j) => j.mouvement_id === m.id), depenses: ecran.d.depenses });
  }
  const MARQUE_JUSTIF = { justifie: "coche", releve: "info", manque: "alerte", attente: null };
  function celluleJustif(m) {
    if (m.statut === "ignore") return h("span", { class: "banque-justif ignore" }, "");
    const j = justifDe(m);
    const premier = j.items[0];
    if (j.etat === "attente") return h("span", { class: "banque-justif attente", title: tr(ETATS_JUSTIF.attente) }, h("span", { "aria-hidden": "true" }, "—"), h("span", { class: "visuellement-cache" }, tr(ETATS_JUSTIF.attente)));
    const texte = j.etat === "justifie" ? (premier.sorte === "piece" ? premier.titre : tr(premier.titre, { numero: premier.ref })) + (j.items.length > 1 ? ` +${j.items.length - 1}` : "") : tr(ETATS_JUSTIF[j.etat]);
    return h("span", { class: `banque-justif ${j.etat}` }, MARQUE_JUSTIF[j.etat] ? icone(MARQUE_JUSTIF[j.etat], 16) : null, h("span", null, texte));
  }
  function natureDe(m, propositions, valides) {
    if (m.masque) return h("span", { class: "banque-nature" }, tr("Salaire"));
    if (valides.length) return h("span", { class: "banque-nature" }, [...new Set(valides.map((r) => tr(NOM_CIBLE[r.cible] || TYPES_PART[r.cible] || r.cible)))].join(" + "));
    const p = propositions[0];
    if (p) return h("span", { class: "banque-nature proposee" }, [...new Set(p.parts.map((r) => tr(NOM_CIBLE[r.cible] || r.cible)))].join(" + "), p.confiance !== null && p.confiance !== undefined ? h("span", { class: "banque-nature-confiance" }, ` ${p.confiance} %`) : null);
    if (m.frais_de) return h("span", { class: "banque-nature proposee" }, tr("Frais bancaires"));
    return h("span", { class: "banque-nature aucune" }, "—");
  }

  function ligneMouvement(m, propositions, valides) {
    const entree = m.montant > 0;
    const cp = m.contrepartie || {};
    const agit = ecrit && !m.masque;
    const doutes = doutesDe(m);
    const qui = m.masque ? tr("Salaire") : [cp.nom || titulaireDe(m), cp.compte ? `${tr("compte")} …${String(cp.compte).slice(-4)}` : "", cp.frais ? tr("frais bancaires") : ""].filter(Boolean).join(" · ") || masquerNumeros(m.description);
    const parent = m.frais_de ? ecran.d.mouvements.find((x) => x.id === m.frais_de) : null;
    const p = propositions[0];
    const bloque = p ? blocage(p) : null;
    // Sélection par la ligne (retour de la coordination : plus de « Cocher » et « Valider » répétés sur chaque ligne) : une case en tête
    // pour une proposition à valider ; les gestes sont dans la barre d'actions de la sélection et dans le panneau.
    const choisissable = agit && p && m.statut === "propose" && !bloque;
    const selection = h("span", { class: "banque-ligne-sel", onclick: (e) => e.stopPropagation() },
      choisissable ? h("label", { class: "case banque-coche" }, h("input", { type: "checkbox", "aria-label": tr("Choisir la proposition de {montant} pour la valider en lot", { montant: argent(Math.abs(m.montant)) }), "data-lot": p.lot, checked: ecran.choisis.has(p.lot), onchange: (e) => (cocher(m, p, e.target.checked), racine.querySelector(`.banque-ligne[data-id="${m.id}"] .banque-coche input`)?.focus()) })) : null);
    const bloquee = bloque && m.statut !== "rapproche" && m.statut !== "ignore" ? h("span", { class: "banque-epuise-court" }, icone("alerte", 14), blocageCourt(bloque)) : null;
    const actions = bloquee || doutes.length ? h("span", { class: "banque-ligne-actions" }, bloquee,
      doutes.map((q) => h("span", { class: "banque-ligne-doute" }, icone("etincelle", 14), h("span", null, h("strong", null, tr("L'IA hésite")), " ", lisible(q.question))))) : null;
    return h(
      "div",
      { class: `banque-ligne ${m.statut}${capacite("justificatifs") ? "" : " sans-colonne-justif"}`, role: "listitem", "data-id": m.id, "data-ouvert": ecran.ouvert === m.id ? "" : null, onclick: () => ouvrir(m.id) },
      selection,
      h("span", { class: "banque-ligne-heure" }, m.heure || ""),
      // Le bouton de la ligne : toute la ligne s'ouvre au clic, le clavier et les lecteurs d'écran passent par lui.
      h("button", { type: "button", class: "banque-ligne-qui banque-ligne-ouvrir", "aria-current": ecran.ouvert === m.id ? "true" : null, onclick: (e) => (e.stopPropagation(), ouvrir(m.id)) }, h("span", { class: "banque-mvt-qui" }, qui), h("span", { class: "banque-mvt-desc" }, m.masque ? tr(DETAIL_SALAIRE) : parent ? tr("Frais du virement de {heure}", { heure: parent.heure }) : `${m.code} · ${masquerNumeros(m.description)}`)),
      natureDe(m, m.bloque ? [] : propositions, valides),
      capacite("justificatifs") ? celluleJustif(m) : null,
      h("span", { class: `banque-mvt-montant ${entree ? "entree" : "sortie"}` }, `${entree ? "+" : "−"} ${argent(Math.abs(m.montant))}`),
      h("span", { class: `banque-statut ${m.statut}` }, tr(STATUTS_MOUVEMENT[m.statut])),
      actions
    );
  }
  function cocher(m, p, oui) {
    if (oui) {
      if (blocage(p)) return;
      const tous = propositionsParMouvement(ecran.d.rapprochements);
      // Une seule proposition cochée par mouvement : deux lots du même mouvement dépasseraient son montant.
      const autresLots = [...tous].filter(([id]) => id !== m.id).flatMap(([, lots]) => lots.filter((x) => ecran.choisis.has(x.lot)));
      if (!lotsCompatibles([...autresLots, p], restes)) {
        toast(tr("Une autre ligne cochée vise la même fiche, qui ne couvre pas les deux : validez l'une, puis expliquez l'autre."), true);
        return rendre();
      }
      for (const autre of tous.get(m.id) || []) ecran.choisis.delete(autre.lot);
      ecran.choisis.add(p.lot);
    } else ecran.choisis.delete(p.lot);
    rendre();
  }

  // Pourquoi une proposition ne se valide pas, en mots : court sur la ligne, complet dans le panneau, avec quoi faire.
  const blocageCourt = (b) => ({ devise: tr("Autre devise que le compte"), annule: tr("Service annulé"), epuise: tr("Fiche déjà réglée"), reste: tr("Dépasse ce qui reste sur la fiche"), mouvement: tr("Dépasse ce qui reste à expliquer"), liee: tr("Fiche déjà liée à ce mouvement") })[b.code];
  function blocageTexte(b) {
    if (b.code === "devise") return tr("La fiche proposée est dans une autre devise que le compte.");
    if (b.code === "liee") return tr("Cette fiche explique déjà une partie de ce mouvement : rouvrez-le pour en changer le montant.");
    if (b.code === "annule") return tr("Le service proposé, ou son dossier, est annulé.");
    if (b.code === "mouvement") return tr("Une partie de ce mouvement est déjà expliquée : il n'en reste que {n}.", { n: argent(b.reste / 100) });
    const par = (b.par || []).map((r) => (r.mouvement && r.mouvement.date ? tr("{montant} le {date}", { montant: argent(Number(r.montant)), date: formatDate(r.mouvement.date) }) : argent(Number(r.montant)))).join(", ");
    if (b.code === "reste") return par ? tr("Il ne reste que {n} à rapprocher sur cette fiche. Déjà rapproché : {par}.", { n: argent(b.reste / 100), par }) : tr("Ce montant dépasse celui de la fiche ({n}).", { n: argent(b.reste / 100) });
    return par ? tr("Cette fiche est déjà rapprochée pour tout son montant : {par}.", { par }) : tr("Cette fiche est déjà rapprochée pour tout son montant.");
  }
  // Un mouvement expliqué en partie ne s'ignore pas (la base le refuse) : on explique le reste ou on rouvre.
  const blocageSuite = (b, m) => validesDe(m).length ? tr("Expliquez le reste plus bas, ou rouvrez le mouvement.") : (b.code === "epuise" || b.code === "reste") && b.part && b.part.cible === "commission" ? tr("Si ce virement complète la même commission, choisissez-la plus bas et corrigez-la. Sinon, choisissez une autre fiche.") : tr("Choisissez une autre fiche ou une autre nature plus bas, ou ignorez le mouvement.");

  // Clavier de la liste.
  racine.addEventListener("keydown", (e) => {
    const cible = e.target;
    // Cmd+V, Ctrl+K et les autres raccourcis du système ne sont pas pour la liste.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!ecran.d || !ecran.d.imp || ecran.onglet !== "mouvements") return;
    if (e.key === "Escape" && ecran.ouvert && !(cible.matches && cible.matches("input[type=search]") && cible.value)) return (e.preventDefault(), fermerPanneau());
    if (cible.closest && cible.closest("input:not([type=checkbox]), textarea, select, [contenteditable]")) return;
    const lignes = [...racine.querySelectorAll(".banque-ligne")];
    const ici_ = cible.closest ? cible.closest(".banque-ligne") : null;
    // Depuis le panneau, on repart du mouvement ouvert.
    const i = ici_ ? lignes.indexOf(ici_) : lignes.findIndex((l) => l.dataset.id === ecran.ouvert);
    const aller = (k) => {
      const l = lignes[Math.max(0, Math.min(lignes.length - 1, k))];
      if (!l) return;
      if (ecran.ouvert) ouvrir(l.dataset.id, { garderFocus: true });
      else l.querySelector(".banque-ligne-ouvrir").focus();
    };
    // Les flèches ne changent de ligne que depuis la liste : dans le panneau, elles font défiler.
    if (e.key === "j" || (e.key === "ArrowDown" && ici_)) return (e.preventDefault(), aller(i + 1));
    if (e.key === "k" || (e.key === "ArrowUp" && ici_)) return (e.preventDefault(), aller(i < 0 ? 0 : i - 1));
    if ((e.key !== "x" && e.key !== "v") || !ecrit) return;
    const m = ecran.d.mouvements.find((x) => x.id === (ici_ ? ici_.dataset.id : ecran.ouvert));
    const p = m && m.statut === "propose" && !m.masque ? propositionsDe(m)[0] : null;
    if (!p || blocage(p)) return;
    e.preventDefault();
    // Une touche maintenue ne valide ni ne coche en rafale.
    if (e.repeat) return;
    if (e.key === "x") return (cocher(m, p, !ecran.choisis.has(p.lot)), ici_ ? ligneEcran(m.id)?.focus() : racine.querySelector(".banque-panneau")?.focus());
    // v ne valide que ce qui est sous les yeux : la première pression ouvre le mouvement, la seconde valide.
    if (ecran.ouvert !== m.id) return ouvrir(m.id, { garderFocus: true });
    agir(() => rpcReleve("banque_valider", { p_lots: [p.lot] }), tr("Mouvement rapproché"));
  });

  const libellePartVue = (m, r) => (m.masque || (r.libelle_masque && (r.cible === "salaire" || r.categorie === "salaires")) ? tr(DETAIL_SALAIRE) : r.libelle_masque ? tr("Détail réservé à qui voit cette fiche") : r.libelle || "");

  function blocValide(m, valides) {
    const salaire = voitSalaires && valides.some((r) => r.cible === "salaire");
    // L'entreprise où la fiche se crée : celle du compte si elle a le module. Sinon la seule qui l'a, ou un bouton par entreprise : le menu ne décide pas.
    const avecPaie = [...new Set([entiteIci(), ...(integre ? integre.entites : [etat.entiteId])])].map((id) => contexteEntreprise(id)).filter((x) => x.moduleActif("salaires") && x.peut("salaires.gerer"));
    const paies = avecPaie.some((x) => x.id === entiteIci()) ? avecPaie.slice(0, 1) : avecPaie;
    return h(
      "div",
      { class: "banque-explique" },
      h("ul", null, valides.map((r) => h("li", null, h("span", { class: "banque-part-type" }, tr(TYPES_PART[r.cible])), h("span", { class: `banque-part-libelle${m.masque || r.libelle_masque ? " masque" : ""}` }, libellePartVue(m, r)), h("span", { class: "banque-part-montant" }, argent(Number(r.montant)))))),
      h("div", { class: "banque-mvt-actions" },
        salaire ? paies.map((paie) => h("a", { class: "bouton secondaire", href: (integre ? integre.lien : (_, a) => a)(paie, lienSalaire(m, ecran.d.mouvements.filter((x) => x.frais_de === m.id).reduce((t, x) => t + Math.abs(Number(x.montant)), 0), devise())) }, paies.length > 1 ? tr("Créer la fiche de salaire, {entreprise}", { entreprise: paie.nom() }) : tr("Créer la fiche de salaire"))) : null,
        ecrit && !m.masque ? h("button", { type: "button", class: "lien", onclick: async () => (await confirmer([tr("Défaire ce rapprochement ? Le mouvement redevient à expliquer. Une dépense créée par la validation reste au registre."), valides.some((r) => r.cible === "commission") ? tr("La commission et son reçu restent comme ils sont notés dans le dossier : corrigez-les dans À encaisser s'ils sont faux.") : ""].filter(Boolean).join(" "), tr("Rouvrir"))) && agir(() => rpcReleve("banque_rouvrir", { p_mouvement: m.id }), tr("Mouvement rouvert")) }, tr("Rouvrir")) : null)
    );
  }

  function blocProposition(m, p, rang) {
    const origine = { regle: tr("Règle"), contrepartie: tr("Compte connu"), ia: tr("IA"), personne: tr("Saisie") }[p.origine] || p.origine;
    const agit = ecrit && !m.masque;
    // Ce qui empêche de la valider (fiche déjà réglée, autre devise, service annulé) : ni coche ni « Valider », la proposition dit pourquoi et quoi faire.
    const bloque = blocage(p);
    // Sur la première proposition, et seulement si aucune ne peut être validée : ces deux gestes portent sur le mouvement, pas sur la proposition.
    const issue = bloque && m.bloque && !rang;
    const coche = agit && !bloque ? h("input", { type: "checkbox", class: "banque-choix", "data-lot": p.lot, "aria-label": tr("Choisir cette proposition pour la valider en lot"), checked: ecran.choisis.has(p.lot), onchange: (e) => cocher(m, p, e.target.checked) }) : null;
    return h(
      "div",
      { class: `banque-proposition${rang ? " autre" : ""}` },
      h("div", { class: "banque-proposition-tete" }, coche, h("span", { class: "banque-origine" }, origine), p.confiance !== null && p.confiance !== undefined ? h("span", { class: `banque-confiance${p.confiance >= 80 ? " forte" : ""}` }, tr("confiance {n} %", { n: p.confiance })) : null),
      h("ul", null, p.parts.map((r) => h("li", null, h("span", { class: "banque-part-type" }, tr(TYPES_PART[r.cible])), h("span", { class: `banque-part-libelle${m.masque || r.libelle_masque ? " masque" : ""}` }, libellePartVue(m, r)), h("span", { class: "banque-part-montant" }, argent(Number(r.montant)))))),
      p.raison ? h("p", { class: "banque-raison" }, lisible(p.raison)) : null,
      bloque ? h("p", { class: "banque-epuise", role: "note" }, icone("alerte", 16), h("span", null, blocageTexte(bloque), agit ? ` ${blocageSuite(bloque, m)}` : "")) : null,
      agit
        ? h("div", { class: "banque-mvt-actions" },
          bloque ? null : h("button", { type: "button", class: "principal", onclick: () => agir(() => rpcReleve("banque_valider", { p_lots: [p.lot] }), tr("Rapprochement validé")) }, tr("Valider")),
          h("button", { type: "button", class: "secondaire", onclick: () => agir(() => rpcReleve("banque_refuser", { p_lots: [p.lot] }), tr("Proposition refusée")) }, tr("Refuser")),
          // Une proposition impossible ne laisse jamais sans issue visible (demande de Jérémy du 02.12.2026) : les deux autres gestes sont ici aussi, pas
          // seulement sous le formulaire, hors de vue. Un mouvement expliqué en partie ne s'ignore pas (la base le refuse).
          !issue ? null : h("button", { type: "button", class: "secondaire", onclick: (e) => allerExpliquer(e.currentTarget) }, tr("Expliquer")),
          !issue || validesDe(m).length ? null : h("button", { type: "button", class: "secondaire", onclick: () => ignorer(m) }, tr("Ignorer")))
        : null
    );
  }

  // Du bouton « Expliquer » d'une proposition au formulaire du même panneau (ou de la feuille du téléphone). Seul le panneau défile, pas la page.
  function allerExpliquer(bouton) {
    const bloc = bouton.closest(".banque-panneau-corps")?.querySelector(".banque-expliquer")?.closest(".banque-panneau-bloc");
    const cadre = bouton.closest(".banque-panneau, .modal-defile");
    if (!bloc || !cadre) return;
    const tete = cadre.querySelector(".banque-panneau-tete");
    cadre.scrollTop += bloc.getBoundingClientRect().top - cadre.getBoundingClientRect().top - (tete ? tete.offsetHeight : 0);
    // Au doigt, le focus va au titre : sur un champ, il ouvrirait la liste ou le clavier.
    const titreBloc = bloc.querySelector("h3");
    titreBloc.tabIndex = -1;
    (window.matchMedia("(pointer: coarse)").matches ? titreBloc : bloc.querySelector("select")).focus({ preventScroll: true });
  }

  async function ignorer(m) {
    const note = h("input", { type: "text", maxlength: 200, id: "banque-note" });
    const fermer = modal(tr("Ignorer ce mouvement"), h("form", { onsubmit: (e) => (e.preventDefault(), fermer(), agir(() => rpcReleve("banque_ignorer", { p_mouvement: m.id, p_note: note.value }), tr("Mouvement ignoré"))) },
      h("p", null, tr("Le mouvement sort de la liste à traiter et apparaît comme ignoré dans la vue du mois.")),
      champ(tr("Pourquoi (pour la fiduciaire)"), note),
      h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Ignorer")))));
  }

  // ---- Panneau du mouvement ----------------------------------------------------------------------------------------------------
  // Bureau large : à droite de la liste, il reste ouvert d'un mouvement à l'autre (j et k). Écran étroit : feuille plein écran.
  const large = () => window.matchMedia("(min-width: 1100px)").matches;
  let fermerFeuille = null;
  // Le contenu de la feuille du téléphone, redessiné avec l'écran : après une validation, elle ne propose plus ce qui est fait.
  let feuille = null;
  // Le contenu du panneau par mouvement ({ noeud, signature, lecture, sale }) : cocher une ligne, changer de filtre ou passer au mouvement suivant ne
  // perd pas une explication commencée. Il est refait quand le mouvement a changé, ou à chaque lecture s'il n'y a pas de saisie.
  const panneaux = new Map();
  const signature = (m) => JSON.stringify([m.statutBase || m.statut, m.note, ecran.d.rapprochements.filter((r) => r.mouvement_id === m.id).map((r) => [r.id, r.statut])]);
  function contenuGarde(m) {
    const a = panneaux.get(m.id);
    if (a && a.signature === signature(m) && (a.sale || a.lecture === lecture)) {
      // Une saisie gardée après une nouvelle lecture : les propositions au-dessus d'elle (validables ou bloquées) sont remises à jour.
      if (a.lecture !== lecture) {
        a.noeud.querySelector(".banque-panneau-proposes").replaceWith(blocProposes(m));
        a.noeud.querySelector(".banque-panneau-doute").replaceWith(blocDoute(m));
        a.noeud.querySelector(".banque-panneau-discuter").replaceWith(blocDiscuter(m));
        a.noeud.querySelector(".banque-fiche-mvt .banque-statut").replaceWith(etiquetteStatut(m));
        a.lecture = lecture;
      }
      return a.noeud;
    }
    const c = { noeud: contenuPanneau(m), signature: signature(m), lecture, sale: false };
    const marquer = (e) => (e.isTrusted || e.choixPersonne) && e.target.closest && e.target.closest(".banque-expliquer, .banque-phrase-form") && (c.sale = true);
    c.noeud.addEventListener("input", marquer);
    c.noeud.addEventListener("change", marquer);
    panneaux.set(m.id, c);
    return c.noeud;
  }
  const saisieEnCours = () => !!ecran.d && [...panneaux].some(([id, c]) => c.sale && ecran.d.mouvements.some((m) => m.id === id && signature(m) === c.signature));
  function ouvrir(id, { garderFocus = false } = {}) {
    ecran.ouvert = id;
    if (!large()) {
      if (fermerFeuille) fermerFeuille();
      ecran.ouvert = id;
      const m = ecran.d.mouvements.find((x) => x.id === id);
      if (!m) return;
      // La feuille protège elle-même sa saisie (confirmation à la fermeture) : elle repart toujours de l'état du mouvement.
      panneaux.delete(id);
      feuille = h("div", { class: "banque-feuille", "data-signature": signature(m) }, contenuPanneau(m));
      // Une explication commencée dans la feuille : « En discuter avec l'Assistant » la demande avant de partir.
      for (const type of ["input", "change"]) feuille.addEventListener(type, (e) => e.isTrusted && e.target.closest(".banque-expliquer, .banque-phrase-form") && (e.currentTarget.dataset.sale = "1"));
      fermerFeuille = modal(titrePanneau(m), feuille, { large: true, ferme: () => ((fermerFeuille = null), (feuille = null), (ecran.ouvert = null)) });
      return;
    }
    rendre();
    if (!garderFocus) racine.querySelector(".banque-panneau")?.focus();
    else ligneEcran(id)?.focus();
  }
  function fermerPanneau() {
    const id = ecran.ouvert;
    ecran.ouvert = null;
    rendre();
    ligneEcran(id)?.focus();
  }
  const titrePanneau = (m) => tr("{montant} du {date}", { montant: `${m.montant > 0 ? "+" : "−"} ${argent(Math.abs(m.montant))}`, date: formatDate(m.date) });

  function panneau() {
    const m = ecran.d && ecran.d.mouvements.find((x) => x.id === ecran.ouvert);
    if (!m || !large()) return null;
    // Précédent et suivant suivent la liste affichée ; si le mouvement ouvert n'y est plus (validé, filtré), tout le relevé.
    const affiches = ecran.affiches || [];
    const liste = affiches.includes(m.id) ? affiches : [...ecran.d.mouvements].sort((a, b) => a.rang - b.rang).map((x) => x.id);
    const i = liste.indexOf(m.id);
    return h("aside", { class: "banque-panneau", tabindex: -1, "aria-label": titrePanneau(m) },
      h("div", { class: "banque-panneau-tete" },
        h("h2", null, titrePanneau(m)),
        h("div", { class: "banque-panneau-nav" },
          h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Mouvement précédent"), "aria-keyshortcuts": "k", disabled: i <= 0, onclick: () => ouvrir(liste[i - 1]) }, icone("retour")),
          h("button", { type: "button", class: "bouton-icone banque-suivant", "aria-label": tr("Mouvement suivant"), "aria-keyshortcuts": "j", disabled: i >= liste.length - 1, onclick: () => ouvrir(liste[i + 1]) }, icone("retour")),
          h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Fermer"), "aria-keyshortcuts": "Escape", onclick: fermerPanneau }, icone("fermer")))),
      contenuGarde(m));
  }

  const etiquetteStatut = (m) => h("span", { class: `banque-statut ${m.statut}` }, tr(STATUTS_MOUVEMENT[m.statut]));
  const sectionPanneau = (titre_, ...enfants) => h("section", { class: "banque-panneau-bloc" }, h("h3", null, titre_), ...enfants);
  function blocProposes(m) {
    const propositions = m.statut === "rapproche" || m.statut === "ignore" ? [] : propositionsDe(m);
    return h("div", { class: "banque-panneau-proposes" }, propositions.length ? sectionPanneau(tr("Proposé"), ...propositions.map((p, k) => blocProposition(m, p, k))) : null);
  }
  const genreDe = (m) => { const k = connueDe(m); return k ? GENRES_CONNUS[k.genre] || k.genre : GENRES_CONNUS.partenaire; };
  // Ce que l'IA n'a pas su trancher, tant que le mouvement n'est pas réglé : la question part avec lui (15.12.2026, l'onglet à part gardait
  // ouvertes des questions sur des mouvements déjà validés).
  const doutesDe = (m) => (m.masque || (m.statut !== "a_expliquer" && m.statut !== "propose") ? [] : ((ecran.d && ecran.d.questions) || []).filter((q) => q.statut === "ouverte" && q.mouvements.includes(m.id)));
  const boutonDiscuter = (m, classe) => h("div", { class: classe }, h("button", { type: "button", class: "secondaire", onclick: () => discuter(m) }, icone("assistant", 18), tr("En discuter avec l'Assistant")), h("p", { class: "aide" }, tr("L'Assistant lit ce mouvement, cherche avec vous et prépare le classement. Vous validez ici.")));
  function blocDoute(m) {
    const bloc = h("div", { class: "banque-panneau-doute" });
    const doutes = doutesDe(m);
    if (!doutes.length) return bloc;
    const section = sectionPanneau(tr("L'IA hésite"),
      doutes.map((q) => h("p", { class: "banque-doute-texte" }, lisible(q.question))),
      h("p", { class: "aide" }, tr("Validez, expliquez autrement ou ignorez le mouvement : la question disparaît.")),
      ecrit && assistantIci() ? boutonDiscuter(m, "banque-doute-discuter") : null);
    // Sur téléphone, la feuille donne le focus à son bouton principal, plus bas : elle s'ouvrirait sous la question.
    const titreDoute = section.querySelector("h3");
    titreDoute.tabIndex = -1;
    titreDoute.dataset.autofocus = "";
    bloc.append(section);
    return bloc;
  }
  // Le bouton du bas : avec un doute, il est déjà sous la question. Redessiné avec elle.
  const blocDiscuter = (m) => h("div", { class: "banque-panneau-discuter" }, ecrit && !m.masque && m.statut !== "rapproche" && m.statut !== "ignore" && assistantIci() && !doutesDe(m).length ? boutonDiscuter(m, "banque-discuter") : null);
  function contenuPanneau(m) {
    const propositions = propositionsDe(m);
    const valides = validesDe(m);
    const resteC = resteMouvement(m, valides);
    const cp = m.contrepartie || {};
    const agit = ecrit && !m.masque;
    const ouvert = m.statut !== "rapproche" && m.statut !== "ignore";
    const section = sectionPanneau;
    const preparee = !!prepare && String(m.id).replace(/-/g, "").toLowerCase().startsWith(prepare.ligne) && agit && ouvert;
    const expliquer = agit && ouvert ? section(valides.length && resteC > 0 ? tr("Expliquer le reste ({n})", { n: argent(resteC / 100) }) : propositions.length ? tr("Expliquer autrement") : tr("Expliquer"), formulaireExpliquer(m), valides.length ? null : h("button", { type: "button", class: "lien banque-ignorer", onclick: () => ignorer(m) }, tr("Ignorer ce mouvement"))) : null;
    return h("div", { class: "banque-panneau-corps" },
      h("dl", { class: "banque-fiche-mvt" },
        h("div", null, h("dt", null, tr("Heure")), h("dd", null, m.heure || "—")),
        h("div", null, h("dt", null, tr("Contrepartie")), h("dd", null, m.masque ? tr("Salaire") : [cp.nom, cp.compte ? `${tr("compte")} …${String(cp.compte).slice(-4)}` : ""].filter(Boolean).join(" · ") || "—")),
        titulaireDe(m) ? h("div", null, h("dt", null, tr("Compte connu")), h("dd", null, `${titulaireDe(m)} (${tr(genreDe(m))})`)) : null,
        h("div", null, h("dt", null, tr("Libellé du relevé")), h("dd", null, m.masque ? tr(DETAIL_SALAIRE) : `${m.code} · ${masquerNumeros(m.description)}`)),
        h("div", null, h("dt", null, tr("État")), h("dd", null, etiquetteStatut(m)))),
      preparee ? expliquer : null,
      blocDoute(m),
      agit && ouvert && capacite("phrase") ? section(tr("Dites ce que c'est"), blocPhrase(m)) : null,
      blocProposes(m),
      valides.length ? section(tr("Ce qui l'explique"), blocValide(m, valides)) : null,
      m.statut === "ignore" ? section(tr("Ignoré"), h("p", { class: "banque-note" }, m.note || "—", agit ? h("button", { type: "button", class: "lien", onclick: () => agir(() => rpcReleve("banque_rouvrir", { p_mouvement: m.id }), tr("Mouvement rouvert")) }, tr("Rouvrir")) : null)) : null,
      preparee ? null : expliquer,
      blocDiscuter(m),
      m.masque || !capacite("justificatifs") ? null : section(tr("Justificatif"), blocJustif(m)),
      valides.length ? section(tr("Historique"), h("ul", { class: "banque-historique" }, valides.map((r) => h("li", null, h("time", null, r.decide_le ? formatDate(r.decide_le.slice(0, 10)) : ""), " ", tr("Validé : {nature} ({origine})", { nature: tr(NOM_CIBLE[r.cible] || r.cible), origine: { regle: tr("règle"), contrepartie: tr("compte connu"), ia: tr("proposition de l'IA"), personne: tr("saisie") }[r.origine] || r.origine }))))) : null);
  }

  const connueDe = (m) => (m.masque ? null : contrepartieConnue(m, (ecran.d && ecran.d.contreparties) || []));
  // Le nom du titulaire : un compte appris, sinon le numéro noté sur la fiche d'un partenaire (celui que les règles reconnaissent déjà).
  const titulaireDe = (m) => {
    if (m.masque) return "";
    const b = etat.brut || {};
    const ici = entitesOrganisation(b, (compte() || {}).organisation_id);
    return nomConnu(connueDe(m)) || partenaireDuCompte(m, (b.partenaires_prives || []).filter((p) => ici.has(p.entite_id)), b.partenaires || []);
  };
  // L'Assistant de l'entreprise du compte, là où il est allumé et permis (les mêmes conditions que depuis WhatsApp).
  const assistantIci = () => {
    const id = entiteIci();
    return !!id && agentActif(reglagesDe(id)) && ["partenaires.lire", "dossiers.ecrire"].every((d) => permissionsDe(id).includes(d));
  };
  // La question attend dans la zone de saisie de l'Assistant : la personne ajoute ce qu'elle sait et envoie elle-même.
  async function discuter(m) {
    if (saisieEnCours() || (feuille && feuille.dataset.sale)) {
      if (!(await confirmer(tr(garde.message), tr("Quitter sans enregistrer"), true, tr("Continuer la saisie")))) return;
      panneaux.clear();
    }
    const cp = m.contrepartie || {};
    const qui = [titulaireDe(m) || cp.nom, cp.compte ? `${tr("compte")} …${String(cp.compte).slice(-4)}` : ""].filter(Boolean).join(", ");
    const doutes = doutesDe(m);
    const vars = {
      ref: String(m.id).replace(/-/g, "").slice(0, 8),
      date: formatDate(m.date),
      montant: `${m.montant > 0 ? "+" : "−"} ${argent(Math.abs(m.montant))}`,
      qui: qui ? ` (${qui})` : "",
      question: doutes.map((q) => lisible(q.question)).join(" "),
    };
    const texte = doutes.length
      ? tr("Banque, mouvement M-{ref} du {date}, {montant}{qui}. L'IA du relevé demande « {question} ». Ce que je sais : ", vars)
      : tr("Banque, mouvement M-{ref} du {date}, {montant}{qui}. Aide-moi à trouver ce que c'est. Ce que je sais : ", vars);
    try {
      sessionStorage.setItem(CLE_BROUILLON, texte);
    } catch {
      return toast(tr("Ce navigateur refuse le stockage de la page : ouvrez l'Assistant et collez l'échange."), true);
    }
    const id = entiteIci();
    if (fermerFeuille) fermerFeuille();
    passerDans(id);
    naviguer("#/agent/nouvelle");
  }
  // Ce que la banque sait de chaque compte : retenu à chaque validation, à oublier s'il est faux.
  function fenetreConnus() {
    const liste = h("div", { class: "banque-comptes" });
    const cherche = h("input", { type: "search", class: "banque-connus-cherche", "aria-label": tr("Chercher un compte"), placeholder: tr("Nom ou fin du numéro"), oninput: () => dessiner() });
    const dessiner = () => {
      const q = cherche.value.trim().toLowerCase();
      const tous = (ecran.d && ecran.d.contreparties) || [];
      const vus = tous.filter((k) => !q || `${nomConnu(k)} ${k.nom} ${String(k.compte).slice(-4)}`.toLowerCase().includes(q));
      liste.replaceChildren(...(vus.length
        ? vus.map((k) => h("article", { class: "carte banque-connu" },
          h("p", { class: "carte-titre" }, nomConnu(k)),
          h("p", { class: "carte-sous" }, [tr(GENRES_CONNUS[k.genre] || k.genre), k.compte ? `${tr("compte")} …${String(k.compte).slice(-4)}` : tr("reconnu par le nom"), k.nom && k.nom !== nomConnu(k) ? k.nom : "", k.dernier_le ? tr("vu le {date}", { date: formatDate(k.dernier_le.slice(0, 10)) }) : ""].filter(Boolean).join(" · ")),
          ecrit ? h("button", { type: "button", class: "lien", onclick: async () => {
            if (!(await confirmer(tr("Oublier ce compte ? Il sera retenu de nouveau à la prochaine validation d'un de ses mouvements."), tr("Oublier"), true))) return;
            await agir(() => etat.store.banqueRpc("banque_contrepartie_oublier", { p_id: k.id }), tr("Compte oublié"));
            dessiner();
          } }, tr("Oublier")) : null))
        : [h("p", { class: "banque-vide" }, tous.length ? tr("Aucun compte ne correspond.") : tr("Aucun compte retenu pour l'instant. Chaque rapprochement validé en retient un."))]));
    };
    dessiner();
    modal(tr("Comptes connus"), h("div", null, h("p", { class: "aide" }, tr("Pour corriger un compte, validez un de ses mouvements avec la bonne personne, ou oubliez-le.")), cherche, liste), { large: true });
  }
  const boutonConnus = () => (ecran.d && ecran.d.contreparties ? h("button", { type: "button", class: "secondaire", onclick: fenetreConnus }, tr("Comptes connus")) : null);

  // « Dites ce que c'est » : une phrase en langage courant, traduite en proposition structurée (l'IA en ligne, des règles simples en
  // démo). Rien n'est écrit avant que la personne valide la proposition affichée.
  function blocPhrase(m) {
    const texte = h("textarea", { rows: 2, maxlength: 600, class: "banque-phrase", "aria-label": tr("Ce qu'est ce mouvement, en une phrase"), placeholder: tr("Ex. : complément de commission du dossier {ref}, la commission était de {montant}", { ref: exempleRef(), montant: "225" }) });
    const resultat = h("div", { class: "banque-phrase-resultat", "aria-live": "polite" });
    const bouton = h("button", { type: "submit", class: "secondaire" }, icone("etincelle"), tr("Proposer"));
    const formulaire = h("form", { class: "banque-phrase-form", onsubmit: async (e) => {
      e.preventDefault();
      if (!texte.value.trim()) return texte.focus();
      bouton.disabled = true;
      resultat.replaceChildren(h("p", { class: "aide" }, tr("Lecture de la phrase…")));
      try {
        const r = await etat.store.banqueFonction({ action: "traduire", compte_id: ecran.compteId, mouvement_id: m.id, texte: texte.value.trim() });
        if (r.statut !== 200) return resultat.replaceChildren(h("p", { class: "erreur", role: "alert" }, erreurTexte(r.corps.erreur)));
        montrerProposition(m, r.corps.proposition, texte.value.trim(), resultat);
      } catch (err) {
        resultat.replaceChildren(h("p", { class: "erreur", role: "alert" }, tr(refusLisible(err.message))));
      } finally {
        bouton.disabled = false;
      }
    } }, texte, h("div", { class: "banque-phrase-actions" }, h("span", { class: "aide" }, tr("Rien n'est enregistré avant votre validation.")), bouton));
    texte.onkeydown = (e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && formulaire.requestSubmit();
    return h("div", null, formulaire, resultat);
  }
  const exempleRef = () => ((etat.brut.dossiers || []).find((d) => d.ref) || {}).ref || "2026-001";

  function montrerProposition(m, p, phrase, zone) {
    if (!p || !p.comprise || !p.parts.length) return zone.replaceChildren(h("p", { class: "aide" }, tr("Je n'ai pas compris cette phrase. Citez la nature (commission, salaire, remboursement…) et le dossier ou le partenaire, ou expliquez avec le formulaire ci-dessous.")));
    const nature = tr(NOM_CIBLE[p.parts[0].cible] || p.parts[0].cible);
    const fiche = p.resume && p.resume.fiche ? h("span", { class: "banque-phrase-fiche" }, p.resume.fiche) : null;
    const correction = p.correction;
    const valider = h("button", { type: "button", class: "principal", onclick: async () => {
      valider.disabled = true;
      try {
        const parts = p.parts.map((x) => ({ ...x, libelle: x.libelle || tr(NOM_CIBLE[x.cible] || x.cible), apprendre: genrePour(x.cible) }));
        const corrections = correction ? [{ rang: 0, reservationId: correction.reservation_id, juste: correction.apres, motif: "erreur_saisie", note: tr("Corrigée depuis la Banque : {phrase}", { phrase }).slice(0, 200), enPlus: null }] : [];
        await agir(() => enregistrer(m, parts, corrections), texteEnregistre);
      } catch (err) {
        toast(tr(refusLisible(err.message)), true);
        valider.disabled = false;
      }
    } }, icone("coche"), correction ? tr("Corriger et valider") : tr("Valider"));
    zone.replaceChildren(h("div", { class: "banque-phrase-proposition" },
      h("p", { class: "banque-phrase-ligne" }, h("strong", null, nature), fiche, h("span", { class: "banque-part-montant" }, argent(p.parts.reduce((t, x) => t + Number(x.montant), 0)))),
      correction ? h("p", { class: "banque-phrase-correction" }, icone("alerte", 16), tr("La commission du service passe de {avant} à {apres} (motif : erreur de saisie). La correction est notée au journal.", { avant: correction.avant === null ? "—" : argent(correction.avant), apres: argent(correction.apres) })) : null,
      h("div", { class: "banque-mvt-actions" }, valider)));
  }

  // Enregistrer l'explication d'un mouvement, avec les commissions corrigées s'il y en a. Rien ne s'écrit avant ce geste. Dans l'ordre, sur des lignes
  // relues juste avant (un encaissement noté entre-temps n'est jamais écrasé) :
  //   1. la commission prévue corrigée (corriger_commission : motif et trace), ou la correction d'un service soldé ;
  //   2. le classement du mouvement ;
  //   3. le reçu noté, quand la ligne de banque existe.
  // Classement refusé : un service soldé est remis comme avant ; une commission prévue corrigée reste (elle est juste) et l'écran le dit.
  // `corrections` : [{ rang (part), reservationId, juste, motif, note, enPlus }]. Le service peut être d'une autre entreprise de l'organisation.
  const refusConnu = (message) => REFUS_BASE.some((x) => x === message || tr(x) === message) || /violates|duplicate key|permission denied|deadlock/i.test(message || "");
  const motifRefus = (err) => {
    // La base nomme son refus (corriger_commission:code) : en mots, jamais le code.
    const code = (String(err.message || "").match(/corriger_commission:(\w+)/) || [])[1];
    return code ? new Error(tr(REFUS_CORRECTION_BANQUE[code] || REFUS_CORRECTION_BANQUE.autre)) : err;
  };
  const ecrireNet = (id, patch, lu) => appliquerLignes(async () => {
    const x = await etat.store.modifierNetSi(id, patch, lu);
    return { resultat: x, lignes: { reservations_nets: [x] } };
  });
  // Les corrections de services soldés écrites et pas encore suivies d'un classement certain (coupure) : { n (ligne d'avant), plan, choix }.
  const reprises = new Map();
  const oublierReprises = (m) => [...reprises.keys()].filter((k) => k.startsWith(`${m.id}:`)).forEach((k) => reprises.delete(k));
  const memeNet = (a, b) => ["commission_prevue", "commission_recue"].every((k) => (nombre(a[k]) === null ? null : Math.round(nombre(a[k]) * 100)) === (nombre(b[k]) === null ? null : Math.round(nombre(b[k]) * 100))) && (a.commission_recue_le || null) === (b.commission_recue_le || null);
  // Remet un service soldé comme avant. Si l'écriture à défaire n'était en fait pas passée, il n'y a rien à remettre.
  async function remettreNet(n, plan) {
    try {
      await ecrireNet(n.id, plan.retour, { ...n, ...plan.solde });
    } catch (err) {
      const reel = ((await etat.store.netsReservations([n.reservation_id])) || []).find((x) => x.id === n.id);
      if (!reel || !memeNet(reel, n)) throw err;
    }
  }
  // Les mouvements dont on ne sait pas si l'enregistrement est passé (coupure), avec les reçus qui restaient à noter.
  const incertains = new Map();
  const dejaClasse = (d, m) => {
    const avant = new Set(ecran.d.rapprochements.map((r) => r.id));
    return d.rapprochements.some((r) => r.mouvement_id === m.id && r.statut === "valide" && !avant.has(r.id));
  };
  // Le mouvement est classé : un reçu qui ne s'écrit pas ne doit pas faire croire le contraire.
  async function finirEnregistrement(m, corrections, aNoter) {
    oublierReprises(m);
    incertains.delete(m.id);
    retirerAvertissements(m.id);
    let recuManque = false;
    for (const x of aNoter) await ecrireNet(x.ligne.id, x.recu, x.ligne).catch(() => (recuManque = true));
    return { corrigees: corrections.length, recuManque };
  }
  async function enregistrer(m, parts, corrections = []) {
    // Après une coupure, savoir d'abord si le premier essai était passé : le refaire serait refusé, et défaire la correction serait faux.
    if (incertains.has(m.id)) {
      const d = await etat.store.banqueMois(ecran.compteId, ecran.periode, []);
      if (dejaClasse(d, m)) return finirEnregistrement(m, corrections, incertains.get(m.id));
      incertains.delete(m.id);
    }
    const faites = [];
    const aNoter = [];
    const defaire = [];
    try {
      for (const c of corrections) {
        const r = (etat.brut.reservations || []).find((x) => x.id === c.reservationId);
        if (!r) throw new Error(tr("Service introuvable"));
        const lireNet = async () => ((await etat.store.netsReservations([r.id])) || []).find((x) => x.reservation_id === r.id) || null;
        let n = await lireNet();
        // Une première tentative coupée a déjà écrit cette correction (service soldé) : ne rien recalculer, sinon le virement compterait deux fois.
        const cleReprise = `${m.id}:${r.id}`;
        const reprise = reprises.get(cleReprise);
        const choix = JSON.stringify([c.juste, c.enPlus, c.motif, c.note, Number(parts[c.rang].montant)]);
        if (reprise && n && memeNet(n, { ...reprise.n, ...reprise.plan.solde })) {
          if (reprise.choix === choix) {
            defaire.push(() => remettreNet(reprise.n, reprise.plan));
            parts[c.rang] = { ...parts[c.rang], cible_id: n.id };
            continue;
          }
          // La personne a changé sa réponse entre-temps : repartir de l'état d'avant, jamais de la première écriture.
          await remettreNet(reprise.n, reprise.plan);
          n = await lireNet();
        }
        reprises.delete(cleReprise);
        const plan = planCorrection(r, n, { juste: c.juste, motif: c.motif, note: c.note, enPlus: c.enPlus, dejaBanque: n ? (dejaParFiche().get(`commission:${n.id}`) || 0) / 100 : 0, partMouvement: Number(parts[c.rang].montant), date: m.date });
        // Déjà la commission notée (correction passée avant un classement refusé, ou faite par quelqu'un d'autre) : rien à écrire, on classe.
        if (plan.erreur && !(plan.erreur === "inchange" && n)) throw new Error(tr(REFUS_CORRECTION_BANQUE[plan.erreur] || REFUS_CORRECTION_BANQUE.autre));
        let ligne = n;
        if (plan.solde) {
          // Prévu avant l'écriture : si sa réponse se perd, on sait quand même remettre l'état d'avant.
          const remettre = () => remettreNet(n, plan);
          defaire.push(remettre);
          reprises.set(cleReprise, { n, plan, choix });
          ligne = (await ecrireNet(n.id, plan.solde, n).catch((err) => {
            // Changée ailleurs entre la lecture et l'écriture : rien n'est de nous, rien à remettre.
            if (err.conflit) (defaire.splice(defaire.indexOf(remettre), 1), reprises.delete(cleReprise));
            throw err;
          })).resultat;
        }
        if (plan.prevue) {
          await appliquerLignes(async () => {
            const x = await etat.store.corrigerCommission({ reservationId: r.id, entiteId: r.entite_id, commission: plan.prevue.commission, prix: null, motif: c.motif, note: plan.prevue.note, lu: luCorrection(r, n), documents: [] });
            ligne = (x && x.nets) || ligne;
            return { resultat: x, lignes: { reservations_nets: x && x.nets ? [x.nets] : [], reservations: x && x.reservation ? [x.reservation] : [] } };
          });
        }
        // Un service sans ligne de commission en reçoit une : la part la vise.
        if (ligne) parts[c.rang] = { ...parts[c.rang], cible_id: ligne.id };
        if (plan.recu && ligne) aNoter.push({ ligne, recu: plan.recu });
        if (plan.prevue) faites.push(plan);
      }
      await rpcReleve("banque_classer", { p_mouvement: m.id, p_parts: parts }).catch(async (err) => {
        // Un refus connu de la base n'a rien écrit. Sinon (réseau coupé), la réponse a pu se perdre après l'enregistrement : on relit avant de défaire.
        if (refusConnu(err.message)) throw err;
        const d = await etat.store.banqueMois(ecran.compteId, ecran.periode, []).catch(() => null);
        if (!d) incertains.set(m.id, aNoter);
        if (!d) throw Object.assign(new Error([tr("La connexion a coupé pendant l'enregistrement : vérifiez le réseau, puis recommencez ici même."), defaire.length || faites.length ? tr("La commission est peut-être déjà corrigée.") : ""].filter(Boolean).join(" ")), { incertain: true, aReprendre: m.id });
        if (!dejaClasse(d, m)) throw err;
      });
    } catch (err) {
      if (err.incertain) throw err;
      let remis = true;
      for (const f of defaire) await f().catch(() => (remis = false));
      if (remis) oublierReprises(m);
      const raison = tr(refusLisible(motifRefus(err).message || String(err))).replace(/[^.!?]$/, "$&.");
      if (!remis) throw Object.assign(new Error(tr("{raison} La commission corrigée n'a pas pu être remise comme avant : vérifiez-la dans le dossier.", { raison })), { aReprendre: m.id });
      if (faites.length) throw Object.assign(new Error(tr("{raison} La commission est corrigée, mais le mouvement reste à expliquer.", { raison })), { aReprendre: m.id });
      throw new Error(raison);
    }
    return finirEnregistrement(m, corrections, aNoter);
  }
  const texteEnregistre = (r) => (r.recuManque ? tr("Mouvement expliqué. Le reçu de la commission a changé ailleurs entre-temps : vérifiez-le dans À encaisser.") : r.corrigees ? tr("Mouvement expliqué, commission corrigée") : tr("Mouvement expliqué"));
  const peutCorriger = (entiteId) => ["partenaires.nets", "dossiers.ecrire"].every((d) => permissionsDe(entiteId).includes(d));
  // Ce qui est déjà validé sur chaque fiche, tous relevés confondus (centièmes), comme la base le compte.
  function dejaParFiche() {
    const deja = new Map();
    for (const r of [...ecran.d.rapprochements, ...(ecran.d.autresParts || [])]) if (r.statut === "valide" && r.cible_id) deja.set(`${r.cible}:${r.cible_id}`, (deja.get(`${r.cible}:${r.cible_id}`) || 0) + Math.round(Number(r.montant) * 100));
    return deja;
  }

  // Expliquer à la main : une ou plusieurs parts, validées aussitôt. Une nature qui règle une fiche (paiement, commission, net, service
  // remboursé) se choisit dans la liste des fiches de toutes les entreprises de l'organisation ; une commission fausse ou manquante se
  // corrige sur place.
  function formulaireExpliquer(m) {
    const entree = m.montant > 0;
    const natures = naturesDuSens(m.montant).filter((t) => voitSalaires || t !== "salaire");
    const cats = ecran.d.categories.filter((c) => c.actif && categorieProposee(c));
    const c = compte() || {};
    const entites = entitesOrganisation(etat.brut, c.organisation_id || orgActive);
    // Relu à chaque liste : le formulaire peut rester ouvert pendant qu'un autre mouvement est validé.
    // Un remboursement client se compte à part des paiements (sorte « rembourse_client »).
    const dejaRembourse = (deja) => new Map([...deja].filter(([k]) => k.startsWith("rembourse_client:")).map(([k, v]) => [k.replace("rembourse_client:", "paiement:"), v]));
    // La devise d'une fiche : celle de son entreprise (réglages) ; le compte a la sienne.
    const deviseDe = deviseEntite;
    let autresDevises = false;
    // Les paiements des clients se lisent à la demande, autour de la date du mouvement, dans chaque entreprise de l'organisation.
    let paiements = null;
    const lirePaiements = async () => {
      if (paiements) return paiements;
      const jour = (n) => new Date(Date.parse(`${m.date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      const lus = await Promise.all([...entites].map((id) => etat.store.paiementsPeriode({ entiteId: id, du: jour(-120), au: jour(30) })));
      paiements = lus.flat().filter(Boolean);
      return paiements;
    };
    const parts = [];
    const corps = h("div", { class: "banque-parts" });
    const reste = h("p", { class: "aide", "aria-live": "polite" });
    // Ce que les parts déjà validées du mouvement laissent à expliquer.
    const aExpliquer = resteMouvement(m, validesDe(m));
    // Le montant d'une part ; un séparateur en fin de frappe (« 150, ») ne le vide pas, un texte illisible compte zéro et est refusé à l'envoi.
    const lu = (entree) => lireMontant(String(entree.value).replace(/[.,'’]$/, "")).valeur || 0;
    const resteCentiemes = () => aExpliquer - parts.reduce((t, p) => t + Math.round(lu(p.somme) * 100), 0);
    const plat = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const nomCp = plat((m.contrepartie || {}).nom || m.description);
    const connue = connueDe(m);
    const partenaireConnu = (connue && connue.genre === "partenaire" && (etat.brut.partenaires || []).find((x) => x.id === connue.partenaire_id)) || (nomCp ? (etat.brut.partenaires || []).find((x) => plat(x.nom).length >= 4 && nomCp.includes(plat(x.nom))) : null);

    function choixFiche(part, nomGroupe) {
      const recherche = h("input", { type: "search", class: "banque-fiche-recherche", "aria-label": tr("Chercher une fiche"), placeholder: tr("Partenaire, dossier, montant…") });
      const liste = h("div", { class: "banque-fiches", role: "radiogroup", "aria-label": tr("Fiches") });
      const correction = h("div", { class: "banque-correction" });
      const caseDevises = h("input", { type: "checkbox", onchange: (e) => ((autresDevises = e.target.checked), dessiner()) });
      const ligneDevises = h("label", { class: "case banque-autres-devises", hidden: true }, caseDevises, h("span", null));
      const noeud = h("div", { class: "banque-fiche-choix" }, recherche, liste, ligneDevises, correction);
      let jeton = 0;
      let fiches = [];
      // Déjà rapprochée pour tout son montant. Une commission dans ce cas se choisit quand même, pour la corriger (complément reçu : elle était
      // notée trop bas) ; rien ne s'enregistre dessus tant qu'elle ne l'est pas.
      const epuisee = (f) => f.deja > 0 && f.reste === 0;
      // Déjà liée à ce mouvement par une part validée : la base n'en accepte pas une seconde (index de la migration 205).
      const liees = new Set(validesDe(m).filter((r) => r.cible_id).map((r) => `${r.cible}:${r.cible_id}`));
      const liee = (f) => liees.has(`${NATURES[part.type.value].cible}:${f.id}`);
      // Ce que cette part peut prendre : le reste du mouvement, les autres parts déduites.
      const dispo = () => Math.max(0, resteCentiemes() + Math.round(lu(part.somme) * 100)) / 100;
      const poser = (montant) => ((part.somme.value = String(arrondi(montant))), (part.pose = part.somme.value), part.somme.dispatchEvent(new Event("valeur-posee")));
      async function dessiner() {
        const genre = NATURES[part.type.value].fiche;
        const moi = ++jeton;
        const deja = dejaParFiche();
        const montantPart = lu(part.somme) || aExpliquer / 100;
        if (genre === "paiement" || genre === "remboursement") {
          liste.replaceChildren(h("p", { class: "aide" }, tr("Lecture des paiements…")));
          let lus;
          try {
            lus = await lirePaiements();
          } catch (err) {
            if (moi === jeton) liste.replaceChildren(h("p", { class: "aide erreur", role: "alert" }, tr("Lecture des paiements impossible : {message}", { message: tr(refusLisible(err.message)) })));
            return;
          }
          if (moi !== jeton) return;
          // Un remboursement noté dans un dossier est un paiement négatif : montré et comparé en positif.
          const signes = genre === "remboursement" ? lus.filter((p) => Number(p.montant) < 0).map((p) => ({ ...p, montant: Math.abs(Number(p.montant)) })) : lus;
          fiches = paiementsCandidats(etat.brut, signes, { montant: montantPart, date: m.date, recherche: recherche.value, deja: genre === "remboursement" ? dejaRembourse(deja) : deja, devise: devise(), deviseDe, autresDevises: true }).map((p) => ({ id: p.id, titre: [p.client, p.ref].filter(Boolean).join(" · ") || tr("Paiement"), detail: [formatDate(p.date), p.moyen ? tr(nomMoyen([...MOYENS_DEFAUT, ...((reglagesDe(p.entite_id) || {}).moyens || [])], p.moyen)) : "", p.origine ? tr("reçu {montant}", { montant: formatMontant(p.origine.montant, p.origine.devise) }) : ""].filter(Boolean).join(" · "), montant: p.montant, devise: p.devise, autreDevise: p.autreDevise, reste: p.reste, deja: p.deja, exact: p.exact }));
        } else {
          fiches = fichesCandidates(etat.brut, { cible: genre === "net" ? "net" : genre === "service" ? "service" : "commission", entites, montant: montantPart, date: m.date, recherche: recherche.value, deja, manquantes: genre === "commission", devise: devise(), deviseDe, autresDevises: true }).map((f) => ({ id: f.id, titre: [f.partenaire, f.ref, f.client].filter(Boolean).join(" · ") || tr("Service"), detail: [f.libelle, f.date ? formatDate(f.date) : "", f.annule ? tr("annulé") : ""].filter(Boolean).join(" · "), montant: f.attendu, devise: f.devise, autreDevise: f.autreDevise, reste: f.reste, deja: f.deja, exact: f.exact, prevue: f.prevue, recue: f.recue, soldee: f.soldee, manquante: f.attendu === null, entite_id: f.entite_id, reservation_id: f.reservation_id }));
        }
        // Les fiches d'une autre devise que le compte : cachées par défaut, montrées sur demande, jamais choisissables (la base compare les
        // montants sans conversion : 200 CHF ne règlent pas 200 THB).
        {
          const autres = fiches.filter((f) => f.autreDevise).length;
          ligneDevises.hidden = !autres;
          ligneDevises.lastChild.textContent = unOuPlusieurs(autres, N_("Montrer la fiche dans une autre devise que le compte"), N_("Montrer les {n} fiches dans une autre devise que le compte"));
          if (!autresDevises) fiches = fiches.filter((f) => !f.autreDevise);
        }
        if (part.fiche && !fiches.some((f) => f.id === part.fiche)) (part.fiche = null), (part.ficheTexte = ""), (part.correction = null), majReste();
        dessinerCorrection();
        if (!fiches.length) {
          liste.replaceChildren(h("p", { class: "aide" }, recherche.value ? tr("Aucune fiche ne correspond à cette recherche.") : genre === "paiement" ? tr("Aucun paiement de client enregistré autour de cette date. Enregistrez-le dans le dossier, puis revenez ici.") : tr("Aucun service avec un montant attendu. Notez-le dans le dossier, puis revenez ici.")));
          return;
        }
        // Rien ne tombe juste : le dire, plutôt que laisser croire que la première fiche est la bonne.
        const rienDeJuste = genre !== "service" && !recherche.value && !fiches.some((f) => f.exact && !f.autreDevise);
        liste.replaceChildren(...(rienDeJuste ? [h("p", { class: "aide" }, tr("Aucune fiche n'attend exactement {n} : les plus proches d'abord.", { n: argent(montantPart) }))] : []), ...fiches.map((f) => h("label", { class: "case banque-fiche", "data-epuisee": f.deja > 0 && f.reste === 0 ? "" : null }, h("input", { type: "radio", name: nomGroupe, value: f.id, checked: part.fiche === f.id, disabled: (epuisee(f) && !(NATURES[part.type.value].fiche === "commission" && peutCorriger(f.entite_id))) || f.autreDevise || liee(f), onchange: () => {
          part.fiche = f.id;
          part.ficheTexte = f.titre;
          part.correction = null;
          const genre = NATURES[part.type.value].fiche;
          // Un service remboursé ne fixe pas le montant (le remboursement n'est pas son prix) ; une fiche à régler, oui.
          const vise = f.reste > 0 ? f.reste : epuisee(f) ? 0 : f.montant;
          if (genre !== "service" && vise > 0) poser(Math.min(vise, dispo()));
          majReste();
          dessinerCorrection();
        } }),
          h("span", { class: "banque-fiche-texte" }, h("span", { class: "banque-fiche-titre" }, f.titre), f.detail ? h("span", { class: "banque-fiche-detail" }, f.detail) : null),
          h("span", { class: "banque-fiche-montant" }, f.manquante ? h("span", { class: "banque-fiche-manque" }, tr("sans commission")) : f.montant === null ? "—" : formatMontant(f.montant, f.devise || devise()), f.autreDevise ? h("span", { class: "banque-fiche-reste" }, tr("autre devise que le compte")) : null, liee(f) ? h("span", { class: "banque-fiche-reste" }, tr("déjà liée à ce mouvement")) : f.deja ? h("span", { class: "banque-fiche-reste" }, tr("{n} déjà rapprochés", { n: argent(f.deja) })) : null))));
      }
      // Sous la liste, pour une commission choisie : son montant noté et le geste pour le corriger (ou le noter s'il manque).
      function dessinerCorrection() {
        part.gardeEnCours = null;
        const f = fiches.find((x) => x.id === part.fiche);
        if (!f || NATURES[part.type.value].fiche !== "commission" || f.autreDevise || !peutCorriger(f.entite_id)) return correction.replaceChildren();
        const nCourant = { recu: f.recue, dejaBanque: f.deja };
        // Le montant que prendra la part une fois la commission corrigée : ce qui reste sur la fiche, dans la limite du mouvement. Un montant tapé par
        // la personne est gardé.
        const partPour = (juste) => (part.pose === part.somme.value || epuisee(f) || f.manquante ? Math.min(Math.max(0, Math.round((Number(juste) - f.deja) * 100) / 100), dispo()) : lu(part.somme));
        const ouvrirForm = () => {
          const d = part.correction || {};
          // Prérempli avec le prévu, jamais avec un acompte reçu (défaut de la relecture : 100 reçus sur 300 faisait proposer 100).
          const montant = entreeMontant({ value: d.juste ?? (f.soldee ? f.recue : f.prevue ?? f.montant) ?? "", "aria-label": tr("Commission juste"), oninput: () => majEnPlus() });
          // La commission tapée ; null : vide ou illisible (jamais zéro à sa place).
          const juste = () => lireMontant(montant.value).valeur ?? null;
          const motif = h("select", { "aria-label": tr("Motif") }, MOTIFS_CORRECTION.map(([v, t]) => h("option", { value: v, selected: v === (d.motif || "erreur_saisie") }, tr(t))));
          const note = h("input", { type: "text", maxlength: 200, "aria-label": tr("Note"), placeholder: tr("Note (obligatoire pour « Autre »)"), value: d.note || "" });
          // Une partie du reçu noté n'est pas encore en banque : ce virement en fait-il partie ? La personne le sait, pas l'outil.
          const enPlus = h("select", { "aria-label": tr("Ce virement et le reçu déjà noté") }, h("option", { value: "non" }, ""), h("option", { value: "oui" }, ""));
          let touche = d.enPlus !== undefined && d.enPlus !== null;
          let enPlusChange = false;
          enPlus.onchange = () => ((touche = true), (enPlusChange = true));
          const champEnPlus = champ(tr("Ce virement et le reçu déjà noté"), enPlus);
          const majEnPlus = () => {
            const p = partPour(juste());
            const v = versement({ ...nCourant, partMouvement: p, juste: juste() });
            champEnPlus.hidden = !v.ambigu;
            enPlus.options[0].textContent = tr("Il fait partie des {n} déjà notés reçus", { n: argent(f.recue || 0) });
            enPlus.options[1].textContent = tr("Il s'ajoute aux {n} déjà notés reçus", { n: argent(f.recue || 0) });
            if (!touche) enPlus.value = v.defaut ? "oui" : "non";
          };
          if (touche) enPlus.value = d.enPlus ? "oui" : "non";
          majEnPlus();
          // Le formulaire laissé ouvert : « Enregistrer » garde ce qui y est écrit, ou s'arrête sur son erreur. Rien de changé : il est ignoré.
          const depart = [montant, motif, note].map((x) => x.value).join("|");
          part.gardeEnCours = () => {
            // Seul « s'ajoute » ou « fait partie » a changé et cela n'écrit rien de plus : il n'y a pas de correction à garder.
            if ([montant, motif, note].map((x) => x.value).join("|") === depart && (!enPlusChange || preparerPlan().plan.erreur === "inchange")) return true;
            garder.click();
            return !part.gardeEnCours;
          };
          const preparerPlan = () => {
            const r = (etat.brut.reservations || []).find((x) => x.id === f.reservation_id);
            const n = (etat.brut.reservations_nets || []).find((x) => x.reservation_id === f.reservation_id) || null;
            const p = partPour(juste());
            const choix = { juste: juste(), motif: motif.value, note: note.value.trim(), enPlus: champEnPlus.hidden ? null : enPlus.value === "oui" };
            const plan = planCorrection(r || {}, n, { ...choix, dejaBanque: f.deja, partMouvement: p, date: m.date });
            return { p, choix, plan };
          };
          const garder = h("button", { type: "button", class: "secondaire petit", onclick: () => {
            if (montantDuChamp(montant, lireMontant) === undefined) return;
            const { p, choix, plan } = preparerPlan();
            if (plan.erreur) return toast(tr(REFUS_CORRECTION_BANQUE[plan.erreur] || REFUS_CORRECTION_BANQUE.autre), true);
            part.correction = { ...choix, reservationId: f.reservation_id, deja: f.deja };
            if (p > 0) poser(p);
            dessinerCorrection();
            majReste();
            correction.querySelector("button")?.focus();
          } }, tr("Garder cette commission"));
          correction.replaceChildren(h("div", { class: "banque-correction-form", onkeydown: (e) => e.key === "Enter" && e.target.matches("input") && (e.preventDefault(), garder.click()) }, champ(tr("Commission juste"), montant), champ(tr("Motif"), motif), champ(tr("Note"), note), champEnPlus,
            h("div", { class: "banque-correction-pied" }, garder, h("button", { type: "button", class: "lien", onclick: () => dessinerCorrection() }, tr("Renoncer")))));
          montrerCompris(montant, f.devise || devise(), lireMontant);
          montant.focus();
        };
        if (part.correction) {
          const c = part.correction;
          return correction.replaceChildren(h("p", { class: "banque-correction-ligne banque-correction-prete" }, icone("coche", 16),
            h("span", null, f.manquante ? tr("Commission à noter : {apres}. Elle s'écrit avec « Enregistrer ».", { apres: argent(c.juste) }) : tr("Commission corrigée de {avant} à {apres}. Elle s'écrit avec « Enregistrer », avec son motif au journal.", { avant: argent(f.soldee ? f.recue : f.prevue ?? f.montant), apres: argent(c.juste) })),
            h("button", { type: "button", class: "lien", onclick: ouvrirForm }, tr("Modifier")),
            h("button", { type: "button", class: "lien", onclick: () => ((part.correction = null), majReste(), dessinerCorrection()) }, tr("Retirer"))));
        }
        const etatRecu = f.recue ? (f.soldee ? tr("Soldée : {n} reçus.", { n: argent(f.recue) }) : tr("{recu} reçus sur {prevu}.", { recu: argent(f.recue), prevu: argent(f.prevue ?? f.montant) })) : "";
        correction.replaceChildren(h("p", { class: "banque-correction-ligne" },
          f.manquante ? tr("Aucune commission n'est notée sur ce service.") : epuisee(f) ? tr("Cette commission ({montant}) est déjà rapprochée en entier. Si ce virement la complète, elle était notée trop bas.", { montant: argent(f.montant) }) : [tr("Commission notée sur ce service : {montant}.", { montant: argent(f.soldee ? f.recue : f.prevue ?? f.montant) }), etatRecu].filter(Boolean).join(" "),
          h("button", { type: "button", class: "lien", onclick: ouvrirForm }, f.manquante ? tr("La noter") : tr("Elle est fausse : la corriger"))));
      }
      let attente = null;
      recherche.oninput = () => (clearTimeout(attente), (attente = setTimeout(() => ((attente = null), dessiner()), 150)));
      recherche.onkeydown = (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        clearTimeout(attente);
        attente = null;
        dessiner();
      };
      const finir = async () => {
        if (!attente) return;
        clearTimeout(attente);
        attente = null;
        await dessiner();
      };
      part.epuisee = () => !part.correction && fiches.some((x) => x.id === part.fiche && epuisee(x));
      // Plus que ce que la fiche attend encore (commission corrigée comprise) : la base le refuserait.
      part.depasse = () => {
        const f = fiches.find((x) => x.id === part.fiche);
        if (!f || f.montant === null && !part.correction || NATURES[part.type.value].fiche === "service") return false;
        const libre = part.correction ? part.correction.juste - f.deja : f.deja ? f.reste : f.montant;
        return Math.round(lu(part.somme) * 100) > Math.round(libre * 100);
      };
      part.manquante = () => !part.correction && NATURES[part.type.value].fiche === "commission" && !!(fiches.find((x) => x.id === part.fiche) || {}).manquante;
      // La recherche désigne quelqu'un et une seule de ses fiches tombe juste : elle est cochée, comme si la personne l'avait touchée. Sinon rien
      // n'est coché : un montant qui ne colle pas ou une recherche vide ne désignent personne.
      const preselectionner = async () => {
        const nature = part.type.value;
        await dessiner();
        if (part.type.value !== nature || !recherche.value.trim() || part.fiche) return;
        const justes = fiches.filter((f) => f.exact && !epuisee(f) && !f.autreDevise && !liee(f));
        const radio = justes.length === 1 && [...liste.querySelectorAll("input[type=radio]")].find((x) => x.value === justes[0].id);
        if (radio && !radio.disabled) (radio.checked = true), radio.dispatchEvent(new Event("change"));
      };
      return { noeud, dessiner, finir, preselectionner, chercher: (texte) => (recherche.value = texte) };
    }

    const ajouterPart = (montant) => {
      const rang = parts.length;
      const type = h("select", { "aria-label": tr("Nature") }, natures.map((t) => h("option", { value: t }, tr(NATURES[t].libelle))));
      const cat = h("select", { "aria-label": tr("Catégorie") }, cats.map((x) => h("option", { value: x.cle }, x.libelle)));
      const somme = entreeMontant({ value: montant, "aria-label": tr("Montant"), oninput: () => majReste() });
      const blocSomme = h("div", { class: "montant-bloc banque-part-somme" }, somme);
      montrerCompris(somme, devise, lireMontant);
      const libelle = h("input", { type: "text", maxlength: 200, "aria-label": tr("Libellé"), placeholder: tr("Libellé (facultatif)"), oninput: () => majReste() });
      const p = { type, cat, somme, libelle, fiche: null, ficheTexte: "", correction: null, pose: somme.value };
      const choix = choixFiche(p, `banque-fiche-${m.id}-${rang}-${Date.now()}`);
      p.finir = choix.finir;
      const ligne = h("div", { class: "banque-part" }, type, cat, blocSomme, libelle, parts.length ? h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Retirer cette part"), onclick: () => (ligne.remove(), parts.splice(parts.indexOf(p), 1), majReste()) }, icone("fermer")) : null, choix.noeud);
      const majType = () => {
        cat.hidden = type.value !== "depense";
        const avecFiche = !!NATURES[type.value].fiche;
        choix.noeud.hidden = !avecFiche;
        p.fiche = null;
        p.ficheTexte = "";
        p.correction = null;
        majReste();
        if (avecFiche) choix.dessiner();
      };
      type.onchange = majType;
      // La nature la plus probable d'abord : la proposition en tête, sinon une dépense pour une sortie.
      // Sinon, une contrepartie au nom d'un partenaire connu : commission pour une entrée, net pour une sortie, liste filtrée sur lui.
      const propose = (propositionsDe(m)[0] || { parts: [] }).parts[0];
      const voulu = !rang && prepare && String(m.id).replace(/-/g, "").toLowerCase().startsWith(prepare.ligne) && natures.includes(prepare.nature) ? prepare : null;
      if (voulu) {
        type.value = voulu.nature;
        if (voulu.q) choix.chercher(voulu.q);
        if (cats.some((x) => x.cle === voulu.categorie)) cat.value = voulu.categorie;
        // Sans catégorie reconnue, la première de la liste (frais bancaires) passerait pour un choix : la personne choisit.
        else if (voulu.nature === "depense") (cat.prepend(h("option", { value: "" }, tr("Choisir la catégorie"))), (cat.value = ""));
      } else if (!rang && propose && natures.includes(propose.cible)) type.value = propose.cible;
      else if (!rang && entree && connue && connue.genre === "client" && connue.clients && natures.includes("paiement")) {
        type.value = "paiement";
        choix.chercher(nomConnu(connue));
      } else if (!rang && partenaireConnu) {
        type.value = entree ? "commission" : "net";
        choix.chercher(partenaireConnu.nom);
      } else if (!entree) type.value = "depense";
      parts.push(p);
      corps.append(ligne);
      majType();
      if (voulu) {
        corps.prepend(h("p", { class: "aide banque-prepare", role: "status" }, tr("Préparé avec l'Assistant : vérifiez, puis enregistrez.")));
        if (NATURES[voulu.nature].fiche) choix.preselectionner();
      }
    };
    function majReste() {
      const r = resteCentiemes();
      // Un montant posé n'explique rien tant qu'on n'a pas dit de quoi il s'agit (RC-C07).
      const aChoisir = parts.some((p) => NATURES[p.type.value].fiche && !p.fiche && !(NATURES[p.type.value].cible.startsWith("rembourse_") && p.libelle.value.trim()));
      reste.textContent = r === 0 && aChoisir ? tr("Il reste à choisir de quoi il s'agit.") : r === 0 ? tr("Le montant est entièrement expliqué.") : r > 0 ? tr("Reste {n} à expliquer.", { n: argent(r / 100) }) : tr("Les parts dépassent le mouvement de {n}.", { n: argent(-r / 100) });
      reste.classList.toggle("erreur", r < 0);
      envoyer.textContent = parts.some((p) => p.correction) ? tr("Corriger et enregistrer") : tr("Enregistrer");
    }
    const envoyer = h("button", { type: "submit", class: "principal" }, tr("Enregistrer"));
    ajouterPart(aExpliquer / 100);
    return h("form", {
      class: "banque-expliquer",
      onsubmit: async (e) => {
        e.preventDefault();
        await Promise.all(parts.map((p) => p.finir()));
        if (parts.some((p) => p.gardeEnCours && !p.gardeEnCours())) return;
        // Un service sans commission notée : la noter d'abord, sinon la base accepterait n'importe quel montant dessus.
        if (parts.some((p) => p.manquante && p.manquante())) return toast(tr("Notez d'abord la commission de ce service, sous la liste."), true);
        // La base exige la fiche d'un paiement, d'une commission ou d'un net ; un remboursement peut s'en passer (service ou remboursement
        // jamais saisi dans Gestion), avec un libellé qui dit lequel.
        if (parts.some((p) => p.epuisee())) return toast(tr("Cette fiche est déjà rapprochée en entier : corrigez d'abord son montant, sous la liste."), true);
        const libre = (p) => NATURES[p.type.value].cible.startsWith("rembourse_");
        const sansFiche = parts.find((p) => NATURES[p.type.value].fiche && !p.fiche && !(libre(p) && p.libelle.value.trim()));
        if (sansFiche) return toast(libre(sansFiche) ? tr("Choisissez la fiche de ce remboursement, ou dites dans le libellé de quoi il s'agit.") : tr(MANQUE_FICHE[NATURES[sansFiche.type.value].cible]), true);
        if (parts.some((p) => montantDuChamp(p.somme, lireMontant) === undefined)) return;
        if (parts.some((p) => !(lu(p.somme) > 0))) return toast(tr("Montant manquant"), true);
        if (parts.some((p) => p.depasse())) return toast(tr("Ce montant dépasse celui de la fiche"), true);
        if (parts.some((p) => p.type.value === "depense" && !p.cat.value)) return toast(tr("Choisissez la catégorie de la dépense."), true);
        const visees = parts.filter((p) => p.fiche).map((p) => `${NATURES[p.type.value].cible}:${p.fiche}`);
        if (new Set(visees).size < visees.length) return toast(tr("La même fiche est choisie dans deux parts : réunissez-les en une seule."), true);
        if (resteCentiemes() < 0) return toast(tr("Les parts validées dépassent le montant du mouvement"), true);
        const lignes = parts.map((p) => {
          const n = NATURES[p.type.value];
          const categorie = n.categorie || (n.cible === "depense" ? p.cat.value : "");
          return { cible: n.cible, cible_id: n.fiche ? p.fiche : null, montant: lu(p.somme), categorie, libelle: p.libelle.value.trim() || (n.cible === "depense" ? (ecran.d.categories.find((x) => x.cle === categorie) || {}).libelle || tr(n.libelle) : p.ficheTexte || tr(n.libelle)), apprendre: genrePour(n.cible) };
        });
        const corrections = parts.flatMap((p, rang) => (p.correction ? [{ rang, ...p.correction }] : []));
        agir(() => enregistrer(m, lignes, corrections), texteEnregistre);
      },
    },
    corps,
    reste,
    h("div", { class: "banque-expliquer-pied" },
      h("button", { type: "button", class: "lien", onclick: () => ajouterPart((Math.max(0, resteCentiemes()) / 100) || "") }, icone("ajouter"), tr("Ajouter une part")),
      envoyer));
  }

  // Le justificatif : ce qui est relié seul, les pièces déposées, et le dépôt.
  function blocJustif(m) {
    const j = justifDe(m);
    const lien = async (it) => {
      if (it.sorte !== "piece" || !it.chemin) return;
      try {
        window.open(await etat.store.banqueLienPiece(it.chemin), "_blank", "noopener");
      } catch (err) {
        toast(tr(refusLisible(err.message)), true);
      }
    };
    const pieces = new Set((ecran.d.justificatifs || []).filter((x) => x.mouvement_id === m.id).map((x) => x.id));
    const items = j.items.filter((it) => it.sorte !== "releve").map((it) => h("li", { class: `banque-justif-item ${it.sorte}` },
      icone(it.sorte === "piece" ? "trombone" : "dossiers", 16),
      it.sorte === "piece" && it.chemin ? h("button", { type: "button", class: "lien", onclick: () => lien(it) }, it.titre) : h("span", null, it.sorte === "piece" ? it.titre : tr(it.titre, { numero: it.ref })),
      h("span", { class: "aide" }, it.sorte === "piece" ? tr("pièce déposée") : tr("document de Gestion, relié seul")),
      ecrit && pieces.has(it.id) ? h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Retirer la pièce {nom}", { nom: it.titre }), onclick: async () => (await confirmer(tr("Retirer cette pièce du mouvement ?"), tr("Retirer"))) && agir(() => etat.store.banqueRetirerJustificatif(it.id), tr("Pièce retirée")) }, icone("fermer", 16)) : null));
    const entree = depot({ id: `banque-justif-${m.id}`, accept: "application/pdf,image/png,image/jpeg,image/webp,image/heic", max: 10 * 1024 * 1024, onchange: (e) => {
      const f = e.target.files[0];
      if (f) agir(() => etat.store.banqueAjouterJustificatif({ mouvement_id: m.id, fichier: f }), tr("Pièce ajoutée"));
    } });
    return h("div", { class: `banque-justif-bloc ${j.etat}` },
      h("p", { class: `banque-justif ${j.etat}` }, MARQUE_JUSTIF[j.etat] ? icone(MARQUE_JUSTIF[j.etat], 16) : null, h("span", null,
        j.etat === "releve" ? tr("La ligne du relevé suffit : frais bancaires ou transfert entre comptes de l'entreprise.")
          : j.etat === "attente" ? tr("Expliquez d'abord le mouvement : la facture, le reçu ou la fiche de salaire se relient alors seuls.")
          : j.etat === "manque" ? tr("Aucun document ne justifie ce mouvement. Déposez la facture, le reçu ou la photo du ticket.")
          : tr(ETATS_JUSTIF.justifie))),
      items.length ? h("ul", { class: "banque-justif-liste" }, items) : null,
      ecrit && j.etat !== "releve" ? champ(tr("Déposer une pièce"), entree, tr("PDF ou photo, 10 Mo au plus. Rangée à l'abri, visible des seules personnes qui voient la banque.")) : null);
  }

  const genrePour = (type) => ({ paiement: { genre: "client" }, commission: { genre: "partenaire" }, net: { genre: "partenaire" }, rembourse_recu: { genre: "partenaire" }, rembourse_client: { genre: "client" }, retrait: { genre: "associe" }, apport: { genre: "associe" }, transfert: { genre: "interne" }, salaire: { genre: "personne", categorie: "salaires" } })[type] || {};

  async function rapprocherIa() {
    if (ecran.occupe) return;
    ecran.occupe = true;
    const attente = toast(tr("L'IA lit le relevé et prépare ses propositions…"));
    try {
      const r = await etat.store.banqueFonction({ action: "rapprocher", compte_id: ecran.compteId, import_id: ecran.d.imp.id });
      if (r.statut !== 200) toast(erreurTexte(r.corps.erreur), true);
      else if (r.corps.statut_ia && !["ok", "demo", "sans_ia"].includes(r.corps.statut_ia)) toast(tr("L'IA n'a pas répondu ({statut}) : les règles du code sont posées, réessayez plus tard.", { statut: r.corps.statut_ia }), true);
      else retirerAvertissements(), toast(tr("{p} propositions, {q} questions affichées sous leurs mouvements.", { p: r.corps.propositions || 0, q: r.corps.questions || 0 }));
      await charger({ tout: true });
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (attente && attente.remove) attente.remove();
      ecran.occupe = false;
      rendre();
    }
  }

  // ---- Dépenses --------------------------------------------------------------------------------------------------------------
  function ongletDepenses() {
    const deps = ecran.d.depenses.filter((x) => !x.annule_le);
    const cat = new Map(ecran.d.categories.map((c) => [c.cle, c]));
    const moyens = { banque: tr("Compte"), especes: tr("Espèces"), carte: tr("Carte"), autre: tr("Autre") };
    // Tri par en-tête (07.12.2026) ; le pied additionne les dépenses de la liste, une somme par devise.
    const tri = triColonnes({
      id: `banque-depenses|${ecran.compteId || ""}`,
      colonnes: [
        { cle: "date", titre: tr("Date"), valeur: (x) => x.date },
        { cle: "categorie", titre: tr("Catégorie"), valeur: (x) => (cat.get(x.categorie) || {}).libelle || x.categorie },
        { cle: "libelle", titre: tr("Libellé"), valeur: (x) => (x.masque ? null : x.libelle) },
        { cle: "moyen", titre: tr("Payé par"), valeur: (x) => moyens[x.moyen] || x.moyen },
        { cle: "montant", titre: tr("Montant"), valeur: (x) => Number(x.montant) },
      ],
      surChangement: () => dessiner(),
    });
    const zone = h("div");
    const dessiner = () => {
      if (!deps.length) return zone.replaceChildren(vide(tr("Aucune dépense ce mois-ci"), ecrit ? tr("Ajoutez une dépense payée en espèces, ou validez celles que propose le relevé.") : ""));
      const triees = tri.trier(deps);
      const parDevise = new Map();
      for (const x of triees) parDevise.set(x.devise, Math.round(((parDevise.get(x.devise) || 0) + Number(x.montant)) * 100) / 100);
      zone.replaceChildren(
        tri.selecteur(),
        h("table", { class: "banque-table" },
          h("thead", null, h("tr", null, tri.entete("date", tr("Date")), tri.entete("categorie", tr("Catégorie")), tri.entete("libelle", tr("Libellé")), tri.entete("moyen", tr("Payé par")), tri.entete("montant", tr("Montant"), "num"), h("th", null, h("span", { class: "visuellement-cache" }, tr("Pièce"))))),
          h("tbody", null, triees.map((x) => h("tr", { tabindex: ecrit && !x.masque ? 0 : null, onclick: ecrit && !x.masque ? () => fenetreDepense(x) : null, onkeydown: ecrit && !x.masque ? (e) => e.key === "Enter" && fenetreDepense(x) : null },
            h("td", { "data-titre": tr("Date") }, formatDate(x.date)),
            h("td", { "data-titre": tr("Catégorie") }, (cat.get(x.categorie) || {}).libelle || x.categorie),
            h("td", { "data-titre": tr("Libellé") }, x.masque ? h("span", { class: "banque-part-libelle masque" }, tr(DETAIL_SALAIRE)) : x.libelle, x.fournisseur ? h("span", { class: "aide" }, ` · ${x.fournisseur}`) : null),
            h("td", { "data-titre": tr("Payé par") }, moyens[x.moyen] || x.moyen),
            h("td", { class: "num", "data-titre": tr("Montant") }, formatMontant(Number(x.montant), x.devise)),
            h("td", null, x.piece ? h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Ouvrir la pièce {nom}", { nom: x.piece.nom || "" }), onclick: async (e) => (e.stopPropagation(), window.open(await etat.store.banqueLienPiece(x.piece.chemin), "_blank", "noopener")) }, icone("trombone", 16)) : x.masque ? null : h("span", { class: "banque-sans-piece", title: tr("Pièce manquante") }, "—")))))),
        h("p", { class: "liste-pied", "aria-live": "polite" }, h("span", null, pluriel(triees.length, N_("{n} dépense"), N_("{n} dépenses"))), ...[...parDevise].map(([devise, total]) => h("span", null, tr("Total {montant}", { montant: formatMontant(total, devise) }))))
      );
    };
    dessiner();
    return h(
      "div",
      null,
      h("div", { class: "banque-filtres" }, h("p", { class: "sous" }, tr("Tout ce qui sort sans être lié à un dossier. Les frais et les dépenses validés depuis le relevé arrivent ici seuls.")), ecrit ? h("button", { type: "button", class: "principal", onclick: () => fenetreDepense() }, icone("ajouter"), tr("Ajouter une dépense")) : null),
      zone
    );
  }

  function fenetreDepense(x = null) {
    const cats = ecran.d.categories.filter((c) => (c.actif && categorieProposee(c)) || (x && c.cle === x.categorie));
    const date = h("input", { type: "date", required: true, value: x ? x.date : aujourdhui() });
    const montant = entreeMontant({ required: true, value: x ? Number(x.montant) : "" });
    const categorie = h("select", { required: true }, cats.map((c) => h("option", { value: c.cle, selected: x && c.cle === x.categorie }, c.libelle)));
    const libelle = h("input", { type: "text", maxlength: 200, value: x ? x.libelle : "" });
    const fournisseur = h("input", { type: "text", maxlength: 120, value: x ? x.fournisseur : "" });
    const moyen = h("select", null, [["especes", tr("Espèces")], ["carte", tr("Carte")], ["banque", tr("Compte")], ["autre", tr("Autre")]].map(([v, t]) => h("option", { value: v, selected: x ? x.moyen === v : v === "especes" }, t)));
    let fichier = null;
    const piece = depot({ id: "banque-piece", accept: "application/pdf,image/png,image/jpeg,image/webp", max: 10 * 1024 * 1024, onchange: (e) => (fichier = e.target.files[0] || null) });
    const fermer = modal(
      x ? tr("Dépense du {date}", { date: formatDate(x.date) }) : tr("Nouvelle dépense"),
      h("form", {
        class: "banque-form",
        onsubmit: (e) => {
          e.preventDefault();
          const paye = montantDuChamp(montant, lireMontant);
          if (paye === undefined) return;
          if (!(paye > 0)) return refuserMontant(montant, tr("Indiquez un montant supérieur à zéro."));
          fermer();
          agir(async () => {
            const id = x ? x.id : crypto.randomUUID();
            const p = { entite_id: entiteIci(), date: date.value, montant: paye, categorie: categorie.value, libelle: libelle.value, fournisseur: fournisseur.value, moyen: moyen.value };
            const enregistre = await etat.store.banqueRpc("banque_depense_enregistrer", { p: x ? { ...p, id } : p });
            const vraiId = typeof enregistre === "string" ? enregistre : id;
            if (fichier) await etat.store.banqueRpc("banque_depense_enregistrer", { p: { ...p, id: vraiId, piece: await etat.store.banqueDeposerPiece(p.entite_id, vraiId, fichier) } });
          }, x ? tr("Dépense modifiée") : tr("Dépense ajoutée"));
        },
      },
      champ(tr("Date"), date), champ(tr("Montant"), montant), champ(tr("Catégorie"), categorie), champ(tr("Libellé"), libelle), champ(tr("Fournisseur"), fournisseur), champ(tr("Payé par"), moyen),
      champ(x && x.piece ? tr("Remplacer la pièce ({nom})", { nom: x.piece.nom }) : tr("Pièce (facture, reçu)"), piece, tr("PDF ou photo, 10 Mo au plus.")),
      h("div", { class: "actions" },
        x ? h("button", { type: "button", class: "danger", onclick: async () => (await confirmer(tr("Annuler cette dépense ? Un rapprochement qui la cite redevient à expliquer."), tr("Annuler la dépense"), true)) && (fermer(), agir(() => etat.store.banqueRpc("banque_depense_annuler", { p_id: x.id }), tr("Dépense annulée"))) }, tr("Annuler la dépense")) : null,
        h("button", { type: "submit", class: "principal" }, tr("Enregistrer"))))
    );
    montrerCompris(montant, devise(), lireMontant);
  }

  // ---- Vue du mois -----------------------------------------------------------------------------------------------------------
  function ongletMois() {
    const s = syntheseMois({ imp: ecran.d.imp, mouvements: ecran.d.mouvements, rapprochements: ecran.d.rapprochements, depenses: ecran.d.depenses, categories: ecran.d.categories });
    const ligne = (libelle, valeur, classe = "") => h("tr", { class: classe }, h("th", { scope: "row" }, libelle), h("td", { class: "num" }, valeur === null ? "—" : argent(valeur)));
    const types = Object.keys(TYPES_PART).filter((t) => s.parType[t]);
    return h(
      "div",
      { class: "banque-mois-vue" },
      h("div", { class: `banque-etat-mois ${s.pret ? "pret" : "pas-pret"}` }, icone(s.pret ? "coche" : "alerte", 18), s.pret ? tr("Mois prêt pour la fiduciaire : chaque mouvement est expliqué.") : pluriel(s.restant, N_("Il reste {n} mouvement à expliquer avant d'envoyer le mois."), N_("Il reste {n} mouvements à expliquer avant d'envoyer le mois."))),
      blocReleveFiduciaire({ compte: compte(), periode: ecran.periode, d: ecran.d, argent, ouvrirMouvement: (id) => (large() && ((ecran.onglet = "mouvements"), (ecran.filtre = "tous"), changerAdresse()), ouvrir(id)), voirATraiter: () => ((ecran.onglet = "mouvements"), (ecran.filtre = "a_traiter"), changerAdresse(), rendre()) }),
      h("div", { class: "banque-mois-grille" },
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Compte")),
          h("tbody", null, ligne(tr("Solde au début"), s.solde_debut), ligne(tr("Entrées"), s.entrees), ligne(tr("Sorties"), s.sorties), ligne(tr("Solde à la fin"), s.solde_fin, "total"))),
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Ce qui explique les mouvements")),
          h("tbody", null, types.length ? types.map((t) => ligne(tr(TYPES_PART[t]), s.parType[t])) : h("tr", null, h("td", { colspan: 2 }, tr("Rien de validé pour l'instant."))), s.restant ? ligne(tr("Encore à expliquer"), s.montant_restant, "reste") : null)),
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Dépenses par catégorie")),
          h("thead", null, h("tr", null, h("th", null, tr("Catégorie")), h("th", { class: "num" }, tr("Compte")), h("th", { class: "num" }, tr("Hors compte")))),
          h("tbody", null, s.categories.length ? s.categories.map((c) => h("tr", null, h("th", { scope: "row" }, c.libelle, c.sans_piece ? h("span", { class: "banque-manque" }, pluriel(c.sans_piece, N_("{n} pièce manquante"), N_("{n} pièces manquantes"))) : null), h("td", { class: "num" }, argent(c.banque)), h("td", { class: "num" }, argent(c.especes)))) : h("tr", null, h("td", { colspan: 3 }, tr("Aucune dépense."))))))
      ,
      capacite("justificatifs") ? dossierFiduciaire() : null,
      h("div", { class: "actions" },
        h("button", { type: "button", class: "secondaire", onclick: () => telecharger(`banque-${ecran.periode}.csv`, csvMois({ mouvements: ecran.d.mouvements, rapprochements: ecran.d.rapprochements, categories: ecran.d.categories }), "text/csv;charset=utf-8") }, icone("telecharger"), tr("Télécharger le mois (CSV)")),
        h("button", { type: "button", class: "secondaire", onclick: () => window.print() }, tr("Imprimer")))
    );
  }

  // Le dossier du mois pour la fiduciaire (maquette du 02.12.2026) : ce que la clôture produira. Relevé importé, liste des mouvements avec
  // nature, contrepartie et référence du justificatif, pièces jointes ; PDF et tableur. La clôture fige les rapprochements du mois
  // (réouverture tracée, droit dédié) : elle attend la migration de clôture, d'ici là les boutons le disent.
  // Le total par nature des parts validées (entrées en positif, sorties en négatif), pour le pied du dossier.
  function totauxNature(lignes, valides) {
    const t = new Map();
    for (const m of lignes) for (const r of valides.get(m.id) || []) {
      const nom = tr(NOM_CIBLE[r.cible] || r.cible);
      t.set(nom, (t.get(nom) || 0) + Math.round(Number(r.montant) * 100) * (m.montant < 0 ? -1 : 1));
    }
    return [...t.entries()].map(([nom, c]) => [nom, c / 100]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  }
  function dossierFiduciaire() {
    const valides = validesParMouvement(ecran.d.rapprochements);
    const j = comptesJustif(ecran.d.mouvements, justifDe);
    const n = compteParStatut(ecran.d.mouvements);
    const pret = n.propose + n.a_expliquer === 0 && j.sans === 0;
    const lignes = [...ecran.d.mouvements].filter((m) => m.statut !== "ignore").sort((a, b) => a.rang - b.rang);
    const refJustif = (m) => {
      const x = justifDe(m);
      if (x.etat === "releve") return tr("Relevé");
      if (x.etat !== "justifie") return "—";
      return x.items.map((it) => (it.sorte === "piece" ? it.titre : tr(it.titre, { numero: it.ref }))).join(", ");
    };
    const qui = (m) => (m.masque ? tr("Salaire") : m.frais_de ? tr("Frais bancaires") : [(m.contrepartie || {}).nom, (m.contrepartie || {}).compte ? `…${String(m.contrepartie.compte).slice(-4)}` : ""].filter(Boolean).join(" ") || masquerNumeros(m.description));
    const pieces = (ecran.d.justificatifs || []).length;
    return h("section", { class: "banque-dossier", "aria-labelledby": "banque-dossier-titre" },
      h("div", { class: "banque-dossier-tete" },
        h("h2", { id: "banque-dossier-titre" }, tr("Dossier du mois pour la fiduciaire")),
        h("span", { class: `banque-etat-cloture ${pret ? "pret" : "ouvert"}` }, pret ? tr("Prêt pour la clôture") : tr("Mois ouvert"))),
      h("ul", { class: "banque-dossier-contenu" },
        h("li", null, tr("Relevé importé : {fichier}", { fichier: ecran.d.imp.fichier || libelleMois(ecran.periode) })),
        h("li", null, pluriel(lignes.length, N_("{n} mouvement avec sa nature, sa contrepartie et son justificatif"), N_("{n} mouvements avec leur nature, leur contrepartie et leur justificatif"))),
        h("li", null, pluriel(pieces, N_("{n} pièce jointe"), N_("{n} pièces jointes"))),
        j.sans ? h("li", { class: "banque-manque" }, pluriel(j.sans, N_("{n} mouvement sans justificatif : à compléter avant la clôture"), N_("{n} mouvements sans justificatif : à compléter avant la clôture"))) : null),
      h("div", { class: "banque-dossier-defile" },
        h("table", { class: "banque-table banque-dossier-table" },
          h("thead", null, h("tr", null, h("th", null, tr("Date")), h("th", { class: "num" }, tr("Montant")), h("th", null, tr("Nature")), h("th", null, tr("Contrepartie")), h("th", null, tr("Dossier ou partenaire")), h("th", null, tr("Justificatif")))),
          h("tbody", null, lignes.slice(0, 12).map((m) => {
            const parts = valides.get(m.id) || [];
            return h("tr", null,
              h("td", { "data-titre": tr("Date") }, formatDate(m.date)),
              h("td", { class: "num", "data-titre": tr("Montant") }, `${m.montant > 0 ? "+" : "−"} ${argent(Math.abs(m.montant))}`),
              h("td", { "data-titre": tr("Nature") }, parts.length ? [...new Set(parts.map((r) => tr(NOM_CIBLE[r.cible] || r.cible)))].join(" + ") : h("span", { class: "banque-manque" }, tr(m.statut === "propose" ? "À valider" : "À expliquer"))),
              h("td", { "data-titre": tr("Contrepartie") }, qui(m)),
              h("td", { "data-titre": tr("Dossier ou partenaire") }, m.masque ? "" : parts.map((r) => (r.libelle_masque ? "" : r.libelle)).filter(Boolean).join(" ; ") || "—"),
              h("td", { "data-titre": tr("Justificatif") }, refJustif(m)));
          })),
          h("tfoot", null,
            ...totauxNature(lignes, valides).map(([nom, montant]) => h("tr", null, h("th", { scope: "row", colspan: 2 }, nom), h("td", { class: "num", colspan: 4 }, argent(montant)))),
            h("tr", { class: "total" }, h("th", { scope: "row", colspan: 2 }, tr("Solde au début")), h("td", { class: "num", colspan: 4 }, argent(Number(ecran.d.imp.solde_debut)))),
            h("tr", { class: "total" }, h("th", { scope: "row", colspan: 2 }, tr("Solde à la fin")), h("td", { class: "num", colspan: 4 }, argent(Number(ecran.d.imp.solde_fin))))))),
      lignes.length > 12 ? h("p", { class: "aide" }, tr("Aperçu des 12 premières lignes sur {n}. Le dossier complet part avec la clôture.", { n: lignes.length })) : null,
      // PDF, tableur et clôture arrivent avec la migration de clôture : aucun bouton qui ne fait rien en ligne d'ici là.
      h("p", { class: "aide" }, tr("La clôture du mois et le dossier en PDF et en tableur arrivent avec la prochaine mise à jour de la base. Une fois clôturé, le mois ne se modifie plus sans réouverture notée.")));
  }

  // ---- Import ----------------------------------------------------------------------------------------------------------------
  function fenetreImport() {
    let fichier = null;
    let base64 = "";
    let lecturePdf = null;
    const zone = h("div", { class: "banque-import-resultat", "aria-live": "polite" });
    const entree = depot({ id: "banque-fichier", accept: ".xls,.pdf", max: 8 * 1024 * 1024, onchange: (e) => ((fichier = e.target.files[0] || null), fichier && lire()) });
    const fermer = modal(tr("Importer le relevé du mois"), h("div", null, h("p", null, tr("L'export Excel de la banque (.xls), ou le PDF du relevé. Le fichier est lu et contrôlé avant tout enregistrement.")), entree, zone), { large: true });
    async function lire() {
      zone.replaceChildren(squelette(3, { cartes: false }));
      try {
        base64 = await fichierEnBase64(fichier);
        const r = await etat.store.banqueFonction({ action: "lire", compte_id: ecran.compteId, fichier: base64, fichier_nom: fichier.name, periode_demo: ecran.periode });
        if (r.statut !== 200) return zone.replaceChildren(h("p", { class: "erreur", role: "alert" }, erreurTexte(r.corps.erreur)));
        // Un PDF lu par l'IA revient scellé : l'import enregistre exactement ce qui est montré ici, sans nouvelle lecture.
        lecturePdf = r.corps.lecture_pdf || null;
        montrer(r.corps);
      } catch (err) {
        zone.replaceChildren(h("p", { class: "erreur", role: "alert" }, err.message));
      }
    }
    function montrer(a) {
      const bloque = a.controles.filter((c) => c.etat === "bloquant" && c.code !== "reimport");
      const reimport = a.controles.find((c) => c.code === "reimport" && c.etat === "bloquant");
      const alertes = a.controles.filter((c) => c.etat === "alerte");
      const remplacer = reimport ? h("input", { type: "checkbox", id: "banque-remplacer" }) : null;
      const lu = alertes.length ? h("input", { type: "checkbox", id: "banque-alertes" }) : null;
      const bouton = h("button", { type: "button", class: "principal", disabled: !!bloque.length, onclick: importer }, tr("Importer {n} mouvements", { n: a.mouvements.length }));
      const maj = () => (bouton.disabled = !!bloque.length || (remplacer && !remplacer.checked) || (lu && !lu.checked));
      if (remplacer) remplacer.onchange = maj;
      if (lu) lu.onchange = maj;
      maj();
      // Pas de « null » parmi les enfants : replaceChildren l'écrirait en toutes lettres (défaut du 01.12.2026).
      zone.replaceChildren(...[
        h("p", { class: "banque-import-titre" }, tr("Relevé de {mois}, compte {compte}, {devise}", { mois: libelleMois(a.periode), compte: a.compte.numero, devise: a.compte.devise })),
        listeControles(a.controles),
        remplacer ? h("label", { class: "case" }, remplacer, reimport.valeurs.reprise ? tr("Remplacer le relevé déjà importé pour ce mois. Les rapprochements, les lignes ignorées et les notes sont gardés pour les lignes qui se retrouvent dans ce fichier.") : tr("Remplacer le relevé déjà importé pour ce mois. Les dépenses créées depuis ce relevé sont annulées, sauf celles qui ont une pièce ou une note : elles sont reproposées sur la nouvelle ligne.")) : null,
        lu ? h("label", { class: "case" }, lu, unOuPlusieurs(alertes.length, N_("J'ai lu l'alerte, importer quand même"), N_("J'ai lu les {n} alertes, importer quand même"))) : null,
        bloque.length ? h("p", { class: "erreur", role: "alert" }, tr("Un contrôle bloque l'import : le fichier n'est pas enregistré.")) : null,
        h("div", { class: "actions" }, bouton),
      ].filter(Boolean));
      async function importer() {
        bouton.disabled = true;
        bouton.setAttribute("aria-busy", "true");
        const r = await etat.store.banqueFonction({ action: "importer", compte_id: ecran.compteId, fichier: base64, fichier_nom: fichier.name, periode_demo: ecran.periode, remplacer: !!(remplacer && remplacer.checked), confirmer_alertes: !!(lu && lu.checked), ...(lecturePdf ? { lecture_pdf: lecturePdf } : {}) }).catch((err) => ({ statut: 0, corps: { erreur: err.message } }));
        if (r.statut !== 200) {
          bouton.removeAttribute("aria-busy");
          if (r.corps.controles) return montrer(r.corps);
          return zone.append(h("p", { class: "erreur", role: "alert" }, erreurTexte(r.corps.erreur)));
        }
        fermer();
        ecran.periode = r.corps.periode;
        ecran.onglet = "mouvements";
        ecran.filtre = "a_traiter";
        changerAdresse();
        retirerAvertissements();
        toast(tr("Relevé importé : {n} mouvements.", { n: r.corps.mouvements.length }));
        await charger({ tout: true });
        rendre();
        rapprocherIa();
      }
    }
  }

  // ---- Comptes ---------------------------------------------------------------------------------------------------------------
  function fenetreComptes() {
    let change = false;
    const liste = h("div", { class: "banque-comptes" });
    const dessiner = () =>
      liste.replaceChildren(
        ...ecran.comptes.filter((c) => reglables().includes(c.entite_id)).map((c) => {
          const mdp = h("input", { type: "password", autocomplete: "off", spellcheck: "false", maxlength: 255, "aria-label": tr("Mot de passe des fichiers de {compte}", { compte: c.libelle || c.banque }) });
          return h("article", { class: "carte" },
            h("p", { class: "carte-titre" }, [c.banque, c.libelle, reglables().length > 1 ? nomEntite(c.entite_id) : ""].filter(Boolean).join(" · ") || tr("Compte")),
            h("p", { class: "carte-sous" }, `…${String(c.numero).replace(/\D/g, "").slice(-4)} · ${c.devise}${c.actif ? "" : ` · ${tr("inactif")}`}`),
            h("p", { class: "aide" }, c.mot_de_passe_pose_le ? tr("Mot de passe des fichiers posé le {date}. Il n'est jamais réaffiché.", { date: formatDate(c.mot_de_passe_pose_le) }) : tr("Aucun mot de passe posé : nécessaire si la banque protège ses exports.")),
            h("form", { class: "banque-mdp", onsubmit: async (e) => {
              e.preventDefault();
              if (!mdp.value) return;
              const r = await etat.store.banqueFonction({ action: "mot_de_passe", compte_id: c.id, mot_de_passe: mdp.value });
              mdp.value = "";
              if (r.statut !== 200) return toast(erreurTexte(r.corps.erreur), true);
              retirerAvertissements();
              toast(tr("Mot de passe enregistré"));
              ecran.comptes = await etat.store.banqueComptes();
              dessiner();
            } }, champ(tr("Mot de passe des fichiers"), mdp), h("button", { type: "submit", class: "secondaire" }, tr("Enregistrer le mot de passe"))));
        }),
        formulaireCompte()
      );
    const formulaireCompte = () => {
      const banque = h("input", { type: "text", maxlength: 80, required: true });
      const libelle = h("input", { type: "text", maxlength: 80 });
      const numero = h("input", { type: "text", maxlength: 40, required: true, pattern: "[0-9 \\-]{4,40}", inputmode: "numeric" });
      const deviseC = h("input", { type: "text", maxlength: 3, required: true, pattern: "[A-Za-z]{3}", value: "" });
      // Plusieurs entreprises : la personne dit à laquelle est le compte, rien n'est choisi à sa place.
      const choix = reglables();
      const entreprise = h("select", { required: true, onchange: () => proposer() }, choix.length > 1 ? h("option", { value: "" }, tr("Choisir")) : null, choix.map((id) => h("option", { value: id, selected: choix.length === 1 || id === (integre && integre.entite) }, nomEntite(id))));
      const proposer = () => entreprise.value && (deviseC.value = deviseCompteProposee([...ecran.comptes.filter((c) => c.entite_id === entreprise.value), ...ecran.comptes], contexteEntreprise(entreprise.value).reglages()));
      proposer();
      const titulaire = h("input", { type: "text", maxlength: 120 });
      return h("details", { class: "banque-nouveau-compte" }, h("summary", null, tr("Ajouter un compte")),
        h("form", { class: "banque-form", onsubmit: async (e) => {
          e.preventDefault();
          try {
            await etat.store.banqueRpc("banque_compte_enregistrer", { p: { entite_id: entreprise.value, format: "krungthai", banque: banque.value, libelle: libelle.value, numero: numero.value, devise: deviseC.value.toUpperCase(), titulaire: titulaire.value } });
            ecran.comptes = await etat.store.banqueComptes();
            change = true;
            retirerAvertissements();
            toast(tr("Compte ajouté"));
            dessiner();
          } catch (err) {
            toast(err.message, true);
          }
        } },
        choix.length > 1 ? champ(tr("Entreprise"), entreprise) : null, champ(tr("Banque"), banque), champ(tr("Libellé"), libelle), champ(tr("Numéro de compte"), numero, tr("Le numéro du relevé : le fichier d'un autre compte sera refusé.")), champ(tr("Devise"), deviseC), champ(tr("Titulaire"), titulaire),
        h("p", { class: "aide" }, tr("Format de l'export : Krungthai Business (Excel et PDF).")),
        h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Ajouter le compte")))));
    };
    dessiner();
    modal(tr("Comptes bancaires"), liste, { large: true, ferme: () => {
      // L'écran ne se relance que si un compte a été ajouté, et jamais par-dessus une explication commencée.
      ecran.compteId = ecran.compteId || premierCompte();
      if (change && !(ecran.d && saisieEnCours())) naviguer(adresse());
    } });
  }

  // ---- Rendu -----------------------------------------------------------------------------------------------------------------
  function rendre() {
    const c = compte();
    // Le panneau suit le mouvement ouvert ; il se ferme si le mouvement n'est plus là (autre mois, relevé remplacé).
    if (ecran.ouvert && !(ecran.d && (ecran.d.mouvements || []).some((m) => m.id === ecran.ouvert))) ecran.ouvert = null;
    const corps = h("div", { class: "banque-corps" });
    if (!c) corps.append(vide(tr("Aucun compte bancaire"), regle ? tr("Ajoutez le compte de l'entreprise pour importer ses relevés.") : tr("Une personne qui règle la banque doit d'abord ajouter le compte."), regle ? h("button", { type: "button", class: "principal", onclick: fenetreComptes }, tr("Ajouter un compte")) : null));
    else if (!ecran.d.imp) {
      corps.append(vide(tr("Pas de relevé pour {mois}", { mois: libelleMois(ecran.periode) }), importe ? tr("Importez l'export Excel ou le PDF du relevé : il sera contrôlé avant d'être enregistré.") : ecrit ? tr(IMPORT_RESERVE) : "", importe ? h("button", { type: "button", class: "principal", onclick: fenetreImport }, tr("Importer le relevé")) : null));
      if (ecran.d.depenses.length) corps.append(h("h2", null, tr("Dépenses du mois")), ongletDepenses());
    } else {
      const n = compteParStatut(ecran.d.mouvements);
      const onglets = [
        ["mouvements", tr("Mouvements"), n.propose + n.a_expliquer],
        ["depenses", tr("Dépenses"), null],
        ["mois", tr("Vue du mois"), null],
      ];
      const barre = h("div", { class: "banque-onglets", role: "tablist", "aria-label": tr("Parties de l'écran") },
        onglets.map(([cle, libelle, nombre]) => h("button", { type: "button", role: "tab", id: `banque-onglet-${cle}`, "aria-selected": String(ecran.onglet === cle), "aria-controls": "banque-panneau", class: "banque-onglet", onclick: () => ((ecran.onglet = cle), changerAdresse(), rendre()) }, libelle, nombre ? h("span", { class: "banque-onglet-nombre" }, nombre) : null)));
      const panneau_ = h("div", { id: "banque-panneau", role: "tabpanel", "aria-labelledby": `banque-onglet-${ecran.onglet}` }, { mouvements: ongletMouvements, depenses: ongletDepenses, mois: ongletMois }[ecran.onglet]?.() || ongletMouvements());
      const vuePanneau = ecran.onglet === "mouvements" ? panneau() : null;
      corps.append(equation(), barre, vuePanneau ? h("div", { class: "banque-espace avec-panneau" }, panneau_, vuePanneau) : panneau_);
    }
    // Le panneau gardé revient tel qu'il était : place de défilement et champ en cours.
    const defile = (racine.querySelector(".banque-panneau") || {}).scrollTop || 0;
    const actif = document.activeElement;
    racine.replaceChildren(entete(), corps);
    const p = racine.querySelector(".banque-panneau");
    if (p && ecran.ouvert === panneauAffiche) p.scrollTop = defile;
    panneauAffiche = ecran.ouvert;
    if (p && actif && actif !== document.activeElement && p.contains(actif)) actif.focus({ preventScroll: true });
    for (const x of racine.querySelectorAll(".banque-panneau .banque-choix")) x.checked = ecran.choisis.has(x.dataset.lot);
    if (feuille) {
      // Téléphone : un geste qui a changé le mouvement ferme la feuille (sans demander de « fermer sans enregistrer », c'est enregistré) ; s'il reste
      // quelque chose à expliquer, elle se rouvre à jour. Rien n'a changé : la saisie reste.
      const m = ecran.d && (ecran.d.mouvements || []).find((x) => x.id === ecran.ouvert);
      if (m && feuille.dataset.signature === signature(m)) return void feuille.querySelectorAll(".banque-choix").forEach((x) => (x.checked = ecran.choisis.has(x.dataset.lot)));
      fermerFeuille();
      if (m && m.statut !== "rapproche" && m.statut !== "ignore") ouvrir(m.id);
      else if (m) ligneEcran(m.id)?.focus({ preventScroll: true });
    }
  }
  let panneauAffiche = null;

  try {
    await charger();
  } catch (err) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Lecture impossible"), err.message));
    return racine;
  }
  rendre();
  if (prepare && ecran.d) {
    const visee = (ecran.d.mouvements || []).find((m) => String(m.id).replace(/-/g, "").toLowerCase().startsWith(prepare.ligne));
    // La feuille du téléphone et le panneau du bureau lisent « prepare » au premier dessin du formulaire.
    const ouvrirAffiche = (essais) => (racine.isConnected ? ouvrir(visee.id) : essais ? setTimeout(() => ouvrirAffiche(essais - 1), 100) : null);
    if (visee && visee.statut !== "rapproche" && visee.statut !== "ignore") setTimeout(() => ouvrirAffiche(50), 0);
    else (prepare = null), toast(tr("Ce mouvement est déjà classé ou introuvable."), true);
    changerAdresse();
  }
  return racine;
}
