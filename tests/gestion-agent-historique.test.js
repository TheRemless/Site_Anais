// « Ce que l'Assistant a fait » (#/agent/historique, refonte du 06.12.2026) : le calcul (ordre, jours, « Défaire » permis) et l'écran sur le monde de la démo, avec le vrai
// code des cartes. Données de la démonstration, inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";
import { groupesParJour, defairePermis, etatCarte } from "../src/gestion/js/agent-historique-calc.mjs";

const il_y_a = (min) => new Date(Date.now() - min * 60000).toISOString();
const carte = (id, genre, plus = {}, resultat = undefined) => ({ id, conversation_id: "c", genre, titre: id, statut: "validee", cree_le: il_y_a(500), decide_le: il_y_a(5), donnees: {}, resultat, ...plus });
const res = (plus = {}) => ({ fait_le: il_y_a(5), defaire: { type: "x" }, ...plus });

test("historique : seulement les validées, la plus récente d'abord, groupées par jour", () => {
  const lot = [
    carte("a", "modification", { decide_le: "2026-12-04T10:00:00Z" }),
    carte("b", "dossier", { decide_le: "2026-12-05T08:00:00Z" }),
    carte("c", "annulation", { decide_le: "2026-12-05T17:00:00Z" }),
    carte("d", "reponse", { statut: "ecartee", decide_le: "2026-12-05T18:00:00Z" }),
    carte("e", "reglage", { statut: "proposee", decide_le: null }),
  ];
  const g = groupesParJour(lot);
  assert.deepEqual(g.map((x) => x.jour), ["2026-12-05", "2026-12-04"]);
  assert.deepEqual(g[0].cartes.map((x) => x.id), ["c", "b"]);
  assert.deepEqual(groupesParJour(null), []);
});

test("historique : « Défaire » seulement dans l'heure, tant que rien n'est parti, jamais deux fois", () => {
  assert.equal(defairePermis(carte("a", "modification", {}, res())), true);
  assert.equal(defairePermis(carte("a", "dossier", {}, res({ fait_le: il_y_a(61) }))), false, "après une heure");
  assert.equal(defairePermis(carte("a", "modification", {}, res({ defait_le: il_y_a(1) }))), false, "déjà défaite");
  assert.equal(defairePermis(carte("a", "annulation", {}, res({ message_ouvert_le: il_y_a(1) }))), false, "le message est préparé");
  assert.equal(defairePermis(carte("a", "annulation", {}, res())), true);
  assert.equal(defairePermis(carte("a", "argent", {}, res({ fait_le: il_y_a(3000) }))), true, "l'argent se défait sans limite de temps");
  assert.equal(defairePermis(carte("a", "reponse", {}, res())), false, "une réponse au client ne se défait pas");
  assert.equal(defairePermis(carte("a", "modification", {}, null)), false, "rien de gardé");
  assert.equal(defairePermis(carte("a", "modification", {}, { fait_le: il_y_a(1) })), false, "sans de quoi défaire");
  for (const g of ["correction", "rattachement", "fusion_clients"]) {
    assert.equal(defairePermis(carte("a", g, {}, res())), true, g);
    assert.equal(defairePermis(carte("a", g, {}, res({ fait_le: il_y_a(61) }))), false, `${g} après une heure`);
  }
  assert.equal(etatCarte(carte("a", "argent", {}, res({ defait_le: il_y_a(1) }))), "defaite");
  assert.equal(etatCarte(carte("a", "argent", {}, res())), "fait");
});

installerDom();
const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
const [{ etat, recharger }, { creer }, H, A] = await Promise.all([import("../src/gestion/js/etat.mjs"), import("../src/gestion/js/store-local.mjs"), import("../src/gestion/js/views/agent-historique.mjs"), import("../src/gestion/js/views/agent-annulation.mjs")]);
const cleDemo = () => [...stock.keys()].find((k) => k.startsWith("gestion-zwald-demo-v"));
const brut = () => JSON.parse(localStorage.getItem(cleDemo()));
const ecrireBrut = (f) => {
  const d = brut();
  f(d);
  localStorage.setItem(cleDemo(), JSON.stringify(d));
};
async function monde() {
  stock.clear();
  const store = creer();
  await store.charger();
  etat.store = store;
  etat.session = await store.session();
  await recharger();
  return store;
}

test("historique (démo) : l'écran liste les cartes validées, plus récentes d'abord, « Défaire » seulement sur celles qui le permettent", async () => {
  await monde();
  const d = brut();
  const entite = etat.entiteId;
  const user = etat.session.id || etat.moi.user_id;
  ecrireBrut((x) => {
    x.agent_conversations.push({ id: "conv-h", entite_id: entite, user_id: user, titre: "Essai", statut: "ouverte", droits_requis: [], cree_le: il_y_a(900), maj_le: il_y_a(5) });
    x.agent_cartes.push(
      carte("00000000-0000-4000-8000-000000000a01", "modification", { conversation_id: "conv-h", titre: "Ancienne", decide_le: il_y_a(3000), decide_par: user, donnees: { libelle: "Heure", avant: "08:00", valeur: "09:00" } }, res({ fait_le: il_y_a(3000) })),
      carte("00000000-0000-4000-8000-000000000a02", "dossier", { conversation_id: "conv-h", titre: "Récente", decide_le: il_y_a(10), decide_par: user }, res({ fait_le: il_y_a(10), defaire: { type: "dossier", dossiers: [] } })),
      carte("00000000-0000-4000-8000-000000000a03", "dossier", { conversation_id: "conv-h", titre: "Défaite", decide_le: il_y_a(20), decide_par: user }, res({ fait_le: il_y_a(20), defait_le: il_y_a(15) })),
      carte("00000000-0000-4000-8000-000000000a04", "reponse", { conversation_id: "conv-h", titre: "Écartée", statut: "ecartee", decide_le: il_y_a(1), decide_par: user })
    );
  });
  // Le magasin relit ce qui est écrit (comme un rechargement de la page).
  const relu = creer();
  await relu.charger();
  etat.store = relu;
  await recharger();
  const liste = await relu.agentHistorique(entite);
  assert.deepEqual(liste.map((c) => c.titre), ["Récente", "Défaite", "Ancienne"], "validées seulement, récente d'abord");
  const ecran = await H.vueHistorique({});
  const lignes = [...ecran.querySelectorAll(".historique-carte")];
  assert.equal(lignes.length, 3);
  assert.match(lignes[0].textContent, /Nouveau dossier|New file/);
  const boutons = lignes.map((l) => [...l.querySelectorAll("button")].filter((b) => /Défaire|Undo/.test(b.textContent)).length);
  assert.deepEqual(boutons, [1, 0, 0], "seule la récente se défait : la défaite et l'ancienne non");
  assert.match(lignes[1].textContent, /Défaite|Undone/);
  assert.ok(ecran.querySelector('a[href="#/agent/conv-h"]'), "chaque ligne renvoie à sa discussion");
  assert.equal(d.agent_cartes.length + 4, brut().agent_cartes.length);
});

test("historique (démo) : sans carte validée, l'écran le dit au lieu de rester vide", async () => {
  await monde();
  const ecran = await H.vueHistorique({});
  assert.match(ecran.textContent, /Rien de validé|Nothing confirmed/);
  assert.equal(ecran.querySelectorAll(".historique-carte").length, 0);
});

test("historique : agent.mjs pose l'entrée du menu Plus et route #/agent/historique", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/gestion/js/views/agent.mjs", import.meta.url), "utf8");
  assert.match(src, /window\.G_ASSISTANT_HISTORIQUE = \{ href: "#\/agent\/historique" \}/);
  assert.match(src, /idOuvert === "historique"\) return \(await import\("\.\/agent-historique\.mjs"\)\)/);
  assert.ok(A.defaireCarte, "le défaire d'une annulation est celui de la carte");
});
