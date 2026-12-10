// Retrouver un client ou un partenaire par son numéro, écrit n'importe comment (audit du 07.12.2026).
const test = require("node:test");
const assert = require("node:assert/strict");

const charger = (chemin) => import(`../src/gestion/js/${chemin}`);

test("un numéro se retrouve collé, découpé, avec le 0 national ou avec l'indicatif", async () => {
  const { ficheCorrespond } = await charger("dossiers-recherche-calc.mjs");
  const fiche = { textes: ["Zed Fictif", "+33 6 00 00 00 07"], telephones: ["+33 6 00 00 00 07"] };
  for (const q of ["+33600000007", "33600000007", "0600000007", "06 00 00 00 07", "600 000 007", "+33 6 00", "fictif 0600000007"]) assert.ok(ficheCorrespond(fiche, q), q);
  for (const q of ["0600000008", "+41600000007", "dupont"]) assert.ok(!ficheCorrespond(fiche, q), q);
});

test("l'e-mail se cherche aussi", async () => {
  const { ficheCorrespond } = await charger("dossiers-recherche-calc.mjs");
  assert.ok(ficheCorrespond({ textes: ["Zed", "zed@example.com"], telephones: [] }, "zed@example"));
});

test("partenaire : numéro local, forme internationale et guichet", async () => {
  const { ficheCorrespond, recherchePartenaire } = await charger("dossiers-recherche-calc.mjs");
  const p = { nom: "Bateaux fictifs", contact: { personne: "Lek", telephones: [{ numero: "081-000-0001" }], emails: ["lek@example.com"], guichets: [{ lieu: "Quai", telephones: ["089 000 0002"] }] } };
  const fiche = recherchePartenaire(p, (n) => `+66${n.replace(/\D/g, "").slice(1)}`);
  for (const q of ["0810000001", "+66810000001", "081 000 00 01", "0890000002", "lek@", "quai", "bateaux 0810000001"]) assert.ok(ficheCorrespond(fiche, q), q);
  assert.ok(!ficheCorrespond(fiche, "0810000003"));
});

test("affichage : un numéro collé ou découpé se lit pareil, rien d'autre n'est touché", async () => {
  const { telephoneLisible } = await charger("client-calc.mjs");
  assert.equal(telephoneLisible("+41790000000"), "+41 79 000 00 00");
  assert.equal(telephoneLisible("+41 (0)79 000 00 00"), "+41 79 000 00 00");
  assert.equal(telephoneLisible("+33600000007"), "+33 6 00 00 00 07");
  assert.equal(telephoneLisible("+66810000001"), "+66 81 000 0001");
  assert.equal(telephoneLisible("+447000000000"), "+44 7000000000");
  assert.equal(telephoneLisible("+44 7000 000000"), "+44 7000 000000");
  assert.equal(telephoneLisible("079 000 00 00"), "079 000 00 00");
  assert.equal(telephoneLisible("+41 79 000 00 00 (épouse)"), "+41 79 000 00 00 (épouse)");
  assert.equal(telephoneLisible(""), "");
  assert.equal(telephoneLisible(null), "");
});

test("zone de fichier : jamais un type MIME à l'écran", async () => {
  const { formatsTexte } = await charger("mouvement.mjs");
  assert.equal(formatsTexte(".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "CSV, TSV, TXT, XLSX");
  assert.equal(formatsTexte("application/pdf,image/png,image/jpeg,image/webp"), "PDF, PNG, JPG, WEBP");
});
