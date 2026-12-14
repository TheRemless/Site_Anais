// Messages aux clients depuis un dossier (refonte, lot Listes, 06.12.2026) : D21 « Relancer le solde » et D6 les modèles du bouton WhatsApp de la
// fiche. Chargé à l'appel par messages.mjs (ouvrirRelanceSolde, ouvrirModelesWhatsApp) : le premier écran n'en porte pas le poids. Les calculs
// (qui est en retard, quel service, quelles variables) sont dans messages-calc.mjs.
import { coordonnees } from "../variables-agence-calc.mjs";
import { etat, reglages, peut, resumeDossier, chargerDossier, nomClient, partenaireDe, entiteActive } from "../etat.mjs";
import { toast, h, champ } from "../ui.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { notePasseport, gabaritsPropose, langueClient } from "../operations-calc.mjs";
import { chiffres } from "../partenaires-calc.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
// soldeEnRetard est aussi rendu ici pour la fiche et Aujourd'hui (assemblage) : ils chargent ce module à la demande plutôt que messages-calc.mjs seul.
export { soldeEnRetard } from "../messages-calc.mjs";
import { MESSAGE_RELANCE_SOLDE, MESSAGES_METEO_EN, estAgence, soldeEnRetard, RAISON_REFUS, variablesRelanceSolde, RAISONS_ANNULATION, servicesDuDossier, servicePropose, usageParDefaut, variablesModeleDossier } from "../messages-calc.mjs";
import { ouvrirMessage, messagesTypes, NOMS_VARIABLES } from "./messages.mjs";
import { tr, N_ } from "../i18n.mjs";

// Les noms lisibles des variables propres à ces messages, pour la phrase « À compléter dans le texte : … ».
Object.assign(NOMS_VARIABLES, { reste: N_("montant restant"), echeance: N_("échéance du solde"), le_date: N_("date du service"), raison: N_("raison") });

// Les coordonnées de l'entreprise telles que les messages les citent.
const entrepriseDuMessage = () => ({ ...coordonnees(reglages()), nom: (reglages().emetteur || {}).nom || (entiteActive() || {}).nom || "", telephone: (reglages().emetteur || {}).telephone || "" });
const clientDuDossier = (dossier) => etat.db.clients.find((c) => c.id === dossier.client_id) || {};
// Le modèle de départ de la relance, proposé même quand les documents de l'entreprise sont en anglais (le message à l'Agence reste en français).
const RELANCE_DEFAUT = [MESSAGE_RELANCE_SOLDE];
// Les usages que le bouton WhatsApp d'un dossier propose dans son choix de modèles (ceux qui n'ont besoin que du dossier et d'un service).
// La météo n'est dite que si la personne la choisit, ou si l'appelant (la fiche, juste après « Reporter ») la demande par l'usage : un service sans date n'est pas toujours reporté pour la météo.
const RAISON_DEMANDEE = ["report_meteo", "annulation_meteo"];
const CLES_PROPOSEES = ["confirmation", "rappel", "avis", "meteo", "report_meteo", "annulation_meteo", "relance_solde"];

// Les modèles proposés dans la fenêtre : ceux de l'entreprise (comme ouvrirMessage), plus le modèle de départ de chacun des usages `cles` quand
// l'entreprise n'a pas enregistré le sien (un usage enregistré, même modifié, reste le sien).
function modelesPour({ cles, defautsEnPlus, langue }) {
  const defauts = [...messagesDefautPour(reglages()).filter((m) => langueClient(reglages()) !== "en" || m.langue !== "fr"), ...defautsEnPlus];
  const proposes = (cle) => gabaritsPropose(messagesTypes(), defauts, { pour: "client", langue, cle }).liste;
  return [...new Map([...cles, ""].filter((k, i, t) => t.indexOf(k) === i).flatMap(proposes).map((m) => [m.id, m])).values()];
}

// Ajoute à la fenêtre ouverte par ouvrirMessage les champs de la personne (service, raison, remboursement) sous les deux listes, et la phrase qui dit
// pourquoi seul « Copier » est proposé sans numéro. Un champ avec `pour` ne se montre que pour ces usages ; chaque changement refait le texte par le
// changement de la liste des modèles.
function ajouterChamps(champs, { numero, usages }) {
  const gabarit = document.getElementById("msg-gabarit");
  if (!gabarit) return;
  const liste = gabarit.parentNode.parentNode;
  const refaire = () => gabarit.dispatchEvent(new Event("change"));
  const montrer = () => { const m = usages[gabarit.value]; champs.forEach((c) => { c.bloc.hidden = !!c.pour && !c.pour.includes(m); }); };
  for (const c of champs) c.noeud.addEventListener(c.options ? "change" : "input", refaire);
  gabarit.addEventListener("change", montrer);
  document.getElementById("msg-langue").addEventListener("change", montrer);
  montrer();
  liste.after(...(champs.length ? [h("div", { class: "grille-form" }, champs.map((c) => c.bloc))] : []), ...(numero ? [] : [h("p", { class: "bandeau-info", role: "status" }, tr("Pas de numéro WhatsApp pour ce client : le message se copie, il ne s'ouvre pas dans WhatsApp."))]));
}
const champDe = (c) => {
  const noeud = c.options ? h("select", { id: `msg-champ-${c.cle}` }, c.options.map(([v, l]) => h("option", { value: v }, l))) : h("input", { id: `msg-champ-${c.cle}`, type: "text", autocomplete: "off", placeholder: c.placeholder || "" });
  noeud.value = c.valeur ?? (c.options ? c.options[0][0] : "");
  return { ...c, noeud, bloc: champ(c.libelle, noeud) };
};

// « Relancer le solde » (Aujourd'hui, fiche du dossier) : ouvre le message prérempli pour le client. Rien ne part tout seul : la personne le relit,
// le copie ou l'ouvre dans WhatsApp. Le montant est le reste du dossier (calc.mjs, resume), l'échéance celle de echeanceSolde, la langue le
// français quelle que soit celle de l'interface. Refusé, avec la raison dite, quand le dossier n'est pas en retard de solde ou que la personne
// n'a pas le droit de voir les montants. Renvoie la fonction qui ferme la fenêtre, ou rien quand elle ne s'ouvre pas.
export async function ouvrirRelanceSolde({ dossierId } = {}) {
  if (!peut("finances.voir")) return void toast(tr("Vous n'avez pas le droit de voir les montants : la relance du solde en contient."), true);
  // Documents et paiements du dossier à jour avant de lire le reste ; hors ligne, le résumé tenu par la base reste juste.
  try { await chargerDossier(dossierId); } catch { /* le résumé déjà chargé suffit */ }
  const resume = resumeDossier(dossierId);
  const retard = soldeEnRetard({ resume, reglages: reglages(), aujourdhui: aujourdhui() });
  if (!retard.enRetard) return void toast(tr(RAISON_REFUS[retard.raison] || RAISON_REFUS.inconnu), true);
  const client = clientDuDossier(resume.dossier);
  const fermer = ouvrirMessage({
    titre: tr("Relance du solde à {nomClient}", { nomClient: nomClient(client) }),
    pour: "client",
    cle: "relance_solde",
    langue: "fr",
    telephone: client.telephone || "",
    // Seulement les modèles de la relance : un autre modèle resterait sans les variables du service (prestation, date, hôtel) et sans bandeau pour le dire.
    modeles: modelesPour({ cles: ["relance_solde"], defautsEnPlus: RELANCE_DEFAUT, langue: "fr" }).filter((m) => m.cle === "relance_solde"),
    vars: variablesRelanceSolde({ resume, retard, client, reglages: reglages(), entreprise: entrepriseDuMessage() }),
  });
  ajouterChamps([], { numero: chiffres(client.telephone), usages: {} });
  return fermer;
}

// « Écrire sur WhatsApp » depuis la fiche d'un dossier : le choix des modèles pertinents, puis le message prêt à ouvrir dans WhatsApp ou à copier
// (le sélecteur de modèles est celui de ouvrirMessage). Anglais pour les excursions et le taxi, français pour l'Agence. Le modèle proposé
// d'abord suit l'état : service sans date (reporté), annulé, veille du service, après le service, solde en retard (Agence). Un dossier à plusieurs
// services demande lequel est concerné. `reservationId` : le service visé ; `dateOrigine` : sa date avant le report (la réservation reportée n'en
// a plus) ; `cle` : l'usage voulu (par exemple « report_meteo » juste après « Reporter, date à fixer »).
export function ouvrirModelesWhatsApp({ dossierId, reservationId = "", dateOrigine = "", cle = "" } = {}) {
  const dossier = etat.db.dossiers.find((d) => d.id === dossierId);
  if (!dossier) return void toast(tr("Dossier introuvable."), true);
  const client = clientDuDossier(dossier);
  const agence = estAgence(reglages());
  const langue = agence ? "fr" : "en";
  const ajd = aujourdhui();
  const services = servicesDuDossier(etat.db.reservations, dossierId);
  const service = servicePropose(services, { reservationId, aujourdhui: ajd });
  // Le solde en retard n'a de sens, et le montant ne se montre, que pour l'Agence et une personne qui voit les montants.
  const resume = agence && peut("finances.voir") ? resumeDossier(dossierId) : null;
  const retard = resume ? soldeEnRetard({ resume, reglages: reglages(), aujourdhui: ajd }) : { enRetard: false };
  const usage = usageParDefaut({ agence, dossier, service, aujourdhui: ajd, enRetard: retard.enRetard, demande: cle });
  const entreprise = { ...entrepriseDuMessage(), lien_avis: ((reglages().emetteur || {}).lien_avis || "").trim(), devise: reglages().devise || "" };
  // Trajet vers ou depuis une destination à passeport : même note que le bouton « Message client » de la réservation.
  const trajet = service && service.trajet_id ? (etat.db.trajets || []).find((t) => t.id === service.trajet_id) : null;
  const suite = langue === "en" && service && (usage === "confirmation" || usage === "rappel") ? notePasseport({ de: trajet && trajet.de, vers: trajet && trajet.vers, libelle: service.libelle, partenaire: partenaireDe(service.partenaire_id), destinations: reglages().destinations_passeport }) : "";
  // La date d'abord : une liste étroite coupe la fin du libellé, pas ce qui distingue deux services.
  const libelleService = (r) => [r.date_service ? formatDate(r.date_service) : tr("date à fixer"), r.libelle || tr("Service"), r.statut === "annule" ? tr("annulé") : ""].filter(Boolean).join(", ");
  const champs = [
    services.length > 1 ? { cle: "service", libelle: tr("Service concerné"), options: services.map((r) => [r.id, libelleService(r)]), valeur: service.id } : null,
    agence ? null : { cle: "raison", libelle: tr("Raison"), options: RAISONS_ANNULATION.map(([v, l]) => [v, tr(l)]), pour: ["report_meteo", "annulation_meteo"], valeur: RAISON_DEMANDEE.includes(cle) ? "meteo" : "autre" },
    agence ? null : { cle: "remboursement", libelle: tr("Remboursement"), placeholder: tr("Facultatif, en anglais. Laissé vide, le message n'en parle pas."), pour: ["report_meteo", "annulation_meteo"] },
  ].filter(Boolean).map(champDe);
  const valeur = (cle, defaut) => { const c = champs.find((x) => x.cle === cle); return c ? c.noeud.value : defaut; };
  const vars = (l) => {
    const r = services.find((x) => x.id === valeur("service", "")) || service;
    const duServiceDemande = !!r && !!service && r.id === service.id;
    const base = variablesModeleDossier({ reservation: r, client, dossier, partenaire: (r && partenaireDe(r.partenaire_id)) || {}, entreprise, langue: l, dateOrigine: duServiceDemande ? dateOrigine : "", raison: valeur("raison", "autre"), remboursement: valeur("remboursement", "") });
    // La relance du solde : ses variables sont toujours là (vides hors retard, la fenêtre dit alors ce qui manque) ; la référence est celle du dossier.
    const relance = retard.enRetard ? variablesRelanceSolde({ resume, retard, client, reglages: reglages(), entreprise }) : { reste: "", echeance: "", moyens: "", signature: "" };
    return { ...base, ...(agence ? { reference: dossier.ref || base.reference } : {}), reste: relance.reste, echeance: relance.echeance, moyens: relance.moyens, signature: relance.signature || "", bonjour: `${l === "fr" ? "Bonjour" : "Hello"}${base.prenom ? ` ${base.prenom}` : ""},` };
  };
  const modeles = modelesPour({ cles: CLES_PROPOSEES, defautsEnPlus: agence ? (retard.enRetard ? RELANCE_DEFAUT : []) : MESSAGES_METEO_EN, langue });
  const fermer = ouvrirMessage({ titre: tr("Message à {nomClient}", { nomClient: nomClient(client) }), pour: "client", cle: usage, langue, telephone: client.telephone || "", modeles, suite, vars });
  ajouterChamps(champs, { numero: chiffres(client.telephone), usages: Object.fromEntries(modeles.map((m) => [m.id, m.cle])) });
  return fermer;
}
