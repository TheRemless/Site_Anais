// Mise en ligne de Gestion : les règles et le déroulé, sans réseau ni terminal (tout est passé en paramètre, testé par
// tests/gestion-mise-en-ligne.test.js). La commande est scripts/mettre-en-ligne.mjs, la marche à suivre docs/gestion/mise-en-ligne.md.
import fs from "node:fs";
import path from "node:path";
import { createHash, createPublicKey, verify } from "node:crypto";

export const FICHIER_SQL = /^(migration|retour)-(\d+)-[\w-]+\.sql$/;
export const empreinte = (contenu) => createHash("sha256").update(contenu).digest("hex");
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const COMMIT = /^[0-9a-f]{40}$/;

// ---- Journal des déploiements (~/.gestion/deploiements.tsv) ----------------------------------------------------------------------------
// Une ligne par fonction déployée, au format de scripts/deployer-gestion.sh, qui lit le même fichier. Le 02.12.2026 une ligne hors format a
// failli y entrer : toute ligne est vérifiée avant d'être écrite, et un journal déjà abîmé arrête la mise en ligne au lieu d'être lu de travers.
const ENTETE = "date\tfonction\tcommit\tqui";
function erreurLigne(c) {
  const note = /^\((essai-gestion-test|sans-essai)\)$/.test(c[1] || "");
  if (c.length !== 4 && !(note && c.length === 5)) return `${c.length} colonnes au lieu de 4`;
  if (!DATE.test(c[0])) return `date « ${c[0]} »`;
  if (!note && !/^[a-z][a-z0-9-]*$/.test(c[1])) return `fonction « ${c[1]} »`;
  if (!COMMIT.test(c[2])) return `commit « ${c[2]} » (40 caractères attendus)`;
  if (!c[3]) return "personne vide";
  return null;
}
export function lireJournal(chemin) {
  const texte = fs.existsSync(chemin) ? fs.readFileSync(chemin, "utf8") : "";
  if (!texte) return [];
  if (!texte.endsWith("\n")) throw new Error(`${chemin} : la dernière ligne n'est pas terminée (écriture interrompue ?). À corriger à la main avant de continuer`);
  const [tete, ...lignes] = texte.slice(0, -1).split("\n");
  if (tete !== ENTETE) throw new Error(`${chemin} : en-tête inattendu`);
  return lignes.map((l, i) => {
    const c = l.split("\t");
    const e = erreurLigne(c);
    if (e) throw new Error(`${chemin}, ligne ${i + 2} : ${e}. À corriger à la main avant de continuer`);
    return c;
  });
}
export function noter(chemin, colonnes) {
  const c = colonnes.map(String);
  const e = c.some((x) => /[\t\r\n]/.test(x)) ? "tabulation ou retour à la ligne dans une colonne" : erreurLigne(c);
  if (e) throw new Error(`${chemin} : ligne refusée, ${e}`);
  lireJournal(chemin);
  if (!fs.existsSync(chemin) || !fs.statSync(chemin).size) {
    fs.mkdirSync(path.dirname(chemin), { recursive: true });
    fs.writeFileSync(chemin, `${ENTETE}\n`);
  }
  fs.appendFileSync(chemin, c.join("\t") + "\n");
}

// ---- Registre et verrou, dans la base visée --------------------------------------------------------------------------------------------
// Schéma « mise_en_ligne », hors de « public » : l'outil et l'API ne le voient pas. La ligne du registre s'écrit dans la transaction de la
// migration elle-même : elle est là si, et seulement si, la migration est passée. Deux sessions, deux Mac ou une coupure n'y changent rien.
const texteSql = (x) => `'${String(x).replace(/'/g, "''")}'`;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const uuid = (x) => { if (!UUID.test(x)) throw new Error("jeton illisible"); return texteSql(x); };
export const SQL = {
  preparer: `begin;
create schema if not exists mise_en_ligne;
revoke all on schema mise_en_ligne from public;
create table if not exists mise_en_ligne.registre (numero integer primary key, nom text not null, empreinte text not null, commit text not null, qui text not null, origine text not null default 'commande', le timestamptz not null default now(), annulee_le timestamptz);
create table if not exists mise_en_ligne.verrou (seul boolean primary key default true check (seul), jeton uuid not null, qui text not null, commit text not null, depuis timestamptz not null default now());
create table if not exists mise_en_ligne.passages (jeton uuid primary key, commit text not null, qui text not null, sauvegarde text, accord text, signature text, commence_le timestamptz not null default now(), fini_le timestamptz);
alter table mise_en_ligne.passages enable row level security;
alter table mise_en_ligne.registre enable row level security;
alter table mise_en_ligne.verrou enable row level security;
commit;`,
  pret: "select to_regclass('mise_en_ligne.registre') is not null and to_regclass('mise_en_ligne.verrou') is not null and to_regclass('mise_en_ligne.passages') is not null as pret;",
  registre: "select numero, nom, empreinte, commit, annulee_le is not null as annulee from mise_en_ligne.registre order by numero;",
  verrou: "select jeton::text as jeton, qui, commit, depuis::text as depuis from mise_en_ligne.verrou;",
  prendre: ({ jeton, qui, commit }) => `insert into mise_en_ligne.verrou (jeton, qui, commit) values (${uuid(jeton)}, ${texteSql(qui)}, ${texteSql(commit)}) on conflict (seul) do nothing;`,
  rendre: (jeton) => `delete from mise_en_ligne.verrou where jeton = ${uuid(jeton)};`,
  // Les migrations gelées par master et jouées avant cette commande : après le premier passage, le registre est complet et fait foi.
  semer: ({ migrations, commit, qui }) => `insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui, origine) values ${migrations.map((m) => `(${Number(m.numero)}, ${texteSql(m.nom)}, ${texteSql(empreinte(m.contenu))}, ${texteSql(commit)}, ${texteSql(qui)}, 'gel')`).join(", ")} on conflict (numero) do nothing;`,
  ouvrir: ({ jeton, commit, qui, accord }) => `insert into mise_en_ligne.passages (jeton, commit, qui, accord, signature) values (${uuid(jeton)}, ${texteSql(commit)}, ${texteSql(qui)}, ${accord ? texteSql(accord.message) : "null"}, ${accord ? texteSql(accord.signature) : "null"});`,
  garder: (jeton, sauvegarde) => `update mise_en_ligne.passages set sauvegarde = ${texteSql(sauvegarde)} where jeton = ${uuid(jeton)};`,
  finir: (jeton) => `update mise_en_ligne.passages set fini_le = now() where jeton = ${uuid(jeton)};`,
  // La sauvegarde du premier lancement encore inachevé de ce commit, moins de 24 heures et sans passage achevé depuis.
  reprise: (commit) => `select p.sauvegarde from mise_en_ligne.passages p where p.commit = ${texteSql(commit)} and p.sauvegarde is not null and p.fini_le is null and p.commence_le > now() - interval '24 hours' and not exists (select 1 from mise_en_ligne.passages q where q.fini_le > p.commence_le) order by p.commence_le limit 1;`,
  passages: "select jeton::text as jeton, commit, qui, accord, signature, commence_le::text as le from mise_en_ligne.passages order by commence_le;",
  enCours: (jeton) => `select count(*)::int as n from pg_stat_activity where pid <> pg_backend_pid() and state <> 'idle' and query like '%mise-en-ligne ' || ${uuid(jeton)} || '%';`,
  // Placé juste après « begin; » : refuse sans le verrou ou si la migration est déjà au registre. Une annulée peut repasser.
  inscrire: ({ jeton, m, commit, qui, origine = "commande", annulee = false }) => `do $mise_en_ligne$
declare n integer;
begin
  -- mise-en-ligne ${jeton}
  if not exists (select 1 from mise_en_ligne.verrou where jeton = ${uuid(jeton)}) then raise exception 'mise en ligne : le verrou n''est plus à cette session'; end if;
  insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui, origine, annulee_le)
    values (${Number(m.numero)}, ${texteSql(m.nom)}, ${texteSql(empreinte(m.contenu))}, ${texteSql(commit)}, ${texteSql(qui)}, ${texteSql(origine)}, ${annulee ? "now()" : "null"})
    on conflict (numero) do update set nom = excluded.nom, empreinte = excluded.empreinte, commit = excluded.commit, qui = excluded.qui, origine = excluded.origine, le = now(), annulee_le = excluded.annulee_le
    where ${annulee ? "registre.annulee_le is null" : "registre.annulee_le is not null"};
  get diagnostics n = row_count;
  if n = 0 then raise exception 'mise en ligne : migration ${Number(m.numero)} déjà ${annulee ? "annulée" : "jouée"} d''après le registre'; end if;
end $mise_en_ligne$;`,
};
// La migration telle qu'elle part : son fichier, avec l'inscription au registre en tête de sa propre transaction.
export function avecInscription(m, infos) {
  const i = debutTransaction(m.contenu);
  if (i < 0) throw new Error(`${m.nom} : « begin; » introuvable`);
  return `${m.contenu.slice(0, i)}\n${SQL.inscrire({ ...infos, m })}\n${m.contenu.slice(i)}`;
}
// La position juste après le « begin; » qui ouvre le fichier, commentaires passés. -1 sinon.
function debutTransaction(contenu) {
  const t = /^(?:\s+|--[^\n]*(?:\n|$))*begin\s*;/i.exec(contenu);
  return t ? t[0].length : -1;
}

// ---- Accord du propriétaire ------------------------------------------------------------------------------------------------------------
// Ce qui est signé avec son empreinte digitale (scripts/accord-mise-en-ligne.swift) : la cible, le commit, le geste et un jeton à usage unique.
export const messageAccord = ({ cible, projet, commit, jeton, geste }) => ["Gestion, accord de mise en ligne", `cible ${cible} ${projet}`, `commit ${commit}`, `jeton ${jeton}`, `geste ${geste}`].join("\n");
// `cles` : le fichier docs/gestion/accord-mise-en-ligne.pem de MASTER (une clé publique par Mac). Une PR ne peut pas apporter la sienne.
export function accordValable(cles, { message, signature }) {
  return (String(cles).match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) || []).some((pem) => {
    try { return verify("sha256", Buffer.from(message), createPublicKey(pem), Buffer.from(signature, "base64")); }
    catch { return false; }
  });
}
// Les passages de la base qu'aucune empreinte n'a signés, ou dont le texte signé parle d'un autre commit ou d'un autre jeton.
export const passagesSansAccord = (cles, passages) => passages.filter((p) => !p.accord || !p.signature || !p.accord.includes(`\ncommit ${p.commit}\njeton ${p.jeton}\n`) || !accordValable(cles, { message: p.accord, signature: p.signature }));

// ---- Migrations -----------------------------------------------------------------------------------------------------------------------
// « 218-229,232 » → Set
export function lireNumeros(texte) {
  const s = new Set();
  for (const x of String(texte || "").split(",").map((y) => y.trim()).filter(Boolean)) {
    const m = x.match(/^(\d+)(?:-(\d+))?$/);
    if (!m || Number(m[2] || m[1]) < Number(m[1]) || Number(m[2] || m[1]) - Number(m[1]) > 200) throw new Error(`numéros « ${x} » illisibles (exemple : 218-229,232)`);
    for (let n = Number(m[1]); n <= Number(m[2] || m[1]); n++) s.add(n);
  }
  return s;
}

// [218, 219, 220, 232] → « 218-220,232 »
export function ecrireNumeros(liste) {
  const blocs = [];
  for (const n of [...liste].sort((a, b) => a - b)) blocs.length && blocs.at(-1)[1] === n - 1 ? (blocs.at(-1)[1] = n) : blocs.push([n, n]);
  return blocs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(",");
}

// Ce qui est joué et ce qui attend. `fichiers` : { nom: contenu } de docs/gestion au commit ; `gel` : migrations-appliquees.json au commit ;
// `gelMaster` : celui de master ; `registre` : les lignes de la base visée, null si elle n'a pas été lue (à blanc) ; `production` : le gel ne dit
// que ce que la production a joué. Une seule erreur interdit tout.
export function planMigrations({ fichiers, gel, gelMaster = gel, registre = null, production = true, trous = new Set(), enRetard = new Set(), dejaJouees = new Set() }) {
  const erreurs = [];
  const migrations = new Map();
  for (const nom of Object.keys(fichiers).sort()) {
    const m = FICHIER_SQL.exec(nom);
    if (!m) {
      if (/^(migration|retour)-/.test(nom)) erreurs.push(`${nom} : nom illisible, la migration ne serait jamais jouée`);
    } else if (m[1] === "migration") {
      const n = Number(m[2]);
      if (migrations.has(n)) erreurs.push(`migration ${n} : deux fichiers (${migrations.get(n).nom} et ${nom})`);
      else migrations.set(n, { numero: n, nom, contenu: fichiers[nom] });
    }
  }
  // Gelée ou au registre de la base : le fichier ne bouge plus.
  for (const [nom, e] of Object.entries(gel.empreintes)) {
    if (!(nom in fichiers)) erreurs.push(`${nom} : gelée, mais absente de ce commit`);
    else if (empreinte(fichiers[nom]) !== e) erreurs.push(`${nom} : gelée puis modifiée. Une correction est une nouvelle migration`);
  }
  for (const n of gel.numeros) if (!Object.keys(gel.empreintes).some((x) => x.startsWith(`migration-${n}-`))) erreurs.push(`migration ${n} : gelée sans empreinte de son fichier`);
  const jouees = new Set(production ? gel.numeros : []);
  const enBase = new Set();
  for (const r of registre || []) {
    const m = migrations.get(Number(r.numero));
    if (!m) erreurs.push(`${r.nom} : au registre de la base, mais absente de ce commit`);
    else if (empreinte(m.contenu) !== r.empreinte) erreurs.push(`${m.nom} : jouée puis modifiée. Une correction est une nouvelle migration`);
    if (r.annulee) jouees.delete(Number(r.numero));
    else jouees.add(Number(r.numero)), enBase.add(Number(r.numero));
  }
  const derniere = Math.max(0, ...jouees);
  // Avant la 17, tout est dans schema.sql.
  const restantes = [...migrations.values()].filter((m) => !jouees.has(m.numero) && m.numero >= 17).sort((a, b) => a.numero - b.numero);
  const declarees = restantes.filter((m) => dejaJouees.has(m.numero));
  for (const n of dejaJouees) if (!declarees.some((m) => m.numero === n)) erreurs.push(`--deja-jouee ${n} : pas une migration en attente`);
  const attente = restantes.filter((m) => !dejaJouees.has(m.numero));
  const plancher = Math.max(derniere, ...declarees.map((m) => m.numero));
  for (const m of attente) {
    if (m.numero < plancher && !enRetard.has(m.numero)) erreurs.push(`migration ${m.numero} : en attente alors que la ${plancher} est déjà jouée. Vérifiez qu'elle ne défait rien, puis --en-retard ${m.numero}`);
    if (!fichiers[m.nom.replace(/^migration/, "retour")]) erreurs.push(`${m.nom} : pas de fichier de retour`);
    const nu = sansCorps(m.contenu);
    if ((nu.match(/^\s*begin\s*;/gim) || []).length !== 1 || (nu.match(/^\s*commit\s*;/gim) || []).length !== 1 || debutTransaction(m.contenu) < 0 || !/\bcommit\s*;\s*$/i.test(nu)) erreurs.push(`${m.nom} : pas une seule transaction « begin; … commit; ». Un échec la laisserait à moitié jouée`);
  }
  // Un numéro manquant est le plus souvent réservé par une autre session : le sauter doit être un choix dit.
  const haut = Math.max(plancher, ...attente.map((m) => m.numero));
  if (derniere) {
    const manquants = [];
    for (let n = derniere + 1; n < haut; n++) if (!migrations.has(n) && !trous.has(n)) manquants.push(n);
    if (manquants.length) erreurs.push(`numéros absents de ce commit : ${ecrireNumeros(manquants)}. S'ils sont réservés à une PR qui viendra plus tard : --trous ${ecrireNumeros(manquants)}`);
  }
  const liste = (f) => [...migrations.values()].filter(f).sort((a, b) => a.numero - b.numero);
  return {
    erreurs, attente, dejaJouees: declarees, jouees,
    // Gelées par master, pas encore au registre de la base.
    aSemer: production ? liste((m) => jouees.has(m.numero) && gelMaster.numeros.includes(m.numero) && !(registre || []).some((r) => Number(r.numero) === m.numero)) : [],
    // Au registre de la base, pas encore gelées dans ce commit.
    aGeler: production ? liste((m) => enBase.has(m.numero) && !gel.numeros.includes(m.numero)) : [],
    // Gelées par ce commit sans que master le sache ni que la base l'ait noté : la base doit le confirmer.
    gelAConfirmer: production ? liste((m) => jouees.has(m.numero) && gel.numeros.includes(m.numero) && !gelMaster.numeros.includes(m.numero) && !enBase.has(m.numero)) : [],
  };
}

// Le SQL sans commentaires ni corps de fonction ($$ … $$) : ce qui s'exécute au premier niveau.
export const sansCorps = (sql) => String(sql).replace(/--[^\n]*/g, "").replace(/(\$\w*\$)[\s\S]*?\1/g, "''").trim();

// Les objets qu'une migration crée et laisse en place : leur présence dit si elle est passée.
export function objetsCrees(sql) {
  const nu = sansCorps(sql);
  const o = new Map();
  const voir = (motif, nom) => { for (const m of nu.matchAll(motif)) o.set(nom(m), m.index); };
  const Q = '(?:public\\.)?"?(\\w+)"?';
  const r = (x) => new RegExp(x.replaceAll("Q", Q), "gim");
  voir(r("^\\s*create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?Q"), (m) => `relation:${m[1]}`);
  voir(r("^\\s*create\\s+(?:or\\s+replace\\s+)?(?:materialized\\s+)?view\\s+(?:if\\s+not\\s+exists\\s+)?Q"), (m) => `relation:${m[1]}`);
  voir(r("^\\s*create\\s+(?:unique\\s+)?index\\s+(?:if\\s+not\\s+exists\\s+)?Q"), (m) => `relation:${m[1]}`);
  voir(r("^\\s*create\\s+(?:or\\s+replace\\s+)?function\\s+Q\\s*\\("), (m) => `fonction:${m[1]}`);
  voir(r("^\\s*create\\s+(?:or\\s+replace\\s+)?(?:constraint\\s+)?trigger\\s+Q\\s[^;]*?\\bon\\s+Q"), (m) => `declencheur:${m[2]}.${m[1]}`);
  voir(r("^\\s*create\\s+policy\\s+Q\\s+on\\s+Q"), (m) => `politique:${m[2]}.${m[1]}`);
  for (const a of nu.matchAll(r("^\\s*alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?Q([^;]*);"))) for (const c of a[2].matchAll(/\badd\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) o.set(`colonne:${a[1]}.${c[1]}`, a.index);
  // Retiré plus bas dans le même fichier (fonction d'appoint) : pas une preuve.
  for (const d of nu.matchAll(r("^\\s*drop\\s+(table|view|index|function)\\s+(?:if\\s+exists\\s+)?Q"))) {
    const cle = `${d[1].toLowerCase() === "function" ? "fonction" : "relation"}:${d[2]}`;
    if (o.has(cle) && o.get(cle) < d.index) o.delete(cle);
  }
  return new Set(o.keys());
}
export function objetsPropres(migration, fichiers) {
  const avant = new Set(objetsCrees(fichiers["schema.sql"] || ""));
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const m = FICHIER_SQL.exec(nom);
    if (m && m[1] === "migration" && Number(m[2]) < migration.numero) for (const x of objetsCrees(contenu)) avant.add(x);
  }
  return [...objetsCrees(migration.contenu)].filter((x) => !avant.has(x)).sort();
}
// Lecture seule. Les noms viennent de \w+ : aucun guillemet possible.
export const requeteObjets = (objets) =>
  `select objet, case split_part(objet, ':', 1)
    when 'relation' then to_regclass('public.' || quote_ident(split_part(objet, ':', 2))) is not null
    when 'fonction' then exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = split_part(objet, ':', 2))
    when 'declencheur' then exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname || '.' || t.tgname = split_part(objet, ':', 2))
    when 'politique' then exists (select 1 from pg_policies p where p.tablename || '.' || p.policyname = split_part(objet, ':', 2))
    else exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name || '.' || c.column_name = split_part(objet, ':', 2))
  end as present from unnest(array[${objets.map((x) => `'${x}'`).join(", ")}]::text[]) as objet;`;

// ---- Fonctions ------------------------------------------------------------------------------------------------------------------------
// Celles dont un fichier embarqué a changé depuis LEUR dernier déploiement noté, pas depuis la dernière mise en ligne : une fonction oubliée
// hier revient dans la liste aujourd'hui. `comparer(depuis)` : aRedeployer entre ce commit et celui qui part, null si le commit est inconnu.
export function planFonctions({ fonctions, journal, comparer }) {
  const derniers = new Map();
  for (const [, f, commit] of journal) if (!f.startsWith("(")) derniers.set(f, commit);
  const vus = new Map();
  const sortie = [];
  for (const f of fonctions) {
    const depuis = derniers.get(f);
    if (!depuis) { sortie.push({ fonction: f, depuis: null, raison: "aucun déploiement noté" }); continue; }
    if (!vus.has(depuis)) vus.set(depuis, comparer(depuis));
    const liste = vus.get(depuis);
    if (!liste) sortie.push({ fonction: f, depuis, raison: "commit du dernier déploiement inconnu" });
    else {
      const x = liste.find((y) => y.fonction === f);
      if (x) sortie.push({ fonction: f, depuis, raison: x.fichiers.map((y) => y.fichier.replace(/^supabase\/functions\//, "")).join(", ") || "nouvelle fonction" });
    }
  }
  return { aDeployer: sortie, retirees: [...derniers.keys()].filter((f) => !fonctions.includes(f)) };
}

// ---- Gel ------------------------------------------------------------------------------------------------------------------------------
export function geler(gel, { jouees, fichiers, commit, date }) {
  if (!jouees.length) return gel;
  const numeros = [...new Set([...gel.numeros, ...jouees.map((m) => m.numero)])].sort((a, b) => a - b);
  const empreintes = { ...gel.empreintes };
  for (const m of jouees) for (const nom of [m.nom, m.nom.replace(/^migration/, "retour")]) if (nom in fichiers) empreintes[nom] = empreinte(fichiers[nom]);
  const [a, mois, j] = date.slice(0, 10).split("-");
  return { ...gel, lire: `${gel.lire} Puis ${j}.${mois}.${a} (${date.slice(11, 16)} UTC), commit ${commit.slice(0, 8)} : ${jouees.map((m) => m.numero).join(", ")}.`, numeros, empreintes };
}

// Le gel refait depuis le registre de la base, à partir de celui de master : après un conflit de fusion, rien ne se recopie à la main.
export function gelDepuisRegistre({ gelMaster, registre, fichiers, commit, date }) {
  const manquantes = registre.filter((r) => !r.annulee && !gelMaster.numeros.includes(Number(r.numero))).map((r) => {
    if (!(r.nom in fichiers)) throw new Error(`${r.nom} : au registre de la base, absente de ce commit`);
    if (empreinte(fichiers[r.nom]) !== r.empreinte) throw new Error(`${r.nom} : jouée puis modifiée. Une correction est une nouvelle migration`);
    return { numero: Number(r.numero), nom: r.nom };
  });
  return { gel: geler(gelMaster, { jouees: manquantes, fichiers, commit, date }), ajoutees: manquantes.map((m) => m.numero) };
}

// ---- Déroulé --------------------------------------------------------------------------------------------------------------------------
// `fairePlan(registre)` : { migrations, fonctions, fichiers } recalculés, avec ce que dit la base. `outils` :
// { confirmer(question, attendu), accorder({ commit, jeton, geste }), orphelin, encoreValide(), sauvegarder(), verifierSauvegarde(nom), lireSql(sql), ecrireSql(sql), deployer(fonction), fonctionsEnLigne(), jeton(), maintenant(), qui, dire }.
// Chaque étape irréversible demande sa phrase ; la première erreur arrête tout, rend le verrou et laisse la base dire où reprendre.
const IDENTIQUE = (p) => JSON.stringify([p.migrations.attente.map((m) => m.nom), p.migrations.dejaJouees.map((m) => m.nom), p.fonctions.aDeployer.map((x) => x.fonction)]);
const arretDemande = "arrêté à votre demande : rien de plus n'est parti. La même commande reprend ici";

// Le registre de la base, [] si elle n'a jamais reçu cette commande.
export async function lireRegistre(lireSql) {
  const pret = await lireSql(SQL.pret);
  if (!pret.length || typeof pret[0].pret !== "boolean") throw new Error("la base n'a pas répondu à la lecture du registre");
  return pret[0].pret ? await lireSql(SQL.registre) : [];
}
async function presents(lireSql, objets) {
  if (!objets.length) return { oui: [], non: [] };
  const m = new Map((await lireSql(requeteObjets(objets))).map((l) => [l.objet, l.present === true]));
  for (const o of objets) if (!m.has(o)) throw new Error(`lecture du catalogue incomplète : ${o}`);
  return { oui: objets.filter((o) => m.get(o)), non: objets.filter((o) => !m.get(o)) };
}

// Prend le verrou de la base, fait `travail()`, le rend quoi qu'il arrive. Un verrou laissé par un arrêt brutal de CE Mac (`orphelin` : le jeton que
// son processus mort tenait) se reprend seul, si la base n'exécute plus rien pour lui.
export async function sousVerrou({ commit, jeton, accord = null, outils }, travail) {
  const [{ pret } = {}] = await outils.lireSql(SQL.pret);
  if (!pret) await outils.ecrireSql(SQL.preparer);
  const prendre = async () => {
    await outils.ecrireSql(SQL.prendre({ jeton, qui: outils.qui, commit }));
    return (await outils.lireSql(SQL.verrou))[0];
  };
  let v = await prendre();
  if (v && v.jeton !== jeton && v.jeton === outils.orphelin) {
    const [{ n = 0 } = {}] = await outils.lireSql(SQL.enCours(v.jeton));
    if (n > 0) throw new Error("la mise en ligne interrompue sur ce Mac exécute encore une migration dans la base. Attendez sa fin");
    await outils.ecrireSql(SQL.rendre(v.jeton));
    outils.dire("Verrou repris : il venait d'un arrêt brutal sur ce Mac");
    v = await prendre();
  }
  if (!v || v.jeton !== jeton) throw new Error(v ? `une mise en ligne est déjà en cours : ${v.qui}, commit ${v.commit.slice(0, 8)}, depuis ${v.depuis}. Si elle est abandonnée : --liberer-verrou` : "verrou non posé, sans raison connue");
  if (outils.verrouPris) outils.verrouPris(jeton);
  try {
    await outils.ecrireSql(SQL.ouvrir({ jeton, commit, qui: outils.qui, accord }));
    const r = await travail();
    await outils.ecrireSql(SQL.finir(jeton));
    return r;
  } finally {
    try {
      await outils.ecrireSql(SQL.rendre(jeton));
    } catch (err) {
      outils.dire(`Verrou non rendu (${err.message}) : il se reprendra au prochain lancement sur ce Mac, sinon --liberer-verrou`);
    }
  }
}

export async function derouler({ cible, commit, fairePlan, cheminJournal, ecrireGel, toutesLesFonctions, comparer }, outils) {
  const { dire, lireSql } = outils;
  const production = cible === "production";
  const exiger = async (question, attendu) => {
    if ((await outils.confirmer(question, attendu)) !== true) throw new Error(arretDemande);
    // La confirmation a pu attendre une heure : master a pu avancer.
    await outils.encoreValide();
  };
  const { migrations, fonctions, fichiers } = fairePlan(await lireRegistre(lireSql));
  if (migrations.erreurs.length) throw new Error(migrations.erreurs.join("\n"));

  // La base confirme ce que le plan suppose, avant toute écriture.
  dire("Lecture du catalogue (lecture seule)");
  for (const [liste, quoi] of [[migrations.gelAConfirmer, "gelée par ce commit"], [migrations.dejaJouees, "déclarée jouée"]]) {
    for (const m of liste) {
      const p = await presents(lireSql, objetsPropres(m, fichiers));
      if (p.non.length) throw new Error(`migration ${m.numero} ${quoi}, mais absents de la base : ${p.non.join(", ")}`);
      if (!p.oui.length) await exiger(`La ${m.numero} est ${quoi} et ne crée aucun objet neuf : la base ne peut pas dire si elle est passée. L'avez-vous vérifié ?`, `jouee ${m.numero}`);
    }
  }
  for (const m of migrations.attente) {
    const p = await presents(lireSql, objetsPropres(m, fichiers));
    if (p.oui.length && !p.non.length) throw new Error(`migration ${m.numero} : tous ses objets sont déjà dans la base. Si elle a été jouée à la main : --deja-jouee ${m.numero}`);
    if (p.oui.length) throw new Error(`migration ${m.numero} : en partie dans la base (présents : ${p.oui.join(", ")} ; absents : ${p.non.join(", ")}). À éclaircir avant de la jouer`);
    if (!p.non.length) await exiger(`La ${m.numero} ne crée aucun objet neuf : la base ne peut pas dire si elle a déjà été jouée à la main. Êtes-vous sûr qu'elle ne l'a jamais été ?`, `jamais jouee ${m.numero}`);
  }

  await exiger(`Mise en ligne de ${commit.slice(0, 8)} vers la ${cible}.`, `${cible} ${commit.slice(0, 8)}`);
  const jeton = outils.jeton();
  const geste = `migrations ${migrations.attente.map((m) => m.numero).join(",") || "aucune"}, déclarées ${migrations.dejaJouees.map((m) => m.numero).join(",") || "aucune"}, fonctions ${fonctions.aDeployer.map((x) => x.fonction).join(",") || "aucune"}`;
  const accord = await outils.accorder({ commit, jeton, geste });
  return sousVerrou({ commit, jeton, accord, outils }, async () => {
    // Une autre session a pu passer pendant la lecture ou la confirmation.
    if (IDENTIQUE(fairePlan(await lireRegistre(lireSql))) !== IDENTIQUE({ migrations, fonctions })) throw new Error("le plan a changé depuis son affichage (une autre mise en ligne est passée). Relancez pour voir le nouveau");
    if (production && (migrations.attente.length || fonctions.aDeployer.length)) {
      const [premiere] = await lireSql(SQL.reprise(commit));
      const gardee = premiere && (await outils.verifierSauvegarde(premiere.sauvegarde));
      if (gardee) dire(`Reprise : la sauvegarde du premier lancement est gardée, relue intacte (${premiere.sauvegarde})`);
      else {
        dire("Sauvegarde");
        const nom = await outils.sauvegarder();
        dire(`  ${nom}`);
        await outils.ecrireSql(SQL.garder(jeton, nom));
      }
      if (gardee) await outils.ecrireSql(SQL.garder(jeton, premiere.sauvegarde));
    }
    const tenir = async () => {
      const [v] = await lireSql(SQL.verrou);
      if (!v || v.jeton !== jeton) throw new Error(`le verrou n'est plus à cette session${v ? ` (pris par ${v.qui})` : ""} : rien de plus ne part`);
    };
    const jouees = [...migrations.aGeler];
    const figer = () => production && jouees.length && ecrireGel(jouees);
    if (migrations.aSemer.length) await outils.ecrireSql(SQL.semer({ migrations: migrations.aSemer, commit, qui: outils.qui }));
    for (const m of [...migrations.gelAConfirmer, ...migrations.dejaJouees]) {
      await outils.ecrireSql(`begin;\n${SQL.inscrire({ jeton, m, commit, qui: outils.qui, origine: "main" })}\ncommit;`);
      jouees.push(m);
    }
    figer();
    for (const m of migrations.attente) {
      await exiger(`Jouer ${m.nom} sur la ${cible} ? Retour prévu : ${m.nom.replace(/^migration/, "retour")}.`, `migration ${m.numero}`);
      await tenir();
      let panne = null;
      try {
        await outils.ecrireSql(avecInscription(m, { jeton, commit, qui: outils.qui }));
      } catch (err) {
        panne = err;
      }
      // Le registre fait foi, dans les deux sens : une erreur de transport après le passage, ou une CLI qui rend 0 sans avoir rien joué.
      let ligne;
      try {
        ligne = (await lireRegistre(lireSql)).find((r) => Number(r.numero) === m.numero && !r.annulee);
      } catch (err) {
        throw new Error(`migration ${m.numero} : ${panne ? panne.message : "envoyée"}, puis la base ne répond plus (${err.message}). Relancez plus tard : son registre dira si elle est passée`);
      }
      if (!ligne) {
        const [{ n = 0 } = {}] = await lireSql(SQL.enCours(jeton));
        if (n > 0) throw new Error(`migration ${m.numero} : ${panne ? panne.message : "sans réponse"}. Elle tourne ENCORE dans la base. Attendez sa fin avant de relancer : le registre dira si elle est passée`);
        throw new Error(`migration ${m.numero} : ${panne ? panne.message : "la CLI n'a pas signalé d'erreur"}. Elle n'est pas passée, sa transaction est annulée. Corrigez puis relancez`);
      }
      if (ligne.empreinte !== empreinte(m.contenu)) throw new Error(`migration ${m.numero} : le registre porte une autre version de ce fichier`);
      const p = await presents(lireSql, objetsPropres(m, fichiers));
      jouees.push(m);
      figer();
      if (p.non.length) throw new Error(`migration ${m.numero} : passée, mais absents de la base : ${p.non.join(", ")}. Elle est au registre et gelée, à éclaircir`);
      dire(`migration ${m.numero} : passée${panne ? ` (malgré « ${panne.message.slice(0, 80)} »)` : ""}, ${p.oui.length ? `${p.oui.length} objet(s) présent(s)` : "aucun objet neuf à vérifier"}`);
    }

    const noms = fonctions.aDeployer.map((x) => x.fonction);
    if (noms.length) await exiger(`Déployer ${noms.length} fonction(s) sur la ${cible} : ${noms.join(", ")}.`, `fonctions ${noms.length}`);
    for (const f of noms) {
      await tenir();
      try {
        await outils.deployer(f);
      } catch (err) {
        throw new Error(`fonction ${f} : ${err.message}\nPas parties : ${noms.slice(noms.indexOf(f)).join(", ")}. La même commande reprend ici`);
      }
      noter(cheminJournal, [outils.maintenant(), f, commit, outils.qui]);
      dire(`fonction ${f} : déployée`);
    }

    dire("Vérification");
    const enLigne = await outils.fonctionsEnLigne();
    const manquantes = toutesLesFonctions.filter((f) => !enLigne.includes(f));
    if (manquantes.length) throw new Error(`fonctions absentes ou inactives sur la ${cible} : ${manquantes.join(", ")}`);
    const reste = planFonctions({ fonctions: toutesLesFonctions, journal: lireJournal(cheminJournal), comparer });
    if (reste.aDeployer.length) throw new Error(`fonctions encore en retard : ${reste.aDeployer.map((x) => x.fonction).join(", ")}`);
    return { migrations: [...migrations.dejaJouees, ...migrations.attente].map((m) => m.numero), gelees: production ? jouees.map((m) => m.numero) : [], fonctions: noms };
  });
}

// Un retour joué à la main : la base confirme que les objets ont disparu, le registre le dit, et la migration redevient « en attente ».
export async function noterAnnulation({ m, fichiers, cible, commit }, outils) {
  const p = await presents(outils.lireSql, objetsPropres(m, fichiers));
  if (p.oui.length) throw new Error(`migration ${m.numero} : encore dans la base (${p.oui.join(", ")}). Jouez d'abord ${m.nom.replace(/^migration/, "retour")}`);
  const doute = p.non.length ? "" : " Elle ne crée aucun objet neuf : la base ne peut pas le confirmer.";
  if ((await outils.confirmer(`Le retour de la ${m.numero} a été joué sur la ${cible}.${doute}`, `annulee ${m.numero}`)) !== true) throw new Error(arretDemande);
  const jeton = outils.jeton();
  const accord = await outils.accorder({ commit, jeton, geste: `annuler ${m.numero}` });
  await sousVerrou({ commit, jeton, accord, outils }, () => outils.ecrireSql(`begin;\n${SQL.inscrire({ jeton, m, commit, qui: outils.qui, origine: "main", annulee: true })}\ncommit;`));
}
