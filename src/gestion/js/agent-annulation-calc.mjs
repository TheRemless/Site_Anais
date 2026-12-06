// La carte « Annulation » de l'Assistant (06.12.2026) : annuler plusieurs services d'un dossier d'un coup. Ce que la carte montre et ce qu'elle écrit sont
// calculés par UNE fonction, `planAnnulation`. La fonction « agent » ne propose que le dossier et les services (agent/groupes.js) ; l'écran refait ce plan
// au clic sur les fiches qu'il vient de relire, et la base compare encore (annuler_services, migration 270).
// Aucune règle de calcul nouvelle : les lignes de facture qui partent sont celles de la fiche (contenuSansReservation), les dates du dossier celles de
// la fiche (datesDepuisReservations), le total celui du document (totaux). Calcul pur : ni écran, ni requête, ni traduction.
//
// `choix`  : { ids: [réservations visées], retirer: bool (retirer les lignes de la facture) }
// `lu`     : les lignes du moment : { dossier, reservations (celles du dossier), documents (ceux du dossier), recu (encaissé), modeTaxi, modeExcursions,
//            peutDocuments, nomPartenaire }
import { totaux, arrondi } from "./calc.mjs";
import { contenuSansReservation, datesDepuisReservations, variablesMessage } from "./operations-calc.mjs";
import { dossierSansServiceActif } from "./dossier-gestes-calc.mjs";
import { separerNets } from "./nets-documents.mjs";
import { FENETRE_DEFAIRE_MIN } from "./agent-defaire-calc.mjs";

export const GENRE_ANNULATION = "annulation";
// Le délai pour défaire (la base le tient aussi : agent_annulation, migration 270), le même que pour les autres cartes (agent-defaire-calc.mjs).
export const DELAI_DEFAIRE_MIN = FENETRE_DEFAIRE_MIN;

const lieeFacture = (r) => !!(r.ligne_id || (r.details && r.details.lignes_ids && r.details.lignes_ids.length));
const refus = (erreur, plus = {}) => ({ erreur, ...plus });
const dateCourte = (v) => (v ? String(v).slice(0, 10) : null);

// Les documents qui portent les lignes d'un service : la facture et la facture locale (jamais le devis), comme annulerService ; Taxi, la facture seule.
const documentsFacture = (documents, modeTaxi) => (documents || []).filter((x) => (modeTaxi ? x.type === "facture" : x.type === "facture" || x.type === "facture_locale"));
// Le document que le total du dossier suit, comme recalculer_dossier (migration 131) : la dernière facture (la facture locale n'y compte pas), sinon le dernier devis,
// « dernier » par date d'émission puis par création.
const plusRecent = (a, b) => String(b.date_emission || "").localeCompare(String(a.date_emission || "")) || String(b.created_at || "").localeCompare(String(a.created_at || ""));
const documentPrincipal = (documents) => {
  const de = (type) => (documents || []).filter((x) => x.type === type).sort(plusRecent)[0] || null;
  return de("facture") || de("devis");
};
const totalDe = (doc) => (doc ? arrondi(totaux(doc.contenu).net) : 0);

// Le plan d'une annulation. { erreur } quand la fiche a bougé depuis la carte, sinon { geste, ... } avec tout ce que la carte montre.
export function planAnnulation(choix, lu) {
  const dossier = lu.dossier;
  if (!dossier || dossier.annule) return refus("plus_concerne");
  const tous = (lu.reservations || []).filter((r) => r.dossier_id === dossier.id);
  const visees = (choix.ids || []).map((id) => tous.find((r) => r.id === id) || null);
  if (!visees.length || visees.some((r) => !r || r.statut === "annule")) return refus("plus_concerne");
  const ids = new Set(visees.map((r) => r.id));
  const apres = tous.map((r) => (ids.has(r.id) ? { ...r, statut: "annule" } : r));
  const finDossier = dossierSansServiceActif(apres, dossier);

  // La facture : les lignes de chaque service visé partent, l'une après l'autre sur le contenu déjà allégé (deux services peuvent partager une note).
  const aRetirer = visees.filter(lieeFacture);
  const peutRetirer = aRetirer.length > 0 && (lu.modeTaxi || lu.peutDocuments !== false);
  // Les lignes qui partiraient (toujours calculées : la carte dit combien) ; elles ne s'écrivent que si la personne le choisit.
  const possibles = [];
  const retirees = new Set();
  if (peutRetirer) {
    for (const doc of documentsFacture(lu.documents, lu.modeTaxi)) {
      let suite = doc.contenu;
      let retire = 0;
      for (const r of aRetirer) {
        const s = contenuSansReservation(suite, r, { nomPartenaire: lu.nomPartenaire || (() => "") });
        if (s) {
          suite = s.contenu;
          retire += s.retirees.length;
          for (const l of s.retirees) retirees.add(l.id);
        }
      }
      // Les nets des lignes ne s'écrivent jamais dans le contenu : ils vivent dans documents_nets, lisibles avec le droit « nets » (migration 16).
      if (retire) possibles.push({ doc, suite: separerNets(suite).contenu, lignes: retire });
    }
  }
  // Une ligne retirée que garde un autre service encore actif (deux services sur une même ligne) : la carte le dit, l'écran existant la retire aussi.
  const actifs = apres.filter((r) => r.statut !== "annule");
  const partagees = [...retirees].filter((id) => actifs.some((r) => r.ligne_id === id || ((r.details && r.details.lignes_ids) || []).includes(id))).length;
  const retirer = !!choix.retirer && possibles.length > 0;
  const documents = retirer ? possibles : [];
  const principal = documentPrincipal(lu.documents);
  const suitePrincipal = principal && documents.find((x) => x.doc.id === principal.id);
  const totalAvant = totalDe(principal);
  const totalApres = suitePrincipal ? arrondi(totaux(suitePrincipal.suite).net) : totalAvant;
  const recu = arrondi(Number(lu.recu) || 0);
  // Comme dossiers_resume (recalculer_dossier, migration 131) : ce que le client a payé au-delà du total ; si le dossier reste ouvert, il passe d'abord aux services « sur
  // place » encore actifs (dans l'ordre de leur date), et ce qui reste après eux est à rendre dès qu'un service ou le dossier est annulé.
  let libre = Math.max(recu - Math.max(totalApres, 0), 0);
  if (!finDossier) {
    const surPlace = actifs
      .filter((r) => r.paye_sur_place && Number(r.montant_vente) > 0)
      .sort((a, b) => (a.date_service ? (b.date_service ? String(a.date_service).localeCompare(String(b.date_service)) : -1) : b.date_service ? 1 : 0) || String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)));
    for (const r of surPlace) libre = arrondi(libre - Math.min(arrondi(Number(r.montant_vente)), libre));
  }
  const reste = arrondi(Math.max(0, totalApres - recu));
  const aRembourser = arrondi(libre);
  const factureEnvoyee = documents.filter((x) => x.doc.envoye_le).map((x) => ({ id: x.doc.id, type: x.doc.type, envoye_le: dateCourte(x.doc.envoye_le) }));
  // Une facture qui garde ses lignes : le client doit toujours le total de la facture. La carte le dit, elle ne l'efface pas.
  const gardee = !retirer && aRetirer.length > 0;

  // Les dates du dossier suivent les services restants (mode excursions et Taxi, comme synchroniserDatesDossier).
  const dates = lu.modeExcursions ? datesDepuisReservations(apres) : null;
  const datesChangent = !!dates && (dateCourte(dossier.date_depart) !== dateCourte(dates.date_depart) || dateCourte(dossier.date_retour) !== dateCourte(dates.date_retour));

  const geste = {
    reservations: visees.map((r) => ({ id: r.id, vu: { updated_at: r.updated_at } })),
    ...(documents.length ? { documents: documents.map((x) => ({ id: x.doc.id, vu: { updated_at: x.doc.updated_at }, contenu: x.suite })) } : {}),
    ...(finDossier ? { dossier: { annuler: true, vu: { annule: false } } } : {}),
    ...(datesChangent ? { dates: { vu: { date_depart: dateCourte(dossier.date_depart), date_retour: dateCourte(dossier.date_retour) }, date_depart: dates.date_depart, date_retour: dates.date_retour } } : {}),
  };
  return {
    geste,
    services: visees.map((r) => ({ id: r.id, libelle: r.libelle || "", date: r.date_service || "" })),
    retirer,
    peutRetirer,
    lignes: retirees.size,
    partagees,
    facture: principal ? { type: principal.type, avant: totalAvant, apres: totalApres } : null,
    devise: (principal && principal.contenu && principal.contenu.devise) || lu.devise || "",
    recu,
    reste,
    aRembourser,
    gardee,
    factureEnvoyee,
    finDossier,
    restants: apres.filter((r) => r.statut !== "annule").length,
  };
}

// ---- Le message au client --------------------------------------------------------------------------------------------------------------
// Excursions et Taxi : en anglais, sans signature. Agence : en français, signé du nom de l'entreprise. Aucun montant, aucun nom de partenaire :
// la personne relit et complète (le remboursement se dit avec ses mots).
const ENTETES = { fr: "Bonjour {prenom},", en: "Hello {prenom}," };
const CORPS = {
  fr: (liste) => `Comme convenu, nous avons annulé ${liste.length > 1 ? "les services suivants" : "le service suivant"} :\n${liste.map((x) => `- ${x}`).join("\n")}`,
  en: (liste) => `As requested, we have cancelled ${liste.length > 1 ? "the following services" : "the following service"}:\n${liste.map((x) => `- ${x}`).join("\n")}`,
};
const FIN = { fr: "Nous restons à votre disposition pour toute question.", en: "Please let us know if you have any question." };
// `services` : les réservations annulées ; `langue` : « fr » ou « en » (la langue des documents de l'entreprise) ; `signer` : l'agence signe.
export function messageAnnulation({ services = [], client = {}, dossier = {}, entreprise = {}, langue = "en", signer = false } = {}) {
  const l = langue === "fr" ? "fr" : "en";
  const prenom = variablesMessage({ client, dossier, entreprise, langue: l }).prenom || "";
  const liste = [...services].sort((a, b) => String(a.date_service || "9").localeCompare(String(b.date_service || "9")) || String(a.heure_pickup || "").localeCompare(String(b.heure_pickup || ""))).map((r) => {
    const v = variablesMessage({ reservation: r, client, dossier, entreprise, langue: l });
    return [v.prestation, r.date_service ? v.date : ""].filter(Boolean).join(", ");
  });
  const entete = ENTETES[l].replace("{prenom}", prenom).replace(/ ,/, ",").replace("Bonjour ,", "Bonjour,").replace("Hello ,", "Hello,");
  return [entete, CORPS[l](liste), FIN[l], signer && entreprise.nom ? entreprise.nom : ""].filter(Boolean).join("\n\n");
}
