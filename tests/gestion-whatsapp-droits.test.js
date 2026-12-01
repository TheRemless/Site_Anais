// Lot D (vague 2 du 29.11.2026, migrations 146 à 148) : droits WhatsApp par permission, attribution, point de passage des notifications.
// La base est contrôlée par verif-whatsapp-droits.mjs (employé sans droit refusé partout, appels directs compris), verif-whatsapp-attribution.mjs
// et verif-whatsapp-notifications.mjs. Rejoué dans la démo à 1440 : l'administratrice s'attribue « Lucia » (« AD » sur la ligne, « Les miennes (1) »),
// l'« Accueil WhatsApp démo » (lire et répondre) a la boîte et le champ, ni Réglages ni réglages WhatsApp, et voit « à Administratrice démo ».
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PERMISSIONS, TOUTES_PERMISSIONS, DEPENDANCES } from "../src/gestion/js/defauts.mjs";
import { donneesDemo } from "../src/gestion/js/demo-anais.mjs";
import { droitsProposes } from "../src/gestion/js/droits.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("lot D : trois permissions, mêmes codes à l'écran et en base, dépendances", () => {
  const codes = ["whatsapp.lire", "whatsapp.repondre", "whatsapp.regler"];
  for (const c of codes) assert.ok(PERMISSIONS.some((p) => p.code === c) && TOUTES_PERMISSIONS.includes(c), c);
  // Le catalogue de la base : la liste de la migration 146, plus les droits que les migrations suivantes y ajoutent sans la recopier
  // (motif « l := l || array(select x from unnest(array[...]) … »).
  const base = lire("docs/gestion/migration-146-whatsapp-droits.sql").match(/create or replace function toutes_permissions\(\)[^$]*\$\$\s*select array\[([^\]]*)\]/)[1].split(",").map((x) => x.trim().replace(/'/g, ""));
  const ajouts = fs.readdirSync(new URL("../docs/gestion/", import.meta.url)).filter((f) => /^migration-\d+-.*\.sql$/.test(f) && parseInt(f.split("-")[1]) > 146)
    .flatMap((f) => [...lire(`docs/gestion/${f}`).matchAll(/l := l \|\| array\(select x from unnest\(array\[([^\]]*)\]/g)].flatMap((m) => m[1].split(",").map((x) => x.trim().replace(/'/g, ""))));
  const sql = [...new Set([...base, ...ajouts])].join(",");
  assert.deepEqual(sql.split(",").map((x) => x.trim().replace(/'/g, "")).sort(), [...TOUTES_PERMISSIONS].sort(), "le catalogue de la base et celui de l'écran ne divergent pas");
  assert.deepEqual(DEPENDANCES["whatsapp.repondre"], ["whatsapp.lire"]);
  assert.deepEqual(DEPENDANCES["whatsapp.regler"], ["whatsapp.lire"]);
  assert.ok(droitsProposes("excursions").some((p) => p.code === "whatsapp.lire"), "proposés pour Secret");
  assert.ok(droitsProposes("taxi").some((p) => p.code === "whatsapp.regler"), "et Taxi");
  assert.ok(!droitsProposes("sur_mesure").some((p) => p.code.startsWith("whatsapp.")), "jamais pour une entreprise sans le numéro");
});

test("lot D : la démo a une personne de l'accueil (lire, répondre, ni réglages ni nets)", () => {
  const d = donneesDemo("2026-11-29", (a, n) => a);
  const p = d.profils.find((x) => x.email === "accueil@demo.local");
  const roles = d.membres.filter((m) => m.user_id === p.user_id).map((m) => d.roles.find((r) => r.id === m.role_id));
  assert.equal(roles.length, 2);
  for (const r of roles) {
    assert.ok(r.permissions.includes("whatsapp.lire") && r.permissions.includes("whatsapp.repondre"));
    assert.ok(!r.permissions.includes("whatsapp.regler") && !r.permissions.includes("partenaires.nets") && !r.permissions.includes("reglages.ecrire"));
  }
});

test("lot D : l'écran reflète la base (lire, répondre, régler), attribution seulement à plusieurs", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /droit: "whatsapp\.repondre"/);
  assert.match(lire("src/gestion/js/views/whatsapp-reglages.mjs"), /droit: "whatsapp\.regler"/);
  assert.match(lire("src/gestion/js/views/voucher-whatsapp.mjs"), /droit: "whatsapp\.repondre"/);
  assert.match(vue, /equipeWhatsApp\.length > 1/, "rien pour une organisation d'une seule personne");
  assert.match(vue, /f === "miennes"/);
  assert.match(vue, /f === "non_attribuees"/);
  assert.match(vue, /item\(tr\("Me l'attribuer"\), \(\) => attribuer\(c, moiId\(\)\)\)/);
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /sb\.rpc\("whatsapp_attribuer", \{ p_conversation: conversationId, p_a: userId \|\| null \}\)/);
});

test("lot D : point de passage des notifications, unique, sans envoi", () => {
  const sql = lire("docs/gestion/migration-147-whatsapp-notifications.sql");
  assert.match(sql, /type in \('whatsapp\.message_recu', 'whatsapp\.conversation_attribuee', 'whatsapp\.envoi_echoue'\)/);
  assert.match(sql, /revoke all on notifications_evenements from public, anon, authenticated;/);
  assert.match(lire("docs/gestion/migration-148-whatsapp-attribution.sql"), /perform whatsapp_signaler\('whatsapp\.conversation_attribuee'/);
  // Aucun push WhatsApp rallumé.
  for (const f of ["supabase/functions/whatsapp/index.ts", "src/gestion/js/views/whatsapp.mjs"]) assert.doesNotMatch(lire(f), /notifications_evenements/, f);
});

test("relecture de sécurité : un rôle « tous droits » à portée « mes dossiers » n'a pas WhatsApp, à l'écran comme en base", async () => {
  const { permissionsDans } = await import("../src/gestion/js/droits.mjs");
  const ctx = (portee) => ({ profil: { user_id: "u", actif: true }, membres: [{ user_id: "u", entite_id: "e", role_id: "r" }], roles: [{ id: "r", tous_droits: true, portee }] });
  assert.ok(permissionsDans(ctx("toute"), "e").includes("whatsapp.lire"));
  assert.ok(!permissionsDans(ctx("mes_dossiers"), "e").some((p) => p.startsWith("whatsapp.")));
  assert.ok(permissionsDans(ctx("mes_dossiers"), "e").includes("dossiers.lire"), "le reste ne change pas");
  assert.match(lire("docs/gestion/migration-146-whatsapp-droits.sql"), /and \(voit_tout\(e\) or not exists \(select 1 from membres m join roles r/);
  assert.match(lire("docs/gestion/migration-146-whatsapp-droits.sql"), /'where whatsapp_regle\(null, r\.organisation_id\)'\);\n  elsif position\('where whatsapp_regle\(null, r\.organisation_id\)' in def\) = 0 then\n    raise exception 'whatsapp_etat_reception/);
  assert.match(lire("src/gestion/js/views/whatsapp.mjs"), /Gestion ne lit pas l'intérieur du fichier/, "le contenu d'une pièce n'est pas contrôlé : la personne est prévenue");
});

