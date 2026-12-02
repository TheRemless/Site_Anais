#!/usr/bin/env node
// Jeu d'essai du rapprochement bancaire : un relevé inventé de dix mouvements, envoyé en un appel comme dans la fonction « banque »
// (promptRapprochement, parametresAppel, validerRapprochement). Rien n'est lu ni écrit en base.
//   node scripts/eval-banque/run.mjs --mode oracle                     câblage, sans dépense (doit faire 100 %)
//   node scripts/eval-banque/run.mjs --mode reel [--modele claude-sonnet-5-5] [--effort medium] [--plafond 1]     environ 0,08 $ sur Opus 5.5
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coutEstime } from "../../supabase/functions/agent/prompt.js";
import { arguments_, bilan, clientReel, mesurer } from "../eval-commun/client.mjs";
import { noterMouvement } from "./notes.mjs";
import { MODELE, lireReponse, parametresAppel, preparerCandidats, promptRapprochement, validerRapprochement } from "../../supabase/functions/banque/rapprocher.js";

const args = arguments_();
const MODE = args.mode || "oracle";
const j = JSON.parse(readFileSync(new URL("./cas.json", import.meta.url), "utf8"));
const agence = { entite_id: "e1", entreprise: "Agence Essai" };
const candidats = preparerCandidats({ paiements: j.paiements.map((x) => ({ ...agence, ...x })), nets: j.nets.map((x) => ({ ...agence, ...x })), commissions: j.commissions.map((x) => ({ ...agence, ...x })) });
const mouvements = j.cas.map((c, i) => ({ id: c.id, ref: `M${i + 1}`, rang: i + 1, date: c.mouvement.date, heure: "10:00", code: c.mouvement.montant > 0 ? "IORSDT" : "IORSWT", description: "", montant: c.mouvement.montant, contrepartie: { nom: c.mouvement.nom, compte: `70000010${i + 10}` } }));
const prompt = promptRapprochement({ mouvements, candidats, categories: j.categories, devise: j.devise, periode: j.periode });

const releve = [];
let valeur;
if (MODE === "reel") {
  const p = parametresAppel(prompt, args.modele || MODELE);
  // Haiku 5.5 n'a pas de modèle de secours côté serveur : le paramètre ne part que pour les modèles qui l'ont.
  if (/haiku/.test(p.model)) (delete p.betas, delete p.fallbacks);
  // Un seul appel : il ne part pas si son pire cas (toute la sortie permise, l'entrée à 2 caractères par jeton) dépasse le plafond.
  const pire = coutEstime({ input_tokens: JSON.stringify(p).length / 2, output_tokens: p.max_tokens }, p.model);
  if (pire > (Number(args.plafond) || 1)) throw new Error(`pire cas ${pire.toFixed(2)} $, au-dessus du plafond`);
  const lu = lireReponse(await mesurer(clientReel(), releve, { effort: args.effort || null }).beta.messages.stream(p).finalMessage());
  if (!lu.ok) throw new Error(`réponse ${lu.statut}`);
  valeur = lu.valeur;
} else {
  const ref = (id) => (candidats.parId.get(id) || {}).ref || "";
  valeur = { propositions: j.cas.flatMap((c, i) => (c.question ? [] : [{ mouvement: `M${i + 1}`, genre: "", confiance: 75, raison: "essai", parts: c.attendu.map(([type, cible, montant]) => ({ type, cible: type === "depense" ? "" : ref(cible), categorie: type === "depense" ? cible : "", montant })) }])), questions: j.cas.flatMap((c, i) => (c.question ? [{ mouvements: [`M${i + 1}`], question: "Qui est-ce ?", choix: [] }] : [])) };
}
const v = validerRapprochement(valeur, { mouvements, candidats, categories: j.categories });
const notes = j.cas.map((c) => ({ id: c.id, ...noterMouvement(c, c.id, v) }));
for (const n of notes) console.log(`${n.ok ? "✔" : "✖"} ${n.id}${n.affirme_a_tort ? "  affirmé à tort" : ""}`);
const score = notes.filter((n) => n.ok).length / notes.length;
const b = bilan(releve);
console.log(`\nMode ${MODE} : ${(score * 100).toFixed(0)} %, ${notes.filter((n) => n.affirme_a_tort).length} affirmé à tort, ${v.ecartes.length} écarté par le contrôle. ${JSON.stringify(b)}`);
if (MODE === "reel" && args.resultats) {
  mkdirSync(args.resultats, { recursive: true });
  writeFileSync(join(args.resultats, `banque-${args.modele || "actuel"}${args.effort ? `-${args.effort}` : ""}-${Date.now()}.json`), JSON.stringify({ score, bilan: b, releve, notes, ecartes: v.ecartes }, null, 1));
}
if (MODE === "oracle" && score < 1) process.exitCode = 1;
