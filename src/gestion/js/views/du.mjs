// Dû aux partenaires : par partenaire et par mois, net prévu, net payé, reste et marge. Réservé au droit « prix nets ».
// Depuis le 01.12.2026 (migration 236) : le détail par client de chaque ligne, un paiement enregistré avec sa date, son moyen et sa référence,
// et la liste des paiements faits, à pointer contre le relevé bancaire (recherche par montant, client, partenaire ou référence).
import { naviguer } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, champ, modal, toast, icone } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { duParPartenaire, nomMoisCourt } from "../operations-calc.mjs";
import { detailDu, paiementsFaits, paiementsDansPeriode, chercherPaiements, totalAPayer, payable } from "../paiements-partenaire-calc.mjs";
import { payerApresRelecture, annulerPaiementPartenaire, clientDuService, refDuService, nomMoyenPaiement, detailPaiements, montantLigne, etiquetteAPayer, texteTrop, texteSortiBanque, chargerSortisBanque, netAvecSortie, lienBanque, boutonPayer } from "./paiement-partenaire.mjs";
import { vide, listeAdaptative } from "./commun.mjs";
import { margeNoeud } from "./partenaires.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// Ce que la base accepte dans un seul paiement (nets_payer, migration 236).
const LOT_MAX = 200;

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par l'écran Comptabilité : { mois (null : tout), lien(adresse) }.
export function vueDu({ cx = contexteEntreprise(), integre = null } = {}) {
  const { peut, voitNets, prix, nomPartenaire, netReservation, dossiersAnnules } = cx;
  const vers = integre ? integre.lien : (adresse) => adresse;
  const id_ = (x) => (integre ? `${x}-${cx.id}` : x);
  if (!voitNets()) return h("div", { "data-titre": tr("Dû aux partenaires") }, h("div", { class: "entete" }, h("h1", null, tr("Dû aux partenaires"))), vide(tr("Accès réservé"), tr("Cet écran demande le droit de voir les prix nets des partenaires.")));
  // Le payé montré est le plus grand du net noté payé et de ce que la banque a déjà sorti (migration 217, RB-02), jamais leur somme.
  const lignes = duParPartenaire(cx.db.reservations, netAvecSortie, dossiersAnnules()).filter((g) => !integre || !integre.mois || (g.mois !== "sans-date" && g.mois <= integre.mois));
  const rafraichir = () => naviguer(location.hash);
  chargerSortisBanque(rafraichir, cx);
  const ecrit = peut("dossiers.ecrire");
  const total = lignes.reduce((s, l) => ({ net_prevu: s.net_prevu + l.net_prevu, net_paye: s.net_paye + l.net_paye, reste: s.reste + l.reste, trop: s.trop + (l.trop || 0), payeSansNet: s.payeSansNet + (l.payeSansNet || 0), vente: s.vente + l.vente, venteAvecNet: s.venteAvecNet + l.venteAvecNet }), { net_prevu: 0, net_paye: 0, reste: 0, trop: 0, payeSansNet: 0, vente: 0, venteAvecNet: 0 });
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
  // Le détail d'une ligne : chaque service avec son client, ce qui est payé et ce qui reste. Les services à payer sont cochés ;
  // « Payer la sélection » ouvre la fenêtre du paiement (date, moyen, référence) pour ceux qui restent cochés.
  const detail = (g) => {
    // Un partenaire sur plusieurs mois : seulement ce qui reste à régler, du plus ancien au plus récent.
    const lignes = detailDu(g.reservations, netAvecSortie).filter((l) => !g.ensemble || l.reste > 0 || l.question || l.aNoter > 0);
    // Un service dont une sortie en banque attend d'être notée n'entre pas dans la sélection (R404-19) : il a son propre bouton.
    const coches = new Set(lignes.filter(payable).slice(0, LOT_MAX).map((l) => l.reservation.id));
    const choisies = () => lignes.filter((l) => coches.has(l.reservation.id));
    const bouton = h("button", { class: "principal", type: "button", onclick: () => { const a = choisies(); if (!a.length) return toast(tr("Cochez au moins un service à payer.")); if (a.length > LOT_MAX) return toast(tr("{n} services au plus dans un paiement.", { n: LOT_MAX }), true); fermer(); payerApresRelecture(a, { apres: rafraichir }); } });
    const majBouton = () => {
      const a = choisies();
      bouton.textContent = a.length ? tr("Payer la sélection ({montant})", { montant: prix(totalAPayer(a)) }) : tr("Payer la sélection");
      bouton.disabled = !a.length;
    };
    majBouton();
    const fermer = modal(
      g.ensemble ? tr("Payer {partenaire}", { partenaire: nom(g) }) : tr("{partenaire}, {mois}", { partenaire: nom(g), mois: nomMoisCourt(g.mois) }),
      h(
        "div",
        { class: "modal-corps" },
        h(
          "ul",
          { class: "pp-lignes pp-detail" },
          lignes.map((l) => {
            const r = l.reservation;
            const id = `du-coche-${r.id}`;
            const client = clientDuService(r) || tr("Client inconnu");
            const cochable = ecrit && payable(l);
            const contenu = [
              cochable ? h("input", { type: "checkbox", id, checked: true, onchange: (e) => { e.target.checked ? coches.add(r.id) : coches.delete(r.id); majBouton(); } }) : h("span", { class: "pp-sans-coche" }),
              h(
                "div",
                { class: "pp-quoi" },
                h("strong", null, h("a", { href: vers(`#/dossier/${r.dossier_id}`), onclick: () => fermer() }, client), etiquetteAPayer(l)),
                h("span", null, [refDuService(r), r.date_service ? formatDate(r.date_service) : tr("Sans date"), r.libelle].filter(Boolean).join(" · ")),
                detailPaiements(l)
              ),
              montantLigne(l),
              ecrit && (l.aNoter > 0 || l.question) ? h("div", { class: "pp-gestes" }, boutonPayer(l, { apres: () => { fermer(); rafraichir(); }, nom: client })) : null,
            ];
            // Relecture R404-09 : la ligne entière coche la case (cible de 44 px au moins), l'étiquette de la case est le texte de la ligne.
            return h("li", { class: `pp-ligne ${l.etat}` }, cochable ? h("label", { class: "pp-choix", for: id }, contenu) : contenu);
          })
        ),
        h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Fermer")), ecrit && lignes.some(payable) ? bouton : null)
      ),
      { large: true, protege: false }
    );
  };
  // Les paiements faits : ce qui est sorti du compte, le plus récent d'abord. La recherche et les dates redessinent la liste sans recharger l'écran.
  const faits = paiementsFaits(cx.db.reservations, netReservation, dossiersAnnules());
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
  const tableau = (items) =>
    listeAdaptative({
    items,
    colonnes: [
      { cle: "mois", titre: tr("Mois"), rendu: (g) => nomMoisCourt(g.mois), tri: (g) => g.mois, mobile: "sous" },
      { cle: "partenaire", titre: tr("Partenaire"), rendu: (g) => (g.partenaire_id ? h("a", { href: vers(`#/partenaire/${g.partenaire_id}`) }, nom(g)) : nom(g)), rendu_mobile: (g) => nom(g), tri: (g) => nom(g).toLowerCase(), mobile: "titre" },
      { cle: "nb", titre: tr("Réservations"), num: true, tri: (g) => g.nb, rendu: (g) => [String(g.nb), g.sansNet ? h("span", { class: "tag" }, tr("{sansNet} sans net", { sansNet: g.sansNet })) : null], rendu_mobile: (g) => tr("{reservations} · net {prevu}, payé {paye}", { reservations: pluriel(g.nb, N_("réservation"), N_("réservations")), prevu: prix(g.net_prevu), paye: prix(g.net_paye) }) + (g.sansNet ? tr(", {n} sans net", { n: g.sansNet }) : ""), mobile: "sous" },
      { cle: "vente", titre: tr("Vendu"), num: true, rendu: (g) => prix(g.vente), mobile: false },
      { cle: "net_prevu", titre: tr("Prévu"), num: true, rendu: (g) => prix(g.net_prevu), mobile: false },
      { cle: "net_paye", titre: tr("Payé"), num: true, rendu: (g) => [prix(g.net_paye), g.sorti_banque ? h("span", { class: "du-banque" }, texteSortiBanque(g.sorti_banque, null, cx)) : null], mobile: false },
      { cle: "reste", titre: tr("Reste"), num: true, tri: (g) => g.reste, rendu: (g) => [h("strong", null, prix(g.reste)), g.trop || g.payeSansNet ? h("span", { class: "du-trop" }, texteTrop(g.trop, g.payeSansNet, cx)) : null], rendu_mobile: (g) => h("span", { class: "droite-pile" }, h("strong", null, prix(g.reste)), h("span", null, tr("reste à payer")), g.trop || g.payeSansNet ? h("span", { class: "du-trop" }, texteTrop(g.trop, g.payeSansNet, cx)) : null, g.sorti_banque ? h("span", { class: "du-banque" }, texteSortiBanque(g.sorti_banque, null, cx)) : null), mobile: "droite" },
      { cle: "marge", titre: tr("Marge"), num: true, rendu: (g) => margeNoeud(g.venteAvecNet, g.net_prevu, cx), mobile: "pied" },
    ],
    actions: (g) =>
      h(
        "span",
        { class: "carte-actions" },
        // Libellé court (relecture R404-08 : « Détail et paiement » faisait déborder le tableau de 17 px à 1440) ; le nom complet, avec le
        // partenaire et le mois, est pour le lecteur d'écran (R404-09 : cinq boutons portaient le même nom).
        boutonGroupe(g),
        h("a", { class: "bouton secondaire petit", href: lien(g), "aria-label": tr("Services, {partenaire}, {mois}", { partenaire: nom(g), mois: nomMoisCourt(g.mois) }) }, tr("Services"))
      ),
    tri: { cle: "mois", decroissant: true },
  }).noeud;
  // Dans la Comptabilité, seul ce qui demande un geste est ouvert : le reste est replié, il faisait quinze écrans de téléphone.
  // Une sortie en banque qui attend une réponse compte aussi, même quand rien ne reste à payer.
  const attend = new Set(lignes.filter((g) => g.reste > 0 || (ecrit && detailDu(g.reservations, netAvecSortie).some((l) => l.question || l.aNoter > 0))));
  const demande = (g) => attend.has(g) || g.trop || g.payeSansNet || g.sansNet;
  const ouvertes = lignes.filter(demande);
  const payees = lignes.filter((g) => !demande(g));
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
    h(
      "div",
      { class: "chiffres compacts" },
      [[tr("Prévu"), prix(total.net_prevu)], [tr("Déjà payé"), prix(total.net_paye)], [tr("Reste à payer"), prix(total.reste)], [tr("Marge sur les ventes"), prix(total.venteAvecNet - total.net_prevu)]].map(([l, v]) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, l), h("p", { class: "chiffre-valeur" }, v)))
    ),
    // Relecture R404-03 : le reste se compte service par service. Ce qui a été payé en trop, ou sans net prévu, ne réduit plus le reste
    // d'un autre service : il se dit ici, et sur chaque ligne concernée.
    total.trop || total.payeSansNet
      ? h("p", { class: "aide du-trop-total", role: "note" }, texteTrop(arrondir(total.trop), arrondir(total.payeSansNet), cx), ". ", tr("Ces montants ne réduisent pas le reste à payer des autres services : ouvrez le détail de la ligne pour les voir."))
      : null,
    !lignes.length
      ? vide(tr("Aucune réservation"), tr("Le dû se calcule d'après les réservations et leur net prévu. Les services payés sur place n'y figurent pas : leurs commissions sont dans « À encaisser »."))
      : integre ? [parPartenaire.length ? ensemble : null, ouvertes.length ? h("details", { class: "du-payees", open: !parPartenaire.length }, h("summary", null, tr("Mois par mois"), icone("chevron", 16)), tableau(ouvertes)) : h("p", { class: "aide" }, tr("Tout est payé.")), payees.length ? h("details", { class: "du-payees" }, h("summary", null, pluriel(payees.length, N_("Déjà payé, {n} ligne"), N_("Déjà payé, {n} lignes")), icone("chevron", 16)), tableau(payees)) : null] : tableau(lignes),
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
