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
  assert.match(cote, /aFaire\(voirArgent \? rs : resumes\(\), ajd, reglages\(\), \{ fiche: true, facturesARenvoyer: lire\.renvois \}\)\.filter\(\(t\) => t\.type !== "a_rembourser"/);
  assert.match(cote, /const renvoisPermis = !taxi && peut\("documents\.ecrire"\);/, "le droit d'écrire les documents, comme « Renvoyer la facture » de la fiche ; jamais en Taxi");
  assert.match(cote, /const \{ etatEnvoi, factureARenvoyer \} = await import\("\.\/dossier\.mjs"\);/);
  assert.match(lire("src/gestion/js/views/dossier.mjs"), /export \{ etatEnvoi \} from "\.\.\/documents-calc\.mjs";\nexport \{ factureARenvoyer \} from "\.\.\/dossier-resume-calc\.mjs";/);
  assert.equal(EN_AUJOURDHUI["Facture modifiée depuis l'envoi, à renvoyer"], "Invoice changed since it was sent, to resend");
  // Les ajouts de la colonne passent par des modules déjà chargés à la demande ailleurs : aucun import statique neuf (budget du premier écran).
  for (const m of ["messages-calc", "prevenu-hotel-calc", "documents-calc", "dossier-resume-calc"]) assert.doesNotMatch(cote, new RegExp(`^import .*${m}\\.mjs`, "m"), m);
});

test("D16 : les demandes du site dans la palette, chargées à son ouverture, jamais au premier écran", () => {
  const app = lire("src/gestion/js/app.mjs");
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
  assert.equal((fiche.match(/onclick: ecrireWhatsApp/g) || []).length, 2, "en-tête et barre du téléphone");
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
  assert.match(fiche, /const relancerSolde = droit\.finances && !excursions && !taxi && r\.reste > 0 \?/);
  assert.match(fiche, /import\("\.\/messages-dossier\.mjs"\)\.then\(\(m\) => \{\n\s+if \(!m\.soldeEnRetard\(/);
  assert.match(cote, /const relance = \(t\) => listes && agence && voirArgent && \(t\.type === "solde_du" \|\| t\.type === "solde_proche"\) && listes\.soldeEnRetard\(/);
  assert.match(lire("src/gestion/js/views/messages-dossier.mjs"), /^export \{ soldeEnRetard \} from "\.\.\/messages-calc\.mjs";$/m);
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
