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

  // Écran du partenaire chauffeur (thaï).
  const course = (o = {}) => ({ id: "c1", date_service: "2026-11-25", heure: "09:30", pickup: "Hotel Test A", dropoff: "Airport Test", retour: false, programme: "", adultes: 2, enfants: 1, bebes: 0, client: "Test Client", telephone: "+44 7700 900111", vol: "XX123", prix: 1800, commission: null, commission_payee: null, reglee: false, par_moi: false, libelle: "Private minivan: Hotel Test A → Airport Test", service: "Private Taxi", ref: "T-001", reference_partenaire: "P-9", vehicules: 1, paiement: "acompte_partage", a_encaisser: null, details: { hotel: "Hotel Test A", chambre: "12", bagages: "3", sieges: 1, remarques: "Remarque test" }, ...o });
  note("ecran.TH", Object.entries(ecran.TH).map(([k, v]) => `${k} = ${v}`).join("\n"));
  note("ecran.lignesCourse", ecran.lignesCourse(course()));
  for (const p of ["sur_place", "paye", "acompte", "acompte_partage", "en_attente"]) note(`ecran.paiement.${p}`, ecran.paiementTh(course({ paiement: p, a_encaisser: 500 })));
  note("ecran.erreur_equipe", ecran.erreurMontant(course({ commission: 100, par_moi: false }), 200));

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
