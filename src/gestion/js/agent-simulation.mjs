// Simulation d'une carte de l'Assistant : ce que l'écran créerait si la personne la validait (type de voucher, partenaire, règlement, sens,
// libellé, lieux, prix). Pur : ni DOM, ni lecture, ni écriture. AUCUNE règle n'est écrite ici : chaque étape appelle la fonction que l'écran
// appelle (agent-calc.mjs, assistant-calc.mjs, creation-voucher-calc.mjs, operations-calc.mjs), dans le même ordre que la fiche de création
// (views/agent-valider.mjs, views/demande.mjs, views/creation-excursions.mjs, views/reservations.mjs). La fonction « agent » reçoit ce
// fichier regroupé (scripts/regrouper-simulation.mjs → supabase/functions/agent/simulation-ecran.js). Aucun net n'est lu : les lignes sont
// construites sans eux.
//
// tests/gestion-agent-simulation.test.js compare, sur la démo, ce que la simulation annonce à la réservation que l'écran écrit vraiment.
//
// Ce que la simulation ne sait pas, et que la fiche peut changer : la zone de pickup proposée d'après l'hôtel (heure de la grille), la fiche
// d'un client déjà connu (son hôtel), la demande du site liée à un message de page, ce que la personne corrige sur la carte.
import { propositionDepuisCarte, reservationDepuisCarte, chauffeurCarte, payeSurPlaceCarte, lieuxExiges } from "./agent-calc.mjs";
import { propositionVersDemande, carteAvecLaPage, offresRecalculees, lignesAuPrixCarte } from "./assistant-calc.mjs";
import { offresDuService, siegesDemande } from "./demande-calc.mjs";
import { servicesCreation, serviceDeLecture, saisieInitiale, reservationDuService, champsReservation, champsCreation, boutsDuTrajet, avecChauffeurLignes, lignesDeLOffre, ligneHorsCatalogue, lignesDocument, lieuxAVerifierFiche, siegesIncomplets } from "./creation-voucher-calc.mjs";
import { reservationsDepuisDocument, typeVoucher, modeParDefaut, lieuParDefaut, pickupDepuisLibelle, dropOffDepuisLibelle, SANS_VOUCHER } from "./operations-calc.mjs";
import { completerReglages } from "./defauts.mjs";
import { langueDocuments } from "./documents-reglages-calc.mjs";
import { estTaxi, lignesSurPlace } from "./taxi-calc.mjs";
import { partenaireDeTaxi, chauffeurRegle } from "./voucher-rapide-calc.mjs";
import { estRetourDepartDetails } from "./trajet-calc.mjs";

// Les lignes d'une entreprise ; une ligne sans entreprise (jeux d'essai) vaut partout.
const de = (liste, entiteId) => (liste || []).filter((x) => !entiteId || !x.entite_id || x.entite_id === entiteId);

// Ce que l'écran voit dans une entreprise : son catalogue, ses partenaires, ses réglages (comme etat.db après changerEntite).
function bureau(entiteId, { catalogue = {}, reglagesDe = () => null }) {
  const reglages = completerReglages(reglagesDe(entiteId) || {});
  const prestations = de(catalogue.prestations, entiteId);
  const trajets = de(catalogue.trajets, entiteId);
  const partenaires = de(catalogue.partenaires, entiteId);
  const taxi = estTaxi(reglages);
  const partenaireDe = (id) => (id && partenaires.find((p) => p.id === id)) || null;
  return {
    entiteId,
    reglages,
    prestations,
    trajets,
    partenaires,
    courses: taxi,
    // Les champs de voucher (sièges, bagages) : Secret et Taxi, comme modeExcursions (etat.mjs).
    avecVoucher: taxi || reglages.fonctionnement === "excursions", // code-en-dur: mode de fonctionnement des réglages, pas un slug
    langue: langueDocuments(reglages) === "en" ? "en" : "",
    devise: reglages.devise || undefined,
    partenaireDe,
    nomPartenaire: (id) => (partenaireDe(id) || {}).nom || "",
    chauffeur: taxi ? partenaireDeTaxi(partenaires, chauffeurRegle(reglages)) : null,
  };
}

// Le sens que le voucher dira : un retour au point de départ, une activité (aller et retour), une location, sinon un aller simple.
function sensDe(r, type) {
  if (estRetourDepartDetails(r.details || {})) return "aller_retour";
  if (type === "bateau" || type === "activite") return "activite";
  if (type === "location") return "location";
  return type ? "aller_simple" : "";
}

// La ligne de résultat d'une réservation telle que l'écran l'écrira.
function resultat(b, r, { index, texte = "", montant, originePrix = "", horsCatalogue = false, bloque = null }) {
  const prestation = r.prestation_id ? b.prestations.find((p) => p.id === r.prestation_id) || null : null;
  const trajet = r.trajet_id ? b.trajets.find((t) => t.id === r.trajet_id) || null : null;
  const partenaire = b.partenaireDe(r.partenaire_id);
  const lu = typeVoucher(r, prestation, partenaire, trajet);
  const type = lu === SANS_VOUCHER ? null : lu;
  const details = r.details || {};
  return {
    index,
    texte,
    entite_id: b.entiteId || null,
    // Ce que l'entreprise imprime : un voucher par modèle (Secret), une Booking confirmation pour tout (Taxi), rien (agence).
    papier: b.courses ? "confirmation" : b.avecVoucher ? "voucher" : "aucun",
    date: r.date_service || "",
    heure_pickup: r.heure_pickup || "",
    voucher: type,
    sens: sensDe(r, type),
    libelle: r.libelle || "",
    lieu_pickup: r.lieu_pickup || (type === "transfert" || type === "billet" ? pickupDepuisLibelle(r, prestation, trajet) : ""),
    depose: details.drop_off || (type === "transfert" || type === "billet" ? dropOffDepuisLibelle(r, prestation, trajet) : ""),
    adultes: (r.personnes || {}).adultes || 0,
    enfants: (r.personnes || {}).enfants || 0,
    montant: montant === undefined ? (r.montant_vente ?? null) : montant,
    origine_prix: originePrix,
    reglement: r.paye_sur_place ? "sur_place" : "chez_nous",
    partenaire_id: r.partenaire_id || null,
    mode_fiche: partenaire ? (modeParDefaut(partenaire) === "sur_place" ? "sur_place" : "chez_nous") : "",
    prestation_id: r.prestation_id || null,
    trajet_id: r.trajet_id || null,
    famille: prestation ? prestation.famille || "" : trajet ? "trajet" : "",
    hors_catalogue: horsCatalogue,
    bloque,
  };
}

// Ce qui arrêterait la création dans la fiche (views/demande.mjs, preparer) : les sièges à choisir, chez Taxi un pickup ou une dépose absents.
function manqueDe(b, sv, offre, entree, d) {
  const sieges = siegesIncomplets([entree]);
  if (sieges) return "sieges_a_choisir";
  if (!b.courses) return null;
  const ligne = sv.lignesCustom ? sv.lignesCustom.find((l) => l.prestation_id) : null;
  const o = sv.transfertLibre ? null : ligne ? { genre: "prestation", id: ligne.prestation_id } : offre ? { genre: offre.genre, id: offre.id } : null;
  const { prestations, courses: taxi } = b;
  const exiges = sv.retourDepart ? { pickup: true, dropoff: false } : lieuxExiges({ offre: o }, { prestations, taxi });
  const hotel = !exiges.dropoff ? lieuParDefaut([], { adresse: d.hotel || "" }, b.entiteId) : "";
  return lieuxAVerifierFiche({ ...entree, lieu: entree.lieu || hotel }, exiges)[0] || null;
}

// Les services d'une carte « dossier » d'UNE entreprise, jusqu'aux réservations : la fiche de création, sans la fiche.
function dossierDansUneEntreprise(b, donnees, indexDe, { aujourdhui = "" } = {}) {
  const { prestations, trajets, partenaires, nomPartenaire, courses: taxi, avecVoucher } = b;
  const contexte = { prestations, trajets, partenaires, nomPartenaire, taxi };
  const prep = carteAvecLaPage({ texte: "", ...propositionVersDemande(propositionDepuisCarte(donnees), contexte) }, donnees.message_page, contexte, { demandes: [], aujourdhui, entiteId: b.entiteId, taxi });
  const d = prep.d;
  const parService = [];
  const lignes = [];
  const lus = [];
  prep.services.forEach((t, i) => {
    const index = indexDe[i] ?? i;
    const source = (donnees.services || [])[i] || {};
    const sv = { coche: true, phrase: "", date: "", heure: "", adultes: d.adultes, enfants: d.enfants, offreId: null, lignesCustom: null, ...serviceDeLecture(t.depuisPage ? t : { ...t, offresIA: t.offres }) };
    sv.saisie = saisieInitiale(sv, { d, excursions: avecVoucher, sd: siegesDemande(d) }); // code-en-dur: nom d'un paramètre de saisieInitiale, pas un slug
    let offre = null;
    let montant = null;
    let prises = [];
    if (sv.transfertLibre) {
      const prix = sv.prixLibre === null || sv.prixLibre === undefined ? null : Number(sv.prixLibre);
      const vers = (((sv.saisie.details || {}).drop_off || sv.transfertLibre.vers || "") + "").trim();
      const ligne = ligneHorsCatalogue(sv, { de: (sv.saisie.lieu || sv.transfertLibre.de || "").trim(), vers, prix: prix ?? 0, chauffeur: b.chauffeur, partenaireDe: b.partenaireDe });
      sv.lignesCustom = [ligne];
      montant = prix;
      prises = avecChauffeurLignes([{ ...ligne, titre: ligne.libelle, ...(sv.date ? { date_service: sv.date } : {}) }], b.chauffeur);
    } else if (!sv.retourDepart) {
      const offres = sv.offresIA ? offresRecalculees(sv.offresIA, sv, contexte) : offresDuService(d, prep.texte || "", sv, contexte);
      offre = offres[0] || null;
      if (offre) {
        montant = offre.total ?? null;
        prises = lignesAuPrixCarte(lignesDeLOffre(offre, { date: sv.date, adultes: sv.adultes, enfants: sv.enfants }, { langue: b.langue, devise: b.devise, partenaireDe: b.partenaireDe, chauffeur: b.chauffeur }), offre.prixCarte);
      }
    }
    if (!prises.length) {
      lus.push({ index, texte: sv.phrase || source.texte || "", bloque: "offre_introuvable" });
      return;
    }
    const service = servicesCreation(prises, { prestations: b.prestations, partenaires: b.partenaires, trajets: b.trajets })[0] || null;
    sv.siegesVisibles = !!service && avecVoucher && champsCreation(service, { taxi }).includes("sieges");
    if (service && taxi) boutsDuTrajet(sv.saisie, service, { lieu: !(d.type === "transfer" && d.pickup) });
    lignes.push(...prises);
    const entree = { ligneIds: prises.map((l) => l.id), ...reservationDuService(sv, offre, { d, client: null, taxi, entiteId: b.entiteId }) };
    parService.push(entree);
    lus.push({ index, texte: source.texte || sv.phrase || "", montant, originePrix: source.origine_prix || "", horsCatalogue: !source.offre, ids: prises.map((l) => l.id), bloque: montant === null ? "prix_a_fixer" : manqueDe(b, sv, offre, entree, d) });
  });
  const payees = taxi ? lignesSurPlace(lignes) : lignes;
  const titrees = payees.map((l) => (l.titre || l.kind === "texte" ? l : { ...l, titre: l.libelle }));
  const contenu = { lignes: lignesDocument(titrees, b.langue) };
  let n = 0;
  const prestationDe = (id) => b.prestations.find((p) => p.id === id) || null;
  const reservations = reservationsDepuisDocument({ dossier_id: "simulation", contenu }, { uid: () => `sim-${++n}`, prestationDe }).map(({ reservation: r }) => {
    const lies = new Set([r.ligne_id, ...((r.details && r.details.lignes_ids) || [])]);
    const complete = { ...r, lieu_pickup: r.lieu_pickup || lieuParDefaut([], { adresse: d.hotel || "" }, b.entiteId) };
    const propre = parService.find((sv) => sv.ligneIds.some((id) => lies.has(id)));
    const champs = propre ? champsReservation(complete, propre) : {};
    return { ...complete, ...champs, lies };
  });
  return lus.flatMap((s) => {
    if (!s.ids) return [{ index: s.index, texte: s.texte, entite_id: b.entiteId || null, voucher: null, sens: "", bloque: s.bloque }];
    const siennes = reservations.filter((r) => s.ids.some((id) => r.lies.has(id)));
    return siennes.map(({ lies, ...r }) => resultat(b, r, { index: s.index, texte: s.texte, montant: siennes.length === 1 ? s.montant : undefined, originePrix: s.originePrix, horsCatalogue: s.horsCatalogue, bloque: s.bloque }));
  });
}

// `carte` : { genre: "dossier" | "reservation", donnees } telle que la fonction la propose. `catalogue` : { prestations, trajets, partenaires }
// (toutes entreprises confondues en espace unifié, chaque ligne avec entite_id) ; `reglagesDe(id)` : les réglages bruts d'une entreprise ;
// `entiteId` : l'entreprise active. Rend { services: [...] } ; null pour un autre genre de carte.
export function simulerCarte(carte, { catalogue = {}, reglagesDe = () => null, entiteId = null, aujourdhui = "" } = {}) {
  const donnees = (carte && carte.donnees) || {};
  if (carte && carte.genre === "dossier" && Array.isArray(donnees.services)) {
    // Une carte de l'espace unifié donne un dossier par entreprise (views/agent-valider.mjs, validerUnifie).
    const groupes = new Map();
    donnees.services.forEach((s, i) => {
      const id = s.entite_id || entiteId;
      if (!groupes.has(id)) groupes.set(id, { services: [], index: [] });
      groupes.get(id).services.push(s);
      groupes.get(id).index.push(i);
    });
    const services = [...groupes].flatMap(([id, g]) => dossierDansUneEntreprise(bureau(id, { catalogue, reglagesDe }), { ...donnees, services: g.services }, g.index, { aujourdhui }));
    return { services: services.sort((a, b) => a.index - b.index) };
  }
  if (carte && carte.genre === "reservation" && donnees.service) {
    const b = bureau(donnees.entite_id || entiteId, { catalogue, reglagesDe });
    const s = donnees.service;
    const { prestations, trajets, courses: taxi } = b;
    const partenaireId = chauffeurCarte(s, { taxi, defaut: b.chauffeur, prestations, trajets });
    const r = reservationDepuisCarte(donnees, { partenaireId, surPlace: payeSurPlaceCarte({ taxi, partenaire: b.partenaireDe(partenaireId), modeDe: modeParDefaut }) });
    return { services: [resultat(b, r, { index: 0, texte: s.texte || "", originePrix: s.origine_prix || "", horsCatalogue: !s.offre, bloque: r.montant_vente === null ? "prix_a_fixer" : null })] };
  }
  return null;
}
