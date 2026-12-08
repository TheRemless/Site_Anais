// Vue d'ensemble des sociétés : les chiffres de chaque entreprise (calculés par la base) sont ramenés dans une
// seule devise de consolidation pour pouvoir les comparer et les additionner. Logique pure, testée.
import { arrondi, ajouterJours, joursEntre } from "./calc.mjs";

const arrondi6 = (n) => Math.round(n * 1e6) / 1e6;

// Taux « 1 unité de la devise = x unités de la devise de consolidation », déduits des réglages des entreprises.
// Chaque entreprise connaît « 1 unité de sa devise en euros et en bahts » : on en tire ce qu'on peut, la première trouvée gagne.
export function tauxDepuisReglages(entreprises, cible) {
  const taux = { [cible]: 1 };
  const source = {};
  for (const r of entreprises) {
    const base = r.devise;
    const t = r.taux || {};
    if (base === cible) {
      for (const [k, v] of Object.entries(t)) {
        const code = k.toUpperCase();
        if (Number(v) > 0 && !(code in taux)) {
          taux[code] = arrondi6(1 / Number(v));
          source[code] = r.nom;
        }
      }
    } else if (base && Number(t[cible.toLowerCase()]) > 0 && !(base in taux)) {
      taux[base] = Number(t[cible.toLowerCase()]);
      source[base] = r.nom;
    }
  }
  return { taux, source };
}

export const convertir = (montant, devise, cible, taux) => (devise === cible ? Number(montant) : Number(taux[devise]) > 0 ? Number(montant) * Number(taux[devise]) : null);

// Somme de lignes {devise, montant} en devise de consolidation. Les devises sans taux sont mises de côté, jamais devinées.
export function sommeConvertie(lignes, cible, taux) {
  let total = 0;
  const manquantes = new Set();
  for (const l of lignes || []) {
    const v = convertir(l.montant, l.devise, cible, taux);
    if (v === null) manquantes.add(l.devise);
    else total += v;
  }
  return { montant: arrondi(total), manquantes: [...manquantes] };
}

// La période de même longueur qui précède immédiatement.
export function periodePrecedente(du, au) {
  const n = joursEntre(du, au) + 1;
  return [ajouterJours(du, -n), ajouterJours(du, -1)];
}

export const evolution = (actuel, precedent) => (precedent > 0 ? Math.round(((actuel - precedent) / precedent) * 100) : null);

const nombre = (lignes) => (lignes || []).reduce((t, x) => t + Number(x.nombre || 0), 0);

// Ce qui a un sens selon le fonctionnement de l'entreprise (reglages.fonctionnement). Les devis n'existent qu'en sur mesure (ZTP).
// En taxi, le prix de la course vit sur un document interne de type « facture » jamais envoyé : ce n'est pas une facture client,
// il ne compte ni dans le facturé, ni dans les impayés, ni dans la facture moyenne.
export const avecDevis = (mode) => (mode || "sur_mesure") === "sur_mesure";
export const avecFactures = (mode) => mode !== "taxi";

// Chiffres d'une entreprise sur la période, convertis dans la devise de consolidation.
export function syntheseEntite({ entite, donnees, precedent, cible, taux, mode }) {
  const somme = (l) => sommeConvertie(l, cible, taux);
  const devis = avecDevis(mode);
  const factures = avecFactures(mode);
  const facture = somme(factures ? donnees.facture_par_mois : []);
  const encaisse = somme(donnees.encaisse_par_mois);
  // Écarts soldés (frais Wise, change) : hors de l'encaissé, montrés à part (lot I, contrôle du 17.11.2026).
  const ecarts = somme(donnees.ecart_par_mois || []);
  const impayes = somme(factures ? donnees.impayes : []);
  const pipeline = somme(devis ? donnees.pipeline : []);
  const nbFactures = factures ? nombre(donnees.facture_par_mois) : 0;
  const prec = precedent ? { facture: factures ? somme(precedent.facture_par_mois).montant : 0, encaisse: somme(precedent.encaisse_par_mois).montant } : null;
  const activite = donnees.activite || {};
  const d = devis ? donnees.devis || {} : {};
  return {
    entite,
    mode: mode || "sur_mesure",
    avecDevis: devis,
    avecFactures: factures,
    facture: facture.montant,
    encaisse: encaisse.montant,
    ecarts: ecarts.montant,
    nbEcarts: nombre(donnees.ecart_par_mois || []),
    impayes: impayes.montant,
    pipeline: pipeline.montant,
    nbFactures,
    nbImpayes: factures ? nombre(donnees.impayes) : 0,
    nbPipeline: devis ? nombre(donnees.pipeline) : 0,
    panierMoyen: nbFactures ? arrondi(facture.montant / nbFactures) : null,
    devisEmis: Number(d.emis) || 0,
    devisAcceptes: Number(d.acceptes) || 0,
    tauxAcceptation: d.emis ? Math.round((d.acceptes / d.emis) * 100) : null,
    delaiMoyen: d.delai_moyen_jours ?? null,
    dossiers: Number(activite.dossiers) || 0,
    clients: Number(activite.clients) || 0,
    evolFacture: prec && factures ? evolution(facture.montant, prec.facture) : null,
    evolEncaisse: prec ? evolution(encaisse.montant, prec.encaisse) : null,
    precedent: prec,
    manquantes: [...new Set([...facture.manquantes, ...encaisse.manquantes, ...ecarts.manquantes, ...impayes.manquantes, ...pipeline.manquantes])],
  };
}

// Total du groupe et part de chaque société dans le facturé.
export function consolider(syntheses) {
  const tot = { facture: 0, encaisse: 0, ecarts: 0, nbEcarts: 0, impayes: 0, pipeline: 0, nbFactures: 0, nbImpayes: 0, nbPipeline: 0, devisEmis: 0, devisAcceptes: 0, dossiers: 0, clients: 0, precFacture: 0, precEncaisse: 0, avecPrecedent: false, manquantes: [] };
  const manquantes = new Set();
  for (const s of syntheses) {
    for (const k of ["facture", "encaisse", "ecarts", "nbEcarts", "impayes", "pipeline", "nbFactures", "nbImpayes", "nbPipeline", "devisEmis", "devisAcceptes", "dossiers", "clients"]) tot[k] += s[k] || 0;
    if (s.precedent) {
      tot.avecPrecedent = true;
      tot.precFacture += s.precedent.facture;
      tot.precEncaisse += s.precedent.encaisse;
    }
    s.manquantes.forEach((d) => manquantes.add(d));
  }
  for (const k of ["facture", "encaisse", "ecarts", "impayes", "pipeline", "precFacture", "precEncaisse"]) tot[k] = arrondi(tot[k]);
  tot.manquantes = [...manquantes];
  tot.avecDevis = syntheses.some((s) => s.avecDevis !== false);
  tot.avecFactures = syntheses.some((s) => s.avecFactures !== false);
  tot.tauxAcceptation = tot.devisEmis ? Math.round((tot.devisAcceptes / tot.devisEmis) * 100) : null;
  tot.panierMoyen = tot.nbFactures ? arrondi(tot.facture / tot.nbFactures) : null;
  tot.evolFacture = tot.avecPrecedent ? evolution(tot.facture, tot.precFacture) : null;
  tot.evolEncaisse = tot.avecPrecedent ? evolution(tot.encaisse, tot.precEncaisse) : null;
  tot.parts = syntheses.map((s) => ({ entite: s.entite, part: s.avecFactures !== false && tot.facture > 0 ? Math.round((s.facture / tot.facture) * 100) : null }));
  return tot;
}

// Séries mensuelles par société, converties : [{ entite, valeurs: { "2026-10": 1234 } }]. Les montants sans taux sont ignorés.
// Le facturé d'une entreprise en taxi reste vide (documents internes, pas de facture client).
export function seriesMensuelles(parEntite, cle, cible, taux) {
  return parEntite.map(({ entite, donnees, mode }) => {
    const valeurs = {};
    const sansObjet = cle === "facture_par_mois" && !avecFactures(mode);
    for (const x of sansObjet ? [] : donnees[cle] || []) {
      const v = convertir(x.montant, x.devise, cible, taux);
      if (v !== null) valeurs[x.mois] = arrondi((valeurs[x.mois] || 0) + v);
    }
    return { entite, valeurs };
  });
}

// Classement toutes sociétés confondues (meilleurs clients, destinations), converti.
export function classementGroupe(parEntite, cle, champ, cible, taux, limite = 8) {
  const lignes = [];
  for (const { entite, donnees } of parEntite) {
    for (const x of donnees[cle] || []) {
      const v = convertir(x.montant, x.devise, cible, taux);
      if (v !== null) lignes.push({ libelle: x[champ] || "—", entite: entite.nom, montant: arrondi(v), nombre: x.nombre });
    }
  }
  // Un même libellé peut apparaître en plusieurs devises dans une société : on regroupe.
  const m = new Map();
  for (const l of lignes) {
    const k = `${l.entite}\u0000${l.libelle}`;
    const e = m.get(k) || { ...l, montant: 0, nombre: 0 };
    e.montant = arrondi(e.montant + l.montant);
    e.nombre += l.nombre;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.montant - a.montant || a.libelle.localeCompare(b.libelle)).slice(0, limite);
}

// Les lignes derrière un chiffre de la vue d'ensemble, tirées des faits des Statistiques (analyseFaits) avec les règles d'analyserLocal et de la
// fonction SQL `analyse` : la somme de la liste est le chiffre. `mesure` : facture, encaisse, ecarts, impayes, pipeline, devis (émis sur la
// période), vendu (dossiers de la période). `filtre` : { client } ou { pays }, les libellés des deux classements.
export function lignesGroupe(mesure, faits, { du, au, jour, mode, filtre = null }) {
  const dans = (iso) => !!iso && iso >= du && iso <= au;
  const factures = avecFactures(mode);
  const devis = avecDevis(mode);
  const ligne = (x, valeur, date, extra = {}) => ({ dossier_id: x.dossier_id || x.id, client_id: x.client_id || null, ref: x.ref, client: x.client, devise: x.devise, montant: arrondi(valeur), date, ...extra });
  const ordre = (lignes) => lignes.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.ref).localeCompare(String(b.ref)));
  if (mesure === "encaisse" || mesure === "ecarts") {
    return ordre((faits.paiements || []).filter((p) => dans(p.date) && (p.type === "ecart") === (mesure === "ecarts")).map((p) => ligne(p, Number(p.montant), p.date)));
  }
  const ref = (D) => D.f_date || D.accepte_le || D.v_date;
  const regles = {
    facture: [(D) => factures && !D.annule && dans(D.f_date), (D) => Number(D.total), (D) => D.f_date],
    impayes: [(D) => factures && !D.annule && !!D.f_date && arrondi(D.total - D.recu) > 0, (D) => D.total - D.recu, (D) => D.f_date],
    pipeline: [(D) => devis && !D.annule && !D.accepte_le && !D.f_date && !!D.v_date && D.v_date <= jour, (D) => Number(D.total), (D) => D.v_date],
    devis: [(D) => devis && dans(D.v_date), (D) => Number(D.total), (D) => D.v_date],
    vendu: [(D) => !D.annule && !!(D.accepte_le || D.f_date) && dans(ref(D)), (D) => Number(D.total), ref],
  }[mesure];
  if (!regles) return [];
  const [garde, valeur, date] = regles;
  const passe = (D) => !filtre || (filtre.client !== undefined ? (D.client || "—") === filtre.client : (D.pays || "Non renseigné") === filtre.pays);
  return ordre((faits.dossiers || []).filter((D) => garde(D) && passe(D)).map((D) => ligne(D, valeur(D), date(D), mesure === "devis" ? { accepte: !!D.accepte_le } : {})));
}

// La base classe les clients par fiche et par devise, dix par société : un homonyme ou une autre devise peut rester hors du classement. `comptes` :
// les rangs que la barre a additionnés [{ devise, montant, nombre }]. Rend les lignes de ces rangs et, à part, les autres du même nom.
export function partDuClassement(lignes, comptes) {
  if (!comptes) return { comptees: lignes, autres: [] };
  const rangs = new Map();
  for (const l of lignes) {
    const k = `${l.client_id}\u0000${l.devise}`;
    rangs.set(k, [...(rangs.get(k) || []), l]);
  }
  const restants = [...comptes];
  const comptees = new Set();
  for (const groupe of rangs.values()) {
    const montant = arrondi(groupe.reduce((t, l) => t + l.montant, 0));
    const i = restants.findIndex((c) => c.devise === groupe[0].devise && Number(c.nombre) === groupe.length && arrondi(Number(c.montant)) === montant);
    if (i < 0) continue;
    restants.splice(i, 1);
    for (const l of groupe) comptees.add(l);
  }
  return { comptees: lignes.filter((l) => comptees.has(l)), autres: lignes.filter((l) => !comptees.has(l)) };
}
