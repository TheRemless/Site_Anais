// Messages aux clients depuis un dossier (refonte de Gestion, lot Listes, 06.12.2026). Logique pure, testée par tests/gestion-listes-messages.test.js.
//
// D21 : « Relancer le solde ». Un dossier est « en retard de solde » quand l'échéance du solde est dépassée, qu'il reste de l'argent à recevoir,
//   que le client a déjà versé quelque chose, que le dossier n'est ni annulé ni classé sans suite, et que l'entreprise est une agence. L'échéance
//   est celle de calc.mjs (echeanceSolde : la plus proche de l'envoi du carnet et du départ moins le délai des conditions) et le reste celui de resume() :
//   rien n'est recalculé ici. Le message est en français (l'Agence écrit en français), jamais envoyé tout seul.
// D6 : les modèles proposés par le bouton WhatsApp de la fiche. Quel service, quel modèle d'abord, et les variables propres au report ou à
//   l'annulation pour la météo. Rien n'est inventé : sans date d'origine, la phrase n'en dit pas ; le remboursement n'est dit que si la
//   personne l'écrit dans le champ prévu.
import { echeanceSolde, echeanceAcompte, acompteDu, arrondi, ajouterJours, joursEntre, montantEnDevise, devisePar } from "./calc.mjs";
import { dateTexte, estFraisDeParc, cleMessageReservation, variablesMessage } from "./operations-calc.mjs";
import { N_ } from "./i18n.mjs";

// L'Agence : la façon de travailler « sur_mesure », ou une entreprise dont le réglage n'est pas encore posé.
export const estAgence = (reglages) => !reglages || !reglages.fonctionnement || reglages.fonctionnement === "sur_mesure";

// D21 : modèle de départ de la relance du solde, Agence seulement (français), proposé par ouvrirRelanceSolde et le bouton WhatsApp de la fiche (defautsEnPlus).
// Il vit ici, chargé à l'appel, pour ne rien ajouter au premier écran.
// Variables : {bonjour}, {reste} (montant et devise du dossier), {reference}, {echeance}, {moyens} (les informations de paiement de l'entreprise,
// vide si elle n'en a pas), {signature} (« , » puis le nom de l'entreprise, rien sans nom). Calculées par variablesRelanceSolde, jamais refaites à la main.
export const MESSAGE_RELANCE_SOLDE = { id: "relance-solde-fr", pour: "client", cle: "relance_solde", titre: "Relance du solde en retard", langue: "fr", corps: "{bonjour}\n\nSauf erreur de notre part, il reste {reste} à régler pour votre voyage {reference}. Le solde était attendu le {echeance}.\n\nPouvez-vous nous dire quand le règlement partira ? Si c'est déjà fait, ne tenez pas compte de ce message.\n\n{moyens}\n\nBonne journée{signature}" };

// Relances d'un devis sans réponse et d'un acompte pas arrivé (audit du 07.12.2026), Agence seulement, mêmes principes que la relance du solde.
export const MESSAGE_RELANCE_DEVIS = { id: "relance-devis-fr", pour: "client", cle: "relance_devis", titre: "Relance d'un devis sans réponse", langue: "fr", corps: "{bonjour}\n\nNous revenons vers vous au sujet de votre devis {reference}, envoyé le {envoye_le}. Avez-vous pu le regarder ?\n\nSi un point ne vous convient pas, dites-le-nous et nous l'adapterons.\n\nBonne journée{signature}" };
export const MESSAGE_RELANCE_ACOMPTE = { id: "relance-acompte-fr", pour: "client", cle: "relance_acompte", titre: "Relance d'un acompte en retard", langue: "fr", corps: "{bonjour}\n\nSauf erreur de notre part, l'acompte de {acompte} pour votre voyage {reference} ne nous est pas encore parvenu. Il était attendu le {echeance}.\n\nPouvez-vous nous dire quand le règlement partira ? Si c'est déjà fait, ne tenez pas compte de ce message.\n\n{moyens}\n\nBonne journée{signature}" };
export const MESSAGES_RELANCE = { devis: MESSAGE_RELANCE_DEVIS, acompte: MESSAGE_RELANCE_ACOMPTE, solde: MESSAGE_RELANCE_SOLDE };
// La note gardée dans les tâches du dossier une fois le message ouvert ou copié (tâche faite) : c'est elle qui dit « Relancé le … ».
export const TITRES_RELANCE = { devis: "Relance du devis envoyée", acompte: "Relance de l'acompte envoyée", solde: "Relance du solde envoyée" };
// Ce qui est chargé à l'ouverture fait foi pour le dernier mois (une note retirée disparaît) ; au-delà, les notes relues à la demande.
export function relancesConnues(chargees, anciennes, aujourdhui) {
  const seuil = ajouterJours(aujourdhui, -30);
  return [...(chargees || []), ...(anciennes || []).filter((t) => String(t.echeance || "") < seuil)];
}
export function derniereRelance(taches, dossierId, type) {
  return (taches || []).reduce((d, t) => (t.fait && t.dossier_id === dossierId && t.titre === TITRES_RELANCE[type] && String(t.echeance || "") > d ? t.echeance : d), "");
}

// La relance qui correspond à l'état du dossier, ou null : { type: "solde" | "acompte" | "devis" } avec ce que le message cite.
// Devis : dès qu'il est envoyé et sans réponse (la liste « À faire » le signale après le délai des réglages, la fiche le permet avant).
// Acompte : seulement une fois son échéance passée, pour le montant qui manque.
export function relanceDuDossier({ resume, reglages, aujourdhui }) {
  if (!resume || !resume.dossier || !estAgence(reglages) || resume.dossier.annule) return null;
  if (resume.statut === "devis_envoye") return resume.devisEnvoyeLe ? { type: "devis", envoyeLe: resume.devisEnvoyeLe } : null;
  // Le solde d'abord : son échéance passée, c'est tout le reste qui est dû, même si l'acompte n'est arrivé qu'en partie.
  const solde = soldeEnRetard({ resume, reglages, aujourdhui });
  if (solde.enRetard) return { type: "solde", echeance: solde.echeance };
  if (resume.statut === "accepte") {
    const acompte = acompteDu(resume.total, resume.pct ?? (reglages && reglages.conditions && reglages.conditions.acompte_pct));
    const montant = arrondi(acompte - resume.recu);
    const echeance = acompte > 0 ? echeanceAcompte(resume.dossier, reglages) : null;
    if (montant > 0 && echeance && echeance < aujourdhui) return { type: "acompte", echeance, montant };
  }
  return null;
}

// Les variables d'un message de relance (devis ou acompte), sur la base de celles du solde.
export function variablesRelance({ resume, relance, client = {}, reglages = {}, entreprise = {} }) {
  const base = variablesRelanceSolde({ resume, retard: null, client, reglages, entreprise });
  const devise = resume.devise || devisePar();
  const montant = relance && relance.type === "acompte" ? relance.montant : 0;
  return {
    ...base,
    envoye_le: relance && relance.envoyeLe ? dateTexte(relance.envoyeLe, "fr") : "",
    echeance: relance && relance.echeance ? dateTexte(relance.echeance, "fr") : "",
    acompte: montant ? montantEnDevise(montant, devise, { centimes: Math.abs(montant - Math.round(montant)) > 0.0049 }) : "",
  };
}

// Un texte qui porte des {variables} ne se copie jamais tel quel pour un client.
export const aDesVariables = (texte) => /\{\w+\}/.test(String(texte || ""));
export const variablesRestantes = (texte) => [...new Set([...String(texte || "").matchAll(/\{(\w+)\}/g)].map((x) => x[1]))];

// Ces messages se remplissent ailleurs, avec ce que seul ce geste connaît (numéro et total d'un document, courses d'un chauffeur, devis d'une
// demande) : depuis l'écran Messages, on le dit au lieu de les remplir à moitié.
export const USAGES_REMPLIS_AILLEURS = {
  envoi_facture: "document", objet_facture: "document", renvoi_facture: "document", objet_renvoi_facture: "document", envoi_devis: "document", objet_devis: "document",
  voucher: "voucher", reponse: "demande", commission: "commissions", commissions: "commissions",
};

// D6 : report et annulation pour la météo, entreprises d'excursions et de taxi, en anglais et sans signature, proposés par le bouton WhatsApp de la fiche (defautsEnPlus), chargés à l'appel. Ils ne disent que
// ce que le système sait : le prénom, le service et la date d'origine. {le_date} vaut « on 12 December 2026 » (vide si la date d'origine est inconnue).
// {raison} : « because of the weather » seulement quand la personne choisit « La météo » dans la fenêtre, rien avec « Autre raison » (aucune cause affirmée). {remboursement} : une phrase
// que la personne écrit dans le champ « Remboursement » de la fenêtre, jamais une promesse du modèle (vide : la ligne disparaît).
export const MESSAGES_METEO_EN = [
  { id: "report-meteo-en", pour: "client", cle: "report_meteo", titre: "Postponed, new date to be set (weather or another reason)", langue: "en", corps: "Hello {prenom},\n\nWe have to postpone your {prestation}{le_date}{raison}.\nThe new date is still to be set. Which days would suit you? We will check availability and come back to you.\n\n{remboursement}\n\nSorry for the inconvenience." },
  { id: "annulation-meteo-en", pour: "client", cle: "annulation_meteo", titre: "Cancellation (weather, or another reason)", langue: "en", corps: "Hello {prenom},\n\nWe are sorry to tell you that we have to cancel your {prestation}{le_date}{raison}.\n\n{remboursement}\n\nSorry again for the inconvenience." },
];

// ---- D21 : solde en retard --------------------------------------------------------------------------------------------------------------
// `resume` : le résumé du dossier (calc.mjs, resume). Renvoie toujours { enRetard, raison } ; quand le solde est en retard, aussi
// { echeance, source, jours, reste, devise } (source : « carnet » ou « depart »). Raisons de refus :
//   pas_agence, annule, sans_suite, solde (rien à recevoir), aucun_versement (rien reçu : c'est l'acompte qui manque), sans_echeance, pas_echu.
export function soldeEnRetard({ resume, reglages, aujourdhui }) {
  if (!resume || !resume.dossier) return { enRetard: false, raison: "inconnu" };
  if (!estAgence(reglages)) return { enRetard: false, raison: "pas_agence" };
  if (resume.statut === "annule" || resume.dossier.annule) return { enRetard: false, raison: "annule" };
  if (resume.statut === "sans_suite") return { enRetard: false, raison: "sans_suite" };
  if (!(resume.reste > 0)) return { enRetard: false, raison: "solde" };
  if (!(resume.recu > 0)) return { enRetard: false, raison: "aucun_versement" };
  const ech = echeanceSolde(resume.dossier, reglages);
  if (!ech || !ech.date) return { enRetard: false, raison: "sans_echeance" };
  if (!(ech.date < aujourdhui)) return { enRetard: false, raison: "pas_echu", echeance: ech.date, source: ech.source };
  return { enRetard: true, raison: "retard", echeance: ech.date, source: ech.source, jours: joursEntre(ech.date, aujourdhui), reste: resume.reste, devise: resume.devise };
}

// Les dossiers en retard de solde, le plus ancien d'abord : de quoi garnir la liste d'Aujourd'hui sans refaire le calcul.
export function soldesEnRetard(resumes, { reglages, aujourdhui }) {
  return (resumes || [])
    .map((resume) => ({ resume, ...soldeEnRetard({ resume, reglages, aujourdhui }) }))
    .filter((x) => x.enRetard)
    .sort((a, b) => b.jours - a.jours || String(a.resume.dossier.ref).localeCompare(String(b.resume.dossier.ref)));
}

// Pourquoi la relance n'est pas proposée, dit à la personne (texte français marqué N_ : l'écran le traduit).
export const RAISON_REFUS = {
  inconnu: N_("Dossier introuvable."),
  pas_agence: N_("La relance du solde ne concerne que l'Agence."),
  annule: N_("Ce dossier est annulé : rien à relancer."),
  sans_suite: N_("Ce dossier est classé sans suite : rien à relancer."),
  solde: N_("Ce dossier est soldé : rien à relancer."),
  aucun_versement: N_("Rien n'a encore été versé sur ce dossier : c'est l'acompte qui est à demander, pas le solde."),
  sans_echeance: N_("Ce dossier n'a pas d'échéance de solde (ni départ, ni envoi du carnet)."),
  pas_echu: N_("L'échéance du solde n'est pas encore passée."),
};

// Les informations de paiement de l'entreprise (réglages), telles qu'elle les a écrites ; rien quand elle n'en a pas.
export function moyensPaiementTexte(reglages) {
  const texte = String((reglages && reglages.paiement && reglages.paiement.texte) || "").trim();
  return texte ? `Pour le règlement :\n${texte}` : "";
}

// Les variables du modèle « relance du solde ». `client` : la fiche client ; `entreprise` : { nom, telephone }.
export function variablesRelanceSolde({ resume, retard, client = {}, reglages = {}, entreprise = {} }) {
  const nomComplet = [client.prenom, client.nom].filter(Boolean).join(" ");
  const nom = client.prenom || nomComplet;
  const devise = (retard && retard.devise) || resume.devise || "";
  const reste = retard ? retard.reste : resume.reste;
  return {
    bonjour: nom ? `Bonjour ${nom},` : "Bonjour,",
    prenom: nom,
    client: nomComplet,
    // Les centimes seulement quand il y en a : « CHF 1'200 », « CHF 1'200.50 ».
    reste: montantEnDevise(reste, devise || devisePar(), { centimes: Math.abs(reste - Math.round(reste)) > 0.0049 }),
    echeance: retard && retard.echeance ? dateTexte(retard.echeance, "fr") : "",
    reference: resume.dossier.ref || "",
    moyens: moyensPaiementTexte(reglages),
    entreprise: entreprise.nom || "",
    // « Bonne journée, » puis le nom ; sans nom d'entreprise, « Bonne journée » sans virgule en fin de message.
    signature: entreprise.nom ? `,\n${entreprise.nom}` : "",
    telephone: entreprise.telephone || "",
  };
}

// ---- D6 : les modèles du bouton WhatsApp de la fiche -------------------------------------------------------------------------------------
// Les raisons proposées pour l'annulation (la liste de la fenêtre) : la météo, ou une autre raison que la personne écrit elle-même.
export const RAISONS_ANNULATION = [
  ["meteo", N_("La météo")],
  ["autre", N_("Autre raison (à écrire dans le texte)")],
];
const PHRASE_RAISON = { en: { meteo: " because of the weather", autre: "" }, fr: { meteo: " à cause de la météo", autre: "" } };
const PHRASE_LE = { en: " on ", fr: " le " };

// Les services d'un dossier que la personne peut choisir : sans les frais de parc (une somme, pas un service). Les actifs d'abord, par date
// (« date à fixer » en premier : c'est lui qu'on vient de reporter), les annulés ensuite (le message d'annulation les concerne).
export function servicesDuDossier(reservations, dossierId) {
  const actif = (r) => r.statut !== "annule";
  return (reservations || [])
    .filter((r) => r.dossier_id === dossierId && !estFraisDeParc(r))
    .sort((a, b) => Number(actif(b)) - Number(actif(a)) || String(a.date_service || "").localeCompare(String(b.date_service || "")) || String(a.heure_pickup || "").localeCompare(String(b.heure_pickup || "")));
}

// Le service choisi d'abord : celui demandé, sinon un service actif sans date (le reporté), sinon le premier actif à venir, sinon le premier.
export function servicePropose(services, { reservationId = "", aujourdhui = "" } = {}) {
  if (!services.length) return null;
  const demande = reservationId && services.find((r) => r.id === reservationId);
  if (demande) return demande;
  const actifs = services.filter((r) => r.statut !== "annule");
  return actifs.find((r) => !r.date_service) || actifs.find((r) => r.date_service >= aujourdhui) || actifs[0] || services[0];
}

// Le modèle proposé d'abord selon l'état. Excursions et taxi : annulé, report, rappel de la veille, avis après le service, confirmation.
// Agence : la relance du solde quand il est en retard, sinon le message d'après la date du service. `demande` : l'usage voulu par l'appelant.
export function usageParDefaut({ agence = false, dossier = {}, service = null, aujourdhui = "", enRetard = false, relance = "", demande = "" } = {}) {
  if (demande) return demande;
  if (agence) return enRetard ? "relance_solde" : relance ? `relance_${relance}` : service ? cleMessageReservation(service, aujourdhui) : "confirmation";
  if (dossier.annule || (service && service.statut === "annule")) return "annulation_meteo";
  if (!service) return "confirmation";
  if (!service.date_service) return "report_meteo";
  return cleMessageReservation(service, aujourdhui);
}

// Les variables d'un message d'après un dossier : celles de variablesMessage, plus {le_date} (« on 12 December 2026 »), {raison} et
// {remboursement}. `dateOrigine` : la date du service avant son report (la réservation reportée n'en a plus). Sans date connue, {date} et
// {le_date} restent vides : la fiche du dossier ne prête pas sa date de départ à un service dont la date est à fixer.
export function variablesModeleDossier({ reservation = null, client = {}, dossier = {}, partenaire = {}, entreprise = {}, langue = "en", dateOrigine = "", raison = "autre", remboursement = "" } = {}) {
  const r = reservation || {};
  const base = variablesMessage({ reservation: r, client, dossier, partenaire, entreprise, langue });
  const date = r.id ? r.date_service || dateOrigine || "" : dateOrigine || "";
  const L = langue === "fr" ? "fr" : "en";
  return {
    ...base,
    date: r.id ? (date ? dateTexte(date, langue) : "") : base.date,
    le_date: date ? `${PHRASE_LE[L]}${dateTexte(date, langue)}` : "",
    raison: (PHRASE_RAISON[L] || PHRASE_RAISON.en)[raison] ?? "",
    remboursement: String(remboursement || "").trim(),
  };
}

// Après remplissage : une variable vide ne laisse pas de paragraphe vide (« {moyens} » sans informations de paiement).
export const sansParagrapheVide = (t) => String(t || "").replace(/\n{3,}/g, "\n\n").trim();
