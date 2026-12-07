// Assemblage de la refonte (06.12.2026) : les raccords laissés par les lots, branchés après les neuf fusions. D5 (facture à renvoyer dans « À faire »),
// D16 (demandes du site dans la palette « / »), D6 (bouton WhatsApp de la fiche, « Reporter, date à fixer »), D19 et D21 (prévenu par l'hôtel, relance
// du solde), la carte « Amélioration de l'outil » remplacée par Signaler, et les trois contrats entre lots. Les gestes eux-mêmes sont joués dans la démo
// par tests/navigateur/assemblage-raccords.spec.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aFaire } from "../src/gestion/js/calc.mjs";
import { factureARenvoyer } from "../src/gestion/js/dossier-resume-calc.mjs";
import { demandesPourPalette } from "../src/gestion/js/palette-demandes-calc.mjs";
import { EN_AUJOURDHUI } from "../src/gestion/js/i18n-en-aujourdhui.mjs";
import { EN_LISTES } from "../src/gestion/js/i18n-en-listes.mjs";
import { outilsSelonEditrice, AMELIORATION_PAR_SIGNALER, SANS_AMELIORATION, OUTIL_AMELIORATION } from "../supabase/functions/agent/editrice.js";

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const lire = (f) => fs.readFileSync(path.join(RACINE, f), "utf8");

const reglages = { conditions: { acompte_pct: 30, relance_jours: 7, solde_jours: 30 }, devise: "THB", taux: {} };
const resume = (id, statut, extra = {}) => ({ dossier: { id, ref: id, ...extra }, statut, total: 1000, recu: 0, reste: 1000, devise: "THB", client: {} });

test("D5 : une facture partie puis modifiée entre dans « À faire » avec fiche: true, jamais sans, jamais pour un dossier sans suite", () => {
  const rs = [resume("d1", "accepte"), resume("d2", "sans_suite")];
  const docs = [{ id: "f1", dossier_id: "d1", type: "facture" }, { id: "f2", dossier_id: "d2", type: "facture" }];
  assert.equal(aFaire(rs, "2026-12-06", reglages).filter((t) => t.type === "facture_a_renvoyer").length, 0, "éteint par défaut");
  const items = aFaire(rs, "2026-12-06", reglages, { fiche: true, facturesARenvoyer: docs }).filter((t) => t.type === "facture_a_renvoyer");
  assert.deepEqual(items.map((t) => t.document.id), ["f1"]);
  // La facture à renvoyer d'un dossier : la dernière facture envoyée et modifiée depuis, comme la prochaine étape de la fiche.
  const etat = (d) => ({ modifie: d.modifiee });
  assert.equal(factureARenvoyer([{ id: "a", type: "facture", envoye_le: "2026-12-01", modifiee: false }, { id: "b", type: "devis", envoye_le: "2026-12-01", modifiee: true }], etat), null);
  assert.equal(factureARenvoyer([{ id: "a", type: "facture", envoye_le: "2026-12-01", modifiee: true }, { id: "c", type: "facture", envoye_le: null, modifiee: true }], etat).id, "a");
});

test("D5 : la colonne d'Aujourd'hui demande les renvois, ne redit pas un remboursement et lit le calcul sans module neuf", () => {
  const cote = lire("src/gestion/js/views/aujourdhui-cote.mjs");
  assert.match(cote, /aFaire\(voirArgent \? rs : resumes\(\), ajd, reglages\(\), \{ fiche: true, facturesARenvoyer: lire\.renvois \}\)\)/);
  assert.match(cote, /suiviDe\(\)\.filter\(\(t\) => t\.type !== "a_rembourser"/);
  assert.match(cote, /const renvoisPermis = !taxi && peut\("documents\.ecrire"\);/, "le droit d'écrire les documents, comme « Renvoyer la facture » de la fiche ; jamais en Taxi");
  assert.match(cote, /const \{ etatEnvoi, factureARenvoyer \} = await import\("\.\/dossier\.mjs"\);/);
  assert.match(lire("src/gestion/js/views/dossier.mjs"), /export \{ etatEnvoi \} from "\.\.\/documents-calc\.mjs";\nexport \{ factureARenvoyer \} from "\.\.\/dossier-resume-calc\.mjs";/);
  assert.equal(EN_AUJOURDHUI["Facture modifiée depuis l'envoi, à renvoyer"], "Invoice changed since it was sent, to resend");
  // Les ajouts de la colonne passent par des modules déjà chargés à la demande ailleurs : aucun import statique neuf (budget du premier écran).
  for (const m of ["messages-calc", "prevenu-hotel-calc", "documents-calc", "dossier-resume-calc"]) assert.doesNotMatch(cote, new RegExp(`^import .*${m}\\.mjs`, "m"), m);
});

test("D16 : les demandes du site dans la palette, chargées à son ouverture, jamais au premier écran", () => {
  // Refonte fidèle (07.12.2026) : la palette « / » est sortie de app.mjs vers coque-recherche.mjs, chargée à son ouverture.
  assert.doesNotMatch(lire("src/gestion/js/app.mjs"), /^import .*(palette-demandes-calc|demandes-site-calc|coque-recherche)\.mjs/m);
  const app = lire("src/gestion/js/coque-recherche.mjs");
  assert.doesNotMatch(app, /^import .*(palette-demandes-calc|demandes-site-calc)\.mjs/m);
  assert.match(app, /if \(!paletteSite && siteVisible\(\)\)\n\s+Promise\.all\(\[import\("\.\/palette-demandes-calc\.mjs"\), import\("\.\/demandes-site-calc\.mjs"\)\]\)/);
  assert.match(app, /if \(paletteSite && siteVisible\(\)\) \{/);
  const demandes = [
    { id: "1", nom: "Client Essai", produit: "Koh Rok", statut: "classee", created_at: "2026-12-01" },
    { id: "2", nom: "Client Essai", produit: "Koh Rok", statut: "nouvelle", created_at: "2026-11-01" },
    { id: "3", nom: "Autre Personne", produit: "Four Islands", statut: "nouvelle", created_at: "2026-12-02" },
  ];
  assert.deepEqual(demandesPourPalette(demandes, ["rok", "essai"]).map((d) => d.id), ["2", "1"], "mots dans n'importe quel ordre, « à traiter » d'abord");
  assert.deepEqual(demandesPourPalette(demandes, []), []);
});

test("D6 : le bouton WhatsApp de la fiche propose les modèles (plus de lien vide), « Reporter, date à fixer » passe par le même enregistrement", () => {
  const fiche = lire("src/gestion/js/views/dossier.mjs");
  assert.doesNotMatch(fiche, /wa\.me/, "plus de conversation ouverte sans texte");
  assert.match(fiche, /const ecrireWhatsApp = \(\) => import\("\.\/messages\.mjs"\)\.then\(\(m\) => m\.ouvrirModelesWhatsApp\(\{ dossierId: d\.id \}\)\);/);
  assert.equal((fiche.match(/onclick: ecrireWhatsApp/g) || []).length, 1, "un seul bouton WhatsApp, dans la tête de la fiche au téléphone comme au bureau (refonte fidèle, 07.12.2026)");
  const changer = lire("src/gestion/js/views/prestataire.mjs");
  assert.match(changer, /const reportable = !!r\.date_service && modeExcursions\(\);/);
  assert.match(changer, /if \(!\(await sauver\(""\)\)\) \{\n\s+date\.value = avant\.date;\n\s+heure\.value = avant\.heure;/, "un refus (facture partie, confirmation refusée) remet les champs");
  assert.match(changer, /if \(reportEnCours\) return;/, "deux touchers ne reportent qu'une fois");
  assert.match(changer, /toast\(tr\("Reporté, date à fixer\."\), false, \{ action: tr\("Défaire"\), faire: remettre \}\);/, "le report se défait par le même enregistrement");
  assert.match(changer, /await sauver\(tr\("Report défait\."\), courante\(r\)\);/);
  // La raison n'est pas supposée : sans `cle`, le modèle de report vient de l'état du service (sans date) avec la raison « autre ».
  assert.match(changer, /m\.ouvrirModelesWhatsApp\(\{ dossierId: r\.dossier_id, reservationId: r\.id, dateOrigine \}\)/);
  for (const k of ["Reporter, date à fixer", "Reporté, date à fixer.", "Report défait.", "Relancer le solde"]) assert.ok(EN_LISTES[k], k);
  // « Dire ce qui change » seulement quand l'Assistant peut lire le texte.
  assert.match(fiche, /const boutonDire = droit\.dossiers && agentActif\(reglages\(\)\) && peut\("partenaires\.lire"\)/);
});

test("D19 et D21 : pastille et relance par des modules déjà chargés à la demande, relance réservée à qui voit l'argent", () => {
  const fiche = lire("src/gestion/js/views/dossier.mjs");
  const cote = lire("src/gestion/js/views/aujourdhui-cote.mjs");
  assert.match(fiche, /Promise\.all\(\[import\("\.\/voucher-envoi-blocage\.mjs"\), import\("\.\/listes-css\.mjs"\)\]\)/);
  // 07.12.2026 : la relance couvre aussi le devis (sans montant) ; l'acompte et le solde restent réservés à qui voit l'argent.
  assert.match(fiche, /const relancer = !excursions && !taxi && \(r\.statut === "devis_envoye" \|\| \(droit\.finances && r\.reste > 0\)\) \?/);
  assert.match(fiche, /return x && \(x\.type === "devis" \|\| droit\.finances\) \? x : null;/);
  assert.match(cote, /return x && \(x\.type === "devis" \|\| voirArgent\) \? x : null;/);
  assert.match(cote, /const enRetard = \(t\) => !!listes && agence && voirArgent && \(t\.type === "solde_du" \|\| t\.type === "solde_proche"\) && listes\.soldeEnRetard\(/);
  assert.match(lire("src/gestion/js/views/messages-dossier.mjs"), /^export \{ soldeEnRetard, relanceDuDossier, derniereRelance \} from "\.\.\/messages-calc\.mjs";$/m);
});

test("Signaler remplace la carte « Amélioration de l'outil » : l'outil n'est plus envoyé, éditrice comprise ; les demandes faites restent lisibles", () => {
  const outils = [{ name: "proposer_reglage" }, { name: OUTIL_AMELIORATION }];
  for (const editrice of [true, false]) assert.deepEqual(outilsSelonEditrice(outils, editrice).map((o) => o.name), ["proposer_reglage"]);
  assert.match(AMELIORATION_PAR_SIGNALER, /Signaler/);
  assert.match(AMELIORATION_PAR_SIGNALER, /Ce truc ne va pas/);
  assert.match(SANS_AMELIORATION, /support/);
  assert.match(lire("supabase/functions/agent/boucle.js"), /\|\| b\.name === OUTIL_AMELIORATION\) return \{ type: "tool_result"/);
  // La liste « Améliorations demandées » et l'état des cartes déjà envoyées restent dans l'Assistant.
  const agent = lire("src/gestion/js/views/agent.mjs");
  assert.match(agent, /tr\("Améliorations demandées"\)/);
  assert.match(agent, /c\.genre === "amelioration" && c\.statut !== "proposee"/);
});

test("contrats entre lots : G_DIRE et G_ASSISTANT_HISTORIQUE posés par la coque, G_SIGNALER par la porte de Signaler ; une entrée chacun", () => {
  const app = lire("src/gestion/js/app.mjs");
  assert.match(app, /window\.G_DIRE = \{ ouvrir: \(o = \{\}\) => ouvrirDireDepuis\(o \|\| \{\}\) \};/);
  assert.match(app, /window\.G_ASSISTANT_HISTORIQUE = \{ href: ADRESSE_HISTORIQUE \};/);
  assert.equal((app.match(/libelle: tr\("Ce que l'Assistant a fait"\)/g) || []).length, 1);
  assert.match(app, /\.\.\.si\(agentVisible\(\) && historiqueAssistant\(\), \{ href: ADRESSE_HISTORIQUE/);
  assert.match(lire("src/gestion/js/views/agent.mjs"), /window\.G_ASSISTANT_HISTORIQUE = \{ href: "#\/agent\/historique" \};/);
  assert.match(lire("src/gestion/js/retours-porte.mjs"), /window\.G_SIGNALER = \{/);
  const dire = lire("src/gestion/js/dire.mjs");
  assert.equal((dire.match(/tr\("Ce truc ne va pas"\)/g) || []).length, 1);
  assert.match(dire, /window\.G_SIGNALER && typeof window\.G_SIGNALER\.ouvrir === "function"/);
});

// ---- Décisions du 06.12.2026 sur les questions de l'assemblage ------------------------------------------------------------------------------------

test("décision 3 : la langue du message d'annulation suit l'entreprise (matrice : trois entreprises, deux langues de documents)", async () => {
  const { langueMessageEntreprise } = await import("../src/gestion/js/operations-calc.mjs");
  const fiche = await import("../src/gestion/js/annulation-calc.mjs");
  const assistant = await import("../src/gestion/js/agent-annulation-calc.mjs");
  const attendu = { excursions: "en", taxi: "en", sur_mesure: "fr" };
  for (const [fonctionnement, langue] of Object.entries(attendu)) {
    for (const documents of ["fr", "en"]) {
      const regl = { fonctionnement, documents: { langue: documents } };
      assert.equal(langueMessageEntreprise(regl), langue, `${fonctionnement}, documents en ${documents}`);
      const m1 = fiche.messageAnnulation({ langue: langueMessageEntreprise(regl), prenom: "Anna", services: [{ libelle: "Koh Rok", date: "12" }] });
      const m2 = assistant.messageAnnulation({ services: [{ libelle: "Koh Rok", date_service: "2026-12-12" }], client: { prenom: "Anna" }, langue: langueMessageEntreprise(regl) });
      for (const m of [m1, m2]) assert.match(m, langue === "en" ? /^Hello/ : /^Bonjour/, `${fonctionnement}, documents en ${documents}`);
    }
  }
  assert.equal(langueMessageEntreprise(null), "fr", "sans réglage : l'agence");
  for (const f of ["src/gestion/js/views/annuler-services.mjs", "src/gestion/js/views/agent-annulation.mjs"]) assert.match(lire(f), /langueMessageEntreprise\(regl\)/, f);
});

test("décision 4 : aucun message client des modèles listés (D22) ne finit par une signature", async () => {
  for (const f of ["modeles-metier", "demo-anais", "textes-voucher", "textes-voucher-fr"]) {
    const s = lire(`src/gestion/js/${f}.mjs`);
    for (const m of s.matchAll(/"((?:[^"\\]|\\.)*\\n(?:[^"\\]|\\.)*)"/g)) {
      const derniere = m[1].split("\\n").pop();
      assert.doesNotMatch(derniere, /\{entreprise\}|\{ENTREPRISE\}|\{signature\}/, `${f} : « …${derniere.slice(-40)} »`);
    }
  }
  const { texteRappelClient } = await import("../src/gestion/js/rappel-h1-calc.mjs");
  const r = { libelle: "4 Islands", date_service: "2026-12-12", heure_pickup: "08:00", personnes: { adultes: 2 } };
  for (const langue of ["en", "fr"]) assert.doesNotMatch(texteRappelClient(r, { prenom: "Anna", entreprise: "Entreprise Exemple", langue }), /Entreprise Exemple/, langue);
  const { simulerRedaction } = await import("../src/gestion/js/assistant-calc.mjs");
  const faits = { services: [{ libelle: "Koh Rok", prix: 1000 }], total: null, devise: "THB", prenom: "Anna", entreprise: "Entreprise Exemple" };
  for (const langue of ["en", "fr"]) assert.doesNotMatch(simulerRedaction(faits, langue, "Prénom").message, /Entreprise Exemple|Prénom/, langue);
  assert.doesNotMatch(lire("src/gestion/js/agent-demo.mjs"), /Have a nice day, \$\{entreprise\}/);
});

test("décision 5 : l'échéance du solde est la plus proche du départ moins le délai et de l'envoi du carnet ; un carnet daté à venir ne la repousse pas", async () => {
  const { echeanceSolde } = await import("../src/gestion/js/calc.mjs");
  const { soldeEnRetard } = await import("../src/gestion/js/messages-calc.mjs");
  const regl = { fonctionnement: "sur_mesure", conditions: { solde_jours: 30 } };
  assert.deepEqual(echeanceSolde({ date_depart: "2026-12-20", carnet_envoye_le: "2026-12-15" }, regl), { date: "2026-11-20", source: "depart" }, "carnet à venir : le départ moins 30 jours");
  assert.deepEqual(echeanceSolde({ date_depart: "2026-12-20", carnet_envoye_le: "2026-11-10" }, regl), { date: "2026-11-10", source: "carnet" }, "carnet envoyé plus tôt : le carnet");
  assert.deepEqual(echeanceSolde({ carnet_envoye_le: "2026-12-15" }, regl), { date: "2026-12-15", source: "carnet" });
  const resume = { dossier: { id: "d", date_depart: "2026-12-20", carnet_envoye_le: "2026-12-15" }, statut: "acompte", reste: 800, recu: 200, devise: "CHF" };
  const r = soldeEnRetard({ resume, reglages: regl, aujourdhui: "2026-12-06" });
  assert.equal(r.enRetard, true, "en retard depuis le 20 novembre, malgré le carnet daté du 15 décembre");
  assert.equal(r.echeance, "2026-11-20");
});

test("décision 6 : remettre en attente une demande traitée, même règle à l'écran que dans la base (migration 280)", async () => {
  const { refusRouvrir } = await import("../src/gestion/js/demandes-site-suite-calc.mjs");
  const cas = [
    [{ statut: "refusee" }, {}, null],
    [{ statut: "classee" }, {}, null],
    [{ statut: "nouvelle" }, {}, "deja"],
    [{ statut: "confirmee", dossier_id: "x" }, { dossier: { id: "x", annule: false } }, "dossier_actif"],
    [{ statut: "confirmee", dossier_id: "x" }, { dossier: { id: "x", annule: true } }, null],
    [{ statut: "confirmee", dossier_id: "x" }, { dossier: null }, null],
    [{ statut: "refusee" }, { ecrit: false }, "droit"],
    [null, {}, "introuvable"],
  ];
  for (const [d, o, attendu] of cas) assert.equal(refusRouvrir(d, o), attendu, JSON.stringify([d, o]));
  const sql = lire("docs/gestion/migration-280-demande-rouvrir.sql");
  assert.match(sql, /security definer/);
  assert.match(sql, /for update/);
  assert.match(sql, /lit_demandes_site\(d\.entite_id\)/);
  assert.match(sql, /a_permission\(d\.entite_id, 'dossiers\.ecrire'\)/);
});

test("constat 10 : la confirmation de réservation de Taxi se nomme en français dans l'interface française", () => {
  assert.equal(EN_LISTES["Confirmation de réservation"], "Booking confirmation");
  for (const f of ["src/gestion/js/views/point-soir.mjs", "src/gestion/js/views/dossier.mjs", "src/gestion/js/views/champs-voucher.mjs", "src/gestion/js/views/reservations.mjs"])
    assert.doesNotMatch(lire(f), /tr\("Booking confirmation"\)|["'] ?Booking confirmation["'] :|legend", null, "Booking confirmation"/, f);
  assert.match(lire("src/gestion/js/views/point-soir.mjs"), /env\.booking \? tr\("Confirmation de réservation"\)/);
});

test("constat 8 : les commissions de la fin de journée demandent le droit de voir les nets", () => {
  const ps = lire("src/gestion/js/views/point-soir.mjs");
  assert.match(ps, /if \(montre && peut\("partenaires\.nets"\)\)\n\s+cases\.push\(\n\s+chiffre\(tr\("Commissions à recevoir"\)/);
});

// Constat 12 (06.12.2026) : la date sous « Aujourd'hui » est le jour de l'entreprise (jourLocal, son fuseau), jamais celui de l'appareil. Joué dans un
// processus à part, sous des fuseaux d'appareil différents de celui de l'entreprise (UTC, comme la démo « Blue Lagoon Tours »).
test("constat 12 : « Aujourd'hui » écrit le jour du fuseau de l'entreprise, quel que soit celui de l'appareil", async () => {
  const { execFileSync } = await import("node:child_process");
  const script = `const P = await import(${JSON.stringify(path.join(RACINE, "src/gestion/js/defauts-organisation.mjs"))}); const I = await import(${JSON.stringify(path.join(RACINE, "src/gestion/js/i18n.mjs"))});
    const jour = P.jourLocal(P.contexteDe({ fuseau: "UTC" }), new Date("2026-12-06T17:30:00Z")); console.log(JSON.stringify({ jour, longue: I.dateLongue(jour) }));`;
  for (const tz of ["Asia/Bangkok", "Pacific/Kiritimati", "America/Los_Angeles", "UTC"]) {
    const r = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TZ: tz } }).toString());
    assert.deepEqual(r, { jour: "2026-12-06", longue: "Dimanche 6 décembre" }, `appareil en ${tz}`);
  }
  const dash = lire("src/gestion/js/views/dashboard.mjs");
  // Refonte fidèle (07.12.2026) : seule l'Agence dit la date à côté du titre ; elle vient du jour de l'entreprise (memo.ajd = jourLocal()).
  assert.match(dash, /h\("span", \{ class: "aj-date" \}, dateLongue\(memo\.ajd\)\)/);
  assert.match(dash, /const ajd = jourLocal\(\);/);
  assert.doesNotMatch(dash, /dateLongue\(\)/, "aucune date d'appareil à l'écran");
});

// Constat 11 : en français, l'interface dit « confirmation de réservation » ; seuls le document et les messages au client gardent l'anglais.
test("constat 11 : plus de « Booking confirmation » dans un texte d'interface français", () => {
  const fichiers = [];
  const parcourir = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? parcourir(path.join(d, f.name)) : f.name.endsWith(".mjs") && !f.name.startsWith("i18n-en") && fichiers.push(path.join(d, f.name)); };
  parcourir(path.join(RACINE, "src/gestion/js"));
  for (const f of fichiers) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /\b(?:tr|N_)\(\s*"[^"]*Booking confirmation/, path.relative(RACINE, f));
  assert.equal(EN_LISTES["Confirmation de réservation"], "Booking confirmation");
});
