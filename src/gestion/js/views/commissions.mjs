// Commissions de VIP Taxi Lanta (07.12.2026) : toutes les courses payées sur place, sans limite de durée, avec l'état de leur commission.
// Jérémy : « J'ai du mal à voir les commissions passées. » À encaisser coupait « Reçues » à 90 jours, la carte « Hier » ne montre que les courses récentes.
// Ici : recherche, puces avec compte, mois, tri sur chaque colonne, totaux par mois, pied qui additionne la liste affichée. Aucune colonne « chauffeur » :
// les chauffeurs ne sont pas connus de l'outil. Chaque ligne porte ses gestes (demander, fixer, encaisser, corriger, annuler, 08.12.2026) : ce sont
// les mêmes fenêtres que la carte « Hier » de l'accueil et qu'À encaisser, chargées au toucher.
// Le calcul vit dans commissions-historique-calc.mjs ; les composants sont ceux des autres listes (barreFiltres, listeAdaptative).
import { h, toast, icone } from "../ui.mjs";
import { aRecevoirParPartenaire, recuesParPartenaire } from "../encaisser-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { formatDate, aujourdhui } from "../calc.mjs";
import { nomClient, naviguer, etat } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { vide } from "./commun.mjs";
import { listeFiltrable, nomDuMois, chargerFeuille } from "./liste-filtrable.mjs";
import { lignesCommissions, totauxCommissions, totauxParMois, ORDRE_ETAT } from "../commissions-historique-calc.mjs";

const LIBELLES = { a_demander: N_("À demander"), demandee: N_("Demandée"), recue: N_("Reçue"), prevue: N_("À venir"), aucune: N_("Sans commission") };
// La hauteur de lecture, reprise quand un geste redessine l'écran : saisir la dernière commission d'une longue liste ne renvoie pas en tête.
let hauteur = null;
const PUCES = [["", N_("Toutes")], ["a_demander", N_("À demander")], ["demandee", N_("Demandées")], ["recue", N_("Reçues")], ["prevue", N_("À venir")], ["aucune", N_("Sans commission")]];

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par la Comptabilité, { lien(adresse) } pour les liens qui sortent de l'écran.
export function vueCommissions({ cx = contexteEntreprise(), integre = null } = {}) {
  chargerFeuille("commissions", "css/commissions.css");
  const titre = tr("Commissions");
  const enveloppe = (...contenu) => h("div", { "data-titre": titre, "data-large": true, class: "commissions" }, integre ? null : h("div", { class: "entete" }, h("h1", null, titre)), ...contenu);
  // Les commissions vivent dans les données privées des courses : sans le droit des nets, ni colonne ni compte ni total, même vides.
  if (!cx.voitNets() || !cx.modeTaxi()) return enveloppe(vide(tr("Accès réservé"), cx.modeTaxi() ? tr("Cet écran demande le droit de voir les nets et les commissions.") : tr("Cet écran est réservé à une entreprise de taxi.")));
  const lien = integre ? integre.lien : (adresse) => adresse;
  const { prix, dossierDe, clientDe, nomPartenaire } = cx;
  const ajd = jourLocal() || aujourdhui();
  const base = lignesCommissions(cx.db.reservations, cx.netDe, { ecartees: cx.dossiersAnnules(), ajd }).map((l) => {
    const r = l.reservation;
    const dossier = dossierDe(r.dossier_id);
    const client = dossier ? clientDe(dossier.client_id) : null;
    const nom = client ? nomClient(client) : tr("Client inconnu");
    const ref = (dossier && dossier.ref) || "";
    const lieu = r.lieu_pickup || "";
    return { ...l, client: nom, ref, course: r.libelle || "", lieu, texte: [nom, ref, r.libelle, lieu, r.reference_partenaire, nomPartenaire(r.partenaire_id)].filter(Boolean).join(" ") };
  });
  const nom = (n) => pluriel(n, N_("{n} course"), N_("{n} courses"));
  const etatTexte = (l) => (l.etat === "demandee" && l.recu > 0 && l.reste > 0 ? tr("Versement partiel") : tr(LIBELLES[l.etat]));
  const par = (e) => base.filter((l) => l.etat === e);

  // ---- Le résumé : toutes les courses, tous les mois (les libellés le disent). « Reste à recevoir » est le même chiffre que dans À encaisser. ----
  const enAttente = base.filter((l) => l.reste > 0);
  const attendu = totauxCommissions(enAttente);
  const dejaRecuSurReste = totauxCommissions(enAttente).recu;
  const recues = totauxCommissions(par("recue"));
  const case_ = (cle, libelle, valeur, precision) => h("div", { class: "comm-case", "data-cle": cle }, h("span", { class: "comm-case-nom" }, libelle), h("strong", null, valeur), h("span", { class: "comm-case-detail" }, precision));
  const resume = h(
    "div",
    { class: "comm-resume", role: "group", "aria-label": tr("Résumé, tous les mois") },
    case_("a_demander", tr("À demander"), String(par("a_demander").length), pluriel(par("a_demander").length, N_("course passée"), N_("courses passées"))),
    case_("attendu", tr("Reste à recevoir"), prix(attendu.attendu), dejaRecuSurReste ? tr("{courses}, déjà reçu {montant}", { courses: nom(attendu.n), montant: prix(dejaRecuSurReste) }) : nom(attendu.n)),
    case_("recue", tr("Reçues, tous les mois"), prix(recues.recu), nom(recues.n)),
    case_("prevue", tr("À venir"), String(par("prevue").length), tr("commission à demander après la course"))
  );

  // ---- La liste ----
  const reste = (l) => (l.etat === "demandee" ? l.reste : null);
  const lienClient = (l) => {
    const dossier = dossierDe(l.dossier_id);
    if (!dossier) return l.client;
    return h("a", { class: "titre-lien", href: lien(`#/dossier/${dossier.id}`) }, l.client, h("span", { class: "visuellement-cache" }, ` (${tr("Ouvrir le dossier de {nom}", { nom: l.client })})`));
  };
  const colonnes = [
    { cle: "date", titre: tr("Date"), rendu: (l) => (l.date ? formatDate(l.date) : tr("Sans date")), tri: (l) => (l.date ? l.date + (l.reservation.heure_pickup || "") : null), mobile: "sous" },
    { cle: "course", titre: tr("Course"), rendu: (l) => h("span", null, l.course, l.lieu && l.lieu !== l.course ? h("small", { class: "comm-lieu" }, l.lieu) : null), tri: (l) => l.course, mobile: "sous", rendu_mobile: (l) => l.course },
    { cle: "client", titre: tr("Client"), rendu: lienClient, tri: (l) => l.client, mobile: "titre" },
    { cle: "etat", titre: tr("État"), rendu: (l) => h("span", { class: `comm-etat e-${l.etat}` }, etatTexte(l)), tri: (l) => ORDRE_ETAT[l.etat], mobile: "pied" },
    { cle: "commission", titre: tr("Commission"), num: true, rendu: (l) => (l.prevue === null ? h("span", { class: "doux" }, l.etat === "prevue" ? "—" : tr("à fixer"), l.demandeLe ? h("small", { class: "comm-lieu" }, tr("demandée le {date}", { date: formatDate(l.demandeLe) })) : null) : prix(l.prevue)), tri: (l) => l.prevue, mobile: "droite" },
    { cle: "recu", titre: tr("Reçu"), num: true, rendu: (l) => (l.recu ? prix(l.recu) : null), rendu_mobile: (l) => (l.recu && (l.etat !== "recue" || l.recu !== l.prevue) ? tr("reçu {montant}", { montant: prix(l.recu) }) : null), tri: (l) => l.recu, mobile: "sous" },
    { cle: "reste", titre: tr("Reste"), num: true, rendu: (l) => (reste(l) ? prix(reste(l)) : null), rendu_mobile: (l) => (reste(l) ? tr("reste {montant}", { montant: prix(reste(l)) }) : null), tri: (l) => l.reste, mobile: "sous" },
  ];

  // ---- Les gestes d'une ligne ----
  // Seulement dans l'entreprise du menu (la demande et la saisie y écrivent), pour qui écrit les dossiers.
  const agit = cx.peut("dossiers.ecrire") && cx.id === etat.entiteId;
  // Lue au toucher : l'enregistrement a déjà remis la page en haut quand l'écran demande à se redessiner.
  let auToucher = 0;
  const rafraichir = () => {
    hauteur = auToucher;
    naviguer(location.hash);
  };
  if (hauteur !== null) {
    const y = hauteur;
    hauteur = null;
    // Après la mise en place de l'écran, puis une seconde fois pour une mise en page tardive.
    for (const ms of [0, 150]) setTimeout(() => window.scrollTo(0, y), ms);
  }
  // Un second appui pendant le chargement d'une fenêtre n'en ouvre pas une deuxième.
  let ouverture = false;
  const ouvrir = async (faire) => {
    if (ouverture) return;
    ouverture = true;
    auToucher = window.scrollY;
    try {
      await faire();
    } catch (err) {
      console.error(err);
      toast(tr("Impossible d'ouvrir la fenêtre. Vérifiez la connexion, puis réessayez."), true);
    } finally {
      ouverture = false;
    }
  };
  const accueil = async () => (await import("./taxi-hier.mjs")).sectionCommissionsHier(rafraichir, { gestesSeuls: true });
  // La course telle qu'elle est au toucher : elle a pu changer sur un autre appareil depuis le dessin de l'écran.
  const actuelle = (l) => cx.db.reservations.find((r) => r.id === l.cle) || null;
  // Encaisser, corriger, annuler : les feuilles d'À encaisser, sur ce seul service.
  const argent = async (l, quoi) => {
    const { sectionCommissions } = await import("./encaisser-commissions.mjs");
    const g = sectionCommissions({ rafraichir, ecrit: true, cx, compte: (r) => r.id === l.cle, integre, gestesSeuls: true });
    const r = [actuelle(l)].filter(Boolean);
    const ecartes = cx.dossiersAnnules();
    const groupes = quoi === "annuler" ? recuesParPartenaire(r, cx.netReservation, { ecartees: ecartes }) : aRecevoirParPartenaire(r, cx.netReservation, { ecartees: ecartes, ajd });
    const d = groupes[0] && groupes[0].dossiers[0];
    // Réglée ou annulée entre-temps sur un autre appareil : l'écran se relit.
    if (!d) return rafraichir();
    if (quoi === "encaisser") g.ouvrirFeuille([d]);
    else if (quoi === "corriger") g.ouvrirCorrection(d);
    else await g.annuler(d);
  };
  const bouton = (l, libelle, faire, classe = "secondaire petit") => h("button", { class: classe, type: "button", "aria-label": `${libelle}, ${l.client}`, onclick: () => ouvrir(faire) }, libelle);
  const demander = (l) => async () => (actuelle(l) ? (await accueil()).demander([actuelle(l)]) : rafraichir());
  const fixer = (l) => async () => (actuelle(l) ? (await accueil()).saisir(actuelle(l)) : rafraichir());
  const gestes = (l) => {
    const fixee = l.prevue !== null && l.etat !== "aucune";
    const liste = [];
    if (l.etat === "recue") liste.push(bouton(l, tr("Annuler la réception"), () => argent(l, "annuler"), "lien"));
    // Soldée par une correction sans rien de reçu : aucun geste, comme À encaisser qui ne la liste pas.
    else if (l.etat === "aucune" && l.recueLe) return null;
    // Une somme déjà reçue, avec ou sans montant prévu : jamais la saisie simple, qui l'effacerait.
    else if (fixee || l.recu > 0) {
      liste.push(bouton(l, tr("Encaisser"), () => argent(l, "encaisser")));
      if (fixee) liste.push(bouton(l, tr("Corriger"), () => argent(l, "corriger")));
      if (l.recu > 0) liste.push(bouton(l, tr("Annuler le versement"), () => argent(l, "annuler"), "lien"));
    } else if (l.etat === "a_demander") liste.push(bouton(l, l.demandeLe ? tr("Redemander") : tr("Demander"), demander(l)), bouton(l, tr("Fixer"), fixer(l)));
    else liste.push(bouton(l, l.etat === "aucune" ? tr("Modifier") : tr("Fixer"), fixer(l)));
    return h("span", { class: "carte-actions comm-gestes" }, liste);
  };

  // ---- Les totaux par mois (d'après la liste affichée) ----
  const parMois = h("section", { class: "comm-mois", "aria-label": tr("Totaux par mois") });
  // Ouvert au bureau, replié au téléphone (la liste vient d'abord) ; le choix de la personne reste tant que l'écran est ouvert.
  let moisOuvert = window.matchMedia("(min-width: 720px)").matches;
  let liste;
  const dessinerMois = (visibles, etat) => {
    const mois = totauxParMois(visibles);
    if (!mois.length) return parMois.replaceChildren();
    parMois.replaceChildren(
      h(
        "details",
        { class: "comm-mois-details", open: moisOuvert, ontoggle: (e) => (moisOuvert = e.target.open) },
        h("summary", null, tr("Mois par mois, d'après la date de la course"), h("span", { class: "comm-mois-compte" }, tr("{n} mois", { n: mois.length }))),
        h(
          "div",
          { class: "comm-mois-liste" },
          mois.map((m) =>
            h(
              "button",
              { type: "button", class: "comm-mois-ligne", "aria-pressed": String(etat.mois === m.mois), disabled: !m.mois, onclick: () => liste.mois(etat.mois === m.mois ? "" : m.mois) },
              h("span", { class: "comm-mois-nom" }, m.mois ? nomDuMois(m.mois) : tr("Sans date")),
              h("span", { class: "comm-mois-n" }, nom(m.n)),
              h("span", { class: "comm-mois-recu" }, tr("reçu {montant}", { montant: prix(m.recu) })),
              h("span", { class: "comm-mois-attendu" }, m.attendu ? tr("attendu {montant}", { montant: prix(m.attendu) }) : "")
            )
          )
        )
      )
    );
  };

  liste = listeFiltrable({
    id: `commissions-taxi|${cx.id}`,
    lignes: base,
    texte: (l) => l.texte,
    recherche: { placeholder: tr("Client, référence, course, lieu"), libelle: tr("Rechercher une course") },
    puces: PUCES.map(([valeur, libelle]) => ({ valeur, libelle: tr(libelle), test: valeur ? (l) => l.etat === valeur : undefined })),
    date: (l) => l.date,
    libelleMois: tr("Mois de la course"),
    colonnes,
    actions: agit ? gestes : null,
    tri: { cle: "date", decroissant: true },
    vide: [tr("Aucune course pour l'instant"), tr("Les courses payées sur place par le client apparaissent ici, avec leur commission.")],
    pied: (v) => {
      const t = totauxCommissions(v);
      return [pluriel(t.n, N_("{n} course dans la liste"), N_("{n} courses dans la liste")), tr("Reçu {montant}", { montant: prix(t.recu) }), tr("Reste à recevoir {montant}", { montant: prix(t.attendu) })];
    },
    avant: parMois,
    apres: dessinerMois,
  });

  // Un seul message par partenaire pour tout ce qui n'a pas encore été demandé, comme sur l'accueil.
  const aDemander = new Map();
  if (agit) for (const l of par("a_demander")) if (!l.demandeLe) aDemander.set(l.reservation.partenaire_id || "", [...(aDemander.get(l.reservation.partenaire_id || "") || []), l.reservation]);
  const groupees = [...aDemander].filter(([, courses]) => courses.length > 1).map(([id, courses]) => {
    const p = cx.partenaireDe(id);
    const qui = (p && ((p.contact || {}).personne || "").trim()) || (p && p.nom) || tr("le partenaire");
    return h("button", { class: "principal petit", type: "button", onclick: () => ouvrir(async () => (await accueil()).demander(courses)) }, icone("whatsapp", 16), tr("Demander les {n} commissions à {nom}", { n: courses.length, nom: qui }));
  });
  const aide = h(
    "p",
    { class: "aide comm-aide" },
    agit ? tr("« Fixer » note la commission annoncée, « Encaisser » sa réception. Pour en encaisser plusieurs d'un coup, passez par À encaisser.") : null,
    " ",
    h("a", { href: lien("#/comptabilite/encaisser") }, tr("Ouvrir À encaisser"))
  );
  return enveloppe(resume, groupees.length ? h("div", { class: "comm-groupees" }, groupees) : null, liste.noeud, aide);
}
