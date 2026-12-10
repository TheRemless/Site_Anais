// Effacer une personne, durées de conservation, départ d'une agence (migrations 248 et 249) : le calcul de l'écran, la démonstration et les gardes du dépôt.
// La base est contrôlée par docs/gestion/verif-effacement.mjs et verif-depart.mjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const racine = path.join(__dirname, "..");
const lire = (f) => fs.readFileSync(path.join(racine, f), "utf8");
const js = (f) => import(path.join(racine, "src/gestion/js", f));
const sql248 = lire("docs/gestion/migration-248-effacer-personne.sql");
const sql249 = lire("docs/gestion/migration-249-conservation-depart.sql");

test("les comptes se rangent par famille, une table inconnue reste visible", async () => {
  const { parFamille } = await js("effacement-calc.mjs");
  assert.deepEqual(parFamille({ clients: 1, documents: 2, reservations: 3, table_future: 4, journal: 0 }), [{ famille: "Fiches clients", n: 1 }, { famille: "Dossiers, devis et services", n: 5 }, { famille: "Autres données", n: 4 }]);
  assert.deepEqual(parFamille(null), []);
});

test("chaque table que la base nettoie ou efface a sa famille à l'écran", async () => {
  const { parFamille } = await js("effacement-calc.mjs");
  const carte = sql248.slice(sql248.indexOf("function carte_effacement()"), sql248.indexOf("revoke all on function carte_effacement()"));
  const tables = new Set([...carte.matchAll(/\(\d+, '([a-z_]+)'/g)].map((m) => m[1]).concat([...sql248.matchAll(/jsonb_build_object\('([a-z_]+)', n\)/g)].map((m) => m[1])));
  assert.ok(tables.size > 35);
  for (const t of tables) assert.notEqual(parFamille({ [t]: 1 })[0].famille, "Autres données", t);
});

test("chaque refus et chaque raison de la base ont leur phrase", async () => {
  const { REFUS, texteGarde, RAISONS_FICHE, CONSERVATION } = await js("effacement-calc.mjs");
  for (const m of (sql248 + sql249).matchAll(/'refus', '([a-z_]+)'/g)) if (!["autres_fiches", "a_revoir"].includes(m[1])) // a_revoir : réponse du rejeu, jamais à l'écran
    assert.ok(REFUS[m[1]], m[1]);
  for (const m of sql248.matchAll(/then '(numero_partage)' else '(introuvable)'/g)) assert.ok(REFUS[m[1]] && REFUS[m[2]]);
  const gardee = sql248.slice(sql248.indexOf("function carte_gardee()"), sql248.indexOf("revoke all on function carte_gardee()"));
  for (const m of gardee.matchAll(/\('([a-z_]+)', '([a-z_]+)', /g)) assert.ok(texteGarde({ quoi: m[1], raison: m[2], n: 1 }).raison, m[2]);
  for (const r of ["telephone", "ancien_telephone", "reliee", "email", "nom", "conversation"]) assert.ok(RAISONS_FICHE[r]);
  const ouverts = sql248.slice(sql248.indexOf("function dossiers_argent_ouvert"), sql248.indexOf("revoke all on function historique_comptable"));
  const { ARGENT } = await js("effacement-calc.mjs");
  for (const q of ["rembourser", "solde", "commission", "net"]) assert.ok(ouverts.includes(`'${q}'`) && ARGENT[q], q);
  for (const m of sql249.matchAll(/\(\d+, '([a-z_]+)', \d+, \d+, \d+, '/g)) assert.ok(CONSERVATION[m[1]], m[1]);
});

test("durées saisies : seules celles qui changent partent, un champ vidé rend le défaut", async () => {
  const { dureesSaisies } = await js("effacement-calc.mjs");
  const f = [{ famille: "journal", jours: 1095, mini: 90, maxi: 3650, propre: false }, { famille: "corbeille", jours: 30, mini: 7, maxi: 90, propre: true }];
  assert.deepEqual(dureesSaisies(f, { journal: "", corbeille: "30" }), { durees: {} });
  assert.deepEqual(dureesSaisies(f, { journal: "400", corbeille: "" }), { durees: { journal: 400, corbeille: null } });
  for (const v of ["5", "4000", "12.5", "abc", "-90"]) assert.deepEqual(dureesSaisies(f, { journal: v, corbeille: "30" }), { erreur: "journal" }, v);
});

test("une fiche réduite est reconnue dans les deux langues, un vrai nom ne l'est pas", async () => {
  const { dejaEffacee } = await js("views/effacer-fiche.mjs");
  const id = "0a1b2c3d-0000-4000-8000-000000000001";
  assert.ok(dejaEffacee({ id, nom: "Personne effacée 0a1b2c3d" }) && dejaEffacee({ id, nom: "Erased person 0a1b2c3d", telephone: null }));
  assert.ok(!dejaEffacee({ id, nom: "Personne effacée 0a1b2c3d", telephone: "+447700900123" }) && !dejaEffacee({ id, nom: "Martin" }) && !dejaEffacee(null));
});

test("la démonstration efface comme la base : aperçu sans effet, refus, homonyme, reçu", async () => {
  const { effacementLocal } = await js("effacement-local.mjs");
  const base = () => ({
    organisations: [{ id: "o", nom: "Agence", langue: "fr" }], entites: [{ id: "e", organisation_id: "o", nom: "Une" }], profils: [], journal: [{ cible: "c1", table_name: "clients", libelle: "Zélie Quartefeuille", details: { telephone: { avant: "a", apres: "b" } } }],
    clients: [{ id: "c1", entite_id: "e", prenom: "Zélie", nom: "Quartefeuille", telephone: "+44 7700 900123" }, { id: "c2", entite_id: "e", prenom: "Odette", nom: "Marchandisse", telephone: "+447700900789", notes: "Amie de Zelie" }],
    dossiers: [{ id: "d1", entite_id: "e", client_id: "c1", ref: "A1", date_retour: "2026-03-01" }], documents: [], paiements: [], reservations: [], reservations_nets: [],
    taches: [{ id: "t1", entite_id: "e", titre: "Rappeler Zélie Quartefeuille au 07700 900123" }], whatsapp_conversations: [{ id: "w1", organisation_id: "o", client_id: "c1", telephone: "+447700900123", nom: "Zélie" }], whatsapp_messages: [{ id: "m", conversation_id: "w1" }],
  });
  const outils = (data, user = { user_id: "u", super_admin: true }) => effacementLocal({ data, utilisateur: () => user, organisation: () => "o", editrice: null, resumeDe: () => ({ total: 0, recu: 0, sur_place: 0, a_rembourser: 0 }), aujourdhui: () => "2026-12-02", uid: () => "recu" });
  const data = base();
  const avant = JSON.stringify(data.clients) + JSON.stringify(data.taches);
  const a = outils(data).effacer({ clients: ["c1"] });
  assert.equal(JSON.stringify(data.clients) + JSON.stringify(data.taches), avant);
  assert.deepEqual([a.efface.clients, a.efface.dossiers, a.efface.whatsapp_conversations, a.remplace.taches], [1, 1, 1, 1]);
  assert.equal(outils(data).effacer({ clients: ["c1"], essai: false, jeton: "x" }).refus, "perime");
  assert.ok(outils(data).effacer({ clients: ["c1"], essai: false, jeton: a.jeton }).recu);
  assert.ok(!/Quartefeuille|900123|900 123/.test(JSON.stringify(data)), JSON.stringify(data));
  assert.equal(data.clients.length, 1);
  const encours = base(); encours.dossiers[0].date_retour = "2026-12-31";
  assert.equal(outils(encours).effacer({ clients: ["c1"] }).refus, "en_cours");
  const deux = base(); deux.clients[1].telephone = "07700 900123";
  assert.equal(outils(deux).effacer({ clients: ["c1"] }).refus, "autres_fiches");
  // Un nom de profil attend un oui, le nom de famille seul se compte, une fiche déjà supprimée se saisit.
  const profil = base(); profil.whatsapp_conversations = [{ id: "w2", organisation_id: "o", telephone: "+447700900666", nom: "Bonne Journée" }]; profil.taches = [{ id: "t2", entite_id: "e", titre: "Odette, bonne journée" }, { id: "t3", entite_id: "e", titre: "Mme Quartefeuille" }];
  const p = outils(profil).effacer({ conversations: ["w2"] });
  assert.deepEqual([p.candidats[0].nom, p.candidats[0].n, p.candidats[0].extraits[0].extrait, p.remplace.taches], ["Bonne Journée", 1, "Odette, bonne journée", undefined]);
  assert.equal(outils(profil).effacer({ conversations: ["w2"], noms: ["Bonne Journée"] }).remplace.taches, 1);
  const m = outils(profil).effacer({ clients: ["c1"] });
  assert.deepEqual([m.mentions_n.nom_seul, m.mentions[0].cle, m.decisions.gardees], [1, "taches:t3", 1]);
  assert.ok(outils(profil).effacer({ clients: ["c1"], essai: false, jeton: m.jeton, choix: { retirer: ["taches:t3"] } }).recu);
  assert.deepEqual(profil.taches.map((x) => x.titre), ["Odette, bonne journée", "Mme [effacé]"]);
  // Le numéro a changé de propriétaire : la conversation est une question, la demande du site à un autre nom reste.
  const basile = base();
  basile.whatsapp_conversations.push({ id: "w9", organisation_id: "o", telephone: "07700 900123", nom: "Basile Tournemine" });
  const bq = outils(basile).effacer({ clients: ["c1"] });
  assert.deepEqual([bq.refus, bq.fiches.map((f) => [f.id, f.raisons])], ["autres_fiches", [["w9", ["telephone"]]]]);
  basile.whatsapp_conversations[1].client_id = "c1"; // reliée d'office par le numéro : toujours une question
  assert.deepEqual(outils(basile).effacer({ clients: ["c1"] }).fiches.map((f) => [f.id, f.raisons]), [["w9", ["reliee", "telephone"]]]);
  const bg = outils(basile).effacer({ clients: ["c1"], distincts: ["w9"] });
  assert.ok(outils(basile).effacer({ clients: ["c1"], distincts: ["w9"], essai: false, jeton: bg.jeton }).recu);
  assert.deepEqual([basile.whatsapp_conversations.map((c) => c.id), basile.taches[0].titre], [["w9"], "Rappeler [effacé] au 07700 900123"]);
  assert.equal(basile.whatsapp_conversations[0].client_id, null);
  const site = base(); site.demandes_site = [{ id: "s1", entite_id: "e", nom: "Basile Tournemine", telephone: "07700 900123" }];
  const sq = outils(site).effacer({ clients: ["c1"] });
  assert.deepEqual([sq.mentions_n.numero, sq.mentions[0].cle, sq.mentions[0].extrait, sq.efface.demandes_site], [1, "demandes_site:s1", "Basile Tournemine 07700 900123", undefined]);
  assert.ok(outils(site).effacer({ clients: ["c1"], essai: false, jeton: sq.jeton }).recu);
  assert.equal(site.demandes_site[0].telephone, "07700 900123");
  // De l'argent ouvert : dit avec son montant, puis gardé au dossier.
  const du = base(); Object.assign(du.dossiers[0], { accepte_le: "2026-02-01" });
  const caisse = () => effacementLocal({ data: du, utilisateur: () => ({ user_id: "u", super_admin: true }), organisation: () => "o", editrice: null, resumeDe: () => ({ total: 1000, recu: 300, sur_place: 800, a_rembourser: 0, trop_percu: 0, devise: "EUR" }), aujourdhui: () => "2026-12-02", uid: () => "recu" });
  assert.deepEqual(caisse().effacer({ clients: ["c1"] }).argent, [{ ref: "A1", quoi: "solde", montant: 700, devise: "EUR" }]);
  const su = caisse().effacer({ clients: ["c1"], choix: { argent: true } });
  assert.deepEqual([su.dossiers_gardes, su.dossiers_effaces], [["A1"], []]);
  const parti = base(); parti.clients.shift(); parti.dossiers = []; parti.whatsapp_conversations = []; parti.journal[0].entite_id = "e";
  assert.equal(outils(parti).effacer({ saisi: { nom: "Quartefeuille" } }).refus, "saisie");
  assert.equal(outils(parti).effacer({ saisi: { prenom: "Ana", nom: "Inconnue" } }).refus, "aucune_trace");
  const saisie = { saisi: { prenom: "zelie", nom: "QUARTEFEUILLE", telephone: "07700 900123" } };
  assert.deepEqual(outils(parti).effacer(saisie).fiches.map((f) => [f.id, f.genre]), [["c1", "supprimee"]]);
  const sp = outils(parti).effacer({ ...saisie, clients: ["c1"] });
  assert.deepEqual([sp.anciennes, sp.remplace.journal, sp.remplace.taches], [1, 1, 1]);
  assert.ok(outils(parti).effacer({ ...saisie, clients: ["c1"], essai: false, jeton: sp.jeton }).recu);
  assert.ok(!/Quartefeuille|900123|900 123/i.test(JSON.stringify(parti)), JSON.stringify(parti));
  assert.throws(() => outils(base(), { user_id: "u", super_admin: false }).effacer({ clients: ["c1"] }), /administration générale/);
});

test("rien ne s'allume tout seul : la migration n'insère aucun réglage et la purge reste éteinte par défaut", () => {
  assert.match(sql249, /active boolean not null default false/);
  const hors = sql249.replace(/\$\$[\s\S]*?\$\$/g, "").replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(hors, /insert into|update |delete from|cron\.schedule/i);
  // Une seule écriture en la jouant : les dossiers déjà supprimés, repris du journal, des identifiants seulement.
  const reprise = /insert into dossiers_disparus \(dossier_id, entite_id, disparu_le\)\s+select j\.cible::uuid, j\.entite_id, max\(j\.created_at\) from journal j/;
  assert.match(sql248, reprise);
  assert.doesNotMatch(sql248.replace(/\$\$[\s\S]*?\$\$/g, "").replace(/^\s*--.*$/gm, "").replace(reprise, ""), /insert into|delete from|\bupdate (?!of)\w+ set/i);
  const cron = lire("docs/gestion/cron-conservation.sql");
  assert.match(cron, /'select purger_conservation\(\)'/);
  assert.match(sql249, /from conservation_etat where active /);
});

test("les fonctions qui effacent sont fermées aux comptes, l'écran passe par celles qui contrôlent", () => {
  for (const f of ["effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, jsonb, effacements)", "registre_effacements(), rejouer_effacements(jsonb, boolean, text)"]) assert.ok(sql248.includes(`revoke all on function ${f} from public, anon, authenticated`), f);
  for (const f of ["effacer_organisation_interne(uuid)", "purger_conservation()"]) assert.ok(sql249.includes(`revoke all on function ${f} from public, anon, authenticated`), f);
  const store = lire("src/gestion/js/store-supabase.mjs");
  assert.ok(!/_interne"|rejouer_effacements|registre_effacements|purger_conservation/.test(store));
});

test("une facture d'une personne effacée garde le nom qui y était imprimé", () => {
  assert.match(lire("src/gestion/js/document.mjs"), /const client = \(doc && doc\.contenu && doc\.contenu\.client_fige\) \|\| clientDuJour;/);
});

test("supprimer un dossier : la confirmation cite ce qui reste pour la fiduciaire, la carte d'un service disparu a son texte", async () => {
  const { etat } = await js("etat.mjs");
  const { annonceSuppression, serviceSupprime } = await js("views/fiduciaire-supprime.mjs");
  const avant = etat.store;
  try {
    etat.store = { dossierSuppression: async () => ({ jours: 8, factures: ["COM-2026-0012"], releves: ["2026-11"] }) };
    assert.equal((await annonceSuppression("d")).reste, "Restent 2 pièces déjà émises pour la fiduciaire, rien ne les efface : COM-2026-0012, relevé 11.2026.");
    assert.equal((await annonceSuppression("d")).jours, 8);
    etat.store = { dossierSuppression: async () => ({ factures: ["COM-2026-0012"], releves: [] }) };
    assert.equal((await annonceSuppression("d")).reste, "Reste 1 pièce déjà émise pour la fiduciaire, rien ne l'efface : COM-2026-0012.");
    for (const vide of [{ factures: [], releves: [] }, null]) { etat.store = { dossierSuppression: async () => vide }; assert.equal((await annonceSuppression("d")).reste, ""); }
    etat.store = { dossierSuppression: async () => { throw new Error("réseau"); } };
    assert.match((await annonceSuppression("d")).reste, /reste, avec son numéro/);
  } finally { etat.store = avant; }
  assert.ok(serviceSupprime({ a_revoir: true, type: null, manque: ["service_supprime"] }));
  assert.ok(!serviceSupprime({ a_revoir: true, type: null, manque: ["partenaire_change"] }) && !serviceSupprime({ a_revoir: false, type: "avoir", manque: ["service_supprime"] }));
  const ecran = lire("src/gestion/js/views/fiduciaire.mjs");
  assert.match(ecran, /const carteAPreparer = \(l\) => \{\n    if \(serviceSupprime\(l\)\) return carteServiceSupprime\(/);
});
