// Les jeux d'essai fictifs du dépôt (Assistant, WhatsApp, Banque) : câblage sans dépense, notation qui mord, aucune donnée réelle.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { noterTri } from "../scripts/eval-whatsapp/notes.mjs";
import { noterMouvement } from "../scripts/eval-banque/notes.mjs";

const racine = fileURLToPath(new URL("..", import.meta.url));
const jouer = (...a) => execFileSync(process.execPath, a, { cwd: racine, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const lire = (f) => JSON.parse(fs.readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8"));

test("dix cas par usage, câblés sur le vrai code", () => {
  assert.equal(lire("eval-agent/fictif/cas-agent.json").cas.length, 10);
  assert.equal(lire("eval-whatsapp/cas.json").cas.length, 10);
  assert.equal(lire("eval-banque/cas.json").cas.length, 10);
  assert.match(jouer("scripts/eval-whatsapp/run.mjs"), /10 cas, score 100\.0 %/);
  assert.match(jouer("scripts/eval-banque/run.mjs"), /100 %, 0 affirmé à tort, 0 écarté/);
  assert.match(jouer("scripts/eval-agent/run.mjs", "--mode", "oracle", "--dossier", "scripts/eval-agent/fictif"), /10 cas, score moyen 100\.0 %/);
  // Un modèle qui ne fait rien : aucune compétence, la notation mord.
  assert.match(jouer("scripts/eval-agent/run.mjs", "--mode", "vide", "--dossier", "scripts/eval-agent/fictif"), /compétence 0\.0 %/);
});

test("chaque prestation et chaque trajet inventé a sa propre référence (8 premiers caractères)", () => {
  for (const f of ["prestations", "trajets"]) {
    const l = lire(`eval-agent/fictif/catalogue/${f}.json`).map((x) => x.id.slice(0, 8));
    assert.equal(new Set(l).size, l.length);
  }
});

test("une mauvaise décision se voit", () => {
  assert.ok(noterTri({ preparer: false, motif: ["remerciement"] }, { preparer: true, motif: "demande_client" }).score < 1);
  assert.deepEqual(noterMouvement({ question: true }, "m", { propositions: [{ mouvement_id: "m", confiance: 79, parts: [] }], questions: [] }), { ok: false, affirme_a_tort: true });
});

test("aucun nom réel dans les jeux du dépôt", () => {
  const tout = ["eval-agent/fictif/cas-agent.json", "eval-agent/fictif/catalogue/partenaires.json", "eval-agent/fictif/catalogue/prestations.json", "eval-agent/fictif/catalogue/reglages.json", "eval-whatsapp/cas.json", "eval-banque/cas.json"].map((f) => JSON.stringify(lire(f))).join("\n");
  assert.doesNotMatch(tout, /ana[iï]s|nani|zwald|secret travel|vip taxi|jai tiki|@|\+66/i);
});
