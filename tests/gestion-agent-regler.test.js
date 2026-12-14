// L'Assistant règle l'outil (14.12.2026) : les outils proposés selon les droits et l'entreprise, ce qui est refusé, la carte (avant/après),
// son application et « Annuler », les phrases de la démonstration. Tout est fictif.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const RACINE = path.join(__dirname, "..");
const importer = (f) => import(pathToFileURL(path.join(RACINE, f)).href);

const ADMIN = ["reglages.ecrire", "partenaires.lire", "partenaires.ecrire", "partenaires.prix", "partenaires.nets", "dossiers.ecrire"];
const TARIF = "11111111-2222-4333-8444-555555555555";
const PLONGEE = "99999999-2222-4333-8444-555555555555";
const monde = (plus = {}) => ({
  entiteId: "e1",
  reglages: { fonctionnement: "excursions", voucher: { langue: "en" }, messages: [{ id: "m-rappel", pour: "client", cle: "rappel", titre: "Reminder", langue: "en", corps: "Hello {prenom}, see you tomorrow for your {prestation}." }] },
  champs: [{ id: "c1", objet: "client", cle: "regime", libelle: "Régime", type: "texte", choix: [], ordre: 10, obligatoire: false, sur_documents: false, masque_le: null }],
  prestations: [
    { id: TARIF, entite_id: "e1", libelle: "Island tour", famille: "excursion", unite: "pp", prix_vente: 1500, actif: true, details: {} },
    { id: PLONGEE, entite_id: "e1", libelle: "Plongée découverte", famille: "activite", unite: "pp", prix_vente: 2500, actif: true, details: {} },
  ],
  nets: [],
  partenaires: [{ id: "p1", entite_id: "e1", nom: "Exemple Boats", actif: true }],
  permissions: ADMIN,
  superAdmin: true,
  aujourdhui: "2026-12-14",
  ...plus,
});
const base = { titre: "", raison: "" };
const champ = (plus) => ({ libelle: "", type: "", choix: [], obligatoire: "", imprime: "", retirer: false, ...plus });
const genre = (plus) => ({ ...base, genre: "Plongée", nouveau_nom: "", comporte: "", unite: "", champs: [], tarifs: [], ...plus });
const geste = (plus) => ({ geste: "masquer", ligne: "", libelle: "", texte: "", langue: "", section: "", environ: "", ...plus });
const voucher = (plus) => ({ ...base, modele: "transfert", portee: "entreprise", pour: "", gestes: [geste({ ligne: "Departure Time" })], ...plus });
const auto = (plus) => ({ ...base, action: "creer", regle: "", quand: "avant", jours: "1", info: "", sorte: "f:excursion", type_partenaire: "", partenaire: "", reglement: "", alors: "message", texte: "", pour: "client", modele: "", langue: "", ...plus });
const saison = (plus) => ({ ...base, tarif: "P-11111111", action: "ajouter", periode: "", nom: "Haute saison", du: "12-15", au: "01-15", chaque_annee: "", prix: "1800", enfant: "", net: "", net_enfant: "", ...plus });

async function modules() {
  const R = await importer("src/gestion/js/agent-outil-regler.mjs");
  const C = await importer("src/gestion/js/agent-outil-calc.mjs");
  return { R, C };
}
// Appliquer la carte, puis l'annuler : le monde revient à l'identique (un champ créé reste masqué).
function allerRetour(C, m, carte) {
  const fait = C.appliquer(m, carte.donnees.changements);
  assert.equal(fait.erreur, undefined, fait.erreur);
  assert.equal(C.etatCarte(fait.monde, carte.donnees.changements), "appliquee");
  // Appliquer deux fois ne refait rien.
  assert.equal(C.appliquer(fait.monde, carte.donnees.changements).faits.length, 0);
  const defait = C.appliquer(fait.monde, C.inverse(carte.donnees.changements));
  assert.equal(defait.erreur, undefined, defait.erreur);
  assert.equal(C.etatCarte(defait.monde, carte.donnees.changements), "annulee");
  // Le moteur rend les quatre ensembles qu'il écrit ; le reste du monde (droits, jour) ne bouge pas.
  return { fait: { ...m, ...fait.monde }, defait: { ...m, ...defait.monde } };
}

test("les outils suivent les droits et l'entreprise", async () => {
  const { R } = await modules();
  assert.equal(R.outilsRegler(monde()).length, 7);
  assert.equal(R.outilsRegler(monde({ permissions: ["partenaires.lire", "dossiers.ecrire"] })).length, 0);
  const ztp = monde({ reglages: { fonctionnement: "sur_mesure" } });
  assert.deepEqual(R.outilsRegler(ztp).map((o) => o.name), ["lire_outil", "proposer_champ", "proposer_automatisme"]);
  assert.equal(R.proposerOutil("proposer_voucher", voucher(), ztp).erreur, "pas_dans_cette_entreprise");
  assert.equal(R.proposerOutil("proposer_type_partenaire", { ...base, action: "ajouter", type: "", nom: "Spa", route: "" }, ztp).erreur, "pas_dans_cette_entreprise");
  const sans = monde({ permissions: ["partenaires.lire"] });
  for (const nom of R.NOMS_REGLER.filter((n) => n.startsWith("proposer_"))) assert.equal(R.proposerOutil(nom, {}, sans).erreur, "reserve_admin", nom);
  // Sans le droit des prix, aucune période de prix.
  assert.equal(R.proposerOutil("proposer_saison", saison(), monde({ permissions: ADMIN.filter((p) => p !== "partenaires.prix") }), { tapes: new Set([1800]) }).erreur, "reserve_prix");
});

test("les modules lus par les réglages sont ceux de modules.mjs", async () => {
  const { R } = await modules();
  const M = await importer("src/gestion/js/modules.mjs");
  for (const fonctionnement of [undefined, "sur_mesure", "excursions", "taxi"])
    for (const choix of [undefined, true, false, null])
      for (const nom of ["partenaires", "reservations"]) {
        const reglages = { fonctionnement, modules: { [nom]: choix } };
        assert.equal(R.moduleIci(nom, reglages), M.moduleAllume(nom, { reglages }), `${nom} ${fonctionnement} ${choix}`);
      }
});

test("chaque outil a un schéma strict : tous les champs requis, aucun en trop", async () => {
  const { R } = await modules();
  const verifier = (s, ou) => {
    if (s.type === "object") {
      assert.equal(s.additionalProperties, false, ou);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), ou);
      for (const [k, v] of Object.entries(s.properties)) verifier(v, `${ou}.${k}`);
    }
    if (s.type === "array") verifier(s.items, `${ou}[]`);
  };
  for (const o of R.TOUS_LES_OUTILS) verifier(o.input_schema, o.name);
});

test("aucune carte ne touche aux droits, au paiement, à la banque : liste blanche des cibles", async () => {
  const { C } = await modules();
  for (const cible of [{ t: "reglage", champ: "paiement.texte" }, { t: "reglage", champ: "emetteur.nom" }, { t: "role", id: "x" }, { t: "champ", objet: "profil", cle: "x" }, { t: "tarif", id: TARIF, champ: "partenaire_id" }])
    assert.equal(C.appliquer(monde(), [{ cible, avant: "", apres: "x" }]).erreur, "interdit", JSON.stringify(cible));
});

test("type de partenaire : ajouter, refuser un doublon, annuler rend la liste de départ", async () => {
  const { R, C } = await modules();
  const m = monde();
  const c = R.proposerOutil("proposer_type_partenaire", { ...base, action: "ajouter", type: "", nom: "Spa", route: "" }, m);
  assert.equal(c.genre, "reglage");
  assert.equal(c.donnees.sujet, "outil");
  const { fait, defait } = allerRetour(C, m, c);
  assert.deepEqual(fait.reglages.partenaires.types.map((t) => t.nom || t.cle), ["mer", "activite", "location", "transport", "Spa", "autre"]);
  assert.equal(defait.reglages.partenaires, undefined);
  assert.equal(R.proposerOutil("proposer_type_partenaire", { ...base, action: "ajouter", type: "", nom: "spa", route: "" }, fait).erreur, "existe_deja");
  assert.equal(R.proposerOutil("proposer_type_partenaire", { ...base, action: "ajouter", type: "", nom: "", route: "" }, m).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_type_partenaire", { ...base, action: "modifier", type: "inconnu", nom: "Spa", route: "" }, m).erreur, "a_preciser");
});

test("« demande la taille des palmes pour la plongée et imprime-la » : genre, champ imprimé, tarif rangé, puis tout revient", async () => {
  const { R, C } = await modules();
  const m = monde();
  const c = R.proposerOutil("proposer_genre_service", genre({ champs: [champ({ libelle: "Taille des palmes", imprime: "oui" })] }), m);
  assert.equal(c.genre, "reglage");
  assert.deepEqual(c.donnees.changements.map((x) => x.cible.t), ["champ", "genre", "tarif_genre"]);
  assert.equal(c.donnees.changements[0].apres.sur_documents, true);
  assert.ok(c.avertissements.includes("toute_organisation"));
  const { fait, defait } = allerRetour(C, m, c);
  const cle = fait.reglages.genres_service[0].cle;
  assert.deepEqual(fait.reglages.genres_service[0].champs, ["taille_des_palmes"]);
  assert.equal(fait.prestations.find((p) => p.id === PLONGEE).details.genre, cle);
  assert.equal(fait.prestations.find((p) => p.id === TARIF).details.genre, undefined);
  // Annulé : le champ créé est masqué (ses valeurs resteraient), le genre et le rangement disparaissent.
  assert.equal(defait.reglages.genres_service, undefined);
  assert.equal(defait.prestations.find((p) => p.id === PLONGEE).details.genre, undefined);
  assert.ok(defait.champs.find((d) => d.cle === "taille_des_palmes").masque_le);
  // Redemandé ensuite : le champ masqué revient, pas un jumeau.
  const encore = R.proposerOutil("proposer_genre_service", genre({ champs: [champ({ libelle: "taille des palmes", imprime: "oui" })] }), defait);
  assert.equal(encore.donnees.changements[0].cible.cle, "taille_des_palmes");
  assert.equal(encore.donnees.changements[0].apres.masque, false);
  // Un champ neuf demande l'administratrice de l'organisation.
  assert.equal(R.proposerOutil("proposer_genre_service", genre({ champs: [champ({ libelle: "Pointure" })] }), monde({ superAdmin: false })).erreur, "reserve_super_admin");
  assert.equal(R.proposerOutil("proposer_genre_service", genre({ champs: [champ({ libelle: "Niveau", type: "liste" })] }), m).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_genre_service", genre({ tarifs: ["P-00000000"] }), m).erreur, "tarif_introuvable");
});

test("champs des fiches : ajouter, masquer, remettre ; le type ne change pas", async () => {
  const { R, C } = await modules();
  const m = monde();
  const e = (plus) => ({ ...base, fiche: "client", champ: "", libelle: "", type: "", choix: [], obligatoire: "", imprime: "", visibilite: "", ...plus });
  const masquer = R.proposerOutil("proposer_champ", e({ champ: "Régime", visibilite: "masquer" }), m);
  const { fait, defait } = allerRetour(C, m, masquer);
  assert.ok(fait.champs[0].masque_le);
  assert.equal(defait.champs[0].masque_le, null);
  assert.equal(R.proposerOutil("proposer_champ", e({ champ: "regime", type: "nombre" }), m).erreur, "type_fige");
  const fiche = R.proposerOutil("proposer_champ", e({ fiche: "tarif", libelle: "Point de départ" }), m);
  assert.equal(allerRetour(C, m, fiche).fait.reglages.champs_fiches[0].cle, "point_de_depart");
  assert.equal(R.proposerOutil("proposer_champ", e({ libelle: "Langue" }), monde({ superAdmin: false })).erreur, "reserve_super_admin");
  assert.equal(R.proposerOutil("proposer_champ", e({ champ: "Couleur", visibilite: "masquer" }), m).erreur, "a_preciser");
});

test("voucher : masquer « Departure Time » des transferts, intitulé, texte à vous, lignes essentielles, variables inconnues", async () => {
  const { R, C } = await modules();
  const m = monde();
  const c = R.proposerOutil("proposer_voucher", voucher(), m);
  assert.deepEqual(c.donnees.changements[0].cible, { t: "ligne", modele: "transfert", portee: { type: "entreprise" }, ligne: "heure_depart" });
  assert.deepEqual(c.avertissements, ["essentielle:heure_depart"]);
  const { fait, defait } = allerRetour(C, m, c);
  assert.equal(fait.reglages.voucher.atelier.entreprise.transfert.masques.heure_depart, true);
  assert.equal(defait.reglages.voucher.atelier, undefined);
  assert.equal(R.proposerOutil("proposer_voucher", voucher({ gestes: [geste({ ligne: "Couleur du bateau" })] }), m).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_voucher", voucher({ gestes: [geste({ geste: "afficher", ligne: "heure_depart" })] }), m).erreur, "rien_ne_change");
  const texte = R.proposerOutil("proposer_voucher", voucher({ modele: "bateau", gestes: [geste({ geste: "ajouter_texte", texte: "Please bring a towel, {prenom}." })] }), m);
  assert.equal(allerRetour(C, m, texte).fait.reglages.voucher.atelier.entreprise.bateau.ajouts[0].texte.en, "Please bring a towel, {prenom}.");
  assert.equal(R.proposerOutil("proposer_voucher", voucher({ gestes: [geste({ geste: "ajouter_texte", texte: "Bonjour {passeport}" })] }), m).erreur, "variable_inconnue");
  assert.equal(R.proposerOutil("proposer_voucher", voucher({ gestes: [geste({ geste: "ajouter_texte", texte: "Pay to CH93 0076 2011 6238 5295 7" })] }), m).erreur, "coordonnees");
  assert.equal(R.proposerOutil("proposer_voucher", voucher({ portee: "partenaire", pour: "Inconnu" }), m).erreur, "a_preciser");
});

test("automatisme : la veille des excursions, message de rappel, rien en double, pause et reprise", async () => {
  const { R, C } = await modules();
  const m = monde();
  const c = R.proposerOutil("proposer_automatisme", auto(), m);
  assert.equal(c.genre, "reglage", JSON.stringify(c));
  const regle = c.donnees.changements[0].apres;
  assert.equal(regle.alors.modele, "m-rappel");
  assert.equal(regle.si.genre, "f:excursion");
  assert.equal(regle.depuis, "2026-12-14");
  const { fait, defait } = allerRetour(C, m, c);
  assert.equal(defait.reglages.automatismes, undefined);
  assert.equal(R.proposerOutil("proposer_automatisme", auto(), fait).erreur, "existe_deja");
  const pause = R.proposerOutil("proposer_automatisme", auto({ action: "pause", regle: regle.id }), fait);
  assert.equal(allerRetour(C, fait, pause).fait.reglages.automatismes[0].actif, false);
  assert.equal(R.proposerOutil("proposer_automatisme", auto({ sorte: "les sorties en sous-marin" }), m).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_automatisme", auto({ alors: "tache", texte: "" }), m).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_automatisme", auto({ alors: "tache", texte: "Appeler {bateau}" }), m).erreur, "variable_inconnue");
  assert.equal(R.proposerOutil("proposer_automatisme", auto({ modele: "inconnu" }), m).erreur, "a_preciser");
});

test("période de prix : montants tapés seulement, nets sur leur droit, annulation", async () => {
  const { R, C } = await modules();
  const m = monde();
  assert.equal(R.proposerOutil("proposer_saison", saison(), m).erreur, "prix_non_tape");
  const c = R.proposerOutil("proposer_saison", saison({ net: "1200" }), m, { tapes: new Set(), paroles: ["haute saison à 1800, net 1 200"] });
  assert.equal(c.genre, "reglage", JSON.stringify(c));
  assert.deepEqual(c.donnees.changements.map((x) => x.cible.t), ["saison", "saison_net"]);
  const { fait, defait } = allerRetour(C, m, c);
  assert.equal(fait.prestations[0].details.saisons[0].prix, 1800);
  assert.equal(fait.nets[0].details.saisons[0].net, 1200);
  assert.equal(defait.prestations[0].details.saisons, undefined);
  assert.equal(R.proposerOutil("proposer_saison", saison({ du: "31-02" }), m, { tapes: new Set([1800]) }).erreur, "date_invalide");
  assert.equal(R.proposerOutil("proposer_saison", saison({ du: "" }), m, { tapes: new Set([1800]) }).erreur, "a_preciser");
  assert.equal(R.proposerOutil("proposer_saison", saison({ net: "1200" }), monde({ permissions: ADMIN.filter((p) => p !== "partenaires.nets") }), { tapes: new Set([1800, 1200]) }).erreur, "reserve_nets");
  // Le journal ne garde jamais un net.
  assert.deepEqual(C.pourJournal(c.donnees.changements).map((x) => x.cible.t), ["saison"]);
});

test("quelqu'un a modifié depuis la proposition : rien n'est écrasé", async () => {
  const { R, C } = await modules();
  const m = monde();
  const c = R.proposerOutil("proposer_voucher", voucher(), m);
  const autre = structuredClone(m);
  autre.reglages.voucher.atelier = { entreprise: { transfert: { masques: { heure_depart: false } } } };
  assert.equal(C.appliquer(autre, c.donnees.changements).erreur, "change");
  assert.equal(C.etatCarte(autre, c.donnees.changements), "changee");
});

test("les cartes d'avant (voix, texte type, réglage, catalogue) s'annulent aussi", async () => {
  const { C } = await modules();
  const m = monde();
  for (const d of [
    { sujet: "voix", champ: "fr", avant: "", valeur: "Tutoiement." },
    { sujet: "message", champ: "corps", cle: "m-rappel", avant: m.reglages.messages[0].corps, valeur: "See you tomorrow!" },
    { sujet: "message", champ: "nouveau", libelle: "Merci", langue: "en", avant: "", valeur: "Thank you." },
    { sujet: "reglage", champ: "conditions.acompte_pct", avant: "", valeur: "30" },
    { sujet: "reglage", champ: "modules.messages", avant: "auto", valeur: "non" },
    { sujet: "catalogue", champ: "prix_vente", cible_id: TARIF, avant: "1500", valeur: "1600" },
  ]) {
    const changements = C.changementsAnciens(d, { nouvelId: "perso-essai" });
    const { defait } = allerRetour(C, m, { donnees: { changements } });
    assert.equal(defait.reglages.conditions?.acompte_pct, undefined);
    assert.equal(defait.prestations[0].prix_vente, 1500);
  }
});

test("l'historique des réglages ne montre pas le journal de l'Assistant à côté du réglage", async () => {
  const G = await importer("src/gestion/js/reglages-calc.mjs");
  const C = await importer("src/gestion/js/agent-outil-calc.mjs");
  const avant = { automatismes: [] };
  const apres = C.noterJournal({ automatismes: [{ id: "a_1" }] }, { carte: "x" });
  assert.deepEqual(G.groupesModifies(avant, apres), ["automatismes"]);
  assert.deepEqual(G.groupesModifies(avant, C.noterJournal(avant, { carte: "x" })), ["assistant_reglages"]);
  // Vingt cartes au plus, la dernière d'abord.
  let r = {};
  for (let i = 0; i < 30; i++) r = C.noterJournal(r, { carte: `c${i}` });
  assert.equal(C.journalDe(r).length, 20);
  assert.equal(C.entreeJournal(r, "c29").carte, "c29");
});

test("la démonstration reconnaît les quatre phrases, pose une question courte quand c'est ambigu, ignore le reste", async () => {
  const D = await importer("src/gestion/js/agent-outil-demo.mjs");
  const m = monde();
  const dire = (t) => D.repondreOutilDemo(t, m);
  for (const [phrase, outil] of [
    ["Demande la taille des palmes pour la plongée et imprime-la", "proposer_genre_service"],
    ["ajoute un type de partenaire Spa", "proposer_type_partenaire"],
    ["Retire la ligne Departure Time des vouchers de transfert", "proposer_voucher"],
    ["La veille de chaque sortie en bateau, prépare le message de rappel", "proposer_automatisme"],
    ["Ajoute un champ Allergies sur la fiche client", "proposer_champ"],
    ["Ajoute une période haute saison du 15.12 au 15.01 à 1800 sur Island tour", "proposer_saison"],
  ]) {
    const r = dire(phrase);
    assert.equal(r.outil, outil, phrase);
    assert.ok(r.carte, `${phrase} : ${r.phrase}`);
  }
  assert.match(dire("retire la ligne Departure Time des vouchers").phrase, /Quel document/);
  assert.equal(dire("Bonjour, nous voulons un taxi demain à 10:00"), null);
  assert.equal(dire("demande à Nani de rappeler le client"), null);
  assert.equal(dire("Demande un taxi pour demain à 10:00"), null);
});

test("la fonction « agent » : la copie fabriquée est à jour, les outils ne passent que par le contexte", async () => {
  const { regrouper, SORTIE } = await importer("scripts/regrouper-regler.mjs");
  assert.equal(fs.readFileSync(path.join(RACINE, SORTIE), "utf8"), await regrouper(RACINE), "node scripts/regrouper-regler.mjs");
  const outils = await importer("supabase/functions/agent/outils.js");
  const { creerRegler } = await importer("supabase/functions/agent/regler-source.js");
  // Une base simulée : chaque lecture rend les lignes du monde fictif.
  const m = monde();
  const tables = { champs_definitions: m.champs, prestations: m.prestations.map(({ details, ...p }) => p), prestations_nets: [], partenaires: m.partenaires };
  const ecrits = [];
  const sb = {
    from(t) {
      const q = { select: () => q, eq: () => q, order: () => q, range: async () => ({ data: structuredClone(tables[t] || []), error: null }) };
      for (const k of ["insert", "update", "upsert", "delete"]) q[k] = () => (ecrits.push([t, k]), q);
      return q;
    },
    rpc: async (nom) => ({ data: nom === "est_super_admin", error: null }),
  };
  const regler = creerRegler(sb, { entiteId: "e1", organisationId: "o1", reglages: m.reglages, permissions: ADMIN, aujourdhui: m.aujourdhui });
  const ctx = { entiteId: "e1", permissions: ADMIN, reglages: m.reglages, charger: async () => [], regler };
  assert.ok(outils.outilsDuContexte(ctx).some((o) => o.name === "proposer_voucher"));
  assert.ok(!outils.outilsDuContexte({ ...ctx, regler: undefined }).some((o) => o.name === "proposer_voucher"));
  const memo = { prix: new Set(), heures: new Set(), tapes: new Set(), internes: new Set() };
  const r = await outils.executer("proposer_voucher", voucher(), ctx, memo);
  assert.equal(r.carte?.genre, "reglage", JSON.stringify(r.contenu));
  assert.equal(r.contenu.carte_affichee, true);
  const lu = await outils.executer("lire_outil", { sujet: "voucher", cle: "transfert" }, ctx, memo);
  assert.ok(lu.contenu.sections.some((s) => s.lignes.some((l) => l.en === "Departure Time")));
  // Une entrée mal formée ou un outil non posé sont refusés.
  assert.equal((await outils.executer("proposer_voucher", { ...voucher(), modele: "facture" }, ctx, memo)).contenu.erreur, "entree_invalide");
  assert.equal((await outils.executer("proposer_voucher", voucher(), { ...ctx, regler: undefined }, memo)).contenu.erreur, "outil_inconnu");
  assert.equal(creerRegler(sb, { entiteId: "e1", reglages: m.reglages, permissions: ["partenaires.lire"], aujourdhui: m.aujourdhui }), null);
  assert.deepEqual(ecrits, [], "la fonction n'écrit jamais");
});
