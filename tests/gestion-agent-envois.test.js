// L'Assistant qui tient quand on change de fenêtre (29.11.2026, Jérémy : « l'Assistant bug si on change de fenêtre et qu'on revient »).
// Un test par défaut trouvé : réponse perdue au retour, réponse finie jamais affichée, double envoi, brouillon et pièces jointes perdus ou
// passés dans une autre conversation, réponse au client retouchée effacée par une relecture, fil entier redessiné, position de lecture
// perdue, réponse coupée par la veille de l'iPhone, fonction arrêtée sans reprise. Données inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fusionnerFil, NOUVELLE, lancerEnvoi, envoiDe, envoiEnCours, suivreEnvoi, oublierEnvoi, memoire, renommerMemoire, lireBrouillon, garderBrouillon, clesDuFil, signatureCarte, placerEnfants, etatReponse, empreinte, _viderEnvois, _viderMemoires } from "../src/gestion/js/agent-envois.mjs";
import { filDepuis } from "../src/gestion/js/agent-calc.mjs";
import { lireReprise, attendReponse, lireEnvoi, dejaRecu } from "../supabase/functions/agent/reprise.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const attendre = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// Un flux simulé : chaque appel à pousser() envoie un événement, finir() rend le résultat.
function fluxSimule() {
  let surEv = null;
  let rendre = null;
  const executer = (s) => ((surEv = s), new Promise((r) => (rendre = r)));
  return { executer, pousser: (ev) => surEv(ev), finir: (r = { ok: true }) => rendre(r) };
}

test("la réponse vit hors de l'écran : un écran qui revient la retrouve, avec l'étape et le texte du tour en cours", async () => {
  _viderEnvois();
  const f = fluxSimule();
  const envoi = lancerEnvoi({ cle: NOUVELLE, executer: f.executer });
  f.pousser({ t: "conversation", id: "conv-a" });
  assert.equal(envoiDe(NOUVELLE), null, "la conversation créée prend la place de « nouvelle »");
  assert.equal(envoiDe("conv-a"), envoi);
  assert.equal(envoi.conversationId, "conv-a", "le titre, le fil relu et les avis de la fin vont à la conversation créée");
  f.pousser({ t: "texte", delta: "Je regarde. " });
  f.pousser({ t: "etape", outil: "planifier_course" });
  f.pousser({ t: "texte", delta: "Pickup à " });
  f.pousser({ t: "texte", delta: "13:05." });
  // L'écran est parti puis revient : il lit l'état sans rien rejouer de ce que la base a déjà gardé.
  assert.equal(envoi.etape, "planifier_course");
  assert.equal(envoi.texte, "Pickup à 13:05.", "seul le texte du tour en cours (pas encore gardé en base)");
  assert.equal(envoi.evenements.length, 5);
  assert.ok(envoiEnCours("conv-a"));
  // Il s'abonne et reçoit la suite, puis la fin.
  const vus = [];
  suivreEnvoi(envoi, (ev) => vus.push(ev.t));
  f.pousser({ t: "carte", carte: { id: "k1" } });
  f.finir({ ok: true });
  await envoi.promesse;
  assert.deepEqual(vus, ["carte", "__fin"]);
  assert.equal(envoi.texte, "", "une carte ferme le texte du tour");
  assert.ok(!envoiEnCours("conv-a"));
  assert.equal(envoiDe("conv-a"), envoi, "finie mais pas encore montrée : gardée pour l'écran qui revient");
  oublierEnvoi(envoi);
  assert.equal(envoiDe("conv-a"), null);
});

test("double envoi impossible dans une conversation, même depuis un écran refait ; une autre conversation reste libre", async () => {
  _viderEnvois();
  const f = fluxSimule();
  const a = lancerEnvoi({ cle: "conv-b", executer: f.executer });
  assert.ok(a);
  assert.equal(lancerEnvoi({ cle: "conv-b", executer: async () => ({ ok: true }) }), null);
  const autre = lancerEnvoi({ cle: "conv-c", executer: async () => ({ ok: true }) });
  assert.ok(autre);
  await autre.promesse;
  f.finir();
  await a.promesse;
  assert.ok(lancerEnvoi({ cle: "conv-b", executer: async () => ({ ok: true }) }), "la réponse finie, on peut écrire de nouveau");
});

test("une lecture qui lève devient une coupure, jamais un indicateur qui tourne sans fin ; « apres » passe même sans écran", async () => {
  _viderEnvois();
  const ordre = [];
  const e = lancerEnvoi({
    cle: "conv-d",
    executer: async () => {
      throw new Error("Load failed");
    },
    apres: async (x) => ordre.push(`apres:${x.resultat.erreur}`),
  });
  suivreEnvoi(e, (ev) => ordre.push(ev.t));
  assert.deepEqual(await e.promesse, { erreur: "coupure" });
  assert.deepEqual(ordre, ["apres:coupure", "__fin"], "la fin n'est annoncée qu'une fois « apres » fait (brouillon rendu, fil relu)");
  assert.ok(e.fini);
});

test("un écran qui lève ne coupe pas la lecture du flux", async () => {
  _viderEnvois();
  const f = fluxSimule();
  const e = lancerEnvoi({ cle: "conv-e", executer: f.executer });
  const err = console.error;
  console.error = () => {};
  try {
    suivreEnvoi(e, () => {
      throw new Error("écran");
    });
    f.pousser({ t: "texte", delta: "ok" });
    f.finir();
    await e.promesse;
  } finally {
    console.error = err;
  }
  assert.equal(e.texte, "ok");
  assert.ok(e.fini);
});

test("brouillon et pièces jointes par conversation : gardés, jamais dans une autre, suivis quand la conversation reçoit son id", () => {
  _viderMemoires();
  const st = new Map();
  const stockage = { getItem: (k) => (st.has(k) ? st.get(k) : null), setItem: (k, v) => st.set(k, String(v)), removeItem: (k) => st.delete(k) };
  garderBrouillon("conv-a", "Bonjour, pickup demain ?", stockage);
  assert.equal(lireBrouillon("conv-a", stockage), "Bonjour, pickup demain ?");
  assert.equal(lireBrouillon("conv-b", stockage), "", "rien ne passe dans une autre conversation");
  garderBrouillon("conv-a", "   ", stockage);
  assert.equal(lireBrouillon("conv-a", stockage), "", "un brouillon vidé disparaît");
  // Une nouvelle conversation : brouillon et pièces sous « nouvelle », puis sous l'id créé par la fonction.
  garderBrouillon(NOUVELLE, "Texte pas encore envoyé", stockage);
  memoire(NOUVELLE).pieces = ["photo-test.jpg"];
  renommerMemoire(NOUVELLE, "conv-n", stockage);
  assert.equal(lireBrouillon("conv-n", stockage), "Texte pas encore envoyé");
  assert.equal(lireBrouillon(NOUVELLE, stockage), "");
  assert.deepEqual(memoire("conv-n").pieces, ["photo-test.jpg"]);
  assert.deepEqual(memoire(NOUVELLE).pieces, [], "la conversation suivante repart vide");
  // Stockage refusé (navigation privée) : rien ne lève.
  const refuse = { getItem: () => { throw new Error("refusé"); }, setItem: () => { throw new Error("refusé"); }, removeItem: () => {} };
  assert.equal(lireBrouillon("x", refuse), "");
  garderBrouillon("x", "y", refuse);
});

test("fil par clés : la bulle montrée pendant le flux et celle relue en base ont la même clé ; deux messages identiques ne se confondent pas", () => {
  const t = (s) => `2026-11-29T08:00:${String(s).padStart(2, "0")}Z`;
  const messages = [
    { id: 1, role: "user", contenu: [{ type: "text", text: "Oui" }], cree_le: t(1) },
    { id: 2, role: "assistant", contenu: [{ type: "text", text: "Pickup à 13:05." }], cree_le: t(2) },
    { id: 3, role: "user", contenu: [{ type: "text", text: "Oui" }], cree_le: t(3) },
  ];
  const cartes = [{ id: "k1", genre: "reponse", statut: "proposee", donnees: { message: "Bonjour" }, cree_le: t(4) }];
  const items = filDepuis(messages, cartes);
  const cles = clesDuFil(items);
  assert.equal(new Set(cles).size, cles.length, "chaque élément a sa clé");
  assert.equal(cles[0], `personne:${empreinte("Oui")}`);
  assert.equal(cles[2], `personne:${empreinte("Oui")}:1`, "le second « Oui » est un autre élément");
  assert.equal(cles[3], "carte:k1");
  // Pendant le flux, l'écran calcule la clé du message envoyé avec le fil déjà là : la même que celle que la base rendra.
  const avant = filDepuis(messages.slice(0, 2), []);
  const vivant = clesDuFil([...avant, { genre: "personne", texte: "Oui" }]).pop();
  assert.equal(vivant, cles[2]);
  // Les clés ne dépendent pas du rang : un message ajouté plus haut ne change pas celle des autres éléments.
  assert.equal(clesDuFil(filDepuis(messages.slice(1), cartes)).includes("carte:k1"), true);
});

test("signature d'une carte : changée par la base (statut, données, décision), pas par une relecture identique", () => {
  const c = { id: "k", statut: "proposee", titre: "Réponse au client", donnees: { message: "Bonjour" }, avertissements: [] };
  assert.equal(signatureCarte(c), signatureCarte(structuredClone(c)));
  assert.notEqual(signatureCarte(c), signatureCarte({ ...c, statut: "validee" }));
  assert.notEqual(signatureCarte(c), signatureCarte({ ...c, donnees: { message: "Bonsoir" } }));
  assert.notEqual(signatureCarte(c), signatureCarte({ ...c, decide_par: "u2" }));
  // La carte reçue pendant le flux (sans decide_par) et relue en base (decide_par null) : la même.
  assert.equal(signatureCarte({ ...c, decide_par: null, decide_le: null }), signatureCarte(c));
});

// Un parent minimal (childNodes, insertBefore, remove) qui compte ce qui bouge.
function parent() {
  const p = { childNodes: [], poses: 0 };
  const noeud = (nom) => ({ nom, remove() { const i = p.childNodes.indexOf(this); if (i >= 0) p.childNodes.splice(i, 1); } });
  p.insertBefore = (x, ref) => {
    const i = p.childNodes.indexOf(x);
    if (i >= 0) p.childNodes.splice(i, 1);
    const j = ref ? p.childNodes.indexOf(ref) : -1;
    p.childNodes.splice(j >= 0 ? j : p.childNodes.length, 0, x);
    p.poses++;
  };
  return { p, noeud };
}

test("placerEnfants : un élément déjà à sa place n'est pas touché ; seul ce qui arrive ou part bouge", () => {
  const { p, noeud } = parent();
  const [a, b, c, d] = ["a", "b", "c", "d"].map(noeud);
  assert.equal(placerEnfants(p, [a, b, c]), 3);
  // Une relecture identique : rien ne bouge (avant, environ 2 000 nœuds refaits pour une conversation de 240 messages).
  assert.equal(placerEnfants(p, [a, b, c]), 0);
  // Une réponse qui arrive : un seul nœud posé, en bas.
  assert.equal(placerEnfants(p, [a, b, c, d]), 1);
  assert.deepEqual(p.childNodes.map((x) => x.nom), ["a", "b", "c", "d"]);
  // Une carte remplacée au milieu, un élément retiré.
  const b2 = noeud("b2");
  assert.equal(placerEnfants(p, [a, b2, d]), 1);
  assert.deepEqual(p.childNodes.map((x) => x.nom), ["a", "b2", "d"]);
});

test("réponse interrompue : reconnue au retour (rechargement, autre appareil), jamais pendant qu'elle travaille", () => {
  const u = { role: "user", contenu: [{ type: "text", text: "Course demain ?" }] };
  const a = { role: "assistant", contenu: [{ type: "text", text: "Pickup à 09:00." }] };
  const outil = { role: "assistant", contenu: [{ type: "tool_use", id: "t1", name: "planifier_course", input: {} }] };
  assert.equal(etatReponse({ enCoursBase: true, messages: [a, u] }), "en_cours");
  assert.equal(etatReponse({ messages: [a, u] }), "interrompue", "le message attend sa réponse et rien ne travaille");
  assert.equal(etatReponse({ messages: [u, outil] }), "interrompue", "un outil resté sans résultat");
  assert.equal(etatReponse({ messages: [u, a] }), "");
  assert.equal(etatReponse({ messages: [] }), "");
});

test("« Relancer » : seulement dans une conversation existante, sans texte ni fichier ni WhatsApp, et seulement si une réponse manque", () => {
  assert.deepEqual(lireReprise({ texte: "Bonjour" }), { reprise: false });
  assert.deepEqual(lireReprise({ reprendre: true, conversation_id: "c" }), { reprise: true });
  assert.deepEqual(lireReprise({ reprendre: true }), { erreur: "message_invalide" });
  assert.deepEqual(lireReprise({ reprendre: true, conversation_id: "c", texte: "x" }), { erreur: "message_invalide" }, "jamais un second message par ce chemin");
  assert.deepEqual(lireReprise({ reprendre: true, conversation_id: "c", fichiers: [{}] }), { erreur: "message_invalide" });
  assert.deepEqual(lireReprise({ reprendre: true, conversation_id: "c", whatsapp_conversation_id: "w" }), { erreur: "message_invalide" });
  assert.equal(attendReponse({ role: "user", contenu: [{ type: "text", text: "x" }] }), true);
  assert.equal(attendReponse({ role: "user", contenu: [{ type: "tool_result", tool_use_id: "t", content: "{}" }] }), true);
  assert.equal(attendReponse({ role: "assistant", contenu: [{ type: "tool_use", id: "t" }] }), true);
  assert.equal(attendReponse({ role: "assistant", contenu: [{ type: "text", text: "fini" }] }), false, "relancer deux fois ne refait pas deux réponses");
  assert.equal(attendReponse(null), false);
});

test("fonction agent : l'échange va au bout même si l'écran part, n'attend jamais l'écran, note son étape, reprend sans réécrire", () => {
  const f = lire("supabase/functions/agent/index.ts");
  assert.match(f, /enFond\(\(async \(\) => \{\n\s+try \{\n\s+await echange\(\);/, "EdgeRuntime.waitUntil garde l'échange en vie");
  assert.match(f, /function enFond<T>\(tache: Promise<T>\): Promise<T> \{\n\s+try \{\n\s+\(globalThis as unknown as \{ EdgeRuntime\?: \{ waitUntil/);
  // Le flux n'est jamais attendu : un navigateur qui ne lit plus (veille) ne bloque pas l'échange.
  assert.match(f, /ecrivain\.write\(enc\.encode\(`\$\{JSON\.stringify\(ev\)\}\\n`\)\)\.catch\(\(\) => \{\}\);\n\s+return Promise\.resolve\(\);/);
  assert.match(f, /sb\.rpc\("noter_agent_etape", \{ p_conversation: verrou\.id, p_jeton: verrou\.jeton, p_etape: e\.slice\(0, 60\) \}\)/);
  assert.match(f, /if \(!reprise\) await garder\("user", contenuPersonne/);
  // Jamais dans une discussion pleine remplacée à l'instant : abandonner rouvre l'ancienne et retire la nouvelle.
  assert.match(f, /if \(reprise && \(remplace \|\| !attendReponse\(\(anciens\.data \|\| \[\]\)\[0\]\)\)\) return abandonner\(\{ erreur: "rien_a_reprendre" \}, 409\);/);
  assert.ok(f.indexOf("if (reprise && (remplace") > f.indexOf("const abandonner = async"));
  assert.doesNotMatch(f, /await ecrivain\.close\(\)/, "la fin n'attend pas un navigateur qui ne lit plus");
  const m = lire("docs/gestion/migration-140-agent-etape.sql");
  assert.match(m, /create or replace function noter_agent_etape\(p_conversation uuid, p_jeton uuid, p_etape text\) returns boolean language plpgsql security invoker/);
  assert.match(m, /where id = p_conversation and reponse_jeton = p_jeton for update;/, "seulement avec le jeton, lu avec « for update »");
  assert.match(m, /new\.reponse_etape := old\.reponse_etape;/, "jamais écrite par une mise à jour ordinaire");
  assert.match(lire("docs/gestion/retour-140-agent-etape.sql"), /drop column if exists reponse_etape/);
});

test("écran : relecture au retour sur l'onglet, fil par clés, retouche et position gardées, conversation ouverte sur place", () => {
  const v = lire("src/gestion/js/views/agent.mjs");
  assert.match(v, /document\.addEventListener\("visibilitychange", auRetour\);\n\s+window\.addEventListener\("online", auRetour\);\n\s+window\.addEventListener\("pageshow", auRetourPage\);/, "le temps réel a pu manquer des signaux pendant l'absence");
  assert.match(v, /placerEnfants\(zoneFil, \[teteCourante, fil\.plusAnciens && conv \? boutonPlusAnciens : null, \.\.\.corpsCourant/, "plus de replaceChildren de tout le fil");
  assert.doesNotMatch(v, /zoneFil\.replaceChildren\(\.\.\.\[bandeauAutreEntreprise\(\)/);
  assert.match(v, /zone\.value = textesSaisis\.has\(c\.id\) \? textesSaisis\.get\(c\.id\) : d\.message \|\| "";/, "la réponse au client retouchée survit à un redessin");
  assert.match(v, /racine\.apresInsertion = \(\) => \{/, "la position se place quand l'écran est dans la page");
  assert.match(v, /if \(racine\.classList\.contains\("avec-fil"\)\) history\.replaceState\(null, "", `#\/agent\/\$\{c\.id\}`\);\n\s+else \(history\.pushState\(null, "", `#\/agent\/\$\{c\.id\}`\), \(adressePoussee = true\)\);\n\s+ouvrir\(c\.id\);/, "une conversation s'ouvre sans reconstruire l'écran ; le retour ramène à la liste");
  assert.match(v, /if \(cetteOuverture !== ouverture\) return;/, "deux taps rapides n'affichent jamais le fil de la mauvaise conversation");
  assert.match(v, /if \(e && !e\.fini\) attacher\(e, \{ rejeu: true \}\);/);
  // Les avis (erreur avec « Renvoyer », réponse interrompue avec « Relancer ») sont gardés comme données et dessinés par l'écran affiché :
  // leur bouton n'agit jamais sur un écran quitté.
  assert.match(v, /vivant\.avis\.push\(\{ flux: ev \}\)/);
  assert.match(v, /if \(echecReel\(r\)\) avis\.push\(\{ fin: r \}\);/);
  assert.match(v, /const noeudsAvis = new WeakMap\(\);/);
  assert.doesNotMatch(v, /\.avis\.push\(noeud/);
  // L'état des cartes vit hors de l'écran (motif, validation en cours, lieux, quantités) : déclaré au niveau du module.
  for (const nom of ["resultats", "motifs", "enValidation", "corrections", "lieuxSaisis", "qtesSaisies", "textesSaisis"]) assert.match(v, new RegExp(`^const ${nom} = new (Map|Set)\\(\\);$`, "m"), nom);
});

test("plus de 400 messages : une relecture garde les pages plus anciennes déjà chargées, sans doublon ; la démo n'est pas touchée", () => {
  const m = (id) => ({ id, role: "user", contenu: [] });
  const ancien = { messages: [m(1), m(2), m(3), m(4), m(5)], cartes: [], plusAnciens: false };
  // La relecture rend les derniers (3 à 6) et dit qu'il y en a d'autres avant.
  const lu = { messages: [m(3), m(4), m(5), m(6)], cartes: [{ id: "k" }], plusAnciens: true };
  const f = fusionnerFil(ancien, lu);
  assert.deepEqual(f.messages.map((x) => x.id), [1, 2, 3, 4, 5, 6]);
  assert.equal(f.plusAnciens, false, "tout le début est déjà là");
  assert.deepEqual(f.cartes, [{ id: "k" }]);
  assert.equal(fusionnerFil(ancien, { ...lu, plusAnciens: false }).messages.length, 4, "une relecture complète fait foi");
  const demo = { messages: [{ id: "b" }, { id: "c" }], cartes: [], plusAnciens: true };
  assert.equal(fusionnerFil({ messages: [{ id: "a" }] }, demo), demo, "ids texte (démo) : jamais de fusion");
  assert.equal(fusionnerFil(null, lu), lu);
  assert.equal(fusionnerFil(ancien, null), ancien);
});

test("identifiant d'envoi (migration 141) : seulement un uuid, jamais pour une reprise ; « deja_recu » suit la conversation", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  assert.equal(lireEnvoi({ envoi_id: id }), id);
  assert.equal(lireEnvoi({ envoi_id: id.toUpperCase() }), id);
  assert.equal(lireEnvoi({ envoi_id: "pas un uuid" }), null);
  assert.equal(lireEnvoi({ envoi_id: id, reprendre: true }), null);
  assert.deepEqual(dejaRecu({ data: { ok: false, raison: "deja_recu" } }, "c1"), { corps: { erreur: "deja_recu", conversation_id: "c1" }, status: 409 });
  assert.equal(dejaRecu({ data: { ok: true, jeton: id } }, "c1"), null);
  assert.equal(dejaRecu({ error: { code: "PGRST202" } }, "c1"), null);
  const f = lire("supabase/functions/agent/index.ts");
  assert.match(f, /const connu = await sb\.rpc\("agent_envoi_connu", \{ p_envoi: envoiId \}\);/, "un renvoi ne crée pas une seconde conversation");
  assert.match(f, /if \(!brute \|\| fonctionAbsente\(brute\.error\)\) brute = await sb\.rpc\("prendre_agent_conversation", \{ p_conversation: conv!\.id \}\);/, "sans la migration 141 : la prise de la 133");
  assert.match(f, /globalThis\.addEventListener\("beforeunload", surArret\);/, "limite de durée : conversation rendue, échec noté");
  const v = lire("src/gestion/js/views/agent.mjs");
  assert.match(v, /const envoiId = reprendre \? null : m\.envoiEnAttente && m\.envoiEnAttente\.texte === texte && !!texte \? m\.envoiEnAttente\.id : nouvelEnvoi\(\);/, "« Renvoyer » garde l'identifiant");
  assert.match(v, /const echecReel = \(r\) => !!r && !!r\.erreur && !\["coupure", "deja_recu"\]\.includes\(r\.erreur\);/);
  const m = lire("docs/gestion/migration-141-agent-envoi-unique.sql");
  assert.match(m, /create unique index if not exists agent_messages_envoi_unique on agent_messages \(conversation_id, envoi_id\) where envoi_id is not null;/);
  assert.match(m, /from agent_conversations where id = p_conversation for update;\n\s+if not found then[\s\S]{0,120}\n\s+if p_envoi is not null and exists \(select 1 from agent_messages where conversation_id = p_conversation and envoi_id = p_envoi\)/, "vérifié sous le même « for update » que la prise");
});

test("écran : occupé pendant une réponse (pas de rechargement de version), contrat de routeur, texte par image, liste à clé", () => {
  const v = lire("src/gestion/js/views/agent.mjs");
  assert.match(v, /racine\.toggleAttribute\("data-occupe", !!vivant \|\| preparation \|\| enValidation\.size > 0 \|\| pieces\.fichiers\(\)\.length > 0\);/);
  assert.match(lire("src/gestion/js/app.mjs"), /if \(document\.querySelector\("#principal \[data-occupe\]"\)\) return true;/, "app.mjs lit data-occupe (saisieEnCours)");
  assert.match(v, /racine\.naviguer = \(hash\) => \{/);
  assert.match(v, /racine\.actualiser = \(\) => \{/);
  assert.match(v, /imageBulle = parImage\(\(\) => \{/, "la bulle se refait au plus une fois par image");
  assert.match(v, /placerEnfants\(listeUl, lis\);/, "liste à clé");
  assert.doesNotMatch(v, /vider\(colonneListe\)/, "la colonne de la liste n'est plus vidée (défilement gardé)");
  assert.match(lire("src/gestion/css/app.css"), /@media \(prefers-reduced-motion: reduce\) \{ \.agent-arrivee \{ animation: none; \} \}/);
});
