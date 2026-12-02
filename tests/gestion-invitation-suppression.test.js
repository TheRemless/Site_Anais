// Fonction « invitation » : supprimer un compte (suppression.js), avec un faux client Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { supprimerCompte } from "../supabase/functions/invitation/suppression.js";
import { messageInvitation } from "../src/gestion/js/compte-calc.mjs";
import { EN } from "../src/gestion/js/i18n-en.mjs";

const monde = ({ refus = 0, reste = { user_id: "u1", super_admin: true, actif: true }, admins = 2 } = {}) => {
  const suivi = { essais: 0, attentes: [] };
  const service = {
    auth: { admin: { deleteUser: async () => ({ error: ++suivi.essais <= refus ? { message: "Database error deleting user" } : null }) } },
    from: () => ({ select: (c, o) => {
      const f = { eq: () => f, maybeSingle: async () => ({ data: reste, error: null }), then: (r) => r({ count: o?.head ? admins : null, error: null }) };
      return f;
    } }),
  };
  return { suivi, lancer: () => supprimerCompte({ service, userId: "u1", organisation: "o", attendre: async (ms) => void suivi.attentes.push(ms) }) };
};

test("une suppression acceptée ne réessaie pas ; un refus passager passe au second essai", async () => {
  const a = monde();
  assert.deepEqual(await a.lancer(), { ok: true });
  assert.equal(a.suivi.essais, 1);
  const b = monde({ refus: 1 });
  assert.deepEqual(await b.lancer(), { ok: true });
  assert.deepEqual([b.suivi.essais, b.suivi.attentes.length], [2, 1]);
});

test("deux refus : la raison est relue dans la fiche", async () => {
  assert.deepEqual(await monde({ refus: 9 }).lancer(), { ok: false, erreur: "geste_simultane", statut: 409 });
  assert.deepEqual(await monde({ refus: 9, admins: 1 }).lancer(), { ok: false, erreur: "derniere_administratrice", statut: 400 });
  assert.deepEqual(await monde({ refus: 9, reste: { user_id: "u1", super_admin: false, actif: true } }).lancer(), { ok: false, erreur: "suppression_impossible", statut: 500 });
  assert.deepEqual(await monde({ refus: 9, reste: null }).lancer(), { ok: true }, "déjà supprimé par un autre geste");
});

test("l'écran dit la même phrase pour une suppression et pour un retrait, en français et en anglais", () => {
  const phrase = "Un autre changement de compte est en cours. Réessayez dans un instant.";
  assert.equal(messageInvitation("geste_simultane"), phrase);
  for (const code of ["geste_simultane", "suppression_impossible"]) assert.ok(EN[messageInvitation(code)], code);
  const admin = fs.readFileSync("src/gestion/js/views/admin.mjs", "utf8");
  assert.match(admin, /\/geste_simultane\/\.test\(err\.message \|\| ""\) \? tr\(messageInvitation\("geste_simultane"\)\)/);
  for (const action of ["supprimer", "annuler_invitation"]) assert.match(admin, new RegExp(`action: "${action}"[^]{0,420}if \\(r\\.erreur\\) return toast\\(tr\\(messageInvitation\\(r\\.erreur\\)\\), true\\)`), action);
  const f = fs.readFileSync("supabase/functions/invitation/index.ts", "utf8");
  assert.doesNotMatch(f, /deleteUser\(lu\.userId\)/);
  assert.match(f, /if \(!supprime\.ok\) return json\(\{ erreur: supprime\.erreur \}, supprime\.statut\)/);
});
