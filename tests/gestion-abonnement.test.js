// Abonnement d'une agence (lot V6) : statuts, dates, bandeau, encaissement, liste de l'éditeur, démonstration. La base se vérifie à part
// (docs/gestion/verif-abonnement.mjs) ; ici, la logique pure et son accord avec le SQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as C from "../src/gestion/js/abonnement-calc.mjs";
import { abonnementDemo, agencesInventees } from "../src/gestion/js/abonnement-demo.mjs";
import { EN } from "../src/gestion/js/i18n-en.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const SQL = ["250-statut-organisation", "251-lecture-seule", "252-abonnement", "253-editeur-agences"].map((n) => lire(`docs/gestion/migration-${n}.sql`));

test("les passages et les statuts de l'écran sont ceux de la base", () => {
  const corps = SQL[0].match(/function statut_passage_permis[\s\S]*?\$\$([\s\S]*?)\$\$/)[1];
  const base = Object.fromEntries([...corps.matchAll(/when '(\w+)' then p_vers (?:in \(([^)]*)\)|= ('\w+'))/g)].map((m) => [m[1], (m[2] || m[3]).split(",").map((x) => x.trim().replace(/'/g, ""))]));
  assert.deepEqual(base, C.PASSAGES);
  assert.deepEqual(C.STATUTS.map((s) => s.id).sort(), Object.keys(C.PASSAGES).sort());
  for (const s of C.STATUTS) {
    assert.equal(C.peutEcrire(s.id), ["essai", "actif", "impaye"].includes(s.id));
    for (const g of C.gestesDe(s.id)) if (g.vers && g.vers !== s.id) assert.ok(C.PASSAGES[s.id].includes(g.vers), `${s.id} : ${g.id}`);
  }
});

test("chaque alerte et chaque tri de la base a son nom à l'écran", () => {
  const codes = [...SQL[3].match(/array_remove\(array\[([\s\S]*?)\], null\)/)[1].matchAll(/then '(\w+)' end/g)].map((m) => m[1]);
  assert.deepEqual(codes.sort(), Object.keys(C.ALERTES).sort());
  assert.deepEqual([...SQL[3].match(/v_tri not in \(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), C.TRIS.map((t) => t.id).sort());
});

test("échéance suivante : fin de mois, année bissextile, changement d'année", () => {
  assert.equal(C.echeanceSuivante("2027-01-31"), "2027-02-28");
  assert.equal(C.echeanceSuivante("2028-01-31"), "2028-02-29");
  assert.equal(C.echeanceSuivante("2026-12-05"), "2027-01-05");
  assert.equal(C.echeanceSuivante("2028-02-29", "an"), "2029-02-28");
  assert.equal(C.echeanceSuivante(null), null);
});

const A = (champs) => C.lireAbonnement({ hors_cycle: false, statut: "essai", jour: "2027-03-05", administre: true, ouverte: true, ecrit: true, ...champs });
test("bandeau : dates, seuils 7, 3 et 1, et à qui il parle", () => {
  const essai = (fin, administre = true) => C.bandeauAbonnement(A({ essai_fin: fin, administre }));
  assert.equal(essai("2027-03-13"), null, "huit jours avant : rien");
  assert.equal(essai("2027-03-12").valeurs.n, 7);
  const le = (jour) => C.bandeauAbonnement(A({ essai_fin: "2027-03-12", jour })).niveau;
  assert.equal(le("2027-03-05"), le("2027-03-08"), "masqué à 7 jours, il reste masqué à 4");
  assert.notEqual(le("2027-03-08"), le("2027-03-09"), "il revient à 3 jours");
  assert.notEqual(le("2027-03-09"), le("2027-03-11"), "et la veille");
  assert.equal(essai("2027-03-06").valeurs.quand, "demain");
  assert.equal(essai("2027-03-05").valeurs.quand, "aujourd'hui");
  assert.equal(essai("2027-03-06", false), null, "l'employé ne voit pas l'avis d'essai");
  assert.equal(C.bandeauAbonnement(A({ statut: "actif", prochaine_echeance: null })), null);
  assert.equal(C.bandeauAbonnement(A({ statut: "impaye", grace_fin: "2027-03-30" })).masquable, true);
  assert.equal(C.bandeauAbonnement(A({ statut: "impaye", grace_fin: "2027-03-08" })).masquable, false, "les sept derniers jours ne se masquent pas");
  const lecture = C.bandeauAbonnement(A({ statut: "lecture_seule", administre: false }));
  assert.ok(lecture && !lecture.masquable, "toute l'équipe sait que rien ne s'enregistre");
});
test("l'écran « accès suspendu » : seulement une agence que la base dit suspendue", () => {
  assert.equal(C.accesSuspendu(C.lireAbonnement({ hors_cycle: false, statut: "suspendu", ouverte: false })), true);
  // Zwald (éditrice), base sans la migration (null), compte sans organisation (null), erreur lue comme null, agence en lecture seule, réponse incomplète.
  for (const r of [{ hors_cycle: true }, null, undefined, {}, { statut: "suspendu", ouverte: false }, { hors_cycle: false, statut: "lecture_seule", ouverte: true }, { hors_cycle: false, statut: "suspendu" }, { hors_cycle: false, statut: "suspendu", ouverte: true }]) assert.equal(C.accesSuspendu(C.lireAbonnement(r)), false, JSON.stringify(r));
});
test("l'organisation éditrice et une base sans la migration : rien", () => {
  assert.equal(C.lireAbonnement({ hors_cycle: true }), null);
  assert.equal(C.lireAbonnement(null), null);
  assert.equal(C.bandeauAbonnement(null), null);
});

test("encaissement : partiel, remboursement, virgule, refus", () => {
  const f = (x) => C.encaissementDepuisFormulaire({ recu_le: "2027-03-04", montant: "1'250,5", devise: "chf", moyen: "Virement", reference: "", echeance: "", ...x }, "2027-03-05");
  assert.deepEqual(f().valeurs, { recu_le: "2027-03-04", montant: 1250.5, devise: "CHF", moyen: "Virement", reference: "", echeance: null });
  assert.equal(f({ montant: "-20" }).valeurs.montant, -20);
  assert.equal(f({ montant: "0" }).champ, "montant");
  assert.equal(f({ montant: "abc" }).champ, "montant");
  assert.equal(f({ montant: "" }).champ, "montant");
  assert.equal(f({ devise: "" }).champ, "devise");
  assert.equal(f({ moyen: " " }).champ, "moyen");
  assert.equal(f({ recu_le: "2027-03-20" }).champ, "recu_le");
  assert.equal(f({ echeance: "2027-03-01" }).champ, "echeance");
  assert.equal(f({ montant: "-20", echeance: "2027-04-05" }).champ, "echeance", "un remboursement ne pose pas d'échéance");
});
test("échéance inchangée : partiel, ancien règlement, jamais pour une échéance plus tardive", () => {
  const f = { prochaine_echeance: "2027-06-01" };
  for (const e of [null, "2026-07-01", "2027-06-01"]) assert.equal(C.echeanceInchangee({ echeance: e }, f), true, String(e));
  assert.equal(C.echeanceInchangee({ echeance: "2027-06-02" }, f), false);
  for (const e of [null, "2027-06-02"]) assert.equal(C.echeanceInchangee({ echeance: e }, { prochaine_echeance: null }), false, "aucune échéance avant : rien à dire");
});
test("encaissement qui contredit la formule : à confirmer, jamais refusé", () => {
  const b = { montant: 100, devise: "EUR", periode: "mois" };
  const e = (montant, echeance, devise = "EUR", formule = b) => C.ecartEncaissement({ montant, devise, echeance }, formule, "2027-03-05");
  assert.equal(e(100, "2027-04-05"), null);
  assert.equal(e(100, "2027-04-10"), null, "quelques jours offerts");
  assert.equal(e(30, null), null, "un règlement partiel sans échéance");
  assert.equal(e(-50, null), null);
  assert.equal(e(1, "2028-03-05", "EUR", { montant: null }), null, "aucun montant réglé : rien à comparer");
  assert.deepEqual(e(1, "2028-03-05").valeurs, { du: 1200, montant: 1 });
  assert.equal(e(1200, "2028-03-05"), null);
  assert.deepEqual(e(100, "2027-04-05", "CHF").valeurs, { attendue: "EUR", devise: "CHF" });
  assert.equal(e(900, "2028-03-05", "EUR", { montant: 900, devise: "EUR", periode: "an" }), null);
});

function demo({ agence = false, adresse = "", profil = { plateforme: true, nom: "Éditeur", organisation_id: "ed" } } = {}) {
  const data = { organisations: [{ id: "ed", nom: "Éditrice" }], profils: [], plateforme_reglages: {} };
  return { data, ...abonnementDemo({ donnees: () => data, utilisateur: () => profil, orgEditrice: "ed", jour: () => "2027-03-05", sauve() {}, agence, parametres: new URLSearchParams(adresse) }) };
}
test("démonstration : 500 agences, pages complètes, l'éditrice absente et non suspendable", async () => {
  const D = demo({ adresse: "agences=500" });
  const vus = new Set();
  for (let d = 0; d < 500; d += 50) for (const l of (await D.editeurAgences({ tri: "echeance", decalage: d, limite: 50 })).lignes) vus.add(l.id);
  assert.equal(vus.size, 500);
  assert.equal((await D.editeurAgences({ recherche: "éditrice" })).total, 0);
  for (const s of ["suspendu", "lecture_seule", "impaye"]) await assert.rejects(D.editeurChangerStatut("ed", s), /hors du cycle/);
  assert.deepEqual(await D.monAbonnement(), { hors_cycle: true });
});
test("démonstration : un compte ordinaire n'a aucun geste d'éditeur", async () => {
  const D = demo({ profil: { plateforme: false, organisation_id: "ed" } });
  for (const g of ["editeurAgences", "editeurAgence", "editeurChangerStatut", "editeurRetablir", "editeurReglerAbonnement", "editeurAbonnementDefauts", "editeurNoterEncaissement", "editeurAnnulerEncaissement"]) await assert.rejects(D[g]("demo-cliente-1"), /éditeur/);
});
test("démonstration : encaisser deux fois le même, annuler, suspendre, rétablir", async () => {
  const D = demo();
  const id = "demo-cliente-4";
  assert.equal((await D.editeurAgence(id)).statut, "impaye");
  const e = { recu_le: "2027-03-05", montant: 10, devise: "EUR", moyen: "Virement", echeance: "2027-04-05" };
  assert.equal(await D.editeurNoterEncaissement(id, "p1", e), "actif");
  await D.editeurNoterEncaissement(id, "p1", e);
  assert.equal((await D.editeurAgence(id)).encaissements.length, 1);
  assert.equal(await D.editeurChangerStatut(id, "suspendu", "essai"), "suspendu");
  assert.equal(await D.editeurNoterEncaissement(id, "p2", e), "suspendu", "un encaissement ne lève pas une suspension");
  assert.equal(await D.editeurRetablir(id), "actif");
  await assert.rejects(D.editeurAnnulerEncaissement("p1", ""), /pourquoi/);
  await assert.rejects(D.editeurNoterEncaissement(id, "p3", { ...e, montant: -5 }), /remboursement/);
  await assert.rejects(D.editeurReglerAbonnement(id, { montant: 5 }), /devise/);
});
test("démonstration : deux encaissements annulés dans les deux ordres rendent l'échéance de départ", async () => {
  for (const ordre of [["a", "b"], ["b", "a"]]) {
    const D = demo(), id = "demo-cliente-4", depart = (await D.editeurAgence(id)).abonnement.prochaine_echeance;
    const e = { recu_le: "2027-03-05", montant: 10, devise: "EUR", moyen: "Virement" };
    await D.editeurNoterEncaissement(id, "a", { ...e, echeance: "2027-04-05" });
    await D.editeurNoterEncaissement(id, "b", { ...e, echeance: "2027-05-05" });
    // Un ancien règlement saisi après coup ne fait pas reculer l'échéance.
    await D.editeurNoterEncaissement(id, "vieux", { ...e, echeance: "2027-03-06" });
    assert.equal((await D.editeurAgence(id)).abonnement.prochaine_echeance, "2027-05-05");
    await D.editeurAnnulerEncaissement("vieux", "essai");
    await D.editeurAnnulerEncaissement(ordre[0], "essai");
    assert.equal((await D.editeurAgence(id)).abonnement.prochaine_echeance, ordre[0] === "a" ? "2027-05-05" : "2027-04-05");
    await D.editeurAnnulerEncaissement(ordre[1], "essai");
    assert.equal((await D.editeurAgence(id)).abonnement.prochaine_echeance, depart);
  }
});
test("démonstration de l'agence : l'adresse choisit l'état, la lecture seule refuse d'écrire", async () => {
  const profil = { super_admin: true, organisation_id: "ed" };
  const ouverte = demo({ agence: true, profil });
  assert.equal(C.bandeauAbonnement(C.lireAbonnement(await ouverte.monAbonnement())), null, "sans paramètre, aucun bandeau devant un prospect");
  assert.doesNotThrow(() => ouverte.verrouAbonnement());
  assert.throws(() => demo({ agence: true, profil, adresse: "abonnement=lecture_seule" }).verrouAbonnement(), /lecture seule/);
  assert.equal(demo({ agence: true, profil, adresse: "abonnement=suspendu" }).abonnementFerme(), true);
});

test("aucun prix au départ, aucun nom de prestataire de paiement", () => {
  for (const a of agencesInventees(30, "2027-03-05")) assert.deepEqual([a.abonnement.formule, a.abonnement.montant, a.abonnement.devise], [null, null, null]);
  for (const t of [...SQL, ...["abonnement-calc", "abonnement-demo", "views/abonnement", "views/editeur-agences", "views/bandeau-abonnement", "i18n-en-abonnement"].map((f) => lire(`src/gestion/js/${f}.mjs`))]) assert.doesNotMatch(t, /stripe|paddle|paypal|lemon ?squeezy|twint/i);
});
test("chaque texte des écrans a son anglais, avec les mêmes valeurs", () => {
  for (const f of ["abonnement-calc", "abonnement-demo", "views/abonnement", "views/editeur-agences", "views/bandeau-abonnement"])
    for (const m of lire(`src/gestion/js/${f}.mjs`).matchAll(/(?:\btr|\bN_)\(\s*"((?:[^"\\]|\\.)*)"/g)) {
      const cle = JSON.parse(`"${m[1]}"`);
      assert.ok(cle in EN, `sans anglais : ${cle}`);
      assert.deepEqual((EN[cle].match(/\{\w+\}/g) || []).sort(), (cle.match(/\{\w+\}/g) || []).sort(), cle);
    }
});
