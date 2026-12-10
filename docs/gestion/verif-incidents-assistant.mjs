// Vérifie la migration 290 (les problèmes de l'Assistant) sur un Postgres en mémoire (PGlite), jamais sur une vraie base : qui note et qui lit,
// les trois entrées (outil, désaccord, carte écartée) sans doublon, la carte validée puis contestée, ce qu'une copie ne garde jamais (nets,
// comptes), la notification à l'éditeur seul sans mot du message, les états et le « vérifié » réservé au banc, le départ avec la conversation,
// le retour arrière. Personnes et textes inventés.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-incidents-assistant.mjs <repo>/docs/gestion/verif-migrations.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-incidents-assistant.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as listeMigrations, HARNAIS_SUPABASE, horsEtatFinal, autour, retoursApres, empreinte, avecRejeu } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M = "migration-290-incidents-assistant.sql", R = "retour-290-incidents-assistant.sql";
const migrations = listeMigrations(W);
const { avant } = autour(migrations, M);

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avant) await db.exec(lire(f));
const SANS = await empreinte(db, { donnees: false });
for (const f of avecRejeu(migrations.slice(avant.length), M)) await db.exec(lire(f));
ok(migrations.includes(M), "la migration 290 passe après les autres et se rejoue sans erreur");

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const comme = (u, sql, p) => essaie("authenticated", u, sql, p);
const appel = async (u, fonction, ...args) => { const r = await comme(u, `select ${fonction}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args); return r.ok ? r.rows[0].r : { refus: r.err }; };

// ---- L'éditeur, une administratrice et deux vendeuses chez Secret, quelqu'un chez Taxi, une autre agence ---------------------------------
const A = "00000000-0000-0000-0000-00000000a000";
const B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence B', 'Europe/Lisbon', 'en') returning id")).id;
await db.query("update organisations set options = array['assistant']::text[] where id in ($1, $2)", [A, B]).catch(() => {});
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
ent.b1 = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'b1', $1) returning id", [B])).id;
const compte = async (email, nom, org, { admin = false, plateforme = false } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set nom = $2, organisation_id = $3, super_admin = $4, plateforme = $5, actif = true where user_id = $1", [id, nom, org, admin, plateforme]);
  return id;
};
const u = {};
u.edit = await compte("editeur@exemple.test", "Éditeur Test", A, { admin: true, plateforme: true });
u.adm = await compte("admin@exemple.test", "Administration Test", A);
u.v1 = await compte("vendeuse1@exemple.test", "Vendeuse Une", A);
u.v2 = await compte("vendeuse2@exemple.test", "Vendeuse Deux", A);
u.taxi = await compte("chauffeur@exemple.test", "Personne Taxi", A);
u.b = await compte("personne-b@exemple.test", "Personne B", B, { admin: true });
const role = async (entite, nom, permissions, portee) => (await un("insert into roles (entite_id, nom, permissions, portee) values ($1, $2, $3, $4) returning id", [entite, nom, permissions, portee])).id;
const rAdmin = await role(ent.secret, "Admin test", ["reglages.ecrire", "dossiers.lire", "dossiers.ecrire", "partenaires.lire"], "toute");
const rVente = await role(ent.secret, "Vendeuse test", ["dossiers.lire", "dossiers.ecrire", "partenaires.lire"], "mes_dossiers");
const rTaxi = await role(ent.taxi, "Taxi test", ["dossiers.lire", "dossiers.ecrire", "partenaires.lire"], "toute");
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $2, $5), ($6, $2, $5), ($7, $8, $9)", [u.adm, ent.secret, rAdmin, u.v1, rVente, u.v2, u.taxi, ent.taxi, rTaxi]);

const conversation = async (user, entite) => {
  const r = await comme(user, "insert into agent_conversations (entite_id, titre) values ($1, 'Discussion test') returning id", [entite]);
  if (!r.ok) throw new Error(r.err);
  return r.rows[0].id;
};
const DONNEES = { client: { nom: "Cliente Exemple" }, services: [{ libelle: "Tour Exemple", prix: 6900, net: 5000, commission_prevue: 300, marge: 1900, partenaire_nom: "Chauffeur Exemple" }] };
const carte = async (user, conv, genre = "dossier", donnees = DONNEES) =>
  (await comme(user, "insert into agent_cartes (conversation_id, genre, titre, donnees) values ($1, $2, 'Carte test', $3) returning id", [conv, genre, JSON.stringify(donnees)])).rows[0].id;
const incidents = () => tous("select * from assistant_incidents order by cree_le");
const vider = () => db.exec("delete from assistant_incidents; delete from notifications where type = 'retour.assistant'; delete from agent_conversations;");

console.log("== Écarter une carte ==");
let c1 = await conversation(u.v1, ent.secret);
let k1 = await carte(u.v1, c1);
const ec = await appel(u.v1, "ecarter_agent_carte", k1);
ok(ec.ok === true, "la carte s'écarte comme avant");
let l = await incidents();
ok(l.length === 1 && l[0].source === "ecartee" && l[0].carte_id === k1 && l[0].user_id === u.v1 && l[0].etat === "nouveau" && l[0].auteur === "Vendeuse" && l[0].entreprise !== "", "un incident « écartée » est noté, avec la personne et l'entreprise");
const copie = l[0].cartes[0];
ok(copie.donnees.services[0].prix === 6900 && !("net" in copie.donnees.services[0]) && !("commission_prevue" in copie.donnees.services[0]) && !("marge" in copie.donnees.services[0]) && copie.statut === "ecartee", "la copie garde la carte (statut écartée), sans net, commission ni marge");
let n = await tous("select user_id, titre, corps, titre_push, corps_push, donnees from notifications where type = 'retour.assistant'");
ok(n.length === 1 && n[0].user_id === u.edit, "une notification, à l'éditeur seul");
ok(!JSON.stringify(n[0]).includes("Cliente") && !JSON.stringify(n[0]).includes("6900") && !JSON.stringify(n[0]).includes("Tour Exemple") && n[0].donnees.incident === l[0].id, "sans nom de client, montant ni service dans la notification");

console.log("== Désaccord et outil : un seul incident ==");
await vider();
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
const d1 = await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "C'est pas un tour en bateau", "");
const d2 = await appel(u.v1, "noter_incident_assistant", c1, "outil", "C'est pas un tour en bateau", "Voucher de bateau pour un tour par la route.");
ok(d1.ok === true && d2.ok === true && d1.id === d2.id, "la capture du serveur et l'outil forment un seul incident");
await appel(u.v1, "ecarter_agent_carte", k1);
l = await incidents();
ok(l.length === 1 && l[0].source === "outil" && l[0].constat.startsWith("Voucher") && l[0].signaux.length === 3 && l[0].cartes.length === 1 && l[0].cartes[0].statut === "ecartee", "la carte écartée ensuite rejoint le même incident, sa copie à jour");
ok((await tous("select 1 from notifications where type = 'retour.assistant'")).length === 1, "une seule notification pour l'incident");
const k2 = await carte(u.v1, c1);
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "Non, toujours pas", "");
l = await incidents();
ok(l.length === 1 && l[0].carte_id === k1 && l[0].cartes.length === 2 && l[0].cartes[1].id === k2, "la carte suivante contestée est gardée dans le même incident (la première reste la carte de référence)");

await vider();
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
await appel(u.v1, "ecarter_agent_carte", k1);
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "Non, c'est faux", "");
ok((await incidents())[0].source === "desaccord", "écartée puis contestée : le reproche devient la source");

console.log("== Carte validée puis contestée ==");
await vider();
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
await comme(u.v1, "update agent_cartes set statut = 'validee' where id = $1", [k1]);
ok((await incidents()).length === 0, "valider une carte ne note rien");
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "Le voucher est faux, ce n'est pas un bateau", "");
l = await incidents();
ok(l.length === 1 && l[0].source === "validee_contestee" && l[0].cartes[0].statut === "validee", "source « validée puis contestée »");

await vider();
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
await comme(u.v1, "insert into agent_messages (conversation_id, role, contenu) values ($1, 'user', '[{\"type\":\"text\",\"text\":\"hm\"}]')", [c1]);
await carte(u.v1, c1);
await appel(u.v1, "noter_incident_assistant", c1, "outil", "hm", "z");
ok((await incidents())[0].carte_id === k1, "la correction proposée après le message n'est pas prise pour la carte contestée");

console.log("== Ce qui est refusé ==");
await vider();
c1 = await conversation(u.v1, ent.secret);
ok((await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "c'est faux", "")).erreur === "sans_carte", "un désaccord sans carte n'est pas noté par le serveur");
const sansCarte = await appel(u.v1, "noter_incident_assistant", c1, "outil", "la réponse est fausse", "Horaire du ferry inventé.");
ok(sansCarte.ok === true && (await incidents())[0].carte_id === null, "l'outil note aussi une réponse fausse sans carte");
ok((await appel(u.v1, "noter_incident_assistant", c1, "ecartee", "x", "")).erreur === "source_invalide", "la source « écartée » ne vient que de la base");
ok((await appel(u.v2, "noter_incident_assistant", c1, "outil", "x", "y")).erreur === "conversation_refusee", "une vendeuse ne note rien dans la conversation d'une autre");
ok((await appel(u.taxi, "noter_incident_assistant", c1, "outil", "x", "y")).erreur === "conversation_refusee", "ni quelqu'un d'une autre entreprise");
ok((await appel(u.b, "noter_incident_assistant", c1, "outil", "x", "y")).erreur === "conversation_refusee", "ni une autre organisation");
ok(!(await essaie("anon", null, "select noter_incident_assistant($1, 'outil')", [c1])).ok, "le public n'appelle rien");
ok(!(await comme(u.v1, "insert into assistant_incidents (entite_id, conversation_id, user_id, source) values ($1, $2, $3, 'outil')", [ent.secret, c1, u.v1])).ok, "aucune écriture directe de la table");
ok(!(await comme(u.edit, "update assistant_incidents set etat = 'verifie'")).ok, "même l'éditeur ne l'écrit pas directement");
ok((await appel(u.adm, "noter_incident_assistant", c1, "outil", "reprise par l'administration", "y")).ok === true, "l'administration de l'entreprise, qui voit la conversation, peut noter");

console.log("== Lecture ==");
const lit = async (qui) => (await comme(qui, "select id from assistant_incidents")).rows.length;
ok((await lit(u.edit)) === 1 && (await lit(u.v1)) === 1 && (await lit(u.adm)) === 1, "l'éditeur, la propriétaire de la conversation et l'administration de l'entreprise lisent");
ok((await lit(u.v2)) === 0 && (await lit(u.taxi)) === 0 && (await lit(u.b)) === 0, "une autre vendeuse, Taxi et une autre organisation ne lisent rien");

console.log("== Comptes et numéros masqués ==");
await vider();
c1 = await conversation(u.v1, ent.secret);
await carte(u.v1, c1, "argent", { montant: 4200, net: 100 });
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "Faux, le virement est sur CH93 0076 2011 6238 5295 7 et le 123-456-789-012, tel +66 81 234 5678", "");
l = await incidents();
ok(!/0076|456-789/.test(l[0].message) && l[0].message.includes("+66 81 234 5678"), "IBAN et numéro de compte masqués, le téléphone du client reste");
ok(JSON.stringify(l[0].cartes[0].donnees) === "{}", "d'une carte d'argent, aucune donnée");
ok((await un("select assistant_incident_masquer('le 2026-12-27 09:00, tel 081 234 5678 90') t")).t === "le 2026-12-27 09:00, tel [numéro masqué]", "une date n'est jamais prise pour un numéro de compte");

console.log("== Deux heures, quarante par jour ==");
await db.exec("update assistant_incidents set maj_le = now() - interval '3 hours'");
await appel(u.v1, "noter_incident_assistant", c1, "outil", "autre problème", "z");
ok((await incidents()).length === 2, "plus de 2 heures après, c'est un autre incident");
await db.query("insert into assistant_incidents (entite_id, conversation_id, user_id, source, etat) select $1, $2, $3, 'outil', 'sans_suite' from generate_series(1, 38)", [ent.secret, c1, u.v1]);
await db.exec("update assistant_incidents set maj_le = now() - interval '3 hours'");
ok((await appel(u.v1, "noter_incident_assistant", c1, "outil", "encore", "z")).erreur === "trop_d_incidents", "au 41e en un jour, plus rien");
await vider();

console.log("== États (l'éditeur) ==");
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
const id = (await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "faux", "")).id;
const etat = (qui, ...a) => appel(qui, "incident_assistant_noter", ...a);
ok((await etat(u.v1, id, "corrige", null, null)).refus !== undefined && (await etat(u.adm, id, "corrige", null, null)).refus !== undefined, "ni la personne ni l'administration ne changent l'état");
ok((await etat(u.edit, id, "analyse", "Le tarif est rangé en excursion sans mode.", null)).ok === true, "l'éditeur passe en analyse avec la cause");
ok((await etat(u.edit, id, "verifie", null, null)).erreur === "verifie_par_le_banc", "« vérifié » ne se pose pas depuis l'écran");
ok((await etat(u.edit, id, "corrige", null, "http://exemple.test/pr")).erreur === "pr_invalide", "un lien qui n'est pas une PR GitHub est refusé");
ok((await etat(u.edit, id, "corrige", null, "https://github.com/exemple/depot/pull/12")).ok === true, "corrigé avec sa PR");
l = await incidents();
ok(l[0].etat === "corrige" && l[0].pr.endsWith("/12") && l[0].cause.startsWith("Le tarif") && l[0].corrige_le !== null && l[0].analyse_le !== null, "dates, cause et PR gardées");
const sans = await db.query("update assistant_incidents set etat = 'verifie' where id = $1", [id]).then(() => false, () => true);
ok(sans, "« vérifié » sans cas est refusé par la base, même en SQL direct");
await db.query("update assistant_incidents set etat = 'verifie', cas = 'tour-route', verifie_le = now() where id = $1", [id]);
ok((await etat(u.edit, id, "nouveau", null, null)).ok === true && (await incidents())[0].verifie_le === null, "un incident vérifié peut être rouvert");
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "toujours faux", "");
ok((await incidents()).length === 1, "rouvert, il reçoit les nouveaux signaux");
await etat(u.edit, id, "sans_suite", null, null);
await appel(u.v1, "noter_incident_assistant", c1, "desaccord", "et encore", "");
ok((await incidents()).length === 2, "un incident classé sans suite ne reçoit plus rien : un nouveau s'ouvre");

console.log("== Départ avec la conversation, suppression ==");
ok((await appel(u.v1, "incident_assistant_supprimer", id)).refus !== undefined, "seul l'éditeur supprime");
ok((await appel(u.edit, "incident_assistant_supprimer", id)).ok === true && (await tous("select 1 from notifications where type = 'retour.assistant' and donnees ->> 'incident' = $1", [id])).length === 0, "supprimé, sa notification aussi");
await db.query("delete from agent_cartes where conversation_id = $1", [c1]);
ok((await incidents()).every((x) => x.carte_id === null && x.cartes.length === 1), "une carte supprimée laisse l'incident avec sa copie");
await db.query("delete from agent_conversations where id = $1", [c1]);
ok((await incidents()).length === 0, "la conversation supprimée (purge, effacement) emporte ses incidents");

console.log("== Un carnet en panne ne bloque pas l'écart ==");
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1);
await db.exec("alter table assistant_incidents add constraint panne check (source <> 'ecartee')");
ok((await appel(u.v1, "ecarter_agent_carte", k1)).ok === true && (await un("select statut from agent_cartes where id = $1", [k1])).statut === "ecartee", "la carte s'écarte quand même");
await db.exec("alter table assistant_incidents drop constraint panne");

console.log("== Retour arrière ==");
console.log("== Ce qui ne sort jamais ==");
await vider();
c1 = await conversation(u.v1, ent.secret);
k1 = await carte(u.v1, c1, "dossier", { client: { nom: "Cliente Exemple" }, services: [{ libelle: "Tour Exemple", prix: 6900, note_interne: "net 5000, compte 1234567890123", remarque_voucher: "IBAN CH93 0076 2011 6238 5295 7" }] });
await appel(u.v1, "ecarter_agent_carte", k1);
l = await incidents();
const texte = JSON.stringify(l[0].cartes);
ok(!texte.includes("note_interne") && !texte.includes("1234567890123") && !texte.includes("5295"), "ni note interne ni numéro de compte dans la copie");
await vider();
const cb = await conversation(u.b, ent.b1);
const kb = (await comme(u.b, "insert into agent_cartes (conversation_id, genre, titre, donnees, avertissements) values ($1, 'dossier', 'Cliente Voisine', $2, $3) returning id", [cb, JSON.stringify({ client: { nom: "Cliente Voisine", telephone: "+41790000000" }, services: [{ libelle: "Tour Voisin", prix: 4321 }] }), JSON.stringify(["relecture:Cliente Voisine paie 4321"])])).rows[0].id;
await appel(u.b, "noter_incident_assistant", cb, "desaccord", "Cliente Voisine : ce n'est pas ça", "");
await appel(u.b, "ecarter_agent_carte", kb);
l = await incidents();
const tout = JSON.stringify(l);
ok(l.length === 1 && !tout.includes("Cliente") && !tout.includes("4321") && !tout.includes("+41790000000") && !tout.includes("Tour Voisin"), "d'une autre organisation : ni nom, ni numéro, ni montant, ni message");
ok(l[0].cartes[0].genre === "dossier" && l[0].cartes[0].avertissements[0] === "relecture", "le genre et les codes relevés restent");

horsEtatFinal("retour arrière de la migration 290, puis rejeu", 2);
for (const f of retoursApres(migrations, M, W)) await db.exec(lire(f));
await db.exec(lire(R));
await db.exec(lire(R));
const REVENU = await empreinte(db, { donnees: false });
const ecarts = [...new Set([...Object.keys(SANS), ...Object.keys(REVENU)])].filter((k) => SANS[k] !== REVENU[k]);
ok(!ecarts.length, `le retour 290 rend le schéma d'avant${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
ok(!(await db.query("select 1 from notifications_types where type = 'retour.assistant'")).rows.length, "le type de notification est retiré");
await db.exec(lire(M));
ok(true, "la migration repasse après le retour");

console.log(echecs ? `\n${echecs} ÉCHEC(S)` : "\nTOUT EST BON");
process.exit(echecs ? 1 : 0);
