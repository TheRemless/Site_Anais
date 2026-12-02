// Relecture indépendante de la PR 371 (29.11.2026) : un test par constat corrigé, R371-02 à R371-15 (R371-01 : gestion-whatsapp-mise-en-ligne).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as S from "../supabase/functions/whatsapp-envoi/calc.js";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ORG = "aaaaaaaa-0000-4000-8000-00000000a000";
const MAINTENANT = Date.parse("2026-11-29T12:00:00Z");
const uuid = (i) => `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;

// ---- R371-02 : purge du bucket des envois, page après page --------------------------------------------------------------------------------
test("R371-02 : 250 fichiers dont 120 non reconnus en tête, les 130 reconnus sont tous purgés", async () => {
  const fichiers = [];
  for (let i = 0; i < 250; i++) {
    const t = MAINTENANT - 5 * 3600_000 + i * 1000;
    const name = i < 120 ? `${t}-inconnu-${i}.bin` : `${t}-${uuid(i)}.${i % 2 ? "pdf" : "jpg"}`;
    fichiers.push({ id: String(i), name, created_at: new Date(t).toISOString() });
  }
  const effaces = [];
  const appels = [];
  const lister = async (offset, limite) => {
    appels.push(offset);
    const restants = fichiers.filter((f) => !effaces.includes(`${ORG}/${f.name}`));
    return { data: restants.slice(offset, offset + limite), error: null };
  };
  const effacer = async (chemins) => {
    assert.ok(chemins.length <= 100, "par paquets de 100 au plus");
    effaces.push(...chemins);
    return { error: null };
  };
  const n = await S.purgerDossierSortant({ lister, effacer, dossier: ORG, maintenant: MAINTENANT });
  assert.equal(n, 130);
  assert.equal(effaces.length, 130);
  assert.ok(effaces.every((c) => S.cheminSortantValide(c, ORG)), "jamais un fichier non reconnu");
  assert.deepEqual(appels, [0, 100, 200], "trois pages, jusqu'à la page incomplète");
});

test("R371-02 : la lecture s'arrête au premier fichier de moins d'une heure (liste triée), erreur remontée", async () => {
  const vieux = Array.from({ length: 100 }, (_, i) => ({ id: String(i), name: `${MAINTENANT - 2 * 3600_000}-${uuid(i)}.png`, created_at: new Date(MAINTENANT - 2 * 3600_000).toISOString() }));
  vieux[99] = { id: "99", name: `${MAINTENANT - 60_000}-${uuid(99)}.png`, created_at: new Date(MAINTENANT - 60_000).toISOString() };
  const appels = [];
  const n = await S.purgerDossierSortant({ lister: async (o) => (appels.push(o), { data: vieux, error: null }), effacer: async () => ({ error: null }), dossier: ORG, maintenant: MAINTENANT });
  assert.equal(n, 99);
  assert.deepEqual(appels, [0]);
  await assert.rejects(S.purgerDossierSortant({ lister: async () => ({ data: null, error: { message: "refus" } }), effacer: async () => ({ error: null }), dossier: ORG }), /refus/);
});

test("R371-02 : la fonction whatsapp purge par pages, et whatsapp est à redéployer", () => {
  const wa = lire("supabase/functions/whatsapp/index.ts");
  assert.match(wa, /await purgerDossierSortant\(\{/);
  assert.match(wa, /stockage\.list\(ORGANISATION, \{ limit: limite, offset, sortBy/);
  assert.doesNotMatch(wa, /limit: 100, sortBy/);
  assert.match(lire("docs/gestion/whatsapp.md"), /\*\*Fonctions\*\*, une fois les huit migrations passées : `whatsapp-envoi`[^\n]*et `whatsapp` \(elle embarque `whatsapp-envoi\/calc\.js`/);
});

// ---- R371-03 : page précédente par curseur composé (date, id) -------------------------------------------------------------------------
import { curseurDe, avantCurseur, filtreAvant, ordreMessages, fusionnerMessages } from "../src/gestion/js/whatsapp-direct-calc.mjs";

test("R371-03 : quatre messages de la même seconde à cheval sur la coupure, aucun sauté en remontant", () => {
  const base = Date.parse("2026-11-20T08:00:00Z");
  // 520 messages ; les n° 19 à 22 (en partant du plus ancien, 1 à 520) partagent la même seconde.
  const tous = Array.from({ length: 520 }, (_, i) => {
    const n = i + 1;
    const t = n >= 19 && n <= 22 ? base + 19_000 : base + n * 1000;
    return { id: `m-${String(n).padStart(4, "0")}`, conversation_id: "c", sens: "entrant", envoye_le: new Date(t).toISOString() };
  }).sort(() => Math.random() - 0.5);
  const tries = [...tous].sort(ordreMessages);
  const premiers = tries.slice(-500); // lecture initiale : les 500 derniers (coupure entre le n° 20 et le n° 21)
  assert.equal(premiers[0].id, "m-0021");
  // La base (et la démo) : strictement avant le curseur, les plus récents d'abord, 150 au plus.
  const lirePage = (curseur, limite = 150) => tous.filter((m) => avantCurseur(m, curseur)).sort(ordreMessages).slice(-limite);
  const page = lirePage(curseurDe(premiers[0]));
  assert.deepEqual(page.map((m) => m.id), tries.slice(0, 20).map((m) => m.id), "les n° 1 à 20, dont 19 et 20 de la même seconde que 21 et 22");
  const fil = fusionnerMessages(premiers, { relus: page });
  assert.equal(fil.length, 520);
  assert.equal(new Set(fil.map((m) => m.id)).size, 520, "aucun doublon");
  // L'ancien curseur (date seule) aurait sauté les n° 19 et 20.
  const ancien = tous.filter((m) => Date.parse(m.envoye_le) < Date.parse(premiers[0].envoye_le));
  assert.ok(!ancien.some((m) => m.id === "m-0019" || m.id === "m-0020"));
});

test("R371-03 : le filtre PostgREST et les deux magasins suivent le même curseur", () => {
  assert.equal(filtreAvant({ le: "2026-11-20T08:00:19+00:00", id: "ab" }), 'envoye_le.lt."2026-11-20T08:00:19+00:00",and(envoye_le.eq."2026-11-20T08:00:19+00:00",id.lt."ab")');
  assert.equal(filtreAvant("2026-11-20T08:00:19Z"), 'envoye_le.lt."2026-11-20T08:00:19Z"', "une date seule reste acceptée");
  assert.equal(filtreAvant(null), null);
  const sb = lire("src/gestion/js/store-supabase.mjs");
  assert.match(sb, /return avantLe \? q\.or\(filtreAvant\(avantLe\)\) : q;/);
  assert.match(sb, /const recents = \(q\) => q\.order\("envoye_le", \{ ascending: false \}\)\.order\("id", \{ ascending: false \}\)\.limit\(max\);/);
  assert.doesNotMatch(sb, /q\.lt\("envoye_le", avantLe\)/);
  assert.match(lire("src/gestion/js/store-local.mjs"), /\(!avant \|\| avantCurseur\(m, avant\)\)\)\.sort\(ordreMessages\)/);
  assert.match(lire("src/gestion/js/views/whatsapp.mjs"), /whatsappMessages\(c\.id, \{ avant: curseurDe\(plusAncien\), limite: FENETRE_MESSAGES \}\)/);
});

// ---- R371-04 : la clé d'une ligne contient les étapes et le nom de la personne attribuée -----------------------------------------------------
test("R371-04 : une ligne est refaite quand ses étapes ou le nom de l'équipier changent", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const cle = vue.slice(vue.indexOf("function cleLigne("), vue.indexOf("function ligneConversation("));
  assert.match(cle, /const etapes = etapesDisponibles\(\) && conversationClient\(c\) \? etapesDe\(c\) : null;/, "comme pastillesEtapes dans la ligne");
  assert.match(cle, /const assigne = attributionActive\(\) && c\.assigne_a \? \[nomEquipier\(c\.assigne_a\), c\.assigne_a === moiId\(\)\] : null;/);
  assert.match(cle, /etapesDisponibles\(\), etapes, assigne\]\);/);
  // Tout ce que ligneNeuve lit hors de `c` et de la proposition entre dans la clé.
  const ligne = vue.slice(vue.indexOf("function ligneNeuve("), vue.indexOf("function marquerTouchee("));
  for (const lu of ["pastillesEtapes(c)", "nomEquipier(c.assigne_a)", "moiId()", "attenteClient(c, prop)", "nomConversation(c, clientDe(c))"]) assert.ok(ligne.includes(lu), lu);
  for (const cles of ["etapesDe(c)", "nomEquipier(c.assigne_a)", "moiId()", "attenteClient(c, prop)", "nomConversation(c, clientDe(c))"]) assert.ok(cle.includes(cles), cles);
});

// ---- R371-05 : annonce des messages reçus aux lecteurs d'écran -----------------------------------------------------------------------------
import { entrantsArrives } from "../src/gestion/js/whatsapp-direct-calc.mjs";

test("R371-05 : un lot de messages du client est compté une fois ; rien pour les sortants, les statuts ni le passé", () => {
  const m = (id, sens = "entrant", extra = {}) => ({ id, sens, envoye_le: `2026-11-29T10:00:0${id.length}Z`, ...extra });
  const avant = [m("a"), m("b", "sortant")];
  assert.equal(entrantsArrives([...avant, m("c"), m("d")], { connues: new Set(["a", "b"]), dernierAvant: "b" }), 2, "deux messages reçus d'un coup : une annonce de 2");
  assert.equal(entrantsArrives([...avant, m("c", "sortant", { origine: "gestion" })], { connues: new Set(["a", "b"]), dernierAvant: "b" }), 0, "un message envoyé : rien");
  assert.equal(entrantsArrives(avant, { connues: new Set(["a", "b"]), dernierAvant: "b" }), 0, "un statut changé (aucun nouveau message) : rien");
  assert.equal(entrantsArrives([m("z"), ...avant], { connues: new Set(["a", "b"]), dernierAvant: "b" }), 0, "messages plus anciens chargés au-dessus : rien");
  assert.equal(entrantsArrives([...avant, m("c")], { connues: new Set(["a", "b"]), dernierAvant: "" }), 0, "première ouverture : rien");
  assert.equal(entrantsArrives([...avant, { id: "local:1", local: true, sens: "entrant" }], { connues: new Set(), dernierAvant: "b" }), 0, "jamais une bulle locale");
});

test("R371-05 : une région polie, hors de la liste des bulles, alimentée par la mise à jour sur place", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /regionArrivees = h\("div", \{ class: "visuellement-cache wa-annonce", role: "status", "aria-live": "polite", "aria-atomic": "true" \}\);\n    document\.body\.append\(regionArrivees\);/);
  assert.match(vue, /const arrives = idOuvert && existe \? entrantsArrives\(messages, \{ connues: new Set\(dejaAffichees\), dernierAvant \}\) : 0;/);
  assert.doesNotMatch(vue, /\{ class: "wa-messages", [^}]*aria-live/, "pas sur la liste des bulles elle-même");
  const en = lire("src/gestion/js/i18n-en-fluide.mjs");
  assert.match(en, /"Nouveau message de \{nom\}": "New message from \{nom\}"/);
  assert.match(en, /"\{n\} nouveaux messages de \{nom\}": "\{n\} new messages from \{nom\}"/);
});

// ---- R371-06 : purge des événements de notification, reprise par le socle --------------------------------------------------------------------
test("R371-06 : purger_whatsapp efface les événements de plus de 30 jours ; le retour remet la purge de la 64 ; la reprise par L21 est écrite", () => {
  const m147 = lire("docs/gestion/migration-147-whatsapp-notifications.sql");
  assert.match(m147, /create or replace function purger_whatsapp\(org uuid\)[\s\S]*delete from notifications_evenements where organisation_id = org and cree_le < now\(\) - interval '30 days';/);
  const r147 = lire("docs/gestion/retour-147-whatsapp-notifications.sql");
  assert.match(r147, /create or replace function purger_whatsapp\(org uuid\)/);
  assert.doesNotMatch(r147.slice(r147.indexOf("create or replace function purger_whatsapp")), /notifications_evenements/);
  const doc = lire("docs/gestion/whatsapp.md");
  assert.match(doc, /## Pour le système de notifications \(migration 147, reprise par le socle L19 et L21\)/);
  assert.match(doc, /\*\*Remplacer le corps de `whatsapp_signaler`\*\*/);
  assert.match(doc, /\*\*Supprimer `notifications_evenements`\*\*/);
  assert.match(doc, /whatsapp_lit_pour\(user, org\)/);
});

// ---- R371-07 : cibles de 44 px ------------------------------------------------------------------------------------------------------------
test("R371-07 : champs de recherche, boutons à icône et icône d'explication à 44 px au moins", () => {
  const css = lire("src/gestion/css/app.css");
  assert.match(css, /\.wa-recherche input\.wa-recherche-champ, \.wa-fil-recherche input\.wa-fil-recherche-champ \{[^}]*min-height: var\(--cible\);/);
  assert.match(css, /\.wa \.bouton-icone \{ min-width: var\(--cible\); min-height: var\(--cible\); \}/);
  assert.match(css, /\.explication-info \{[^}]*min-width: var\(--cible\); min-height: var\(--cible\); margin-block: -12px;/); // pas de 4 px (lot L12) : 44 - 20 = 24, -12 de chaque côté
  assert.doesNotMatch(css.slice(css.indexOf(".wa-recherche {")), /min-height: 40px/);
});

// ---- R371-08 : J, K et R sans Maj ------------------------------------------------------------------------------------------------------------
test("R371-08 : Maj+J, Maj+K et Maj+R ne déclenchent rien (seules les lettres seules)", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const clavier = vue.slice(vue.indexOf("function poserClavier("), vue.indexOf("// Glisser-déposer un fichier"));
  assert.match(clavier, /if \(!racine \|\| e\.defaultPrevented \|\| e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| e\.shiftKey \|\| document\.querySelector\("\.modal-fond"\)\) return;/);
  assert.ok(clavier.indexOf("e.shiftKey") < clavier.indexOf('k === "j"'), "la garde passe avant les raccourcis");
});

// ---- R371-09 : un seul écouteur de fin de retour bref --------------------------------------------------------------------------------------
test("R371-09 : l'écouteur « wa-ephemere-fin » est posé une fois et ne retient pas un écran détaché", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  const r = vue.slice(vue.indexOf("let ecranEnAttente = null;"), vue.indexOf("// Retour bref sur un bouton (« Copié »"));
  assert.equal((vue.match(/addEventListener\("wa-ephemere-fin"/g) || []).length, 1, "un seul endroit");
  assert.match(r, /if \(!ecouteEphemere\) \{\n    ecouteEphemere = true;\n    document\.addEventListener\("wa-ephemere-fin", \(\) => ecranEnAttente && ecranEnAttente\.fin\(\)\);/);
  assert.doesNotMatch(vue, /removeEventListener\("wa-ephemere-fin"/, "plus rien à retirer : l'écouteur global ne garde que l'écran en attente");
  assert.match(r, /if \(ecranEnAttente && ecranEnAttente\.live !== live\) ecranEnAttente\.live\.repriseFocus = false;\n  ecranEnAttente = \{ live, fin \};/);
});

// ---- R371-12 : les contrôles du catalogue jouent la 146 ----------------------------------------------------------------------------------
test("R371-12 : verif-equipe-reglages et verif-partenaires-supprimer comparent le catalogue entier, migration 146 jouée", () => {
  for (const f of ["docs/gestion/verif-equipe-reglages.mjs", "docs/gestion/verif-partenaires-supprimer.mjs"]) {
    const v = lire(f);
    assert.doesNotMatch(v, /TOUTES_PERMISSIONS\.filter\(\(p\) => !p\.startsWith\("whatsapp\."\)\)/, f);
    assert.match(v, /JSON\.stringify\(\[\.\.\.TOUTES_PERMISSIONS\]\.sort\(\)\)/, f);
    // Depuis le 02.12.2026, toutes les migrations du dépôt par le chargeur partagé (tests/gestion-verif-migrations.test.js), plus de plage.
    assert.match(v, /from "\.\/verif-migrations\.mjs"/, `${f} : les migrations 100 et suivantes sont lues (chargeur partagé)`);
    assert.match(v, /ok\((migsSuite|migs)\.includes\("migration-146-whatsapp-droits\.sql"\), "la migration 146 est jouée"\);/, f);
  }
});

// ---- R371-14 : plus de chrono dans les tests de cette PR -----------------------------------------------------------------------------------
test("R371-14 : les gardes de performance comptent des lectures, aucun test WhatsApp ne mesure un temps", () => {
  for (const f of fs.readdirSync(new URL("./", import.meta.url)).filter((n) => /whatsapp.*\.test\.js$/.test(n) && n !== "gestion-whatsapp-relecture-371.test.js")) {
    const t = lire(`tests/${f}`);
    assert.doesNotMatch(t, /assert\.ok\([^)]*(performance\.now\(\)|ms <)/, f);
  }
  const e = lire("tests/gestion-whatsapp-etapes-relecture.test.js");
  assert.match(e, /assert\.ok\(suite === 0, `\$\{suite\} lectures d'éléments après l'indexation`\);/);
  assert.doesNotMatch(lire("tests/gestion-carnet-aonang-lanta.test.js"), /performance\.now\(\) - t0 < 250/);
});

// ---- R371-13 : deux onglets, même brouillon, un seul envoi ---------------------------------------------------------------------------------
import { synchroBrouillons } from "../src/gestion/js/views/whatsapp-brouillons.mjs";
import { brouillonsLibres } from "../src/gestion/js/whatsapp-saisie-calc.mjs";
import { ageFrappe } from "../src/gestion/js/whatsapp-brouillons-calc.mjs";

// Une base en mémoire comme whatsapp_brouillons (une ligne par personne, conversation, proposition), partagée par les deux onglets.
function baseBrouillons() {
  const lignes = new Map();
  let n = 0;
  return {
    lignes,
    whatsappBrouillons: async () => [...lignes.values()].map((x) => ({ ...x })),
    whatsappGarderBrouillon: async ({ conversation_id, proposition_id = null, texte = "", envoi_id = null }) => {
      const cle = `${conversation_id}:${proposition_id || ""}`;
      const maj_le = new Date(Date.parse("2026-11-29T10:00:00Z") + ++n * 1000).toISOString();
      if (!String(texte).trim()) return lignes.delete(cle), { efface: true, maj_le };
      lignes.set(cle, { conversation_id, proposition_id, texte, envoi_id, maj_le });
      return { efface: false, maj_le };
    },
  };
}
const memoire = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const onglet = (base, n) => {
  let i = 0;
  const libres = brouillonsLibres({ stockage: memoire(), tirer: () => `${n}${String(++i).padStart(7, "0")}-0000-4000-8000-000000000000`, proprietaire: () => "moi" });
  const synchro = synchroBrouillons({ store: base, libres, brouillons: new Map() });
  return { libres, synchro };
};

test("R371-13 : le même brouillon envoyé depuis deux onglets porte le même identifiant d'envoi", async () => {
  const base = baseBrouillons();
  const a = onglet(base, "a");
  const b = onglet(base, "b");
  await a.synchro.demarrer();
  await b.synchro.demarrer();
  // A écrit ; la copie partagée part (ici tout de suite, comme à la page cachée).
  a.libres.garder("c1", "On arrive à 9 h");
  a.synchro.frappe("c1", null, "On arrive à 9 h");
  await a.synchro.quitter("c1");
  const enBase = [...base.lignes.values()][0];
  assert.ok(enBase.envoi_id && enBase.envoi_id.startsWith("a"), "la base garde l'identifiant tiré par A");
  // B reçoit le brouillon (temps réel), puis les deux envoient le même texte.
  await b.synchro.relire();
  assert.equal(b.libres.texte("c1"), "On arrive à 9 h");
  const idA = a.libres.envoiPour("c1", "On arrive à 9 h");
  const idB = b.libres.envoiPour("c1", "On arrive à 9 h");
  assert.equal(idB, idA, "même identifiant : la fonction ne fait partir qu'un message (deja_recu)");
  // Le texte change dans B : nouvel identifiant, qui repasse par la base.
  b.libres.garder("c1", "On arrive à 10 h");
  b.synchro.frappe("c1", null, "On arrive à 10 h");
  await b.synchro.quitter("c1");
  assert.notEqual(b.libres.envoiPour("c1", "On arrive à 10 h"), idA);
  // Un troisième onglet (A vient de taper : la règle des 5 s le protège) reçoit le nouveau texte avec l'identifiant de B.
  const c = onglet(base, "c");
  await c.synchro.demarrer();
  assert.equal(c.libres.texte("c1"), "On arrive à 10 h");
  assert.equal(c.libres.envoiPour("c1", "On arrive à 10 h"), b.libres.envoiPour("c1", "On arrive à 10 h"), "il reprend celui de B pour le nouveau texte");
});

test("R371-13 : deux onglets qui tapent le même texte chacun de son côté finissent sur l'identifiant de la base", async () => {
  const base = baseBrouillons();
  const a = onglet(base, "a");
  const b = onglet(base, "b");
  await a.synchro.demarrer();
  await b.synchro.demarrer();
  a.libres.garder("c2", "ok");
  a.synchro.frappe("c2", null, "ok");
  await a.synchro.quitter("c2");
  b.libres.garder("c2", "ok");
  assert.notEqual(b.libres.envoiPour("c2", "ok"), a.libres.envoiPour("c2", "ok"), "avant de se voir, chacun le sien");
  await b.synchro.relire();
  assert.equal(b.libres.envoiPour("c2", "ok"), a.libres.envoiPour("c2", "ok"), "même texte en base : B reprend l'identifiant de la base");
});

// ---- R371-11 : l'envoi n'efface que le brouillon de ce qui part ------------------------------------------------------------------------------
test("R371-11 : whatsapp_ranger_envoi efface le brouillon de la proposition envoyée seulement, partout (base, fonction, démo, écran)", () => {
  const m = lire("docs/gestion/migration-136-whatsapp-brouillons.sql");
  assert.match(m, /create or replace function whatsapp_ranger_envoi\(org uuid, tel text, m jsonb, envoi uuid, auteur uuid, proposition uuid default null\)/);
  assert.match(m, /and proposition_id is not distinct from proposition;/);
  assert.match(m, /drop function if exists whatsapp_ranger_envoi\(uuid, text, jsonb, uuid, uuid\);/);
  for (const r of ["docs/gestion/retour-136-whatsapp-brouillons.sql", "docs/gestion/retour-135-whatsapp-envoi-id.sql"]) assert.match(lire(r), /drop function if exists whatsapp_ranger_envoi\(uuid, text, jsonb, uuid, uuid, uuid\);/, r);
  assert.match(lire("supabase/functions/whatsapp-envoi/index.ts"), /auteur: qui\.user\.id, proposition: demande\.proposition_id \|\| null \}\)/);
  const local = lire("src/gestion/js/store-local.mjs");
  assert.match(local, /b\.conversation_id === c\.id && \(b\.proposition_id \|\| null\) === \(proposition_id \|\| null\)\)\);/);
  assert.match(local, /b\.conversation_id === c\.id && !b\.proposition_id\)\);/);
  assert.match(lire("src/gestion/js/views/whatsapp.mjs"), /await synchro\.avantEnvoi\(c\.id, p \? p\.id : null\);/);
});

test("R371-11 : avant l'envoi, seule l'écriture en attente du brouillon envoyé est oubliée", async () => {
  const base = baseBrouillons();
  const a = onglet(base, "a");
  await a.synchro.demarrer();
  a.libres.garder("c3", "Message libre en cours");
  a.synchro.frappe("c3", null, "Message libre en cours");
  a.synchro.frappe("c3", "p1", "Réponse préparée retouchée");
  await a.synchro.avantEnvoi("c3", "p1");
  await a.synchro.quitter("c3");
  const lignes = [...base.lignes.values()];
  assert.deepEqual(lignes.map((x) => [x.proposition_id, x.texte]), [[null, "Message libre en cours"]], "le libre part encore vers la base, la réponse envoyée non");
});

// ---- R371-10 : une frappe hors connexion n'écrase plus une version plus récente --------------------------------------------------------
test("R371-10 : l'appareil revenu en ligne garde son texte et le propose, la version plus récente reste en base et dans son champ", async () => {
  // Base comme whatsapp_garder_brouillon : une frappe plus ancienne que la version gardée est refusée.
  const lignes = new Map();
  const ecrits = [];
  const store = {
    whatsappBrouillons: async () => [...lignes.values()].map((x) => ({ ...x })),
    whatsappGarderBrouillon: async (v) => {
      ecrits.push(v);
      const cle = `${v.conversation_id}:${v.proposition_id || ""}`;
      const avant = lignes.get(cle);
      if (avant && Date.parse(avant.frappe_le) > Date.parse(v.frappe_le)) return { refuse: "plus_recent", texte: avant.texte, envoi_id: avant.envoi_id, maj_le: avant.maj_le };
      const maj_le = new Date().toISOString();
      lignes.set(cle, { conversation_id: v.conversation_id, proposition_id: v.proposition_id, texte: v.texte, envoi_id: v.envoi_id, maj_le, frappe_le: v.frappe_le });
      return { maj_le };
    },
  };
  // L'autre appareil a écrit « Y » dans l'avenir proche de la frappe locale.
  lignes.set("c4:", { conversation_id: "c4", proposition_id: null, texte: "Y, tapé sur la tablette", envoi_id: null, maj_le: new Date().toISOString(), frappe_le: new Date(Date.now() + 60_000).toISOString() });
  const propositions = [];
  const appliques = [];
  const champ = { mode: "libre", zone: {}, appliquer: (t) => appliques.push(t), proposerTexte: (t) => propositions.push(t) };
  const libres = brouillonsLibres({ stockage: memoire(), proprietaire: () => "moi" });
  const synchro = synchroBrouillons({ store, libres, brouillons: new Map(), champ: () => champ });
  await synchro.demarrer();
  // Le téléphone tape « X » (hors connexion jusque-là), puis l'écriture part.
  libres.garder("c4", "X, tapé hors connexion");
  synchro.frappe("c4", null, "X, tapé hors connexion");
  await synchro.quitter("c4");
  assert.ok(ecrits.at(-1).frappe_le, "l'heure de la frappe part avec le texte");
  assert.equal(lignes.get("c4:").texte, "Y, tapé sur la tablette", "la base garde la plus récente");
  assert.equal(appliques.at(-1), "Y, tapé sur la tablette", "le champ libre prend la plus récente");
  assert.deepEqual(propositions, ["X, tapé hors connexion"], "le texte de cet appareil reste proposé");
  assert.equal(libres.texte("c4"), "Y, tapé sur la tablette");
});

test("R371-10 : la ligne « Remettre le texte de cet appareil » est dans le champ, en français et en anglais", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /const autreAppareil = h\("p", \{ class: "wa-saisie-autre", role: "status", hidden: true \}\);/);
  assert.match(vue, /s\.proposerTexte = \(texte\) => \{/);
  assert.match(vue, /zone\.dispatchEvent\(new Event\("input"\)\);/, "remis, il devient la frappe la plus récente");
  const en = lire("src/gestion/js/i18n-en-fluide.mjs");
  assert.match(en, /"Remettre le texte de cet appareil": "Restore this device's text"/);
  assert.match(en, /"Ce brouillon a été modifié sur un autre appareil\.": "This draft was changed on another device\."/);
  assert.match(lire("src/gestion/js/store-supabase.mjs"), /p_frappe_il_y_a_ms: ageFrappe\(frappe_le\) \}\);/);
  assert.match(lire("docs/gestion/migration-136-whatsapp-brouillons.sql"), /if avant\.id is not null and avant\.frappe_le is not null and avant\.frappe_le > frappe then/);
});

// ---- Revue de code du 29.11 (suite de R371-10) : un refus n'efface pas le « sale » d'un texte tapé depuis ----------------------------------
test("R371-10, refus : le texte tapé pendant l'écriture refusée reste à envoyer, une relecture ne le remplace pas", async () => {
  const serveur = { conversation_id: "c5", proposition_id: null, texte: "Y, tablette", envoi_id: null, maj_le: "2026-11-29T10:00:00.000Z" };
  let laisser;
  let horsLigne = true;
  const ecrits = [];
  const store = {
    whatsappBrouillons: async () => [{ ...serveur }],
    whatsappGarderBrouillon: async (v) => {
      ecrits.push(v.texte);
      if (ecrits.length === 1) await new Promise((ok) => (laisser = ok));
      if (v.texte === "X, téléphone") return { refuse: "plus_recent", texte: serveur.texte, envoi_id: null, maj_le: serveur.maj_le };
      if (horsLigne) throw new Error("hors connexion");
      Object.assign(serveur, { texte: v.texte, maj_le: "2026-11-29T10:00:05.000Z" });
      return { maj_le: serveur.maj_le };
    },
  };
  const appliques = [];
  const champ = { mode: "libre", zone: {}, appliquer: (t) => appliques.push(t), proposerTexte: () => {} };
  const libres = brouillonsLibres({ stockage: memoire(), proprietaire: () => "moi" });
  const synchro = synchroBrouillons({ store, libres, brouillons: new Map(), champ: () => champ });
  libres.garder("c5", "Y, tablette");
  await synchro.demarrer();
  libres.garder("c5", "X, téléphone");
  synchro.frappe("c5", null, "X, téléphone");
  const premier = synchro.quitter("c5");
  await new Promise((ok) => setImmediate(ok));
  // Pendant que l'écriture de « X » est en route, la personne continue : « X2 » attend son tour.
  libres.garder("c5", "X2, téléphone");
  synchro.frappe("c5", null, "X2, téléphone");
  laisser();
  await premier;
  await new Promise((ok) => setImmediate(ok));
  // « X2 » n'a pas pu partir (hors connexion). Une relecture arrive 6 s plus tard (champ sans focus, plus de frappe récente) : le champ
  // n'est pas remplacé par la version de la tablette.
  // Entre-temps la tablette a réécrit (« Y2 ») : sans le « sale », cet appareil prenait Y2 et « X2 » disparaissait sans être proposé.
  Object.assign(serveur, { texte: "Y2, tablette", maj_le: "2026-11-29T10:00:03.000Z" });
  const vrai = Date.now;
  Date.now = () => vrai() + 6000;
  try {
    await synchro.relire();
  } finally {
    Date.now = vrai;
  }
  horsLigne = false;
  assert.equal(libres.texte("c5"), "X2, téléphone", "le texte le plus récent de cet appareil reste");
  assert.deepEqual(appliques, [], "rien n'est écrit dans le champ");
  await synchro.quitter("c5");
  assert.equal(ecrits.at(-1), "X2, téléphone", "il part ensuite (la base départage : plus récent, il passe ; sinon il est proposé)");
  synchro.arreter();
});

// ---- Revue de code du 29.11 (suite de R371-10) : une horloge d'appareil décalée ne bloque plus l'enregistrement ----------------------------
test("R371-10, horloge : l'appareil envoie l'âge de sa frappe, la base calcule l'heure sur la sienne", () => {
  const maintenant = Date.parse("2026-11-29T10:00:00Z");
  // Téléphone en retard de 5 min : il croit être à 09:55 et tape à cet instant. Âge 0, pas « 09:55 » comparé à l'heure de la base.
  assert.equal(ageFrappe("2026-11-29T09:55:00Z", Date.parse("2026-11-29T09:55:00Z")), 0);
  assert.equal(ageFrappe("2026-11-29T09:58:30Z", maintenant), 90_000, "frappe d'il y a 90 s, même horloge");
  assert.equal(ageFrappe("2026-11-29T10:01:00Z", maintenant), 0, "jamais négatif");
  assert.equal(ageFrappe(null, maintenant), 0);
  assert.equal(ageFrappe("pas une date", maintenant), 0);
  const sql = lire("docs/gestion/migration-136-whatsapp-brouillons.sql");
  assert.match(sql, /p_frappe_il_y_a_ms bigint default null\) returns jsonb/);
  assert.match(sql, /frappe timestamptz := clock_timestamp\(\) - make_interval\(secs => greatest\(coalesce\(p_frappe_il_y_a_ms, 0\), 0\) \/ 1000\.0\);/);
  assert.match(sql, /drop function if exists whatsapp_garder_brouillon\(uuid, uuid, text, uuid, timestamptz\);/, "la version à l'heure d'appareil est retirée");
  assert.match(lire("docs/gestion/retour-136-whatsapp-brouillons.sql"), /drop function if exists whatsapp_garder_brouillon\(uuid, uuid, text, uuid, bigint\);/);
});

// ---- R371-15 : un gestionnaire ne garde jamais un objet remplacé -----------------------------------------------------------------------------
test("R371-15 : même HTML, autre proposition : le bouton est refait (l'identifiant entre dans la signature)", async () => {
  const { installerDom } = await import("./aides-dom.mjs");
  installerDom();
  const { transposer } = await import("../src/gestion/js/views/whatsapp-sur-place.mjs");
  const bouton = (pid, faire) => {
    const b = document.createElement("button");
    b.setAttribute("class", "secondaire wa-assistant");
    b.setAttribute("data-proposition", pid);
    b.append("Assistant");
    b.faire = faire;
    return b;
  };
  const tete = (pid, faire) => {
    const t = document.createElement("div");
    t.setAttribute("class", "wa-fil-tete");
    t.append(bouton(pid, faire));
    return t;
  };
  const vieux = document.createElement("section");
  vieux.append(tete("p1", "ancienne"));
  document.body.append(vieux);
  transposer(vieux, (() => { const n = document.createElement("section"); n.append(tete("p1", "même")); return n; })());
  assert.equal(vieux.children[0].children[0].faire, "ancienne", "même proposition : le nœud reste (rien n'est refait pour rien)");
  transposer(vieux, (() => { const n = document.createElement("section"); n.append(tete("p2", "nouvelle")); return n; })());
  assert.equal(vieux.children[0].children[0].faire, "nouvelle", "proposition remplacée, texte identique : le bouton est refait, avec le bon objet");
  vieux.remove();
});

test("R371-15 : chaque bouton dont le gestionnaire tient une proposition, un dossier ou une preuve porte son identifiant", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /class: "secondaire petit wa-demander", "data-proposition": idDe\(prop\), onclick: \(\) => demanderAssistant\(c, prop\)/);
  assert.match(vue, /class: "secondaire wa-assistant", "aria-label": tr\("Demander à l'assistant"\), "data-proposition": idDe\(prop\), onclick: \(e\) => demanderAssistant\(c, prop, e\.currentTarget\)/);
  assert.match(vue, /"data-proposition": idDe\(prop\), onclick: \(\) => versAssistant\(c, prop\)/);
  assert.match(vue, /"data-dossier": idDe\(voucherDe\), onclick: \(\) => envoyerVoucherDuDossier\(voucherDe\.id\)/);
  assert.match(vue, /"data-dossier": idDe\(dossier\), "data-preuve": idDe\(p, "message_id"\), onclick: \(\) => noterPaiementDepuis\(c, dossier, p\)/);
  assert.match(vue, /lier\(cartePret\(c, \{ lectureSeule, creerDossier: creerPret\(c, prop\)[^\n]*\{ proposition: idDe\(prop\) \}\)/);
  // Aucun autre gestionnaire d'un morceau comparé ne tient une proposition sans son identifiant.
  for (const l of vue.split("\n").filter((x) => /onclick: [^\n]*\(c, prop/.test(x))) assert.match(l, /data-proposition/, l.trim().slice(0, 120));
});
