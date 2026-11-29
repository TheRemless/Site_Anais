// Liste « reste à faire » et état « prêt à travailler » (lot L17, migration 176) : la règle de chaque étape, l'accueil, les traductions,
// et l'accueil d'avant gardé pour la démo et les organisations prêtes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { calculerEtapes, estPrete, listeAccueil, listeVisible, messagePret, ETAPES } from "../src/gestion/js/mise-en-route-calc.mjs";
import { departModele } from "../src/gestion/js/modeles-metier.mjs";
import { EN } from "../src/gestion/js/i18n-en.mjs";

const E1 = "e1";
const neuve = (modele = "travel_planner") => ({ id: E1, reglages: departModele(modele, { nom: "Agence Neuve", devise: "EUR" }).reglages, catalogue: departModele(modele).catalogue, prestations: [] });
const complete = () => {
  const e = neuve();
  e.reglages.emetteur.adresse = "1 rue Neuve";
  e.reglages.emetteur.contact = "contact@agence.test";
  e.reglages.paiement.texte = "IBAN FR76 0000";
  e.reglages.textes.variantes[0].corps = "30 % à la réservation.";
  e.catalogue = [{ kind: "formule", actif: true, prix: 900 }];
  return e;
};
const fait = (lignes, etape) => lignes.find((l) => l.etape === etape).fait;

test("une agence neuve du modèle travel planner : étapes dans l'ordre, l'obligatoire à faire", () => {
  const l = calculerEtapes({ entreprises: [neuve()], profils: [{ actif: true }] });
  assert.deepEqual(l.map((x) => x.etape), ["identite", "logo", "paiement", "taxes", "numerotation", "catalogue", "equipe", "essai"]);
  assert.equal(fait(l, "identite"), false, "adresse et coordonnées vides");
  assert.equal(fait(l, "catalogue"), false, "le catalogue d'exemple n'a pas de prix");
  assert.equal(fait(l, "equipe"), false, "une seule personne");
  assert.equal(estPrete(l), false);
  assert.ok(l.every((x) => Object.keys(x).sort().join() === "entite_id,etape,fait,obligatoire"), "aucune donnée métier dans une ligne");
});

test("identité et paiement suivent reglagesIncomplets sans le modifier", () => {
  const e = complete();
  let l = calculerEtapes({ entreprises: [e] });
  assert.equal(fait(l, "identite"), true);
  assert.equal(fait(l, "paiement"), true);
  e.reglages.paiement.texte = "";
  l = calculerEtapes({ entreprises: [e] });
  assert.equal(fait(l, "identite"), true, "le paiement manquant ne touche pas l'identité");
  assert.equal(fait(l, "paiement"), false);
  e.reglages.apparence.qr_image = "qr.png";
  assert.equal(fait(calculerEtapes({ entreprises: [e] }), "paiement"), true, "un QR code suffit, comme dans les réglages");
  // Ancien format des coordonnées, repris par completerReglages.
  const ancien = complete();
  delete ancien.reglages.emetteur.contact;
  ancien.reglages.emetteur.email = "a@b.test";
  assert.equal(fait(calculerEtapes({ entreprises: [ancien] }), "identite"), true);
});

test("transferts : ni paiement ni taxes, le client paie le chauffeur", () => {
  const l = calculerEtapes({ entreprises: [neuve("transfers")] });
  assert.ok(!l.some((x) => x.etape === "paiement" || x.etape === "taxes"));
  assert.ok(l.some((x) => x.etape === "numerotation"));
});

test("étapes humaines, équipe, site, WhatsApp selon l'option, premier document : l'agence passe prête", () => {
  const e = complete();
  const humaines = [{ etape: "taxes", entite_id: E1 }, { etape: "numerotation", entite_id: E1 }];
  let l = calculerEtapes({ entreprises: [e], humaines });
  assert.equal(estPrete(l), false, "il manque le premier document");
  l = calculerEtapes({ entreprises: [e], humaines, documents: 1 });
  assert.equal(estPrete(l), true);
  assert.equal(fait(l, "logo"), false, "le logo est facultatif");
  assert.equal(estPrete(calculerEtapes({ entreprises: [e], humaines: humaines.slice(0, 1), documents: 1 })), false, "numérotation pas confirmée");
  assert.equal(fait(calculerEtapes({ entreprises: [e], humaines, reservations: [{ details: { voucher_fige: {} } }] }), "essai"), true, "un voucher envoyé compte");
  assert.equal(fait(calculerEtapes({ entreprises: [e], humaines, documents: [{ envoye_le: null }] }), "essai"), false, "un brouillon ne compte pas (R381-05)");
  assert.equal(fait(calculerEtapes({ entreprises: [e], humaines, documents: [{ envoye_le: "2026-11-29" }] }), "essai"), true);
  assert.equal(fait(calculerEtapes({ entreprises: [{ ...e, catalogue: [], prestations: [{ actif: true }] }] }), "catalogue"), true, "une prestation active de partenaire compte");
  assert.equal(fait(calculerEtapes({ entreprises: [e], profils: [{ actif: true, super_admin: true }, { actif: false, membre: true }] }), "equipe"), false, "un compte désactivé ne compte pas");
  assert.equal(fait(calculerEtapes({ entreprises: [e], profils: [{ actif: true, super_admin: true }, { actif: true }] }), "equipe"), false, "un compte sans rôle ne compte pas (R381-12)");
  assert.equal(fait(calculerEtapes({ entreprises: [e], profils: [{ actif: true, super_admin: true }, { actif: true, membre: true }] }), "equipe"), true);
  assert.equal(fait(calculerEtapes({ entreprises: [{ ...e, catalogue: [{ kind: "supplement", actif: true, prix: 50 }, { kind: "formule", actif: true, prix: 0 }], prestations: [{ actif: false }] }] }), "catalogue"), false, "supplément seul, prix à 0, prestation inactive (R381-12)");
  assert.ok(!calculerEtapes({ entreprises: [e], demandesSite: 1 }).some((x) => x.etape === "site"), "voyages sur mesure : pas d'écran des demandes, pas d'étape Site (R381-04)");
  const exc = { ...neuve("tour_agency"), publie_site: true };
  assert.equal(fait(calculerEtapes({ entreprises: [exc], demandesSite: 1 }), "site"), true);
  assert.ok(!calculerEtapes({ entreprises: [{ ...exc, publie_site: false }] }).some((x) => x.etape === "site"), "sans site publié, pas d'étape");
  assert.ok(!calculerEtapes({ entreprises: [e] }).some((x) => x.etape === "whatsapp"), "sans l'option, pas d'étape WhatsApp");
  const avecWa = (whatsapp) => calculerEtapes({ entreprises: [e], humaines, documents: 1, options: ["whatsapp"], whatsapp });
  // R381-02 : facultative, le numéro se relie avec l'éditeur ; l'agence devient prête sans lui.
  assert.equal(estPrete(avecWa(null)), true, "option prise, rien de relié : prête quand même");
  assert.equal(fait(avecWa({ numero: "+33600000000" }), "whatsapp"), true);
  assert.equal(fait(avecWa({ numero: "+33600000000", etat_compte: "PARTNER_REMOVED" }), "whatsapp"), false);
  assert.equal(avecWa(null).find((x) => x.etape === "whatsapp").obligatoire, false);
  assert.equal(ETAPES.find((d) => d.etape === "whatsapp").lien, null, "aucun bouton qui ramènerait à l'accueil");
});

test("accueil : l'entreprise active et l'organisation, les autres entreprises comptées à part", () => {
  const lignes = [
    { etape: "identite", entite_id: "a", obligatoire: true, fait: true },
    { etape: "numerotation", entite_id: "a", obligatoire: true, fait: false },
    { etape: "catalogue", entite_id: "a", obligatoire: true, fait: true },
    { etape: "identite", entite_id: "b", obligatoire: true, fait: false },
    { etape: "logo", entite_id: "b", obligatoire: false, fait: false },
    { etape: "essai", entite_id: null, obligatoire: true, fait: false },
    { etape: "pret", entite_id: null, obligatoire: false, fait: false },
    { etape: "liste_masquee", entite_id: null, obligatoire: false, fait: false },
  ];
  const acc = listeAccueil(lignes, { entiteId: "a", partenaires: true });
  assert.deepEqual(acc.etapes.map((x) => x.etape), ["identite", "numerotation", "catalogue", "essai"]);
  assert.equal(acc.faites, 2);
  assert.equal(acc.restantes, 3, "les obligatoires de toute l'organisation");
  assert.equal(acc.autresEntreprises, 1);
  assert.equal(acc.etapes.find((x) => x.etape === "catalogue").lien, "#/partenaires", "avec des partenaires, le catalogue mène à Partenaires");
  assert.equal(acc.etapes.find((x) => x.etape === "numerotation").humaine, true);
  assert.equal(listeVisible(acc), true);
  assert.equal(listeVisible(listeAccueil(lignes.map((l) => (l.etape === "pret" ? { ...l, fait: true } : l)), { entiteId: "a" })), false, "prête : plus de liste");
  assert.equal(listeVisible(listeAccueil(lignes.map((l) => (l.etape === "liste_masquee" ? { ...l, fait: true } : l)), { entiteId: "a" })), false, "masquée : plus de liste");
  assert.equal(listeVisible(listeAccueil([], {})), false, "rien de la base : plus de liste");
});

test("chaque libellé et chaque aide a sa traduction anglaise", () => {
  for (const d of ETAPES) {
    assert.ok(EN[d.libelle], `traduction de « ${d.libelle} »`);
    assert.ok(EN[d.aide], `traduction de « ${d.aide} »`);
  }
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  for (const [, cle] of vue.matchAll(/(?:tr|N_)\("((?:[^"\\]|\\.)+)"/g)) assert.ok(EN[cle], `traduction de « ${cle} »`);
});

test("l'accueil : la liste remplace le bandeau, reglagesIncomplets lu sans être modifié, rien de nommé dans le code", () => {
  const dash = fs.readFileSync(new URL("../src/gestion/js/views/dashboard.mjs", import.meta.url), "utf8");
  assert.match(dash, /zonesMiseEnRoute\(\)/);
  assert.doesNotMatch(dash, /await zonesMiseEnRoute/, "l'accueil n'attend pas la base (R381-07)");
  assert.doesNotMatch(dash, /reglagesIncomplets/, "le bandeau vit dans views/mise-en-route.mjs");
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  assert.match(vue, /Les réglages de \{nom\} ne sont pas terminés/, "le bandeau d'avant est gardé tel quel pour la démo et les autres comptes");
  assert.match(vue, /etat\.store\.mode !== "supabase" \|\| !estSuperAdmin\(\)/, "la démo et les comptes non administrateurs gardent l'accueil d'avant");
  assert.match(vue, /delai = 4000/, "lecture : délai maximal de 4 s");
  assert.match(vue, /delai: 15000/, "écriture : 15 s");
  for (const f of ["../src/gestion/js/mise-en-route-calc.mjs", "../src/gestion/js/views/mise-en-route.mjs", "../docs/gestion/migration-176-mise-en-route.sql"]) {
    const s = fs.readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(s, /Zwald|Lanta|Krabi|Ana[iï]s|Nani|Bangkok|\+66|00000000-0000-0000-0000-00000000a000/i, f);
  }
});

test("une entreprise désactivée ne compte pas ; sans entreprise, jamais prête (comme la base)", () => {
  const e = complete();
  const humaines = [{ etape: "taxes", entite_id: E1 }, { etape: "numerotation", entite_id: E1 }];
  const archivee = { id: "e2", actif: false, reglages: {}, catalogue: [], prestations: [] };
  const l = calculerEtapes({ entreprises: [e, archivee], humaines, documents: 1 });
  assert.ok(!l.some((x) => x.entite_id === "e2"));
  assert.equal(estPrete(l), true);
  assert.equal(estPrete(calculerEtapes({ entreprises: [], documents: 1 })), false);
});

test("R381-01 : tant que taxes ou numérotation restent à confirmer, la liste ne propose pas de se masquer", () => {
  const base = [
    { etape: "taxes", entite_id: "a", obligatoire: true, fait: false },
    { etape: "numerotation", entite_id: "a", obligatoire: true, fait: true },
    { etape: "essai", entite_id: null, obligatoire: true, fait: false },
  ];
  assert.equal(listeAccueil(base, { entiteId: "a" }).humainesRestantes, 1);
  assert.equal(listeAccueil(base.map((l) => ({ ...l, fait: l.etape === "essai" ? false : true })), { entiteId: "a" }).humainesRestantes, 0);
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  assert.match(vue, /await confirmer\(/, "masquer demande une confirmation");
  assert.match(vue, /cocher\("liste_masquee", null, false/, "une ligne réaffiche la liste masquée");
});

test("R381-03 : chaque aide vers Réglages nomme un onglet qui existe dans l'écran Réglages", () => {
  const reglages = fs.readFileSync(new URL("../src/gestion/js/views/reglages.mjs", import.meta.url), "utf8");
  const onglets = [...reglages.matchAll(/\["[a-z]+", (?:taxi \? tr\("[^"]+"\) : )?tr\("([^"]+)"\)\]/g)].map((m) => m[1]);
  for (const d of ETAPES.filter((x) => x.lien === "#/reglages")) {
    const cites = [...d.aide.matchAll(/onglet ([A-ZÉ][^,).]+)/g)].map((m) => m[1].trim());
    assert.ok(cites.length, `l'aide de ${d.etape} nomme un onglet`);
    for (const c of cites) assert.ok(onglets.includes(c), `${d.etape} : onglet « ${c} » introuvable dans ${onglets.join(", ")}`);
  }
});

test("R381-06 : une fois prête, un message unique propose la suite, jusqu'à ce qu'il soit fermé", () => {
  const l = (pret, vu) => [{ etape: "essai", entite_id: null, obligatoire: true, fait: true }, { etape: "pret", entite_id: null, obligatoire: false, fait: pret }, { etape: "pret_vu", entite_id: null, obligatoire: false, fait: vu }];
  assert.equal(messagePret(listeAccueil(l(true, false))), true);
  assert.equal(messagePret(listeAccueil(l(true, true))), false);
  assert.equal(messagePret(listeAccueil(l(false, false))), false);
  assert.deepEqual(listeAccueil(l(true, false)).etapes.map((x) => x.etape), ["essai"], "pret_vu n'est pas une étape affichée");
});

test("R381-09 : noms accessibles par étape, focus rendu, annonce persistante", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  for (const cle of ["Ouvrir : {etape}", "C'est réglé : {etape}", "Annuler : {etape}"]) assert.ok(vue.includes(`tr("${cle}"`), cle);
  assert.match(vue, /id: "annonces-mise-en-route"[^\n]*role: "status"/);
  assert.match(vue, /document\.body\.append\(zone\)/, "la zone d'annonce vit hors des emplacements redessinés");
  assert.ok(vue.includes("(cible || titre)?.focus()"), "focus rendu à la ligne, sinon au titre");
});

test("R381-10 : l'aide Taxes ne promet aucun taux, nomme le champ et dit quoi faire si l'entreprise n'est pas assujettie", () => {
  const d = ETAPES.find((x) => x.etape === "taxes");
  assert.doesNotMatch(d.aide, /taux/i);
  assert.match(d.aide, /Mention de TVA/);
  assert.match(d.aide, /si elle ne l'est pas/);
  assert.ok(!calculerEtapes({ entreprises: [neuve("transfers")] }).some((x) => x.etape === "taxes"), "transferts : aucune facture, pas d'étape Taxes");
});

test("R381-13 : textes sans genre supposé", () => {
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  const calc = fs.readFileSync(new URL("../src/gestion/js/mise-en-route-calc.mjs", import.meta.url), "utf8");
  // Le bandeau des réglages garde son texte d'avant : sa clé anglaise vit dans i18n-en.mjs, que ce lot ne fait qu'étendre (lot L6).
  assert.doesNotMatch(vue.replace('tr("Prévenez l\'administratrice.")', "") + calc, /administratrice|une collègue/);
});

test("R381-14 : le compteur et la phrase parlent des étapes obligatoires affichées", () => {
  const lignes = [
    { etape: "identite", entite_id: "a", obligatoire: true, fait: true },
    { etape: "logo", entite_id: "a", obligatoire: false, fait: false },
    { etape: "numerotation", entite_id: "a", obligatoire: true, fait: false },
    { etape: "identite", entite_id: "b", obligatoire: true, fait: false },
    { etape: "essai", entite_id: null, obligatoire: true, fait: false },
  ];
  const acc = listeAccueil(lignes, { entiteId: "a" });
  assert.deepEqual([acc.obligatoiresFaites, acc.obligatoiresTotal, acc.restantesIci, acc.autresEntreprises, acc.restantes], [1, 3, 2, 1, 3]);
});

// R381-17 : pour chaque modèle (avec et sans site publié, avec et sans l'option WhatsApp), chaque bouton « Ouvrir » mène à une route qui
// existe et à un écran que le modèle a : jamais un retour silencieux à l'accueil.
import { moduleAllume, moduleDeLEcran } from "../src/gestion/js/modules.mjs";
test("R381-17 : chaque lien de la liste ouvre un écran qui existe pour le modèle", () => {
  const app = fs.readFileSync(new URL("../src/gestion/js/app.mjs", import.meta.url), "utf8");
  const routes = [...app.matchAll(/^\s*\[\/(\^#[^\n]*?\$)\/, "([a-z_]+)"/gm)].map((m) => ({ re: new RegExp(m[1]), cle: m[2] }));
  assert.ok(routes.length > 20, "routes lues dans app.mjs");
  for (const modele of ["travel_planner", "tour_agency", "transfers"]) {
    for (const publieSite of [false, true]) {
      for (const options of [[], ["whatsapp"]]) {
        const e = { ...neuve(modele), publie_site: publieSite };
        const contexte = { reglages: e.reglages, publieSite };
        const lignes = calculerEtapes({ entreprises: [e], options });
        const acc = listeAccueil(lignes, { entiteId: E1, partenaires: moduleAllume("partenaires", contexte), site: moduleAllume("demandes_site", contexte) });
        for (const l of acc.etapes.filter((x) => x.lien)) {
          const route = routes.find((r) => r.re.test(l.lien));
          assert.ok(route, `${modele} : ${l.etape} → ${l.lien} sans route`);
          const m = moduleDeLEcran(route.cle);
          assert.ok(!m || moduleAllume(m.id, contexte), `${modele}, site ${publieSite} : ${l.etape} → ${l.lien}, écran « ${route.cle} » absent`);
        }
        assert.equal(lignes.some((x) => x.etape === "site"), modele !== "travel_planner" && publieSite, `${modele}, site ${publieSite} : étape Site`);
      }
    }
  }
});

test("R381-17 : la clé de session lue par la vue est celle de la bibliothèque embarquée", () => {
  const lib = fs.readFileSync(new URL("../src/gestion/vendor/supabase.mjs", import.meta.url), "utf8");
  assert.ok(lib.includes('`sb-${new URL(this.authUrl).hostname.split(".")[0]}-auth-token`'), "supabase-js a changé sa clé de stockage : revoir jeton() dans views/mise-en-route.mjs");
  const vue = fs.readFileSync(new URL("../src/gestion/js/views/mise-en-route.mjs", import.meta.url), "utf8");
  assert.ok(vue.includes('`sb-${new URL(CONFIG.SUPABASE_URL).hostname.split(".")[0]}-auth-token`'));
});
