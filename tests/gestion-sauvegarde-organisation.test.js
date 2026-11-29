// Export d'une seule organisation (lot L14) : classement des tables, filtres, script de restauration. Le parcours complet sur une base est dans
// docs/gestion/sauvegarde/verif-organisation.mjs (PGlite).
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filtres, verifierOrganisation, sqlDeRestaurationOrganisation, copiePourLeClient, comparerExports, PLATEFORME, VERSION } from "../docs/gestion/sauvegarde/organisation-lib.mjs";
import { lireArguments, horsDepot } from "../docs/gestion/sauvegarde/organisation.mjs";
import { verifier } from "../docs/gestion/sauvegarde/sauvegarde-lib.mjs";
import { cheminLocal, telecharger, envoyer } from "../docs/gestion/sauvegarde/fichiers.mjs";

const ORG = "00000000-0000-4000-8000-000000000001";
const cols = (...noms) => noms.map((colonne) => ({ colonne }));
const base = {
  "public.organisations": cols("id"),
  "public.entites": cols("id", "organisation_id"),
  "public.profils": cols("user_id", "organisation_id"),
  "public.dossiers": cols("id", "entite_id"),
  "public.reservations": cols("id", "entite_id"),
  "public.rappels_h1_envois": cols("reservation_id", "debut"),
  "public.journal": cols("id", "entite_id", "organisation_id"),
  "public.assistant_budget": cols("id"),
  "auth.users": cols("id"),
  "storage.objects": cols("name"),
};

test("filtres : par organisation, par entreprise, par la table mère ; la plateforme reste dehors", () => {
  const { retenus, ecartees } = filtres(base, ORG);
  assert.equal(retenus["public.organisations"], `id = '${ORG}'`);
  assert.match(retenus["public.dossiers"], /^entite_id in \(select id from public\.entites where organisation_id = /);
  assert.match(retenus["public.journal"], /^organisation_id = '.+' or entite_id in /);
  assert.match(retenus["public.rappels_h1_envois"], /^"reservation_id" in \(select "id" from "public"\."reservations" where entite_id in /);
  assert.match(retenus["auth.users"], /^id in \(select user_id from public\.profils/);
  assert.deepEqual(ecartees, ["public.assistant_budget"]);
  const alertes = filtres({ ...base, "public.assistant_alertes": cols("cle", "cree_le") }, ORG);
  assert.equal(alertes.retenus["public.assistant_alertes"], `"cle" like '${ORG}:%'`);
  assert.ok(!alertes.ecartees.includes("public.assistant_alertes"));
});

test("filtres : une table nouvelle est prise seule si elle porte l'organisation, sinon l'export s'arrête", () => {
  assert.ok(filtres({ ...base, "public.sites": cols("id", "organisation_id") }, ORG).retenus["public.sites"]);
  assert.throws(() => filtres({ ...base, "public.mystere": cols("id") }, ORG), /public\.mystere/);
  // Une table de la plateforme qui reçoit une organisation (lot L9) est exportée.
  const apres = filtres({ ...base, "public.assistant_budget": cols("organisation_id") }, ORG);
  assert.ok(apres.retenus["public.assistant_budget"] && PLATEFORME["public.assistant_budget"]);
  assert.throws(() => filtres(base, "x' or true --"), /uuid/);
});

function faux() {
  const tables = {
    "public.organisations": [{ id: ORG, nom: "Agence d'essai" }],
    "public.journal": [{ id: 7, organisation_id: ORG }],
    "auth.users": [{ id: "u", encrypted_password: "$2a$hache", confirmed_at: null }],
    "public.vide": [],
  };
  const sha = (l) => crypto.createHash("sha256").update(JSON.stringify(l)).digest("hex");
  return {
    manifest: { version: VERSION, type: "organisation", organisation: { id: ORG, nom: "Agence d'essai" }, date: "2026-11-29T00:00:00Z", fichiers: [], fichiers_absents_du_stockage: [], evenements_sans_organisation: [], empreinte_schema: "0".repeat(32), tables: Object.fromEntries(Object.entries(tables).map(([n, l]) => [n, { lignes: l.length, sha256: sha(l) }])) },
    tables,
    structure: {
      "public.organisations": [{ colonne: "id" }, { colonne: "nom" }],
      "public.journal": [{ colonne: "id", identite: true }, { colonne: "organisation_id" }],
      "auth.users": [{ colonne: "id" }, { colonne: "encrypted_password" }, { colonne: "confirmed_at", calculee: true }],
      "public.vide": [{ colonne: "id" }],
    },
    designees: [],
  };
}

test("script de restauration : ajoute seulement, refuse une organisation déjà là, jamais de colonne calculée", () => {
  const sql = sqlDeRestaurationOrganisation(faux());
  const ordres = sql.split("\n").filter((l) => !l.startsWith("insert ") && !l.startsWith("--"));
  assert.ok(!/\b(truncate|delete|update|drop|alter)\b/i.test(ordres.join("\n")));
  assert.match(sql, /^\\set ON_ERROR_STOP on$/m);
  assert.match(sql, /existe déjà dans la base : rien n''est écrit/);
  assert.match(sql, /insert into "auth"\."users" \("id", "encrypted_password"\) select/);
  assert.ok(!/insert into "public"\."vide"/.test(sql));
  assert.match(sql, /overriding system value[^\n]*nextval/);
});

test("tables des migrations 117 à 178 : classées, et sans effet tant qu'elles n'existent pas", () => {
  const plus = {
    ...base,
    "public.agent_conversations": cols("id", "entite_id"), "public.agent_arrets": cols("jeton", "conversation_id"),
    "public.notifications": cols("id", "organisation_id"), "public.notifications_envois": cols("id", "notification_id"), "public.notifications_presence": cols("user_id"),
    "public.prestations": cols("id", "entite_id"), "public.prix_site_publies": cols("prestation_id"), "public.prix_site_attente": cols("id"), "public.notifications_types": cols("type"),
  };
  const { retenus, ecartees } = filtres(plus, ORG);
  for (const t of ["agent_arrets", "notifications_envois", "notifications_presence", "prix_site_publies"]) assert.ok(retenus[`public.${t}`], t);
  assert.ok(ecartees.includes("public.notifications_types") && ecartees.includes("public.prix_site_attente"));
  assert.ok(!Object.keys(filtres(base, ORG).retenus).includes("public.agent_arrets"));
});

test("entite_id facultatif sans organisation_id : refusé tant que la table n'est pas déclarée", () => {
  const vide = [{ colonne: "id" }, { colonne: "entite_id", vide_permis: true }];
  assert.throws(() => filtres({ ...base, "public.nouvelle": vide }, ORG), /public\.nouvelle/);
  assert.match(filtres({ ...base, "public.assistant_journal": [...vide, { colonne: "user_id" }] }, ORG).retenus["public.assistant_journal"], /entite_id is null and user_id in/);
  assert.ok(filtres({ ...base, "public.journal": [...vide, { colonne: "organisation_id", vide_permis: true }] }, ORG).retenus["public.journal"]);
});

test("un schéma différent de celui de l'export est refusé, sauf demande expresse", () => {
  assert.match(sqlDeRestaurationOrganisation(faux()), /raise exception 'le schéma de la base n''est pas celui de l''export/);
  const force = sqlDeRestaurationOrganisation(faux(), { schemaDifferent: true });
  assert.match(force, /raise warning 'schéma différent/);
  assert.ok(!force.includes("raise exception 'le schéma de la base n''est pas celui"));
  const sans = faux();
  delete sans.manifest.empreinte_schema;
  assert.throws(() => sqlDeRestaurationOrganisation(sans), /empreinte/);
  assert.equal(lireArguments(["sql", "a.gso", "--schema-different", "--sortie", "b.sql"]).options.schemaDifferent, true);
});

test("fichiers joints : jamais de fiche du stockage dans le script, copie puis envoi avec remplacement", async () => {
  const e = faux();
  e.tables["storage.objects"] = [{ name: "o/c/a.jpg" }];
  e.structure["storage.objects"] = [{ colonne: "name" }];
  e.manifest.tables["storage.objects"] = { lignes: 1, sha256: crypto.createHash("sha256").update(JSON.stringify(e.tables["storage.objects"])).digest("hex") };
  assert.ok(!sqlDeRestaurationOrganisation(e).includes('insert into "storage"."objects"'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "fichiers-"));
  const fichiers = [{ dossier: "pieces", chemin: "e/d/billet é.pdf", taille: 5, type: "application/pdf" }, { dossier: "pieces", chemin: "e/d/perdu.pdf", taille: 1 }];
  const appels = [];
  const http = async (url, o = {}) => (appels.push({ url, ...o }), url.endsWith("perdu.pdf") ? new Response("absent", { status: 404 }) : new Response("salut"));
  const rates = await telecharger({ fichiers, dossier: d, url: "http://127.0.0.1:1/", cle: "k", http });
  assert.equal(rates.length, 1);
  assert.match(rates[0], /perdu\.pdf : réponse 404/);
  assert.equal(fs.readFileSync(path.join(d, "pieces/e/d/billet é.pdf"), "utf8"), "salut");
  assert.equal(appels[0].url, "http://127.0.0.1:1/storage/v1/object/pieces/e/d/billet%20%C3%A9.pdf");
  appels.length = 0;
  assert.equal((await envoyer({ fichiers: [fichiers[0]], dossier: d, url: "http://127.0.0.1:1", cle: "k", http })).length, 0);
  assert.equal(appels[0].method, "POST");
  assert.equal(appels[0].headers["x-upsert"], "true");
  assert.equal(appels[0].headers["content-type"], "application/pdf");
  for (const chemin of ["../x", "a//b", "a/./b"]) assert.throws(() => cheminLocal(d, { dossier: "pieces", chemin }), /refusé/);
  fs.rmSync(d, { recursive: true, force: true });
});

test("comparaison d'essai : ordre des lignes indifférent, une ligne changée ou perdue est nommée", () => {
  const a = { tables: { "public.a": [{ id: 1, t: "x" }, { id: 2, t: "y" }], "storage.objects": [{ id: 9 }] } };
  assert.deepEqual(comparerExports(a, { tables: { "public.a": [{ t: "y", id: 2 }, { t: "x", id: 1 }], "storage.objects": [] } }), []);
  assert.deepEqual(comparerExports(a, { tables: { "public.a": [{ id: 1, t: "x" }] } }), [{ table: "public.a", origine: 2, restauree: 1 }]);
  assert.equal(lireArguments(["comparer", "a.gso", "b.gso"]).autre, "b.gso");
});

test("export modifié ou sauvegarde globale refusés ; la copie du client n'a pas les comptes", () => {
  const abime = faux();
  abime.tables["public.journal"][0].organisation_id = "autre";
  assert.match(verifierOrganisation(abime).join(), /empreinte/);
  assert.throws(() => sqlDeRestaurationOrganisation(abime), /incohérent/);
  assert.match(verifierOrganisation({ manifest: { version: 1 }, tables: {} }).join(), /pas l'export d'une organisation/);
  const copie = JSON.stringify(copiePourLeClient(faux()));
  assert.ok(copie.includes("Agence d'essai") && !copie.includes("$2a$hache"));
});

test("la restauration globale, qui vide les tables, refuse l'export d'une organisation", () => {
  const e = faux();
  e.tables["public.dossiers"] = [];
  e.manifest.tables["public.dossiers"] = { lignes: 0, sha256: crypto.createHash("sha256").update("[]").digest("hex") };
  assert.deepEqual(verifierOrganisation(e), []);
  assert.match(verifier(e).join(), /autre version/);
});

test("aucun fichier de client dans un dépôt git", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "hors-depot-"));
  fs.mkdirSync(path.join(d, "depot", ".git"), { recursive: true });
  fs.mkdirSync(path.join(d, "worktree"));
  fs.writeFileSync(path.join(d, "worktree", ".git"), "gitdir: ailleurs\n");
  fs.symlinkSync(path.join(d, "depot"), path.join(d, "lien"));
  for (const f of ["depot/a.gso", "depot/neuf/sous/a.sql", "worktree/a.json", "lien/a.gso"]) assert.throws(() => horsDepot(path.join(d, f)), /dépôt git/, f);
  assert.equal(horsDepot(path.join(d, "ailleurs", "a.gso")), path.join(d, "ailleurs", "a.gso"));
  assert.throws(() => horsDepot("restauration.sql"), /dépôt git/);
  fs.rmSync(d, { recursive: true, force: true });
});

test("ligne de commande : options connues seulement", () => {
  assert.deepEqual(lireArguments(["exporter", "Agence Test", "--base", "postgresql://x", "--sortie", "a.gso"]), { commande: "exporter", cible: "Agence Test", options: { base: "postgresql://x", sortie: "a.gso" } });
  assert.throws(() => lireArguments(["exporter", "x", "--base"]), /valeur attendue/);
  assert.throws(() => lireArguments(["sql", "x", "--force"]), /inconnue/);
  for (const base of ["postgresql://postgres:secret@127.0.0.1:54322/postgres", "postgres://u:p%40@h/db", "host=h user=u password=secret", "postgresql://h/db?password=x"]) assert.throws(() => lireArguments(["lister", "--base", base]), /mot de passe/, base);
  for (const base of ["postgresql://postgres@127.0.0.1:54322/postgres", "postgresql://127.0.0.1:54322/postgres", "host=h user=u dbname=d"]) assert.equal(lireArguments(["lister", "--base", base]).options.base, base);
});
