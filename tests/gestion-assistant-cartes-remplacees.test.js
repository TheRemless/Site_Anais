// Une discussion du 09.12.2026 : trois essais de l'Assistant avaient laissé trois cartes « dossier » en attente pour le même dossier,
// et la première restait validable. Seule la dernière carte se valide ; une autre date, un autre service ou un autre client ne remplace rien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dossierRemplace } from "../src/gestion/js/agent-calc.mjs";

const service = (o = {}) => ({ texte: "4 Islands en long tail boat privé", date: "2026-12-10", heure_pickup: "08:30", ...o });
const carte = (id, o = {}) => ({ id, genre: "dossier", statut: "proposee", donnees: { client: { nom: "Camille" }, services: [service()] }, ...o });

test("les trois cartes d'une même demande : seule la dernière reste validable", () => {
  const toutes = [carte("a"), carte("b"), carte("c")];
  assert.deepEqual(toutes.map((c) => dossierRemplace(c, toutes)), [true, true, false]);
});

test("la carte refaite peut changer l'heure, le lieu ou le prix : mêmes services, même jour", () => {
  const toutes = [carte("a"), carte("b", { donnees: { client: { nom: "CAMILLE " }, services: [service({ heure_pickup: "09:00", prix: 6900 })] } })];
  assert.equal(dossierRemplace(toutes[0], toutes), true);
});

test("un autre jour, un autre service ou un autre client ne remplace rien", () => {
  const base = carte("a");
  for (const autre of [
    carte("b", { donnees: { client: { nom: "Camille" }, services: [service({ date: "2026-12-11" })] } }),
    carte("b", { donnees: { client: { nom: "Camille" }, services: [service({ texte: "Transfer Lanta → Krabi" })] } }),
    carte("b", { donnees: { client: { nom: "Marie" }, services: [service()] } }),
  ])
    assert.equal(dossierRemplace(base, [base, autre]), false);
});

test("deux Camille d'hôtels ou de téléphones différents ne se remplacent pas ; un hôtel ou un numéro inconnu d'un côté ne les sépare pas", () => {
  const avec = (id, client) => carte(id, { donnees: { client: { nom: "Camille", ...client }, services: [service()] } });
  const a = avec("a", { hotel: "Lanta Cottage" });
  assert.equal(dossierRemplace(a, [a, avec("b", { hotel: "Royal Lanta" })]), false);
  const t = avec("a", { telephone: "+66 81 234 5678" });
  assert.equal(dossierRemplace(t, [t, avec("b", { telephone: "+66 81 999 0000" })]), false);
  assert.equal(dossierRemplace(a, [a, avec("b", { hotel: "lanta cottage" })]), true, "même hôtel, casse différente");
  assert.equal(dossierRemplace(a, [a, avec("b", {})]), true, "hôtel inconnu sur la plus récente");
  assert.equal(dossierRemplace(t, [t, avec("b", { telephone: "0066812345678" })]), false, "formats différents du même numéro : prudence, rien n'est bloqué à tort");
});

test("la plus récente doit reprendre tous les services de l'ancienne", () => {
  const deux = carte("a", { donnees: { client: { nom: "Camille" }, services: [service(), service({ texte: "Transfer", date: "2026-12-11" })] } });
  const un = carte("b");
  assert.equal(dossierRemplace(deux, [deux, un]), false, "la plus récente n'a que la moitié");
  assert.equal(dossierRemplace(un, [un, deux]), true, "la plus récente en a plus : elle remplace");
});

test("une carte écartée ne remplace rien ; une carte déjà validée la remplace (pas de second dossier)", () => {
  const a = carte("a");
  assert.equal(dossierRemplace(a, [a, carte("b", { statut: "ecartee" })]), false);
  assert.equal(dossierRemplace(a, [a, carte("b", { statut: "validee" })]), true);
});

test("seule une carte en attente peut être remplacée, jamais une plus ancienne que celle qui la suit à l'envers", () => {
  const a = carte("a", { statut: "validee" });
  assert.equal(dossierRemplace(a, [a, carte("b")]), false, "déjà validée : rien à bloquer");
  const b = carte("b");
  assert.equal(dossierRemplace(b, [carte("a"), b]), false, "la plus ancienne ne remplace pas la plus récente");
});

test("sans nom de client, sans service ou sans jour : jamais remplacée (pas de devinette) ; une course collée non plus", () => {
  const sansNom = carte("a", { donnees: { client: { nom: "" }, services: [service()] } });
  assert.equal(dossierRemplace(sansNom, [sansNom, { ...sansNom, id: "b" }]), false);
  const sansService = carte("a", { donnees: { client: { nom: "Camille" }, services: [] } });
  assert.equal(dossierRemplace(sansService, [sansService, { ...sansService, id: "b" }]), false);
  const course = carte("a", { donnees: { client: { nom: "Camille" }, course: { texte: "x" } } });
  assert.equal(dossierRemplace(course, [course, { ...course, id: "b" }]), false);
  assert.equal(dossierRemplace(carte("z"), []), false);
});

test("l'écran retire la carte remplacée de « Tout valider », du bouton et de la validation", () => {
  const src = readFileSync(new URL("../src/gestion/js/views/agent.mjs", import.meta.url), "utf8");
  assert.match(src, /!aCompleter\(c\) && !avertissementsDe\(c\)\.length && !dossierRemplace\(c, toutes\)/);
  assert.match(src, /if \(dossierDepasse\(c\)\) \(corps\.push\(.*Remplacée par une carte plus récente\.[\s\S]*?\(action = null\)\)/);
  assert.match(src, /c\.genre === "dossier" && dossierDepasse\(c\)\) r = \{ ok: false/);
  assert.match(src, /\$\{marqueFil\(\)\}\$\{dossierDepasse\(c\)\}/);
});
