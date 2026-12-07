// Le journal d'usage n'est jamais dans une sauvegarde : un journal effacé ne revient pas d'une copie de 30 jours (migrations 275 à 277).
import test from "node:test";
import assert from "node:assert/strict";
import { exporter, NON_SAUVEGARDEES, sqlDeRestauration } from "../docs/gestion/sauvegarde/sauvegarde-lib.mjs";

const TABLES = ["dossiers", "clients", "retours", "usage_codes", ...NON_SAUVEGARDEES];

// Une base factice : chaque table a une ligne ; les requêtes de schéma rendent des listes vides.
const requete = async (sql) => {
  if (/information_schema\.tables/.test(sql)) return TABLES.map((t) => ({ table_schema: "public", table_name: t }));
  const m = /select \* from "public"\."([a-z_]+)"/.exec(sql);
  if (m) return [{ donnees: JSON.stringify([{ id: `${m[1]}-1` }]) }];
  return [{ donnees: "[]" }];
};

test("sauvegarde : les cinq tables du journal d'usage et l'accord ne partent pas, les autres oui", async () => {
  // L'accord non plus (assemblage) : une copie d'avant « Éteindre » ne rallume pas le journal d'une personne qui l'a refusé.
  assert.deepEqual(NON_SAUVEGARDEES.slice().sort(), ["usage_accords", "usage_assistant", "usage_evenements", "usage_paquets", "usage_pauses", "usage_taches"]);
  const { tables, manifest } = await exporter(requete, { projet: "test" });
  for (const t of NON_SAUVEGARDEES) {
    assert.ok(!(`public.${t}` in tables) && !(`public.${t}` in manifest.tables), `${t} absente de la sauvegarde`);
  }
  for (const t of ["dossiers", "clients", "retours", "usage_codes"]) assert.ok(`public.${t}` in tables, `${t} sauvegardée`);
});

test("sauvegarde : la photo du schéma connaît encore les tables du journal (la restauration ne les prend pas pour plus récentes)", async () => {
  let vu = "";
  await exporter(async (sql) => { if (/information_schema\.columns/.test(sql)) vu = sql; return requete(sql); }, { projet: "test" });
  for (const t of NON_SAUVEGARDEES) assert.ok(vu.includes(`'public.${t}'`), `${t} dans la photo du schéma`);
});

test("restauration : le script ne recharge ni ne nomme aucune table du journal (elles se vident avec leurs parents, truncate … cascade)", async () => {
  const sauvegarde = await exporter(requete, { projet: "test" });
  const sortie = sqlDeRestauration(sauvegarde);
  const sql = Array.isArray(sortie) ? sortie.join("\n") : String(sortie);
  assert.ok(sql.includes("dossiers"), "le script charge bien les autres tables");
  for (const t of NON_SAUVEGARDEES) assert.ok(!sql.includes(t), `${t} absente du script`);
});
