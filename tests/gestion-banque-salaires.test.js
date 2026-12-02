// Module Banque : sans « salaires.voir », une ligne de salaire montre son montant, jamais son détail (migration 213 ; la base est contrôlée
// par docs/gestion/verif-banque-salaires.mjs). Ici : la démonstration suit les mêmes règles, et la vue du mois reste juste.
const test = require("node:test");
const assert = require("node:assert/strict");

const LOCAL = () => import("../src/gestion/js/banque-local.mjs");
const DEMO = () => import("../src/gestion/js/banque-demo.mjs");
const CALC = () => import("../src/gestion/js/banque-calc.mjs");

async function demo(droits) {
  const { methodesBanque } = await LOCAL();
  const { banqueDemo } = await DEMO();
  let n = 0;
  const uid = () => `id${++n}`;
  const data = { entites: [{ id: "E", organisation_id: "O" }], paiements: [], paie_fiches: [] };
  Object.assign(data, banqueDemo({ data, organisationId: "O", entiteId: "E", devise: "THB", periode: "2026-10", uid, maintenant: "2026-11-02T00:00:00.000Z" }));
  const droitsActifs = new Set(droits);
  const api = methodesBanque({ data: () => data, sauve: () => {}, uid, droit: (e, c) => droitsActifs.has(c), optionPrise: () => true, utilisateur: () => ({ user_id: "u" }) });
  const salaire = data.banque_rapprochements.find((r) => r.cible === "salaire");
  const mois = () => api.banqueMois(data.banque_comptes[0].id, "2026-10");
  return { data, api, salaire, mois, droitsActifs };
}
const BANQUE = ["banque.voir", "banque.rapprocher", "banque.regler"];

test("sans « salaires.voir » : le montant, sans nom, compte, description, libellé ni raison", async () => {
  const { salaire, mois } = await demo(BANQUE);
  const d = await mois();
  const m = d.mouvements.find((x) => x.id === salaire.mouvement_id);
  assert.equal(m.masque, true);
  assert.equal(m.montant, -15000);
  assert.deepEqual([m.description, m.empreinte, m.contrepartie], ["", "", {}]);
  const r = d.rapprochements.find((x) => x.id === salaire.id);
  assert.deepEqual([r.libelle, r.raison, r.apprendre, r.libelle_masque, r.montant], ["", "", {}, true, 15000]);
  assert.doesNotMatch(JSON.stringify(d), /Marie Exemple|7000099999/);
});

test("avec « salaires.voir » : tout se lit", async () => {
  const { salaire, mois } = await demo([...BANQUE, "salaires.voir"]);
  const d = await mois();
  const m = d.mouvements.find((x) => x.id === salaire.mouvement_id);
  assert.equal(m.masque, false);
  assert.match(m.description, /Marie Exemple/);
  assert.ok(d.rapprochements.find((x) => x.id === salaire.id).raison);
});

test("sans « salaires.voir » : aucun geste sur la ligne, ni pour en créer une", async () => {
  const { api, salaire, data } = await demo(BANQUE);
  const refus = (nom, args) => assert.rejects(api.banqueRpc(nom, args), /salaires\.voir/, nom);
  await refus("banque_valider", { p_lots: [salaire.lot] });
  await refus("banque_refuser", { p_lots: [salaire.lot] });
  await refus("banque_classer", { p_mouvement: salaire.mouvement_id, p_parts: [{ cible: "autre" }] });
  await refus("banque_ignorer", { p_mouvement: salaire.mouvement_id, p_note: "" });
  await refus("banque_rouvrir", { p_mouvement: salaire.mouvement_id });
  await refus("banque_depense_enregistrer", { p: { entite_id: "E", date: "2026-10-05", montant: 5, categorie: "salaires" } });
  const autre = data.banque_mouvements.find((m) => m.montant < 0 && m.id !== salaire.mouvement_id && !m.frais_de);
  await refus("banque_classer", { p_mouvement: autre.id, p_parts: [{ cible: "salaire" }] });
});

test("la dépense de salaire montre son montant seul, et la synthèse du mois reste juste", async () => {
  const { api, salaire, mois, droitsActifs } = await demo([...BANQUE, "salaires.voir"]);
  await api.banqueRpc("banque_classer", { p_mouvement: salaire.mouvement_id, p_parts: [{ cible: "depense", categorie: "salaires", libelle: "Salaire de Marie Exemple" }] });
  const avec = await mois();
  droitsActifs.delete("salaires.voir");
  const sans = await mois();
  assert.doesNotMatch(JSON.stringify(sans), /Marie Exemple|7000099999/);
  const dep = sans.depenses.find((x) => x.categorie === "salaires");
  assert.deepEqual([dep.montant, dep.libelle, dep.fournisseur, dep.piece, dep.masque], [15000, "", "", null, true]);
  const { syntheseMois, csvMois } = await CALC();
  const [a, s] = [syntheseMois(avec), syntheseMois(sans)];
  assert.deepEqual([s.entrees, s.sorties, s.parType, s.montant_restant], [a.entrees, a.sorties, a.parType, a.montant_restant]);
  assert.equal(s.categories.find((c) => c.cle === "salaires").sans_piece, 0);
  const csv = csvMois(sans);
  assert.match(csv, /Détail réservé à qui voit les salaires;-15000\.00/);
  assert.doesNotMatch(csv, /Marie Exemple|7000099999/);
});

test("lire ou importer un relevé demande aussi « salaires.voir » : le relevé montre les salaires", async () => {
  const { api, data, droitsActifs } = await demo(BANQUE);
  const compte = data.banque_comptes[0].id;
  const avant = data.banque_imports.length;
  for (const action of ["lire", "importer"]) {
    const r = await api.banqueFonction({ action, compte_id: compte, periode_demo: "2026-09" });
    assert.deepEqual([r.statut, r.corps.manque, r.corps.mouvements], [403, "salaires.voir", undefined], action);
  }
  assert.equal(data.banque_imports.length, avant);
  droitsActifs.add("salaires.voir");
  assert.equal((await api.banqueFonction({ action: "lire", compte_id: compte, periode_demo: "2026-09" })).statut, 200);
});

// La fonction ne tourne pas ici : les noms des paramètres de ses appels de droits sont comparés à ceux de la base, que l'API exige.
test("la fonction « banque » vérifie « salaires.voir » avant de lire un fichier, avec les paramètres de la base", () => {
  const lire = (f) => require("node:fs").readFileSync(require("node:path").join(__dirname, "..", f), "utf8");
  const code = lire("supabase/functions/banque/index.ts");
  const refus = code.indexOf('code: "salaires.voir"');
  assert.ok(refus > 0 && refus < code.indexOf("async function lireFichier"));
  assert.match(code, /action === "lire" \|\| action === "importer"\) \{\s+const salaires = await sb\.rpc\("a_permission"/);
  const sql = lire("docs/gestion/schema.sql") + lire("docs/gestion/migration-200-banque-option-droits.sql");
  for (const fonction of ["a_permission", "banque_peut"]) {
    const declares = sql.match(new RegExp(`function ${fonction}\\(([^)]*)\\)`))[1].split(",").map((x) => x.trim().split(/\s+/)[0]);
    const appels = [...code.matchAll(new RegExp(`rpc\\("${fonction}", \\{([^}]*)\\}`, "g"))];
    assert.ok(appels.length, fonction);
    for (const [, corps] of appels) assert.deepEqual(corps.split(",").map((x) => x.split(":")[0].trim()), declares, fonction);
  }
});

test("R408-09 : l'IA ne reçoit pas les personnes payées en salaire", async () => {
  const { promptRapprochement, preparerCandidats } = await import("../supabase/functions/banque/rapprocher.js");
  const p = promptRapprochement({ mouvements: [], candidats: preparerCandidats({}), connues: [
    { compte: "7000000001", nom_cle: "", genre: "personne", categorie: "salaires", libelle: "Personne Essai" },
    { compte: "7000000009", nom_cle: "", genre: "fournisseur", categorie: "fournitures", libelle: "Papeterie" },
  ] });
  assert.match(p.messages[0].content, /Papeterie/);
  assert.doesNotMatch(p.messages[0].content, /Personne Essai|…0001/);
});

test("R408-02 en démo : le compte d'une fiche salarié masque la ligne dès le premier virement", async () => {
  const { api, data, mois } = await demo(BANQUE);
  const m = data.banque_mouvements.find((x) => x.montant < 0 && x.contrepartie.compte && !data.banque_rapprochements.some((r) => r.mouvement_id === x.id && r.cible === "salaire") && !x.frais_de);
  data.paie_employes = [{ id: "s", entite_id: "E", nom: "Autre Nom", compte: m.contrepartie.compte.replace(/(\d{3})/, "$1-") }];
  assert.equal((await mois()).mouvements.find((x) => x.id === m.id).masque, true);
  await assert.rejects(api.banqueRpc("banque_ignorer", { p_mouvement: m.id, p_note: "" }), /salaires\.voir/);
});
