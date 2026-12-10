// « Prochaine étape » de la liste des dossiers (07.12.2026) : la liste n'a ni documents ni paiements, seulement le résumé tenu par la base
// (dossiers.devis_envoye_le et a_facture, dossiers_resume.devis_a_envoyer et facture_a_envoyer, migration 281). Elle proposait
// « Créer la facture » alors qu'une facture existait et ne proposait jamais « Envoyer le devis ». Données inventées.
import test from "node:test";
import assert from "node:assert/strict";
import { creer } from "../src/gestion/js/store-supabase.mjs";
import { resume } from "../src/gestion/js/calc.mjs";
import { actionSuivante, piecesDossier } from "../src/gestion/js/dossier-resume-calc.mjs";

const stockage = new Map();
globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };

// La base telle que l'outil la lit à l'ouverture : les dossiers et leurs résumés, aucune ligne de documents ni de paiements.
async function lus(dossiers, resumes) {
  const tables = { dossiers, dossiers_resume: resumes, organisations: [{ id: "o", options: [] }] };
  const from = (nom) => {
    assert.ok(nom !== "documents" && nom !== "paiements", `la liste ne lit pas ${nom}`);
    const donnees = tables[nom] || [];
    const q = { select: () => q, eq: () => q, or: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, range: () => q, limit: () => q, single: () => q, maybeSingle: () => q, then: (ok, ko) => Promise.resolve({ data: donnees, count: donnees.length, error: null }).then(ok, ko) };
    return q;
  };
  const rpc = () => Promise.resolve({ data: [], error: null });
  return (await creer({}, { client: { from, rpc } }).charger()).dossiers;
}

const reglages = { devise: "CHF", conditions: { acompte_pct: 30 } };
const droit = { dossiers: true, docs: true, paiements: true, finances: true };
const dossier = (id, plus) => ({ id, entite_id: "e", client_id: "c", devis_envoye_le: null, a_facture: false, accepte_le: null, annule: false, ...plus });
const ligne = (id, plus) => ({ dossier_id: id, entite_id: "e", total: 1000, devise: "CHF", recu: 0, sur_place: 0, parts: {}, a_rembourser: 0, trop_percu: 0, garde: 0, ...plus });

// La même suite d'arguments que la liste (views/dossiers.mjs, prochaineEtape).
function etape(d, { excursions = false } = {}) {
  const r = resume(d, { documents: [], paiements: [], clients: [] }, reglages);
  const p = piecesDossier(r);
  const s = actionSuivante({ statut: r.statut, aEnvoyer: p.aEnvoyer, avecDevis: p.avecDevis, devisEnvoye: p.devisEnvoye, accepte: !!d.accepte_le, facture: p.facture, acompteRecu: r.recu >= 300, reste: r.reste, excursions, droit });
  return s ? [s.cle, s.type].filter(Boolean).join(" ") : "";
}

test("devis jamais envoyé : « Envoyer le devis », même avec un acompte reçu", async () => {
  const [a, b] = await lus([dossier("a"), dossier("b", { accepte_le: "2026-11-02" })], [ligne("a", { devis_a_envoyer: true }), ligne("b", { devis_a_envoyer: true, recu: 400 })]);
  assert.equal(etape(a), "envoyer devis");
  assert.equal(etape(b), "envoyer devis");
});

test("une facture existe : jamais « Créer la facture », qu'elle soit partie ou non", async () => {
  const envoye = { devis_envoye_le: "2026-11-01", accepte_le: "2026-11-02", a_facture: true };
  const [partie, aEnvoyer] = await lus([dossier("p", envoye), dossier("q", envoye)], [ligne("p", { recu: 400 }), ligne("q", { recu: 400, facture_a_envoyer: true })]);
  assert.equal(etape(partie), "paiement");
  assert.equal(etape(aEnvoyer), "envoyer facture");
});

test("sans facture, l'étape reste la même qu'avant : accepter, puis créer la facture dès l'acompte", async () => {
  const [attente, acompte] = await lus([dossier("a", { devis_envoye_le: "2026-11-01" }), dossier("b", { devis_envoye_le: "2026-11-01", accepte_le: "2026-11-02" })], [ligne("a"), ligne("b", { recu: 400 })]);
  assert.equal(etape(attente), "accepter");
  assert.equal(etape(acompte), "facture");
});

test("Secret : la facture jamais envoyée se propose, et le paiement se propose sans acceptation notée", async () => {
  const [aEnvoyer, partie] = await lus([dossier("a", { a_facture: true }), dossier("b", { a_facture: true })], [ligne("a", { facture_a_envoyer: true }), ligne("b")]);
  assert.equal(etape(aEnvoyer, { excursions: true }), "envoyer facture");
  assert.equal(etape(partie, { excursions: true }), "paiement");
});

test("avant la migration 281 (colonnes absentes) : une facture existante est déjà reconnue, aucun envoi n'est inventé", async () => {
  const [d] = await lus([dossier("a", { devis_envoye_le: "2026-11-01", accepte_le: "2026-11-02", a_facture: true })], [ligne("a", { recu: 400 })]);
  assert.equal(etape(d), "paiement");
});

test("dossier ouvert : ses documents chargés priment sur le résumé lu à l'ouverture", () => {
  const doc = (type, plus) => ({ id: type, dossier_id: "a", type, date_emission: "2026-11-01", created_at: `2026-11-01T0${type === "devis" ? 1 : 2}:00:00Z`, envoye_le: null, contenu: { lignes: [], devise: "CHF" }, ...plus });
  const vieux = dossier("a", { devis_a_envoyer: true });
  const p = (documents) => piecesDossier(resume(vieux, { documents, paiements: [], clients: [] }, reglages));
  assert.deepEqual(p([doc("devis", { envoye_le: "2026-11-02" }), doc("facture")]), { avecDevis: true, devisEnvoye: true, facture: true, aEnvoyer: { type: "facture" } });
  // Le dernier devis compte (comme la base) : un nouveau devis pas encore parti est à envoyer.
  assert.deepEqual(p([doc("devis", { envoye_le: "2026-11-02" }), doc("devis", { date_emission: "2026-11-05" })]), { avecDevis: true, devisEnvoye: false, facture: false, aEnvoyer: { type: "devis" } });
});
