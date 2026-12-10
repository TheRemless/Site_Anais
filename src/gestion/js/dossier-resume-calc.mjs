// Calculs du résumé en tête de la fiche dossier. Aucun accès au navigateur : chaque chiffre vient des fonctions existantes
// (resumeDossier pour le total, le reçu, le reste et le sur place ; commissionsARecevoir pour les commissions), rien n'est deviné.
import { commissionNulle } from "./calc.mjs";
import { commissionsARecevoir, dateFinService } from "./operations-calc.mjs";

const arr = (n) => Math.round(n * 100) / 100;
const actives = (reservations) => (reservations || []).filter((r) => r.statut !== "annule");

// Nombre de services du dossier (hors annulés).
export function etatsServices(reservations) {
  return { total: actives(reservations).length };
}

// Nombre de personnes d'un service : adultes, enfants et bébés. Un dossier dont les services n'ont pas tous le même groupe donne une fourchette.
// Dates du dossier pour le résumé (audit mobile n° 2, 26.11.2026) : celles du dossier quand il en a, sinon la plage des services datés
// non annulés. Un dossier Secret n'a souvent pas de date propre : il affichait « Dates à fixer » alors que ses services étaient datés.
export function datesResume(dossier, reservations) {
  if (dossier && dossier.date_depart) return { debut: dossier.date_depart, fin: dossier.date_retour || dossier.date_depart };
  const jours = actives(reservations).map((r) => r.date_service).filter(Boolean).sort();
  return jours.length ? { debut: jours[0], fin: jours[jours.length - 1] } : null;
}

export function personnesDossier(reservations) {
  const effectifs = actives(reservations)
    .map((r) => ["adultes", "enfants", "bebes"].reduce((s, k) => s + (Number(r.personnes && r.personnes[k]) || 0), 0))
    .filter((n) => n > 0);
  return effectifs.length ? { min: Math.min(...effectifs), max: Math.max(...effectifs) } : null;
}

// Commission d'un dossier : prévue, reçue et à recevoir, sur ses services payés sur place. `null` quand aucun service n'est payé sur place.
// `netDe(r)` renvoie la ligne privée de la réservation (droit « nets »). Les commissions réglées gardent leur écart, jamais un reste.
export function commissionDossier(reservations, netDe) {
  const groupes = commissionsARecevoir(actives(reservations), netDe);
  if (!groupes.length) return null;
  const somme = (cle) => arr(groupes.reduce((s, g) => s + g[cle], 0));
  return {
    services: groupes.reduce((s, g) => s + g.nb, 0),
    prevue: somme("commission_prevue"),
    recue: somme("commission_recue"),
    reste: somme("reste"),
    ecart: somme("ecart"),
    sansCommission: groupes.reduce((s, g) => s + g.sansCommission, 0),
    aRecevoir: groupes.reduce((s, g) => s + g.nbARecevoir, 0),
    // Le motif d'un écart noté à l'encaissement (migration 57) : rabais au client, vendu plus cher, autre, avec la note. Une fois par motif et note.
    motifs: [...new Map(actives(reservations).map((r) => netDe(r) || {}).filter((n) => n.commission_recue_le && n.commission_ecart_motif).map((n) => [`${n.commission_ecart_motif}|${n.commission_ecart_note || ""}`, { motif: n.commission_ecart_motif, note: n.commission_ecart_note || "" }])).values()],
  };
}

// Un voucher est parti quand il a été envoyé au client (même règle que etatEnvoisVouchers) : l'envoi au prestataire n'est plus suivi.
// Un voucher modifié depuis son envoi (`x.envoi.modifie`, voir vouchersDuDossier) est à renvoyer : c'est de nouveau l'étape suivante.
const envoye = (r, cle) => !!(r.details && r.details.envois && r.details.envois[cle]);
const voucherAEnvoyer = (x) => !envoye(x.reservation, "client") || !!(x.envoi && x.envoi.modifie);

// Devis et facture d'un dossier, pour la liste, qui n'a pas ses documents (ils se chargent à l'ouverture du dossier). Sans eux : ce que la base
// tient (dossiers.devis_envoye_le et a_facture ; dossiers_resume.devis_a_envoyer et facture_a_envoyer, migration 281). Dossier déjà ouvert : les
// documents chargés, plus récents que le résumé lu à l'ouverture. Dans les deux cas, le DERNIER devis et la DERNIÈRE facture, comme la base.
// `r` : le résumé de calc.mjs. Avant la migration 281, les deux colonnes manquent : aucun envoi n'est proposé, mais une facture existante compte.
export function piecesDossier(r) {
  const d = r.dossier;
  if (r.documents.length || r.paiements.length) {
    const rang = (x) => `${x.date_emission || ""} ${x.created_at || ""}`;
    const dernier = (type) => r.documents.filter((x) => x.type === type).sort((a, b) => rang(a).localeCompare(rang(b))).pop() || null;
    const devis = dernier("devis");
    const facture = dernier("facture");
    const aEnvoyer = [devis, facture].find((x) => x && !x.envoye_le);
    return { avecDevis: !!devis, devisEnvoye: !!(devis && devis.envoye_le), facture: !!facture, aEnvoyer: aEnvoyer ? { type: aEnvoyer.type } : null };
  }
  const devisEnvoye = !!d.devis_envoye_le;
  const aEnvoyer = d.devis_a_envoyer ? "devis" : d.facture_a_envoyer ? "facture" : null;
  return { avecDevis: devisEnvoye || !!d.devis_a_envoyer, devisEnvoye, facture: !!d.a_facture, aEnvoyer: aEnvoyer ? { type: aEnvoyer } : null };
}

// La prochaine chose à faire, une seule, dans l'ordre où elle se présente.
//   ZTP : envoyer le document pas encore envoyé, renvoyer la facture modifiée depuis son envoi, noter l'acceptation du devis, créer la facture dès l'acompte reçu, enregistrer un paiement.
//   Secret et Taxi (`excursions`) : envoyer le voucher, puis envoyer la facture et enregistrer un paiement. Le dossier n'entre dans l'outil
//         qu'une fois la place prise chez le prestataire et le client d'accord (Jérémy, 14.11.2026) : plus d'étapes « demander » ni « confirmer ».
// Un dossier « tout sur place » n'a rien à encaisser : jamais d'invitation à enregistrer un paiement. Taxi n'a ni facture ni paiement.
// `aujourdhui` (jour de l'organisation, facultatif) : un service déjà passé n'appelle plus l'envoi de son voucher (maquette D, 07.12.2026) ; il reste « non envoyé » sur sa ligne.
export function actionSuivante({ annule = false, statut, aEnvoyer = null, aRenvoyer = null, avecDevis = false, devisEnvoye = false, accepte = false, facture = false, acompteRecu = false, reservations = [], vouchers = [], reste = 0, excursions = false, taxi = false, droit = {}, aujourdhui = null }) {
  // Un devis classé sans suite n'a plus de prochaine étape : seule la réouverture est proposée.
  if (annule || statut === "sans_suite") return null;
  const paiement = droit.paiements && droit.finances && !taxi && (accepte || facture) && reste > 0 && statut !== "sur_place" && statut !== "solde" ? { cle: "paiement" } : null;
  if (excursions) {
    const aVenir = (r) => !aujourdhui || !r.date_service || dateFinService(r) >= aujourdhui;
    // Le plus proche d'abord (celui d'aujourd'hui avant celui de la semaine prochaine), quel que soit l'ordre de saisie des services.
    const quand = (x) => `${x.reservation.date_service || "9999"} ${x.reservation.heure_pickup || ""}`;
    const voucher = droit.finances ? (vouchers || []).filter((x) => x.reservation.statut !== "annule" && aVenir(x.reservation) && voucherAEnvoyer(x)).sort((a, b) => quand(a).localeCompare(quand(b)))[0] : null;
    if (voucher) return { cle: "voucher", voucher };
    if (droit.docs && aEnvoyer && !taxi) return { cle: "envoyer", type: aEnvoyer.type };
    // Une facture partie puis changée (un service annulé ou retiré, un prix corrigé) : le client a encore l'ancienne. À renvoyer avant d'attendre un paiement.
    if (droit.docs && aRenvoyer && !taxi) return { cle: "renvoyer", type: aRenvoyer.type };
    return paiement;
  }
  if (droit.docs && aEnvoyer) return { cle: "envoyer", type: aEnvoyer.type };
  if (droit.docs && aRenvoyer) return { cle: "renvoyer", type: aRenvoyer.type };
  if (droit.dossiers && avecDevis && devisEnvoye && !accepte) return { cle: "accepter" };
  if (droit.docs && !facture && acompteRecu) return { cle: "facture" };
  return paiement;
}

// La facture à renvoyer : envoyée au client, puis modifiée depuis (même règle que le tag « modifié depuis l'envoi » de Documents). `etat` : etatEnvoi du document.
// Seulement la facture : un devis modifié se renvoie par l'écran du devis, une facture locale suit la facture.
export const factureARenvoyer = (documents, etatEnvoi) => (documents || []).filter((x) => x && x.type === "facture" && x.envoye_le && etatEnvoi(x).modifie).pop() || null;

// Conditions de paiement d'une facture créée depuis le devis. Les variantes des réglages servent aux devis et aux factures ; celle du devis
// parle de « la signature du devis ». Une variante dont le nom dit « facture » est prise à sa place ; sans elle, la facture garde la variante
// du devis (rien n'est inventé) et `manque` le signale. Une variante « perso » écrite à la main pour ce devis est gardée telle quelle.
export function varianteFacture(variantes, actuelle) {
  if (actuelle === "perso") return { variante: "perso", manque: false };
  const sansAccent = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const pourFacture = (variantes || []).find((v) => /\b(facture|invoice)\b/.test(sansAccent(v.nom)));
  return pourFacture ? { variante: pourFacture.id, manque: false } : { variante: actuelle || "", manque: true };
}

// État de la commission d'un dossier de taxi (fiche, carte d'argent). Une seule règle, celle de taxi-calc.mjs (commissionsADemander) : la
// commission d'une course est reçue quand sa réception est datée (`commission_recue_le`), même notée à 0. `nets` : les lignes privées des
// courses payées sur place, non annulées. « recue » seulement quand toutes sont datées et qu'aucune n'attend son montant (`sansCommission`).
// null tant que rien n'est prévu (« Montant à saisir » le dit déjà).
export function etatCommissionCourses(nets, { prevue = 0, sansCommission = 0, passe = false } = {}) {
  if (!(prevue > 0)) return null;
  // Un service à 0 n'attend aucune réception : il ne retient pas le dossier à « Reçue en partie ».
  const attendus = (nets || []).filter((n) => !commissionNulle(n) || n.commission_recue_le);
  const datees = attendus.filter((n) => n && n.commission_recue_le).length;
  if (datees && datees === attendus.length && !(sansCommission > 0)) return "recue";
  if (datees) return "partie";
  return passe ? "a_recevoir" : "apres";
}
