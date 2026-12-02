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
// Créés par la migration 257, jamais par la commande. Hors de l'ordre des numéros : elle ne dépend d'aucune autre et passe la première.
export const REGISTRE = 257;
// La première migration jouée après schema.sql.
export const PREMIERE = 17;
export const SANS_REGISTRE = `la migration ${REGISTRE} (registre et verrou des mises en ligne) n'est pas jouée sur cette base`;
export const SQL = {
  pret: "select to_regclass('mise_en_ligne.registre') is not null and to_regclass('mise_en_ligne.verrou') is not null and to_regclass('mise_en_ligne.passages') is not null as pret;",
  registre: "select numero, nom, empreinte, commit, qui, origine, jeton::text as jeton, annulee_le is not null as annulee from mise_en_ligne.registre order by numero;",
  verrou: "select jeton::text as jeton, qui, commit, depuis::text as depuis from mise_en_ligne.verrou;",
  prendre: ({ jeton, qui, commit }) => `insert into mise_en_ligne.verrou (jeton, qui, commit) values (${uuid(jeton)}, ${texteSql(qui)}, ${texteSql(commit)}) on conflict (seul) do nothing;`,
  rendre: (jeton) => `delete from mise_en_ligne.verrou where jeton = ${uuid(jeton)};`,
  // Les migrations gelées par master et jouées avant cette commande : après le premier passage, le registre est complet et fait foi.
  semer: ({ migrations, commit, qui, jeton, origine = "gel" }) => `insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui, origine, jeton) values ${migrations.map((m) => `(${Number(m.numero)}, ${texteSql(m.nom)}, ${texteSql(empreinte(m.contenu))}, ${texteSql(commit)}, ${texteSql(qui)}, ${texteSql(origine)}, ${jeton ? uuid(jeton) : "null"})`).join(", ")} on conflict (numero) do nothing;`,
  ouvrir: ({ jeton, commit, qui, geste = "", accord }) => `insert into mise_en_ligne.passages (jeton, commit, qui, geste, accord, signature) values (${uuid(jeton)}, ${texteSql(commit)}, ${texteSql(qui)}, ${texteSql(geste)}, ${accord ? texteSql(accord.message) : "null"}, ${accord ? texteSql(accord.signature) : "null"});`,
  garder: (jeton, sauvegarde) => `update mise_en_ligne.passages set sauvegarde = ${texteSql(sauvegarde)} where jeton = ${uuid(jeton)};`,
  finir: (jeton) => `update mise_en_ligne.passages set fini_le = now() where jeton = ${uuid(jeton)};`,
  // La sauvegarde du premier lancement encore inachevé de ce commit : celle d'avant toute migration. Elle est rappelée, jamais réécrite.
  reprise: (commit) => `select p.sauvegarde from mise_en_ligne.passages p where p.commit = ${texteSql(commit)} and p.sauvegarde is not null and p.fini_le is null and not exists (select 1 from mise_en_ligne.passages q where q.fini_le > p.commence_le) order by p.commence_le limit 1;`,
  passages: "select jeton::text as jeton, commit, qui, geste, accord, signature, commence_le::text as le from mise_en_ligne.passages order by commence_le;",
  // Postgres ne garde que le début d'une requête (1 024 octets) : le jeton est sur sa première ligne. `caches` : requêtes que ce compte n'a pas le droit
  // de lire (sans pg_monitor, leur type est caché aussi) ; l'absence n'est alors pas une preuve.
  enCours: (jeton) => `select count(*) filter (where state <> 'idle' and query like '-- mise-en-ligne ' || ${uuid(jeton)} || '%')::int as n, count(*) filter (where query = '<insufficient privilege>')::int as caches from pg_stat_activity where pid <> pg_backend_pid();`,
  // Placé juste après « begin; » : refuse sans le verrou ou si la migration est déjà au registre. Une annulée peut repasser.
  inscrire: ({ jeton, m, commit, qui, origine = "commande", annulee = false }) => `do $mise_en_ligne$
declare n integer;
begin
  if not exists (select 1 from mise_en_ligne.verrou where jeton = ${uuid(jeton)}) then raise exception 'mise en ligne : le verrou n''est plus à cette session'; end if;
  insert into mise_en_ligne.registre (numero, nom, empreinte, commit, qui, origine, jeton, annulee_le)
    values (${Number(m.numero)}, ${texteSql(m.nom)}, ${texteSql(empreinte(m.contenu))}, ${texteSql(commit)}, ${texteSql(qui)}, ${texteSql(origine)}, ${uuid(jeton)}, ${annulee ? "now()" : "null"})
    on conflict (numero) do update set nom = excluded.nom, empreinte = excluded.empreinte, commit = excluded.commit, qui = excluded.qui, origine = excluded.origine, jeton = excluded.jeton, le = now(), annulee_le = excluded.annulee_le
    where ${annulee ? "registre.annulee_le is null" : "registre.annulee_le is not null"};
  get diagnostics n = row_count;
  if n = 0 then raise exception 'mise en ligne : migration ${Number(m.numero)} déjà ${annulee ? "annulée" : "jouée"} d''après le registre'; end if;
end $mise_en_ligne$;`,
};
// La migration telle qu'elle part : son fichier, avec l'inscription au registre en tête de sa propre transaction.
export function avecInscription(m, infos) {
  const tete = `-- mise-en-ligne ${infos.jeton}\n`;
  // Montage d'une préproduction : deux anciennes migrations gelées (53, 132) ne tiennent pas en une transaction. Leurs bornes sont remplacées.
  if (infos.envelopper) return `${tete}begin;\n${SQL.inscrire({ ...infos, m })}\n${m.contenu.replace(/^[ \t]*(?:begin|commit)[ \t]*;[ \t]*$/gim, "")}\ncommit;\n`;
  const i = debutTransaction(m.contenu);
  if (i < 0) throw new Error(`${m.nom} : « begin; » introuvable`);
  return `${tete}${m.contenu.slice(0, i)}\n${SQL.inscrire({ ...infos, m })}\n${m.contenu.slice(i)}`;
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
// Ce qui est passé en production sans l'empreinte du propriétaire : les passages dont le texte signé n'est pas exactement le leur (projet, commit,
// jeton, geste), et les lignes du registre écrites hors d'un passage signé.
export function sansAccord(cles, { cible, projet, passages, registre }) {
  const signes = new Set(passages.filter((p) => p.accord && p.signature && p.accord === messageAccord({ cible, projet, commit: p.commit, jeton: p.jeton, geste: p.geste }) && accordValable(cles, { message: p.accord, signature: p.signature })).map((p) => p.jeton));
  return [...passages.filter((p) => !signes.has(p.jeton)).map((p) => `passage ${p.commit.slice(0, 8)} par ${p.qui}, ${p.le}`), ...registre.filter((r) => !r.jeton || !passages.some((p) => p.jeton === r.jeton)).map((r) => `migration ${r.numero} inscrite sans passage, par ${r.qui}`)];
}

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

// « 230,231@1234abcd,240@5678abcd » → Map(numéro → commit). Chaque groupe dit le commit dont le fichier a vraiment été joué.
export function lireDejaJouees(texte) {
  const m = new Map();
  let attente = [];
  for (const x of String(texte || "").split(",").map((y) => y.trim()).filter(Boolean)) {
    const [n, commit] = x.split("@");
    attente.push(...lireNumeros(n));
    if (commit === undefined) continue;
    if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error(`--deja-jouee ${x} : commit illisible`);
    for (const k of attente) m.set(k, commit);
    attente = [];
  }
  if (attente.length) throw new Error(`--deja-jouee ${ecrireNumeros(attente)} : dites le commit dont le fichier a été joué, par exemple ${ecrireNumeros(attente)}@1234abcd`);
  return m;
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
export function planMigrations({ fichiers, gel, gelMaster = gel, registre = null, production = true, trous = new Set(), enRetard = new Set(), dejaJouees = new Map(), rejouer = new Set(), retiresDepuis = new Set(), monter = false }) {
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
  // Une seule source une fois la base lue : son registre. Le gel ne sert alors qu'à être contrôlé contre lui (R444-32). Il ne dit « joué » que sans
  // lecture (à blanc), au premier passage (chaque ligne est alors cherchée dans la base) et pour une ligne ajoutée par ce commit (même contrôle).
  const jouees = new Set(production ? gel.numeros : []);
  const enBase = new Set();
  const annulees = new Set();
  for (const r of registre || []) {
    const m = migrations.get(Number(r.numero));
    if (!m) erreurs.push(`${r.nom} : au registre de la base, mais absente de ce commit`);
    else if (empreinte(m.contenu) !== r.empreinte) erreurs.push(`${m.nom} : jouée puis modifiée. Une correction est une nouvelle migration`);
    // R444-18 : une annulée n'est plus jouée d'office, sa correction est en général une nouvelle migration. La rejouer se dit : --rejouer.
    if (r.annulee) annulees.add(Number(r.numero)), rejouer.has(Number(r.numero)) ? jouees.delete(Number(r.numero)) : jouees.add(Number(r.numero));
    else jouees.add(Number(r.numero)), enBase.add(Number(r.numero));
  }
  // R444-22 : le gel du dépôt ne prouve rien. Au premier passage la base est lue pour chaque migration gelée (derouler) ; ensuite, une gelée absente du
  // registre arrête tout, jusqu'à ce que la personne dise si elle a été passée à la main ou jamais jouée.
  const amorcer = production && registre !== null && !registre.some((r) => Number(r.numero) !== REGISTRE);
  const inconnues = production && registre && !amorcer ? gelMaster.numeros.filter((n) => migrations.has(n) && !registre.some((r) => Number(r.numero) === n)) : [];
  for (const n of inconnues) {
    jouees.delete(n);
    if (n !== REGISTRE && !dejaJouees.has(n) && !rejouer.has(n)) erreurs.push(`migration ${n} : gelée par master, absente du registre de la base. Passée à la main : --deja-jouee ${n}@commit. Jamais jouée : --rejouer ${n}`);
  }
  // La base a répondu à la lecture du registre, donc la 257 y est. Ni au registre ni au gel, elle se déclare toute seule.
  if (registre && migrations.has(REGISTRE) && !jouees.has(REGISTRE)) dejaJouees = new Map([...dejaJouees, [REGISTRE, migrations.get(REGISTRE).contenu]]);
  for (const n of rejouer) {
    if (amorcer && gelMaster.numeros.includes(n)) jouees.delete(n);
    else if (!annulees.has(n) && !inconnues.includes(n)) erreurs.push(`--rejouer ${n} : ni annulée au registre, ni gelée sans avoir été jouée`);
  }
  const derniere = Math.max(0, ...[...jouees].filter((n) => n !== REGISTRE));
  const restantes = [...migrations.values()].filter((m) => !jouees.has(m.numero) && m.numero >= PREMIERE).sort((a, b) => a.numero - b.numero);
  const declarees = restantes.filter((m) => dejaJouees.has(m.numero));
  for (const [n, joue] of dejaJouees) {
    const m = declarees.find((x) => x.numero === n);
    if (!m) erreurs.push(`--deja-jouee ${n} : pas une migration en attente`);
    // R444-27 : les objets portent le même nom dans deux versions d'un fichier. C'est le fichier vraiment joué qui compte.
    else if (joue !== m.contenu) erreurs.push(joue == null ? `--deja-jouee ${n} : ${m.nom} n'existe pas dans le commit donné` : `--deja-jouee ${n} : ${m.nom} a changé depuis la version jouée. Remettez le fichier joué, la différence est une nouvelle migration`);
  }
  const attente = restantes.filter((m) => !dejaJouees.has(m.numero));
  const plancher = Math.max(derniere, ...declarees.map((m) => m.numero).filter((n) => n !== REGISTRE));
  for (const m of attente) {
    if (m.numero === REGISTRE) continue;
    if (m.numero < plancher && !enRetard.has(m.numero) && !rejouer.has(m.numero)) erreurs.push(`migration ${m.numero} : en attente alors que la ${plancher} est déjà jouée. Vérifiez qu'elle ne défait rien, puis --en-retard ${m.numero}`);
    // Les règles de forme valent pour une migration nouvelle. Une gelée par master est déjà passée en production telle quelle.
    if (gelMaster.numeros.includes(m.numero)) continue;
    if (!fichiers[m.nom.replace(/^migration/, "retour")]) erreurs.push(`${m.nom} : pas de fichier de retour`);
    const nu = sansCorps(m.contenu);
    if ((nu.match(/^\s*begin\s*;/gim) || []).length !== 1 || (nu.match(/^\s*commit\s*;/gim) || []).length !== 1 || debutTransaction(m.contenu) < 0 || !/\bcommit\s*;\s*$/i.test(nu)) erreurs.push(`${m.nom} : pas une seule transaction « begin; … commit; ». Un échec la laisserait à moitié jouée`);
  }
  // Un numéro manquant est le plus souvent réservé par une autre session : le sauter doit être un choix dit.
  const haut = Math.max(plancher, ...attente.map((m) => m.numero).filter((n) => n !== REGISTRE));
  if (derniere && !monter) {
    const manquants = [];
    for (let n = derniere + 1; n < haut; n++) if (!migrations.has(n) && !trous.has(n)) manquants.push(n);
    if (manquants.length) erreurs.push(`numéros absents de ce commit : ${ecrireNumeros(manquants)}. S'ils sont réservés à une PR qui viendra plus tard : --trous ${ecrireNumeros(manquants)}`);
  }
  const hors = (m) => !annulees.has(m.numero);
  const liste = (f) => [...migrations.values()].filter(f).sort((a, b) => a.numero - b.numero);
  return {
    erreurs, attente, amorcer, dejaJouees: declarees, jouees, rejouees: rejouer, retiresDepuis, geleesMaster: new Set(gelMaster.numeros), annulees: [...annulees].filter((n) => !rejouer.has(n)).sort((a, b) => a - b),
    // Premier passage : gelées par master, à confirmer par la base avant d'entrer au registre.
    aSemer: amorcer ? liste((m) => jouees.has(m.numero) && gelMaster.numeros.includes(m.numero)) : [],
    // Au registre de la base, pas encore gelées dans ce commit.
    aGeler: production ? liste((m) => enBase.has(m.numero) && !gel.numeros.includes(m.numero)) : [],
    // Gelées par ce commit sans que master le sache ni que la base l'ait noté : la base doit le confirmer.
    gelAConfirmer: production ? liste((m) => hors(m) && jouees.has(m.numero) && gel.numeros.includes(m.numero) && !gelMaster.numeros.includes(m.numero) && !enBase.has(m.numero)) : [],
  };
}

// Le SQL sans commentaires ni corps de fonction ($$ … $$) : ce qui s'exécute au premier niveau.
export const sansCorps = (sql) => String(sql).replace(/--[^\n]*/g, "").replace(/(\$\w*\$)[\s\S]*?\1/g, "''").trim();

// Les objets qu'une migration crée et laisse en place : leur présence dit si elle est passée.
export function objetsCrees(sql) {
  const nu = sansCorps(sql);
  const o = new Map();
  // Un nom écrit avec son schéma reste dans le sien (R444-19) ; sans schéma, ou dans public, il est de public.
  const Q = '(?:"?(\\w+)"?\\s*\\.\\s*)?"?(\\w+)"?';
  const r = (x) => new RegExp(x.replaceAll("Q", Q), "gim");
  const nom = (schema, n) => `${(schema || "public").toLowerCase()}.${n.toLowerCase()}`;
  const voir = (motif, cle) => { for (const m of nu.matchAll(motif)) o.set(cle(m), m.index); };
  const relation = (m) => `relation:${nom(m[1], m[2])}`;
  voir(r("^\\s*create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?Q"), relation);
  voir(r("^\\s*create\\s+(?:or\\s+replace\\s+)?(?:materialized\\s+)?view\\s+(?:if\\s+not\\s+exists\\s+)?Q"), relation);
  voir(r("^\\s*create\\s+(?:unique\\s+)?index\\s+(?:if\\s+not\\s+exists\\s+)?Q\\s+on\\s+(?:only\\s+)?Q"), (m) => `relation:${nom(m[3], m[2])}`);
  voir(r("^\\s*create\\s+(?:or\\s+replace\\s+)?function\\s+Q\\s*\\("), (m) => `fonction:${nom(m[1], m[2])}`);
  voir(r('^\\s*create\\s+(?:or\\s+replace\\s+)?(?:constraint\\s+)?trigger\\s+"?(\\w+)"?\\s[^;]*?\\bon\\s+Q'), (m) => `declencheur:${nom(m[2], m[3])}.${m[1].toLowerCase()}`);
  voir(r('^\\s*create\\s+policy\\s+"?(\\w+)"?\\s+on\\s+Q'), (m) => `politique:${nom(m[2], m[3])}.${m[1].toLowerCase()}`);
  for (const a of nu.matchAll(r("^\\s*alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?Q([^;]*);"))) for (const c of a[3].matchAll(/\badd\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) o.set(`colonne:${nom(a[1], a[2])}.${c[1].toLowerCase()}`, a.index);
  // Retiré plus bas dans le même fichier (fonction d'appoint, colonne de passage) : pas une preuve.
  for (const d of nu.matchAll(r("^\\s*drop\\s+(table|view|index|function)\\s+(?:if\\s+exists\\s+)?Q"))) {
    const cle = `${d[1].toLowerCase() === "function" ? "fonction" : "relation"}:${nom(d[2], d[3])}`;
    if (o.has(cle) && o.get(cle) < d.index) o.delete(cle);
  }
  // Les objets temporaires (pg_temp) disparaissent avec la session.
  return new Set([...o.keys()].filter((k) => !/^\w+:pg_temp\./.test(k)));
}
// Les objets qu'une migration retire au premier niveau et ne recrée pas ensuite.
export function objetsRetires(sql) {
  const nu = sansCorps(sql);
  const Q = '(?:"?(\\w+)"?\\s*\\.\\s*)?"?(\\w+)"?';
  const r = (x) => new RegExp(x.replaceAll("Q", Q), "gim");
  const nom = (schema, n) => `${(schema || "public").toLowerCase()}.${n.toLowerCase()}`;
  const o = new Set();
  for (const d of nu.matchAll(r("^\\s*drop\\s+(table|view|materialized\\s+view|index|function)\\s+(?:if\\s+exists\\s+)?Q"))) o.add(`${d[1].toLowerCase() === "function" ? "fonction" : "relation"}:${nom(d[2], d[3])}`);
  for (const d of nu.matchAll(r('^\\s*drop\\s+(trigger|policy)\\s+(?:if\\s+exists\\s+)?"?(\\w+)"?\\s+on\\s+Q'))) o.add(`${d[1].toLowerCase() === "trigger" ? "declencheur" : "politique"}:${nom(d[3], d[4])}.${d[2].toLowerCase()}`);
  for (const a of nu.matchAll(r("^\\s*alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?Q([^;]*);"))) for (const c of a[3].matchAll(/\bdrop\s+column\s+(?:if\s+exists\s+)?"?(\w+)"?/gi)) o.add(`colonne:${nom(a[1], a[2])}.${c[1].toLowerCase()}`);
  for (const x of objetsCrees(sql)) o.delete(x);
  return o;
}
// Les preuves écrites à la main des migrations muettes (docs/gestion/preuves-migrations.json), dans `fichiers` sous leur nom.
export const PREUVES = "preuves-migrations.json";
const lirePreuves = (fichiers) => (fichiers[PREUVES] ? JSON.parse(fichiers[PREUVES]).preuves : {});
// Une preuve en SQL de lecture : le texte attendu est dans l'objet que la migration a changé.
export function sqlPreuve(p) {
  const dans = (texte) => `position(${texteSql(p.contient)} in ${texte}) > 0`;
  if (p.fonction) return `exists (select 1 from pg_proc x where x.pronamespace = 'public'::regnamespace and x.proname = ${texteSql(p.fonction)} and ${dans("x.prosrc")})`;
  if (p.commentaire) return `exists (select 1 from pg_proc x where x.pronamespace = 'public'::regnamespace and x.proname = ${texteSql(p.commentaire)} and ${dans("coalesce(obj_description(x.oid, 'pg_proc'), '')")})`;
  if (p.politique) return `exists (select 1 from pg_policies x where x.schemaname in ('public', 'storage') and x.tablename || '.' || x.policyname = ${texteSql(p.politique)} and ${dans("coalesce(x.qual, '') || coalesce(x.with_check, '')")})`;
  if (p.contrainte) return `exists (select 1 from pg_constraint x join pg_class c on c.oid = x.conrelid where c.relnamespace = 'public'::regnamespace and c.relname || '.' || x.conname = ${texteSql(p.contrainte)} and ${dans("pg_get_constraintdef(x.oid)")})`;
  if (p.panier) return `exists (select 1 from storage.buckets x where x.id = ${texteSql(p.panier)} and ${dans("to_jsonb(x)::text")})`;
  if (p.publication) return `exists (select 1 from pg_publication_tables x where x.schemaname = 'public' and x.tablename = ${texteSql(p.publication)})`;
  throw new Error(`preuve illisible : ${JSON.stringify(p)}`);
}

// Ce qui prouve une migration : ses objets, sinon sa preuve écrite (« preuve:21 »), sinon rien.
// `passees` : les migrations jouées ou déclarées. Ce que l'une d'elles, plus récente, a retiré n'est plus attendu (la 256 retire un déclencheur de la 244).
export function objetsAttendus(migration, fichiers, passees) {
  // Les migrations 2 à 16 sont fondues dans schema.sql, qui les a remaniées : c'est lui que la base doit porter.
  const ancienne = migration.numero < PREMIERE;
  const propres = () => (ancienne ? [...objetsCrees(fichiers["schema.sql"] || "")].sort() : objetsPropres(migration, fichiers));
  const retires = new Set();
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const m = FICHIER_SQL.exec(nom);
    if (m && m[1] === "migration" && Number(m[2]) > (ancienne ? PREMIERE - 1 : migration.numero) && passees.has(Number(m[2]))) for (const x of objetsRetires(contenu)) retires.add(x);
  }
  // Une table retirée emporte ses colonnes, ses déclencheurs et ses politiques.
  const tables = [...retires].filter((x) => x.startsWith("relation:")).map((x) => x.slice(9));
  const objets = propres().filter((x) => !retires.has(x) && !tables.some((t) => x.slice(x.indexOf(":") + 1).startsWith(`${t}.`)));
  return !objets.length && lirePreuves(fichiers)[migration.numero] ? [`preuve:${migration.numero}`] : objets;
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
const requeteNoms = (objets) =>
  `select objet, case genre
    when 'relation' then to_regclass(quote_ident(sch) || '.' || quote_ident(tab)) is not null
    when 'fonction' then exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = sch and p.proname = tab)
    when 'declencheur' then exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = sch and c.relname = tab and t.tgname = fin)
    when 'politique' then exists (select 1 from pg_policies p where p.schemaname = sch and p.tablename = tab and p.policyname = fin)
    else exists (select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = sch and c.relname = tab and a.attname = fin and not a.attisdropped)
  end as present from (select objet, split_part(objet, ':', 1) as genre, split_part(split_part(objet, ':', 2), '.', 1) as sch, split_part(split_part(objet, ':', 2), '.', 2) as tab, split_part(split_part(objet, ':', 2), '.', 3) as fin
    from unnest(array[${objets.map((x) => `'${x}'`).join(", ")}]::text[]) as objet) x`;
export function requeteObjets(objets, fichiers = {}) {
  const preuves = lirePreuves(fichiers);
  const noms = objets.filter((x) => !x.startsWith("preuve:"));
  return `${[...(noms.length ? [requeteNoms(noms)] : []), ...objets.filter((x) => x.startsWith("preuve:")).map((x) => `select ${texteSql(x)} as objet, ${sqlPreuve(preuves[x.slice(7)])} as present`)].join("\nunion all\n")};`;
}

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

// Le gel refait depuis le registre de la base. `gelMaster` peut manquer : c'est souvent lui qui est en conflit (R444-29). Une annulée reste gelée, son
// fichier a été joué. Les retours n'ont pas d'empreinte en base : celle de master si elle est lisible, sinon celle du commit.
export function gelDepuisRegistre({ gelMaster = null, registre, fichiers, commit, date }) {
  if (!registre.some((r) => Number(r.numero) !== REGISTRE)) throw new Error("le registre de la base est vide : il n'a jamais reçu de mise en ligne, rien à recopier");
  const empreintes = {};
  for (const r of registre) {
    if (!(r.nom in fichiers)) throw new Error(`${r.nom} : au registre de la base, absente de ce commit`);
    if (empreinte(fichiers[r.nom]) !== r.empreinte) throw new Error(`${r.nom} : jouée puis modifiée. Une correction est une nouvelle migration`);
    empreintes[r.nom] = r.empreinte;
    const retour = r.nom.replace(/^migration/, "retour");
    if (retour in fichiers) empreintes[retour] = empreinte(fichiers[retour]);
  }
  const numeros = registre.map((r) => Number(r.numero)).sort((a, b) => a - b);
  for (const [nom, e] of Object.entries((gelMaster && gelMaster.empreintes) || {})) {
    if (!(nom in empreintes)) throw new Error(`${nom} : gelée par master, absente du registre de la base`);
    if (empreintes[nom] !== e) throw new Error(`${nom} : gelée par master, modifiée dans ce commit`);
  }
  const [a, mois, j] = date.slice(0, 10).split("-");
  const lire = `${gelMaster ? gelMaster.lire : "Migrations appliquées en production, gelées avec leurs retours."} Refait le ${j}.${mois}.${a} (${date.slice(11, 16)} UTC) depuis le registre de la base, commit ${commit.slice(0, 8)}.`;
  return { gel: { ...(gelMaster || {}), lire, numeros, empreintes }, ajoutees: numeros.filter((n) => !gelMaster || !gelMaster.numeros.includes(n)) };
}

// ---- Déroulé --------------------------------------------------------------------------------------------------------------------------
// `fairePlan(registre)` : { migrations, fonctions, fichiers } recalculés, avec ce que dit la base. `outils` :
// { confirmer(question, attendu), accorder({ commit, jeton, geste }), orphelin, encoreValide(), sauvegarder(), verifierSauvegarde(nom), lireSql(sql), ecrireSql(sql), deployer(fonction), fonctionsEnLigne(), jeton(), maintenant(), qui, dire }.
// Chaque étape irréversible demande sa phrase ; la première erreur arrête tout, rend le verrou et laisse la base dire où reprendre.
const IDENTIQUE = (p) => JSON.stringify([p.migrations.attente.map((m) => m.nom), p.migrations.dejaJouees.map((m) => m.nom), p.fonctions.aDeployer.map((x) => x.fonction)]);
const arretDemande = "arrêté à votre demande : rien de plus n'est parti. La même commande reprend ici";

const dejaEnCours = (v) => `une mise en ligne est déjà en cours : ${v.qui}, commit ${v.commit.slice(0, 8)}, depuis ${v.depuis}. Si elle est abandonnée : --liberer-verrou`;

// Le registre de la base. Sans la migration 257, la commande ne part pas.
export async function lireRegistre(lireSql) {
  const pret = await lireSql(SQL.pret);
  if (!pret.length || typeof pret[0].pret !== "boolean") throw new Error("la base n'a pas répondu à la lecture du registre");
  if (!pret[0].pret) throw Object.assign(new Error(SANS_REGISTRE), { sansRegistre: true });
  return lireSql(SQL.registre);
}
async function presents(lireSql, objets, fichiers) {
  if (!objets.length) return { oui: [], non: [] };
  const m = new Map((await lireSql(requeteObjets(objets, fichiers))).map((l) => [l.objet, l.present === true]));
  for (const o of objets) if (!m.has(o)) throw new Error(`lecture du catalogue incomplète : ${o}`);
  return { oui: objets.filter((o) => m.get(o)), non: objets.filter((o) => !m.get(o)) };
}

// Prend le verrou de la base, fait `travail()`, le rend quoi qu'il arrive. Un verrou laissé par un arrêt brutal de CE Mac (`orphelin` : le jeton que
// son processus mort tenait) se reprend seul, si la base n'exécute plus rien pour lui.
export async function sousVerrou({ commit, jeton, geste = "", accord = null, outils }, travail) {
  const prendre = async () => {
    await outils.ecrireSql(SQL.prendre({ jeton, qui: outils.qui, commit }));
    return (await outils.lireSql(SQL.verrou))[0];
  };
  let v = await prendre();
  if (v && v.jeton !== jeton && v.jeton === outils.orphelin) {
    const [{ n = 0, caches = 0 } = {}] = await outils.lireSql(SQL.enCours(v.jeton));
    if (n > 0) throw new Error("la mise en ligne interrompue sur ce Mac exécute encore une migration dans la base. Attendez sa fin");
    if (caches > 0) throw new Error("une mise en ligne s'est arrêtée brutalement sur ce Mac, et je n'ai pas le droit de voir si la base exécute encore sa migration (pg_monitor). Vérifiez dans Supabase, puis --liberer-verrou");
    await outils.ecrireSql(SQL.rendre(v.jeton));
    outils.dire("Verrou repris : il venait d'un arrêt brutal sur ce Mac");
    v = await prendre();
  }
  if (!v || v.jeton !== jeton) throw new Error(v ? dejaEnCours(v) : "verrou non posé, sans raison connue");
  if (outils.verrouPris) outils.verrouPris(jeton);
  let garde = false;
  try {
    await outils.ecrireSql(SQL.ouvrir({ jeton, commit, qui: outils.qui, geste, accord }));
    const r = await travail();
    await outils.ecrireSql(SQL.finir(jeton));
    return r;
  } catch (err) {
    // Une migration tourne encore : le verrou reste, personne d'autre ne part par-dessus.
    if (err.garderVerrou) garde = true;
    throw err;
  } finally {
    if (garde) outils.dire("Le verrou reste posé : cette migration tourne encore, ou peut-être. Relancer sur ce poste le reprendra quand elle sera finie");
    else try {
      await outils.ecrireSql(SQL.rendre(jeton));
    } catch (err) {
      garde = true;
      outils.dire(`Verrou non rendu (${err.message}) : il se reprendra au prochain lancement sur ce Mac, sinon --liberer-verrou`);
    }
    if (outils.verrouRendu) outils.verrouRendu(!garde);
  }
}

export async function derouler({ cible, commit, fairePlan, cheminJournal, ecrireGel, toutesLesFonctions, comparer, monter = false, amorcer = false }, outils) {
  const { dire, lireSql } = outils;
  const production = cible === "production";
  const exiger = async (question, attendu) => {
    if ((await outils.confirmer(question, attendu)) !== true) throw new Error(arretDemande);
    // La confirmation a pu attendre une heure : master a pu avancer.
    await outils.encoreValide();
  };
  const { migrations, fonctions, fichiers } = fairePlan(await lireRegistre(lireSql));
  // Une mise en ligne déjà en cours se dit avant la première phrase à taper, pas après la dernière (R444-39). Le verrou se prend plus bas.
  const [occupe] = await lireSql(SQL.verrou);
  if (occupe && occupe.jeton !== outils.orphelin) throw new Error(dejaEnCours(occupe));
  if (migrations.erreurs.length) throw new Error(migrations.erreurs.join("\n"));

  // Registre vide en production : refus tant que la personne n'a pas dit exprès que c'est une première fois ou une base restaurée (R444-33).
  if (migrations.amorcer && !amorcer) throw new Error(REGISTRE_VIDE);

  // La base confirme ce que le plan suppose, avant toute écriture.
  dire("Lecture du catalogue (lecture seule)");
  const passees = new Set([...migrations.jouees, ...migrations.dejaJouees.map((m) => m.numero)]);
  const affirmees = new Set();
  if (migrations.aSemer.length) for (const n of await confirmerGel({ migrations, fichiers, passees, lireSql, exiger, dire })) affirmees.add(n);
  for (const [liste, quoi] of [[migrations.gelAConfirmer, "gelée par ce commit"], [migrations.dejaJouees, "déclarée jouée"]]) {
    for (const m of liste) {
      const p = await presents(lireSql, objetsAttendus(m, fichiers, passees), fichiers);
      if (p.non.length) throw new Error(`migration ${m.numero} ${quoi}, mais absents de la base : ${p.non.join(", ")}`);
      if (!p.oui.length) await affirmer(m, fichiers, exiger), affirmees.add(m.numero);
    }
  }
  // Préproduction en montage : elle est vide, vérifiée telle, et ses migrations passent toutes par ici.
  // Registre vide : tout ce qui est déjà passé est dit d'un coup, pas une migration à la fois (R444-33).
  if (migrations.aSemer.length) {
    const la = [...(await etatEnBase(migrations, fichiers, lireSql))].filter(([, e]) => e === "dans la base").map(([n]) => n);
    if (la.length > 1) throw new Error(`${REGISTRE_VIDE}\nDéjà dans la base d'après leurs objets : --deja-jouee ${ecrireNumeros(la)}@commit`);
  }
  for (const m of monter ? [] : migrations.attente) {
    const p = await presents(lireSql, objetsAttendus(m, fichiers, passees), fichiers);
    if (p.oui.length && !p.non.length) throw new Error(`migration ${m.numero} : tous ses objets sont déjà dans la base. Si elle a été jouée à la main : --deja-jouee ${m.numero}`);
    if (p.oui.length) throw new Error(`migration ${m.numero} : en partie dans la base (présents : ${p.oui.join(", ")} ; absents : ${p.non.join(", ")}). À éclaircir avant de la jouer`);
    if (!p.non.length && !migrations.rejouees.has(m.numero)) await exiger(`La ${m.numero} ne crée aucun objet neuf : la base ne peut pas dire si elle a déjà été jouée à la main. Êtes-vous sûr qu'elle ne l'a jamais été ?`, `jamais jouee ${m.nom}`);
  }

  await exiger(`Mise en ligne de ${commit.slice(0, 8)} vers la ${cible}.`, `${cible} ${commit.slice(0, 8)}`);
  const jeton = outils.jeton();
  const geste = `migrations ${migrations.attente.map((m) => m.numero).join(",") || "aucune"}, déclarées ${migrations.dejaJouees.map((m) => m.numero).join(",") || "aucune"}, fonctions ${fonctions.aDeployer.map((x) => x.fonction).join(",") || "aucune"}${affirmees.size ? `, affirmées sans preuve ${ecrireNumeros(affirmees)}` : ""}`;
  const accord = await outils.accorder({ commit, jeton, geste });
  return sousVerrou({ commit, jeton, geste, accord, outils }, async () => {
    // Une autre session a pu passer pendant la lecture ou la confirmation.
    if (IDENTIQUE(fairePlan(await lireRegistre(lireSql))) !== IDENTIQUE({ migrations, fonctions })) throw new Error("le plan a changé depuis son affichage (une autre mise en ligne est passée). Relancez pour voir le nouveau");
    if (production && (migrations.attente.length || fonctions.aDeployer.length)) {
      // Toujours une sauvegarde neuve, en plus de celle du premier lancement (R444-26) : l'une a les données d'avant toute migration, l'autre celles d'aujourd'hui.
      const [premiere] = await lireSql(SQL.reprise(commit));
      if (premiere) dire(`Reprise : la sauvegarde du premier lancement est gardée (${premiere.sauvegarde}${(await outils.verifierSauvegarde(premiere.sauvegarde)) ? ", relue intacte" : ", PAS lisible sur ce Mac"})`);
      dire("Sauvegarde neuve");
      const nom = await outils.sauvegarder();
      dire(`  ${nom}`);
      await outils.ecrireSql(SQL.garder(jeton, nom));
    }
    const tenir = async () => {
      const [v] = await lireSql(SQL.verrou);
      if (!v || v.jeton !== jeton) throw new Error(`le verrou n'est plus à cette session${v ? ` (pris par ${v.qui})` : ""} : rien de plus ne part`);
    };
    const jouees = [...migrations.aGeler];
    const figer = () => production && jouees.length && ecrireGel(jouees);
    for (const [origine, liste] of [["gel", migrations.aSemer.filter((m) => !affirmees.has(m.numero))], ["affirmee", migrations.aSemer.filter((m) => affirmees.has(m.numero))]]) {
      if (liste.length) await outils.ecrireSql(SQL.semer({ migrations: liste, commit, qui: outils.qui, jeton, origine }));
    }
    for (const m of [...migrations.gelAConfirmer, ...migrations.dejaJouees]) {
      await outils.ecrireSql(`begin;\n${SQL.inscrire({ jeton, m, commit, qui: outils.qui, origine: affirmees.has(m.numero) ? "affirmee" : "main" })}\ncommit;`);
      jouees.push(m);
    }
    figer();
    for (const m of migrations.attente) {
      // Les anciennes d'un montage partent en bloc, sous la phrase de départ ; une migration que master n'a pas gelée garde la sienne.
      const enBloc = monter && migrations.geleesMaster.has(m.numero);
      if (!enBloc) await exiger(`Jouer ${m.nom} sur la ${cible} ? Retour prévu : ${m.nom.replace(/^migration/, "retour")}.`, `migration ${m.numero}`);
      await tenir();
      let panne = null;
      try {
        await outils.ecrireSql(avecInscription(m, { jeton, commit, qui: outils.qui, envelopper: migrations.geleesMaster.has(m.numero) }));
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
        const [{ n = 0, caches = 0 } = {}] = await lireSql(SQL.enCours(jeton));
        const quoi = `migration ${m.numero} : ${panne ? panne.message : "la CLI n'a pas signalé d'erreur"}.`;
        if (n > 0) throw Object.assign(new Error(`${quoi} Elle tourne ENCORE dans la base. Attendez sa fin avant de relancer : le registre dira si elle est passée`), { garderVerrou: true });
        // Une erreur rendue par Postgres clôt sa transaction. Sans elle et sans droit de regard, la migration tourne peut-être : le verrou reste.
        const garderVerrou = caches > 0 && !/\bERROR\b|SQLSTATE/.test(panne ? panne.message : "");
        throw Object.assign(new Error(`${quoi} Elle n'est pas au registre${caches > 0 ? ", et je ne peux pas voir si elle tourne encore (droit de lecture sur pg_stat_activity)" : " et ne tourne plus"}. Lisez l'erreur, corrigez, relancez : si elle finissait entre-temps, le registre refuserait un second passage`), { garderVerrou });
      }
      if (ligne.empreinte !== empreinte(m.contenu)) throw new Error(`migration ${m.numero} : le registre porte une autre version de ce fichier`);
      const p = await presents(lireSql, objetsAttendus(m, fichiers, passees), fichiers);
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

// Premier passage sur une base (R444-22) : chaque migration gelée par master est cherchée dans la base avant d'entrer au registre. Un objet absent arrête
// tout. Celles qui n'ont laissé aucun objet qu'elles seules créent sont montrées et confirmées d'une phrase.
const affirmer = (m, fichiers, exiger) => {
  const raison = fichiers[PREUVES] && (JSON.parse(fichiers[PREUVES]).sans_preuve || {})[m.numero];
  return exiger(`${m.nom}${raison ? ` : ${raison}` : ""}.\nLa base ne peut pas dire si elle est passée. Jamais jouée, elle ne le serait plus. L'avez-vous vérifié pour CETTE migration ?`, `passee ${m.nom}`);
};
async function confirmerGel({ migrations, fichiers, passees, lireSql, exiger, dire }) {
  const objets = new Map(migrations.aSemer.map((m) => [m, migrations.retiresDepuis.has(m.numero) ? [] : objetsAttendus(m, fichiers, passees)]));
  const { non } = await presents(lireSql, [...new Set([...objets.values()].flat())], fichiers);
  const manque = new Set(non);
  const fautes = [...objets].map(([m, o]) => [m, o.filter((x) => manque.has(x))]).filter(([, o]) => o.length);
  if (fautes.length) throw new Error(`gelée(s) par master, mais pas entièrement dans la base :\n${fautes.map(([m, o]) => `  ${m.numero} : absents ${o.slice(0, 6).join(", ")}${o.length > 6 ? "…" : ""}`).join("\n")}\nJamais jouée : --rejouer N. Si ces objets ont été retirés exprès depuis, à la main : --retires-depuis N, après vérification`);
  const muettes = [...objets].filter(([, o]) => !o.length).map(([m]) => m.numero);
  dire(`Premier passage : ${objets.size} migrations gelées par master, ${objets.size - muettes.length} retrouvées dans la base`);
  if (!muettes.length) return [];
  // Une par une, par son nom (R444-37) : le registre garde « affirmee », l'empreinte du fichier, la personne et l'instant.
  dire(`La base ne peut PAS prouver ${muettes.length} migration(s) gelée(s). Chacune se vérifie puis s'affirme séparément.`);
  for (const n of muettes) await affirmer(migrations.aSemer.find((m) => m.numero === n), fichiers, exiger);
  return muettes;
}

// Ce que la base dit des migrations en attente : « dans la base », « en partie », « absente », « sans preuve » (aucun objet neuf).
export async function etatEnBase(migrations, fichiers, lireSql) {
  const passees = new Set([...migrations.jouees, ...migrations.dejaJouees.map((m) => m.numero), ...migrations.attente.map((m) => m.numero)]);
  const objets = new Map(migrations.attente.map((m) => [m.numero, objetsAttendus(m, fichiers, passees)]));
  const manque = new Set((await presents(lireSql, [...new Set([...objets.values()].flat())], fichiers)).non);
  return new Map([...objets].map(([n, o]) => [n, !o.length ? "sans preuve" : o.every((x) => !manque.has(x)) ? "dans la base" : o.some((x) => !manque.has(x)) ? "en partie" : "absente"]));
}
export const REGISTRE_VIDE = `Le registre de cette base est vide : c'est sa première mise en ligne par cette commande, ou une base RESTAURÉE (les sauvegardes ne l'emportent pas).
Rien ne part sans --amorcer. Avec elle, chaque migration gelée est cherchée dans la base et chaque migration en attente déjà passée se déclare par --deja-jouee N@commit.`;

// Un retour joué à la main : la base confirme que les objets ont disparu, le registre le dit, et la migration redevient « en attente ».
export async function noterAnnulation({ m, fichiers, cible, commit }, outils) {
  const p = await presents(outils.lireSql, objetsAttendus(m, fichiers, new Set()), fichiers);
  if (p.oui.length) throw new Error(`migration ${m.numero} : encore dans la base (${p.oui.join(", ")}). Jouez d'abord ${m.nom.replace(/^migration/, "retour")}`);
  const doute = p.non.length ? "" : " Elle ne crée aucun objet neuf : la base ne peut pas le confirmer.";
  if ((await outils.confirmer(`Le retour de la ${m.numero} a été joué sur la ${cible}.${doute}`, `annulee ${m.numero}`)) !== true) throw new Error(arretDemande);
  const jeton = outils.jeton();
  const geste = `annuler ${m.numero}`;
  const accord = await outils.accorder({ commit, jeton, geste });
  await sousVerrou({ commit, jeton, geste, accord, outils }, () => outils.ecrireSql(`begin;\n${SQL.inscrire({ jeton, m, commit, qui: outils.qui, origine: "main", annulee: true })}\ncommit;`));
}
