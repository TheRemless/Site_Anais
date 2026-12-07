// Écran Comptabilité : la clôture d'un mois, entreprise par entreprise, et le passage « du service à la banque ». Logique pure, sans navigateur
// ni base ; les totaux viennent des mêmes fonctions que les écrans d'origine (À encaisser, Dû, Fiduciaire, Relevés, Banque), pour que les chiffres
// se recoupent d'un écran à l'autre. Testée par tests/gestion-comptabilite.test.js.
// Une règle de dates pour tout le mois : on regarde ce qui est resté en attente jusqu'à sa fin, services des mois d'avant compris (`avant`).
import { aRecevoirParPartenaire, sommeRestes } from "./encaisser-calc.mjs";
import { duParPartenaire } from "./operations-calc.mjs";
import { versementsDe } from "./paiements-partenaire-calc.mjs";
import { compteParStatut } from "./banque-calc.mjs";
import { dateCommission } from "./fiduciaire-calc.mjs";

const c2 = (x) => Math.round((Number(x) || 0) * 100);
const rond = (c) => c / 100;
const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
export const finDe = (mois) => {
  const [a, m] = mois.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
export const moisDe = (iso) => String(iso || "").slice(0, 7);
// Le service compte-t-il pour la clôture de ce mois : rendu ce mois-ci ou avant. Sans date, il n'est d'aucun mois.
export const jusquA = (mois) => (iso) => !!iso && moisDe(iso) <= mois;

const ETAT = (n, total) => (n ? "a_faire" : total ? "fait" : "rien");
const actives = (reservations, ecartees) => (reservations || []).filter((r) => r.statut !== "annule" && !ecartees.has(r.dossier_id));

// ---- Les étapes -----------------------------------------------------------------------------------------------------------------------
// Une étape : { cle, etat: "a_faire" | "fait" | "rien" | "attente" | "illisible", n, montants: [{ montant, devise }], avant, ... }. « rien » : aucune
// ligne ne la concerne ce mois-ci ; « attente » : le mois n'est pas fini ; « illisible » : la lecture a échoué, on ne dit pas « fait ».

// Ce qui manque à un service pour que le mois se calcule. Le net ne manque qu'à qui a le droit de le voir. Une commission sans montant prévu se règle dans
// À encaisser, au moment où elle est reçue : elle est comptée là, pas deux fois.
export function manquesDuService(r, n, { voitNets = false, avecPrix = true } = {}) {
  const m = [];
  if (!r.partenaire_id) m.push("prestataire");
  if (avecPrix && nombre(r.montant_vente) === null) m.push("prix");
  if (voitNets && !r.paye_sur_place && nombre(n && n.net_prevu) === null && nombre(n && n.net_paye) === null) m.push("net");
  return m;
}
export function etapeServices({ reservations, netDe, ecartees = new Set(), mois, voitNets = false }) {
  const duMois = actives(reservations, ecartees).filter((r) => moisDe(r.date_service) === mois);
  const lignes = duMois.map((r) => ({ reservation: r, manques: manquesDuService(r, netDe(r), { voitNets }) })).filter((x) => x.manques.length);
  return { cle: "services", etat: ETAT(lignes.length, duMois.length), n: lignes.length, total: duMois.length, montants: [], lignes };
}

// Les clients qui doivent encore, pour un départ passé ou du mois. `resumes` : ceux de calc.mjs (mêmes lignes que « Les clients doivent »).
export const clientsQuiDoivent = (resumes) => (resumes || []).filter((r) => (r.statut === "accepte" || r.statut === "acompte") && r.reste > 0);
export const departDe = (r) => r.depart || r.dossier.date_depart || null;
export function etapeClients({ resumes, mois, devise }) {
  const dans = jusquA(mois);
  const lignes = clientsQuiDoivent(resumes).filter((r) => dans(departDe(r)));
  const total = (resumes || []).filter((r) => r.total > 0 && moisDe(departDe(r)) === mois).length;
  return { cle: "clients", etat: ETAT(lignes.length, total), n: lignes.length, total, montants: lignes.map((r) => ({ montant: r.reste, devise: r.devise || devise })), avant: lignes.filter((r) => moisDe(departDe(r)) < mois).length, montantsAvant: lignes.filter((r) => moisDe(departDe(r)) < mois).map((r) => ({ montant: r.reste, devise: r.devise || devise })), lignes };
}

export function etapeCommissions({ reservations, netDe, ecartees = new Set(), mois, devise, ajd = "" }) {
  const dans = jusquA(mois);
  const sur = (reservations || []).filter((r) => r.paye_sur_place && dans(r.date_service));
  // Une commission d'un service pas encore fait n'est pas « à recevoir » : elle se compte à part (audit argent du 07.12.2026).
  // Service par service : dans un même dossier, le service fait se réclame, celui à venir attend.
  const futur = (r) => !!ajd && !!r.date_service && r.date_service >= ajd;
  const partenaires = aRecevoirParPartenaire(sur.filter((r) => !futur(r)), netDe, { ecartees, ajd });
  const dossiers = partenaires.flatMap((p) => p.dossiers);
  const faits = new Set(dossiers.map((d) => d.cle));
  const aVenir = aRecevoirParPartenaire(sur.filter(futur), netDe, { ecartees, ajd }).flatMap((p) => p.dossiers).filter((d) => !faits.has(d.cle)).length;
  const anciens = dossiers.filter((d) => d.date && moisDe(d.date) < mois);
  const total = actives(sur, ecartees).filter((r) => moisDe(r.date_service) === mois).length;
  return { cle: "commissions", etat: !dossiers.length && aVenir ? "attente" : ETAT(dossiers.length, total), n: dossiers.length, aVenir, total, partenaires: partenaires.length, sansMontant: dossiers.filter((d) => d.sansCommission === d.reservations.length).length, montants: [{ montant: sommeRestes(dossiers), devise }], avant: anciens.length, montantsAvant: [{ montant: sommeRestes(anciens), devise }], lignes: partenaires };
}

export function etapeDu({ reservations, netDe, ecartees = new Set(), mois, devise }) {
  const groupes = duParPartenaire(reservations || [], netDe, ecartees).filter((g) => g.mois !== "sans-date" && g.mois <= mois);
  const dus = groupes.filter((g) => g.reste > 0);
  const anciens = dus.filter((g) => g.mois < mois);
  const somme = (liste) => rond(liste.reduce((s, g) => s + c2(g.reste), 0));
  return { cle: "du", etat: ETAT(dus.length, groupes.filter((g) => g.mois === mois).length), n: new Set(dus.map((g) => g.partenaire_id || "")).size, total: groupes.filter((g) => g.mois === mois).length, montants: [{ montant: somme(dus), devise }], avant: anciens.length, montantsAvant: [{ montant: somme(anciens), devise }], lignes: dus };
}

// Noté reçu ou payé par la banque, et introuvable : les lignes du passage que rien ne prouve, quand tous les relevés de la devise sont là et lus.
// Un montant sans moyen de paiement en fait partie : rien ne dit qu'il est arrivé autrement, la personne le note d'un geste (`sans`).
// Ce qui est noté dans les quatre derniers jours peut arriver le mois suivant : il se vérifie avec le relevé d'après (`plusTard`).
export const DELAI_VIREMENT = 4;
export function etapeIntrouvables({ passages, mois, devise, verifiable }) {
  const limite = Number(finDe(mois).slice(8)) - DELAI_VIREMENT;
  const manquent = passages.flatMap((x) => [...x.lignes.filter((l) => l.manque > 0), ...x.apart.filter((p) => p.cle === "sans").flatMap((p) => p.lignes.map((l) => ({ ...l, manque: l.montant, sans: true })))].map((l) => ({ ...l, sens: x.sens })));
  const tard = (l) => !!l.date && Number(l.date.slice(8)) > limite;
  const lignes = verifiable ? manquent.filter((l) => !tard(l)) : [];
  return { cle: "introuvables", etat: ETAT(lignes.length, 0), n: lignes.length, montants: lignes.map((l) => ({ montant: l.manque, devise })), sans: lignes.filter((l) => l.sans).length, lignes, plusTard: verifiable ? manquent.filter(tard).length : 0 };
}

// De l'argent attendu ou dû sur quelque chose sans date : aucun mois ne le compte, donc chaque mois le rappelle. Un service ou un départ sans date et sans
// argent en attente (un devis en cours) ne se rappelle pas.
export function etapeSansDate({ reservations, netDe, ecartees = new Set(), resumes = [], commissions = false, nets = false }) {
  const services = actives(reservations, ecartees).filter((r) => {
    if (r.date_service) return false;
    const n = netDe(r) || {};
    return r.paye_sur_place ? commissions && !n.commission_recue_le && c2(n.commission_prevue) > c2(n.commission_recue) : nets && c2(n.net_prevu) > c2(n.net_paye);
  });
  const dossiers = clientsQuiDoivent(resumes).filter((r) => !departDe(r));
  const lignes = [...services.map((r) => ({ reservation: r })), ...dossiers.map((r) => ({ dossier: r.dossier }))];
  return { cle: "sans_date", etat: ETAT(lignes.length, 0), n: lignes.length, total: lignes.length, montants: [], services: services.length, dossiers: dossiers.length, lignes };
}

// Ce qui est à rendre au client d'un dossier : l'argent reçu après une annulation, ou au-delà de ce qui est dû. Un paiement noté avant tout
// prix (total vide) n'est pas un trop-perçu.
export function aRendreAuClient(r) {
  const d = (r && r.dossier) || {};
  const trop = Number(r.total) + Number(r.sur_place || 0) > 0 ? Number(d.trop_percu) || 0 : 0;
  return Math.round(((Number(d.a_rembourser) || 0) + trop) * 100) / 100;
}

// Factures pour la fiduciaire. `preparer` : ce que la base propose (toutes entreprises), `factures` : celles déjà créées ; `id` : l'entreprise.
// Une ligne se rattache au mois de son service ; un service supprimé ou sans date, encore facturé, se montre toujours.
// `cause` : ce qui empêche de créer la facture, null quand il suffit de la créer.
export const sansService = (l) => (l.manque || []).includes("service_supprime");
export function causeFacture(l) {
  if (l.a_revoir && !l.type) return (l.manque || [])[0] || "a_revoir";
  if (!l.type && (l.manque || []).includes("prix_vente_devise")) return "prix_vente_devise";
  if (!l.destinataire_nom) return "sans_prestataire";
  if (!l.destinataire_adresse) return "sans_adresse";
  if (l.type === "avoir") return "avoir";
  return null;
}
export const facturesAPreparer = ({ preparer, id, mois = null, responsable = true }) =>
  (preparer || []).filter((l) => l.entite_id === id && (!mois || !l.date_service || moisDe(l.date_service) <= mois) && (responsable || (l.type === "facture" && !l.a_revoir)));
export function etapeFactures({ preparer, id, mois, devise = "", responsable = true, releves = null }) {
  const lignes = facturesAPreparer({ preparer, id, mois, responsable }).map((l) => ({ ...l, cause: causeFacture(l) }));
  const pretes = lignes.filter((l) => !l.cause);
  // Les services du mois qu'on ne peut pas encore facturer, avec ce qu'il faut attendre (commission, paiement du client ou du prestataire) : lus sur
  // les relevés, qui portent le même calcul que les factures.
  const attente = new Map();
  for (const r of releves || []) for (const l of r.lignes) if (l.signal === "sans_facture" && l.manque.length) for (const m of l.manque) attente.set(m, (attente.get(m) || 0) + 1);
  const montants = pretes.map((l) => ({ montant: l.montant, devise: l.devise || devise }));
  return { cle: "factures", etat: ETAT(lignes.length, lignes.length), n: lignes.length, pretes: pretes.length, bloquees: lignes.length - pretes.length, montants, avant: lignes.filter((l) => l.date_service && moisDe(l.date_service) < mois).length, lignes, attente: [...attente].map(([code, n]) => ({ code, n })) };
}
// Créées, pas encore envoyées. La facture d'un service de novembre créée en décembre compte pour novembre.
export function etapeEnvoi({ factures, id, mois, devise = "", dateService = () => null }) {
  const siennes = (factures || []).filter((f) => f.entite_id === id && moisDe(dateService(f.reservation_id) || f.date_facture) <= mois);
  const lignes = siennes.filter((f) => !f.envoyee_le);
  const duMois = siennes.filter((f) => moisDe(dateService(f.reservation_id) || f.date_facture) === mois).length;
  return { cle: "envoi", etat: ETAT(lignes.length, duMois), n: lignes.length, total: duMois, montants: lignes.map((f) => ({ montant: Number(f.montant), devise: f.devise || devise })), lignes };
}

// Relevés par partenaire : `releves` vient de relevesDuMois. Tout est fait quand chaque relevé est parti et dit encore la même chose.
export function etapeReleves({ releves }) {
  const siens = (releves || []).filter((r) => r.cle);
  const de = (...codes) => siens.filter((r) => codes.includes(r.etat.code));
  const preparer = de("a_preparer", "perime");
  const envoyer = de("prepare");
  const modifies = de("modifie");
  const n = preparer.length + envoyer.length + modifies.length;
  return { cle: "releves", etat: ETAT(n, siens.length), n, total: siens.length, montants: [], preparer: preparer.length, envoyer: envoyer.length, modifies: modifies.length, lignes: [...modifies, ...envoyer, ...preparer] };
}

// Salaires : un salarié en poste à la fin du mois attend une fiche émise pour ce mois. `fiches` : { periode, statut, employe_id }.
export function etapeSalaires({ employes, fiches, mois }) {
  const fin = finDe(mois);
  const enPoste = (employes || []).filter((e) => e.actif !== false && (!e.date_entree || e.date_entree <= fin));
  const payes = new Set((fiches || []).filter((f) => moisDe(f.periode) === mois && f.statut === "emise").map((f) => f.employe_id));
  const lignes = enPoste.filter((e) => !payes.has(e.id));
  return { cle: "salaires", etat: ETAT(lignes.length, enPoste.length), n: lignes.length, total: enPoste.length, montants: [], lignes };
}

export const importPartiel = (imp) => !!imp && (imp.controles || []).some((c) => c.code === "mois_complet" && c.etat !== "ok");
// La banque, compte par compte : le relevé est-il là jusqu'à la fin du mois, et que reste-t-il à expliquer ? `d` : banqueMois.
export function etapesCompte({ compte, d, mois, ajd }) {
  if (!d) return [{ cle: "import", compte, etat: "illisible", n: 0, montants: [] }];
  const fini = ajd > finDe(mois);
  const imp = d.imp;
  // « Mois complet » en alerte : le fichier a été demandé avant la fin du mois, il peut manquer des lignes.
  const partiel = importPartiel(imp);
  const pret = !!imp && !partiel;
  // Rempli par push : le tableau garde le type de toutes les étapes (types Deno de la fonction qui embarque ce calcul).
  const etapes = [];
  etapes.push({ cle: "import", compte, etat: pret ? "fait" : fini ? "a_faire" : "attente", n: pret ? 0 : 1, montants: [], partiel, importe: !!imp });
  if (imp) {
    const s = compteParStatut(d.mouvements);
    const n = s.propose + s.a_expliquer;
    etapes.push({ cle: "expliquer", compte, etat: ETAT(n, d.mouvements.length), n, total: d.mouvements.length, proposes: s.propose, montants: [] });
  }
  return etapes;
}

export const resteAFaire = (etapes) => (etapes || []).filter((e) => e.etat === "a_faire" || e.etat === "illisible");
export const utiles = (etapes) => (etapes || []).filter((e) => e.etat !== "rien");

// ---- Du service à la banque ---------------------------------------------------------------------------------------------------------------
// Pourquoi les totaux d'un même mois ne se ressemblent pas d'un écran à l'autre : les relevés et le dû suivent la date du service, les statistiques la
// date de réception, la banque la date du mouvement. Le passage de l'un à l'autre, au centime, dans UNE devise :
//   prévu des services du mois − pas encore reçu ± écarts − reçu avant le mois − reçu après + reçu ce mois-ci pour d'autres mois = reçu ce mois-ci (Gestion),
//   − reçu hors banque − moyen pas noté − passé en banque un autre mois − reçu en plusieurs fois = à retrouver en banque,
//   puis la différence avec ce que la banque a rapproché ce mois-ci, ligne par ligne. Elle peut tomber à zéro, sinon elle ne sert à rien.
// `sens` : « commission » (entrées) ou « net » (sorties). `services` : [{ reservation, net, annule }] de toutes les entreprises de la devise.
// `parts` : les parts validées des mouvements du mois { cible, cible_id, montant, mouvement_id } ; null sans relevé importé.
// `toutes` : ce que la banque prouve pour chaque fiche, tous mois confondus (Map « cible:id » → centimes). Sans elle, le mois seul.
// `classe(moyen)` : « banque », « hors » ou « sans » (moyens-banque.mjs).
const versements = {
  // Une commission reçue en plusieurs fois n'a qu'une date, celle du dernier versement.
  commission: (n) => (nombre(n.commission_recue) ? [{ date: dateCommission(n), montant: Number(n.commission_recue), moyen: n.commission_recue_moyen || null }] : []),
  net: (n) => {
    const v = versementsDe(n);
    return v.length ? v.map((x) => ({ date: x.date || null, montant: Number(x.montant), moyen: x.moyen || null })) : nombre(n.net_paye) ? [{ date: n.paye_le || null, montant: Number(n.net_paye), moyen: n.paye_moyen || null }] : [];
  },
};
export const POSTES = ["pas_encore", "ecarts", "annules", "avant", "apres", "sans_date", "autres_mois"];
export const HORS_DIFFERENCE = ["hors", "sans", "ailleurs", "plusieurs"];
export function duServiceALaBanque({ sens, mois, services, parts = null, toutes = null, classe = () => "banque" }) {
  const poste = Object.fromEntries(POSTES.map((p) => [p, { cle: p, centimes: 0, lignes: [] }]));
  const ajouter = (p, centimes, x) => {
    if (!centimes) return;
    poste[p].centimes += centimes;
    poste[p].lignes.push({ ...x, montant: rond(Math.abs(centimes)), signe: Math.sign(centimes) });
  };
  let prevu = 0;
  let nbPrevus = 0;
  let recu = 0;
  const notes = new Map();
  for (const s of services || []) {
    const n = s.net || {};
    const concerne = sens === "commission" ? !!s.reservation.paye_sur_place : !s.reservation.paye_sur_place;
    const vs = versements[sens](n);
    // Un service passé de « sur place » à « chez nous » garde ce qui a été versé : l'argent a bougé, il se montre.
    if (!concerne && !vs.length) continue;
    const annule = s.annule || !concerne;
    const regle = vs.reduce((t, v) => t + c2(v.montant), 0);
    const duMois = moisDe(s.reservation.date_service) === mois;
    const ligne = { reservation: s.reservation, net: s.net };
    if (duMois) {
      const p = annule ? 0 : c2(sens === "commission" ? n.commission_prevue : n.net_prevu);
      if (p) nbPrevus++;
      prevu += p;
      const solde = sens === "commission" ? !!n.commission_recue_le : nombre(n.net_prevu) === null;
      if (annule) ajouter("annules", regle, ligne);
      else if (!solde && regle < p) ajouter("pas_encore", regle - p, ligne);
      else ajouter("ecarts", regle - p, ligne);
    }
    for (const v of vs) {
      const m = moisDe(v.date);
      if (m === mois) {
        recu += c2(v.montant);
        if (!duMois) ajouter("autres_mois", c2(v.montant), { ...ligne, date: v.date });
        if (s.net) {
          const deja = notes.get(s.net.id) || { centimes: 0, banque: 0, hors: 0, sans: 0 };
          notes.set(s.net.id, { ...deja, ...ligne, centimes: deja.centimes + c2(v.montant), [classe(v.moyen)]: deja[classe(v.moyen)] + c2(v.montant), date: v.date, moyen: v.moyen });
        }
      } else if (duMois) ajouter(!m ? "sans_date" : m < mois ? "avant" : "apres", -c2(v.montant), { ...ligne, date: v.date });
    }
  }
  const sortie = { sens, mois, prevu: rond(prevu), nbPrevus, postes: POSTES.map((p) => ({ ...poste[p], montant: rond(poste[p].centimes) })).filter((p) => p.lignes.length), total: rond(recu), banque: null, ecart: null, lignes: [], apart: [], aRetrouver: null };
  if (!parts) return sortie;
  const parFiche = new Map((services || []).filter((s) => s.net).map((s) => [s.net.id, s]));
  const banque = new Map();
  for (const p of parts) if (p.cible === sens && p.cible_id) banque.set(p.cible_id, (banque.get(p.cible_id) || 0) + c2(p.montant));
  const apart = Object.fromEntries(HORS_DIFFERENCE.map((k) => [k, { cle: k, centimes: 0, lignes: [] }]));
  const poser = (k, centimes, x) => {
    if (!centimes) return;
    apart[k].centimes += centimes;
    apart[k].lignes.push({ ...x, montant: rond(Math.abs(centimes)), signe: -Math.sign(centimes) });
  };
  let total = 0;
  for (const id of new Set([...banque.keys(), ...notes.keys()])) {
    const vu = banque.get(id) || 0;
    const note = notes.get(id) || { centimes: 0, banque: 0, hors: 0, sans: 0 };
    const s = parFiche.get(id) || {};
    const ligne = { reservation: s.reservation || null, net: s.net || null, date: note.date || null, moyen: note.moyen || null };
    const prouve = Math.max(vu, (toutes && toutes.get(`${sens}:${id}`)) || 0);
    total += vu;
    if (!prouve) {
      poser("hors", note.hors, ligne);
      poser("sans", note.sans, ligne);
      if (note.banque) sortie.lignes.push({ ...ligne, type: "pas_vu", note: rond(note.banque), banque: 0, ecart: rond(-note.banque), manque: rond(note.banque) });
      continue;
    }
    // Ce que la fiche dit en tout, et ce qui doit passer par la banque : si la banque prouve l'un ou l'autre, tout est retrouvé, au plus un autre mois.
    const vs = versements[sens](s.net || {});
    const enTout = vs.reduce((t, v) => t + c2(v.montant), 0);
    const parBanque = vs.filter((v) => classe(v.moyen) !== "hors").reduce((t, v) => t + c2(v.montant), 0);
    const hors = prouve === parBanque ? note.hors : 0;
    const reste = note.centimes - hors;
    poser("hors", hors, ligne);
    if (prouve === enTout || prouve === parBanque) poser("ailleurs", reste - vu, ligne);
    // Une commission ne garde que la date de son dernier versement : les autres ne se placent dans aucun mois, on ne conclut pas sur cette ligne.
    else if (sens === "commission" && s.net && s.net.commission_partielle_le) poser("plusieurs", reste - vu, ligne);
    else if (reste !== vu) sortie.lignes.push({ ...ligne, type: reste ? "different" : "pas_note", note: rond(reste), banque: rond(vu), ecart: rond(vu - reste), manque: rond(Math.max(0, Math.min(reste, enTout) - prouve)) });
  }
  sortie.apart = HORS_DIFFERENCE.map((k) => ({ ...apart[k], montant: rond(-apart[k].centimes) })).filter((p) => p.lignes.length);
  const compare = recu - HORS_DIFFERENCE.reduce((t, k) => t + apart[k].centimes, 0);
  sortie.aRetrouver = rond(compare);
  sortie.banque = rond(total);
  sortie.ecart = rond(total - compare);
  sortie.lignes.sort((a, b) => Math.abs(b.ecart) - Math.abs(a.ecart));
  return sortie;
}

// ---- Ce qui a bougé depuis l'envoi ----------------------------------------------------------------------------------------------------------
// Un mois passé peut encore changer : dossier supprimé, prix ou commission corrigés. Comparé au dernier relevé envoyé, ligne par ligne.
export const bougeDepuisLEnvoi = (releves) => (releves || []).filter((r) => r.etat.code === "modifie").map((r) => ({ cle: r.cle, nom: r.nom, envoye_le: r.etat.envoyee.envoye_le, version: r.etat.envoyee.version, changements: r.etat.changements }));

// ---- Adresses -----------------------------------------------------------------------------------------------------------------------------------
// #/comptabilite/2026-11, #/comptabilite/2026-11/encaisser?e=<entreprise>&tout=1. Les anciennes adresses (#/banque, #/fiduciaire, #/fiduciaire/releves,
// #/encaisser, #/du) ouvrent le même écran, sur leur onglet et sur l'entreprise active.
const ANCIENNES = [[/^#\/banque$/, "banque"], [/^#\/fiduciaire$/, "fiduciaire"], [/^#\/fiduciaire\/releves(?:\/(\d{4}-\d{2})(?:\/([^/]+))?)?$/, "releves"], [/^#\/encaisser$/, "encaisser"], [/^#\/du$/, "du"]];
export function lireAdresse(hash) {
  const [chemin, requete = ""] = String(hash || "").split("?");
  const params = new URLSearchParams(requete);
  const m = /^#\/comptabilite(?:\/(\d{4}-(?:0[1-9]|1[0-2])))?(?:\/([a-z]+)(?:\/([^/]+))?)?$/.exec(chemin);
  if (m) return { ancienne: false, mois: m[1] || null, onglet: m[2] || null, detail: m[3] ? decodeURIComponent(m[3]) : null, entite: params.get("e") || null, params };
  for (const [re, onglet] of ANCIENNES) {
    const x = re.exec(chemin);
    if (x) return { ancienne: true, mois: x[1] || (/^\d{4}-\d{2}$/.test(params.get("mois") || "") ? params.get("mois") : null), onglet, detail: x[2] ? decodeURIComponent(x[2]) : null, entite: null, params };
  }
  return { ancienne: false, mois: null, onglet: null, detail: null, entite: null, params };
}
export function adresseCompta({ mois, onglet = null, detail = null, entite = null, extra = {} }) {
  const q = new URLSearchParams({ ...(entite ? { e: entite } : {}), ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== null && v !== undefined && v !== "")) }).toString();
  return `#/comptabilite/${mois}${onglet ? `/${onglet}` : ""}${detail ? `/${encodeURIComponent(detail)}` : ""}${q ? `?${q}` : ""}`;
}
