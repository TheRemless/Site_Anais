// Banque, lot 2 (refonte de l'écran, 02.12.2026) : défauts trouvés en jouant les parcours sur bureau et à 375 px, et règles de mise en ligne.
// Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");
const SUPA = fs.readFileSync(require.resolve("../src/gestion/js/store-supabase.mjs"), "utf8");

test("téléphone : la feuille ouverte se redessine avec l'écran (après « Valider », elle ne propose plus ce qui est fait)", () => {
  assert.match(VUE, /if \(feuille\) \{[\s\S]{0,220}feuille\.replaceChildren\(contenuPanneau\(m\)\)/);
});
test("un geste refusé ne redessine rien : la saisie en cours reste", () => {
  const i = VUE.indexOf("async function agir(travail, succes) {");
  const corps = VUE.slice(i, VUE.indexOf("// ---- En-tête", i));
  assert.match(corps, /if \(fait\) \{\s+rendre\(\);/);
  assert.equal((corps.match(/rendre\(\)/g) || []).length, 1);
});
test("en ligne, aucun geste sans base : ni pièce par mouvement, ni phrase, ni dossier du mois", () => {
  assert.match(SUPA, /capacites: \{ justificatifs: false, phrase: false \}/);
  assert.match(VUE, /capacite\("phrase"\) \? section\(tr\("Dites ce que c'est"\)/);
  assert.match(VUE, /!capacite\("justificatifs"\) \? null : section\(tr\("Justificatif"\)/);
  assert.match(VUE, /capacite\("justificatifs"\) \? dossierFiduciaire\(\) : null/);
});
test("natures proposées = natures que la base accepte (migration 216), chacune dans son sens", async () => {
  const { NATURES, NOM_CIBLE, naturesDuSens } = await import("../src/gestion/js/banque-justif.mjs");
  const { TYPES_PART } = await import("../src/gestion/js/banque-calc.mjs");
  const sql = fs.readFileSync(require.resolve("../docs/gestion/migration-216-banque-natures.sql"), "utf8");
  const base = new Set([.../check \(cible in \(([^)]*)\)\)/.exec(sql)[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
  assert.deepEqual([...new Set(Object.values(NATURES).map((n) => n.cible))].sort(), [...base].sort());
  for (const c of base) assert.ok(NOM_CIBLE[c] && TYPES_PART[c], c);
  assert.ok(naturesDuSens(100).includes("pret_recu") && !naturesDuSens(100).includes("pret_rembourse"));
  assert.ok(naturesDuSens(-100).includes("rembourse_client") && naturesDuSens(-100).includes("erreur") && naturesDuSens(100).includes("erreur"));
});
test("un service sans ligne privée se propose pour y noter la commission ; un service lointain non", async () => {
  const { fichesCandidates } = await import("../src/gestion/js/banque-fiches.mjs");
  const brut = { dossiers: [], clients: [], partenaires: [], reservations_nets: [], reservations: [{ id: "r-1", entite_id: "e", date_service: "2026-11-10", statut: "confirme" }, { id: "r-2", entite_id: "e", date_service: "2026-06-10", statut: "confirme" }] };
  const l = fichesCandidates(brut, { cible: "commission", entites: new Set(["e"]), montant: 200, date: "2026-11-12", manquantes: true });
  assert.deepEqual(l.map((f) => [f.id, f.reservation_id, f.attendu]), [["service:r-1", "r-1", null]]);
  assert.deepEqual(fichesCandidates(brut, { cible: "commission", entites: new Set(["e"]), montant: 200, date: "2026-11-12" }), []);
});
