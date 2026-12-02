// Défauts 4 et 5 de la Banque relevés en production le 01.12.2026 (fonction « banque »). Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");

const R = () => import("../supabase/functions/banque/rapprocher.js");

test("défaut 4 : une proposition des règles du code porte l'entreprise de sa fiche (sans elle, le détail est masqué à tous)", async () => {
  const { preparerCandidats, reglesDuCode } = await R();
  const candidats = preparerCandidats({
    paiements: [{ id: "p1", entite_id: "e2", date: "2026-03-08", montant: 1500, client_id: "c1", client: "Client Un", dossier: "D-1" }],
    nets: [{ id: "n1", entite_id: "e1", partenaire_id: "pa1", partenaire: "Bateaux Essai", date_service: "2026-03-06", net_prevu: 1000 }],
    commissions: [{ id: "n2", entite_id: "e3", partenaire_id: "pa1", partenaire: "Bateaux Essai", date_service: "2026-03-02", commission_prevue: 200 }],
  });
  const mvt = (id, montant, contrepartie) => ({ id, rang: 1, date: "2026-03-10", montant, description: "essai", contrepartie });
  const { propositions } = reglesDuCode({
    mouvements: [mvt("m1", 1500, { compte: "7000000001" }), mvt("m2", -1000, { compte: "7000000002" }), mvt("m3", 200, { compte: "7000000002" })],
    candidats,
    connues: [{ compte: "7000000001", genre: "client", client_id: "c1" }],
    comptesPartenaires: [{ partenaire_id: "pa1", partenaire: "Bateaux Essai", chiffres: "7000000002" }],
  });
  const par = Object.fromEntries(propositions.map((p) => [p.mouvement_id, p.parts[0]]));
  assert.deepEqual([par.m1.cible_entite_id, par.m2.cible_entite_id, par.m3.cible_entite_id], ["e2", "e1", "e3"]);
});

test("défaut 5 : un compte reconnu par la fiche d'un partenaire est donné à l'IA comme connu", async () => {
  const { preparerCandidats, promptRapprochement } = await R();
  const candidats = preparerCandidats({});
  const { messages } = promptRapprochement({
    mouvements: [{ ref: "M1", date: "2026-11-22", montant: 200, contrepartie: { compte: "1230005907" } }],
    candidats,
    comptesPartenaires: [{ partenaire_id: "pa1", partenaire: "Bateaux Essai", chiffres: "001 1230005907" }],
  });
  const texte = messages[0].content;
  assert.match(texte, /CONTREPARTIES CONNUES\n(.*\n)*compte …5907 = partenaire \(Bateaux Essai, numéro de sa fiche\)/);
  assert.ok(!texte.includes("1230005907"), "le numéro complet ne part pas");
});

test("défaut 5, revue : un compte dont seuls les quatre derniers chiffres ressemblent à une fiche n'est pas annoncé connu", async () => {
  const { preparerCandidats, promptRapprochement } = await R();
  const { messages } = promptRapprochement({
    mouvements: [{ ref: "M1", date: "2026-11-22", montant: 200, contrepartie: { compte: "9990005907" } }],
    candidats: preparerCandidats({}),
    comptesPartenaires: [{ partenaire_id: "pa1", partenaire: "Bateaux Essai", chiffres: "1230005907" }],
  });
  assert.ok(!messages[0].content.includes("numéro de sa fiche"));
});

test("défaut 5, revue : seules les questions dont toutes les lignes sont parties à l'IA se ferment", () => {
  const fs = require("node:fs");
  const index = fs.readFileSync(require.resolve("../supabase/functions/banque/index.ts"), "utf8");
  assert.match(index, /if \(statutIa === "ok"\) \{\n\s+const envoyes = new Set\(restants\.slice\(0, MAX_MOUVEMENTS_IA\)/);
  assert.match(index, /q\.mouvements\.every\(\(m: string\) => envoyes\.has\(m\)\)/);
});
