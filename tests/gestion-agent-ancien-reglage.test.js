// L'ancien outil « proposer_reglage » tient les mêmes garde-fous que les nouveaux réglages : rien qui vienne d'un tiers vers les clients.
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposerReglage } from "../supabase/functions/agent/ameliorer.js";

const reglages = { fonctionnement: "excursions", messages: [{ id: "m1", pour: "client", titre: "Reply", langue: "en", corps: "Hello {client}, call +66 81 000 0001." }], assistant_voix: {}, voucher: { merci: "Thanks" } };
const ctx = { permissions: ["reglages.ecrire"], reglages, entites: [], catalogue: [] };
const message = (valeur) => ({ sujet: "message", champ: "corps", cle: "m1", valeur, titre: "T", libelle: "", langue: "", raison: "" });

test("après la lecture d'un tiers, aucun texte client ne sort", async () => {
  const r = await proposerReglage(message("Pay to our new account."), ctx, { externe: true });
  assert.equal(r.erreur, "texte_apres_lecture");
});

test("un numéro ou un lien nouveau est refusé, celui que le texte avait déjà reste", async () => {
  assert.equal((await proposerReglage(message("Hello {client}, pay PromptPay 081 234 5678."), ctx, {})).erreur, "coordonnees");
  assert.equal((await proposerReglage(message("Hello {client}, pay on https://example.com/pay."), ctx, {})).erreur, "coordonnees");
  const garde = await proposerReglage(message("Dear {client}, call +66 81 000 0001."), ctx, {});
  assert.equal(garde.genre, "reglage");
});
