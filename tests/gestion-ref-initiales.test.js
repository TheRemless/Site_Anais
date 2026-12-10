// Numérotation « initiales » : un dossier créé par la fiche (demande du site, carte de l'Assistant) recevait la seule date comme numéro de
// facture (« 20261210 »), puis plus rien après une dizaine de dossiers le même jour. Il porte maintenant les initiales du client, comme
// l'écran « Nouveau dossier ». Par le vrai code de l'écran, sur la démo. Noms inventés.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { executer } = await import("../supabase/functions/agent/outils.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const V = await import("../src/gestion/js/views/agent-valider.mjs");
const { ouvrirDemande } = await import("../src/gestion/js/views/demande.mjs");
const { aujourdhui, nouvelleRef } = await import("../src/gestion/js/calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const dans = (slug) => E.changerEntite(E.etat.brut.entites.find((e) => e.slug === slug).id, { naviguer: false });
const ctx = () => ({ charger: async (n) => E.etat.db[n] || [], reglages: E.reglages(), simule: tempsSimule, permissions: ["partenaires.lire"] });
const memo = () => ({ prix: new Set(), heures: new Set(), tapes: new Set([500]), durees: new Set(), estimations: new Map(), signer: false, prestataires: [], entreprise: "Test", textes: ["Transfert, 500"] });
const service = { texte: "Private transfer Airport to Resort Exemple", ref: "", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Airport Exemple", de: "Airport Exemple", vers: "Resort Exemple", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "500", vol: "", remarque_voucher: "", note_interne: "", activite: false, options: [] };
let n = 0;
// Une carte « dossier » validée d'un geste : ce que fait le bouton « Valider » de l'onglet Assistant.
async function creer(nom, options = {}) {
  const r = await executer("proposer_dossier", { titre: "Dossier", client_nom: nom, client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services: [service], apporteur: "" }, ctx(), memo());
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  const c = { id: `carte-${++n}`, ...r.carte, statut: "proposee" };
  return ouvrirDemande(null, V.preparation(c), { auto: true, titre: c.titre, surCree: () => {}, ...options });
}
async function ref(nom, options) {
  const r = await creer(nom, options);
  assert.equal(r.ok, true, r.motif);
  return r.dossier.ref;
}
const jour = () => aujourdhui().replaceAll("-", "");

test("agence (initiales) : le numéro porte les initiales du client, comme « Nouveau dossier »", async () => {
  dans("agence");
  assert.equal(E.reglages().numerotation.mode, "initiales");
  assert.equal(await ref("Élodie Vernet"), `EV${jour()}`);
  // La règle de l'écran « Nouveau dossier » pour le même client, sans destination (la fiche n'en pose aucune).
  assert.equal(nouvelleRef({ numerotation: E.reglages().numerotation, prenom: "Élodie", nom: "Vernet", dateIso: aujourdhui(), pays: "", refsExistantes: [] }), `EV${jour()}`);
  // Un seul mot : c'est le nom.
  assert.equal(await ref("Quintal"), `Q${jour()}`);
});

test("agence : deux clients aux mêmes initiales le même jour, puis un client déjà connu", async () => {
  dans("agence");
  assert.equal(await ref("Maud Terrier"), `MT${jour()}`);
  assert.equal(await ref("Marius Tavel"), `MT${jour()}b`);
  // Fiche existante choisie : ses initiales, même quand la demande l'écrit autrement.
  const fiche = await E.inserer("clients", { civilite: "Madame", prenom: "Noémie", nom: "Rossel", adresse: "", telephone: "", email: "", notes: "" });
  assert.equal(await ref("N. Rossel-Exemple", { clientId: fiche.id }), `NR${jour()}`);
});

test("agence : douze dossiers le même jour pour douze clients différents, aucun refus", async () => {
  dans("agence");
  const noms = ["Alix Bornand", "Basile Chuard", "Chloé Dufaux", "Dario Eperon", "Elsa Favrod", "Fabio Gudet", "Gaëlle Huguenin", "Hugo Isoz", "Iris Jaccard", "Jonas Kohler", "Katia Lambelet", "Louis Monachon"];
  const refs = [];
  for (const nom of noms) refs.push(await ref(nom));
  assert.equal(new Set(refs).size, noms.length);
  assert.ok(refs.every((r) => /^[A-Z]{2}\d{8}$/.test(r)), refs.join(" "));
});

test("séquence annuelle : le numéro ne change pas, le nom n'y entre pas", async () => {
  dans("excursions");
  assert.equal(E.reglages().numerotation.mode, "sequence");
  const annee = aujourdhui().slice(0, 4);
  const a = await ref("Élodie Vernet");
  const b = await ref("Maud Terrier");
  assert.match(a, new RegExp(`^EX-${annee}-\\d{4}$`));
  assert.equal(Number(b.slice(-4)), Number(a.slice(-4)) + 1);
});
