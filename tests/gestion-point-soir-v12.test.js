// tests/gestion-point-soir-v12.test.js : Point du soir V12 (02.12.2026). Une ligne par client, tout coché sauf ce qui a un doute, clé d'envoi
// unique, adultes divergents, heure proposée, fin de journée dont chaque chiffre égale la somme de sa liste. Noms et numéros inventés.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const calc = () => import("../src/gestion/js/point-soir-calc.mjs");
const lire = (f) => fs.readFileSync(`src/gestion/js/${f}`, "utf8");
const DEMAIN = "2026-12-03";
const resa = (x = {}) => ({ id: "r1", dossier_id: "d1", date_service: DEMAIN, heure_pickup: "08:00", lieu_pickup: "Hotel Sunset", libelle: "4 Islands", statut: "confirme", personnes: { adultes: 2 }, details: {}, ...x });
const entree = (x = {}) => ({ reservation: resa(), dossier_id: "d1", client_id: "c1", nom: "Anna Keller", telephone: "+44 7700 900101", rappel: { texte: "Hello Anna" }, annonce: null, voucher: { reservation: resa(), envoi: null, type: "excursion" }, conversation: null, fenetreOuverte: false, ecrit: false, controles: [], adultes: null, ...x });

test("une ligne par client : deux services du même dossier tiennent dans une seule ligne, triés en vraies heures", async () => {
  const { lignesClients } = await calc();
  const lignes = lignesClients([entree({ reservation: resa({ id: "r2", heure_pickup: "16:00" }) }), entree({ reservation: resa({ id: "r1", heure_pickup: "8h" }) }), entree({ dossier_id: "d2", client_id: "c2", nom: "Marc Dubois", telephone: "+44 7700 900102", reservation: resa({ id: "r3", dossier_id: "d2" }) })]);
  assert.equal(lignes.length, 2);
  const anna = lignes.find((l) => l.nom === "Anna Keller");
  assert.deepEqual(anna.services.map((s) => s.reservation.id), ["r1", "r2"]);
});

test("tout est coché par défaut sauf ce qui a un doute : rien d'envoyé, numéro connu, aucune alerte", async () => {
  const { lignesClients } = await calc();
  const [l] = lignesClients([entree()]);
  assert.equal(l.services[0].rappel.coche, true);
  assert.equal(l.services[0].voucher.coche, true);
  assert.deepEqual(l.doutes, []);
});

test("un numéro de conversation différent de la fiche : rien n'est coché (Q-03), tout se recoche une fois la fiche à jour", async () => {
  const { lignesClients } = await calc();
  const conv = { id: "w1", telephone: "+447700900999" };
  const [avant] = lignesClients([entree({ conversation: conv, ecrit: true, fenetreOuverte: true })]);
  assert.ok(avant.doutes.includes("numero_autre"));
  assert.equal(avant.services[0].rappel.coche, false);
  assert.equal(avant.services[0].rappel.bloque, true, "pas de case à cocher sans réponse à la question");
  assert.equal(avant.services[0].rappel.moyen, "direct");
  // « Oui, et mettre la fiche à jour » : la fiche porte le numéro de la conversation, la question ne revient plus.
  const [apres] = lignesClients([entree({ telephone: "+44 7700 900999", conversation: conv, ecrit: true, fenetreOuverte: true })]);
  assert.deepEqual(apres.doutes, []);
  assert.equal(apres.services[0].rappel.coche, true);
});

test("un service d'après-demain se voit mais ne se coche pas tout seul", async () => {
  const { lignesClients } = await calc();
  const [l] = lignesClients([entree({ reservation: resa({ date_service: "2026-12-04" }), rappel: null })], { jours: [DEMAIN] });
  assert.equal(l.services[0].voucher.coche, false);
  assert.ok(l.services[0].voucher.doutes.includes("plus_tard"));
  const [m] = lignesClients([entree({ rappel: null })], { jours: [DEMAIN] });
  assert.equal(m.services[0].voucher.coche, true);
});

test("sans numéro : rien à envoyer, les envois sont bloqués ; même numéro pour deux clients : doute pour les deux", async () => {
  const { lignesClients } = await calc();
  const [sans] = lignesClients([entree({ telephone: "" })]);
  assert.ok(sans.doutes.includes("sans_numero"));
  assert.equal(sans.services[0].rappel.bloque, true);
  const deux = lignesClients([entree(), entree({ dossier_id: "d2", client_id: "c2", nom: "Marc Dubois", reservation: resa({ id: "r2", dossier_id: "d2" }) })]);
  assert.ok(deux.every((l) => l.doutes.includes("numero_partage") && !l.services[0].rappel.coche));
});

test("déjà parti : ne se recoche pas tout seul, « Renvoyer » donne une clé neuve ; trace incertaine : doute", async () => {
  const { lignesClients } = await calc();
  const annonce = { le: "2026-12-02T17:00:00.000Z", par: "direct" };
  const [parti] = lignesClients([entree({ annonce, voucher: { reservation: resa(), envoi: { le: "2026-12-02", modifie: false } } })]);
  assert.equal(parti.services[0].rappel.etat, "deja");
  assert.equal(parti.services[0].rappel.coche, false);
  assert.equal(parti.services[0].voucher.etat, "envoye");
  assert.equal(parti.services[0].voucher.coche, false);
  const [renvoi] = lignesClients([entree({ annonce, renvois: { rappel: "1" }, voucher: null })]);
  assert.equal(renvoi.services[0].rappel.coche, true);
  assert.notEqual(renvoi.services[0].rappel.cle, parti.services[0].rappel.cle);
  const [incertain] = lignesClients([entree({ annonce: { ...annonce, par: "incertain" }, voucher: null })]);
  assert.equal(incertain.services[0].rappel.etat, "incertain");
  assert.equal(incertain.services[0].rappel.coche, false);
  const [modifie] = lignesClients([entree({ rappel: null, voucher: { reservation: resa(), envoi: { le: "2026-12-01", modifie: true } } })]);
  assert.equal(modifie.services[0].voucher.etat, "modifie");
  assert.equal(modifie.services[0].voucher.coche, true);
});

test("sans heure : le rappel est impossible et le voucher n'est pas coché d'office (Q-05), sans être interdit", async () => {
  const { lignesClients } = await calc();
  const [l] = lignesClients([entree({ reservation: resa({ heure_pickup: "" }), rappel: { texte: null, raison: "Heure à saisir" }, controles: ["sans_heure"] })]);
  assert.equal(l.services[0].rappel.etat, "impossible");
  assert.equal(l.services[0].rappel.coche, false);
  assert.equal(l.services[0].voucher.coche, false);
  assert.equal(l.services[0].voucher.bloque, false, "un contrôle est un avertissement, comme avant : la personne peut cocher");
});

test("adultes du dossier et du service qui divergent : alerte, le voucher est bloqué avant tout envoi (Q-04)", async () => {
  const { divergenceAdultes, adultesDesLignes, lignesClients } = await calc();
  const lignes = [{ id: "l1", titre: "4 Islands", par: "pp", qte: 3 }, { id: "l3", titre: "Lunch", par: "pp", qte: 2, option_de: "l1" }];
  const r = resa({ ligne_id: "l1", details: { lignes_ids: ["l3"] } });
  // Plusieurs lignes (adulte et enfant, base et suppléments) : aucune alerte, la création du dossier les range.
  assert.equal(adultesDesLignes(resa({ ligne_id: "l1", details: { lignes_ids: ["l2"] } }), [lignes[0], { id: "l2", titre: "4 Islands, enfant", par: "ch", qte: 1 }]), null);
  assert.equal(adultesDesLignes(r, lignes), 3);
  assert.deepEqual(divergenceAdultes(r, lignes), { service: 2, dossier: 3 });
  assert.equal(divergenceAdultes(resa({ ligne_id: "l1", personnes: { adultes: 3 } }), lignes), null);
  assert.equal(divergenceAdultes(resa(), []), null, "aucune ligne à compter : pas d'alerte");
  assert.equal(divergenceAdultes(resa({ ligne_id: "x" }), [{ id: "x", titre: "Minivan", qte: 1 }]), null, "ligne sans unité par personne : jamais de fausse alerte");
  // Prix par groupe : la quantité facturée (1) n'est pas le nombre d'adultes, les participants gardés sur la ligne le sont.
  const groupe = [{ id: "g1", titre: "Private longtail, 1 to 6 people", par: "grp", qte: 1, personnes: { adultes: 3, enfants: 0 } }];
  assert.equal(adultesDesLignes(resa({ ligne_id: "g1" }), groupe), 3);
  assert.equal(divergenceAdultes(resa({ ligne_id: "g1", personnes: { adultes: 3 } }), groupe), null);
  const [l] = lignesClients([entree({ adultes: divergenceAdultes(r, lignes) })]);
  assert.equal(l.services[0].voucher.bloque, true);
  assert.ok(l.services[0].voucher.doutes.includes("adultes"));
});

test("la clé d'envoi est la même d'un appareil à l'autre et change avec le texte, le genre ou le renvoi (jamais de double envoi)", async () => {
  const { cleDEnvoi } = await calc();
  assert.equal(cleDEnvoi("r1", "rappel", "Hello"), cleDEnvoi("r1", "rappel", "Hello"));
  assert.notEqual(cleDEnvoi("r1", "rappel", "Hello"), cleDEnvoi("r1", "rappel", "Hello!"));
  assert.notEqual(cleDEnvoi("r1", "rappel", "x"), cleDEnvoi("r1", "voucher", "x"));
  assert.notEqual(cleDEnvoi("r1", "rappel", "x", ""), cleDEnvoi("r1", "rappel", "x", "123"));
  assert.match(cleDEnvoi("r1", "rappel", "x"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("envois cochés, relecture, file guidée : un pas par client ; un service annulé après la relecture est écarté", async () => {
  const { lignesClients, envoisCoches, resumeRelecture, fileGuidee, aEcarter } = await calc();
  const lignes = lignesClients([entree(), entree({ dossier_id: "d2", client_id: "c2", nom: "Marc Dubois", telephone: "+44 7700 900102", reservation: resa({ id: "r2", dossier_id: "d2" }), conversation: { id: "w2", telephone: "+447700900102" }, ecrit: true, fenetreOuverte: true })]);
  const coches = new Set(lignes.flatMap((l) => l.services.flatMap((s) => [s.rappel.cle, s.voucher.cle])));
  const choisis = envoisCoches(lignes, coches);
  assert.equal(choisis.length, 4);
  assert.deepEqual(resumeRelecture(choisis), { envois: 4, clients: 2, direct: 2, guides: 2 });
  const file = fileGuidee(choisis.filter((x) => x.envoi.moyen !== "direct"));
  assert.equal(file.length, 1);
  assert.equal(file[0].rappels.length, 1);
  assert.equal(file[0].vouchers.length, 1);
  const x = choisis[0];
  assert.equal(aEcarter(x, { courant: () => ({ ...x.service.reservation, statut: "annule" }) }).raison, "annule");
  assert.equal(aEcarter(x, { courant: (id) => ({ id, statut: "confirme", dossier_id: "d1" }) }).ok, true);
  assert.equal(aEcarter(x, { courant: (id) => ({ id, statut: "confirme", dossier_id: "d1" }), traceDe: () => ({ le: "x", par: "direct" }) }).raison, "deja_parti", "un collègue a envoyé entre-temps");
  assert.equal(aEcarter(x, { courant: () => ({ id: "r1", statut: "confirme", dossier_id: "d1" }), annules: new Set(["d1"]) }).raison, "annule");
});

test("aucun service demain : aucune ligne ; trente clients : trente lignes en un seul passage", async () => {
  const { lignesClients } = await calc();
  assert.deepEqual(lignesClients([]), []);
  const trente = Array.from({ length: 30 }, (_, i) => entree({ dossier_id: `d${i}`, client_id: `c${i}`, nom: `Client ${i}`, telephone: `+44 7700 9002${String(i).padStart(2, "0")}`, reservation: resa({ id: `r${i}`, dossier_id: `d${i}` }) }));
  assert.equal(lignesClients(trente).length, 30);
});

test("heure proposée : seulement depuis la grille du partenaire (zone de l'hôtel et départ du trajet), jamais inventée (Q-05)", async () => {
  const { heureProposee, servicesSansHeure } = await calc();
  const partenaire = { regles: { pickups: [{ titre: "Phi Phi", colonnes: ["Bateau 10h30", "Bateau 13h00"], lignes: [["Klong Dao", "09:40", "12:10"], ["Long Beach", "", "12:00"]] }] } };
  const trajet = { depart: "10:30", vers: "Koh Phi Phi" };
  assert.deepEqual(heureProposee({ partenaire, trajet, hotel: "Hotel Sunset, Klong Dao" }), { heure: "09:40", zone: "Klong Dao", depart: "Bateau 10h30" });
  assert.equal(heureProposee({ partenaire, trajet, hotel: "Hotel Palm, Long Beach" }), null, "case vide : rien");
  assert.equal(heureProposee({ partenaire, trajet, hotel: "Hotel inconnu" }), null);
  assert.equal(heureProposee({ partenaire, trajet: null, hotel: "Klong Dao" }), null);
  assert.equal(heureProposee({ partenaire: {}, trajet, hotel: "Klong Dao" }), null);
  const liste = servicesSansHeure([resa({ id: "a", heure_pickup: "" }), resa({ id: "b" }), resa({ id: "c", heure_pickup: "", statut: "annule" }), resa({ id: "d", heure_pickup: "", date_service: "2026-12-09" }), resa({ id: "e", heure_pickup: "", dossier_id: "x" })], [DEMAIN, "2026-12-04", "2026-12-05"], { ecartes: new Set(["x"]) });
  assert.deepEqual(liste.map((r) => r.id), ["a"]);
});

test("fin de journée : attendu = solde à encaisser par l'agence, payé sur place à part en commissions, chaque chiffre égale la somme de sa liste", async () => {
  const { finDeJournee } = await calc();
  const AJD = "2026-12-02";
  const r = (id, dossier, extra = {}) => resa({ id, dossier_id: dossier, date_service: AJD, montant_vente: 2000, ...extra });
  const resumes = { d1: { reste: 1500, devise: "CHF" }, d2: { reste: 0, devise: "CHF" }, d3: { reste: 800.5, devise: "EUR" }, d4: { reste: 0, devise: "CHF" } };
  const paiements = { d1: [{ date: AJD, montant: 500 }, { date: "2026-11-30", montant: 900 }], d2: [{ date: AJD, montant: 700 }], d3: [] };
  const f = finDeJournee({
    reservations: [r("a", "d1"), r("b", "d2"), r("c", "d3"), r("d", "d4", { paye_sur_place: true, montant_vente: 1800 }), r("e", "d5", { paye_sur_place: true, montant_vente: 900 }), r("x", "d1", { statut: "annule" }), r("y", "d3", { date_service: DEMAIN })],
    ajd: AJD,
    resumeDe: (id) => resumes[id] || null,
    paiementsDe: (id) => paiements[id] || [],
    commissionDe: (x) => (x.id === "d" ? 300 : null),
    deviseDe: () => "CHF",
  });
  const somme = (liste, cle) => liste.filter((l) => l[cle] !== null).reduce((t, l) => t + l[cle], 0) / 100;
  const chf = (liste) => (liste.find((t) => t.devise === "CHF") || { montant: 0 }).montant;
  assert.equal(chf(f.attendu), 1500 + 500 + 700, "d1 : solde 1500 + 500 déjà noté aujourd'hui ; d2 : soldé aujourd'hui (700)");
  assert.equal(chf(f.note), 1200);
  assert.equal(chf(f.ecarts), 1500, "attendu moins noté = ce qui reste à encaisser, jamais le payé sur place");
  assert.equal(f.ecarts.find((t) => t.devise === "EUR").montant, 800.5);
  for (const cle of ["attendu", "note", "ecart"]) assert.equal(f[{ attendu: "attendu", note: "note", ecart: "ecarts" }[cle]].reduce((t, x) => t + x.montant, 0), somme(f.lignes, cle), `la somme de la liste égale le chiffre (${cle})`);
  assert.equal(f.avecEcart.length, 2, "d2 est soldé : pas d'écart");
  assert.equal(f.commissions.length, 2);
  assert.equal(chf(f.commissionsTotal), 300, "la commission prévue ; la ligne sans commission connue n'est pas comptée");
  assert.equal(f.commissions.find((c) => c.reservation.id === "e").montant, null);
  assert.equal(f.faits.length, 5);
});

test("un client avec deux dossiers : une seule ligne, le numéro partagé ne compte qu'entre clients différents ; demain d'abord (R449-13, 14)", async () => {
  const { lignesClients } = await calc();
  const deux = lignesClients([entree(), entree({ dossier_id: "d9", reservation: resa({ id: "r9", dossier_id: "d9", heure_pickup: "09:00" }) })], { jours: [DEMAIN] });
  assert.equal(deux.length, 1);
  assert.equal(deux[0].services.length, 2);
  assert.ok(!deux[0].doutes.includes("numero_partage"));
  assert.equal(deux[0].services[0].rappel.coche, true);
  const ordre = lignesClients([entree({ dossier_id: "d2", client_id: "c2", nom: "Plus tard", telephone: "+44 7700 900102", reservation: resa({ id: "r2", dossier_id: "d2", date_service: "2026-12-04", heure_pickup: "06:00" }), rappel: null }), entree({ reservation: resa({ heure_pickup: "20:00" }) })], { jours: [DEMAIN] });
  assert.deepEqual(ordre.map((l) => [l.nom, l.demain]), [["Anna Keller", true], ["Plus tard", false]]);
});

test("l'écran : un seul bouton d'envoi, bouton protégé, aucun envoi sans relecture, pas de message au prestataire, anglais complet", () => {
  const vue = lire("views/point-soir.mjs");
  assert.match(vue, /Relire et envoyer/);
  assert.match(vue, /enCours/);
  assert.match(vue, /envoi_id: envoi\.cle/);
  assert.match(vue, /essai_id: envoi\.cle/);
  assert.match(vue, /const verifierEnvoi = /);
  assert.match(vue, /reprise \? reprise\(\) : lancer\(\)/);
  assert.match(vue, /\.filter\(Boolean\)/);
  assert.match(vue, /finances\.voir/);
  assert.ok(!/envoyer[A-Za-z]*\([^)]*prestataire|messagePrestataire|contactPartenaire/i.test(vue.replace(/\/\/.*$/gm, "")), "aucun message vers le prestataire : l'écran n'écrit qu'au client");
  // Les interdits du lot : fichiers tenus par d'autres sessions.
  for (const f of ["js/app.mjs", "css/app.css"]) assert.ok(fs.existsSync(`src/gestion/${f}`));
  return import("../src/gestion/js/i18n-en.mjs").then(({ EN }) => {
    for (const m of vue.matchAll(/\b(?:tr|N_)\(\s*("(?:[^"\\]|\\.)*")/g)) {
      const cle = JSON.parse(m[1]);
      assert.ok(cle in EN, `traduction anglaise manquante : ${cle}`);
    }
  });
});

test("le rejeu navigateur couvre chaque constat bloquant de la relecture 449", () => {
  const rejeu = fs.readFileSync("tests/navigateur/point-soir-rejeu.js", "utf8");
  for (const c of ["R449-01", "R449-02", "R449-03", "R449-04", "R449-06", "R449-07", "R449-17", "R449-20", "R449-21", "R449-22", "R449-28", "R449-29"]) assert.ok(rejeu.includes(c), c);
});

test("la fin de journée n'écrit aucune feuille de plus au site : styles dans un module à part, aucun css ajouté", () => {
  assert.ok(!fs.existsSync("src/gestion/css/point-soir.css"));
  assert.match(lire("views/point-soir.mjs"), /import \{ CSS_POINT_SOIR \} from "\.\.\/point-soir-style\.mjs"/);
  assert.doesNotMatch(lire("i18n-en.mjs"), /i18n-en-v12/, "aucune ligne dans la fin partagée de i18n-en.mjs");
  assert.match(lire("i18n-en-point-soir.mjs"), /\.\.\.EN_V12/);
});

test("pannes générales : liste fermée de codes, un refus propre à un client n'en est jamais une ; conversation sans numéro : pas de mise à jour de fiche", async () => {
  const vue = lire("views/point-soir.mjs");
  assert.match(vue, /const PANNES_SURES = new Set\(\["non_configure", "numero_inconnu", "telnyx_refuse", "non_connecte", "coexistence_inactive"\]\)/);
  assert.match(vue, /SORTIES_SANS_ARRET = new Set\(\["image_trop_grande", "image_trop_grosse"\]\)/);
  assert.match(vue, /PANNES_SURES\.has\(e\.code\) \|\| SORTIES_SANS_ARRET\.has\(e\.code\) \|\| e\.pasEssaye/);
  assert.match(vue, /voucher_incertain: \{ le: new Date\(\)\.toISOString\(\) \}/, "la trace du voucher incertain est écrite sur la réservation");
  assert.match(vue, /droit && l\.client_id && l\.conversation\.telephone/);
  const { lignesClients } = await calc();
  const [l] = lignesClients([entree({ conversation: { id: "w1", telephone: "" }, ecrit: true, fenetreOuverte: true })]);
  assert.equal(l.autreNumero, false, "sans numéro de conversation, rien à comparer ni à écrire dans la fiche");
  const [v] = lignesClients([entree({ rappel: null, voucherIncertain: true })]);
  assert.equal(v.services[0].voucher.etat, "incertain");
  assert.equal(v.services[0].voucher.coche, false);
});

test("voucher incertain écarté chez un autre téléphone, noté envoyé il ne reste plus « peut-être parti », renvoi désarmé dès le lancement (R449-32 à 34)", async () => {
  const { aEcarter, lignesClients } = await calc();
  const x = { ligne: {}, service: { reservation: resa() }, envoi: { genre: "voucher", renvoi: "", envoi: null } };
  const courant = (details) => () => ({ id: "r1", statut: "confirme", dossier_id: "d1", details });
  assert.equal(aEcarter(x, { courant: courant({ voucher_incertain: { le: "x" } }) }).raison, "incertain");
  assert.equal(aEcarter({ ...x, envoi: { ...x.envoi, renvoi: "1" } }, { courant: courant({ voucher_incertain: { le: "x" } }) }).ok, true, "« Renvoyer quand même » passe");
  assert.equal(aEcarter(x, { courant: courant({}) }).ok, true);
  // R449-36 : déjà envoyé puis modifié, renvoi au résultat inconnu ailleurs : il reste écarté (aucune exception pour un voucher déjà envoyé).
  assert.equal(aEcarter({ ...x, envoi: { ...x.envoi, envoi: { le: "2026-12-01", modifie: true } } }, { courant: courant({ voucher_incertain: { le: "x" } }) }).raison, "incertain");
  const [l] = lignesClients([entree({ rappel: null, voucherIncertain: true, voucher: { reservation: resa(), envoi: { le: "2026-12-02", modifie: false }, type: "excursion" } })]);
  assert.equal(l.services[0].voucher.etat, "envoye", "noté envoyé depuis le dossier : plus « peut-être parti »");
  assert.match(lire("views/point-soir.mjs"), /for \(const x of choisis\) effacerRenvoi\(x\);/, "un renvoi vaut pour une fois, même si l'envoi échoue ou est écarté");
});

test("matrice : aucun second envoi sans que la personne l'ait choisi en le sachant (état de la base × état de l'écran chargé × renvoi × rappel ou voucher)", async () => {
  const { aEcarter } = await calc();
  // Ce que la base dit au moment d'envoyer (aEcarter la relit toujours) : { details, envoi du voucher }.
  const BASES = {
    "jamais envoyé": { details: {}, envoiVoucher: null, partiVoucher: false, partiRappel: false },
    "envoyé": { details: {}, envoiVoucher: { le: "2026-12-02", modifie: false }, partiVoucher: true, partiRappel: true },
    "envoyé puis modifié": { details: {}, envoiVoucher: { le: "2026-12-01", modifie: true }, partiVoucher: false, partiRappel: true },
    "peut-être parti": { details: { voucher_incertain: { le: "x" } }, envoiVoucher: null, partiVoucher: true, partiRappel: true },
    "peut-être parti après un envoi modifié": { details: { voucher_incertain: { le: "x" } }, envoiVoucher: { le: "2026-12-01", modifie: true }, partiVoucher: true, partiRappel: true },
  };
  // Ce que l'écran chargé croyait (écran ouvert ailleurs : périmé ; rechargé : à jour, donc comme la base).
  const ECRANS = {
    "même écran ou rechargé": (b) => ({ envoi: b.envoiVoucher }),
    "écran ouvert ailleurs, chargé avant tout envoi": () => ({ envoi: null }),
    "écran ouvert ailleurs, chargé après un envoi puis une modification": () => ({ envoi: { le: "2026-12-01", modifie: true } }),
  };
  let cases = 0;
  for (const [nomBase, b] of Object.entries(BASES)) {
    for (const [nomEcran, ecran] of Object.entries(ECRANS)) {
      for (const renvoi of ["", "1"]) {
        for (const genre of ["voucher", "rappel"]) {
          const x = { ligne: {}, service: { reservation: resa() }, envoi: { genre, renvoi, ...ecran(b) } };
          const v = aEcarter(x, {
            courant: () => ({ id: "r1", statut: "confirme", dossier_id: "d1", details: b.details }),
            traceDe: () => (b.partiRappel ? { le: "x", par: "direct" } : null),
            envoiDe: () => b.envoiVoucher,
          });
          const parti = genre === "voucher" ? b.partiVoucher : b.partiRappel;
          const msg = `${genre} · base « ${nomBase} » · ${nomEcran} · renvoi=${renvoi || "non"}`;
          // Déjà parti (ou résultat inconnu) : jamais renvoyé sans « Renvoyer » ; avec « Renvoyer » (choisi en le sachant) : permis.
          if (parti && !renvoi) assert.equal(v.ok, false, `second envoi possible : ${msg}`);
          else assert.equal(v.ok, true, `envoi légitime refusé : ${msg}`);
          cases++;
        }
      }
    }
  }
  assert.equal(cases, 60);
});
