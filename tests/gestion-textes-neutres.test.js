// tests/gestion-textes-neutres.test.js : lot L6 (textes neutres). L'instantané tests/instantanes/zwald-textes-neutres.txt a été pris sur master AVANT le lot,
// pour une organisation réglée comme Zwald (rôle « Administratrice générale », comptes en français, partenaire en thaï). Il ne doit jamais changer.
// Le régénérer seulement pour un changement de texte voulu : INSTANTANE=1 node --test tests/gestion-textes-neutres.test.js
// Données entièrement inventées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const FICHIER = path.join(__dirname, "instantanes", "zwald-textes-neutres.txt");
const js = (f) => import(`../src/gestion/js/${f}`);
const fn = (f) => import(`../supabase/functions/${f}`);

async function instantane() {
  const [i18n, ecran, compte, itineraire, carnet, calc, partenaire] = await Promise.all([js("i18n.mjs"), js("courses-partenaire-calc.mjs"), js("compte-calc.mjs"), js("itineraire-calc.mjs"), js("page-carnet.mjs"), fn("rappels/calc.js"), fn("rappels/partenaire.js")]);
  const lignes = [];
  const note = (cle, v) => lignes.push(`## ${cle}\n${typeof v === "string" ? v : JSON.stringify(v, null, 1)}`);
  i18n.forcerLangue("fr");
  await i18n.pretLangue();

  // Écran du partenaire chauffeur (thaï), avec le nom que la migration 166 pose chez Zwald (le code le portait avant le lot).
  // Lot L16 : l'écran suit la langue du compte ; le chauffeur de Zwald est en « th » (migration 237).
  i18n.forcerLangue("th");
  ecran.reglerDestinataire?.("Nani");
  const course = (o = {}) => ({ id: "c1", date_service: "2026-11-25", heure: "09:30", pickup: "Hotel Test A", dropoff: "Airport Test", retour: false, programme: "", adultes: 2, enfants: 1, bebes: 0, client: "Test Client", telephone: "+44 7700 900111", vol: "XX123", prix: 1800, commission: null, commission_payee: null, reglee: false, par_moi: false, libelle: "Private minivan: Hotel Test A → Airport Test", service: "Private Taxi", ref: "T-001", reference_partenaire: "P-9", vehicules: 1, paiement: "acompte_partage", a_encaisser: null, details: { hotel: "Hotel Test A", chambre: "12", bagages: "3", sieges: 1, remarques: "Remarque test" }, ...o });
  note("ecran.TH", Object.entries(ecran.TH).map(([k, v]) => `${k} = ${v}`).join("\n"));
  note("ecran.lignesCourse", ecran.lignesCourse(course()));
  for (const p of ["sur_place", "paye", "acompte", "acompte_partage", "en_attente"]) note(`ecran.paiement.${p}`, ecran.paiementTh(course({ paiement: p, a_encaisser: 500 })));
  note("ecran.erreur_equipe", ecran.erreurMontant(course({ commission: 100, par_moi: false }), 200));
  i18n.forcerLangue("fr");

  // Notifications du partenaire (thaï).
  for (const genre of ["nouvelle", "modifiee", "annulee", "retiree", "sans_date"]) note(`partenaire.${genre}`, partenaire.messageChangement({ reservation_id: "r1", genre, apercu: course(), apercu_avant: course({ heure: "08:00", pickup: "Hotel Test B" }) }, { langue: undefined }));
  const neuf = Array.from({ length: 10 }, (_, i) => course({ id: `c${i}`, heure: `${String(8 + i).padStart(2, "0")}:00` }));
  note("partenaire.veille", partenaire.messageVeillePartenaire(neuf, "2026-11-25"));
  note("partenaire.h1", [60, 47].map((minutes) => partenaire.messageH1Partenaire({ course: course(), minutes })));

  // Notifications de l'équipe, compte en français.
  const resa = { id: "r1", entite_id: "e1", dossier_id: "d1", date_service: "2026-11-25", heure_pickup: "08:00", lieu_pickup: "Hotel Test A", libelle: "Excursion test", statut: "confirme", personnes: { adultes: 2, enfants: 1, bebes: 1 }, details: {} };
  for (const minutes of [60, 125, 47, 0, -10]) note(`equipe.h1.${minutes}`, calc.messageH1({ reservation: resa, minutes }, { entreprise: "Entreprise Test", client: "Sarah Test", langue: "fr" }));
  note("equipe.h1.defaut", calc.messageH1({ reservation: { ...resa, personnes: { adultes: 1 } }, minutes: 60 }, {}));
  note("equipe.depart", calc.messageDepart({ id: "d1", entite_id: "e1", ref: "T-001", bandeau: "VOYAGE EN TESTLAND - DÉCEMBRE 2026", pays: "Testland" }, { client: "Sarah Test", entreprise: "Entreprise Test", langue: "fr" }));
  note("equipe.veille", calc.rappelVeille([resa], "2026-11-25", { entiteIds: null, langue: "fr" }));
  note("equipe.lendemain", calc.rappelLendemain([resa], "2026-11-25", { entiteIds: null, langue: "fr" }));

  // Comptes : invitations et mots de passe, interface en français, organisation au rôle « Administratrice générale ».
  const org = { libelle_admin: "Administratrice générale" };
  for (const code of [...Object.keys(compte.ERREURS_INVITATION), "inconnu"]) note(`compte.erreur.${code}`, i18n.tr(compte.messageInvitation(code, org)));
  for (const langue of ["fr", "en"]) for (const type of ["invite", "recovery"]) for (const nom of ["", "Mook"]) note(`compte.lien.${langue}.${type}.${nom}`, compte.messageLien({ lien: "https://example.com/l", langue, type, nom }));
  note("compte.lien.sans_langue", compte.messageLien({ lien: "https://example.com/l", langue: "", type: "invite" }));
  note("compte.motdepasse", [compte.erreurMotDePasse("court", "court"), compte.erreurMotDePasse(" espaces ", " espaces "), compte.erreurMotDePasse("assez long", "autre long")]);

  // Demande de prix et d'horaires (réponse simulée de la démonstration), dans les deux langues du client.
  for (const langue of ["fr", "en"]) {
    const depart = { trajet: { id: "t1", depart: "08:00", arrivee: "06:00 (next day)", prix_adulte: 900, prix_enfant: 500, mode: "bateau Compagnie Test", duree: "2 h" } };
    const propositions = [
      { leg: { index: 0, date: "2027-01-21", de: "Ile Test", vers: "Port Test" }, departs: { retenus: [depart] } },
      { leg: { index: 1, date: "2027-01-25", de: "Port Test", vers: "Autre Test" }, departs: { retenus: [] } },
    ];
    for (const adultes of [0, 2]) {
      const faits = itineraire.faitsReponse({ itineraire: { prenom: "Sarah", adultes }, propositions, langue, compagnies: ["Compagnie Test"] });
      note(`itineraire.faits.${langue}.${adultes}`, faits);
      note(`itineraire.reponse.${langue}.${adultes}`, itineraire.simulerReponse(faits));
    }
  }
  // Message d'une page du carnet.
  const bloc = "Bonjour Anaïs, voici ma demande de réservation.\n\nDemande de réservation : Excursion test\n2 adultes\nRéf : AON-AB12";
  note("carnet.bloc", carnet.blocDeLaPage(bloc));
  note("carnet.joint", carnet.messageDeLaPage([bloc]));

  // Libellés des groupes de réglages (« textes_thai » excepté : le lot retire le prénom de ce libellé, voulu).
  const { nomGroupe } = await js("reglages-calc.mjs");
  note("reglages.groupes", ["apparence", "libelles", "textes", "messages", "modules", "fonctionnement", "assistant_ia", "assistant_voix", "responsable", "voucher", "taxi", "fiduciaire"].map((k) => i18n.tr(nomGroupe(k))));
  return lignes.join("\n\n") + "\n";
}

test("Zwald : les textes pris sur master avant le lot L6 sont identiques au caractère près", async () => {
  const texte = await instantane();
  if (process.env.INSTANTANE) fs.writeFileSync(FICHIER, texte);
  assert.equal(texte, fs.readFileSync(FICHIER, "utf8"));
});

// ---- Un compte anglais neuf, d'une autre agence ----------------------------------------------------------------------------------------
const FRANCAIS = /[àâçéèêëîïôùûœ]|\b(départ|adultes?|enfants?|bonjour|demain|client|dans|avec)\b/i;
const racine = path.join(__dirname, "..");

test("avant la connexion : la langue gardée, sinon la première du navigateur que l'outil propose, sinon l'anglais", async () => {
  const { langueDuNavigateur } = await js("i18n.mjs");
  assert.equal(langueDuNavigateur(["fr-CH", "en"]), "fr");
  assert.equal(langueDuNavigateur(["de-CH", "fr-FR"]), "fr");
  assert.equal(langueDuNavigateur(["th-TH", "en-US"]), "en");
  assert.equal(langueDuNavigateur(["pt-PT"]), "en");
  assert.equal(langueDuNavigateur([]), "en");
  assert.equal(langueDuNavigateur([undefined, ""]), "en");
});

// Dans un processus à part : le module lit le navigateur à son chargement.
for (const [nom, langues, stockee, attendue] of [["portugais", ["pt-PT"], null, "en"], ["français", ["fr-CH"], null, "fr"], ["choix gardé", ["en-US"], "fr", "fr"]]) {
  test(`chargement dans un navigateur ${nom} : langue ${attendue}, rien n'est enregistré`, () => {
    const code = `
      const ecrits = [];
      Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0", languages: ${JSON.stringify(langues)} } });
      globalThis.localStorage = { getItem: () => ${JSON.stringify(stockee)}, setItem: (k) => ecrits.push(k) };
      globalThis.document = { documentElement: { lang: "en" } };
      const i = await import("./src/gestion/js/i18n.mjs");
      await i.pretLangue();
      console.log(JSON.stringify([i.langueActive(), document.documentElement.lang, ecrits, i.tr("Nouveau dossier")]));`;
    const sortie = require("node:child_process").execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd: racine, encoding: "utf8" });
    assert.deepEqual(JSON.parse(sortie), [attendue, attendue, [], attendue === "fr" ? "Nouveau dossier" : "New file"]);
  });
}

test("pages d'attente et manifest : en anglais, sans changer le nom ni les icônes de l'application installée", () => {
  const lire = (f) => fs.readFileSync(path.join(racine, "src", "gestion", f), "utf8");
  assert.match(lire("index.html"), /<html lang="en">/);
  assert.match(lire("hors-ligne.html"), /<html lang="en">[\s\S]*<title>Gestion, offline<\/title>[\s\S]*Loading…/);
  const m = JSON.parse(lire("manifest.webmanifest"));
  assert.equal(m.lang, "en");
  assert.deepEqual(m.shortcuts.map((s) => s.name), ["Today", "New file"]);
  assert.equal(m.name, "Gestion Zwald", "l'application de l'agence d'origine garde son manifeste");
  assert.equal(JSON.parse(lire("gestion.webmanifest")).name, "Gestion", "celle des autres porte le nom du logiciel (produit.json)");
  assert.doesNotMatch(m.description, FRANCAIS);
});

test("rappels d'une heure avant et départ de demain : dans la langue du compte", async () => {
  const calc = await fn("rappels/calc.js");
  const resa = { id: "r1", entite_id: "e1", date_service: "2026-11-25", heure_pickup: "08:00", lieu_pickup: "Hotel Test", libelle: "Test tour", personnes: { adultes: 1, enfants: 2, bebes: 1 } };
  const m = calc.messageH1({ reservation: resa, minutes: 60 }, { client: "Sarah Test", langue: "en" });
  assert.equal(m.titre, "In 1 h: Sarah Test, Test tour");
  assert.equal(m.corps, "1 adult, 2 children, 1 baby, pickup 08:00, Hotel Test");
  assert.deepEqual([125, 47, 0, -10].map((x) => calc.quandH1(x, "en")), ["In 2 h 05", "In 47 min", "Now", "Started 10 min ago"]);
  assert.equal(calc.messageDepart({ id: "d1", entite_id: "e1", ref: "T-001" }, { client: "Sarah Test", langue: "en" }).titre, "Tomorrow: Sarah Test departs");
  // Sans langue passée (rappels/index.ts à adapter après le lot L2), le comportement ne change pas : français.
  assert.equal(calc.messageH1({ reservation: resa, minutes: 60 }, {}).titre, "Dans 1 h : Test tour");
});

test("notifications du partenaire : la langue du compte décide (lot L16), thaï pour un compte sans langue", async () => {
  const p = await fn("rappels/partenaire.js");
  assert.deepEqual([{ langue: "en" }, { langue: "fr" }, { langue: "th" }, { langue: null }, {}, undefined].map(p.languePartenaire), ["en", "fr", "th", "th", "th", "th"]);
  assert.deepEqual(Object.keys(p.EN_NOTIF), Object.keys(p.TH_NOTIF));
  assert.deepEqual(Object.keys(p.FR_NOTIF), Object.keys(p.TH_NOTIF));
  const fr = p.messageChangement({ genre: "nouvelle", apercu: { id: "c1", date_service: "2026-11-25", heure: "08:00", pickup: "Hotel Test", dropoff: "Airport Test", adultes: 2 } }, { langue: "fr" });
  assert.equal(fr.titre, "Nouvelle course · mer. 25 nov. 08:00");
  assert.doesNotMatch(`${fr.titre}\n${fr.corps}`, /[฀-๿]/);
  const c = { id: "c1", date_service: "2026-11-25", heure: "", pickup: "", dropoff: "Airport Test", adultes: 2, enfants: 1, bebes: 1, client: "Test Client" };
  const avant = { ...c, heure: "08:00", pickup: "Hotel Test", date_service: "2026-11-24", dropoff: "Pier Test", adultes: 1 };
  const messages = [
    ...["nouvelle", "modifiee", "annulee", "retiree", "sans_date"].map((genre) => p.messageChangement({ genre, apercu: c, apercu_avant: avant }, { langue: "en" })),
    p.messageVeillePartenaire(Array.from({ length: 10 }, () => c), "2026-11-25", { langue: "en" }),
    p.messageH1Partenaire({ course: c, minutes: 60 }, { langue: "en" }),
    p.messageH1Partenaire({ course: c, minutes: 45 }, { langue: "en" }),
  ];
  for (const m of messages) assert.doesNotMatch(`${m.titre}\n${m.corps}`, /[฀-๿]|[éèàç]/, m.titre);
  assert.equal(messages[0].titre, "New job · Wed 25 Nov No pickup time yet");
  assert.equal(messages[1].corps.split("\n")[0], "Changed: date, pickup time, pickup place, destination, number of people");
});

test("compte anglais d'une autre agence : invitations, libellés et réponses sans français ni prénom de Zwald", async () => {
  const [i18n, compte, itineraire, reglages] = await Promise.all([js("i18n.mjs"), js("compte-calc.mjs"), js("itineraire-calc.mjs"), js("reglages-calc.mjs")]);
  i18n.forcerLangue("en");
  await i18n.pretLangue();
  try {
    const textes = [
      ...[...Object.keys(compte.ERREURS_INVITATION), "inconnu"].map((c) => i18n.tr(compte.messageInvitation(c, { libelle_admin: null }))),
      // Sans langue choisie : celle de l'interface.
      compte.messageLien({ lien: "https://example.com/l", langue: "", nom: "Alex" }),
      compte.messageLien({ lien: "https://example.com/l", langue: "en", type: "recovery" }),
      i18n.tr(reglages.nomGroupe("textes_thai")),
      itineraire.simulerReponse({ langue: "en", devise: "EUR", trajets: [] }).message,
      itineraire.simulerSituer(["Nowhere"], []).hotels[0].explication,
    ];
    for (const t of textes) assert.doesNotMatch(t, /[éèàêç]|Bonjour|Mook|Nani|Anaïs|administratrice/, t);
    assert.equal(i18n.tr(compte.messageInvitation("droit_manquant", { libelle_admin: "Owner" })), "Only the “Owner” role can do this.");
    assert.equal(i18n.tr(reglages.nomGroupe("textes_thai")), "Thai texts of the simple screen");
  } finally {
    i18n.forcerLangue("fr");
  }
  assert.equal(compte.messageInvitation("droit_manquant"), "Seule l'administration de l'organisation peut faire ce geste.");
  assert.equal(compte.messageInvitation("droit_manquant", { libelle_admin: "Gérant" }), "Seul le rôle « Gérant » peut faire ce geste.");
  // L'objet de l'e-mail suit la même règle que le message.
  assert.equal(compte.objetLien({ langue: "", type: "invite" }), "Votre accès à Gestion");
  assert.equal(compte.objetLien({ langue: "en", type: "recovery" }), "Your Gestion password");
  i18n.forcerLangue("en");
  assert.equal(compte.objetLien({ langue: null, type: "invite" }), "Your access to Gestion");
  i18n.forcerLangue("fr");
  assert.equal(compte.objetLien({ langue: "fr", type: "recovery" }), "Votre mot de passe Gestion");
  // L'invitation écrite dans la langue de l'invité, l'interface restant en français.
  assert.match(compte.messageLien({ lien: "https://example.com/l", langue: "en" }), /^Hello,\n\nHere is your access/);
});

test("carnet : la phrase d'accueil de n'importe quelle agence est reconnue, jamais seule", async () => {
  const { blocDeLaPage } = await js("page-carnet.mjs");
  const demande = "Demande de réservation : Excursion test\n2 adultes\nRéf : AON-AB12";
  for (const accueil of ["Bonjour Anaïs, voici ma demande de réservation.", "Bonjour Marie-Claire, voici ma demande de réservation."]) {
    assert.equal(blocDeLaPage(`${accueil}\n${demande}`).lignes[0], "Demande de réservation : Excursion test");
  }
  assert.equal(blocDeLaPage(`Salut, j'ai une question\n${demande}`), null);
  assert.equal(blocDeLaPage("Bonjour Marie, voici ma demande de réservation.\nRéf : AON-AB12"), null);
});

test("écran du partenaire : le nom vient de l'entreprise ; vide, les textes disent « l'équipe » en thaï, sans prénom de Zwald", async () => {
  const ecran = await js("courses-partenaire-calc.mjs");
  (await js("i18n.mjs")).forcerLangue("th"); // le compte du chauffeur est en « th » (lot L16)
  const cites = () => [ecran.TH.total, ecran.TH.commission, ecran.TH.posee_equipe, ecran.TH.p_acompte_partage, ecran.TH.p_en_attente];
  try {
    for (const vide of ["", "   ", undefined, null]) {
      ecran.reglerDestinataire(vide);
      for (const t of cites()) {
        assert.ok(t.includes("ทีมงาน"), t);
        assert.doesNotMatch(t, /Nani|[A-Za-z]|\{|undefined|null/, t);
      }
      assert.equal(ecran.TH.total, "ค่าคอมที่ต้องจ่ายให้ทีมงาน");
      assert.equal(ecran.TH.p_en_attente, "ยังไม่ได้จ่าย ถามทีมงานก่อน");
    }
    ecran.reglerDestinataire(" Alex ");
    assert.equal(ecran.TH.total, "ค่าคอมที่ต้องจ่ายให้ Alex");
    assert.equal(ecran.TH.p_en_attente, "ยังไม่ได้จ่าย ถาม Alex ก่อน");
    assert.equal(ecran.paiementTh({ paiement: "en_attente" }), ecran.TH.p_en_attente);
  } finally {
    (await js("i18n.mjs")).forcerLangue("fr");
    ecran.reglerDestinataire("");
  }
  const vue = fs.readFileSync(path.join(racine, "src/gestion/js/views/courses-partenaire.mjs"), "utf8");
  assert.match(vue, /reglerDestinataire\(acces\.destinataire\)/);
});
