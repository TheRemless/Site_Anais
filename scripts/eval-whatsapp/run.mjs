#!/usr/bin/env node
// Jeu d'essai de la boîte WhatsApp : dix conversations inventées, jouées avec le vrai code (tri, puis réponse préparée avec la boucle et les
// outils de l'agent) sur le catalogue fictif de scripts/eval-agent/fictif. Rien n'est lu ni écrit en base.
//   node scripts/eval-whatsapp/run.mjs --mode oracle                       câblage du tri, sans dépense (doit faire 100 %)
//   node scripts/eval-whatsapp/run.mjs --mode reel --usage tri             environ 0,002 $
//   node scripts/eval-whatsapp/run.mjs --mode reel --usage reponse [--modele claude-sonnet-5-5] [--effort low] [--plafond 1]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { arguments_, bilan, clientReel, mesurer } from "../eval-commun/client.mjs";
import { noterTri } from "./notes.mjs";
import { noterTour } from "../eval-agent/notes.mjs";
import { decisionDepuisReponse, outilsWhatsapp, parametresTri, promptPreparation } from "../../supabase/functions/whatsapp/proposer.js";
import { tourner } from "../../supabase/functions/agent/boucle.js";
import { MODELE_DEFAUT, signe } from "../../supabase/functions/agent/prompt.js";
import { memoDepuis } from "../../supabase/functions/agent/outils.js";

const ICI = dirname(fileURLToPath(import.meta.url));
const args = arguments_();
const MODE = args.mode || "oracle";
const USAGE = args.usage || "tri";
const PLAFOND = Number(args.plafond) || 1;
const lire = (f) => JSON.parse(readFileSync(join(ICI, f), "utf8"));
const { cas, aujourdhui } = lire("cas.json");
const cat = Object.fromEntries(["partenaires", "prestations", "trajets", "reglages"].map((n) => [n, lire(`../eval-agent/fictif/catalogue/${n}.json`)]));
const ENTITES = { excursions: "00000000-0000-4000-8000-000000000002", taxi: "00000000-0000-4000-8000-000000000003" };
const entreprises = Object.entries(ENTITES).map(([slug, id]) => {
  const r = cat.reglages.find((x) => x.entite_id === id);
  return { id, slug, nom: r.nom, reglages: { fonctionnement: r.fonctionnement, responsable: r.responsable, assistant_voix: { responsable: r.responsable, ...r.voix }, agent_ia: true } };
});
const releve = [];
const client = MODE === "reel" ? mesurer(clientReel(), releve, { effort: args.effort || null }) : null;

const messagesDe = (c) => c.messages.map(([de, texte], i) => ({ id: `${c.id}-${i}`, sens: de === "client" ? "entrant" : "sortant", type: "text", texte, medias: [], envoye_le: new Date(Date.parse(`${aujourdhui}T03:00:00Z`) + i * 60_000).toISOString() }));

async function trier(c) {
  const p = { ...parametresTri(messagesDe(c), { entreprises, pays: "TH" }), ...(args.modele ? { model: args.modele } : {}) };
  const att = c.tri;
  const r = MODE === "reel" ? await client.messages.create(p) : { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ preparer: att.preparer, motif: att.motif[0], entreprise: att.entreprise || "inconnu", nom_client: att.nom || "", type_contact: att.type || "inconnu", raison_type: "essai" }) }] };
  return noterTri(att, decisionDepuisReponse(r, { slugs: entreprises.map((e) => e.slug) }));
}

async function repondre(c) {
  const ent = entreprises.find((e) => e.slug === c.reponse.entreprise);
  const messages = messagesDe(c);
  const donnees = { ...Object.fromEntries(["partenaires", "prestations", "trajets"].map((n) => [n, cat[n].filter((x) => x.entite_id === ent.id)])) };
  const ctx = { charger: async (n) => donnees[n] || [], reglages: ent.reglages, ors: null, simule: null, estimerWeb: null, situerWeb: null, maintenant: () => Date.parse(`${aujourdhui}T03:00:00Z`) };
  const { systeme, appris, contexte, texte } = promptPreparation({ entreprise: ent.nom, reglages: ent.reglages, messages, aujourdhui, pays: "TH" });
  const prestataires = donnees.partenaires.map((p) => p.nom);
  const prenoms = [ent.reglages.responsable.prenom];
  const memo = memoDepuis([], { signer: signe(ent.reglages), prestataires, entreprise: ent.nom, prenoms });
  const historique = [{ role: "user", content: [{ type: "text", text: texte }] }];
  const t = { outils: [], textes: "", cartes: [], plannings: [], tapes: c.messages.map((m) => m[1]).join("\n") };
  const r = await tourner({
    anthropic: client, modele: args.modele || MODELE_DEFAUT, systeme, appris, contexte, messages: historique, ctx, memo, outils: outilsWhatsapp(), appels: [],
    garder: async (role, content) => {
      historique.push({ role, content });
      if (role === "assistant") for (const b of content) if (b.type === "tool_use") t.outils.push(b.name);
    },
    garderCarte: async (carte) => (carte.genre !== "reponse" || t.cartes.length ? null : (t.cartes.push(carte), { id: "r1", ...carte })),
    envoyer: async () => {},
  });
  return { statut: r.statut, ...noterTour(c.reponse, t, memo, { prestataires, prenoms }), reponse: t.cartes.map((x) => x.donnees.message) };
}

const resultats = [];
for (const c of cas) {
  if (USAGE === "reponse" && (!c.reponse || MODE !== "reel")) continue;
  if (bilan(releve).cout_usd >= PLAFOND) {
    console.log(`Plafond de ${PLAFOND} $ atteint : arrêt avant ${c.id}.`);
    break;
  }
  const r = USAGE === "tri" ? await trier(c) : await repondre(c);
  resultats.push({ id: c.id, ...r });
  const rates = Object.entries(r.verifs).filter(([, ok]) => !ok).map(([k]) => k);
  console.log(`${rates.length ? "✖" : "✔"} ${c.id}  ${(r.score * 100).toFixed(0)} %${rates.length ? `  raté : ${rates.join(", ")}` : ""}`);
}
const b = bilan(releve);
const score = resultats.length ? resultats.reduce((s, r) => s + r.score, 0) / resultats.length : 0;
console.log(`\n${USAGE}, mode ${MODE} : ${resultats.length} cas, score ${(score * 100).toFixed(1)} %. ${JSON.stringify(b)}`);
if (MODE === "reel" && args.resultats) {
  mkdirSync(args.resultats, { recursive: true });
  writeFileSync(join(args.resultats, `whatsapp-${USAGE}-${args.modele || "actuel"}${args.effort ? `-${args.effort}` : ""}-${Date.now()}.json`), JSON.stringify({ score, bilan: b, releve, resultats }, null, 1));
}
if (MODE === "oracle" && score < 1) process.exitCode = 1;
