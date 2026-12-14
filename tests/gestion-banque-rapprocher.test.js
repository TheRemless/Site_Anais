// Module Banque : rapprochement (règles du code, contrôle de la réponse de Claude), lecture d'un relevé PDF remise dans la grille de
// l'export, et logique de l'écran (statuts, lot sûr, lien vers la fiche de salaire, synthèse du mois, export CSV).
// Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");

const R = () => import("../supabase/functions/banque/rapprocher.js");
const PDF = () => import("../supabase/functions/banque/pdf.js");
const REL = () => import("../supabase/functions/banque/releve.js");
const CALC = () => import("../src/gestion/js/banque-calc.mjs");

const CATEGORIES = [{ cle: "frais_bancaires", libelle: "Frais bancaires" }, { cle: "honoraires_fiduciaire", libelle: "Honoraires fiduciaire" }, { cle: "salaires", libelle: "Salaires" }, { cle: "divers", libelle: "Divers" }];
const mvt = (id, montant, contrepartie = {}, extra = {}) => ({ id, rang: Number(id.slice(1)), date: "2026-03-10", heure: "10:00", code: montant > 0 ? "IORSDT" : "IORSWT", description: "essai", montant, contrepartie, ...extra });

async function candidats() {
  const { preparerCandidats } = await R();
  return preparerCandidats({
    paiements: [
      { id: "p1", entite_id: "e2", entreprise: "Agence", date: "2026-03-08", montant: 1500, moyen: "especes", dossier: "D-1", client: "Client Un", client_id: "c1" },
      { id: "p2", entite_id: "e2", entreprise: "Agence", date: "2026-03-09", montant: 250, moyen: "especes", dossier: "D-2", client: "Client Deux", client_id: "c2" },
      { id: "p3", entite_id: "e2", entreprise: "Agence", date: "2026-03-09", montant: 150, moyen: "especes", dossier: "D-3", client: "Client Trois", client_id: "c3" },
      { id: "p4", entite_id: "e2", entreprise: "Agence", date: "2026-03-01", montant: 600, moyen: "virement", dossier: "D-4", client: "Client Quatre", client_id: "c4" },
    ],
    nets: [{ id: "n1", entite_id: "e1", partenaire: "Bateaux Essai", partenaire_id: "pa1", prestation: "Tour", dossier: "D-5", date_service: "2026-03-06", net_prevu: 1000, net_paye: 1000, paye_le: "2026-03-06" }],
    commissions: [{ id: "n2", entite_id: "e1", partenaire: "Bateaux Essai", partenaire_id: "pa1", prestation: "Tour", dossier: "D-6", date_service: "2026-03-02", commission_prevue: 300 }],
    deja: new Map([["paiement:p4", 60000]]),
  });
}

test("candidats : références courtes, montant libre, cible déjà rapprochée en entier écartée", async () => {
  const c = await candidats();
  assert.deepEqual(c.P.map((p) => p.ref), ["P1", "P2", "P3"]);
  assert.equal(c.parRef.get("N1").id, "n1");
  assert.equal(c.parId.get("n2").ref, "C1");
  assert.equal(c.P[0].libreC, 150000);
});

test("règles : frais en dépense, client connu, partenaire reconnu par le numéro de sa fiche ; le reste part à l'IA", async () => {
  const { reglesDuCode } = await R();
  const c = await candidats();
  const mouvements = [
    mvt("m1", 1500, { banque: "014", compte: "7000000001" }),
    mvt("m2", -1000, { compte: "7000000002", nom: "PERSONNE PHYSIQUE" }),
    mvt("m3", -5, { frais: true }, { frais_de: "m2" }),
    mvt("m4", 400, { banque: "014", compte: "7000000009" }),
    mvt("m5", -3500, { compte: "7000000003", nom: "CABINET ESSAI" }),
  ];
  const connues = [
    { banque: "014", compte: "7000000001", nom_cle: "", genre: "client", client_id: "c1", categorie: "", libelle: "" },
    { banque: "", compte: "7000000003", nom_cle: "", genre: "fiduciaire", categorie: "", libelle: "Cabinet" },
  ];
  const { propositions, restants } = reglesDuCode({ mouvements, candidats: c, connues, comptesPartenaires: [{ partenaire_id: "pa1", partenaire: "Bateaux Essai", chiffres: "0017000000002" }], categories: CATEGORIES });
  const par = Object.fromEntries(propositions.map((p) => [p.mouvement_id, p]));
  assert.deepEqual(par.m1.parts.map((x) => [x.type, x.cible_id, x.montant]), [["paiement", "p1", 1500]]);
  assert.match(par.m1.parts[0].libelle, /Client Un · D-1 · paiement du 08\.03\.2026/);
  assert.deepEqual(par.m2.parts.map((x) => [x.type, x.cible_id]), [["net", "n1"]]);
  assert.equal(par.m2.apprendre.partenaire_id, "pa1");
  assert.deepEqual(par.m3.parts.map((x) => [x.type, x.categorie, x.montant]), [["depense", "frais_bancaires", 5]]);
  assert.equal(par.m3.origine, "regle");
  assert.deepEqual(par.m5.parts.map((x) => [x.type, x.categorie]), [["depense", "honoraires_fiduciaire"]]);
  assert.deepEqual(restants.map((m) => m.id), ["m4"]);
});

test("réponse de l'IA : plusieurs parts acceptées, références inventées, mauvais sens, somme trop forte et cible prise deux fois écartées", async () => {
  const { validerRapprochement } = await R();
  const c = await candidats();
  const mouvements = [mvt("m1", 400), mvt("m2", -200), mvt("m3", 300), mvt("m4", 100), mvt("m5", 250)].map((m, i) => ({ ...m, ref: `M${i + 1}` }));
  const valeur = {
    propositions: [
      { mouvement: "M1", parts: [{ type: "paiement", cible: "P2", montant: 250, categorie: "" }, { type: "paiement", cible: "P3", montant: 150, categorie: "" }], genre: "associe", confiance: 85, raison: "Deux paiements en espèces, compte 7000000099." },
      { mouvement: "M2", parts: [{ type: "paiement", cible: "P1", montant: 200, categorie: "" }], genre: "", confiance: 50, raison: "sens faux" },
      { mouvement: "M3", parts: [{ type: "commission", cible: "C9", montant: 300, categorie: "" }], genre: "partenaire", confiance: 60, raison: "inventée" },
      { mouvement: "M4", parts: [{ type: "apport", cible: "", montant: 150, categorie: "" }], genre: "associe", confiance: 30, raison: "trop" },
      { mouvement: "M5", parts: [{ type: "paiement", cible: "P2", montant: 250, categorie: "" }], genre: "client", confiance: 70, raison: "déjà pris par M1" },
      { mouvement: "M9", parts: [], genre: "", confiance: 0, raison: "" },
    ],
    questions: [{ mouvements: ["M4", "M99"], question: "À qui est le compte 7000000099 ?", choix: ["Un client", "L'associée"] }, { mouvements: [], question: "Rien", choix: [] }],
  };
  const v = validerRapprochement(valeur, { mouvements, candidats: c, categories: CATEGORIES });
  assert.equal(v.propositions.length, 1);
  assert.deepEqual(v.propositions[0].parts.map((p) => [p.cible_id, p.montant]), [["p2", 250], ["p3", 150]]);
  assert.equal(v.propositions[0].raison.includes("7000000099"), false, "aucun numéro de compte complet n'est gardé");
  assert.deepEqual(v.ecartes.map((e) => e.raison).sort(), ["cible", "cible_deja_prise", "mouvement", "question", "sens", "somme"]);
  assert.equal(v.questions.length, 1);
  assert.deepEqual(v.questions[0].mouvements, ["m4"]);
  assert.equal(v.questions[0].question, "À qui est le compte … ?");
});

test("appel : Claude Opus 5.5, sortie JSON imposée, repli en cas de refus, prompt mis en cache ; refus et coupure lus avant le contenu", async () => {
  const { parametresAppel, promptRapprochement, lireReponse, ligneJournal } = await R();
  const c = await candidats();
  const p = promptRapprochement({ mouvements: [{ ...mvt("m1", 400, { compte: "7000000009" }), ref: "M1" }], candidats: c, categories: CATEGORIES, devise: "THB", periode: "2026-03" });
  assert.match(p.messages[0].content, /M1 \| 2026-03-10 10:00 \| \+400\.00 \| IORSDT \| compte …0009/);
  assert.ok(!p.messages[0].content.includes("7000000009"), "le compte part masqué");
  const a = parametresAppel(p);
  assert.equal(a.model, "claude-opus-5-5");
  assert.equal(a.output_config.format.type, "json_schema");
  assert.equal(a.fallbacks, "default");
  assert.equal(a.system[0].cache_control.type, "ephemeral");
  assert.equal("thinking" in a, false);
  assert.deepEqual(lireReponse({ stop_reason: "refusal", content: [] }), { ok: false, statut: "refus" });
  assert.deepEqual(lireReponse({ stop_reason: "max_tokens", content: [] }), { ok: false, statut: "coupe" });
  assert.deepEqual(lireReponse({ stop_reason: "end_turn", content: [{ type: "text", text: "{\"propositions\":[],\"questions\":[]}" }] }).valeur, { propositions: [], questions: [] });
  const j = ligneJournal({ userId: "u", entiteId: "e", usage: "banque", statut: "ok", message: { model: "claude-opus-5-5", usage: { input_tokens: 1_000_000, output_tokens: 100_000 } }, dureeMs: 12 });
  assert.equal(j.cout_estime_usd, 6);
  assert.equal(j.usage, "banque");
});

test("PDF : la lecture de Claude revient dans la grille de l'export et passe les mêmes contrôles", async () => {
  const { grilleDepuisPdf, parametresPdf } = await PDF();
  const { lireReleve, controlerReleve, bloquants } = await REL();
  const lu = {
    nom: "SOCIETE ESSAI", numero: "111-1-11123-4", type: "Savings", devise: "THB", periode: "03/2026", demande_le: "01/04/2026", solde_debut: "1,000.00", solde_fin: "1,695.00",
    total_retraits: { nombre: 2, montant: "1,005.00" }, total_depots: { nombre: 1, montant: "1,700.00" },
    mouvements: [
      { date: "02/03/2026 09:10", code: "IORSDT", description: "014-7000000001", retrait: "", depot: "1,700.00", taxe: "0.00", solde: "2,700.00", canal: "-" },
      { date: "06/03/2026 10:02", code: "IORSWT", description: "TR to 7000000002 ESSAI 20260306005000000001", retrait: "1,000.00", depot: "", taxe: "0.00", solde: "1,700.00", canal: "Krungthai Business" },
      { date: "06/03/2026 10:02", code: "IORSFE", description: "Transaction Fee", retrait: "5.00", depot: "", taxe: "0.00", solde: "1,695.00", canal: "Krungthai Business" },
    ],
  };
  const r = lireReleve(grilleDepuisPdf(lu));
  assert.deepEqual(r.mouvements.map((m) => m.montant), [170000, -100000, -500]);
  assert.deepEqual(bloquants(controlerReleve(r, { compte: { numero: "111-1-11123-4", devise: "THB" } })), []);
  // Une ligne mal recopiée fait échouer les contrôles : rien n'est enregistré.
  lu.mouvements[1].retrait = "1,100.00";
  assert.ok(bloquants(controlerReleve(lireReleve(grilleDepuisPdf(lu)), { compte: { numero: "111-1-11123-4", devise: "THB" } })).length > 0);
  const p = parametresPdf("JVBERi0=", "claude-opus-5-5");
  assert.equal(p.messages[0].content[0].type, "document");
});

test("écran : lot sûr, lien vers la fiche de salaire (contrat avec le module Salaires), CSV sans formule", async () => {
  const { propositionsParMouvement, lotsSurs, lienSalaire, csvMois, syntheseMois, compteParStatut } = await CALC();
  const rp = [
    { mouvement_id: "m1", lot: "l1", statut: "propose", confiance: 92, cible: "paiement", montant: 100 },
    { mouvement_id: "m1", lot: "l2", statut: "propose", confiance: 40, cible: "apport", montant: 100 },
    { mouvement_id: "m2", lot: "l3", statut: "propose", confiance: 70, cible: "net", montant: 50 },
    { mouvement_id: "m3", lot: "l4", statut: "valide", cible: "depense", montant: 5, categorie: "frais_bancaires", libelle: "=SOMME(A1)" },
  ];
  const par = propositionsParMouvement(rp);
  assert.deepEqual(par.get("m1").map((l) => l.lot), ["l1", "l2"]);
  assert.deepEqual(lotsSurs(par), ["l1"]);
  assert.equal(lienSalaire({ id: "abc-1", date: "2026-11-30", montant: -15000 }), "#/salaires/nouveau?mouvement=abc-1&date=2026-11-30&montant=15000");
  assert.equal(lienSalaire({ id: "x", date: "2026-11-30", montant: -1234.5 }), "#/salaires/nouveau?mouvement=x&date=2026-11-30&montant=1234.50");
  assert.equal(lienSalaire({ id: "x", date: "2026-11-30", montant: -15000 }, 5), "#/salaires/nouveau?mouvement=x&date=2026-11-30&montant=15000&frais=5");
  const mouvements = [
    { id: "m1", rang: 1, date: "2026-03-01", heure: "10:00", description: "dépôt", montant: 100, solde: 100, statut: "propose" },
    { id: "m3", rang: 2, date: "2026-03-02", heure: "10:00", description: "frais", montant: -5, solde: 95, statut: "rapproche" },
  ];
  const csv = csvMois({ mouvements, rapprochements: rp, categories: CATEGORIES });
  assert.ok(csv.startsWith("﻿"));
  assert.match(csv, /;'=SOMME\(A1\);Frais bancaires/);
  assert.match(csv, /;-5\.00;95\.00;/, "un montant négatif reste un nombre");
  const s = syntheseMois({ imp: { solde_debut: 0, solde_fin: 95 }, mouvements, rapprochements: rp, depenses: [{ categorie: "frais_bancaires", montant: 5, moyen: "banque", piece: null }, { categorie: "divers", montant: 20, moyen: "especes", piece: null }], categories: CATEGORIES });
  assert.equal(s.restant, 1);
  assert.equal(s.pret, false);
  assert.deepEqual(s.categories.map((c) => [c.cle, c.sans_piece]), [["divers", 1], ["frais_bancaires", 0]]);
  assert.deepEqual(compteParStatut(mouvements), { rapproche: 1, propose: 1, a_expliquer: 0, ignore: 0 });
});

test("refus : une proposition déjà refusée n'est refaite ni par les règles ni par l'IA, et le prompt la cite", async () => {
  const { reglesDuCode, validerRapprochement, promptRapprochement, cleRefus } = await R();
  const c = await candidats();
  const connues = [{ banque: "014", compte: "7000000001", nom_cle: "", genre: "client", client_id: "c1", categorie: "", libelle: "" }];
  const refusees = new Set([cleRefus("m1", "paiement", "p1")]);
  const r = reglesDuCode({ mouvements: [mvt("m1", 1500, { banque: "014", compte: "7000000001" })], candidats: c, connues, categories: CATEGORIES, refusees });
  assert.equal(r.propositions.length, 0);
  assert.deepEqual(r.restants.map((m) => m.id), ["m1"]);
  assert.equal(r.utilise.size, 0, "un paiement non proposé reste libre");
  const mouvements = [{ ...mvt("m1", 1500), ref: "M1" }];
  const v = validerRapprochement({ propositions: [{ mouvement: "M1", parts: [{ type: "paiement", cible: "P1", montant: 1500, categorie: "" }], genre: "client", confiance: 90, raison: "" }], questions: [] }, { mouvements, candidats: c, categories: CATEGORIES, refusees });
  assert.deepEqual(v.ecartes.map((e) => e.raison), ["deja_refusee"]);
  assert.match(promptRapprochement({ mouvements, candidats: c, categories: CATEGORIES, refusees }).messages[0].content, /DÉJÀ REFUSÉ PAR LA PERSONNE[^\n]*\nM1 : paiement P1/);
});

test("règles : le numéro du partenaire est cherché dans chaque numéro de sa fiche, pas seulement le dernier", async () => {
  const { reglesDuCode } = await R();
  const c = await candidats();
  const r = reglesDuCode({ mouvements: [mvt("m2", -1000, { compte: "7000000002" })], candidats: c, comptesPartenaires: [{ partenaire_id: "pa1", chiffres: "0017000000002 0812345678" }], categories: CATEGORIES });
  assert.deepEqual(r.propositions.map((p) => p.parts[0].cible_id), ["n1"]);
});

test("PDF : le sceau de la lecture ne vaut que pour la même clé, le même fichier et la même grille", async () => {
  const { sceller } = await import("../supabase/functions/banque/secret.js");
  const cle = require("node:crypto").randomBytes(32).toString("base64");
  const a = await sceller(cle, "empreinte|[[\"a\"]]");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(await sceller(cle, "empreinte|[[\"a\"]]"), a);
  assert.notEqual(await sceller(cle, "empreinte|[[\"b\"]]"), a);
  assert.notEqual(await sceller(require("node:crypto").randomBytes(32).toString("base64"), "empreinte|[[\"a\"]]"), a);
});

// ---- Relecture de la PR 407 (01.12.2026) ---------------------------------------------------------------------------------------------
test("R407-04 : un net et une commission de la même réservation se comptent à part ; la commission reste candidate", async () => {
  const { preparerCandidats, dejaRapproche, validerRapprochement } = await R();
  const deja = dejaRapproche([{ cible: "net", cible_id: "r1", montant: "1000.00" }, { cible: "paiement", cible_id: "p1", montant: 100 }, { cible: "salaire", cible_id: null, montant: 50 }]);
  assert.deepEqual([...deja], [["net:r1", 100000], ["paiement:p1", 10000]]);
  const c = preparerCandidats({
    nets: [{ id: "r1", entite_id: "e1", partenaire: "Bateaux Essai", partenaire_id: "pa1", net_prevu: 1000, net_paye: 1000 }],
    commissions: [{ id: "r1", entite_id: "e1", partenaire: "Bateaux Essai", partenaire_id: "pa1", commission_prevue: 300 }],
    deja,
  });
  assert.equal(c.N.length, 0, "le net payé en entier n'est plus candidat");
  assert.deepEqual(c.C.map((x) => [x.id, x.libreC]), [["r1", 30000]], "la commission de la même réservation reste candidate");
  // Dans une même réponse, le net pris ne retire rien à la commission de la même réservation.
  const c2 = preparerCandidats({
    nets: [{ id: "r2", entite_id: "e1", net_prevu: 500 }],
    commissions: [{ id: "r2", entite_id: "e1", commission_prevue: 500 }],
  });
  const mouvements = [{ ...mvt("m1", -500), ref: "M1" }, { ...mvt("m2", 500), ref: "M2" }];
  const v = validerRapprochement({ propositions: [
    { mouvement: "M1", parts: [{ type: "net", cible: "N1", montant: 500, categorie: "" }], genre: "", confiance: 70, raison: "" },
    { mouvement: "M2", parts: [{ type: "commission", cible: "C1", montant: 500, categorie: "" }], genre: "", confiance: 70, raison: "" },
  ], questions: [] }, { mouvements, candidats: c2, categories: CATEGORIES });
  assert.equal(v.propositions.length, 2);
});

test("R407-06 : sans contrepartie lue, la description part au prompt avec ses numéros masqués", async () => {
  const { promptRapprochement, masquerNumeros } = await R();
  const c = await candidats();
  const m = { ...mvt("m1", -900, {}, { description: "CHQ 4567890 VIR 123-4-56789-0 CARTE 4111 1111 1111 1234 REF 12345" }), ref: "M1" };
  const texte = promptRapprochement({ mouvements: [m], candidats: c, categories: CATEGORIES, devise: "THB", periode: "2026-03" }).messages[0].content;
  for (const brut of ["4567890", "123-4-56789-0", "4111 1111 1111 1234"]) assert.ok(!texte.includes(brut), `${brut} ne part pas en clair`);
  assert.match(texte, /CHQ …90 VIR …7890 CARTE …1234 REF 12345/);
  assert.equal(masquerNumeros("Dépôt 400 le 3"), "Dépôt 400 le 3", "les petits nombres restent");
});

test("R409-10 : la démonstration suit les règles de la base (ligne ignorée, dépense rapprochée, réponse unique, annulation)", async () => {
  const { methodesBanque } = await import("../src/gestion/js/banque-local.mjs");
  let n = 0;
  const ligne = (id, montant, rang) => ({ id, import_id: "i1", compte_id: "c1", organisation_id: "o1", entite_id: "e1", rang, date: "2026-11-02", montant, statut: "a_expliquer", contrepartie: {}, description: "essai", empreinte: `x${rang}` });
  const data = {
    entites: [{ id: "e1", organisation_id: "o1" }],
    banque_comptes: [{ id: "c1", entite_id: "e1", organisation_id: "o1", devise: "THB", actif: true }],
    banque_imports: [{ id: "i1", compte_id: "c1", entite_id: "e1", statut: "garde", periode: "2026-11" }],
    banque_mouvements: [ligne("m1", -5, 1), ligne("m2", 400, 2), ligne("m3", -5, 3)],
    banque_rapprochements: [], banque_questions: [{ id: "q1", entite_id: "e1", import_id: "i1", mouvements: ["m1"], statut: "ouverte" }],
    banque_categories: [{ organisation_id: "o1", cle: "frais_bancaires", actif: true, ordre: 1 }], banque_depenses: [], banque_contreparties: [],
  };
  const droits = new Set(["banque.voir", "banque.rapprocher", "finances.voir"]);
  const B = methodesBanque({ data: () => data, sauve: () => {}, uid: () => `id${++n}`, droit: (e, c) => droits.has(c), optionPrise: () => true, utilisateur: () => ({ user_id: "u1" }) });
  await B.banqueRpc("banque_classer", { p_mouvement: "m1", p_parts: [{ cible: "depense", categorie: "frais_bancaires" }] });
  const dep = data.banque_depenses[0];
  await assert.rejects(B.banqueRpc("banque_classer", { p_mouvement: "m3", p_parts: [{ cible: "depense", cible_id: dep.id }] }), /tout son montant/, "R407-03 : une dépense de 5 n'explique pas deux mouvements");
  await assert.rejects(B.banqueRpc("banque_depense_enregistrer", { p: { id: dep.id, date: dep.date, montant: 7, categorie: "frais_bancaires" } }), /rapprochée/, "R407-03 : montant figé");
  await B.banqueRpc("banque_ignorer", { p_mouvement: "m2", p_note: "" });
  await assert.rejects(B.banqueRpc("banque_classer", { p_mouvement: "m2", p_parts: [{ cible: "apport", montant: 400 }, { cible: "autre", montant: 9999 }] }), /ignoré/, "R407-01 : ligne ignorée");
  data.banque_rapprochements.push({ id: "v", mouvement_id: "m2", entite_id: "e1", cible: "autre", montant: 9999, statut: "valide" }, { id: "p", lot: "L", mouvement_id: "m2", entite_id: "e1", cible: "autre", montant: 1, statut: "propose" });
  await assert.rejects(B.banqueRpc("banque_refuser", { p_lots: ["L"] }), /dépassent/, "R407-01 : recalcul d'une ligne ignorée");
  data.banque_rapprochements = data.banque_rapprochements.filter((r) => r.mouvement_id !== "m2");
  droits.delete("finances.voir");
  await assert.rejects(B.banqueRpc("banque_repondre", { p_question: "q1", p_reponse: "Oui" }), /finances\.voir/, "R407-08 : droit");
  droits.add("finances.voir");
  await B.banqueRpc("banque_repondre", { p_question: "q1", p_reponse: "Oui" });
  await assert.rejects(B.banqueRpc("banque_repondre", { p_question: "q1", p_reponse: "Non" }), /répondue/, "R407-08 : réponse unique");
  await B.banqueRpc("banque_import_annuler", { p_import: "i1" });
  assert.ok(dep.annule_le, "R407-02 : annuler le relevé annule la dépense créée par sa validation");
});

test("Migration 360 : la case « Remplacer » dit que ce qui est fait est gardé, en français et en anglais", () => {
  const fs = require("node:fs");
  const lire = (f) => fs.readFileSync(require("node:path").resolve(__dirname, "..", f), "utf8");
  assert.match(lire("src/gestion/js/views/banque.mjs"), /reimport\.valeurs\.reprise \? tr\("Remplacer le relevé déjà importé pour ce mois\. Les rapprochements, les lignes ignorées et les notes sont gardés[^\n]*: tr\("Remplacer le relevé déjà importé pour ce mois\. Les dépenses créées depuis ce relevé sont annulées/);
  assert.match(lire("src/gestion/js/i18n-en-banque.mjs"), /Matches, ignored lines and notes are kept/);
});

test("R409-09 : une date AAAA-MM-JJ et un montant à groupes de trois chiffres restent intacts ; comptes et longs numéros masqués", async () => {
  const { masquerNumeros } = await R();
  assert.equal(masquerNumeros("VIR 2026-11-02 1 250 000 THB"), "VIR 2026-11-02 1 250 000 THB");
  assert.equal(masquerNumeros("Loyer 15 000.00 du 2026-12-01"), "Loyer 15 000.00 du 2026-12-01");
  assert.equal(masquerNumeros("CHQ 4567890 VIR 123-4-56789-0 TEL 081-234-5678"), "CHQ …90 VIR …7890 TEL …5678");
  assert.equal(masquerNumeros("REF 123456"), "REF 123456", "six chiffres collés restent");
});

test("R407-07 : une proposition de l'IA reste sous le seuil du lot sûr et n'en fait jamais partie", async () => {
  const { validerRapprochement, SEUIL_SUR, CONFIANCE_IA_MAX } = await R();
  const { propositionsParMouvement, lotsSurs } = await CALC();
  assert.ok(CONFIANCE_IA_MAX < SEUIL_SUR);
  const c = await candidats();
  const v = validerRapprochement({ propositions: [{ mouvement: "M1", parts: [{ type: "paiement", cible: "P1", montant: 1500, categorie: "" }], genre: "client", confiance: 99, raison: "" }], questions: [] },
    { mouvements: [{ ...mvt("m1", 1500), ref: "M1" }], candidats: c, categories: CATEGORIES });
  assert.ok(v.propositions[0].confiance < SEUIL_SUR, "la confiance de l'IA est plafonnée sous le seuil");
  // Une ligne « ia » déjà en base avec 95 (avant la correction) n'entre pas non plus dans le lot.
  const par = propositionsParMouvement([
    { mouvement_id: "m1", lot: "l1", statut: "propose", confiance: 95, origine: "ia", cible: "paiement", montant: 10 },
    { mouvement_id: "m2", lot: "l2", statut: "propose", confiance: 90, origine: "contrepartie", cible: "paiement", montant: 10 },
  ]);
  assert.deepEqual(lotsSurs(par, 80), ["l2"]);
});

test("R407-09 et R407-10 : la fonction « banque » remplace un relevé en une transaction et lit ses listes page par page", () => {
  const src = require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../supabase/functions/banque/index.ts"), "utf8");
  assert.match(src, /rpc\("banque_import_remplacer"/);
  // R465-B03 : remplacer un relevé qui note le paiement d'un service dont la personne ne voit pas les nets est refusé, avec sa raison.
  assert.match(src, /an\.error\.code === "42501"[^\n]*"nets_invisibles"/);
  assert.match(require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../src/gestion/js/views/banque.mjs"), "utf8"), /nets_invisibles: N_\(/);
  // R465-D01 : deux gestes au même instant sur le relevé, la personne apprend qu'elle peut recommencer.
  assert.match(src, /\["40P01", "40001"\]\.includes\(an\.error\.code\)\) return json\(\{ erreur: "occupe" \}, 409\)/);
  assert.match(require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../src/gestion/js/views/banque.mjs"), "utf8"), /occupe: RELEVE_OCCUPE/);
  assert.doesNotMatch(src, /update\(\{ statut: "remplace"/, "plus de bascule en plusieurs écritures");
  assert.match(src, /toutLire\(\(\) => sb\.from\("paiements"\)/);
  assert.match(src, /toutLire\(\(\) => sb\.from\("reservations_nets"\)/);
  assert.match(src, /toutLire\(\(\) => admin\.from\("banque_mouvements"\)\.select\("id, empreinte[^\n]*\.in\("date"/, "empreintes connues : jours du fichier seulement, page par page");
  assert.doesNotMatch(src, /\.limit\(2000\)|\.limit\(3000\)/);
  assert.match(src, /dejaRapproche\(/);
});
