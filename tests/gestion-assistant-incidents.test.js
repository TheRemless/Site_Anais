// Les problèmes de l'Assistant (migration 290, lot A) : le désaccord lu dans un message, l'outil noter_probleme, la copie pour la démo et la
// fonction, la démonstration (une carte écartée ou contestée apparaît chez l'éditeur) et les droits. La base est vérifiée par
// docs/gestion/verif-incidents-assistant.mjs. Données inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const racine = path.join(__dirname, "..");
const lire = (f) => fs.readFileSync(path.join(racine, f), "utf8");
const js = (f) => import(path.join(racine, f));

const CONTESTE = [
  "C'est pas un tour en bateau, c'est un taxi...",
  "Mais pourquoi tu me fais un voucher de bateau ?!! Non ce n'est pas ça !",
  "Pourquoi tu ne m'as pas mis les prix je ne comprends pas.",
  "Non ça doit être une booking confirmation, pas un voucher",
  "Pourquoi le voucher n'est pas complet ???",
  "T'es sur que le drop-off peut bien avoir lieu à l'hôtel ?",
  "Et pourquoi tu n'as pas mis l'hôtel lors de la création du dossier ? C'est très grave ça.",
  "Corrige ta réponse.",
  "Tu as bien rempli les champs du dossier ?",
  "Non ce n'est toujours pas le modèle",
  "Le prix est faux",
  "Il manque le numéro de vol",
  "Non, je veux le départ de 14h",
  "That's not right, the pickup is at the pier",
  "You got it wrong, it's two adults",
  "Why did you put a boat?",
  "ผิดค่ะ ไม่ใช่เรือ",
];
const ORDINAIRE = [
  "500 THB, pick up 16h30, pay cash",
  "1 baby and 1 child seats",
  "Fais moi le voucher, 1 siège enfant",
  "Add Koh Kradan for 1000 THB",
  "Donne moi toutes les possibilités de speedboat avec les horaires",
  "quels partenaires ?",
  "Je veux un champ numéro de vol, mais il n'existe pas déjà ?",
  "Oui fais moi une nouvelle réservation",
  "Non merci",
  "Tu es sur place demain ?",
  "Pas de problème, c'est pas grave",
  "Ce n'est pas urgent, demain suffit",
  "Pourquoi le ferry de 14h est-il plus cher ?",
  "Hello, sorry I gave you the wrong date, we arrive on the 5th and would like a transfer",
  "Bonjour, nous avons fait une erreur sur la date, pouvez-vous nous proposer un autre jour ?",
  "",
];

test("désaccord : les reproches clairs sont lus, les demandes ordinaires non", async () => {
  const { desaccordClair } = await js("supabase/functions/agent/incidents.js");
  for (const t of CONTESTE) assert.equal(desaccordClair(t), true, t);
  for (const t of ORDINAIRE) assert.equal(desaccordClair(t), false, t);
  assert.equal(desaccordClair("c'est faux ".repeat(60)), false, "un long texte collé n'est jamais un reproche");
  assert.equal(desaccordClair("a\nb\nc\nd\ne\nc'est faux"), false);
});

test("les copies de l'outil pour la démonstration sont identiques", () => {
  assert.equal(lire("src/gestion/js/agent-incidents.mjs"), lire("supabase/functions/agent/incidents.js"));
});

test("noter_probleme : proposé seulement quand la fonction l'a posé, écrit les mots de la personne, jamais ceux du modèle comme message", async () => {
  const { executer, outilsDuContexte } = await js("supabase/functions/agent/outils.js");
  const sans = outilsDuContexte({ permissions: ["dossiers.ecrire"] });
  assert.ok(!sans.some((o) => o.name === "noter_probleme"), "sans carnet : la liste d'outils d'avant");
  const appels = [];
  const ctx = { permissions: ["dossiers.ecrire"], demandePersonne: "C'est pas un bateau", noterProbleme: async (x) => (appels.push(x), { ok: true, id: "i1" }) };
  const outil = outilsDuContexte(ctx).find((o) => o.name === "noter_probleme");
  assert.ok(outil && /DE TOI-MÊME/.test(outil.description));
  assert.deepEqual(outil.input_schema.required, ["probleme", "attendu"]);
  const r = await executer("noter_probleme", { probleme: "Voucher de bateau pour un tour par la route.", attendu: "Un voucher d'activité." }, ctx, {});
  assert.equal(r.erreur, false);
  assert.equal(r.contenu.note, true);
  assert.deepEqual(appels, [{ source: "outil", message: "C'est pas un bateau", constat: "Voucher de bateau pour un tour par la route. Attendu : Un voucher d'activité." }]);
  assert.equal((await executer("noter_probleme", { probleme: " ", attendu: "" }, ctx, {})).erreur, true);
  const panne = await executer("noter_probleme", { probleme: "x", attendu: "" }, { ...ctx, noterProbleme: async () => null }, {});
  assert.equal(panne.contenu.note, false);
  assert.match(panne.contenu.conseil, /Signaler/);
  assert.equal((await executer("noter_probleme", { probleme: "x", attendu: "" }, { permissions: [] }, {})).contenu.erreur, "outil_non_permis");
});

test("la fonction note le désaccord avant la réponse, avec la session de la personne", () => {
  const index = lire("supabase/functions/agent/index.ts");
  assert.match(index, /sb\.rpc\("noter_incident_assistant"/);
  assert.doesNotMatch(index, /admin\.rpc\("noter_incident_assistant"/, "jamais avec la clé de service");
  const note = index.indexOf('desaccordClair(demande.texte)) await noterProbleme');
  assert.ok(note > index.indexOf('await garder("user", contenuPersonne') && note < index.indexOf("await tourner({"), "après le message gardé, avant le modèle");
});

test("démonstration : mêmes règles que la base (un incident, validée puis contestée, copie sans net, éditeur seul)", async () => {
  const L = await js("src/gestion/js/incidents-local.mjs");
  const data = { entites: [{ id: "e", nom: "Secret" }], profils: [{ user_id: "v", nom: "Vendeuse Test" }], agent_conversations: [{ id: "c", entite_id: "e" }], agent_cartes: [{ id: "k", conversation_id: "c", genre: "dossier", titre: "Dossier", statut: "validee", cree_le: new Date().toISOString(), avertissements: [], donnees: { services: [{ libelle: "Tour", prix: 6900, net: 5000, commission_prevue: 1 }] } }] };
  const a = L.noterIncidentLocal(data, { conversationId: "c", userId: "v", source: "desaccord", message: "faux, IBAN CH93 0076 2011 6238 5295 7 le 2026-12-27 09:00" });
  const b = L.noterIncidentLocal(data, { conversationId: "c", userId: "v", source: "outil", constat: "Voucher faux." });
  assert.equal(a.id, b.id);
  const [x] = L.incidentsLocaux(data, { editeur: true, lisible: () => false });
  assert.equal(x.source, "validee_contestee");
  assert.equal(x.auteur, "Vendeuse");
  assert.equal(x.signaux.length, 2);
  assert.ok(!/0076|net|commission/.test(JSON.stringify([x.message, x.cartes])), JSON.stringify(x.cartes));
  assert.match(x.message, /2026-12-27 09:00/, "une date n'est pas un numéro de compte");
  assert.equal(L.incidentsLocaux(data, { editeur: false, lisible: () => false }).length, 0);
  assert.deepEqual(L.noterEtatLocal(data, a.id, { etat: "corrige" }, { editeur: false }), { erreur: "droit" });
  assert.equal(L.noterEtatLocal(data, a.id, { etat: "verifie" }, { editeur: true }).erreur, "verifie_par_le_banc");
  assert.equal(L.noterEtatLocal(data, a.id, { pr: "http://x" }, { editeur: true }).erreur, "pr_invalide");
  assert.equal(L.noterEtatLocal(data, a.id, { etat: "corrige", cause: "c", pr: "https://github.com/a/b/pull/3" }, { editeur: true }).ok, true);
  assert.equal(L.noterIncidentLocal(data, { conversationId: "c", userId: "v", source: "desaccord", message: "encore faux" }).id === a.id, false, "un incident corrigé ne reçoit plus rien");
  data.agent_conversations = [];
  assert.equal(L.incidentsLocaux(data, { editeur: true, lisible: () => true }).length, 0, "la discussion supprimée emporte ses incidents");
});

test("résumé d'une carte et masques de l'écran", async () => {
  const C = await js("src/gestion/js/incidents-calc.mjs");
  assert.deepEqual(C.lignesCarte({ donnees: { services: [{ libelle: "Tour", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort", vers: "Resort", prix: 6900 }] } }), ["Tour · 2026-12-27 · 09:00 · Resort → Resort · 6900"]);
  assert.equal(C.masquerNumeros("123-456-789-012 +66 81 234 5678"), "[numéro masqué] +66 81 234 5678");
  assert.equal(C.parEtat([{ etat: "nouveau", maj_le: "a" }, { etat: "analyse", maj_le: "b" }], "nouveau").length, 1);
});
