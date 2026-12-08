// tests/gestion-aujourdhui.test.js : garde-fous de l'écran Aujourd'hui refait (06.12.2026), lus dans le code. Le calcul est testé dans gestion-aujourdhui-calc.test.js ;
// le rendu a été joué dans le navigateur (téléphone, bureau, FR et EN, trois entreprises, avec et sans le droit de voir l'argent).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const lire = (f) => fs.readFileSync(`src/gestion/${f}`, "utf8");
const vue = lire("js/views/dashboard.mjs");
const cote = lire("js/views/aujourdhui-cote.mjs");
const css = lire("css/aujourdhui.css");

test("premier écran : l'accueil n'importe pas les gros écrans, ils arrivent à la demande ou après l'affichage", () => {
  const statiques = [...vue.matchAll(/^import .* from "(\.\/[^"]+|\.\.\/[^"]+)";/gm)].map((m) => m[1]);
  for (const lourd of ["./point-soir.mjs", "./reservations.mjs", "./taches.mjs", "./demandes-site.mjs", "./taxi-hier.mjs", "./reservation-rappel.mjs", "./voucher.mjs"]) assert.ok(!statiques.includes(lourd), `${lourd} ne s'importe pas au démarrage`);
  assert.match(vue, /import\("\.\/aujourdhui-cote\.mjs"\)/);
  assert.match(vue, /import\("\.\/point-soir\.mjs"\)/);
  assert.match(vue, /import\("\.\/reservations\.mjs"\)/);
  assert.match(cote, /await import\("\.\/voucher\.mjs"\)/);
  // Les rappels avant le départ (Agence) : leur calcul seul (rappel-h1-calc.mjs), pas l'écran de la réservation.
  assert.match(cote, /from "\.\.\/rappel-h1-calc\.mjs";/);
  assert.doesNotMatch(cote, /^import .* from "\.\/(reservation-rappel|reservations|point-soir|voucher)\.mjs";/m);
});

test("droits : sans le droit de voir l'argent, ni montant, ni geste d'encaissement ; les nets suivent leur propre droit", () => {
  assert.match(vue, /function argentDe\(x, cx\) \{\s*if \(!cx\.voirArgent\) return null;/);
  // un service annulé ne montre que le remboursement dû (Taxi : rien)
  assert.match(vue, /if \(cx\.estTaxi\) \{\s*if \(x\.annule\) return null;/);
  assert.match(vue, /if \(x\.annule\) return null;\n  if \(s\.reste > 0 && ACCEPTE\.has\(s\.statut\)\)/);
  assert.match(vue, /const liste = voirArgent \? resumes\(\) : \[\];/);
  assert.match(vue, /const argent = !cx\.voirArgent \|\| !s \? null/);
  // la colonne : remboursements, encaissements, somme du jour, « À encaisser » seulement avec le droit ; les commissions avec les nets
  assert.match(cote, /const remboursements = voirArgent && !taxi \?/);
  assert.match(cote, /const encaissements = voirArgent && !taxi && excursions \?/);
  assert.match(cote, /if \(excursions && voirArgent && peut\("partenaires\.nets"\)\)/);
  // sans le droit, le suivi des dossiers ne garde que les devis à relancer (aucun montant dans leur phrase)
  // Sans le droit de voir l'argent : les devis à relancer et, raccord D5 de l'assemblage, la facture à renvoyer (sa phrase ne dit aucun montant).
  assert.match(cote, /\(voirArgent \|\| t\.type === "devis_relance" \|\| t\.type === "facture_a_renvoyer"\)/);
  assert.match(cote, /if \(item\.type === "facture_a_renvoyer"\) return tr\("Facture modifiée depuis l'envoi, à renvoyer"\);/);
  assert.match(cote, /bouton: ecrireArgent \? tr\("Rembourser"\) : tr\("Ouvrir"\)/);
  assert.match(cote, /bouton: ecrireArgent \? tr\("Encaisser"\) : tr\("Ouvrir"\)/);
  assert.match(vue, /s\.statut === "solde"/);
  assert.match(cote, /if \(!voirArgent \|\| taxi\) return null;/);
  assert.match(cote, /if \(voirArgent && !taxi\) paiementsPeriode/);
  // un geste d'écriture demande aussi le droit d'écrire un paiement
  assert.match(vue, /ecrireArgent: voirArgent && peut\("paiements\.ecrire"\)/);
});

test("règles du métier : l'encaissement mène à la fenêtre du dossier, aucun champ de montant n'est créé, aucun message ne part sans geste", () => {
  assert.match(vue, /href: `#\/dossier\/\$\{r\.dossier_id\}\?paiement=1`|const lien = `#\/dossier\/\$\{r\.dossier_id\}\?paiement=1`/);
  assert.doesNotMatch(vue + cote, /type: "number"|inputmode|entreeMontant|lireMontant/);
  // WhatsApp : le message s'ouvre d'un geste, avec la confirmation d'un nouvel envoi pour demain ; Appeler et WhatsApp mesurent 44 px
  assert.match(vue, /onclick: async \(\) => \{\s*const \[reservations, soir\] = await Promise\.all/);
  assert.match(css, /\.aj-contact \{[^}]*width: 44px; min-width: 44px; height: 44px; min-height: 44px;/);
});

test("feuille : annoncée par index.html, regroupée par le build, aucun défilement horizontal, texte d'au moins 12 px", () => {
  assert.match(lire("index.html"), /<link rel="stylesheet" href="css\/aujourdhui\.css">/);
  assert.match(fs.readFileSync("scripts/regrouper-gestion.cjs", "utf8"), /nomsFeuilles/);
  assert.doesNotMatch(css, /overflow-x\s*:\s*(auto|scroll)/);
  for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 12, `texte de ${m[1]} px`);
  // la bande des jours reste à 44 px de large au minimum, et passe sur deux lignes plutôt que de défiler
  assert.match(css, /\.aj-bande \{ display: grid; grid-template-columns: repeat\(7, minmax\(0, 1fr\)\) minmax\(0, 1\.5fr\);/);
  assert.match(css, /@container aj \(max-width: 341px\) \{ \.aj-bande \{ grid-template-columns: repeat\(7, minmax\(0, 1fr\)\); \} \.aj-semaine-bt \{ grid-column: 1 \/ -1; min-height: 44px;/);
});

test("Secret et Taxi (relevé d'usage du 07.12.2026) : ni envois à faire, ni rappels, ni avis, ni point du soir sur l'écran ; l'Agence garde les siens", () => {
  // La ligne d'un départ dit ce qui manque au départ lui-même.
  assert.match(vue, /if \(venir && !r\.heure_pickup\) l\.push\(tr\("Heure à préciser"\)\);\s*if \(venir && !r\.lieu_pickup\) l\.push\(tr\("Lieu à préciser"\)\);\s*if \(cx\.estTaxi\) return l;/);
  assert.doesNotMatch(vue, /Confirmation à envoyer|sectionPointSoir|pointSoirVisible|aj-rappel/);
  // Aucune facture à envoyer, et les dossiers ne se chargent plus un par un pour en chercher.
  assert.doesNotMatch(cote, /Facture à envoyer|chargerDossier|aMarquerEnvoye/);
  // Un voucher ne revient que s'il a changé depuis son envoi.
  assert.match(cote, /envoisAFaire\(ids\.flatMap\(\(id\) => vouchersDuDossier\(id\)\), jours\)\.filter\(\(x\) => x\.envoi && x\.envoi\.modifie && /);
  // Rappels, avis et « Préparé pour vous » : l'Agence seulement.
  assert.match(cote, /const rappels = agence && reservationsActives \? C\.rappelsDeDemain\(/);
  assert.match(cote, /if \(agence && reservationsActives\) \{\s*noterRappels\(\);/);
  assert.match(cote, /if \(!agence \|\| !reservationsActives\) return \{ lignes: \[\], n: 0 \};/);
  assert.match(cote, /if \(!agence\) return null;/);
  // « À encaisser » : chez Secret et Taxi, seulement s'il reste vraiment quelque chose.
  assert.match(cote, /if \(agence \|\| dus\.length\) noeuds\.push\(h\("a", \{ class: "aj-a-encaisser"/);
});

test("état : le jour choisi et l'onglet survivent à un aller-retour, un autre jour repart d'aujourd'hui", () => {
  assert.match(vue, /if \(memoire\.depuis !== memo\.ajd\) Object\.assign\(memoire, \{ jour: null, onglet: "jour"/);
  assert.match(vue, /memoire\.jour = jour === c\.ajd \? null : jour;/);
  // l'heure se rafraîchit chaque minute
  assert.match(vue, /\}, 60000\);/);
});
