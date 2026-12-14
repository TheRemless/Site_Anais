// Genres de service créés par l'agence (src/gestion/js/genres-service-calc.mjs) : champs demandés, champs imprimés, voucher et empreinte.
const test = require("node:test");
const assert = require("node:assert/strict");

const charger = () => import("../src/gestion/js/genres-service-calc.mjs");
const defs = [
  { cle: "niveau", libelle: "Niveau", type: "texte", sur_documents: true },
  { cle: "palmes", libelle: "Taille de palmes", type: "nombre", sur_documents: false },
  { cle: "passeport", libelle: "Passport no", type: "texte", sur_documents: true },
];
const reglages = { genres_service: [{ cle: "g_plonge", nom: "Plongée", base: "activite", champs: ["niveau", "palmes"], requis: ["niveau", "inconnu"] }, { cle: "pas une clé", nom: "x" }, { cle: "g_vide00", nom: " " }] };

test("les genres mal formés sont ignorés, les champs requis font partie des champs demandés", async () => {
  const g = await charger();
  const liste = g.genresService(reglages);
  assert.equal(liste.length, 1);
  assert.deepEqual(liste[0].requis, ["niveau"]);
  assert.equal(liste[0].unite, "pp");
  assert.match(g.nouvelleCleGenre(liste), /^g_[a-z0-9]{6}$/);
});

test("un champ de genre ne se montre que pour lui ; un champ général partout ; une valeur saisie jamais cachée", async () => {
  const g = await charger();
  const genres = g.genresService(reglages);
  const [plongee] = genres;
  assert.equal(g.champVisible(defs[0], genres, null), false);
  assert.equal(g.champVisible(defs[0], genres, plongee), true);
  assert.equal(g.champVisible(defs[2], genres, plongee), true);
  assert.equal(g.champVisible(defs[0], genres, null, "PADI"), true);
  assert.deepEqual(g.manquantsDuGenre(defs, genres, plongee, {}).map((d) => d.cle), ["niveau"]);
  assert.deepEqual(g.manquantsDuGenre(defs, genres, plongee, { niveau: "PADI" }), []);
  assert.deepEqual(g.manquantsDuGenre(defs, genres, null, {}), []);
});

test("le genre vient de la réservation, sinon du tarif ; « aucun » le retire", async () => {
  const g = await charger();
  const genres = g.genresService(reglages);
  const tarif = { details: { genre: "g_plonge" } };
  assert.equal(g.genreDeService(genres, {}, tarif).cle, "g_plonge");
  assert.equal(g.genreDeService(genres, { details: { genre: "aucun" } }, tarif), null);
  assert.equal(g.genreDeService(genres, null, null), null);
});

test("seuls les champs cochés « voucher » s'impriment, une ligne chacun, et se relisent tels quels", async () => {
  const g = await charger();
  const genres = g.genresService(reglages);
  const texte = g.texteChampsVoucher(defs, genres, genres[0], { niveau: "Open water\nPADI", palmes: 42, passeport: "X: 123" }, (d, v) => v);
  assert.equal(texte, "Niveau: Open water PADI\nPassport no: X: 123");
  assert.deepEqual(g.lignesChampsVoucher(texte), [["Niveau", "Open water PADI"], ["Passport no", "X: 123"]]);
  assert.deepEqual(g.lignesChampsVoucher(undefined), []);
});

test("la confirmation de réservation imprime les champs de l'agence avant les remarques", async () => {
  const { champsBooking } = await import("../src/gestion/js/taxi-calc.mjs");
  const champs = champsBooking({ supplements: [["Niveau", "PADI"]], remarques: "Hello", t: (c) => c });
  const i = champs.findIndex((c) => c.cle === "NIVEAU");
  assert.equal(champs[i].valeur, "PADI");
  assert.equal(champs[champs.length - 1].cle, "b_remarques");
  assert.ok(i < champs.length - 1);
});

test("l'empreinte d'un voucher ne change pas sans champ imprimé, et change avec lui", async () => {
  const { empreinteVoucher } = await import("../src/gestion/js/operations-calc.mjs");
  const base = { libelle: "Dive", details: {} };
  const avant = empreinteVoucher({ reservation: base });
  assert.equal(empreinteVoucher({ reservation: { ...base, details: { champs_voucher: "" } } }), avant);
  assert.notEqual(empreinteVoucher({ reservation: { ...base, details: { champs_voucher: "Niveau: PADI" } } }), avant);
});

test("un champ obligatoire partout reste montré ; un genre supprimé n'est plus proposé mais retient ses champs", async () => {
  const g = await charger();
  const genres = g.genresService({ genres_service: [{ cle: "g_plonge", nom: "Plongée", champs: ["niveau"], supprime: true }] });
  assert.equal(g.champVisible({ cle: "niveau", obligatoire: true }, genres, null), true);
  assert.equal(g.champVisible({ cle: "niveau" }, genres, null), false);
  assert.deepEqual(g.genresProposes(genres), []);
  assert.equal(g.genreDeService(genres, { details: { genre: "g_plonge" } }, null), null);
});

test("un champ d'un genre supprimé se libère en le cochant ailleurs ou en le redemandant partout", async () => {
  const g = await charger();
  const supprimes = [{ cle: "g_plonge", nom: "Plongée", champs: ["niveau", "palmes"], requis: ["niveau"], supprime: true }];
  assert.deepEqual(g.retenusParLesSupprimes(supprimes, [{ champs: ["niveau"] }]).map((x) => [x.champs, x.requis]), [[["palmes"], []]]);
  assert.deepEqual(g.retenusParLesSupprimes(supprimes, [{ champs: ["niveau"] }], ["palmes"]), []);
});

test("une copie de service ne reprend que des valeurs que la base acceptera", async () => {
  const { champsACopier } = await import("../src/gestion/js/champs-calc.mjs");
  const d = (cle, extra = {}) => ({ objet: "reservation", cle, libelle: cle, type: "texte", choix: [], ...extra });
  const defs = [d("niveau"), d("ancien", { masque_le: "2026-12-01" }), d("taille", { type: "liste", choix: ["S", "M"] })];
  assert.deepEqual(champsACopier(defs, "reservation", { niveau: "PADI", ancien: "x", taille: "XL" }), { niveau: "PADI" });
  assert.equal(champsACopier([...defs, d("passeport", { obligatoire: true })], "reservation", { niveau: "PADI" }), null);
  assert.equal(champsACopier(defs, "reservation", { ancien: "x" }), null);
});
