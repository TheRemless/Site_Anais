// Les cartes « correction », « rattachement » et « fusion_clients » de l'Assistant (lot D) : « avant → après » lu sur les fiches d'aujourd'hui,
// « Vérifier avant », validation par une fonction de la base (agent_correction, agent_fusion : migrations 301 et 302), « Annuler » dans l'heure.
// Chargé à la demande, comme les cartes d'annulation. `ctx` : ce que views/agent.mjs prête.
import { h, modal, toast, confirmer } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { etat, reglages, permissionsDe, chargerDossier, recharger, nomClient } from "../etat.mjs";
import { formatMontant, formatDate, totaux } from "../calc.mjs";
import { attenduDepuisFacture } from "../operations-calc.mjs";
import { valeurActuelle, dejaFait, apresReservation, colonnesChangees, colonnesSimples, argentDe } from "../agent-corrections-calc.mjs";
import { suitesDocuments, lieeFacture, resteApresCorrection } from "./suivi-facture.mjs";
import { libelleModele, LIBELLES_REGLEMENT, LIBELLES_SENS } from "./decisions-service.mjs";
import { verifierTelephoneClient, messageTelephone } from "../client-calc.mjs";

const LIBELLES = { partenaire: N_("Partenaire"), reglement: N_("Règlement"), modele_voucher: N_("Voucher"), sens: N_("Sens du trajet"), lieu_pickup: N_("Lieu de pickup"), drop_off: N_("Drop-off"), heure_pickup: N_("Heure de pickup"), adultes: N_("Adultes"), enfants: N_("Enfants"), prix: N_("Prix"), libelle: N_("Prestation"), notes: N_("Notes"), date_depart: N_("Date de départ"), date_retour: N_("Date de retour"), client_id: N_("Client"), nom: N_("Nom"), prenom: N_("Prénom"), telephone: N_("Téléphone"), hotel: N_("Hôtel") };
const programmes = new Map();

const TABLES = { reservation: "reservations", dossier: "dossiers", client: "clients" };
const lire = (table, id) => (etat.brut[table] || []).find((x) => x.id === id) || null;
const cibleDe = (c) => lire(TABLES[c.donnees.cible], c.donnees.cible_id);
const permis = (entiteId, p) => permissionsDe(entiteId).includes(p);

// La valeur d'un champ en clair. `affiche` : le nom donné par la carte (partenaire, client), quand la fiche n'est pas lisible.
function texte(champ, v, affiche) {
  if (v === "" || v === null || v === undefined) return tr("vide");
  if (champ === "partenaire") return (lire("partenaires", v) || {}).nom || affiche || tr("un partenaire");
  if (champ === "client_id") return lire("clients", v) ? nomClient(lire("clients", v)) : affiche || tr("un client");
  if (champ === "reglement") return tr(LIBELLES_REGLEMENT[v]);
  if (champ === "modele_voucher") return libelleModele(v);
  if (champ === "sens") return tr(LIBELLES_SENS[v]);
  if (champ === "prix") return formatMontant(Number(v), reglages().devise);
  if (champ === "date_depart" || champ === "date_retour") return formatDate(v);
  return String(v);
}
// `enClair` : la valeur d'avant notée par la carte est déjà un nom (partenaire, client), pas un identifiant.
const ligneAvantApres = (champ, avant, apres, affiche, enClair = false) => h("p", { class: "agent-modif" }, h("span", null, tr(LIBELLES[champ]), " "), h("del", null, enClair && (champ === "partenaire" || champ === "client_id") ? avant || tr("vide") : texte(champ, avant)), " → ", h("ins", null, texte(champ, apres, affiche)));

const retourSansProgramme = (c, ligne) => c.donnees.cible === "reservation" && c.donnees.changements.some((x) => x.champ === "sens" && x.valeur === "retour_depart") && !(programmes.get(c.id) || ((ligne && ligne.details) || {}).programme_trajet || "").trim();

// La ligne après correction, pour une réservation.
const apresDe = (c, r) => apresReservation(r, c.donnees.changements, { partenaires: etat.brut.partenaires || [], prestations: etat.brut.prestations || [], trajets: etat.brut.trajets || [], programme: (programmes.get(c.id) || "").trim() });

// Les documents du dossier qui portent ce service et sont déjà partis au client.
const envoyes = (r) => (etat.brut.documents || []).filter((d) => d.dossier_id === r.dossier_id && d.envoye_le && lieeFacture(r) && (d.contenu.lignes || []).some((l) => l.id === r.ligne_id || ((r.details || {}).lignes_ids || []).includes(l.id)));

const documentsLus = new Set();
function lireDocuments(dossierId, redessiner) {
  if (!dossierId || documentsLus.has(dossierId)) return;
  documentsLus.add(dossierId);
  chargerDossier(dossierId).then(redessiner).catch((err) => console.error("agent : documents du dossier", err));
}

export function carteCorrection(c, ctx) {
  const d = c.donnees;
  const redessiner = () => ctx.redessiner(c);
  if (c.genre === "fusion_clients") return carteFusion(c, ctx);
  const ligne = cibleDe(c);
  const entiteId = (ligne && ligne.entite_id) || d.entite_id;
  const corps = [h("p", null, h("strong", null, d.cible === "client" && ligne ? nomClient(ligne) : d.libelle))];
  const decidee = c.statut !== "proposee";
  for (const x of d.changements || []) {
    const lu = !decidee && !!ligne;
    corps.push(ligneAvantApres(x.champ, lu ? (x.champ === "client_id" ? ligne.client_id : valeurActuelle(x.champ, ligne)) : x.avant, x.valeur, x.affiche, !lu));
  }
  if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
  if (decidee) return { corps, action: null };
  if (!ligne) return { corps: [...corps, h("p", { class: "agent-carte-manque" }, tr("Cette fiche n'existe plus."))], action: null };
  const r = d.cible === "reservation" ? ligne : null;
  if (r) lireDocuments(r.dossier_id, redessiner);
  if (r && d.changements.some((x) => x.champ === "sens" && x.valeur === "retour_depart")) {
    const input = h("input", { type: "text", id: `corr-${c.id}-programme`, value: programmes.get(c.id) ?? (r.details || {}).programme_trajet ?? "", autocomplete: "off", onchange: () => (programmes.set(c.id, input.value), redessiner()) });
    corps.push(h("label", { class: "decision" }, h("span", null, tr("Programme (imprimé)")), input));
  }
  const apres = r ? apresDe(c, r) : null;
  const argent = r ? argentDe(d.changements, r, apres) : null;
  const partis = r ? envoyes(r) : [];
  if (partis.length) corps.push(h("p", { class: "agent-carte-manque" }, tr("La facture a déjà été envoyée le {date} : regardez ce qui y change, et renvoyez-la si elle change.", { date: formatDate(partis[0].envoye_le) })));
  let bloque = null;
  if (!permis(entiteId, d.cible === "client" ? "clients.ecrire" : "dossiers.ecrire")) bloque = tr("Votre rôle ne permet pas cette modification.");
  else if (argent && !permis(entiteId, "finances.voir")) bloque = tr("Un montant change : votre rôle ne permet pas de le corriger.");
  else if (retourSansProgramme(c, r)) bloque = tr("Retour au point de départ : indiquez le programme sur la carte.");
  if (dejaFait(d.changements.filter((x) => x.champ !== "client_id"), ligne) && d.changements.every((x) => x.champ !== "client_id") || (c.genre === "rattachement" && ligne.client_id === d.changements[0].valeur)) bloque = tr("Déjà corrigé : vous pouvez écarter la carte.");
  const libelle = argent && argent.montant !== null ? tr("Confirmer {montant} et corriger", { montant: formatMontant(Number(argent.montant), reglages().devise) }) : c.genre === "rattachement" ? tr("Rattacher à ce client") : tr("Corriger");
  // Les personnes d'un service facturé : le montant suit la facture, on le voit et on le confirme dans la vérification.
  // Ce que la facture peut ne pas prendre se vérifie avant d'écrire : personnes, prix, nom de la ligne, et un autre partenaire quand le service
  // a plusieurs lignes (adulte et enfant, options).
  const lignesMultiples = !!r && (((r.details || {}).lignes_ids || []).length > 1);
  if (r && lieeFacture(r) && d.changements.some((x) => ["adultes", "enfants", "prix", "libelle"].includes(x.champ) || (x.champ === "partenaire" && lignesMultiples))) return { corps, action: { libelle: tr("Vérifier et corriger"), faire: () => verifier(c, ctx, libelle), ...(bloque ? { bloque: true, motifBloque: bloque } : {}) } };
  return { corps, action: { libelle, faire: () => ctx.valider(c), puis: { libelle: tr("Vérifier avant"), faire: () => verifier(c, ctx, libelle) }, ...(bloque ? { bloque: true, motifBloque: bloque } : {}) } };
}

// « Vérifier avant » : les mêmes changements et leur effet sur la facture, sans rien écrire.
async function verifier(c, ctx, libelle) {
  const preparation = await ctx.dansEntreprise(ctx.entiteVisee(c), () => preparer(c));
  const corps = h("div", { class: "modal-corps" });
  if (!preparation.ok) corps.append(h("p", { class: "erreur-form", role: "alert" }, preparation.motif));
  else {
    corps.append(...(c.donnees.changements || []).map((x) => ligneAvantApres(x.champ, x.champ === "client_id" ? preparation.ligne.client_id : valeurActuelle(x.champ, preparation.ligne), x.valeur, x.affiche)));
    for (const { avant, apres, type, envoye } of preparation.factures) corps.append(h("p", null, avant === apres ? tr("{document} : mise à jour, total inchangé ({avant})", { document: type === "devis" ? tr("Devis") : tr("Facture"), avant }) : tr("{document} : total {avant} → {apres}", { document: type === "devis" ? tr("Devis") : tr("Facture"), avant, apres }), " ", envoye ? h("span", { class: "tag attention" }, tr("déjà envoyée")) : null));
    if (!preparation.factures.length) corps.append(h("p", { class: "aide" }, tr("Aucun document n'est modifié. Aucun paiement n'est touché.")));
    const { ecarts, raisons } = preparation.reste;
    if (ecarts.length || raisons.length) corps.append(h("div", { class: "agent-carte-manque", role: "alert" }, h("p", null, h("strong", null, tr("La facture ne prendra pas tout :"))), ecarts.length ? h("ul", null, ecarts.map((x) => h("li", null, x))) : null, raisons.map((x) => h("p", null, x))));
  }
  // Le montant qui suit la facture est nommé par le bouton.
  const montant = preparation.ok ? preparation.geste.valeurs.montant_vente : undefined;
  if (montant !== undefined && montant !== null) libelle = tr("Confirmer {montant} et corriger", { montant: formatMontant(Number(montant), reglages().devise) });
  const fermer = modal(tr("Vérifier avant"), corps, { protege: false });
  corps.append(h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Fermer")), preparation.ok ? h("button", { class: "principal", type: "button", onclick: () => (fermer(), ctx.valider(c)) }, libelle) : null));
}

// Le geste d'une carte, dans l'entreprise de sa fiche : { ok, geste, ligne, factures } ou { ok: false, motif }.
export async function preparer(c) {
  const d = c.donnees;
  let ligne = cibleDe(c);
  if (!ligne) return { ok: false, motif: tr("Cette fiche n'existe plus.") };
  if (d.cible !== "reservation") {
    const valeurs = colonnesSimples(d.changements);
    if ("telephone" in valeurs && valeurs.telephone) {
      const v = verifierTelephoneClient(valeurs.telephone, ligne.telephone || "");
      if (!v.ok) return { ok: false, motif: tr("Téléphone du client : {message}", { message: messageTelephone(v.raison, v.proposition) }) };
      valeurs.telephone = v.valeur;
    }
    return { ok: true, ligne, factures: [], reste: { ecarts: [], raisons: [] }, geste: { vu: ligne.updated_at || "-", valeurs, documents: [] } };
  }
  await chargerDossier(ligne.dossier_id);
  ligne = cibleDe(c);
  if (!ligne) return { ok: false, motif: tr("Cette fiche n'existe plus.") };
  if (retourSansProgramme(c, ligne)) return { ok: false, motif: tr("Retour au point de départ : indiquez le programme sur la carte.") };
  const apres = apresDe(c, ligne);
  const factures = [];
  let documents = [];
  let reste = { ecarts: [], raisons: [] };
  const change = colonnesChangees(ligne, apres);
  const service = Object.fromEntries(["libelle", "partenaire_id", "prestation_id", "trajet_id", "montant_vente"].filter((k) => k in change).map((k) => [k, change[k]]));
  if (lieeFacture(ligne) && ("personnes" in change || "paye_sur_place" in change || Object.keys(service).length)) {
    const docs = etat.db.documents.filter((x) => x.dossier_id === ligne.dossier_id);
    const s = suitesDocuments(docs, ligne, { avant: { date_service: ligne.date_service, personnes: ligne.personnes }, apres: { date_service: apres.date_service, personnes: apres.personnes }, mode: "paye_sur_place" in change ? { surPlace: !!apres.paye_sur_place } : null, service: Object.keys(service).length ? service : null });
    if (s.ajoutees.length || s.retirees.length) {
      const ids = [...new Set([...((apres.details || {}).lignes_ids || [ligne.ligne_id]), ...s.ajoutees])].filter((id) => !s.retirees.includes(id));
      apres.details = { ...apres.details, lignes_ids: ids };
    }
    // Les personnes changées, ou des options retirées avec l'ancien partenaire : le montant vendu suit la facture, comme dans la fiche.
    const principale = s.changements.find((x) => x.doc.type !== "devis");
    // Options retirées : seulement si le montant vendu suivait la facture, et jamais à la hausse (sinon l'écart est dit, rien n'est deviné).
    const suivait = principale && s.retirees.length ? attenduDepuisFacture(ligne, { contenu: principale.doc.contenu }) : null;
    const optionsSuivies = !!suivait && !suivait.retiree && Number(suivait.montant_vente) === Number(ligne.montant_vente);
    if (("personnes" in change || optionsSuivies) && !("montant_vente" in change) && principale) {
      const attendu = attenduDepuisFacture(apres, { contenu: principale.suite });
      if (attendu && !attendu.retiree && attendu.montant_vente !== null) apres.montant_vente = attendu.montant_vente;
    }
    documents = s.changements.map(({ doc, suite }) => ({ id: doc.id, vu: doc.updated_at || "-", contenu: suite }));
    // Une option retirée change le total : un écart avec le montant vendu est dit aussi.
    reste = resteApresCorrection(docs, ligne, colonnesChangees(ligne, apres), s, [...Object.keys(service), ...(s.retirees.length ? ["montant_vente"] : [])]);
    for (const { doc, suite } of s.changements) factures.push({ type: doc.type, envoye: !!doc.envoye_le, avant: formatMontant(totaux(doc.contenu).net, doc.contenu.devise || reglages().devise), apres: formatMontant(totaux(suite).net, doc.contenu.devise || reglages().devise) });
    if (documents.length && !permis(ligne.entite_id, "documents.ecrire")) return { ok: false, motif: tr("Ce service figure sur la facture, et votre rôle ne permet pas de la modifier : la modification n'est pas enregistrée.") };
  }
  const valeurs = colonnesChangees(ligne, apres);
  if (!Object.keys(valeurs).length) return { ok: false, motif: tr("Déjà corrigé : vous pouvez écarter la carte.") };
  return { ok: true, ligne, factures, reste, geste: { vu: ligne.updated_at || "-", valeurs, documents } };
}

const RAISONS = {
  change: N_("La fiche a changé depuis l'affichage de cette carte : vérifiez ce qu'elle montre, puis validez de nouveau. Rien n'a été enregistré."),
  change_document: N_("La facture a changé entre-temps : validez de nouveau. Rien n'a été enregistré."),
  droit: N_("Votre rôle ne permet pas cette modification."),
  paiement: N_("De l'argent est déjà noté payé sur ce service : corrigez-le depuis la fiche."),
  annule: N_("Ce service ou ce dossier est annulé."),
  introuvable: N_("Cette fiche n'existe plus."),
  delai: N_("Plus d'une heure a passé : corrigez depuis la fiche."),
  ecran: N_("Ceci ne se défait plus depuis la carte."),
};
const motifDe = (r, ctx) => (["decidee", "reprise", "libre"].includes(r.raison) ? ctx.motifCarte(r) : tr(RAISONS[r.raison] || N_("Rien n'a été enregistré.")));

async function appeler(f) {
  try {
    return await f();
  } catch (err) {
    return { ok: false, motif: /PGRST202|42883|schema cache/i.test(`${err.code || ""} ${err.message}`) ? tr("Cette carte n'est pas encore disponible : la base doit d'abord être mise à jour.") : err.message };
  }
}

// Écrire. Rend { ok } ou { ok: false, motif }.
export async function ecrireCorrection(c, ctx) {
  let r;
  if (c.genre === "fusion_clients") {
    const { g, a, echange } = fiches(c);
    if (!g || !a) return { ok: false, motif: tr("Cette fiche n'existe plus.") };
    r = await appeler(() => etat.store.agentFusion(c.id, { echange, vu_garder: g.updated_at || "-", vu_absorbe: a.updated_at || "-" }));
  } else {
    const p = await ctx.dansEntreprise(ctx.entiteVisee(c), () => preparer(c));
    if (!p.ok) return p;
    r = await appeler(() => etat.store.agentCorrection(c.id, p.geste));
    // Écrit, mais la facture n'a pas tout pris : c'est dit, avec la raison (comme depuis la fiche).
    if (r.ok && (p.reste.ecarts.length || p.reste.raisons.length)) toast([tr("La facture ne prendra pas tout :"), ...p.reste.ecarts, ...p.reste.raisons].join(" "), true);
  }
  if (!r.ok) return { ...r, motif: r.motif || motifDe(r, ctx) };
  c.resultat = r.resultat;
  await relire(c);
  return { ok: true };
}
async function relire(c) {
  await recharger();
  const dossierId = (c.resultat && c.resultat.dossier_id) || c.donnees.dossier_id;
  documentsLus.delete(dossierId);
  if (dossierId) await chargerDossier(dossierId).catch(() => {});
}

// ---- Fusion de deux fiches ----------------------------------------------------------------------------------------------------------------------
const echanges = new Set();
function fiches(c) {
  const echange = echanges.has(c.id);
  const [g, a] = [lire("clients", c.donnees.garder_id), lire("clients", c.donnees.absorbe_id)];
  return echange ? { g: a, a: g, echange } : { g, a, echange };
}
function carteFusion(c, ctx) {
  const d = c.donnees;
  if (c.statut !== "proposee") return { corps: [h("p", null, h("strong", null, d.garder_nom), " + ", d.absorbe_nom)], action: null };
  const { g, a } = fiches(c);
  if (!g || !a) return { corps: [h("p", { class: "agent-carte-manque" }, tr("Une des deux fiches n'existe plus : la carte peut être écartée."))], action: null };
  const fiche = (x, titre) => {
    const n = (etat.brut.dossiers || []).filter((y) => y.client_id === x.id).length;
    return h("li", null, h("span", null, h("small", null, titre), h("strong", null, nomClient(x)), h("small", null, [x.telephone, x.email, (x.adresse || "").split("\n")[0], pluriel(n, N_("{n} dossier"), N_("{n} dossiers"))].filter(Boolean).join(" · "))));
  };
  const corps = [h("ul", { class: "agent-services" }, fiche(g, tr("Fiche gardée")), fiche(a, tr("Fiche en trop"))), h("p", { class: "aide" }, tr("Les dossiers de la fiche en trop passent sur la fiche gardée, puis elle est supprimée. Un téléphone ou un e-mail différent va dans les notes.")), h("button", { class: "lien", type: "button", onclick: () => (echanges.has(c.id) ? echanges.delete(c.id) : echanges.add(c.id), ctx.redessiner(c)) }, tr("Garder plutôt l'autre fiche")), d.raison ? h("p", { class: "aide" }, d.raison) : null];
  const peut = permis(a.entite_id, "clients.fusionner") || (permis(a.entite_id, "clients.supprimer") && permis(a.entite_id, "dossiers.ecrire"));
  return { corps, action: { libelle: tr("Fusionner les deux fiches"), faire: () => ctx.valider(c), ...(peut ? {} : { bloque: true, motifBloque: tr("Votre rôle ne permet pas de fusionner des clients.") }) } };
}

// ---- Défaire ----------------------------------------------------------------------------------------------------------------------------------
const libelleDefaire = (c) => (c.genre === "fusion_clients" ? tr("Annuler la fusion") : tr("Annuler la correction"));
// Après confirmation, dans la carte comme dans « Ce que l'Assistant a fait ». Rend true quand la fiche est redevenue comme avant.
export async function defaireCorrection(c, ctx) {
  const fusion = c.genre === "fusion_clients";
  if (!(await confirmer(fusion ? tr("Annuler cette fusion ? La fiche supprimée revient avec ses dossiers.") : tr("Annuler cette correction ? La fiche redevient comme avant."), libelleDefaire(c), true, tr("Garder")))) return false;
  const x = await appeler(() => (fusion ? etat.store.agentFusion(c.id) : etat.store.agentCorrection(c.id)));
  if (!x.ok) return (toast(x.motif || motifDe(x, ctx), true), false);
  c.resultat = x.resultat;
  await relire(c);
  toast(fusion ? tr("Fusion annulée.") : tr("Correction annulée."));
  return true;
}
export function suiteCorrection(c, ctx) {
  const r = c.resultat;
  // « Annulée » est déjà dit par la carte.
  if (!r || r.defait_le || !r.defaire || Date.parse(r.fait_le) < Date.now() - 3600000) return null;
  const defaire = async () => (await defaireCorrection(c, ctx)) && ctx.redessiner(c);
  return h("div", { class: "actions gauche agent-suite" }, h("button", { class: "secondaire", type: "button", onclick: (e) => ctx.agir(e.currentTarget, { faire: defaire }) }, libelleDefaire(c)));
}
