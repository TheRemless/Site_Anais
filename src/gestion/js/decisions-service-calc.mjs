// Les quatre décisions d'un service d'une carte de l'Assistant (lot D, 10.12.2026, cas d'un tour à la journée) : partenaire, mode de règlement, modèle de
// voucher, sens du trajet. Avant, la carte ne les portait pas et l'écran les déduisait en silence à la création.
// UNE SEULE FONCTION (valeursService) calcule ce qui est affiché sur la carte, dans la fiche « Vérifier avant » et ce qui est écrit : rien
// n'est créé qui n'ait été montré. Les décisions explicites (posées par la fonction ou choisies par la personne) passent avant les défauts.
// Logique pure, sans DOM ni magasin, testée dans tests/gestion-cartes-decisions.test.js.
//   ctx : { prestations, trajets, partenaires, courses, chauffeur, sur_mesure } de l'entreprise DU SERVICE (`courses` : entreprise de courses,
//   Taxi ; `sur_mesure` : agence de voyages, sans voucher ni sens de trajet).
import { SANS_VOUCHER, typeVoucherDeduit, modeParDefaut } from "./operations-calc.mjs";
import { decisionsDe, REGLEMENTS, SENS, MODELES_CARTE } from "./decisions-champs.mjs";
import { libelleRetourDepart, estRetourDepartDetails, RETOUR_DEPART } from "./trajet-calc.mjs";
import { cleLieu } from "./itineraire-calc.mjs";
import { tarifAu, saisonsDe } from "./prix-calc.mjs";

export { decisionsDe, REGLEMENTS, SENS, MODELES_CARTE };

export const ligneCatalogue = (s, ctx = {}) => {
  const o = s && s.offre;
  if (!o || !o.id) return null;
  return ((o.genre === "trajet" ? ctx.trajets : ctx.prestations) || []).find((x) => x.id === o.id) || null;
};

// Les sens proposés pour un service. Une excursion, un billet à la journée, une location ou une activité n'en ont pas ([]). Un trajet du
// catalogue est une traversée : aller simple ou aller-retour. Un transfert (et toute course de Taxi hors excursion) : les trois.
export function sensPossibles(s = {}, ctx = {}) {
  if (ctx.sur_mesure) return [];
  const l = ligneCatalogue(s, ctx);
  if (s.offre && s.offre.genre === "trajet") return ["aller_simple", "aller_retour"];
  if (l && (l.famille === "location" || l.famille === "frais" || l.famille === "activite")) return [];
  if (l && l.famille === "excursion") return ctx.courses ? ["aller_simple", RETOUR_DEPART] : [];
  if (!l && s.activite) return [];
  if (l && l.famille !== "transfert" && !ctx.courses) return [];
  return [...SENS];
}

// Le libellé tel que la création le donnera à la réservation (demande.mjs, majLigneLibre et majLigneRetour) : la déduction du voucher le lit.
export function libelleService(s = {}, ctx = {}, sens = "") {
  const l = ligneCatalogue(s, ctx);
  if (l) return s.offre.genre === "trajet" ? `${l.de || ""} → ${l.vers || ""}` : l.libelle || "";
  if (sens === RETOUR_DEPART) return libelleRetourDepart(s.lieu_pickup || s.de || "", s.programme_trajet || "");
  if (s.activite) return s.texte || s.libelle || "";
  return `${s.lieu_pickup || s.de || "?"} → ${s.vers || "?"}`;
}

// Le modèle de voucher que l'écran des réservations déduirait ("aucun" quand il n'y en a pas).
function modeleDeduit(s, ctx, { sens, partenaire }) {
  const l = ligneCatalogue(s, ctx);
  const trajet = s.offre && s.offre.genre === "trajet" ? l : null;
  const prestation = s.offre && s.offre.genre === "prestation" ? l : null;
  if (!l && s.activite) return "activite";
  const r = { libelle: libelleService(s, ctx, sens), trajet_id: trajet ? trajet.id : null, prestation_id: prestation ? prestation.id : null, details: sens === RETOUR_DEPART ? { type_trajet: RETOUR_DEPART } : {} };
  return typeVoucherDeduit(r, prestation, partenaire, trajet, ctx.genres || []) || SANS_VOUCHER;
}

// Les valeurs effectives d'un service : { partenaire_id (null : sans partenaire), reglement, modele_voucher, sens ("" quand il n'y en a
// pas), sens_possibles, reglement_fixe (Taxi : tout se paie au chauffeur) }. `explicites` : les champs réellement décidés.
export function valeursService(s = {}, ctx = {}, choix = {}) {
  const d = decisionsDe(s, choix);
  const l = ligneCatalogue(s, ctx);
  const defautPartenaire = (l && l.partenaire_id) || (ctx.courses && ctx.chauffeur ? ctx.chauffeur.id : null);
  const partenaire_id = d.partenaire_id !== undefined ? d.partenaire_id || null : defautPartenaire || null;
  const partenaire = partenaire_id ? (ctx.partenaires || []).find((p) => p.id === partenaire_id) || null : null;
  const possibles = sensPossibles(s, ctx);
  const sens = possibles.length ? (possibles.includes(d.sens) ? d.sens : "aller_simple") : "";
  const reglement = ctx.courses ? "sur_place" : d.reglement || modeParDefaut(partenaire);
  const modele_voucher = ctx.courses || ctx.sur_mesure ? "" : d.modele_voucher || modeleDeduit(s, ctx, { sens, partenaire });
  const programme_trajet = sens === RETOUR_DEPART ? (d.programme_trajet !== undefined ? d.programme_trajet : "") : "";
  return { partenaire_id, reglement, modele_voucher, sens, programme_trajet, sens_possibles: possibles, reglement_fixe: !!ctx.courses, explicites: d };
}

// Le service de la fiche de création vu comme un service de carte : son offre (ou la ligne prise dans la base), ses lieux, son libellé.
// La fiche (views/demande.mjs) et la simulation de l'Assistant (agent-simulation.mjs) passent par ici.
export function serviceCarteDeFiche(sv = {}, offre = null) {
  const ligne = sv.lignesCustom && !sv.ligneLibre && !sv.ligneRetour ? sv.lignesCustom.find((l) => l.prestation_id || l.trajet_id) : null;
  const o = ligne ? (ligne.trajet_id ? { genre: "trajet", id: ligne.trajet_id } : { genre: "prestation", id: ligne.prestation_id }) : offre && !sv.transfertLibre && !sv.retourDepart && !sv.lignesCustom ? { genre: offre.genre, id: offre.id } : null;
  const dt = (sv.saisie && sv.saisie.details) || {};
  const libre = sv.transfertLibre;
  return { offre: o, activite: sv.activite === true, texte: (libre && libre.libelle) || sv.texte || "", lieu_pickup: (sv.saisie && sv.saisie.lieu) || (libre && libre.de) || "", vers: dt.drop_off || (libre && libre.vers) || "", programme_trajet: dt.programme_trajet || "", adultes: sv.adultes, enfants: sv.enfants, partenaire_id: libre && libre.partenaire_id ? libre.partenaire_id : null };
}
// Les valeurs d'un service de la fiche venu d'une carte ; null pour un service sans décisions (saisi à la main).
export function valeursDeFiche(sv = {}, offre = null, ctx = {}) {
  if (!sv.decisions) return null;
  const dt = (sv.saisie && sv.saisie.details) || {};
  // Le sens retour au départ se lit dans la saisie (le bloc du voucher peut aussi le porter) ; sinon le choix.
  const sens = estRetourDepartDetails(dt) ? RETOUR_DEPART : sv.decisions.sens;
  return valeursService(serviceCarteDeFiche(sv, offre), ctx, { ...sv.decisions, ...(sens ? { sens } : {}) });
}

// Le partenaire d'une ligne ou d'une réservation n'est plus celui du tarif du catalogue : le tarif se détache (la base calculerait sinon le
// net de l'ancien partenaire), comme la fenêtre de la réservation quand on change de partenaire.
export function tarifDunAutre(partenaireId, ligne) {
  return !!(ligne && ligne.partenaire_id && ligne.partenaire_id !== (partenaireId || null));
}

// Deux services sont l'aller et le retour l'un de l'autre : lieux inversés.
export function sontAllerRetour(a = {}, b = {}) {
  const bouts = (x) => [cleLieu(x.lieu_pickup || x.de || ""), cleLieu(x.vers || "")];
  const [ad, av] = bouts(a);
  const [bd, bv] = bouts(b);
  return !!(ad && av) && ad === bv && av === bd;
}

// Les décisions appliquées aux lignes d'un service avant la création (fiche de création) : partenaire, mode de règlement, modèle de voucher.
// Un service fait de plusieurs tarifs (lignes ajoutées à la main) garde les valeurs propres de chaque ligne : seul ce qui est DÉCIDÉ s'impose.
export function appliquerAuxLignes(lignes = [], v = null, ctx = {}) {
  if (!v) return lignes;
  const d = v.explicites || {};
  const tarifs = new Set(lignes.filter((l) => l && l.kind !== "texte" && l.kind !== "remise" && !l.option_de).map((l) => l.trajet_id || l.prestation_id || l.id));
  const un = tarifs.size <= 1;
  const poserPartenaire = un || d.partenaire_id !== undefined;
  const poserReglement = un || d.reglement !== undefined || d.partenaire_id !== undefined;
  const poserModele = un || d.modele_voucher !== undefined;
  return lignes.map((ligne) => {
    if (!ligne || ligne.kind === "texte" || ligne.kind === "remise") return ligne;
    const out = { ...ligne };
    if (poserPartenaire && (out.partenaire_id || null) !== v.partenaire_id) {
      out.partenaire_id = v.partenaire_id;
      // Le net était celui de l'autre partenaire.
      delete out.net;
      const tarif = out.trajet_id ? (ctx.trajets || []).find((x) => x.id === out.trajet_id) : out.prestation_id ? (ctx.prestations || []).find((x) => x.id === out.prestation_id) : null;
      if (!out.option_de && tarifDunAutre(v.partenaire_id, tarif)) {
        delete out.prestation_id;
        delete out.trajet_id;
        out.libre = true;
        out.titre = out.titre || out.libelle;
      }
    }
    if (poserReglement) {
      if (v.reglement === "sur_place") out.paye_sur_place = true;
      else delete out.paye_sur_place;
    }
    if (poserModele && v.modele_voucher && !out.option_de) out.modele_voucher = v.modele_voucher;
    return out;
  });
}

// Les décisions appliquées à la réservation d'une carte « service » (agent-calc.mjs, reservationDepuisCarte).
export function appliquerAReservation(valeurs, v = null, ctx = {}) {
  if (!v) return valeurs;
  const out = { ...valeurs, partenaire_id: v.partenaire_id, paye_sur_place: v.reglement === "sur_place" };
  const tarif = out.trajet_id ? (ctx.trajets || []).find((x) => x.id === out.trajet_id) : out.prestation_id ? (ctx.prestations || []).find((x) => x.id === out.prestation_id) : null;
  if (tarifDunAutre(v.partenaire_id, tarif)) {
    delete out.prestation_id;
    delete out.trajet_id;
  }
  const details = { ...(out.details || {}) };
  if (v.modele_voucher) details.modele_voucher = v.modele_voucher;
  if (v.sens === RETOUR_DEPART) {
    details.type_trajet = RETOUR_DEPART;
    if (v.programme_trajet) details.programme_trajet = v.programme_trajet;
    delete details.drop_off;
  }
  if (Object.keys(details).length) out.details = details;
  return out;
}

// Le second trajet d'un aller-retour : lieux inversés, date et heure à donner. Un trajet du catalogue prend le trajet inverse de la même
// compagnie quand il existe ; un tarif de transfert vaut dans les deux sens (au tarif du catalogue) ; sinon le prix reste à fixer. Le prix
// de l'aller n'est jamais recopié d'office : il peut être celui des deux trajets.
export function retourDuService(s = {}, ctx = {}) {
  const l = ligneCatalogue(s, ctx);
  const depart = s.lieu_pickup || s.de || "";
  const arrivee = s.vers || "";
  const quantite = l && s.offre.genre === "prestation" ? (l.unite === "pp" ? (s.adultes || 0) + (s.enfants || 0) : l.unite === "ad" ? s.adultes || 0 : l.unite === "ch" ? s.enfants || 0 : 1) || 1 : 1;
  let offre = null;
  let prix = null;
  let libelle = "";
  if (l && s.offre.genre === "trajet") {
    const inverse = (ctx.trajets || []).find((t) => t.id !== l.id && t.actif !== false && (t.partenaire_id || null) === (l.partenaire_id || null) && cleLieu(t.de) === cleLieu(l.vers) && cleLieu(t.vers) === cleLieu(l.de));
    if (inverse) {
      offre = { genre: "trajet", id: inverse.id };
      libelle = `${inverse.de} → ${inverse.vers}`;
      if (inverse.prix_adulte !== null && inverse.prix_adulte !== undefined) prix = Number(inverse.prix_adulte) * Math.max(1, s.adultes || 0) + (s.enfants && inverse.prix_enfant !== null && inverse.prix_enfant !== undefined ? Number(inverse.prix_enfant) * s.enfants : 0);
    }
  } else if (l && l.famille === "transfert") {
    offre = s.offre;
    libelle = l.libelle || "";
    // La date du retour est à donner : un tarif à périodes n'a pas de prix sûr avant elle, il reste à fixer.
    const jour = tarifAu(l, { personnes: (Number(s.adultes) || 0) + (Number(s.enfants) || 0) || null });
    if (!saisonsDe(l).length && jour.prix_vente !== null && jour.prix_vente !== undefined) prix = Number(jour.prix_vente) * quantite;
  }
  const de = arrivee;
  const vers = depart;
  const { vol, prix_catalogue, confirmer, options, avertissements, heure_pickup, ...reste } = s;
  return {
    ...reste,
    texte: libelle || `${de || "?"} → ${vers || "?"}`,
    libelle: libelle || `${de || "?"} → ${vers || "?"}`,
    offre,
    activite: false,
    date: "",
    heure_pickup: "",
    lieu_pickup: de,
    de,
    vers,
    prix,
    origine_prix: prix === null ? "a_fixer" : "catalogue",
    sens: "aller_retour",
    retour: true,
    avertissements: [],
  };
}
