// Démo « ?demo » après le lot L10 (mise en ligne du 02.12.2026) : la boîte et le menu WhatsApp suivent les entreprises du numéro de la
// démo, aussi pour une démo enregistrée dans le navigateur avant le lot (conversations présentes, numéro absent : boîte cachée).
import { test } from "node:test";
import assert from "node:assert/strict";
import { brancherNumero, lecteurWhatsApp } from "../src/gestion/js/whatsapp-calc.mjs";
import { entreprisesDuNumero } from "../src/gestion/js/whatsapp-comptes-calc.mjs";

const CLE = "gestion-zwald-demo-v13";

// Ce que fait l'écran (etat.mjs et whatsappVisible d'app.mjs) pour l'administratrice de la démo, entreprise par entreprise.
const boites = (d) => {
  brancherNumero(() => entreprisesDuNumero(d.entites, d.whatsapp_compte_entites));
  const org = d.entites.find((e) => e.slug === "excursions").organisation_id;
  return Object.fromEntries(d.entites.filter((e) => e.organisation_id === org).map((e) => [e.slug, d.whatsapp_disponible === true && lecteurWhatsApp({ entite: e, superAdmin: true })]));
};

const charger = async (stockage, n) => {
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  const { creer } = await import(`../src/gestion/js/store-local.mjs?numero=${n}`);
  return creer().charger();
};

test("démo neuve : WhatsApp pour Secret (excursions) et Taxi, jamais pour une entreprise hors du numéro", async () => {
  try {
    const d = await charger(new Map(), 1);
    const b = boites(d);
    assert.equal(b.excursions, true);
    assert.equal(b.taxi, true);
    const hors = Object.entries(b).filter(([slug]) => !["excursions", "taxi"].includes(slug));
    assert.ok(hors.length > 0, "la démo a au moins une entreprise hors du numéro");
    for (const [slug, v] of hors) assert.equal(v, false, slug);
  } finally {
    delete globalThis.localStorage;
    brancherNumero(null);
  }
});

test("démo enregistrée avant le lot L10 (conversations sans numéro) : le numéro est reposé, la boîte revient, une seule fois", async () => {
  try {
    const stockage = new Map();
    await charger(stockage, 2);
    const vieille = JSON.parse(stockage.get(CLE));
    assert.ok(vieille.whatsapp_conversations.length > 0);
    delete vieille.whatsapp_compte_entites;
    delete vieille.whatsapp_comptes;
    stockage.set(CLE, JSON.stringify(vieille));
    const d = await charger(stockage, 3);
    const b = boites(d);
    assert.equal(b.excursions, true);
    assert.equal(b.taxi, true);
    assert.ok(d.whatsapp_conversations.length > 0, "les conversations enregistrées restent lisibles");
    const gardee = JSON.parse(stockage.get(CLE));
    assert.equal(gardee.whatsapp_comptes.length, 1, "numéro enregistré");
    // Un numéro retiré par la suite dans la démo n'est pas reposé au chargement suivant.
    gardee.whatsapp_comptes = [];
    gardee.whatsapp_compte_entites = [];
    stockage.set(CLE, JSON.stringify(gardee));
    const e = await charger(stockage, 4);
    assert.equal(e.whatsapp_compte_entites.length, 0);
  } finally {
    delete globalThis.localStorage;
    brancherNumero(null);
  }
});
