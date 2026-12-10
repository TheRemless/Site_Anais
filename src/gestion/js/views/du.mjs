// Dû aux partenaires : par partenaire et par mois, net prévu, net payé, reste et marge. Réservé au droit « prix nets ».
// Depuis le 01.12.2026 (migration 236) : le détail par client de chaque ligne, un paiement enregistré avec sa date, son moyen et sa référence,
// et la liste des paiements faits, à pointer contre le relevé bancaire (recherche par montant, client, partenaire ou référence).
import { naviguer } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, champ, icone, toast } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { duParPartenaire, nomMoisCourt } from "../operations-calc.mjs";
import { detailDu, paiementsFaits, paiementsDansPeriode, chercherPaiements, payable } from "../paiements-partenaire-calc.mjs";
import { annulerPaiementPartenaire, clientDuService, refDuService, nomMoyenPaiement, texteTrop, texteSortiBanque, chargerSortisBanque, netAvecSortie, lienBanque } from "./paiement-partenaire.mjs";
import { vide, listeAdaptative } from "./commun.mjs";
import { listeFiltrable } from "./liste-filtrable.mjs";
import { somme } from "../liste-filtrable-calc.mjs";
import { margeNoeud } from "./partenaires.mjs";
import { venteConvertieValable } from "../devise-paiements-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par l'écran Comptabilité : { mois (null : tout), lien(adresse) }.
export function vueDu({ cx = contexteEntreprise(), integre = null } = {}) {
  const { peut, voitNets, prix, nomPartenaire, netReservation, dossiersAnnules } = cx;
  const vers = integre ? integre.lien : (adresse) => adresse;
  const id_ = (x) => (integre ? `${x}-${cx.id}` : x);
  if (!voitNets()) return h("div", { "data-titre": tr("Dû aux partenaires") }, h("div", { class: "entete" }, h("h1", null, tr("Dû aux partenaires"))), vide(tr("Accès réservé"), tr("Cet écran demande le droit de voir les prix nets des partenaires.")));
  // Le payé montré est le plus grand du net noté payé et de ce que la banque a déjà sorti (migration 217, RB-02), jamais leur somme.
  // Un dossier vendu dans une autre devise : son prix converti s'il est noté, sinon ni vente ni marge (migration 285).
  const devises = new Map(cx.resumes().map((x) => [x.dossier.id, x.devise]));
  const venteDe = (r, n) => {
    const d = devises.get(r.dossier_id);
    if (!d || d === cx.devise()) return Number(r.montant_vente) || 0;
    return venteConvertieValable(n, { vente: r.montant_vente, devise: d });
  };
  // Venu de la fiche d'un partenaire (« ?partenaire= ») : tout l'écran, chiffres compris, ne parle que de lui.
  const seulPartenaire = new URLSearchParams(location.hash.split("?")[1] || "").get("partenaire") || "";
  const duSien = (x) => !seulPartenaire || x.partenaire_id === seulPartenaire;
  const lignes = duParPartenaire(cx.db.reservations, netAvecSortie, dossiersAnnules(), venteDe).filter((g) => duSien(g) && (!integre || !integre.mois || (g.mois !== "sans-date" && g.mois <= integre.mois)));
  const rafraichir = () => naviguer(location.hash);
  chargerSortisBanque(rafraichir, cx);
  const ecrit = peut("dossiers.ecrire");
  const total = lignes.reduce((s, l) => ({ net_prevu: s.net_prevu + l.net_prevu, net_paye: s.net_paye + l.net_paye, reste: s.reste + l.reste, trop: s.trop + (l.trop || 0), payeSansNet: s.payeSansNet + (l.payeSansNet || 0), vente: s.vente + l.vente, venteAvecNet: s.venteAvecNet + l.venteAvecNet, netMarge: s.netMarge + l.netMarge, autreDevise: s.autreDevise + l.autreDevise }), { net_prevu: 0, net_paye: 0, reste: 0, trop: 0, payeSansNet: 0, vente: 0, venteAvecNet: 0, netMarge: 0, autreDevise: 0 });
  const arrondir = (x) => Math.round(x * 100) / 100;
  // Plusieurs mois d'un partenaire : du premier au dernier.
  const nomMois = (g) => (g.mois.length > 1 ? tr("{du} à {au}", { du: nomMoisCourt(g.mois[0]), au: nomMoisCourt(g.mois.at(-1)) }) : nomMoisCourt(g.mois[0]));
  // Le bouton d'un groupe dit ce qui s'y fait : « Payer » s'il reste un service payable, « Répondre » s'il ne reste qu'une question sur une sortie
  // en banque (rien ne se paie avant la réponse), sinon « Détail ».
  const boutonGroupe = (g) => {
    const services = ecrit ? detailDu(g.reservations, netAvecSortie) : [];
    const payer = services.some(payable);
    const repondre = !payer && services.some((l) => l.question);
    const qui = { partenaire: nom(g), mois: g.ensemble ? nomMois(g) : nomMoisCourt(g.mois) };
    const aria = payer ? tr("Détail et paiement, {partenaire}, {mois}", qui) : repondre ? `${tr("Répondre pour la sortie en banque")}, ${qui.partenaire}, ${qui.mois}` : tr("Détail, {partenaire}, {mois}", qui);
    return h("button", { class: `${payer || repondre ? "principal" : "secondaire"}${g.ensemble ? "" : " petit"}`, type: "button", "aria-label": aria, onclick: () => detail(g) }, payer ? tr("Payer") : repondre ? tr("Répondre") : tr("Détail"));
  };
  // Le détail d'une ligne : la fenêtre « Payer » (du-fenetre.mjs), la même que sur la fiche du partenaire. Chargée au clic : l'écran n'en porte rien.
  // Un second appui pendant le chargement de la fenêtre n'en ouvre pas une deuxième.
  let ouverture = false;
  const detail = (g) => {
    if (ouverture) return;
    ouverture = true;
    // Un partenaire sur plusieurs mois : seulement ce qui reste à régler, du plus ancien au plus récent.
    const lignes = detailDu(g.reservations, netAvecSortie).filter((l) => !g.ensemble || l.reste > 0 || l.question || l.aNoter > 0);
    import("./du-fenetre.mjs").then((m) => m.ouvrirDetailDu({ lignes, titre: g.ensemble ? tr("Payer {partenaire}", { partenaire: nom(g) }) : tr("{partenaire}, {mois}", { partenaire: nom(g), mois: nomMoisCourt(g.mois) }), cx, ecrit, vers, apres: rafraichir }), () => toast(tr("Impossible d'ouvrir la fenêtre. Vérifiez la connexion, puis réessayez."), true)).finally(() => (ouverture = false));
  };
  // Les paiements faits : ce qui est sorti du compte, le plus récent d'abord. La recherche et les dates redessinent la liste sans recharger l'écran.
  const faits = paiementsFaits(cx.db.reservations, netReservation, dossiersAnnules()).filter(duSien);
  const clientsDe = (p) => [...new Set(p.lignes.map((l) => clientDuService(l.reservation)).filter(Boolean))];
  // Un dossier une seule fois, même s'il a plusieurs services dans le paiement.
  const dossiersDe = (p) => [...new Map(p.lignes.map((l) => [l.reservation.dossier_id, l.reservation])).values()];
  const texteDe = (p) => [nomPartenaire(p.partenaire_id), ...clientsDe(p), ...p.lignes.map((l) => `${refDuService(l.reservation)} ${l.reservation.libelle}`), p.note, nomMoyenPaiement(p.moyen, cx), p.date ? formatDate(p.date) : ""].join(" ");
  const recherche = h("input", { id: id_("du-recherche"), type: "search", placeholder: tr("Montant, client, partenaire, référence"), oninput: () => majFaits() });
  const dateDu = h("input", { id: id_("du-du"), type: "date", onchange: () => majFaits() });
  const dateAu = h("input", { id: id_("du-au"), type: "date", onchange: () => majFaits() });
  const zoneFaits = h("div", { class: "du-faits", "aria-live": "polite" });
  const majFaits = () => {
    const liste = chercherPaiements(paiementsDansPeriode(faits, dateDu.value, dateAu.value), recherche.value, texteDe);
    const somme = liste.reduce((s, p) => s + p.montant, 0);
    zoneFaits.replaceChildren(
      h("p", { class: "aide" }, liste.length ? tr("{paiements}, {montant} au total.", { paiements: pluriel(liste.length, N_("paiement"), N_("paiements")), montant: prix(Math.round(somme * 100) / 100) }) : tr("Aucun paiement ne correspond.")),
      liste.length
        ? listeAdaptative({
            items: liste,
            colonnes: [
              { cle: "date", titre: tr("Date"), rendu: (p) => (p.date ? formatDate(p.date) : tr("Sans date")), tri: (p) => p.date || "", mobile: "sous" },
              { cle: "partenaire", titre: tr("Partenaire"), rendu: (p) => nomPartenaire(p.partenaire_id) || tr("Sans partenaire"), tri: (p) => (nomPartenaire(p.partenaire_id) || "").toLowerCase(), mobile: "titre" },
              { cle: "clients", titre: tr("Clients"), rendu: (p) => [dossiersDe(p).map((r, i) => [i ? ", " : "", h("a", { href: vers(`#/dossier/${r.dossier_id}`) }, clientDuService(r) || refDuService(r) || tr("Dossier"))]), p.aRevoir ? h("span", { class: "tag alerte" }, tr("service annulé ou passé sur place")) : null], rendu_mobile: (p) => clientsDe(p).join(", "), mobile: "sous" },
              { cle: "moyen", titre: tr("Moyen"), rendu: (p) => nomMoyenPaiement(p.moyen, cx), mobile: "sous" },
              { cle: "note", titre: tr("Référence"), rendu: (p) => p.note, mobile: "pied" },
              { cle: "montant", titre: tr("Montant"), num: true, tri: (p) => p.montant, rendu: (p) => h("strong", null, prix(p.montant)), mobile: "droite" },
            ],
            // Un paiement rapproché en banque ne s'annule pas ici : le lien mène à la Banque, où le rapprochement se rouvre.
            actions: (p) => (p.rapproche ? h("span", { class: "carte-actions" }, lienBanque(p.date)) : ecrit ? h("span", { class: "carte-actions" }, h("button", { class: "lien", type: "button", "aria-label": tr("Annuler le paiement de {montant} à {partenaire}", { montant: prix(p.montant), partenaire: nomPartenaire(p.partenaire_id) || tr("ce partenaire") }), onclick: () => annulerPaiementPartenaire(p.lignes, { apres: rafraichir, lot: p.lot }) }, tr("Annuler le paiement"))) : null),
            tri: { cle: "date", decroissant: true },
          }).noeud
        : null
    );
  };
  majFaits();
  const nom = (g) => nomPartenaire(g.partenaire_id) || tr("Sans partenaire");
  const lien = (g) => vers(`#/reservations?periode=toutes&partenaire=${g.partenaire_id || ""}`);
  // Les lignes partenaire et mois : recherche (partenaire, client, référence), à payer ou déjà payé, mois du service, tri sur chaque colonne ; le pied
  // additionne ce qui est affiché. Dans la Comptabilité, la liste s'ouvre sur ce qui demande un geste, « Toutes » montre le reste.
  const tableauColonnes = () => [
      { cle: "mois", titre: tr("Mois"), rendu: (g) => nomMoisCourt(g.mois), tri: (g) => g.mois, mobile: "sous" },
      { cle: "partenaire", titre: tr("Partenaire"), rendu: (g) => (g.partenaire_id ? h("a", { href: vers(`#/partenaire/${g.partenaire_id}`) }, nom(g)) : nom(g)), rendu_mobile: (g) => nom(g), tri: (g) => nom(g).toLowerCase(), mobile: "titre" },
      { cle: "nb", titre: tr("Réservations"), num: true, tri: (g) => g.nb, rendu: (g) => [String(g.nb), g.sansNet ? h("span", { class: "tag" }, tr("{sansNet} sans net", { sansNet: g.sansNet })) : null], rendu_mobile: (g) => tr("{reservations} · net {prevu}, payé {paye}", { reservations: pluriel(g.nb, N_("réservation"), N_("réservations")), prevu: prix(g.net_prevu), paye: prix(g.net_paye) }) + (g.sansNet ? tr(", {n} sans net", { n: g.sansNet }) : ""), mobile: "sous" },
      { cle: "vente", titre: tr("Vendu"), num: true, tri: (g) => g.vente, rendu: (g) => [prix(g.vente), g.autreDevise ? h("span", { class: "tag" }, tr("{n} en autre devise", { n: g.autreDevise })) : null], mobile: false },
      { cle: "net_prevu", titre: tr("Prévu"), num: true, tri: (g) => g.net_prevu, rendu: (g) => prix(g.net_prevu), mobile: false },
      { cle: "net_paye", titre: tr("Payé"), num: true, tri: (g) => g.net_paye, rendu: (g) => [prix(g.net_paye), g.sorti_banque ? h("span", { class: "du-banque" }, texteSortiBanque(g.sorti_banque, null, cx)) : null], mobile: false },
      { cle: "reste", titre: tr("Reste"), num: true, tri: (g) => g.reste, rendu: (g) => [h("strong", null, prix(g.reste)), g.trop || g.payeSansNet ? h("span", { class: "du-trop" }, texteTrop(g.trop, g.payeSansNet, cx)) : null], rendu_mobile: (g) => h("span", { class: "droite-pile" }, h("strong", null, prix(g.reste)), h("span", null, tr("reste à payer")), g.trop || g.payeSansNet ? h("span", { class: "du-trop" }, texteTrop(g.trop, g.payeSansNet, cx)) : null, g.sorti_banque ? h("span", { class: "du-banque" }, texteSortiBanque(g.sorti_banque, null, cx)) : null), mobile: "droite" },
      { cle: "marge", titre: tr("Marge"), num: true, tri: (g) => g.venteAvecNet - g.netMarge, rendu: (g) => margeNoeud(g.venteAvecNet, g.netMarge, cx), mobile: "pied" },
  ];
  const tableauActions = (g) =>
    h(
      "span",
      { class: "carte-actions" },
      // Libellé court (relecture R404-08 : « Détail et paiement » faisait déborder le tableau de 17 px à 1440) ; le nom complet, avec le
      // partenaire et le mois, est pour le lecteur d'écran (R404-09 : cinq boutons portaient le même nom).
      boutonGroupe(g),
      h("a", { class: "bouton secondaire petit", href: lien(g), "aria-label": tr("Services, {partenaire}, {mois}", { partenaire: nom(g), mois: nomMoisCourt(g.mois) }) }, tr("Services"))
    );
  // Dans la Comptabilité, seul ce qui demande un geste est ouvert : le reste est replié, il faisait quinze écrans de téléphone.
  // Une sortie en banque qui attend une réponse compte aussi, même quand rien ne reste à payer.
  const attend = new Set(lignes.filter((g) => g.reste > 0 || (ecrit && detailDu(g.reservations, netAvecSortie).some((l) => l.question || l.aNoter > 0))));
  const demande = (g) => attend.has(g) || g.trop || g.payeSansNet || g.sansNet;
  const ouvertes = lignes.filter(demande);
  const payees = lignes.filter((g) => !demande(g));
  const moisValide = (g) => (/^\d{4}-\d{2}/.test(String(g.mois)) ? String(g.mois) : "");
  const listeMois = () =>
    listeFiltrable({
      id: `du-mois|${cx.id}${seulPartenaire ? `|${seulPartenaire}` : ""}`,
      lignes,
      texte: (g) => [nom(g), nomMoisCourt(g.mois), ...g.reservations.map((r) => [clientDuService(r), refDuService(r), r.libelle].filter(Boolean).join(" "))].join(" "),
      recherche: { placeholder: tr("Partenaire, client, référence"), libelle: tr("Rechercher un partenaire") },
      puces: [{ valeur: "", libelle: tr("Toutes") }, { valeur: "a_payer", libelle: tr("À payer"), test: demande }, { valeur: "paye", libelle: tr("Déjà payé"), test: (g) => !demande(g) }],
      puceDepart: integre && ouvertes.length ? "a_payer" : "",
      date: moisValide,
      colonnes: tableauColonnes(),
      actions: tableauActions,
      tri: { cle: "mois", decroissant: true },
      vide: [tr("Aucune réservation"), ""],
      pied: (v) => [
        pluriel(v.length, N_("{n} ligne dans la liste"), N_("{n} lignes dans la liste")),
        tr("Prévu {montant}", { montant: prix(somme(v, (g) => g.net_prevu)) }),
        tr("Payé {montant}", { montant: prix(somme(v, (g) => g.net_paye)) }),
        tr("Reste {montant}", { montant: prix(somme(v, (g) => g.reste)) }),
      ],
    }).noeud;
  // Un virement règle souvent plusieurs mois : un seul paiement par partenaire, pour tout ce qu'on lui doit jusqu'à la fin du mois (RC-C06).
  const parPartenaire = !integre ? [] : [...new Map(ouvertes.filter((g) => attend.has(g)).map((g) => [g.partenaire_id || "", null])).keys()].map((id) => {
    const siens = ouvertes.filter((g) => (g.partenaire_id || "") === id && attend.has(g));
    return { ensemble: true, partenaire_id: id || null, mois: siens.map((g) => g.mois).sort(), reservations: siens.flatMap((g) => g.reservations), reste: arrondir(siens.reduce((s, g) => s + g.reste, 0)) };
  }).sort((a, b) => b.reste - a.reste);
  const ensemble = h("ul", { class: "du-ensemble" }, parPartenaire.map((g) =>
    h("li", null,
      h("div", null, h("strong", null, nom(g)), h("span", null, nomMois(g))),
      h("strong", { class: "du-ensemble-somme" }, prix(g.reste)),
      boutonGroupe(g))));
  return h(
    "div",
    { "data-titre": tr("Dû aux partenaires"), "data-large": true },
    integre ? null : h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Dû aux partenaires")), h("p", { class: "sous" }, tr("Ce qu'on doit à chaque partenaire, par mois du service, pour les services réglés chez nous. Le détail donne les clients."))), faits.length ? h("a", { class: "bouton secondaire", href: "#du-paiements", onclick: (e) => { e.preventDefault(); const c = document.getElementById("du-paiements"); c.scrollIntoView({ behavior: "smooth", block: "start" }); recherche.focus({ preventScroll: true }); } }, tr("Paiements faits")) : null),
    seulPartenaire
      ? h("p", { class: "du-seul", role: "status" }, h("strong", null, tr("Seulement {partenaire}", { partenaire: nomPartenaire(seulPartenaire) || tr("ce partenaire") })), h("a", { href: location.hash.replace(/([?&])partenaire=[^&]*&?/, "$1").replace(/[?&]$/, "") }, tr("Voir tous les partenaires")))
      : null,
    h(
      "div",
      { class: "chiffres compacts" },
      [[tr("Prévu"), prix(total.net_prevu)], [tr("Déjà payé"), prix(total.net_paye)], [tr("Reste à payer"), prix(total.reste)], [tr("Marge sur les ventes"), prix(total.venteAvecNet - total.netMarge)]].map(([l, v]) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, l), h("p", { class: "chiffre-valeur" }, v)))
    ),
    // Relecture R404-03 : le reste se compte service par service. Ce qui a été payé en trop, ou sans net prévu, ne réduit plus le reste
    // d'un autre service : il se dit ici, et sur chaque ligne concernée.
    total.trop || total.payeSansNet
      ? h("p", { class: "aide du-trop-total", role: "note" }, texteTrop(arrondir(total.trop), arrondir(total.payeSansNet), cx), ". ", tr("Ces montants ne réduisent pas le reste à payer des autres services : ouvrez le détail de la ligne pour les voir."))
      : null,
    !lignes.length
      ? vide(tr("Aucune réservation"), tr("Le dû se calcule d'après les réservations et leur net prévu. Les services payés sur place n'y figurent pas : leurs commissions sont dans « À encaisser »."))
      : [integre && parPartenaire.length ? ensemble : null, h("section", { class: "du-mois" }, h("h2", null, tr("Mois par mois")), listeMois())],
    h(
      integre ? "details" : "section",
      { class: "du-paiements", id: id_("du-paiements") },
      integre ? h("summary", null, tr("Paiements faits aux partenaires"), icone("chevron", 16)) : h("h2", null, tr("Paiements faits aux partenaires")),
      h("p", { class: "aide" }, tr("Ce qui est sorti du compte, par date de paiement. Pour retrouver une ligne du relevé bancaire, cherchez son montant.")),
      faits.length
        ? [h("div", { class: "du-filtres" }, champ(tr("Rechercher un paiement"), recherche), champ(tr("Payé du"), dateDu), champ(tr("au"), dateAu)), zoneFaits]
        : vide(tr("Aucun paiement enregistré"), tr("Un paiement noté dans un dossier ou dans le détail d'une ligne apparaît ici."))
    )
  );
}
