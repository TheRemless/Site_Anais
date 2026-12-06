// Les gestes de la fiche dossier sur la démo (refonte de la fiche, 06.12.2026) : paiement retiré gardé barré, « garder le reste », annuler plusieurs services depuis
// une seule fenêtre, défaire, rétablir. La démo applique les mêmes contrôles que les fonctions de la base (migrations 265 à 267, essayées sur Postgres par
// docs/gestion/verif-fiche-argent.mjs). Données inventées de la démo.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
{
  let proto = Object.getPrototypeOf(document.createElement("div"));
  while (!Object.hasOwn(proto, "querySelectorAll")) proto = Object.getPrototypeOf(proto);
  const tous = proto.querySelectorAll;
  proto.querySelectorAll = function (sel) {
    if (!sel.includes(":scope")) return tous.call(this, sel);
    return sel.split(",").flatMap((chemin) => chemin.trim().replace(/^:scope\s*>\s*/, "").split(/\s*>\s*/).reduce((niveau, c) => niveau.flatMap((e) => e.children.filter((x) => x.matches(c))), [this]));
  };
}
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { ouvrirAnnulation, ouvrirRetablissement } = await import("../src/gestion/js/views/annuler-services.mjs");
const { retirerPaiement, garderLeReste } = await import("../src/gestion/js/views/fiche-gestes.mjs");
const { ajouterJours, aujourdhui } = await import("../src/gestion/js/calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const secret = etat.brut.entites.find((e) => e.slug === "excursions");
if (etat.entiteId !== secret.id) await E.changerEntite(secret.id, { naviguer: false });
beforeEach(() => document.body.replaceChildren());
const attendre = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.body.querySelector(s);
const total = (id) => E.resumeDossier(id).total;
const reservationsDe = (id) => etat.brut.reservations.filter((r) => r.dossier_id === id);
const statuts = (id) => reservationsDe(id).map((r) => r.statut);
const jour = (n) => ajouterJours(aujourdhui(), n);

// Un dossier de la démo à trois services (un passé, deux à venir) : créé ici, rien d'une vraie personne.
async function dossierTrois({ recu = 0 } = {}) {
  const client = etat.brut.clients.find((c) => c.entite_id === secret.id) || etat.brut.clients[0];
  const d = await E.inserer("dossiers", { ref: `EX-ESSAI-${Math.random().toString(36).slice(2, 7)}`, client_id: client.id, pays: "", bandeau: "", date_depart: null, date_retour: null, accepte_le: null, annule: false, notes: "" });
  const lignes = [1000, 2000, 3000].map((u, i) => ({ id: `ESS-${d.id}-${i}`, kind: "ligne", libelle: `Service essai ${i + 1}`, qte: 1, unite: u, date_service: jour([-2, 3, 5][i]) }));
  const doc = await E.inserer("documents", { dossier_id: d.id, type: "facture", date_emission: aujourdhui(), envoye_le: null, updated_at: new Date().toISOString(), contenu: { devise: "THB", lignes } });
  for (let i = 0; i < 3; i++) await E.inserer("reservations", { dossier_id: d.id, ligne_id: lignes[i].id, libelle: lignes[i].libelle, date_service: lignes[i].date_service, heure_pickup: "09:00", personnes: { adultes: 2, enfants: 0 }, statut: "confirme", montant_vente: lignes[i].unite, paye_sur_place: false, details: { lignes_ids: [lignes[i].id] } });
  if (recu) await E.inserer("paiements", { dossier_id: d.id, date: aujourdhui(), montant: recu, type: "acompte", moyen: "virement", note: "" });
  await E.chargerDossier(d.id);
  return { d, doc };
}
const remplirEtEnvoyer = async (motif) => {
  const form = $(".annul-fenetre");
  assert.ok(form, "la fenêtre d'annulation est ouverte");
  const champ = $("#annul-motif");
  champ.value = motif;
  form.requestSubmit();
  await attendre(80);
};

test("paiement retiré : il quitte les totaux, reste dans le dossier avec son motif, et se remet", async () => {
  const { d } = await dossierTrois({ recu: 1500 });
  await E.inserer("paiements", { dossier_id: d.id, date: aujourdhui(), montant: 500, type: "solde", moyen: "especes", note: "" });
  await E.chargerDossier(d.id);
  assert.equal(E.resumeDossier(d.id).recu, 2000);
  const p = etat.brut.paiements.find((x) => x.dossier_id === d.id && x.montant === 1500);
  const r = await etat.store.paiementRetirer(p.id, "Saisi par erreur", p.updated_at);
  assert.equal(r.ok, true);
  await E.chargerDossier(d.id);
  assert.equal(E.resumeDossier(d.id).recu, 500, "le paiement retiré ne compte plus");
  assert.deepEqual(E.paiementsRetiresDe(d.id).map((x) => [x.montant, x.motif]), [[1500, "Saisi par erreur"]]);
  assert.equal((await etat.store.paiementRetirer(p.id, "Autre", null)).deja, true, "retiré deux fois : rien de plus");
  assert.equal((await etat.store.paiementRetirer("inconnu", "x", null)).raison, "introuvable");
  assert.equal((await etat.store.paiementRetirer(etat.brut.paiements.find((x) => x.dossier_id === d.id).id, " ", null)).raison, "motif");
  const retire = E.paiementsRetiresDe(d.id)[0];
  assert.equal((await etat.store.paiementRetablir(retire.id)).ok, true);
  await E.chargerDossier(d.id);
  assert.equal(E.resumeDossier(d.id).recu, 2000, "remis : le total revient");
  assert.deepEqual(E.paiementsRetiresDe(d.id), []);
  assert.equal((await etat.store.paiementRetablir(retire.id)).raison, "introuvable", "rétablir deux fois : rien n'est doublé");
});

test("annuler deux services depuis la fenêtre : facture corrigée, motif, puis défaire", async () => {
  const { d, doc } = await dossierTrois({ recu: 1000 });
  const rs = reservationsDe(d.id);
  await ouvrirAnnulation({ dossierId: d.id, cible: rs[1].id });
  assert.ok($(".annul-fenetre"));
  // Le service ouvert est coché, le service passé ne l'est pas.
  assert.equal($(`#annul-${rs[1].id}`).checked, true);
  assert.equal($(`#annul-${rs[0].id}`).checked, false, "un service passé n'est pas coché d'office");
  $(`#annul-${rs[2].id}`).checked = true;
  $(`#annul-${rs[2].id}`).dispatchEvent(new Event("change", { bubbles: true }));
  assert.match($(".annul-apercu").textContent, /Nouveau total : .*1.?000 \(avant .*6.?000\)/, "le nouveau total est dit avant de valider");
  // Motif obligatoire.
  $(".annul-fenetre").requestSubmit();
  await attendre();
  assert.deepEqual(statuts(d.id), ["confirme", "confirme", "confirme"], "sans motif, rien n'est écrit");
  await remplirEtEnvoyer("Météo");
  assert.deepEqual(statuts(d.id), ["confirme", "annule", "annule"]);
  assert.equal(total(d.id), 1000, "les lignes des deux services quittent la facture");
  assert.deepEqual(etat.brut.documents.find((x) => x.id === doc.id).contenu.lignes.map((l) => l.id), [`ESS-${d.id}-0`]);
  const annulations = E.annulationsDe(d.id);
  assert.equal(annulations.length, 1);
  assert.equal(annulations[0].motif, "Météo");
  assert.equal(reservationsDe(d.id)[1].details.annule_motif, "Météo");
  assert.equal(etat.brut.dossiers.find((x) => x.id === d.id).annule, false, "un service reste actif : le dossier reste ouvert");
  // Défaire : tout revient.
  const { defaire } = await import("../src/gestion/js/views/annuler-services.mjs");
  assert.equal(await defaire(annulations[0], d.id), true);
  assert.deepEqual(statuts(d.id), ["confirme", "confirme", "confirme"]);
  assert.equal(total(d.id), 6000);
  assert.equal((await etat.store.annulationDefaire(annulations[0].id)).deja, true, "défait deux fois : rien de plus");
});

test("annuler tous les services annule le dossier ; rétablir remet les lignes sur la facture et le dossier en route", async () => {
  const { d, doc } = await dossierTrois({ recu: 5000 });
  const rs = reservationsDe(d.id);
  await ouvrirAnnulation({ dossierId: d.id });
  for (const r of rs) {
    $(`#annul-${r.id}`).checked = true;
    $(`#annul-${r.id}`).dispatchEvent(new Event("change", { bubbles: true }));
  }
  assert.match($(".annul-apercu").textContent, /À rembourser au client : .*5.?000/, "tout est annulé : le reçu est à rendre");
  await remplirEtEnvoyer("Annulé par le client");
  assert.equal(etat.brut.dossiers.find((x) => x.id === d.id).annule, true);
  assert.equal(E.resumeDossier(d.id).dossier.a_rembourser, 5000);
  document.body.replaceChildren();
  // Garder le reste : l'alerte se ferme, rien n'est écrit dans les paiements.
  const avant = etat.brut.paiements.filter((x) => x.dossier_id === d.id).length;
  const garde = garderLeReste(etat.brut.dossiers.find((x) => x.id === d.id), 5000, { devise: "THB" });
  await attendre();
  $("#motif-saisie").value = "Frais d'annulation";
  $("#motif-saisie").closest("form").requestSubmit();
  assert.equal(await garde, true);
  assert.equal(E.resumeDossier(d.id).dossier.a_rembourser, 0, "l'alerte « à rembourser » est fermée");
  assert.equal(E.resumeDossier(d.id).recu, 5000, "le reçu ne bouge pas");
  assert.equal(etat.brut.paiements.filter((x) => x.dossier_id === d.id).length, avant, "aucun paiement écrit");
  assert.equal(E.gardeDe(d.id).montant, 5000);
  assert.equal(E.gardeDe(d.id).motif, "Frais d'annulation");
  // Rétablir : les services reviennent, les lignes aussi, le dossier reprend.
  document.body.replaceChildren();
  await ouvrirRetablissement({ dossierId: d.id });
  assert.ok($(".annul-fenetre"));
  $(".annul-fenetre").requestSubmit();
  await attendre(80);
  assert.deepEqual(statuts(d.id), ["confirme", "confirme", "confirme"]);
  assert.equal(etat.brut.dossiers.find((x) => x.id === d.id).annule, false);
  assert.deepEqual(etat.brut.documents.find((x) => x.id === doc.id).contenu.lignes.map((l) => l.id), [0, 1, 2].map((i) => `ESS-${d.id}-${i}`), "les lignes reviennent dans l'ordre");
  assert.equal(total(d.id), 6000);
  assert.ok(!("annule_motif" in (reservationsDe(d.id)[0].details || {})), "les marques d'annulation disparaissent");
  assert.equal(E.gardeDe(d.id), null, "rétablis, les services redonnent leur dû : 5000 reçus ne dépassent plus 6000, la décision « garder le reste » se ramène à rien et disparaît");
});

test("refus de la base simulée : service déjà annulé, version périmée, client prévenu, sans droit", async () => {
  const { d } = await dossierTrois();
  const rs = reservationsDe(d.id);
  const r1 = await etat.store.servicesAnnuler({ dossierId: d.id, services: [{ id: rs[1].id, vu: rs[1].updated_at, lignes: [] }], motif: "Test", documents: [], annulerDossier: false });
  assert.equal(r1.ok, true);
  const deux = await etat.store.servicesAnnuler({ dossierId: d.id, services: [{ id: rs[1].id, vu: null, lignes: [] }], motif: "Test", documents: [] });
  assert.deepEqual([deux.ok, deux.raison], [false, "deja"], "deux personnes annulent le même service : la seconde ne change rien");
  const vieux = await etat.store.servicesAnnuler({ dossierId: d.id, services: [{ id: rs[2].id, vu: "2020-01-01T00:00:00Z", lignes: [] }], motif: "Test", documents: [] });
  assert.deepEqual([vieux.ok, vieux.raison], [false, "change"]);
  assert.equal(reservationsDe(d.id)[2].statut, "confirme", "rien n'est écrit à moitié");
  assert.equal((await etat.store.servicesAnnuler({ dossierId: d.id, services: [{ id: rs[2].id }], motif: "", documents: [] })).raison, "motif");
  await etat.store.annulationPrevenue(r1.annulation.id);
  assert.equal((await etat.store.annulationDefaire(r1.annulation.id)).raison, "prevenu", "le client est prévenu : plus de « Défaire »");
  assert.equal((await etat.store.servicesRetablir({ dossierId: d.id, services: [{ id: rs[0].id }] })).raison, "pas_annule");
  assert.equal((await etat.store.servicesRetablir({ dossierId: d.id, services: [{ id: rs[1].id }] })).ok, true, "« Rétablir » reste possible");
  assert.equal(statuts(d.id)[1], "confirme");
});

test("retirer un paiement par la fenêtre demande un motif", async () => {
  const { d } = await dossierTrois({ recu: 800 });
  const p = etat.brut.paiements.find((x) => x.dossier_id === d.id);
  const fait = retirerPaiement(p, { devise: "THB" });
  await attendre();
  assert.ok($("#motif-saisie"), "la fenêtre demande le motif");
  $("#motif-saisie").closest("form").requestSubmit();
  await attendre();
  assert.equal(etat.brut.paiements.filter((x) => x.dossier_id === d.id).length, 1, "sans motif, le paiement reste");
  $("#motif-saisie").value = "Doublon";
  $("#motif-saisie").closest("form").requestSubmit();
  assert.equal(await fait, true);
  assert.equal(etat.brut.paiements.filter((x) => x.dossier_id === d.id).length, 0);
  assert.equal(E.paiementsRetiresDe(d.id)[0].motif, "Doublon");
});
