// À encaisser : ce que les clients doivent encore à l'agence, et les commissions que les prestataires reversent après les services payés sur place.
// Chaque entreprise ne voit que ce qui la concerne : Zwald les clients seulement, Secret les deux, Taxi les commissions seulement (le client paie toujours le chauffeur).
// Les commissions se rapprochent dossier par dossier : Anaïs coche ce que le partenaire a payé et encaisse la sélection (encaisser-commissions.mjs).
import { naviguer, nomClient } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { clientsQuiDoivent, departDe, aRendreAuClient } from "../comptabilite-calc.mjs";
import { h, toast } from "../ui.mjs";
import { formatDate, aujourdhui, joursEntre } from "../calc.mjs";
import { echeanceClient, soldeEnRetard, estAgence } from "../messages-calc.mjs";
import { vide } from "./commun.mjs";
import { listeFiltrable } from "./liste-filtrable.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { sectionCommissions } from "./encaisser-commissions.mjs";
import { bandeauRecalcul } from "./recalcul-commission.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// Téléphone : l'écran faisait quatorze hauteurs, trois sous-onglets le découpent (08.12.2026). Le choix reste tant que l'outil est ouvert.
const vueChoisie = new Map();
let adresseLue = "";
// Parti ailleurs que sur une fiche : le même lien (« commissions » d'Aujourd'hui, par exemple) rouvrira de nouveau son sous-onglet.
if (typeof addEventListener === "function") addEventListener("hashchange", () => !/encaisser|#\/dossier\//.test(location.hash) && (adresseLue = ""));
// « Voir ces services » du bandeau de recalcul, par entreprise : la liste reste ouverte au retour d'une fiche.
const sansOuverts = new Set();

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par l'écran Comptabilité, qui porte le titre et le mois :
// { compte(date), lien(adresse), seul(section), vue, duMenu }. `compte` dit si une date entre dans le mois à clôturer ; `vue` : le sous-onglet demandé ;
// `duMenu` : le bloc montre l'entreprise du menu (la relance du solde lit celle-là).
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
  // L'échéance et le retard (audit argent, n° 11).
  const agence = estAgence(reglages());
  const echeances = new Map(dus.map((r) => [r, echeanceClient(r, reglages(), { depart: departDe(r) })]));
  const retard = (r) => {
    const e = echeances.get(r);
    return e && e.date < ajd ? joursEntre(e.date, ajd) : 0;
  };
  const NATURES = { acompte: N_("acompte"), solde: N_("solde"), service: N_("jour du service") };
  const texteRetard = (r) => (retard(r) ? pluriel(retard(r), N_("{n} jour de retard"), N_("{n} jours de retard")) : "");
  // « Relancer » : le message du solde de la fiche, l'Agence seulement, quand le client a versé quelque chose et que l'échéance est passée. La
  // fenêtre lit l'entreprise du menu.
  const relancable = (r) => agence && (!integre || !!integre.duMenu) && soldeEnRetard({ resume: r, reglages: reglages(), aujourdhui: aujourdhui() }).enRetard;
  // Un second appui pendant la lecture du dossier n'ouvre pas une deuxième fenêtre.
  let relanceEnCours = false;
  const relancer = async (r) => {
    if (relanceEnCours) return;
    relanceEnCours = true;
    try {
      await (await import("./messages-dossier.mjs")).ouvrirRelanceSolde({ dossierId: r.dossier.id });
    } catch {
      toast(tr("Impossible d'ouvrir la fenêtre. Vérifiez la connexion, puis réessayez."), true);
    } finally {
      relanceEnCours = false;
    }
  };
  const listeClients = () => {
    const noeud = listeFiltrable({
      id: `encaisser-clients|${cx.id}`,
      lignes: dus,
      texte: (r) => `${nomClient(r.client)} ${r.dossier.ref}`,
      recherche: { placeholder: tr("Client, référence"), libelle: tr("Rechercher un dossier") },
      puces: [{ valeur: "", libelle: tr("Toutes") }, ...(agence ? [{ valeur: "retard", libelle: tr("En retard"), test: (r) => retard(r) > 0 }] : []), { valeur: "avant", libelle: tr("À payer avant le départ"), test: (r) => !parti(r) }, { valeur: "partis", libelle: tr("Partis"), test: parti }],
      colonnes: [
        { cle: "client", titre: tr("Client"), rendu: (r) => nomClient(r.client), tri: (r) => nomClient(r.client), mobile: "titre" },
        { cle: "ref", titre: tr("Référence"), rendu: (r) => r.dossier.ref, tri: (r) => r.dossier.ref, mobile: "sous" },
        // Excursions : l'échéance est le jour du premier service, la colonne « Départ » redirait la même date.
        ...(agence ? [{ cle: "depart", titre: tr("Départ"), rendu: (r) => (departDe(r) ? formatDate(departDe(r)) : "—"), rendu_mobile: (r) => (departDe(r) ? tr("départ le {date}", { date: formatDate(departDe(r)) }) : null), tri: (r) => departDe(r) || "9999", mobile: "sous" }] : []),
        {
          cle: "echeance",
          titre: tr("Échéance"),
          tri: (r) => (echeances.get(r) || {}).date || "9999",
          rendu: (r) => {
            const e = echeances.get(r);
            return e ? h("span", null, formatDate(e.date), h("small", { class: retard(r) ? "enc-retard" : "liste-sous" }, texteRetard(r) || tr(NATURES[e.nature]))) : "—";
          },
          rendu_mobile: (r) => {
            const e = echeances.get(r);
            return e ? h("span", { class: retard(r) ? "enc-retard" : "enc-echeance" }, [tr("échéance le {date}", { date: formatDate(e.date) }), texteRetard(r)].filter(Boolean).join(", ")) : null;
          },
          mobile: "pied",
        },
        { cle: "total", titre: tr("Total"), num: true, rendu: (r) => formatMontant(r.total, r.devise), tri: parMontant("total"), mobile: false },
        { cle: "recu", titre: tr("Reçu"), num: true, rendu: (r) => formatMontant(r.recu, r.devise), tri: parMontant("recu"), mobile: false },
        { cle: "reste", titre: tr("Reste"), num: true, tri: parMontant("reste"), rendu: (r) => h("strong", null, formatMontant(r.reste, r.devise)), rendu_mobile: (r) => pile(formatMontant(r.reste, r.devise), tr("à régler")), mobile: "droite" },
      ],
      // Depuis la Comptabilité on vient noter un paiement : le dossier s'ouvre dessus, et l'écran revient une fois enregistré.
      lien: (r) => lien(`#/dossier/${r.dossier.id}${integre && peut("paiements.ecrire") ? "?paiement=1" : ""}`),
      actions: dus.some(relancable) ? (r) => (relancable(r) ? h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Relancer le solde de {client}", { client: nomClient(r.client) }), onclick: () => relancer(r) }, tr("Relancer le solde")) : null) : null,
      tri: { cle: "echeance" },
      vide: [tr("Les clients ont tout payé"), ""],
      pied: (v) => [
        pluriel(v.length, N_("{n} dossier dans la liste"), N_("{n} dossiers dans la liste")),
        tr("Total {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.total, devise: r.devise })), devise) }),
        tr("Reçu {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.recu, devise: r.devise })), devise) }),
        tr("Reste {montant}", { montant: formatSommes(v.map((r) => ({ montant: r.reste, devise: r.devise })), devise) }),
        ...(v.some(retard) ? [tr("dont en retard {montant}", { montant: formatSommes(v.filter(retard).map((r) => ({ montant: r.reste, devise: r.devise })), devise) })] : []),
      ],
    }).noeud;
    // Toute la ligne du tableau ouvre le dossier, pas seulement le nom. Un lien, un bouton ou un texte sélectionné gardent leur geste.
    noeud.classList.add("enc-clients");
    noeud.addEventListener("click", (e) => {
      const ligne = e.target.closest("tbody tr");
      if (!ligne || e.target.closest("a, button, input, label, select") || String(window.getSelection() || "")) return;
      const a = ligne.querySelector("td a[href]");
      if (a) a.click();
    });
    return noeud;
  };

  const chiffre = (libelle, valeur, detail) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, libelle), h("p", { class: "chiffre-valeur" }, valeur), h("p", { class: "chiffre-detail" }, detail || " "));
  const sansFacture = modeExcursions() ? [] : dus.filter((r) => !r.dossier.a_facture);
  const rienADire = !dus.length && !aRembourser.length && (!commissions || commissions.rien);

  // ---- Les services sans commission prévue ni règle (audit argent, n° 25) : le bandeau ouvre leur liste, chacun sur son champ « commission ».
  const zoneRecevoir = commissions && commissions.noeud.querySelector(".commissions-recevoir");
  const zoneSans = h("div", { class: "enc-sans" });
  const montrerSans = (services) => {
    const ouvert = sansOuverts.has(cx.id) && services.length > 0;
    if (zoneRecevoir) zoneRecevoir.hidden = ouvert;
    zoneSans.hidden = !ouvert;
    if (!ouvert) return zoneSans.replaceChildren();
    const ordre = [...services].sort((a, b) => String(a.date_service || "9999").localeCompare(String(b.date_service || "9999")));
    zoneSans.replaceChildren(
      h("h2", null, pluriel(ordre.length, N_("{n} service sans commission prévue"), N_("{n} services sans commission prévue"))),
      h("button", { class: "lien", type: "button", onclick: () => (sansOuverts.delete(cx.id), montrerSans(services)) }, tr("Revenir à toutes les commissions")),
      h("ul", { class: "a-rendre" }, ordre.map((r) => {
        const dossier = cx.dossierDe(r.dossier_id);
        const qui = (dossier && nomClient(cx.clientDe(dossier.client_id))) || (dossier && dossier.ref) || tr("Dossier");
        return h("li", null,
          h("div", null, h("a", { href: lien(`#/dossier/${r.dossier_id}?service=${r.id}`) }, qui), h("span", { class: "aide" }, [r.date_service ? formatDate(r.date_service) : tr("Sans date"), r.libelle, cx.nomPartenaire(r.partenaire_id)].filter(Boolean).join(", "))),
          h("a", { class: "bouton secondaire petit", href: lien(`#/dossier/${r.dossier_id}?service=${r.id}&modifier=commission`), "aria-label": tr("Saisir la commission de {client}", { client: qui }) }, tr("Saisir la commission")));
      }))
    );
  };
  // Toujours là, même sans commission en attente : une règle de partenaire posée ou changée après coup se rattrape d'ici (pas en Taxi, où la commission se saisit à la main).
  let sansServices = [];
  const bandeau = voitCommissions && ecrit && !modeTaxi() ? bandeauRecalcul(rafraichir, cx, (services) => ((sansServices = services), () => (sansOuverts.add(cx.id), montrerSans(sansServices), zoneSans.scrollIntoView({ block: "nearest" })))) : null;
  montrerSans(sansServices);

  // ---- Les sous-onglets du téléphone ----
  const marquer = (noeud, vue) => (noeud && noeud.setAttribute("data-sous", vue), noeud);
  const sectionDus = dus.length ? marquer(h("section", null, h("h2", null, tr("Les clients doivent")), listeClients()), "clients") : null;
  const sectionRendre = aRembourser.length
    ? marquer(h("section", { class: "a-rembourser" }, h("h2", null, tr("Remboursements à traiter")), h("p", { class: "aide" }, tr("Reçu en trop, ou avant une annulation : à rembourser au client, puis à noter comme remboursement.")),
        h("ul", { class: "a-rendre" }, aRembourser.map((x) => h("li", null,
          h("div", null, h("a", { href: lien(`#/dossier/${x.dossier.id}`) }, `${x.dossier.ref} · ${nomClient(x.client)}`), h("span", { class: "aide" }, x.annule ? tr("annulation") : tr("payé en trop"))),
          h("strong", null, formatMontant(x.montant, x.devise)),
          peut("paiements.ecrire") ? h("a", { class: "bouton secondaire petit", href: lien(`#/dossier/${x.dossier.id}?paiement=rembourser`), "aria-label": tr("Noter le remboursement de {client}", { client: nomClient(x.client) }) }, tr("Noter le remboursement")) : null)))), "clients")
    : null;
  marquer(bandeau, "commissions");
  marquer(zoneSans, "commissions");
  marquer(zoneRecevoir, "commissions");
  const sectionRecues = commissions && commissions.noeud.querySelector(".commissions-recues");
  marquer(sectionRecues, "recues");

  const vues = [
    sectionDus || sectionRendre ? ["clients", tr("Clients"), dus.length + aRembourser.length] : null,
    zoneRecevoir || bandeau ? ["commissions", tr("Commissions"), null] : null,
    sectionRecues ? ["recues", tr("Reçues"), null] : null,
  ].filter(Boolean);
  // Une adresse qui demande un sous-onglet (une étape du mois) l'emporte une fois ; ensuite le choix de la personne reste.
  if (integre && integre.vue && adresseLue !== location.hash) (adresseLue = location.hash), vueChoisie.set(cx.id, integre.vue);
  const demandee = vueChoisie.get(cx.id);
  const vue = vues.some(([v]) => v === demandee) ? demandee : vues.length ? (sectionDus || sectionRendre ? "clients" : vues[0][0]) : "";

  const racine = h(
    "div",
    { "data-titre": tr("À encaisser"), "data-large": true, class: "enc-vues", "data-vue": vues.length > 1 ? vue : null },
    integre ? null : h("div", { class: "entete" }, h("div", null, h("h1", null, tr("À encaisser")), h("p", { class: "sous" }, modeTaxi() ? tr("Les commissions que le chauffeur reverse après les courses : le client le paie toujours directement.") : modeExcursions() ? tr("Ce que les clients doivent encore à l'agence, et les commissions que les prestataires reversent après les services payés sur place.") : tr("Ce que les clients doivent encore à l'agence.")))),
    h(
      "div",
      { class: "chiffres compacts" },
      // Statistiques et la vue d'ensemble ne comptent que les factures : l'écart avec ce total se lit ici (audit argent du 07.12.2026).
      voitClients ? chiffre(tr("Clients"), formatSommes(dus.map((r) => ({ montant: r.reste, devise: r.devise })), devise), [pluriel(dus.length, N_("dossier à régler"), N_("dossiers à régler")), sansFacture.length ? tr("dont {montant} pas encore facturés", { montant: formatSommes(sansFacture.map((r) => ({ montant: r.reste, devise: r.devise })), devise) }) : null].filter(Boolean).join(", ")) : null,
      commissions ? chiffre(tr("Commissions"), prix(commissions.total), commissions.nbVenir ? tr("{faits} à encaisser, {venir} à venir", { faits: commissions.nbFaits, venir: commissions.nbVenir }) : pluriel(commissions.nbPartenaires, N_("partenaire doit une commission"), N_("partenaires doivent une commission"))) : null
    ),
    vues.length > 1
      ? h("div", { class: "onglets sous-onglets seulement-mobile enc-onglets", role: "group", "aria-label": tr("À encaisser") }, vues.map(([v, libelle, n]) =>
          h("button", { type: "button", "aria-pressed": String(v === vue), onclick: (e) => {
            vueChoisie.set(cx.id, v);
            racine.setAttribute("data-vue", v);
            for (const b of e.currentTarget.parentElement.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
          } }, libelle, n ? h("span", { class: "n" }, String(n)) : null)))
      : null,
    bandeau,
    zoneSans,
    rienADire ? vide(tr("Rien à encaisser"), modeTaxi() ? tr("Aucune commission n'est en attente.") : modeExcursions() ? tr("Les clients ont tout payé et aucune commission n'est en attente.") : tr("Les clients ont tout payé.")) : null,
    sectionDus,
    sectionRendre,
    commissions ? commissions.noeud : null
  );
  racine.decocher = () => commissions && commissions.noeud.decocher();
  return racine;
}
