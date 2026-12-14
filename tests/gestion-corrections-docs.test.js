// Corrections de relecture des lots « documents » et « automatismes » (14.12.2026) : un test par défaut. Données fictives seulement.
import test, { mock } from "node:test";
import assert from "node:assert/strict";

mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T08:00:00Z") });
const { CAS, SECRET, ZTP, TAXI } = await import("./aides-voucher-instantane.mjs");
const A = await import("../src/gestion/js/atelier-calc.mjs");
const V = await import("../src/gestion/js/views/voucher.mjs");
const { etat } = await import("../src/gestion/js/etat.mjs");
const O = await import("../src/gestion/js/operations-calc.mjs");
const VA = await import("../src/gestion/js/variables-agence-calc.mjs");
const D = await import("../src/gestion/js/defauts.mjs");
const R = await import("../src/gestion/js/automatismes-calc.mjs");
const C = await import("../src/gestion/js/automatismes-cibles.mjs");
const P = await import("../src/gestion/js/point-soir-calc.mjs");
const H = await import("../src/gestion/js/rappel-h1-calc.mjs");
const T = await import("../src/gestion/js/taxi-calc.mjs");
const { MESSAGES_METEO_EN, MESSAGE_RELANCE_SOLDE } = await import("../src/gestion/js/messages-calc.mjs");

const texte = (n) => n.textContent;
const [, , BATEAU, , JOIN] = CAS.find(([n]) => n === "secret-bateau-join-around-parc");
const avec = (regl, modele, couche, portee = { type: "entreprise" }) => A.avecCouche(regl, modele, portee, couche);
const RESA = { ...BATEAU, id: "R1", entite_id: "E", dossier_id: "D1", prestation_id: "P1" };
const installer = (resa, regl, prestation = JOIN) => {
  etat.db = { reservations: [resa], dossiers: [{ id: "D1", ref: "INV-2026-099", client_id: "C1", entite_id: "E" }], clients: [{ id: "C1", prenom: "Test", nom: "Client", entite_id: "E" }], prestations: [], trajets: [], documents: [], paiements: [], partenaires: [], reglages: regl };
  return { reservation: resa, prestation, type: "bateau", index: 1 };
};
const envoyer = (resa, regl) => {
  const trace = V.figerVoucher(installer(resa, regl), "2026-12-02");
  return { ...resa, details: { ...resa.details, envois: { client: "2026-12-02" }, voucher_fige: trace } };
};

// ---- 2 et 5 : variables que l'usage ou la règle remplit ----------------------------------------------------------------------------------
test("une règle n'offre aucun message qu'elle ne sait pas remplir", () => {
  for (const fonctionnement of ["excursions", "taxi", "sur_mesure"]) {
    const regl = D.completerReglages({ fonctionnement }, {});
    const liste = C.modelesRemplissables(C.modelesPour("client", { stockes: [], defauts: D.messagesDefautPour(regl) }));
    const vars = { ...O.variablesMessage({ reservation: { libelle: "Tour", date_service: "2026-12-10" }, client: { prenom: "Jane" }, entreprise: { nom: "X", email: "", adresse: "", whatsapp: "" }, langue: "en" }), reste: "", bonjour: "Hello", services: "Tour" };
    for (const m of liste) assert.doesNotMatch(O.remplirGabarit(m.corps, vars), /\{\w+\}/, `${fonctionnement} ${m.id}`);
    assert.ok(!liste.some((m) => ["voucher", "envoi_facture", "envoi_devis", "reponse"].includes(m.cle)), fonctionnement);
  }
});

test("chaque usage n'admet que ce qu'il remplit ; les modèles de départ passent tous", () => {
  const inconnues = (t, u) => VA.variablesNonRemplies(t, u, []);
  assert.deepEqual(inconnues("{telephone} {adresse} {date} {numero}", "envoi_facture"), ["telephone", "adresse", "date"]);
  assert.deepEqual(inconnues("{pickup} {numero}", "confirmation"), ["pickup", "numero"]);
  assert.deepEqual(inconnues("{total}", "rappel"), ["total"]);
  assert.deepEqual(inconnues("{champ_x}", "confirmation"), ["champ_x"]);
  assert.deepEqual(VA.variablesNonRemplies("{champ_x}", "confirmation", null), [], "champs non lus : pas jugés");
  const tous = [...["excursions", "taxi", "sur_mesure"].flatMap((f) => D.messagesDefautPour(D.completerReglages({ fonctionnement: f }, {}))), ...MESSAGES_METEO_EN, MESSAGE_RELANCE_SOLDE].filter((m) => (m.pour || "client") === "client" || /^commission/.test(m.cle));
  for (const m of tous) assert.deepEqual(inconnues(m.corps, m.cle), [], `${m.id} (${m.cle})`);
});

test("commissions : {entreprise} est remplie", () => {
  assert.equal(T.varsCommissions([{ contact: "C", entreprise: "Agence", date: "1" }]).entreprise, "Agence");
});

// ---- 3 : lignes essentielles -------------------------------------------------------------------------------------------------------------
test("masquer le statut du paiement, le prix, l'heure ou le lieu est nommé", () => {
  const mots = A.essentiellesMasquees({ masques: { statut_paiement: true, prix_total: true, parc: true, total_jour: true, heure_pickup: true, lieu_pickup: true, merci: true } }, "bateau");
  assert.equal(mots.length, 6);
  assert.match(mots.join(" "), /acompte versé et le reste à payer/);
  assert.deepEqual(A.essentiellesMasquees({ masques: { merci: true } }, "bateau"), []);
  assert.equal(A.essentiellesMasquees({ masques: { verse: true, reste: true, heure: true } }, "confirmation", { taxi: true }).length, 3);
});

// ---- 4 (libellé d'un ajout) --------------------------------------------------------------------------------------------------------------
test("une variable dans l'intitulé d'une ligne ajoutée est remplie, pas imprimée telle quelle", () => {
  const regl = avec(SECRET, "bateau", { ajouts: [{ id: "x_aaaa", section: "reservation", type: "ligne", libelle: { en: "For {prenom}" }, texte: { en: "A hat" } }] });
  const html = texte(V.renderVoucher({ reservation: BATEAU, prestation: JOIN, type: "bateau", index: 1 }, { reglages: regl, dossier: { ref: "R" }, client: { prenom: "Test" }, resume: { total: 3600, recu: 3600 } }));
  assert.match(html, /For Test: A hat/);
});

// ---- 6 : la disposition figée ne survit pas à un changement de modèle, de genre ou de règlement ------------------------------------------
test("voucher envoyé : changer de modèle ou de genre prend la disposition d'aujourd'hui", () => {
  const genres = [{ cle: "g_abcd", nom: "Cours", base: "excursion" }];
  let regl = avec({ ...SECRET, genres_service: genres }, "bateau", { masques: { horaires: true } });
  regl = avec(regl, "activite", { libelles: { activite: { en: "My activity" } } });
  regl = avec(regl, "bateau", { libelles: { nom_tour: { en: "Course name" } } }, { type: "genre", id: "g_abcd" });
  try {
    const parti = envoyer(RESA, regl);
    let x = installer(parti, regl);
    assert.doesNotMatch(texte(V.renderVoucher(x)), /Course name/);
    // Autre modèle.
    x = installer({ ...parti, details: { ...parti.details, modele_voucher: "activite" } }, regl);
    assert.match(texte(V.renderVoucher({ ...x, type: "activite" })), /My activity/);
    // Autre genre.
    x = installer({ ...parti, details: { ...parti.details, genre: "g_abcd" } }, regl);
    assert.match(texte(V.renderVoucher(x)), /Course name/);
  } finally {
    etat.db = null;
  }
});

test("voucher envoyé : passer au règlement au chauffeur change de disposition", () => {
  let regl = avec(SECRET, "transfert", { masques: { duree: true } });
  regl = avec(regl, "confirmation", { libelles: { nom: { en: "GUEST OF HONOUR" } } });
  const transfert = { ...RESA, libelle: "Airport transfer", prestation_id: null, partenaire_id: null, paye_sur_place: false, details: { drop_off: "Airport" } };
  try {
    const trace = V.figerVoucher({ ...installer(transfert, regl, null), type: "transfert" }, "2026-12-02");
    assert.equal(trace.valeurs.modele, "transfert");
    const change = { ...transfert, paye_sur_place: true, details: { ...transfert.details, envois: { client: "2026-12-02" }, voucher_fige: trace } };
    const x = { ...installer(change, regl, null), type: "transfert" };
    assert.match(texte(V.renderVoucher(x)), /GUEST OF HONOUR/);
  } finally {
    etat.db = null;
  }
});

// ---- 10 : seuls les champs imprimés comptent ---------------------------------------------------------------------------------------------
test("un champ cité dans un ajout masqué ou dans l'autre langue ne fait pas renvoyer le voucher", () => {
  const d = { masques: { x_abcd: true }, ajouts: [{ id: "x_abcd", texte: { en: "{champ_note}" } }, { id: "x_efgh", texte: { en: "Hello", fr: "{champ_fr}" } }] };
  assert.deepEqual(A.variablesDeDisposition(d, "en"), []);
  assert.deepEqual(A.variablesDeDisposition(d, "fr"), ["champ_fr"]);
  const regl = avec(SECRET, "bateau", { masques: { x_ffff: true }, ajouts: [{ id: "x_ffff", section: "reservation", type: "ligne", libelle: { en: "A" }, texte: { en: "{champ_allergies}" } }] });
  try {
    const parti = envoyer({ ...RESA, champs: { allergies: "Peanuts" } }, regl);
    installer({ ...parti, champs: { allergies: "Shellfish" } }, regl);
    assert.equal(V.vouchersDuDossier("D1")[0].envoi.modifie, false);
  } finally {
    etat.db = null;
  }
});

// ---- 8 : la trace du rappel vaut pour sa date ---------------------------------------------------------------------------------------------
test("service déplacé : le rappel est redemandé", () => {
  const details = P.detailsAvecAnnonce({}, { le: "2026-12-01T10:00:00Z", par: "lien", pour: "2026-12-02" });
  assert.ok(P.annonceDe({ date_service: "2026-12-02", details }));
  assert.equal(P.annonceDe({ date_service: "2026-12-09", details }), null);
  const vieille = { pickup_annonce: { le: "2026-12-01T10:00:00Z", par: "lien" } };
  assert.ok(P.annonceDe({ date_service: "2026-12-02", details: vieille }), "trace d'avant, partie la veille");
  assert.equal(P.annonceDe({ date_service: "2026-12-09", details: vieille }), null);
  const cible = (date) => C.ciblesServices({ reservations: [{ id: "r", dossier_id: "d", date_service: date, statut: "confirme", libelle: "Tour", details }], dossiers: [{ id: "d" }], clients: [], partenaires: [], prestations: [], trajets: [], jourDe: () => "" })[0];
  assert.equal(cible("2026-12-02").rappelParti, true);
  assert.equal(cible("2026-12-09").rappelParti, false);
});

// ---- 9 : un service ajouté après « Fait » ressort, seul ----------------------------------------------------------------------------------
test("un service ajouté au même dossier après « Fait » est rappelé, pas les services déjà couverts", () => {
  const regle = R.normaliserRegle({ id: "a_abcd1234", quand: { type: "avant", jours: 1 }, alors: { type: "message", pour: "client", texte: "Hi {prenom}" } });
  const c = (id, heure) => ({ id, dossierId: "d1", date: "2026-12-03", heure, libelle: id });
  const produire = (cibles, faits) => R.produire({ regles: [regle], cibles, ajd: "2026-12-02", faits });
  const [p] = produire([c("r1", "08:00")]);
  const faits = new Set(p.marques);
  assert.equal(produire([c("r1", "08:00")], faits).length, 0);
  const [apres] = produire([c("r1", "08:00"), c("r2", "16:00")], faits);
  assert.deepEqual(apres.cibles.map((x) => x.id), ["r2"]);
  assert.equal(produire([c("r1", "08:00"), c("r2", "16:00")], new Set([...faits, ...apres.marques])).length, 0);
});

// ---- 11 : le modèle réglé sur le genre -----------------------------------------------------------------------------------------------------
test("le modèle réglé sur un genre est suivi par les automatismes et le rappel avant départ", () => {
  const genres = [{ cle: "g_loca", nom: "Kayak", base: "excursion", unite: "pp", champs: [], requis: [], modele: "location" }];
  const reservation = { id: "r", dossier_id: "d", date_service: "2026-12-03", statut: "confirme", libelle: "Kayak", details: { genre: "g_loca" } };
  const [x] = C.ciblesServices({ reservations: [reservation], dossiers: [{ id: "d" }], clients: [], partenaires: [], prestations: [], trajets: [], genres, jourDe: () => "" });
  assert.equal(x.sansPickup, true);
  const billet = [{ ...genres[0], modele: "billet" }];
  assert.ok(H.aPrevoir(reservation, { genres: billet }).length > H.aPrevoir(reservation, { genres: [] }).length, "un billet porte la consigne de check-in");
});

// ---- 7 : les marques de l'appareil remontées en base --------------------------------------------------------------------------------------
test("à la première ouverture après la migration, ce qui était fait sur l'appareil ne reparaît pas", async () => {
  const garde = new Map([["gestion-automatismes-faits:E", JSON.stringify({ "a_x:r1:2026-12-03": { statut: "fait", dossier_id: "d1", le: "2026-12-01T00:00:00Z" } })]]);
  globalThis.localStorage = { getItem: (k) => garde.get(k) ?? null, setItem: (k, v) => garde.set(k, v), removeItem: (k) => garde.delete(k) };
  const M = await import("../src/gestion/js/automatismes-donnees.mjs");
  const notees = [];
  const avant = { store: etat.store, entiteId: etat.entiteId, brut: etat.brut, moi: etat.moi };
  Object.assign(etat, { entiteId: "E", moi: { user_id: "u", super_admin: true, actif: true }, brut: { entites: [{ id: "E", actif: true }], roles: [], membres: [] }, store: { automatismesFaits: async () => [], noterAutomatisme: async (l) => (notees.push(l.cle), true) } });
  try {
    const faits = await M.lireFaits([{ marques: ["a_x:r1:2026-12-03"] }]);
    assert.ok(faits.has("a_x:r1:2026-12-03"));
    await M.garde.remontee;
    assert.deepEqual(notees, ["a_x:r1:2026-12-03"], "remontée en base");
    assert.equal(garde.get("gestion-automatismes-faits:E"), "{}");
  } finally {
    Object.assign(etat, avant);
  }
});

// La lecture en base ne dépend pas du nombre de réservations.
test("les marques se lisent par pages de l'entreprise, pas par paquets de clés", async () => {
  const source = (await import("node:fs")).readFileSync(new URL("../src/gestion/js/store-supabase.mjs", import.meta.url), "utf8");
  const bloc = source.slice(source.indexOf("async automatismesFaits"), source.indexOf("async noterAutomatisme"));
  assert.doesNotMatch(bloc, /\.in\("cle"/);
  assert.match(bloc, /\.range\(/);
});

// ---- 12 : un usage créé entre l'ouverture et l'enregistrement reste --------------------------------------------------------------------
test("enregistrer un usage ou un message ne fait pas disparaître un usage créé entre-temps", async () => {
  const { formulaireMessage, ouvrirUsages } = await import("../src/gestion/js/views/message-editeur.mjs");
  const U = (cle, libelle) => ({ cle, libelle });
  const ecrits = [];
  const avant = { store: etat.store, entiteId: etat.entiteId, brut: etat.brut, moi: etat.moi, db: etat.db };
  const poser = (usages) => {
    etat.db = { reglages: { ...SECRET, usages_messages: usages, messages: [] }, champs_definitions: [], dossiers: [], clients: [], reservations: [] };
    etat.brut.reglages.E = etat.db.reglages;
  };
  Object.assign(etat, { entiteId: "E", moi: { user_id: "u", super_admin: true, actif: true }, brut: { reglages: {}, reglages_maj: {}, entites: [{ id: "E", actif: true }], roles: [], membres: [] }, store: { enregistrerReglages: async (_id, v) => { ecrits.push(v); throw new Error("fin de l'essai"); }, champsDefinitions: async () => [] } });
  const soumettre = async (form) => {
    form.dispatchEvent({ type: "submit", preventDefault() {}, stopPropagation() {} });
    for (let i = 0; i < 40 && !ecrits.length; i++) await new Promise((ok) => setImmediate(ok));
  };
  try {
    poser([U("u_aaaaaa", "Visa")]);
    ouvrirUsages(() => {});
    const fenetre = document.body.querySelector("form");
    poser([U("u_aaaaaa", "Visa"), U("u_bbbbbb", "Pourboire")]);
    await soumettre(fenetre);
    assert.deepEqual(ecrits[0].usages_messages.map((u) => u.cle), ["u_aaaaaa", "u_bbbbbb"], "fenêtre « Vos usages »");
    ecrits.length = 0;
    // Le formulaire d'un message, avec un nouvel usage créé par lui.
    poser([U("u_aaaaaa", "Visa")]);
    const nouveau = formulaireMessage({ titre: "T", corps: "Hello {prenom}", cle: "", langue: "en" }, () => {});
    nouveau.querySelector("#m-cle").value = "__nouveau";
    nouveau.querySelector("#m-usage-nom").value = "Arrivée";
    nouveau.querySelector("#m-titre").value = "T";
    nouveau.querySelector("#m-corps").value = "Hello {prenom}";
    poser([U("u_aaaaaa", "Visa"), U("u_bbbbbb", "Pourboire")]);
    await soumettre(nouveau);
    assert.deepEqual(ecrits[0].usages_messages.map((u) => u.libelle), ["Visa", "Pourboire", "Arrivée"]);
  } finally {
    Object.assign(etat, avant);
  }
});
