// Vague 2 de l'Assistant (29.11.2026) : un essai par fiche de l'audit produit corrigée (AS-01 à AS-14, design D2 à D10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---- AS-01 : demandes d'amélioration réservées à l'organisation éditrice ----------------------------------------------------------
test("AS-01 : l'organisation éditrice suit la règle de organisation_editrice() (compte éditeur, sinon la plus ancienne)", async () => {
  const { organisationEditrice, estEditrice } = await import("../supabase/functions/agent/editrice.js");
  const organisations = [
    { id: "org-b", created_at: "2026-05-01" },
    { id: "org-a", created_at: "2026-01-01" },
  ];
  assert.equal(organisationEditrice({ profils: [], organisations }), "org-a");
  const profils = [{ user_id: "u1", organisation_id: "org-b", plateforme: true, actif: true, created_at: "2026-06-01" }];
  assert.equal(organisationEditrice({ profils, organisations }), "org-b");
  // Un compte éditeur sans organisation ou inactif ne compte pas.
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], actif: false }], organisations }), "org-a");
  assert.equal(organisationEditrice({ profils: [{ ...profils[0], organisation_id: null }], organisations }), "org-a");
  assert.equal(estEditrice("org-b", { profils, organisations }), true);
  assert.equal(estEditrice("org-a", { profils, organisations }), false);
  // Lecture impossible ou organisation inconnue : non, rien de public ne part.
  assert.equal(estEditrice("org-b", null), false);
  assert.equal(estEditrice(null, { profils, organisations }), false);
});

function fauxClaude(reponses) {
  const vus = [];
  return {
    vus,
    beta: {
      messages: {
        stream(p) {
          vus.push(p.tools.map((t) => t.name));
          const r = reponses.shift();
          return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => r };
        },
      },
    },
  };
}

test("AS-01 : hors organisation éditrice, proposer_amelioration n'est pas envoyé à Claude et un appel est refusé", async () => {
  const { tourner } = await import("../supabase/functions/agent/boucle.js");
  const appel = { type: "tool_use", id: "t1", name: "proposer_amelioration", input: { titre: "x", besoin: "y", changements: ["z"] } };
  const fin = { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: {}, model: "m" };
  for (const editrice of [false, true]) {
    const anthropic = fauxClaude([{ content: [appel], stop_reason: "tool_use", usage: {}, model: "m" }, fin]);
    const gardes = [];
    await tourner({
      anthropic,
      systeme: "s",
      contexte: "",
      messages: [],
      ctx: { editrice, permissions: ["reglages.ecrire", "dossiers.lire"], historique: [], fichiers: [], reglages: {}, charger: async () => [] },
      memo: {},
      garder: async (role, contenu) => gardes.push({ role, contenu }),
      garderCarte: async (c) => ({ id: "c1", ...c }),
      envoyer: async () => {},
      appels: [],
    });
    assert.equal(anthropic.vus[0].includes("proposer_amelioration"), editrice, `outil envoyé quand editrice=${editrice}`);
    const resultat = gardes.find((g) => g.role === "user").contenu[0];
    if (!editrice) assert.match(resultat.content, /outil_non_permis/);
    else assert.doesNotMatch(resultat.content, /outil_non_permis/);
  }
});

test("AS-01 : la fonction « ameliorations » refuse hors de l'organisation éditrice, l'écran le dit, sans prénom dans les statuts", () => {
  const f = lire("supabase/functions/ameliorations/index.ts");
  assert.match(f, /estEditrice\(/);
  assert.match(f, /reserve_editrice/);
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /reserve_editrice: N_\(/);
  assert.doesNotMatch(a, /N_\("Prête, Jérémy relit"\)|N_\("En attente de Jérémy"\)/);
  const i = lire("supabase/functions/agent/index.ts");
  assert.match(i, /const ctx = \{ itineraire, editrice,/);
});

// ---- AS-04 : le choix de fichier caché n'élargit plus la page -------------------------------------------------------------------
test("AS-04 : un champ .visuellement-cache garde 1 px malgré la règle des champs (page de 390 px pour 375 sans la règle)", () => {
  const css = lire("src/gestion/css/app.css");
  const regle = css.match(/input\.visuellement-cache:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)[^{]*\{([^}]*)\}/);
  assert.ok(regle, "règle au moins aussi précise que celle des champs");
  for (const d of ["width: 1px", "min-height: 0", "padding: 0"]) assert.ok(regle[1].includes(d), d);
  // Elle vient après la règle des champs (même spécificité ou plus).
  assert.ok(css.indexOf("input.visuellement-cache:not(") > css.indexOf('input:not([type="checkbox"]):not([type="radio"]), select, textarea {'));
  assert.match(lire("src/gestion/js/views/agent-pieces.mjs"), /type: "file"[^}]*class: "visuellement-cache"/);
});

// ---- AS-03 : chaque exemple de la conversation vide aboutit en démonstration -------------------------------------------------------
test("AS-03 : « pickup at X » se lit X (et non « t X »), un lieu en deux morceaux et « une heure d'attente » sont compris", async () => {
  const { lireCourse } = await import("../src/gestion/js/agent-demo.mjs");
  assert.equal(lireCourse("pickup at Lanta Sand Resort, appointment at City Clinic at 4:00", "2026-11-29").pickup, "Lanta Sand Resort");
  const c = lireCourse("Course samedi : pickup à Hotel Sunset, Klong Dao, rendez-vous à Koh Lanta Hospital à 16:00, une heure d'attente, puis Krabi Airport.", "2026-11-29");
  assert.deepEqual([c.pickup, c.rdv, c.heureRdv, c.attente, c.aeroport], ["Hotel Sunset, Klong Dao", "Koh Lanta Hospital", "16:00", 60, "Krabi International Airport"]);
  // Un rendez-vous nommé sans hôpital : le lieu avant l'heure.
  assert.equal(lireCourse("pickup à Jai Tiki, rendez-vous à Saladan Pier à 10:00", "2026-11-29").rdv, "Saladan Pier");
});

test("AS-03 : les trois exemples de la conversation vide (lieux de la démo) aboutissent : planning, puis une carte de réponse", async () => {
  const { repondreDemo } = await import("../src/gestion/js/agent-demo.mjs");
  const { exempleDe } = await import("../src/gestion/js/exemples.mjs");
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /rendez-vous à \{lieu\} à 16:00[^"]*", \{ hotel: exemple\("hotel"\), lieu: exemple\("rendez_vous"\)/);
  const org = "demo-organisation";
  const course = `Course samedi : pickup à ${exempleDe("hotel", org)}, rendez-vous à ${exempleDe("rendez_vous", org)} à 16:00, une heure d'attente, puis ${exempleDe("aeroport", org)}.`;
  const un = await repondreDemo(course, { aujourdhui: "2026-11-29" });
  assert.ok(un.evenements.some((e) => e.t === "planning"), "la course se calcule");
  const deux = await repondreDemo("vol à 22h30, 2 personnes, 2 valises", { aujourdhui: "2026-11-29", etat: un.etat });
  assert.deepEqual(deux.evenements.filter((e) => e.t === "carte").map((e) => e.carte.genre), ["dossier", "reponse"]);
  const iti = await repondreDemo("Le client demande les horaires et les prix de ses trajets entre ses hôtels : je colle son message.", { aujourdhui: "2026-11-29" });
  const carteIti = iti.evenements.find((e) => e.t === "carte").carte;
  assert.equal(carteIti.genre, "reponse");
  assert.doesNotMatch(carteIti.donnees.message, /\d+\s*(THB|USD|\$)/, "aucun prix inventé");
  const dec = await repondreDemo("Retrouve le dossier de ce client et propose de décaler son pickup.", { aujourdhui: "2026-11-29" });
  const carteDec = dec.evenements.find((e) => e.t === "carte").carte;
  assert.match(carteDec.donnees.message, /is now at 15:00 instead of 15:30/, "plus tôt par défaut");
  // Après une course lue, le décalage part de cette course, plus tard si demandé.
  const dec2 = await repondreDemo("décale le pickup de 15 min plus tard", { aujourdhui: "2026-11-29", etat: un.etat });
  assert.match(dec2.evenements.find((e) => e.t === "carte").carte.donnees.message, /now at 15:45 instead of 15:30/);
});

// ---- AS-11 : la démo répond dans la langue de la personne ----------------------------------------------------------------------
test("AS-11 : en anglais, les phrases, étapes et titres de cartes de la démo sont en anglais ; le message au client aussi", async () => {
  const i18n = await import("../src/gestion/js/i18n.mjs");
  const { repondreDemo } = await import("../src/gestion/js/agent-demo.mjs");
  i18n.forcerLangue("en");
  await i18n.pretLangue();
  try {
    const un = await repondreDemo("Course samedi : pickup à Hotel Sunset, Klong Dao, rendez-vous à Koh Lanta Hospital à 16:00, une heure d'attente, puis Krabi Airport.", { aujourdhui: "2026-11-29" });
    const texte = un.evenements.filter((e) => e.t === "texte").map((e) => e.delta).join("\n");
    assert.match(texte, /To be at Koh Lanta Hospital at 16:00 on Saturday 5 December, pickup at 15:30/);
    assert.match(texte, /To finish, I need the flight time, the number of people and the luggage\./);
    assert.doesNotMatch(texte, /Pour |Arrivée|démonstration/);
    const deux = await repondreDemo("flight at 22:30, 2 people, 2 bags", { aujourdhui: "2026-11-29", etat: un.etat });
    const titres = deux.evenements.filter((e) => e.t === "carte").map((e) => e.carte.titre);
    assert.deepEqual(titres, ["Ride on Saturday 5 December", "Ride plan, price to follow"]);
    assert.ok(deux.evenements.filter((e) => e.t === "etape").every((e) => !/Je /.test(e.texte)));
  } finally {
    i18n.forcerLangue("fr");
  }
});

// ---- AS-08 : la carte dit ce qui manque avant le clic --------------------------------------------------------------------------
test("AS-08 : nom du client et prix hors catalogue manquants sont relevés ; un client connu ou un prix du catalogue ne manquent pas", async () => {
  const { manquesDossier } = await import("../src/gestion/js/agent-calc.mjs");
  const libre = { offre: null, origine_prix: "a_fixer", prix: null, libelle: "A → B" };
  assert.deepEqual(manquesDossier({ client: { nom: "" }, services: [libre, { offre: { id: "p" }, origine_prix: "catalogue", prix: 100 }] }), [{ champ: "nom" }, { champ: "prix", i: 0 }]);
  assert.deepEqual(manquesDossier({ client: { nom: "Client Exemple" }, services: [{ ...libre, prix: 0 }] }), [], "0 est un prix (offert)");
  assert.deepEqual(manquesDossier({ client_id: "c1", client: { nom: "" }, services: [] }), []);
  assert.deepEqual(manquesDossier({ client: { nom: "Client Exemple" }, services: [{ offre: { id: "p" }, origine_prix: "a_fixer", prix: null }] }), [], "une offre du catalogue se chiffre dans la fiche");
});

test("AS-08 : « Compléter » ouvre la fiche sur le champ, la carte sort du compte de « Tout valider », qui confirme avec la liste", () => {
  const a = lire("src/gestion/js/views/agent.mjs");
  assert.match(a, /action = \{ libelle: tr\("Compléter"\), faire: \(\) => ouvrirDossier\(c, \{ champ: manques\[0\] \}\), puis: null \};/);
  assert.match(a, /VALIDABLES\.includes\(c\.genre\) && !aCompleter\(c\)/);
  assert.match(a, /await confirmer\(tr\("Valider ces \{n\} propositions \? \{liste\}\.", /);
  assert.match(a, /getElementById\("dem-nom"\)/);
  assert.match(lire("src/gestion/js/views/demande.mjs"), /id: `dem-\$\{cle\}`/, "le champ du nom garde son identifiant dem-nom");
});
