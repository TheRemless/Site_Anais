// Prouve la migration 248 (effacer une personne, file des fichiers, registre rejoué après une restauration) et la carte des données personnelles
// (donnees-personnelles.json), sur Postgres en mémoire (PGlite), jamais sur une vraie base. Personnes et téléphones inventés (semis-organisations.mjs).
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-effacement.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-effacement.mjs
// Le balayage (balayer) lit chaque colonne de chaque table depuis JavaScript, sans la fonction de la base qu'il contrôle : une table nouvelle y passe toute seule.
import { PGlite as PGliteNu } from "@electric-sql/pglite";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import v8 from "node:v8";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const { filtres, lireStructure } = await import(pathToFileURL(W + "sauvegarde/organisation-lib.mjs"));
// horsEtatFinal : la garde d'ordre qui arrive avec le lot en préparation (une vérification sur une base où une migration est défaite se déclare).
const { autour, retoursApres, migrations, horsEtatFinal = () => {} } = await import(pathToFileURL(W + "verif-migrations.mjs"));
// V8 compte mal la mémoire d'une base fermée et tarde à la rendre : on le lui demande.
v8.setFlagsFromString("--expose_gc");
const ramasser = vm.runInNewContext("gc");
class PGlite extends PGliteNu { async close() { await super.close(); ramasser(); } }
// Un processus par bloc, l'un après l'autre : chacun remonte la base (quelques secondes) et rend toute sa mémoire en sortant. Dans un seul processus, la machine de la CI est
// morte deux fois sans un mot (R451-B42, 03.12.2026) : le chargeur commun retenait chaque base, même fermée. Un bloc tué, trop long ou trop gourmand est un échec dit clairement.
// Un seul bloc : BLOC=24 node verif-effacement.mjs
const BLOC = Number(process.env.BLOC) || 0, MEMOIRE_MAX = 4000, DUREE_MAX = 10 * 60e3, PLUS_RIEN = 99;
if (!BLOC) {
  let rouges = 0, k = 0;
  for (;;) {
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1]], { stdio: "inherit", timeout: DUREE_MAX, env: { ...process.env, BLOC: String(k + 1) } });
    if (r.status === PLUS_RIEN) break;
    // Un fichier cassé échoue à chaque numéro, sans jamais dire « plus rien » : on s'arrête.
    if (k >= 80 || (k === 2 && rouges === 2)) { rouges++; console.log("  ECHEC: arrêt, les blocs échouent dès le départ ou la liste ne finit pas"); break; }
    k++;
    if (r.status !== 0) { rouges++; console.log(`  ECHEC: bloc ${k} : ${r.error?.code === "ETIMEDOUT" ? `arrêté après ${DUREE_MAX / 60e3} minutes` : r.signal ? `processus tué (${r.signal}), sans doute par manque de mémoire` : `code ${r.status}`}`); }
  }
  if (k < 30) { rouges++; console.log(`  ECHEC: ${k} blocs joués, au moins 30 attendus`); }
  console.log(rouges ? `\n${rouges} BLOC(S) EN ÉCHEC sur ${k}` : `\n${k} blocs. TOUT EST BON`);
  process.exit(rouges ? 1 : 0);
}
let rang = 0, enAttente = null;
const ecrire = console.log.bind(console);
// Un titre ne s'écrit qu'avec le bloc qui le suit.
console.log = (...a) => { if (/^== /.test(a[0])) enAttente = a; else ecrire(...a); };
const bloc = async (f) => {
  if (++rang !== BLOC) return;
  if (enAttente) ecrire(...enAttente);
  await f();
  const haut = Math.round(process.resourceUsage().maxRSS / 1024);
  ok(haut <= MEMOIRE_MAX, `bloc ${BLOC} : mémoire au plus haut ${haut} Mo, ${MEMOIRE_MAX} permis`);
  process.exit(echecs ? 1 : 0);
};
const { preparer } = await import(pathToFileURL(W + "semis-organisations.mjs"));
const { q, i, lit, base, copier, P, A, traces, photo, balayer, dire, PREFIXE, uid, O, sub, semer, sous, tab, effacer, effacerVraiment, viderFichiers, CARTE, empreinte } = await preparer(PGlite, W);
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); return c; };

console.log("== Base de trois agences, une personne dans chaque table de la carte ==");
const { db: origine, avant248 } = await base();
const s0 = await semer(origine);
const { idDe } = s0;
const depart = await photo(origine);
const marquees = Object.keys(depart).filter((t) => depart[t].some((l) => traces(l).length));
if (BLOC === 1) console.log(`  ${marquees.length} tables portent la personne`);

const C = (n, o = "A") => idDe("clients", o, n), V = (n, o = "A") => idDe("whatsapp_conversations", o, n), D = (n, o = "A") => idDe("dossiers", o, n);

// ---------- 1. La carte contre le schéma réel ----------
console.log("== La carte des données personnelles couvre le schéma ==");
await bloc(async () => {
  const reelles = {};
  for (const c of await q(origine, `select c.relname t, a.attname n from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and format_type(a.atttypid, null) in ('text', 'json', 'jsonb', 'text[]', 'character varying', 'jsonb[]', 'bytea')`)) (reelles[c.t] ||= []).push(c.n);
  const manquent = [], disparues = [];
  for (const [t, cs] of Object.entries(reelles)) for (const c of cs) if (!CARTE.tables[t] || !(c in CARTE.tables[t].colonnes || CARTE.tables[t].neutres.includes(c))) if (!CARTE.tables[t] || !(Object.hasOwn(CARTE.tables[t].colonnes, c) || CARTE.tables[t].neutres.includes(c))) manquent.push(`${t}.${c}`);
  for (const [t, d] of Object.entries(CARTE.tables)) for (const c of [...Object.keys(d.colonnes), ...d.neutres]) if (!reelles[t]?.includes(c)) disparues.push(`${t}.${c}`);
  ok(!manquent.length, `chaque colonne texte ou JSON est classée dans donnees-personnelles.json${manquent.length ? ` : manquent ${manquent.join(", ")}` : ` (${Object.values(reelles).flat().length} colonnes, ${Object.keys(reelles).length} tables)`}`);
  ok(!disparues.length, `aucune colonne de la carte n'a disparu${disparues.length ? ` : ${disparues.join(", ")}` : ""}`);
  const sql = await q(origine, "select * from carte_effacement()");
  const ecarts = [];
  for (const [t, d] of Object.entries(CARTE.tables)) for (const [c, sort] of Object.entries(d.colonnes)) {
    const l = sql.find((x) => x.nom_table === t && x.colonnes.includes(c));
    if (/^(mots|ligne)$/.test(sort) && l?.sort !== sort) ecarts.push(`${t}.${c} : ${sort} dans la carte, ${l?.sort || "absente"} dans carte_effacement()`);
    if (/^garde:|^equipe$|^partenaire$|^reglage$/.test(sort) && l) ecarts.push(`${t}.${c} : gardée dans la carte, traitée par carte_effacement()`);
  }
  for (const l of sql) for (const c of l.colonnes) if (reelles[l.nom_table]?.includes(c) && !CARTE.tables[l.nom_table]?.colonnes[c]) ecarts.push(`${l.nom_table}.${c} : traitée en SQL, absente de la carte`);
  ok(!ecarts.length, `la carte et carte_effacement() disent la même chose${ecarts.length ? ` : ${ecarts.join(" ; ")}` : ""}`);
  const gardees = new Set((await q(origine, "select nom_table from carte_gardee()")).map((x) => x.nom_table));
  const muettes = Object.entries(CARTE.tables).filter(([t, d]) => Object.values(d.colonnes).some((x) => /^garde:/.test(x)) && !gardees.has(t)).map(([t]) => t);
  ok(!muettes.length, `tout ce qui est gardé a une raison dite à l'écran${muettes.length ? ` : ${muettes.join(", ")}` : ""}`);
  const seaux = (await q(origine, "select id from storage.buckets")).map((x) => x.id);
  ok(seaux.every((x) => CARTE.seaux[x]), `chaque seau du stockage est dans la carte (${seaux.join(", ")})`);
  // La personne a bien été semée dans chaque colonne à nettoyer : sans cela, le zéro de plus bas ne prouverait rien.
  const vides = [];
  for (const [t, d] of Object.entries(CARTE.tables)) if (Object.values(d.colonnes).some((x) => /^(mots|ligne|efface)/.test(x)) && !balayer({ [t]: depart[t].filter((l) => l.includes("aaaaaaaa")) })[t] && !["paiements", "agent_fichiers"].includes(t)) vides.push(t);
  ok(!vides.length, `la personne est présente dans chaque table à nettoyer${vides.length ? `, sauf ${vides.join(", ")}` : ""}`);
  const temoin = await copier(origine);
  await temoin.exec("create table public.passagers_vol (id int, entite_id uuid, nom_passager text)");
  ok(!CARTE.tables.passagers_vol && (await q(temoin, "select 1 from information_schema.columns where table_name = 'passagers_vol' and column_name = 'nom_passager'")).length === 1, "témoin : une table neuve avec un nom n'est pas dans la carte, le premier contrôle échouerait");
});

// ---------- 2. À qui est une ligne : la règle SQL et celle de l'export ----------
console.log("== La règle d'appartenance SQL est celle de l'export d'une organisation ==");
await bloc(async () => {
  const requete = (sql) => q(origine, sql);
  const { colonnes } = await lireStructure(requete);
  const { retenus } = filtres(colonnes, O.A.org);
  const ecarts = [];
  for (const t of Object.keys(colonnes).filter((x) => x.startsWith("public.")).map((x) => x.slice(7))) {
    const js = retenus[`public.${t}`];
    const f = (await q(origine, "select filtre_organisation($1) f", [t]))[0].f;
    if (!js !== !f) { ecarts.push(`${t} : ${js ? "exportée" : "plateforme"} en JS, l'inverse en SQL`); continue; }
    if (!f) continue;
    const a = (await q(origine, `select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h, count(*) n from public.${i(t)} x where ${js}`))[0];
    const b = (await q(origine, `select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h, count(*) n from public.${i(t)} x where ${f}`, [O.A.org]))[0];
    if (a.h !== b.h) ecarts.push(`${t} : ${a.n} ligne(s) en JS, ${b.n} en SQL`);
  }
  ok(!ecarts.length, `même découpe sur ${Object.keys(colonnes).length} tables${ecarts.length ? ` : ${ecarts.join(" ; ")}` : ""}`);
});

// ---------- 3. Effacer une personne sans pièce comptable ----------
console.log("== Une personne sans facture ni paiement : plus rien d'elle ==");
// Les lignes de l'agence A qui ne citent pas la personne et ne lui sont pas reliées, et tout ce qui est aux agences B et C.
const deZelie = new Set([idDe("reservations_nets", "A", 0), C(0), V(0), D(0), idDe("reservations", "A", 0), idDe("documents", "A", 0), idDe("agent_conversations", "A", 0), idDe("demandes_site", "A", 0), idDe("agent_cartes", "A", 0), idDe("whatsapp_messages", "A", 0), idDe("whatsapp_propositions", "A", 0), idDe("notifications", "A", 0), uid("A", 900)]);
const relieeA = (l) => traces(l).length || [...deZelie].some((x) => l.includes(x));
const autres = (p) => Object.fromEntries(Object.entries(p).map(([t, ls]) => [t, ls.filter((l) => l.includes(PREFIXE.B) || l.includes(PREFIXE.C) || (!relieeA(l) && !["effacements", "fichiers_a_effacer"].includes(t)))]));
const differences = (a, b) => Object.keys(a).filter((t) => JSON.stringify(a[t]) !== JSON.stringify((b[t] || []).filter((l) => new Set(a[t]).has(l))));
const s3 = await copier(origine);
await bloc(async () => {
  const avant = await photo(s3);
  const essai = await effacer(s3, { clients: [C(0)] });
  ok(essai.essai === true && /^[0-9a-f]{32}$/.test(essai.jeton || ""), `l'aperçu répond${essai.erreur || essai.refus ? ` : ${JSON.stringify(essai)}` : ` (${Object.keys(essai.efface).length} familles effacées, ${Object.keys(essai.remplace).length} où son nom est retiré, ${essai.fichiers} fichiers)`}`);
  ok(JSON.stringify(await photo(s3)) === JSON.stringify(avant), "l'aperçu n'a rien écrit, dans aucune table");
  const net = (b) => JSON.stringify(b.decisions?.laisses) === "{}" && b.mentions_n?.sur === 0;
  ok(net(essai), `le balayage de la base ne trouve plus rien${net(essai) ? "" : ` : ${JSON.stringify([essai.decisions, essai.mentions])}`}`);
  ok((await effacer(s3, { clients: [C(0)], essai: false })).refus === "perime" && (await effacer(s3, { clients: [C(0)], essai: false, jeton: "0".repeat(32) })).refus === "perime" && JSON.stringify(await photo(s3)) === JSON.stringify(avant), "sans le jeton de l'aperçu, rien ne s'efface");
  const fait = await effacer(s3, { clients: [C(0)], essai: false, jeton: essai.jeton });
  ok(fait.recu && JSON.stringify(fait.efface) === JSON.stringify(essai.efface) && JSON.stringify(fait.remplace) === JSON.stringify(essai.remplace), `l'effacement fait exactement ce que l'aperçu annonçait${fait.recu ? "" : ` : ${JSON.stringify(fait)}`}`);
  const apres = await photo(s3);
  const chezA = (p) => Object.fromEntries(Object.entries(p).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))]));
  const reste = balayer(chezA(apres), ["fichiers_a_effacer", "storage.objects"]);
  ok(!Object.keys(reste).length, `nom, téléphones (ancien compris), e-mails et identifiant WhatsApp : zéro dans ${Object.keys(apres).length} tables${Object.keys(reste).length ? ` ; RESTE ${dire(reste)}` : ""}`);
  const restantsIds = Object.entries(chezA(apres)).filter(([t, ls]) => !["effacements", "fichiers_a_effacer", "storage.objects", "journal"].includes(t) && ls.some((l) => [C(0), V(0), D(0)].some((x) => l.includes(x)))).map(([t]) => t);
  ok(!restantsIds.length, `plus aucune ligne ne désigne sa fiche, sa conversation ou son dossier${restantsIds.length ? ` : ${restantsIds.join(", ")}` : ""}`);
  const d = differences(autres(avant), apres);
  ok(!d.length, `Odette et les agences B et C : identiques ligne pour ligne${d.length ? `, sauf ${d.map((t) => `${t} (${autres(avant)[t].find((l) => !apres[t].includes(l))?.slice(0, 300)})`).join(" ; ")}` : ""}`);
  const temoin = balayer(chezA(avant));
  ok(Object.keys(temoin).length >= 38, `témoin : avant l'effacement, le même balayage la trouve dans ${Object.keys(temoin).length} tables`);
  // Le journal garde les événements.
  const j = await q(s3, "select table_name, action, libelle, details from journal where cible = $1 order by id", [C(0)]);
  ok(j.length >= 3 && j.some((x) => x.action === "update" && JSON.stringify(x.details) === JSON.stringify({ email: "modifié", notes: "modifié", telephone: "modifié" })), "le journal garde l'événement, sans l'ancien ni le nouveau téléphone");
  const jr = (await q(s3, "select libelle, details from journal where cible = $1 and action = 'update'", [idDe("reservations", "A", 0)]))[0];
  ok(jr && JSON.stringify(jr.details.montant_vente) === '{"apres":120,"avant":100}' && jr.details.lieu_pickup === "modifié", "le journal garde les montants et les dates, pas le lieu de prise en charge");

  console.log("== Les fichiers : illisibles tout de suite, effacés ensuite par l'écran ==");
  const file = await q(s3, "select seau, chemin from fichiers_a_effacer order by 1, 2");
  ok(file.length === 4 && file.filter((f) => f.seau === "pieces").length === 2, `file : la pièce jointe, le fichier oublié du dossier, la photo WhatsApp et le fichier d'envoi (${file.length})`);
  for (const [nom, qui] of [["l'administration", O.A.admin], ["un employé", O.A.employe], ["un visiteur", null]]) for (const op of ["storage.object.get_authenticated", "storage.object.sign", "storage.object.list", ""]) {
    const r = await sous(s3, qui, "select name from storage.objects where (bucket_id, name) in (select x->>'s', x->>'c' from jsonb_array_elements($1::jsonb) x)", [JSON.stringify(file.map((f) => ({ s: f.seau, c: f.chemin })))], { operation: op });
    if (!ok(r.ok && r.rows.length === 0, `${nom} ne lit aucun fichier de la file (${op || "sans opération annoncée"})`)) console.log(r);
  }
  // Même si une ligne redésignait le fichier, la politique restrictive tient.
  await s3.exec(`insert into pieces_jointes (entite_id, dossier_id, nom, chemin) select '${O.A.e1}', '${D(1)}', 'x', '${O.A.e1}/${D(1)}/x'`);
  await s3.exec(`alter table pieces_jointes disable trigger controler_chemin_piece; update pieces_jointes set chemin = '${file.find((f) => f.seau === "pieces").chemin}' where nom = 'x'; alter table pieces_jointes enable trigger controler_chemin_piece;`);
  ok((await sous(s3, O.A.admin, "select 1 from storage.objects where name = $1", [file.find((f) => f.seau === "pieces").chemin], { operation: "storage.object.sign" })).rows.length === 0, "témoin : une ligne qui redésignerait le fichier ne le rend pas lisible");
  await s3.exec("delete from pieces_jointes where nom = 'x'");
  ok((await sous(s3, O.A.admin, "select 1 from storage.objects where name = $1", [`${O.A.e1}/${D(1)}/passeport-marchandisse.pdf`], { operation: "storage.object.sign" })).rows.length === 1, "témoin : la pièce d'Odette reste lisible");
  for (const [nom, qui] of [["un employé", O.A.employe], ["l'administration de B", O.B.admin]]) {
    ok(!(await sous(s3, qui, "select fichiers_a_vider($1)", [O.A.org])).ok, `${nom} ne lit pas la file de A`);
    await s3.exec(`begin; set local storage.allow_delete_query = 'true'; set local role authenticated; ${sub(qui)}; select set_config('storage.operation', 'storage.object.delete_many', true);`);
    const r = await s3.query("delete from storage.objects where (bucket_id, name) in (select seau, chemin from (values ($1, $2)) v(seau, chemin))", [file[0].seau, file[0].chemin]); await s3.exec("rollback");
    ok((r.affectedRows || 0) === 0, `${nom} n'efface aucun fichier de la file`);
  }
  // Tout compte connecté passe par les politiques : ce qu'il peut appeler ne lui apprend aucun nom.
  for (const [nom, qui] of [["un chauffeur", O.A.chauffeur], ["un employé", O.A.employe], ["l'administration", O.A.admin]]) {
    const r = [...((await sous(s3, qui, "select f from fichiers_caches() f")).rows || []), ...((await sous(s3, qui, "select f from fichiers_vidables() f")).rows || [])].map((x) => x.f);
    ok(r.length === (qui === O.A.admin ? 8 : 4) && r.every((x) => /^[0-9a-f]{32}$/.test(x)), `${nom} ne reçoit de la file que des codes, jamais un nom de fichier (${r.length})`);
  }
  // Annoncer sans avoir effacé ne retire rien de la file.
  const menti = (await sous(s3, O.A.admin, "select fichiers_vides($1::jsonb) b", [JSON.stringify(file)])).rows[0].b;
  ok(menti.effaces === 0 && menti.restent === 4, "un fichier annoncé effacé mais encore présent reste dans la file");
  // Un média copié après coup par un message reçu pendant l'effacement.
  await s3.exec(`insert into storage.objects (bucket_id, name) values ('whatsapp', '${O.A.org}/${V(0)}/tard.jpg')`);
  const vide = await viderFichiers(s3);
  ok(vide.n === 5 && vide.bilan.restent === 0, `l'écran vide la file, photo arrivée après coup comprise (${vide.n} fichiers)`);
  const fin = balayer(chezA(await photo(s3)));
  ok(!Object.keys(fin).length, `fichiers effacés : zéro trace dans toute la base${Object.keys(fin).length ? ` ; RESTE ${dire(fin)}` : ""}`);
  const reg = (await q(s3, "select * from effacements"))[0];
  ok(reg && !traces(JSON.stringify(reg)).length && !("empreintes" in reg) && !("sel" in reg) && reg.cibles.includes(C(0)), "le registre garde la date, les identifiants internes et les comptes, sans nom, coordonnées ni empreinte");
  const vu = (await sous(s3, O.A.admin, "select effacements_faits() b")).rows[0].b;
  ok(vu.effacements.length === 1 && !("cibles" in vu.effacements[0]) && vu.fichiers_en_attente === 0, "l'administration lit le registre, sans les identifiants");
});

// ---------- 4. Ce que la comptabilité oblige à garder ----------
console.log("== Facture, paiement et net payé : le minimum reste, et il est annoncé ==");
// Le dossier de la personne reçoit une facture et un paiement qui la solde.
const payer = async (db, n = 0, o = "A") => db.exec(`
  set session_replication_role = replica;
  insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('${uid(o, 5000 + n)}', '${O[o].e1}', '${D(n, o)}', 'facture', '2026-02-01', '{"devise":"EUR","lignes":[{"libelle":"Transfert","unite":1000,"qte":1}]}');
  insert into paiements (id, entite_id, dossier_id, date, montant, note) values ('${uid(o, 5100 + n)}', '${O[o].e1}', '${D(n, o)}', '2026-02-02', 1000, 'Virement de ${n ? A.prenom : P.prenom} ${n ? A.nom : P.nom}');
  update dossiers set a_facture = true where id = '${D(n, o)}';
  update dossiers_resume set total = 1000, recu = 1000 where dossier_id = '${D(n, o)}';
  set session_replication_role = origin;`);
await bloc(async () => {
  const db = await copier(origine);
  await payer(db); await payer(db, 1);
  const avant = await photo(db);
  const essai = await effacer(db, { clients: [C(0)] });
  ok(JSON.stringify(essai.dossiers_gardes) === '["D-A-0"]' && essai.garde.some((g) => g.quoi === "documents" && g.raison === "facture" && g.n === 1) && essai.garde.some((g) => g.quoi === "paiements" && g.n === 1), `l'aperçu annonce le dossier gardé, sa facture et son paiement${essai.jeton ? "" : ` : ${JSON.stringify(essai)}`}`);
  const fait = await effacer(db, { clients: [C(0)], essai: false, jeton: essai.jeton });
  await viderFichiers(db);
  const apres = await photo(db);
  const reste = balayer(Object.fromEntries(Object.entries(apres).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))])));
  const f = (await q(db, "select type, contenu from documents where dossier_id = $1", [D(0)]));
  ok(fait.recu && Object.keys(reste).join() === "documents" && reste.documents.length === 1 && f.length === 1 && f[0].type === "facture" && f[0].contenu.client_fige.nom === P.nom && !("telephone" in f[0].contenu.client_fige), `son nom ne reste que sur la facture, sans téléphone ni e-mail${Object.keys(reste).join() === "documents" ? "" : ` ; RESTE ${dire(reste)} ${JSON.stringify(fait).slice(0, 300)}`}`);
  const c = (await q(db, "select * from clients where id = $1", [C(0)]))[0];
  ok(c.nom === `Personne effacée ${C(0).slice(0, 8)}` && !c.prenom && !c.telephone && !c.email && !c.adresse && !c.notes && JSON.stringify(c.champs) === "{}", "la fiche est réduite à « Personne effacée »");
  const p = (await q(db, "select montant, note from paiements where dossier_id = $1", [D(0)]))[0];
  const r = (await q(db, "select libelle, lieu_pickup, notes, personnes, details, champs from reservations where dossier_id = $1", [D(0)]))[0];
  const z = (await q(db, "select total, recu, trop_percu from dossiers_resume where dossier_id = $1", [D(0)]))[0];
  ok(Number(p.montant) === 1000 && p.note === null && r.personnes.adultes === 2 && r.lieu_pickup === "" && r.notes === "" && r.libelle === "Transfert [effacé]", `le paiement et le service restent, sans note ni lieu (${JSON.stringify(r.libelle)})`);
  ok(Number(z.total) === 1000 && Number(z.recu) === 1000 && Number(z.trop_percu) === 0, "les montants du dossier ne bougent pas");
  const d = differences(autres(avant), apres);
  ok(!d.length, `Odette (elle aussi facturée) et les agences B et C : identiques${d.length ? `, sauf ${d.join(", ")}` : ""}`);
  ok((await effacer(db, { clients: [C(0)] })).essai === true, "une fiche déjà réduite se relit sans erreur");

  // Un dossier payé sans facture garde son dernier devis, qui justifie le montant.
  const db2 = await copier(origine);
  await db2.exec(`set session_replication_role = replica; insert into paiements (entite_id, dossier_id, date, montant) values ('${O.A.e1}', '${D(0)}', '2026-02-02', 1000); update dossiers_resume set recu = 1000 where dossier_id = '${D(0)}'; set session_replication_role = origin;`);
  await effacerVraiment(db2, { clients: [C(0)] });
  const dd = await q(db2, "select type, contenu ? 'client_fige' fige from documents where dossier_id = $1", [D(0)]);
  ok(dd.length === 1 && dd[0].type === "devis" && dd[0].fige, "payé sans facture : le dernier devis reste comme justificatif");
});

// ---------- 5. Les cas qui demandent une décision ----------
console.log("== Refus clairs et cas particuliers ==");
await bloc(async () => {
  const refus = async (nom, sql, attendu, choix = { clients: [C(0)] }, verifier = () => true) => {
    const db = await copier(origine);
    if (sql) await db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`);
    const avant = JSON.stringify(await photo(db));
    const r = await effacer(db, choix);
    ok(r.refus === attendu && verifier(r) && JSON.stringify(await photo(db)) === avant, `${nom}${r.refus === attendu ? "" : ` : reçu ${JSON.stringify(r).slice(0, 300)}`}`);
    await db.close();
    return r;
  };
  await refus("dossier en cours : refusé, référence donnée", `update dossiers set date_retour = current_date + 5 where id = '${D(0)}'`, "en_cours", undefined, (r) => r.dossiers[0].ref === "D-A-0");
  await refus("service à venir dans un dossier sans dates : refusé", `update dossiers set date_retour = null, date_depart = null where id = '${D(0)}'; update reservations set date_service = current_date + 1 where dossier_id = '${D(0)}'`, "en_cours");
  await refus("solde dû : refusé, montant donné", `update dossiers set a_facture = true where id = '${D(0)}'; update dossiers_resume set recu = 400 where dossier_id = '${D(0)}'`, "argent", undefined, (r) => r.argent[0].quoi === "solde" && Number(r.argent[0].montant) === 600 && r.argent[0].ref === "D-A-0");
  await refus("remboursement dû : refusé", `update dossiers set annule = true where id = '${D(0)}'; update dossiers_resume set a_rembourser = 50 where dossier_id = '${D(0)}'`, "argent", undefined, (r) => r.argent[0].quoi === "rembourser" && Number(r.argent[0].montant) === 50);
  await refus("la conversation d'un partenaire ne s'efface pas comme un client", `update whatsapp_conversations set partenaire_id = '${idDe("partenaires", "A", 0)}', type_contact = null where id = '${V(0)}'`, "partenaire", { conversations: [V(0)] }, (r) => r.noms[0] === "Partenaire A0");
  await refus("depuis la conversation, la fiche reliée est proposée", "", "autres_fiches", { conversations: [V(0)] }, (r) => r.fiches.some((x) => x.id === C(0) && x.raisons.includes("conversation")));
  ok((await effacer(origine, { clients: [C(0, "B")] })).code === "42501", "fiche d'une autre agence : introuvable");

  await refus("deux fiches au même nom d'un seul tenant (« Famille Passavant ») : l'écran doit trancher", `insert into clients (id, entite_id, nom) values ('${uid("A", 7005)}', '${O.A.e1}', 'Famille Passavant'), ('${uid("A", 7006)}', '${O.A.e2}', 'FAMILLE PASSAVANT')`, "autres_fiches", { clients: [uid("A", 7005)] }, (r) => r.fiches[0].id === uid("A", 7006) && r.fiches[0].raisons.join() === "nom");
  // Deux fiches pour la même personne, dans deux entreprises.
  const seconde = uid("A", 7001), secondeSql = `insert into clients (id, entite_id, prenom, nom, telephone) values ('${seconde}', '${O.A.e2}', 'Zelie', 'QUARTEFEUILLE', '07700 900123')`;
  const deux = await refus("deux fiches pour la même personne : l'écran doit trancher", secondeSql, "autres_fiches", undefined, (r) => r.fiches.length === 1 && r.fiches[0].id === seconde && r.fiches[0].raisons.join() === "telephone,nom" && r.fiches[0].entreprise === "Entreprise 2 A");
  if (deux) {
    const db = await copier(origine);
    await db.exec(secondeSql);
    const b = await effacerVraiment(db, { clients: [C(0), seconde] });
    await viderFichiers(db);
    const reste = balayer(Object.fromEntries(Object.entries(await photo(db)).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))])));
    ok(b.recu && !Object.keys(reste).length && !(await q(db, "select 1 from clients where id = any ($1::uuid[])", [tab([C(0), seconde])])).length, `« la même personne » : les deux fiches partent, zéro trace${Object.keys(reste).length ? ` ; RESTE ${dire(reste)}` : ""}`);

    // Un homonyme (même nom, autre numéro) : sa fiche et les textes qui portent son nom restent.
    const h = await copier(origine);
    await h.exec(`insert into clients (id, entite_id, prenom, nom, telephone, notes) values ('${seconde}', '${O.A.e1}', 'Zélie', 'Quartefeuille', '+447700900999', 'Zélie Quartefeuille aime la mer'); insert into taches (id, entite_id, titre) values ('${uid("A", 7002)}', '${O.A.e1}', 'Rappeler Zélie Quartefeuille'), ('${uid("A", 7003)}', '${O.A.e1}', 'Rappeler le +44 7700 900123')`);
    const avant = (await q(h, "select to_jsonb(c) j from clients c where id = $1", [seconde]))[0].j;
    const bh = await effacerVraiment(h, { clients: [C(0)], distincts: [seconde] });
    ok(bh.recu && bh.homonymes === 1 && JSON.stringify((await q(h, "select to_jsonb(c) j from clients c where id = $1", [seconde]))[0].j) === JSON.stringify(avant), "homonyme : l'autre fiche reste identique");
    ok((await q(h, "select titre from taches where id = $1", [uid("A", 7002)]))[0].titre === "Rappeler Zélie Quartefeuille" && (await q(h, "select titre from taches where id = $1", [uid("A", 7003)]))[0].titre === "Rappeler le [effacé]", "homonyme : un texte au seul nom est gardé, un texte à son numéro est nettoyé");

    // Le même numéro pour deux clients (un couple) : la conversation reste à l'autre.
    const t = await copier(origine);
    await t.exec(`update clients set telephone = '${P.tel}' where id = '${C(1)}'`);
    const r0 = await effacer(t, { clients: [C(0)] });
    ok(r0.refus === "autres_fiches" && r0.fiches[0].id === C(1) && r0.fiches[0].raisons.join() === "telephone", "numéro partagé par deux clients : l'écran doit trancher");
    ok((await effacer(t, { conversations: [V(0)], distincts: [C(0), C(1)] })).refus === "numero_partage", "effacer la seule conversation d'un numéro partagé : refusé");
    const bt = await effacerVraiment(t, { clients: [C(0)], distincts: [C(1)] });
    const conv = (await q(t, "select client_id, telephone from whatsapp_conversations where id = $1", [V(0)]))[0];
    ok(bt.recu && bt.conversations_gardees === 1 && conv?.client_id === C(1) && conv.telephone === P.tel && (await q(t, "select 1 from whatsapp_messages where conversation_id = $1", [V(0)])).length === 1, `numéro partagé : la conversation est rendue à l'autre fiche, ses messages restent${bt.recu ? "" : ` : ${JSON.stringify(bt).slice(0, 400)}`}`);
    ok((await q(t, "select 1 from clients where id = $1", [C(0)])).length === 0 && (await q(t, "select telephone from clients where id = $1", [C(1)]))[0].telephone === P.tel, "numéro partagé : l'autre garde son téléphone");
  }

  // Client partagé entre entreprises (migration 46) : la fiche de l'entreprise 1 sert un dossier de l'entreprise 2.
  const s = await copier(origine);
  await s.exec(`set session_replication_role = replica; insert into dossiers (id, entite_id, ref, client_id, date_depart, date_retour, notes) values ('${uid("A", 7010)}', '${O.A.e2}', 'TAXI-1', '${C(0)}', '2026-03-01', '2026-03-02', 'Zélie Quartefeuille'); set session_replication_role = origin;`);
  const bs = await effacerVraiment(s, { clients: [C(0)] });
  ok(bs.recu && bs.entreprises.length === 2 && bs.dossiers_effaces.join() === "D-A-0,TAXI-1" && !(await q(s, "select 1 from dossiers where id = $1", [uid("A", 7010)])).length, "client partagé entre deux entreprises : les dossiers des deux partent, les deux sont nommées");

  // Un contact WhatsApp sans fiche.
  const w = await copier(origine);
  await w.exec(`insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${uid("A", 7020)}', '${O.A.org}', '+447700900777', 'Ursule Passavant'); insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) values ('${uid("A", 7020)}', 'entrant', 'client', 'text', 'Bonjour, Ursule Passavant', now()); insert into taches (id, entite_id, titre) values ('${uid("A", 7021)}', '${O.A.e1}', 'Voir avec Ursule Passavant')`);
  const sansOui = await effacer(w, { conversations: [uid("A", 7020)] });
  ok(sansOui.candidats?.length === 1 && sansOui.candidats[0].nom === "Ursule Passavant" && sansOui.candidats[0].n === 1 && sansOui.candidats[0].extraits.some((x) => x.extrait === "Voir avec Ursule Passavant") && !sansOui.cherches.includes("Ursule Passavant"), "un nom de profil WhatsApp ne se cherche pas chez les autres sans un oui : l'aperçu montre la phrase et le nombre");
  const bw = await effacerVraiment(w, { conversations: [uid("A", 7020)], noms: ["Ursule Passavant"] });
  ok(bw.recu && bw.efface.whatsapp_conversations === 1 && !Object.values(await photo(w)).flat().some((l) => /passavant|7700900777/i.test(l)), `un contact sans fiche s'efface depuis sa conversation${bw.recu ? "" : ` : ${JSON.stringify(bw)}`}`);
});

await bloc(async () => {
  // Un nom de profil qui est aussi un lieu de l'agence : les textes des autres gardent leur lieu, les coordonnées partent quand même.
  const db = await copier(origine);
  await db.exec(`update trajets set de = 'Koh Lanta' where id = '${idDe("trajets", "A", 1)}'; insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${uid("A", 7030)}', '${O.A.org}', '+447700900666', 'Koh Lanta'); insert into taches (id, entite_id, titre) values ('${uid("A", 7031)}', '${O.A.e1}', 'Bateau de Koh Lanta, client au 07700 900666')`);
  const b = await effacerVraiment(db, { conversations: [uid("A", 7030)] });
  ok(b.recu && b.ecartes.some((x) => x.nom === "Koh Lanta" && x.raison === "lieu") && (await q(db, "select titre from taches where id = $1", [uid("A", 7031)]))[0].titre === "Bateau de Koh Lanta, client au [effacé]", `un nom qui est aussi un lieu de l'agence reste dans les textes des autres, le numéro en part${b.recu ? "" : ` : ${JSON.stringify(b)}`}`);
});

// ---------- 5 bis. Ce que la relecture du 02.12.2026 a trouvé ----------
console.log("== Les écritures qui échappaient à la recherche ==");
const chezA = (p) => Object.fromEntries(Object.entries(p).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))]));
const HORS = ["fichiers_a_effacer", "storage.objects"];
const tache = (n, titre) => `insert into taches (id, entite_id, titre) values ('${uid("A", n)}', '${O.A.e1}', ${lit(titre)});`;
// Un dossier parti de la corbeille avant que ses fichiers partent avec lui : la base sait à qui il était, ses fichiers sont encore au stockage.
const partiAvant = (id) => `insert into dossiers_disparus (dossier_id, entite_id, client_id) select (ligne ->> 'id')::uuid, entite_id, (ligne ->> 'client_id')::uuid from corbeille where ligne ->> 'id' = '${id}' on conflict do nothing; set session_replication_role = replica; delete from corbeille where ligne ->> 'id' = '${id}'; set session_replication_role = origin;`;
const titre = async (db, n) => (await q(db, "select titre from taches where id = $1", [uid("A", n)]))[0]?.titre;
// Une information par ligne, chez quelqu'un d'autre, dans chaque colonne JSON de la carte : le « \n » d'un JSON collait au nom. Une seule trace à la fois : sinon
// le téléphone ferait trouver la ligne et cacherait un nom manqué.
await bloc(async () => {
for (const [nom, valeur] of [["son nom en début de ligne", "Passagers :\nZélie Quartefeuille\nmerci"], ["son e-mail en début de ligne", "Écrire à\nzelie.quartefeuille@exemple.test\nmerci"], ["son numéro en début de ligne", "Appeler\n07700 900123\nmerci"],
  ["son nom entre guillemets et tabulations", 'Dit "Zélie\tQuartefeuille" ici'], ["prénom et nom dans deux champs", { prenom: "Zélie", ville: "Lausanne", nom: "Quartefeuille" }]]) {
  const db = await copier(origine), posees = [];
  for (const l of await q(db, "select distinct nom_table t, k c from carte_effacement(), unnest(colonnes) k order by 1, 2")) {
    const k = s0.cols[l.t]?.find((x) => x.n === l.c);
    if (k?.ty !== "jsonb") continue;
    await db.exec("begin; set local session_replication_role = replica;");
    try {
      const r = await db.query(`update ${i(l.t)} x set ${i(l.c)} = ${lit(k.liste ? [valeur] : { a: valeur })}::jsonb where ctid in (select ctid from ${i(l.t)} y where y::text like '%${PREFIXE.A}%' and y::text like '%Marchandisse%'${l.t === "documents" ? " and type = 'devis'" : ""} limit 1) returning 1`);
      await db.exec("commit"); if (r.rows.length) posees.push(`${l.t}.${l.c}`);
    } catch { await db.exec("rollback"); }
  }
  const b = await effacerVraiment(db, { clients: [C(0)] });
  const reste = balayer(chezA(await photo(db)), HORS);
  ok(posees.length >= 20 && b.recu && !Object.keys(reste).length, `${nom}, dans ${posees.length} colonnes JSON d'une autre cliente : zéro trace${Object.keys(reste).length ? ` ; RESTE ${dire(reste)}` : ""}${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}`);
  await db.close();
}
});
await bloc(async () => {
  const db = await copier(origine);
  const ecrits = ["passeport_Zelie_Quartefeuille.pdf", "Zélie".normalize("NFD") + " Quartefeuille", "QUARTEFEUILLE/ZELIE MRS", "Quartefeuille, Zélie", "Tél. +44‑7700–900‑123", "Tél. 0044 (0)7700 900123", "wa.me/447700900123", "Zélie Quartefeuille"];
  await db.exec(ecrits.map((t, n) => tache(7200 + n, `Voir ${t} demain`)).join("\n"));
  await db.exec([tache(7220, "Mme Quartefeuille arrive à 9 h"), tache(7221, "Z. Quartefeuille, chambre 4"), tache(7222, "Zélie et Marc Quartefeuille"), tache(7223, "Zélie attend"), tache(7224, "Zélie Marie Quartefeuille"), tache(7225, "Merci Zélie. Marc Quartefeuille vous rappelle"), tache(7226, "@zeliequartefeuille"), tache(7227, "Scan Quartefeuille2.pdf"), tache(7228, "QUARTE-FEUILLE Zélie")].join("\n"));
  const essai = await effacer(db, { clients: [C(0)] });
  const par = (avis) => essai.mentions.filter((m) => m.avis === avis).map((m) => m.extrait).sort().join(" | ");
  ok(par("nom_seul") === "Merci Zélie. Marc Quartefeuille vous rappelle | Mme Quartefeuille arrive à 9 h | Scan Quartefeuille2.pdf | Z. Quartefeuille, chambre 4 | Zélie Marie Quartefeuille | Zélie et Marc Quartefeuille" && essai.mentions_n.nom_seul === 6, `le nom de famille seul, ou un autre prénom entre les deux : compté et montré (${par("nom_seul")})`);
  ok(par("proche") === "@zeliequartefeuille | QUARTE-FEUILLE Zélie" && essai.mentions_n.proche === 2, `le nom collé ou coupé : montré comme sans doute elle (${par("proche")})`);
  ok(essai.extraits.filter((x) => x.table === "taches").length === 4 && essai.extraits.every((x) => x.cle), "l'aperçu montre des extraits de ce qui change chez les autres");
  const cle = (n) => `taches:${uid("A", n)}`;
  const fait = await effacer(db, { clients: [C(0)], essai: false, jeton: essai.jeton, choix: { retirer: [7220, 7224, 7226, 7227, 7228].map(cle) } });
  const restes = [];
  for (const [n, t] of ecrits.entries()) if (!/^Voir (\S+)?\s?(\S*\s)?(\[effacé\])/.test((await titre(db, 7200 + n)) || "") && !/\[effacé\]/.test((await titre(db, 7200 + n)) || "")) restes.push(t);
  ok(!restes.length && (await titre(db, 7200)) === "Voir passeport_[effacé].pdf demain" && (await titre(db, 7201)) === "Voir [effacé] demain", `tiret bas, accents du Mac, tirets longs, barre oblique, espace insécable : nettoyés${restes.length ? `, sauf ${restes.join(" | ")}` : ""}`);
  const choisies = []; for (const n of [7220, 7224, 7226, 7227, 7228]) choisies.push(await titre(db, n));
  ok(fait.recu && fait.decisions.retirees === 5 && fait.decisions.gardees === 3 && choisies.join(" | ") === "Mme [effacé] arrive à 9 h | [effacé] Marie [effacé] | @[effacé] | Scan [effacé]2.pdf | [effacé] [effacé]", `les lignes cochées perdent son nom, le reste de la phrase tient (${choisies.join(" | ")}) ${fait.recu ? "" : JSON.stringify(fait)}`);
  ok((await titre(db, 7222)) === "Zélie et Marc Quartefeuille" && (await titre(db, 7223)) === "Zélie attend" && (await titre(db, 7221)) === "Z. Quartefeuille, chambre 4" && (await titre(db, 7225)) === "Merci Zélie. Marc Quartefeuille vous rappelle", "les lignes non cochées et un prénom seul ne bougent pas, Marc garde son nom");
  ok((await q(db, "select perimetre->>'gardees' g, choix from effacements"))[0].g === "3", "le registre retient combien de mentions ont été gardées");
});
await bloc(async () => {
  // Le contrôle final est une seconde lecture : ce que la passe ne sait pas nettoyer est dit avant de confirmer.
  const db = await copier(origine);
  await db.exec("create table public.passagers_vol (id uuid, entite_id uuid, nom_passager text)");
  await db.query("insert into passagers_vol values ($1, $2, 'QUARTEFEUILLE Zélie')", [uid("A", 7300), O.A.e1]);
  const avant = JSON.stringify(await photo(db));
  const r = await effacer(db, { clients: [C(0)] });
  ok(r.jeton && r.decisions.laisses.passagers_vol === 1 && JSON.stringify(await photo(db)) === avant, `une table que la carte ne connaît pas : l'aperçu la nomme comme non nettoyée, l'effacement reste possible${r.jeton ? "" : ` : ${JSON.stringify(r).slice(0, 200)}`}`);
  await db.exec("drop table passagers_vol");
  // Le fichier d'un autre dossier : son nom affiché est nettoyé, son adresse ne se récrit pas, et c'est dit.
  await db.exec(`insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ('${O.A.e1}', '${D(1)}', 'visa_Zelie_Quartefeuille.pdf', '${O.A.e1}/${D(1)}/abc-visa_Zelie_Quartefeuille.pdf')`);
  const f = await effacerVraiment(db, { clients: [C(0)] });
  ok(f.recu && f.garde.some((g) => g.quoi === "pieces_jointes" && g.raison === "fichier" && g.n === 1) && (await q(db, "select nom from pieces_jointes where chemin like '%abc-visa%'"))[0].nom === "visa_[effacé].pdf", "le fichier d'un autre dossier à son nom : signalé, son nom affiché est nettoyé");
});

console.log("== Ce qui n'est pas à elle ne bouge pas ==");
await bloc(async () => {
  // La fiche cliente d'une personne de l'équipe.
  const db = await copier(origine);
  await db.exec(`set session_replication_role = replica; update profils set nom = 'Zélie Quartefeuille', email = '${P.mail}' where user_id = '${O.A.employe}'; update whatsapp_comptes set numero_e164 = '${P.tel}' where organisation_id = '${O.A.org}'; set session_replication_role = origin;
    ${tache(7400, `Zélie Quartefeuille de votre agence, 07700 900123, ${P.mail}`)} ${tache(7401, "Ancien numéro +44 7700 900456")}`);
  const b = await effacerVraiment(db, { clients: [C(0)] });
  ok(b.recu && b.ecartes.filter((x) => x.raison === "equipe").length === 3 && (await titre(db, 7400)) === `Zélie Quartefeuille de votre agence, 07700 900123, ${P.mail}`, `une personne de l'équipe qui a sa fiche : son nom, le numéro de l'agence et son e-mail de compte restent chez les autres, et c'est dit${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}`);
  ok((await titre(db, 7401)) === "Ancien numéro +44 7700 900456" && b.recu && !(await q(db, "select 1 from clients where id = $1", [C(0)])).length, "sa fiche part quand même, son ancien numéro attend un oui");
  const sec = await copier(origine);
  await sec.exec(tache(7401, "Ancien numéro +44 7700 900456"));
  const e2 = await effacer(sec, { clients: [C(0)] }), c2 = e2.candidats.find((x) => x.nom === "+447700900456");
  ok(c2?.ancien === true && c2.n === 1 && c2.extraits[0].extrait === "Ancien numéro +44 7700 900456", `l'ancien numéro est proposé avec la phrase qu'il toucherait${c2 ? "" : ` : ${JSON.stringify(e2.candidats)}`}`);
  await effacerVraiment(sec, { clients: [C(0)], noms: ["+447700900456"] });
  ok((await titre(sec, 7401)) === "Ancien numéro [effacé]" && !/7700/.test((await q(sec, "select to_jsonb(e)::text t from effacements e"))[0].t), "confirmé : retiré, et le registre retient d'où il venait, jamais le numéro");
});
await bloc(async () => {
  // Un nom de profil WhatsApp est ce que son auteur a voulu écrire.
  for (const [nom, textes, pose] of [["Bonne Journée", ["Jean-Marc Dupont, bonne journée"]], ["Jean Marc", ["Jean-Marc Dupont à 8 h"]], ["Pimalai Resort", ["Prise en charge au Pimalai Resort & Spa"], `update hotels_lieux set nom = 'Pimalai Resort & Spa' where ctid in (select ctid from hotels_lieux x where x::text like '%${PREFIXE.A}%Marchandisse%' limit 1);`]]) {
    const db = await copier(origine);
    await db.exec(`insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${uid("A", 7500)}', '${O.A.org}', '+447700900666', ${lit(nom)}); ${textes.map((t, n) => tache(7510 + n, t)).join("")} ${pose ? `set session_replication_role = replica; ${pose} set session_replication_role = origin;` : ""}`);
    const essai = await effacer(db, { conversations: [uid("A", 7500)] });
    const b = await effacer(db, { conversations: [uid("A", 7500)], essai: false, jeton: essai.jeton });
    const propose = pose ? essai.ecartes?.some((x) => x.nom === nom && x.raison === "lieu") && !essai.candidats.length : essai.candidats?.[0]?.nom === nom && essai.candidats[0].extraits[0].extrait === textes[0] && essai.candidats[0].n === 1;
    ok(b.recu && propose && (await titre(db, 7510)) === textes[0], `profil « ${nom} » : ${pose ? "reconnu comme un lieu" : "proposé avec la phrase qu'il toucherait"}, rien ne change chez les autres${b.recu ? "" : ` : ${JSON.stringify(essai).slice(0, 300)}`}`);
    if (pose) ok((await effacer(db, { conversations: [V(1)], noms: ["Odette Marchandisse", "bonne journée"] })).refus === "autres_fiches", "un mot qui n'est pas proposé par l'aperçu ne s'ajoute pas");
    await db.close();
  }
});
await bloc(async () => {
  // Une ligne de banque désigne le net, que la Banque ne note pas payé au dossier.
  for (const [cible, id, nom] of [["net", "reservations_nets", "un net rapproché avec la banque, pas noté payé"], ["net", "reservations", "une sortie rapprochée sur la réservation"]]) for (const statut of ["valide", "propose", "refuse"]) {
    const db = await copier(origine);
    const cle = (await q(db, `select id from ${i(id)} where id = $1`, [idDe(id, "A", 0)]))[0]?.id;
    await db.exec(`set session_replication_role = replica; update banque_rapprochements set cible = '${cible}', cible_id = '${cle}', statut = '${statut}', libelle = 'Net' where id = '${idDe("banque_rapprochements", "A", 1)}'; update banque_rapprochements set cible = 'autre', cible_id = null where id = '${idDe("banque_rapprochements", "A", 0)}'; set session_replication_role = origin;`);
    const b = await effacerVraiment(db, { clients: [C(0)] });
    const la = (await q(db, `select 1 from ${i(id)} where id = $1`, [cle])).length === 1;
    ok(b.recu && la === (statut !== "refuse"), `${nom}, ${statut === "valide" ? "validée" : statut === "propose" ? "proposée" : "refusée"} : le dossier est ${statut === "refuse" ? "effacé" : "gardé, la ligne de banque désigne toujours quelque chose"}${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}`);
    await db.close();
  }
});
await bloc(async () => {
  // Le passeport d'une autre cliente dans un fil qui cite la personne une fois.
  const db = await copier(origine);
  await db.exec(`set session_replication_role = replica; update agent_messages set contenu = '[{"type":"text","text":"Odette voyage avec Zélie Quartefeuille"}]' where conversation_id = '${idDe("agent_conversations", "A", 1)}'; set session_replication_role = origin;`);
  const n = async () => (await q(db, "select count(*)::int n from agent_fichiers where conversation_id = $1", [idDe("agent_conversations", "A", 1)]))[0].n;
  const avant = await n();
  const b = await effacerVraiment(db, { clients: [C(0)] });
  ok(avant > 0 && b.recu && (await n()) === avant && b.garde.some((g) => g.quoi === "agent_fichiers" && g.raison === "fil_cite" && g.n === avant) && !balayer(chezA(await photo(db)), HORS).agent_messages, "les fichiers d'un fil qui la cite restent, sont comptés, et le message est nettoyé");
});

console.log("== Une fiche déjà supprimée ==");
await bloc(async () => {
  const db = await copier(origine);
  const vieux = uid("A", 7600);
  await db.exec(`begin; ${sub(O.A.admin)}; insert into clients (id, entite_id, prenom, nom, telephone, email) values ('${vieux}', '${O.A.e1}', 'Ursule', 'Passavant', '+447700900666', 'ursule@exemple.test'); update clients set telephone = '+447700900667' where id = '${vieux}'; delete from clients where id = '${vieux}'; commit; ${tache(7601, "Rappeler Ursule Passavant au 07700 900667")}`);
  const trace = async () => Object.entries(chezA(await photo(db))).filter(([t, l]) => !["effacements"].includes(t) && l.some((x) => /passavant|770090066[67]|ursule@/i.test(x))).map(([t]) => t);
  ok((await trace()).includes("journal"), `témoin : supprimée par le bouton habituel, elle reste dans ${(await trace()).join(", ")}`);
  ok((await effacer(db, { saisi: { nom: "Passavant" } })).refus === "saisie" && (await effacer(db, { saisi: { telephone: "12" } })).refus === "saisie" && (await effacer(db, { saisi: { prenom: "Ursule", telephone: "07700900667" } })).refus === "saisie", "un nom de famille seul, un prénom seul ou un numéro tronqué : refusé");
  ok((await effacer(db, { saisi: { prenom: "Personne", nom: "Inconnue" } })).refus === "aucune_trace", "un nom dont la base n'a aucune trace : dit clairement");
  ok((await effacer(db, { saisi: { prenom: "Zélie", nom: "Quartefeuille" } })).refus === "autres_fiches", "un nom qui a encore sa fiche : l'écran renvoie à la fiche");
  for (const [nom, saisi] of [["prénom et nom", { prenom: "ursule", nom: "PASSAVANT" }], ["son dernier téléphone", { telephone: "07700 900 667" }], ["un téléphone d'avant", { telephone: "07700 900 666" }], ["l'adresse", { email: "Ursule@exemple.test" }]]) {
    const essai = await effacer(db, { saisi });
    const non = { "l'adresse": " : non, le journal ne l'a jamais eue (elle n'avait pas changé)", "un téléphone d'avant": " : non, il a pu être corrigé ou réattribué, son nom la retrouve" }[nom];
    ok(non ? (nom === "l'adresse" ? essai.refus === "aucune_trace" : essai.anciennes === 0) : essai.refus === "autres_fiches" && essai.fiches.length === 1 && essai.fiches[0].id === vieux && essai.fiches[0].genre === "supprimee", `retrouvée par ${nom}${non || ""}${essai.jeton || essai.refus ? "" : ` : ${JSON.stringify(essai)}`}`);
  }
  const b = await effacerVraiment(db, { clients: [vieux], saisi: { prenom: "Ursule", nom: "Passavant" } });
  ok(b.recu && !(await trace()).length, `effacée sans fiche : zéro trace${(await trace()).length ? ` ; RESTE ${(await trace()).join(", ")}` : ""}${b.recu ? "" : ` : ${JSON.stringify(b)}`}`);
  const reg = (await q(db, "select cibles, to_jsonb(e)::text t from effacements e"))[0];
  ok(reg.cibles.join() === vieux && !/passavant|ursule|77009/i.test(reg.t), "le registre garde l'ancien identifiant de la fiche, jamais ce qui a été saisi");
});

// ---------- 5 ter. Argent : état du dossier × corbeille × ancienneté ----------
console.log("== Aucune pièce d'argent d'un dossier qui existe ne part avec la personne ; un dossier supprimé part en entier ==");
await bloc(async () => {
  const E = O.A.e1, d = D(0), r = idDe("reservations", "A", 0), n = idDe("reservations_nets", "A", 0), doc = idDe("documents", "A", 0);
  const DEVIS = (lignes) => `update documents set contenu = '${JSON.stringify({ devise: "EUR", voyageurs: ["Zélie Quartefeuille"], lignes })}' where id = '${doc}';`;
  const L = (unite, plus = {}) => ({ id: "l1", libelle: "Transfert", unite, qte: 1, ...plus });
  const P_ = (m) => `insert into paiements (entite_id, dossier_id, date, montant, type, moyen, note) values ('${E}', '${d}', '2026-02-10', ${m}, 'acompte', 'virement', 'Zélie Quartefeuille');`;
  const ACC = `update dossiers set accepte_le = '2026-02-01' where id = '${d}';`;
  const FACT = (id = 5200, total = 1000) => `insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('${uid("A", id)}', '${E}', '${d}', 'facture', '2026-02-20', '${JSON.stringify({ devise: "EUR", lignes: [L(total)] })}');`;
  const PLACE = `update reservations set paye_sur_place = true where id = '${r}'; ${DEVIS([L(1000, { paye_sur_place: true })])}`;
  // [nom, gestes, argent encore ouvert, comptable]
  const ETATS = [
    ["accepté, rien payé", ACC, [["solde", 1000]], true],
    ["accepté, acompte de 300", ACC + P_(300), [["solde", 700]], true],
    ["soldé", ACC + P_(1000), [], true],
    ["trop-perçu de 200", ACC + P_(1200), [["rembourser", 200]], true],
    ["annulé sans frais, 300 à rendre", DEVIS([]) + `update dossiers set annule = true where id = '${d}';` + P_(300), [["rembourser", 300]], true],
    ["soldé, net de 600 pas payé au partenaire", ACC + P_(1000) + `update reservations_nets set net_prevu = 600 where id = '${n}';`, [["net", 600]], true],
    ["payé sur place, commission de 200 pas reçue", PLACE + `update reservations_nets set commission_prevue = 200 where id = '${n}';`, [["commission", 200]], true],
    ["payé sur place, commission reçue", PLACE + `update reservations_nets set commission_prevue = 200, commission_recue = 200, commission_recue_le = '2026-03-20' where id = '${n}';`, [], true],
    ["1000 par virement et 800 sur place, 300 reçus", ACC + DEVIS([L(1000), { ...L(800, { paye_sur_place: true }), id: "l2" }]) + P_(300), [["solde", 700]], true],
    ["sans prix de vente, net de 600 dû", DEVIS([]) + `update reservations_nets set net_prevu = 600 where id = '${n}';`, [["net", 600]], true],
    ["facture émise et soldée", ACC + FACT() + P_(1000), [], true],
    ["facture supprimée seule, payée", ACC + FACT() + P_(1000) + `delete from documents where id = '${uid("A", 5200)}';`, [], true],
    ["facture corrigée", ACC + FACT(5200, 900) + `update documents set contenu = '${JSON.stringify({ devise: "EUR", lignes: [L(1000)] })}' where id = '${uid("A", 5200)}';` + P_(1000), [], true],
    ["net rapproché avec la banque, pas noté payé", `update banque_rapprochements set cible = 'net', cible_id = '${n}', statut = 'valide', libelle = 'Net' where id = '${idDe("banque_rapprochements", "A", 1)}';`, [], true],
    ["devis jamais suivi", `update reservations set statut = 'a_demander' where dossier_id = '${d}'; update reservations_nets set net_prevu = 600 where id = '${n}';`, [], false],
  ];
  // Chaque compte de l'agence, dossiers actifs et corbeille ensemble. Les textes et les noms n'y sont pas.
  const comptes = async (db) => (await q(db, `with c as (select * from corbeille where entite_id = '${E}'), l as (select k, v from c, jsonb_each(c.liees) e(k, t), jsonb_array_elements(t) v)
    select (select coalesce(sum(montant), 0) from paiements where entite_id = '${E}') + (select coalesce(sum((v->>'montant')::numeric), 0) from l where k = 'paiements') paiements,
      (select jsonb_agg(x order by x) from (select (contenu - 'client_fige' - 'voyageurs')::text x from documents where type <> 'devis' and entite_id = '${E}' union all select ((ligne -> 'contenu') - 'client_fige' - 'voyageurs')::text from documents_historique where ligne->>'type' <> 'devis' and entite_id = '${E}') y) factures,
      (select jsonb_build_array(coalesce(sum(net_prevu), 0), coalesce(sum(net_paye), 0), coalesce(sum(commission_prevue), 0), coalesce(sum(commission_recue), 0)) from (select net_prevu, net_paye, commission_prevue, commission_recue from reservations_nets where entite_id = '${E}'
        union all select (v->>'net_prevu')::numeric, (v->>'net_paye')::numeric, (v->>'commission_prevue')::numeric, (v->>'commission_recue')::numeric from l where k = 'reservations_nets') z) nets,
      (select coalesce(sum(montant_vente), 0) from reservations where entite_id = '${E}') + (select coalesce(sum((v->>'montant_vente')::numeric), 0) from l where k = 'reservations') ventes,
      (select jsonb_agg(jsonb_build_array(b.montant, b.cible, b.statut, b.cible_id is null or exists (select 1 from paiements p where p.id = b.cible_id) or exists (select 1 from reservations_nets p where p.id = b.cible_id) or exists (select 1 from l where v->>'id' = b.cible_id::text)) order by b.id) from banque_rapprochements b where entite_id = '${E}') banque,
      (select coalesce(sum(montant), 0) from banque_mouvements where entite_id = '${E}') mouvements, (select count(*) from fiduciaire_factures where entite_id = '${E}') fiduciaire`))[0];
  const propre = await copier(origine);
  await propre.exec(`set session_replication_role = replica; delete from corbeille; delete from documents_historique where entite_id = '${E}'; delete from paiements; update banque_rapprochements set cible = 'autre', cible_id = null; update dossiers set sans_suite_le = null, accepte_le = null, annule = false where id = '${d}'; update reservations set montant_vente = 1000, paye_sur_place = false, statut = 'confirme' where dossier_id = '${d}'; ${DEVIS([L(1000)])} set session_replication_role = origin; select recalculer_dossier('${d}');`);
  for (const [nom, sql, ouvert, comptable] of ETATS) for (const lieu of ["actif", "corbeille", "corbeille depuis 120 jours"]) {
    const db = await copier(propre);
    await db.exec(sql + `select recalculer_dossier('${d}');`);
    // La migration 236 refuse déjà de supprimer un dossier dont un net est rapproché avec la banque : la corbeille ne peut pas contenir ce cas.
    if (lieu !== "actif") try { await db.exec(`delete from dossiers where id = '${d}';`); } catch (e) { ok(/rapproché d'une ligne de banque/.test(e.message), `${nom}, ${lieu} : la base refuse déjà de supprimer ce dossier`); await db.close(); continue; }
    if (lieu === "corbeille depuis 120 jours") await db.exec("update corbeille set supprime_le = now() - interval '120 days'");
    const avant = await comptes(db), essai = await effacer(db, { clients: [C(0)] });
    const dit = (essai.argent || []).map((x) => [x.quoi, Number(x.montant)]);
    const annonce = lieu !== "actif" ? essai.jeton && !dit.length : JSON.stringify(dit) === JSON.stringify(ouvert) && (ouvert.length ? essai.refus === "argent" : !!essai.jeton);
    const choix = { argent: true }, b = await effacerVraiment(db, { clients: [C(0)], choix });
    const apres = await comptes(db), garde = b.garde || [];
    const reste = balayer(chezA(await photo(db)), HORS);
    const ailleurs = Object.keys(reste).filter((t) => !["documents", "documents_historique"].includes(t));
    // Une facture que quelqu'un a supprimée seule n'est plus gardée : le reste du dossier, si.
    const sansFactures = ({ factures, ...x }) => x, seule = nom.startsWith("facture supprimée seule");
    const argentPareil = JSON.stringify(seule ? sansFactures(avant) : avant) === JSON.stringify(seule ? sansFactures(apres) : apres) && (!seule || !(await q(db, "select 1 from documents_historique where dossier_id = $1 and ligne->>'type' = 'facture'", [d])).length);
    const reste_la = comptable && lieu === "actif";
    const gardeDit = garde.some((g) => g.quoi === "dossiers" && g.raison === "comptabilite");
    const parti = async () => !(await q(db, "select 1 from dossiers where id = $1", [d])).length && !(await q(db, "select 1 from corbeille where ligne->>'id' = $1", [d])).length && !(await q(db, "select 1 from documents_historique where dossier_id = $1", [d])).length && !(await q(db, "select 1 from paiements where dossier_id = $1", [d])).length;
    // L'aperçu dit l'argent d'un dossier déjà supprimé, qui part avec elle.
    const encaisse = Number(avant.paiements) - Number(apres.paiements), ditSupprime = lieu === "actif" ? !essai.dossiers_supprimes?.length : essai.dossiers_supprimes?.length === 1 && Number(essai.dossiers_supprimes[0].recu) === encaisse && essai.dossiers_supprimes[0].factures === (/facture/.test(nom) ? 1 : 0);
    const bon = annonce && b.recu && !ailleurs.length && ditSupprime && (reste_la ? argentPareil && gardeDit : !gardeDit && (await parti()));
    ok(bon, `${nom}, ${lieu} : ${reste_la ? "mêmes sommes, gardé et dit" : "part en entier"}, plus son nom nulle part ailleurs que sur une pièce émise${bon ? "" : ` ; annonce ${JSON.stringify([essai.refus, dit, essai.dossiers_supprimes])} ; avant ${JSON.stringify(avant)} ; après ${JSON.stringify(apres)} ; garde ${JSON.stringify(garde)} ; reste ${dire(reste)} ; ${JSON.stringify(b).slice(0, 200)}`}`);
    await db.close();
  }
  // Le ménage de la corbeille, sans aucun effacement : quelqu'un a supprimé ce dossier, il part à 90 jours, payé ou non, avec ses paiements et ses factures.
  for (const [nom, sql] of ETATS) {
    const db = await copier(propre);
    await db.exec(sql + `select recalculer_dossier('${d}');`);
    try { await db.exec(`delete from dossiers where id = '${d}';`); } catch (e) { ok(/rapproché d'une ligne de banque/.test(e.message), `ménage, ${nom} : la base refuse déjà de supprimer ce dossier`); await db.close(); continue; }
    const vieillir = (j) => db.exec(`update corbeille set supprime_le = now() - interval '${j} days'; update documents_historique set archive_le = now() - interval '${j} days'`);
    const menage = (k) => db.exec(`insert into dossiers (id, entite_id, ref, client_id) values ('${uid("A", 5290 + k)}', '${E}', 'ORDINAIRE${k}', '${C(1)}'); insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ('${E}', '${uid("A", 5290 + k)}', 'devis', '2026-11-01', '{}'); delete from dossiers where id = '${uid("A", 5290 + k)}';`);
    const la = async () => [(await q(db, "select 1 from corbeille where ligne->>'id' = $1", [d])).length, (await q(db, "select 1 from documents_historique where dossier_id = $1", [d])).length, (await q(db, "select 1 from fichiers_a_effacer where chemin like $1", [`%/${d}/%`])).length];
    await db.exec(`insert into documents_historique (document_id, entite_id, dossier_id, action, ligne, archive_le) values (gen_random_uuid(), '${E}', '${d}', 'update', '{"type": "facture", "contenu": {}}', now() - interval '120 days')`);
    const aLui = (await q(db, "select 1 from storage.objects where name like $1", [`%/${d}/%`])).length, aux = (await q(db, "select 1 from fichiers_a_effacer")).length;
    const depart0 = await la();
    await vieillir(89); await menage(0);
    const a89 = await la();
    if (nom === "facture émise et soldée") {
      const x = await copier(db), r = await sous(x, O.A.admin, "select restaurer_dossier(id) from corbeille where ligne->>'id' = $1", [d]);
      ok(r.ok && (await q(x, "select 1 from documents where dossier_id = $1 and type = 'facture'", [d])).length === 1 && (await q(x, "select 1 from paiements where dossier_id = $1", [d])).length === 1, `à 89 jours il se restaure, avec sa facture et son paiement${r.ok ? "" : ` : ${r.err}`}`);
      await x.close();
    }
    await vieillir(91); await menage(1);
    const a91 = await la();
    ok(aLui > 0 && JSON.stringify(a89) === JSON.stringify(depart0) && a91.join() === `0,0,${aLui}` && (await q(db, "select 1 from fichiers_a_effacer")).length === aux + aLui, `ménage, ${nom} : entier à 89 jours, parti à 91 avec les anciennes versions de ses documents et ses ${aLui} fichiers, ceux-là seulement${a91.join() === `0,0,${aLui}` ? "" : ` ; ${JSON.stringify([depart0, a89, a91])}`}`);
    await db.close();
  }
  await propre.close();
});

// ---------- 5 quater. Écriture du nom × longueur × endroit ----------
console.log("== Chaque écriture d'un nom est retirée ou montrée, jamais tue, jamais un refus ==");
await bloc(async () => {
  const NOMS = [["Zélia", "Quartefleur"], ["Li", "Wu"], ["An", "Vo"], ["민수", "김"], ["지훈민", "남궁상"], ["สำราญ", "บุญมี"], ["小明", "欧阳"], [null, "欧阳小明"], [null, "Passavant"], ["Thị Hương", "Nguyễn"], ["Иван", "Петров"], ["Σοφία", "Παππάς"], ["محمد", "العربي"], ["Zoé", "Müller", ["Zoe Mueller", "ZOE MUELLER"]], ["Ève", "Lœuillet", ["Eve Loeuillet"]], ["Sean", "O'Brien", ["Sean OBRIEN", "Sean O’Brien"]]];
  const FORMES = [["tel quel", (p, n) => [p, n].filter(Boolean).join(" ")], ["formulaire, nom d'abord", (p, n) => (p ? `Nom : ${n}\nPrénom : ${p}` : `Nom : ${n}`)], ["formulaire anglais", (p, n) => (p ? `First name: ${p}\nLast name: ${n}` : `Last name: ${n}`)], ["en capitales, nom d'abord", (p, n) => [n, p].filter(Boolean).join(" ").toUpperCase()],
    ["JSON dans un texte", (p, n) => JSON.stringify({ nom: n, prenom: p || undefined })]];
  const fondre = (t) => t.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replaceAll("œ", "oe").replace(/[^\p{L}\p{N}]/gu, "");
  const cite = (t, p, n) => [n, n.normalize("NFC").replace(/ü/g, "ue")].some((x) => fondre(t).includes(fondre(x))) && (!p || fondre(t).includes(fondre(p)));
  for (const [p, n, autres = []] of NOMS) {
    const db = await copier(origine), moi = uid("A", 8300), lignes = {};
    let k = 0;
    const poser = async (t, sql, id, lire) => { lignes[`${t}:${id}`] = lire; await db.exec(sql); };
    await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${moi}', '${O.A.e1}', ${p ? lit(p) : "null"}, ${lit(n)}, '+447700900444')`);
    const textes = [...FORMES.map(([f, g]) => [f, g(p, n)]), ...autres.map((x) => [x, x])];
    for (const [forme, t] of textes) {
      const a = uid("A", 8310 + k), b = uid("A", 8340 + k), c = uid("A", 8370 + k); k++;
      const phrase = `Bonjour Odette, voici :\n${t}\nà bientôt`;
      await poser("taches", `insert into taches (id, entite_id, titre) values ('${a}', '${O.A.e1}', ${lit(phrase)})`, a, () => q(db, "select titre t from taches where id = $1", [a]));
      await poser("whatsapp_messages", `set session_replication_role = replica; insert into whatsapp_messages (id, conversation_id, sens, origine, type, texte, envoye_le) values ('${b}', '${V(1)}', 'entrant', 'client', 'text', ${lit(phrase)}, now()); set session_replication_role = origin;`, b, () => q(db, "select texte t from whatsapp_messages where id = $1", [b]));
      await poser("agent_messages", `set session_replication_role = replica; insert into agent_messages (id, conversation_id, role, contenu) overriding system value values (${80000 + k}, '${idDe("agent_conversations", "A", 1)}', 'user', ${lit([{ type: "text", text: phrase }])}); set session_replication_role = origin;`.replace("(80", "(80"), String(80000 + k), () => q(db, "select contenu #>> '{0,text}' t from agent_messages where id = $1", [80000 + k]));
    }
    const restent = async () => { const l = []; for (const [cle, lire] of Object.entries(lignes)) { const t = (await lire())[0]?.t; if (t === undefined) continue; if (cite(t, p, n)) l.push([cle, t]); else if (!/Bonjour Odette/.test(t) || !/bientôt/.test(t)) l.push([cle, `PHRASE PERDUE ${t}`]); } return l; };
    const temoin = (await restent()).length;
    const essai = await effacer(db, { clients: [moi] });
    const image = await db.dumpDataDir();
    const b1 = await effacer(db, { clients: [moi], essai: false, jeton: essai.jeton });
    const r1 = await restent(), dits = new Set((essai.mentions || []).map((m) => m.cle)), enAttente = (essai.candidats || []).reduce((s, c) => s + c.n, 0);
    const tus = r1.filter(([cle, t]) => !dits.has(cle) || /PHRASE PERDUE/.test(t));
    ok(temoin === Object.keys(lignes).length && b1.recu && (tus.length === 0 || (enAttente >= tus.length && !tus.some(([, t]) => /PERDUE/.test(t)))), `${[p, n].filter(Boolean).join(" ")} : ${temoin} lignes, ${temoin - r1.length} nettoyées, ${r1.length} montrées ou à confirmer (${enAttente})${b1.recu ? "" : ` ; ${JSON.stringify(essai).slice(0, 300)}`}${tus.length && enAttente < tus.length ? ` ; TUES ${JSON.stringify(tus).slice(0, 400)}` : ""}`);
    // Tout confirmé et tout coché : plus rien, et la phrase d'Odette tient.
    const db2 = new PGlite({ loadDataDir: image }), noms = (essai.candidats || []).map((c) => c.nom);
    const e2 = await effacer(db2, { clients: [moi], noms }), b2 = await effacer(db2, { clients: [moi], noms, essai: false, jeton: e2.jeton, choix: { retirer: (e2.mentions || []).map((m) => m.cle) } });
    const l2 = []; for (const cle of Object.keys(lignes)) { const [t, id] = cle.split(":"); const x = (await q(db2, `select ${t === "taches" ? "titre" : t === "agent_messages" ? "contenu #>> '{0,text}'" : "texte"} t from ${t} where id = $1`, [t === "agent_messages" ? Number(id) : id]))[0].t; if (cite(x, p, n) || !/Bonjour Odette/.test(x) || !/bientôt/.test(x)) l2.push(x); }
    ok(b2.recu && !l2.length && JSON.stringify(b2.decisions.laisses) === "{}", `… confirmé et coché : plus aucune, la phrase autour tient${l2.length || !b2.recu ? ` ; ${JSON.stringify(l2).slice(0, 400)} ${JSON.stringify(b2.decisions || b2).slice(0, 200)}` : ""}`);
    await db.close(); await db2.close();
  }
});
await bloc(async () => {
  // Ce que le contrôle final trouve et que la passe ne sait pas lire : retiré quand même, la phrase tient.
  const db = await copier(origine);
  await db.exec(tache(8400, "Tél. 07 - - - 700 - - - 900 - - - 123 le soir") + `update imports_lignes set valeurs = '["Zélie", "Quartefeuille", "Lausanne"]' where ctid in (select ctid from imports_lignes y where y::text like '%${PREFIXE.A}%Marchandisse%' limit 1); insert into taches (id, entite_id, titre, description) values ('${uid("A", 8401)}', '${O.A.e1}', 'Appeler Zélie', 'Quartefeuille est aussi un village')`);
  const b = await effacerVraiment(db, { clients: [C(0)] });
  ok(b.recu && (await titre(db, 8400)) === "Tél. [effacé] le soir" && (await q(db, "select 1 from imports_lignes where valeurs = '[\"…\", \"[effacé]\", \"Lausanne\"]'")).length === 1, `numéro aux longs séparateurs, tableau JSON : retirés${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}`);
  ok((await titre(db, 8401)) === "Appeler Zélie", "un nom à cheval sur deux colonnes n'en est pas un : la ligne ne bouge pas, elle est seulement montrée");
  ok(b.decisions && JSON.stringify(b.decisions.laisses) === "{}" && b.decisions.retirees === 2, "deux lignes retirées après le contrôle final, rien de laissé");
  const bc = (p) => Object.fromEntries(Object.entries(p).map(([t, l]) => [t, l.filter((x) => x.includes(PREFIXE.B) || x.includes(PREFIXE.C))]));
  ok(JSON.stringify(bc(await photo(db))) === JSON.stringify(bc(depart)), "les agences B et C, dont les lignes d'import ont la même empreinte, sont identiques");
});
await bloc(async () => {
  // L'accompagnante du voyage en cours d'une autre : elle est effacée, son nom attend là où il sert.
  const db = await copier(origine);
  await db.exec(`set session_replication_role = replica; update dossiers set date_retour = current_date + 5, notes = 'avec Zélie Quartefeuille' where id = '${D(1)}'; set session_replication_role = origin;`);
  const e = await effacer(db, { clients: [C(0)] });
  const m = e.mentions?.find((x) => x.avis === "voyage");
  ok(e.jeton && m?.cle === `dossiers:${D(1)}` && m.ref === "D-A-1" && /avec Zélie Quartefeuille/.test(m.extrait), `citée dans un voyage en cours : montrée avec la référence, l'effacement reste possible${m ? "" : ` : ${JSON.stringify(e).slice(0, 300)}`}`);
  const image = await db.dumpDataDir();
  await effacer(db, { clients: [C(0)], essai: false, jeton: e.jeton });
  ok((await q(db, "select notes from dossiers where id = $1", [D(1)]))[0].notes === "avec Zélie Quartefeuille", "gardée par défaut : le voyage de l'autre ne perd rien");
  const db2 = new PGlite({ loadDataDir: image });
  const b2 = await effacer(db2, { clients: [C(0)], essai: false, jeton: e.jeton, choix: { retirer: [m.cle] } });
  ok(b2.recu && (await q(db2, "select notes from dossiers where id = $1", [D(1)]))[0].notes === "avec [effacé]", "cochée : retirée, avec le jeton du même aperçu");
  // Une ligne sûre peut aussi se garder.
  const g = await copier(origine);
  await g.exec(tache(8410, "Zélie Quartefeuille, ma sœur"));
  const choix = { garder: [`taches:${uid("A", 8410)}`] }, bg = await effacerVraiment(g, { clients: [C(0)], choix });
  ok(bg.recu && (await titre(g, 8410)) === "Zélie Quartefeuille, ma sœur" && bg.decisions.gardees >= 1, "une ligne qu'on choisit de garder reste, et elle est comptée");
});

console.log("== Fichiers oubliés, fiches fusionnées, profils sans lettres ==");
await bloc(async () => {
  const db = await copier(origine);
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [D(0)]);
  await db.exec(`${partiAvant(D(0))} insert into storage.objects (bucket_id, name) values ('pieces', '${O.A.e1}/modeles/conditions.pdf')`);
  const b = await effacerVraiment(db, { clients: [C(0)] });
  const f = (await q(db, "select chemin from fichiers_a_effacer where seau = 'pieces' order by 1")).map((x) => x.chemin);
  ok(b.recu && f.length === 2 && f.every((x) => x.includes(D(0))), `passeport d'un de ses dossiers, supprimé et sorti de la corbeille : en file (${f.length})`);
  ok(!f.some((x) => /modeles/.test(x)) && (await viderFichiers(db)).bilan.restent === 0, "un fichier qui n'est pas rangé sous un dossier ne bouge pas, la file se vide");
});
await bloc(async () => {
  // La fusion range le second numéro dans les notes et supprime l'autre fiche.
  const db = await copier(origine), C3 = uid("A", 8501), V3 = uid("A", 8502);
  await sous(db, O.A.admin, `insert into clients (id, entite_id, prenom, nom, telephone, email) values ('${C3}', '${O.A.e1}', 'Zette', 'Q.', '+33611111111', 'zq2@vieux.test')`);
  const fus = await sous(db, O.A.admin, "select fusionner_clients($1::uuid, $2::uuid)", [C(0), C3]);
  await db.exec(`insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${V3}', '${O.A.org}', '+33611111111', 'Zette 🌴'); insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) values ('${V3}', 'entrant', 'client', 'text', 'Voici mon passeport', now()); ${tache(8503, "Rappeler au 06 11 11 11 11 ou zq2@vieux.test")}`);
  const refus = await effacer(db, { clients: [C(0)] });
  ok(refus.refus === "autres_fiches" && refus.fiches.length === 1 && refus.fiches[0].id === V3 && refus.fiches[0].raisons.join() === "ancien_telephone", "une conversation à son ancien numéro, reliée à personne : la question est posée");
  const b = await effacerVraiment(db, { clients: [C(0)], conversations: [V3], noms: ["zq2@vieux.test"] });
  ok(fus.ok && b.recu && b.anciennes === 1 && !(await q(db, "select 1 from whatsapp_conversations where id = $1", [V3])).length && (await titre(db, 8503)) === "Rappeler au [effacé] ou [effacé]" && !(await q(db, "select 1 from journal where libelle ilike '%zette%' or details::text ilike '%zq2@%'")).length, `fiche née d'une fusion : second numéro, second e-mail, sa conversation et l'ancien nom au journal partent${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)} ${fus.err || ""}`}`);
});
await bloc(async () => {
  const db = await copier(origine), V4 = uid("A", 8600);
  await db.exec(`insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${V4}', '${O.A.org}', '+447700900333', '🌴🌴 ☀️🌊'); insert into whatsapp_conversations (organisation_id, telephone) select '${O.A.org}', '+4477009' || (10000 + g) from generate_series(1, 250) g; insert into whatsapp_conversations (organisation_id, telephone, nom) values ('${O.A.org}', '+447700900334', '🌴'); ${tache(8601, "Plage 🌴🌴 ☀️🌊 demain")}`);
  const b = await effacerVraiment(db, { conversations: [V4] });
  ok(b.recu && !(b.candidats || []).length && (await titre(db, 8601)) === "Plage 🌴🌴 ☀️🌊 demain" && (await q(db, "select count(*)::int n from whatsapp_conversations where organisation_id = $1", [O.A.org]))[0].n === 253, `un profil en emoji ne ressemble à personne : aucune question, 250 conversations sans nom intactes${b.recu ? "" : ` : ${b.refus} ${b.fiches?.length}`}`);
});

// ---------- 6. Droits ----------
console.log("== Droits ==");
await bloc(async () => {
  // Sans identifiant d'agence : « la mienne », jamais « toutes ». Les trois comptes qui ont le droit, dont une agence suspendue, qui doit pouvoir répondre à qui demande son effacement.
  const db = await copier(origine);
  await db.exec(`insert into fichiers_a_effacer (organisation_id, seau, chemin) values ${["A", "B", "C"].map((o) => `('${O[o].org}', 'pieces', '${O[o].e1}/f-${o}.pdf')`).join(", ")}; insert into effacements (organisation_id, genre) values ${["A", "B", "C"].map((o) => `('${O[o].org}', 'personne')`).join(", ")};
    create or replace function organisation_du_compte() returns uuid language sql stable security definer set search_path = public as $$ select organisation_id from profils where user_id = auth.uid() and actif $$;
    create or replace function administre_son_compte() returns boolean language sql stable security definer set search_path = public as $$ select coalesce((select super_admin from profils where user_id = auth.uid() and actif), false) $$;`);
  const appel = async (qui, f) => { const r = await sous(db, qui, `select ${f} r`, [], { garder: false }); return r.ok ? r.rows[0].r : r.code; };
  const seul = async (qui, o) => {
    const l = await appel(qui, "fichiers_a_vider(null)"), v = await appel(qui, "fichiers_vides('[]'::jsonb, null)"), e = await appel(qui, "effacements_faits(null)"), autre = O[o === "A" ? "B" : "A"].org;
    const refuse = await Promise.resolve([await appel(qui, `fichiers_a_vider('${autre}')`), await appel(qui, `fichiers_vides('[]'::jsonb, '${autre}')`), await appel(qui, `effacements_faits('${autre}')`)]);
    return { l: Array.isArray(l) && l.map((x) => x.chemin).join(), restent: v?.restent, n: e?.effacements?.length, attente: e?.fichiers_en_attente, refuse: refuse.join() };
  };
  const attendu = (o) => JSON.stringify({ l: `${O[o].e1}/f-${o}.pdf`, restent: 1, n: 1, attente: 1, refuse: "42501,42501,42501" });
  for (const o of ["A", "B"]) { const r = await seul(O[o].admin, o); ok(JSON.stringify(r) === attendu(o), `identifiant nul, administration de ${o} : son agence seule, une autre refusée${JSON.stringify(r) === attendu(o) ? "" : ` : ${JSON.stringify(r)}`}`); }
  // L'éditeur peut viser une agence nommée, mais un identifiant nul reste la sienne.
  const ed = await appel(O.C.admin, "fichiers_a_vider(null)");
  ok(Array.isArray(ed) && ed.map((x) => x.chemin).join() === `${O.C.e1}/f-C.pdf`, "identifiant nul, éditeur : son agence, pas toutes");
  for (const [nom, qui] of [["un employé", O.B.employe], ["un visiteur", null]]) ok((await Promise.resolve([await appel(qui, "fichiers_a_vider(null)"), await appel(qui, "fichiers_vides('[]'::jsonb, null)"), await appel(qui, "effacements_faits(null)")])).every((x) => x === "42501"), `identifiant nul, ${nom} : refusé`);
  // Suspendue (migration 251) : mon_organisation() est vide, le compte dit son agence.
  await db.exec("create or replace function mon_organisation() returns uuid language sql stable security definer set search_path = public as $$ select null::uuid $$");
  const s = await seul(O.B.admin, "B");
  ok(JSON.stringify(s) === attendu("B"), `identifiant nul, administration d'une agence suspendue : son agence seule, une autre refusée${JSON.stringify(s) === attendu("B") ? "" : ` : ${JSON.stringify(s)}`}`);
  ok((await appel(O.B.employe, "fichiers_a_vider(null)")) === "42501", "identifiant nul, employé d'une agence suspendue : refusé");
});
await bloc(async () => {
  const avant = JSON.stringify(await photo(origine));
  for (const [nom, qui] of [["un employé (tous les droits sur les clients)", O.A.employe], ["un compte sans accès", O.A.chauffeur], ["un visiteur", null]]) {
    const r = await effacer(origine, { clients: [C(0)], qui });
    ok(r.code === "42501", `${nom} : refusé`);
    ok(!(await sous(origine, qui, "select effacements_faits()")).ok && !(await sous(origine, qui, "select * from effacements")).ok && !(await sous(origine, qui, "select * from fichiers_a_effacer")).ok, `${nom} : ni le registre ni la file`);
  }
  ok((await effacer(origine, { clients: [C(0)], conversations: [V(0)], qui: O.B.admin })).code === "42501", "l'administration d'une autre agence : introuvable, rien de plus");
  for (const f of ["effacer_personne_interne('00000000-0000-0000-0000-000000000000','{}','{}','{}','{}','{}',null,null,null)", "rejouer_effacements()", "registre_effacements()", "eff_balayer('00000000-0000-0000-0000-000000000000','x','x',null,'{}',null)", "noter_effacement('00000000-0000-0000-0000-000000000000','personne','{}')"]) ok((await sous(origine, O.A.admin, `select ${f}`)).code === "42501", `${f.split("(")[0]} : fermée à l'administration`);
  await origine.exec(`begin; set local role authenticated; ${sub(O.A.admin)}; select set_config('gestion.effacement', 'oui', true);`);
  let fige = ""; try { await origine.query("update demandes_site set nom = 'x' where id = $1", [idDe("demandes_site", "A", 0)]); } catch (e) { fige = e.message; } await origine.exec("rollback");
  ok(/ne se modifie pas|permission/.test(fige), "poser la variable d'effacement à la main n'ouvre pas les demandes du site");
  const mauvais = await sous(origine, O.A.admin, "insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ($1, $2, 'x', $3)", [O.A.e1, D(1), `${O.A.e1}/${D(0)}/passeport-quartefeuille.pdf2`]);
  ok(/pas rangé dans ce dossier/.test(mauvais.err || ""), "une pièce jointe ne peut pas désigner le fichier d'un autre dossier");
  ok(JSON.stringify(await photo(origine)) === avant, "aucun de ces essais n'a rien écrit");
});

// ---------- 7. Un message qui arrive pendant l'effacement ----------
console.log("== Concurrence (à deux sessions : effacement-concurrence.sh) ==");
await bloc(async () => {
  const db = await copier(origine);
  const essai = await effacer(db, { clients: [C(0)] });
  await db.query("select whatsapp_ranger($1, $2, 'Zélie Quartefeuille', $3::jsonb)", [O.A.org, P.tel, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Encore moi", meta_id: "wamid.tard", envoye_le: new Date().toISOString() })]);
  ok((await effacer(db, { clients: [C(0)], essai: false, jeton: essai.jeton })).refus === "perime" && (await q(db, "select 1 from clients where id = $1", [C(0)])).length === 1, "un message arrivé après l'aperçu : rien n'est effacé, l'aperçu est à refaire");
  const b = await effacerVraiment(db, { clients: [C(0)] });
  await db.query("select whatsapp_ranger($1, $2, 'Zélie', $3::jsonb)", [O.A.org, P.tel, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Bonjour", meta_id: "wamid.apres", envoye_le: new Date().toISOString() })]);
  const c = await q(db, "select id, client_id, (select count(*)::int from whatsapp_messages m where m.conversation_id = c.id) n from whatsapp_conversations c where organisation_id = $1 and telephone = $2", [O.A.org, P.tel]);
  ok(b.recu && c.length === 1 && c[0].id !== V(0) && c[0].client_id === null && c[0].n === 1, "si elle réécrit ensuite, une conversation neuve s'ouvre avec ce seul message");
});

// ---------- 8. Sauvegarde, effacement, restauration, rejeu ----------
console.log("== Une sauvegarde restaurée ne fait pas revenir la personne ==");
// Comme le dit exploitation.md : à blanc, lire la liste, puis le même appel avec son jeton.
const aBlanc = async (db, registre) => (await q(db, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]))[0].r;
const rejouer = async (db, registre) => (await q(db, "select rejouer_effacements($1::jsonb, false, $2) r", [JSON.stringify(registre), (await aBlanc(db, registre)).jeton]))[0].r;
await bloc(async () => {
  const vivante = await copier(origine);
  await payer(vivante);
  const sauvegarde = await vivante.dumpDataDir();
  await effacerVraiment(vivante, { clients: [C(0)] });
  const registre = (await q(vivante, "select registre_effacements() r"))[0].r;
  const restauree = new PGlite({ loadDataDir: sauvegarde });
  const chezA = async () => balayer(Object.fromEntries(Object.entries(await photo(restauree)).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))])), ["fichiers_a_effacer", "storage.objects"]);
  ok(Object.keys(await chezA()).length > 38 && !(await q(restauree, "select 1 from effacements")).length, "témoin : la base restaurée contient de nouveau la personne, et son registre est vide");
  const avant = await photo(restauree);
  const r = await rejouer(restauree, registre);
  const reste = await chezA();
  ok(r.rejoues === 1 && Object.keys(reste).join() === "documents" && reste.documents.length === 1, `rejeu : il ne reste que la facture${Object.keys(reste).join() === "documents" ? "" : ` ; RESTE ${dire(reste)} ${JSON.stringify(r)}`}`);
  const d = differences(autres(avant), await photo(restauree));
  ok(!d.length, `rejeu : Odette et les autres agences identiques${d.length ? `, sauf ${d.join(", ")}` : ""}`);
  ok((await rejouer(restauree, registre)).rejoues === 0, "rejouer deux fois ne change plus rien");
  await viderFichiers(restauree);
  ok((await q(restauree, "select 1 from storage.objects where name like $1", [`%/${D(0)}/%`])).length === 0, "ses fichiers revenus sont remis dans la file et effacés");
  await restauree.close();

  // Une fiche fusionnée avant l'effacement : le journal garde son identifiant, le registre aussi.
  const ancienne = uid("A", 7100);
  const fusion = await copier(origine);
  await fusion.exec(`insert into clients (id, entite_id, prenom, nom) values ('${ancienne}', '${O.A.e1}', 'Zélie', 'Quartefeuille')`);
  const avantFusion = await fusion.dumpDataDir();
  await fusion.exec(`delete from clients where id = '${ancienne}'`);
  await effacerVraiment(fusion, { clients: [C(0), ancienne] });
  const registre2 = (await q(fusion, "select registre_effacements() r"))[0].r;
  ok(registre2[0].cibles.includes(ancienne), "le registre retient l'identifiant d'une fiche fusionnée avant l'effacement");
  const vieille = new PGlite({ loadDataDir: avantFusion });
  const r2 = await rejouer(vieille, registre2);
  ok(r2.ok && r2.rejoues === 1 && !(await q(vieille, "select 1 from clients where id = any ($1::uuid[])", [tab([ancienne, C(0)])])).length, "sauvegarde d'avant la fusion : les deux fiches repartent, par leur identifiant");
  await fusion.close(); await vieille.close();

  // La personne revient : nouvelle fiche, nouveau voyage, même nom et même numéro. La sauvegarde est d'après l'effacement.
  const revenue = async (db, jours = 3) => { await db.exec(`set session_replication_role = replica;
    insert into clients (id, entite_id, prenom, nom, telephone, email, notes) values ('${uid("A", 7110)}', '${O.A.e1}', 'Zélie', 'Quartefeuille', '${P.tel}', '${P.mail}', 'Zélie Quartefeuille revient');
    insert into dossiers (id, entite_id, ref, client_id, date_depart, date_retour, notes) values ('${uid("A", 7111)}', '${O.A.e1}', 'RETOUR-1', '${uid("A", 7110)}', current_date, current_date + ${jours}, 'Zélie Quartefeuille');
    insert into reservations (id, entite_id, dossier_id, libelle, date_service, montant_vente) values ('${uid("A", 7112)}', '${O.A.e1}', '${uid("A", 7111)}', 'Transfert Zélie Quartefeuille', current_date + 1, 500);
    insert into taches (id, entite_id, titre) values ('${uid("A", 7113)}', '${O.A.e1}', 'Accueillir Zélie Quartefeuille');
    insert into whatsapp_conversations (id, organisation_id, telephone, nom, client_id) select '${uid("A", 7114)}', '${O.A.org}', '${P.tel}', 'Zélie Quartefeuille', '${uid("A", 7110)}' where not exists (select 1 from whatsapp_conversations where organisation_id = '${O.A.org}' and telephone = '${P.tel}'); set session_replication_role = origin;`); };
  const retour = await copier(vivante);
  await retour.exec("update effacements set fait_le = now() - interval '150 days'");
  const registreVieux = (await q(retour, "select registre_effacements() r"))[0].r;
  await revenue(retour);
  const photoRetour = await photo(retour);
  const blanc = await aBlanc(retour, registreVieux);
  ok(blanc.essai && blanc.rejoues === 0 && blanc.liste.length === 1 && JSON.stringify(await photo(retour)) === JSON.stringify(photoRetour), `cliente revenue cinq mois après : à blanc, rien à refaire et rien d'écrit${blanc.rejoues ? ` : ${JSON.stringify(blanc.liste)}` : ""}`);
  const fin = await rejouer(retour, registreVieux);
  ok(fin.ok && fin.liste[0].etat === "deja_fait" && JSON.stringify(await photo(retour)) === JSON.stringify(photoRetour), "cliente revenue : sa nouvelle fiche, son voyage, sa conversation et ses textes sont identiques après le rejeu");
  await retour.close(); await vivante.close();

  // La sauvegarde est d'avant l'effacement et elle est revenue avant le rejeu : l'ancienne part, la nouvelle reste.
  const melange = new PGlite({ loadDataDir: sauvegarde });
  await melange.exec("set session_replication_role = replica; update clients set created_at = created_at - interval '200 days'; update whatsapp_conversations set created_at = created_at - interval '200 days'; update dossiers set created_at = created_at - interval '200 days'; update taches set created_at = created_at - interval '200 days'; set session_replication_role = origin;");
  const toutVieux = (await q(melange, "select table_name t, column_name c from information_schema.columns where table_schema = 'public' and data_type = 'timestamp with time zone' and column_name in ('created_at','cree_le','recu_le','envoye_le','propose_le','archive_le','supprime_le','le') and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')"));
  await melange.exec(`set session_replication_role = replica; ${toutVieux.map((x) => `update ${i(x.t)} set ${i(x.c)} = least(${i(x.c)}, now() - interval '200 days');`).join("\n")} set session_replication_role = origin;`);
  await revenue(melange);
  const idsNeufs = [7110, 7111, 7112, 7113].map((n) => uid("A", n));
  const neuf = async () => JSON.stringify(Object.entries(await photo(melange)).flatMap(([t, l]) => (["clients", "dossiers", "reservations", "taches"].includes(t) ? l.filter((x) => idsNeufs.some((y) => x.includes(`"id": "${y}"`))) : [])));
  const avantNeuf = await neuf();
  const rm = await rejouer(melange, registreVieux);
  ok(rm.rejoues === 1 && avantNeuf.length > 500 && (await neuf()) === avantNeuf && !(await q(melange, "select 1 from clients where id = $1 and prenom is not null", [C(0)])).length, `ancienne fiche revenue avec la sauvegarde, nouvelle fiche créée depuis : la première part, la seconde est intacte${rm.rejoues === 1 ? "" : ` : ${JSON.stringify(rm.liste).slice(0, 400)}`}`);

  await melange.close();
  // Un nouveau dossier sur l'ancienne fiche restaurée : quelqu'un doit regarder.
  const doute = new PGlite({ loadDataDir: sauvegarde });
  await doute.exec(`set session_replication_role = replica; insert into dossiers (entite_id, ref, client_id, date_depart, date_retour, created_at) values ('${O.A.e1}', 'NEUF-1', '${C(0)}', current_date, current_date + 4, now()); set session_replication_role = origin;`);
  const avantDoute = JSON.stringify((await photo(doute)).clients);
  const rd = await rejouer(doute, registre);
  ok(rd.ok === false && rd.liste[0].etat === "a_revoir" && rd.liste[0].dossiers.some((x) => x.ref === "NEUF-1") && JSON.stringify((await photo(doute)).clients) === avantDoute, "un voyage en cours sur l'ancienne fiche : « à revoir » avec sa référence, rien n'est effacé");

  await doute.close();
  // Numéro partagé par un couple, l'autre déclaré distinct, puis une seconde fiche à l'autre dans l'autre entreprise.
  const couple = await copier(origine);
  await couple.exec(`update clients set telephone = '${P.tel}' where id = '${C(1)}'`);
  await effacerVraiment(couple, { clients: [C(0)], distincts: [C(1)] });
  await couple.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${uid("A", 7120)}', '${O.A.e2}', 'Odette', 'Marchandisse', '${P.tel}')`);
  const photoCouple = JSON.stringify((await photo(couple)).clients);
  await rejouer(couple, (await q(couple, "select registre_effacements() r"))[0].r);
  ok(JSON.stringify((await photo(couple)).clients) === photoCouple, "numéro partagé : la seconde fiche de l'autre personne reste au rejeu");

  await couple.close();
  // La personne est partie en entier et rien n'a été restauré : le rejeu le dit, au lieu de récrire son journal à chaque passage.
  const partie = await copier(origine);
  await effacerVraiment(partie, { clients: [C(0)] });
  const photoPartie = JSON.stringify(await photo(partie));
  const rp = await rejouer(partie, (await q(partie, "select registre_effacements() r"))[0].r);
  ok(rp.ok && rp.liste[0].etat === "deja_fait" && JSON.stringify(await photo(partie)) === photoPartie, `effacée en entier, rien de restauré : « déjà fait », rien ne bouge${rp.liste[0].etat === "deja_fait" ? "" : ` : ${JSON.stringify(rp.liste[0]).slice(0, 200)}`}`);

  await partie.close();
  // Sans jeton, avec un vieux jeton : rien.
  const nu = new PGlite({ loadDataDir: sauvegarde });
  const avantNu = JSON.stringify(await photo(nu));
  let refuse = 0;
  for (const [a, b] of [["false", "null"], ["false", `'${"0".repeat(32)}'`]]) try { await q(nu, `select rejouer_effacements($1::jsonb, ${a}, ${b})`, [JSON.stringify(registre)]); } catch { refuse++; }
  ok(refuse === 2 && JSON.stringify(await photo(nu)) === avantNu, "le rejeu ne s'exécute qu'avec le jeton de sa liste à blanc");
  // Effacement saisi sans fiche ni ancien identifiant : le registre ne peut rien refaire, il le dit.
  const sans = (await rejouer(nu, [{ ...registre[0], id: uid("A", 7130), cibles: [] }]));
  ok(sans.ok === false && sans.liste.some((x) => x.etat === "sans_cible"), "un effacement sans identifiant interne est signalé, à refaire à la main");
});

// ---------- 9. Retour arrière ----------
console.log("== Un effacement ne touche que ce qui est à elle au moment où il se fait ==");
await bloc(async () => {
  // Le numéro de Basile, saisi un jour par erreur sur la fiche de Zélie puis corrigé ; noté à la main ; ou réattribué à Basile depuis.
  const VB = uid("A", 8700), NB = "+447700900888";
  const basile = (nom = "'Basile Tournemine'") => `insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${VB}', '${O.A.org}', '${NB}', ${nom}); insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) values ('${VB}', 'entrant', 'client', 'text', 'Mon passeport, Basile', now());
    insert into storage.objects (bucket_id, name) values ('whatsapp', '${O.A.org}/${VB}/passeport.jpg'); set session_replication_role = replica; insert into demandes_site select (jsonb_populate_record(d, '${JSON.stringify({ id: uid("A", 8701), nom: "Basile Tournemine", telephone: NB, ref: "REF-BASILE" })}')).* from demandes_site d where id = '${idDe("demandes_site", "A", 1)}'; set session_replication_role = origin; ${tache(8702, "Rappeler Basile au 07700 900 888")}`;
  const aBasile = async (db) => JSON.stringify([await q(db, "select id, nom, telephone, client_id from whatsapp_conversations where id = $1", [VB]), await q(db, "select texte from whatsapp_messages where conversation_id = $1", [VB]), await q(db, "select * from demandes_site where id = $1", [uid("A", 8701)]), await titre(db, 8702), await q(db, "select 1 from fichiers_a_effacer where chemin like $1", [`%${VB}%`])]);
  for (const [cas, pose, raison] of [["corrigé sur sa fiche", `update clients set telephone = '${NB}' where id = '${C(0)}'; update clients set telephone = '${P.tel}' where id = '${C(0)}';`, "ancien_telephone"], ["noté « Autre téléphone » à la main", `update clients set notes = 'Autre téléphone : ${NB}' where id = '${C(0)}';`, "ancien_telephone"], ["réattribué depuis", `update clients set telephone = '${NB}' where id = '${C(0)}';`, "telephone"]]) {
    const db = await copier(origine);
    await db.exec(pose + basile());
    const avant = await aBasile(db), e1 = await effacer(db, { clients: [C(0)] });
    ok(e1.refus === "autres_fiches" && e1.fiches.length === 1 && e1.fiches[0].id === VB && e1.fiches[0].raisons.join() === raison, `numéro ${cas} : la conversation de Basile est une question, jamais prise d'office${e1.refus ? "" : ` : ${JSON.stringify(e1).slice(0, 200)}`}`);
    const e2 = await effacer(db, { clients: [C(0)], distincts: [VB] }), b = await effacer(db, { clients: [C(0)], distincts: [VB], essai: false, jeton: e2.jeton });
    ok(b.recu && (await aBasile(db)) === avant && !e2.candidats.some((c) => c.nom === NB) && !(await q(db, "select 1 from clients where id = $1 and prenom is not null", [C(0)])).length, `… « quelqu'un d'autre » : Zélie part, la conversation, le passeport, la demande et le rappel de Basile sont identiques${b.recu ? "" : ` : ${JSON.stringify(e2).slice(0, 300)}`}`);
    await viderFichiers(db);
    ok((await q(db, "select 1 from storage.objects where name like $1", [`%/${VB}/%`])).length === 1, "… et son fichier est toujours au stockage");
    await db.close();
  }
  // Sans conversation de Basile, son numéro est dans les textes : un ancien numéro ne s'y retire pas sans un oui, une demande du site à un autre nom non plus.
  const db = await copier(origine);
  await db.exec(`update clients set telephone = '${NB}' where id = '${C(0)}'; ${basile()} delete from whatsapp_conversations where id = '${VB}';`);
  const e = await effacer(db, { clients: [C(0)] }), m = e.mentions?.find((x) => x.avis === "numero"), image = await db.dumpDataDir();
  ok(m?.cle === `demandes_site:${uid("A", 8701)}` && e.mentions_n.numero === 1 && /Basile Tournemine/.test(m.extrait), `une demande du site à son numéro et au nom d'un autre : montrée avec ce nom, décochée${m ? "" : ` : ${JSON.stringify(e).slice(0, 300)}`}`);
  await effacer(db, { clients: [C(0)], essai: false, jeton: e.jeton });
  ok((await q(db, "select telephone from demandes_site where id = $1", [uid("A", 8701)]))[0]?.telephone === NB, "… gardée telle quelle");
  const db2 = new PGlite({ loadDataDir: image });
  const b2 = await effacer(db2, { clients: [C(0)], essai: false, jeton: e.jeton, choix: { retirer: [m?.cle] } });
  ok(b2.recu && !(await q(db2, "select 1 from demandes_site where id = $1", [uid("A", 8701)])).length, "… cochée : supprimée");
});
await bloc(async () => {
  // L'outil relie lui-même un message entrant à la fiche qui porte ce numéro : ce lien ne dit pas plus que le numéro.
  const U = uid("A", 8800), N1 = "+447700900650", N2 = "+447700900651";
  for (const [cas, profil, corrige, question] of [["numéro faux, puis corrigé", "Basile Tournemine", true, true], ["numéro réattribué", "Basile Tournemine", false, true], ["numéro du mari, même nom de famille", "Paul Passavant", false, true], ["profil réduit au nom de famille", "Passavant", false, true], ["sans nom de profil, numéro corrigé", null, true, true],
    ["nom voisin", "Ursula Passavant", false, true], ["son prénom seul, numéro corrigé", "Ursule", true, true], ["son propre profil", "ursule 🌸", false, false], ["son propre profil, numéro changé depuis", "Ursule Passavant", true, false], ["sans nom de profil, son numéro", null, false, false]]) {
    const db = await copier(origine);
    await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${O.A.e1}', 'Ursule', 'Passavant', '${N1}')`);
    await db.query("select whatsapp_ranger($1, $2, $3, $4::jsonb)", [O.A.org, N1, profil, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Mon passeport", meta_id: "wamid.lien", envoye_le: new Date().toISOString() })]);
    const w = (await q(db, "select id, client_id from whatsapp_conversations where telephone = $1", [N1]))[0];
    await db.exec(`${corrige ? `update clients set telephone = '${N2}' where id = '${U}';` : ""} ${tache(8801, "Rappeler le 07700 900 650")}`);
    const e = await effacer(db, { clients: [U] });
    if (!question) { ok(w.client_id === U && e.jeton && e.conversations?.length === 1 && e.conversations[0].telephone === N1 && e.conversations[0].n === 1, `reliée d'office, ${cas} : part sans question, et l'aperçu la nomme${e.jeton ? "" : ` : ${JSON.stringify(e).slice(0, 200)}`}`); await db.close(); continue; }
    ok(w.client_id === U && e.refus === "autres_fiches" && e.fiches.length === 1 && e.fiches[0].id === w.id && e.fiches[0].raisons.includes("reliee"), `reliée d'office, ${cas} : c'est une question${e.refus ? "" : ` : ${JSON.stringify(e).slice(0, 200)}`}`);
    const image = await db.dumpDataDir(), b = await effacerVraiment(db, { clients: [U], distincts: [w.id] });
    const la = await q(db, "select w.nom, w.client_id, (select count(*)::int from whatsapp_messages m where m.conversation_id = w.id) n from whatsapp_conversations w where w.id = $1", [w.id]);
    ok(b.recu && la.length === 1 && la[0].n === 1 && la[0].nom === profil && la[0].client_id === null && (await titre(db, 8801)) === "Rappeler le 07700 900 650" && !(await q(db, "select 1 from clients where id = $1", [U])).length, `… « quelqu'un d'autre » : conversation, message et numéro gardés, le lien ôté, Ursule effacée${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`} ${JSON.stringify(la)}`);
    // Une sauvegarde d'avant l'effacement, puis le rejeu : toujours gardée.
    const db2 = new PGlite({ loadDataDir: image }), reg = (await q(db, "select registre_effacements() r"))[0].r;
    await rejouer(db2, reg);
    ok((await q(db2, "select 1 from whatsapp_messages where conversation_id = $1", [w.id])).length === 1 && !(await q(db2, "select 1 from clients where id = $1", [U])).length, "… gardée aussi au rejeu");
    if (corrige && profil) { const db3 = new PGlite({ loadDataDir: image }), m = await effacerVraiment(db3, { clients: [U], conversations: [w.id] }); ok(m.recu && !(await q(db3, "select 1 from whatsapp_conversations where id = $1", [w.id])).length, "… « la même personne » : elle part"); await db3.close(); }
    await db.close(); await db2.close();
  }
  // Demandes du site au même numéro : un mot commun ne suffit pas (R451-28).
  const db = await copier(origine), noms = [["Paul Souza", "reste"], ["Paul de Vries", "reste"], ["Marie Curie", "reste"], ["Souza", "reste"], ["de Souza Marie", "part"], ["marie", "reste"]];
  await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${O.A.e1}', 'Marie', 'de Souza', '${N1}'); set session_replication_role = replica; ${noms.map(([n], k) => `insert into demandes_site select (jsonb_populate_record(d, '${JSON.stringify({ id: uid("A", 8810 + k), nom: n, telephone: N1, ref: `SZ${k}`, dossier_id: null })}')).* from demandes_site d where id = '${idDe("demandes_site", "A", 1)}';`).join("")} set session_replication_role = origin;`);
  const b = await effacerVraiment(db, { clients: [U] }), restent = (await q(db, "select nom from demandes_site where ref like 'SZ%' order by ref")).map((x) => x.nom);
  ok(b.recu && JSON.stringify(restent) === JSON.stringify(noms.filter((x) => x[1] === "reste").map((x) => x[0])) && b.mentions_n.numero === 5, `demandes du site à son numéro : seules celles à son nom partent (restent ${restent.join(", ")})${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`}`);
  // Une fiche déjà supprimée au même numéro : le mari, une particule commune, et la sienne (R451-29).
  for (const [p, n, p2, n2, sienne] of [["Ursule", "Passavant", "Paul", "Passavant", false], ["Marie", "van der Berg", "Paul", "van Dijk", false], ["Ursule", "Passavant", "Ursule", "Passavant Martin", true], [null, "Passavant", "Paul", "Passavant", false], [null, "de Souza", "Paul", "de Souza", false], ["Ursule", "Passavant", "Paul et Ursule", "Passavant", false]]) {
    const x = await copier(origine), M = uid("A", 8830), DM = uid("A", 8831), f = `${O.A.e1}/${DM}/${uid("A", 8832)}-passeport.pdf`;
    await sous(x, O.A.admin, `insert into clients (id, entite_id, prenom, nom, telephone) values ('${M}', '${O.A.e1}', '${p2}', '${n2}', '+447700900652')`);
    await sous(x, O.A.admin, `update clients set telephone = '${N1}', email = 'couple@exemple.test' where id = '${M}'`);
    await x.exec(`insert into dossiers (id, entite_id, ref, client_id) values ('${DM}', '${O.A.e1}', 'MARI', '${M}'); insert into storage.objects (bucket_id, name) values ('pieces', '${f}'); delete from dossiers where id = '${DM}'; ${partiAvant(DM)}`);
    await sous(x, O.A.admin, `delete from clients where id = '${M}'`);
    await x.exec(`insert into clients (id, entite_id, prenom, nom, telephone, email) values ('${U}', '${O.A.e1}', ${p ? lit(p) : "null"}, '${n}', '${N1}', 'couple@exemple.test')`);
    const e0 = await effacer(x, { clients: [U] });
    ok(sienne ? !!e0.jeton : e0.refus === "autres_fiches" && e0.fiches.length === 1 && e0.fiches[0].genre === "supprimee" && e0.fiches[0].nom === `${p2} ${n2}`, `… ${sienne ? "même nom et même numéro : sans question" : "c'est une question, avec son nom"}`);
    const y = await effacerVraiment(x, { clients: [U], distincts: sienne ? [] : [M] });
    ok(y.recu && y.anciennes === (sienne ? 1 : 0) && ((await q(x, "select 1 from fichiers_a_effacer where chemin = $1", [f])).length === 1) === sienne, `fiche supprimée au même numéro et à la même adresse, « ${p2} ${n2} » pour « ${[p, n].filter(Boolean).join(" ")} » : ${sienne ? "la sienne, son passeport part" : "pas elle, le passeport reste"}${y.recu ? "" : ` : ${JSON.stringify(y).slice(0, 200)}`}`);
    await x.close();
  }
});
await bloc(async () => {
  // Une homonyme dont la fiche a déjà été supprimée, avec un autre numéro : son dossier payé en corbeille et son passeport (R451-B33).
  const db = await copier(origine), U = uid("A", 8840), H = uid("A", 8841), DH = uid("A", 8842), f = `${O.A.e1}/${DH}/${uid("A", 8843)}-passeport.pdf`;
  await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${O.A.e1}', 'Ursule', 'Passavant', '+447700900650'), ('${H}', '${O.A.e1}', 'Ursule', 'Passavant', '+447700900770');
    insert into dossiers (id, entite_id, ref, client_id, notes) values ('${DH}', '${O.A.e1}', 'HOMO', '${H}', 'Allergique aux arachides'); insert into paiements (entite_id, dossier_id, date, montant) values ('${O.A.e1}', '${DH}', '2026-03-01', 2500); insert into storage.objects (bucket_id, name) values ('pieces', '${f}');`);
  await sous(db, O.A.admin, "update clients set telephone = '+447700900771' where id = $1", [H]);
  await db.exec(`delete from dossiers where id = '${DH}'; update corbeille set supprime_le = now() - interval '120 days' where ligne ->> 'id' = '${DH}';`);
  // Passé 90 jours, la fiche de son client peut être supprimée (migration 22).
  await db.exec(`set session_replication_role = replica; delete from clients where id = '${H}'; set session_replication_role = origin;`);
  const etat = async (x) => JSON.stringify([await q(x, "select ligne, liees from corbeille where ligne ->> 'id' = $1", [DH]), await q(x, "select 1 from fichiers_a_effacer where chemin = $1", [f]), await q(x, "select libelle, details from journal where cible = any ($1) order by id", [[H, DH]])]);
  const avant = await etat(db), e = await effacer(db, { clients: [U] }), image = await db.dumpDataDir();
  ok(e.refus === "autres_fiches" && e.fiches.length === 1 && e.fiches[0].id === H && e.fiches[0].genre === "supprimee" && e.fiches[0].telephone === "+447700900771" && !!e.fiches[0].supprimee_le && e.fiches[0].raisons.join() === "nom", `homonyme déjà supprimée, autre numéro : c'est une question, avec son dernier numéro et sa date${e.refus ? "" : ` : ${JSON.stringify(e).slice(0, 200)}`}`);
  const b = await effacerVraiment(db, { clients: [U], distincts: [H] });
  ok(b.recu && (await etat(db)) === avant && b.homonymes === 1, `… « quelqu'un d'autre » : son dossier en corbeille, ses notes, son passeport et son journal sont identiques${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`}`);
  const db2 = new PGlite({ loadDataDir: image }), m = await effacerVraiment(db2, { clients: [U, H] });
  ok(m.recu && m.anciennes === 1 && (await q(db2, "select 1 from fichiers_a_effacer where chemin = $1", [f])).length === 1 && !/arachides/.test(await etat(db2)) && !/2500/.test(await etat(db2)) && m.efface.corbeille === 1, `… « la même personne » : son dossier supprimé part en entier avec son passeport${m.recu ? "" : ` : ${JSON.stringify(m).slice(0, 200)}`}`);
  // Le rejeu suit la même réponse.
  const db3 = new PGlite({ loadDataDir: image });
  await rejouer(db3, (await q(db, "select registre_effacements() r"))[0].r);
  ok((await etat(db3)) === avant, "… et le rejeu garde aussi la réponse");
});
await bloc(async () => {
  // Le ménage de la corbeille ne relit que celle de l'agence, et par index (R451-B32).
  const db = await copier(origine);
  await db.exec(`set session_replication_role = replica; insert into corbeille (entite_id, table_name, ligne, liees, supprime_le) select e, 'dossiers', jsonb_build_object('id', gen_random_uuid(), 'ref', 'G' || g, 'client_id', gen_random_uuid()), jsonb_build_object('paiements', case when g % 2 = 0 then '[{"montant": 10}]' else '[]' end::jsonb), now() - interval '60 days' from generate_series(1, 2000) g, (values ('${O.A.e1}'::uuid), ('${O.B.e1}'::uuid)) v(e);
    insert into documents_historique (document_id, entite_id, dossier_id, action, ligne, archive_le) select gen_random_uuid(), c.entite_id, (c.ligne ->> 'id')::uuid, 'delete', '{"type": "facture", "contenu": {"lignes": []}}', now() - interval '60 days' from corbeille c, generate_series(1, 3) where c.ligne ->> 'ref' like 'G%' and c.liees -> 'paiements' = '[]'; set session_replication_role = origin; analyze;`);
  const n = async (e) => (await q(db, "select count(*)::int n from corbeille where entite_id = $1 and ligne ->> 'ref' like 'G%'", [e]))[0].n;
  await db.exec(`insert into dossiers (id, entite_id, ref, client_id) values ('${uid("A", 8850)}', '${O.A.e1}', 'ORDINAIRE', '${C(1)}')`);
  const t = Date.now(); await db.exec(`delete from dossiers where id = '${uid("A", 8850)}'`); const ms = Date.now() - t;
  ok((await n(O.A.e1)) === 2000 && ms < 900, `2 000 dossiers en corbeille par agence et 12 000 copies de factures : supprimer un dossier prend ${ms} ms`);
  await db.exec(`update corbeille set supprime_le = now() - interval '91 days' where ligne ->> 'ref' like 'G%'; insert into dossiers (id, entite_id, ref, client_id) values ('${uid("A", 8851)}', '${O.A.e1}', 'ORDINAIRE', '${C(1)}'); delete from dossiers where id = '${uid("A", 8851)}';`);
  ok((await n(O.A.e1)) === 0 && (await n(O.B.e1)) === 2000, "à 91 jours ils partent au ménage suivant de leur agence, pas à celui d'une autre");
});
const netsCopies = (ids) => `insert into documents_nets_corbeille (document_id, entite_id, nets) select x, '${O.A.e1}', '[{"net": 60}]' from unnest(array[${ids.map((x) => `'${x}'`).join(", ")}]::uuid[]) x on conflict do nothing;`;
await bloc(async () => {
  // Une restauration retire la ligne de la corbeille : rien ne part pour autant (R451-B41). À 91 jours, les nets des documents partent aussi (R451-B38).
  const db = await copier(origine), E = O.A.e1, DR = uid("A", 8870), FR = uid("A", 8871), f = `${E}/${DR}/${uid("A", 8872)}-passeport.pdf`;
  await db.exec(`insert into dossiers (id, entite_id, ref, client_id) values ('${DR}', '${E}', 'REVIENT', '${C(1)}'); insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('${FR}', '${E}', '${DR}', 'facture', '2026-11-01', '{"v": 1, "devise": "THB"}'); insert into storage.objects (bucket_id, name) values ('pieces', '${f}');
    set session_replication_role = replica; insert into documents_historique (document_id, entite_id, dossier_id, action, ligne, archive_le) values ('${FR}', '${E}', '${DR}', 'update', '{"type": "facture", "contenu": {"v": 0}}', now() - interval '200 days'); set session_replication_role = origin;`);
  const etat = async () => [(await q(db, "select 1 from documents_historique where dossier_id = $1 and action = 'update'", [DR])).length, (await q(db, "select 1 from fichiers_a_effacer where chemin = $1", [f])).length, (await q(db, "select 1 from documents_nets_corbeille where document_id = $1", [FR])).length];
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [DR]);
  const r = await sous(db, O.A.admin, "select restaurer_dossier(id) from corbeille where ligne ->> 'id' = $1", [DR]);
  ok(r.ok && (await etat()).slice(0, 2).join() === "1,0" && (await q(db, "select 1 from documents where id = $1", [FR])).length === 1, `restauré : sa facture est là, sa version d'avant aussi, aucun fichier en file${r.ok ? "" : ` : ${r.err}`}`);
  // Deux fois en corbeille : une ligne vidée ne suffit pas tant que l'autre est là.
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [DR]);
  await db.exec(`insert into corbeille (entite_id, table_name, ligne, liees, supprime_le) select entite_id, table_name, ligne, liees, now() - interval '95 days' from corbeille where ligne ->> 'id' = '${DR}'; delete from corbeille where ligne ->> 'id' = '${DR}' and supprime_le < now() - interval '90 days'; ${netsCopies([FR])}`);
  ok((await etat()).join() === "1,0,1", "encore en corbeille par une autre ligne : rien ne part");
  await db.exec(`delete from corbeille where ligne ->> 'id' = '${DR}'`);
  ok((await etat()).join() === "0,1,0", "parti : ses versions et ses nets avec lui, son fichier en file");
});
await bloc(async () => {
  // Les réponses aux questions de la comptabilité (migration 261) : le motif est un texte libre, la réponse tient à la pièce.
  const E = O.A.e1, U = uid("A", 8900), D1 = uid("A", 8901), R1 = uid("A", 8902), N1 = uid("A", 8903), PA = uid("A", 8904), DX = uid("A", 8905), RX = uid("A", 8906);
  const poser = async () => { const db = await copier(origine); await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${E}', 'Ursule', 'Passavant', '+447700900650');
    ${[[D1, R1, "GARDE"], [DX, RX, "PARTI"]].map(([d, r, ref]) => `insert into dossiers (id, entite_id, ref, client_id, date_retour) values ('${d}', '${E}', '${ref}', '${U}', '2026-03-01'); insert into reservations (id, entite_id, dossier_id, libelle, date_service, montant_vente) values ('${r}', '${E}', '${d}', 'Transfert', '2026-02-20', 100);`).join("")}
    insert into paiements (id, entite_id, dossier_id, date, montant) values ('${PA}', '${E}', '${D1}', '2026-02-02', 100); set session_replication_role = replica; delete from reservations_nets where reservation_id in ('${R1}', '${RX}'); insert into reservations_nets (id, entite_id, reservation_id, net_prevu) values ('${N1}', '${E}', '${R1}', 60);
    insert into comptabilite_reponses (entite_id, cle, empreinte, reponse, motif) values ${[`paiement:${PA}`, `net:${N1}`, `facture:${RX}`].map((c) => `('${E}', '${c}', 'e', 'normal', 'Payé par son beau-frère')`).join(", ")}, ('${E}', 'paiement:${uid("A", 8907)}', 'e', 'normal', 'Réglé avec Ursule Passavant sur place'), ('${E}', 'paiement:${uid("A", 8908)}', 'e', 'normal', 'Arrondi de change'); set session_replication_role = origin;`); return db; };
  const lire = async (db) => Object.fromEntries((await q(db, "select cle, motif from comptabilite_reponses where entite_id = $1", [E])).map((x) => [x.cle, x.motif]));
  const a = await poser();
  await a.exec(`delete from dossiers where id = '${DX}'`);
  const avant = await lire(a), b = await effacerVraiment(a, { clients: [U], choix: { argent: true } }), l = await lire(a);
  ok(b.recu && avant[`facture:${RX}`] === "Payé par son beau-frère" && [`paiement:${PA}`, `net:${N1}`, `facture:${RX}`].every((c) => l[c] === ""), `ses fiches : la réponse reste, le motif part, facture d'un dossier supprimé comprise${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`} ${JSON.stringify(l).slice(0, 300)}`);
  ok(l[`paiement:${uid("A", 8907)}`] === "Réglé avec [effacé] sur place" && l[`paiement:${uid("A", 8908)}`] === "Arrondi de change", "chez un autre client : seul son nom part, les autres motifs ne bougent pas");
  const c = await poser();
  await c.exec(`delete from dossiers where id = '${DX}'; update corbeille set supprime_le = now() - interval '91 days' where ligne ->> 'id' = '${DX}'; insert into dossiers (id, entite_id, ref, client_id) values ('${uid("A", 8909)}', '${E}', 'ORDINAIRE', '${C(1)}'); delete from dossiers where id = '${uid("A", 8909)}';`);
  const m = await lire(c);
  ok(m[`facture:${RX}`] === "" && m[`paiement:${PA}`] === "Payé par son beau-frère", "dossier parti à 91 jours : la réponse sur sa facture reste sans motif, celles d'un dossier qui existe sont intactes");
});
await bloc(async () => {
  // Un fichier rangé sous un dossier mais cité par une ancienne pièce jointe d'un autre, vivant : il n'est supprimé par aucun chemin (R451-B43).
  const E = O.A.e1, DA = uid("A", 8890), DB = D(1), f = `${E}/${DA}/${uid("A", 8891)}-commun.pdf`, g = `${E}/${DA}/${uid("A", 8892)}-a-lui.pdf`, U = uid("A", 8893);
  const poser = async () => { const db = await copier(origine); await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${E}', 'Ursule', 'Passavant', '+447700900650'); insert into dossiers (id, entite_id, ref, client_id, date_retour) values ('${DA}', '${E}', 'COMMUN', '${U}', '2026-03-01'); insert into storage.objects (bucket_id, name) values ('pieces', '${f}'), ('pieces', '${g}');
    insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ('${E}', '${DA}', 'a-lui.pdf', '${g}'); set session_replication_role = replica; insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ('${E}', '${DB}', 'commun.pdf', '${f}'); set session_replication_role = origin;`); return db; };
  const file = async (db) => (await q(db, "select chemin from fichiers_a_effacer where chemin in ($1, $2)", [f, g])).map((x) => x.chemin).join();
  const a = await poser();
  await a.exec(`delete from dossiers where id = '${DA}'; delete from corbeille where ligne ->> 'id' = '${DA}';`);
  ok((await file(a)) === g, "dossier parti de la corbeille : son fichier à lui part, celui qu'un autre dossier cite reste");
  const b = await poser(), fait = await effacerVraiment(b, { clients: [U] });
  ok(fait.recu && (await file(b)) === g, `personne effacée : de même${fait.recu ? "" : ` : ${JSON.stringify(fait).slice(0, 200)}`}`);
});
await bloc(async () => {
  // L'aperçu d'un dossier supprimé parle dans la devise du dossier (R451-B37), et cite les documents déjà supprimés d'un dossier qui reste (R451-B40).
  const db = await copier(origine), E = O.A.e1, U = uid("A", 8880), D1 = uid("A", 8881), D2 = uid("A", 8882);
  await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${U}', '${E}', 'Ursule', 'Passavant', '+447700900650'); ${[[D1, "BAHT"], [D2, "RESTE"]].map(([d, ref]) => `insert into dossiers (id, entite_id, ref, client_id, date_retour) values ('${d}', '${E}', '${ref}', '${U}', '2026-03-01'); insert into paiements (entite_id, dossier_id, date, montant) values ('${E}', '${d}', '2026-02-02', 30000);
    insert into documents (entite_id, dossier_id, type, date_emission, contenu) values ('${E}', '${d}', 'facture', '2026-02-01', '{"devise": "THB", "lignes": [{"id": "l", "qte": 1, "prix": 30000}]}'), ('${E}', '${d}', 'devis', '2026-01-01', '{"devise": "EUR", "lignes": []}');`).join("")}`);
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [D1]);
  await db.exec(`delete from documents where dossier_id = '${D2}' and type = 'facture'`);
  const b = await effacerVraiment(db, { clients: [U], choix: { argent: true } });
  ok(b.recu && JSON.stringify(b.dossiers_supprimes) === JSON.stringify([{ ref: "BAHT", recu: 30000, devise: "THB", factures: 1 }]), `dossier en bahts dans une agence en euros : 30 000 THB${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`} ${JSON.stringify(b.dossiers_supprimes)}`);
  ok(JSON.stringify(b.documents_supprimes) === JSON.stringify([{ n: 1, ref: "RESTE", type: "facture" }]) && b.dossiers_gardes.join() === "RESTE", `la facture supprimée seule du dossier qui reste est citée (${JSON.stringify(b.documents_supprimes)})`);
});
await bloc(async () => {
  // Une facture supprimée seule : à 90 jours, ses versions d'avant partent avec elle (R451-35). Remise, ou supprimée de nouveau depuis peu, elles restent.
  const db = await copier(origine), E = O.A.e1, F = uid("A", 8860), G = uid("A", 8861), H = uid("A", 8862), X = uid("A", 8863), DF = uid("A", 8864);
  await db.exec(`insert into dossiers (id, entite_id, ref, client_id) values ('${DF}', '${E}', 'SEULE', '${C(1)}'); ${[F, G, H, X].map((x) => `insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) values ('${x}', '${E}', '${DF}', '${x === X ? "devis" : "facture"}', '2026-11-01', '{"v": 1}');`).join(" ")}
    set session_replication_role = replica; insert into documents_historique (document_id, entite_id, dossier_id, action, ligne, archive_le) select x, '${E}', '${DF}', 'update', '{"type": "facture", "contenu": {"v": 0}}', now() - interval '200 days' from unnest(array['${F}', '${G}', '${H}', '${X}']::uuid[]) x, generate_series(1, 2); set session_replication_role = origin;
    delete from documents where id in ('${F}', '${G}', '${H}'); ${netsCopies([F, H])} update documents_historique set archive_le = now() - interval '91 days' where action = 'delete' and document_id in ('${F}', '${G}', '${H}');
    insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) select id, '${E}', '${DF}', 'facture', '2026-11-01', '{"v": 1}' from unnest(array['${G}', '${H}']::uuid[]) id;`);
  await db.exec(`delete from documents where id = '${H}'`); // supprimée une seconde fois, aujourd'hui
  await db.exec(`delete from documents where id = '${X}'`); // un document ordinaire : le ménage passe
  const n = async (x, a) => (await q(db, "select 1 from documents_historique where document_id = $1 and action = $2", [x, a])).length;
  const nets = async (x) => (await q(db, "select 1 from documents_nets_corbeille where document_id = $1", [x])).length;
  ok((await n(F, "delete")) === 0 && (await n(F, "update")) === 0 && (await nets(F)) === 0 && (await nets(H)) === 1, "facture supprimée seule depuis 91 jours : la dernière copie, les deux versions d'avant et ses nets partent ; les nets de celle d'aujourd'hui restent");
  ok((await n(G, "update")) === 2, "facture supprimée puis remise : ses versions restent");
  ok((await n(H, "delete")) === 1 && (await n(H, "update")) === 2 && (await n(X, "update")) === 2, "facture supprimée de nouveau aujourd'hui, devis supprimé aujourd'hui : ils se restaurent encore, rien ne part");
  // Ce qui restera pour la fiduciaire, dit avant de supprimer (R451-33).
  const R1 = uid("A", 8865);
  await db.exec(`insert into reservations (id, entite_id, dossier_id, libelle, date_service, montant_vente) values ('${R1}', '${E}', '${DF}', 'Excursion', '2026-11-05', 100); set session_replication_role = replica;
    insert into fiduciaire_factures (entite_id, entite_slug, reservation_id, type, annee, seq, numero, date_facture, montant, devise, libelle, cas, destinataire, emetteur, organisation_id) values ('${E}', 'secret', '${R1}', 'facture', 2026, 9001, 'COM-2026-9001', '2026-11-30', 10, 'EUR', 'x', 'chez_nous', '{}', '{}', '${O.A.org}');
    insert into fiduciaire_releves (entite_id, partenaire_cle, mois, version, contenu, envoye_le) values ('${E}', 'nom:x', '2026-11-01', 1, '{"lignes": [{"reservation_id": "${R1}"}]}', '2026-12-01'), ('${E}', 'nom:x', '2026-10-01', 1, '{"lignes": [{"reservation_id": "${R1}"}]}', null); set session_replication_role = origin;`);
  const f = await sous(db, O.A.admin, "select dossier_suppression($1) r", [DF]);
  ok(f.ok && JSON.stringify(f.rows[0].r) === JSON.stringify({ jours: 90, releves: ["2026-11"], factures: ["COM-2026-9001"] }), `avant de supprimer un dossier : les numéros de ses factures pour la fiduciaire et le mois du relevé envoyé, pas celui qui n'est que préparé${f.ok ? "" : ` : ${f.err}`}`);
  ok(!(await sous(db, O.B.admin, "select dossier_suppression($1) r", [DF])).ok && !(await sous(db, null, "select dossier_suppression($1) r", [DF])).ok, "une autre agence, un visiteur : refusés");
  await db.exec(`insert into conservation_etat (organisation_id, active) values ('${O.A.org}', true) on conflict (organisation_id) do update set active = true; insert into conservation_durees (organisation_id, famille, jours) values ('${O.A.org}', 'corbeille', 7) on conflict do nothing`);
  const court = async () => (await sous(db, O.A.admin, "select dossier_suppression($1) r", [DF])).rows[0].r.jours;
  ok((await court()) === 7, "purge allumée et corbeille réglée à 7 jours : la confirmation dit 7, pas 90 (R451-B41)");
  await db.exec("update conservation_etat set active = false");
  ok((await court()) === 90, "purge éteinte : 90");
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [DF]);
  ok((await q(db, "select 1 from fiduciaire_factures where numero = 'COM-2026-9001'")).length === 1, "et la facture pour la fiduciaire est toujours là après la suppression");
});
await bloc(async () => {
  // Noms voisins et composés.
  const db = await copier(origine), moi = uid("A", 8710);
  await db.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${moi}', '${O.A.e1}', 'Sue', 'Leeman', '+447700900444'); ${["Su Leeman arrive", "Marie-Sue Leeman arrive", "Sue Leeman-Martin arrive", "Sue Leeman arrive", "Süe Leeman arrive", "07700\\n900\\n444 le soir"].map((t, n) => tache(8711 + n, t)).join("")}
    set session_replication_role = replica; insert into agent_messages (id, conversation_id, role, contenu) overriding system value values (80900, '${idDe("agent_conversations", "A", 1)}', 'user', ${lit([{ type: "text", text: "Tél 0770090\n0\n4\n4\n4 merci" }])}); set session_replication_role = origin;`);
  const e = await effacer(db, { clients: [moi] }), b = await effacer(db, { clients: [moi], essai: false, jeton: e.jeton });
  const avis = (n) => e.mentions.find((x) => x.cle === `taches:${uid("A", n)}`)?.avis;
  ok(b.recu && (await titre(db, 8711)) === "Su Leeman arrive" && avis(8711) === "nom_seul", `« Su Leeman » n'est pas « Sue Leeman » : montrée, décochée${b.recu ? "" : ` : ${JSON.stringify(e).slice(0, 300)}`} (${avis(8711)})`);
  ok((await titre(db, 8712)) === "Marie-Sue Leeman arrive" && avis(8712) === "nom_seul" && (await titre(db, 8713)) === "Sue Leeman-Martin arrive" && avis(8713) === "nom_seul", `« Marie-Sue Leeman » et « Sue Leeman-Martin » : montrées, décochées (${avis(8712)}, ${avis(8713)})`);
  ok((await titre(db, 8714)) === "[effacé] arrive", "« Sue Leeman » est retirée");
  // « Chloe » sur la fiche, « Chloé » dans un texte (R451-30).
  for (const [p, t] of [["Chloe", "Chloé Martin arrive"], ["Raphael", "Raphaël Martin arrive"], ["Samuel", "Samuél Martin arrive"], ["Joel", "JOËL MARTIN arrive"]]) {
    const x = await copier(origine);
    await x.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${moi}', '${O.A.e1}', '${p}', 'Martin', '+447700900444'); ${tache(8719, t)}`);
    await effacerVraiment(x, { clients: [moi] });
    ok((await titre(x, 8719)) === "[effacé] arrive", `« ${p} Martin » sur la fiche, « ${t} » : retiré en entier (${await titre(x, 8719)})`);
    await x.close();
  }
  ok(!/4\n4\n4/.test((await q(db, "select contenu #>> '{0,text}' t from agent_messages where id = 80900"))[0].t), "un numéro coupé par des retours à la ligne dans un JSON : retiré");
});
await bloc(async () => {
  // Les notes de ses propres nets, dossier actif et dossier supprimé (B29).
  for (const ou of ["actif", "corbeille"]) {
    const db = await copier(origine);
    await payer(db);
    const cols = (await q(db, "select column_name c, data_type t from information_schema.columns where table_name = 'reservations_nets' and (column_name like '%\\_note' or column_name like '%\\_versements')"));
    await db.exec(`set session_replication_role = replica; update reservations_nets set ${cols.map((x) => `${i(x.c)} = ${x.t === "jsonb" ? `'[{"montant": 10, "note": "Mme Quartefeuille en liquide"}]'` : "'Mme Quartefeuille en liquide'"}`).join(", ")} where id = '${idDe("reservations_nets", "A", 0)}'; set session_replication_role = origin;`);
    if (ou === "corbeille") await sous(db, O.A.admin, "delete from dossiers where id = $1", [D(0)]);
    const temoin = (await q(db, ou === "actif" ? "select count(*)::int n from reservations_nets x where x::text ilike '%quartefeuille en%'" : "select count(*)::int n from corbeille x where x::text ilike '%quartefeuille en%'"))[0].n;
    const b = await effacerVraiment(db, { clients: [C(0)], choix: { argent: true } });
    const reste = [...(await q(db, "select x::text t from reservations_nets x where x::text ilike '%quartefeuille%' and x::text like '%aaaaaaaa%'")), ...(await q(db, "select x::text t from corbeille x where x::text ilike '%quartefeuille%' and x::text like '%aaaaaaaa%'"))];
    ok(cols.length > 0 && temoin === 1 && b.recu && !reste.length, `notes de son net, dossier ${ou === "actif" ? "gardé" : "dans la corbeille"} : son nom de famille part, les montants restent (${cols.length} colonnes)${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}${reste.length ? ` ; RESTE ${reste[0].t.slice(0, 300)}` : ""}`);
    await db.close();
  }
  // Deux clientes supprimées dans la même requête : les lignes du journal d'Odette ne sont pas à Zélie (B30).
  const db = await copier(origine);
  await db.exec(`set session_replication_role = replica; delete from banque_rapprochements; delete from paiements; set session_replication_role = origin;`);
  await sous(db, O.A.admin, "delete from dossiers where id = any ($1::uuid[])", [tab([D(0), D(1)])]);
  const lignesOdette = async () => JSON.stringify(await q(db, "select id, libelle, details from journal where action = 'delete' and cible = any (array(select cible from journal where cible = $1 union select x ->> 'id' from corbeille c, jsonb_array_elements(coalesce(c.liees -> 'reservations', '[]')) x where c.ligne ->> 'id' = $1)) order by id", [D(1)]));
  const avant = await lignesOdette(), b = await effacerVraiment(db, { clients: [C(0)], choix: { argent: true } });
  ok(avant.length > 20 && b.recu && (await lignesOdette()) === avant, `deux dossiers supprimés ensemble : le journal de l'autre cliente est identique${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 300)}`}`);
});
await bloc(async () => {
  // Les fichiers : les siens, jamais ceux d'un autre dossier supprimé ni ceux d'un dossier que la base ne connaît pas.
  const db = await copier(origine), inconnu = uid("A", 8750), vieux = uid("A", 8751);
  const f = (d, n) => `${O.A.e1}/${d}/${uid("A", 8760)}-${n}`;
  await sous(db, O.A.admin, "delete from dossiers where id = $1", [D(1)]);
  await db.exec(`${partiAvant(D(1))} insert into journal (entite_id, organisation_id, table_name, action, cible, libelle) values ('${O.A.e1}', '${O.A.org}', 'dossiers', 'delete', '${vieux}', 'D-VIEUX');
    insert into storage.objects (bucket_id, name) values ('pieces', ${lit(f(D(1), "passeport.pdf"))}), ('pieces', ${lit(f(inconnu, "Zelie-Quartefeuille.pdf"))}), ('pieces', ${lit(f(vieux, "Passeport-Zelie-Quartefeuille.pdf"))}), ('pieces', ${lit(f(vieux, "Marie-Zelie Quartefeuille.pdf"))}), ('pieces', ${lit(f(vieux, "billet.pdf"))}), ('pieces', ${lit(f(vieux, "Zelie Quartefeuille-Passeport.pdf"))})`);
  const image = await db.dumpDataDir(), b = await effacerVraiment(db, { clients: [C(0)] });
  const file = (await q(db, "select chemin from fichiers_a_effacer where seau = 'pieces'")).map((x) => x.chemin);
  const choisir = async () => { const x = new PGlite({ loadDataDir: image }), e = await effacer(x, { clients: [C(0)] }), cles = e.mentions.filter((m) => m.avis === "fichier"); const z = await effacer(x, { clients: [C(0)], essai: false, jeton: e.jeton, choix: { retirer: cles.slice(0, 1).map((m) => m.cle) } }); return { e, cles, z, file: (await q(x, "select chemin from fichiers_a_effacer where seau = 'pieces'")).map((y) => y.chemin), reg: (await q(x, "select to_jsonb(r)::text t from effacements r"))[0]?.t }; };
  ok(b.recu && file.length === 2 && file.every((x) => x.includes(D(0))), `seuls ses fichiers : ceux de ses dossiers ; ni ceux d'Odette, ni un dossier inconnu de la base${b.recu ? "" : ` : ${JSON.stringify(b).slice(0, 200)}`} (${file.map((x) => x.slice(74)).join(", ")})`);
  const c = await choisir();
  ok(c.cles.length === 2 && c.cles.every((m) => /Zelie.Quartefeuille/.test(m.extrait)) && !c.cles.some((m) => /Marie/.test(m.extrait)) && c.z.recu && c.z.decisions.fichiers_choisis === 1 && c.file.length === 3 && !/quartefeuille/i.test(c.reg), `à son nom dans un dossier supprimé d'avant : deux fichiers montrés, décochés ; coché, celui-là part, et le registre ne garde pas son nom (${c.cles.map((m) => m.extrait).join(", ")})`);
});
await bloc(async () => {
  // Sauvegarde restaurée, puis l'agence travaille : nouveaux dossiers, nouvelles conversations, nouveaux fichiers. Le rejeu n'en touche aucun.
  const vivante = await copier(origine);
  await vivante.waitReady;
  const avantNeuf = await vivante.dumpDataDir();
  const V9 = uid("A", 8790);
  await vivante.exec(`insert into whatsapp_conversations (id, organisation_id, telephone, nom, client_id) values ('${V9}', '${O.A.org}', '+447700900889', 'Zélie Quartefeuille', '${C(0)}')`);
  await effacerVraiment(vivante, { clients: [C(0)] });
  const registre = (await q(vivante, "select registre_effacements() r"))[0].r;
  const db = new PGlite({ loadDataDir: avantNeuf });
  // Les fichiers sont au stockage, pas dans la sauvegarde : ceux de dossiers et de conversations d'après elle y sont, sans ligne dans la base.
  const neufs = [["pieces", `${O.A.e1}/${uid("A", 8780)}/${uid("A", 8781)}-passeport.pdf`], ["pieces", `${O.A.e1}/${uid("A", 8782)}/${uid("A", 8781)}-Zelie Quartefeuille.pdf`], ["whatsapp", `${O.A.org}/${uid("A", 8783)}/photo.jpg`]];
  const aElle = ["whatsapp", `${O.A.org}/${V9}/photo.jpg`];
  await db.exec(`insert into storage.objects (bucket_id, name) values ${[...neufs, aElle].map(([x, y]) => `('${x}', ${lit(y)})`).join(", ")}; insert into clients (id, entite_id, prenom, nom, telephone) values ('${uid("A", 8784)}', '${O.A.e1}', 'Basile', 'Tournemine', '${P.tel}'); insert into dossiers (id, entite_id, ref, client_id) values ('${uid("A", 8780)}', '${O.A.e1}', 'NEUF-9', '${uid("A", 8784)}'); ${tache(8785, `Basile, ${P.tel}`)}`);
  const blanc = await aBlanc(db, registre), avant = (await q(db, "select bucket_id || '/' || name n from storage.objects")).map((x) => x.n);
  ok(!(await q(db, "select 1 from fichiers_a_effacer")).length && avant.length > 3, "à blanc : rien n'est mis en file");
  await q(db, "select rejouer_effacements($1::jsonb, false, $2)", [JSON.stringify(registre), blanc.jeton]);
  for (let n = 0; n < 2; n++) await viderFichiers(db);
  const apres = new Set((await q(db, "select bucket_id || '/' || name n from storage.objects")).map((x) => x.n)), partis = avant.filter((x) => !apres.has(x)).sort(), annonces = blanc.liste.flatMap((x) => x.fichiers).sort();
  ok(partis.length > 0 && JSON.stringify(partis) === JSON.stringify(annonces), `la liste à blanc est la liste réelle, fichier par fichier (${annonces.length} annoncés, ${partis.length} partis)`);
  ok(neufs.every(([x, y]) => apres.has(`${x}/${y}`)), "les fichiers des dossiers et des conversations nés après la sauvegarde sont tous là");
  ok(!apres.has(aElle.join("/")), "ceux d'une conversation effacée née après la sauvegarde partent, par son identifiant au registre");
  ok((await titre(db, 8785)) === `Basile, ${P.tel}` && (await q(db, "select telephone from clients where id = $1", [uid("A", 8784)]))[0].telephone === P.tel, "son numéro, donné depuis à un autre client : il reste à cet autre partout");
});

console.log("== Retour arrière de la migration ==");
await bloc(async () => {
  const db = await copier(origine);
  const apres = await empreinte(db);
  // Du plus grand numéro au plus petit, jusqu'à la 248 (règle des retours, exploitation.md).
  const R248 = "migration-248-effacer-personne.sql";
  for (const f of retoursApres(migrations(W), R248, W)) await db.exec(fs.readFileSync(W + f, "utf8"));
  await db.exec(fs.readFileSync(W + "retour-248-effacer-personne.sql", "utf8"));
  const retour = await empreinte(db);
  horsEtatFinal("retour de la 248, comparé au schéma d'avant elle, puis rejeu", 4);
  const ecarts = [...new Set([...Object.keys(avant248), ...Object.keys(retour)])].filter((k) => avant248[k] !== retour[k] && !/^données /.test(k));
  ok(!ecarts.length, `le retour rend le schéma d'avant, registre et file vides compris${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
  for (const f of [R248, ...autour(migrations(W), R248).apres]) await db.exec(fs.readFileSync(W + f, "utf8"));
  // Avec un effacement au registre et un fichier en file, le retour les garde : une sauvegarde restaurée plus tard ferait sinon revenir la personne.
  const plein = await copier(origine);
  await effacerVraiment(plein, { clients: [C(0)] });
  for (const f of retoursApres(migrations(W), R248, W)) await plein.exec(fs.readFileSync(W + f, "utf8"));
  await plein.exec(fs.readFileSync(W + "retour-248-effacer-personne.sql", "utf8"));
  ok((await q(plein, "select 1 from effacements")).length === 1 && (await q(plein, "select 1 from fichiers_a_effacer")).length === 4 && (await q(plein, "select 1 from pg_policies where policyname = 'effacement : jamais lu'")).length === 1, "avec un effacement au registre et des fichiers en file, le retour garde les deux et leur verrou");
  // Rejouable dans les trois états : tout vide, file pleine, puis file vidée par l'écran.
  const retour248 = fs.readFileSync(W + "retour-248-effacer-personne.sql", "utf8");
  const deuxFois = async (x) => { try { await x.exec(retour248); return true; } catch (e) { await x.exec("rollback"); return e.message; } };
  const politiques = async (x) => (await q(x, "select 1 from pg_policies where policyname like 'effacement :%'")).length;
  const vide = await copier(origine);
  for (const f of [...retoursApres(migrations(W), R248, W), "retour-248-effacer-personne.sql"]) await vide.exec(fs.readFileSync(W + f, "utf8"));
  const rVide = await deuxFois(vide), rPleine = await deuxFois(plein);
  ok(rVide === true && rPleine === true && (await politiques(plein)) === 3, `rejoué une seconde fois, vide ou file pleine : il passe${rVide === true ? "" : ` ; ${rVide}`}${rPleine === true ? "" : ` ; ${rPleine}`}`);
  await plein.exec("delete from effacements"); const sansRegistre = [await deuxFois(plein), await deuxFois(plein)];
  await plein.exec("delete from fichiers_a_effacer"); const fin248 = [await deuxFois(plein), await deuxFois(plein)];
  ok([...sansRegistre, ...fin248].every((x) => x === true) && (await politiques(plein)) === 0 && (await q(plein, "select to_regclass('public.fichiers_a_effacer') f, to_regclass('public.effacements') e")).every((x) => !x.f && !x.e), `file vidée après coup : le rejouer retire les politiques et la file${[...sansRegistre, ...fin248].filter((x) => x !== true).join(" ; ")}`);
  const encore = await empreinte(db);
  const e2 = Object.keys(apres).filter((k) => apres[k] !== encore[k] && !/^données /.test(k));
  ok(!e2.length, `rejouée après son retour, la migration redonne le même schéma${e2.length ? ` ; écarts : ${e2.slice(0, 8).join(", ")}` : ""}`);
});

// ---------- 10. Mutations : le contrôle voit-il un oubli ? ----------
console.log("== Mutations : chaque table retirée de l'effacement fait rougir le balayage ==");
await bloc(async () => {
  const db = await copier(origine);
  const corps = (await q(db, "select pg_get_functiondef('carte_effacement()'::regprocedure) d"))[0].d;
  const tables = [...new Set((await q(db, "select nom_table from carte_effacement()")).map((x) => x.nom_table))];
  // Une ligne de quelqu'un d'autre qui cite la personne : c'est elle que la passe doit nettoyer (ce qui lui est relié part par un autre chemin).
  const aveugles = [], vues = [];
  const jeu = s0;
  await payer(db, 1);
  for (const t of tables) {
    // Les colonnes de texte libre d'abord : un nom ou un numéro exact part par un autre chemin.
    const colonnes = (await q(db, "select colonnes from carte_effacement() where nom_table = $1 order by rang desc", [t])).flatMap((x) => x.colonnes);
        await db.exec("begin; set local session_replication_role = replica;");
    let pose = null;
    for (const col of colonnes) {
      const k = jeu.cols[t].find((x) => x.n === col);
      if (!k) continue; // colonne d'une migration pas encore là
      // Un lieu qui porterait exactement son nom serait un lieu de l'agence (constat 5) : la villa, elle, est à nettoyer.
      const mots = /lieux/.test(t) ? "Villa de Zélie Quartefeuille" : "Zélie Quartefeuille";
      const v = k.ty === "jsonb" ? (k.liste ? [mots] : { x: mots }) : k.ty === "text[]" ? null : mots;
      if (v === null) continue;
      await db.exec("savepoint p");
      try {
        const cible = t === "documents" ? " and type = 'devis'" : "";
        const r = await db.query(`update ${i(t)} x set ${i(col)} = ${lit(v)}::${k.ty} where x::text like '%${PREFIXE.A}%' and not x::text like '%Quartefeuille%' and ctid in (select ctid from ${i(t)} y where y::text like '%${PREFIXE.A}%' and not y::text like '%Quartefeuille%'${cible} limit 1) returning 1`);
        if (r.rows.length) { pose = col; break; }
      } catch { await db.exec("rollback to savepoint p"); }
    }
    if (!pose) { await db.exec("rollback"); aveugles.push(t); continue; }
    await db.exec("set local session_replication_role = origin");
    const voir = async (mutee) => {
      await db.exec("savepoint m");
      if (mutee) await db.exec(corps.replace(/AS \$function\$/, "AS $function$ select * from (") .replace(/\$function\$\s*$/, `) z(rang, nom_table, colonnes, sort, condition) where nom_table <> '${t}' $function$`));
      await db.exec(`set local role authenticated; ${sub(O.A.admin)}`);
      const b = (await db.query("select effacer_personne($1::uuid[]) b", [tab([C(0)])])).rows[0].b;
      await db.exec("reset role; rollback to savepoint m");
      return b;
    };
    const sain = await voir(false), mutee = await voir(true);
    await db.exec("rollback");
    if (sain.refus || sain.mentions_n.sur || Object.keys(sain.decisions.laisses).length) aveugles.push(`${t} (sain : ${JSON.stringify(sain.refus || [sain.mentions, sain.decisions])})`);
    else if (!(t in (mutee.decisions?.laisses || {}))) aveugles.push(`${t} (muté : rien vu)`);
    else vues.push(t);
  }
  ok(!aveugles.length, `${vues.length} tables retirées une à une, ${vues.length} oublis vus${aveugles.length ? ` ; AVEUGLE sur ${aveugles.join(", ")}` : ""}`);
});

process.exit(PLUS_RIEN);
