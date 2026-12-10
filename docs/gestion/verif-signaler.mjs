// Vérifie la migration 275 (« Signaler » : les retours de l'équipe à l'éditeur) sur un Postgres en mémoire (PGlite), jamais sur une vraie base :
// qui voit quoi (une personne de l'équipe lit ses retours et rien des autres, l'éditeur lit tous ceux de toutes les organisations, l'administration d'une autre
// organisation rien des siens), aucune écriture directe, l'envoi rejoué avec le même identifiant, les refus de valeurs, l'image privée, les trois notifications
// (sans mot du retour dans le push), le ticket réservé à la clé de service, le retour arrière. Personnes et textes inventés.
//   mkdir /tmp/verif && cd /tmp/verif && npm init -y && npm i @electric-sql/pglite@0.2.17
//   cp <repo>/docs/gestion/verif-signaler.mjs <repo>/docs/gestion/verif-migrations.mjs . && GESTION_SQL=<repo>/docs/gestion/ node verif-signaler.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as listeMigrations, HARNAIS_SUPABASE, horsEtatFinal, autour, retoursApres, empreinte, avecRejeu } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M275 = "migration-275-signaler.sql", R275 = "retour-275-signaler.sql";
const migrations = listeMigrations(W);
const { avant } = autour(migrations, M275);

const db = new PGlite();
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
for (const f of avant) await db.exec(lire(f));
const SANS_275 = await empreinte(db, { donnees: false });
for (const f of avecRejeu(migrations.slice(avant.length), M275)) await db.exec(lire(f));
ok(migrations.includes(M275), `la migration 275 passe avec les autres, dans l'ordre (${migrations.length}), et se rejoue sans erreur`);

const un = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const tous = async (sql, p = []) => (await db.query(sql, p)).rows;
async function essaie(role, userId, sql, params = []) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId || ""}', false);`);
  try { const r = await db.query(sql, params); return { ok: true, rows: r.rows, n: r.affectedRows }; }
  catch (e) { return { ok: false, err: e.message, code: e.code }; }
  finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}
const comme = (u, sql, p) => essaie("authenticated", u, sql, p);
const service = (sql, p) => essaie("service_role", null, sql, p);
const appel = async (u, fonction, ...args) => { const r = await comme(u, `select ${fonction}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args); return r.ok ? r.rows[0].r : { refus: r.err }; };

// ---- Deux organisations, trois entreprises chez l'éditeur ----------------------------------------------------------------------------
const A = "00000000-0000-0000-0000-00000000a000"; // l'éditeur (donnees-ztp-depart.sql puis migration 42)
const B = (await un("insert into organisations (nom, fuseau, langue) values ('Agence B', 'Europe/Lisbon', 'en') returning id")).id;
const ent = {};
for (const sl of ["ztp", "secret", "taxi"]) ent[sl] = (await un("select id from entites where slug = $1", [sl])).id;
ent.b1 = (await un("insert into entites (nom, slug, organisation_id) values ('Entreprise B', 'b1', $1) returning id", [B])).id;
const compte = async (email, nom, org, { admin = false, plateforme = false, langue = null } = {}) => {
  const id = (await un("insert into auth.users (email) values ($1) returning id", [email])).id;
  await db.query("update profils set nom = $2, organisation_id = $3, super_admin = $4, plateforme = $5, langue = $6, actif = true where user_id = $1", [id, nom, org, admin, plateforme, langue]);
  return id;
};
const u = {};
u.edit = await compte("editeur@exemple.test", "Éditeur Test", A, { admin: true, plateforme: true });
u.pa = await compte("personne-a@exemple.test", "Personne A", A, { langue: "fr" });
u.pb = await compte("personne-b@exemple.test", "Personne B", A, { langue: "en" });
u.admB = await compte("admin-b@exemple.test", "Administration B", B, { admin: true });
u.inactif = await compte("inactif@exemple.test", "Inactif Test", A);
u.adm2 = await compte("editeur-2@exemple.test", "Éditeur Deux", A, { admin: true });
u.adm3 = await compte("editeur-3@exemple.test", "Éditeur Trois", A, { admin: true });
u.sansNom = await compte("sans-nom@exemple.test", "", A);
u.pc = await compte("personne-c@exemple.test", "Personne C", A);
await db.query("update profils set actif = false where user_id in ($1, $2)", [u.inactif, u.adm3]);
const role = async (entite, nom, permissions) => (await un("insert into roles (entite_id, nom, permissions) values ($1, $2, $3) returning id", [entite, nom, permissions])).id;
const rSecret = await role(ent.secret, "Vendeuse test", ["dossiers.lire", "dossiers.ecrire"]);
const rTaxi = await role(ent.taxi, "Chauffeur test", ["dossiers.lire"]);
await db.query("insert into membres (user_id, entite_id, role_id) values ($1, $2, $3), ($4, $5, $6), ($7, $2, $3), ($8, $2, $3), ($9, $2, $3)", [u.pa, ent.secret, rSecret, u.pb, ent.taxi, rTaxi, u.inactif, u.sansNom, u.pc]);
const uuid = (n) => `99999999-0000-4000-8000-${String(n).padStart(12, "0")}`;
const envoi = (n, extra = {}) => ({ id: uuid(n), entite_id: ent.secret, titre: `Titre fictif ${n}`, passe: "Le bouton Envoyer est coupé sur le téléphone.", attendu: "Le voir en entier.", ou: "Aujourd'hui, Secret", gravite: "genant",
  mots: ["le bouton est coupé"], contexte: { ecran: "tableau", appareil: "tel", langue: "fr" }, etapes: [{ h: "10:02", genre: "geste", code: "bouton", ecran: "tableau" }], ...extra });

console.log("== Qui peut lire tous les retours ==");
ok((await comme(u.edit, "select peut_voir_retours() r")).rows[0].r === true, "l'éditeur (administration de l'organisation éditrice) le peut");
ok((await comme(u.pa, "select peut_voir_retours() r")).rows[0].r === false && (await comme(u.pb, "select peut_voir_retours() r")).rows[0].r === false, "une personne de l'équipe ne le peut pas");
ok((await comme(u.admB, "select peut_voir_retours() r")).rows[0].r === false, "l'administration d'une autre organisation ne le peut pas");
ok((await comme(u.adm2, "select peut_voir_retours() r")).rows[0].r === false, "l'administration générale de l'organisation éditrice, sans le compte plateforme, ne le peut pas (décision du 06.12.2026)");
ok(!(await essaie("anon", null, "select peut_voir_retours() r")).ok, "le public n'appelle pas la fonction");

console.log("== Envoi ==");
const r1 = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(1)));
ok(r1.ok === true && r1.retour.etat === "nouveau" && r1.retour.auteur === "Personne" && r1.retour.organisation_id === A && r1.retour.fil.length === 0 && r1.retour.lu_par_auteur === true, "Personne A envoie un retour : nouveau, signé de son prénom, dans son organisation");
const r1b = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(1)));
ok(r1b.ok === true && r1b.rejoue === true && (await un("select count(*)::int n from retours")).n === 1, "le même envoi rejoué (file locale) ne crée rien de plus");
ok((await appel(u.pb, "retour_envoyer", JSON.stringify(envoi(1, { entite_id: ent.taxi })))).erreur === "id_pris", "un identifiant déjà pris par une autre personne est refusé");
const rm = await appel(u.pb, "retour_envoyer", JSON.stringify(envoi(2, { entite_id: ent.taxi, gravite: null, mots: ["the app is slow"] })));
ok(rm.ok === true && rm.retour.gravite === null && rm.retour.auteur === "Personne", "Personne B envoie un retour depuis Taxi, sans gravité");
const rj = await appel(u.edit, "retour_envoyer", JSON.stringify(envoi(3, { entite_id: ent.ztp })));
ok(rj.ok === true, "l'éditeur envoie un retour depuis une entreprise de l'organisation (trois entreprises : Secret, Taxi, ZTP)");
ok((await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(4, { entite_id: ent.taxi })))).erreur === "entite_refusee", "Personne A ne signale pas depuis Taxi, où elle n'est pas membre");
ok((await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(5, { entite_id: ent.b1 })))).erreur === "entite_refusee", "ni depuis l'entreprise d'une autre organisation");
ok((await appel(u.inactif, "retour_envoyer", JSON.stringify(envoi(6)))).refus !== undefined, "un compte désactivé n'envoie rien");
ok(!(await essaie("anon", null, "select retour_envoyer('{}'::jsonb)")).ok, "le public n'envoie rien");
const rb = await appel(u.admB, "retour_envoyer", JSON.stringify(envoi(7, { entite_id: ent.b1 })));
ok(rb.ok === true && rb.retour.organisation_id === B, "l'administration de l'organisation B envoie un retour de son entreprise");

console.log("== Valeurs refusées ==");
const refus = async (n, extra, code, msg) => { const r = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(n, extra))); ok(r.erreur === code && !(await un("select 1 x from retours where id = $1", [uuid(n)])), `${msg} (${r.erreur || r.refus})`); };
await refus(10, { gravite: "terrible" }, "gravite_invalide", "une gravité hors liste");
await refus(11, { titre: "   " }, "champ_invalide", "un titre vide");
await refus(12, { titre: "x".repeat(91) }, "champ_invalide", "un titre de 91 caractères");
await refus(13, { passe: "" }, "champ_invalide", "un texte « ce qui se passe » vide");
await refus(14, { mots: [] }, "champ_invalide", "aucun mot");
await refus(15, { mots: Array.from({ length: 11 }, (_, i) => `mot ${i}`) }, "champ_invalide", "onze mots");
await refus(16, { mots: [7] }, "champ_invalide", "un mot qui n'est pas du texte");
await refus(17, { contexte: { ecran: "tableau", feuille: "y".repeat(5000) } }, "contexte_invalide", "un contexte de plus de 4 Ko");
await refus(18, { etapes: [1, 2, 3, 4, 5, 6] }, "etapes_invalides", "six gestes joints");
await refus(22, { contexte: { ecran: "tableau", client: "Personne X" } }, "contexte_invalide", "une clé de contexte hors liste (le nom d'un client)");
await refus(23, { contexte: { ecran: "Aujourd'hui, la fenêtre de Personne X" } }, "contexte_invalide", "un écran qui n'est pas un code connu");
await refus(24, { contexte: { geste: "Envoyer à Personne X" } }, "contexte_invalide", "un geste qui n'est pas un code connu");
await refus(25, { contexte: { dossier_id: "EX-2026-0001" } }, "contexte_invalide", "un dossier qui n'est pas un identifiant");
await refus(26, { contexte: { appareil: "montre" } }, "contexte_invalide", "un appareil hors liste");
await refus(27, { contexte: { langue: "de" } }, "contexte_invalide", "une langue hors liste");
await refus(28, { contexte: { ecran: 7 } }, "contexte_invalide", "une valeur de contexte qui n'est pas du texte");
await refus(29, { contexte: [] }, "contexte_invalide", "un contexte qui n'est pas un objet");
await refus(32, { etapes: [{ h: "10:02", genre: "geste", code: "Envoyer à Personne X", ecran: "tableau" }] }, "etapes_invalides", "un geste joint dont le code n'est pas connu");
await refus(33, { etapes: [{ h: "10:02", genre: "geste", code: "bouton", ecran: "tableau", texte: "Personne X" }] }, "etapes_invalides", "un geste joint avec une clé de plus");
await refus(34, { etapes: [{ h: "dix heures", genre: "geste", code: "bouton", ecran: "tableau" }] }, "etapes_invalides", "une heure de geste qui n'en est pas une");
await refus(35, { etapes: [{ h: "10:02", genre: "texte", ecran: "tableau" }] }, "etapes_invalides", "un genre de geste hors liste");
await refus(36, { etapes: [{ h: "10:02", genre: "ecran", ecran: "Personne X" }] }, "etapes_invalides", "un écran de geste joint inconnu");
await refus(37, { etapes: [{ h: "10:02", genre: "geste", ecran: "tableau" }] }, "etapes_invalides", "un geste joint sans code");
await refus(38, { sans_questions: "oui" }, "champ_invalide", "« sans_questions » qui n'est pas un booléen");
await refus(39, { attendu: 12 }, "champ_invalide", "un « attendu » qui n'est pas du texte");
await refus(19, { image_chemin: `${u.pb}/${uuid(19)}.jpg` }, "image_invalide", "une image rangée chez une autre personne");
await refus(20, { image_chemin: `${u.pa}/${uuid(20)}.jpg` }, "image_absente", "une image jamais envoyée au stockage");
await refus(21, { id: "pas-un-uuid" }, "id_invalide", "un identifiant qui n'en est pas un");

console.log("== L'image jointe ==");
await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('retours-images', '${u.pa}/${uuid(30)}.jpg', '${u.pa}')`);
const ri = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(30, { image_chemin: `${u.pa}/${uuid(30)}.jpg` })));
ok(ri.ok === true && ri.retour.image_chemin === `${u.pa}/${uuid(30)}.jpg`, "un retour part avec son image, rangée sous l'identifiant de la personne");
const lit = (u_, nom) => comme(u_, "select name from storage.objects where bucket_id = 'retours-images' and name = $1", [nom]);
ok((await lit(u.pa, `${u.pa}/${uuid(30)}.jpg`)).rows.length === 1, "Personne A lit son image");
ok((await lit(u.edit, `${u.pa}/${uuid(30)}.jpg`)).rows.length === 1, "l'éditeur lit l'image");
ok((await lit(u.pb, `${u.pa}/${uuid(30)}.jpg`)).rows.length === 0 && (await lit(u.admB, `${u.pa}/${uuid(30)}.jpg`)).rows.length === 0, "Personne B et l'administration d'une autre organisation ne la lisent pas");
ok((await comme(u.pa, "insert into storage.objects (bucket_id, name, owner) values ('retours-images', $1, $2)", [`${u.pa}/${uuid(31)}.png`, u.pa])).ok, "Personne A ajoute une image sous son identifiant");
ok(!(await comme(u.pa, "insert into storage.objects (bucket_id, name, owner) values ('retours-images', $1, $2)", [`${u.pb}/${uuid(32)}.jpg`, u.pa])).ok, "mais pas sous celui d'une autre personne");
ok(!(await comme(u.pa, "insert into storage.objects (bucket_id, name, owner) values ('retours-images', $1, $2)", [`${u.pa}/photo.gif`, u.pa])).ok, "ni un nom de fichier hors du modèle");
const seau = await un("select public, file_size_limit from storage.buckets where id = 'retours-images'");
ok(seau.public === false && Number(seau.file_size_limit) === 3145728, "le seau est privé, limité à 3 Mo");

console.log("== Qui lit quoi ==");
const mes = async (u_) => (await comme(u_, "select id from retours order by id")).rows.map((x) => x.id);
ok((await mes(u.pa)).join() === [uuid(1), uuid(30)].join(), "Personne A ne lit que ses retours");
ok((await mes(u.pb)).join() === uuid(2), "Personne B ne lit que le sien, rien de ceux de Personne A");
ok((await mes(u.admB)).join() === uuid(7), "l'administration de B ne lit que les siens");
ok((await mes(u.edit)).length === 5, "l'éditeur lit tous les retours, de toutes les organisations (5)");
ok((await mes(u.adm2)).length === 0 && (await comme(u.adm2, "select id from retours_fil")).rows.length === 0, "l'administration générale de l'organisation éditrice, sans le compte plateforme, ne lit ni les retours des autres ni leur fil");
ok(!(await essaie("anon", null, "select id from retours")).ok && !(await essaie("anon", null, "select id from retours_fil")).ok, "le public ne lit rien");
ok((await mes(u.inactif)).length === 0, "un compte désactivé ne lit rien");

console.log("== Aucune écriture directe ==");
const touche = async (u_, sql) => { const r = await comme(u_, sql); return !r.ok ? 0 : r.n || 0; };
ok(!(await comme(u.pa, `insert into retours (id, organisation_id, entite_id, user_id, titre, passe, mots) values ('${uuid(40)}', '${A}', '${ent.secret}', '${u.pa}', 't', 'p', array['m'])`)).ok, "Personne A n'insère pas elle-même un retour");
ok((await touche(u.pa, "update retours set etat = 'fait', titre = 'autre'")) === 0 && (await touche(u.edit, "update retours set etat = 'fait'")) === 0, "ni elle ni l'éditeur ne modifient une ligne avec un update");
ok((await touche(u.pa, "delete from retours")) === 0 && (await touche(u.edit, "delete from retours")) === 0 && (await touche(u.pa, "delete from retours_fil")) === 0, "ni ne suppriment une ligne");
ok(!(await comme(u.edit, `insert into retours_fil (retour_id, organisation_id, entite_id, de, texte) values ('${uuid(1)}', '${A}', '${ent.secret}', 'editeur', 'x')`)).ok, "le fil ne s'écrit pas non plus à la main");
ok((await un("select count(*)::int n from retours")).n === 5, "rien n'a bougé");

console.log("== Notifications à l'éditeur ==");
const notifs = (type, user) => tous("select * from notifications where type = $1 and user_id = $2 order by cree_le", [type, user]);
const nr = await notifs("retour.recu", u.edit);
ok(nr.length === 4 && nr.every((x) => x.lien === "#/retours/boite") && !nr.some((x) => x.donnees.retour === uuid(3)), "un retour reçu par retour envoyé (le rejeu n'en ajoute pas), sauf le sien : 4 chez l'éditeur");
const n1 = nr.find((x) => x.donnees.retour === uuid(1));
ok(n1 && n1.titre === "Retour de Personne, gênant" && n1.corps === "Titre fictif 1" && n1.raison === "plateforme", "le centre dit : Retour de Personne, gênant, avec le titre");
const nomSecret = (await un("select nom from entites where id = $1", [ent.secret])).nom;
ok(n1.titre_push === "Retour de Personne, gênant" && n1.corps_push === nomSecret && !/Titre fictif|coupé/.test(n1.titre_push + n1.corps_push), "le push dit « Retour de Personne A, gênant » et le nom de l'entreprise, ni le titre ni les mots du retour");
ok(JSON.stringify(n1.donnees).includes("coupé") === false && !JSON.stringify(n1.donnees).includes("Envoyer"), "aucun mot du retour dans les données de la notification");
ok((await tous("select 1 from notifications where type = 'retour.recu' and user_id = $1 and donnees ->> 'retour' = $2", [u.edit, uuid(7)])).length === 1, "le retour d'une autre organisation notifie aussi l'éditeur (compte plateforme)");
ok((await tous("select 1 from notifications where type like 'retour.%' and user_id in ($1, $2, $3, $4)", [u.pa, u.pb, u.admB, u.adm3])).length === 0, "ni l'équipe, ni l'administration d'une autre organisation, ni un compte désactivé n'est notifié");
ok((await notifs("retour.recu", u.adm2)).length === 0, "l'administration générale de l'organisation éditrice, sans le compte plateforme, n'est pas notifiée (elle ne lit pas les retours)");
ok((await tous("select distinct organisation_id from notifications where type = 'retour.recu'")).map((x) => x.organisation_id).join() === A, "toutes les notifications de retour sont dans l'organisation éditrice, jamais chez une autre");
const nm = (await notifs("retour.recu", u.edit)).find((x) => x.donnees.retour === uuid(2));
ok(nm.titre === "Retour de Personne, gravité non précisée", "sans gravité : « gravité non précisée »");

console.log("== Réponse de l'éditeur ==");
ok((await appel(u.pa, "retour_repondre", uuid(1), "Je me permets de répondre")).refus?.includes("Réservé"), "Personne A ne répond pas (même à son propre retour)");
ok((await appel(u.admB, "retour_repondre", uuid(1), "x")).refus?.includes("Réservé"), "l'administration d'une autre organisation non plus");
ok((await appel(u.edit, "retour_repondre", uuid(1), "")).erreur === "texte_invalide" && (await appel(u.edit, "retour_repondre", uuid(1), "x".repeat(601))).erreur === "texte_invalide", "une réponse vide ou de plus de 600 caractères est refusée");
ok((await appel(u.edit, "retour_repondre", uuid(1), "Corrigé, réessaie", "inconnu")).erreur === "etat_invalide", "un état hors liste est refusé");
const rep = await appel(u.edit, "retour_repondre", uuid(1), "Corrigé, réessaie", "fait");
ok(rep.ok && rep.retour.etat === "fait" && rep.retour.lu_par_auteur === false && rep.retour.fil.length === 1 && rep.retour.fil[0].de === "editeur", "l'éditeur répond : état « fait », réponse non lue, dans le fil");
const nrep = await notifs("retour.reponse", u.pa);
ok(nrep.length === 1 && nrep[0].titre === "Réponse de Éditeur" && nrep[0].corps === "Corrigé, réessaie" && nrep[0].titre_push === "Réponse de Éditeur" && nrep[0].corps_push === "Ouvrez Mes retours" && nrep[0].lien === "#/retours", "Personne A reçoit « Réponse de Éditeur » ; le push ne porte rien du texte");
ok((await tous("select 1 from notifications where type = 'retour.reponse' and user_id <> $1", [u.pa])).length === 0, "et personne d'autre");
const fil = await comme(u.pa, "select de, texte from retours_fil where retour_id = $1", [uuid(1)]);
ok(fil.rows.length === 1 && (await comme(u.pb, "select 1 from retours_fil where retour_id = $1", [uuid(1)])).rows.length === 0, "Personne A lit le fil de son retour, Personne B non");
ok((await appel(u.edit, "retour_etat", uuid(2), "n'importe")).erreur === "etat_invalide" && (await appel(u.pa, "retour_etat", uuid(2), "fait")).refus?.includes("Réservé"), "l'état se change par l'éditeur seul, parmi trois");
ok((await appel(u.edit, "retour_etat", uuid(2), "encours")).retour.etat === "encours", "l'éditeur met le retour de Personne B « en cours »");
ok((await appel(u.edit, "retour_repondre", uuid(404 % 100 + 800), "x")).erreur === "introuvable", "répondre à un retour inconnu : introuvable");

console.log("== « C'est réglé », précision, « toujours pareil », lu ==");
ok((await appel(u.pa, "retour_regle", uuid(30))).erreur === "pas_fait", "« C'est réglé » n'est permis que sur un retour « fait »");
ok((await appel(u.pb, "retour_regle", uuid(1))).erreur === "introuvable", "ni sur le retour d'une autre personne");
const rg = await appel(u.pa, "retour_regle", uuid(1));
ok(rg.ok && rg.retour.regle === true && rg.retour.fil.at(-1).de === "auteur" && rg.retour.fil.at(-1).texte === "C'est réglé", "Personne A règle son retour : noté dans le fil, dans sa langue");
const rgm = await appel(u.edit, "retour_etat", uuid(2), "fait");
ok((await appel(u.pb, "retour_regle", uuid(2))).retour.fil.at(-1).texte === "It's sorted", "en anglais pour Personne B");
ok((await tous("select 1 from retours where id = $1 and lu_par_auteur", [uuid(2)])).length === 1, "un retour passé à « fait » (réponse non lue) est lu une fois réglé");
ok((await appel(u.pb, "retour_preciser", uuid(1), "je triche")).erreur === "introuvable", "Personne B ne précise pas le retour de Personne A");
ok((await appel(u.pa, "retour_preciser", uuid(1), "")).erreur === "texte_invalide", "une précision vide est refusée");
const pr = await appel(u.pa, "retour_preciser", uuid(1), "Toujours pareil. Sur le bureau aussi.", true);
ok(pr.ok && pr.retour.etat === "nouveau" && pr.retour.regle === false && pr.retour.fil.length === 3, "« Toujours pareil » : le retour redevient nouveau, plus réglé, le fil garde tout");
const npr = await notifs("retour.precision", u.edit);
ok(npr.length === 1 && npr[0].titre === "Personne précise son retour" && !String(npr[0].corps_push).includes("Titre fictif"), "l'éditeur est prévenu, sans le titre dans le push");
await appel(u.edit, "retour_repondre", uuid(1), "Je regarde ce soir", "encours");
ok((await tous("select 1 from retours where id = $1 and not lu_par_auteur", [uuid(1)])).length === 1, "une réponse de l'éditeur marque le retour non lu pour son auteur");
ok((await appel(u.pb, "retours_lus", `{${uuid(1)}}`)) === 0 && (await tous("select 1 from retours where id = $1 and not lu_par_auteur", [uuid(1)])).length === 1, "Personne B ne marque pas lu le retour de Personne A");
ok((await appel(u.pa, "retours_lus")) === 1 && (await tous("select 1 from retours where not lu_par_auteur and user_id = $1", [u.pa])).length === 0, "Personne A marque lus les siens");

console.log("== Retirer ==");
ok((await appel(u.pa, "retour_retirer", uuid(1))).erreur === "deja_lu", "un retour déjà répondu ne se retire pas");
const rf = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(50)));
ok((await tous("select 1 from notifications where type = 'retour.recu' and donnees ->> 'retour' = $1", [uuid(50)])).length === 1, "un retour tout neuf notifie le compte qui lit tout (le compte plateforme)");
ok((await appel(u.pb, "retour_retirer", uuid(50))).erreur === "introuvable", "Personne B ne retire pas le retour de Personne A");
const rt = await appel(u.pa, "retour_retirer", uuid(50));
ok(rt.ok && !(await un("select 1 x from retours where id = $1", [uuid(50)])) && (await tous("select 1 from notifications where donnees ->> 'retour' = $1", [uuid(50)])).length === 0, "Personne A retire un retour que personne n'a lu : la ligne et sa notification partent");
const ri2 = await appel(u.pa, "retour_retirer", uuid(30));
ok(ri2.ok && ri2.image_chemin === `${u.pa}/${uuid(30)}.jpg`, "le chemin de l'image est rendu, l'appareil la retire du stockage");
ok((await comme(u.pa, "delete from storage.objects where bucket_id = 'retours-images' and name = $1", [`${u.pa}/${uuid(30)}.jpg`])).n === 1, "et Personne A peut la retirer du stockage elle-même");

console.log("== Ticket (clé de service seulement) ==");
ok(!(await comme(u.edit, "select retour_ticket($1, 214, 'https://github.com/x/y/issues/214')", [uuid(1)])).ok, "l'éditeur connecté n'appelle pas retour_ticket : la fonction ouvre le ticket, pas l'écran");
ok(!(await essaie("anon", null, "select retour_ticket($1, 214, 'https://github.com/x/y/issues/214')", [uuid(1)])).ok, "le public non plus");
ok((await service("select retour_ticket($1, 0, 'https://github.com/x/y/issues/0') r", [uuid(1)])).rows[0].r.erreur === "ticket_invalide" && (await service("select retour_ticket($1, 214, 'http://evil.example/214') r", [uuid(1)])).rows[0].r.erreur === "ticket_invalide", "un numéro nul ou une adresse qui n'est pas en https est refusée");
const tk = (await service("select retour_ticket($1, 214, 'https://github.com/x/y/issues/214') r", [uuid(1)])).rows[0].r;
ok(tk.ok && tk.retour.ticket_numero === 214 && tk.retour.etat === "encours", "la clé de service pose le ticket : retour « en cours »");
ok((await service("select retour_ticket($1, 5, 'https://github.com/x/y/issues/5') r", [uuid(900)])).rows[0].r.erreur === "introuvable", "ticket d'un retour inconnu : introuvable");

console.log("== Le journal de l'assistant accepte « retours » ==");
ok((await essaie("postgres", null, `insert into assistant_journal (user_id, entite_id, usage, statut, modele) values ('${u.pa}', '${ent.secret}', 'retours', 'ok', 'claude-haiku-5-5')`)).ok, "une ligne d'usage « retours » s'écrit");
ok(!(await essaie("postgres", null, `insert into assistant_journal (user_id, entite_id, usage, statut, modele) values ('${u.pa}', '${ent.secret}', 'inconnu', 'ok', 'claude-haiku-5-5')`)).ok, "un usage inconnu reste refusé");
ok((await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'assistant_journal_usage_check'")).d.includes("rediger"), "les usages d'avant sont gardés");

console.log("== Trop de retours ==");
for (let i = 0; i < 20; i++) await appel(u.pb, "retour_envoyer", JSON.stringify(envoi(100 + i, { entite_id: ent.taxi })));
ok((await appel(u.pb, "retour_envoyer", JSON.stringify(envoi(130, { entite_id: ent.taxi })))).erreur === "trop_de_retours", "au-delà de 20 retours en 10 minutes, la personne attend");
ok((await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(131)))).ok === true, "sans gêner une autre personne");

console.log("== Le prénom ==");
const rsn = await appel(u.sansNom, "retour_envoyer", JSON.stringify(envoi(15)));
ok(rsn.ok === true && rsn.retour.auteur === "Une personne", "sans nom au profil, le retour est signé « Une personne » (jamais le début de l'adresse)");
ok((await tous("select titre, titre_push from notifications where type = 'retour.recu' and user_id = $1 and donnees ->> 'retour' = $2", [u.edit, uuid(15)])).every((x) => x.titre === "Retour de Une personne, gênant" && !/sans-nom/.test(x.titre + x.titre_push)), "ni dans la notification ni dans le push");


console.log("== Les limites : retours, précisions ==");
// Envoyer puis retirer en boucle ne contourne pas les 20 retours en 10 minutes.
let acceptes = 0;
for (let i = 0; i < 25; i++) {
  const r = await appel(u.pc, "retour_envoyer", JSON.stringify(envoi(200 + i)));
  if (!r.ok) break;
  acceptes++;
  await appel(u.pc, "retour_retirer", uuid(200 + i));
}
ok(acceptes === 20 && (await tous("select 1 from retours where user_id = $1", [u.pc])).length === 0, `envoyer puis retirer en boucle : la 21e s'arrête (${acceptes} acceptés, rien ne reste)`);
ok((await un("select count(*)::int n from retours_actes where user_id = $1 and genre = 'envoi'", [u.pc])).n === 20, "le compte survit au retrait des retours (table retours_actes)");
const p60 = await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(60)));
let n60 = 0, refus60 = null;
for (let i = 0; i < 12; i++) { const r = await appel(u.pa, "retour_preciser", uuid(60), `précision ${i}`); if (!r.ok) { refus60 = r.erreur; break; } n60++; }
ok(p60.ok && n60 === 10 && refus60 === "trop_de_precisions", `10 précisions par heure et par retour, la 11e est refusée (${n60}, ${refus60})`);
let total = (await un("select count(*)::int n from retours_actes where user_id = $1 and genre = 'precision'", [u.pa])).n, refusP = null, k = 0;
for (let r = 61; r < 66 && !refusP; r++) {
  await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(r)));
  for (let i = 0; i < 9 && !refusP; i++) { const x = await appel(u.pa, "retour_preciser", uuid(r), `précision ${i}`); if (!x.ok) refusP = x.erreur; else { total++; k++; } }
}
ok(refusP === "trop_de_precisions" && total === 30, `30 précisions par heure et par personne en tout, quels que soient les retours (${total}, ${refusP})`);
ok((await appel(u.pa, "retour_retirer", uuid(60))).ok === true && (await appel(u.pa, "retour_preciser", uuid(61), "encore")).erreur === "trop_de_precisions", "retirer un retour ne remet pas le compte à zéro");
await db.exec("update retours_actes set cree_le = now() - interval '2 hours' where user_id = '" + u.pa + "'");
ok((await appel(u.pa, "retour_preciser", uuid(61), "une heure plus tard")).ok === true, "une heure plus tard, la personne peut de nouveau préciser");

console.log("== Un compte désactivé n'écrit rien ==");
for (const [f, ...a] of [["retour_preciser", uuid(1), "x"], ["retour_regle", uuid(1)], ["retour_retirer", uuid(1)], ["retours_lus"], ["retour_envoyer", JSON.stringify(envoi(300))]]) {
  const r = await appel(u.inactif, f, ...a);
  ok(r.refus && /Connexion requise/.test(r.refus), `${f} : refusée à un compte désactivé`);
}

console.log("== Supprimer (l'éditeur seul) ==");
await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('retours-images', '${u.pa}/${uuid(70)}.jpg', '${u.pa}')`);
await appel(u.pa, "retour_envoyer", JSON.stringify(envoi(70, { image_chemin: `${u.pa}/${uuid(70)}.jpg` })));
ok((await appel(u.pa, "retour_supprimer", uuid(70))).refus?.includes("Réservé") && (await appel(u.admB, "retour_supprimer", uuid(70))).refus?.includes("Réservé"), "ni l'auteur ni une autre administration ne supprime par cette fonction");
ok((await appel(u.edit, "retour_supprimer", uuid(404 % 100 + 900))).erreur === "introuvable", "un retour inconnu : introuvable");
ok((await comme(u.admB, "delete from storage.objects where bucket_id = 'retours-images' and name = $1", [`${u.pa}/${uuid(70)}.jpg`])).n === 0 && (await comme(u.pb, "delete from storage.objects where bucket_id = 'retours-images' and name = $1", [`${u.pa}/${uuid(70)}.jpg`])).n === 0, "une autre administration et une autre personne ne retirent pas l'image");
const sup = await appel(u.edit, "retour_supprimer", uuid(70));
ok(sup.ok && sup.image_chemin === `${u.pa}/${uuid(70)}.jpg` && !(await un("select 1 x from retours where id = $1", [uuid(70)])) && (await tous("select 1 from notifications where donnees ->> 'retour' = $1", [uuid(70)])).length === 0, "l'éditeur supprime : la ligne, son fil et ses notifications partent, le chemin de l'image est rendu");
ok((await comme(u.edit, "delete from storage.objects where bucket_id = 'retours-images' and name = $1", [`${u.pa}/${uuid(70)}.jpg`])).n === 1, "et il retire le fichier par l'API du stockage");

console.log("== Les droits d'exécution ==");
for (const f of ["retour_envoyer(jsonb)", "retour_preciser(uuid, text, boolean)", "retour_regle(uuid)", "retour_retirer(uuid)", "retours_lus(uuid[])", "retour_etat(uuid, text)", "retour_repondre(uuid, text, text)", "retour_supprimer(uuid)", "peut_voir_retours()"]) {
  const d = await un("select has_function_privilege('anon', $1::regprocedure, 'execute') a, has_function_privilege('authenticated', $1::regprocedure, 'execute') c", [f]);
  ok(d.a === false && d.c === true, `${f} : fermée au public, ouverte aux connectés`);
}
for (const f of ["retour_notifier(retours, text, text, uuid)", "retour_en_json(uuid)", "retour_prenom(uuid)", "retour_gravite_mot(text, text)", "retour_ticket(uuid, integer, text)"]) {
  const d = await un("select has_function_privilege('anon', $1::regprocedure, 'execute') a, has_function_privilege('authenticated', $1::regprocedure, 'execute') c", [f]);
  ok(d.a === false && d.c === false, `${f} : fermée aux comptes`);
}
ok((await un("select has_function_privilege('service_role', 'retour_ticket(uuid, integer, text)'::regprocedure, 'execute') s")).s === true, "retour_ticket : ouverte à la clé de service");

// ---- Retour arrière : le schéma d'avant ---------------------------------------------------------------------------------------------------
console.log("== Retour arrière ==");
horsEtatFinal("retour arrière de la migration 275, puis rejeu", 4);
for (const f of retoursApres(migrations, M275, W)) await db.exec(lire(f));
await db.exec(lire(R275));
await db.exec(lire(R275));
const REVENU = await empreinte(db, { donnees: false });
const ecarts = [...new Set([...Object.keys(SANS_275), ...Object.keys(REVENU)])].filter((k) => SANS_275[k] !== REVENU[k]);
ok(!ecarts.length, `le retour rend le schéma d'avant la 275${ecarts.length ? ` ; écarts : ${ecarts.slice(0, 8).join(", ")}` : ""}`);
ok(!(await un("select to_regclass('public.retours') t")).t && (await un("select count(*)::int n from notifications_types where type like 'retour.%'")).n === 0, "les tables et les types de notification sont partis");
ok((await un("select count(*)::int n from storage.objects where bucket_id = 'retours-images'")).n >= 0 && (await tous("select policyname from pg_policies where policyname like 'retours :%'")).length === 0, "les politiques du stockage sont parties");
ok((await un("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'assistant_journal_usage_check'")).d.includes("retours") === false, "l'usage « retours » est retiré de la contrainte du journal");
await db.exec(lire(M275));
ok(true, "la migration repasse après le retour");

console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
