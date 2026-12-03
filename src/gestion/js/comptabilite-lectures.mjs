// La clôture d'un mois et ses questions, composées à partir de lectures déjà faites : UNE seule composition, pour l'écran Comptabilité
// (comptabilite-donnees.mjs) et pour l'Assistant (agent-compta-lecture.mjs). Aucune lecture propre, aucun écran : tout arrive en paramètre.
import { sortisParNet, netAvecBanque } from "./paiements-partenaire-calc.mjs";
import { moisVoisin } from "./releves-calc.mjs";
import { classeMoyen } from "./moyens-banque.mjs";
import { controler, cleOrpheline, empreinteOrpheline } from "./controles-compta-calc.mjs";
import * as C from "./comptabilite-calc.mjs";

// Une facture dont le dossier a été supprimé est une question (ou a déjà sa réponse « rien à faire ») : elle n'est plus aussi une étape.
export function regleeSelon(questions) {
  const reponses = new Map(((questions && questions.reponses) || []).map((r) => [`${r.entite_id}|${r.cle}`, r]));
  const demandees = new Set(((questions && questions.constats) || []).filter((c) => c.type === "facture_orpheline").map((c) => `${c.entite_id}|${c.fiches[0].cle}`));
  return (l) => C.sansService(l) && (demandees.has(`${l.entite_id}|${cleOrpheline(l)}`) || (reponses.get(`${l.entite_id}|${cleOrpheline(l)}`) || {}).empreinte === empreinteOrpheline(l));
}

// La liste de contrôle d'une entreprise. `a` : { id, onglets } ; `bilan` : { plusTard, nonVerifiable }, complété au passage.
export function etapesEntreprise({ a, cx, d, mois, ajd, questions = null, reglee = () => false, contexte, bilan = { plusTard: 0, nonVerifiable: null } }) {
  const illisible = (cle, erreur) => ({ cle, etat: "illisible", n: 0, montants: [], erreur });
  const db = cx.db;
  const devise = cx.devise();
  const ecartees = cx.dossiersAnnules();
  const base = { reservations: db.reservations, netDe: cx.netDe, ecartees, mois, devise, ajd };
  const a_ = (o) => a.onglets.includes(o);
  const etapes = [];
  for (const c of (d.comptes.valeur || []).filter((x) => x.compte.entite_id === a.id)) etapes.push(...C.etapesCompte({ compte: c.compte, d: c.valeur, mois, ajd }));
  if (cx.moduleActif("reservations")) etapes.push(C.etapeServices({ ...base, voitNets: cx.voitNets() }));
  if (a_("encaisser") && cx.peut("finances.voir") && !cx.modeTaxi()) etapes.push(C.etapeClients({ resumes: cx.resumes(), mois, devise }));
  if (a_("encaisser") && cx.voitNets() && cx.modeExcursions()) etapes.push(C.etapeCommissions(base));
  if (a_("du")) {
    const s = d.sortis.get(a.id) || {};
    const carte = sortisParNet(s.valeur || []);
    // Sans les sorties de la banque, un partenaire déjà payé paraîtrait encore dû.
    etapes.push(s.erreur ? illisible("du", s.erreur) : C.etapeDu({ ...base, netDe: (r) => netAvecBanque(cx.netDe(r), carte) }));
  }
  // Noté, et introuvable en banque : les questions le disent fiche par fiche. Si leur recherche a échoué, une étape le rappelle, sinon « Tout est fait »
  // s'afficherait au-dessus d'un trou.
  const g = passagesDe(d, [a.id], contexte).find((x) => x.devise === devise);
  if (g) {
    // Tant que des mouvements attendent une explication, l'argent est peut-être là : on ne dit pas « introuvable ».
    const verifiable = g.banque === "lue" && !g.manquants.length && !g.aExpliquer.entrees && !g.aExpliquer.sorties;
    const manque = questions && !questions.erreur ? { n: 0 } : C.etapeIntrouvables({ passages: [g.commission, g.net], mois, devise, verifiable });
    if (manque.n) etapes.push(manque);
    if (manque.plusTard) bilan.plusTard += manque.plusTard;
    if (!verifiable && !["sans", "sans_compte"].includes(g.banque)) bilan.nonVerifiable ||= g.banque;
  }
  const sansDate = C.etapeSansDate({ ...base, resumes: cx.peut("finances.voir") && !cx.modeTaxi() ? cx.resumes() : [], commissions: cx.voitNets() && cx.modeExcursions(), nets: a_("du") });
  if (sansDate.n) etapes.push(sansDate);
  const rel = d.releves.get(a.id);
  if (a_("fiduciaire")) {
    const responsable = cx.peut("fiduciaire.gerer");
    etapes.push(d.preparer.erreur ? illisible("factures", d.preparer.erreur) : C.etapeFactures({ preparer: (d.preparer.valeur || []).filter((l) => !reglee(l)), id: a.id, mois, devise, responsable, releves: rel && rel.valeur }));
    const dates = new Map(db.reservations.map((r) => [r.id, r.date_service]));
    if (d.factures.erreur) etapes.push(illisible("envoi", d.factures.erreur));
    else if (d.factures.valeur) etapes.push(C.etapeEnvoi({ factures: d.factures.valeur, id: a.id, mois, devise, dateService: (id) => dates.get(id) || null }));
  }
  if (rel) etapes.push(rel.erreur || !rel.valeur ? illisible("releves", rel.erreur) : C.etapeReleves({ releves: rel.valeur }));
  const sal = d.salaires.get(a.id);
  if (sal) etapes.push(sal.erreur || !sal.valeur ? illisible("salaires", sal.erreur) : C.etapeSalaires({ ...sal.valeur, mois }));
  return { id: a.id, nom: cx.nom(), devise, onglets: a.onglets, etapes, reste: C.resteAFaire(etapes).length, bouge: rel && rel.valeur ? C.bougeDepuisLEnvoi(rel.valeur) : [] };
}

// « Du service à la banque », devise par devise (voir comptabilite-donnees.mjs).
export function passagesDe(d, ids, contexte) {
  const parDevise = new Map();
  for (const a of d.acces.filter((x) => ids.includes(x.id))) {
    const cx = contexte(a.id);
    if (!cx.voitNets() || !cx.modeExcursions()) continue;
    const ecartees = cx.dossiersAnnules();
    const services = cx.db.reservations.map((r) => ({ reservation: r, net: cx.netDe(r), annule: r.statut === "annule" || ecartees.has(r.dossier_id) }));
    const g = parDevise.get(cx.devise()) || { devise: cx.devise(), ids: [], services: [] };
    g.ids.push(a.id);
    g.services.push(...services);
    parDevise.set(g.devise, g);
  }
  return [...parDevise.values()].map((g) => {
    const tous = (d.comptes.valeur || []).filter((c) => String(c.compte.devise || "").toUpperCase() === String(g.devise).toUpperCase());
    const comptes = tous.filter((c) => c.valeur && c.valeur.imp);
    // Ce qui empêche de conclure, compte par compte : pas lu, pas importé, importé avant la fin du mois.
    const manquants = tous.map((c) => ({ compte: c.compte, pourquoi: c.erreur || !c.valeur ? "illisible" : !c.valeur.imp ? "absent" : C.importPartiel(c.valeur.imp) ? "partiel" : null })).filter((x) => x.pourquoi);
    const fiches = new Set(g.services.map((s) => s.net && s.net.id));
    // Une part de ces entreprises dont la fiche n'existe plus, ou que la personne ne voit pas, compte aussi : l'argent est passé par la banque.
    const parts = comptes.length ? comptes.flatMap((c) => c.valeur.rapprochements.filter((r) => r.statut === "valide" && (fiches.has(r.cible_id) || (r.cible_id && g.ids.includes(r.cible_entite_id))))) : null;
    const lisible = !d.parts.erreur && d.cachees && !d.cachees.has(String(g.devise).toUpperCase());
    const toutes = new Map();
    for (const p of d.parts.valeur || []) toutes.set(`${p.cible}:${p.cible_id}`, (toutes.get(`${p.cible}:${p.cible_id}`) || 0) + Math.round(Number(p.montant) * 100));
    const classe = (moyen) => classeMoyen(moyen, g.devise, tous.map((c) => c.compte));
    const restants = comptes.flatMap((c) => c.valeur.mouvements.filter((m) => m.statut === "propose" || m.statut === "a_expliquer"));
    return {
      devise: g.devise,
      ids: g.ids,
      comptes: comptes.map((c) => c.compte),
      // « sans » : pas de Banque pour cette personne, il n'y a rien à comparer ni à réclamer.
      // « droits » : un compte de cette devise peut exister sous une entreprise que la personne ne voit pas. Ni écart ni « introuvable ».
      banque: !d.banque ? "sans" : d.comptes.erreur || d.parts.erreur ? "illisible" : !d.cachees || d.cachees.has(String(g.devise).toUpperCase()) ? "droits" : comptes.length ? "lue" : manquants.some((x) => x.pourquoi === "illisible") ? "illisible" : tous.length ? "absente" : "sans_compte",
      manquants,
      aExpliquer: { entrees: restants.filter((m) => m.montant > 0).length, sorties: restants.filter((m) => m.montant < 0).length },
      commission: C.duServiceALaBanque({ sens: "commission", mois: d.mois, services: g.services, parts: lisible ? parts : null, toutes, classe }),
      net: C.duServiceALaBanque({ sens: "net", mois: d.mois, services: g.services, parts: lisible ? parts : null, toutes, classe }),
    };
  });
}

// Les questions du mois (controles-compta-calc.mjs) : de la fiche vers le mouvement. Le mois d'avant et les deux d'après sont lus quand leur relevé existe : un
// partenaire paie parfois des semaines après le service. Un compte pas importé ou pas lu ne fait poser aucune question, il se dit (`bloques`).
const AUCUNE = { constats: [], plusTard: [], bloques: [], repondues: [], garde: false, erreur: null, reponses: null };
// `s` : les lectures (le magasin de l'écran, ou la source de l'Assistant). `contexte(id)` : l'entreprise vue avec les droits de la personne.
export async function lireQuestions(d, s, contexte) {
  if (!d.tous.length || typeof s.comptaReponses !== "function") return AUCUNE;
  const tous = d.comptes.valeur || [];
  const org = (tous[0] || { compte: {} }).compte.organisation_id;
  const voisins = [moisVoisin(d.mois, -1), moisVoisin(d.mois, 1), moisVoisin(d.mois, 2)];
  const jour = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  try {
    if (d.comptes.erreur || d.parts.erreur) throw new Error(d.comptes.erreur || d.parts.erreur);
    const [comptes, parts, contreparties, disparues, reponses, paiements] = await Promise.all([
      Promise.all(tous.map(async ({ compte, valeur }) => {
        if (!valeur) return { ...compte, imports: [], mouvements: [], parts: [], rapproche: false, illisible: true };
        const gardes = valeur.imports.filter((i) => i.statut === "garde");
        const autres = await Promise.all(voisins.filter((m) => gardes.some((i) => i.periode === m)).map((m) => s.banqueMois(compte.id, m, [])));
        const mois = [valeur, ...autres];
        return { ...compte, imports: gardes, mouvements: mois.flatMap((x) => x.mouvements), parts: mois.flatMap((x) => x.rapprochements.filter((r) => r.statut !== "refuse")), rapproche: contexte(compte.entite_id).peut("banque.rapprocher") };
      })),
      org ? s.banquePartsFiches(org) : [],
      org ? s.banqueContreparties(org) : [],
      org ? s.banquePartsDisparues(org) : [],
      s.comptaReponses(d.tous.map((a) => a.id)),
      Promise.all(d.tous.filter((a) => tous.length && contexte(a.id).peut("finances.voir")).map((a) => s.paiementsPeriode({ entiteId: a.id, du: jour(`${d.mois}-01`, -14), au: jour(C.finDe(d.mois), 14) }))),
    ]);
    const lues = new Map([...parts, ...comptes.flatMap((c) => c.parts)].map((p) => [p.id, p]));
    const entreprises = d.tous.map((a) => {
      const cx = contexte(a.id);
      return { id: a.id, devise: cx.devise(), reglages: cx.reglages(), reservations: cx.voitNets() ? cx.db.reservations : [], netDe: cx.netDe, ecartees: cx.dossiersAnnules(), partenaires: cx.db.partenaires, peut: cx.peut };
    });
    const complets = paiements.flat().map((p) => {
      const cx = contexte(p.entite_id);
      const dossier = cx.dossierDe(p.dossier_id) || {};
      const client = cx.clientDe(dossier.client_id);
      return { ...p, devise: dossier.devise || "", client: client ? [client.prenom, client.nom].filter(Boolean).join(" ") : "", client_id: dossier.client_id || null };
    });
    const orphelines = (d.preparer.valeur || []).filter(C.sansService);
    const r = controler({ mois: d.mois, ajd: d.ajd, entreprises, paiements: complets, comptes, parts: [...lues.values()], disparues, contreparties, factures: d.factures.valeur || [], orphelines, reponses, cachees: d.cachees });
    const nom = new Map(comptes.map((c) => [c.id, c]));
    const montrees = (liste) => liste.filter((c) => d.acces.some((a) => a.id === c.entite_id));
    return { constats: montrees(r.constats), plusTard: montrees(r.plusTard), repondues: montrees(r.repondues), bloques: r.bloques.map((b) => ({ ...b, compte: nom.get(b.compte_id) })), garde: reponses !== null, erreur: null, reponses };
  } catch (err) {
    return { ...AUCUNE, erreur: err.message || String(err) };
  }
}
