// R431-09 : la limite des réponses WhatsApp préparées en 24 heures est comptée et réglée par organisation.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sousLimitesReponses } from "../supabase/functions/whatsapp/limites.js";
import { LIMITE_BOITE_JOUR } from "../supabase/functions/whatsapp/proposer.js";
import { lignesEditeur, reglageDepuisFormulaire } from "../src/gestion/js/quota-ia-calc.mjs";

const MAINTENANT = Date.parse("2026-12-02T12:00:00Z");
const il_y_a = (h) => new Date(MAINTENANT - h * 3600_000).toISOString();
// Une base qui compte vraiment : la jointure « !inner » ne garde que les propositions de la conversation de l'organisation demandée.
function base({ props, quotas = {}, erreur = null, sansMigration = false }) {
  const org = { a1: "A", a2: "A", b1: "B" };
  return {
    from() {
      let l = props, jointure = false;
      const q = {
        select: (c) => ((jointure = /whatsapp_conversations!inner\(organisation_id\)/.test(c)), q),
        eq: (c, v) => {
          if (c.includes(".") && !jointure) throw new Error("filtre sur une jointure absente");
          l = l.filter((p) => (c === "conversation_id" ? p.conv : org[p.conv]) === v);
          return q;
        },
        gte: (_c, v) => ((l = l.filter((p) => p.le >= v)), q),
        then: (ok) => ok({ count: l.length, error: erreur === "compte" ? { code: "X" } : null }),
      };
      return q;
    },
    rpc: async (_n, p) => (erreur === "quota" ? { error: { code: "X" } } : { data: sansMigration ? { plafond: 50 } : { plafond: 50, wa_reponses_jour: quotas[p.p_org] ?? null }, error: null }),
  };
}
const n = (conv, combien, h = 1) => Array.from({ length: combien }, () => ({ conv, le: il_y_a(h) }));
const libre = (o, id, organisation_id) => sousLimitesReponses(base(o), { id, organisation_id }, { maintenant: MAINTENANT });

test("Zwald garde 80 : la 80e réponse passe, la 81e non, avant comme après la migration", async () => {
  assert.equal(LIMITE_BOITE_JOUR, 80);
  for (const sansMigration of [true, false]) {
    assert.equal(await libre({ props: n("a2", 79), sansMigration }, "a1", "A"), true);
    assert.equal(await libre({ props: n("a2", 80), sansMigration }, "a1", "A"), false);
  }
});

test("compteur étanche : 500 réponses chez A ne ferment rien chez B", async () => {
  const o = { props: n("a2", 500) };
  assert.equal(await libre(o, "a1", "A"), false);
  assert.equal(await libre(o, "b1", "B"), true);
});

test("la limite réglée pour une organisation ne vaut que pour elle", async () => {
  const o = { props: [...n("a2", 10), ...n("b1", 3)], quotas: { A: 10, B: 200 } };
  assert.equal(await libre(o, "a1", "A"), false);
  assert.equal(await libre(o, "b1", "B"), true);
});

test("six par conversation, 24 heures glissantes, et une lecture impossible ferme", async () => {
  assert.equal(await libre({ props: n("a1", 6) }, "a1", "A"), false);
  assert.equal(await libre({ props: [...n("a1", 6, 25), ...n("a2", 100, 25)] }, "a1", "A"), true);
  for (const erreur of ["compte", "quota"]) assert.equal(await libre({ props: [], erreur }, "a1", "A"), false);
  assert.equal(await libre({ props: [] }, "a1", null), false);
});

test("la boîte passe par ce compte, avant de réserver une place du quota", () => {
  const s = fs.readFileSync(new URL("../supabase/functions/whatsapp/reponse.ts", import.meta.url), "utf8");
  assert.match(s, /return \(await sousLimitesReponses\(db, conv, \{ parConversation: LIMITE_CONVERSATION_JOUR, parOrganisation: LIMITE_BOITE_JOUR \}\)\) && \(await quotaWhatsapp\(db, conv\)\);/);
  assert.doesNotMatch(s, /\.count \|\| 0\) < LIMITE/, "aucun compte commun à toutes les agences");
});

test("écran de l'éditeur : la limite se lit et se règle, sans champ tant que la base ne la connaît pas", () => {
  assert.equal(lignesEditeur([{ organisation_id: "o", wa_reponses_jour: 120 }])[0].limites.wa_reponses_jour, 120);
  assert.equal("wa_reponses_jour" in lignesEditeur([{ organisation_id: "o" }])[0].limites, false);
  assert.deepEqual(reglageDepuisFormulaire({ wa_reponses_jour: "120" }, { wa_reponses_jour: null }), { reglage: { wa_reponses_jour: 120 } });
  assert.deepEqual(reglageDepuisFormulaire({ wa_reponses_jour: "" }, { wa_reponses_jour: 120 }), { reglage: { wa_reponses_jour: null } });
  for (const v of ["0", "1001", "2.5"]) assert.match(reglageDepuisFormulaire({ wa_reponses_jour: v }).erreur, /réponses WhatsApp/);
});
