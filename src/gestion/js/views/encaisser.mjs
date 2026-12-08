// À encaisser : ce que les clients doivent encore à l'agence, et les commissions que les prestataires reversent après les services payés sur place.
// Chaque entreprise ne voit que ce qui la concerne : Zwald les clients seulement, Secret les deux, Taxi les commissions seulement (le client paie toujours le chauffeur).
// Les commissions se rapprochent dossier par dossier : Anaïs coche ce que le partenaire a payé et encaisse la sélection (encaisser-commissions.mjs).
import { naviguer, nomClient } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { clientsQuiDoivent, departDe, aRendreAuClient } from "../comptabilite-calc.mjs";
import { h } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { vide } from "./commun.mjs";
import { listeFiltrable } from "./liste-filtrable.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { sectionCommissions } from "./encaisser-commissions.mjs";
import { bandeauRecalcul } from "./recalcul-commission.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par l'écran Comptabilité, qui porte le titre et le mois :
// { compte(date), lien(adresse), seul(section) }. `compte` dit si une date entre dans le mois à clôturer.
export function vueEncaisser({ cx = contexteEntreprise(), integre = null } = {}) {
  const { peut, resumes, reglages, modeExcursions, modeTaxi, voitNets, prix, formatMontant, formatSommes } = cx;
  const dans = (integre && integre.compte) || (() => true);
  const lien = integre ? integre.lien : (adresse) => adresse;
  const voitClients = peut("finances.voir") && !modeTaxi();
  const voitCommissions = voitNets() && modeExcursions();
  if (!voitClients && !voitCommissions) return h("div", { "data-titre": tr("À encaisser") }, h("div", { class: "entete" }, h("h1", null, tr("À encaisser"))), vide(tr("Accès réservé"), tr("Cet écran demande le droit de voir les montants.")));
  const rafraichir = () => naviguer(location.hash);
  const ecrit = peut("dossiers.ecrire");

  // ---- Les clients ----
  const dus = voitClients ? clientsQuiDoivent(resumes()).filter((r) => dans(departDe(r))).sort((a, b) => (departDe(a) || "9999").localeCompare(departDe(b) || "9999") || b.reste - a.reste) : [];
  const devise = reglages().devise;
  // Remboursements à traiter (migration 131) : ce que la base a compté au-delà de ce qui reste dû après une annulation
  // (dossiers_resume.a_rembourser), pour tous les dossiers, ouverts ou non. Chacun dans la devise de son dossier.
  const aRembourser = voitClients ? resumes().filter((r) => aRendreAuClient(r) > 0).map((r) => ({ dossier: r.dossier, client: r.client, montant: aRendreAuClient(r), devise: r.devise || devise, annule: Number(r.dossier.a_rembourser) > 0 })) : [];

  // ---- Les commissions : par partenaire puis par dossier, voir encaisser-commissions.mjs ----
  const commissions = voitCommissions ? sectionCommissions({ rafraichir, ecrit, cx, compte: (r) => dans(r.date_service), integre }) : null;
  // Deux lignes pour le montant d'une carte : la valeur, puis ce qu'elle représente.
  const pile = (valeur, legende) => h("span", { class: "droite-pile" }, h("strong", null, valeur), h("span", null, legende));

  // Les clients qui doivent : recherche, partis ou pas encore, tri sur chaque colonne ; le pied additionne ce qui est affiché, devise par devise.
  const ajd = jourLocal();
  const parti = (r) => !!departDe(r) && departDe(r) < ajd;
  // Plusieurs devises : un tri par montant ne compare jamais CHF et THB ; il groupe par devise, puis classe dans chacune.
  const devisesDus = [...new Set(dus.map((r) => r.devise))].sort();
  const parMontant = (cle) => (r) => (devisesDus.length > 1 ? devisesDus.indexOf(r.devise) * 1e12 + r[cle] : r[cle]);
  const listeClients = () =>
    listeFiltrable({
      id: `encaisser-clients|${cx.id}`,
      lignes: dus,
      texte: (r) => `${nomClient(r.client)} ${r.dossier.ref}`,
      recherche: { placeholder: tr("Client, référence"), libelle: tr("Rechercher un dossier") },
      puces: [{ valeur: "", libelle: tr("Toutes") }, { valeur: "avant", libelle: tr("À payer avant le départ"), test: (r) => !parti(r) }, { valeur: "partis", libelle: tr("Partis"), test: parti }],
      colonnes: [
        { cle: "client", titre: tr("Client"), rendu: (r) => nomClient(r.client), tri: (r) => nomClient(r.client), mobile: "titre" },
        { cle: "ref", titre: tr("Référence"), rendu: (r) => r.dossier.ref, tri: (r) => r.dossier.ref, mobile: "sous" },
        { cle: "depart", titre: tr("Départ"), rendu: (r) => (departDe(r) ? formatDate(departDe(r)) : "—"), rendu_mobile: (r) => (departDe(r) ? tr("départ le {date}", { date: formatDate(departDe(r)) }) : null), tri: (r) => departDe(r) || "9999", mobile: "sous" },
        { cle: "total", titre: tr("Total"), num: true, rendu: (r) => formatMontant(r.total, r.devise), tri: parMontant("total"), mobile: false },
        { cle: "recu", titre: tr("Reçu"), num: true, rendu: (r) => formatMontant(r.recu, r.devise), tri: parMontant("recu"), mobile: false },
        { cle: "reste", titre: tr("Reste"), num: true, tri: parMontant("reste"), rendu: (r) => h("strong", null, formatMontant(r.reste, r.devise)), rendu_mobile: (r) => pile(formatMontant(r.reste, r.devise), tr("à régler")), mobile: "droite" },
      ],
      // Depuis la Comptabilité on vient noter un paiement : le dossier s'ouvre dessus, et l'écran revient une fois enregistré.
      lien: (r) => lien(`#/dossier/${r.dossier.id}${integre && peut("paiements.ecrire") ? "?paiement=1" : ""}`),
      tri: { cle: "depart" },
      vide: [tr("Les clients ont tout payé"), ""],
      pied: (v) => [
        pluriel(v.length, N_("{n} dossier dans la liste"), N_("{n} dossiers dans la liste")),
        tr("Total {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.total, devise: r.devise })), devise) }),
        tr("Reçu {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.recu, devise: r.devise })), devise) }),
        tr("Reste {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.reste, devise: r.devise })), devise) }),
      ],
    }).noeud;

  const chiffre = (libelle, valeur, detail) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, libelle), h("p", { class: "chiffre-valeur" }, valeur), h("p", { class: "chiffre-detail" }, detail || " "));
  const sansFacture = modeExcursions() ? [] : dus.filter((r) => !r.dossier.a_facture);
  const rienADire = !dus.length && !aRembourser.length && (!commissions || commissions.rien);

  const racine = h(
    "div",
    { "data-titre": tr("À encaisser"), "data-large": true },
    integre ? null : h("div", { class: "entete" }, h("div", null, h("h1", null, tr("À encaisser")), h("p", { class: "sous" }, modeTaxi() ? tr("Les commissions que le chauffeur reverse après les courses : le client le paie toujours directement.") : modeExcursions() ? tr("Ce que les clients doivent encore à l'agence, et les commissions que les prestataires reversent après les services payés sur place.") : tr("Ce que les clients doivent encore à l'agence.")))),
    h(
      "div",
      { class: "chiffres compacts" },
      // Statistiques et la vue d'ensemble ne comptent que les factures : l'écart avec ce total se lit ici (audit argent du 07.12.2026).
      voitClients ? chiffre(tr("Clients"), formatSommes(dus.map((r) => ({ montant: r.reste, devise: r.devise })), devise), [pluriel(dus.length, N_("dossier à régler"), N_("dossiers à régler")), sansFacture.length ? tr("dont {montant} pas encore facturés", { montant: formatSommes(sansFacture.map((r) => ({ montant: r.reste, devise: r.devise })), devise) }) : null].filter(Boolean).join(", ")) : null,
      commissions ? chiffre(tr("Commissions"), prix(commissions.total), commissions.nbVenir ? tr("{faits} à encaisser, {venir} à venir", { faits: commissions.nbFaits, venir: commissions.nbVenir }) : pluriel(commissions.nbPartenaires, N_("partenaire doit une commission"), N_("partenaires doivent une commission"))) : null
    ),
    // Toujours là, même sans commission en attente : une règle de partenaire posée ou changée après coup se rattrape d'ici (pas en Taxi, où la commission se saisit à la main).
    voitCommissions && ecrit && !modeTaxi() ? bandeauRecalcul(rafraichir, cx) : null,
    rienADire ? vide(tr("Rien à encaisser"), modeTaxi() ? tr("Aucune commission n'est en attente.") : modeExcursions() ? tr("Les clients ont tout payé et aucune commission n'est en attente.") : tr("Les clients ont tout payé.")) : null,
    dus.length ? h("section", null, h("h2", null, tr("Les clients doivent")), listeClients()) : null,
    aRembourser.length
      ? h("section", { class: "a-rembourser" }, h("h2", null, tr("Remboursements à traiter")), h("p", { class: "aide" }, tr("Reçu en trop, ou avant une annulation : à rembourser au client, puis à noter comme remboursement.")),
          h("ul", { class: "a-rendre" }, aRembourser.map((x) => h("li", null,
            h("div", null, h("a", { href: lien(`#/dossier/${x.dossier.id}`) }, `${x.dossier.ref} · ${nomClient(x.client)}`), h("span", { class: "aide" }, x.annule ? tr("annulation") : tr("payé en trop"))),
            h("strong", null, formatMontant(x.montant, x.devise)),
            peut("paiements.ecrire") ? h("a", { class: "bouton secondaire petit", href: lien(`#/dossier/${x.dossier.id}?paiement=rembourser`), "aria-label": tr("Noter le remboursement de {client}", { client: nomClient(x.client) }) }, tr("Noter le remboursement")) : null))))
      : null,
    commissions ? commissions.noeud : null
  );
  racine.decocher = () => commissions && commissions.noeud.decocher();
  return racine;
}
