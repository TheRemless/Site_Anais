// Le banc de rejeu de l'Assistant : chaque cas (cas/*.json, fictif) part du message d'une personne, passe par le vrai code de l'Assistant
// (executer), valide la carte par le vrai écran sur la démonstration, et compare ce qui est écrit champ par champ : la réservation, ou pour
// un réglage de l'outil (champ « reglages ») ce que les réglages disent après « Appliquer », puis après « Annuler ». Même banc que
// tests/gestion-assistant-chemins.test.js. Sert à `npm test`, à `npm run rejeu` et au mode « vrai modèle » (modele.mjs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { installerDom } from "../aides-dom.mjs";

export const DOSSIER_CAS = path.join(path.dirname(fileURLToPath(import.meta.url)), "cas");
export const ENTREPRISES = ["agence", "excursions", "taxi"];

export function lireCas(dossier = DOSSIER_CAS) {
  return fs.readdirSync(dossier).filter((f) => f.endsWith(".json")).sort().map((f) => {
    const c = JSON.parse(fs.readFileSync(path.join(dossier, f), "utf8"));
    c.fichier = f;
    return c;
  });
}
// Ce qui manque à un cas pour être joué (un cas mal écrit n'est jamais « vert » en silence).
export function defautsDuCas(c) {
  const d = [];
  if (c.id !== c.fichier?.replace(/\.json$/, "")) d.push("l'identifiant doit être le nom du fichier");
  if (!/^[a-z0-9-]{1,80}$/.test(c.id || "")) d.push("identifiant : lettres minuscules, chiffres et tirets");
  if (!c.titre) d.push("titre manquant");
  if (!ENTREPRISES.includes(c.entreprise)) d.push(`entreprise : ${ENTREPRISES.join(", ")}`);
  if (!Array.isArray(c.messages) || !c.messages.length) d.push("aucun message de la personne");
  if (!c.brouillon) {
    if (!(c.etapes || []).length && !c.lecture) d.push("rien à vérifier : ni étape ni lecture");
    for (const [i, e] of (c.etapes || []).entries()) {
      if (!e.outil || !e.entree) d.push(`étape ${i + 1} : outil et entrée`);
      if (!e.refus && !(e.reservations || []).length && !e.reglages) d.push(`étape ${i + 1} : aucune réservation attendue (champ « reservations »)`);
    }
  }
  return d;
}

const jourBangkok = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
// « J+18 » : un jour à venir, pour que le cas ne périme pas.
export const dateDe = (j, aujourdhui = jourBangkok(Date.now())) => new Date(Date.parse(`${aujourdhui}T12:00:00Z`) + j * 86400000).toISOString().slice(0, 10);

let monde = null;
// La démonstration et le vrai code, chargés une fois : le DOM minimal doit exister avant les modules de l'outil.
export async function preparerMonde() {
  if (monde) return monde;
  installerDom();
  globalThis.location.search = "?demo";
  const E = await import("../../src/gestion/js/etat.mjs");
  await E.init();
  const outils = await import("../../supabase/functions/agent/outils.js");
  const { tempsSimule } = await import("../../supabase/functions/agent/planifier.js");
  const V = await import("../../src/gestion/js/views/agent-valider.mjs");
  const { ouvrirDemande } = await import("../../src/gestion/js/views/demande.mjs");
  const { typeVoucher } = await import("../../src/gestion/js/operations-calc.mjs");
  const demande = await import("../../src/gestion/js/demande-calc.mjs");
  const regler = await import("../../supabase/functions/agent/regler.js");
  const ecran = await import("../../src/gestion/js/views/agent-cartes-outil.mjs");
  monde = { E, outils, tempsSimule, V, ouvrirDemande, typeVoucher, demande, regler, ecran };
  return monde;
}

// Les fiches du cas, créées par la démonstration ; « @alias » dans une entrée désigne la fiche créée (référence P-… ou identifiant).
export async function preparerCas(c) {
  const m = await preparerMonde();
  const { E, outils } = m;
  const entite = E.etat.brut.entites.find((e) => e.slug === c.entreprise);
  assert.ok(entite, `entreprise ${c.entreprise} absente de la démonstration`);
  E.changerEntite(entite.id, { naviguer: false });
  const alias = new Map();
  const remplacer = (v) => {
    if (typeof v === "string") {
      if (/^J\+\d+$/.test(v)) return dateDe(Number(v.slice(2)));
      if (v.startsWith("@") && alias.has(v.slice(1))) return alias.get(v.slice(1)).ref;
      return v;
    }
    if (Array.isArray(v)) return v.map(remplacer);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remplacer(x)]));
    return v;
  };
  const cat = c.catalogue || {};
  for (const p of cat.partenaires || []) {
    const { alias: a, ...fiche } = p;
    // Un même nom de partenaire déjà dans la démonstration gênerait la reconnaissance par le nom : le cas les donne fictifs et uniques.
    const ligne = await E.inserer("partenaires", { categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true, ...fiche });
    alias.set(a, { id: ligne.id, ref: ligne.id, ligne });
  }
  for (const p of cat.prestations || []) {
    const { alias: a, partenaire, net, ...fiche } = p;
    const ligne = await E.inserer("prestations", { libelle_en: fiche.libelle, unite: "grp", actif: true, groupe: "", ...fiche, ...(partenaire ? { partenaire_id: alias.get(partenaire.slice(1)).id } : {}) });
    alias.set(a, { id: ligne.id, ref: outils.refDe("P", ligne.id), ligne, net });
  }
  return { ...m, entite, alias, remplacer };
}

// La mémoire d'un échange, comme la fonction (index.ts) : tirée des messages de la personne, avec les nets du cas.
// Les dates d'un message s'écrivent « {J+3} » : remplacées par le jour, pour que le cas ne périme pas.
export const messageDuJour = (texte) => String(texte).replace(/\{J\+(\d+)\}/g, (_, j) => dateDe(Number(j)));
export function memoDuCas(p, c) {
  const memo = p.outils.memoDepuis(c.messages.map((texte) => ({ role: "user", content: [{ type: "text", text: messageDuJour(texte) }] })), { signer: false, prestataires: [...p.alias.values()].map((x) => x.ligne.nom).filter(Boolean), entreprise: p.entite.nom, prenoms: [] });
  memo.nets = [...p.alias.values()].filter((x) => x.net != null).map((x) => ({ prestation_id: x.id, montant: x.net }));
  return memo;
}
export const contexteDuCas = (p, c) => ({ entiteId: p.entite.id, entite: p.entite, charger: async (n) => p.E.etat.db[n] || [], reglages: p.E.reglages(), simule: p.tempsSimule, permissions: c.permissions || ["partenaires.lire", "dossiers.ecrire"], ...((c.etapes || []).some((e) => e.outil && /^(lire_outil|proposer_(type_partenaire|genre_service|champ|voucher|automatisme|saison))$/.test(e.outil)) ? { regler: reglerDuCas(p, c) } : {}) });

// Les réglages de l'outil pour le cas : le même code que la fonction (regler.js), sur les données de la démonstration.
const DROITS_REGLER = ["reglages.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets", "dossiers.ecrire"];
export function reglerDuCas(p, c) {
  const { E, regler } = p;
  const monde = async () => ({
    entiteId: p.entite.id, reglages: E.reglages(), champs: (await E.etat.store.champsDefinitions?.()) || [], prestations: E.etat.db.prestations, nets: E.etat.db.prestations_nets || [],
    partenaires: E.etat.db.partenaires, permissions: c.permissions || DROITS_REGLER, superAdmin: true, aujourdhui: dateDe(0),
  });
  const base = { reglages: E.reglages(), permissions: c.permissions || DROITS_REGLER };
  return { outils: regler.outilsRegler(base), consignes: regler.CONSIGNES_REGLER, executer: async (nom, entree, memo) => (nom === "lire_outil" ? regler.lireOutil(entree, await monde()) : regler.proposerOutil(nom, entree, await monde(), memo)) };
}

// Ce que les réglages disent, dans les mots d'un cas. Seules les clés attendues se comparent.
export async function lireReglage(p) {
  const { E } = p;
  const r = E.reglages();
  const defs = (await E.etat.store.champsDefinitions?.()) || [];
  const libelle = (cle) => (defs.find((d) => d.objet === "reservation" && d.cle === cle) || {}).libelle || cle;
  return {
    types_partenaires: (r.partenaires?.types || []).map((t) => t.nom).filter(Boolean),
    genres: (r.genres_service || []).filter((g) => !g.supprime).map((g) => ({ nom: g.nom, champs: g.champs.map(libelle) })),
    champs_imprimes: defs.filter((d) => d.sur_documents && !d.masque_le).map((d) => d.libelle),
    voucher_masques: Object.fromEntries(Object.entries(r.voucher?.atelier?.entreprise || {}).map(([m, x]) => [m, Object.keys(x.masques || {}).filter((k) => x.masques[k])])),
    automatismes: (r.automatismes || []).map((x) => ({ quand: x.quand.type, jours: x.quand.jours, sorte: x.si.genre, alors: x.alors.type, pour: x.alors.pour || "" })),
    saisons: Object.fromEntries([...p.alias].map(([a, x]) => [a, ((E.etat.db.prestations.find((y) => y.id === x.id) || {}).details?.saisons || []).map((s) => [s.du, s.au, s.prix])]).filter(([, l]) => l.length)),
  };
}
export async function comparerReglage(p, attendu, ou) {
  const lu = await lireReglage(p);
  for (const [cle, voulu] of Object.entries(attendu)) {
    assert.ok(cle in lu, `${ou} : clé inconnue « ${cle} »`);
    assert.deepEqual(lu[cle], voulu, `${ou} : ${cle}`);
  }
}

// Valider la carte par l'écran, comme la personne : rend les réservations écrites, dans l'ordre des services.
export async function validerCarte(p, carte) {
  const { E, V, ouvrirDemande } = p;
  const avant = new Set(E.etat.brut.reservations.map((r) => r.id));
  const r = carte.genre === "dossier" ? await ouvrirDemande(null, V.preparation(carte), { auto: true, titre: carte.titre, surCree: () => {} })
    : carte.genre === "reservation" ? await V.ajouterParCarte(carte, "Service ajouté au dossier.")
    : { ok: false, motif: `le banc ne valide pas une carte « ${carte.genre} »` };
  assert.equal(r.ok, true, `validation refusée : ${r.motif}`);
  return E.etat.brut.reservations.filter((x) => !avant.has(x.id)).sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
}

// Ce qu'une réservation écrite dit, dans les mots du cas.
export function lireReservation(p, r) {
  const { E, typeVoucher } = p;
  const d = r.details || {};
  const per = r.personnes || {};
  const partenaire = r.partenaire_id ? E.etat.db.partenaires.find((x) => x.id === r.partenaire_id) || null : null;
  const prestation = r.prestation_id ? E.etat.db.prestations.find((x) => x.id === r.prestation_id) || null : null;
  const trajet = r.trajet_id ? E.etat.db.trajets.find((x) => x.id === r.trajet_id) || null : null;
  return {
    libelle: r.libelle || "", partenaire: r.partenaire_id || null, prestation: r.prestation_id || null, paye_sur_place: !!r.paye_sur_place,
    montant_vente: r.montant_vente, voucher: typeVoucher(r, prestation, partenaire, trajet), date: r.date_service, heure_pickup: r.heure_pickup || "",
    lieu_pickup: r.lieu_pickup || "", drop_off: d.drop_off || "", vol: d.vol || "", sieges: d.sieges, sieges_bebe: d.sieges_bebe, bagages: d.bagages,
    remarques: d.remarques || "", adultes: per.adultes, enfants: per.enfants, bebes: per.bebes,
  };
}
export function comparerReservation(p, r, attendu, ou) {
  const lu = lireReservation(p, r);
  for (const [cle, voulu] of Object.entries(attendu)) {
    if (cle === "libelle_contient") assert.ok(lu.libelle.includes(voulu), `${ou} : libellé « ${lu.libelle} » sans « ${voulu} »`);
    else if (cle === "libelle_sans") assert.ok(!lu.libelle.includes(voulu), `${ou} : libellé « ${lu.libelle} » avec « ${voulu} »`);
    else {
      assert.ok(cle in lu, `${ou} : champ inconnu « ${cle} »`);
      const x = typeof voulu === "string" && voulu.startsWith("@") ? p.alias.get(voulu.slice(1)).id : p.remplacer(voulu);
      assert.deepEqual(lu[cle], x, `${ou} : ${cle}`);
    }
  }
}
export function comparerCarte(p, carte, attendu, ou) {
  const services = carte.donnees.services || (carte.donnees.service ? [carte.donnees.service] : []);
  const avert = [...(carte.avertissements || []), ...services.flatMap((s) => s.avertissements || [])];
  for (const a of attendu.avertissements || []) assert.ok(avert.includes(a), `${ou} : avertissement « ${a} » absent (${avert.join(", ")})`);
  for (const a of attendu.avertissements_absents || []) assert.ok(!avert.includes(a), `${ou} : avertissement « ${a} » en trop`);
  for (const [i, s] of (attendu.services || []).entries())
    for (const [cle, voulu] of Object.entries(s)) assert.deepEqual(services[i]?.[cle] ?? null, p.remplacer(voulu), `${ou}, service ${i + 1} : ${cle}`);
}

// La lecture d'une demande collée (sans modèle) : personnes et sièges comme « Coller une demande » les lit.
export function comparerLecture(p, c) {
  const l = p.demande.lireLibre(c.lecture.texte, c.lecture.aujourdhui || "2026-12-01");
  const lu = { ...p.demande.lirePersonnes(c.lecture.texte), ...p.demande.siegesDemande(l || {}) };
  for (const [k, v] of Object.entries(c.lecture.attendu)) assert.deepEqual(lu[k], v, `${c.id}, lecture : ${k}`);
}

// Une carte de réglage : appliquée par le vrai écran, comparée, puis annulée (tout revient à ce que le cas lisait avant).
export async function rejouerReglage(p, c, brute, e, ou, i = 0) {
  const carte = { id: `rejeu-${c.id}-${i}`, ...brute, statut: "proposee" };
  await p.ecran.preparer();
  const avant = await lireReglage(p);
  const r = await p.ecran.appliquerOutil(carte, new Map());
  assert.equal(r.ok, true, `${ou} : validation refusée : ${r.motif}`);
  await comparerReglage(p, e.reglages, ou);
  const { appliquer, inverse } = await import("../../src/gestion/js/agent-outil-calc.mjs");
  const monde = { reglages: p.E.reglages(), champs: (await p.E.etat.store.champsDefinitions?.()) || [], prestations: p.E.etat.db.prestations, nets: p.E.etat.db.prestations_nets || [] };
  const retour = appliquer(monde, inverse(carte.donnees.changements));
  assert.equal(retour.erreur, undefined, `${ou} : l'annulation est refusée (${retour.erreur})`);
  const { reglages, champs, prestations } = retour.monde;
  // Les mêmes écritures que « Annuler » à l'écran, pour que le cas suivant parte propre.
  for (const x of retour.faits.filter((y) => y.cible.t === "champ")) {
    const d = champs.find((y) => y.objet === x.cible.objet && y.cle === x.cible.cle);
    await p.E.etat.store.enregistrerChamp({ id: d.id, masque_le: d.masque_le, sur_documents: d.sur_documents, libelle: d.libelle, choix: d.choix, obligatoire: d.obligatoire });
  }
  await p.E.enregistrerReglages(reglages);
  for (const x of retour.faits.filter((y) => ["tarif_genre", "saison"].includes(y.cible.t))) await p.E.modifier("prestations", x.cible.id, { details: prestations.find((y) => y.id === x.cible.id).details });
  const apres = await lireReglage(p);
  for (const cle of Object.keys(e.reglages)) assert.deepEqual(apres[cle], avant[cle], `${ou}, après annulation : ${cle}`);
}

// Rejoue un cas avec les entrées d'outil enregistrées.
export async function rejouer(c) {
  assert.deepEqual(defautsDuCas(c), [], c.fichier);
  const p = await preparerCas(c);
  if (c.lecture) comparerLecture(p, c);
  for (const [i, e] of (c.etapes || []).entries()) {
    const ou = `${c.id}, étape ${i + 1}`;
    const memo = memoDuCas(p, c);
    const rep = await p.outils.executer(e.outil, p.remplacer(e.entree), contexteDuCas(p, c), memo);
    if (e.refus) {
      assert.ok(!rep.carte, `${ou} : la carte devait être refusée`);
      assert.equal(rep.contenu.erreur, e.refus, ou);
      continue;
    }
    assert.ok(rep.carte, `${ou} : pas de carte (${JSON.stringify(rep.contenu)})`);
    if (e.reglages) {
      await rejouerReglage(p, c, rep.carte, e, `${ou}`, i);
      continue;
    }
    if (e.carte) comparerCarte(p, rep.carte, e.carte, ou);
    const carte = { id: `rejeu-${c.id}-${i}`, ...rep.carte, statut: "proposee" };
    const ecrites = await validerCarte(p, carte);
    assert.equal(ecrites.length, e.reservations.length, `${ou} : nombre de réservations écrites`);
    ecrites.forEach((r, k) => comparerReservation(p, r, e.reservations[k], `${ou}, réservation ${k + 1}`));
  }
}
