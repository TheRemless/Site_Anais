// La carte « Annulation » sur le monde de la démo (refonte du 06.12.2026) : ce que l'écran relit, compare et écrit au clic, avec le vrai code de la carte
// (views/agent-annulation.mjs) et la copie « démonstration » de la base. Données de la démonstration, inventées.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
const stock = new Map();
globalThis.localStorage = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
const [{ etat, recharger }, { creer }, V] = await Promise.all([import("../src/gestion/js/etat.mjs"), import("../src/gestion/js/store-local.mjs"), import("../src/gestion/js/views/agent-annulation.mjs")]);

let store;
const cleDemo = () => [...stock.keys()].find((k) => k.startsWith("gestion-zwald-demo-v"));
const brut = () => JSON.parse(localStorage.getItem(cleDemo()));
const ecrireBrut = (f) => {
  const d = brut();
  f(d);
  localStorage.setItem(cleDemo(), JSON.stringify(d));
};
async function monde() {
  stock.clear();
  store = creer();
  await store.charger();
  etat.store = store;
  etat.session = await store.session();
  await recharger();
  return brut();
}
// Un dossier d'Excursions à trois services, tous sur la facture.
const dossierDe = (d, ref) => d.dossiers.find((x) => x.ref === ref);
let rang = 0;
function garder(d, ref, { tous = true } = {}) {
  const dossier = dossierDe(d, ref);
  const services = d.reservations.filter((r) => r.dossier_id === dossier.id);
  const visees = tous ? services : services.slice(0, 1);
  const c = d.clients.find((x) => x.id === dossier.client_id) || {};
  const id = `00000000-0000-4000-8000-${String(++rang + 700).padStart(12, "0")}`;
  const carte = { id, conversation_id: "conv-annulation", genre: "annulation", titre: `Annulation ${ref}`, statut: "proposee", cree_le: new Date().toISOString(), avertissements: [], donnees: { dossier_id: dossier.id, dossier_ref: ref, entite_id: dossier.entite_id, client: [c.prenom, c.nom].filter(Boolean).join(" "), reservation_ids: visees.map((r) => r.id), services: visees.map((r) => ({ id: r.id, libelle: r.libelle, date: r.date_service, heure: r.heure_pickup || "" })), tous, raison: "" } };
  ecrireBrut((x) => {
    if (!x.agent_conversations.some((v) => v.id === "conv-annulation")) x.agent_conversations.push({ id: "conv-annulation", entite_id: dossier.entite_id, user_id: etat.session.id || etat.moi.user_id, titre: "Essai", statut: "ouverte", droits_requis: [], cree_le: new Date().toISOString(), maj_le: new Date().toISOString() });
    x.agent_cartes.push(carte);
  });
  return { carte, dossier, services };
}
// La carte montrée, comme l'écran la dessine, puis prise et validée comme au clic.
async function montrer(carte) {
  await recharger();
  let redessins = 0;
  const a = V.carteAnnulation(carte, { valider: () => {}, changer: () => redessins++ });
  await new Promise((ok) => setTimeout(ok, 30));
  return { ...V.carteAnnulation(carte, { valider: () => {}, changer: () => redessins++ }), vue: a };
}
async function valider(carte) {
  store = creer();
  await store.charger();
  etat.store = store;
  await recharger();
  await store.agentPrendreCarteEquipe(carte.id);
  return V.ecrireAnnulation(carte);
}
const texte = (corps) => corps.map((n) => (n && n.textContent) || "").join(" ");

test("carte annulation : montre les services, la facture allégée, le reste et le message ; rien n'est écrit avant le clic", async () => {
  const d = await monde();
  const { carte, dossier } = garder(d, "EX-2026-0060");
  const m = await montrer(carte);
  const t = texte(m.corps);
  assert.match(t, /EX-2026-0060/);
  assert.match(t, /Message au client|Message to the client/);
  assert.ok(m.action && /service/.test(m.action.libelle), m.action && m.action.libelle);
  assert.ok(brut().reservations.filter((r) => r.dossier_id === dossier.id).every((r) => r.statut !== "annule"), "montrer n'écrit rien");
  assert.equal(dossierDe(brut(), "EX-2026-0060").annule, false);
});

test("carte annulation : au clic tout s'écrit, la carte est validée, défaire remet comme avant", async () => {
  const d = await monde();
  const { carte, dossier } = garder(d, "EX-2026-0060");
  await montrer(carte);
  const avant = brut();
  const lignesAvant = avant.documents.find((x) => x.dossier_id === dossier.id).contenu.lignes.length;
  const r = await valider(carte);
  assert.equal(r.ok, true, r.motif);
  const apres = brut();
  assert.ok(apres.reservations.filter((x) => x.dossier_id === dossier.id).every((x) => x.statut === "annule"));
  assert.equal(dossierDe(apres, "EX-2026-0060").annule, true);
  assert.equal(apres.documents.find((x) => x.dossier_id === dossier.id).contenu.lignes.length, 0);
  assert.equal(apres.agent_cartes.find((x) => x.id === carte.id).statut, "validee");
  const c2 = apres.agent_cartes.find((x) => x.id === carte.id);
  assert.ok(V.peutDefaire(c2), "défaire est permis dans l'heure");
  const x = await store.agentAnnulation(carte.id);
  assert.equal(x.ok, true);
  const retour = brut();
  assert.ok(retour.reservations.filter((r) => r.dossier_id === dossier.id).every((r) => r.statut === "confirme"));
  assert.equal(dossierDe(retour, "EX-2026-0060").annule, false);
  assert.equal(retour.documents.find((r) => r.dossier_id === dossier.id).contenu.lignes.length, lignesAvant);
  assert.equal(V.peutDefaire(retour.agent_cartes.find((y) => y.id === carte.id)), false, "défaite : plus rien à défaire");
});

test("carte annulation : une fiche a bougé entre l'affichage et le clic, rien n'est écrit, la carte se redessine, puis elle passe", async () => {
  const d = await monde();
  const { carte, dossier, services } = garder(d, "EX-2026-0060");
  await montrer(carte);
  // Une collègue modifie un service : sa version change.
  ecrireBrut((x) => {
    const r = x.reservations.find((y) => y.id === services[2].id);
    r.lieu_pickup = "Un autre lieu";
    r.updated_at = new Date(Date.now() + 5000).toISOString();
  });
  const r1 = await valider(carte);
  assert.equal(r1.ok, false);
  assert.equal(r1.redessiner, true, JSON.stringify(r1));
  assert.match(r1.motif, /changé depuis l'affichage/);
  assert.ok(brut().reservations.filter((r) => r.dossier_id === dossier.id).every((r) => r.statut !== "annule"), "rien n'est écrit");
  assert.equal(brut().agent_cartes.find((x) => x.id === carte.id).statut, "proposee");
  // La carte se redessine avec ce que les fiches disent maintenant ; la personne valide de nouveau.
  await montrer(carte);
  const r2 = await valider(carte);
  assert.equal(r2.ok, true, r2.motif);
});

test("carte annulation : la base refuse (la fiche bouge entre la relecture et l'écriture) : rien n'est écrit, motif clair", async () => {
  const d = await monde();
  const { carte, dossier } = garder(d, "EX-2026-0060");
  await montrer(carte);
  store = creer();
  await store.charger();
  // La fiche (services_annuler, 267) refuse sans rien écrire : { ok: false, raison }.
  etat.store = Object.assign(store, { agentAnnulation: async () => ({ ok: false, raison: "change", id: "x" }) });
  await recharger();
  await store.agentPrendreCarteEquipe(carte.id);
  const r = await V.ecrireAnnulation(carte);
  assert.equal(r.ok, false);
  assert.match(r.motif, /Le dossier a changé depuis cette carte/);
  assert.ok(brut().reservations.filter((x) => x.dossier_id === dossier.id).every((x) => x.statut !== "annule"));
});

test("carte annulation : la fiche refuse faute de droit, l'écran le dit sans parler d'un dossier changé", async () => {
  const d = await monde();
  const { carte } = garder(d, "EX-2026-0060");
  await montrer(carte);
  store = creer();
  await store.charger();
  etat.store = Object.assign(store, { agentAnnulation: async () => ({ ok: false, raison: "droit" }) });
  await recharger();
  await store.agentPrendreCarteEquipe(carte.id);
  const r = await V.ecrireAnnulation(carte);
  assert.equal(r.ok, false);
  assert.match(r.motif, /ne permet pas cette annulation/);
});

test("carte annulation : une entreprise que la personne ne voit pas n'affiche rien et n'écrit rien", async () => {
  const d = await monde();
  const { carte } = garder(d, "EX-2026-0060");
  const ailleurs = { ...carte, donnees: { ...carte.donnees, entite_id: "00000000-0000-4000-8000-0000000000ff" } };
  const m = V.carteAnnulation(ailleurs, { valider: () => {}, changer: () => {} });
  assert.equal(m.action, null);
  assert.match(texte(m.corps), /entreprise que vous ne voyez pas|company you cannot see/);
});

test("historique : « Défaire » d'une annulation depuis « Ce que l'Assistant a fait » remet le dossier comme avant", async () => {
  const d = await monde();
  const { carte, dossier } = garder(d, "EX-2026-0060");
  await montrer(carte);
  const r = await valider(carte);
  assert.equal(r.ok, true, r.motif);
  assert.equal(dossierDe(brut(), "EX-2026-0060").annule, true);
  // Le magasin relit ce qui est écrit, comme au rechargement de la page.
  store = creer();
  await store.charger();
  etat.store = store;
  await recharger();
  const { vueHistorique } = await import("../src/gestion/js/views/agent-historique.mjs");
  const ecran = await vueHistorique({});
  document.body.append(ecran);
  const bouton = [...ecran.querySelectorAll(".historique-carte button")].find((b) => /Défaire|Undo/.test(b.textContent));
  assert.ok(bouton, `le bouton « Défaire » est là, dans l'heure : ${ecran.textContent.slice(0, 300)} ${JSON.stringify(brut().agent_cartes.find((x) => x.id === carte.id))}`);
  bouton.click();
  await new Promise((ok) => setTimeout(ok, 60));
  const oui = [...document.querySelectorAll(".modal-corps button.danger")].pop();
  assert.ok(oui, "la confirmation de la carte s'ouvre");
  oui.click();
  await new Promise((ok) => setTimeout(ok, 300));
  const retour = brut();
  assert.equal(dossierDe(retour, "EX-2026-0060").annule, false, "le dossier est redevenu comme avant");
  assert.ok(retour.reservations.filter((x) => x.dossier_id === dossier.id).every((x) => x.statut === "confirme"));
  assert.equal([...ecran.querySelectorAll(".historique-carte button")].filter((b) => /Défaire|Undo/.test(b.textContent)).length, 0, "l'écran se relit : plus de bouton");
  assert.match(ecran.textContent, /Défaite|Undone/);
  ecran.remove();
});

test("carte annulation : en mode excursions, les dates du dossier suivent les services restants après l'écriture", async () => {
  const d = await monde();
  const { carte, dossier, services } = garder(d, "EX-2026-0060", { tous: false });
  // Des dates du dossier qui ne sont plus celles des services : la carte doit les remettre juste (sans cela l'essai passerait sans rien faire).
  ecrireBrut((x) => Object.assign(x.dossiers.find((y) => y.id === dossier.id), { date_depart: "2020-01-01", date_retour: "2020-01-09" }));
  await montrer(carte);
  const r = await valider(carte);
  assert.equal(r.ok, true, r.motif);
  const apres = brut();
  const restants = apres.reservations.filter((x) => x.dossier_id === dossier.id && x.statut !== "annule" && x.date_service).map((x) => x.date_service).sort();
  const dos = apres.dossiers.find((x) => x.id === dossier.id);
  assert.ok(restants.length > 0 && services[0].statut !== undefined);
  assert.equal(dos.date_depart, restants[0], "la première date de service restante");
  assert.equal(dos.date_retour, restants.length > 1 && restants[restants.length - 1] !== restants[0] ? restants[restants.length - 1] : null, "la dernière, si elle diffère");
});
