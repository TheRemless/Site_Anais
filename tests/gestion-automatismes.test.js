// « Mes automatismes » : ce que les règles écrites par l'agence demandent un jour donné (src/gestion/js/automatismes-calc.mjs et
// automatismes-cibles.mjs). Dates déplacées, services annulés, « fait » qui ne revient pas, règles en pause, droits sur l'argent.
const test = require("node:test");
const assert = require("node:assert/strict");

const calc = () => import("../src/gestion/js/automatismes-calc.mjs");
const cib = () => import("../src/gestion/js/automatismes-cibles.mjs");
const AJD = "2026-12-14";

const service = (o = {}) => ({ id: "r1", dossierId: "d1", clientId: "c1", date: "2026-12-17", fin: o.date || "2026-12-17", creeLe: "2026-12-01", annule: false, libelle: "Île aux oiseaux", heure: "08:00", lieu: "Pier", hotel: "Hotel Test", telephone: "+4100000000", partenaireId: "p1", typePartenaire: "mer", genre: "", famille: "excursion", surPlace: false, reste: null, ...o });
const tache = (quand, extra = {}) => ({ id: "a_essai001", actif: true, depuis: "2026-12-01", quand: { jours: 0, info: "", ...quand }, si: { genre: "", typePartenaire: "", partenaire: "", reglement: "" }, alors: { type: "tache", texte: "Faire" }, ...extra });
const message = (quand, pour = "client") => ({ ...tache(quand), alors: { type: "message", pour, modele: "m1", texte: "", langue: "" } });
const produit = async (regle, cibles, ajd = AJD, plus = {}) => (await calc()).produire({ regles: [regle], cibles, ajd, ...plus });

test("les règles illisibles sont ignorées, jamais devinées", async () => {
  const c = await calc();
  const liste = c.reglesDe({ automatismes: [null, "x", { id: "a_ok000001", quand: { type: "avant", jours: "3" }, alors: { type: "tache", texte: " Appeler " } }, { id: "a_ok000002", quand: { type: "demain" }, alors: { type: "tache" } }, { id: "mal", quand: { type: "jour" }, alors: { type: "tache" } }, { id: "a_ok000001", quand: { type: "jour" }, alors: { type: "tache" } }] });
  assert.equal(liste.length, 1);
  assert.equal(liste[0].quand.jours, 3);
  assert.equal(liste[0].alors.texte, "Appeler");
  assert.equal(liste[0].actif, true);
  assert.deepEqual(c.reglesDe({}), []);
});

test("N jours avant : paraît dans la fenêtre, disparaît une fois le service passé", async () => {
  const r = tache({ type: "avant", jours: 3 });
  assert.equal((await produit(r, [service()], "2026-12-13")).length, 0);
  assert.equal((await produit(r, [service()], "2026-12-14")).length, 1);
  assert.equal((await produit(r, [service()], "2026-12-17")).length, 1);
  assert.equal((await produit(r, [service()], "2026-12-18")).length, 0);
  // Un message « avant » ne se propose plus le jour du service.
  assert.equal((await produit(message({ type: "avant", jours: 3 }), [service()], "2026-12-16")).length, 1);
  assert.equal((await produit(message({ type: "avant", jours: 3 }), [service()], "2026-12-17")).length, 0);
});

test("une date déplacée recalcule : ce qui était fait pour l'ancienne date revient pour la nouvelle", async () => {
  const r = tache({ type: "avant", jours: 3 });
  const [avant] = await produit(r, [service()]);
  const faits = new Set([avant.cle]);
  assert.equal((await produit(r, [service()], AJD, { faits })).length, 0, "fait : ne revient pas");
  assert.equal((await produit(r, [service({ date: "2026-12-27" })], AJD, { faits })).length, 0, "déplacé plus loin : pas encore");
  const [apres] = await produit(r, [service({ date: "2026-12-27" })], "2026-12-24", { faits });
  assert.ok(apres, "à l'approche de la nouvelle date, la chose revient");
  assert.notEqual(apres.cle, avant.cle);
});

test("un service annulé, ou d'un dossier annulé, ne demande rien ; une règle en pause non plus", async () => {
  const r = tache({ type: "avant", jours: 3 });
  assert.equal((await produit(r, [service({ annule: true })])).length, 0);
  assert.equal((await produit({ ...r, actif: false }, [service()])).length, 0);
});

test("le jour même et après le service ; l'après ne remonte ni avant la règle ni au-delà de deux semaines", async () => {
  assert.equal((await produit(tache({ type: "jour" }), [service({ date: AJD })])).length, 1);
  assert.equal((await produit(tache({ type: "jour" }), [service()])).length, 0);
  const r = tache({ type: "apres", jours: 2 });
  assert.equal((await produit(r, [service({ date: "2026-12-12", fin: "2026-12-12" })])).length, 1);
  assert.equal((await produit(r, [service({ date: "2026-12-13", fin: "2026-12-13" })])).length, 0);
  // Une location rendue plus tard : on compte depuis le retour.
  assert.equal((await produit(r, [service({ date: "2026-12-05", fin: "2026-12-20" })])).length, 0);
  assert.equal((await produit({ ...r, depuis: AJD }, [service({ date: "2026-12-05", fin: "2026-12-05" })])).length, 0, "avant la règle");
  assert.equal((await produit({ ...r, depuis: "2026-11-01" }, [service({ date: "2026-11-20", fin: "2026-11-20" })])).length, 0, "trop ancien");
});

test("à la création : seulement ce qui est créé depuis la règle, et encore à venir", async () => {
  const r = tache({ type: "creation" }, { depuis: AJD });
  assert.equal((await produit(r, [service({ creeLe: AJD })])).length, 1);
  assert.equal((await produit(r, [service({ creeLe: "2026-12-13" })])).length, 0);
  assert.equal((await produit(r, [service({ creeLe: AJD, date: "2026-12-10" })])).length, 0);
  assert.equal((await produit(r, [service({ creeLe: AJD, date: "" })])).length, 1);
});

test("paiement attendu : un reste sur un dossier accepté, une ligne par dossier", async () => {
  const r = tache({ type: "paiement", jours: 7 });
  assert.equal((await produit(r, [service({ reste: null })])).length, 0, "sans reste, ou sans le droit de voir l'argent");
  const deux = await produit(r, [service({ reste: 500 }), service({ id: "r2", date: "2026-12-19", reste: 500 })]);
  assert.equal(deux.length, 1);
  assert.equal(deux[0].date, "2026-12-17");
  assert.equal(deux[0].cibles.length, 2);
  assert.equal((await produit(r, [service({ reste: 500, date: "2026-12-30" })])).length, 0);
});

test("information manquante : disparaît dès qu'elle est remplie, sans pickup à demander pour une location", async () => {
  const r = tache({ type: "manque", jours: 7, info: "heure" });
  assert.equal((await produit(r, [service({ heure: "" })])).length, 1);
  assert.equal((await produit(r, [service()])).length, 0);
  assert.equal((await produit(r, [service({ heure: "", sansPickup: true })])).length, 0);
  assert.equal((await produit(tache({ type: "manque", info: "date" }), [service({ date: "" })])).length, 1);
  assert.equal((await produit(tache({ type: "manque", jours: 3, info: "partenaire" }), [service({ partenaireId: null, date: "2026-12-30" })])).length, 0, "trop tôt");
});

test("conditions : genre, famille, type de partenaire, partenaire, règlement", async () => {
  const c = await calc();
  const x = service({ genre: "g_cuisine0" });
  const si = (o) => ({ genre: "", typePartenaire: "", partenaire: "", reglement: "", ...o });
  assert.ok(c.correspond(si({}), x));
  assert.ok(c.correspond(si({ genre: "g:g_cuisine0", typePartenaire: "mer", partenaire: "p1", reglement: "chez_nous" }), x));
  assert.ok(c.correspond(si({ genre: "f:excursion" }), x));
  for (const non of [{ genre: "g:g_autre000" }, { genre: "f:location" }, { typePartenaire: "transport" }, { partenaire: "p2" }, { reglement: "sur_place" }]) assert.equal(c.correspond(si(non), x), false, JSON.stringify(non));
  assert.equal(c.correspond(si({ typePartenaire: "autre" }), service({ partenaireId: null, typePartenaire: "" })), false);
  assert.equal(c.correspond(si({ partenaire: "p1" }), x, "voyages"), false);
});

test("un message au client se groupe par dossier et par jour ; à un partenaire, une ligne par service", async () => {
  const cibles = [service(), service({ id: "r2", libelle: "Kayak" }), service({ id: "r3", dossierId: "d2" })];
  const client = await produit(message({ type: "avant", jours: 3 }), cibles);
  assert.equal(client.length, 2);
  assert.equal((await produit(message({ type: "avant", jours: 3 }, "partenaire"), cibles)).length, 3);
  const c = await calc();
  assert.equal(c.variablesGroupe({ prestation: "a" }, client[0].cibles).services, "Île aux oiseaux, Kayak");
});

test("le rappel déjà parti par le Point du soir n'est pas redemandé la veille", async () => {
  const x = service({ date: "2026-12-15", rappelParti: true });
  assert.equal((await produit(message({ type: "avant", jours: 1 }), [x])).length, 0);
  assert.equal((await produit(tache({ type: "avant", jours: 1 }), [x])).length, 1);
  assert.equal((await produit(message({ type: "avant", jours: 2 }), [x])).length, 1);
});

test("aperçu : ce qui paraît aujourd'hui, puis dans les sept jours, sans doublon", async () => {
  const c = await calc();
  const a = c.apercu({ regle: tache({ type: "avant", jours: 1 }, { actif: false }), cibles: [service({ date: "2026-12-15" }), service({ id: "r2", date: "2026-12-19" })], ajd: AJD });
  assert.equal(a.aujourdhui.length, 1);
  assert.deepEqual(a.aVenir.map((x) => x.echeance), ["2026-12-18"]);
});

test("une règle écrite aujourd'hui ne dit pas « en retard » ; reprendre ou changer le déclencheur repart d'aujourd'hui", async () => {
  const c = await calc();
  const [x] = await produit(tache({ type: "avant", jours: 30 }, { depuis: AJD }), [service()]);
  assert.equal(x.echeance, AJD);
  const vieille = tache({ type: "apres", jours: 1 });
  assert.equal(c.depuisApres(vieille, vieille, AJD), "2026-12-01");
  assert.equal(c.depuisApres({ ...vieille, actif: false }, vieille, AJD), AJD);
  assert.equal(c.depuisApres(vieille, tache({ type: "jour" }), AJD), AJD);
  assert.equal(c.depuisApres(null, vieille, AJD), AJD);
});

test("ce qui empêche d'enregistrer", async () => {
  const c = await calc();
  assert.equal(c.erreurRegle(tache({ type: "avant", jours: "3" })), null);
  assert.ok(c.erreurRegle(tache({ type: "avant", jours: "0" })));
  assert.ok(c.erreurRegle(tache({ type: "avant", jours: "1,5" })));
  assert.equal(c.erreurRegle(tache({ type: "paiement", jours: "0" })), null);
  assert.ok(c.erreurRegle({ ...tache({ type: "jour" }), alors: { type: "tache", texte: "  " } }));
  assert.ok(c.erreurRegle(message({ type: "jour" }), { modeles: ["autre"] }));
  assert.equal(c.erreurRegle(message({ type: "jour" }), { modeles: ["m1"] }), null);
});

test("la phrase dit la règle, avec ce qui a disparu", async () => {
  const c = await calc();
  const r = { ...tache({ type: "avant", jours: 3 }), si: { genre: "f:excursion", typePartenaire: "", partenaire: "p9", reglement: "sur_place" } };
  assert.equal(c.phraseRegle(r, { partenaire: () => "" }), "3 jours avant le service, pour les excursions, chez (supprimé), payés sur place : ajouter la tâche « Faire ».");
  assert.match(c.phraseRegle(message({ type: "manque", jours: 1, info: "lieu" }), { modele: () => "Rappel" }), /^Quand le lieu de pickup manque, 1 jour avant le service : préparer le message « Rappel » au client\.$/);
});

test("les cibles : réservations sans frais de parc, dossiers écartés marqués, paiement seulement si accepté", async () => {
  const m = await cib();
  const dossiers = [{ id: "d1", client_id: "c1", created_at: "2026-12-01" }, { id: "d2", client_id: "c1", sans_suite_le: "2026-12-02" }];
  const reservations = [
    { id: "r1", dossier_id: "d1", libelle: "Kayak", date_service: "2026-12-17", statut: "confirme", created_at: "2026-12-13T20:00:00Z", partenaire_id: "p1", details: {} },
    { id: "r2", dossier_id: "d1", libelle: "National park fees", date_service: "2026-12-17", statut: "confirme", details: {} },
    { id: "r3", dossier_id: "d2", libelle: "Kayak", date_service: "2026-12-17", statut: "confirme", details: {} },
    { id: "r4", dossier_id: "absent", libelle: "Kayak", statut: "confirme", details: {} },
  ];
  const l = m.ciblesServices({ reservations, dossiers, clients: [{ id: "c1", telephone: "+41", adresse: "Hotel Test" }], partenaires: [{ id: "p1", groupe: "mer" }], prestations: [], trajets: [], resumeDe: (id) => ({ statut: id === "d1" ? "devis_envoye" : "accepte", reste: 100, devise: "THB" }), jourDe: () => "2026-12-14" });
  assert.deepEqual(l.map((x) => [x.id, x.annule]), [["r1", false], ["r3", true]]);
  assert.equal(l[0].creeLe, "2026-12-14");
  assert.equal(l[0].typePartenaire, "mer");
  assert.equal(l[0].reste, null, "un devis sans réponse n'attend aucun paiement");
  assert.equal(l[1].reste, 100);
});

test("les voyages de l'agence : un devis sans réponse n'a pas de préparatifs", async () => {
  const m = await cib();
  const [pris, devis] = m.ciblesVoyages({ dossiers: [{ id: "d1", date_depart: "2026-12-17", accepte_le: "2026-11-01" }, { id: "d2", date_depart: "2026-12-17" }], clients: [], jourDe: () => "" });
  const r = tache({ type: "avant", jours: 7 });
  assert.equal((await produit(r, [pris, devis], AJD, { mode: "voyages" })).length, 1);
  assert.equal((await produit(tache({ type: "manque", jours: 7, info: "retour" }), [pris], AJD, { mode: "voyages" })).length, 1);
});

test("les modèles : ceux de l'entreprise d'abord, ceux de départ pour les usages qui manquent, un désactivé ne revient pas", async () => {
  const m = await cib();
  const stockes = [{ id: "x1", pour: "client", cle: "rappel", langue: "en", corps: "A", actif: false }, { id: "x2", pour: "client", cle: "avis", langue: "en", corps: "B" }];
  const defauts = [{ id: "rappel-en", pour: "client", cle: "rappel", langue: "en", corps: "C" }, { id: "confirmation-en", pour: "client", cle: "confirmation", langue: "en", corps: "D" }, { id: "demande-en", pour: "partenaire", cle: "demande", langue: "en", corps: "E" }];
  assert.deepEqual(m.modelesPour("client", { stockes, defauts }).map((x) => x.id), ["x2", "defaut:confirmation-en"]);
  assert.deepEqual(m.modelesPour("chauffeur", { stockes, defauts }).map((x) => x.id), ["defaut:demande-en"]);
  // Le modèle de départ enregistré depuis chez elle se retrouve par son usage.
  assert.equal(m.trouverModele("defaut:confirmation-en", "client", { stockes: [...stockes, { id: "x3", pour: "client", cle: "confirmation", langue: "en", corps: "F" }], defauts }).id, "x3");
  assert.equal(m.trouverModele("x9", "client", { stockes, defauts }), null);
});
