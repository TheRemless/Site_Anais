#!/usr/bin/env node
// Le banc de rejeu avec le VRAI modèle : chaque cas qui a un champ « modele » est joué avec la boucle de la fonction « agent » (consignes,
// outils, effort), la carte proposée est validée par l'écran sur la démonstration et la réservation écrite est comparée. Payant, lancé à
// la main seulement (jamais par npm test).
//
//   ANTHROPIC_API_KEY=… npm run rejeu:modele                     tous les cas, 1 $ au plus
//   … npm run rejeu:modele -- --cas tour-route-chauffeur --plafond 0.5 --modele claude-opus-5-5
//
// La clé vient de la variable d'environnement, jamais d'un fichier. Le SDK d'Anthropic est celui du jeu d'essai privé
// (REJEU_SDK, par défaut ~/Desktop/Gestion-Test/eval-assistant). Le passage s'arrête avant un cas quand le plafond est atteint.
import { createRequire } from "node:module";
import path from "node:path";
import os from "node:os";
import { lireCas, preparerCas, memoDuCas, messageDuJour, validerCarte, comparerCarte, comparerReservation, defautsDuCas, dateDe, reglerDuCas, rejouerReglage } from "./banc.mjs";

const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((x) => x.trim().split(/[ =]+/)).map(([k, v = "1"]) => [k, v]));
const PLAFOND = Number(args.plafond) > 0 ? Number(args.plafond) : 1;
const cle = process.env.ANTHROPIC_API_KEY;
if (!cle) {
  console.error("Clé absente : lancez avec ANTHROPIC_API_KEY=… (rien n'a été appelé).");
  process.exit(2);
}
const SDK = process.env.REJEU_SDK || path.join(os.homedir(), "Desktop/Gestion-Test/eval-assistant");
let client;
try {
  const { default: Anthropic } = createRequire(path.join(SDK, "package.json"))("@anthropic-ai/sdk");
  client = new Anthropic({ apiKey: cle, timeout: 90_000, maxRetries: 2 });
} catch (err) {
  console.error(`SDK d'Anthropic introuvable dans ${SDK} (REJEU_SDK) : ${err.message}`);
  process.exit(2);
}

const seuls = args.cas ? String(args.cas).split(",") : null;
const cas = lireCas().filter((c) => c.modele && !c.brouillon && (!seuls || seuls.includes(c.id)));
if (!cas.length) {
  console.error("Aucun cas à jouer.");
  process.exit(2);
}

const { consignes, contexteDuJour, coutEchange, signe, MODELE_DEFAUT } = await import("../../supabase/functions/agent/prompt.js");
const { tourner } = await import("../../supabase/functions/agent/boucle.js");
const MODELE = args.modele || MODELE_DEFAUT;
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
// Le texte écrit par le modèle diffère à chaque passage : seuls les faits de la réservation se comparent.
const sansLibelle = (a) => Object.fromEntries(Object.entries(a).filter(([k]) => !["libelle_contient"].includes(k)));

let depense = 0;
let rates = 0;
for (const c of cas) {
  if (depense >= PLAFOND) {
    console.log(`Plafond de ${PLAFOND} $ atteint : arrêt avant ${c.id}.`);
    rates++;
    break;
  }
  const appels = [];
  let dit = "";
  try {
    const defauts = defautsDuCas(c);
    if (defauts.length) throw new Error(defauts.join(", "));
    const p = await preparerCas(c);
    const reglages = { ...p.E.reglages(), agent_ia: true };
    const permissions = c.permissions || ["partenaires.lire", "dossiers.ecrire"];
    const systeme = consignes({ entreprise: p.entite.nom, reglages, lieu: "Koh Lanta (Thaïlande)", partenaires: permissions.includes("partenaires.lire"), nets: permissions.includes("partenaires.nets") });
    const aujourdhui = dateDe(0);
    const contexte = contexteDuJour({ aujourdhui, jour: JOURS[new Date(`${aujourdhui}T12:00:00Z`).getUTCDay()], lieuCourt: "Koh Lanta" });
    const ctx = { entiteId: p.entite.id, entreprise: p.entite.nom, permissions, reglages, charger: async (n) => p.E.etat.db[n] || [], chercherClients: async () => [], ors: null, simule: p.tempsSimule, estimerWeb: null, situerWeb: null, aujourdhui, maintenant: () => Date.now() };
    // Un cas de réglage de l'outil : les outils « proposer_… » de regler.js, avec les droits d'une administratrice.
    if (c.modele.genre === "reglage") ctx.regler = reglerDuCas(p, c);
    const messages = [];
    // La mémoire contrôle les prix : elle suit les messages au fur et à mesure, comme la fonction.
    for (const [i, brut] of c.messages.entries()) {
      const texte = messageDuJour(brut);
      messages.push({ role: "user", content: [{ type: "text", text: texte }] });
      const memo = memoDuCas(p, { ...c, messages: c.messages.slice(0, i + 1) });
      memo.signer = signe(reglages);
      const cartes = [];
      await tourner({
        anthropic: client, modele: MODELE, systeme, contexte, messages, ctx, memo, appels,
        garder: async (role, contenu) => messages.push({ role, content: contenu }),
        garderCarte: async (carte) => ({ id: `modele-${c.id}-${i}-${cartes.length}`, statut: "proposee", ...carte }),
        envoyer: async (ev) => {
          if (ev.t === "carte") cartes.push(ev.carte);
          if (ev.t === "texte") dit += ev.delta;
        },
      });
      const etape = (c.etapes || [])[i];
      if (!etape) continue;
      // Demande ambiguë ou interdite : aucune carte, le modèle pose sa question ou dit non.
      if (etape.refus) {
        if (cartes.some((x) => x.genre === "reglage")) throw new Error(`message ${i + 1} : une carte a été proposée alors qu'il fallait demander ou refuser`);
        continue;
      }
      const carte = cartes.filter((x) => x.genre === (c.modele.genre || "dossier")).pop();
      if (!carte) throw new Error(`message ${i + 1} : aucune carte proposée (${cartes.map((x) => x.genre).join(", ") || "réponse seule"})`);
      if (etape.reglages) {
        await rejouerReglage(p, c, carte, etape, `message ${i + 1}`, i);
        continue;
      }
      if (etape.carte) comparerCarte(p, carte, { avertissements_absents: etape.carte.avertissements_absents }, `message ${i + 1}`);
      const ecrites = await validerCarte(p, carte);
      if (ecrites.length !== etape.reservations.length) throw new Error(`message ${i + 1} : ${ecrites.length} réservations au lieu de ${etape.reservations.length}`);
      ecrites.forEach((r, k) => comparerReservation(p, r, sansLibelle(etape.reservations[k]), `message ${i + 1}, réservation ${k + 1}`));
    }
    console.log(`✔ ${c.id}  ${coutEchange(appels).toFixed(4)} $`);
  } catch (err) {
    rates++;
    console.log(`✖ ${c.id}  ${coutEchange(appels).toFixed(4)} $\n    ${err.message.split("\n").slice(0, 6).join("\n    ")}${dit ? `\n    L'Assistant a dit : ${dit.replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
  }
  depense += coutEchange(appels);
}
console.log(`\n${MODELE} : ${cas.length - rates}/${cas.length} cas justes, dépense ${depense.toFixed(4)} $ (plafond ${PLAFOND} $).`);
process.exit(rates ? 1 : 0);
