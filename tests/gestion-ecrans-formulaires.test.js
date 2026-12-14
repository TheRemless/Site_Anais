// « Personnaliser » appliqué aux vrais formulaires (14.12.2026), sur la démo et un DOM minimal : une carte de l'Assistant s'écrit telle qu'elle a
// été validée, ce que l'appelant apporte reste, et les réglages d'une entreprise ne touchent pas la fiche d'une autre. Données inventées.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

const dom = installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const V = await import("../src/gestion/js/views/agent-valider.mjs");
const { formulaireReservation } = await import("../src/gestion/js/views/reservations.mjs");
const { formulairePartenaire } = await import("../src/gestion/js/views/partenaires.mjs");
const { ouvrirFicheClientModal } = await import("../src/gestion/js/views/clients.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const excursions = E.etat.brut.entites.find((e) => e.slug === "excursions");
// Les réglages de l'entreprise passent par le chemin habituel : la base, puis le changement d'entreprise qui les applique.
const regler = (formulaires) => {
  E.etat.brut.reglages[excursions.id].ecrans = { formulaires };
  E.changerEntite(excursions.id, { naviguer: false });
};
const champDe = (racine, id) => racine.querySelector(`#${id}`);
const boiteDe = (racine, id) => champDe(racine, id).closest(".champ, label.case");
let n = 0;
async function dossier() {
  const client = await E.inserer("clients", { civilite: "", prenom: "Client", nom: `Essai ${++n}`, adresse: "", telephone: `+4179010${1000 + n}`, email: "", notes: "" });
  return E.inserer("dossiers", { ref: `ECR-${++n}`, client_id: client.id, pays: "", bandeau: "", accepte_le: "2026-12-01", annule: false, notes: "" });
}
const carte = (d, service = {}) => ({ id: `carte-${++n}`, genre: "reservation", titre: "Ajout", statut: "proposee", avertissements: [], donnees: { dossier_id: d.id, service: { libelle: "Transfert essai", texte: "Transfert essai", date: "2026-12-27", heure_pickup: "", lieu_pickup: "", adultes: 1, enfants: 0, sieges: 0, sieges_bebe: 0, prix: 1500, prix_saisi: true, ...service } } });
const ecrite = (r) => E.etat.brut.reservations.find((x) => x.id === r.reservation.id);
const valider = async (c) => {
  const r = await V.ajouterParCarte(c, "Service ajouté au dossier.");
  assert.equal(r.ok, true, r.motif);
  return ecrite(r);
};

test("carte de l'Assistant : aucune valeur de départ, « 1 adulte » reste 1 et rien ne s'ajoute", async () => {
  regler({});
  const partenaire = await E.inserer("partenaires", { nom: "Partenaire Départ", categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true });
  const sans = await valider(carte(await dossier()));
  regler({ reservation: { adultes: { defaut: "2" }, enfants: { defaut: "1" }, partenaire: { defaut: partenaire.id }, heure: { defaut: "07:00" }, lieu: { defaut: "Lieu de départ" }, notes: { defaut: "Note de départ" } } });
  const avec = await valider(carte(await dossier()));
  for (const k of ["personnes", "partenaire_id", "heure_pickup", "lieu_pickup", "notes", "montant_vente"]) assert.deepEqual(avec[k], sans[k], k);
  assert.equal(avec.personnes.adultes, 1);
  assert.equal(avec.personnes.enfants, 0);
  // La même carte ouverte avec « Vérifier avant » : le formulaire montre ce qui a été validé.
  const vue = formulaireReservation({ dossier_id: (await dossier()).id, libelle: "Transfert essai", personnes: { adultes: 1, enfants: 0 } }, () => {}, { carte: true });
  assert.deepEqual(["r-ad", "r-enf", "r-heure", "r-part"].map((id) => champDe(vue, id).value), ["1", "0", "", ""]);
});

test("réservation à la main : ce que l'appelant apporte reste, le reste prend la valeur de départ", async () => {
  regler({ reservation: { adultes: { defaut: "2" }, enfants: { defaut: "1" }, heure: { defaut: "07:00" } } });
  const d = await dossier();
  const vide = formulaireReservation({ dossier_id: d.id }, () => {});
  assert.deepEqual(["r-ad", "r-enf", "r-heure"].map((id) => champDe(vide, id).value), ["2", "1", "07:00"]);
  const apporte = formulaireReservation({ dossier_id: d.id, personnes: { adultes: 1, enfants: 0 } }, () => {});
  assert.deepEqual(["r-ad", "r-enf", "r-heure"].map((id) => champDe(apporte, id).value), ["1", "0", "07:00"]);
});

test("« Partenaire » ne se masque pas : le catalogue, le prix et le voucher en dépendent", async () => {
  const F = await import("../src/gestion/js/ecrans-formulaires-calc.mjs");
  assert.deepEqual(F.nettoyerRegles("reservation", { partenaire: { masque: true } }), {});
  regler({ reservation: { partenaire: { masque: true } } });
  const f = formulaireReservation({ dossier_id: (await dossier()).id }, () => {});
  assert.notEqual(boiteDe(f, "r-part").style.display, "none");
});

test("un champ obligatoire ne bloque pas la carte de l'Assistant, il reste exigé dans le formulaire", async () => {
  regler({ reservation: { reference: { requis: true }, lieu: { requis: true } } });
  const r = await valider(carte(await dossier()));
  assert.equal(r.reference_partenaire || "", "");
  const d = await dossier();
  const f = formulaireReservation({ dossier_id: d.id, libelle: "Transfert essai" }, () => {});
  // À l'écran (le DOM minimal ignore la capture, l'envoi lui-même est essayé par tests/navigateur/ecrans.spec.mjs).
  assert.equal(champDe(f, "r-ref").getAttribute("aria-required"), "true");
});

test("nouveau partenaire : la valeur de départ ne remplace pas ce que la brochure apporte", async () => {
  const { typesPartenaires } = await import("../src/gestion/js/types-partenaires-calc.mjs");
  regler({});
  const types = typesPartenaires(E.reglages());
  const [lu, depart] = [types[0].cle, types[1].cle];
  regler({ partenaire: { type: { defaut: depart }, reglement: { defaut: "nous" }, zone: { defaut: "Zone de départ" } } });
  const brochure = formulairePartenaire({ nom: "Lu sur la brochure", groupe: lu, contact: { zone: "Zone lue" }, regles: { mode_reglement: "sur_place" } }, () => {});
  assert.deepEqual(["p-groupe", "p-zone", "p-mode"].map((id) => champDe(brochure, id).value), [lu, "Zone lue", "sur_place"]);
  const neuf = formulairePartenaire({}, () => {});
  assert.deepEqual(["p-groupe", "p-zone", "p-mode"].map((id) => champDe(neuf, id).value), [depart, "Zone de départ", "nous"]);
});

test("« Chez nous » est la valeur du formulaire : un règlement masqué le reste, et se choisit comme valeur de départ", async () => {
  regler({ partenaire: { reglement: { masque: true } } });
  const f = formulairePartenaire({ id: "11111111-1111-4111-8111-111111111111", nom: "Payé chez nous", contact: {}, regles: {} }, () => {});
  assert.equal(boiteDe(f, "p-mode").style.display, "none");
  regler({});
  const P = await import("../src/gestion/js/views/personnaliser.mjs");
  P.ouvrirFormulaire("partenaire");
  await dom.attendre();
  assert.deepEqual(dom.parId("ec-def-reglement").querySelectorAll("option").map((o) => o.value), ["", "nous", "sur_place"]);
  document.body.replaceChildren();
});

test("la fiche partagée d'une autre entreprise ne prend ni les champs masqués ni les obligatoires d'ici", async () => {
  const autre = E.etat.brut.entites.find((e) => e.id !== excursions.id && E.partageClientsPermis(e.id, excursions.id));
  assert.ok(autre, "la démo partage les clients d'une entreprise avec l'agence d'excursions");
  regler({ client: { email: { masque: true }, telephone: { requis: true, nom: "Mobile" } } });
  const ouvrir = (entite) => {
    document.body.replaceChildren();
    ouvrirFicheClientModal({ id: "22222222-2222-4222-8222-222222222222", entite_id: entite, civilite: "", prenom: "", nom: "Fiche Essai", telephone: "", email: "", adresse: "", notes: "" });
    return document.body;
  };
  const ici = ouvrir(excursions.id);
  assert.equal(boiteDe(ici, "c-email").style.display, "none");
  assert.equal(champDe(ici, "c-tel").getAttribute("aria-required"), "true");
  const partagee = ouvrir(autre.id);
  assert.notEqual(boiteDe(partagee, "c-email").style.display, "none");
  assert.equal(champDe(partagee, "c-tel").getAttribute("aria-required"), null);
  assert.ok(!partagee.textContent.includes("Mobile"));
  document.body.replaceChildren();
});
