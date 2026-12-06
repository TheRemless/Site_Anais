// « Qui part demain ? » sans appel au modèle (refonte du 06.12.2026, tâche 5) : la reconnaissance (agent/raccourcis.js), sa copie pour la démonstration, et le
// câblage dans la fonction « agent » (index.ts). Rien n'est reconnu qui change quelque chose : annuler, modifier, écrire à un client, la météo, un nom propre.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { raccourciDe, questionOuverte } from "../supabase/functions/agent/raccourcis.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("raccourcis : la copie de la démonstration est identique", () => {
  assert.equal(lire("supabase/functions/agent/raccourcis.js"), lire("src/gestion/js/agent-raccourcis.mjs"));
});

test("raccourcis : « qui part demain » reconnu en français, en anglais, avec des fautes de frappe", () => {
  const oui = ["Qui part demain ?", "qui part demain", "Qui part dmain", "Qui part demian ?", "qui part demain stp", "Qui part demain ??", "who leaves tomorrow?", "Who is leaving tomorrow", "who's going tomorrow", "who leaves tomorow", "les départs de demain", "Quels sont les départs de demain ?", "Envoie les rappels de demain", "rappels de demain", "send tomorrow's reminders", "reminders for tomorrow please", "les clients qui partent demain", "ouvre le point du soir de demain départs", "QUI PART DEMAIN", "tomorrow's departures", "liste des départs de demain"];
  for (const t of oui) assert.deepEqual(raccourciDe(t), { genre: "rappels", jour: "demain" }, t);
});

test("raccourcis : tout ce qui change quelque chose, ou parle d'un client, va au modèle", () => {
  const non = ["Annule Koh Rok demain", "Il y a une tempête demain, préviens ceux qui partent en bateau", "Modifie le pickup de demain", "demain", "qui part", "Qui part demain pour Mme Martin ?", "Mme Martin part demain à 8h", "Envoie un message au client qui part demain", "Quel temps demain", "Peux-tu écrire au client qu'on part demain à 8 h ?", "Hello can you check whether who leaves tomorrow at Krabi airport and the hotel", "Qui part demain ?\nEt le dossier 2026-0142", "x".repeat(120), "", "   ", null, undefined, "cancel tomorrow's pickups", "qui a payé demain", "Paie le chauffeur de demain 3500", "Rappelle-moi demain", "Remind me tomorrow", "Demain il part", "Demain on part", "Qui part demain Lisa ?", "Qui part demain Sara", "Qui part demain Anne", "Qui part demain Mart ?", "Je pars demain", "We leave tomorrow", "part demain"];
  for (const t of non) assert.equal(raccourciDe(t), null, String(t));
});

test("raccourcis : la fonction « agent » ne l'emploie que pour un message tapé, sans pièce jointe ni WhatsApp, hors reprise, avec le droit d'écrire", () => {
  const index = lire("supabase/functions/agent/index.ts");
  assert.match(index, /import \{ questionOuverte, raccourciDe \} from "\.\/raccourcis\.js"/);
  assert.match(index, /!reprise && !waId && !blocsNouveaux\.length && droits\.includes\("dossiers\.ecrire"\) && !questionOuverte\(messages\.slice\(0, -1\)\) \? raccourciDe\(message\)/);
  // Sans appel au modèle : ni tourner, ni coût compté dans ce chemin.
  const chemin = index.slice(index.indexOf("if (raccourci) {"), index.indexOf("} else {", index.indexOf("if (raccourci) {")));
  assert.ok(chemin.includes("carteRappels") && !chemin.includes("tourner("));
});

test("raccourcis : une réponse à une question de l'Assistant va au modèle", () => {
  const h = (...t) => t.map((x, i) => ({ role: i % 2 ? "user" : "assistant", content: [{ type: "text", text: x }] }));
  assert.equal(questionOuverte(h("Pour quel jour ?")), true);
  assert.equal(questionOuverte([{ role: "user", content: [{ type: "text", text: "Il y a une tempête" }] }, { role: "assistant", content: [{ type: "text", text: "Pour quel jour ? " }] }]), true);
  assert.equal(questionOuverte([{ role: "assistant", content: "Quel dossier ?" }]), true, "un contenu en texte simple aussi");
  assert.equal(questionOuverte([{ role: "assistant", content: [{ type: "text", text: "Dossier prêt, à vérifier." }] }]), false);
  assert.equal(questionOuverte([{ role: "assistant", content: [{ type: "tool_use", id: "x", name: "lire_dossier", input: {} }] }]), false, "un appel d'outil sans texte ne pose aucune question");
  assert.equal(questionOuverte([]), false);
  assert.equal(questionOuverte([{ role: "user", content: [{ type: "text", text: "Qui part demain ?" }] }]), false, "aucune réponse encore : la première phrase d'une discussion");
});
