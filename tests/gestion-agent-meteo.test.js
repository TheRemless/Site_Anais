// La carte « Avis de météo » sur le monde de la démo (refonte du 06.12.2026) : un message par client, sans signature chez Secret et Taxi, jamais vers un numéro sans indicatif,
// jamais avec le nom d'un prestataire ; l'état de la carte survit au rechargement de la page. Données de la démonstration, inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
const session = new Map();
globalThis.sessionStorage = { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) };
const [{ etat, recharger }, { creer }, M, N, O] = await Promise.all([import("../src/gestion/js/etat.mjs"), import("../src/gestion/js/store-local.mjs"), import("../src/gestion/js/views/agent-meteo.mjs"), import("../src/gestion/js/agent-numero.mjs"), import("../src/gestion/js/operations-calc.mjs")]);
const { e164 } = await import("../src/gestion/js/whatsapp-voucher-calc.mjs");

const cleDemo = () => [...stock.keys()].find((k) => k.startsWith("gestion-zwald-demo-v"));
const brut = () => JSON.parse(localStorage.getItem(cleDemo()));
const ecrireBrut = (f) => {
  const d = brut();
  f(d);
  localStorage.setItem(cleDemo(), JSON.stringify(d));
};
// Le magasin relit ce qui est dans le navigateur : une modification des données de la démo se fait avant de le recréer.
async function relire() {
  const store = creer();
  await store.charger();
  etat.store = store;
  etat.session = await store.session();
  await recharger();
  return brut();
}
async function monde() {
  stock.clear();
  session.clear();
  return relire();
}
let rang = 0;
// Une carte météo sur les services de demain, tous pris pour des bateaux (la carte n'en juge pas : la fonction a trié).
function carte(d, { jour = "2026-12-07", services = null } = {}) {
  const liste = services || d.reservations.filter((r) => r.date_service === jour && r.statut !== "annule");
  return { id: `00000000-0000-4000-8000-${String(++rang + 900).padStart(12, "0")}`, genre: "meteo", statut: "proposee", titre: "Avis", donnees: { date: jour, entite_id: liste[0].entite_id, raison: "", critere: "x", services: liste.map((r) => ({ reservation_id: r.id, dossier_id: r.dossier_id, libelle: r.libelle, heure: r.heure_pickup || "", client: "", a_numero: true })), exclus: { sans_numero: 0, inconnus: 0 } } };
}

test("numéro : jamais deviné, identique à celui du Point du soir", () => {
  for (const t of ["+41 79 123 45 67", "0041 79 123 45 67", "079 123 45 67", "79 123 45 67", "(555) 123-4567", "", null, undefined, "+", "00", "+66 81 234 5678", "abc"]) assert.equal(N.numeroWhatsApp(t), e164(t), String(t));
  assert.equal(N.lienMessage("079 123 45 67", "x"), "", "sans indicatif : aucun lien");
  assert.equal(N.lienMessage("+41 79 123 45 67", "Bonjour & à bientôt"), "https://wa.me/41791234567?text=Bonjour%20%26%20%C3%A0%20bient%C3%B4t");
});

test("signature : retirée chez Secret et Taxi, la virgule d'avant devient un point ; rien d'autre ne bouge", () => {
  const modele = "Hello Alba,\n\nThe weather does not allow us to run the tour. Let us know what you prefer.\n\nSorry for the inconvenience,\nExcursions démo";
  assert.equal(M.sansSignature(modele, "Excursions démo"), "Hello Alba,\n\nThe weather does not allow us to run the tour. Let us know what you prefer.\n\nSorry for the inconvenience.");
  assert.equal(M.sansSignature(modele, "Autre nom"), modele, "un autre nom n'est pas la signature");
  assert.equal(M.sansSignature("Hello,\nExcursions démo\n", "Excursions démo"), "Hello.", "même un message de deux lignes");
  assert.equal(M.sansSignature("Excursions démo", "Excursions démo"), "Excursions démo", "un message qui n'est que le nom reste");
  assert.equal(M.sansSignature("", "x"), "");
});

test("carte météo : un message par client, anglais, sans la signature de l'entreprise ; le même client de deux dossiers ne reçoit qu'un message", async () => {
  const d = await monde();
  const demain = [...new Set(d.reservations.filter((r) => r.date_service && r.statut !== "annule").map((r) => r.date_service))].sort().find((j) => d.reservations.filter((r) => r.date_service === j && r.statut !== "annule").length >= 2);
  const services = d.reservations.filter((r) => r.date_service === demain && r.statut !== "annule");
  // Deux services du même client, dossiers différents.
  const [a, b] = services;
  ecrireBrut((x) => {
    const da = x.dossiers.find((y) => y.id === a.dossier_id);
    const db = x.dossiers.find((y) => y.id === b.dossier_id);
    db.client_id = da.client_id;
  });
  await relire();
  const c = carte(brut(), { jour: demain, services: [a, b] });
  const lignes = M.destinataires(c);
  assert.equal(lignes.length, 1, "un client, un message");
  assert.equal(lignes[0].reservations.length, 2);
  const texte = M.messageDe(lignes[0], c);
  assert.match(texte, /^Hello /);
  const nom = ((brut().reglages[c.donnees.entite_id] || {}).emetteur || {}).nom || (brut().entites.find((e) => e.id === c.donnees.entite_id) || {}).nom;
  assert.ok(!texte.trimEnd().endsWith(nom), `aucune signature (« ${nom} ») à la fin : ${JSON.stringify(texte.slice(-60))}`);
  assert.doesNotMatch(texte, /\{[a-z_]+\}/, "aucune variable laissée");
});

test("carte météo : un numéro sans indicatif ne devient pas un lien, un service annulé depuis sort de la liste", async () => {
  const d = await monde();
  const demain = [...new Set(d.reservations.filter((r) => r.date_service && r.statut !== "annule").map((r) => r.date_service))].sort().find((j) => d.reservations.filter((r) => r.date_service === j && r.statut !== "annule").length >= 2);
  const services = d.reservations.filter((r) => r.date_service === demain && r.statut !== "annule").slice(0, 2);
  const c = carte(d, { jour: demain, services });
  ecrireBrut((x) => {
    const dossier = x.dossiers.find((y) => y.id === services[0].dossier_id);
    x.clients.find((y) => y.id === dossier.client_id).telephone = "079 123 45 67";
    x.reservations.find((y) => y.id === services[1].id).statut = "annule";
  });
  await relire();
  const lignes = M.destinataires(c);
  assert.equal(lignes.length, 1, "le service annulé n'y est plus");
  assert.equal(lignes[0].numero, "", "079 123 45 67 n'est pas un numéro avec indicatif");
  assert.equal(N.lienMessage(lignes[0].telephone, "x"), "");
});

test("carte météo : ce que la personne a ouvert ou décoché survit au rechargement de la page", async () => {
  const d = await monde();
  const services = d.reservations.filter((r) => r.date_service && r.statut !== "annule").slice(0, 2);
  const c = carte(d, { jour: services[0].date_service, services });
  const rendue = M.carteMeteo(c, { valider: () => {}, changer: () => {} });
  assert.ok(rendue.corps.length);
  // L'état gardé par l'onglet : un autre chargement du module le relit.
  session.set(`gestion-meteo-${c.id}`, JSON.stringify({ decoches: ["x"], textes: { y: "texte retouché" }, faits: ["z"] }));
  const frais = await import(`../src/gestion/js/views/agent-meteo.mjs?rechargement=${Date.now()}`);
  const autre = { ...c, id: c.id };
  const vue = frais.carteMeteo(autre, { valider: () => {}, changer: () => {} });
  assert.ok(vue.corps.length);
  assert.match(session.get(`gestion-meteo-${c.id}`), /"faits":\["z"\]/, "rien n'est effacé par un nouveau chargement");
});
