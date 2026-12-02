// tests/gestion-second-facteur.test.js : second facteur de connexion (migration 247), côté écran. La bibliothèque est simulée avec les formes
// d'auth-js 2.65.0 (celle de vendor/supabase.mjs) ; la base est contrôlée par docs/gestion/verif-second-facteur.mjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = path.join(__dirname, "..");
const js = (f) => import(`../src/gestion/js/${f}`);

// Un faux client Supabase : un compte, ses appareils, sa session. `etat` : ce que rend mon_second_facteur.
function fauxClient({ facteurs = [], aal = "aal1", etat = null, mdp = "actuel" } = {}) {
  const c = { facteurs, aal, jetons: [], gestes: [], etat, mdp, rpc: async (nom, p) => (c.gestes.push([nom, p]), nom === "mon_second_facteur" ? (c.etat ? { data: typeof c.etat === "function" ? c.etat() : c.etat } : { error: { code: "PGRST202" } }) : c.rpcs[nom] ? c.rpcs[nom](p) : { data: null }), rpcs: {} };
  const faux = { error: { name: "AuthApiError", status: 422, code: "mfa_verification_failed", message: "Invalid TOTP code entered" } };
  c.realtime = { setAuth: async (j) => c.jetons.push(j) };
  c.auth = {
    getSession: async () => ({ data: { session: { access_token: `jeton-${c.aal}`, user: { email: "a@exemple.test" } } } }),
    refreshSession: async () => (c.gestes.push(["refreshSession"]), c.session && !c.facteurs.some((f) => f.id === c.session) && (c.aal = "aal1"), {}),
    signInWithPassword: async ({ password }) => (c.gestes.push(["signIn"]), password === c.mdp ? ((c.aal = "aal1"), { error: null }) : { error: { message: "Invalid login credentials" } }),
    signOut: async () => ({ error: null }),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: c.aal, nextLevel: c.facteurs.some((f) => f.status === "verified") ? "aal2" : c.aal } }),
      listFactors: async () => ({ data: { all: c.facteurs, totp: c.facteurs.filter((f) => f.status === "verified"), phone: [] } }),
      enroll: async ({ factorType, friendlyName, issuer }) => {
        c.gestes.push(["enroll", factorType, friendlyName, issuer]);
        if (c.facteurs.some((f) => f.friendly_name === friendlyName)) return { data: null, error: { status: 422, code: "mfa_factor_name_conflict", message: "exists" } };
        const f = { id: `f${c.facteurs.length + 1}`, friendly_name: friendlyName, factor_type: "totp", status: "unverified", created_at: "2026-12-02T00:00:00Z", code: "111111" };
        c.facteurs = [...c.facteurs, f];
        return { data: { id: f.id, type: "totp", totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "CLE", uri: "otpauth://totp/x" } }, error: null };
      },
      challengeAndVerify: async ({ factorId, code }) => {
        c.gestes.push(["verify", factorId, code]);
        const f = c.facteurs.find((x) => x.id === factorId);
        if (!f || f.code !== code) return { data: null, ...faux };
        Object.assign(f, { status: "verified" });
        c.aal = "aal2";
        c.session = f.id;
        return { data: {}, error: null };
      },
      unenroll: async ({ factorId }) => (c.gestes.push(["unenroll", factorId]), (c.facteurs = c.facteurs.filter((f) => f.id !== factorId)), { data: { id: factorId }, error: null }),
    },
  };
  return c;
}
const verifie = (id, code, nom = id) => ({ id, code, friendly_name: nom, factor_type: "totp", status: "verified", created_at: "2026-12-02T00:00:00Z" });
// Un faux magasin, comme store-supabase.mjs : ce que la base rend à la session.
function fauxMagasin(c, lire = () => ({ entites: [{}], profils: [{}] })) {
  const m = { lectures: 0, dehors: 0, session: async () => ({ id: "u", email: "a@exemple.test" }), charger: async () => (m.lectures++, lire()), deconnecter: async () => void m.dehors++, changerMotDePasse: async (n, a) => void (m.mdp = [n, a, c.aal]) };
  return m;
}
async function monter(c, m, options = {}) {
  const { avecSecondFacteur } = await js("second-facteur.mjs");
  const journal = [];
  avecSecondFacteur(m, c, { demander: async (etape, g, e) => (journal.push(etape), options.repondre ? options.repondre(etape, g, e) : false), annoncer: (e) => journal.push(`annonce ${e.exige_le}`), recharger: () => journal.push("recharge"), maintenant: options.maintenant, enLigne: options.enLigne, temoin: options.temoin });
  return journal;
}
const ADMISE = { niveau: "aal1", actif: false, admise: true, exige_le: null, exige: false, codes: 0 };

test("sans facteur ni réglage : la connexion et la lecture passent sans rien demander, avec ou sans la migration", async () => {
  for (const etat of [null, ADMISE]) {
    const c = fauxClient({ etat });
    const m = fauxMagasin(c);
    const j = await monter(c, m);
    assert.deepEqual(await m.session(), { id: "u", email: "a@exemple.test" });
    await m.charger();
    await m.charger({ ancien: {} });
    assert.equal(m.lectures, 2);
    assert.deepEqual(j, []);
    assert.equal(c.gestes.filter(([g]) => g === "mon_second_facteur").length, 1, "l'état ne se relit pas à chaque synchronisation");
    assert.ok(!c.gestes.some(([g]) => g === "verify" || g === "unenroll"));
  }
  // Une coupure pendant la lecture de l'état ne bloque personne : la base décide.
  const c = fauxClient({});
  c.rpc = async () => ({ error: { name: "TypeError", message: "Failed to fetch" } });
  const m = fauxMagasin(c);
  const j = await monter(c, m);
  await m.session();
  await m.charger();
  assert.deepEqual(j, []);
});

test("après le mot de passe, une session aal1 d'un compte qui a un facteur demande le code avant toute lecture", async () => {
  const c = fauxClient({ facteurs: [verifie("f1", "222222")], etat: ADMISE });
  const m = fauxMagasin(c);
  const j = await monter(c, m, { repondre: async (etape, g) => (await assert.rejects(g.verifier("000000"), /pas le bon/), await g.verifier("222 222"), true) });
  assert.ok(await m.session());
  assert.deepEqual(j, ["code"]);
  assert.equal(c.aal, "aal2");
  assert.deepEqual(c.jetons, ["jeton-aal2"], "le direct reçoit le nouveau jeton");
  assert.equal(m.lectures, 0);
  // Déjà aal2 (rechargement, application rouverte) : plus rien.
  assert.ok(await m.session());
  assert.deepEqual(j, ["code"]);
});

test("code abandonné : déconnexion, la session n'est pas rendue ; sans réseau, l'ouverture échoue comme une coupure", async () => {
  const c = fauxClient({ facteurs: [verifie("f1", "222222")] });
  const m = fauxMagasin(c);
  const j = await monter(c, m);
  assert.equal(await m.session(), null);
  assert.equal(m.dehors, 1);
  assert.deepEqual(j, ["code"]);
  const m2 = fauxMagasin(c);
  const j2 = await monter(c, m2, { enLigne: () => false });
  await assert.rejects(m2.session(), /Failed to fetch/);
  assert.deepEqual([j2, m2.dehors], [[], 0], "la feuille gardée sur le téléphone reste lisible");
});

test("exigé et pas activé : l'activation est demandée, puis tout est relu ; refusée, la page se recharge sur la connexion", async () => {
  let admise = false;
  const c = fauxClient({ etat: () => ({ ...ADMISE, admise, actif: admise, exige: true, exige_le: "2026-12-01T00:00:00Z" }) });
  const m = fauxMagasin(c, () => ({ entites: admise ? [{}, {}] : [] }));
  const j = await monter(c, m, { repondre: async () => (admise = true) });
  await m.session();
  assert.equal((await m.charger()).entites.length, 2);
  assert.deepEqual(j, ["activer"]);
  admise = false;
  const m2 = fauxMagasin(c, () => ({ entites: [] }));
  const j2 = await monter(c, m2);
  await m2.session();
  const fini = await Promise.race([m2.charger().then(() => "rendu"), new Promise((r) => setTimeout(() => r("attend"), 30))]);
  assert.deepEqual([fini, j2, m2.dehors], ["attend", ["activer", "recharge"], 1]);
});

test("pendant le travail : un écran qui se viderait demande ce qui manque au lieu de s'effacer", async () => {
  let etat = ADMISE;
  let plein = true;
  const c = fauxClient({ etat: () => etat });
  const m = fauxMagasin(c, () => ({ entites: plein ? [{}] : [] }));
  const j = await monter(c, m, { repondre: async () => ((etat = { ...ADMISE, actif: true }), (plein = true)) });
  await m.session();
  await m.charger();
  // Facteur activé sur un autre appareil : le jeton aal1 de celui-ci ne lit plus rien.
  etat = { ...ADMISE, actif: true, admise: false };
  plein = false;
  assert.equal((await m.charger({ ancien: {} })).entites.length, 1);
  assert.deepEqual(j, ["code"]);
});

test("session fermée ailleurs : le jeton aal2 refusé mène à la connexion, pas à l'écran du code", async () => {
  const c = fauxClient({ facteurs: [verifie("f1", "111111")], aal: "aal2", etat: { ...ADMISE, actif: false, admise: false, fermee: true } });
  const m = fauxMagasin(c, () => ({ entites: [] }));
  const j = await monter(c, m);
  await m.session();
  const fini = await Promise.race([m.charger().then(() => "rendu"), new Promise((r) => setTimeout(() => r("attend"), 30))]);
  assert.deepEqual([fini, j, m.dehors], ["attend", ["recharge"], 1]);
});

test("la date limite s'affiche au jour de l'agence, pas au jour UTC", async () => {
  const { jourLocal } = await js("contexte-org.mjs").then(() => js("defauts-organisation.mjs"));
  const limite = new Date("2026-12-10T02:00:00Z");
  assert.deepEqual([jourLocal({ fuseau: "America/Martinique" }, limite), jourLocal({ fuseau: "Asia/Bangkok" }, limite)], ["2026-12-09", "2026-12-10"]);
  const vue = fs.readFileSync(path.join(R, "src/gestion/js/views/second-facteur.mjs"), "utf8");
  assert.match(vue, /const jour = \(iso\) => formatDate\(jourLocal\(new Date\(iso\)\)\);/);
  assert.doesNotMatch(vue, /slice\(0, 10\)/);
});

test("langue choisie sur l'écran du code ou de l'activation : sur le compte dès que la session est admise, jamais avant", async () => {
  for (const chemin of ["code", "activer"]) {
    let admise = chemin === "code" ? null : false;
    const c = fauxClient({ facteurs: chemin === "code" ? [verifie("f1", "111111")] : [], etat: () => ({ ...ADMISE, admise: admise !== false, actif: admise === true || chemin === "code", exige: true, exige_le: "2026-12-01T00:00:00Z" }) });
    const enregistrees = [], refus = [];
    const m = fauxMagasin(c, () => ({ entites: admise === false ? [] : [{}] }));
    // La base refuse définir sa langue à une session non admise, avec definir_ma_langue comme avec choisir_ma_langue (PR 421).
    m.definirMaLangue = async (l) => (admise !== true ? (refus.push(l), Promise.reject(Object.assign(new Error("Second facteur requis"), { code: "42501" }))) : void enregistrees.push(l));
    const j = await monter(c, m, { repondre: async (etape, g) => {
      g.langueChoisie = "en";
      if (etape === "code") await g.verifier("111111");
      admise = true;
      return true;
    } });
    await m.session();
    await m.charger();
    await m.charger({ ancien: {} });
    assert.deepEqual([j, enregistrees, refus], [[chemin], ["en"], []], chemin);
  }
});

test("langue choisie, enregistrement coupé : retenté au chargement suivant, l'ouverture n'est jamais bloquée", async () => {
  const c = fauxClient({ facteurs: [verifie("f1", "111111")], etat: ADMISE });
  const m = fauxMagasin(c);
  let essais = 0;
  m.definirMaLangue = async () => { if (++essais === 1) throw new Error("Failed to fetch"); };
  await monter(c, m, { repondre: async (etape, g) => ((g.langueChoisie = "en"), await g.verifier("111111"), true) });
  assert.ok(await m.session());
  await m.charger();
  await m.charger({ ancien: {} });
  assert.equal(essais, 2);
});

test("délai de grâce : le bandeau, jamais l'écran bloquant ; l'état se relit après dix minutes", async () => {
  let heure = Date.parse("2026-12-02T10:00:00Z");
  let etat = { ...ADMISE, exige_le: "2026-12-16T10:00:00Z" };
  const c = fauxClient({ etat: () => etat });
  const m = fauxMagasin(c);
  const j = await monter(c, m, { maintenant: () => heure, repondre: async () => ((etat = { ...ADMISE, actif: true }), true) });
  await m.session();
  await m.charger();
  assert.deepEqual(j, ["annonce 2026-12-16T10:00:00Z"]);
  heure += 11 * 60 * 1000;
  etat = { ...etat, admise: false, exige: true };
  await m.charger({ ancien: {} });
  assert.equal(j.at(-1), "activer");
});

test("activer : l'essai jamais confirmé part d'abord, le nom et l'émetteur suivent, un code faux n'active rien", async () => {
  const { gestes } = await js("second-facteur.mjs");
  const c = fauxClient({ facteurs: [{ id: "vieux", friendly_name: "Téléphone", factor_type: "totp", status: "unverified" }] });
  const g = gestes(c);
  const a = await g.commencer("Téléphone");
  assert.deepEqual(a, { id: "f1", qr: "data:image/svg+xml;utf-8,<svg/>", cle: "CLE", uri: "otpauth://totp/x" });
  assert.deepEqual(c.gestes, [["unenroll", "vieux"], ["enroll", "totp", "Téléphone", "Gestion"]]);
  await assert.rejects(g.confirmer("f1", "999999"), /pas le bon/);
  assert.equal((await g.appareils()).length, 0);
  await g.confirmer("f1", "111111");
  assert.deepEqual((await g.appareils()).map((x) => x.nom), ["Téléphone"]);
  await assert.rejects(g.commencer("Téléphone"), /porte déjà ce nom/);
});

test("retirer un appareil : avec le code d'un appareil gardé, la session reste aal2 ; le dernier avec le sien", async () => {
  const { gestes } = await js("second-facteur.mjs");
  const c = fauxClient({ facteurs: [verifie("f1", "111111"), verifie("f2", "222222")], aal: "aal2" });
  const g = gestes(c);
  await assert.rejects(g.retirer("f1", "111111"), /pas le bon/, "le code de l'appareil retiré ne suffit pas");
  assert.equal(c.facteurs.length, 2);
  await g.retirer("f1", "222222");
  assert.deepEqual([c.facteurs.map((f) => f.id), c.aal], [["f2"], "aal2"]);
  await assert.rejects(g.retirer("f2", "000000"));
  await g.retirer("f2", "222222");
  assert.deepEqual([c.facteurs, c.aal], [[], "aal1"]);
});

test("code de secours : nettoyé, relu après usage, chaque refus en clair", async () => {
  const { gestes } = await js("second-facteur.mjs");
  const c = fauxClient({ facteurs: [verifie("f1", "111111")] });
  let r = { ok: false, erreur: "code_faux" };
  c.rpcs.utiliser_code_secours = () => ({ data: r });
  const g = gestes(c);
  await assert.rejects(g.secours("abcd-efgh jklm-npqr"), /code de secours n'est pas valable/);
  assert.deepEqual(c.gestes[0], ["utiliser_code_secours", { p_code: "ABCDEFGHJKLMNPQR" }]);
  r = { ok: false, erreur: "trop_essais", minutes: 30 };
  await assert.rejects(g.secours("x"), /attendez 30 minutes.*Un bon code passe/);
  r = { ok: true, codes: 9 };
  assert.equal((await g.secours("x")).codes, 9);
  assert.equal(c.gestes.at(-1)[0], "refreshSession");
});

test("changer son mot de passe avec un second facteur ne fait pas retomber la session au niveau aal1", async () => {
  const c = fauxClient({ facteurs: [verifie("f1", "111111")], aal: "aal2" });
  const m = fauxMagasin(c);
  let aPart = 0;
  const temoin = () => ({ auth: { signInWithPassword: async ({ password }) => (aPart++, password === "actuel" ? {} : { error: { message: "Invalid login credentials" } }), signOut: async () => ({}) } });
  await monter(c, m, { temoin });
  await assert.rejects(m.changerMotDePasse("nouveau mot de passe", "faux"), /mot de passe actuel n'est pas le bon/);
  await m.changerMotDePasse("nouveau mot de passe", "actuel");
  assert.deepEqual([m.mdp, aPart, c.aal], [["nouveau mot de passe", null, "aal2"], 2, "aal2"]);
  // Sans second facteur, et après un lien : comme avant.
  c.aal = "aal1";
  await m.changerMotDePasse("nouveau mot de passe", "actuel");
  assert.deepEqual([m.mdp, aPart], [["nouveau mot de passe", "actuel", "aal1"], 2]);
  await m.changerMotDePasse("nouveau mot de passe");
  assert.equal(m.mdp[1], null);
});

test("changer la date demande confirmation seulement quand l'obligation est déjà en vigueur", async () => {
  const { suspendObligation } = await js("second-facteur.mjs");
  const t = Date.parse("2026-12-20T10:00:00Z");
  const cas = [["en vigueur depuis hier", "2026-12-19T10:00:00Z", true], ["en vigueur à l'instant", "2026-12-20T10:00:00Z", true], ["pas encore, demain", "2026-12-21T10:00:00Z", false], ["pas encore, dans un mois (avancer comme repousser)", "2027-01-20T10:00:00Z", false], ["pas de réglage", null, false]];
  for (const [nom, le, attendu] of cas) assert.equal(suspendObligation(le, t), attendu, nom);
  // L'écran s'en sert avant d'écrire, dit la date et le nombre de personnes et met le focus sur l'annulation.
  const vue = fs.readFileSync(path.join(R, "src/gestion/js/views/second-facteur.mjs"), "utf8");
  assert.match(vue, /if \(suspendObligation\(e\.exige_le\) && !\(await confirmerSuspension\([^;]+\)\)\) return;\s*await geste\(\(\) => g\.regler\(org, true/);
});

test("à qui s'applique l'obligation : tous droits, salaires et banque, rien d'autre, et la même liste qu'en base", async () => {
  const s = await js("second-facteur.mjs");
  const droits = [...s.DROITS_OBLIGEANTS];
  assert.deepEqual(droits, ["banque.rapprocher", "banque.regler", "banque.voir", "salaires.gerer", "salaires.voir"]);
  const sql = fs.readFileSync(path.join(R, "docs/gestion/migration-259-second-facteur-roles.sql"), "utf8");
  assert.deepEqual([...sql.match(/function second_facteur_droits\(\)[\s\S]*?select array\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), droits);
  // Ce sont tous les droits salaires et banque du catalogue : un droit nouveau se décide, puis s'ajoute par une migration.
  const { TOUTES_PERMISSIONS } = await js("defauts.mjs");
  assert.deepEqual(TOUTES_PERMISSIONS.filter((c) => /^(salaires|banque)\./.test(c)).sort(), droits);
  const acces = (...roles) => s.accesObligeants(roles, droits);
  assert.deepEqual(acces({ permissions: ["exports.faire", "whatsapp.lire"] }, undefined), []);
  assert.deepEqual(acces({ permissions: ["banque.voir"] }, { permissions: ["salaires.voir", "clients.lire"] }), ["banque.voir", "salaires.voir"]);
  assert.deepEqual(acces({ tous_droits: true, permissions: [] }), ["tous_droits"]);
  assert.deepEqual([["banque.regler", "banque.voir", "salaires.voir"], ["banque.voir", "tous_droits"], [], undefined].map(s.raisonsAcces), [["Salaires", "Banque"], ["Tous les droits"], [], []]);
  // La base d'avant la 259 : l'administration seule.
  assert.deepEqual([s.estConcerne({ admin: true }, "o"), s.estConcerne({ admin: false }, "o"), s.estConcerne({ plateforme: true }, null), s.estConcerne({ admin: false, concerne: true }, "o")], [true, false, true, true]);
  // Avant d'enregistrer un rôle : seules les personnes sans second facteur que leurs rôles d'après obligent, et seulement là où c'est exigé.
  const comptes = [{ user_id: "a", actif: true }, { user_id: "b", actif: false }, { user_id: "c", actif: false, admin: true }, { user_id: "d", actif: false }];
  const qui = (equipe, roles) => s.aPrevenir(equipe, ["a", "b", "c"], () => roles).map((c) => c.user_id);
  const banque = [{ permissions: ["banque.voir"] }];
  assert.deepEqual(qui({ exige_le: "2026-12-20T10:00:00Z", droits, comptes }, banque), ["b"]);
  assert.deepEqual(qui({ exige_le: "2026-12-20T10:00:00Z", droits, comptes }, [{ permissions: ["clients.lire"] }]), []);
  assert.deepEqual([qui({ exige_le: null, droits, comptes }, banque), qui({ exige_le: "2026-12-20T10:00:00Z", comptes }, banque), qui(null, banque)], [[], [], []]);
  // Les trois endroits qui donnent des droits préviennent : le rôle, l'invitation, les accès d'une personne.
  assert.equal(fs.readFileSync(path.join(R, "src/gestion/js/views/admin.mjs"), "utf8").match(/= avisRole\(/g).length, 3);
});

test("démonstration : un rôle banque oblige, un rôle ordinaire non, l'éditeur ne voit que l'administration mais compte tout le monde", async () => {
  const { gestesDemo, CODE_DEMO } = await js("second-facteur-demo.mjs");
  const ana = { user_id: "a", super_admin: true, organisation_id: "o", nom: "Ana" }, editeur = { user_id: "e", plateforme: true, nom: "Éd" };
  const roles = { b: [{ permissions: ["banque.voir"] }], c: [{ permissions: ["clients.lire"] }] };
  let moi = ana;
  const g = gestesDemo(() => ({ moi, profils: [ana, editeur, { user_id: "b", organisation_id: "o", nom: "Bo" }, { user_id: "c", organisation_id: "o", nom: "Cy" }], roles: (id) => roles[id] || [] }));
  await g.confirmer((await g.commencer("T")).id, CODE_DEMO);
  await g.regler("o", true, 7);
  const v = await g.equipe("o");
  assert.deepEqual([v.concernes, v.manquent, v.comptes.map((c) => [c.nom, c.concerne])], [2, 1, [["Ana", true], ["Bo", true], ["Cy", false]]]);
  moi = { user_id: "b", organisation_id: "o" };
  assert.ok((await g.etat()).exige_le);
  moi = { user_id: "c", organisation_id: "o" };
  assert.equal((await g.etat()).exige_le, null);
  moi = editeur;
  const ve = await g.equipe("o");
  assert.deepEqual([ve.concernes, ve.comptes.map((c) => c.nom)], [2, ["Ana"]]);
});

test("étapes, codes et erreurs", async () => {
  const s = await js("second-facteur.mjs");
  const t = Date.parse("2026-12-02T00:00:00Z");
  assert.equal(s.etapePour(null, t), null);
  assert.equal(s.etapePour(ADMISE, t), null);
  assert.equal(s.etapePour({ ...ADMISE, admise: false }, t), "activer");
  assert.equal(s.etapePour({ ...ADMISE, admise: false, actif: true }, t), "code");
  assert.equal(s.etapePour({ ...ADMISE, exige_le: "2026-12-05T00:00:00Z" }, t), "annoncer");
  assert.equal(s.etapePour({ ...ADMISE, actif: true, exige_le: "2026-12-05T00:00:00Z" }, t), null);
  assert.equal(s.joursRestants("2026-12-05T00:00:00Z", t), 3);
  assert.equal(s.joursRestants("2026-11-05T00:00:00Z", t), 0);
  assert.deepEqual(["123 456", "12345", "1234567", "abc"].map(s.codeComplet), [true, false, true, false]);
  assert.deepEqual(["abcd-efgh-jklm-npqr", "ABCD"].map(s.secoursComplet), [true, false]);
  assert.equal(s.grouperCle("ABCDEFGHIJ"), "ABCD EFGH IJ");
  const r = (e) => s.raisonErreur(e);
  assert.deepEqual([r({ status: 429 }), r({ code: "mfa_totp_enroll_not_enabled" }), r({ message: "Failed to fetch" }), r({ code: "42501", message: "facteur_requis" }), r({ code: "42501", message: "Réservé" }), r({ message: "?" })], ["trop_essais", "desactive", "reseau", "facteur_requis", "droit", "autre"]);
});

test("démonstration : mêmes gestes que la vraie base, code fictif, réglage et collègue rétabli", async () => {
  const { gestes } = await js("second-facteur.mjs");
  const { gestesDemo, CODE_DEMO } = await js("second-facteur-demo.mjs");
  const moi = { user_id: "a", super_admin: true, organisation_id: "o", nom: "Ana" };
  const profils = [moi, { user_id: "b", organisation_id: "o", nom: "Bo" }, { user_id: "c", organisation_id: "autre", nom: "Ci", super_admin: true }];
  const g = gestesDemo(() => ({ moi, profils }));
  for (const nom of Object.keys(gestes(fauxClient()))) assert.equal(typeof g[nom], "function", `la démo n'a pas « ${nom} »`);
  await assert.rejects(g.regler("o", true, 14), /Activez d'abord/);
  const a = await g.commencer("Téléphone");
  assert.match(a.qr, /^data:image\/svg/);
  await assert.rejects(g.confirmer(a.id, "000000"));
  assert.equal((await g.etat()).actif, false);
  await g.confirmer(a.id, CODE_DEMO);
  assert.equal((await g.etat()).actif, true);
  const codes = await g.codes();
  assert.equal(codes.length, 10);
  await g.regler("o", true, 14);
  assert.ok((await g.etat()).exige_le);
  // Éteindre demande d'avoir le sien, comme dans la base ; éteindre ce qui l'est déjà ne demande rien.
  const autre = { user_id: "d", super_admin: true, organisation_id: "o", nom: "Di" };
  let qui = moi;
  const g2 = gestesDemo(() => ({ moi: qui, profils: [moi, autre] }));
  await g2.regler("o", false);
  await g2.confirmer((await g2.commencer("T")).id, CODE_DEMO);
  await g2.regler("o", true, 14);
  qui = autre;
  await assert.rejects(g2.regler("o", false), /Activez d'abord/);
  await assert.rejects(g2.retirerPour("a"), /Activez d'abord/);
  qui = moi;
  await g2.regler("o", false);
  assert.equal((await g2.equipe("o")).exige_le, null);
  g.simulerCollegue("b");
  assert.deepEqual((await g.equipe("o")).comptes.map((x) => [x.nom, x.actif]), [["Ana", true], ["Bo", true]]);
  assert.equal(await g.retirerPour("b"), true);
  await assert.rejects(g.retirerPour("a"));
  await assert.rejects(g.equipe("autre"));
  assert.equal((await g.secours(codes[0].toLowerCase())).codes, 9);
  assert.equal((await g.etat()).actif, false);
  await assert.rejects(g.secours(codes[0]));
});

test("mot de passe : douze caractères pour un nouveau, la robustesse conseille sans refuser", async () => {
  const { erreurMotDePasse, robustesse, LONGUEUR_MIN_MOT_DE_PASSE } = await js("compte-calc.mjs");
  assert.equal(LONGUEUR_MIN_MOT_DE_PASSE, 12);
  assert.equal(erreurMotDePasse("onze caract", "onze caract"), "Au moins 12 caractères.");
  assert.equal(erreurMotDePasse("Azerty123456", "Azerty123456"), null);
  const n = (m) => robustesse(m, "marie.dupont@exemple.test").niveau;
  assert.deepEqual(["", "court", "Azerty123456", "marie.dupont2026", "aaaaaaaaaaaaaa", "soleil lagon vert", "xK7mQp2vT9wL", "cheval tortue lampe nuage"].map(n), [0, 1, 1, 1, 1, 2, 3, 4]);
  // Aucune longueur n'est contrôlée à la connexion : un ancien mot de passe de huit caractères ouvre toujours.
  const app = fs.readFileSync(path.join(R, "src/gestion/js/app.mjs"), "utf8");
  assert.doesNotMatch(app.slice(app.indexOf("function vueConnexion"), app.indexOf("function selecteurEntite")), /minlength|erreurMotDePasse|LONGUEUR/);
});

test("branchement : la vraie base passe par avecSecondFacteur, « Mon compte » et la page de l'éditeur ont leur partie", () => {
  const lire = (f) => fs.readFileSync(path.join(R, "src/gestion/js", f), "utf8");
  assert.match(lire("store-supabase.mjs"), /return avecSecondFacteur\(magasin, sb, \{ \.\.\.ECRANS, temoin \}\);/);
  assert.match(lire("views/compte.mjs"), /sectionSecondFacteur\(\(\) => fermer\(\), apresLangue\)/);
  assert.match(lire("views/options-organisation.mjs"), /blocSecondFacteurEditeur\(\)/);
  // Les méthodes que l'outil appelle existent dans la bibliothèque embarquée.
  const lib = fs.readFileSync(path.join(R, "src/gestion/vendor/supabase.mjs"), "utf8");
  for (const m of ["enroll", "unenroll", "challengeAndVerify", "listFactors", "getAuthenticatorAssuranceLevel"]) assert.match(lib, new RegExp(`${m}:this\\._${m}\\.bind`), m);
  assert.match(fs.readFileSync(path.join(R, "src/gestion/vendor/LICENSE-supabase-js.txt"), "utf8"), /supabase-js 2\.45\.4/);
});

test("fonction rappels : l'envoi forcé demande le droit à la base avec le jeton de la personne, les passages planifiés gardent leur secret", () => {
  const f = fs.readFileSync(path.join(R, "supabase/functions/rappels/index.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const corps = (nom) => f.slice(f.indexOf(`async function ${nom}(`), f.indexOf("\n}\n", f.indexOf(`async function ${nom}(`)));
  assert.match(corps("appelant"), /await sb\.rpc\("est_super_admin"\);\s*return admin\.data === true \? "admin" : null;/);
  assert.match(corps("appelant"), /RAPPELS_SECRET[\s\S]*return "cron"[\s\S]*SUPABASE_SERVICE_ROLE_KEY[\s\S]*return "service"/);
  assert.match(corps("organisationAppelant"), /await sb\.rpc\("mon_organisation"\)/);
  for (const nom of ["appelant", "organisationAppelant"]) assert.doesNotMatch(corps(nom), /from\("profils"\)/, nom);
});
