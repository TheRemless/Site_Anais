// Annuler (et rétablir) des services d'un dossier depuis UNE fenêtre (refonte de la fiche, gestes D3 et D4). Chargée à la demande : ni la fiche ni la liste ne la
// portent au démarrage. Ce que la personne choisit : les services (un service passé n'est jamais coché d'office), le motif, et si leurs lignes quittent la facture.
// Avant de valider, elle voit le nouveau total et ce qui restera à payer ou à rembourser. La base écrit tout en une transaction (migration 267) ou rien du tout.
// Annulable d'un geste (« Défaire ») tant que le client n'est pas prévenu et que personne n'a touché ces services ; ensuite, « Rétablir ».
import { etat, chargerDossier, resumeDossier, peut, nomClient, appliquerLignes, reglages, modeExcursions, modeTaxi, netReservation, annulationsDe, naviguer, nomPartenaire } from "../etat.mjs";
import { h, champ, modal, toast, erreurChamp, icone } from "../ui.mjs";
import { formatMontant, formatDate, aujourdhui } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { langueClient, dateTexte } from "../operations-calc.mjs";
import { chiffres as numeroDe } from "../partenaires-calc.mjs";
import { casesParDefaut, servicesActifs, servicesAnnules, estPasse, apercuAnnulation, retraitFacture, lignesRemises, messageAnnulation, DOCUMENTS_REECRITS } from "../annulation-calc.mjs";
import { refusFiche, messageErreurFiche } from "./fiche-gestes.mjs";
import { feuilleFiche } from "./fiche-feuille.mjs";
import { synchroniserDatesDossier } from "./suivi-facture.mjs";

const MOTIFS = [N_("Annulé par le client"), N_("Météo"), N_("Plus de place chez le prestataire"), N_("Erreur de saisie")];
const devisePartenaire = () => reglages().devise || "";
const heureMaintenant = () => new Date().toTimeString().slice(0, 5);
const dossierDe = (id) => etat.db.dossiers.find((d) => d.id === id) || null;
// L'écran de la fiche se redessine d'après l'état (comme partout : naviguer vers l'adresse courante).
const rafraichirEcran = () => naviguer(location.hash);

// Reporte dans l'état ce que la base vient d'écrire, puis relit le dossier (ses documents avec leurs nets, son résumé, ses annexes).
async function reprendre(dossierId, reponse) {
  if (reponse && reponse.lignes) await appliquerLignes(async () => ({ lignes: reponse.lignes }));
  await chargerDossier(dossierId);
}
const ligneService = (r, { ids, coches, surChange, aujourdhuiJour, heure }) => {
  const passe = estPasse(r, { aujourdhui: aujourdhuiJour, heure });
  const c = h("input", { type: "checkbox", id: `annul-${r.id}`, checked: coches.has(r.id), onchange: () => { if (c.checked) coches.add(r.id); else coches.delete(r.id); surChange(); } });
  const n = peut("partenaires.nets") ? netReservation(r) : null;
  const verse = n && Number(n.net_paye) > 0 ? Number(n.net_paye) : 0;
  return {
    verse,
    noeud: h("label", { class: "case annul-service", for: c.id }, c, h("span", { class: "annul-texte" }, h("strong", null, r.libelle), h("small", null, [r.date_service ? formatDate(r.date_service) : tr("date à fixer"), r.heure_pickup ? String(r.heure_pickup).slice(0, 5) : "", passe ? tr("déjà passé") : ""].filter(Boolean).join(" · ")), verse ? h("small", { class: "annul-verse" }, tr("Déjà payé au partenaire : {montant}", { montant: formatMontant(verse, devisePartenaire()) })) : null)),
  };
};

// ---- Annuler ---------------------------------------------------------------------------------------------------------------------------------------------
// `cible` : le service d'où l'on vient (coché d'office, même passé). `apres` : rappelé une fois la fiche à jour. Rend une promesse (true : annulé).
export async function ouvrirAnnulation({ dossierId, cible = null, apres = () => {} }) {
  if (!peut("dossiers.ecrire")) return toast(tr("Votre rôle ne permet pas ce geste."), true);
  await Promise.all([chargerDossier(dossierId), feuilleFiche()]);
  const dossier = dossierDe(dossierId);
  if (!dossier) return toast(tr("Dossier introuvable"), true);
  const resume = peut("finances.voir") ? resumeDossier(dossierId) : null;
  const taxi = modeTaxi();
  const services = servicesActifs(etat.db.reservations, dossierId);
  const documents = etat.db.documents.filter((x) => x.dossier_id === dossierId);
  const client = etat.db.clients.find((c) => c.id === dossier.client_id) || {};
  const jour = aujourdhui();
  const heure = heureMaintenant();
  const coches = casesParDefaut({ services, cible, aujourdhui: jour, heure });
  const sansService = services.length === 0;
  const peutRetirer = peut("documents.ecrire") && documents.some((x) => DOCUMENTS_REECRITS.includes(x.type));
  const retirer = h("input", { type: "checkbox", id: "annul-retirer", checked: true, disabled: !peutRetirer, onchange: () => majApercu() });
  const motifSaisie = h("input", { id: "annul-motif", type: "text", maxlength: "300", autocomplete: "off", oninput: () => erreurChamp(motifSaisie, null) });
  const apercu = h("div", { class: "annul-apercu", role: "status", "aria-live": "polite" });
  const valider = h("button", { type: "submit", class: "danger" }, tr("Annuler"));
  const lignes = services.map((r) => ligneService(r, { coches, surChange: () => majApercu(), aujourdhuiJour: jour, heure }));
  const toutCocher = services.length > 1 ? h("button", { type: "button", class: "lien", onclick: () => { services.forEach((s) => coches.add(s.id)); lignes.forEach((l, i) => { l.noeud.querySelector("input").checked = true; void i; }); majApercu(); } }, tr("Tout cocher")) : null;
  function majApercu() {
    const ids = [...coches];
    const a = apercuAnnulation({ dossier, documents, reservations: etat.db.reservations.filter((r) => r.dossier_id === dossierId), ids, retirer: retirer.checked && peutRetirer && !!ids.length, recu: resume ? resume.recu : 0, garde: Number(dossier.reste_garde_montant) || 0, nomPartenaire });
    const tout = a.dossierAnnule || sansService;
    valider.disabled = !ids.length && !sansService;
    valider.textContent = taxi ? tr("Annuler la course") : sansService ? tr("Annuler le dossier") : !ids.length ? tr("Cochez ce qui est annulé") : tout ? tr("Annuler le dossier") : pluriel(ids.length, N_("Annuler {n} service"), N_("Annuler {n} services"));
    const devise = resume ? resume.devise : "";
    const m = (x) => formatMontant(x, devise);
    const verse = lignes.filter((l, i) => coches.has(services[i].id)).reduce((s, l) => s + l.verse, 0);
    const phrases = [];
    if (verse > 0) phrases.push(h("p", { class: "annul-alerte" }, tr("Déjà payé au partenaire : {montant}. À récupérer auprès de lui ou à lui laisser.", { montant: formatMontant(verse, devisePartenaire()) })));
    if (resume && (ids.length || sansService)) {
      phrases.push(h("p", null, a.total !== a.totalAvant ? tr("Nouveau total : {total} (avant {avant}).", { total: m(a.total), avant: m(a.totalAvant) }) : tr("Total : {total}.", { total: m(a.total) })));
      if (a.aRembourser > 0) phrases.push(h("p", { class: "annul-alerte" }, tr("À rembourser au client : {montant}.", { montant: m(a.aRembourser) })));
      else if (a.reste > 0) phrases.push(h("p", null, tr("Reste à payer : {montant}.", { montant: m(a.reste) })));
      if (a.facture.renvoyer) phrases.push(h("p", { class: "annul-info" }, tr("La facture est déjà partie : il faudra la renvoyer.")));
    }
    apercu.replaceChildren(...phrases);
  }
  const fermer = modal(
    taxi ? tr("Annuler la course") : sansService ? tr("Annuler le dossier") : services.length === 1 ? tr("Annuler ce service") : tr("Que faut-il annuler ?"),
    h(
      "form",
      {
        class: "modal-corps annul-fenetre",
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const motif = motifSaisie.value.trim();
          if (!motif) return erreurChamp(motifSaisie, tr("Indiquez le motif.")), motifSaisie.focus();
          const ids = [...coches];
          if (!ids.length && !sansService) return;
          valider.disabled = true;
          try {
            if (await annuler({ dossier, ids, motif, retirerLignes: retirer.checked && peutRetirer, client, resume })) {
              fermer();
              apres();
            } else majApercu();
          } catch (err) {
            toast(messageErreurFiche(err), true);
            majApercu();
          }
        },
      },
      h("p", { class: "annul-qui" }, h("strong", null, nomClient(client)), ` · ${dossier.ref}`),
      sansService ? null : h("fieldset", { class: "champ annul-choix" }, h("legend", null, tr("Ce qui est annulé")), toutCocher, h("div", { class: "annul-liste" }, lignes.map((l) => l.noeud))),
      champ(tr("Motif"), motifSaisie),
      h("div", { class: "fiche-suggestions", role: "group", "aria-label": tr("Motifs courants") }, MOTIFS.map((x) => h("button", { type: "button", class: "lien", onclick: () => { motifSaisie.value = tr(x); erreurChamp(motifSaisie, null); motifSaisie.focus(); } }, tr(x)))),
      !taxi && peutRetirer ? h("label", { class: "case", for: "annul-retirer" }, retirer, h("span", null, tr("Retirer ces services de la facture"))) : null,
      apercu,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, taxi ? tr("Garder la course") : tr("Garder le dossier")), valider)
    ),
    { protege: false }
  );
  majApercu();
  motifSaisie.focus();
  return true;
}

// L'écriture, puis ce qui suit : « Défaire » et, si le client est à prévenir, le message prêt.
async function annuler({ dossier, ids, motif, retirerLignes, client, resume }) {
  const reservations = etat.db.reservations.filter((r) => r.dossier_id === dossier.id);
  const choisis = reservations.filter((r) => ids.includes(r.id));
  const documents = etat.db.documents.filter((x) => x.dossier_id === dossier.id);
  const retrait = retirerLignes ? retraitFacture(documents, choisis, { nomPartenaire }) : { changements: [], lignes: {} };
  const apercu = apercuAnnulation({ dossier, documents, reservations, ids, retirer: retirerLignes, recu: resume ? resume.recu : 0, garde: Number(dossier.reste_garde_montant) || 0, nomPartenaire });
  const r = await etat.store.servicesAnnuler({
    dossierId: dossier.id,
    services: choisis.map((x) => ({ id: x.id, vu: x.updated_at || null, lignes: retrait.lignes[x.id] || [] })),
    motif,
    documents: retrait.changements.map((c) => ({ id: c.doc.id, vu: c.doc.updated_at || null, contenu: c.suite })),
    annulerDossier: apercu.dossierAnnule || (!choisis.length && !dossier.annule),
  });
  if (!r.ok) {
    await chargerDossier(dossier.id);
    toast(refusFiche(r), true);
    return false;
  }
  await reprendre(dossier.id, r);
  try {
    await synchroniserDatesDossier(dossier.id);
  } catch { /* les dates se mettent à jour à la prochaine ouverture */ }
  const n = choisis.length;
  toast(apercu.dossierAnnule ? tr("Dossier annulé.") : pluriel(n, N_("{n} service annulé."), N_("{n} services annulés.")), false, { action: tr("Défaire"), faire: () => defaire(r.annulation, dossier.id) });
  rafraichirEcran();
  // Le client est à prévenir quand l'un des services annulés n'a pas encore eu lieu.
  const aPrevenir = choisis.filter((x) => !estPasse(x, { aujourdhui: aujourdhui(), heure: heureMaintenant() }));
  if (aPrevenir.length && (client.telephone || client.email)) proposerMessage({ client, services: aPrevenir, annulation: r.annulation, facture: apercu.facture.renvoyer, aRembourser: apercu.aRembourser, devise: resume ? resume.devise : "" });
  return true;
}

export async function defaire(annulation, dossierId) {
  try {
    const r = await etat.store.annulationDefaire(annulation.id);
    if (!r.ok) {
      await chargerDossier(dossierId);
      toast(r.raison === "change" ? tr("Quelqu'un a travaillé sur ces services depuis : utilisez « Rétablir » sur la fiche.") : refusFiche(r), true);
    } else {
      await reprendre(dossierId, r);
      try { await synchroniserDatesDossier(dossierId); } catch { /* idem */ }
      toast(tr("Annulation défaite."));
    }
    rafraichirEcran();
    return !!r.ok;
  } catch (err) {
    toast(messageErreurFiche(err), true);
    return false;
  }
}

// ---- Prévenir le client : un texte de départ, relu et modifiable ------------------------------------------------------------------------------------------
function proposerMessage({ client, services, annulation, facture, aRembourser, devise }) {
  const regl = reglages();
  const langue = langueClient(regl) === "en" ? "en" : "fr";
  const texte = h("textarea", { id: "annul-message", rows: 8 });
  texte.value = messageAnnulation({
    langue,
    prenom: client.prenom || "",
    // La date dans la langue du message (« 16 Dec 2026 »), pas dans celle de l'écran.
    services: services.map((s) => ({ libelle: s.libelle, date: s.date_service ? dateTexte(s.date_service, langue) : "" })),
    facture,
    aRembourser,
    montant: formatMontant(aRembourser, devise),
    // Excursions et taxi : aucune signature (Jérémy, 19.11.2026). L'agence signe de son nom.
    entreprise: modeExcursions() || modeTaxi() ? "" : (regl.emetteur && regl.emetteur.nom) || "",
  });
  const tel = numeroDe(client.telephone);
  const noter = () => etat.store.annulationPrevenue(annulation.id).catch(() => {});
  const fermer = modal(
    tr("Prévenir le client"),
    h(
      "div",
      { class: "modal-corps" },
      h("p", { class: "aide" }, tr("Texte proposé : relisez-le avant de l'envoyer. Rien ne part sans vous.")),
      champ(tr("Message"), texte),
      h(
        "div",
        { class: "actions" },
        h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Plus tard")),
        h("button", { type: "button", class: "secondaire", onclick: async () => { try { await navigator.clipboard.writeText(texte.value); toast(tr("Message copié.")); await noter(); fermer(); } catch { toast(tr("Copie impossible : sélectionnez le texte."), true); } } }, tr("Copier")),
        tel ? h("a", { class: "bouton principal avec-icone", href: `https://wa.me/${tel.replace(/\D/g, "")}?text=${encodeURIComponent(texte.value)}`, target: "_blank", rel: "noopener", onclick: (e) => { e.currentTarget.href = `https://wa.me/${tel.replace(/\D/g, "")}?text=${encodeURIComponent(texte.value)}`; noter(); setTimeout(fermer, 0); } }, icone("whatsapp", 18), tr("WhatsApp")) : null
      )
    ),
    { protege: false }
  );
}

// ---- Rétablir --------------------------------------------------------------------------------------------------------------------------------------------
// Les services annulés redeviennent confirmés ; leurs lignes, gardées dans leur réservation, reviennent sur la facture à leur place. Un dossier annulé reprend avec eux.
export async function ouvrirRetablissement({ dossierId, cible = null, apres = () => {} }) {
  if (!peut("dossiers.ecrire")) return toast(tr("Votre rôle ne permet pas ce geste."), true);
  await Promise.all([chargerDossier(dossierId), feuilleFiche()]);
  const dossier = dossierDe(dossierId);
  if (!dossier) return toast(tr("Dossier introuvable"), true);
  const annules = servicesAnnules(etat.db.reservations, dossierId);
  if (!annules.length && !dossier.annule) return toast(tr("Rien à rétablir : aucun service n'est annulé."));
  const derniere = annulationsDe(dossierId).filter((a) => !a.defait_le).pop();
  // Cochés : ceux de la dernière annulation (ou annulés avec le dossier) ; les annulés plus tôt restent annulés tant qu'on ne les coche pas.
  const coches = cible && annules.some((r) => r.id === cible) ? new Set([cible]) : new Set(annules.filter((r) => (derniere ? (derniere.services || []).includes(r.id) : false) || (dossier.annule && (r.details || {}).annule_avec_dossier) || annules.length === 1).map((r) => r.id));
  const documents = etat.db.documents.filter((x) => x.dossier_id === dossierId);
  const facture = documents.filter((x) => x.type === "facture").pop() || null;
  const peutRemettre = !!facture && peut("documents.ecrire");
  const valider = h("button", { type: "submit", class: "principal" }, tr("Rétablir"));
  const lignes = annules.map((r) => {
    const c = h("input", { type: "checkbox", id: `retab-${r.id}`, checked: coches.has(r.id), onchange: () => { if (c.checked) coches.add(r.id); else coches.delete(r.id); maj(); } });
    const gardees = ((r.details || {}).lignes_retirees || []).length;
    const motif = (r.details || {}).annule_motif;
    return h("label", { class: "case annul-service", for: c.id }, c, h("span", { class: "annul-texte" }, h("strong", null, r.libelle), h("small", null, [r.date_service ? formatDate(r.date_service) : tr("date à fixer"), motif ? tr("annulé : {motif}", { motif }) : ""].filter(Boolean).join(" · ")), gardees && peutRemettre ? h("small", null, tr("Ses lignes reviennent sur la facture.")) : gardees ? h("small", { class: "annul-info" }, tr("Ses lignes sont sorties de la facture : votre rôle ne permet pas de les remettre.")) : null));
  });
  const aide = h("p", { class: "aide" });
  function maj() {
    const n = coches.size;
    valider.textContent = dossier.annule ? tr("Rétablir le dossier") : pluriel(n || 1, N_("Rétablir {n} service"), N_("Rétablir {n} services"));
    valider.disabled = !n && !dossier.annule;
    const envoyes = annules.filter((r) => coches.has(r.id) && ((r.details || {}).envois || {}).client);
    aide.textContent = envoyes.length ? tr("Des vouchers étaient déjà partis chez le client : pensez à les renvoyer.") : "";
  }
  const fermer = modal(
    dossier.annule ? tr("Rétablir le dossier") : tr("Rétablir des services"),
    h(
      "form",
      {
        class: "modal-corps annul-fenetre",
        onsubmit: async (e) => {
          e.preventDefault();
          valider.disabled = true;
          try {
            const choisis = annules.filter((r) => coches.has(r.id));
            const gardees = choisis.map((r) => ({ id: r.id, lignes: (r.details || {}).lignes_retirees || [] })).filter((g) => g.lignes.length);
            const remise = peutRemettre && gardees.length ? lignesRemises(facture.contenu, gardees) : null;
            const r = await etat.store.servicesRetablir({
              dossierId,
              services: choisis.map((x) => ({ id: x.id, vu: x.updated_at || null })),
              documents: remise && remise.ajoutees ? [{ id: facture.id, vu: facture.updated_at || null, contenu: remise.contenu }] : [],
              reactiverDossier: !!dossier.annule,
            });
            if (!r.ok) {
              await chargerDossier(dossierId);
              toast(refusFiche(r), true);
              maj();
              return;
            }
            await reprendre(dossierId, r);
            try { await synchroniserDatesDossier(dossierId); } catch { /* idem */ }
            fermer();
            toast(dossier.annule ? tr("Dossier rétabli.") : pluriel(choisis.length, N_("{n} service rétabli."), N_("{n} services rétablis.")));
            apres();
            rafraichirEcran();
          } catch (err) {
            toast(messageErreurFiche(err), true);
            maj();
          }
        },
      },
      annules.length ? h("fieldset", { class: "champ annul-choix" }, h("legend", null, tr("Ce qui redevient actif")), h("div", { class: "annul-liste" }, lignes)) : h("p", null, tr("Le dossier reprend où il en était.")),
      aide,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Laisser tel quel")), valider)
    ),
    { protege: false }
  );
  maj();
  return true;
}
