// Aujourd'hui, la colonne de droite (au téléphone : l'onglet « À faire », avec « Préparé pour vous » en tête de la journée) : Préparé pour vous, demandes du
// site, À faire, encaissements. Chargée après l'affichage de la journée (dashboard.mjs). Tout vient des listes qui existent déjà ; rien ne s'écrit ici
// sans un geste de la personne. Sans le droit de voir l'argent : aucun montant, aucune somme.
import { etat, modifier, resumes, nomClient, nomPartenaire, reglages, peut, moduleActif, dossiersAnnules, modeExcursions, modeTaxi, paiementsPeriode, chargerDossier, resumeDossier } from "../etat.mjs";
import { h, icone } from "../ui.mjs";
import { aFaire, formatMontant, formatSommes, formatDate, acompteDu, aMarquerEnvoye, ajouterJours, finDuMois } from "../calc.mjs";
import { contratsAEcheance } from "../partenaires-calc.mjs";
import { agenda, avisParClient } from "../operations-calc.mjs";
import { envoisAFaire, minutesDe, annonceDe } from "../point-soir-calc.mjs";
import { clientsQuiDoivent } from "../comptabilite-calc.mjs";
import { commissionsARecevoir } from "../operations-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { jourLocal, heureMinuteLocale } from "../contexte-org.mjs";
import { mesTaches, listeTaches } from "./taches.mjs";
import { sectionDemandesAccueil } from "./demandes-site.mjs";
import { sectionCommissionsHier } from "./taxi-hier.mjs";
import { lienDossier } from "./commun.mjs";
import * as C from "../aujourdhui-calc.mjs";

const COURTS = { rappels: [N_("rappel"), N_("rappels")], vouchers: [N_("voucher"), N_("vouchers")], factures: [N_("facture"), N_("factures")], confirmations: [N_("confirmation"), N_("confirmations")] };
const LONGS = { rappels: [N_("rappel pour demain"), N_("rappels pour demain")], vouchers: [N_("voucher à envoyer"), N_("vouchers à envoyer")], factures: [N_("facture à envoyer"), N_("factures à envoyer")], confirmations: [N_("confirmation de demain à envoyer"), N_("confirmations de demain à envoyer")] };
const GROUPES = {
  vouchers: [N_("voucher à envoyer"), N_("vouchers à envoyer")],
  factures: [N_("facture à envoyer"), N_("factures à envoyer")],
  remboursements: [N_("remboursement"), N_("remboursements")],
  encaissements: [N_("encaissement"), N_("encaissements")],
  commissions: [N_("commission à recevoir"), N_("commissions à recevoir")],
  confirmations: [N_("confirmation à envoyer"), N_("confirmations à envoyer")],
};

// Un dossier dont les documents sont déjà en mémoire (ceux des départs d'aujourd'hui et de demain, chargés ici une fois par ouverture).
const charge = (id) => (etat.db.documents || []).some((d) => d.dossier_id === id) || (etat.db.paiements || []).some((p) => p.dossier_id === id);
const vus = new Set();
// Chaque ouverture de l'écran lance sa propre colonne ; une plus ancienne, encore en train de lire, ne doit rien écrire après la plus récente.
let generation = 0;

function phrase(item, reg) {
  const r = item.resume;
  if (item.type === "acompte_retard") return tr("Acompte attendu depuis {jours} ({montant})", { jours: pluriel(item.jours, N_("jour"), N_("jours")), montant: formatMontant(acompteDu(r.total, r.pct ?? reg.conditions.acompte_pct) - r.recu, r.devise) });
  if (item.type === "trop_percu") return tr("Trop-perçu de {montant} à rembourser", { montant: formatMontant(r.recu - r.total, r.devise) });
  if (item.type === "solde_du") return tr("Carnet envoyé le {date}, solde de {montant} à encaisser", { date: formatDate(r.dossier.carnet_envoye_le), montant: formatMontant(r.reste, r.devise) });
  if (item.type === "solde_proche") return tr("Départ dans {jours}, reste {montant} à encaisser", { jours: pluriel(item.jours, N_("jour"), N_("jours")), montant: formatMontant(r.reste, r.devise) });
  if (item.type === "facture_a_renvoyer") return tr("Facture modifiée depuis l'envoi, à renvoyer");
  return tr("Devis envoyé il y a {jours}, sans réponse", { jours: pluriel(item.jours, N_("jour"), N_("jours")) });
}

export async function monterCote({ liste, cote, racine, memoire, rafraichir, redessinerJour, compteurs, choisirOnglet }) {
  const mienne = ++generation;
  const vivante = () => mienne === generation && cote.isConnected;
  const ajd = jourLocal();
  const demain = ajouterJours(ajd, 1);
  const taxi = modeTaxi();
  const excursions = modeExcursions() && !taxi;
  const agence = !modeExcursions();
  const voirArgent = peut("finances.voir");
  const ecrireArgent = voirArgent && peut("paiements.ecrire");
  const reservationsActives = moduleActif("reservations");
  // Hors du compte : les dossiers annulés et ceux classés sans suite.
  const ecartes = new Set([...dossiersAnnules(), ...etat.db.dossiers.filter((d) => d.sans_suite_le).map((d) => d.id)]);
  const prestationDe = (id) => etat.db.prestations.find((p) => p.id === id) || null;
  const netDe = (r) => etat.db.reservations_nets.find((n) => n.reservation_id === r.id) || null;
  const dossier = (id) => etat.db.dossiers.find((d) => d.id === id) || null;
  const nomDe = (id) => { const d = dossier(id); const c = d && etat.db.clients.find((x) => x.id === d.client_id); return c ? nomClient(c) : tr("Client inconnu"); };
  const lire = { vouchers: [], factures: [], renvois: [], erreur: false };
  // D19 et D21 (lot Listes, branchés à l'assemblage) : leurs calculs arrivent après l'affichage, puis la colonne se redessine. Seulement des modules déjà
  // chargés à la demande ailleurs (voucher-envoi-blocage, messages-dossier, listes-css) : un module neuf chargé à la demande depuis ce fichier gardé avec
  // l'accueil, redécoupait le code partagé en fichiers de plus annoncés par la page (budget du premier écran).
  let listes = null;
  Promise.all([import("./voucher-envoi-blocage.mjs"), import("./messages-dossier.mjs"), import("./listes-css.mjs")])
    .then(([v, m, css]) => { listes = { pastillePrevenu: v.pastillePrevenu, soldeEnRetard: m.soldeEnRetard, chargerListesCss: css.chargerListesCss }; dessiner(); })
    .catch(() => {});
  // D5 (fiche dossier, PR 487) : une facture partie puis modifiée revient dans « À faire ». Seulement avec le droit d'écrire les documents, comme
  // « Renvoyer la facture » de la fiche ; jamais en Taxi (pas de facture). Lue dans les documents déjà en mémoire (ceux des départs proches,
  // chargés plus bas, et ceux des dossiers ouverts) : le code qui la reconnaît se charge à la demande, hors du premier écran.
  const renvoisPermis = !taxi && peut("documents.ecrire");
  const lireRenvois = async () => {
    if (!renvoisPermis) return;
    // dossier.mjs (déjà téléchargé et chargé au repos comme écran d'avance) porte etatEnvoi et factureARenvoyer : pas de module neuf (voir plus haut).
    const { etatEnvoi, factureARenvoyer } = await import("./dossier.mjs");
    if (!vivante()) return;
    const parDossier = new Map();
    for (const doc of etat.db.documents || []) if (!ecartes.has(doc.dossier_id)) parDossier.set(doc.dossier_id, [...(parDossier.get(doc.dossier_id) || []), doc]);
    lire.renvois = [...parDossier.values()].map((docs) => factureARenvoyer(docs, etatEnvoi)).filter(Boolean);
    dessiner();
  };
  let encaisseJour = null;
  // Le bloc des deux prochaines heures arrive après (son code est celui des réservations, lourd) : il se dessine dès qu'il est là.
  let rappelsMod = null;

  // ---- Les données, tout de suite : rien n'attend le réseau ----
  const rs = liste || [];
  const sync = () => {
    const rappels = reservationsActives ? C.rappelsDeDemain(etat.db.reservations, demain, { ecartes, prestationDe }) : [];
    const maintenant = minutesDe(heureMinuteLocale());
    const confirmationsJour = taxi ? etat.db.reservations.filter((r) => r.date_service === ajd && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !(minutesDe(r.heure_pickup) <= maintenant && r.heure_pickup) && !annonceDe(r)).map((r) => ({ dossierId: r.dossier_id, qui: nomDe(r.dossier_id), sous: `${tr("Confirmation")}, ${r.heure_pickup || "—"}`, bouton: tr("Ouvrir"), href: `#/dossier/${r.dossier_id}` })) : [];
    const remboursements = voirArgent && !taxi ? C.remboursementsDus(rs).map((x) => ({ dossierId: x.dossier.id, qui: nomClient(x.client), sous: `${tr("À rembourser")} ${formatMontant(Number(x.dossier.a_rembourser), x.devise)}`, bouton: ecrireArgent ? tr("Rembourser") : tr("Ouvrir"), href: `#/dossier/${x.dossier.id}${ecrireArgent ? "?paiement=1" : ""}`, montant: Number(x.dossier.a_rembourser), devise: x.devise })) : [];
    const premier = C.premiersJours(etat.db.reservations, ecartes);
    const encaissements = voirArgent && !taxi && excursions ? C.encaissementsDus(clientsQuiDoivent(rs), ajd, premier).map(({ resume: x, jour }) => ({ dossierId: x.dossier.id, qui: nomClient(x.client), sous: `${jour === ajd ? tr("Départ aujourd'hui") : tr("Sortie du {date}", { date: formatDate(jour) })}, ${formatMontant(x.reste, x.devise)}`, bouton: ecrireArgent ? tr("Encaisser") : tr("Ouvrir"), href: `#/dossier/${x.dossier.id}${ecrireArgent ? "?paiement=1" : ""}`, montant: x.reste, devise: x.devise })) : [];
    // Commissions : Taxi les demande le lendemain (sa section existante, plus bas) ; Secret les reçoit des partenaires, avec le droit des nets et celui de voir l'argent.
    const commissions = [];
    if (excursions && voirArgent && peut("partenaires.nets")) {
      const passes = etat.db.reservations.filter((r) => r.date_service && r.date_service < ajd);
      for (const g of commissionsARecevoir(passes, netDe, ecartes)) {
        if (!(g.nbARecevoir > 0)) continue;
        // Un prestataire, une ligne : ses mois se cumulent.
        const deja = commissions.find((x) => x.partenaireId === g.partenaire_id);
        if (deja) { deja.n += g.nbARecevoir; deja.reste += g.reste; deja.sous = pluriel(deja.n, N_("commission"), N_("commissions")) + (deja.reste > 0 ? `, ${formatMontant(deja.reste, reglages().devise)}` : ""); continue; }
        commissions.push({ dossierId: null, partenaireId: g.partenaire_id, n: g.nbARecevoir, reste: g.reste, qui: nomPartenaire(g.partenaire_id) || tr("Sans prestataire"), sous: pluriel(g.nbARecevoir, N_("commission"), N_("commissions")) + (g.reste > 0 ? `, ${formatMontant(g.reste, reglages().devise)}` : ""), bouton: tr("Ouvrir"), href: "#/encaisser" });
      }
    }
    const vouchers = lire.vouchers.map((x) => ({ dossierId: x.reservation.dossier_id, qui: nomDe(x.reservation.dossier_id), sous: tr("Voucher, {libelle}, {heure}", { libelle: x.reservation.libelle, heure: x.reservation.heure_pickup || "—" }), bouton: x.envoi && x.envoi.modifie ? tr("Renvoyer") : tr("Envoyer"), href: `#/dossier/${x.reservation.dossier_id}`, reservation: x.reservation, modifie: !!(x.envoi && x.envoi.modifie) }));
    const factures = lire.factures.map((id) => ({ dossierId: id, qui: nomDe(id), sous: tr("Facture à envoyer"), bouton: tr("Envoyer"), href: `#/dossier/${id}` }));
    return { rappels, vouchers, factures, remboursements, encaissements, commissions, confirmations: confirmationsJour };
  };

  // ---- Préparé pour vous ----
  const resume = (lignes) => lignes.map((l) => pluriel(l.n, ...COURTS[l.cle])).join(", ");
  const prepare = (d) => {
    const lignes = C.preparePourVous({ rappels: d.rappels.length, vouchers: d.vouchers, factures: d.factures, confirmations: taxi ? d.rappels.length : 0, taxi });
    if (!lignes.length) return null;
    const ouvert = memoire.preparePlie === null ? window.matchMedia("(min-width: 1020px)").matches : !memoire.preparePlie;
    const total = lignes.reduce((n, l) => n + l.n, 0);
    const ligneHtml = (l) => {
      const texte = h("span", null, pluriel(l.n, ...LONGS[l.cle]), icone("chevron", 16));
      if (l.cible === "soir") return h("button", { type: "button", class: "aj-prep-ligne", onclick: () => choisirOnglet("soir") }, texte);
      if (l.un) return h("a", { class: "aj-prep-ligne", href: `#/dossier/${l.un}` }, texte);
      return h("button", { type: "button", class: "aj-prep-ligne", onclick: () => ouvrirGroupe(l.cle) }, texte);
    };
    const det = h("details", { class: "aj-prepare", "aria-labelledby": "aj-prep-t", open: ouvert, ontoggle: (e) => { memoire.preparePlie = !e.target.open; } },
      h("summary", null, h("span", { class: "aj-prep-titre" }, h("h2", { id: "aj-prep-t" }, tr("Préparé pour vous")), h("span", { class: "aj-prep-resume" }, resume(lignes))), h("span", { class: "tag" }, total), icone("chevron", 18)),
      h("ul", null, lignes.map((l) => h("li", null, ligneHtml(l))))
    );
    return det;
  };

  // ---- À faire ----
  const ouvrirGroupe = (cle) => {
    memoire.groupe = cle;
    choisirOnglet("afaire");
    dessiner();
    const cible = cote.querySelector(`[data-groupe="${cle}"]`);
    if (cible) cible.scrollIntoView({ block: "start" });
  };
  // D19 (lot Listes, branché à l'assemblage) : un voucher dont le client a été prévenu par l'hôtel reste à envoyer, avec sa pastille.
  const pastilleHotel = (x) => {
    const p = listes && x.reservation ? listes.pastillePrevenu(x.reservation, { modifie: x.modifie }) : null;
    if (p) listes.chargerListesCss();
    return p;
  };
  const ligneItem = (x) => h("li", { class: "aj-item" }, h("a", { class: "aj-item-corps", href: x.href }, h("span", null, x.qui), h("small", null, x.sous), pastilleHotel(x)), h("a", { class: "bouton secondaire aj-item-geste", href: x.href }, x.bouton));
  // D21 (lot Listes, branché à l'assemblage) : l'Agence relance d'un geste un solde dont l'échéance est passée (message en français, rien ne part tout seul).
  const relance = (t) => listes && agence && voirArgent && (t.type === "solde_du" || t.type === "solde_proche") && listes.soldeEnRetard({ resume: t.resume, reglages: reglages(), aujourdhui: ajd }).enRetard
    ? h("button", { class: "secondaire aj-item-geste", type: "button", onclick: () => import("./messages-dossier.mjs").then((m) => m.ouvrirRelanceSolde({ dossierId: t.resume.dossier.id })) }, tr("Relancer le solde"))
    : null;
  const groupeHtml = (g) => {
    if (g.items.length === 1) return h("li", { class: "aj-groupe un", "data-groupe": g.cle }, h("ul", null, ligneItem(g.items[0])));
    const ouvert = memoire.groupe === g.cle;
    const somme = (g.cle === "remboursements" || g.cle === "encaissements") && voirArgent && g.items.every((x) => x.montant != null) ? formatSommes(g.items.map((x) => ({ montant: x.montant, devise: x.devise })), reglages().devise) : "";
    return h("li", { class: "aj-groupe", "data-groupe": g.cle },
      h("button", { type: "button", "aria-expanded": String(ouvert), onclick: () => { memoire.groupe = ouvert ? null : g.cle; dessiner(); } }, h("span", null, pluriel(g.items.reduce((n, x) => n + (x.n || 1), 0), ...GROUPES[g.cle])), somme ? h("span", { class: "aj-somme" }, somme) : null, icone("chevron", 18)),
      ouvert ? h("ul", null, g.items.map(ligneItem)) : null
    );
  };

  const blocAFaire = (d) => {
    const groupes = C.groupesAFaire(d);
    const taches = mesTaches();
    // Le suivi des dossiers : sans le droit de voir l'argent, seuls les devis à relancer (leur phrase ne dit aucun montant). Un trop-perçu déjà dans « remboursements » ne se dit pas deux fois.
    const dejaRendus = new Set(d.remboursements.map((x) => x.dossierId));
    // « a_rembourser » (dossier annulé à rembourser) est déjà dans le groupe des remboursements : il n'est pas redit ici.
    const suivi = taxi ? [] : aFaire(voirArgent ? rs : resumes(), ajd, reglages(), { fiche: true, facturesARenvoyer: lire.renvois }).filter((t) => t.type !== "a_rembourser" && (voirArgent || t.type === "devis_relance" || t.type === "facture_a_renvoyer") && !(t.type === "trop_percu" && dejaRendus.has(t.resume.dossier.id)));
    const contrats = peut("partenaires.lire") && moduleActif("partenaires") && !taxi ? contratsAEcheance(etat.db.partenaires, ajd) : [];
    const n = groupes.reduce((s, g) => s + g.items.reduce((m, x) => m + (x.n || 1), 0), 0) + taches.length + suivi.length + contrats.length;
    const corps = [];
    if (groupes.length) corps.push(h("ul", { class: "aj-groupes" }, groupes.map(groupeHtml)));
    if (suivi.length) corps.push(h("ul", { class: "aj-suivi" }, suivi.map((t) => h("li", { class: "aj-item" }, h("a", { class: "aj-item-corps", href: `#/dossier/${t.resume.dossier.id}` }, h("span", null, nomClient(t.resume.client), " ", h("span", { class: "ref" }, t.resume.dossier.ref)), h("small", null, phrase(t, reglages()))), relance(t)))));
    if (taches.length) corps.push(h("div", { class: "aj-taches" }, h("h3", null, tr("Mes tâches")), listeTaches(taches.slice(0, 6)), h("p", { class: "plus" }, h("a", { href: "#/taches" }, taches.length > 6 ? tr("Voir les {n} tâches", { n: taches.length }) : tr("Toutes les tâches")))));
    if (contrats.length) corps.push(h("div", { class: "aj-contrats" }, h("h3", null, tr("Contrats de partenaires à renouveler")), h("ul", { class: "aj-suivi" }, contrats.map((c) => h("li", { class: "aj-item" }, h("a", { class: "aj-item-corps", href: `#/partenaire/${c.partenaire.id}` }, h("span", null, c.partenaire.nom), h("small", null, c.passe ? tr("Contrat terminé le {date}", { date: formatDate(c.fin) }) : tr("Contrat jusqu'au {date}, à renouveler", { date: formatDate(c.fin) }))))))));
    if (moduleActif("commissions")) corps.push(sectionCommissionsHier(rafraichir));
    if (lire.erreur) corps.push(h("p", { class: "aj-note", role: "status" }, tr("Les vouchers et les factures n'ont pas pu être comptés. Rechargez la page.")));
    if (!n && !lire.erreur) corps.push(h("p", { class: "aj-vide" }, tr("Rien à faire aujourd'hui.")));
    return { noeud: h("section", { class: "aj-afaire", "aria-labelledby": "aj-afaire-t" }, h("div", { class: "aj-bloc-t" }, h("h2", { id: "aj-afaire-t" }, tr("À faire"), h("span", { class: "tag" }, n)), h("a", { class: "lien-bloc", href: "#/taches" }, tr("Tâches"))), ...corps), n };
  };

  // Hier : une demande d'avis par client, même avec plusieurs services. « Demander l'avis » ouvre le message prêt et, une fois parti, note la date sur ses services.
  const avis = () => {
    if (!reservationsActives) return { noeud: null, n: 0 };
    const hier = agenda(etat.db.reservations, ajd, ecartes, { netDe, prestationDe }).hier;
    const clientIdDe = (r) => (dossier(r.dossier_id) || {}).client_id || null;
    const demandes = avisParClient(hier, clientIdDe);
    if (!demandes.length) return { noeud: null, n: 0 };
    const noeud = h("section", { class: "aj-avis" }, h("h3", null, tr("Avis à demander (hier)"), h("span", { class: "tag" }, demandes.length)), h("ul", { class: "aj-groupes" }, demandes.map((g) => {
      const client = etat.db.clients.find((c) => c.id === g.clientId);
      return h("li", { class: "aj-item" }, h("span", { class: "aj-item-corps" }, h("span", null, lienDossier(client ? nomClient(client) : tr("Client inconnu"), g.premiere.dossier_id)), h("small", null, g.reservations.map((x) => x.libelle).join(" · "))),
        g.demandeLe ? h("span", { class: "tag" }, tr("Avis demandé le {date}", { date: formatDate(g.demandeLe) })) : h("button", { class: "secondaire aj-item-geste", type: "button", onclick: async () => {
          const m = await import("./reservations.mjs");
          m.messageClient(g.premiere, "avis", { surEnvoi: async () => { for (const x of g.reservations) await modifier("reservations", x.id, { details: { ...(x.details || {}), avis_demande_le: ajd } }); rafraichir(); } });
        } }, tr("Demander l'avis")));
    })));
    return { noeud, n: demandes.filter((g) => !g.demandeLe).length };
  };

  // Les locations commencées et pas encore rendues : une ligne chacune, avec la date de retour sur la carte.
  const locations = () => {
    if (!reservationsActives) return null;
    const l = agenda(etat.db.reservations, ajd, ecartes, { netDe, prestationDe }).enCours;
    if (!l.length) return null;
    const noeud = h("section", { class: "aj-locations" }, h("h3", null, tr("Locations en cours"), h("span", { class: "tag" }, l.length)));
    import("./reservations.mjs").then((m) => noeud.append(m.listeReservations(l, { apres: rafraichir })));
    return noeud;
  };

  // ---- Encaissements du jour, et ce qui reste à encaisser ----
  const encaisse = (d) => {
    if (!voirArgent || taxi) return null;
    const dus = clientsQuiDoivent(rs);
    const noeuds = [];
    if (encaisseJour && encaisseJour.n) noeuds.push(h("p", { class: "aj-encaisse-jour" }, tr("Encaissé aujourd'hui"), " ", h("b", null, formatSommes(encaisseJour.sommes.map((s) => ({ montant: s.montant, devise: s.devise })), reglages().devise)), " ", h("span", null, pluriel(encaisseJour.n, N_("paiement"), N_("paiements")))));
    noeuds.push(h("a", { class: "aj-a-encaisser", href: "#/encaisser" }, h("span", null, tr("À encaisser"), " ", h("small", null, pluriel(dus.length, N_("dossier"), N_("dossiers")))), h("strong", null, dus.length ? formatSommes(dus.map((r) => ({ montant: r.reste, devise: r.devise })), reglages().devise) : "0")));
    return h("section", { class: "aj-encaisse" }, ...noeuds);
  };

  let dernier = "";
  function dessiner() {
    if (!vivante()) return;
    const d = sync();
    const af = blocAFaire(d);
    const demandes = sectionDemandesAccueil();
    const p = prepare(d);
    const av = avis();
    // Les services des deux prochaines heures et l'état de leur rappel (client, partenaire) : la notification « Dans 1 h » y mène aussi.
    const prochains = rappelsMod ? rappelsMod.sectionProchainsServices() : null;
    cote.replaceChildren(...[p, prochains ? h("div", { class: "aj-prochains" }, prochains) : null, demandes ? h("div", { class: "aj-demandes" }, demandes) : null, af.noeud, av.noeud, locations(), encaisse(d)].filter(Boolean));
    const nDemandes = demandes ? Number(demandes.querySelector(".tag") ? demandes.querySelector(".tag").textContent : 0) || 0 : 0;
    const nAfaire = af.n + nDemandes + av.n;
    const cle = `${nAfaire}|${d.rappels.length}`;
    if (cle !== dernier) { dernier = cle; compteurs({ afaire: nAfaire || null, soir: reservationsActives ? d.rappels.length || null : null }); }
  }
  dessiner();
  if (reservationsActives) import("./reservation-rappel.mjs").then((m) => { rappelsMod = m; dessiner(); }).catch(() => {});

  // ---- Ce qui demande une lecture : l'argent du jour, les vouchers, les factures (après l'affichage) ----
  if (voirArgent && !taxi) paiementsPeriode(`${ajd.slice(0, 7)}-01`, finDuMois(ajd)).then((ps) => { encaisseJour = C.encaisseDuJour(ps, ajd, (id) => (resumeDossier(id) || {}).devise || reglages().devise); dessiner(); }).catch(() => {});
  if (excursions && reservationsActives && peut("dossiers.lire")) {
    try {
      const jours = [ajd, demain, ajouterJours(ajd, 2)];
      const maintenant = minutesDe(heureMinuteLocale());
      const dansLaFenetre = etat.db.reservations.filter((r) => jours.includes(r.date_service) && r.statut !== "annule" && !ecartes.has(r.dossier_id));
      const { vouchersDuDossier } = await import("./voucher.mjs");
      if (!vivante()) return;
      const ids = [...new Set(dansLaFenetre.map((r) => r.dossier_id))];
      lire.vouchers = envoisAFaire(ids.flatMap((id) => vouchersDuDossier(id)), jours).filter((x) => !(x.reservation.date_service === ajd && x.reservation.heure_pickup && minutesDe(x.reservation.heure_pickup) <= maintenant));
      // Les vouchers à envoyer se disent aussi sur la ligne du départ.
      const alertes = new Map();
      const noter = (id, texte) => alertes.set(id, [...(alertes.get(id) || []), texte]);
      for (const x of lire.vouchers) noter(x.reservation.id, x.envoi && x.envoi.modifie ? tr("Voucher à renvoyer") : tr("Voucher à envoyer"));
      memoire.alertes = alertes;
      dessiner();
      redessinerJour();
      // Les factures : les documents d'un dossier ne se chargent qu'à son ouverture. On charge ceux des départs d'aujourd'hui et de demain, par six, une fois.
      const proches = [...new Set(dansLaFenetre.filter((r) => r.date_service <= demain).map((r) => r.dossier_id))].slice(0, 40);
      for (let i = 0; i < proches.length; i += 6) {
        await Promise.all(proches.slice(i, i + 6).map(async (id) => {
          if (charge(id) || vus.has(id)) return;
          try { await chargerDossier(id); vus.add(id); } catch { /* le dossier reste non chargé : sa facture n'est pas comptée, sans fausse alerte */ }
        }));
      }
      if (!vivante()) return;
      lire.factures = proches.filter((id) => { const r = resumeDossier(id); return r && r.statut !== "annule" && r.total > 0 && (etat.db.documents || []).some((d) => d.dossier_id === id && d.type === "facture" && aMarquerEnvoye(d)); });
      for (const r of dansLaFenetre) if (lire.factures.includes(r.dossier_id)) noter(r.id, tr("Facture à envoyer"));
      memoire.alertes = alertes;
      dessiner();
      redessinerJour();
      await lireRenvois();
    } catch {
      lire.erreur = true;
      dessiner();
    }
  } else lireRenvois().catch(() => {});
}
