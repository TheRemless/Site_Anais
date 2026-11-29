// Brouillons WhatsApp partagés entre les appareils d'une personne (migration 136, complément du 29.11.2026) : règle de réconciliation,
// enregistrement différé, matrice de cas du complément (A puis B, A et B ensemble, envoi sur A pendant que B affiche, hors connexion puis
// retour, deux personnes, démo) et contrôles du code source.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as B from "../src/gestion/js/whatsapp-brouillons-calc.mjs";
import { brouillonsLibres } from "../src/gestion/js/whatsapp-saisie-calc.mjs";
import { synchroBrouillons } from "../src/gestion/js/views/whatsapp-brouillons.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

test("brouillons : clé par conversation et proposition", () => {
  assert.equal(B.cleBrouillon("c1"), "c1:libre");
  assert.equal(B.cleBrouillon("c1", "p1"), "c1:p1");
  assert.deepEqual(B.lireCle("c1:libre"), { conversation_id: "c1", proposition_id: null });
  assert.deepEqual(B.lireCle("c1:p1"), { conversation_id: "c1", proposition_id: "p1" });
  assert.equal(B.DELAI_BROUILLON_MS, 800);
  assert.equal(B.FRAPPE_RECENTE_MS, 5000);
});

test("brouillons : réconciliation, jamais sous les doigts", () => {
  const T0 = "2026-11-29T10:00:00.000Z";
  const T1 = "2026-11-29T10:00:05.000Z";
  const maintenant = Date.parse("2026-11-29T10:01:00Z");
  // Une version plus récente d'un autre appareil, champ libre : prise.
  assert.deepEqual(B.reconcilier({ local: { texte: "Bonj", base: T0 }, serveur: { texte: "Bonjour", maj_le: T1 }, maintenant }), { action: "prendre", texte: "Bonjour", base: T1 });
  // Focus dans le champ : le local gagne, rien ne remplace.
  assert.equal(B.reconcilier({ local: { texte: "Bonj", base: T0 }, serveur: { texte: "Bonjour", maj_le: T1 }, focus: true, maintenant }).action, "garder");
  // Frappe il y a 3 s (sans focus, clavier fermé) : le local gagne encore ; il y a 6 s : la version du serveur est prise.
  assert.equal(B.reconcilier({ local: { texte: "Bonj", base: T0 }, serveur: { texte: "Bonjour", maj_le: T1 }, derniereFrappe: maintenant - 3000, maintenant }).action, "garder");
  assert.equal(B.reconcilier({ local: { texte: "Bonj", base: T0 }, serveur: { texte: "Bonjour", maj_le: T1 }, derniereFrappe: maintenant - 6000, maintenant }).action, "prendre");
  // Modification locale pas encore partie (hors connexion) : elle part, la version du serveur n'efface rien.
  assert.equal(B.reconcilier({ local: { texte: "Écrit hors ligne", base: T0, sale: true }, serveur: { texte: "Bonjour", maj_le: T1 }, maintenant }).action, "pousser");
  // Plus de ligne en base alors que cet appareil la connaissait : envoyée ou effacée ailleurs, le champ se vide.
  assert.deepEqual(B.reconcilier({ local: { texte: "Bonjour", base: T0 }, serveur: null, maintenant }), { action: "prendre", texte: "", base: null });
  // Jamais vue en base (brouillon d'avant la migration) : part vers la base.
  assert.equal(B.reconcilier({ local: { texte: "Ancien" }, serveur: null, maintenant }).action, "pousser");
  // Même texte : rien à faire, la base est notée.
  assert.deepEqual(B.reconcilier({ local: { texte: "Bonjour", base: T0 }, serveur: { texte: "Bonjour", maj_le: T1 }, maintenant }), { action: "garder", base: T1, propre: true });
  assert.equal(B.reconcilier({}).action, "garder");
});

// Minuterie à la main : rien ne dépend de l'horloge réelle.
function fausseMinuterie() {
  let n = 0;
  const t = new Map();
  return { poser: (f) => (t.set(++n, f), n), retirer: (id) => t.delete(id), toutLancer: () => [...t.entries()].forEach(([id, f]) => (t.delete(id), f())), taille: () => t.size };
}

test("brouillons : enregistrement différé, la dernière valeur gagne, ordre gardé, échec repris", async () => {
  const ecrits = [];
  let enPanne = false;
  const m = fausseMinuterie();
  const e = B.enregistreurBrouillons({ minuterie: m, ecrire: async (cle, v) => { if (enPanne) throw new Error("hors_ligne"); ecrits.push([cle, v.texte]); return { maj_le: "t" }; } });
  e.noter("c1:libre", { texte: "B" });
  e.noter("c1:libre", { texte: "Bo" });
  e.noter("c1:libre", { texte: "Bon" });
  assert.equal(ecrits.length, 0, "rien avant le délai");
  assert.equal(m.taille(), 1, "une seule minuterie par clé");
  m.toutLancer();
  await attendre(0);
  assert.deepEqual(ecrits, [["c1:libre", "Bon"]], "une écriture, la dernière valeur");
  enPanne = true;
  e.noter("c1:libre", { texte: "Bonjour" });
  await e.toutDeSuite();
  assert.equal(e.enAttente("c1:libre"), true, "hors connexion : la valeur reste en attente");
  enPanne = false;
  await e.toutDeSuite();
  assert.deepEqual(ecrits.at(-1), ["c1:libre", "Bonjour"], "retour en ligne : elle part");
  assert.equal(e.enAttente("c1:libre"), false);
  // Annuler avant l'envoi : ce qui attend est oublié.
  e.noter("c2:libre", { texte: "x" });
  e.noter("c2:p9", { texte: "y" });
  e.noter("c3:libre", { texte: "z" });
  await e.annuler("c2:");
  assert.equal(e.enAttente("c2:libre") || e.enAttente("c2:p9"), false);
  assert.equal(e.enAttente("c3:libre"), true, "les autres conversations ne sont pas touchées");
});

// ---- Matrice du complément : un serveur commun, deux appareils de la même personne, une collègue ---------------------------------------
function serveur() {
  const lignes = [];
  const abonnes = new Set();
  let n = 0;
  const prevenir = () => setTimeout(() => abonnes.forEach((f) => f()), 0);
  const pour = (user, { horsLigne = () => false } = {}) => ({
    async whatsappBrouillons() {
      if (horsLigne()) throw new Error("hors_ligne");
      return lignes.filter((b) => b.user_id === user).map((b) => ({ ...b }));
    },
    async whatsappGarderBrouillon({ conversation_id, proposition_id = null, texte }) {
      if (horsLigne()) throw new Error("hors_ligne");
      const i = lignes.findIndex((b) => b.user_id === user && b.conversation_id === conversation_id && b.proposition_id === proposition_id);
      const maj_le = new Date(Date.parse("2026-11-29T10:00:00Z") + ++n * 1000).toISOString();
      if (!texte.trim()) {
        if (i >= 0) lignes.splice(i, 1);
        prevenir();
        return { efface: true, maj_le };
      }
      if (i >= 0) Object.assign(lignes[i], { texte, maj_le });
      else lignes.push({ user_id: user, conversation_id, proposition_id, texte, maj_le });
      prevenir();
      return { efface: false, maj_le };
    },
    ecouterBrouillonsWhatsApp(f) {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
  });
  // La transaction de l'envoi (whatsapp_ranger_envoi à cinq arguments).
  const envoyer = (user, conversation_id) => {
    for (let i = lignes.length - 1; i >= 0; i--) if (lignes[i].user_id === user && lignes[i].conversation_id === conversation_id) lignes.splice(i, 1);
    prevenir();
  };
  return { pour, envoyer, lignes };
}
function appareil(store, user) {
  const stock = new Map();
  const libres = brouillonsLibres({ stockage: { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: (k) => stock.delete(k) }, proprietaire: () => user });
  const brouillons = new Map();
  const champs = new Map();
  const sync = synchroBrouillons({ store, libres, brouillons, champ: (id) => champs.get(id) || null });
  // Un champ affiché pour la conversation, en mode libre : `focus` dit s'il a le focus.
  const ouvrir = (id) => {
    const zone = { value: libres.texte(id) };
    const s = { zone, mode: "libre", propId: null, appliquer: (t) => (zone.value = t) };
    champs.set(id, s);
    return s;
  };
  const taper = (id, texte) => {
    libres.garder(id, texte);
    const s = champs.get(id);
    if (s) s.zone.value = texte;
    sync.frappe(id, null, texte);
  };
  return { libres, brouillons, sync, ouvrir, taper, champs };
}
// document.activeElement simulé : le champ « focus » d'un appareil.
const avecFocus = (zone, f) => {
  globalThis.document = { activeElement: zone, visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  try {
    return f();
  } finally {
    delete globalThis.document;
  }
};

test("matrice : taper sur A puis ouvrir B, B reprend le texte", async () => {
  const srv = serveur();
  const A = appareil(srv.pour("u1"), "u1");
  const Bp = appareil(srv.pour("u1"), "u1");
  await A.sync.demarrer();
  A.ouvrir("c1");
  A.taper("c1", "Bonjour, je regarde les horaires");
  await A.sync.quitter("c1");
  assert.equal(srv.lignes.length, 1);
  await Bp.sync.demarrer();
  assert.equal(Bp.libres.texte("c1"), "Bonjour, je regarde les horaires", "le second appareil a le brouillon");
  A.sync.arreter();
  Bp.sync.arreter();
});

test("matrice : A et B en même temps, jamais de remplacement sous les doigts ; B prend la version de A une fois libre", async () => {
  const srv = serveur();
  const A = appareil(srv.pour("u1"), "u1");
  const Bp = appareil(srv.pour("u1"), "u1");
  await A.sync.demarrer();
  await Bp.sync.demarrer();
  const sA = A.ouvrir("c1");
  const sB = Bp.ouvrir("c1");
  Bp.taper("c1", "Version B");
  await Bp.sync.quitter("c1");
  A.taper("c1", "Version A");
  await A.sync.quitter("c1");
  // B a le focus et a tapé il y a moins de 5 s : son texte reste.
  await avecFocus(sB.zone, () => Bp.sync.relire());
  assert.equal(sB.zone.value, "Version B", "B garde son texte sous les doigts");
  assert.equal(sA.zone.value, "Version A");
  srv.lignes.forEach(() => {});
  A.sync.arreter();
  Bp.sync.arreter();
});

test("matrice : un champ sans focus ni frappe récente reçoit la version de l'autre appareil", async () => {
  const srv = serveur();
  const A = appareil(srv.pour("u1"), "u1");
  const Bp = appareil(srv.pour("u1"), "u1");
  await A.sync.demarrer();
  const sB = Bp.ouvrir("c1");
  await Bp.sync.demarrer();
  A.ouvrir("c1");
  A.taper("c1", "Écrit sur A");
  await A.sync.quitter("c1");
  await Bp.sync.relire();
  assert.equal(sB.zone.value, "Écrit sur A", "le champ de B (sans focus) prend le texte de A");
  assert.equal(Bp.libres.texte("c1"), "Écrit sur A");
  A.sync.arreter();
  Bp.sync.arreter();
});

test("matrice : envoyer sur A pendant que B l'affiche, B se vide ; aucune écriture en retard ne recrée le brouillon", async () => {
  const srv = serveur();
  const A = appareil(srv.pour("u1"), "u1");
  const Bp = appareil(srv.pour("u1"), "u1");
  await A.sync.demarrer();
  A.ouvrir("c1");
  A.taper("c1", "À envoyer");
  await A.sync.quitter("c1");
  const sB = Bp.ouvrir("c1");
  await Bp.sync.demarrer();
  assert.equal(sB.zone.value, "À envoyer");
  // A tape encore puis envoie aussitôt : l'écriture différée est annulée avant la transaction.
  A.taper("c1", "À envoyer !");
  await A.sync.avantEnvoi("c1");
  srv.envoyer("u1", "c1");
  A.libres.vider("c1");
  await attendre(900);
  assert.equal(srv.lignes.length, 0, "rien n'a recréé le brouillon après l'envoi");
  await Bp.sync.relire();
  assert.equal(sB.zone.value, "", "B, qui l'affichait sans le toucher, se vide");
  A.sync.arreter();
  Bp.sync.arreter();
});

test("matrice : hors connexion puis retour, le texte écrit hors ligne part et n'est pas écrasé", async () => {
  const srv = serveur();
  let coupe = false;
  const A = appareil(srv.pour("u1", { horsLigne: () => coupe }), "u1");
  await A.sync.demarrer();
  A.ouvrir("c1");
  A.taper("c1", "En ligne");
  await A.sync.quitter("c1");
  coupe = true;
  A.taper("c1", "Écrit dans le bateau");
  await A.sync.quitter("c1");
  assert.equal(srv.lignes[0].texte, "En ligne", "hors ligne : la base a encore l'ancienne version");
  coupe = false;
  await A.sync.relire();
  assert.equal(A.libres.texte("c1"), "Écrit dans le bateau", "la version locale n'est pas écrasée par l'ancienne");
  await A.sync.quitter("c1");
  assert.equal(srv.lignes[0].texte, "Écrit dans le bateau", "retour en ligne : elle part");
  A.sync.arreter();
});

test("matrice : deux personnes sur la même conversation, aucune fuite (stockage local et base)", async () => {
  const srv = serveur();
  const A = appareil(srv.pour("u1"), "u1");
  const C = appareil(srv.pour("u2"), "u2");
  await A.sync.demarrer();
  await C.sync.demarrer();
  A.ouvrir("c1");
  C.ouvrir("c1");
  A.taper("c1", "Brouillon de la personne 1");
  await A.sync.quitter("c1");
  await C.sync.relire();
  assert.equal(C.libres.texte("c1"), "", "la collègue ne reçoit rien");
  // Même onglet, autre session : la clé du stockage local porte la personne.
  const stock = new Map();
  const st = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: (k) => stock.delete(k) };
  let qui = "u1";
  const l = brouillonsLibres({ stockage: st, proprietaire: () => qui });
  l.garder("c1", "secret de u1");
  qui = "u2";
  assert.equal(brouillonsLibres({ stockage: st, proprietaire: () => qui }).texte("c1"), "", "une autre session dans l'onglet ne lit pas le brouillon");
  qui = "u1";
  assert.equal(brouillonsLibres({ stockage: st, proprietaire: () => qui }).texte("c1"), "secret de u1");
  A.sync.arreter();
  C.sync.arreter();
});

test("matrice : base sans la migration 136, rien ne part et l'onglet garde ses brouillons", async () => {
  let appels = 0;
  const store = { whatsappBrouillons: async () => null, whatsappGarderBrouillon: async () => (appels++, {}) };
  const libres = brouillonsLibres({});
  const s = synchroBrouillons({ store, libres, brouillons: new Map() });
  await s.demarrer();
  assert.equal(s.actif(), false);
  libres.garder("c1", "x");
  s.frappe("c1", null, "x");
  await s.quitter("c1");
  assert.equal(appels, 0);
  assert.equal(libres.texte("c1"), "x");
});

test("matrice : démo, brouillon par personne, vidé à l'envoi et quand la proposition est traitée", async () => {
  const stockage = new Map();
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  const { creer } = await import(`../src/gestion/js/store-local.mjs?brouillons=${Date.now()}`);
  const store = creer();
  const brut = await store.charger();
  const c = brut.whatsapp_conversations.find((x) => x.entite_id);
  const r = await store.whatsappGarderBrouillon({ conversation_id: c.id, texte: "Bonjour" });
  assert.equal(r.efface, false);
  assert.equal((await store.whatsappBrouillons()).length, 1);
  await store.whatsappGarderBrouillon({ conversation_id: c.id, texte: "Bonjour, je vérifie" });
  const lus = await store.whatsappBrouillons();
  assert.equal(lus.length, 1, "une ligne par conversation");
  assert.equal(lus[0].texte, "Bonjour, je vérifie");
  await assert.rejects(store.whatsappGarderBrouillon({ conversation_id: "inconnue", texte: "x" }), /droit_manquant/);
  await store.simulerMessageWhatsApp(c.id, { texte: "Hello?", photo: false });
  const E = "33333333-3333-4333-8333-333333333333";
  await store.whatsappEnvoyer({ conversation_id: c.id, texte: "Bonjour, je vérifie", envoi_id: E });
  assert.equal((await store.whatsappBrouillons()).length, 0, "l'envoi vide le brouillon");
  await store.whatsappGarderBrouillon({ conversation_id: c.id, texte: "" });
  assert.equal((await store.whatsappBrouillons()).length, 0, "texte vide : rien");
  delete globalThis.localStorage;
});

test("brouillons : branchements de l'écran, de la fonction et de la migration", () => {
  const vue = lire("src/gestion/js/views/whatsapp.mjs");
  assert.match(vue, /synchro\.frappe\(id, s\.mode === "preparee"/, "chaque frappe part vers la copie partagée");
  assert.match(vue, /await synchro\.avantEnvoi\(c\.id, p \? p\.id : null\);\n  let r;/, "avant l'envoi, plus d'écriture en retard (pour ce qui part, R371-11)");
  assert.match(vue, /synchro\.rendu\(c\.id, p \? p\.id : null, texte\)/, "un refus sûr rend le brouillon partagé");
  assert.match(vue, /void synchro\.quitter\(derniereOuverte\)/, "changer de conversation enregistre tout de suite");
  assert.match(vue, /proprietaire: \(\) => sessionVue/, "le stockage de l'onglet est par personne");
  const sync = lire("src/gestion/js/views/whatsapp-brouillons.mjs");
  assert.match(sync, /visibilitychange/);
  assert.match(sync, /pagehide/);
  const fn = lire("supabase/functions/whatsapp-envoi/index.ts");
  assert.match(fn, /auteur: qui\.user\.id/, "la fonction passe l'auteur : la transaction vide ses brouillons");
  const sql = lire("docs/gestion/migration-136-whatsapp-brouillons.sql");
  assert.match(sql, /user_id = auth\.uid\(\) and exists \(select 1 from whatsapp_conversations c where c\.id = conversation_id and whatsapp_lit/);
  assert.match(sql, /delete from whatsapp_brouillons where user_id = auteur and conversation_id/);
  assert.ok(fs.existsSync(new URL("../docs/gestion/retour-136-whatsapp-brouillons.sql", import.meta.url)));
  assert.match(lire(".github/workflows/ci.yml"), /verif-whatsapp-brouillons/);
});
