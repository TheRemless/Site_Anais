// Fenêtre « Prestation d'un partenaire » : rien de ce qui est choisi ne se perd en silence (vu le 05.12.2026 sur la démo agence). Une rangée
// touchée en bas de liste s'ouvrait avec « Ajouter » hors de vue ; « Terminé » fermait alors la fenêtre sans rien ajouter ni prévenir.
// La même question vaut pour les trois onglets et pour toutes les fermetures voulues (Terminé, croix, Échap). Données inventées.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

const dom = installerDom();
globalThis.location.search = "?demo=agence";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
// La démo « agence » n'a pas de trajet : un départ inventé pour l'onglet Trajets.
await E.inserer("trajets", { partenaire_id: E.etat.db.partenaires[0].id, de: "Port Exemple", vers: "Île Exemple", depart: "09:00", mode: "ferry", duree: "1 h", periode: "", prix_adulte: 20, prix_enfant: 10, actif: true });
const { choisirPrestation } = await import("../src/gestion/js/views/choix-prestation.mjs");
// Les libellés passent par tr() : la démo « agence » est en anglais, l'essai ne recopie pas les traductions.
const { tr } = await import("../src/gestion/js/i18n.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

// Qui fait défiler quoi : le navigateur n'est pas là, on note les demandes.
let defiles = [];
Object.getPrototypeOf(dom.document.body).scrollIntoView = function (o) {
  defiles.push({ el: this, options: o });
};
const body = dom.document.body;
const fenetres = () => body.querySelectorAll(".modal-fond").filter((f) => !f.classList.contains("sort"));
const picker = () => body.querySelector(".choix-prestation");
const question = () => fenetres().map((f) => f.querySelector(".cp-question")).find(Boolean) || null;
const bouton = (texte, dans) => dans.querySelectorAll("button").find((b) => b.textContent === texte);
const rangee = (nom) => picker().querySelectorAll(".choix-tete").find((b) => b.textContent.includes(nom));
const termine = () => picker().querySelector(".barre-modal button");
const onglet = (nom) => bouton(nom, picker().querySelector(".sous-onglets"));

let ajoutes = [];
let fermer = null;
async function ouvrir() {
  while (body.firstChild) body.firstChild.remove();
  ajoutes = [];
  defiles = [];
  fermer = choisirPrestation({ langue: "en", devise: "EUR", onAjout: (l) => ajoutes.push(...l) });
  await dom.attendre();
}
const ouverte = () => !!picker() && picker().closest(".modal-fond").isConnected && !picker().closest(".modal-fond").classList.contains("sort");
const cliquer = async (b) => {
  assert.ok(b, "le bouton attendu est à l'écran");
  b.click();
  await dom.attendre();
};

const tarif = () => E.etat.db.prestations.find((p) => p.libelle.startsWith("Island hopping, full day"));
beforeEach(async () => {
  await ouvrir();
});

test("une rangée touchée défile jusqu'à montrer « Ajouter »", async () => {
  await cliquer(rangee(tarif().libelle));
  const li = picker().querySelector(".choix.deplie");
  assert.ok(li, "la rangée est dépliée");
  assert.ok(defiles.some((d) => d.el === li && d.options.block === "nearest"), "la rangée dépliée est amenée dans la zone visible");
  defiles = [];
  await cliquer(rangee(tarif().libelle));
  assert.equal(defiles.length, 0, "refermer une rangée ne fait rien défiler");
});

test("« Terminé » avec un tarif ouvert non ajouté : demande, ne ferme pas", async () => {
  await cliquer(rangee(tarif().libelle));
  await cliquer(termine());
  assert.ok(ouverte(), "la fenêtre reste ouverte");
  assert.ok(question(), "une question est posée");
  assert.match(question().textContent, new RegExp(tarif().libelle));
  assert.equal(ajoutes.length, 0);
});

test("« Ajouter et fermer » ajoute le tarif avec la quantité tapée, puis ferme", async () => {
  await cliquer(rangee(tarif().libelle));
  dom.saisir(dom.parId(`cp-q-${tarif().id}`), "3");
  await cliquer(termine());
  await cliquer(bouton(tr("Ajouter et fermer"), question()));
  assert.equal(ajoutes.length, 1);
  assert.equal(ajoutes[0].qte, 3);
  assert.ok(!ouverte());
});

test("« Fermer sans ajouter » ferme sans rien ajouter", async () => {
  await cliquer(rangee(tarif().libelle));
  await cliquer(termine());
  await cliquer(bouton(tr("Fermer sans ajouter"), question()));
  assert.equal(ajoutes.length, 0);
  assert.ok(!ouverte());
});

test("la croix de la fenêtre pose la même question ; sa croix à elle ramène au choix", async () => {
  await cliquer(rangee(tarif().libelle));
  await cliquer(picker().closest(".modal").querySelector(".modal-tete button"));
  assert.ok(question() && ouverte());
  await cliquer(question().closest(".modal").querySelector(".modal-tete button"));
  assert.ok(ouverte());
  assert.ok(!question());
  assert.ok(picker().querySelector(".choix.deplie"), "le tarif choisi est toujours là");
});

test("rien de choisi, ou rangée refermée, ou déjà ajouté : « Terminé » ferme sans question", async () => {
  await cliquer(termine());
  assert.ok(!ouverte());

  await ouvrir();
  await cliquer(rangee(tarif().libelle));
  await cliquer(rangee(tarif().libelle));
  await cliquer(termine());
  assert.ok(!ouverte(), "rangée refermée : abandonnée");

  await ouvrir();
  await cliquer(rangee(tarif().libelle));
  await cliquer(bouton(tr("Ajouter"), picker().querySelector(".choix-detail")));
  await cliquer(termine());
  assert.ok(!ouverte(), "déjà ajouté");
  assert.equal(ajoutes.length, 1);
});

test("une quantité tapée tient quand la liste se redessine, et le tarif masqué par la recherche est encore demandé", async () => {
  await cliquer(rangee(tarif().libelle));
  dom.saisir(dom.parId(`cp-q-${tarif().id}`), "4");
  dom.saisir(dom.parId("cp-date"), "2027-01-15");
  assert.equal(dom.parId(`cp-q-${tarif().id}`).value, "4");
  dom.saisir(dom.parId("cp-q"), "zzzz");
  await cliquer(termine());
  await cliquer(bouton(tr("Ajouter et fermer"), question()));
  assert.deepEqual(ajoutes.map((l) => [l.qte, l.date_service]), [[4, "2027-01-15"]]);
});

test("un tarif modifié puis laissé pour un autre : les deux sont demandés et ajoutés", async () => {
  const autre = E.etat.db.prestations.find((p) => p.libelle.startsWith("Island hopping, child"));
  await cliquer(rangee(tarif().libelle));
  dom.saisir(dom.parId(`cp-q-${tarif().id}`), "2");
  await cliquer(rangee(autre.libelle));
  await cliquer(termine());
  assert.match(question().textContent, new RegExp(tarif().libelle));
  assert.match(question().textContent, new RegExp(autre.libelle));
  await cliquer(bouton(tr("Tout ajouter et fermer"), question()));
  assert.equal(ajoutes.length, 2);
  assert.ok(!ouverte());
});

test("onglet Trajets : des personnes changées sans « Ajouter » sont demandées", async () => {
  await cliquer(onglet(tr("Trajets")));
  const adultes = picker().querySelectorAll(".choix-qte input")[0];
  assert.ok(adultes, "la démo a des trajets");
  dom.saisir(adultes, "2");
  await cliquer(onglet(tr("Tarifs")));
  await cliquer(termine());
  assert.ok(question() && ouverte());
  await cliquer(bouton(tr("Ajouter et fermer"), question()));
  assert.ok(ajoutes.length >= 1);
  assert.equal(ajoutes[0].personnes.adultes, 2);
  assert.ok(!ouverte());
});

test("onglet Autre prestation : un formulaire rempli est demandé ; incomplet, la fenêtre reste avec l'erreur", async () => {
  await cliquer(onglet(tr("Autre prestation")));
  dom.saisir(dom.parId("cp-l-nom"), "Tuk-tuk to the pier");
  await cliquer(onglet(tr("Tarifs")));
  await cliquer(termine());
  assert.match(question().textContent, /Tuk-tuk to the pier/);
  await cliquer(bouton(tr("Ajouter et fermer"), question()));
  assert.ok(ouverte(), "sans prix, rien n'est ajouté et la fenêtre reste");
  assert.equal(ajoutes.length, 0);
  assert.equal(picker().querySelector(".choix-libre").hidden, false, "on est ramené sur le formulaire");
  const refus = tr("Indiquez le prix de vente, 0 si la prestation est offerte.");
  assert.equal(picker().querySelector(".erreur-form").textContent, refus);
  assert.ok(body.querySelectorAll(".toast").some((t) => t.textContent.includes(refus)), "le refus se lit même quand le bas du formulaire est hors de vue");
  dom.saisir(dom.parId("cp-l-prix"), "300");
  await cliquer(termine());
  await cliquer(bouton(tr("Ajouter et fermer"), question()));
  assert.deepEqual(ajoutes.map((l) => l.titre || l.libelle), ["Tuk-tuk to the pier"]);
  assert.ok(!ouverte());
});

test("onglet Trajets : « Ajouter » deux fois reprend les personnes affichées, puis « Terminé » ne demande rien", async () => {
  await cliquer(onglet(tr("Trajets")));
  dom.saisir(picker().querySelectorAll(".choix-qte input")[0], "2");
  const ajouter = bouton(tr("Ajouter"), picker().querySelector(".choix-actions"));
  await cliquer(ajouter);
  await cliquer(ajouter);
  assert.deepEqual(ajoutes.map((l) => l.personnes.adultes), [2, 2]);
  await cliquer(termine());
  assert.ok(!ouverte());
});

test("un ajout refusé n'abandonne pas le tarif seulement ouvert", async () => {
  const a = tarif();
  const option = await E.inserer("prestations", { partenaire_id: a.partenaire_id, famille: a.famille, groupe: a.groupe, libelle: "Option Exemple", libelle_en: "Option Exemple", prix_vente: 5, unite: "pp", actif: true, option_de: [a.id] });
  await ouvrir();
  const b = E.etat.db.prestations.find((p) => p.libelle.startsWith("Island hopping, child"));
  await cliquer(rangee(a.libelle));
  dom.saisir(dom.parId(`cp-o-${a.id}-${option.id}`), "");
  await cliquer(rangee(b.libelle));
  await cliquer(termine());
  await cliquer(bouton(tr("Tout ajouter et fermer"), question()));
  assert.ok(ouverte(), "l'option sans prix est refusée");
  await cliquer(termine());
  assert.match(question().textContent, new RegExp(a.libelle));
  assert.match(question().textContent, new RegExp(b.libelle), "le tarif ouvert avant le refus est encore demandé");
  await E.supprimer("prestations", option.id);
});
