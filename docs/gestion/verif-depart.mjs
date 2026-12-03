// Prouve la migration 249 (durées de conservation, purge éteinte par défaut, demande de fermeture, export chez l'agence, effacement d'une organisation par l'éditeur)
// sur Postgres en mémoire (PGlite), jamais sur une vraie base. Trois agences inventées (semis-organisations.mjs) ; l'agence C est celle de l'éditeur.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-depart.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-depart.mjs
import { PGlite as PGliteNu } from "@electric-sql/pglite";
import fs from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
const W = process.env.GESTION_SQL || "./";
const { filtres, lireStructure, exporterOrganisation, copiePourLeClient, TABLES_JAMAIS_REMISES } = await import(pathToFileURL(W + "sauvegarde/organisation-lib.mjs"));
// horsEtatFinal : la garde d'ordre qui arrive avec le lot en préparation (une vérification sur une base où une migration est défaite se déclare).
const { autour, retoursApres, migrations, horsEtatFinal = () => {} } = await import(pathToFileURL(W + "verif-migrations.mjs"));
// Chaque base en mémoire pèse plus de cent mégaoctets : celles d'un bloc se ferment avant le suivant, sinon la machine de la CI meurt sans dire pourquoi (03.12.2026).
// V8 ne compte pas cette mémoire : sans ramassage demandé, elle s'accumule même après close().
v8.setFlagsFromString("--expose_gc");
const ramasser = vm.runInNewContext("gc"), ouvertes = new Set(), gardees = new Set();
let fermees = 0;
class PGlite extends PGliteNu {
  constructor(...a) { super(...a); ouvertes.add(this); }
  async close() { ouvertes.delete(this); await super.close(); if (++fermees % 4 === 0) ramasser(); }
}
const liberer = async () => { for (const x of ouvertes) if (!gardees.has(x)) { await x.waitReady.catch(() => {}); await x.close().catch(() => ouvertes.delete(x)); } ramasser(); await new Promise((r) => setTimeout(r, 50)); ramasser(); };
// Une fonction par bloc : les variables d'un bloc écrit au premier niveau du fichier resteraient en vie jusqu'à la fin.
const bloc = async (f) => { await f(); await liberer(); };
const { preparer } = await import(pathToFileURL(W + "semis-organisations.mjs"));
const { q, base, copier, effacerVraiment, photo, PREFIXE, uid, O, semer, sous, viderFichiers, empreinte } = await preparer(PGlite, W);
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); return c; };
const appel = async (db, qui, sql, p = []) => { const r = await sous(db, qui, `select ${sql} b`, p); return r.ok ? r.rows[0].b : { erreur: r.err, code: r.code }; };
const memes = (a, b, sauf = []) => Object.keys(a).filter((t) => !sauf.includes(t) && JSON.stringify(a[t]) !== JSON.stringify(b[t] || []));

const { db: origine } = await base();
gardees.add(origine);
const { idDe } = await semer(origine);
await origine.exec(`set session_replication_role = replica; update profils set plateforme = true where user_id = '${O.C.admin}'; update organisations set created_at = '2020-01-01' where id = '${O.C.org}'; set session_replication_role = origin;`);

// Le métier Banque et Salaires de l'agence A : une fiche émise ce mois-ci, un relevé encore à rapprocher, une dépense de salaire dont la pièce est masquée à qui
// n'a pas le droit Salaires, une pièce au chemin prévu pour la migration 218.
await origine.exec(`set session_replication_role = replica;
  insert into fiduciaire_factures (id, entite_id, entite_slug, type, annee, seq, numero, date_facture, montant, devise, libelle, cas, destinataire, emetteur, organisation_id)
    select ('${PREFIXE.A.slice(0, 7)}' || substr('abc', g, 1) || '-0000-4000-8000-000000009100')::uuid, e, 'secret', 'facture', 2026, 1, 'F-1', '2026-11-30', 10, 'EUR', 'x', 'chez_nous', '{}', '{}', o from (values (1, '${O.A.e1}'::uuid, '${O.A.org}'::uuid), (2, '${O.B.e1}'::uuid, '${O.B.org}'::uuid)) v(g, e, o);
  update paie_fiches set periode = date_trunc('month', now())::date, emise_le = now()::date, statut = 'emise', salarie = '{"nom":"Salariée inventée"}' where entite_id = '${O.A.e1}';
  update banque_imports set rapproche_le = null, statut = 'garde';
  update banque_depenses set categorie = 'salaires' where id = '${idDe("banque_depenses", "A", 0)}';
  insert into storage.objects (bucket_id, name, metadata) values ('banque-pieces', '${O.A.e1}/${idDe("banque_depenses", "A", 0)}/fiche.pdf', '{}'), ('banque-pieces', '${O.A.e1}/mouvements/${idDe("banque_mouvements", "A", 0)}/recu.pdf', '{}');
  set session_replication_role = origin;`);

console.log("== Éteinte par défaut : une agence existante ne perd rien ==");
await bloc(async () => {
  const db = await copier(origine);
  const avant = await photo(db);
  const r = (await q(db, "select purger_conservation() r"))[0].r;
  ok(JSON.stringify(r) === "{}" && !memes(avant, await photo(db)).length, "la purge planifiée tourne sans rien allumé : aucune ligne d'aucune table ne change");
  const l = await appel(db, O.A.admin, "conservation_lire()");
  ok(l.active === false && l.dernier_passage === null && l.familles.length === 8 && !memes(avant, await photo(db)).length, "lire les durées et les comptes n'écrit rien");
  ok(l.familles.every((f) => f.jours === f.defaut && !f.propre && f.jours >= f.mini && f.jours <= f.maxi), `défauts : ${l.familles.map((f) => `${f.famille} ${f.jours}`).join(", ")}`);
  // Les lignes semées datent de mars 2026 : les comptes à blanc les voient.
  const n = Object.fromEntries(l.familles.map((f) => [f.famille, f.a_purger]));
  ok(n.whatsapp_medias === 2 && Object.keys(n).length === 8, `compte à blanc : ${JSON.stringify(n)}`);

  console.log("== Réglage ==");
  for (const [nom, qui] of [["un employé", O.A.employe], ["un visiteur", null]]) ok((await appel(db, qui, "conservation_lire()")).code === "42501" && (await appel(db, qui, "conservation_regler('{}', true)")).code === "42501", `${nom} : ni lecture ni réglage`);
  ok((await appel(db, O.A.admin, `conservation_regler('{"journal": 5}')`)).code === "22023" && (await appel(db, O.A.admin, `conservation_regler('{"corbeille": 365}')`)).code === "22023" && (await appel(db, O.A.admin, `conservation_regler('{"journal": "30 days"}')`)).code === "22023" && (await appel(db, O.A.admin, `conservation_regler('{"clients": 30}')`)).code === "22023", "durée hors limites, texte ou famille inconnue : refusés");
  ok((await appel(db, O.A.admin, `conservation_regler('{"journal": 400}', null, true)`)).code === "42501", "le défaut commun n'est pas à une agence");
  const g = await appel(db, O.A.admin, `conservation_regler('{"journal": 400}')`);
  ok(g.active === false && g.familles.find((f) => f.famille === "journal").jours === 400 && (await appel(db, O.B.admin, "conservation_lire()")).familles.find((f) => f.famille === "journal").jours === 1095, "changer une durée n'allume rien et ne touche pas une autre agence");
  await appel(db, O.C.admin, `conservation_regler('{"journal": 800, "fermeture": 45}', null, true)`);
  ok((await appel(db, O.B.admin, "conservation_lire()")).familles.find((f) => f.famille === "journal").jours === 800 && (await appel(db, O.A.admin, "conservation_lire()")).familles.find((f) => f.famille === "journal").jours === 400, "le défaut de la plateforme vaut pour qui n'a rien réglé, pas pour les autres");
  ok((await appel(db, O.A.admin, `conservation_regler('{"journal": null}')`)).familles.find((f) => f.famille === "journal").jours === 800, "rendre le défaut");
  ok((await q(db, "select 1 from journal where table_name = 'conservation' and organisation_id = $1", [O.A.org])).length === 2, "chaque réglage est au journal de l'organisation");
});

console.log("== Allumée : la purge fait ce que le compte à blanc disait, dans cette agence seule ==");
await bloc(async () => {
  const db = await copier(origine);
  // Une demande ancienne convertie, une récente, un événement encore à traiter, un journal vieux de quatre ans.
  await db.exec(`set session_replication_role = replica;
    update demandes_site set created_at = now() - interval '400 days', traitee_le = now() - interval '399 days';
    insert into demandes_site (id, entite_id, marque, produit_id, devise, statut, dossier_id, created_at) values ('${uid("A", 8001)}', '${O.A.e1}', 'secret', 'tour', 'EUR', 'confirmee', '${idDe("dossiers", "A", 1)}', now() - interval '900 days'), ('${uid("A", 8002)}', '${O.A.e1}', 'secret', 'tour', 'EUR', 'nouvelle', null, now() - interval '10 days');
    insert into whatsapp_evenements (id, type, organisation_id, brut, recu_le) values ('a-traiter', 'message.received', '${O.A.org}', '{}', now() - interval '60 days');
    update whatsapp_evenements set recu_le = now() - interval '40 days' where traite_le is not null;
    update corbeille set supprime_le = now() - interval '100 days';
    insert into journal (entite_id, table_name, action, cible, created_at) select '${O.A.e1}', 'dossiers', 'update', 'vieux', now() - interval '4 years' from generate_series(1, 3);
    insert into journal (entite_id, table_name, action, cible, created_at) values ('${O.B.e1}', 'dossiers', 'update', 'vieux', now() - interval '4 years');
    update notifications set cree_le = now() - interval '100 days' where id = '${idDe("notifications", "A", 0)}'; update notifications set cree_le = now() where id = '${idDe("notifications", "A", 1)}';
    set session_replication_role = origin;`);
  const l = await appel(db, O.A.admin, "conservation_regler('{}', true)");
  const prevu = Object.fromEntries(l.familles.map((f) => [f.famille, f.a_purger]));
  ok(l.active && prevu.journal === 3 && prevu.demandes_site === 2 && prevu.corbeille === 2 && prevu.notifications === 1 && prevu.whatsapp_medias === 2 && prevu.whatsapp_evenements === 2, `compte à blanc : ${JSON.stringify(prevu)}`);
  const avant = await photo(db);
  const r = (await q(db, "select purger_conservation() r"))[0].r;
  ok(Object.keys(r).join() === O.A.org && Object.keys(prevu).every((k) => r[O.A.org][k] === prevu[k]), `la purge fait exactement ces comptes (${JSON.stringify(r[O.A.org])})`);
  const apres = await photo(db);
  const autres = (p) => Object.fromEntries(Object.entries(p).map(([t, x]) => [t, x.filter((y) => y.includes(PREFIXE.B) || y.includes(PREFIXE.C))]));
  ok(!memes(autres(avant), autres(apres)).length, `les agences B et C, purge éteinte, sont identiques ligne pour ligne${memes(autres(avant), autres(apres)).join(", ")}`);
  ok((await q(db, "select 1 from demandes_site where id = any ($1::uuid[])", [`{${uid("A", 8001)},${uid("A", 8002)}}`])).length === 2 && (await q(db, "select 1 from whatsapp_evenements where id = 'a-traiter'")).length === 1, "une demande devenue dossier, une demande récente et un événement à traiter restent");
  const m = (await q(db, "select medias from whatsapp_messages where id = $1", [idDe("whatsapp_messages", "A", 0)]))[0].medias;
  ok(m[0].statut === "efface" && m[0].chemin === null && (await q(db, "select 1 from fichiers_a_effacer where organisation_id = $1 and seau = 'whatsapp'", [O.A.org])).length === 2, "les médias anciens : le message reste, le fichier entre dans la file");
  ok((await appel(db, O.A.admin, "conservation_lire()")).familles.every((f) => f.a_purger === 0), "après la purge, le compte à blanc est à zéro");
  const t = await photo(db); await q(db, "select purger_conservation()");
  ok(!memes(t, await photo(db), ["conservation_etat"]).length, "un second passage ne trouve plus rien et n'écrit rien au journal");
  ok((await appel(db, O.A.admin, "conservation_regler('{}', false)")).active === false && JSON.stringify((await q(db, "select purger_conservation() r"))[0].r) === "{}", "éteinte, elle ne tourne plus");
  const e = await copier(db);
  await e.exec(`update conservation_etat set active = true; alter table notifications add column bloque int; create function casse() returns trigger language plpgsql as $$ begin raise exception 'bloqué'; end $$; create trigger casse before delete on notifications for each row execute function casse(); insert into conservation_etat (organisation_id, active) values ('${O.B.org}', true); update notifications set cree_le = now() - interval '100 days' where organisation_id = '${O.A.org}'; update notifications set cree_le = now() where organisation_id = '${O.B.org}'`);
  const rr = (await q(e, "select purger_conservation() r"))[0].r;
  ok(!(O.A.org in rr) && O.B.org in rr && (await q(e, "select dernier_bilan from conservation_etat where organisation_id = $1", [O.A.org]))[0].dernier_bilan.erreur === "P0001", "l'échec d'une agence n'arrête pas la suivante et se lit à l'écran");
});

console.log("== Les fichiers d'un dossier supprimé : leur propre famille, jamais un dossier que la base ne connaît pas ==");
await bloc(async () => {
  const db = await copier(origine), vieux = uid("A", 9300), recent = uid("A", 9301), inconnu = uid("A", 9302), revenu = idDe("dossiers", "A", 1);
  const f = (d, o = "A") => `${O[o].e1}/${d}/${uid("A", 9310)}-passeport.pdf`;
  await db.exec(`insert into dossiers_disparus (dossier_id, entite_id, disparu_le) values ('${vieux}', '${O.A.e1}', now() - interval '400 days'), ('${recent}', '${O.A.e1}', now() - interval '20 days'), ('${revenu}', '${O.A.e1}', now() - interval '400 days'), ('${uid("B", 9300)}', '${O.B.e1}', now() - interval '400 days');
    insert into storage.objects (bucket_id, name) values ${[f(vieux), f(recent), f(inconnu), f(revenu), f(uid("B", 9300), "B")].map((x) => `('pieces', '${x}')`).join(", ")}`);
  const lu = async () => (await appel(db, O.A.admin, "conservation_lire()")).familles.find((x) => x.famille === "fichiers_oublies");
  ok((await lu()).a_purger === 1 && (await lu()).jours === 365 && (await lu()).mini === 30, "à blanc : un seul fichier, celui du dossier supprimé depuis plus d'un an");
  await db.exec("select purger_conservation()");
  ok(!(await q(db, "select 1 from fichiers_a_effacer")).length, "purge éteinte : rien ne part");
  await appel(db, O.A.admin, "conservation_regler('{}', true)");
  await db.exec("select purger_conservation()");
  ok((await q(db, "select chemin from fichiers_a_effacer where seau = 'pieces'")).map((x) => x.chemin).join() === f(vieux), "allumée : lui seul entre dans la file ; ni le dossier récent, ni celui qui est revenu, ni un dossier inconnu de la base, ni une autre agence");
  ok((await lu()).a_purger === 0, "compté une seule fois");
});

console.log("== La purge ne touche pas à l'argent de ce qui existe ; un dossier supprimé part en entier ==");
await bloc(async () => {
  const db = await copier(origine);
  const E = O.A.e1, D = (n) => uid("A", 8100 + n), vieux = "now() - interval '3000 days'";
  const hist = (n, dossier, type, action = "update") => `insert into documents_historique (document_id, dossier_id, entite_id, action, ligne, archive_le) values ('${uid("A", 8150 + n)}', '${dossier}', '${E}', '${action}', '{"type":"${type}","contenu":{}}', ${vieux});`;
  const corb = (n, liees) => `insert into corbeille (entite_id, table_name, ligne, liees, supprime_le) values ('${E}', 'dossiers', '{"id":"${D(n)}"}', '${JSON.stringify(liees)}', ${vieux});`;
  await db.exec(`set session_replication_role = replica; delete from documents_historique; delete from corbeille;
    insert into documents (id, entite_id, dossier_id, type, date_emission, contenu) select x, '${E}', '${idDe("dossiers", "A", 1)}', t, '2016-01-01', '{}' from (values ('${uid("A", 8152)}'::uuid, 'facture'), ('${uid("A", 8153)}'::uuid, 'facture_locale')) v(x, t);
    ${hist(1, D(1), "devis")} ${hist(2, D(1), "facture")} ${hist(3, D(1), "facture_locale")}
    ${corb(2, { paiements: [] })} ${hist(4, D(2), "devis", "delete")}
    ${corb(3, { paiements: [{ id: uid("A", 8190), montant: 10 }] })} ${corb(4, {})} ${hist(5, D(4), "facture", "delete")}
    ${["paiements", "documents", "reservations_nets", "fiduciaire_factures", "dossiers"].map((t) => `insert into journal (entite_id, table_name, action, cible, created_at) values ('${E}', '${t}', 'update', 'argent', ${vieux});`).join(" ")}
    set session_replication_role = origin;`);
  const l = await appel(db, O.A.admin, `conservation_regler('{"journal": 90, "documents_historique": 30, "corbeille": 7}', true)`);
  const prevu = Object.fromEntries(l.familles.map((f) => [f.famille, f.a_purger]));
  const avant = await photo(db);
  const r = (await q(db, "select purger_conservation() r"))[0].r[O.A.org];
  const apres = await photo(db);
  const types = (await q(db, "select ligne->>'type' t from documents_historique order by 1")).map((x) => x.t).join();
  ok(types === "facture,facture_locale" && r.documents_historique === 1, `anciennes versions, durées au minimum : un vieux devis part, les versions de factures qui existent restent, les copies des dossiers partis les suivent (${types})`);
  ok((await q(db, "select table_name t from journal where cible = 'argent' order by 1")).map((x) => x.t).join() === "documents,fiduciaire_factures,paiements,reservations_nets", "journal : les changements de paiements, de nets et de factures restent, le reste part");
  ok((await q(db, "select ligne->>'id' i from corbeille order by 1")).map((x) => x.i).join() === "" && r.corbeille === 3, "corbeille : un dossier supprimé part, payé, facturé ou non");
  // Constat 10 : ce qui part est ce qui était annoncé, dans toute la base.
  const perdues = Object.keys(avant).reduce((n, t) => n + Math.max(0, avant[t].length - (apres[t] || []).length), 0) + 1; // +1 : la ligne de bilan ajoutée au journal
  const annonce = Object.entries(prevu).filter(([k]) => k !== "whatsapp_medias").reduce((n, [, v]) => n + v, 0);
  ok(Object.keys(prevu).every((k) => prevu[k] === r[k]) && perdues === annonce + 2, `lignes parties de toute la base : ${perdues}, annoncées à blanc : ${annonce}, plus les deux copies de documents des dossiers partis de la corbeille`);
  // Au-delà de la limite d'un passage : les dossiers encore en corbeille gardent de quoi se restaurer.
  const b = await copier(origine);
  await b.exec(`set session_replication_role = replica; delete from documents_historique; delete from corbeille; ${[1, 2, 3, 4, 5, 6].map((n) => corb(n, {}) + hist(n, D(n), "devis", "delete")).join(" ")} set session_replication_role = origin;`);
  await b.query("select conservation_passer($1, false, 2)", [O.A.org]);
  ok((await q(b, "select count(*)::int n from corbeille"))[0].n === 4 && (await q(b, "select count(*)::int n from documents_historique h where exists (select 1 from corbeille c where c.ligne->>'id' = h.dossier_id::text)"))[0].n === 4, "passage limité à deux lignes : deux dossiers partent, les quatre autres gardent leurs versions");
});

console.log("== Un compte sans organisation, désactivé ou d'une agence suspendue ne passe aucune garde ==");
await bloc(async () => {
  // Chaque fonction des migrations 248 et 249 ouverte aux comptes, appelée contre l'agence B. La liste vient du catalogue : une fonction sans essai fait échouer.
  const b1 = idDe("clients", "B", 0), file = { seau: "pieces", chemin: `${O.B.e1}/${idDe("dossiers", "B", 0)}/passeport-quartefeuille.pdf` };
  const APPELS = {
    effacer_personne: `effacer_personne(array['${b1}']::uuid[])`, effacements_faits: `effacements_faits('${O.B.org}')`, fichiers_a_vider: `fichiers_a_vider('${O.B.org}')`,
    fichiers_vides: `fichiers_vides('[${JSON.stringify(file)}, {"seau":"pieces","chemin":"parti.pdf"}]', '${O.B.org}')`, fichier_en_effacement: `fichier_en_effacement('${file.seau}', '${file.chemin}')`, peut_vider_fichier: `peut_vider_fichier('${file.seau}', '${file.chemin}')`,
    fichiers_caches: `md5('${file.seau}/${file.chemin}') in (select fichiers_caches())`, fichiers_vidables: `md5('${file.seau}/${file.chemin}') in (select fichiers_vidables())`,
    conservation_lire: `conservation_lire('${O.B.org}')`, conservation_regler: `conservation_regler('{"journal": 400}', true, false, '${O.B.org}')`, fermeture_en_cours: `fermeture_en_cours('${O.B.org}')`, fermeture_etat: `fermeture_etat('${O.B.org}')`,
    dossier_suppression: `dossier_suppression('${idDe("dossiers", "B", 0)}')`,
    demander_fermeture: "demander_fermeture('Agence B')", annuler_fermeture: `annuler_fermeture('${O.B.org}')`, export_tables: `export_tables('${O.B.org}')`, export_page: `export_page('clients', 0, 10, '${O.B.org}')`,
    noter_export: `noter_export(0, '${O.B.org}')`, effacer_organisation: `effacer_organisation('${O.B.org}', 'Agence B', false, 'x', true)`,
  };
  const texte = ["migration-248-effacer-personne.sql", "migration-249-conservation-depart.sql"].map((f) => fs.readFileSync(W + f, "utf8")).join("\n");
  const ouvertes = (await q(origine, "select distinct proname p from pg_proc where pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', oid, 'execute') and prorettype <> 'trigger'::regtype order by 1")).map((x) => x.p).filter((p) => new RegExp(`create or replace function ${p}\\(`).test(texte));
  ok(ouvertes.length === Object.keys(APPELS).length && ouvertes.every((p) => APPELS[p]), `les ${ouvertes.length} fonctions ouvertes ont leur essai${ouvertes.filter((p) => !APPELS[p]).map((p) => ` ; SANS ESSAI : ${p}`).join("")}`);
  const base1 = await copier(origine);
  await base1.exec(`set session_replication_role = replica;
    insert into fichiers_a_effacer (organisation_id, seau, chemin) values ('${O.B.org}', '${file.seau}', '${file.chemin}'), ('${O.B.org}', 'pieces', 'parti.pdf'), ('${O.A.org}', 'pieces', '${O.A.e1}/${idDe("dossiers", "A", 0)}/passeport-quartefeuille.pdf');
    insert into fermetures_organisation (organisation_id, effacable_le) values ('${O.B.org}', now() - interval '1 day');
    insert into auth.users (id, email) values ('${uid("A", 9101)}', 'sans@agence.test'), ('${uid("A", 9102)}', 'sans-employe@agence.test'); insert into profils (user_id, email, actif, super_admin, organisation_id) values ('${uid("A", 9101)}', 'sans@agence.test', true, true, null), ('${uid("A", 9102)}', 'sans-employe@agence.test', true, false, null);
    update profils set actif = false where user_id = '${O.B.admin2}'; set session_replication_role = origin;`);
  const suspendue = await copier(base1);
  // Comme dans une agence suspendue (migration 251) : l'organisation ouverte est vide, l'administration reste vraie.
  await suspendue.exec("create or replace function mon_organisation() returns uuid language sql stable security definer set search_path = public as $$ select null::uuid $$; create or replace function est_super_admin() returns boolean language sql stable security definer set search_path = public as $$ select true $$;");
  for (const [nom, db, qui] of [["administration sans organisation", base1, uid("A", 9101)], ["compte sans organisation ni droit", base1, uid("A", 9102)], ["ancienne administration de B, désactivée", base1, O.B.admin2], ["compte inconnu", base1, uid("A", 9103)], ["administration de A, organisation vide", suspendue, O.A.admin], ["administration de A, en service", base1, O.A.admin]]) {
    const avant = await photo(db), passes = [];
    for (const [f, sql] of Object.entries(APPELS)) {
      const r = await appel(db, qui, sql);
      if (!(r === false || r?.code === "42501" || (f === "demander_fermeture" && r?.code === "42501"))) passes.push(`${f} : ${JSON.stringify(r).slice(0, 120)}`);
    }
    const bouge = memes(avant, await photo(db));
    ok(!passes.length && !bouge.length, `${nom} : ${Object.keys(APPELS).length} refus, base identique${passes.length ? ` ; PASSE ${passes.join(" ; ")}` : ""}${bouge.length ? ` ; ÉCRIT ${bouge.join(", ")}` : ""}`);
  }
  ok((await appel(suspendue, O.A.admin, `fichier_en_effacement('pieces', '${O.A.e1}/${idDe("dossiers", "A", 0)}/passeport-quartefeuille.pdf')`)) === true, "une agence suspendue ne relit pas, par son export, un fichier de la file");
  ok((await appel(base1, O.B.admin, "fichiers_a_vider()")).length >= 2, "témoin : l'administration de B, elle, lit sa file");
});

console.log("== Demander la fermeture, l'annuler ==");
const depart = await copier(origine);
gardees.add(depart);
await bloc(async () => {
  ok((await appel(depart, O.A.employe, "demander_fermeture('Agence A')")).code === "42501" && (await appel(depart, O.A.admin, "demander_fermeture('Agence')")).code === "42501", "un employé, ou un nom mal tapé : refusé");
  ok(/ne se ferme pas/.test((await appel(depart, O.C.admin, "demander_fermeture('Agence C')")).erreur), "l'organisation éditrice ne se ferme pas");
  const f = await appel(depart, O.A.admin, "demander_fermeture(' agence a ')");
  const jours = (new Date(f.demande.effacable_le) - new Date(f.demande.demandee_le)) / 864e5;
  ok(Math.abs(jours - 30) < 0.1 && (await appel(depart, O.A.admin, "fermeture_en_cours($1)", [O.A.org])) !== null && (await appel(depart, O.C.admin, "fermeture_en_cours($1)", [O.A.org])) !== null, "la demande est datée, effaçable trente jours plus tard, lue par l'agence et par l'éditeur");
  for (const [nom, qui] of [["une autre agence", O.B.admin], ["un employé de l'agence", O.A.employe], ["un visiteur", null]]) ok((await appel(depart, qui, "fermeture_en_cours($1)", [O.A.org])).code === "42501", `fermeture_en_cours : refusée à ${nom}`);
  const encore = await appel(depart, O.A.admin2, "demander_fermeture('Agence A')");
  ok(encore.demande.effacable_le === f.demande.effacable_le, "une seconde demande ne repousse ni n'avance la date");
  ok((await q(depart, "select user_id from notifications where donnees->>'evenement' = 'fermeture'")).map((x) => x.user_id).sort().join() === [O.A.admin2, O.C.admin].sort().join(), "l'autre administratrice et l'éditeur sont prévenus");
  ok((await q(depart, "select statut from organisations where id = $1", [O.A.org]))[0].statut === (await q(origine, "select statut from organisations where id = $1", [O.A.org]))[0].statut && !(await sous(depart, O.A.employe, "insert into clients (entite_id, nom) values ($1, 'Pendant la rétractation')", [O.A.e1])).err, "le statut de l'organisation ne bouge pas, l'agence travaille normalement");
  ok((await appel(depart, O.C.admin, "fermeture_etat()")).demandes[0].nom === "Agence A" && (await appel(depart, O.A.admin, "fermeture_etat()")).demandes.length === 0, "l'éditeur voit la liste des demandes, l'agence seulement la sienne");
  ok((await appel(depart, O.B.admin, "annuler_fermeture($1)", [O.A.org])).code === "42501" && (await appel(depart, O.A.admin2, "annuler_fermeture()")).demande === null && (await appel(depart, O.A.admin, "fermeture_en_cours($1)", [O.A.org])) === null, "une autre agence ne peut pas l'annuler, une administratrice de l'agence si");
  ok((await appel(depart, O.A.admin, "demander_fermeture('Agence A')")).demande !== null, "elle peut être redemandée");
});

console.log("== L'export dans le navigateur est celui de la ligne de commande ==");
await bloc(async () => {
  const t = await appel(origine, O.A.admin, "export_tables()");
  const cli = copiePourLeClient(await exporterOrganisation((sql) => q(origine, sql), O.A.org));
  const attendues = Object.entries(cli.tables).filter(([n]) => n.startsWith("public.")).map(([n, l]) => [n.slice(7), l]);
  const ecarts = [];
  const norme = (l) => JSON.stringify(l.map((x) => JSON.stringify(x, Object.keys(x).sort())).sort());
  for (const [n, l] of attendues) {
    const annonce = t.tables.find((x) => x.table === n);
    if (!annonce) { ecarts.push(`${n} absente`); continue; }
    const lues = [];
    for (let d = 0; d < annonce.lignes; d += 1) lues.push(...(await appel(origine, O.A.admin, "export_page($1, $2, 1)", [n, d])));
    if (norme(lues) !== norme(l)) ecarts.push(`${n} : ${lues.length} ligne(s) au lieu de ${l.length}`);
  }
  for (const x of t.tables) if (!attendues.some(([n]) => n === x.table)) ecarts.push(`${x.table} en trop`);
  ok(!ecarts.length, `mêmes ${attendues.length} tables, mêmes lignes, page par page${ecarts.length ? ` : ${ecarts.join(" ; ")}` : ""}`);
  const pieces = ["paie_fiches", "paie_employes", "banque_mouvements", "banque_rapprochements", "banque_depenses", "fiduciaire_factures", "fiduciaire_releves"];
  ok(pieces.every((n) => t.tables.find((x) => x.table === n)?.lignes > 0) && (await appel(origine, O.A.admin, "export_page('paie_fiches')"))[0].salarie.nom === "Salariée inventée", `l'export contient ${pieces.join(", ")}, les copies figées des fiches comprises`);
  const masquee = `${O.A.e1}/${idDe("banque_depenses", "A", 0)}/fiche.pdf`;
  ok((await sous(origine, O.A.admin, "select 1 from storage.objects where name = $1", [masquee], { operation: "storage.object.get_authenticated" })).rows.length === 1, "la pièce de salaire masquée par la 213 est lue par l'administration générale qui exporte");
  ok(TABLES_JAMAIS_REMISES.filter((x) => x.startsWith("public.")).every((x) => !t.tables.some((y) => `public.${y.table}` === x)), "comptes, clés, coûts, registre et comptabilité de l'éditeur ne sortent pas");
  ok(t.fichiers.length === cli.fichiers.filter((f) => f.dossier !== "whatsapp-sortant").length && t.fichiers.every((f) => f.chemin.startsWith(PREFIXE.A)), `les ${t.fichiers.length} fichiers de l'agence sont listés, aucun d'une autre`);
  // Chaque fichier annoncé se télécharge bien par les droits de l'administration.
  const lus = (await sous(origine, O.A.admin, "select name from storage.objects", [], { operation: "storage.object.get_authenticated" })).rows.map((x) => x.name);
  const illisibles = t.fichiers.filter((f) => !lus.includes(f.chemin) && !f.chemin.includes("oublie-"));
  ok(!illisibles.length, `l'administration lit chaque fichier annoncé (un fichier sans ligne, « oublié », est listé comme manquant)${illisibles.map((x) => x.chemin).join(", ")}`);
  // Une longue file ne ralentit pas l'export : elle se lit une fois, pas une fois par fichier. Et un fichier de la file n'est pas annoncé.
  const longue = await copier(origine);
  await longue.exec(`insert into storage.objects (bucket_id, name) select 'pieces', '${O.A.e1}/lot/' || g || '.pdf' from generate_series(1, 2000) g; insert into fichiers_a_effacer (organisation_id, seau, chemin) select '${O.A.org}', 'pieces', '${O.A.e1}/lot/' || g || '.pdf' from generate_series(1, 8000) g where g > 1000;`);
  const t0 = Date.now(), el = await appel(longue, O.A.admin, "export_tables()"), ms = Date.now() - t0;
  ok(el.fichiers.filter((f) => f.chemin.includes("/lot/")).length === 1000 && ms < 4000, `2 000 fichiers, 7 000 en file : export en ${ms} ms, les 1 000 fichiers en file n'y sont pas`);
  await longue.close();
  for (const [nom, qui] of [["un employé", O.A.employe], ["une autre agence", O.B.admin], ["un visiteur", null]]) ok((await appel(origine, qui, "export_page('clients', 0, 10, $1)", [O.A.org])).code === "42501" && (await appel(origine, qui, "export_tables($1)", [O.A.org])).code === "42501", `${nom} : refusé`);
  ok((await appel(origine, O.A.admin, "export_page('assistant_journal')")).code === "42501" && (await appel(origine, O.A.admin, "export_page('sauvegarde_suivi')")).code === "42501" && (await appel(origine, O.A.admin, `export_page('clients x; drop table clients; --')`)).code === "42501", "table exclue, table de la plateforme ou texte piégé : refusés");
});

console.log("== Effacer l'organisation : l'éditeur seul, après la rétractation, à blanc d'abord ==");
await bloc(async () => {
  const db = depart;
  const avant = await photo(db);
  const eff = (qui, org, nom = null, essai = true, jeton = null, sansExport = false) => appel(db, qui, "effacer_organisation($1, $2, $3, $4, $5)", [org, nom, essai, jeton, sansExport]);
  for (const [nom, qui] of [["l'administration de l'agence", O.A.admin], ["celle d'une autre", O.B.admin], ["un employé", O.A.employe], ["un visiteur", null]]) ok((await eff(qui, O.A.org)).code === "42501", `${nom} : refusée`);
  ok((await eff(O.C.admin, O.C.org)).refus === "editrice" && (await eff(O.C.admin, O.B.org)).refus === "sans_demande" && (await eff(O.C.admin, uid("B", 99999))).refus === "introuvable", "l'organisation éditrice, une agence qui n'a rien demandé, une agence inconnue : refusées");
  ok(!memes(avant, await photo(db)).length, "aucun de ces refus n'a effacé une ligne (défaut du 02.12.2026 : l'agence sans demande partait, puis le refus s'affichait)");
  const essai = await eff(O.C.admin, O.A.org);
  ok(essai.essai && essai.possible === false && essai.efface.clients === 3 && essai.fichiers === 14 && !memes(avant, await photo(db)).length, `à blanc pendant la rétractation : ${Object.keys(essai.efface || {}).length} familles, ${essai.fichiers} fichiers, rien d'écrit${essai.erreur || ""}`);
  ok((await eff(O.C.admin, O.A.org, "Agence A", false, essai.jeton)).refus === "delai", "effacer pendant la rétractation : refusé");
  await db.exec(`update fermetures_organisation set effacable_le = now() - interval '1 hour' where organisation_id = '${O.A.org}'`);
  const pret = await eff(O.C.admin, O.A.org);
  const avantRefus = await photo(db);
  ok((await eff(O.C.admin, O.A.org, "Agence B", false, pret.jeton)).refus === "nom" && (await eff(O.C.admin, O.A.org, "Agence A", false, "x", true)).refus === "perime", "un nom mal tapé ou un aperçu périmé : refusés");
  ok(!memes(avantRefus, await photo(db)).length && (await q(db, "select 1 from organisations")).length === 3, "et rien n'a bougé, les trois agences sont là");
  // Une clé de chaque agence au coffre : celle de A part avec elle, celle de B reste.
  await db.exec(`insert into vault.secrets (id, secret) values ('${uid("A", 9001)}', 'cle-a'), ('${uid("B", 9001)}', 'cle-b'); set session_replication_role = replica; update whatsapp_comptes set secret_id = '${uid("A", 9001)}' where organisation_id = '${O.A.org}'; update whatsapp_comptes set secret_id = '${uid("B", 9001)}' where organisation_id = '${O.B.org}'; set session_replication_role = origin;`);
  // L'effacement relit lui-même la demande : annulée ou repoussée après l'aperçu, il refuse, quel que soit le statut de l'agence.
  for (const [nom, sql, refus] of [["annulée", "annulee_le = now()", "sans_demande"], ["repoussée", "effacable_le = now() + interval '1 day'", "delai"]]) for (const st of ["actif", "suspendu"]) {
    const t = await copier(db);
    await t.exec(`set session_replication_role = replica; update fermetures_organisation set ${sql} where organisation_id = '${O.A.org}'; update organisations set statut = '${st}' where id = '${O.A.org}'; set session_replication_role = origin;`);
    const p = await photo(t);
    ok((await appel(t, O.C.admin, "effacer_organisation($1, $2, $3, $4)", [O.A.org, "Agence A", false, pret.jeton])).refus === refus && !memes(p, await photo(t)).length, `demande ${nom} après l'aperçu, agence « ${st} » : refusé, rien d'effacé`);
    await t.close();
  }
  const avantVrai = await photo(db);
  const sauvegarde = await db.dumpDataDir();
  // Les pièces que l'agence devra garder seule, et les cas du mois en cours : une fiche de salaire émise, un relevé en cours d'import, une pièce de salaire.
  const PIECES = ["paie_fiches", "paie_employes", "paie_compteurs", "banque_mouvements", "banque_rapprochements", "banque_depenses", "banque_imports", "fiduciaire_factures", "fiduciaire_releves", "fiduciaire_compteurs", "banque_comptes_secrets"];
  const combien = async (t, org) => Number((await q(db, `select count(*) n from ${t} x where ${(await q(db, "select filtre_organisation($1) f", [t]))[0].f}`, [org]))[0].n);
  ok((await Promise.all(PIECES.map((t) => combien(t, O.A.org)))).every((n) => n > 0), `témoin : ${PIECES.length} tables Banque, Salaires et fiduciaire remplies, celles sans organisation_id comprises`);
  const archives = { A: await combien("journaux_archives", O.A.org), B: await combien("journaux_archives", O.B.org) };
  const orphelines = JSON.stringify(await q(db, "select cle, n from references_orphelines() order by 1"));
  ok((await eff(O.C.admin, O.A.org, "agence a", false, pret.jeton)).refus === "sans_export" && (await q(db, "select 1 from organisations where id = $1", [O.A.org])).length === 1, "sans export téléchargé depuis la demande : refusé");
  for (const [nom, qui] of [["un employé", O.A.employe], ["une autre agence", O.B.admin]]) ok((await appel(db, qui, "noter_export(0, $1)", [O.A.org])).code === "42501", `${nom} ne note pas l'export`);
  ok((await appel(db, O.B.admin, "noter_export(0)")) === false, "sans demande de fermeture, rien à noter");
  const renonce = await copier(db);
  const rr = await appel(renonce, O.C.admin, "effacer_organisation($1, $2, $3, $4, $5)", [O.A.org, "agence a", false, pret.jeton, true]);
  ok(rr.recu && (await q(renonce, "select perimetre->>'export' e from effacements where id = $1", [rr.recu]))[0].e === "renonce", "l'éditeur qui écrit que l'agence a reçu ses données ou y renonce peut effacer, et le registre le garde");
  await renonce.close();
  ok((await appel(db, O.A.admin, "noter_export(0)")) === false && !(await eff(O.C.admin, O.A.org)).exporte_le, "un export jamais commencé ne se note pas");
  await appel(db, O.A.admin, "export_tables()");
  ok((await appel(db, O.A.admin, "noter_export(0)")) === true && (await eff(O.C.admin, O.A.org)).exporte_le, "l'export téléchargé se note et l'éditeur le voit");
  // Un export d'avant le dernier jour de travail : refusé, et l'aperçu compte ce qui manque.
  const travail = await copier(db);
  const dates = await q(travail, "select table_name t, column_name c from information_schema.columns where table_schema = 'public' and data_type = 'timestamp with time zone' and column_name in ('created_at', 'cree_le', 'recu_le', 'envoye_le', 'importe_le', 'updated_at', 'maj_le', 'modifie_le', 'annule_le') and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')");
  await travail.exec(`set session_replication_role = replica; ${dates.map((x) => `update "${x.t}" set "${x.c}" = "${x.c}" - interval '60 days';`).join(" ")} set session_replication_role = origin; update fermetures_organisation set exporte_le = now() - interval '31 days', exporte_manquants = 1`);
  const avantTravail = await appel(travail, O.C.admin, "effacer_organisation($1)", [O.A.org]);
  ok(avantTravail.travail_depuis === 0 && avantTravail.exporte_le && avantTravail.exporte_manquants === 1, "export ancien, rien saisi depuis : il suffit, sa date et ses fichiers manquants sont rendus");
  await sous(travail, O.A.employe, "insert into clients (entite_id, nom) values ($1, 'Saisie après l''export')", [O.A.e1]);
  const perime = await appel(travail, O.C.admin, "effacer_organisation($1)", [O.A.org]);
  const refusP = await appel(travail, O.C.admin, "effacer_organisation($1, $2, $3, $4)", [O.A.org, "agence a", false, perime.jeton]);
  ok(perime.travail_depuis === 1 && refusP.refus === "export_perime" && (await q(travail, "select 1 from organisations where id = $1", [O.A.org])).length === 1, `une cliente saisie après l'export : refusé, rien d'effacé${refusP.refus === "export_perime" ? "" : ` : ${JSON.stringify([perime.travail_depuis, refusP]).slice(0, 200)}`}`);
  const malgre = await appel(travail, O.C.admin, "effacer_organisation($1, $2, $3, $4, $5)", [O.A.org, "agence a", false, perime.jeton, true]);
  ok(malgre.recu && (await q(travail, "select perimetre->>'export' e from effacements where id = $1", [malgre.recu]))[0].e === "renonce", "avec la renonciation écrite, l'éditeur peut, et le registre le dit");
  await travail.close();
  // Une saisie PENDANT l'export : il a lu les clients, la cliente arrive, puis il se note. La date retenue est celle de son début.
  for (const [quoi, ecrire] of [["une cliente saisie", (t) => sous(t, O.A.employe, "insert into clients (entite_id, nom) values ($1, 'Saisie pendant l''export')", [O.A.e1])],
    ["un message WhatsApp reçu", (t) => t.exec(`insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) select id, 'entrant', 'client', 'text', 'Bonjour', now() from whatsapp_conversations where organisation_id = '${O.A.org}' limit 1`)],
    ["une demande du site", (t) => t.exec(`set session_replication_role = replica; insert into demandes_site select (jsonb_populate_record(d, jsonb_build_object('id', gen_random_uuid(), 'ref', 'PENDANT', 'created_at', now()))).* from demandes_site d join entites e on e.id = d.entite_id where e.organisation_id = '${O.A.org}' limit 1; set session_replication_role = origin`)]]) {
    const t = await copier(db);
    await appel(t, O.A.admin, "export_tables()");
    await ecrire(t);
    const note = await appel(t, O.A.admin, "noter_export(0)"), e = await appel(t, O.C.admin, "effacer_organisation($1)", [O.A.org]);
    const refus = await appel(t, O.C.admin, "effacer_organisation($1, $2, $3, $4)", [O.A.org, "agence a", false, e.jeton]);
    ok(note === true && e.travail_depuis === 1 && refus.refus === "export_perime", `${quoi} pendant que l'export tourne : comptée, l'effacement attend un nouvel export${refus.refus === "export_perime" ? "" : ` : ${JSON.stringify([note, e.travail_depuis, refus]).slice(0, 200)}`}`);
    await appel(t, O.A.admin, "export_tables()"); await appel(t, O.A.admin, "noter_export(0)");
    ok((await appel(t, O.C.admin, "effacer_organisation($1)", [O.A.org])).travail_depuis === 0, "… et un export refait après la lève");
    await t.close();
  }
  {
    // Deux exports du même compte : le premier fini ne prend pas le début du second (R451-B34). Une dépense ancienne corrigée compte (R451-B35).
    const t = await copier(db);
    await appel(t, O.A.admin, "export_tables()");
    await sous(t, O.A.employe, "insert into clients (entite_id, nom) values ($1, 'Entre deux exports')", [O.A.e1]);
    await appel(t, O.A.admin, "export_tables()"); await appel(t, O.A.admin, "noter_export(0)");
    ok((await appel(t, O.C.admin, "effacer_organisation($1)", [O.A.org])).travail_depuis === 1, "une saisie entre deux exports lancés ensemble est comptée");
    await appel(t, O.A.admin, "export_tables()"); await appel(t, O.A.admin, "noter_export(0)");
    const avantD = (await appel(t, O.C.admin, "effacer_organisation($1)", [O.A.org])).travail_depuis;
    await t.exec(`set session_replication_role = replica; update banque_depenses set note = 'corrigée', maj_le = now() where id = '${idDe("banque_depenses", "A", 1)}'; set session_replication_role = origin;`);
    ok(avantD === 0 && (await appel(t, O.C.admin, "effacer_organisation($1)", [O.A.org])).travail_depuis === 1, "une dépense ancienne corrigée après l'export est comptée");
    await t.close();
  }
  const lireArchives = (org) => q(db, "select id, journal, archive_le, archive_par, ligne from journaux_archives where organisation_id = $1 order by id", [org]);
  const AUTEUR = ["par", "par_nom", "user_id"], archA = await lireArchives(O.A.org), archB = JSON.stringify(await lireArchives(O.B.org));
  const sansAuteur = (l) => l.map(({ archive_par, ligne, ...x }) => ({ ...x, ligne: Object.fromEntries(Object.entries(ligne).filter(([k]) => !AUTEUR.includes(k))) }));
  ok(archA.some((x) => AUTEUR.some((k) => x.ligne[k])), "témoin : avant l'effacement, les archives de l'agence nomment leur auteur");
  const fait = await eff(O.C.admin, O.A.org, "agence a", false, pret.jeton);
  ok((await Promise.all(PIECES.map((t) => combien(t, O.A.org)))).every((n) => n === 0) && (await Promise.all(PIECES.map((t) => combien(t, O.B.org)))).every((n) => n > 0), "ces tables sont vides pour l'agence partie, compteurs compris, et intactes pour une autre");
  ok(JSON.stringify(await q(db, "select cle, n from references_orphelines() order by 1")) === orphelines, "aucune ligne orpheline de plus dans la base");
  const archApres = await lireArchives(O.A.org);
  ok(fait.archives_gardees === archives.A && archives.A > 0 && JSON.stringify(sansAuteur(archApres)) === JSON.stringify(sansAuteur(archA)) && archApres.every((x) => x.archive_par === null && AUTEUR.every((k) => x.ligne[k] === null || x.ligne[k] === undefined)), `journaux_archives garde ses ${archives.A} ligne(s), montants et dates compris, sans leur auteur, et ne se remplit pas pendant l'effacement`);
  ok(JSON.stringify(await lireArchives(O.B.org)) === archB, "les archives d'une autre agence gardent le leur");
  ok(fait.recu && JSON.stringify(fait.efface) === JSON.stringify(pret.efface), `effacée, exactement comme annoncé${fait.recu ? "" : ` : ${JSON.stringify(fait)}`}`);
  ok((await q(db, "select secret from vault.secrets")).map((x) => x.secret).join() === "cle-b", "la clé de l'agence quitte le coffre, celle de l'autre y reste");
  const apres = await photo(db);
  // demandes_essai est à la plateforme : une demande d'essai n'est à aucune agence. encaissements_gardes : la comptabilité de l'éditeur.
  const SAUF = ["effacements", "fichiers_a_effacer", "storage.objects", "demandes_essai", "journaux_archives", "encaissements_gardes"], MARQUE = `${PREFIXE.A}-0000-4000`;
  const restes = Object.entries(apres).filter(([t, l]) => !SAUF.includes(t) && l.some((x) => x.includes(MARQUE))).map(([t, l]) => `${t} (${l.find((x) => x.includes(MARQUE)).slice(0, 200)})`);
  ok(!restes.length, `plus une ligne de l'agence A dans ${Object.keys(apres).length} tables, comptes de connexion compris${restes.length ? ` ; RESTE ${restes.join(" ; ")}` : ""}`);
  const { colonnes } = await lireStructure((sql) => q(db, sql));
  const { retenus } = filtres(colonnes, O.A.org);
  let n = 0; for (const [t, f] of Object.entries(retenus)) if (!["storage.objects", "public.effacements", "public.fichiers_a_effacer", "public.journaux_archives", "public.encaissements_gardes"].includes(t)) n += Number((await q(db, `select count(*) n from ${t} where ${f}`))[0].n);
  ok(n === 0, "l'export en ligne de commande n'y trouve plus rien non plus");
  // L'alerte de fermeture a créé des envois vers l'éditeur : ils sont à une notification de A, et partent avec elle.
  const deA = new Set(avantVrai.notifications.filter((x) => x.includes(O.A.org)).map((x) => JSON.parse(x).id));
  const sansA = (p) => Object.fromEntries(Object.entries(p).map(([t, l]) => [t, l.filter((x) => !x.includes(MARQUE) && !(t === "notifications_envois" && deA.has(JSON.parse(x).notification_id)))]));
  const bouge = memes(sansA(avantVrai), sansA(apres));
  ok(!bouge.length, `les agences B et C et les tables de la plateforme : identiques ligne pour ligne${bouge.length ? `, sauf ${bouge.join(", ")}` : ""}`);
  const v = await viderFichiers(db, O.C.admin, O.A.org);
  ok(v.n === 14 && v.bilan.restent === 0 && (await q(db, "select 1 from storage.objects where name like $1", [`${PREFIXE.A}%`])).length === 0 && (await q(db, "select 1 from storage.objects")).length === 24, "l'éditeur vide la file : les 14 fichiers de A partent, pièce de salaire et chemin de la 218 compris, les 24 autres restent");
  const reg = (await q(db, "select genre, cibles, perimetre from effacements where organisation_id = $1", [O.A.org]))[0];
  ok(reg.genre === "organisation" && !JSON.stringify(reg).includes("Agence A"), "le registre garde la date et les comptes, pas le nom");
  ok((await appel(db, O.C.admin, "effacer_organisation($1)", [O.A.org])).refus === "introuvable", "une seconde fois : introuvable");

  const registre = (await q(db, "select registre_effacements() r"))[0].r;
  const restauree = new PGlite({ loadDataDir: sauvegarde });
  ok((await q(restauree, "select 1 from organisations where id = $1", [O.A.org])).length === 1, "témoin : une sauvegarde restaurée fait revenir l'agence");
  const avantBlanc = await photo(restauree);
  const blanc = (await q(restauree, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]))[0].r;
  ok(blanc.essai && blanc.liste[0].etat === "a_refaire" && blanc.liste[0].genre === "organisation" && blanc.liste[0].efface.clients === 3 && !memes(avantBlanc, await photo(restauree)).length, "le rejeu à blanc annonce l'agence et ses comptes, rien n'est écrit");
  // Constat 13 : un effacement d'agence refusé ne passe jamais pour refait.
  const refusee = new PGlite({ loadDataDir: sauvegarde });
  await refusee.exec(`set session_replication_role = replica; update profils set plateforme = true where user_id = '${O.A.admin}'; set session_replication_role = origin;`);
  let dit = ""; try { await q(refusee, "select rejouer_effacements($1::jsonb) r", [JSON.stringify(registre)]); } catch (e) { dit = e.message; }
  ok(/non rejoué : editrice/.test(dit) && !(await q(refusee, "select 1 from effacements")).length, "une agence dont l'effacement est refusé arrête le rejeu et le dit, rien n'est marqué refait");
  const r = (await q(restauree, "select rejouer_effacements($1::jsonb, false, $2) r", [JSON.stringify(registre), blanc.jeton]))[0].r;
  const p2 = await photo(restauree);
  ok(r.rejoues === 1 && !Object.entries(p2).some(([t, l]) => !SAUF.includes(t) && l.some((x) => x.includes(MARQUE))) && !memes(sansA(avantVrai), sansA(p2)).length, "le rejeu l'efface de nouveau, sans toucher les autres");

  // Ce que l'agence a payé à l'éditeur (migration 252, imitée ici si elle n'est pas là) reste à l'éditeur.
  const payee = await copier(origine);
  if (!(await q(payee, "select to_regclass('public.abonnements_encaissements') t"))[0].t) await payee.exec("create table abonnements_encaissements (id uuid primary key, organisation_id uuid not null references organisations (id) on delete cascade, recu_le date not null, montant numeric(12, 2) not null, devise text not null, moyen text not null, cree_par_nom text)");
  await payee.exec(`set session_replication_role = replica; delete from abonnements_encaissements; insert into abonnements_encaissements (id, organisation_id, recu_le, montant, devise, moyen, cree_par_nom) values ('${uid("A", 9201)}', '${O.A.org}', '2026-11-01', 500, 'CHF', 'virement', 'Éditrice'), ('${uid("B", 9201)}', '${O.B.org}', '2026-11-02', 300, 'CHF', 'virement', 'Éditrice'); set session_replication_role = origin;`);
  const eo = (await q(payee, "select effacer_organisation_interne($1) r", [O.A.org]))[0].r;
  const gardes = (await sous(payee, O.C.admin, "select agence_nom, ligne from encaissements_gardes")).rows;
  ok(eo.encaissements_gardes === 1 && !("abonnements_encaissements" in eo.efface) && gardes.length === 1 && gardes[0].agence_nom === "Agence A" && Number(gardes[0].ligne.montant) === 500 && (await q(payee, "select organisation_id o from abonnements_encaissements")).map((x) => x.o).join() === O.B.org, "ce que l'agence a payé à l'éditeur reste chez l'éditeur, avec son nom, et l'aperçu le compte à part");
  ok(!((await sous(payee, O.B.admin, "select 1 from encaissements_gardes")).rows || []).length && !(await sous(payee, null, "select 1 from encaissements_gardes")).ok && !(await sous(payee, O.C.admin, "delete from encaissements_gardes")).ok, "lisible par l'éditeur seul, modifiable par personne");

  // La dernière organisation, et une référence croisée venue d'une autre agence.
  const seule = await copier(origine);
  await seule.exec(`set session_replication_role = replica; delete from organisations where id in ('${O.B.org}', '${O.C.org}'); update profils set plateforme = false, organisation_id = '${O.B.org}' where user_id = '${O.C.admin}'; set session_replication_role = origin;`);
  ok((await q(seule, "select effacer_organisation_interne($1) r", [O.A.org]))[0].r.refus !== undefined && (await q(seule, "select 1 from organisations")).length === 1, "la dernière organisation ne s'efface pas");
  const croisee = await copier(origine);
  await croisee.exec(`set session_replication_role = replica; update taches set assignee_id = '${O.A.employe}' where id = '${idDe("taches", "B", 0)}'; set session_replication_role = origin;`);
  await croisee.query("select effacer_organisation_interne($1)", [O.A.org]);
  ok((await q(croisee, "select assignee_id from taches where id = $1", [idDe("taches", "B", 0)]))[0].assignee_id === null, "une référence facultative venue d'une autre agence est vidée, sa ligne reste");
  const dure = await copier(origine);
  await dure.exec(`set session_replication_role = replica; update dossiers set client_id = '${idDe("clients", "A", 0)}' where id = '${idDe("dossiers", "B", 0)}'; set session_replication_role = origin;`);
  const pd = await photo(dure); let err = ""; try { await dure.query("select effacer_organisation_interne($1)", [O.A.org]); } catch (e) { err = e.message; }
  ok(/Effacement arrêté/.test(err) && !memes(pd, await photo(dure)).length, "une référence obligatoire venue d'une autre agence arrête tout, rien n'est effacé");
});

// Avec l'abonnement (migrations 250 à 253) : lecture seule et suspension n'empêchent ni de partir, ni d'exporter, ni d'effacer une personne qui le demande.
if ((await q(origine, "select to_regprocedure('public.verrou_abonnement()') f"))[0].f) {
  console.log("== Agence en lecture seule, agence suspendue ==");
  for (const statut of ["lecture_seule", "suspendu"]) {
    const db = await copier(origine);
    await db.query("select organisation_transition($1, $2)", [O.A.org, statut]);
    ok(/lecture seule/.test((await sous(db, O.A.admin, "insert into clients (entite_id, nom) values ($1, 'x')", [O.A.e1])).err || "") || statut === "suspendu", `${statut} : témoin, une écriture ordinaire est refusée`);
    const dem = await appel(db, O.A.admin, "demander_fermeture('Agence A')");
    ok(dem.demande?.effacable_le && (await appel(db, O.A.admin, "annuler_fermeture()")).demande === null, `${statut} : la fermeture se demande et s'annule${dem.erreur || ""}`);
    const t = await appel(db, O.A.admin, "export_tables()");
    const pages = await appel(db, O.A.admin, "export_page('clients')");
    const lus = (await sous(db, O.A.admin, "select name from storage.objects", [], { operation: "storage.object.get_authenticated" })).rows.map((x) => x.name);
    ok(t.tables?.length > 40 && pages.length === 2 && t.fichiers.filter((f) => !f.chemin.includes("oublie-")).every((f) => lus.includes(f.chemin)) && lus.every((x) => x.startsWith(PREFIXE.A)), `${statut} : l'export rend les tables et les fichiers de l'agence, ceux-là seulement`);
  }
  // Suspendue, elle répond encore à qui demande son effacement : c'est une obligation.
  const coupee = await copier(origine);
  await coupee.query("select organisation_transition($1, 'suspendu')", [O.A.org]);
  const bs = await effacerVraiment(coupee, { clients: [idDe("clients", "A", 0)] });
  const vs = bs.recu ? await viderFichiers(coupee) : { n: 0, bilan: {} };
  ok(bs.recu && vs.n === 4 && vs.bilan.restent === 0 && (await appel(coupee, O.A.admin, "effacements_faits()")).effacements.length === 1 && (await appel(coupee, O.A.employe, "effacements_faits()")).code === "42501", `suspendue : l'administration efface une personne, ses fichiers partent, un employé non${bs.recu ? "" : ` : ${JSON.stringify(bs).slice(0, 300)}`}`);
  const db = await copier(origine);
  await db.query("select organisation_transition($1, 'lecture_seule')", [O.A.org]);
  const c = idDe("clients", "A", 0);
  const b = await effacerVraiment(db, { clients: [c] });
  ok(b.recu && !(await q(db, "select 1 from clients where id = $1", [c])).length, `lecture seule : une personne qui le demande est effacée${b.recu ? "" : ` : ${JSON.stringify(b)}`}`);
  const v = b.recu ? await viderFichiers(db) : { n: 0, bilan: {} };
  ok(v.n === 4 && v.bilan.restent === 0, `lecture seule : ses fichiers partent aussi (${v.n})`);
  ok(/lecture seule/.test((await sous(db, O.A.admin, "insert into clients (entite_id, nom) values ($1, 'x')", [O.A.e1])).err || ""), "et le verrou reste fermé pour le reste");
}

console.log("== Retour arrière ==");
await bloc(async () => {
  const db = await copier(origine);
  let garde = ""; try { await db.exec(fs.readFileSync(W + "retour-248-effacer-personne.sql", "utf8")); } catch (e) { garde = e.message; await db.exec("rollback"); }
  ok(/jouer d'abord retour-249/.test(garde) && (await q(db, "select to_regprocedure('public.filtre_organisation(text,text)') f"))[0].f, "le retour de la 248 se refuse tant que la 249 est là, et ne défait rien");
  const avec = await empreinte(db);
  const R249 = "migration-249-conservation-depart.sql", liste = migrations(W);
  for (const f of [...retoursApres(liste, R249, W), "retour-249-conservation-depart.sql"]) await db.exec(fs.readFileSync(W + f, "utf8"));
  const sans = await empreinte(db);
  horsEtatFinal("retour de la 249, comparé au schéma d'avant elle, puis rejeu", 1);
  ok(!Object.keys(sans).some((k) => /conservation|fermeture|export_(tables|page)|effacer_organisation/.test(k)), "le retour retire tout ce que la 249 a posé");
  for (const f of [R249, ...autour(liste, R249).apres]) await db.exec(fs.readFileSync(W + f, "utf8"));
  const encore = await empreinte(db);
  ok(!Object.keys(avec).some((k) => avec[k] !== encore[k]), "rejouée, elle redonne le même schéma");
  // Constat 12 : la 249 seule, rejouée sur une base complète (l'abonnement compris quand il est là), ne change rien, l'export non plus.
  const tables = async () => (await appel(db, O.A.admin, "export_tables()")).tables.map((x) => x.table).join();
  const avantSeule = await tables();
  await db.exec(fs.readFileSync(W + R249, "utf8"));
  const seule = await empreinte(db);
  ok(!Object.keys(avec).some((k) => avec[k] !== seule[k]) && (await tables()) === avantSeule, "rejouée seule, après tout le reste : même schéma, mêmes tables exportées");
});
console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
