// Lot C, point 4 (vague 2 du 29.11.2026, migration 139) : notes internes dans le fil. Table à part (whatsapp_notes) : jamais envoyées,
// jamais lues par l'IA (tri, réponse préparée, résumé, Assistant) ni exportées vers le client, qui lisent whatsapp_messages. Rejoué dans la
// démo à 1440 : la note s'ajoute par le menu « … », s'affiche dans le fil à son heure avec son auteur, arrive dans un second onglet, et son
// auteur l'efface. verif-whatsapp-notes.mjs contrôle la base (droits, appel direct, auteur posé par la base).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const tousLesFichiers = (dossier) => fs.readdirSync(dossier, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tousLesFichiers(path.join(dossier, e.name)) : [path.join(dossier, e.name)]));

test("lot C4 : aucune fonction serveur ni module de l'IA ne lit whatsapp_notes", () => {
  const racine = new URL("../", import.meta.url).pathname;
  const lecteurs = [...tousLesFichiers(path.join(racine, "supabase/functions")), ...tousLesFichiers(path.join(racine, "src/gestion/js")).filter((f) => /agent|assistant/.test(path.basename(f)))]
    .filter((f) => /\.(js|ts|mjs)$/.test(f) && fs.readFileSync(f, "utf8").includes("whatsapp_notes"));
  assert.deepEqual(lecteurs, []);
});

test("lot C4 : notes rangées avec les messages à l'écran, écrites par qui range, effacées par leur auteur", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const jours = grouperParJour\(\[\.\.\.messages\.slice\(debut\), \.\.\.notesIci\]\);/);
  assert.match(vue, /x\.type === "note" && x\.note \? bulleNote\(x\.note\) : bulle\(x\)/);
  assert.match(vue, /const notesPossibles = \(c\) => notesDisponibles === true && !lectureSeule && peutEcrire\(c\)/);
  assert.match(vue, /const moi = etat\.session && n\.auteur === etat\.session\.id;/);
  assert.match(vue, /notesParConv\.clear\(\);/, "une autre session repart sans les notes de la précédente");
  const sql = lire("docs/gestion/migration-139-whatsapp-notes.sql");
  assert.match(sql, /new\.auteur := auth\.uid\(\);/);
  assert.match(sql, /revoke all on whatsapp_notes from public, anon, authenticated;\ngrant select, insert, delete on whatsapp_notes to authenticated;/, "jamais de modification");
  assert.match(lire(".github/workflows/ci.yml"), /verif-whatsapp-notes/);
});
