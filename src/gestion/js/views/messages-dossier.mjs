// Messages aux clients depuis un dossier (refonte, lot Listes, 06.12.2026) : D21 « Relancer le solde » et D6 les modèles du bouton WhatsApp de la
// fiche. Chargé à l'appel par messages.mjs (ouvrirRelanceSolde, ouvrirModelesWhatsApp) : le premier écran n'en porte pas le poids. Les calculs
// (qui est en retard, quel service, quelles variables) sont dans messages-calc.mjs.
import { etat, reglages, peut, resumeDossier, chargerDossier, nomClient, partenaireDe, entiteActive, inserer, supprimer, resumes, modeExcursions } from "../etat.mjs";
import { toast, h, champ, modal, saisie } from "../ui.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { notePasseport, gabaritsPropose, langueClient } from "../operations-calc.mjs";
import { chiffres } from "../partenaires-calc.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
// soldeEnRetard est aussi rendu ici pour la fiche et Aujourd'hui (assemblage) : ils chargent ce module à la demande plutôt que messages-calc.mjs seul.
export { soldeEnRetard, relanceDuDossier } from "../messages-calc.mjs";
import { MESSAGE_RELANCE_SOLDE, MESSAGES_METEO_EN, estAgence, soldeEnRetard, RAISON_REFUS, variablesRelanceSolde, RAISONS_ANNULATION, servicesDuDossier, servicePropose, usageParDefaut, variablesModeleDossier, relanceDuDossier, derniereRelance, variablesRelance, MESSAGES_RELANCE, TITRES_RELANCE, USAGES_REMPLIS_AILLEURS, relancesConnues } from "../messages-calc.mjs";
import { lignesTrouvees } from "../dossiers-recherche-calc.mjs";
import { ouvrirMessage, messagesTypes, NOMS_VARIABLES } from "./messages.mjs";
import { tr, N_ } from "../i18n.mjs";

// Les noms lisibles des variables propres à ces messages, pour la phrase « À compléter dans le texte : … ».
Object.assign(NOMS_VARIABLES, { reste: N_("montant restant"), echeance: N_("échéance"), acompte: N_("montant de l'acompte"), envoye_le: N_("date d'envoi du devis"), le_date: N_("date du service"), raison: N_("raison") });

// Les coordonnées de l'entreprise telles que les messages les citent.
const entrepriseDuMessage = () => ({ nom: (reglages().emetteur || {}).nom || (entiteActive() || {}).nom || "", telephone: (reglages().emetteur || {}).telephone || "" });
const clientDuDossier = (dossier) => etat.db.clients.find((c) => c.id === dossier.client_id) || {};
// Le modèle de départ de la relance, proposé même quand les documents de l'entreprise sont en anglais (le message à l'Agence reste en français).
const RELANCE_DEFAUT = [MESSAGE_RELANCE_SOLDE];
// Les usages que le bouton WhatsApp d'un dossier propose dans son choix de modèles (ceux qui n'ont besoin que du dossier et d'un service).
// La météo n'est dite que si la personne la choisit, ou si l'appelant (la fiche, juste après « Reporter ») la demande par l'usage : un service sans date n'est pas toujours reporté pour la météo.
const RAISON_DEMANDEE = ["report_meteo", "annulation_meteo"];
const CLES_PROPOSEES = ["confirmation", "rappel", "avis", "meteo", "report_meteo", "annulation_meteo", "relance_solde", "relance_devis", "relance_acompte"];

// L'objet de l'e-mail d'une relance (les clients sans WhatsApp).
const OBJETS_RELANCE = { devis: "Votre devis {reference}", acompte: "Acompte pour votre voyage {reference}", solde: "Solde de votre voyage {reference}" };
const courrielRelance = (client, type, reference) => (client.email ? { adresse: client.email, objet: OBJETS_RELANCE[type].replace("{reference}", reference || "") } : null);

// Les notes de plus d'un mois, relues une fois quand un écran en a besoin.
let anciennes = [];
let lecture = null;
export function chargerRelances() {
  lecture ||= Promise.resolve(etat.store.relancesNotees ? etat.store.relancesNotees(Object.values(TITRES_RELANCE)) : []).then(
    (x) => void (anciennes = x || []),
    () => void (lecture = null)
  );
  return lecture;
}
export const dateDerniereRelance = (dossierId, type) => derniereRelance(relancesConnues(etat.db.taches, anciennes, aujourdhui()), dossierId, type);

// Les relances d'un montant ne se proposent qu'à qui voit l'argent, et chacune seulement sur un dossier qui l'attend. Rend la raison du
// refus, déjà traduite, ou "" quand la relance de ce genre est possible.
function refusRelance(dossierId, type) {
  if (type !== "devis" && !peut("finances.voir")) return type === "acompte" ? tr("Vous n'avez pas le droit de voir les montants : la relance de l'acompte en contient.") : tr("Vous n'avez pas le droit de voir les montants : la relance du solde en contient.");
  const resume = resumeDossier(dossierId);
  const x = relanceDuDossier({ resume, reglages: reglages(), aujourdhui: aujourdhui() });
  if (x && x.type === type) return "";
  if (type === "devis") return tr("Ce devis n'attend plus de réponse : rien à relancer.");
  if (type === "acompte") return tr("Aucun acompte en retard sur ce dossier : rien à relancer.");
  const s = soldeEnRetard({ resume, reglages: reglages(), aujourdhui: aujourdhui() });
  return tr(RAISON_REFUS[s.raison] || RAISON_REFUS.inconnu);
}
const typeRelance = (cle) => (/^relance_(devis|acompte|solde)$/.exec(cle || "") || [])[1] || "";

// Une fois le message ouvert ou copié, une tâche faite le note dans le dossier : « Relancé le … » sur la fiche et sur Aujourd'hui. Une seule par
// jour et par genre ; « Annuler » la retire. Sans le droit d'écrire des tâches, rien n'est noté.
const enCoursDeNote = new Set();
export async function noterRelance(dossierId, type) {
  const cle = `${dossierId}:${type}`;
  const jour = aujourdhui();
  if (!peut("taches.ecrire") || enCoursDeNote.has(cle) || derniereRelance(etat.db.taches, dossierId, type) === jour) return;
  enCoursDeNote.add(cle);
  try {
    const t = await inserer("taches", { dossier_id: dossierId, titre: TITRES_RELANCE[type], description: "", echeance: jour, assignee_id: etat.session.id, fait: true, fait_le: new Date().toISOString(), fait_par: etat.session.id });
    toast(tr("Relance notée dans les tâches du dossier."), false, { action: tr("Annuler"), faire: () => supprimer("taches", t.id).catch((err) => toast(err.message, true)) });
  } catch {
    // Le message est parti : seule la note manque.
  } finally {
    enCoursDeNote.delete(cle);
  }
}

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
    courriel: courrielRelance(client, "solde", resume.dossier.ref),
    surEnvoi: () => noterRelance(dossierId, "solde"),
  });
  ajouterChamps([], { numero: chiffres(client.telephone), usages: {} });
  return fermer;
}

// « Relancer le devis » et « Relancer l'acompte » (Aujourd'hui, fiche du dossier) : le message prêt, en français, que la personne relit puis
// ouvre dans WhatsApp, dans son e-mail, ou copie. L'acompte cite un montant : il demande le droit de voir l'argent, le devis non.
export async function ouvrirRelance({ dossierId, type } = {}) {
  if (type === "solde") return ouvrirRelanceSolde({ dossierId });
  try { await chargerDossier(dossierId); } catch { /* le résumé déjà chargé suffit */ }
  const refus = refusRelance(dossierId, type);
  if (refus) return void toast(refus, true);
  const resume = resumeDossier(dossierId);
  const relance = relanceDuDossier({ resume, reglages: reglages(), aujourdhui: aujourdhui() });
  const client = clientDuDossier(resume.dossier);
  const cle = `relance_${type}`;
  const fermer = ouvrirMessage({
    titre: type === "devis" ? tr("Relance du devis à {nomClient}", { nomClient: nomClient(client) }) : tr("Relance de l'acompte à {nomClient}", { nomClient: nomClient(client) }),
    pour: "client",
    cle,
    langue: "fr",
    telephone: client.telephone || "",
    modeles: modelesPour({ cles: [cle], defautsEnPlus: [MESSAGES_RELANCE[type]], langue: "fr" }).filter((m) => m.cle === cle),
    vars: variablesRelance({ resume, relance, client, reglages: reglages(), entreprise: entrepriseDuMessage() }),
    courriel: courrielRelance(client, type, resume.dossier.ref),
    surEnvoi: () => noterRelance(dossierId, type),
  });
  ajouterChamps([], { numero: chiffres(client.telephone), usages: {} });
  return fermer;
}

// « Écrire sur WhatsApp » depuis la fiche d'un dossier : le choix des modèles pertinents, puis le message prêt à ouvrir dans WhatsApp ou à copier
// (le sélecteur de modèles est celui de ouvrirMessage). Anglais pour les excursions et le taxi, français pour l'Agence. Le modèle proposé
// d'abord suit l'état : service sans date (reporté), annulé, veille du service, après le service, solde en retard (Agence). Un dossier à plusieurs
// services demande lequel est concerné. `reservationId` : le service visé ; `dateOrigine` : sa date avant le report (la réservation reportée n'en
// a plus) ; `cle` : l'usage voulu (par exemple « report_meteo » juste après « Reporter, date à fixer »).
// `modele` : le message type d'où l'on vient (écran Messages) : proposé et choisi d'office.
export function ouvrirModelesWhatsApp({ dossierId, reservationId = "", dateOrigine = "", cle = "", modele = null } = {}) {
  const dossier = etat.db.dossiers.find((d) => d.id === dossierId);
  if (!dossier) return void toast(tr("Dossier introuvable."), true);
  const client = clientDuDossier(dossier);
  const agence = estAgence(reglages());
  const langue = agence ? "fr" : "en";
  const ajd = aujourdhui();
  // Venant de Messages avec un modèle de relance : refusé, avec la raison, sur un dossier qui ne l'attend pas (le message aurait des trous).
  const refus = modele && typeRelance(modele.cle) ? refusRelance(dossierId, typeRelance(modele.cle)) : "";
  if (refus) return void toast(refus, true);
  const services = servicesDuDossier(etat.db.reservations, dossierId);
  // Une demande d'avis concerne le dernier service passé, pas le prochain.
  const passe = modele && modele.cle === "avis" ? services.filter((r) => r.statut !== "annule" && r.date_service && r.date_service < ajd).pop() : null;
  const service = servicePropose(services, { reservationId: reservationId || (passe ? passe.id : ""), aujourdhui: ajd });
  // Le solde en retard n'a de sens, et le montant ne se montre, que pour l'Agence et une personne qui voit les montants.
  const resume = agence && peut("finances.voir") ? resumeDossier(dossierId) : null;
  const retard = resume ? soldeEnRetard({ resume, reglages: reglages(), aujourdhui: ajd }) : { enRetard: false };
  // Devis sans réponse ou acompte en retard : leurs variables et leur modèle. L'acompte cite un montant, le devis non.
  const trouvee = agence ? relanceDuDossier({ resume: resumeDossier(dossierId), reglages: reglages(), aujourdhui: ajd }) : null;
  const autre = trouvee && (trouvee.type === "devis" || (trouvee.type === "acompte" && peut("finances.voir"))) ? trouvee : null;
  const usage = usageParDefaut({ agence, dossier, service, aujourdhui: ajd, enRetard: retard.enRetard, relance: autre ? autre.type : "", demande: cle });
  const entreprise = { ...entrepriseDuMessage(), lien_avis: ((reglages().emetteur || {}).lien_avis || "").trim(), devise: reglages().devise || "" };
  // Trajet vers ou depuis une destination à passeport : même note que le bouton « Message client » de la réservation.
  const trajet = service && service.trajet_id ? (etat.db.trajets || []).find((t) => t.id === service.trajet_id) : null;
  // Le paragraphe du passeport suit le message choisi, pas seulement l'état du dossier.
  const usageDit = modele ? modele.cle : usage;
  const suite = langue === "en" && service && (usageDit === "confirmation" || usageDit === "rappel") ? notePasseport({ de: trajet && trajet.de, vers: trajet && trajet.vers, libelle: service.libelle, partenaire: partenaireDe(service.partenaire_id), destinations: reglages().destinations_passeport }) : "";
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
    const suiteRelance = autre ? variablesRelance({ resume: resumeDossier(dossierId), relance: autre, client, reglages: reglages(), entreprise }) : null;
    return { ...base, ...(agence ? { reference: dossier.ref || base.reference, envoye_le: "", acompte: "" } : {}), reste: relance.reste, echeance: relance.echeance, moyens: relance.moyens, signature: relance.signature || "", bonjour: `${l === "fr" ? "Bonjour" : "Hello"}${base.prenom ? ` ${base.prenom}` : ""},`, ...(suiteRelance ? { envoye_le: suiteRelance.envoye_le, acompte: suiteRelance.acompte, echeance: suiteRelance.echeance, moyens: suiteRelance.moyens, signature: suiteRelance.signature } : {}) };
  };
  const proposes = modelesPour({ cles: CLES_PROPOSEES, defautsEnPlus: agence ? [...(retard.enRetard ? RELANCE_DEFAUT : []), ...(autre ? [MESSAGES_RELANCE[autre.type]] : [])] : MESSAGES_METEO_EN, langue });
  // Un modèle de relance ne se propose que s'il correspond à ce que le dossier attend : ses variables seraient vides ou fausses.
  const disponible = retard.enRetard ? "solde" : autre ? autre.type : "";
  const modeles = (modele ? [modele, ...proposes.filter((m) => m.id !== modele.id)] : proposes).filter((m) => !typeRelance(m.cle) || typeRelance(m.cle) === disponible);
  // Une relance partie d'ici se note comme les autres.
  const surEnvoi = () => {
    const choisi = modeles.find((m) => m.id === (document.getElementById("msg-gabarit") || {}).value);
    if (choisi && typeRelance(choisi.cle)) noterRelance(dossierId, typeRelance(choisi.cle));
  };
  const fermer = ouvrirMessage({ titre: tr("Message à {nomClient}", { nomClient: nomClient(client) }), pour: "client", cle: modele ? modele.cle : usage, langue: modele ? modele.langue : langue, telephone: client.telephone || "", modeles, suite, vars, modeleId: modele ? modele.id : "", surEnvoi });
  ajouterChamps(champs, { numero: chiffres(client.telephone), usages: Object.fromEntries(modeles.map((m) => [m.id, m.cle])) });
  return fermer;
}

// « Copier » sur l'écran Messages (audit du 07.12.2026) : un message à variables ne se copie plus tel quel. On choisit le dossier, le texte se
// remplit, puis il s'ouvre dans WhatsApp ou se copie. « Copier avec les accolades » reste là pour reprendre le modèle ailleurs.
const AILLEURS = {
  document: N_("Ce message se remplit à l'envoi du devis ou de la facture : ouvrez le dossier, puis « Envoyer »."),
  voucher: N_("Ce message accompagne le voucher : il se remplit quand vous l'envoyez depuis le dossier."),
  demande: N_("Ce message se remplit depuis la demande à laquelle vous répondez."),
  commissions: N_("Ce message se remplit depuis les commissions à demander au chauffeur."),
};
export function ouvrirRemplissage(modele, copierBrut) {
  let fermer = null;
  const brut = h("button", { class: "lien", type: "button", onclick: () => (fermer(), copierBrut(modele.corps)) }, tr("Copier avec les accolades"));
  const ailleurs = modele.pour === "partenaire" ? "commissions" : USAGES_REMPLIS_AILLEURS[modele.cle];
  if (ailleurs) {
    fermer = modal(tr("Copier un message"), h("div", { class: "modal-corps" }, h("p", null, tr(AILLEURS[ailleurs])), h("div", { class: "actions" }, h("button", { class: "principal", type: "button", onclick: () => fermer() }, tr("Compris")), brut)), { protege: false });
    return fermer;
  }
  const genre = typeRelance(modele.cle);
  const champRecherche = saisie(h("input", { id: "remplir-dossier", type: "search", placeholder: tr("Nom, numéro, référence…"), autocomplete: "off" }), "recherche");
  const liste = h("ul", { class: "choix-dossiers", role: "list" });
  const choisir = (id) => {
    fermer();
    ouvrirModelesWhatsApp({ dossierId: id, modele });
  };
  const dessiner = () => {
    const q = champRecherche.value;
    // Les annulés restent (le message d'annulation les concerne), après les autres et marqués. Une relance ne liste que ceux qui l'attendent.
    const tous = resumes()
      .filter((r) => !genre || !refusRelance(r.dossier.id, genre))
      .sort((a, b) => Number(!!a.dossier.annule) - Number(!!b.dossier.annule) || String(b.dossier.created_at).localeCompare(String(a.dossier.created_at)));
    const trouves = (q.trim() ? lignesTrouvees(tous, q, { reservations: etat.db.reservations, avecLieux: modeExcursions(), entiteId: etat.entiteId, nomClient }) : tous).slice(0, 8);
    liste.replaceChildren(...(trouves.length ? trouves.map((r) => h("li", null, h("button", { class: "secondaire choix-dossier", type: "button", onclick: () => choisir(r.dossier.id) }, h("strong", null, nomClient(r.client)), h("span", null, r.dossier.annule ? `${r.dossier.ref}, ${tr("annulé")}` : r.dossier.ref)))) : [h("li", { class: "vide-court" }, genre && !q.trim() ? tr("Aucun dossier à relancer pour ce message.") : tr("Aucun dossier ne correspond."))]));
  };
  champRecherche.addEventListener("input", dessiner);
  dessiner();
  fermer = modal(tr("Pour quel dossier ?"), h("div", { class: "modal-corps" }, champ(tr("Rechercher un dossier"), champRecherche), liste, brut), { protege: false });
  return fermer;
}

