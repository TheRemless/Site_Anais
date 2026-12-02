// Banque, lot 2 (refonte de l'écran, 02.12.2026) : défauts trouvés en jouant les parcours sur bureau et à 375 px, et règles de mise en ligne.
// Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const VUE = fs.readFileSync(require.resolve("../src/gestion/js/views/banque.mjs"), "utf8");
const SUPA = fs.readFileSync(require.resolve("../src/gestion/js/store-supabase.mjs"), "utf8");

test("téléphone : un geste enregistré ferme la feuille sans « fermer sans enregistrer ? » ; elle se rouvre à jour s'il reste à expliquer", () => {
  const corps = VUE.slice(VUE.indexOf("    if (feuille) {"), VUE.indexOf("let panneauAffiche"));
  assert.match(corps, /feuille\.dataset\.signature === signature\(m\)\) return/);
  assert.match(corps, /fermerFeuille\(\);\n\s+if \(m && m\.statut !== "rapproche" && m\.statut !== "ignore"\) ouvrir\(m\.id\)/);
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
test("un service sans ligne privée se propose pour y noter la commission ; un service lointain ou payé chez nous non", async () => {
  const { fichesCandidates } = await import("../src/gestion/js/banque-fiches.mjs");
  const brut = { dossiers: [], clients: [], partenaires: [], reservations_nets: [], reservations: [{ id: "r-1", entite_id: "e", date_service: "2026-11-10", statut: "confirme", paye_sur_place: true }, { id: "r-3", entite_id: "e", date_service: "2026-11-10", statut: "confirme", paye_sur_place: false }, { id: "r-2", entite_id: "e", date_service: "2026-06-10", statut: "confirme", paye_sur_place: true }] };
  const l = fichesCandidates(brut, { cible: "commission", entites: new Set(["e"]), montant: 200, date: "2026-11-12", manquantes: true });
  assert.deepEqual(l.map((f) => [f.id, f.reservation_id, f.attendu]), [["service:r-1", "r-1", null]]);
  assert.deepEqual(fichesCandidates(brut, { cible: "commission", entites: new Set(["e"]), montant: 200, date: "2026-11-12" }), []);
});

// ---- Relecture indépendante du 02.12.2026 (18 points) et impasse vue en production ----
const CALC = () => import("../src/gestion/js/banque-calc.mjs");
const lot = (id, ...parts) => ({ lot: id, parts });
const part = (cible, cible_id, montant) => ({ cible, cible_id, montant });

test("une proposition bloquée dit pourquoi : devise, service annulé, fiche déjà rapprochée (par quel mouvement), reste trop petit", async () => {
  const { blocageProposition } = await CALC();
  const ctx = { restes: new Map([["commission:c1", 0], ["commission:c2", 2500], ["net:n1", 60000]]), parFiche: new Map([["commission:c1", [{ montant: 200, mouvement: { date: "2026-11-12" } }]]]) };
  assert.equal(blocageProposition(lot("a", part("net", "n1", 600)), ctx), null);
  const b = blocageProposition(lot("a", part("commission", "c1", 200)), ctx);
  assert.deepEqual([b.code, b.par[0].mouvement.date], ["epuise", "2026-11-12"]);
  assert.deepEqual((({ code, reste }) => [code, reste])(blocageProposition(lot("a", part("commission", "c2", 200)), ctx)), ["reste", 2500]);
  assert.equal(blocageProposition(lot("a", part("commission", "c2", 25)), { ...ctx, annule: () => true }).code, "annule");
  assert.equal(blocageProposition(lot("a", part("commission", "c1", 200)), { ...ctx, autreDevise: () => true }).code, "devise");
  // Le mouvement est déjà expliqué en partie : proposer son montant entier serait refusé.
  assert.equal(blocageProposition(lot("a", part("net", "n1", 600)), { ...ctx, resteMvt: 10000 }).code, "mouvement");
});
test("deux lignes cochées sur la même fiche : la fiche doit couvrir les deux", async () => {
  const { lotsCompatibles, resteMouvement } = await CALC();
  const restes = new Map([["commission:c1", 20000], ["commission:c2", 40000]]);
  assert.equal(lotsCompatibles([lot("a", part("commission", "c1", 200)), lot("b", part("commission", "c1", 200))], restes), false);
  assert.equal(lotsCompatibles([lot("a", part("commission", "c2", 200)), lot("b", part("commission", "c2", 200))], restes), true);
  assert.equal(restes.get("commission:c2"), 40000, "les restes de l'écran ne bougent pas");
  assert.equal(resteMouvement({ montant: -225 }, [{ montant: 200 }]), 2500);
});
test("un mouvement dont aucune proposition ne se valide est « à expliquer » ; expliquer et ignorer restent offerts", () => {
  assert.match(VUE, /lots\.every\(\(p\) => blocages\.has\(p\.lot\)\)\) Object\.assign\(m, \{ statut: "a_expliquer", bloque: true \}\)/);
  assert.match(VUE, /agit && ouvert \? section\([^\n]*formulaireExpliquer\(m\)[^\n]*ignorer\(m\)/);
});
test("clavier : ni Cmd+V, ni v maintenu, ni v sur une ligne pas encore lue ne valident", () => {
  const i = VUE.indexOf('racine.addEventListener("keydown"');
  const corps = VUE.slice(i, VUE.indexOf("const libellePartVue", i));
  assert.match(corps, /if \(e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey\) return;/);
  assert.ok(corps.indexOf("if (e.repeat) return;") < corps.indexOf("banque_valider"));
  assert.ok(corps.indexOf("if (ecran.ouvert !== m.id) return ouvrir") < corps.indexOf("banque_valider"));
});
test("le reçu d'une commission ne s'écrit qu'une fois le mouvement classé ; la correction attend « Enregistrer »", () => {
  const i = VUE.indexOf("async function enregistrer(m, parts");
  const corps = VUE.slice(i, VUE.indexOf("const texteEnregistre", i));
  assert.ok(corps.indexOf('"banque_classer"') > 0 && corps.indexOf('"banque_classer"') < corps.lastIndexOf("return finirEnregistrement(m, corrections, aNoter);"));
  assert.equal((VUE.match(/ecrireNet\(x\.ligne\.id, x\.recu/g) || []).length, 1);
  assert.match(corps, /for \(const f of defaire\) await f\(\)/);
  assert.equal((VUE.match(/corrigerCommission\(/g) || []).length, 1);
  // L'écriture est conditionnée à ce qui a été lu.
  assert.match(SUPA, /async modifierNetSi\(id, patch, lu\)[\s\S]{0,400}q\.is\(k, null\) : q\.eq\(k, lu\[k\]\)/);
});
test("démo : une fiche ne se lie qu'une fois à un mouvement, un lot refusé au milieu ne laisse rien", async () => {
  const { methodesBanque, TABLES_BANQUE } = await import("../src/gestion/js/banque-local.mjs");
  const data = Object.fromEntries(TABLES_BANQUE.map((t) => [t, []]));
  Object.assign(data, { entites: [{ id: "e", organisation_id: "o" }], reglages: { e: { devise: "THB" } }, paiements: [], documents: [], paie_fiches: [], paie_employes: [], reservations: [], reservations_nets: [{ id: "c1", entite_id: "e", commission_prevue: 400 }, { id: "c2", entite_id: "e", commission_prevue: 100 }] });
  data.banque_comptes.push({ id: "k", entite_id: "e", devise: "THB" });
  data.banque_imports.push({ id: "i", statut: "garde" });
  const mvt = (id) => ({ id, import_id: "i", compte_id: "k", entite_id: "e", organisation_id: "o", montant: 200, statut: "propose", contrepartie: {} });
  data.banque_mouvements.push(mvt("m1"), mvt("m2"), { ...mvt("m3"), montant: 400, statut: "a_expliquer" });
  data.banque_rapprochements.push({ id: "r1", lot: "a", mouvement_id: "m1", entite_id: "e", cible: "commission", cible_id: "c1", montant: 200, statut: "propose" }, { id: "r2", lot: "b", mouvement_id: "m2", entite_id: "e", cible: "commission", cible_id: "c2", montant: 200, statut: "propose" });
  const s = methodesBanque({ data: () => data, sauve() {}, uid: () => Math.random().toString(36), droit: () => true, optionPrise: () => true, utilisateur: () => ({ user_id: "u" }) });
  await assert.rejects(s.banqueRpc("banque_valider", { p_lots: ["a", "b"] }), /dépasse/);
  assert.deepEqual(data.banque_rapprochements.map((r) => r.statut), ["propose", "propose"]);
  await assert.rejects(s.banqueRpc("banque_classer", { p_mouvement: "m3", p_parts: [{ cible: "commission", cible_id: "c1", montant: 200 }, { cible: "commission", cible_id: "c1", montant: 200 }] }), /banque_rapprochements_unique/);
  assert.equal(data.banque_rapprochements.length, 2);
  await s.banqueRpc("banque_valider", { p_lots: ["a"] });
  assert.equal(data.banque_mouvements.find((m) => m.id === "m1").statut, "rapproche");
});
test("remboursement d'un partenaire : un service annulé se choisit (c'est souvent lui qui est remboursé), et se dit annulé", async () => {
  const { fichesCandidates } = await import("../src/gestion/js/banque-fiches.mjs");
  const brut = { dossiers: [{ id: "d", ref: "T-1", annule: true }], reservations: [{ id: "r", entite_id: "e", dossier_id: "d", date_service: "2026-11-10", statut: "annule", montant_vente: 1600, paye_sur_place: true }], reservations_nets: [{ id: "n", entite_id: "e", reservation_id: "r", commission_prevue: 1600 }] };
  const o = { entites: new Set(["e"]), montant: 1600, date: "2026-11-22" };
  assert.deepEqual(fichesCandidates(brut, { ...o, cible: "service" }).map((f) => [f.id, f.annule]), [["n", true]]);
  assert.deepEqual(fichesCandidates(brut, { ...o, cible: "commission" }), []);
});

// ---- Seconde relecture indépendante (13 points, sur ab81320d) ----
test("premier import du mois : les parts des autres relevés ne sont jamais gardées d'un mois sans relevé", async () => {
  const { methodesBanque, TABLES_BANQUE } = await import("../src/gestion/js/banque-local.mjs");
  const data = Object.fromEntries(TABLES_BANQUE.map((t) => [t, []]));
  Object.assign(data, { entites: [{ id: "e", organisation_id: "o" }], reglages: {}, paiements: [], reservations_nets: [], documents: [] });
  data.banque_comptes.push({ id: "k", entite_id: "e", organisation_id: "o", devise: "THB" });
  const s = methodesBanque({ data: () => data, sauve() {}, uid: () => "x", droit: () => true, optionPrise: () => true, utilisateur: () => ({ user_id: "u" }) });
  assert.equal((await s.banqueMois("k", "2026-11")).autresParts, null);
  data.banque_imports.push({ id: "i", compte_id: "k", periode: "2026-11", statut: "garde" });
  assert.deepEqual((await s.banqueMois("k", "2026-11")).autresParts, []);
  // En ligne, même règle ; l'écran ne garde rien sans relevé et relit tout après un import ou de nouvelles propositions.
  assert.match(SUPA, /if \(!imp\) autresParts = null;\s+else if \(!autresParts\)/);
  assert.match(VUE, /autres = d\.imp \? \{ cle, parts: d\.autresParts \|\| \[\] \} : null;/);
  assert.equal((VUE.match(/await charger\(\{ tout: true \}\)/g) || []).length, 2);
});
test("une fiche déjà liée au mouvement ne se propose pas deux fois ; un mouvement expliqué en partie ne s'ignore pas", async () => {
  const { blocageProposition } = await CALC();
  assert.equal(blocageProposition(lot("a", part("commission", "c1", 25)), { restes: new Map([["commission:c1", 2500]]), liees: new Set(["commission:c1"]) }).code, "liee");
  assert.match(VUE, /\|\| f\.autreDevise \|\| liee\(f\), onchange:/);
  assert.match(VUE, /valides\.length \? null : h\("button", \{ type: "button", class: "lien banque-ignorer"/);
});
test("correction passée puis classement refusé : on peut recommencer ; réseau coupé : on relit avant de défaire", () => {
  const i = VUE.indexOf("async function enregistrer(m, parts");
  const corps = VUE.slice(i, VUE.indexOf("const texteEnregistre", i));
  assert.match(corps, /if \(plan\.erreur && !\(plan\.erreur === "inchange" && n\)\) throw/);
  assert.ok(corps.indexOf("if (refusConnu(err.message)) throw err;") < corps.lastIndexOf("banqueMois(ecran.compteId"));
  assert.match(corps, /if \(err\.incertain\) throw err;\s+let remis/);
  assert.ok(corps.indexOf("defaire.push") < corps.indexOf("ecrireNet(n.id, plan.solde, n)"), "l'état d'avant se remet même si la réponse de l'écriture se perd");
});
test("changement de mois : une lecture en échec ou dépassée ne met pas un titre sur les lignes d'un autre mois", () => {
  const i = VUE.indexOf("async function changerPage(vers)");
  const corps = VUE.slice(i, VUE.indexOf("// ---- L'équation", i));
  assert.match(corps, /if \(!\(await charger\(\)\)\) return;/);
  assert.match(corps, /Object\.assign\(ecran, \{ compteId, periode \}\);/);
  assert.match(corps, /lireDroits\(\);\s+rendre\(\);/);
});
test("reprise après une coupure : une correction de service soldé déjà écrite n'est pas recalculée (le virement compterait deux fois)", async () => {
  const { planCorrection } = await import("../src/gestion/js/banque-correction.mjs");
  const n = { commission_prevue: 200, commission_recue: 200, commission_recue_le: "2026-11-01" };
  const choix = { juste: 300, motif: "erreur_saisie", partMouvement: 50, enPlus: true, date: "2026-11-20" };
  const plan = planCorrection({ montant_vente: 2000 }, n, choix);
  assert.equal(plan.solde.commission_recue, 250);
  // Le défaut : recalculé sur la ligne déjà écrite, le reçu passerait à 300.
  assert.equal(planCorrection({ montant_vente: 2000 }, { ...n, ...plan.solde }, choix).recu.commission_recue, 300);
  const i = VUE.indexOf("async function enregistrer(m, parts");
  const corps = VUE.slice(i, VUE.indexOf("const texteEnregistre", i));
  // Réponse changée entre-temps (« fait partie » au lieu de « s'ajoute ») : remise à l'état d'avant, puis nouveau calcul.
  assert.match(corps, /if \(reprise\.choix === choix\) \{[\s\S]{0,200}continue;[\s\S]{0,200}await remettreNet\(reprise\.n, reprise\.plan\);\s+n = await lireNet\(\);/);
  assert.ok(corps.indexOf("memeNet(n, { ...reprise.n, ...reprise.plan.solde })") > 0 && corps.indexOf("memeNet(n, { ...reprise.n") < corps.indexOf("planCorrection("));
  assert.match(corps, /if \(err\.conflit\) \(defaire\.splice/);
  // Après une coupure, l'état réel du mouvement est lu avant de recommencer.
  assert.ok(corps.indexOf("if (dejaClasse(d, m)) return finirEnregistrement") < corps.indexOf('"banque_classer"'));
});
test("une proposition bloquée montre « Expliquer » et « Ignorer » à côté de « Refuser » (jamais « Ignorer » sur un mouvement expliqué en partie)", () => {
  const i = VUE.indexOf("function blocProposition(");
  const corps = VUE.slice(i, VUE.indexOf("function allerExpliquer", i));
  assert.match(corps, /const issue = bloque && m\.bloque && !rang;/);
  assert.match(corps, /!issue \? null : h\("button"[^\n]*allerExpliquer/);
  assert.match(corps, /!issue \|\| validesDe\(m\)\.length \? null : h\("button"[^\n]*ignorer\(m\)/);
});
test("un avertissement qui laisse une commission à vérifier ou un enregistrement à reprendre ne part pas avec un geste sur un autre mouvement", () => {
  assert.match(VUE, /avertissements\.filter\(\(x\) => !x\.mouvement \|\| x\.mouvement === mouvement\)/);
  assert.equal((VUE.match(/aReprendre: m\.id/g) || []).length, 3, "coupure, remise en état échouée, commission corrigée sans classement");
  assert.match(VUE, /toast\(tr\(refusLisible\(err\.message \|\| String\(err\)\)\), true, err\.aReprendre \|\| null\);/);
  assert.match(VUE, /incertains\.delete\(m\.id\);\s+retirerAvertissements\(m\.id\);/);
});
