// Point du soir (22.11.2026, demande de Jérémy). Depuis le 07.12.2026 il n'est plus un onglet d'« Aujourd'hui » (relevé d'usage). Jours à l'heure de
// l'organisation (organisations.fuseau, lu par contexte-org.mjs), et l'écran #/soir ouvert depuis le menu à toute heure. Rien n'y part tout seul et rien ne sonne sur le
// téléphone : la notification de 18h (« N services demain ») et le rappel H-1 restent ceux de la fonction « rappels », intacte.
// Trois listes :
//   - les pickups de demain (et, entre minuit et 6h, ceux de la matinée qui commence), avec le message « rappel » de l'entreprise
//     (Réglages > Messages) rempli et prêt à partir ; un service sans heure lisible, sans lieu ou sans modèle est signalé, sans message ;
//   - les vouchers (Booking confirmations chez Taxi) pas encore envoyés, ou modifiés depuis l'envoi, pour les mêmes jours et le suivant ;
//   - les clients WhatsApp sans réponse depuis plus de 12 heures (Secret et Taxi seulement : ZTP n'a pas la boîte).
// Un client ne reçoit jamais deux rappels : le point du soir et le bouton WhatsApp de la section « Demain » partagent la même trace
// (details.pickup_annonce). Logique pure, testée par tests/gestion-point-soir.test.js. L'écran est views/point-soir.mjs.
import { attenteClient, propositionCourante, lienWhatsApp, FENETRE_MS } from "./whatsapp-calc.mjs";
import { contactPersonnel } from "./agent-whatsapp-lecture.mjs";
import { resteBloque } from "./agent-calc.mjs";
import { e164 } from "./whatsapp-voucher-calc.mjs";
import { estRetourDepart } from "./trajet-calc.mjs";
import { nomsInterdits as nomsCommuns } from "./noms-interdits-calc.mjs";
import { fraisAvec, hotelEtChambre, separerChambreLigne, remplirGabarit, gabaritsPropose, compteDe, estLigneEnfant, participantsDuService } from "./operations-calc.mjs";

// ---- Heure ---------------------------------------------------------------------------------------------------------------------------
// La section entre dans l'accueil à 17h, une heure avant la notification « N services demain » de la fonction « rappels », et y reste
// jusqu'à 6h : entre minuit et 6h, la matinée qui commence compte encore (revue de la PR 308, point 10).
export const HEURE_POINT_SOIR = 17;
export const FIN_NUIT = 6;
export const pointSoirVisible = (heureLocale) => {
  const h = Number(heureLocale);
  return heureLocale !== null && heureLocale !== "" && Number.isFinite(h) && (h >= HEURE_POINT_SOIR || h < FIN_NUIT);
};

// Une heure saisie librement (« 8h », « 9.30 », « 09:30 », « 14h05 ») en « HH:MM », ou "" si elle ne se lit pas.
export function heureNormalisee(heure) {
  const m = /^(\d{1,2})(?:\s*[:hH.]\s*(\d{2})?)?\s*$/.exec(String(heure || "").trim());
  if (!m) return "";
  const h = Number(m[1]);
  const mi = Number(m[2] || 0);
  if (h > 23 || mi > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}
// Minutes depuis minuit, pour trier en vraies heures (« 8h » avant « 10:00 »). Sans heure lisible : à la fin.
export const minutesDe = (heure) => {
  const n = heureNormalisee(heure);
  return n ? Number(n.slice(0, 2)) * 60 + Number(n.slice(3)) : 24 * 60;
};

// ---- Pickups -------------------------------------------------------------------------------------------------------------------------
// Les jours que couvre le point : demain ; entre minuit et 6h, aussi aujourd'hui (la matinée qui commence).
export const joursDuPoint = (ajd, demain, heureLocale) => (Number(heureLocale) < FIN_NUIT ? [ajd, demain] : [demain]);

// Les services des `jours`, hors annulés, hors dossiers annulés, hors frais de parc (une somme à payer, pas un service qui part). Ceux
// d'aujourd'hui dont l'heure est passée (`minuteMaintenant`) n'y sont pas. Triés par jour puis en vraies heures ; sans heure, à la fin.
export function pickupsDuPoint(reservations = [], jours = [], { ecartes = new Set(), ajd = "", minuteMaintenant = 0, prestationDe = null } = {}) {
  const estFrais = fraisAvec(prestationDe);
  const voulus = new Set(jours);
  return (reservations || [])
    .filter((r) => r && voulus.has(r.date_service) && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !estFrais(r))
    .filter((r) => r.date_service !== ajd || !heureNormalisee(r.heure_pickup) || minutesDe(r.heure_pickup) >= minuteMaintenant)
    .sort((a, b) => a.date_service.localeCompare(b.date_service) || minutesDe(a.heure_pickup) - minutesDe(b.heure_pickup) || String(a.libelle || "").localeCompare(String(b.libelle || "")));
}

// Le lieu de pickup du message (revue de la PR 308, points 1 et 2) :
//   - celui saisi sur la réservation, sans la chambre ;
//   - sinon, en mode excursions (Secret) seulement, l'hôtel de la fiche du client (hotelEtChambre : jamais l'adresse d'une fiche partagée
//     par une autre entreprise) ;
//   - chez Taxi, seulement pour un aller-retour depuis l'hôtel (« Round trip from my place », type_trajet « retour_depart ») : le client part
//     de son hôtel et y revient (précision de Jérémy, 22.11.2026) ;
//   - sinon rien : à l'arrivée (aéroport → hôtel), l'hôtel du client est la dépose, pas la prise en charge ; chez ZTP l'adresse est postale.
//     Le service est signalé, « lieu à saisir ».
export function lieuPickup(reservation = {}, client = {}, mode = "excursions") {
  const saisi = String((reservation && reservation.lieu_pickup) || "").trim();
  if (saisi) return separerChambreLigne(saisi).hotel;
  if (mode !== "excursions" && !(mode === "taxi" && estRetourDepart(reservation))) return "";
  return String(hotelEtChambre(client || {}, { ...(reservation || {}), lieu_pickup: "" }).hotel || "").trim();
}

// Le modèle de l'entreprise (Réglages > Messages, sinon son modèle par défaut) pour ce pickup : « rappel » pour demain ; le matin même,
// « confirmation » (même règle que le bouton WhatsApp de l'accueil, cleMessageClient). Taxi n'a qu'un rappel, daté : toujours « rappel ».
// Rend le corps du modèle, ou "".
export function modeleDuPickup({ stockes = [], defauts = [], langue = "en", mode = "excursions", jour = "", demain = "" } = {}) {
  const cle = mode === "taxi" || jour === demain ? "rappel" : "confirmation";
  const { choisi } = gabaritsPropose(stockes, defauts, { pour: "client", langue, cle });
  return (choisi && choisi.corps) || "";
}

// Le message au client pour un pickup. `vars` : les variables de la réservation (operations-calc.mjs, variablesMessage : dépose, retour
// au point de départ, date, prestation…). L'heure et le lieu sont remplacés par ceux du point du soir (heure normalisée, lieu selon le
// mode). Aucun nom de partenaire ne part : s'il y en a un dans le texte (lieu, service, dépose, modèle), pas de message ; Nani l'écrit
// elle-même (vider le service laisserait une phrase cassée dans le modèle).
// Rend { texte } ou { texte: null, raison } : « heure », « lieu », « modele », « nom_partenaire ».
export function messagePickup({ reservation: r = {}, client = {}, mode = "excursions", langue = "en", modele = "", vars = {}, noms = [] } = {}) {
  const heure = heureNormalisee(r.heure_pickup);
  if (!heure) return { texte: null, raison: "heure" };
  const lieu = lieuPickup(r, client, mode);
  if (!lieu) return { texte: null, raison: "lieu" };
  if (resteBloque(lieu, { noms }).length) return { texte: null, raison: "nom_partenaire" };
  if (!String(modele || "").trim()) return { texte: null, raison: "modele" };
  // Une variable du modèle restée vide (dépose, service…) laisserait une phrase cassée : le service est signalé, avec ce qui manque.
  const remplies = { ...vars, heure, hotel: lieu };
  const manque = [...new Set([...String(modele).matchAll(/\{(\w+)\}/g)].map((x) => x[1]))].filter((k) => k in remplies && !["a_heure", "telephone", "partenaire", "contact"].includes(k) && !String(remplies[k] ?? "").trim());
  if (manque.length) return { texte: null, raison: "variables", manque };
  const texte = remplirGabarit(modele, { ...vars, partenaire: "", contact: "", heure, a_heure: `${langue === "fr" ? " à " : " at "}${heure}`, hotel: lieu });
  if (resteBloque(texte, { noms }).length) return { texte: null, raison: "nom_partenaire" };
  return { texte };
}

// ---- Envoi ---------------------------------------------------------------------------------------------------------------------------
// Le numéro du client en « +… », même règle que l'envoi du voucher (whatsapp-voucher-calc.mjs, e164) : seulement un numéro écrit avec son
// indicatif (« +41… » ou « 0041… »). « 79 123 45 67 » ou « 079… » ne sont jamais devinés (normaliserTelephone y lirait +7, la Russie).
export const numeroClient = (tel) => e164(tel) || "";

// Comment le message part, d'un geste :
//   - « direct » : la conversation WhatsApp du client existe, Nani peut y écrire et le client a écrit il y a moins de 24 h. Le message
//     part par whatsapp-envoi (Telnyx), le même chemin que les réponses et les vouchers. Jamais un modèle Meta payant ;
//   - « lien » : sinon, un lien wa.me ouvre la conversation sur le téléphone de Nani avec le message déjà écrit ;
//   - { genre: null, raison: "numero" } : le numéro est absent ou sans indicatif, à corriger sur la fiche.
// `fenetre` : { ouverte } d'après le dernier message du client, null tant qu'il n'est pas lu.
export function moyenEnvoi({ conversation = null, fenetre = null, telephone = "", texte = "" } = {}) {
  if (!String(texte || "").trim()) return null;
  if (conversation && fenetre && fenetre.ouverte) return { genre: "direct", conversation_id: conversation.id };
  const n = numeroClient(conversation && conversation.telephone ? conversation.telephone : telephone);
  const lien = n ? lienWhatsApp(n, texte) : null;
  return lien ? { genre: "lien", lien } : { genre: null, raison: "numero" };
}

// Le lien wa.me d'un texte modifié dans le point du soir (relecture de la PR 317), ou null : jamais pour le texte refusé par le serveur tant
// qu'il n'a pas changé, ni pour un texte où reste un nom de partenaire (le lien ne passe par aucun contrôle du serveur).
export function lienDuTexte({ texte = "", telephone = "", refuse = null, noms = [] } = {}) {
  const t = String(texte || "").trim();
  if (!t || (refuse !== null && t === refuse)) return null;
  if (resteBloque(t, { noms }).length) return null;
  const m = moyenEnvoi({ conversation: null, fenetre: null, telephone, texte: t });
  return m && m.genre === "lien" ? m.lien : null;
}

// La fenêtre de 24 h d'après le dernier message du client (une seule ligne lue : whatsappDernierEntrant). null s'il n'a jamais écrit.
export function fenetreDepuis(dernierEntrant, maintenant = Date.now()) {
  const t = Date.parse(dernierEntrant || "");
  return Number.isFinite(t) ? { ouverte: t + FENETRE_MS > maintenant } : { ouverte: false };
}

// La trace sur la réservation (details.pickup_annonce), partagée avec le bouton WhatsApp de la section « Demain » de l'accueil :
//   - « direct » : parti par la conversation ; « lien » : WhatsApp ouvert avec le texte ;
//   - « incertain » : résultat inconnu (délai dépassé) ou trace pas écrite après un envoi ; le bouton reste bloqué.
// Elle n'efface rien d'autre.
const PARS = ["direct", "lien", "incertain"];
export const detailsAvecAnnonce = (details, { le, par, pour }) => ({ ...(details || {}), pickup_annonce: { le, par: PARS.includes(par) ? par : "lien", ...(pour ? { pour } : {}) } });
// La trace vaut pour la date annoncée (`pour`) : un service déplacé se rappelle à nouveau. Trace d'avant, sans `pour` : partie plus de deux
// jours avant le service, elle annonçait une autre date.
export const annonceDe = (r) => {
  const a = r && r.details && r.details.pickup_annonce;
  if (!a || typeof a.le !== "string") return null;
  const jour = r.date_service;
  if (!jour) return a;
  if (a.pour) return a.pour === jour ? a : null;
  return Date.parse(jour) - Date.parse(a.le.slice(0, 10)) > 2 * 86400000 ? null : a;
};
// Ce que l'écran fait de la trace : `bloque` (incertain : le bouton d'envoi reste éteint, seul « Renvoyer quand même » demande une
// confirmation explicite) et `aConfirmer` (déjà parti ou ouvert : tout nouvel envoi se confirme).
export function etatAnnonce(a) {
  if (!a) return { bloque: false, aConfirmer: false };
  return { bloque: a.par === "incertain", aConfirmer: true };
}

// ---- Vouchers et confirmations à envoyer ----------------------------------------------------------------------------------------------
// `vouchers` : ceux des dossiers (views/voucher.mjs, vouchersDuDossier), chacun { reservation, envoi: { le, modifie } }. Restent ceux des
// `jours` jamais envoyés au client ou modifiés depuis l'envoi, triés par jour puis en vraies heures.
export function envoisAFaire(vouchers = [], jours = []) {
  const voulus = new Set(jours);
  return (vouchers || [])
    .filter((x) => x && x.reservation && voulus.has(x.reservation.date_service) && x.reservation.statut !== "annule" && (!x.envoi || !x.envoi.le || x.envoi.modifie))
    .sort((a, b) => a.reservation.date_service.localeCompare(b.reservation.date_service) || minutesDe(a.reservation.heure_pickup) - minutesDe(b.reservation.heure_pickup));
}

// ---- Clients WhatsApp sans réponse ----------------------------------------------------------------------------------------------------
// Depuis plus de 12 heures, Nani n'a pas répondu au premier message resté sans réponse (attend_depuis, migration 65 ; même règle que la
// liste WhatsApp, attenteClient : un « merci » que le tri a vu sans réponse à faire ne compte pas). Seulement les clients : un contact
// réglé sur « Contact personnel », typé partenaire (posé ou déduit) ou apporteur, ou relié à une fiche partenaire (partenaire_id, même
// sans type) n'y est pas. Dans l'entreprise ouverte, plus les conversations pas encore rangées (à trier). Les plus anciennes d'abord.
export const ATTENTE_SOIR_H = 12;
export function sansReponse({ conversations = [], propositions = [], entiteId = null, maintenant = Date.now(), heures = ATTENTE_SOIR_H } = {}) {
  const seuil = heures * 60;
  const sortie = [];
  for (const c of conversations || []) {
    if (!c || !c.id || contactPersonnel(c) || estContactPartenaire(c)) continue;
    if (c.entite_id && c.entite_id !== entiteId) continue;
    const a = attenteClient(c, propositionCourante(propositions, c.id), maintenant);
    if (!a || a.minutes < seuil) continue;
    sortie.push({ conversation: c, minutes: a.minutes, attente: a.texte, aTrier: !c.entite_id });
  }
  return sortie.sort((x, y) => y.minutes - x.minutes);
}

// Une conversation de partenaire : typée autrement que « client », ou reliée à une fiche partenaire même sans type (revue de la PR 308,
// point 9). Même règle partout : liste des clients sans réponse et noms interdits.
export const estContactPartenaire = (c) => !!c && ((!!c.type_contact && c.type_contact !== "client") || !!c.partenaire_id);

// Les noms qui ne partent jamais vers un client : fiches partenaires (plus de deux lettres, comme nomsABloquer de la fonction agent) et
// conversations de partenaires (comme nomsContactsTypes de whatsapp-envoi). Le lien wa.me ne passe par aucun contrôle du serveur.
// Fonction commune avec « Proposer une excursion » (noms-interdits-calc.mjs) ; ici sans noms courts ni fiche du client.
export const nomsInterdits = ({ partenaires = [], conversations = [] } = {}) => nomsCommuns({ partenaires, conversations, contactInterdit: estContactPartenaire });

// ======================================================================================================================================
// V12 (02.12.2026) : le Point du soir en un contrôle et un envoi. Tout ce qui suit est pur (testé par tests/gestion-point-soir-v12.test.js) ;
// l'écran est views/point-soir.mjs. Une ligne par client du lendemain, avec ses envois (rappel, voucher) et leur état ; ce qui est sûr est
// coché, ce qui a un doute ne l'est pas ; un écran de relecture montre tout avant l'unique bouton d'envoi.
// ======================================================================================================================================
import { grillesDe, zoneProposee, zoneDeCle, departDuTrajet, heureDeLaGrille } from "./pickup-calc.mjs";

// Un identifiant déterministe en forme d'UUID, tiré d'un texte : le même envoi (même réservation, même genre, même texte) a toujours la même
// clé, sur ce téléphone comme sur celui de la collègue. Le serveur refuse le second (deja_recu, deja_traitee) : jamais de double envoi.
export function cleDEnvoi(...parties) {
  const texte = parties.map((p) => String(p ?? "")).join("|");
  const graines = [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca6b];
  const mots = graines.map((g, k) => {
    let x = g >>> 0;
    for (let i = 0; i < texte.length; i++) {
      x ^= texte.charCodeAt(i) + k;
      x = Math.imul(x, 0x01000193) >>> 0;
      x ^= x >>> 13;
    }
    return x >>> 0;
  });
  const hex = mots.map((m) => m.toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// L'état d'un rappel : « impossible » (rien à envoyer : raison), « deja » (parti ou WhatsApp ouvert), « incertain » (peut-être parti), « pret ».
export function etatRappel({ texte = null, annonce = null } = {}) {
  if (annonce) return annonce.par === "incertain" ? "incertain" : "deja";
  return texte ? "pret" : "impossible";
}
// L'état d'un voucher : « envoye », « modifie » (parti puis changé : à renvoyer), « pret ».
export function etatVoucher(x) {
  if (!x) return null;
  const e = x.envoi;
  if (e && e.le) return e.modifie ? "modifie" : "envoye";
  return "pret";
}

// Les adultes écrits sur les lignes du document du dossier pour ce service, d'après leur quantité (une ligne d'enfant, une option ou un texte
// n'en comptent pas). null quand le service n'a aucune ligne à compter : rien à comparer, pas d'alerte.
export function adultesDesLignes(reservation, lignes = []) {
  const ids = new Set([reservation.ligne_id, ...(((reservation.details || {}).lignes_ids) || [])].filter(Boolean));
  const siennes = (lignes || []).filter((l) => l && ids.has(l.id) && l.kind !== "texte" && l.kind !== "remise" && !l.option_de);
  // Prudence : seule une ligne unique et claire se compare. Plusieurs lignes (base de 1 à 2 personnes et suppléments, adulte et enfant), c'est à
  // la création du dossier de les ranger (reservationsDepuisDocument) : ici, aucune alerte plutôt qu'une fausse.
  if (siennes.length !== 1 || ["sup"].includes(siennes[0].par)) return null;
  // Les participants gardés sur la ligne (prix par groupe ou par véhicule) l'emportent ; sinon seules les unités de personnes comptent des adultes :
  // un bateau privé « 1 à 6 personnes » facturé une fois n'a pas « 1 adulte ».
  const participants = participantsDuService(siennes);
  if (participants) return participants.adultes > 0 ? participants.adultes : null;
  let n = 0;
  // Seule une unité écrite « par personne / par adulte » compte : une ligne sans unité reconnue (ligne libre, ancien document, course de taxi) ne dit
  // rien du nombre d'adultes, et mieux vaut aucune alerte qu'une fausse.
  const parPersonne = (l) => ["pp", "ad", "sup"].includes(l.par) || /par (personne|adulte)|per (person|adult|extra person)/i.test(l.intro || "");
  for (const l of siennes) if (compteDe(l) === "personnes" && parPersonne(l) && !estLigneEnfant(l)) n += l.qte !== null && l.qte !== undefined && l.qte !== "" ? Number(l.qte) || 0 : 1;
  return n > 0 ? n : null;
}
// Q-04 : les adultes de la réservation et ceux du dossier divergent. Rend { service, dossier } ou null.
export function divergenceAdultes(reservation, lignes = []) {
  const dossier = adultesDesLignes(reservation, lignes);
  if (dossier === null) return null;
  const service = Number((reservation.personnes || {}).adultes) || 0;
  return service === dossier ? null : { service, dossier };
}

// Q-05 : une heure proposée pour un service sans heure, seulement quand la grille du partenaire la donne (zone de l'hôtel, départ du trajet).
// Aucune heure n'est inventée : sans zone, sans départ lisible ou case vide, rien. Rend { heure, zone, depart } ou null.
export function heureProposee({ partenaire = null, trajet = null, hotel = "", reservations = [], zoneConnue = "" } = {}) {
  if (!trajet) return null;
  const grilles = grillesDe(partenaire);
  const z = zoneProposee(hotel, grilles, reservations, zoneConnue);
  if (!z) return null;
  const trouvee = zoneDeCle(grilles, z.cle);
  if (!trouvee) return null;
  const depart = departDuTrajet(trouvee.grille, { heure: trajet.depart || "", vers: trajet.vers || "" });
  const heure = depart ? heureDeLaGrille(grilles, z.cle, depart) : "";
  return heure ? { heure, zone: trouvee.zone.nom, depart } : null;
}

// Les services des `jours` sans heure lisible (Q-05) : hors annulés, hors dossiers annulés, hors frais de parc.
export function servicesSansHeure(reservations = [], jours = [], { ecartes = new Set(), prestationDe = null } = {}) {
  const estFrais = fraisAvec(prestationDe);
  const voulus = new Set(jours);
  return (reservations || [])
    .filter((r) => r && voulus.has(r.date_service) && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !estFrais(r) && !heureNormalisee(r.heure_pickup))
    .sort((a, b) => a.date_service.localeCompare(b.date_service) || String(a.libelle || "").localeCompare(String(b.libelle || "")));
}

// Les lignes de l'écran : une par client (par dossier), ses services triés en vraies heures, chacun avec son rappel et son voucher.
// `entrees` : [{ reservation, dossier_id, client_id, nom, telephone, rappel: { texte, raison }, annonce, voucher, conversation, fenetreOuverte,
//   ecrit, controles, adultes }] (l'écran fournit tout ; rien n'est lu ici). Rend les lignes avec, pour chaque envoi :
//   { genre: "rappel" | "voucher", etat, coche, doute, moyen, numero, texte }.
// `jours` : les jours du point (demain) ; un service d'un autre jour n'est pas coché d'office.
// Règle : coché quand l'envoi est prêt et sans doute ; rien n'est coché quand le client a un doute (numéro, adultes, trace incertaine…).
export function lignesClients(entrees = [], { jours = null } = {}) {
  const parClient = new Map();
  for (const e of entrees) {
    // Un client avec deux dossiers reste une seule ligne (R449-13) : le numéro partagé ne compte qu'entre clients différents.
    const cle = e.client_id || e.dossier_id || e.reservation.id;
    if (!parClient.has(cle)) parClient.set(cle, []);
    parClient.get(cle).push(e);
  }
  const lignes = [];
  for (const [cle, es] of parClient) {
    const premier = es[0];
    const conversation = es.map((e) => e.conversation).find(Boolean) || null;
    const fiche = premier.telephone || "";
    const numero = conversation && conversation.telephone ? conversation.telephone : numeroClient(fiche);
    const autre = !!conversation && !!conversation.telephone && !!String(fiche).trim() && (!numeroClient(fiche) || numeroClient(fiche) !== conversation.telephone);
    const services = es
      .map((e) => {
        const r = e.reservation;
        const rv = e.renvois || {};
        const rappelEtat = e.rappel ? etatRappel({ texte: e.rappel.texte, annonce: rv.rappel ? null : e.annonce }) : null;
        const vEtat = rv.voucher && e.voucher ? "pret" : e.voucher && e.voucherIncertain && !(e.voucher.envoi && e.voucher.envoi.le && !e.voucher.envoi.modifie) ? "incertain" : etatVoucher(e.voucher);
        const direct = !!(e.conversation && e.ecrit && e.fenetreOuverte);
        const divergence = e.adultes || null;
        return {
          reservation: r,
          rappel: rappelEtat ? { genre: "rappel", etat: rappelEtat, texte: e.rappel.texte, raison: e.rappel.raison || null, manque: e.rappel.manque || [], annonce: e.annonce || null, moyen: direct ? "direct" : "lien", renvoi: (e.renvois || {}).rappel || "" } : null,
          voucher: vEtat ? { genre: "voucher", booking: !!e.booking, etat: vEtat, x: e.voucher, controles: e.controles || [], moyen: direct ? "direct" : "partage", envoi: e.voucher.envoi || null, renvoi: (e.renvois || {}).voucher || "" } : null,
          divergence,
        };
      })
      .sort((a, b) => a.reservation.date_service.localeCompare(b.reservation.date_service) || minutesDe(a.reservation.heure_pickup) - minutesDe(b.reservation.heure_pickup));
    const demain = !jours || services.some((sv) => jours.includes(sv.reservation.date_service));
    lignes.push({ cle, demain, dossier_id: premier.dossier_id || null, client_id: premier.client_id || null, nom: premier.nom || "", telephone: fiche, numero, conversation, autreNumero: autre, services });
  }
  // Un même numéro pour deux clients : doute pour les deux.
  const vus = new Map();
  for (const l of lignes) if (l.numero) vus.set(l.numero, (vus.get(l.numero) || 0) + 1);
  for (const l of lignes) l.numeroPartage = !!l.numero && vus.get(l.numero) > 1;
  for (const l of lignes) {
    // `numeroConfirme` : posé par l'écran après « Oui, et mettre la fiche à jour » ; la fiche porte alors le même numéro, autreNumero tombe de lui-même.
    const dutClient = { sans_numero: !l.numero, numero_autre: l.autreNumero, numero_partage: l.numeroPartage };
    l.doutes = Object.keys(dutClient).filter((k) => dutClient[k]);
    for (const s of l.services) {
      for (const env of [s.rappel, s.voucher]) {
        if (!env) continue;
        const doutes = [...l.doutes];
        if (env.etat === "incertain" && !env.renvoi) doutes.push("incertain");
        // Un service d'après-demain (voucher envoyé en avance) se voit mais ne se coche pas tout seul : le point du soir règle demain.
        if (jours && !jours.includes(s.reservation.date_service)) doutes.push("plus_tard");
        if (env.genre === "voucher") {
          if (s.divergence) doutes.push("adultes");
          if (env.controles.some((c) => c !== "lieu_adresse_client")) doutes.push("controle");
          // D20 : sans lieu de pickup (rien à imprimer), le voucher ne part pas, il ne se coche même pas à la main.
          if (env.controles.includes("sans_lieu")) doutes.push("lieu");
        }
        env.doutes = doutes;
        // Un renvoi demandé exprès (« Renvoyer ») remet l'envoi à faire, avec une clé neuve.
        const aFaire = env.etat === "pret" || env.etat === "modifie" || !!env.renvoi;
        env.coche = aFaire && doutes.length === 0;
        // Une alerte d'adultes ou un contrôle bloquent le voucher : pas d'envoi tant qu'ils ne sont pas réglés. Le reste se coche à la main.
        env.bloque = (env.genre === "voucher" && (doutes.includes("adultes") || doutes.includes("lieu"))) || doutes.includes("sans_numero") || doutes.includes("numero_autre");
        env.cle = cleDEnvoi(s.reservation.id, env.genre, env.genre === "rappel" ? env.texte : (env.envoi && env.envoi.le) || "", env.renvoi || "");
      }
    }
  }
  return lignes.sort((a, b) => Number(b.demain) - Number(a.demain) || a.services[0].reservation.date_service.localeCompare(b.services[0].reservation.date_service) || minutesDe(a.services[0].reservation.heure_pickup) - minutesDe(b.services[0].reservation.heure_pickup) || a.nom.localeCompare(b.nom));
}

// Les envois cochés, dans l'ordre : pour chaque client, ses rappels puis ses vouchers. `coches` : l'ensemble des clés cochées.
export function envoisCoches(lignes = [], coches = new Set()) {
  const sortie = [];
  for (const l of lignes) for (const s of l.services) for (const env of [s.rappel, s.voucher]) if (env && coches.has(env.cle) && !env.bloque) sortie.push({ ligne: l, service: s, envoi: env });
  return sortie;
}

// Ce que l'écran de relecture compte : envois, clients, et combien partent depuis Gestion (WhatsApp intégré) ou passent par la file guidée.
export function resumeRelecture(choisis = []) {
  const clients = new Set(choisis.map((x) => x.ligne.cle));
  const direct = choisis.filter((x) => x.envoi.moyen === "direct").length;
  return { envois: choisis.length, clients: clients.size, direct, guides: choisis.length - direct };
}

// La file guidée : un pas par client ; chaque pas regroupe ses rappels (un lien WhatsApp par texte) et ses vouchers (un partage d'images).
export function fileGuidee(choisis = []) {
  const parClient = new Map();
  for (const x of choisis) {
    if (!parClient.has(x.ligne.cle)) parClient.set(x.ligne.cle, { ligne: x.ligne, rappels: [], vouchers: [] });
    parClient.get(x.ligne.cle)[x.envoi.genre === "rappel" ? "rappels" : "vouchers"].push(x);
  }
  return [...parClient.values()];
}

// Avant l'envoi : ce qui a changé depuis la relecture. `courant(reservation_id)` rend la réservation actuelle ou null ; `annules` : dossiers annulés ;
// `traceDe(reservation_id)` la trace de rappel actuelle. Rend { ok } ou { ok: false, raison } : « annule », « deja_parti ».
export function aEcarter(x, { courant, annules = new Set(), traceDe = () => null, envoiDe = () => null } = {}) {
  const r = courant(x.service.reservation.id);
  if (!r || r.statut === "annule" || annules.has(r.dossier_id)) return { ok: false, raison: "annule" };
  if (x.envoi.genre === "rappel" && traceDe(r.id) && !x.envoi.renvoi) return { ok: false, raison: "deja_parti" };
  // Un voucher au résultat inconnu (trace voucher_incertain sur la réservation, posée par un autre téléphone depuis la relecture) : écarté, sauf « Renvoyer ».
  if (x.envoi.genre === "voucher" && !x.envoi.renvoi && r.details && r.details.voucher_incertain) return { ok: false, raison: "incertain" };
  // Un voucher parti depuis la relecture (autre téléphone) et non modifié depuis : jamais renvoyé sans « Renvoyer ».
  if (x.envoi.genre === "voucher" && !x.envoi.renvoi) {
    const e = envoiDe(r.id);
    if (e && e.le && !e.modifie) return { ok: false, raison: "deja_parti" };
  }
  return { ok: true };
}

// ---- Fin de journée (Q-10, R449-10 tranché par l'orchestration le 02.12.2026) ---------------------------------------------------------------
// « Argent attendu » : ce que l'agence doit encaisser elle-même pour les services du jour (le solde des dossiers dont un service a lieu aujourd'hui,
// avant les encaissements du jour). « Argent noté » : les paiements datés d'aujourd'hui sur ces dossiers. « Écarts » : attendu moins noté. Le payé
// sur place va au prestataire : il n'y entre pas. « Commissions à recevoir » : pour les services payés sur place du jour, le prix de vente moins le
// commission prévue de la réservation (reservations_nets.commission_prevue, comme l'écran des commissions), seulement quand elle est connue. Chaque chiffre est la somme de sa liste, par devise.
// `resumeDe(dossier_id)` : { reste, devise } ; `paiementsDe(dossier_id)` : [{ date, montant }] ; `commissionDe(reservation)` : la commission prévue, nombre ou null.
export function finDeJournee({ reservations = [], ajd = "", ecartes = new Set(), prestationDe = null, resumeDe = () => null, paiementsDe = () => [], commissionDe = () => null, deviseDe = () => "" } = {}) {
  const estFrais = fraisAvec(prestationDe);
  const faits = (reservations || []).filter((r) => r && r.date_service === ajd && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !estFrais(r));
  const centimes = (n) => Math.round((Number(n) || 0) * 100);
  const lignes = [];
  for (const id of [...new Set(faits.filter((r) => !r.paye_sur_place).map((r) => r.dossier_id))]) {
    const res = resumeDe(id);
    if (!res) continue;
    const note = (paiementsDe(id) || []).filter((p) => p.date === ajd).reduce((t, p) => t + centimes(p.montant), 0);
    const attendu = Math.max(0, centimes(res.reste)) + note;
    if (!attendu && !note) continue;
    lignes.push({ dossier_id: id, devise: res.devise || "", attendu, note, ecart: attendu - note });
  }
  const commissions = faits
    .filter((r) => r.paye_sur_place)
    .map((r) => {
      const c = commissionDe(r);
      return { reservation: r, devise: deviseDe(r) || "", montant: c !== null && c !== undefined && Number.isFinite(Number(c)) ? centimes(c) : null };
    })
    // Une commission notée à 0 n'est pas à recevoir ; une commission inconnue, si.
    .filter((x) => x.montant !== 0);
  const total = (liste, cle) => {
    const m = new Map();
    for (const l of liste) if (l[cle] !== null) m.set(l.devise, (m.get(l.devise) || 0) + l[cle]);
    return [...m].map(([devise, c]) => ({ devise, montant: c / 100 }));
  };
  return { faits, lignes, attendu: total(lignes, "attendu"), note: total(lignes, "note"), ecarts: total(lignes, "ecart"), avecEcart: lignes.filter((l) => l.ecart !== 0), commissions, commissionsTotal: total(commissions, "montant") };
}
