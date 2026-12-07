// Aujourd'hui, la colonne de droite au bureau (au téléphone : l'onglet « À faire », et « Préparé pour vous » en tête de la journée), dessinée comme la
// maquette D (07.12.2026) : Préparé pour vous, Demandes du site (la première dépliée), À faire (tâches à cocher, lignes à geste, groupes repliables,
// tâches pour plus tard), puis en pied « Avant de boucler » et « À encaisser ». Chargée après l'affichage de la journée (dashboard.mjs), avec ses
// styles (ils ne pèsent pas sur la feuille du premier écran). Tout vient des listes qui existent déjà ; rien ne s'écrit ici sans un geste de la
// personne. Sans le droit de voir l'argent : aucun montant, aucune somme.
import { etat, modifier, resumes, nomClient, nomPartenaire, reglages, peut, moduleActif, dossiersAnnules, modeExcursions, modeTaxi, paiementsPeriode, chargerDossier, resumeDossier, organisation } from "../etat.mjs";
import { h, icone, modal, toast } from "../ui.mjs";
import { aFaire, formatMontant, formatSommes, formatDate, acompteDu, aMarquerEnvoye, ajouterJours, finDuMois } from "../calc.mjs";
import { contratsAEcheance } from "../partenaires-calc.mjs";
import { agenda, avisParClient, commissionsARecevoir, personnesTexte } from "../operations-calc.mjs";
import { envoisAFaire, minutesDe, annonceDe } from "../point-soir-calc.mjs";
import { clientsQuiDoivent } from "../comptabilite-calc.mjs";
import { tr, N_, pluriel, moisLong, langueActive, localeActive } from "../i18n.mjs";
import { jourLocal, heureMinuteLocale } from "../contexte-org.mjs";
import { mesTaches, listeTaches, formulaireTache } from "./taches.mjs";
import { aTraiter, trierDemandes, titreDemande, numeroWhatsApp, lienWhatsAppClient, estCarnet } from "../demandes-site-calc.mjs";
import { sectionCommissionsHier } from "./taxi-hier.mjs";
import { lienDossier } from "./commun.mjs";
import { etatRappel, prochainsServices } from "../rappel-h1-calc.mjs";
import * as C from "../aujourdhui-calc.mjs";

// La règle de demandes-site.mjs (demandesVisibles), recopiée : importer l'écran des demandes tirerait son code (et celui des listes) dans l'accueil.
const demandesVisibles = () => moduleActif("demandes_site") && peut("dossiers.lire");
const gesteDemande = (geste, d) => import("./demandes-site.mjs").then((m) => m.gestesDemande[geste](d)).catch((e) => toast(e.message, true));
// « … » de la demande dépliée : Modifier ou Refuser, les mêmes fenêtres que l'écran des demandes.
function menuDemande(d) {
  const fermer = modal(d.nom || d.ref || tr("Demandes du site"), h("div", { class: "modal-corps menu-gestes" },
    h("button", { class: "secondaire menu-geste", type: "button", onclick: () => (fermer(), gesteDemande("modifier", d)) }, tr("Modifier")),
    h("button", { class: "secondaire menu-geste", type: "button", onclick: () => (fermer(), gesteDemande("refuser", d)) }, tr("Refuser")),
    h("a", { class: "bouton secondaire menu-geste", href: "#/dossiers?vue=demandes", onclick: () => fermer() }, tr("Toutes les demandes"))
  ));
}

const COURTS = { rappels: [N_("rappel"), N_("rappels")], vouchers: [N_("voucher"), N_("vouchers")], factures: [N_("facture"), N_("factures")], confirmations: [N_("confirmation"), N_("confirmations")], relances: [N_("relance"), N_("relances")] };
const LONGS = { rappels: [N_("rappel pour demain"), N_("rappels pour demain")], vouchers: [N_("voucher à envoyer"), N_("vouchers à envoyer")], factures: [N_("facture à envoyer"), N_("factures à envoyer")], confirmations: [N_("confirmation de demain à envoyer"), N_("confirmations de demain à envoyer")], relances: [N_("solde à relancer"), N_("soldes à relancer")] };
const GROUPES = {
  vouchers: [N_("voucher à envoyer"), N_("vouchers à envoyer")],
  factures: [N_("facture à envoyer"), N_("factures à envoyer")],
  remboursements: [N_("remboursement"), N_("remboursements")],
  encaissements: [N_("encaissement"), N_("encaissements")],
  commissions: [N_("commission à recevoir"), N_("commissions à recevoir")],
  confirmations: [N_("confirmation à envoyer"), N_("confirmations à envoyer")],
  rappelsDepart: [N_("rappel avant le départ"), N_("rappels avant le départ")],
};

// Les styles de la colonne, de « Préparé pour vous » et des lignes de « À faire » : posés une fois avec ce code, hors de la feuille du premier écran.
const CSS = `
.aj-cote { background: var(--surface); }
.aj-defil { min-width: 0; }
.aj-defil > .aj-prepare { display: none; }
.aj-bloc { margin: 0; padding: 8px 16px 12px; border-bottom: 1px solid var(--bord); }
.aj-bloc-t { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; }
.aj-bloc-t h2 { font-size: var(--texte-m); font-weight: 600; }
.aj-lien { display: inline-flex; align-items: center; min-height: 44px; padding: 0; background: none; border: 0; color: var(--teal-700); font-weight: 600; font-size: var(--texte-s); text-decoration: none; }
.aj-af, .aj-dem-l { list-style: none; margin: 0; padding: 0; }
.aj-af > li + li, .aj-afaire .taches-liste + .aj-af > li:first-child { border-top: 1px solid var(--bord); }
.aj-item { display: flex; align-items: center; gap: 8px; padding: 4px 0; min-width: 0; }
.aj-item-corps { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; min-height: 44px; color: var(--texte); text-decoration: none; overflow-wrap: anywhere; line-height: 1.3; }
.aj-item-corps small { color: var(--texte-2); font-size: var(--texte-xs); }
.aj-item-corps .alerte, .aj-item-corps small.alerte { color: var(--danger); font-weight: 600; }
.aj-item > svg { flex: none; color: var(--texte-2); }
.aj-item-geste { flex: none; min-height: 44px; padding: 0 12px; font-size: var(--texte-s); }
.aj-groupe > button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; padding: 0; background: none; border: 0; border-radius: 0; color: var(--texte); font-weight: 600; text-align: left; }
.aj-groupe > button > span:first-child { flex: 1; min-width: 0; }
.aj-groupe > button svg { flex: none; color: var(--texte-2); }
.aj-groupe > button[aria-expanded="true"] svg { transform: rotate(180deg); }
.aj-groupe > ul { list-style: none; margin: 0 0 4px; padding: 0 0 0 12px; border-left: 2px solid var(--bord); }
.aj-somme { color: var(--texte-2); font-weight: 500; font-size: var(--texte-s); font-variant-numeric: tabular-nums; }
.aj-afaire .taches-liste { margin: 0; border: 0; border-radius: 0; background: none; }
.aj-afaire .taches-liste .tache { display: grid; grid-template-columns: 36px minmax(0, 1fr); align-items: start; gap: 0 4px; padding: 4px 0; margin: 0; background: none; border: 0; border-top: 1px solid var(--bord); border-radius: 0; }
.aj-afaire .taches-liste .tache:first-child { border-top: 0; }
.aj-afaire .case-tache { margin: 0 0 0 -8px; }
.aj-afaire .tache-texte { padding-top: 10px; font-size: var(--texte-s); }
.aj-afaire .tache-texte strong { font-weight: 600; }
.aj-afaire .tache-meta { font-size: var(--texte-xs); }
.aj-afaire .tache:not(.retard) .tache-meta:last-child { display: none; }
.aj-afaire .tache-boutons { grid-column: 2; display: flex; flex-wrap: wrap; gap: 0 16px; }
.aj-afaire .tache-boutons :is(button, .lien) { min-height: 44px; min-width: 0; padding: 0; background: none; border: 0; color: var(--teal-700); font-weight: 600; font-size: var(--texte-xs); }
.aj-afaire .tache-boutons .danger-texte { color: var(--danger); }
.aj-afaire .tache-form { margin: 0 0 8px; }
.aj-fait { flex: none; color: var(--texte-2); font-size: var(--texte-xs); }
.aj-toutes { font-size: var(--texte-xs); }
.aj-tard-b { display: flex; align-items: center; min-height: 44px; padding: 0; background: none; border: 0; color: var(--texte-2); font-weight: 500; font-size: var(--texte-s); }
.aj-commissions > summary { display: flex; align-items: center; justify-content: space-between; min-height: 48px; cursor: pointer; font-weight: 600; list-style: none; border-top: 1px solid var(--bord); }
.aj-commissions > summary::-webkit-details-marker { display: none; }
.aj-commissions > summary h2 { font-size: var(--texte-s); }
.aj-commissions[open] > summary svg { transform: rotate(180deg); }
.aj-commissions .section-jour { margin: 0; }
.aj-commissions .section-jour > h2 { display: none; }
.aj-prepare { margin: 12px 16px; background: var(--surface); border: 1px solid var(--bord); border-radius: var(--rayon-carte); }
.aj-prepare > summary { display: flex; align-items: center; gap: 8px; min-height: 56px; padding: 6px 16px; cursor: pointer; list-style: none; }
.aj-prepare > summary::-webkit-details-marker { display: none; }
.aj-prep-titre { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.aj-prep-titre h2 { font-size: var(--texte-m); font-weight: 600; color: var(--texte); }
.aj-prep-resume { font-size: var(--texte-xs); color: var(--texte-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aj-prepare[open] .aj-prep-resume { display: none; }
.aj-prep-n { color: var(--teal-700); font-weight: 700; font-variant-numeric: tabular-nums; }
.aj-prepare > summary > svg { flex: none; color: var(--texte-2); }
.aj-prepare[open] > summary > svg { transform: rotate(180deg); }
.aj-prepare ul { list-style: none; margin: 0; padding: 0 16px; border-top: 1px solid var(--bord); }
.aj-prepare li + li { border-top: 1px solid var(--bord); }
.aj-prep-ligne { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 48px; padding: 0; background: none; border: 0; border-radius: 0; color: var(--texte); font-weight: 600; text-align: left; text-decoration: none; }
.aj-prep-ligne svg { flex: none; color: var(--texte-2); }
.aj-dem { padding: 4px 0 8px; font-size: var(--texte-s); line-height: 1.35; }
.aj-dem-qui { display: flex; align-items: center; gap: 8px; }
.aj-dem-qui strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.aj-dem-qui small { color: var(--texte-2); font-size: var(--texte-xs); white-space: nowrap; }
.aj-dem p { color: var(--texte-2); }
.aj-dem .alerte { color: var(--danger); font-weight: 600; }
.aj-dem-act { display: flex; gap: 8px; margin-top: 8px; }
.aj-dem-act a { min-height: 44px; display: inline-flex; align-items: center; padding: 0 16px; }
.aj-dem-act .ton { color: var(--teal-700); border-color: var(--teal-700); }
.aj-ico { display: inline-grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--bord-fort); border-radius: var(--rayon-controle); background: var(--surface); color: var(--teal-700); }
.aj-locations .cartes { margin: 0; }
.aj-bas a, .aj-encaisse-jour { font-size: var(--texte-s); display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 8px 16px; border-bottom: 1px solid var(--bord); color: var(--texte); text-decoration: none; }
.aj-boucler { color: var(--teal-700) !important; font-weight: 600; }
.aj-boucler svg { flex: none; color: var(--texte-2); }
.aj-a-encaisser small { color: var(--texte-2); font-size: var(--texte-xs); margin-left: 6px; }
.aj-a-encaisser strong { font-weight: 600; font-variant-numeric: tabular-nums; }
.aj-encaisse-jour { min-height: 0; color: var(--texte-2); font-size: var(--texte-xs); border: 0; padding-bottom: 0; }
.aj-encaisse-jour b { color: var(--texte); font-variant-numeric: tabular-nums; }
.aj-note { padding: 8px 16px; color: var(--texte-2); font-size: var(--texte-xs); }
/* Ordinateur seulement (pas un téléphone couché, qui a ses barres) : la colonne tient dans l'écran, son milieu défile, le pied reste. */
@media (min-width: 900px) { @media not all and (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse) {
  @container aj (min-width: 760px) {
    .aj-cote { position: sticky; top: 16px; max-height: calc(100dvh - 32px); }
    .aj-defil { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
  }
} }
@container aj (min-width: 760px) {
  .aj-cote { display: flex; flex-direction: column; border: 1px solid var(--bord); border-radius: var(--rayon-carte); overflow: clip; }
  .aj-defil > .aj-prepare { display: block; }
  .aj-bas { flex: none; border-top: 1px solid var(--bord-fort); }
  .aj-bas a:last-child { border-bottom: 0; }
  .aj-bloc { padding: 4px 12px 8px; }
  .aj-bloc-t { min-height: 36px; }
  .aj-bloc-t h2, .aj-prep-titre h2 { font-size: var(--texte-s); }
  .aj-lien { min-height: 32px; font-size: var(--texte-xs); }
  .aj-prepare { margin: 0; border: 0; border-bottom: 1px solid var(--bord); border-radius: 0; }
  .aj-prepare > summary { min-height: 48px; padding: 4px 12px; }
  .aj-prepare ul { padding: 0 12px; }
  .aj-item-corps { min-height: 36px; font-size: var(--texte-s); }
  .aj-item-geste { min-height: 30px; padding: 2px 10px; font-size: var(--texte-xs); }
  .aj-groupe > button { min-height: 40px; font-size: var(--texte-s); }
  .aj-afaire .tache-boutons :is(button, .lien) { min-height: 28px; }
  .aj-afaire .tache-texte { padding-top: 12px; }
  .aj-tard-b { min-height: 36px; }
  .aj-dem-act a { min-height: 30px; padding: 0 12px; font-size: var(--texte-xs); }
  .aj-ico { width: 30px; height: 30px; border-color: transparent; background: none; }
  .aj-bas a { min-height: 44px; padding: 8px 12px; }
}`;
function poserStyles() {
  if (document.getElementById("aj-cote-css")) return;
  document.head.append(h("style", { id: "aj-cote-css" }, CSS));
}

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

// L'heure où une demande du site est arrivée : « 22:04 », « hier 22:04 », « 3 déc. 22:04 ».
function recue(iso, ajd) {
  if (!iso) return "";
  const d = new Date(iso);
  const fuseau = (organisation() || {}).fuseau || undefined;
  const jour = new Intl.DateTimeFormat("en-CA", { timeZone: fuseau, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const heure = new Intl.DateTimeFormat(localeActive(), { timeZone: fuseau, hour: "2-digit", minute: "2-digit" }).format(d);
  if (jour === ajd) return heure;
  if (jour === ajouterJours(ajd, -1)) return tr("hier {heure}", { heure });
  return `${new Intl.DateTimeFormat(localeActive(), { timeZone: fuseau, day: "numeric", month: "short" }).format(d)} ${heure}`;
}

export async function monterCote({ liste, cote, prepTel, memoire, rafraichir, redessinerJour, compteurs, choisirOnglet }) {
  poserStyles();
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
    .then(([v, m, css]) => { listes = { pastillePrevenu: v.pastillePrevenu, soldeEnRetard: m.soldeEnRetard, relanceDuDossier: m.relanceDuDossier, dateDerniereRelance: m.dateDerniereRelance, chargerRelances: m.chargerRelances, chargerListesCss: css.chargerListesCss }; dessiner(); })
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

  // Les rappels avant le départ (client, partenaire) des services des deux prochaines heures : leur état se dit sur la ligne du départ, qui mène
  // à leur fiche (#/reservation/…, où la notification « Dans 1 h » mène aussi). Avant le 07.12.2026, un bloc « Dans les 2 prochaines heures ».
  // Ils sont aussi un groupe de « À faire » (« 2 rappels avant le départ ») : joignables depuis l'onglet À faire, la colonne et l'Agence.
  let rappelsDepart = [];
  const noterRappels = () => {
    const m = new Map();
    const items = [];
    if (reservationsActives) {
      for (const { reservation: r, minutes } of prochainsServices(etat.db.reservations, Date.now(), { heures: 2, ecartes: dossiersAnnules(), prestationDe, fuseau: (organisation() || {}).fuseau })) {
        const e = etatRappel(r);
        const manque = [!e.client ? tr("client") : null, r.partenaire_id && !e.partenaire ? tr("partenaire") : null].filter(Boolean);
        if (!manque.length) continue;
        m.set(r.id, tr("Rappel avant le départ à faire : {qui}", { qui: manque.join(", ") }));
        items.push({ dossierId: r.dossier_id, qui: nomDe(r.dossier_id), sous: `${r.libelle}, ${minutes > 0 ? tr("dans {n} min", { n: minutes }) : tr("commencé")} · ${tr("à faire : {qui}", { qui: manque.join(", ") })}`, bouton: tr("Ouvrir"), href: `#/reservation/${r.id}` });
      }
    }
    const avant = [...memoire.rappels].join("|");
    memoire.rappels = m;
    const changes = [...m].join("|") !== avant;
    rappelsDepart = items;
    if (changes) { redessinerJour(); dessiner(); }
  };

  // ---- Les données, tout de suite : rien n'attend le réseau ----
  const rs = liste || [];
  const sync = () => {
    const rappels = reservationsActives ? C.rappelsDeDemain(etat.db.reservations, demain, { ecartes, prestationDe }) : [];
    const maintenant = minutesDe(heureMinuteLocale());
    const confirmationsJour = taxi ? etat.db.reservations.filter((r) => r.date_service === ajd && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !(minutesDe(r.heure_pickup) <= maintenant && r.heure_pickup) && !annonceDe(r)).map((r) => ({ dossierId: r.dossier_id, qui: nomDe(r.dossier_id), sous: `${tr("Confirmation")}, ${r.heure_pickup || "—"}`, bouton: tr("Ouvrir"), href: `#/dossier/${r.dossier_id}` })) : [];
    const remboursements = voirArgent && !taxi ? C.remboursementsDus(rs).map((x) => ({ dossierId: x.dossier.id, qui: nomClient(x.client), sous: `${tr("À rembourser")} ${formatMontant(Number(x.dossier.a_rembourser), x.devise)}`, bouton: ecrireArgent ? tr("Rembourser") : tr("Ouvrir"), href: `#/dossier/${x.dossier.id}${ecrireArgent ? "?paiement=rembourser" : ""}`, montant: Number(x.dossier.a_rembourser), devise: x.devise })) : [];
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
    return { rappels, vouchers, factures, remboursements, encaissements, commissions, confirmations: confirmationsJour, rappelsDepart };
  };

  // ---- Préparé pour vous : une fois dans la colonne (bureau), une fois en tête de la journée (téléphone) ----
  const resume = (lignes) => lignes.map((l) => pluriel(l.n, ...COURTS[l.cle])).join(", ");
  // Replié au téléphone et sur un écran bas (la colonne reste entière) ; un toucher le déplie, et il le reste.
  const ouvertParDefaut = () => window.matchMedia("(min-width: 900px)").matches && window.innerHeight >= 1000;
  const prepare = (d, relances) => {
    const lignes = C.preparePourVous({ rappels: d.rappels.length, vouchers: d.vouchers, factures: d.factures, confirmations: taxi ? d.rappels.length : 0, relances, taxi });
    if (!lignes.length) return null;
    const ouvert = memoire.preparePlie === null ? ouvertParDefaut() : !memoire.preparePlie;
    const total = lignes.reduce((n, l) => n + l.n, 0);
    const ligneHtml = (l) => {
      const texte = [h("span", null, pluriel(l.n, ...LONGS[l.cle])), icone("chevron-droite", 16)];
      if (l.cible === "soir") return h("button", { type: "button", class: "aj-prep-ligne", onclick: () => choisirOnglet("soir") }, ...texte);
      if (l.un) return h("a", { class: "aj-prep-ligne", href: `#/dossier/${l.un}` }, ...texte);
      return h("button", { type: "button", class: "aj-prep-ligne", onclick: () => ouvrirGroupe(l.cle) }, ...texte);
    };
    return h("details", { class: "aj-prepare", open: ouvert, ontoggle: (e) => { memoire.preparePlie = !e.target.open; } },
      h("summary", null, h("span", { class: "aj-prep-titre" }, h("h2", null, tr("Préparé pour vous")), h("span", { class: "aj-prep-resume" }, resume(lignes))), h("span", { class: "aj-prep-n" }, total), icone("chevron", 18)),
      h("ul", null, lignes.map((l) => h("li", null, ligneHtml(l))))
    );
  };

  // ---- Demandes du site : la plus urgente dépliée, les autres derrière « Voir les N autres » ----
  const demandes = () => {
    if (!demandesVisibles()) return { noeud: null, n: 0 };
    const nouvelles = trierDemandes(aTraiter(etat.db.demandes_site || []));
    if (!nouvelles.length) return { noeud: null, n: 0 };
    const d = nouvelles[0];
    const wa = numeroWhatsApp(d);
    const personnes = personnesTexte({ adultes: d.adultes, enfants: d.enfants }, langueActive());
    const quand = d.date_service === demain ? h("span", { class: "alerte" }, tr("Part demain")) : d.date_service === ajd ? h("span", { class: "alerte" }, tr("Part aujourd'hui")) : d.date_service ? new Intl.DateTimeFormat(localeActive(), { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d.date_service}T00:00:00Z`)) : tr("Date à préciser");
    const noeud = h("section", { class: "aj-bloc aj-demandes", "aria-labelledby": "aj-dem-t" },
      h("div", { class: "aj-bloc-t" }, h("h2", { id: "aj-dem-t" }, tr("Demandes du site"), h("span", { class: "aj-n" }, nouvelles.length)), h("a", { class: "aj-lien", href: "#/demandes" }, nouvelles.length > 1 ? tr("Voir les {n} autres", { n: nouvelles.length - 1 }) : tr("Toutes les demandes"))),
      h("ul", { class: "aj-dem-l" }, h("li", { class: "aj-dem" },
        h("div", { class: "aj-dem-qui" }, h("strong", null, d.nom || d.ref || tr("Nom non donné")), h("small", null, recue(d.created_at, ajd)),
          wa ? h("a", { class: "aj-ico", href: `tel:${wa}`, "aria-label": tr("Appeler {nom}", { nom: d.nom || "" }), title: tr("Appeler") }, icone("telephone", 16)) : null,
          wa ? h("a", { class: "aj-ico", href: lienWhatsAppClient(d, ""), target: "_blank", rel: "noopener", "aria-label": tr("WhatsApp à {nom}", { nom: d.nom || "" }), title: tr("WhatsApp") }, icone("whatsapp", 16)) : null),
        h("p", null, titreDemande(d)),
        h("p", null, quand, [d.heure, personnes].filter(Boolean).map((x) => ` · ${x}`).join("")),
        // Confirmer, modifier ou refuser, comme la maquette : les fenêtres de l'écran des demandes (demandes-site.mjs, chargé au toucher), qui
        // préparent la réponse au client (rien ne part d'ici sans elle).
        peut("dossiers.ecrire") ? h("div", { class: "aj-dem-act" }, h("button", { class: "secondaire ton", type: "button", onclick: () => gesteDemande("confirmer", d) }, estCarnet(d) ? tr("Créer le dossier") : tr("Confirmer")), h("button", { class: "secondaire", type: "button", "aria-label": tr("Modifier ou refuser la demande"), onclick: () => menuDemande(d) }, "…")) : null
      ))
    );
    return { noeud, n: nouvelles.length };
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
  const enRetard = (t) => !!listes && agence && voirArgent && (t.type === "solde_du" || t.type === "solde_proche") && listes.soldeEnRetard({ resume: t.resume, reglages: reglages(), aujourdhui: ajd }).enRetard;
  // Devis sans réponse et acompte en retard (Agence, audit du 07.12.2026) : la relance d'un geste. L'acompte cite un montant : pour qui voit l'argent.
  const relanceDe = (t) => {
    if (!listes || !agence || !["devis_relance", "acompte_retard"].includes(t.type)) return null;
    const x = listes.relanceDuDossier({ resume: t.resume, reglages: reglages(), aujourdhui: ajd });
    return x && (x.type === "devis" || voirArgent) ? x : null;
  };
  const LIBELLES_RELANCE = { devis: N_("Relancer le devis"), acompte: N_("Relancer l'acompte"), solde: N_("Relancer le solde") };
  const boutonRelance = (t, type) => h("button", { class: "secondaire aj-item-geste", type: "button", onclick: () => import("./messages-dossier.mjs").then((m) => m.ouvrirRelance({ dossierId: t.resume.dossier.id, type })) }, tr(LIBELLES_RELANCE[type]));
  const relanceLe = (t) => {
    const type = enRetard(t) ? "solde" : (relanceDe(t) || {}).type;
    if (!type) return null;
    // Les notes de plus d'un mois arrivent à part : la colonne se redessine une fois lues.
    if (!listes.relancesLues) (listes.relancesLues = true), listes.chargerRelances().then(dessiner);
    const le = listes.dateDerniereRelance(t.resume.dossier.id, type);
    return le ? h("small", null, tr("Relancé le {date}", { date: formatDate(le) })) : null;
  };
  // Le geste d'une ligne du suivi : relancer (solde, acompte ou devis), encaisser, ou rembourser (fenêtre de paiement du dossier).
  const gesteSuivi = (t) => {
    if (enRetard(t)) return h("button", { class: "secondaire aj-item-geste", type: "button", onclick: () => import("./messages-dossier.mjs").then((m) => m.ouvrirRelanceSolde({ dossierId: t.resume.dossier.id })) }, tr("Relancer le solde"));
    const lien = `#/dossier/${t.resume.dossier.id}?paiement=1`;
    if (ecrireArgent && t.type === "trop_percu") return h("a", { class: "bouton secondaire aj-item-geste", href: `#/dossier/${t.resume.dossier.id}?paiement=rembourser` }, tr("Rembourser"));
    const x = relanceDe(t);
    const relance = x ? boutonRelance(t, x.type) : null;
    const encaisser = ecrireArgent && ["acompte_retard", "solde_du", "solde_proche"].includes(t.type) ? h("a", { class: "bouton secondaire aj-item-geste", href: lien }, tr("Encaisser")) : null;
    return relance && encaisser ? h("span", { class: "aj-gestes" }, relance, encaisser) : relance || encaisser;
  };
  const groupeHtml = (g) => {
    if (g.items.length === 1 && !g.items[0].n) return h("li", { "data-groupe": g.cle }, h("ul", { class: "aj-af" }, ligneItem(g.items[0])));
    const ouvert = memoire.groupe === g.cle;
    const somme = (g.cle === "remboursements" || g.cle === "encaissements") && voirArgent && g.items.every((x) => x.montant != null) ? formatSommes(g.items.map((x) => ({ montant: x.montant, devise: x.devise })), reglages().devise) : "";
    return h("li", { class: "aj-groupe", "data-groupe": g.cle },
      h("button", { type: "button", "aria-expanded": String(ouvert), onclick: () => { memoire.groupe = ouvert ? null : g.cle; dessiner(); } }, h("span", null, pluriel(g.items.reduce((n, x) => n + (x.n || 1), 0), ...GROUPES[g.cle])), somme ? h("span", { class: "aj-somme" }, somme) : null, icone("chevron", 18)),
      ouvert ? h("ul", null, g.items.map(ligneItem)) : null
    );
  };

  const suiviDe = () => (taxi ? [] : aFaire(voirArgent ? rs : resumes(), ajd, reglages(), { fiche: true, facturesARenvoyer: lire.renvois }));
  const blocAFaire = (d) => {
    const groupes = C.groupesAFaire(d);
    const toutes = mesTaches();
    // Aujourd'hui ou en retard ; les autres (plus tard, sans échéance) derrière « N tâches pour plus tard ».
    const taches = toutes.filter((t) => t.echeance && t.echeance <= ajd);
    const plusTard = toutes.filter((t) => !(t.echeance && t.echeance <= ajd));
    // Le suivi des dossiers : sans le droit de voir l'argent, seuls les devis à relancer (leur phrase ne dit aucun montant). Un trop-perçu déjà dans « remboursements » ne se dit pas deux fois.
    const dejaRendus = new Set(d.remboursements.map((x) => x.dossierId));
    // « a_rembourser » (dossier annulé à rembourser) est déjà dans le groupe des remboursements : il n'est pas redit ici.
    const suivi = suiviDe().filter((t) => t.type !== "a_rembourser" && (voirArgent || t.type === "devis_relance" || t.type === "facture_a_renvoyer") && !(t.type === "trop_percu" && dejaRendus.has(t.resume.dossier.id)));
    const contrats = peut("partenaires.lire") && moduleActif("partenaires") && !taxi ? contratsAEcheance(etat.db.partenaires, ajd) : [];
    const av = avis();
    const n = groupes.reduce((s, g) => s + g.items.reduce((m, x) => m + (x.n || 1), 0), 0) + taches.length + suivi.length + contrats.length + av.n;
    const lignes = [];
    for (const g of groupes) lignes.push(groupeHtml(g));
    const ligneSuivi = (t) => h("li", { class: "aj-item" }, h("a", { class: "aj-item-corps", href: `#/dossier/${t.resume.dossier.id}` }, h("span", null, nomClient(t.resume.client), " ", h("small", null, t.resume.dossier.ref)), h("small", { class: enRetard(t) || t.type === "trop_percu" ? "alerte" : "" }, phrase(t, reglages())), relanceLe(t)), gesteSuivi(t));
    // Les soldes en retard (Agence) d'abord, ensemble : « N soldes à relancer » de « Préparé pour vous » y mène.
    const retards = suivi.filter(enRetard);
    if (retards.length) lignes.push(h("li", { "data-groupe": "relances" }, h("ul", { class: "aj-af" }, retards.map(ligneSuivi))));
    // Le reste du suivi : une ligne par dossier jusqu'à deux, au-delà un groupe repliable (« 11 dossiers à suivre »), comme les groupes de la maquette.
    const reste = suivi.filter((x) => !enRetard(x));
    if (reste.length > 2) {
      const ouvert = memoire.groupe === "suivi";
      lignes.push(h("li", { class: "aj-groupe", "data-groupe": "suivi" },
        h("button", { type: "button", "aria-expanded": String(ouvert), onclick: () => { memoire.groupe = ouvert ? null : "suivi"; dessiner(); } }, h("span", null, pluriel(reste.length, N_("{n} dossier à suivre"), N_("{n} dossiers à suivre"))), icone("chevron", 18)),
        ouvert ? h("ul", null, reste.map(ligneSuivi)) : null));
    } else for (const t of reste) lignes.push(ligneSuivi(t));
    for (const c of contrats) lignes.push(h("li", { class: "aj-item" }, h("a", { class: "aj-item-corps", href: `#/partenaire/${c.partenaire.id}`, title: tr("Contrats de partenaires à renouveler") }, h("span", null, c.partenaire.nom), h("small", { class: c.passe ? "alerte" : "" }, c.passe ? tr("Contrat terminé le {date}", { date: formatDate(c.fin) }) : tr("Contrat jusqu'au {date}, à renouveler", { date: formatDate(c.fin) }))), icone("chevron-droite", 16)));
    lignes.push(...av.lignes);
    const corps = [];
    const ecrireTaches = peut("taches.ecrire");
    if (memoire.formTache && ecrireTaches) corps.push(formulaireTache(null));
    if (taches.length) corps.push(listeTaches(taches, { avecDossier: true }));
    if (lignes.length) corps.push(h("ul", { class: "aj-af" }, lignes));
    if (moduleActif("commissions")) {
      const s = sectionCommissionsHier(rafraichir);
      if (s) corps.push(h("details", { class: "aj-commissions", open: memoire.groupe === "commissions-taxi", ontoggle: (e) => { memoire.groupe = e.target.open ? "commissions-taxi" : null; } }, h("summary", null, h("h2", null, tr("Commissions à demander")), icone("chevron", 18)), s));
    }
    if (lire.erreur) corps.push(h("p", { class: "aj-note", role: "status" }, tr("Les vouchers et les factures n'ont pas pu être comptés. Rechargez la page.")));
    if (!n && !lire.erreur && !memoire.formTache) corps.push(h("p", { class: "aj-note" }, tr("Rien à faire aujourd'hui.")));
    if (plusTard.length) {
      corps.push(h("button", { type: "button", class: "aj-tard-b", "aria-expanded": String(!!memoire.tard), onclick: () => { memoire.tard = !memoire.tard; dessiner(); } }, pluriel(plusTard.length, N_("tâche pour plus tard"), N_("tâches pour plus tard"))));
      if (memoire.tard) corps.push(listeTaches(plusTard, { avecDossier: true }));
    }
    // Toutes les tâches, de toute l'équipe, sur leur écran.
    corps.push(h("a", { class: "aj-lien aj-toutes", href: "#/taches" }, toutes.length > 1 ? tr("Voir les {n} tâches", { n: toutes.length }) : tr("Toutes les tâches")));
    const noeud = h("section", { class: "aj-bloc aj-afaire", "aria-labelledby": "aj-afaire-t" },
      h("div", { class: "aj-bloc-t" }, h("h2", { id: "aj-afaire-t" }, tr("À faire"), h("span", { class: "aj-n" }, n)), ecrireTaches ? h("button", { type: "button", class: "aj-lien", "aria-expanded": String(!!memoire.formTache), onclick: () => { memoire.formTache = !memoire.formTache; dessiner(); } }, tr("Nouvelle tâche")) : h("a", { class: "aj-lien", href: "#/taches" }, tr("Tâches"))),
      ...corps);
    return { noeud, n, relances: suivi.filter(enRetard).length };
  };

  // Hier : une demande d'avis par client, même avec plusieurs services. « Demander l'avis » ouvre le message prêt et, une fois parti, note la date sur ses services.
  const avis = () => {
    if (!reservationsActives) return { lignes: [], n: 0 };
    const hier = agenda(etat.db.reservations, ajd, ecartes, { netDe, prestationDe }).hier;
    const clientIdDe = (r) => (dossier(r.dossier_id) || {}).client_id || null;
    const liste_ = avisParClient(hier, clientIdDe);
    const lignes = liste_.map((g) => {
      const client = etat.db.clients.find((c) => c.id === g.clientId);
      return h("li", { class: "aj-item" }, h("span", { class: "aj-item-corps" }, h("span", null, lienDossier(client ? nomClient(client) : tr("Client inconnu"), g.premiere.dossier_id)), h("small", null, tr("Avis à demander (hier)"), " · ", g.reservations.map((x) => x.libelle).join(" · "))),
        g.demandeLe ? h("small", { class: "aj-fait" }, tr("Avis demandé le {date}", { date: formatDate(g.demandeLe) })) : h("button", { class: "secondaire aj-item-geste", type: "button", onclick: async () => {
          const m = await import("./reservations.mjs");
          m.messageClient(g.premiere, "avis", { surEnvoi: async () => { for (const x of g.reservations) await modifier("reservations", x.id, { details: { ...(x.details || {}), avis_demande_le: ajd } }); rafraichir(); } });
        } }, tr("Demander l'avis")));
    });
    return { lignes, n: liste_.filter((g) => !g.demandeLe).length };
  };

  // Les locations commencées et pas encore rendues : une ligne chacune, avec la date de retour sur la carte.
  const locations = () => {
    if (!reservationsActives) return null;
    const l = agenda(etat.db.reservations, ajd, ecartes, { netDe, prestationDe }).enCours;
    if (!l.length) return null;
    const noeud = h("section", { class: "aj-bloc aj-locations" }, h("div", { class: "aj-bloc-t" }, h("h2", null, tr("Locations en cours"), h("span", { class: "aj-n" }, l.length))));
    import("./reservations.mjs").then((m) => noeud.append(m.listeReservations(l, { apres: rafraichir })));
    return noeud;
  };

  // ---- En pied : la clôture du mois passé, l'encaissé du jour et ce qui reste à encaisser ----
  const bas = () => {
    if (!voirArgent || taxi) return null;
    const noeuds = [];
    // Les quinze premiers jours, le mois passé reste à boucler dans Argent (ses étapes y sont comptées).
    if (Number(ajd.slice(8)) <= 15) noeuds.push(h("a", { class: "aj-boucler", href: "#/comptabilite" }, h("span", null, tr("Avant de boucler {mois}, voir les étapes", { mois: moisLong(ajouterJours(`${ajd.slice(0, 8)}01`, -1)) })), icone("chevron-droite", 16)));
    if (encaisseJour && encaisseJour.n) noeuds.push(h("p", { class: "aj-encaisse-jour" }, h("span", null, tr("Encaissé aujourd'hui"), " · ", pluriel(encaisseJour.n, N_("paiement"), N_("paiements"))), h("b", null, formatSommes(encaisseJour.sommes.map((s) => ({ montant: s.montant, devise: s.devise })), reglages().devise))));
    const dus = clientsQuiDoivent(rs);
    noeuds.push(h("a", { class: "aj-a-encaisser", href: "#/encaisser" }, h("span", null, tr("À encaisser"), h("small", null, pluriel(dus.length, N_("dossier"), N_("dossiers")))), h("strong", null, dus.length ? formatSommes(dus.map((r) => ({ montant: r.reste, devise: r.devise })), reglages().devise) : "0")));
    return h("div", { class: "aj-bas" }, ...noeuds);
  };

  let dernier = "";
  function dessiner() {
    if (!vivante()) return;
    const d = sync();
    const af = blocAFaire(d);
    const dem = demandes();
    const p = prepare(d, agence ? af.relances : 0);
    const pt = prepare(d, agence ? af.relances : 0);
    if (prepTel) prepTel.replaceChildren(...(pt ? [pt] : []));
    cote.replaceChildren(h("div", { class: "aj-defil" }, ...[p, dem.noeud, af.noeud, locations()].filter(Boolean)), ...[bas()].filter(Boolean));
    const nAfaire = af.n + dem.n;
    const cle = `${nAfaire}|${d.rappels.length}`;
    if (cle !== dernier) { dernier = cle; compteurs({ afaire: nAfaire || null, soir: reservationsActives ? d.rappels.length || null : null }); }
  }
  dessiner();
  noterRappels();
  // Les rappels avant le départ bougent avec l'heure : relus chaque minute, comme la journée.
  const minuteur = setInterval(() => (vivante() ? document.visibilityState === "visible" && noterRappels() : clearInterval(minuteur)), 60000);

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
