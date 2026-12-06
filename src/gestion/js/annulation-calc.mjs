// Annuler plusieurs services d'un dossier depuis une seule fenêtre (refonte de la fiche, gestes D3 et D4). Aucun accès au navigateur : tout se vérifie
// avec node --test. L'écran (views/annuler-services.mjs) pose les questions ; la base écrit en une transaction (migration 267, services_annuler).
//   * ce qui se coche d'office : jamais un service déjà passé, sauf si c'est celui qu'on a ouvert ;
//   * les lignes qui quittent la facture, choix de la personne, et le contenu des documents après ;
//   * ce que la personne voit AVANT de valider : nouveau total, reste à payer ou somme à rembourser, avec la même règle que la base (imputationDossier) ;
//   * le message proposé au client (anglais, sans signature, en excursions et en taxi ; français pour l'agence) ;
//   * rétablir : les lignes gardées dans la réservation reviennent sur la facture, à leur place.
import { contenuSansReservation, statutReservation, imputationDossier } from "./operations-calc.mjs";
import { totalDossier } from "./calc.mjs";

const arr = (n) => Math.round((Number(n) || 0) * 100) / 100;
// Les documents que l'annulation réécrit : la facture et sa copie locale. Un devis n'est jamais touché (il garde ce que le client a accepté).
export const DOCUMENTS_REECRITS = ["facture", "facture_locale"];

// Les services encore actifs d'un dossier, dans l'ordre de leur date (sans date à la fin).
export function servicesActifs(reservations, dossierId) {
  return (reservations || [])
    .filter((r) => r && r.dossier_id === dossierId && statutReservation(r.statut) !== "annule")
    .sort((a, b) => String(a.date_service || "9999-12-31").localeCompare(String(b.date_service || "9999-12-31")) || String(a.heure_pickup || "").localeCompare(String(b.heure_pickup || "")));
}
// Les services annulés, les plus récemment annulés d'abord (la marque annule_le, sinon rien : l'ordre de la date de service).
export function servicesAnnules(reservations, dossierId) {
  return (reservations || [])
    .filter((r) => r && r.dossier_id === dossierId && statutReservation(r.statut) === "annule")
    .sort((a, b) => String((b.details || {}).annule_le || "").localeCompare(String((a.details || {}).annule_le || "")) || String(a.date_service || "").localeCompare(String(b.date_service || "")));
}

// Un service est passé quand sa date est avant aujourd'hui, ou aujourd'hui avec une heure déjà écoulée (`heure` : « HH:MM » maintenant).
export function estPasse(r, { aujourdhui, heure = "" } = {}) {
  if (!r || !r.date_service || !aujourdhui) return false;
  if (r.date_service !== aujourdhui) return r.date_service < aujourdhui;
  return !!(r.heure_pickup && heure && String(r.heure_pickup).slice(0, 5) < heure);
}

// Ce qui est coché à l'ouverture. Le service qu'on a ouvert l'est toujours. Sinon : un dossier à un seul service le coche, un dossier à plusieurs coche
// seulement ceux qui restent à venir (un service passé a eu lieu : on ne l'annule que sur un choix exprès).
export function casesParDefaut({ services, cible = null, aujourdhui, heure = "" }) {
  if (cible && services.some((s) => s.id === cible)) return new Set([cible]);
  if (services.length === 1) return new Set([services[0].id]);
  return new Set(services.filter((s) => !estPasse(s, { aujourdhui, heure })).map((s) => s.id));
}

// Les lignes d'un document d'un service, sans leur prix net (ils restent dans documents_nets : ils reviennent avec la ligne). La démo, qui garde les nets dans le contenu
// des documents (rien n'y est confidentiel), les garde avec la ligne (`garderNets`).
const sansNet = (l) => { const { net, ...reste } = l; return reste; };

// Ce que devient chaque document quand les services choisis quittent la facture. Rend { changements: [{ doc, suite }], lignes: { [reservation]: { [document]: [lignes] } } }.
// `lignes` est rangé PAR DOCUMENT (la facture et sa copie locale ont chacune leurs lignes, elles se remettent chacune sur le leur). Un devis n'est jamais touché.
// Une facture sans aucune de ces lignes ne change pas.
export function retraitFacture(documents, services, { nomPartenaire = () => "", garderNets = false } = {}) {
  const changements = [];
  const lignes = {};
  for (const doc of (documents || []).filter((x) => DOCUMENTS_REECRITS.includes(x.type))) {
    let contenu = doc.contenu;
    let touche = false;
    const origine = (doc.contenu && doc.contenu.lignes) || [];
    for (const r of services) {
      const s = contenuSansReservation(contenu, r, { nomPartenaire });
      if (!s) continue;
      touche = true;
      // Chaque ligne retirée se souvient de sa place dans le document d'avant : son rang, la ligne qui la précédait et celle qui la suivait (pour la remettre au même endroit).
      const gardees = s.retirees.map((l) => { const k = origine.findIndex((x) => x && x.id === l.id); return { ...(garderNets ? l : sansNet(l)), _rang: k, _apres: k > 0 ? origine[k - 1].id || null : null, _avant: k >= 0 && k < origine.length - 1 ? origine[k + 1].id || null : null }; });
      lignes[r.id] = { ...(lignes[r.id] || {}), [doc.id]: [...((lignes[r.id] || {})[doc.id] || []), ...gardees] };
      contenu = s.contenu;
    }
    if (touche) changements.push({ doc, suite: contenu });
  }
  return { changements, lignes };
}

// Remet sur un document les lignes gardées dans les réservations, chacune à sa place d'origine (derrière la ligne qui la précédait quand elle y est encore,
// sinon devant celle qui la suivait, sinon à son rang), sans doubler une ligne déjà revenue. `gardees` : [{ id, lignes: [ligne…] }] ; les marques de place (`_rang`, `_apres`, `_avant`)
// ne sont pas remises sur la facture. Rend { contenu, ajoutees }.
export function lignesRemises(contenu, gardees) {
  const lignes = [...((contenu && contenu.lignes) || [])];
  const presentes = new Set(lignes.map((l) => l && l.id));
  const aRemettre = (gardees || []).flatMap((g) => g.lignes || []).filter((l) => l && l.id && !presentes.has(l.id)).sort((a, b) => (a._rang ?? 1e9) - (b._rang ?? 1e9));
  let ajoutees = 0;
  for (const l of aRemettre) {
    if (presentes.has(l.id)) continue;
    const { _rang, _apres, _avant, ...ligne } = l;
    const apres = _apres ? lignes.findIndex((x) => x && x.id === _apres) : -1;
    const avant = _avant ? lignes.findIndex((x) => x && x.id === _avant) : -1;
    // Derrière la ligne qui la précédait ; si celle-ci n'est plus là (annulée à son tour), à son rang d'origine ; jamais « à la fin » par défaut.
    const place = apres >= 0 ? apres + 1 : avant >= 0 ? avant : Math.min(Math.max(_rang ?? 0, 0), lignes.length);
    lignes.splice(place, 0, ligne);
    presentes.add(l.id);
    ajoutees++;
  }
  return { contenu: { ...contenu, lignes }, ajoutees };
}

// Ce que la personne voit avant de valider. `reservations` : celles du dossier (avant l'annulation) ; `ids` : les services choisis ; `retirer` : leurs lignes quittent la facture.
// `recu` : le reçu net du dossier ; `garde` : le montant déjà gardé (« garder le reste », migration 266). Rend :
//   total / totalAvant : le total à régler chez nous après et avant ; reste : ce qui restera à payer ; aRembourser : ce qu'il faudra rendre ;
//   restent : les services qui restent actifs (0 : le dossier sera annulé) ; dossierAnnule ; facture : { envoyee, renvoyer } (une facture partie puis changée est à renvoyer).
// `annulerDossier` : le dossier lui-même s'annule (un dossier sans service à choisir, un devis de l'agence encore sans réservation).
export function apercuAnnulation({ dossier, documents, reservations, ids, retirer, recu = 0, garde = 0, annulerDossier = false, nomPartenaire = () => "" }) {
  const choisis = (reservations || []).filter((r) => ids.has ? ids.has(r.id) : ids.includes(r.id));
  const actifs = (reservations || []).filter((r) => statutReservation(r.statut) !== "annule");
  const restent = actifs.filter((r) => !choisis.some((c) => c.id === r.id));
  const dossierAnnule = annulerDossier || (restent.length === 0 && actifs.length > 0);
  const retrait = retirer ? retraitFacture(documents, choisis, { nomPartenaire }) : { changements: [], lignes: {} };
  const apres = (documents || []).map((d) => { const c = retrait.changements.find((x) => x.doc.id === d.id); return c ? { ...d, contenu: c.suite } : d; });
  const totalAvant = totalDossier(documents || []);
  const total = totalDossier(apres);
  const imp = imputationDossier({
    total,
    recu,
    garde,
    reservations: (reservations || []).map((r) => (choisis.some((c) => c.id === r.id) ? { ...r, statut: "annule" } : r)),
    annule: dossierAnnule || !!(dossier && dossier.annule),
  });
  const facture = (documents || []).filter((d) => d.type === "facture").pop() || null;
  const touchee = retrait.changements.some((c) => c.doc.type === "facture");
  return {
    total: arr(total),
    totalAvant: arr(totalAvant),
    recu: arr(recu),
    // Un dossier annulé sort de « À encaisser » : rien n'est plus à payer, même si sa facture est restée telle quelle.
    reste: dossierAnnule || (dossier && dossier.annule) ? 0 : arr(Math.max(0, total - recu)),
    aRembourser: arr(imp.a_rembourser),
    restent: restent.length,
    dossierAnnule,
    lignes: retrait.lignes,
    changements: retrait.changements,
    facture: { envoyee: !!(facture && facture.envoye_le), renvoyer: !!(facture && facture.envoye_le && touchee) },
  };
}

// Le message proposé au client. Anglais sans signature pour les clients de Secret et de Taxi (langue « en »), français pour l'agence. Un texte de départ, relu et
// modifiable avant l'envoi : rien n'en part tout seul. `services` : [{ libelle, date: « 12 déc. » }].
export function messageAnnulation({ langue = "fr", prenom = "", services = [], facture = false, aRembourser = 0, montant = "", entreprise = "" }) {
  const liste = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} ${langue === "en" ? "and" : "et"} ${l[l.length - 1]}` : l[0] || "");
  const noms = liste(services.map((s) => (s.date ? (langue === "en" ? `${s.libelle} on ${s.date}` : `${s.libelle} du ${s.date}`) : s.libelle)));
  if (langue === "en") {
    const lignes = [`Hello${prenom ? ` ${prenom}` : ""},`, "", `Your booking for ${noms} has been cancelled.`];
    if (aRembourser > 0) lignes.push(`We will refund ${montant}.`);
    if (facture) lignes.push("The updated invoice will follow: it replaces the previous one.");
    // Excursions et taxi n'ont aucune signature ; l'agence signe de son nom, dans sa langue.
    if (entreprise) lignes.push("", entreprise);
    return lignes.join("\n");
  }
  const lignes = [`Bonjour${prenom ? ` ${prenom}` : ""},`, "", `Je vous confirme l'annulation de ${noms}.`];
  if (aRembourser > 0) lignes.push(`Je vous rembourse ${montant}.`);
  if (facture) lignes.push("Je vous envoie la facture mise à jour : elle remplace la précédente.");
  if (entreprise) lignes.push("", entreprise);
  return lignes.join("\n");
}
