// Banque : propositions mal aiguillées (constats de la session Fiduciaire, 02.12.2026). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const MOD = () => import("../supabase/functions/banque/rapprocher.js");
const INDEX = fs.readFileSync(require.resolve("../supabase/functions/banque/index.ts"), "utf8");
const commission = (id, prevue, x = {}) => ({ id, devise: "THB", entite_id: "e", partenaire_id: "pa", partenaire: "Essai", prestation: "Sortie", date_service: "2026-11-10", commission_prevue: prevue, ...x });
const mvt = (id, montant, date = "2026-11-20") => ({ id, rang: 1, date, montant, description: "", contrepartie: { compte: "9990002222" } });
const connues = [{ banque: "", compte: "9990002222", genre: "partenaire", partenaire_id: "pa" }];
const jouer = async (mouvements, commissions, deja = []) => {
  const { preparerCandidats, reglesDuCode, dejaRapproche } = await MOD();
  const candidats = preparerCandidats({ devise: "THB", commissions, deja: dejaRapproche(deja) });
  const r = reglesDuCode({ mouvements, candidats, connues, categories: [] });
  return { p: r.propositions.map((x) => [x.mouvement_id, x.parts[0].cible_id, x.parts[0].montant, x.confiance]), restants: r.restants.map((m) => m.id) };
};

test("un service annulé, ou d'un dossier annulé, n'est plus candidat", async () => {
  const { serviceActif } = await MOD();
  assert.deepEqual([{ statut: "confirme", dossiers: { annule: false } }, { statut: "confirme", dossiers: null }, { statut: "annule" }, { statut: "confirme", dossiers: { annule: true } }, null].map(serviceActif), [true, true, false, false, false]);
  assert.match(INDEX, /\.filter\(\(n: any\) => serviceActif\(n\.reservations\)\)/);
  assert.match(INDEX, /reservations!inner\(statut, [^"]*dossiers\(ref, annule\)\)/);
});
test("cas réel : deux virements de 200 du même partenaire, une commission annulée de 200 et une de 400 : les deux vont sur celle de 400", async () => {
  const { p, restants } = await jouer([mvt("m1", 200), mvt("m2", 200)], [commission("c400", 400)]);
  assert.deepEqual(p, [["m1", "c400", 200, 75], ["m2", "c400", 200, 75]]);
  assert.deepEqual(restants, []);
});
test("second passage : une fiche déjà proposée à un autre virement, pas encore validée, n'est pas redonnée", async () => {
  const c = [commission("c1", 200)];
  assert.equal((await jouer([mvt("m2", 200)], c)).p.length, 1);
  const attente = { mouvement_id: "m1", cible: "commission", cible_id: "c1", montant: 200, statut: "propose" };
  assert.deepEqual((await jouer([mvt("m2", 200)], c, [attente])).p, []);
  // Deux propositions concurrentes du même mouvement sur la même fiche ne comptent qu'une fois.
  const { dejaRapproche } = await MOD();
  assert.equal(dejaRapproche([attente, { ...attente, montant: 150 }, { mouvement_id: "m0", cible: "commission", cible_id: "c1", montant: 50, statut: "valide" }]).get("commission:c1"), 25000);
});
test("plusieurs virements : rien si deux fiches ou deux groupes conviennent, si la somme n'est pas exacte, ou si c'est trop loin", async () => {
  assert.deepEqual((await jouer([mvt("m1", 200), mvt("m2", 200)], [commission("a", 400), commission("b", 400)])).p, []);
  assert.deepEqual((await jouer([mvt("m1", 200), mvt("m2", 200), mvt("m3", 200)], [commission("a", 400)])).p, []);
  assert.deepEqual((await jouer([mvt("m1", 200), mvt("m2", 150)], [commission("a", 400)])).p, []);
  assert.deepEqual((await jouer([mvt("m1", 200, "2026-09-01"), mvt("m2", 200)], [commission("a", 400)])).p, []);
});
test("le solde rapproché avant le versement noté : la sortie du versement désigne la fiche", async () => {
  const { montantsReconnus } = await MOD();
  assert.deepEqual(montantsReconnus(40000, 60000, 40000), [20000, 20000, 40000]);
  assert.deepEqual(montantsReconnus(25000, 60000, 60000), [25000, 35000]);
});
test("les parts d'une même proposition s'ajoutent, une proposition devenue impossible à valider ne compte pas", async () => {
  const { dejaRapproche } = await MOD();
  const part = (lot, montant, x = {}) => ({ mouvement_id: "m1", lot, cible: "commission", cible_id: "c1", montant, statut: "propose", ...x });
  // Deux parts de 100 du même lot sur une fiche de 200 : la fiche est prise en entier.
  assert.equal(dejaRapproche([part("a", 100), part("a", 100)]).get("commission:c1"), 20000);
  assert.deepEqual((await jouer([mvt("m2", 200)], [commission("c1", 200)], [part("a", 100), part("a", 100)])).p, []);
  // Deux lots concurrents du même mouvement : le plus grand seul.
  assert.equal(dejaRapproche([part("a", 100), part("a", 100), part("b", 150)]).get("commission:c1"), 20000);
  // Le mouvement est déjà validé sur la fiche pour 50 : sa vieille proposition ne bloque plus le reste.
  assert.equal(dejaRapproche([part("v", 50, { statut: "valide" }), part("a", 200)]).get("commission:c1"), 5000);
  // Toutes les parts validées sont lues, celles sans fiche aussi (« autre ») : elles disent ce qui reste du mouvement.
  assert.match(INDEX, /select\("id, mouvement_id, lot, cible, cible_id, montant, statut, banque_mouvements\(montant\)"\)\.in\("statut", \["valide", "propose"\]\)\.eq\(/);
});
test("réglé en partie : la consigne dit les montants sans les répéter", async () => {
  const { preparerCandidats, promptRapprochement, dejaRapproche } = await MOD();
  const texte = (extra, deja = []) => {
    const candidats = preparerCandidats({ devise: "THB", commissions: [commission("c1", 600, extra)], deja: dejaRapproche(deja) });
    return promptRapprochement({ mouvements: [], candidats }).messages[0].content;
  };
  assert.match(texte({ commission_recue: 250 }), /\(réglé en partie : 250\.00 déjà noté et pas encore rapproché, solde 350\.00\)/);
  assert.match(texte({ commission_recue: 400 }, [{ mouvement_id: "m0", cible: "commission", cible_id: "c1", montant: 200, statut: "valide" }]), /\(réglé en partie : un versement de 200\.00 ou de 400\.00 la désigne\)/);
});
test("une proposition que l'écran bloque ne retient pas la fiche", async () => {
  const mvtM1 = { banque_mouvements: { montant: 400 } };
  const attente = { mouvement_id: "m1", lot: "a", cible: "commission", cible_id: "c1", montant: 400, statut: "propose", ...mvtM1 };
  const c = [commission("c1", 400)];
  assert.deepEqual((await jouer([mvt("m2", 400)], c, [attente])).p, []);
  // 100 de m1 classés en « autre » : la proposition de 400 dépasse le reste de m1, la fiche revient à m2.
  const autre = { mouvement_id: "m1", lot: "b", cible: "autre", cible_id: null, montant: 100, statut: "valide", ...mvtM1 };
  assert.deepEqual((await jouer([mvt("m2", 400)], c, [attente, autre])).p, [["m2", "c1", 400, 90]]);
  // La fiche a reçu 200 d'un autre virement : la proposition de 400 ne tient plus, les 200 restants se proposent.
  const ailleurs = { mouvement_id: "m0", lot: "z", cible: "commission", cible_id: "c1", montant: 200, statut: "valide" };
  assert.deepEqual((await jouer([mvt("m2", 200)], c, [attente, ailleurs])).p, [["m2", "c1", 200, 90]]);
});
test("un virement en partie classé ne se propose que pour son reste", async () => {
  const { resteDesMouvements } = await MOD();
  const classe = [{ mouvement_id: "m1", cible: "autre", montant: 100, statut: "valide" }, { mouvement_id: "m3", cible: "autre", montant: 50, statut: "valide" }, { mouvement_id: "m2", cible: "autre", montant: 90, statut: "propose" }];
  assert.deepEqual(resteDesMouvements([mvt("m1", 300), mvt("m2", 200), mvt("m3", -50)], classe).map((m) => [m.id, m.montant]), [["m1", 200], ["m2", 200]]);
  assert.deepEqual(resteDesMouvements([mvt("m1", -300)], classe).map((m) => m.montant), [-200]);
  assert.deepEqual((await jouer(resteDesMouvements([mvt("m1", 300), mvt("m2", 300)], classe), [commission("c", 500)])).p, [["m1", "c", 200, 75], ["m2", "c", 300, 75]]);
  assert.match(INDEX, /const mouvements = resteDesMouvements\(/);
});
test("une proposition bloquée par une seule de ses fiches n'en retient aucune", async () => {
  const { preparerCandidats, dejaRapproche, cleCible } = await MOD();
  const part = (cible_id, montant) => ({ mouvement_id: "m1", lot: "a", cible: "commission", cible_id, montant, statut: "propose", banque_mouvements: { montant: 800 } });
  const libres = (deja, extra = {}) => preparerCandidats({ devise: "THB", commissions: [commission("c1", 500), commission("c2", 300)], deja: dejaRapproche(deja), ...extra }).C.map((c) => [c.id, c.libreC / 100]);
  // Les deux fiches sont retenues tant que la proposition tient.
  assert.deepEqual(libres([part("c1", 500), part("c2", 300)]), []);
  // c1 réglée par un autre virement : la proposition est bloquée, c2 redevient libre.
  assert.deepEqual(libres([part("c1", 500), part("c2", 300), { mouvement_id: "m0", lot: "z", cible: "commission", cible_id: "c1", montant: 500, statut: "valide" }]), [["c2", 300]]);
  // Une part sur un service annulé, ou sur une fiche d'une autre devise : pareil.
  assert.deepEqual(libres([part("c9", 500), part("c2", 300)], { annulees: [cleCible("commission", "c9")] }), [["c1", 500], ["c2", 300]]);
  assert.deepEqual(libres([part("c3", 500), part("c2", 300)], { commissions: [commission("c2", 300), commission("c3", 500, { devise: "CHF" })] }), [["c2", 300]]);
  assert.match(INDEX, /deja: dejaMap,\s+annulees,/);
});

test("la part d'un virement déjà validée sur une fiche ne se repropose pas sur la même fiche", async () => {
  const { couplesValides, cleRefus } = await MOD();
  assert.deepEqual(couplesValides([{ mouvement_id: "m1", cible: "commission", cible_id: "c", statut: "valide" }, { mouvement_id: "m2", cible: "commission", cible_id: "c", statut: "propose" }, { mouvement_id: "m3", cible: null, cible_id: null, statut: "valide" }]), [cleRefus("m1", "commission", "c")]);
  assert.match(INDEX, /const interdits = new Set\(\[\.\.\.dejaRefusees, \.\.\.couplesValides\(deja\.data \|\| \[\]\)\]\);/);
  assert.match(INDEX, /reglesDuCode\(\{[^}]*refusees: interdits \}\)/);
});
