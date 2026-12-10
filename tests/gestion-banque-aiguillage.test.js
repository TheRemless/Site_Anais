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
  assert.match(INDEX, /select\("id, mouvement_id, lot, cible, cible_id, montant, statut"\)/);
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
