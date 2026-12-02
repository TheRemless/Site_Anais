// Scénarios du déroulé de scripts/mise-en-ligne-lib.mjs, joués deux fois : par npm test avec une fausse base, et par la CI sur un vrai Postgres en
// mémoire (docs/gestion/ci/essai-mise-en-ligne.mjs) pour éprouver le SQL du registre et du verrou. Données fictives, aucun réseau.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { REGISTRE, SQL, derouler, messageAccord, passagesSansAccord, empreinte, geler, lireJournal, lireNumeros, noterAnnulation, objetsCrees, planFonctions, planMigrations } from "../scripts/mise-en-ligne-lib.mjs";

export const A = "a".repeat(40);
export const DATE = "2026-12-02T05:00:00Z";
export const sql = (corps) => `-- note\nbegin;\n${corps}\ncommit;\n`;
const DEPOT = new URL("../docs/gestion/", import.meta.url);
export const SQL_257 = fs.readFileSync(new URL("migration-257-mise-en-ligne.sql", DEPOT), "utf8");
export const fichiersDe = () => ({
  "migration-257-mise-en-ligne.sql": SQL_257, "retour-257-mise-en-ligne.sql": "x",
  "schema.sql": "create table public.clients (id uuid);",
  "migration-20-a.sql": sql("create table if not exists public.a (id uuid);"), "retour-20-a.sql": "x",
  "migration-21-b.sql": sql("alter table public.a add column if not exists b text;"), "retour-21-b.sql": "x",
  "migration-22-c.sql": sql("create or replace function public.c() returns int language sql as $$ select 1 $$;"), "retour-22-c.sql": "x",
});
export const gelDe = (f) => ({ lire: "Gel.", numeros: [20], empreintes: { "migration-20-a.sql": empreinte(f["migration-20-a.sql"]), "retour-20-a.sql": empreinte(f["retour-20-a.sql"]) } });

// Une clé logicielle joue l'enclave du Mac : même courbe, même signature.
const paire = generateKeyPairSync("ec", { namedCurve: "P-256" });
export const CLE_PUBLIQUE = paire.publicKey.export({ type: "spki", format: "pem" });
export const signer = (message, cle = paire.privateKey) => sign("sha256", Buffer.from(message), cle).toString("base64");

// Une base qui comprend exactement le SQL de SQL.* et les migrations fictives ci-dessus.
export function fausseBase({ pret = true } = {}) {
  let verrou = null;
  const registre = new Map();
  const passages = [];
  const objets = new Set(["relation:public.clients", "relation:public.a", ...objetsCrees(SQL_257)]);
  const base = {
    objets,
    enCours: { n: 0, caches: 0 },
    async lire(q) {
      if (q === SQL.pret) return [{ pret }];
      if (q === SQL.registre) return [...registre.values()].sort((a, b) => a.numero - b.numero);
      if (q === SQL.verrou) return verrou ? [verrou] : [];
      if (q === SQL.passages) return passages;
      if (q.startsWith("select p.sauvegarde")) {
        const c = q.match(/p\.commit = '([^']+)'/)[1];
        const i = passages.findIndex((p, k) => p.commit === c && p.sauvegarde && !p.fini && !passages.slice(k).some((x) => x.fini));
        return i < 0 ? [] : [{ sauvegarde: passages[i].sauvegarde }];
      }
      if (q.includes("pg_stat_activity")) return [base.enCours];
      return [...q.matchAll(/'((?:relation|fonction|colonne|politique|declencheur):[\w.]+)'/g)].map((m) => ({ objet: m[1], present: objets.has(m[1]) }));
    },
    async ecrire(q) {
      let m = q.match(/^insert into mise_en_ligne\.verrou .* values \('([^']+)', '([^']+)', '([^']+)'\)/);
      if (m) return void (verrou ||= { jeton: m[1], qui: m[2], commit: m[3], depuis: DATE });
      m = q.match(/^delete from mise_en_ligne\.verrou where jeton = '([^']+)'/);
      if (m) return void (verrou && verrou.jeton === m[1] && (verrou = null));
      m = q.match(/^insert into mise_en_ligne\.passages .* values \('([^']+)', '([^']+)', '([^']+)', (null|'[\s\S]*'), (null|'[^']*')\);$/);
      const texte = (x) => (x === "null" ? null : x.slice(1, -1).replace(/''/g, "'"));
      if (m) return void passages.push({ jeton: m[1], commit: m[2], qui: m[3], accord: texte(m[4]), signature: texte(m[5]), sauvegarde: null, fini: false, le: DATE });
      m = q.match(/^update mise_en_ligne\.passages set (sauvegarde = '([^']+)'|fini_le = now\(\)) where jeton = '([^']+)'/);
      if (m) return void Object.assign(passages.find((p) => p.jeton === m[3]), m[2] ? { sauvegarde: m[2] } : { fini: true });
      if (q.startsWith("insert into mise_en_ligne.registre")) {
        for (const x of q.matchAll(/\((\d+), '([^']+)', '([^']+)', '([^']+)', '[^']+', 'gel'\)/g)) if (!registre.has(Number(x[1]))) registre.set(Number(x[1]), { numero: Number(x[1]), nom: x[2], empreinte: x[3], commit: x[4], annulee: false });
        return;
      }
      m = q.match(/where jeton = '([^']+)'[\s\S]*values \((\d+), '([^']+)', '([^']+)', '([^']+)', '[^']+', '[^']+', (null|now\(\))\)/);
      assert.ok(m, `SQL inattendu : ${q.slice(0, 120)}`);
      if (!verrou || verrou.jeton !== m[1]) throw new Error("le verrou n'est plus à cette session");
      const avant = registre.get(Number(m[2]));
      const annulee = m[6] !== "null";
      if (avant && avant.annulee === annulee) throw new Error("déjà jouée");
      registre.set(Number(m[2]), { numero: Number(m[2]), nom: m[3], empreinte: m[4], commit: m[5], annulee });
      for (const o of objetsCrees(q.replace(/do \$mise_en_ligne\$[\s\S]*?end \$mise_en_ligne\$;/, ""))) objets.add(o);
    },
    async poser([, objet]) { objets.add(objet); },
    async defaire() { objets.delete("fonction:public.c"); },
  };
  return base;
}

// Une mise en ligne. `non` : la phrase refusée ; `casse` : le geste qui échoue avant d'avoir lieu ; `coupe` : celui qui a lieu puis rend une erreur.
export function bac(base, { cible = "production", non = "", casse = "", coupe = "", muet = "", dejaJouees = "", changer = () => {}, dossier = null, pendant = {} } = {}) {
  const d = dossier || fs.mkdtempSync(path.join(os.tmpdir(), "mise-en-ligne-test-"));
  const fichiers = fichiersDe();
  const gel = gelDe(fichiers);
  changer(fichiers, gel);
  const journal = path.join(d, "deploiements.tsv");
  const cheminGel = path.join(d, "gel.json");
  const b = { gestes: [], dits: [], sauvegardes: 0, perdues: [], base, dossier: d, o: { non, casse, coupe, muet } };
  const geste = async (nom, faire = async () => {}) => {
    b.gestes.push(nom);
    if (nom === b.o.casse) throw new Error("coupure");
    if (nom !== b.o.muet) await faire();
    if (nom === b.o.coupe) throw new Error("Transport error");
  };
  const toutes = ["agent", "banque"];
  const comparer = (c) => (c === A ? [] : [{ fonction: "agent", fichiers: [{ fichier: "supabase/functions/agent/x.js" }] }]);
  const fairePlan = (registre) => ({
    fichiers,
    migrations: planMigrations({ fichiers, gel, gelMaster: gelDe(fichiersDe()), registre, production: cible === "production", enRetard: b.enRetard, dejaJouees: lireNumeros(dejaJouees), rejouer: b.rejouer }),
    fonctions: planFonctions({ fonctions: toutes, journal: lireJournal(journal), comparer }),
  });
  b.enRetard = new Set();
  b.rejouer = new Set();
  b.outils = {
    qui: "essai", jeton: randomUUID, maintenant: () => DATE, dire: (x) => b.dits.push(x),
    encoreValide: async () => {},
    confirmer: async (q, attendu) => {
      b.gestes.push(`? ${attendu}`);
      if (pendant[attendu]) await pendant[attendu]();
      return attendu !== b.o.non;
    },
    orphelin: null,
    verrouRendu: (rendu) => (b.verrouRendu = rendu),
    accorder: async ({ commit, jeton, geste: g }) => {
      if (cible !== "production") return null;
      b.gestes.push("? empreinte");
      if (b.o.non === "empreinte") throw new Error("accord non donné");
      const message = messageAccord({ cible, projet: "projetfictif", commit, jeton, geste: g });
      return { message, signature: signer(message) };
    },
    sauvegarder: async () => (await geste("sauvegarde"), `gestion-avant-${++b.sauvegardes}.gsb`),
    verifierSauvegarde: async (nom) => !b.perdues.includes(nom),
    lireSql: base.lire,
    ecrireSql: (texte) => {
      const m = texte.match(/values \((\d+), '(migration-[^']+)'/);
      return m && !/^(begin;\ndo|insert)/.test(texte) ? geste(m[2], () => base.ecrire(texte)) : base.ecrire(texte);
    },
    deployer: (f) => geste(`deployer ${f}`),
    fonctionsEnLigne: async () => toutes,
  };
  // La 257 se déclare seule au premier passage : un essai le vérifie, les autres ne la comptent pas.
  const sans257 = (l) => l.filter((n) => Number(n) !== REGISTRE);
  b.lancer = async () => { const r = await b.brut(); return { ...r, migrations: sans257(r.migrations), gelees: sans257(r.gelees) }; };
  b.brut = () => derouler({ cible, commit: A, fairePlan, cheminJournal: journal, toutesLesFonctions: toutes, comparer, ecrireGel: (jouees) => fs.writeFileSync(cheminGel, JSON.stringify(geler(gel, { jouees, fichiers, commit: A, date: DATE }))) }, b.outils);
  b.annuler = (n) => { const nom = Object.keys(fichiers).find((x) => x.startsWith(`migration-${n}-`)); return noterAnnulation({ m: { numero: n, nom, contenu: fichiers[nom] }, fichiers, cible, commit: A }, b.outils); };
  b.gel = () => sans257(fs.existsSync(cheminGel) ? JSON.parse(fs.readFileSync(cheminGel, "utf8")).numeros : gel.numeros);
  b.journal = () => lireJournal(journal).map((c) => c[1]);
  b.registre = async () => sans257((await base.lire(SQL.registre)).map((r) => `${r.numero}${r.annulee ? " annulée" : ""}`));
  b.verrou = () => base.lire(SQL.verrou);
  b.reussir = () => (Object.assign(b.o, { non: "", casse: "", coupe: "", muet: "" }), (b.gestes.length = 0), b);
  b.faits = () => b.gestes.filter((g) => !g.startsWith("?"));
  return b;
}

// [titre, essai(nouvelleBase)] ; `nouvelleBase` rend une base où « clients » et « a » existent et rien d'autre.
export const SCENARIOS = [
  ["une phrase avant chaque étape, sauvegarde d'abord, tout est noté et gelé, une seconde fois ne fait rien", async (nouvelle) => {
    const b = bac(await nouvelle());
    assert.deepEqual(await b.lancer(), { migrations: [21, 22], gelees: [21, 22], fonctions: ["agent", "banque"] });
    assert.deepEqual(b.gestes, ["? production aaaaaaaa", "? empreinte", "sauvegarde", "? migration 21", "migration-21-b.sql", "? migration 22", "migration-22-c.sql", "? fonctions 2", "deployer agent", "deployer banque"]);
    assert.deepEqual(b.gel(), [20, 21, 22]);
    assert.deepEqual(b.journal(), ["agent", "banque"]);
    assert.deepEqual(await b.verrou(), []);
    assert.deepEqual((await b.reussir().lancer()).migrations, []);
    assert.deepEqual(b.gestes, ["? production aaaaaaaa", "? empreinte"]);
    assert.deepEqual(await b.registre(), ["20", "21", "22"], "la 20, gelée avant cette commande, est entrée au registre : il fait foi");
    const passages = await b.base.lire(SQL.passages);
    assert.deepEqual(passagesSansAccord(CLE_PUBLIQUE, passages), []);
  }],
  ["R444-01 : deux mises en ligne entrelacées, la migration passe une seule fois", async (nouvelle) => {
    const base = await nouvelle();
    const deux = bac(base);
    let arret = null;
    // La seconde démarre pendant que la première attend « migration 21 » : le verrou l'arrête, et elle ne retire pas celui de l'autre.
    const un = bac(base, { pendant: { "migration 21": async () => { await deux.lancer().catch((e) => (arret = e)); } } });
    assert.deepEqual((await un.lancer()).migrations, [21, 22]);
    assert.match(arret.message, /déjà en cours : essai, commit aaaaaaaa/);
    assert.deepEqual(deux.faits(), []);
  }],
  ["R444-01 : une autre mise en ligne entière passe pendant la première confirmation : le plan périmé ne part pas", async (nouvelle) => {
    const base = await nouvelle();
    const avant = bac(base);
    const b = bac(base, { pendant: { "production aaaaaaaa": () => avant.lancer() } });
    await assert.rejects(b.lancer(), /le plan a changé/);
    assert.deepEqual(b.faits(), []);
    assert.deepEqual(await b.verrou(), []);
  }],
  ["R444-01 : verrou retiré de force pendant l'attente, la migration ne part pas et le registre la refuserait", async (nouvelle) => {
    const base = await nouvelle();
    const b = bac(base, { pendant: { "migration 21": async () => base.ecrire(SQL.rendre((await base.lire(SQL.verrou))[0].jeton)) } });
    await assert.rejects(b.lancer(), /le verrou n'est plus à cette session/);
    assert.deepEqual(b.faits(), ["sauvegarde"]);
  }],
  ["un refus à n'importe quelle étape arrête avant le geste et rend le verrou", async (nouvelle) => {
    for (const [non, faits] of [["production aaaaaaaa", []], ["empreinte", []], ["migration 21", ["sauvegarde"]], ["migration 22", ["sauvegarde", "migration-21-b.sql"]], ["fonctions 2", ["sauvegarde", "migration-21-b.sql", "migration-22-c.sql"]]]) {
      const b = bac(await nouvelle(), { non });
      await assert.rejects(b.lancer(), /arrêté à votre demande|accord non donné/);
      assert.deepEqual(b.faits(), faits);
      if (faits.length) assert.deepEqual(await b.verrou(), []);
    }
  }],
  ["sauvegarde en échec, rien ne part ; déploiement coupé, la reprise ne refait que le reste", async (nouvelle) => {
    const s = bac(await nouvelle(), { casse: "sauvegarde" });
    await assert.rejects(s.lancer(), /coupure/);
    assert.deepEqual(s.gestes, ["? production aaaaaaaa", "? empreinte", "sauvegarde"]);
    const b = bac(await nouvelle(), { casse: "deployer banque" });
    await assert.rejects(b.lancer(), /Pas parties : banque/);
    assert.deepEqual(await b.reussir().lancer(), { migrations: [], gelees: [21, 22], fonctions: ["banque"] });
    assert.deepEqual(b.faits(), ["deployer banque"]);
    assert.ok(b.dits.some((x) => /sauvegarde du premier lancement est gardée, relue intacte \(gestion-avant-1\.gsb\)/.test(x)));
  }],
  ["R444-02 : la première sauvegarde est reprise tant que le passage est inachevé, refaite à côté si elle est perdue, jamais après un passage achevé", async (nouvelle) => {
    const b = bac(await nouvelle(), { casse: "migration-22-c.sql" });
    await assert.rejects(b.lancer());
    b.perdues.push("gestion-avant-1.gsb");
    b.reussir().o.casse = "deployer agent";
    await assert.rejects(b.lancer());
    assert.equal(b.faits()[0], "sauvegarde", "illisible sur ce Mac : une autre est faite, sous un autre nom");
    b.perdues.length = 0;
    await b.reussir().lancer();
    assert.deepEqual(b.faits(), ["deployer agent", "deployer banque"]);
    assert.ok(b.dits.at(-1), "vérifiée");
    assert.deepEqual(await b.base.lire(SQL.reprise(A)), []);
  }],
  ["arrêt brutal : le verrou laissé en base par ce poste se reprend seul, celui d'un autre jamais", async (nouvelle) => {
    const base = await nouvelle();
    const jeton = randomUUID();
    await base.ecrire(SQL.prendre({ jeton, qui: "autre", commit: A }));
    const b = bac(base);
    await assert.rejects(b.lancer(), /déjà en cours : autre/);
    b.outils.orphelin = jeton;
    assert.deepEqual((await b.reussir().lancer()).migrations, [21, 22]);
    assert.deepEqual(await b.verrou(), []);
  }],
  ["R444-10 : un passage sans l'empreinte du propriétaire se voit dans la base", async (nouvelle) => {
    const b = bac(await nouvelle());
    const bon = b.outils.accorder;
    const autre = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    b.outils.accorder = async (x) => { const a = await bon(x); return { ...a, signature: signer(a.message, autre) }; };
    await b.lancer();
    // Un accord vrai, recopié d'un autre passage.
    const vrai = messageAccord({ cible: "production", projet: "projetfictif", commit: A, jeton: randomUUID(), geste: "x" });
    await b.base.ecrire(SQL.ouvrir({ jeton: randomUUID(), commit: A, qui: "copie", accord: { message: vrai, signature: signer(vrai) } }));
    await b.base.ecrire(SQL.ouvrir({ jeton: randomUUID(), commit: A, qui: "rien", accord: null }));
    assert.deepEqual(passagesSansAccord(CLE_PUBLIQUE, await b.base.lire(SQL.passages)).map((p) => p.qui).sort(), ["copie", "essai", "rien"]);
  }],
  ["R444-05 : erreur de transport après le passage, la base dit que la migration est passée et la suite continue", async (nouvelle) => {
    const b = bac(await nouvelle(), { coupe: "migration-21-b.sql" });
    assert.deepEqual((await b.lancer()).migrations, [21, 22]);
    assert.ok(b.dits.some((x) => /migration 21 : passée \(malgré « Transport error »\)/.test(x)));
  }],
  ["R444-05 et R444-14 : coupée avant, ou « réussie » sans effet : la base dit non, rien n'est noté, la reprise la joue", async (nouvelle) => {
    for (const [option, motif] of [["casse", /coupure\. Elle n'est pas au registre et ne tourne plus/], ["muet", /la CLI n'a pas signalé d'erreur\. Elle n'est pas au registre/]]) {
      const b = bac(await nouvelle(), { [option]: "migration-22-c.sql" });
      await assert.rejects(b.lancer(), motif);
      assert.deepEqual([b.gel(), await b.registre()], [[20, 21], ["20", "21"]]);
      assert.deepEqual((await b.reussir().lancer()).migrations, [22]);
      assert.deepEqual(b.gel(), [20, 21, 22], "la 21, jouée la fois d'avant, est gelée même si ce gel-là n'avait pas été commité");
    }
  }],
  ["la base contredit le plan : déjà passée à la main, déclarée à tort, en partie présente", async (nouvelle) => {
    const ajoute = async (...textes) => { const base = await nouvelle(); for (const x of textes) await base.poser(x); return base; };
    const B = ["alter table public.a add column b text;", "colonne:public.a.b"];
    await assert.rejects(bac(await ajoute(B)).lancer(), /migration 21 : tous ses objets sont déjà dans la base.*--deja-jouee 21/);
    const d = bac(await ajoute(B), { dejaJouees: "21" });
    assert.deepEqual((await d.lancer()).migrations, [21, 22]);
    assert.ok(!d.gestes.includes("migration-21-b.sql"), "déclarée et vue en base : notée et gelée, pas rejouée");
    assert.deepEqual([d.gel(), await d.registre()], [[20, 21, 22], ["20", "21", "22"]]);
    await assert.rejects(bac(await nouvelle(), { dejaJouees: "21" }).lancer(), /21 déclarée jouée, mais absents de la base : colonne:public\.a\.b/);
    const deux = (f) => { f["migration-21-b.sql"] = sql("alter table public.a add column if not exists b text;\nalter table public.a add column if not exists z text;"); };
    await assert.rejects(bac(await ajoute(B), { changer: deux }).lancer(), /migration 21 : en partie dans la base \(présents : colonne:public\.a\.b ; absents : colonne:public\.a\.z\)/);
  }],
  ["R444-06 : une migration sans objet neuf exige « jamais jouee »", async (nouvelle) => {
    const changer = (f) => { f["migration-23-d.sql"] = sql("create or replace function public.c() returns int language sql as $$ select 2 $$;"); f["retour-23-d.sql"] = "x"; };
    const b = bac(await nouvelle(), { changer, non: "jamais jouee 23" });
    await assert.rejects(b.lancer(), /arrêté à votre demande/);
    assert.deepEqual(b.gestes, ["? jamais jouee 23"]);
    assert.deepEqual((await b.reussir().lancer()).migrations, [21, 22, 23]);
  }],
  ["R444-04 : une migration gelée par ce commit et inconnue de master doit être en base", async (nouvelle) => {
    const changer = (f, gel) => { gel.numeros.push(21); for (const n of ["migration-21-b.sql", "retour-21-b.sql"]) gel.empreintes[n] = empreinte(f[n]); };
    await assert.rejects(bac(await nouvelle(), { changer }).lancer(), /migration 21 gelée par ce commit, mais absents de la base : colonne:public\.a\.b/);
  }],
  ["R444-09 : un retour joué à la main se déclare, la base le confirme, la migration repasse", async (nouvelle) => {
    const b = bac(await nouvelle());
    await b.lancer();
    await assert.rejects(b.annuler(22), /encore dans la base \(fonction:public\.c\)\. Jouez d'abord retour-22-c\.sql/);
    await b.base.defaire();
    await b.annuler(22);
    assert.deepEqual(await b.registre(), ["20", "21", "22 annulée"]);
    assert.deepEqual(await b.verrou(), []);
    // R444-18 : ignorée par la suite, jusqu'au choix dit de la rejouer.
    assert.deepEqual((await b.reussir().lancer()).migrations, []);
    b.rejouer.add(22);
    assert.deepEqual((await b.reussir().lancer()).migrations, [22]);
    assert.deepEqual(await b.registre(), ["20", "21", "22"]);
  }],
  ["R444-18 : une migration fausse, annulée, puis corrigée par une nouvelle : seule la nouvelle passe", async (nouvelle) => {
    const base = await nouvelle();
    const b = bac(base);
    await b.lancer();
    await base.defaire();
    await b.annuler(22);
    const suite = bac(base, { changer: (f) => { f["migration-23-corrige.sql"] = sql("create table public.corrige (id int);"); f["retour-23-corrige.sql"] = "x"; } });
    assert.deepEqual((await suite.lancer()).migrations, [23]);
    assert.ok(!suite.gestes.some((g) => g.includes("22")));
    assert.deepEqual(await suite.registre(), ["20", "21", "22 annulée", "23"]);
    suite.rejouer.add(21);
    await assert.rejects(suite.lancer(), /--rejouer 21 : pas une migration annulée/);
  }],
  ["la 257 posée à la main avant la première fois se déclare seule, gelée et au registre", async (nouvelle) => {
    const b = bac(await nouvelle());
    const r = await b.brut();
    assert.deepEqual([r.migrations, r.gelees], [[REGISTRE, 21, 22], [REGISTRE, 21, 22]]);
    assert.deepEqual((await b.base.lire(SQL.registre)).map((x) => Number(x.numero)), [20, 21, 22, REGISTRE]);
    assert.ok(!b.gestes.some((g) => g.includes(String(REGISTRE))), "rien à taper, rien de rejoué");
    assert.deepEqual((await b.reussir().brut()).migrations, []);
  }],
  ["préproduction : ni sauvegarde ni gel", async (nouvelle) => {
    const b = bac(await nouvelle(), { cible: "preproduction", dejaJouees: "20" });
    assert.deepEqual((await b.lancer()).migrations, [20, 21, 22]);
    assert.ok(!b.gestes.includes("sauvegarde"));
    assert.deepEqual(b.gel(), [20]);
  }],
];
