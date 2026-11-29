// Lot C, point 3 (vague 2 du 29.11.2026, migration 138) : épingler, archiver, marquer non lue. Pour toute l'équipe (boîte commune), écrit
// par whatsapp_marquer (droit de ranger la conversation), en direct chez les autres. Rejoué dans la démo à 1440 : « Boat Lanta » épinglée
// passe en tête, « Sophie » archivée quitte la liste et « Archivées (1) » apparaît, « Ben Walker » marquée non lue garde un point, rouverte
// elle redevient lue. verif-whatsapp-epingler.mjs contrôle la base (droits, appel direct, message reçu qui désarchive).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { trierConversations, aTraiter, nonLue, estArchivee } from "../src/gestion/js/whatsapp-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("lot C3 : épinglées en tête (la dernière épinglée d'abord), puis par dernier message", () => {
  const c = [
    { id: "a", dernier_message_le: "2026-11-29T10:00:00Z" },
    { id: "b", dernier_message_le: "2026-11-29T09:00:00Z", epinglee_le: "2026-11-28T08:00:00Z" },
    { id: "c", dernier_message_le: "2026-11-29T11:00:00Z" },
    { id: "d", dernier_message_le: "2026-11-20T09:00:00Z", epinglee_le: "2026-11-29T08:00:00Z" },
  ];
  assert.deepEqual(trierConversations(c).map((x) => x.id), ["d", "b", "c", "a"]);
});

test("lot C3 : non lue à la main, archivée hors du badge", () => {
  assert.equal(nonLue({ non_lus: 0, non_lu_manuel: true }), true);
  assert.equal(nonLue({ non_lus: 2 }), true);
  assert.equal(nonLue({ non_lus: 0 }), false);
  assert.equal(aTraiter({ non_lus: 0, non_lu_manuel: true }, null), true, "marquée non lue : elle compte");
  assert.equal(aTraiter({ non_lus: 3, archivee_le: "2026-11-29" }, null), false, "archivée : elle ne compte plus");
  assert.equal(estArchivee({ archivee_le: null }), false);
});

test("lot C3 : branchements (fonction de la base, menu, filtre, lecture qui enlève la marque, migration et CI)", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const rangeable = \(c\) => rangementDisponible\(\) && !lectureSeule && peutEcrire\(c\);/);
  assert.match(vue, /f === "archivees"\s+\? liste\.filter\(estArchivee\)/);
  assert.match(vue, /: filtrer\(liste\.filter\(\(c\) => !estArchivee\(c\)\), f\);/);
  assert.match(vue, /etat\.store\.whatsappMarquer\(c\.id, "non_lu", false\)/, "ouvrir enlève la marque pour toute l'équipe");
  assert.match(vue, /const actives = conversations\.filter\(\(c\) => !estArchivee\(c\)\);/, "les chiffres des filtres sans les archivées");
  assert.match(lire("src/gestion/js/views/whatsapp-a-faire.mjs"), /filter\(\(c\) => !c\.archivee_le\)/, "ni dans « À faire »");
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /sb\.rpc\("whatsapp_marquer"/);
  const sql = lire("docs/gestion/migration-138-whatsapp-epingler-archiver.sql");
  assert.match(sql, /if c\.id is null or not whatsapp_ecrit\(c\.entite_id, c\.organisation_id\) then/);
  assert.match(sql, /for update;/);
  assert.match(lire(".github/workflows/ci.yml"), /verif-whatsapp-epingler/);
});
