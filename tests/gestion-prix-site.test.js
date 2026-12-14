// « Prix du site » (migration 330) : la logique de l'écran (prix-site-calc.mjs), la démonstration (mêmes règles que la base) et le branchement
// dans l'outil. La base est vérifiée par docs/gestion/verif-prix-du-site.mjs ; l'écran dans un navigateur par tests/navigateur/prix-site.spec.mjs.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  lireListe, composer, comptes, enAttente, bloquees, revue, passeFiltre, passeRecherche, montantSaisi, tropLoin, etatBuild, lireErreur,
  texteAutomatique, montantsPermis, montantsCites, prixAppel, debutPeriode, citeMontant, raisonPhrase, raisonSaisie, tarifDe, refuseParLeSite,
} from "../src/gestion/js/prix-site-calc.mjs";
import { lireMontant } from "../src/gestion/js/montant-calc.mjs";

const source = (f) => fs.readFileSync(new URL(`../src/gestion/js/${f}`, import.meta.url), "utf8");
const ligne = (cle, montant, extra = {}) => {
  const [, option, nom] = cle.split("|");
  return { cle, option, ligne: nom, montant, about: false, mode: "fichier", montant_fichier: montant, prestation: `t-${cle}`, ...extra };
};
const listeBrute = (lignes, phrases = [], extra = {}) => ({ version: 1, monnaie: "THB", construit_le: "2026-12-10T08:00:00Z", publication: null, pages: [{ id: "ile", marque: "secret", nom: "Île test", url: "/tours/ile/", appel: lignes[0].cle, lignes, phrases }], ...extra });
const tarifs = (liste, prix = {}) => new Map(liste.pages.flatMap((p) => p.lignes).filter((l) => l.prestation).map((l) => [l.prestation, { prix: l.montantFichier, actif: true, libelle: l.option, partenaire: "Bateaux démo", entiteId: "e", partenaireId: "p", ...(prix[l.cle] || {}) }]));
const etatVide = (extra = {}) => ({ rev: 0, publication: null, choix: [], phrases: [], historique: [], ...extra });
const choix = (cle, mode, montant = null, extra = {}) => ({ cle, mode, montant, about: false, version: 1, vu_gestion: montant, vu_actif: true, le: "2026-12-10T08:00:00Z", par: "Nina", ...extra });
const A = "ile|Join-in|Adult", E = "ile|Join-in|Child", P = "ile|Privé|Boat";
const PHRASES = [
  { id: "ile#meta", ou: "meta", texte: "Island trip, lunch included. From 1,000 THB.", cles: [A] },
  { id: "ile#faq", ou: "faq", texte: "Adults 1,000 THB, children 700 THB. A private boat costs 6500 THB.", cles: [A, E, P] },
];
const composeDe = (etat = etatVide(), prix = {}, lignes = [ligne(A, 1000), ligne(E, 700), ligne(P, 6500)], phrases = PHRASES) => {
  const { liste } = lireListe(listeBrute(lignes, phrases));
  return composer({ liste, etat, tarifs: tarifs(liste, prix) });
};
const trouve = (vue, cle) => vue.parCle.get(cle);

test("liste du site : illisible, autre version, lignes mal formées écartées, clé en double comptée une fois", () => {
  for (const x of [null, "", 3, {}, { version: 1 }, { version: 1, pages: [] }, { version: 1, pages: [{ lignes: [{ montant: 1 }] }] }]) assert.equal(lireListe(x).erreur, "illisible", JSON.stringify(x));
  assert.equal(lireListe({ version: 2, pages: [] }).erreur, "version");
  const { liste } = lireListe(listeBrute([ligne(A, 1000), ligne(A, 900), { cle: "sans barre" }, null, ligne(E, 0)]));
  assert.deepEqual(liste.pages[0].lignes.map((l) => [l.cle, l.montant]), [[A, 1000], [E, null]]);
  const ancienne = lireListe(listeBrute([{ cle: A, option: "o", ligne: "l", montant: 1000 }])).liste.pages[0].lignes[0];
  assert.equal(ancienne.montantFichier, 1000, "sans montant_fichier ni mode : le montant montré est celui des fichiers");
  assert.equal(ancienne.mode, "fichier");
});

test("sans choix : le bouton suit les fichiers ; un écart avec Gestion est à regarder, une ligne sans tarif ne l'est pas", () => {
  const vue = composeDe(etatVide(), { [E]: { prix: 800 } }, [ligne(A, 1000), ligne(E, 700), ligne(P, 6500, { prestation: null })]);
  assert.equal(trouve(vue, A).bouton, "gestion");
  assert.equal(trouve(vue, A).alerte, null);
  assert.equal(trouve(vue, E).bouton, null, "personne n'a choisi : aucun bouton enfoncé sur un écart");
  assert.equal(trouve(vue, E).alerte, "ecart");
  assert.equal(trouve(vue, P).tarif.etat, "non_relie");
  assert.equal(trouve(vue, P).alerte, null);
  assert.deepEqual(comptes(vue), { regarder: 1, ecarts: 1, sansprix: 0, tout: 3 });
  assert.equal(enAttente(vue).n, 0);
});

test("un tarif « About » : Gestion donnerait un prix exact, le bouton enfoncé est « Autre »", () => {
  const vue = composeDe(etatVide(), {}, [ligne("taxi|aeroport|from", 2300, { about: true })], []);
  assert.equal(vue.lignes[0].bouton, "autre");
  assert.equal(vue.lignes[0].ecart, false);
});

test("un choix fait ne se resignale que si Gestion a changé depuis", () => {
  const garde = etatVide({ choix: [choix(A, "autre", 1000, { vu_gestion: 1100 })] });
  assert.equal(trouve(composeDe(garde, { [A]: { prix: 1100 } }), A).alerte, null, "« Garder » tient");
  assert.equal(trouve(composeDe(garde, { [A]: { prix: 1200 } }), A).alerte, "ecart", "Gestion a encore changé");
  assert.equal(trouve(composeDe(garde, { [A]: { prix: 1000 } }), A).alerte, null, "plus d'écart");
});

test("tarif désactivé, effacé ou sans prix : à regarder, et « Laisser en vente » le fait taire", () => {
  assert.equal(trouve(composeDe(etatVide(), { [A]: { actif: false } }), A).alerte, "inactif");
  const efface = composeDe(etatVide(), {}, [ligne(A, 1000)], []);
  efface.parCle.get(A);
  const { liste } = lireListe(listeBrute([ligne(A, 1000)]));
  assert.equal(composer({ liste, etat: etatVide(), tarifs: new Map() }).lignes[0].alerte, "efface");
  assert.equal(trouve(composeDe(etatVide(), { [A]: { prix: null } }), A).alerte, "sans_prix");
  const laisse = etatVide({ choix: [choix(A, "autre", 1000, { vu_actif: false })] });
  assert.equal(trouve(composeDe(laisse, { [A]: { actif: false } }), A).alerte, null);
  assert.equal(trouve(composeDe(etatVide({ choix: [choix(A, "masque")] }), { [A]: { actif: false } }), A).alerte, null, "retirée du site : rien à signaler");
  assert.equal(tarifDe("x", new Map([["x", { prix: "0", actif: true }]])).etat, "sans_prix");
});

test("à publier : le brouillon contre le publié, pas contre le site en retard", () => {
  const publication = { id: "p1", le: "2026-12-10T08:00:00Z", lignes: { [A]: { mode: "autre", montant: 1100, about: false } }, phrases: {} };
  // Le site n'a pas encore fini sa construction : sa liste montre encore 1 000.
  const vue = composeDe(etatVide({ publication, choix: [choix(A, "autre", 1100)] }), { [A]: { prix: 1100 } });
  assert.equal(trouve(vue, A).attente, false);
  assert.deepEqual(trouve(vue, A).site, { t: "prix", montant: 1000, about: false });
  assert.equal(enAttente(vue).n, 0);
});

test("un choix « Gestion » dont le tarif a bougé ou s'est éteint bloque la publication", () => {
  const etat = etatVide({ choix: [choix(A, "gestion", 1100)] });
  assert.equal(trouve(composeDe(etat, { [A]: { prix: 1200 } }), A).bloque, "tarif_bouge");
  assert.equal(trouve(composeDe(etat, { [A]: { prix: 1100, actif: false } }), A).bloque, "tarif_inactif");
  assert.equal(trouve(composeDe(etat, { [A]: { prix: 1100 } }), A).bloque, null);
  const publie = etatVide({ choix: [choix(A, "gestion", 1100)], publication: { id: "p", le: "2026-12-10T08:00:00Z", lignes: { [A]: { mode: "gestion", montant: 1100, about: false } }, phrases: {} } });
  const vue = composeDe(publie, { [A]: { prix: 1200 } });
  assert.equal(trouve(vue, A).bloque, null, "déjà publié et inchangé : il garde son montant");
  assert.equal(trouve(vue, A).alerte, "ecart");
  assert.equal(bloquees(vue).length, 0);
});

test("revue : prix d'appel, option qui perd toutes ses lignes, page sans prix", () => {
  const vue = composeDe(etatVide({ choix: [choix(A, "masque"), choix(E, "masque")] }), {}, [ligne(A, 1000), ligne(E, 700), ligne(P, 6500)], []);
  const genres = revue(vue).avertissements.map((a) => a.genre + (a.option || ""));
  assert.deepEqual(genres, ["optionJoin-in", "appel"], "le site prend la première autre ligne adulte");
  assert.deepEqual(revue(composeDe(etatVide({ choix: [choix(A, "autre", 1100)] }))).avertissements.map((a) => [a.genre, a.avant, a.apres]), [["appel", 1000, 1100]]);
});

test("revue : les phrases suivent les montants, celles dont le montant disparaît sont à réécrire", () => {
  const monte = revue(composeDe(etatVide({ choix: [choix(A, "autre", 1100)] })));
  assert.deepEqual(monte.suivent.map((f) => [f.id, f.morceaux.map((m) => m.t).join("")]), [
    ["ile#meta", "Island trip, lunch included. From 1,100 THB."],
    ["ile#faq", "Adults 1,100 THB, children 700 THB. A private boat costs 6500 THB."],
  ]);
  assert.deepEqual(monte.suivent[0].morceaux.filter((m) => m.neuf).map((m) => m.t), ["1,100"]);
  assert.equal(monte.requises.length, 0);

  const disparu = composeDe(etatVide({ choix: [choix(E, "demande")] }));
  const r = revue(disparu);
  assert.deepEqual(r.requises, ["ile#faq"]);
  assert.deepEqual(r.aReecrire.map((f) => [f.id, f.raison]), [["ile#faq", "vide"]]);
  assert.equal(r.manquantes.length, 1);
  assert.equal(trouve(disparu, E).phraseAFaire, true);
  assert.ok(passeFiltre(trouve(disparu, E), "regarder"));

  const encore = composeDe(etatVide({ choix: [choix(E, "demande")], phrases: [{ id: "ile#faq", texte: "Adults 1,000 THB, children 700 THB.", source: PHRASES[1].texte, version: 2 }] }));
  assert.equal(revue(encore).manquantes[0].raison, "montant", "la phrase cite encore le montant retiré");
  const perimee = composeDe(etatVide({ choix: [choix(E, "demande")], phrases: [{ id: "ile#faq", texte: "Adults 1,000 THB.", source: "ancien texte 700", version: 2 }] }));
  assert.equal(revue(perimee).manquantes[0].raison, "perimee");
  const bonne = composeDe(etatVide({ choix: [choix(E, "demande")], phrases: [{ id: "ile#faq", texte: "Adults 1,000 THB, children on request.", source: PHRASES[1].texte, version: 2 }] }));
  assert.equal(revue(bonne).manquantes.length, 0);
  assert.equal(trouve(bonne, E).phraseAFaire, false);
});

test("une phrase publiée puis corrigée compte comme un changement à publier, une fois", () => {
  const publication = { id: "p", le: "2026-12-10T08:00:00Z", lignes: { [E]: { mode: "demande", montant: null, about: false } }, phrases: { "ile#faq": { texte: "Children: on request.", source: PHRASES[1].texte } } };
  const etat = (texte) => etatVide({ publication, choix: [choix(E, "demande")], phrases: [{ id: "ile#faq", texte, source: PHRASES[1].texte, version: 3 }] });
  assert.equal(enAttente(composeDe(etat("Children: on request."))).n, 0);
  const corrige = composeDe(etat("Children: ask us."));
  assert.equal(enAttente(corrige).n, 1);
  assert.equal(revue(corrige).changements.length, 0);
  assert.equal(revue(corrige).aReecrire.length, 1);
});

test("une réécriture que le site écarterait bloque ; écartée après construction, elle se signale", () => {
  assert.equal(refuseParLeSite("Discover our paradise"), "Discover");
  assert.equal(refuseParLeSite("Discover Basic Diver course"), "");
  assert.equal(refuseParLeSite("Price on request."), "");
  const f = { texte: "From 700 THB." };
  const b = (texte) => ({ texte, source: f.texte });
  assert.equal(raisonPhrase(f, b("Book now, price on request."), [700]), "refusee");
  assert.equal(raisonPhrase(f, b("<b>Price on request</b>"), [700]), "refusee");
  assert.equal(raisonPhrase(f, b("x".repeat(1001)), [700]), "longue");
  const publication = { id: "p", le: "2026-12-10T08:00:00Z", lignes: { [E]: { mode: "demande", montant: null, about: false } }, phrases: { "ile#faq": { texte: "Children: on request.", source: PHRASES[1].texte } } };
  const etat = etatVide({ publication, choix: [choix(E, "demande")], phrases: [{ id: "ile#faq", texte: "Children: on request.", source: PHRASES[1].texte, version: 3 }] });
  const phrases = (publie) => [{ ...PHRASES[1], texte_publie: publie }];
  const compose = (publie, construite) => {
    const { liste } = lireListe(listeBrute([ligne(A, 1000), ligne(E, 700), ligne(P, 6500)], phrases(publie), { publication: construite }));
    return composer({ liste, etat, tarifs: tarifs(liste) });
  };
  assert.equal(revue(compose("", null)).manquantes.length, 0, "pas encore construit : rien à dire");
  assert.equal(revue(compose("Children: on request.", "p")).manquantes.length, 0);
  // Écartée après construction : la ligne est à regarder, mais le reste se publie quand même.
  const ecartee = compose("", "p");
  assert.equal(revue(ecartee).manquantes.length, 0);
  assert.equal(ecartee.phrases[0].ecartee, true);
  assert.equal(trouve(ecartee, E).phraseEcartee, true);
  assert.equal(revue(ecartee).aReecrire.length, 1);
});

test("toute la page retirée : un seul avertissement, le site la garde", () => {
  const tout = composeDe(etatVide({ choix: [choix(A, "masque"), choix(E, "masque"), choix(P, "masque")] }), {}, undefined, []);
  assert.deepEqual(revue(tout).avertissements.map((a) => a.genre), ["page", "appel_disparait"]);
});

test("lignes disparues du site : gardées à part, avec leur choix", () => {
  const vue = composeDe(etatVide({ choix: [choix("ancienne|o|l", "autre", 500)] }));
  assert.deepEqual(vue.disparues.map((d) => d.cle), ["ancienne|o|l"]);
  assert.equal(bloquees(vue).length, 0);
  // Un choix « Gestion » resté sur une ligne disparue, au tarif qui a bougé : « Publier » serait refusé, l'écran le dit.
  const perdu = composeDe(etatVide({ choix: [choix("ancienne|o|l", "gestion", 500, { prestation: "t-parti" })] }));
  assert.deepEqual(bloquees(perdu).map((d) => d.cle), ["ancienne|o|l"]);
});

test("recherche et filtres", () => {
  const vue = composeDe();
  assert.ok(passeRecherche(trouve(vue, A), "île"));
  assert.ok(passeRecherche(trouve(vue, A), "BATEAUX"));
  assert.ok(!passeRecherche(trouve(vue, A), "boat"));
  assert.ok(passeRecherche(trouve(vue, P), "boat"));
});

// ---------- Les constats de l'essai de bout en bout du 11.12.2026 ----------
const BATEAU = "ile|Privé|1 to 4 people, the boat", PLUS = "ile|Privé|Each extra adult";
const TOTAL = { id: "ile#note", ou: "option", texte: "Each extra adult adds 1,400 THB, so 5 adults pay 8,400 THB.", cles: [PLUS, BATEAU], montants: [{ valeur: 1400, termes: [[PLUS, 1]] }, { valeur: 8400, termes: [[BATEAU, 1], [PLUS, 1]] }] };

test("E-02 : une réécriture qui cite un montant que la page ne montre plus bloque ; les lignes remises en vente la laissent", () => {
  const meta = { id: "ile#meta", ou: "meta", texte: "From 1,000 THB, or 700 THB for a child.", cles: [A, E] };
  const garde = (texte) => ({ id: "ile#meta", texte, source: meta.texte, version: 2 });
  const vue = composeDe(etatVide({ choix: [choix(E, "demande"), choix(A, "autre", 1200)], phrases: [garde("From 1,000 THB with lunch.")] }), {}, undefined, [meta]);
  const f = vue.phrases[0];
  assert.deepEqual([f.requise, f.raison], [true, "montant"]);
  assert.equal(raisonSaisie(f, "From 1,200 THB with lunch."), null);
  assert.equal(raisonSaisie(f, "From THB 1,150."), "montant");
  assert.equal(trouve(vue, E).phraseAFaire, true);
  const publication = { id: "p", le: "2026-12-10T08:00:00Z", lignes: { [E]: { mode: "demande", montant: null, about: false } }, phrases: { "ile#meta": { texte: "From 1,000 THB.", source: meta.texte } } };
  const remise = revue(composeDe(etatVide({ publication, phrases: [garde("From 1,000 THB.")] }), {}, undefined, [meta]));
  assert.deepEqual([remise.requises, remise.suivent.map((x) => x.abandonnee)], [[], []], "le site montre déjà ce texte : rien à dire");
  assert.deepEqual(montantsCites("1,400 or 1,600 THB, ฿200, 300 baht", "THB"), [1400, 1600, 200, 300]);
  assert.deepEqual(montantsCites("1,400 THB", ""), [], "sans monnaie annoncée, rien n'est deviné");
});

test("E-03 : les totaux d'une phrase suivent comme sur le site", () => {
  const lignes = [ligne(BATEAU, 7000), ligne(PLUS, 1400)];
  const vue = composeDe(etatVide({ choix: [choix(BATEAU, "autre", 7500), choix(PLUS, "autre", 1550)] }), {}, lignes, [TOTAL]);
  assert.equal(revue(vue).suivent[0].morceaux.map((m) => m.t).join(""), "Each extra adult adds 1,550 THB, so 5 adults pay 9,050 THB.");
  assert.deepEqual([...montantsPermis(vue.phrases[0], vue.parCle)].sort((a, b) => a - b), [1550, 7500, 9050]);
});

test("une phrase que le site retirerait (montant disparu, deux montants devenus égaux) est à réécrire", () => {
  const p = { id: "ile#meta", ou: "meta", texte: "Adults 1,000 THB, children 700 THB. Lunch included.", cles: [A, E] };
  const egaux = composeDe(etatVide({ choix: [choix(E, "autre", 1000)] }), {}, undefined, [p]);
  assert.equal(egaux.phrases[0].auto.texte, "Lunch included.");
  assert.equal(revue(egaux).manquantes[0].raison, "vide");
});

test("E-05 : les tournures annoncées par le site sont refusées avant de publier, espaces doubles compris", () => {
  const { liste } = lireListe(listeBrute([ligne(A, 1000)], [], { refus: [["in Koh Lanta", "\\bin Koh Lanta\\b", "i"], ["cassé", "(", ""], null] }));
  assert.equal(liste.refus.length, 1);
  assert.equal(refuseParLeSite("Karts in  Koh Lanta", liste.refus), "in Koh Lanta");
  assert.equal(refuseParLeSite("Karts on the island", liste.refus), "");
});

test("E-06 : retirer le tarif adulte laisse l'enfant seul, l'écran le dit", () => {
  const vue = composeDe(etatVide({ choix: [choix(A, "masque")] }), {}, [ligne(A, 1000), ligne(E, 700, { appel_possible: false }), ligne(P, 6500)], []);
  const a = revue(vue).avertissements.find((x) => x.genre === "enfant_seul");
  assert.deepEqual([a.option, a.lignes.map((l) => l.cle)], ["Join-in", [E]]);
});

test("E-07 : un seul avertissement de prix d'appel par page, avec le nouveau prix, et les changements groupés", () => {
  const vue = composeDe(etatVide({ choix: [choix(A, "demande"), choix(E, "autre", 800)] }), {}, [ligne(A, 1000), ligne(E, 700, { appel_possible: false }), ligne(P, 6500)], []);
  const r = revue(vue);
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0].changements.length, 2);
  assert.deepEqual(r.avertissements.filter((a) => a.genre.startsWith("appel")).map((a) => [a.genre, a.avant, a.apres]), [["appel", 1000, 6500]]);
  assert.equal(prixAppel({ appel: null, lignes: [] }, "affiche"), null);
});

test("E-11 : la recherche prend chaque mot ; une ligne qui n'a jamais eu de tarif chiffré n'alerte pas ; l'autre tarif d'une ligne se voit", () => {
  const vue = composeDe();
  assert.ok(passeRecherche(trouve(vue, P), "boat île"));
  assert.ok(!passeRecherche(trouve(vue, P), "boat montagne"));
  assert.equal(composeDe(etatVide(), { [A]: { prix: null } }, [ligne(A, 5000, { about: true })], []).lignes[0].alerte, null);
  const { liste } = lireListe(listeBrute([ligne(A, 1000, { aussi: ["t-soir"] })]));
  const t = tarifs(liste);
  t.set("t-soir", { prix: 1200, actif: true, libelle: "Soir" });
  const l = composer({ liste, etat: etatVide(), tarifs: t }).lignes[0];
  assert.deepEqual([l.ecart, l.aussiDiff.map((x) => [x.libelle, x.prix])], [true, [["Soir", 1200]]]);
});

// ---------- Tarif à périodes ----------
const HAUTE = { id: "h", nom: "Haute saison", du: "12-20", au: "01-10", annuel: true, prix: 1300 };
const enSaison = (etat, ajd, montant = 1000) => {
  const { liste } = lireListe(listeBrute([ligne(A, montant)]));
  return composer({ liste, etat, tarifs: tarifs(liste, { [A]: { prix: 1000, details: { saisons: [HAUTE] } } }), ajd }).lignes[0];
};

test("tarif à périodes : « Gestion » publie le prix habituel, la période en cours se signale puis se répond", () => {
  assert.equal(enSaison(etatVide(), "2026-12-14").alerte, null);
  const l = enSaison(etatVide(), "2026-12-22");
  assert.deepEqual([l.alerte, l.courant, l.tarif.prix, l.periode.nom], ["saison", 1300, 1000, "Haute saison"]);
  // Choisi avant la période : à regarder. Répondu pendant la période : plus rien.
  const avant = etatVide({ choix: [choix(A, "gestion", 1000, { le: "2026-12-01T05:00:00Z" })] });
  assert.equal(enSaison(avant, "2026-12-22").alerte, "saison");
  const pendant = etatVide({ choix: [choix(A, "autre", 1000, { le: "2026-12-21T05:00:00Z" })] });
  assert.equal(enSaison(pendant, "2027-01-05").alerte, null);
  assert.equal(debutPeriode(HAUTE, "2027-01-05"), "2026-12-20");
});

test("tarif à périodes : un prix de période resté après elle se signale", () => {
  const etat = etatVide({ choix: [choix(A, "autre", 1300, { vu_gestion: 1000, le: "2026-12-22T05:00:00Z" })] });
  assert.equal(enSaison(etat, "2026-12-30", 1300).alerte, null);
  const apres = enSaison(etat, "2027-02-01", 1300);
  assert.deepEqual([apres.alerte, apres.periodeFinie.nom, apres.courant], ["saison_finie", "Haute saison", 1000]);
});

test("montants : jamais ambigu, entier et plus grand que zéro", () => {
  const lu = (t) => montantSaisi(t, lireMontant);
  assert.deepEqual(lu("1800"), { valeur: 1800 });
  assert.deepEqual(lu("1.800"), { valeur: 1800 });
  assert.deepEqual(lu("1,800"), { valeur: 1800 });
  assert.deepEqual(lu("1 800"), { valeur: 1800 });
  assert.deepEqual(lu("1’800"), { valeur: 1800 });
  assert.equal(lu("12,5").erreur, "entier");
  assert.equal(lu("1800.50").erreur, "entier");
  assert.equal(lu("0").erreur, "zero");
  assert.equal(lu("-5").erreur, "negatif");
  assert.equal(lu("abc").erreur, "illisible");
  assert.equal(lu("").erreur, "vide");
  assert.equal(lu("20000000").erreur, "trop_grand");
  assert.ok(tropLoin(2001, 1000) && tropLoin(499, 1000));
  assert.ok(!tropLoin(2000, 1000) && !tropLoin(500, 1000) && !tropLoin(5, null));
});

test("montants dans une phrase : tous les séparateurs, jamais un morceau d'un autre nombre, un seul passage", () => {
  for (const t of ["From 1000 THB", "From 1,000 THB.", "1’000 baht", "1 000 THB", "(1.000)"]) assert.ok(citeMontant(t, 1000), t);
  for (const t of ["11,000 THB", "1,000,000", "10000", "21000", "1,0001"]) assert.ok(!citeMontant(t, 1000), t);
  const dire = (texte, ...paires) => {
    const lignes = new Map(paires.map(([avant, apres], i) => [`c${i}`, { cle: `c${i}`, montantFichier: avant, affiche: { t: "prix", montant: apres } }]));
    return texteAutomatique({ texte, cles: [...lignes.keys()], monnaie: "THB" }, lignes).texte;
  };
  assert.equal(dire("1,000 THB or 1,100 THB", [1000, 1100], [1100, 1200]), "1,100 THB or 1,200 THB", "un montant remplacé n'est pas remplacé une seconde fois");
  assert.equal(dire("From 1000 THB", [1000, 1250]), "From 1,250 THB", "écrit comme le site l'écrit");
  assert.equal(dire("1,000 THB", [1000, 1000], [1000, 900]), "1,000 THB", "la première ligne qui porte le montant décide");
  assert.equal(raisonPhrase({ texte: "a 700" }, { texte: "a 700 ", source: "a 700" }, [700]), "vide", "inchangée");
});

test("construction du site : en ligne, en cours, en retard", () => {
  const publication = { id: "p2", le: "2026-12-10T08:00:00Z", demande_le: "2026-12-10T08:00:00Z" };
  const t = Date.parse(publication.le);
  assert.equal(etatBuild({ publication, liste: { publication: "p2" }, maintenant: t + 99 * 60000 }), "en_ligne");
  assert.equal(etatBuild({ publication, liste: { publication: "p1" }, maintenant: t + 60000 }), "construit");
  assert.equal(etatBuild({ publication, liste: { publication: null }, maintenant: t + 11 * 60000 }), "tarde");
  assert.equal(etatBuild({ publication: null, liste: {} }), null);
});

test("refus de la base : code et ligne", () => {
  assert.deepEqual(lireErreur("prix_site:tarif_bouge:ile|Join-in|Adult"), { code: "tarif_bouge", cle: "ile|Join-in|Adult" });
  assert.deepEqual(lireErreur("prix_site:collegue"), { code: "collegue", cle: null });
  assert.equal(lireErreur("duplicate key"), null);
});

test("menu, route, écran : une entreprise marquée seulement, au niveau du bandeau plus la lecture des tarifs ; la liste du site autorisée", () => {
  const app = source("app.mjs");
  assert.match(app, /const prixSiteIci = \(\) => !!\(entiteActive\(\) \|\| \{\}\)\.prix_du_site && modeExcursions\(\);/);
  assert.match(app, /const prixSiteVisible = \(\) => prixSiteIci\(\) && voitLeSite\(\) && peut\("dossiers\.ecrire"\) && peut\("reglages\.ecrire"\) && peut\("partenaires\.lire"\);/);
  assert.match(app, /\.\.\.si\(prixSiteVisible\(\), \{ href: "#\/prix-site"/);
  assert.match(app, /if \(cle === "prix-site"\) return prixSiteVisible\(\);/);
  assert.match(fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8"), /connect-src 'self'[^;]* https:\/\/secrettravelandtour\.com;/);
  const vue = source("views/prix-site.mjs");
  assert.doesNotMatch(vue, /type: "number"/, "jamais un champ numérique pour un montant");
  assert.match(vue, /lireMontant/);
  assert.match(vue, /poserGarde/);
});

// ---------- La démonstration : mêmes règles que la base ----------
async function demo(faire) {
  const stockage = new Map();
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T03:00:00Z") });
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };
  globalThis.location = { origin: "http://localhost", pathname: "/gestion/", search: "?demo", hash: "" };
  try {
    const { creer } = await import("../src/gestion/js/store-local.mjs");
    const store = creer();
    const admin = store.utilisateursDemo()[0];
    store.changerUtilisateurDemo(admin.id);
    const donnees = await store.charger();
    await faire({ store, donnees, admin });
  } finally {
    mock.timers.reset();
    delete globalThis.localStorage;
    delete globalThis.location;
  }
}
const composeDemo = async (store, donnees) => {
  const etat = await store.prixSite("ouvrir");
  const { liste } = lireListe(await store.prixSite("liste"));
  const prix = new Map(donnees.prestations.filter((p) => etat.entites.includes(p.entite_id)).map((p) => [p.id, { prix: p.prix_vente, actif: p.actif, libelle: p.libelle, partenaire: "", entiteId: p.entite_id }]));
  return { etat, liste, vue: composer({ liste, etat, tarifs: prix }) };
};

test("démo : Excursions et Taxi marquées, jamais l'agence ; les autres comptes n'ouvrent rien", async () => {
  await demo(async ({ store, donnees }) => {
    assert.deepEqual(donnees.entites.filter((e) => e.prix_du_site).map((e) => e.slug).sort(), ["excursions", "taxi"]);
    assert.ok(await store.prixSite("ouvrir"));
    for (const nom of [/vouchers et factures/, /Saisie démo/, /Stagiaire/, /Comptable/, /WhatsApp/]) {
      const u = store.utilisateursDemo().find((x) => nom.test(x.nom));
      if (!u) continue;
      store.changerUtilisateurDemo(u.id);
      assert.equal(await store.prixSite("ouvrir"), null, u.nom);
      await assert.rejects(store.prixSite("ecrire", { p_site: "x", p_gestes: [{ cle: "a|b|c", mode: "masque" }] }), /prix_site:droit/);
    }
  });
});

test("démo : la première ouverture montre des cas à regarder, aucune donnée réelle", async () => {
  await demo(async ({ store, donnees }) => {
    const { vue } = await composeDemo(store, donnees);
    assert.deepEqual([...new Set(vue.lignes.map((l) => l.alerte).filter(Boolean))].sort(), ["ecart", "inactif"]);
    assert.ok(vue.lignes.some((l) => l.tarif.etat === "non_relie"));
    assert.ok(vue.lignes.some((l) => l.page.marque === "taxi"));
    assert.ok(vue.phrases.length >= 5);
    assert.equal(enAttente(vue).n, 0);
  });
});

test("démo : choisir, réécrire, publier une fois, le site « se reconstruit », revenir", async () => {
  await demo(async ({ store, donnees }) => {
    let { etat, vue } = await composeDemo(store, donnees);
    const adulte = vue.lignes.find((l) => l.cle === "4-islands|Join-in longtail|Adult");
    await assert.rejects(store.prixSite("ecrire", { p_site: etat.site, p_gestes: [{ cle: adulte.cle, lu: 0, mode: "autre", montant: 12.5 }] }), /prix_site:montant/);
    etat = await store.prixSite("ecrire", { p_site: etat.site, p_gestes: [{ cle: adulte.cle, lu: 0, mode: "demande", prestation: adulte.prestation }] });
    assert.equal(etat.rev, 1);
    await assert.rejects(store.prixSite("ecrire", { p_site: etat.site, p_gestes: [{ cle: adulte.cle, lu: 0, mode: "masque" }] }), /prix_site:collegue/);
    ({ vue } = await composeDemo(store, donnees));
    const requises = revue(vue).requises;
    assert.ok(requises.length >= 1);
    await assert.rejects(store.prixSite("publier", { p_site: etat.site, p_rev: etat.rev, p_publication: null, p_demande: "d0", p_phrases: requises }), /prix_site:phrase/);
    etat = await store.prixSite("reecrire", { p_site: etat.site, p_phrases: requises.map((id) => ({ id, lu: 0, texte: "Price on request.", source: vue.phrases.find((f) => f.id === id).texte })) });
    const pub = await store.prixSite("publier", { p_site: etat.site, p_rev: etat.rev, p_publication: null, p_demande: "d1", p_phrases: requises });
    assert.equal(pub.historique.length, 1);
    const encore = await store.prixSite("publier", { p_site: etat.site, p_rev: etat.rev, p_publication: null, p_demande: "d1", p_phrases: requises });
    assert.equal(encore.publication.id, pub.publication.id, "double clic : une seule publication");
    assert.equal(encore.historique.length, 1);
    await assert.rejects(store.prixSite("publier", { p_site: etat.site, p_rev: pub.rev, p_publication: pub.publication.id, p_demande: "d2", p_phrases: requises }), /prix_site:rien/);
    assert.equal((await store.prixSite("liste")).publication, null, "la construction prend quelques secondes");
    mock.timers.tick(5000);
    const liste = await store.prixSite("liste");
    assert.equal(liste.publication, pub.publication.id);
    const ligneSite = liste.pages[0].lignes[0];
    assert.deepEqual([ligneSite.mode, ligneSite.montant, ligneSite.montant_fichier], ["demande", null, 1200]);
    const retour = await store.prixSite("revenir", { p_site: etat.site, p_publication: null, p_rev: pub.rev });
    assert.equal(retour.choix.length, 0);
    const retourne = await store.prixSite("publier", { p_site: etat.site, p_rev: retour.rev, p_publication: pub.publication.id, p_demande: "d3", p_phrases: [] });
    assert.equal(retourne.historique.length, 2);
  });
});

test("démo : un tarif changé après le choix « Gestion » bloque la publication", async () => {
  await demo(async ({ store, donnees }) => {
    const { etat, vue } = await composeDemo(store, donnees);
    const enfant = vue.lignes.find((l) => l.cle === "4-islands|Join-in longtail|Child, 3 to 9");
    const prix = enfant.tarif.prix;
    const apres = await store.prixSite("ecrire", { p_site: etat.site, p_gestes: [{ cle: enfant.cle, lu: 0, mode: "gestion", prestation: enfant.prestation, attendu: prix }] });
    await store.modifier("prestations", enfant.prestation, { prix_vente: prix + 100 });
    await assert.rejects(store.prixSite("publier", { p_site: etat.site, p_rev: apres.rev, p_publication: null, p_demande: "x", p_phrases: [] }), /prix_site:tarif_bouge/);
    const d = await store.charger();
    assert.equal(trouve((await composeDemo(store, d)).vue, enfant.cle).bloque, "tarif_bouge");
  });
});
