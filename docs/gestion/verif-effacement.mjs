// Prouve la migration 248 (effacer une personne, file des fichiers, registre rejoué après une restauration) et la carte des données personnelles
// (donnees-personnelles.json), sur Postgres en mémoire (PGlite), jamais sur une vraie base. Personnes et téléphones inventés (semis-organisations.mjs).
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-effacement.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-effacement.mjs
// Le balayage (balayer) lit chaque colonne de chaque table depuis JavaScript, sans la fonction de la base qu'il contrôle : une table nouvelle y passe toute seule.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const { filtres, lireStructure } = await import(pathToFileURL(W + "sauvegarde/organisation-lib.mjs"));
const { retoursApres, migrations } = await import(pathToFileURL(W + "verif-migrations.mjs"));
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
console.log(`  ${marquees.length} tables portent la personne`);

const C = (n, o = "A") => idDe("clients", o, n), V = (n, o = "A") => idDe("whatsapp_conversations", o, n), D = (n, o = "A") => idDe("dossiers", o, n);

// ---------- 1. La carte contre le schéma réel ----------
console.log("== La carte des données personnelles couvre le schéma ==");
{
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
}

// ---------- 2. À qui est une ligne : la règle SQL et celle de l'export ----------
console.log("== La règle d'appartenance SQL est celle de l'export d'une organisation ==");
{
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
}

// ---------- 3. Effacer une personne sans pièce comptable ----------
console.log("== Une personne sans facture ni paiement : plus rien d'elle ==");
// Les lignes de l'agence A qui ne citent pas la personne et ne lui sont pas reliées, et tout ce qui est aux agences B et C.
const deZelie = new Set([C(0), V(0), D(0), idDe("reservations", "A", 0), idDe("documents", "A", 0), idDe("agent_conversations", "A", 0), idDe("demandes_site", "A", 0), idDe("agent_cartes", "A", 0), idDe("whatsapp_messages", "A", 0), idDe("whatsapp_propositions", "A", 0), idDe("notifications", "A", 0), uid("A", 900)]);
const relieeA = (l) => traces(l).length || [...deZelie].some((x) => l.includes(x));
const autres = (p) => Object.fromEntries(Object.entries(p).map(([t, ls]) => [t, ls.filter((l) => l.includes(PREFIXE.B) || l.includes(PREFIXE.C) || (!relieeA(l) && !["effacements", "fichiers_a_effacer"].includes(t)))]));
const differences = (a, b) => Object.keys(a).filter((t) => JSON.stringify(a[t]) !== JSON.stringify((b[t] || []).filter((l) => new Set(a[t]).has(l))));
const s3 = await copier(origine);
{
  const avant = await photo(s3);
  const essai = await effacer(s3, { clients: [C(0)] });
  ok(essai.essai === true && /^[0-9a-f]{32}$/.test(essai.jeton || ""), `l'aperçu répond${essai.erreur || essai.refus ? ` : ${JSON.stringify(essai)}` : ` (${Object.keys(essai.efface).length} familles effacées, ${Object.keys(essai.remplace).length} où son nom est retiré, ${essai.fichiers} fichiers)`}`);
  ok(JSON.stringify(await photo(s3)) === JSON.stringify(avant), "l'aperçu n'a rien écrit, dans aucune table");
  ok(JSON.stringify(essai.reste) === "{}", `le balayage de la base ne trouve plus rien${JSON.stringify(essai.reste) === "{}" ? "" : ` : ${JSON.stringify(essai.reste)}`}`);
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
  ok(reg && !traces(JSON.stringify(reg)).length && reg.empreintes.length >= 3 && reg.cibles.includes(C(0)), "le registre garde la date, les identifiants internes et les comptes, sans nom ni coordonnées");
  const vu = (await sous(s3, O.A.admin, "select effacements_faits() b")).rows[0].b;
  ok(vu.effacements.length === 1 && !("empreintes" in vu.effacements[0]) && vu.fichiers_en_attente === 0, "l'administration lit le registre, sans empreintes ni identifiants");
}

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
{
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
}

// ---------- 5. Les cas qui demandent une décision ----------
console.log("== Refus clairs et cas particuliers ==");
{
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
  await refus("solde dû : refusé, montant donné", `update dossiers set a_facture = true where id = '${D(0)}'; update dossiers_resume set recu = 400 where dossier_id = '${D(0)}'`, "solde", undefined, (r) => Number(r.dossiers[0].reste) === 600);
  await refus("remboursement dû : refusé", `update dossiers set annule = true where id = '${D(0)}'; update dossiers_resume set a_rembourser = 50 where dossier_id = '${D(0)}'`, "solde", undefined, (r) => Number(r.dossiers[0].reste) === -50);
  await refus("accompagnante d'un voyage en cours : refusé", `update dossiers set date_retour = current_date + 5, notes = 'avec Zélie Quartefeuille' where id = '${D(1)}'`, "cite_ailleurs", undefined, (r) => r.dossiers[0] === "D-A-1");
  await refus("la conversation d'un partenaire ne s'efface pas comme un client", `update whatsapp_conversations set partenaire_id = '${idDe("partenaires", "A", 0)}', type_contact = null where id = '${V(0)}'`, "partenaire", { conversations: [V(0)] }, (r) => r.noms[0] === "Partenaire A0");
  await refus("depuis la conversation, la fiche reliée est proposée", "", "autres_fiches", { conversations: [V(0)] }, (r) => r.fiches.some((x) => x.id === C(0) && x.raisons.includes("conversation")));
  ok((await effacer(origine, { clients: [C(0, "B")] })).code === "42501", "fiche d'une autre agence : introuvable");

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
  const bw = await effacerVraiment(w, { conversations: [uid("A", 7020)] });
  ok(bw.recu && bw.efface.whatsapp_conversations === 1 && !Object.values(await photo(w)).flat().some((l) => /passavant|7700900777/i.test(l)), `un contact sans fiche s'efface depuis sa conversation${bw.recu ? "" : ` : ${JSON.stringify(bw)}`}`);
}

{
  // Un nom de profil qui est aussi un lieu de l'agence : les textes des autres gardent leur lieu, les coordonnées partent quand même.
  const db = await copier(origine);
  await db.exec(`update trajets set de = 'Koh Lanta' where id = '${idDe("trajets", "A", 1)}'; insert into whatsapp_conversations (id, organisation_id, telephone, nom) values ('${uid("A", 7030)}', '${O.A.org}', '+447700900666', 'Koh Lanta'); insert into taches (id, entite_id, titre) values ('${uid("A", 7031)}', '${O.A.e1}', 'Bateau de Koh Lanta, client au 07700 900666')`);
  const b = await effacerVraiment(db, { conversations: [uid("A", 7030)] });
  ok(b.recu && b.nom_public === true && (await q(db, "select titre from taches where id = $1", [uid("A", 7031)]))[0].titre === "Bateau de Koh Lanta, client au [effacé]", `un nom qui est aussi un lieu de l'agence reste dans les textes des autres, le numéro en part${b.recu ? "" : ` : ${JSON.stringify(b)}`}`);
}

// ---------- 6. Droits ----------
console.log("== Droits ==");
{
  const avant = JSON.stringify(await photo(origine));
  for (const [nom, qui] of [["un employé (tous les droits sur les clients)", O.A.employe], ["un compte sans accès", O.A.chauffeur], ["un visiteur", null]]) {
    const r = await effacer(origine, { clients: [C(0)], qui });
    ok(r.code === "42501", `${nom} : refusé`);
    ok(!(await sous(origine, qui, "select effacements_faits()")).ok && !(await sous(origine, qui, "select * from effacements")).ok && !(await sous(origine, qui, "select * from fichiers_a_effacer")).ok, `${nom} : ni le registre ni la file`);
  }
  ok((await effacer(origine, { clients: [C(0)], conversations: [V(0)], qui: O.B.admin })).code === "42501", "l'administration d'une autre agence : introuvable, rien de plus");
  for (const f of ["effacer_personne_interne('00000000-0000-0000-0000-000000000000','{}','{}','{}','{}',true)", "rejouer_effacements()", "registre_effacements()", "eff_balayer('00000000-0000-0000-0000-000000000000','x')", "noter_effacement('00000000-0000-0000-0000-000000000000','personne','{}')"]) ok((await sous(origine, O.A.admin, `select ${f}`)).code === "42501", `${f.split("(")[0]} : fermée à l'administration`);
  await origine.exec(`begin; set local role authenticated; ${sub(O.A.admin)}; select set_config('gestion.effacement', 'oui', true);`);
  let fige = ""; try { await origine.query("update demandes_site set nom = 'x' where id = $1", [idDe("demandes_site", "A", 0)]); } catch (e) { fige = e.message; } await origine.exec("rollback");
  ok(/ne se modifie pas|permission/.test(fige), "poser la variable d'effacement à la main n'ouvre pas les demandes du site");
  const mauvais = await sous(origine, O.A.admin, "insert into pieces_jointes (entite_id, dossier_id, nom, chemin) values ($1, $2, 'x', $3)", [O.A.e1, D(1), `${O.A.e1}/${D(0)}/passeport-quartefeuille.pdf2`]);
  ok(/pas rangé dans ce dossier/.test(mauvais.err || ""), "une pièce jointe ne peut pas désigner le fichier d'un autre dossier");
  ok(JSON.stringify(await photo(origine)) === avant, "aucun de ces essais n'a rien écrit");
}

// ---------- 7. Un message qui arrive pendant l'effacement ----------
console.log("== Concurrence (à deux sessions : effacement-concurrence.sh) ==");
{
  const db = await copier(origine);
  const essai = await effacer(db, { clients: [C(0)] });
  await db.query("select whatsapp_ranger($1, $2, 'Zélie Quartefeuille', $3::jsonb)", [O.A.org, P.tel, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Encore moi", meta_id: "wamid.tard", envoye_le: new Date().toISOString() })]);
  ok((await effacer(db, { clients: [C(0)], essai: false, jeton: essai.jeton })).refus === "perime" && (await q(db, "select 1 from clients where id = $1", [C(0)])).length === 1, "un message arrivé après l'aperçu : rien n'est effacé, l'aperçu est à refaire");
  const b = await effacerVraiment(db, { clients: [C(0)] });
  await db.query("select whatsapp_ranger($1, $2, 'Zélie', $3::jsonb)", [O.A.org, P.tel, JSON.stringify({ sens: "entrant", origine: "client", type: "text", texte: "Bonjour", meta_id: "wamid.apres", envoye_le: new Date().toISOString() })]);
  const c = await q(db, "select id, client_id, (select count(*)::int from whatsapp_messages m where m.conversation_id = c.id) n from whatsapp_conversations c where organisation_id = $1 and telephone = $2", [O.A.org, P.tel]);
  ok(b.recu && c.length === 1 && c[0].id !== V(0) && c[0].client_id === null && c[0].n === 1, "si elle réécrit ensuite, une conversation neuve s'ouvre avec ce seul message");
}

// ---------- 8. Sauvegarde, effacement, restauration, rejeu ----------
console.log("== Une sauvegarde restaurée ne fait pas revenir la personne ==");
{
  const vivante = await copier(origine);
  await payer(vivante);
  const sauvegarde = await vivante.dumpDataDir();
  await effacerVraiment(vivante, { clients: [C(0)] });
  const registre = (await q(vivante, "select registre_effacements() r"))[0].r;
  const restauree = new PGlite({ loadDataDir: sauvegarde });
  const chezA = async () => balayer(Object.fromEntries(Object.entries(await photo(restauree)).map(([t, l]) => [t, l.filter((x) => !x.includes(PREFIXE.B) && !x.includes(PREFIXE.C))])), ["fichiers_a_effacer", "storage.objects"]);
  ok(Object.keys(await chezA()).length > 38 && !(await q(restauree, "select 1 from effacements")).length, "témoin : la base restaurée contient de nouveau la personne, et son registre est vide");
  const avant = await photo(restauree);
  const r = (await q(restauree, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]))[0].r;
  const reste = await chezA();
  ok(r.rejoues === 1 && Object.keys(reste).join() === "documents" && reste.documents.length === 1, `rejeu : il ne reste que la facture${Object.keys(reste).join() === "documents" ? "" : ` ; RESTE ${dire(reste)} ${JSON.stringify(r)}`}`);
  const d = differences(autres(avant), await photo(restauree));
  ok(!d.length, `rejeu : Odette et les autres agences identiques${d.length ? `, sauf ${d.join(", ")}` : ""}`);
  ok((await q(restauree, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]))[0].r.rejoues === 0, "rejouer deux fois ne change plus rien");
  await viderFichiers(restauree);
  ok((await q(restauree, "select 1 from storage.objects where name like $1", [`%/${D(0)}/%`])).length === 0, "ses fichiers revenus sont remis dans la file et effacés");

  // Sauvegarde d'avant une fusion de fiches : l'ancienne fiche n'est connue que par son téléphone.
  const vieille = await copier(origine);
  const ancienne = uid("A", 7100);
  await vieille.exec(`insert into clients (id, entite_id, prenom, nom, telephone) values ('${ancienne}', '${O.A.e1}', 'Zélie', 'Q.', '07700 900 123')`);
  const r2 = (await q(vieille, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]))[0].r;
  ok(r2.rejoues === 1 && !(await q(vieille, "select 1 from clients where id = $1", [ancienne])).length, "une ancienne fiche, inconnue du registre, est retrouvée par l'empreinte de son téléphone");
}

// ---------- 9. Retour arrière ----------
console.log("== Retour arrière de la migration ==");
{
  const db = await copier(origine);
  const apres = await empreinte(db);
  // Du plus grand numéro au plus petit, jusqu'à la 248 (règle des retours, exploitation.md).
  const R248 = "migration-248-effacer-personne.sql";
  for (const f of retoursApres(migrations(W), R248, W)) await db.exec(fs.readFileSync(W + f, "utf8"));
  await db.exec(fs.readFileSync(W + "retour-248-effacer-personne.sql", "utf8"));
  const retour = await empreinte(db);
  // Le registre reste exprès : sans lui, une sauvegarde restaurée plus tard ferait revenir des personnes effacées.
  const hors = (k) => /effacements|fichiers_a_effacer/.test(k) || /storage\.objects/.test(k);
  const ecarts = [...new Set([...Object.keys(avant248), ...Object.keys(retour)])].filter((k) => !hors(k) && avant248[k] !== retour[k] && !/^données /.test(k));
  ok(!ecarts.length && (await q(db, "select to_regclass('effacements') r"))[0].r, `le retour rend le schéma d'avant, registre gardé${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
  for (const f of migrations(W).slice(migrations(W).indexOf(R248))) await db.exec(fs.readFileSync(W + f, "utf8"));
  const encore = await empreinte(db);
  const e2 = Object.keys(apres).filter((k) => apres[k] !== encore[k] && !/^données /.test(k));
  ok(!e2.length, `rejouée après son retour, la migration redonne le même schéma${e2.length ? ` ; écarts : ${e2.slice(0, 8).join(", ")}` : ""}`);
}

// ---------- 10. Mutations : le contrôle voit-il un oubli ? ----------
console.log("== Mutations : chaque table retirée de l'effacement fait rougir le balayage ==");
{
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
      const v = k.ty === "jsonb" ? (k.liste ? ["Zélie Quartefeuille"] : { x: "Zélie Quartefeuille" }) : k.ty === "text[]" ? null : "Zélie Quartefeuille";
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
    if (sain.refus || Object.keys(sain.reste).length) aveugles.push(`${t} (sain : ${JSON.stringify(sain.refus || sain.reste)})`);
    else if (!(t in (mutee.reste || {}))) aveugles.push(`${t} (muté : rien vu)`);
    else vues.push(t);
  }
  ok(!aveugles.length, `${vues.length} tables retirées une à une, ${vues.length} oublis vus${aveugles.length ? ` ; AVEUGLE sur ${aveugles.join(", ")}` : ""}`);
}

console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
