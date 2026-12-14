// Lot L5 (29.11.2026) : les règles de Zwald sortent du code vers ses réglages (migration 158). Preuve : le prompt de l'agent, le tri et les
// textes WhatsApp générés avec les réglages d'après la reprise sont identiques aux instantanés pris sur master avant le lot, au caractère
// près, sauf les écarts voulus listés ici (prénom et date retirés des règles générales, phrases de l'apporteur que l'agent ne peut pas lire
// sans la fonction agent/index.ts). Une entreprise neuve n'hérite d'aucune règle de Zwald.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generer, AVANT, MESSAGES } from "./instantanes/generer-zwald.mjs";
import { outilsTexte } from "./instantanes/outils-zwald.mjs";
import { consignes, consignesRaisonnement } from "../supabase/functions/agent/prompt.js";
import { blocApporteur } from "../supabase/functions/agent/apporteur.js";
import { demandeTri, lireDecision, promptPreparation } from "../supabase/functions/whatsapp/proposer.js";
import { descriptionAgence, parametresPromesse, parametresResume } from "../supabase/functions/whatsapp/suivi.js";
import { blocTon } from "../supabase/functions/whatsapp/ton.js";
import { reglesReponse } from "../supabase/functions/agent/ameliorer.js";
import { accordApporteurDefaut, prenomWhatsApp, reglesPlateforme } from "../supabase/functions/agent/reglages-agent.js";
import { prenomTri } from "../supabase/functions/whatsapp/proposer.js";

const ICI = path.join(path.dirname(new URL(import.meta.url).pathname), "instantanes");
const REPRISE = JSON.parse(fs.readFileSync(path.join(ICI, "zwald-reprise-158.json"), "utf8")).reprise;

// Comme la migration : une clé de assistant_voix n'est écrite que si elle est absente (la voix fr ou en aussi si elle est vide).
export function appliquerReprise(r, reprise) {
  const av = { ...(r.assistant_voix || {}) };
  for (const [k, v] of Object.entries(reprise)) if (!(k in av) || (["fr", "en"].includes(k) && String(av[k]).trim() === "")) av[k] = v;
  return { ...r, assistant_voix: av };
}
const APRES = {
  ztp: appliquerReprise(AVANT.ztp, REPRISE.ztp),
  secret: appliquerReprise(AVANT.secret, REPRISE.secret),
  taxi: appliquerReprise(AVANT.taxi, REPRISE.taxi),
  secret_regles_vides: appliquerReprise(AVANT.secret_regles_vides, REPRISE.secret),
};
const NOMS = { secret: "Secret Travel & Tour", taxi: "VIP Taxi Lanta" };
const entreprisesNumero = (R) => ["secret", "taxi"].map((s) => ({ slug: s, nom: NOMS[s], reglages: R[s] }));
// Comme les vrais appels (reponse.ts, suivi.ts, agent/index.ts) : qui répond sur WhatsApp = prenomTri (assistant_voix.prenom_whatsapp,
// « Nani » écrit par la migration 158), accord par défaut de l'entreprise pour l'apporteur.
const APPELS = {
  tri: (m, o, R) => demandeTri(m, { ...o, entreprises: entreprisesNumero(R), pays: "TH" }),
  resume: (m, R) => parametresResume(m, { qui: prenomTri(entreprisesNumero(R)), agence: descriptionAgence(entreprisesNumero(R)) }),
  promesse: (t, a, R) => parametresPromesse(t, a, { qui: prenomTri(entreprisesNumero(R)) }),
  ton: (o, R) => blocTon({ ...o, qui: prenomWhatsApp(R.secret) || "l'équipe" }),
  // Les fiches d'apporteur de Zwald reçoivent « aucune » par la migration 158, et l'accord par défaut de l'entreprise aussi.
  apporteur: (info, o, R) => blocApporteur({ ...info, fiches: info.fiches.map((f) => ({ ...f, accord: "aucune" })) }, { ...o, accordDefaut: accordApporteurDefaut(R.secret) }),
};

const D4 = ["- Calcul d'itinéraire seulement sur demande (Jérémy, 22.11.2026) :", "- Calcul d'itinéraire seulement sur demande :"];
const D9 = ["la carte montre déjà tout (Jérémy, 22.11.2026 : « un big texte qui est inutile »).", "la carte montre déjà tout."];
const D17 = ["- Chaque client va dans sa bonne entreprise : une excursion chez Secret, un taxi chez Taxi.", "- Chaque client va dans sa bonne entreprise, celle de son service (voir « Deux entreprises »)."];
// Écarts voulus, par instantané : [texte de master, texte après le lot].
const ECARTS = {
  "apporteur-unifie": [D17],
};
// Exemple de lieu du catalogue, neutre (E de l'audit).
const EXEMPLE = ["ni le nom du tarif du catalogue (« Krabi Airport », « Ao Nang »)", "ni le nom du tarif du catalogue (« Airport », « Town »)"];
// Un siège n'est jamais une personne (01.12.2026) : une règle ajoutée après celle des sièges d'un transfert.
const FIN_SIEGES = "une carte sans ce choix porte l'avertissement « sieges_a_choisir » et ne se valide pas.";
const SIEGES = [FIN_SIEGES, `${FIN_SIEGES}\n- Un siège n'est jamais une personne : « 2 adults, 2 children, 1 baby seat » fait 2 adultes, 2 enfants, 0 bébé et « sieges_bebe » à 1. La personne qui occupe le siège est déjà comptée ; « bebes » ne compte que les bébés annoncés comme des personnes.`];
const ecartsDe = (nom) => (nom.startsWith("prompt-") || nom.startsWith("whatsapp-preparation-") ? [D4, D9, EXEMPLE, SIEGES] : ECARTS[nom] || []);

// Relecture R377-06 : le bloc « Règles de la plateforme » s'ajoute à la fin des consignes (prompt de l'agent et préparation WhatsApp).
const QUI_PROMPT = { "prompt-ztp": "Anaïs", "prompt-ztp-sans-nets": "Anaïs" };
// Écart voulu du 05.12.2026 : les consignes de raisonnement, après la règle du ton des réponses.
const FIN_TON = "pas de titre, quelques lignes, une liste si c'est plus lisible.\n";
function avecPlateforme(nom, t, quiPrompt = (n) => QUI_PROMPT[n] || "Nani") {
  if (nom.startsWith("prompt-")) {
    assert.ok(t.includes(FIN_TON), `${nom} : écart voulu présent sur master`);
    return `${t.replace(FIN_TON, `${FIN_TON}${consignesRaisonnement(quiPrompt(nom))}\n`)}\n\n${reglesPlateforme(quiPrompt(nom))}`;
  }
  if (!nom.startsWith("whatsapp-preparation-")) return t;
  const p = t.split("\n\n=====\n\n");
  if (p[1].includes(FIN_TON)) p[1] = p[1].replace(FIN_TON, `${FIN_TON}${consignesRaisonnement(p[0])}\n`);
  p[1] = `${p[1]}\n\n${reglesPlateforme(p[0])}`;
  return p.join("\n\n=====\n\n");
}
export const _APRES = () => generer(APRES, APPELS);

// Relecture R377-01 : en production, la migration 44 a écrit le responsable « Anaïs » aussi chez Secret et Taxi, alors que master disait
// « Nani » en dur dans le tri, le résumé, la promesse, le ton et la lecture de la boîte. Instantanés pris sur master avec ces réglages.
const ICI44 = path.join(ICI, "zwald44");
const AVANT44 = JSON.parse(fs.readFileSync(path.join(ICI44, "reglages-avant.json"), "utf8"));
const APRES44 = {
  ztp: appliquerReprise(AVANT44.ztp, REPRISE.ztp),
  secret: appliquerReprise(AVANT44.secret, REPRISE.secret),
  taxi: appliquerReprise(AVANT44.taxi, REPRISE.taxi),
  secret_regles_vides: appliquerReprise(AVANT44.secret_regles_vides, REPRISE.secret),
};
test("L5 : réglages de la migration 44 (responsable Anaïs partout) : « Nani » reste dans les textes WhatsApp, rien d'autre ne bouge", () => {
  const apres = generer(APRES44, APPELS);
  const fichiers = fs.readdirSync(ICI44).filter((f) => f.endsWith(".txt"));
  assert.equal(fichiers.length, Object.keys(apres).length);
  for (const f of fichiers) {
    const nom = f.replace(/\.txt$/, "");
    let attendu = fs.readFileSync(path.join(ICI44, f), "utf8");
    for (const [a, b] of ecartsDe(nom)) {
      assert.ok(attendu.includes(a), `${nom} : écart voulu présent sur master`);
      attendu = attendu.replace(a, b);
    }
    attendu = avecPlateforme(nom, attendu, (n) => (n === "prompt-secret-regles-vides" ? "Nani" : "Anaïs"));
    assert.equal(apres[nom], attendu, `${nom} identique (migration 44)`);
  }
  assert.match(apres["tri-a-trier"], /Nani répond elle-même/);
});
export const _ECARTS = ecartsDe;
test("L5 : prompts et tri de Zwald identiques après reprise (écarts voulus seulement)", () => {
  const apres = generer(APRES, APPELS);
  // Instantanés d'autres lots, lus par leur propre test : hors de ce décompte (L4, PR 375 ; L6, PR 373).
  const AUTRES = ["zwald-l4-dates-numeros.txt", "zwald-textes-neutres.txt"];
  const fichiers = fs.readdirSync(ICI).filter((f) => /^zwald-.*\.txt$/.test(f) && !AUTRES.includes(f));
  assert.equal(fichiers.length, Object.keys(apres).length, "un instantané par texte généré");
  for (const f of fichiers) {
    const nom = f.replace(/^zwald-|\.txt$/g, "");
    let attendu = fs.readFileSync(path.join(ICI, f), "utf8");
    for (const [a, b] of ecartsDe(nom)) {
      assert.ok(attendu.includes(a), `${nom} : l'écart voulu « ${a.slice(0, 50)} » existe sur master`);
      attendu = attendu.replace(a, b);
    }
    attendu = avecPlateforme(nom, attendu);
    assert.equal(apres[nom], attendu, `${nom} identique`);
  }
});

// Écart voulu du 01.12.2026 (un siège n'est jamais une personne) : les descriptions de « enfants » et « bebes » des services et du dossier.
function avecSiegesSansPersonne(v) {
  const changer = (p, texte) => {
    assert.equal(p.description, "0 si inconnu.", "écart voulu présent sur master");
    p.description = texte;
  };
  const marcher = (x) => {
    if (!x || typeof x !== "object") return;
    const p = x.properties;
    if (p && p.enfants && p.sieges_bebe) changer(p.enfants, "0 si inconnu. Un siège (enfant ou bébé) n'est pas une personne de plus.");
    if (p && p.bebes && p.services) {
      changer(p.enfants, "0 si inconnu. Un siège enfant n'ajoute pas un enfant : seulement les personnes.");
      changer(p.bebes, "Bébés qui voyagent, 0 si inconnu. Un siège bébé (« baby seat ») n'est pas un bébé de plus.");
    }
    Object.values(x).forEach(marcher);
  };
  marcher(v);
  return v;
}

// Écart voulu du 05.12.2026 : le champ « activite » des services (la dépose d'une activité est le pickup) et la description de « prix_saisi ».
function avecActivite(v) {
  const marcher = (x) => {
    if (!x || typeof x !== "object") return;
    const p = x.properties;
    if (p && p.prix_saisi && p.sieges_bebe) {
      const neuf = {};
      for (const [k, val] of Object.entries(p)) {
        if (k === "prix_saisi") {
          neuf.activite = { type: "boolean", description: "true pour une excursion, un bateau, un tour ou toute activité (pas un transfert) : la dépose est alors l'hôtel ou le lieu de pickup, jamais demandée. false pour un transfert ou une course." };
          neuf[k] = { ...val, description: "Le montant que la personne a écrit dans son message pour ce service (« 3500 », « Price 6500 »), recopié tel quel : un prix écrit par la personne y va TOUJOURS, même hors catalogue, même s'il ressemble à un net. Sinon \"\". Jamais un prix que tu estimes. Sans les options : leur prix va dans « options »." };
        } else neuf[k] = val;
      }
      x.properties = neuf;
      x.required = x.required.flatMap((k) => (k === "prix_saisi" ? ["activite", k] : [k]));
    }
    Object.values(x).forEach(marcher);
  };
  marcher(v);
  return v;
}

// Écart voulu du 09.12.2026 : le champ « partenaire » des services hors catalogue (le chauffeur ou prestataire nommé), après « note_interne ».
function avecPartenaire(v) {
  const marcher = (x) => {
    if (!x || typeof x !== "object") return;
    const p = x.properties;
    if (p && p.note_interne && p.sieges_bebe && !p.partenaire) {
      const neuf = {};
      for (const [k, val] of Object.entries(p)) {
        neuf[k] = val;
        if (k === "note_interne") neuf.partenaire = { type: "string", description: "Pour un service HORS catalogue seulement : le prestataire ou le chauffeur nommé dans la conversation (« avec Mr Palm »), tel qu'il s'écrit au catalogue (cherche-le d'abord avec chercher_catalogue). Il est écrit sur la réservation et règle le paiement (sur place ou chez nous) comme sa fiche. \"\" sans partenaire nommé. Pour un service du catalogue, c'est le partenaire de la ligne qui compte : laisse \"\"." };
      }
      x.properties = neuf;
      x.required = x.required.flatMap((k) => (k === "note_interne" ? [k, "partenaire"] : [k]));
    }
    Object.values(x).forEach(marcher);
  };
  marcher(v);
  return v;
}

// Écart voulu du 10.12.2026 (lot D) : les décisions de la carte (« reglement », « modele_voucher », « sens », « programme_trajet ») après « partenaire », qui vaut
// aussi pour un service du catalogue quand la conversation en nomme un autre.
function avecDecisions(v) {
  const choix = (valeurs, description) => ({ type: "string", enum: ["", ...valeurs], description });
  const marcher = (x) => {
    if (!x || typeof x !== "object") return;
    const p = x.properties;
    if (p && p.partenaire && p.note_interne && !p.sens) {
      const neuf = {};
      for (const [k, val] of Object.entries(p)) {
        neuf[k] = val;
        if (k === "partenaire") {
          neuf[k] = { ...val, description: "Pour un service HORS catalogue seulement : le prestataire ou le chauffeur nommé dans la conversation (« avec Mr Palm »), tel qu'il s'écrit au catalogue (cherche-le d'abord avec chercher_catalogue). Il est écrit sur la réservation et règle le paiement (sur place ou chez nous) comme sa fiche. \"\" sans partenaire nommé. Pour un service du catalogue, c'est le partenaire de la ligne qui compte, sauf si la conversation en nomme un autre : écris-le alors." };
          neuf.reglement = choix(["sur_place", "nous"], "Qui encaisse, seulement si la conversation le dit : « sur_place » quand le client paie le prestataire ou le chauffeur, « nous » quand il nous paie. \"\" sinon : la fiche du partenaire décide.");
          neuf.modele_voucher = choix(["billet", "bateau", "transfert", "activite", "location", "aucun"], "Le voucher, seulement si la personne le dit ou si le service ne s'imprimerait pas comme il est : bateau, billet (traversée), transfert (route), activite (tour ou journée par la route), location, aucun. \"\" sinon : l'écran le déduit et le montre.");
          neuf.sens = choix(["aller_simple", "aller_retour", "retour_depart"], "Pour un transfert ou une course : « aller_retour » quand le trajet se fait dans les deux sens (donne alors DEUX services, un par sens), « retour_depart » quand le chauffeur ramène le client où il l'a pris (un seul service, pas de dépose). \"\" pour un aller simple ou une excursion.");
          neuf.programme_trajet = { type: "string", description: "Seulement avec « retour_depart » : ce que le client veut faire, en anglais, court (« Old Town visit »), imprimé sur le voucher. \"\" sinon." };
        }
      }
      x.properties = neuf;
      x.required = x.required.flatMap((k) => (k === "partenaire" ? [k, "reglement", "modele_voucher", "sens", "programme_trajet"] : [k]));
    }
    Object.values(x).forEach(marcher);
  };
  marcher(v);
  return v;
}

// Écart voulu du 14.12.2026 (prix par saison et paliers) : « date » et « personnes » de chercher_catalogue, pour calculer à ce jour-là.
function avecDateCatalogue(v) {
  for (const liste of Object.values(v))
    for (const o of Array.isArray(liste) ? liste : []) {
      if (o.name !== "chercher_catalogue" || o.input_schema.properties.date) continue;
      Object.assign(o.input_schema.properties, {
        date: { type: "string", description: "La date du service (AAAA-MM-JJ) quand elle est connue : les prix peuvent changer avec la saison. \"\" sinon." },
        personnes: { type: "integer", description: "Adultes et enfants du service quand ils sont connus (certains prix changent avec la taille du groupe), 0 sinon." },
      });
      o.input_schema.required.push("date", "personnes");
    }
  return v;
}

test("L5 : outils envoyés à Claude identiques, sauf leurs exemples neutres", async () => {
  let attendu = fs.readFileSync(path.join(ICI, "zwald-outils.json"), "utf8");
  for (const [a, b] of JSON.parse(fs.readFileSync(path.join(ICI, "ecarts-outils.json"), "utf8"))) {
    assert.ok(attendu.includes(JSON.stringify(a).slice(1, -1)), a);
    attendu = attendu.replaceAll(JSON.stringify(a).slice(1, -1), JSON.stringify(b).slice(1, -1));
  }
  const apres = await outilsTexte(path.join(ICI, "..", ".."));
  // Mémoire de l'assistant (migration 186, R385-05) : l'outil retenir n'est dans aucune liste de base. outilsPour l'ajoute en dernier,
  // seulement quand l'entreprise a la mémoire allumée et que l'écran sait montrer « Retenu » : sans cela, les listes sont celles d'avant.
  const listes = JSON.parse(apres);
  for (const nom of Object.keys(listes)) assert.ok(!listes[nom].some((o) => o.name === "retenir"), `${nom} sans retenir`);
  // Écart voulu du 10.12.2026 (problèmes de l'Assistant, migration 290) : l'outil noter_probleme, ajouté de la même façon par outilsPour,
  // seulement quand la fonction pose le carnet (ctx.noterProbleme). Les listes de base restent celles d'avant.
  for (const nom of Object.keys(listes)) assert.ok(!listes[nom].some((o) => o.name === "noter_probleme"), `${nom} sans noter_probleme`);
  assert.equal(JSON.stringify(listes, null, 1), JSON.stringify(avecDateCatalogue(avecDecisions(avecPartenaire(avecActivite(avecSiegesSansPersonne(JSON.parse(attendu)))))), null, 1));
  assert.doesNotMatch(apres, /Nani|Ana[iï]s|J[ée]r[ée]my|Zwald|Secret Travel|VIP Taxi|Krabi|Phuket|Phi Phi|Jai Tiki|Mr\. Brown/);
});

test("L5 : sans la reprise, les réglages de master ne donnent plus les règles de Zwald", () => {
  const avant = generer(AVANT, APPELS);
  assert.doesNotMatch(avant["prompt-secret"], /Wise|Chez Taxi|virgule avant « et »|Transfer request|minivan\)/);
  assert.equal(reglesReponse(AVANT.secret), "");
});

// ---- Une entreprise neuve -------------------------------------------------------------------------------------------------------
const NEUVE = { fonctionnement: "taxi", agent_ia: true, responsable: { prenom: "" }, assistant_voix: { lieu: "", fr: "", en: "" } };
const ZWALD = /Nani|Ana[iï]s|J[ée]r[ée]my|Zwald|Secret|VIP Taxi|Lanta|Krabi|Phuket|Wise|à notre office|virgule avant/;
const NEUTRES = [{ id: "n1", sens: "entrant", texte: "Hello, can we book a transfer to the airport tomorrow?", envoye_le: "2026-11-29T02:00:00Z" }];

test("L5 : une entreprise neuve a des consignes vides, sans rien de Zwald", () => {
  for (const f of ["taxi", "excursions", "sur_mesure"]) {
    const s = consignes({ entreprise: "Atelier Vélo", reglages: { ...NEUVE, fonctionnement: f }, partenaires: true, nets: true, whatsapp: true, vouchers: true });
    assert.doesNotMatch(s, ZWALD, f);
    assert.match(s, /Tu es l'assistant de l'équipe pour Atelier Vélo, /);
    assert.doesNotMatch(s, /- Vente :/, "pas de suggestion de vente sans le réglage");
    assert.doesNotMatch(s, /Règles de l'entreprise/, "aucune règle de réponse");
    assert.match(s, /- Dans la langue du client\./);
  }
  const u = consignes({ entreprise: "Atelier Vélo", reglages: NEUVE, unifie: { entreprises: [{ slug: "velo", nom: "Atelier Vélo", reglages: NEUVE }, { slug: "rando", nom: "Rando Club", reglages: { ...NEUVE, fonctionnement: "excursions" } }] } });
  assert.doesNotMatch(u, ZWALD);
  assert.match(u, /remplis le champ « entreprise » du service avec l'identifiant de l'entreprise \(« velo » ou « rando »\)/);
});

test("L5 : le tri d'une agence neuve décrit ses propres entreprises", () => {
  const ents = [
    { slug: "velo", nom: "Atelier Vélo", reglages: { ...NEUVE, assistant_voix: { lieu: "Lisbonne", description_tri: "location et réparation de vélos" } } },
    { slug: "rando", nom: "Rando Club", reglages: { fonctionnement: "excursions", assistant_voix: { lieu: "Lisbonne" } } },
  ];
  const t = demandeTri(NEUTRES, { aTrier: true, entreprises: ents, pays: "PT" });
  assert.doesNotMatch(t, ZWALD);
  assert.match(t, /au numéro commun de deux entreprises de Lisbonne/);
  assert.match(t, /- velo : Atelier Vélo, location et réparation de vélos ;\n- rando : Rando Club, une agence d'excursions et d'activités\./);
  assert.match(t, /Entreprise : velo, rando, ou inconnu/);
  assert.match(t, /"entreprise": "velo\|rando\|inconnu"/);
  assert.match(t, /l'équipe répond elle-même/);
  assert.match(t, /Un client qui écrit dans une autre langue/);
  assert.equal(lireDecision('{"preparer": true, "motif": "demande_client", "entreprise": "rando"}', { slugs: ["velo", "rando"] }).entreprise, "rando");
  assert.equal(lireDecision('{"preparer": true, "motif": "demande_client", "entreprise": "taxi"}', { slugs: ["velo", "rando"] }).entreprise, null);
  const seule = demandeTri(NEUTRES, { aTrier: true, entreprises: ents.slice(0, 1) });
  assert.match(seule, /reçus au numéro de Atelier Vélo, /);
});

test("L5 : replis neutres du WhatsApp (prénom, résumé, promesse, ton)", () => {
  const p = promptPreparation({ entreprise: "Atelier Vélo", reglages: NEUVE, messages: NEUTRES, aujourdhui: "2026-11-29" });
  assert.equal(p.qui, "l'équipe");
  assert.doesNotMatch(p.systeme + p.texte, ZWALD);
  assert.doesNotMatch(parametresResume(NEUTRES).messages[0].content, ZWALD);
  assert.doesNotMatch(parametresPromesse("I will confirm", "2026-11-29").messages[0].content, ZWALD);
  assert.doesNotMatch(blocTon({ paires: [] }), ZWALD);
  assert.doesNotMatch(blocApporteur({ nom: "", ref: null, fiches: [], entites: [] }), ZWALD);
});

test("L5 : les réglages de l'agent sont le même fichier côté fonction et côté écran", () => {
  const a = fs.readFileSync(new URL("../supabase/functions/agent/reglages-agent.js", import.meta.url), "utf8");
  const b = fs.readFileSync(new URL("../src/gestion/js/agent-reglages.mjs", import.meta.url), "utf8");
  assert.equal(a, b);
});

test("L5 : l'écran Réglages édite chaque consigne, avec « Revenir au texte livré »", () => {
  const v = fs.readFileSync(new URL("../src/gestion/js/views/reglages.mjs", import.meta.url), "utf8");
  for (const cle of ["metier", "signer", "langue_reponse", "suggestion_vente", "hors_catalogue_entreprise", "description_tri", "description_suivi", '"fr"', '"en"']) assert.ok(v.includes(cle), cle);
  assert.match(v, /CONSIGNES_AGENCE\.map\(\(c\) => livre\(c\.cle/);
  assert.match(v, /tr\("Revenir au texte livré"\)/);
  assert.match(v, /consignesAgenceChamps\(\),/);
});

test("L5 : l'écran n'écrit aucune clé vide avant une saisie (la reprise de la migration 158 reste possible)", () => {
  const v = fs.readFileSync(new URL("../src/gestion/js/views/reglages.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(v, /regles_reponse = reglesReponse\(r\)/);
  assert.doesNotMatch(v, /: \(av\[dans\] = \{\}\)\) : av\)/);
  assert.match(v, /objet\(dans, true\)\[cle\] = el\.value/);
});

// Écart voulu du 10.12.2026 (lot C) : trois outils ajoutés, seulement quand la fonction les pose (jamais dans la préparation WhatsApp) :
// lire_donnees, consulter_procedure et proposer_procedure. Les listes d'avant (instantané ci-dessus) ne changent pas.
test("L5 : les outils du lot C sont les seuls ajouts et ne portent rien de Zwald", async () => {
  const { outilsPour } = await import("../supabase/functions/agent/outils.js");
  const droits = ["partenaires.lire", "partenaires.nets", "dossiers.lire", "dossiers.ecrire", "clients.lire", "finances.voir", "reglages.ecrire"];
  const avant = outilsPour(droits).map((o) => o.name);
  const apres = outilsPour(droits, { lecture: true, procedures: true });
  const neufs = apres.filter((o) => !avant.includes(o.name));
  assert.deepEqual(neufs.map((o) => o.name), ["lire_donnees", "consulter_procedure", "proposer_procedure"]);
  assert.doesNotMatch(JSON.stringify(neufs), ZWALD);
});
