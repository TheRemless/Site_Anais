// Scénarios du déroulé de scripts/mise-en-ligne-lib.mjs, joués deux fois : par npm test avec une fausse base, et par la CI sur un vrai Postgres en
// mémoire (docs/gestion/ci/essai-mise-en-ligne.mjs) pour éprouver le SQL du registre et du verrou. Données fictives, aucun réseau.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { REGISTRE, SQL, derouler, messageAccord, sansAccord, empreinte, geler, lireJournal, lireNumeros, noterAnnulation, objetsCrees, planFonctions, planMigrations } from "../scripts/mise-en-ligne-lib.mjs";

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
      return [...q.matchAll(/'((?:relation|fonction|colonne|politique|declencheur|preuve):[\w.]+)'/g)].map((m) => ({ objet: m[1], present: objets.has(m[1]) }));
    },
    async ecrire(q) {
      let m = q.match(/^insert into mise_en_ligne\.verrou .* values \('([^']+)', '([^']+)', '([^']+)'\)/);
      if (m) return void (verrou ||= { jeton: m[1], qui: m[2], commit: m[3], depuis: DATE });
      m = q.match(/^delete from mise_en_ligne\.verrou where jeton = '([^']+)'/);
      if (m) return void (verrou && verrou.jeton === m[1] && (verrou = null));
      m = q.match(/^insert into mise_en_ligne\.passages .* values \('([^']+)', '([^']+)', '([^']+)', '([^']*)', (null|'[\s\S]*'), (null|'[^']*')\);$/);
      const texte = (x) => (x === "null" ? null : x.slice(1, -1).replace(/''/g, "'"));
      if (m) return void passages.push({ jeton: m[1], commit: m[2], qui: m[3], geste: m[4], accord: texte(m[5]), signature: texte(m[6]), sauvegarde: null, fini: false, le: DATE });
      m = q.match(/^update mise_en_ligne\.passages set (sauvegarde = '([^']+)'|fini_le = now\(\)) where jeton = '([^']+)'/);
      if (m) return void Object.assign(passages.find((p) => p.jeton === m[3]), m[2] ? { sauvegarde: m[2] } : { fini: true });
      if (q.startsWith("insert into mise_en_ligne.registre")) {
        for (const x of q.matchAll(/\((\d+), '([^']+)', '([^']+)', '([^']+)', '([^']+)', '(gel|montage|affirmee)', (?:null|'([^']+)')\)/g)) if (!registre.has(Number(x[1]))) registre.set(Number(x[1]), { numero: Number(x[1]), nom: x[2], empreinte: x[3], commit: x[4], qui: x[5], origine: x[6], jeton: x[7] || null, annulee: false });
        return;
      }
      m = q.match(/where jeton = '([^']+)'[\s\S]*values \((\d+), '([^']+)', '([^']+)', '([^']+)', '([^']+)', '([^']+)', '[^']+', (null|now\(\))\)/);
      assert.ok(m, `SQL inattendu : ${q.slice(0, 120)}`);
      if (!verrou || verrou.jeton !== m[1]) throw new Error("le verrou n'est plus à cette session");
      const avant = registre.get(Number(m[2]));
      const annulee = m[8] !== "null";
      if (avant && avant.annulee === annulee) throw new Error("déjà jouée");
      registre.set(Number(m[2]), { numero: Number(m[2]), nom: m[3], empreinte: m[4], commit: m[5], qui: m[6], origine: m[7], jeton: m[1], annulee });
      for (const o of objetsCrees(q.replace(/do \$mise_en_ligne\$[\s\S]*?end \$mise_en_ligne\$;/, ""))) objets.add(o);
    },
    async poser([, objet]) { objets.add(objet); },
    async defaire() { objets.delete("fonction:public.c"); },
  };
  return base;
}

// Une mise en ligne. `non` : la phrase refusée ; `casse` : le geste qui échoue avant d'avoir lieu ; `coupe` : celui qui a lieu puis rend une erreur.
export function bac(base, { cible = "production", non = "", casse = "", coupe = "", muet = "", dejaJouees = "", joue = (nom, f) => f[nom], gelMaster = null, amorcer = true, changer = () => {}, dossier = null, pendant = {} } = {}) {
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
    migrations: planMigrations({ fichiers, gel, gelMaster: gelMaster ? gelMaster(fichiers) : gelDe(fichiersDe()), registre, production: cible === "production", enRetard: b.enRetard, dejaJouees: new Map([...lireNumeros(dejaJouees)].map((n) => [n, joue(Object.keys(fichiers).find((x) => x.startsWith(`migration-${n}-`)), fichiers)])), rejouer: b.rejouer, retiresDepuis: b.retiresDepuis }),
    fonctions: planFonctions({ fonctions: toutes, journal: lireJournal(journal), comparer }),
  });
  b.enRetard = new Set();
  b.rejouer = new Set();
  b.retiresDepuis = new Set();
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
  b.brut = () => derouler({ cible, commit: A, fairePlan, cheminJournal: journal, toutesLesFonctions: toutes, comparer, amorcer, ecrireGel: (jouees) => fs.writeFileSync(cheminGel, JSON.stringify(geler(gel, { jouees, fichiers, commit: A, date: DATE }))) }, b.outils);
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
    assert.deepEqual(sansAccord(CLE_PUBLIQUE, { cible: "production", projet: "projetfictif", passages, registre: await b.base.lire(SQL.registre) }), []);
  }],
  ["R444-01 : deux mises en ligne entrelacées, la migration passe une seule fois", async (nouvelle) => {
    const base = await nouvelle();
    const deux = bac(base);
    let arret = null;
    // La seconde démarre pendant que la première attend « migration 21 » : le verrou l'arrête, et elle ne retire pas celui de l'autre.
    const un = bac(base, { pendant: { "migration 21": async () => { await deux.lancer().catch((e) => (arret = e)); } } });
    assert.deepEqual((await un.lancer()).migrations, [21, 22]);
    assert.match(arret.message, /déjà en cours : essai, commit aaaaaaaa/);
    assert.deepEqual(deux.gestes, [], "R444-39 : dit avant la première phrase");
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
    assert.deepEqual(b.faits(), ["sauvegarde", "deployer banque"], "R444-26 : une sauvegarde neuve à chaque lancement");
    assert.ok(b.dits.some((x) => /sauvegarde du premier lancement est gardée \(gestion-avant-1\.gsb, relue intacte\)/.test(x)));
  }],
  ["R444-02 et R444-26 : la première sauvegarde est rappelée tant que le passage est inachevé, une neuve s'ajoute à chaque lancement", async (nouvelle) => {
    const b = bac(await nouvelle(), { casse: "migration-22-c.sql" });
    await assert.rejects(b.lancer());
    b.perdues.push("gestion-avant-1.gsb");
    b.reussir().o.casse = "deployer agent";
    await assert.rejects(b.lancer());
    assert.equal(b.faits()[0], "sauvegarde");
    assert.ok(b.dits.some((x) => /gestion-avant-1\.gsb, PAS lisible sur ce Mac/.test(x)));
    await b.reussir().lancer();
    assert.deepEqual(b.faits(), ["sauvegarde", "deployer agent", "deployer banque"]);
    assert.equal(b.sauvegardes, 3);
    assert.deepEqual(await b.base.lire(SQL.reprise(A)), []);
  }],
  ["R444-22 : une migration gelée par master mais jamais jouée arrête tout, au premier passage comme ensuite", async (nouvelle) => {
    const gelMaster = (f) => { const g = gelDe(f); g.numeros.push(21); for (const n of ["migration-21-b.sql", "retour-21-b.sql"]) g.empreintes[n] = empreinte(f[n]); return g; };
    const changer = (f, gel) => Object.assign(gel, gelMaster(f));
    // Premier passage : la base est lue, la colonne manque.
    const b = bac(await nouvelle(), { changer, gelMaster });
    await assert.rejects(b.lancer(), /gelée\(s\) par master, mais pas entièrement dans la base :\n {2}21 : absents colonne:public\.a\.b/);
    assert.deepEqual(b.gestes, []);
    // Dite « jamais jouée », elle se joue ; l'autre gelée, vraiment passée, entre au registre.
    b.rejouer.add(21);
    assert.deepEqual((await b.lancer()).migrations, [21, 22]);
    // Ensuite : un registre déjà amorcé, puis un gel commité trop tôt.
    const base = await nouvelle();
    await bac(base, { changer: (f) => { delete f["migration-21-b.sql"]; delete f["retour-21-b.sql"]; delete f["migration-22-c.sql"]; delete f["retour-22-c.sql"]; } }).lancer();
    const apres = bac(base, { changer, gelMaster });
    await assert.rejects(apres.lancer(), /migration 21 : gelée par master, absente du registre de la base/);
    // Passée à la main pour de vrai : la base le confirme.
    await assert.rejects(bac(base, { changer, gelMaster, dejaJouees: "21" }).lancer(), /21 déclarée jouée, mais absents de la base/);
    await base.poser(["alter table public.a add column b text;", "colonne:public.a.b"]);
    assert.deepEqual((await bac(base, { changer, gelMaster, dejaJouees: "21" }).lancer()).migrations, [21, 22]);
  }],
  ["R444-22 : les gelées que la base ne peut pas prouver sont montrées et confirmées d'une phrase, un retrait fait à la main se dit", async (nouvelle) => {
    const muette = (f) => { f["migration-19-m.sql"] = sql("update public.clients set id = id;"); f["retour-19-m.sql"] = "x"; };
    const gelMaster = (f) => { const g = gelDe(f); g.numeros.unshift(19); for (const n of ["migration-19-m.sql", "retour-19-m.sql"]) g.empreintes[n] = empreinte(f[n]); return g; };
    const changer = (f, gel) => { muette(f); Object.assign(gel, gelMaster(f)); };
    const b = bac(await nouvelle(), { changer, gelMaster, non: "passee migration-19-m.sql" });
    await assert.rejects(b.lancer(), /arrêté à votre demande/);
    assert.deepEqual(b.gestes, ["? passee migration-19-m.sql"]);
    // Deux muettes : deux phrases, chacune nomme son fichier (R444-37).
    b.retiresDepuis.add(20);
    await b.reussir().lancer();
    assert.deepEqual(b.gestes.slice(0, 3), ["? passee migration-19-m.sql", "? passee migration-20-a.sql", "? production aaaaaaaa"]);
    assert.match((await b.base.lire(SQL.passages)).at(-1).geste, /, affirmées sans preuve 19-20$/);
    const r = (await b.base.lire(SQL.registre)).find((x) => Number(x.numero) === 19);
    assert.deepEqual([r.origine, r.empreinte, r.qui], ["affirmee", empreinte(sql("update public.clients set id = id;")), "essai"]);
  }],
  ["une muette qui a sa preuve écrite est lue en base : vraie, elle entre sans phrase ; fausse, elle arrête tout", async (nouvelle) => {
    const preuves = JSON.stringify({ preuves: { 19: { fonction: "preuve_19", contient: "texte de la 19" } }, sans_preuve: {} });
    const gelMaster = (f) => { const g = gelDe(f); g.numeros.unshift(19); for (const n of ["migration-19-m.sql", "retour-19-m.sql"]) g.empreintes[n] = empreinte(f[n]); return g; };
    const changer = (f, gel) => { f["migration-19-m.sql"] = sql("update public.clients set id = id;"); f["retour-19-m.sql"] = "x"; f["preuves-migrations.json"] = preuves; Object.assign(gel, gelMaster(f)); };
    const base = await nouvelle();
    await assert.rejects(bac(base, { changer, gelMaster }).lancer(), /19 : absents preuve:19/);
    await base.poser(["create function public.preuve_19() returns int language sql as $$ select 1 /* texte de la 19 */ $$;", "preuve:19"]);
    const b = bac(base, { changer, gelMaster });
    await b.lancer();
    assert.equal(b.gestes[0], "? production aaaaaaaa", "rien à affirmer");
    assert.equal((await base.lire(SQL.registre)).find((x) => Number(x.numero) === 19).origine, "gel");
  }],
  ["R444-33 : registre vide, la production refuse de partir tant qu'on ne dit pas --amorcer, même si tout est en ordre", async (nouvelle) => {
    const base = await nouvelle();
    await assert.rejects(bac(base, { amorcer: false }).lancer(), /base RESTAURÉE[\s\S]*Rien ne part sans --amorcer/);
    assert.deepEqual([await base.lire(SQL.registre), await base.lire(SQL.verrou), await base.lire(SQL.passages)], [[], [], []]);
    await bac(base).lancer();
    // Une fois le registre rempli, l'option ne sert plus.
    assert.deepEqual((await bac(base, { amorcer: false }).lancer()).migrations, []);
  }],
  ["R444-33 : registre vide sur une base qui a déjà tout (restaurée) : dit d'un coup, rien de supposé, rien de rejoué", async (nouvelle) => {
    const base = await nouvelle();
    await base.poser(["alter table public.a add column b text;", "colonne:public.a.b"]);
    await base.poser(["create function public.c() returns int language sql as $$ select 1 $$;", "fonction:public.c"]);
    const b = bac(base);
    await assert.rejects(b.lancer(), /base RESTAURÉE[\s\S]*--deja-jouee 21-22@commit/);
    assert.deepEqual(b.gestes, []);
    assert.deepEqual(await b.registre(), []);
    const suite = bac(base, { dejaJouees: "21-22" });
    assert.deepEqual((await suite.lancer()).migrations, [21, 22]);
    assert.ok(!suite.gestes.some((g) => /^migration-/.test(g)));
  }],
  ["R444-33 : base restaurée alors que la 257 est déjà gelée par master : elle passe comme les autres gelées", async (nouvelle) => {
    const tout = (f) => { const g = { lire: "", numeros: [20, 21, 22, REGISTRE], empreintes: {} }; for (const n of Object.keys(f)) if (/^(migration|retour)-/.test(n)) g.empreintes[n] = empreinte(f[n]); return g; };
    const base = await nouvelle();
    await base.poser(["alter table public.a add column b text;", "colonne:public.a.b"]);
    await base.poser(["create function public.c() returns int language sql as $$ select 1 $$;", "fonction:public.c"]);
    const b = bac(base, { changer: (f, gel) => Object.assign(gel, tout(f)), gelMaster: tout });
    assert.deepEqual((await b.brut()).migrations, []);
    assert.deepEqual((await base.lire(SQL.registre)).map((r) => [Number(r.numero), r.origine]), [[20, "gel"], [21, "gel"], [22, "gel"], [REGISTRE, "gel"]]);
    assert.deepEqual((await b.reussir().brut()).migrations, []);
  }],
  ["R444-27 : le fichier vraiment joué doit être celui du commit", async (nouvelle) => {
    const base = await nouvelle();
    await base.poser(["alter table public.a add column b text;", "colonne:public.a.b"]);
    const autre = bac(base, { dejaJouees: "21", joue: () => sql("alter table public.a add column if not exists b text default 'x';") });
    await assert.rejects(autre.lancer(), /--deja-jouee 21 : migration-21-b\.sql a changé depuis la version jouée/);
    await assert.rejects(bac(base, { dejaJouees: "21", joue: () => null }).lancer(), /n'existe pas dans le commit donné/);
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
    // Un accord vrai recopié, un accord donné pour un autre geste ou un autre projet, un passage sans accord, une ligne écrite hors passage (R444-25).
    const passer = (qui, accordDe, geste = "migrations 22") => { const jeton = randomUUID(); const m = accordDe && accordDe(jeton); return b.base.ecrire(SQL.ouvrir({ jeton, commit: A, qui, geste, accord: m ? { message: m, signature: signer(m) } : null })); };
    const texte = (plus) => (jeton) => messageAccord({ cible: "production", projet: "projetfictif", commit: A, jeton, geste: "migrations 22", ...plus });
    await passer("juste", texte({}));
    await passer("copie", texte({ jeton: randomUUID() }));
    await passer("geste", texte({ geste: "libérer le verrou" }));
    await passer("projet", texte({ projet: "autreprojet" }));
    await passer("rien", null);
    await b.base.ecrire(SQL.semer({ migrations: [{ numero: 90, nom: "migration-90-z.sql", contenu: "x" }], commit: A, qui: "clandestin" }));
    const vus = sansAccord(CLE_PUBLIQUE, { cible: "production", projet: "projetfictif", passages: await b.base.lire(SQL.passages), registre: await b.base.lire(SQL.registre) });
    assert.deepEqual(vus.map((x) => x.match(/par ([a-z]+)/)[1]).sort(), ["clandestin", "copie", "essai", "geste", "projet", "rien"]);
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
    const b = bac(await nouvelle(), { changer, non: "jamais jouee migration-23-d.sql" });
    await assert.rejects(b.lancer(), /arrêté à votre demande/);
    assert.deepEqual(b.gestes, ["? jamais jouee migration-23-d.sql"]);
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
    await assert.rejects(suite.lancer(), /--rejouer 21 : ni annulée au registre/);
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
