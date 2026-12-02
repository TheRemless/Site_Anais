// Crédit de l'assistant (plafond, alertes, crédit épuisé) et apprentissages de l'agent (corrections gardées, masquées, relues en cache).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { alertesBudget, debutMois, destinatairesBudget, estCreditEpuise, etatBudget, messageBudget, organisationEditrice, plafondRetenu, reprise } from "../supabase/functions/assistant/budget.js";
import { destinatairesRelecture } from "../supabase/functions/rappels/destinataires.js";
import { blocApprentissages, choisirAppris, parametres } from "../supabase/functions/agent/prompt.js";
import { anonymiser, apparier, correctionsDepuisCarte, dossierDeLaCarte } from "../src/gestion/js/agent-apprendre.mjs";
import { etatCredit, resteDuMois } from "../src/gestion/js/assistant-suivi-calc.mjs";

const lire = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const NOV = Date.parse("2026-11-20T05:00:00Z");

test("budget : début du mois et reprise à l'heure de Bangkok", () => {
  assert.equal(debutMois(NOV), "2026-10-31T17:00:00.000Z");
  // Le 30 novembre à 23 h à Bangkok, c'est encore novembre ; le 1er décembre à 1 h, c'est décembre.
  assert.equal(reprise(Date.parse("2026-11-30T16:00:00Z")), "2026-12-01");
  assert.equal(reprise(Date.parse("2026-11-30T18:00:00Z")), "2027-01-01");
  assert.equal(reprise(Date.parse("2026-12-15T00:00:00Z")), "2027-01-01");
});

test("budget : plafond lu en base, sinon le secret, sinon 50 $ ; seuil 80 % par défaut", () => {
  assert.deepEqual(plafondRetenu(null, undefined), { plafond: 50, seuil: 80 });
  assert.deepEqual(plafondRetenu(null, "40"), { plafond: 40, seuil: 80 });
  assert.deepEqual(plafondRetenu({ plafond_mois_usd: "75.00", seuil_alerte_pct: 90 }, "40"), { plafond: 75, seuil: 90 });
  assert.deepEqual(plafondRetenu({ plafond_mois_usd: 5000, seuil_alerte_pct: 20 }, ""), { plafond: 1000, seuil: 80 });
});

test("budget : alerte à 80 %, arrêt à 100 %, une clé par mois, niveau et plafond", () => {
  assert.deepEqual(alertesBudget({ cout: 39.99, plafond: 50, maintenant: NOV }), []);
  assert.deepEqual(alertesBudget({ cout: 40, plafond: 50, maintenant: NOV }), [{ cle: "2026-11:80:50", niveau: "seuil" }]);
  assert.deepEqual(alertesBudget({ cout: 50, plafond: 50, maintenant: NOV }), [{ cle: "2026-11:100:50", niveau: "plafond" }]);
  // Plafond relevé : une nouvelle alerte peut partir à 80 % du nouveau montant.
  assert.deepEqual(alertesBudget({ cout: 80, plafond: 100, maintenant: NOV }), [{ cle: "2026-11:80:100", niveau: "seuil" }]);
  assert.deepEqual(alertesBudget({ cout: 1, plafond: 50, creditEpuise: true, maintenant: NOV }), [{ cle: "credit:2026-11-20", niveau: "credit" }]);
  const e = etatBudget({ cout: 41.237, plafond: 50 });
  assert.equal(e.pct, 82);
  assert.equal(e.cout, 41.24);
  assert.equal(e.alerte, true);
  assert.equal(e.atteint, false);
});

test("budget : notification sans nom de client, en français ou en anglais", () => {
  const fr = messageBudget("seuil", { cout: 41.2, plafond: 50, pct: 82, maintenant: NOV });
  assert.match(fr.title, /82 % du plafond/);
  assert.match(fr.body, /41,20 \$ dépensés ce mois-ci sur 50,00 \$/);
  assert.match(fr.body, /jusqu'au 01\.12/);
  assert.ok(!/, et /.test(fr.body));
  const en = messageBudget("plafond", { cout: 50.1, plafond: 50, pct: 100, langue: "en", maintenant: NOV });
  assert.match(en.title, /cap reached/);
  assert.match(messageBudget("credit", { cout: 0, plafond: 50, pct: 0 }).body, /console Anthropic/);
});

test("budget : crédit épuisé reconnu (402, billing_error, ancien message), pas les autres erreurs", () => {
  assert.equal(estCreditEpuise({ status: 402, message: "402" }), true);
  assert.equal(estCreditEpuise({ status: 400, error: { type: "error", error: { type: "billing_error", message: "x" } } }), true);
  assert.equal(estCreditEpuise({ status: 400, message: "Your credit balance is too low to access the Anthropic API." }), true);
  assert.equal(estCreditEpuise({ status: 429, message: "rate limit" }), false);
  assert.equal(estCreditEpuise({ status: 400, message: "tools.3.input_schema: invalid" }), false);
  assert.equal(estCreditEpuise(null), false);
});

test("budget : l'alerte va aux administratrices générales et aux rôles qui règlent et lisent le journal, de l'organisation du budget seulement", () => {
  const profils = [
    { user_id: "jeremy", actif: true, super_admin: true, organisation_id: "zw" },
    { user_id: "anais", actif: true, super_admin: false, organisation_id: "zw" },
    { user_id: "mook", actif: true, super_admin: false, organisation_id: "zw" },
    { user_id: "ancienne", actif: false, super_admin: false, organisation_id: "zw" },
    { user_id: "marc", actif: true, super_admin: true, organisation_id: "test" },
    { user_id: "adminTest", actif: true, super_admin: false, organisation_id: "test" },
    { user_id: "editeur", actif: true, super_admin: false, plateforme: true, organisation_id: null },
  ];
  const roles = [{ id: "admin", tous_droits: true, permissions: [] }, { id: "editeur", permissions: ["dossiers.ecrire", "reglages.ecrire"] }, { id: "adm2", permissions: ["reglages.ecrire", "journal.voir"] }];
  const entites = [{ id: "secret", organisation_id: "zw" }, { id: "agence", organisation_id: "test" }];
  const membres = [{ user_id: "anais", entite_id: "secret", role_id: "admin" }, { user_id: "mook", entite_id: "secret", role_id: "editeur" }, { user_id: "ancienne", entite_id: "secret", role_id: "adm2" }, { user_id: "adminTest", entite_id: "agence", role_id: "admin" }];
  assert.deepEqual(destinatairesBudget({ profils, membres, roles, entites, organisation: "zw" }).sort(), ["anais", "editeur", "jeremy"]);
  assert.deepEqual(destinatairesBudget({ profils, membres, roles, entites, organisation: "test" }).sort(), ["adminTest", "editeur", "marc"]);
  // Sans organisation connue : l'éditeur seul, jamais toutes les organisations (IS-6, NO-10).
  assert.deepEqual(destinatairesBudget({ profils, membres, roles, entites }), ["editeur"]);
  // Un rôle d'administration dans une entreprise d'une autre organisation n'ouvre rien.
  assert.deepEqual(destinatairesBudget({ profils, membres: [{ user_id: "adminTest", entite_id: "secret", role_id: "admin" }], roles, entites, organisation: "zw" }).sort(), ["editeur", "jeremy"]);
});

test("budget : l'organisation éditrice et les clés d'alerte par organisation (migration 156)", () => {
  const organisations = [{ id: "b", created_at: "2026-11-25" }, { id: "zw", created_at: "2026-11-01" }];
  assert.equal(organisationEditrice({ profils: [{ user_id: "j", actif: true, plateforme: true, organisation_id: "b" }], organisations }), "b");
  assert.equal(organisationEditrice({ profils: [{ user_id: "j", actif: true, plateforme: true, organisation_id: null }], organisations }), "zw");
  assert.equal(organisationEditrice({ profils: [{ user_id: "j", actif: false, plateforme: true, organisation_id: "b" }], organisations }), "zw");
  assert.equal(organisationEditrice({ profils: [], organisations: [] }), null);
  const NOV = Date.parse("2026-11-20T05:00:00Z");
  assert.deepEqual(alertesBudget({ cout: 40, plafond: 50, maintenant: NOV, organisation: "zw" }), [{ cle: "zw:2026-11:80:50", niveau: "seuil" }]);
  assert.deepEqual(alertesBudget({ cout: 1, plafond: 50, creditEpuise: true, maintenant: NOV, organisation: "zw" }), [{ cle: "zw:credit:2026-11-20", niveau: "credit" }]);
  // Lot L9 (migration 231) : une passe par organisation (planAlertes), les destinataires de l'organisation seulement, l'éditeur gardé pour
  // l'organisation éditrice (comme avant) et prévenu des autres par un résumé.
  const rappels = lire("supabase/functions/rappels/index.ts");
  assert.match(rappels, /planAlertes\(\{ bilan: bilan \|\| \[\], creditEpuise, editrice, profils: profils\.data!, membres: membres\.data!, roles: roles\.data!, entites: entites\.data! \}\)/);
  assert.doesNotMatch(rappels, /\.eq\("super_admin", true\)\.eq\("actif", true\);/);
  const budget = lire("supabase/functions/assistant/budget.js");
  assert.match(budget, /destinatairesBudget\(\{ profils, membres, roles, entites, organisation: o\.organisation_id, avecEditeur: false \}\)/);
});

test("améliorations : « prête à relire » ne part qu'à l'éditeur et à l'organisation de la demande, la limite du jour se compte par organisation", () => {
  const profils = [
    { user_id: "anais", actif: true, super_admin: true, organisation_id: "zw" },
    { user_id: "marc", actif: true, super_admin: true, organisation_id: "test" },
    { user_id: "ancien", actif: false, super_admin: true, organisation_id: "zw" },
    { user_id: "jeremy", actif: true, super_admin: false, plateforme: true, organisation_id: null },
  ];
  assert.deepEqual(destinatairesRelecture({ profils, organisation: "zw" }).sort(), ["anais", "jeremy"]);
  assert.deepEqual(destinatairesRelecture({ profils, organisation: "test" }).sort(), ["jeremy", "marc"]);
  assert.deepEqual(destinatairesRelecture({ profils, organisation: null }), ["jeremy"]);
  const rappels = lire("supabase/functions/rappels/index.ts");
  assert.match(rappels, /select\("id, entite_id, user_id, titre, statut, issue_numero, issue_url, pr_url, sensible, entites\(organisation_id\)"\)/);
  assert.match(rappels, /ids = destinatairesRelecture\(\{ profils: p\.data \|\| \[\], organisation \}\)/);
  const am = lire("supabase/functions/ameliorations/index.ts");
  assert.match(am, /select\("id, entites!inner\(organisation_id\)", \{ count: "exact", head: true \}\)\.eq\("entites\.organisation_id", organisation\)\.gte\("cree_le", debutJourBangkok\(\)\)/);
});

test("budget : l'agent et l'assistant refusent au plafond, avec la dépense et la date de reprise", () => {
  // Lot L9 : le quota de l'organisation (_socle/quota.js) ; Zwald, qui voit ses dollars, garde « plafond_du_mois » avec dépense et reprise.
  const agent = lire("supabase/functions/agent/index.ts");
  assert.match(agent, /lireQuota\(admin, optionAssistant\.organisation\)/);
  assert.match(agent, /reserverQuota\(admin, \{ org: optionAssistant\.organisation, famille: "agent", userId \}\)/);
  assert.match(agent, /estCreditEpuise\(err\)\) statut = "credit_epuise"/);
  // L'alerte part en tâche de fond (EdgeRuntime.waitUntil) avant la fermeture du flux : la réponse n'attend pas, la fonction reste en vie.
  assert.match(agent, /EdgeRuntime\?\.waitUntil\(tache\)/);
  assert.match(agent, /alerterEnFond\([^)]*\);\s*\/\/[^\n]*\n\s*await envoyer\(\{ t: "fin"/);
  assert.ok(!/await alerterBudget\(\{\}\)/.test(agent));
  const assistant = lire("supabase/functions/assistant/index.ts");
  assert.match(assistant, /reserverQuota\(admin, \{ org: verrou\.organisation, famille: "assistant", userId, usage \}\)/);
  assert.match(assistant, /estCreditEpuise\(err\)/);
  const quota = lire("supabase/functions/_socle/quota.js");
  assert.match(quota, /erreur: "plafond_du_mois", plafond: Number\(r\.plafond\), depense/);
  const rappels = lire("supabase/functions/rappels/index.ts");
  assert.match(rappels, /if \(type === "budget"\)/);
  assert.match(rappels, /from\("assistant_alertes"\)\.upsert\([\s\S]{0,120}ignoreDuplicates: true/);
});

test("écran : crédit du mois pour les administratrices", () => {
  assert.equal(etatCredit(null), null);
  const C = etatCredit({ cout_mois: "45.5", plafond: "50", seuil: 80, peut_regler: true });
  assert.equal(C.pct, 91);
  assert.equal(C.alerte, true);
  assert.equal(C.atteint, false);
  assert.equal(C.reste, 4.5);
  assert.equal(C.peutRegler, true);
  assert.equal(etatCredit({ cout_mois: 50, plafond: 50, seuil: 80 }).atteint, true);
});

test("écran : reste du mois sous le plafond, 0 $ restant et plafond atteint au-delà", () => {
  assert.equal(resteDuMois(null), null);
  const r = resteDuMois(etatCredit({ cout_mois: "12.34", plafond: "50", seuil: 80 }));
  assert.deepEqual(r, { reste: 37.66, atteint: false, texte: "Reste ce mois-ci : {reste}", mention: null });
  const juste = resteDuMois(etatCredit({ cout_mois: 50, plafond: 50, seuil: 80 }));
  assert.deepEqual(juste, { reste: 0, atteint: true, texte: "{reste} restant", mention: "plafond atteint" });
  // Dépassé : jamais un reste négatif.
  const depasse = resteDuMois(etatCredit({ cout_mois: 61.2, plafond: 50, seuil: 80 }));
  assert.equal(depasse.reste, 0);
  assert.equal(depasse.atteint, true);
  // Rien dépensé : tout le plafond reste.
  assert.equal(resteDuMois(etatCredit({ cout_mois: 0, plafond: 75, seuil: 80 })).reste, 75);
  // L'écran pose la ligne sous la barre du plafond, en dollars.
  const v = lire("src/gestion/js/views/assistant-suivi.mjs");
  assert.match(v, /t\.append\(barre\);[\s\S]{0,200}const R = resteDuMois\(C\);/);
  assert.match(v, /tr\(R\.texte, \{ reste: dollars\(R\.reste\) \}\)/);
});

// ---- Apprentissages ----------------------------------------------------------------------------------------------------------

const carteDossier = {
  id: "c1",
  genre: "dossier",
  donnees: {
    client: { nom: "Tom Martin", telephone: "+66 81 234 5678", hotel: "Jai Tiki" },
    services: [
      { libelle: "Jai Tiki → Krabi Nakharin", de: "Jai Tiki", vers: "Krabi Nakharin", date: "2026-11-22", heure_pickup: "12:55", lieu_pickup: "Jai Tiki", prix: 2500, offre: null },
      { libelle: "Krabi Nakharin → Krabi Airport", date: "2026-11-22", heure_pickup: "17:00", prix: 1200, offre: null },
    ],
  },
};

test("apprendre : pickup et prix corrigés sur un dossier créé, libellé de l'écran ignoré", () => {
  const reservations = [
    { libelle: "Private transfer Krabi Nakharin → Krabi Airport", date_service: "2026-11-22", heure_pickup: "17:00:00", montant_vente: 1200 },
    { libelle: "Private transfer Jai Tiki → Krabi Nakharin", date_service: "2026-11-22", heure_pickup: "12:40:00", montant_vente: 2200, lieu_pickup: "Jai Tiki" },
  ];
  const l = correctionsDepuisCarte(carteDossier, { reservations });
  assert.deepEqual(
    l.map((x) => [x.genre, x.avant, x.apres]),
    [
      ["pickup", "12:55", "12:40"],
      ["prix", "2500", "2200"],
    ]
  );
  assert.match(l[0].contexte, /Jai Tiki → Krabi Nakharin/);
  // L'écran de création pose lui-même le lieu (hôtel du client) et le prix d'une offre du catalogue : pas une correction.
  const avecOffre = { ...carteDossier, donnees: { ...carteDossier.donnees, services: [{ ...carteDossier.donnees.services[0], offre: { genre: "trajet", id: "t1" }, lieu_pickup: "Hôpital" }] } };
  assert.deepEqual(correctionsDepuisCarte(avecOffre, { reservations: [{ ...reservations[1], heure_pickup: "12:55", lieu_pickup: "Jai Tiki" }] }), []);
  // Rien de changé : rien à apprendre.
  assert.deepEqual(correctionsDepuisCarte(carteDossier, { reservations: [{ ...reservations[1], heure_pickup: "12:55", montant_vente: 2500 }, reservations[0]] }), []);
});

test("apprendre : service ajouté avec un libellé corrigé, modification d'heure corrigée", () => {
  const carte = { genre: "reservation", donnees: { dossier_id: "d1", service: { libelle: "Transfert", heure_pickup: "08:00", prix: null } } };
  const l = correctionsDepuisCarte(carte, { reservation: { libelle: "Transfert privé Ko Lanta → Krabi Airport", heure_pickup: "07:45", montant_vente: 1800 } });
  assert.deepEqual(l.map((x) => x.genre), ["pickup", "libelle"]);
  assert.equal(dossierDeLaCarte(carte), "d1");
  assert.equal(dossierDeLaCarte(carte, { dossierId: "d2" }), "d2");
  const modif = { genre: "modification", donnees: { reservation_id: "r1", dossier_id: "d1", libelle: "4 îles", champ: "heure_pickup", avant: "08:30", valeur: "08:15" } };
  assert.deepEqual(correctionsDepuisCarte(modif, { reservation: { heure_pickup: "08:00:00" } }).map((x) => [x.genre, x.avant, x.apres]), [["pickup", "08:15", "08:00"]]);
  assert.deepEqual(correctionsDepuisCarte(modif, { reservation: { heure_pickup: "08:15" } }), []);
});

test("apprendre : réponse retouchée gardée par ses phrases changées, client masqué", () => {
  const carte = { genre: "reponse", donnees: { langue: "en", message: "Hello Tom,\nYour pickup is at 12:55 at Jai Tiki.\nThe price is 2,500 THB." } };
  const l = correctionsDepuisCarte(carte, { message: "Hello Tom,\nYour driver will pick you up at 12:40 at Jai Tiki.\nThe price is 2,500 THB.\nCall +66 81 234 5678 or tom@mail.com." }, { noms: ["Tom", "Martin"] });
  assert.equal(l.length, 1);
  assert.equal(l[0].genre, "reponse");
  assert.equal(l[0].avant, "Your pickup is at 12:55 at Jai Tiki.");
  assert.match(l[0].apres, /driver will pick you up at 12:40/);
  assert.ok(!/Tom|tom@|234 5678/.test(JSON.stringify(l)), JSON.stringify(l));
  // Copiée telle quelle : rien.
  assert.deepEqual(correctionsDepuisCarte(carte, { message: carte.donnees.message }), []);
});

test("apprendre : jamais un net, une commission ni une banque", () => {
  const carte = { genre: "reponse", donnees: { message: "Le prix est 2 500 THB." } };
  assert.deepEqual(correctionsDepuisCarte(carte, { message: "Le prix est 2 500 THB, net 1 800 pour nous." }), []);
  assert.deepEqual(correctionsDepuisCarte(carte, { message: "Le prix est 2 500 THB. IBAN CH93 0076 2011 6238 5295 7." }), []);
  const modif = { genre: "reservation", donnees: { service: { libelle: "Bateau", prix: 1000 } } };
  assert.deepEqual(correctionsDepuisCarte(modif, { reservation: { libelle: "Bateau commission 20 %", montant_vente: 1000 } }), []);
});

test("apprendre : la marge d'un pickup s'apprend, la marge commerciale non", () => {
  const carte = { genre: "reponse", donnees: { message: "Pickup à 12:55." } };
  assert.equal(correctionsDepuisCarte(carte, { message: "Pickup à 12:40 pour garder une marge avec le ferry." }).length, 1);
  assert.deepEqual(correctionsDepuisCarte(carte, { message: "Pickup à 12:40, marge commerciale de 300." }), []);
});

test("apprendre : masquer noms, e-mail, téléphone et lien, garder dates et heures", () => {
  assert.equal(anonymiser("Bonjour Léa, appelez le 081 234 5678 le 20.11.2026 à 12:40", ["Léa Dupont"]), "Bonjour {client}, appelez le {téléphone} le 20.11.2026 à 12:40");
  assert.equal(anonymiser("Hello Sarah, see https://x.y/z or sarah@a.com"), "Hello {prénom}, see {lien} or {e-mail}");
  assert.equal(anonymiser("Pickup 2 500 THB"), "Pickup 2 500 THB");
});

test("apprendre : appariement par date puis par libellé", () => {
  const s = [{ libelle: "A vers B", date: "2026-11-22" }, { libelle: "Bateau 4 îles", date: "2026-11-23" }];
  const r = [{ id: 1, libelle: "4 islands boat", date_service: "2026-11-23" }, { id: 2, libelle: "Transfer A vers B", date_service: "2026-11-22" }];
  assert.deepEqual(apparier(s, r).map((x) => x && x.id), [2, 1]);
});

test("prompt : bloc des corrections choisi par le premier message, stable, en cache, sans net", () => {
  const lignes = [
    { id: "1", genre: "pickup", contexte: "Jai Tiki → Krabi Nakharin", avant: "12:55", apres: "12:40", cree_le: "2026-11-18T01:00:00Z" },
    { id: "2", genre: "prix", contexte: "Long tail 4 îles", avant: "2500", apres: "2200", cree_le: "2026-11-19T01:00:00Z" },
    { id: "3", genre: "reponse", contexte: "réponse en anglais", avant: "Your pickup is at 8.", apres: "Your driver comes at 8.", cree_le: "2026-11-19T02:00:00Z" },
    { id: "4", genre: "prix", contexte: "Bateau", avant: "1000", apres: "net 800", cree_le: "2026-11-19T03:00:00Z" },
  ];
  const b = blocApprentissages(lignes, { qui: "Nani", premierMessage: "Course samedi depuis Jai Tiki vers l'hôpital Krabi Nakharin" });
  assert.match(b, /Corrections récentes de Nani/);
  assert.match(b, /Heure de pickup \(Jai Tiki → Krabi Nakharin\) : tu avais proposé « 12:55 », Nani a mis « 12:40 »/);
  assert.ok(!/net 800/.test(b));
  assert.ok(!/, et /.test(b));
  assert.equal(b, blocApprentissages([...lignes].reverse(), { qui: "Nani", premierMessage: "Course samedi depuis Jai Tiki vers l'hôpital Krabi Nakharin" }));
  assert.equal(blocApprentissages([], {}), "");
  // Au plus quatre du même genre, dix en tout.
  const beaucoup = Array.from({ length: 20 }, (_, i) => ({ id: String(i), genre: "pickup", contexte: `c${i}`, avant: "10:00", apres: "09:45", cree_le: `2026-11-${String(10 + (i % 9)).padStart(2, "0")}T00:00:00Z` }));
  assert.equal(choisirAppris(beaucoup).length, 4);
  const p = parametres({ systeme: "S", appris: b, contexte: "C", messages: [] });
  assert.equal(p.system.length, 3);
  assert.deepEqual(p.system[1].cache_control, { type: "ephemeral" });
  assert.equal(p.system[2].text, "C");
  assert.equal(parametres({ systeme: "S", contexte: "C", messages: [] }).system.length, 2);
});

test("agent : les corrections lues avant l'ouverture de la conversation, dans l'entreprise", () => {
  const agent = lire("supabase/functions/agent/index.ts");
  assert.match(agent, /lireApprentissages\(sb, \{ dbNets: admin, active: \{ id: entiteId, nom: ent\.data\?\.nom \|\| "" \}, autre: autreEnt, jusqua: conv!\.cree_le/);
  const lecture = lire("supabase/functions/agent/apprentissages.js");
  assert.match(lecture, /avant\(db\.from\(VUE_POUR_IA\)\.select\(COLONNES_APPRIS\)\.eq\("entite_id", active\.id\)\)/);
  assert.match(lecture, /const avant = \(q\) => \(jusqua \? q\.lte\("cree_le", jusqua\) : q\);/);
  assert.match(agent, /tourner\(\{ anthropic, modele, systeme, appris, contexte/);
});

test("écran : la carte se valide après l'enregistrement seulement, la conversation se relie au dossier", () => {
  const v = lire("src/gestion/js/views/agent.mjs");
  assert.match(v, /async \(res\) => \{\s*ferme\(\);\s*if \(!res\) return;/);
  // Validation d'un geste ou « Vérifier avant » (20.11.2026) : toujours par noterReussite, avec l'id du dossier créé ou touché.
  assert.match(v, /apresValidation\(c, \{ dossierId: \(dossier && dossier\.id\) \|\| \(res && res\.dossier_id\) \|\| null/);
  assert.match(v, /apresValidation\(c, \{ enregistre: \{ message: texte \} \}\)/);
  assert.match(v, /if \(id && conv && !conv\.dossier_id && lierDossierConversation\(c, typeLie\)\)/);
  const d = lire("src/gestion/js/views/demande.mjs");
  assert.match(d, /depuisItineraire && depuisItineraire\.surCree/);
  const f = lire("src/gestion/js/views/dossier.mjs");
  assert.match(f, /agentConversationsDuDossier\(d\.id\)/);
});

test("migration 54 : plafond, alertes et apprentissages", () => {
  const m = lire("docs/gestion/migration-54-agent-credit-apprentissages.sql");
  assert.match(m, /plafond_mois_usd numeric\(8, 2\) not null default 50/);
  assert.match(m, /seuil_alerte_pct smallint not null default 80/);
  assert.match(m, /if not est_super_admin\(\) then raise exception/);
  assert.match(m, /revoke all on assistant_alertes from public, anon, authenticated/);
  assert.match(m, /create policy "supprimer un apprentissage de l'agent"[\s\S]{0,200}reglages\.ecrire[\s\S]{0,60}journal\.voir/);
});
