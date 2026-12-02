// Relecture de la PR 371, constat R371-01 (29.11.2026) : si l'écran part avant la migration 146, il garde l'ancienne règle d'accès à
// WhatsApp (« reglages.ecrire » et toute l'entreprise). Une branche par état du catalogue de la base : connu, inconnu, illisible.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { lecteurWhatsApp, brancherNumero } from "../src/gestion/js/whatsapp-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
// Lot L10 : l'entreprise « secret » est reliée au numéro (whatsapp_compte_entites), ZTP non.
const secret = { id: "s", slug: "secret" };
const ztp = { id: "z", slug: "ztp" };
brancherNumero(() => [{ id: "s", cle: "secret", libelle: "Secret" }]);
const adminManuel = { permissions: ["reglages.ecrire", "dossiers.lire"], voitTout: true };
const reglagesLimites = { permissions: ["reglages.ecrire", "dossiers.lire"], voitTout: false };
const lecteur = { permissions: ["dossiers.lire", "whatsapp.lire"], voitTout: false };
const DROITS = ["whatsapp.lire", "whatsapp.repondre", "whatsapp.regler"];

test("catalogue sans whatsapp.lire (écran avant la 146) : l'ancienne règle, pour les trois droits", () => {
  for (const droit of DROITS) {
    assert.equal(lecteurWhatsApp({ entite: secret, ...adminManuel, droit, droitsEnBase: false }), true, `administrateur à la main garde ${droit}`);
    assert.equal(lecteurWhatsApp({ entite: secret, ...reglagesLimites, droit, droitsEnBase: false }), false, "portée limitée : rien, comme avant");
    assert.equal(lecteurWhatsApp({ entite: secret, ...lecteur, droit, droitsEnBase: false }), false, "un droit WhatsApp sans la 146 n'ouvre rien");
  }
  assert.equal(lecteurWhatsApp({ entite: ztp, ...adminManuel, droitsEnBase: false }), false, "jamais hors des entreprises du numéro");
  assert.equal(lecteurWhatsApp({ entite: secret, ...adminManuel, voucherSeul: true, droitsEnBase: false }), false, "jamais l'écran voucher seul");
  assert.equal(lecteurWhatsApp({ entite: secret, permissions: [], superAdmin: true, droitsEnBase: false }), true, "le super admin");
});

test("catalogue avec whatsapp.lire (146 passée) : la permission seule", () => {
  assert.equal(lecteurWhatsApp({ entite: secret, ...adminManuel, droitsEnBase: true }), false, "reglages.ecrire ne suffit plus");
  assert.equal(lecteurWhatsApp({ entite: secret, ...lecteur, droitsEnBase: true }), true);
  assert.equal(lecteurWhatsApp({ entite: secret, ...lecteur, droit: "whatsapp.repondre", droitsEnBase: true }), false);
  assert.equal(lecteurWhatsApp({ entite: secret, ...lecteur }), true, "par défaut (démo, appel sans catalogue) : la permission");
});

test("catalogue illisible : l'une ou l'autre règle suffit, la base tranche", () => {
  assert.equal(lecteurWhatsApp({ entite: secret, ...adminManuel, droitsEnBase: null }), true);
  assert.equal(lecteurWhatsApp({ entite: secret, ...lecteur, droitsEnBase: null }), true);
  assert.equal(lecteurWhatsApp({ entite: secret, ...reglagesLimites, droitsEnBase: null }), false);
});

test("le catalogue est lu avec la boîte et chaque appel de l'écran le passe", () => {
  const store = lire("src/gestion/js/store-supabase.mjs");
  assert.match(store, /sb\.rpc\("toutes_permissions"\)/);
  assert.match(store, /whatsapp_droits_en_base: droitsEnBase/);
  assert.match(lire("src/gestion/js/store-local.mjs"), /whatsapp_droits_en_base = true/);
  assert.match(lire("src/gestion/js/etat.mjs"), /export const droitsWhatsAppEnBase = \(\) =>/);
  for (const f of ["app.mjs", "views/whatsapp.mjs", "views/voucher-whatsapp.mjs", "views/whatsapp-reglages.mjs", "views/demandes-whatsapp.mjs"]) {
    const src = lire(`src/gestion/js/${f}`);
    const appels = src.match(/lecteurWhatsApp\(\{[\s\S]*? \}\)/g) || [];
    assert.ok(appels.length > 0, f);
    for (const a of appels) {
      assert.match(a, /droitsEnBase: droitsWhatsAppEnBase\(\)/, `${f} : ${a}`);
      assert.match(a, /voitTout: /, `${f} : l'ancienne règle a besoin de la portée`);
    }
  }
});

test("l'ordre de mise en ligne est écrit une seule fois, migrations avant la fusion", () => {
  const doc = lire("docs/gestion/whatsapp.md");
  assert.match(doc, /## Mise en ligne de la vague 2 \(PR 371\) : ordre unique/);
  assert.match(doc, /\*\*Migrations, avant la fusion dans `master`\*\*, dans cet ordre : 135, 136, 137, 138, 139, puis 146, 147, 148/);
  assert.match(doc, /\*\*Fonctions\*\*[^\n]*`whatsapp-envoi`[^\n]*`whatsapp`/);
  assert.match(doc, /3\. \*\*Écran\*\* : fusion de la PR dans `master`/);
});
