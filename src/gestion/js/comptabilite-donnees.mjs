// Les lectures de l'écran Comptabilité : tout part ensemble, une requête par compte ou par entreprise, jamais par ligne. Une lecture qui échoue
// ne fait pas tomber les autres : son étape se dit illisible, elle ne se dit jamais faite.
import { etat, organisationActiveId } from "./etat.mjs";
import { contexteEntreprise } from "./contexte-entreprise.mjs";
import { sortisParNet, netAvecBanque } from "./paiements-partenaire-calc.mjs";
import { relevesDuMois, moisVoisin } from "./releves-calc.mjs";
import { constats } from "./controles-compta-calc.mjs";
import * as C from "./comptabilite-calc.mjs";

// Les comptes bancaires de l'organisation que la personne voit, du plus ancien au plus récent. null : module pas encore installé.
export async function comptesDeLOrganisation() {
  const comptes = await etat.store.banqueComptes();
  const org = organisationActiveId();
  return comptes && comptes.filter((c) => c.actif && (!org || !c.organisation_id || c.organisation_id === org));
}

const essayer = async (f) => {
  try {
    return { valeur: await f(), erreur: null };
  } catch (err) {
    return { valeur: null, erreur: err.message || String(err) };
  }
};

// `banque` : la personne voit la Banque dans une entreprise au moins. Le filtre de l'écran ne compte pas : un compte rangé sous l'Agence reçoit les commissions
// d'Excursions.
export async function chargerMois({ acces, mois, ajd, banque = acces.some((a) => a.onglets.includes("banque")) }) {
  const s = etat.store;
  const avec = (onglet) => acces.filter((a) => a.onglets.includes(onglet));
  const parEntreprise = (liste, f) => Promise.all(liste.map(async (a) => [a.id, await essayer(() => f(a.id))])).then((l) => new Map(l));
  const [comptes, preparer, factures, releves, salaires, sortis] = await Promise.all([
    banque ? essayer(async () => Promise.all(((await comptesDeLOrganisation()) || []).map(async (compte) => ({ compte, ...(await essayer(() => s.banqueMois(compte.id, mois, []))) })))) : { valeur: [] },
    avec("fiduciaire").length ? essayer(() => s.fiduciaireAPreparer()) : { valeur: [] },
    avec("fiduciaire").length ? essayer(() => s.fiduciaireListe()) : { valeur: [] },
    parEntreprise(avec("releves"), async (id) => {
      const [versions, lignes] = await Promise.all([s.relevesListe(id, mois), s.releveLignes(id, mois)]);
      return versions === null ? null : relevesDuMois(lignes, versions);
    }),
    parEntreprise(avec("salaires"), async (id) => {
      const [employes, fiches] = await Promise.all([s.paieEmployes(id), s.paieFiches(id)]);
      return employes && fiches ? { employes, fiches } : null;
    }),
    parEntreprise(avec("du"), (id) => (typeof s.banqueNetsSortis === "function" ? s.banqueNetsSortis(id) : [])),
  ]);
  return { mois, ajd, acces, banque, comptes, preparer, factures, releves, salaires, sortis };
}

// `[]` à banqueMois : les parts des autres relevés ne servent qu'à valider une proposition, le mois ne les lit pas.
// La clôture calculée : les comptes bancaires, puis chaque entreprise avec ses étapes.
export function cloture(d) {
  const { mois, ajd } = d;
  const illisible = (cle, erreur) => ({ cle, etat: "illisible", n: 0, montants: [], erreur });
  const entreprises = d.acces.map((a) => {
    const cx = contexteEntreprise(a.id);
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
    const sansDate = C.etapeSansDate({ ...base, resumes: cx.peut("finances.voir") && !cx.modeTaxi() ? cx.resumes() : [], commissions: cx.voitNets() && cx.modeExcursions(), nets: a_("du") });
    if (sansDate.n) etapes.push(sansDate);
    const rel = d.releves.get(a.id);
    if (a_("fiduciaire")) {
      const responsable = cx.peut("fiduciaire.gerer");
      etapes.push(d.preparer.erreur ? illisible("factures", d.preparer.erreur) : C.etapeFactures({ preparer: d.preparer.valeur, id: a.id, mois, devise, responsable, releves: rel && rel.valeur }));
      const dates = new Map(db.reservations.map((r) => [r.id, r.date_service]));
      if (d.factures.erreur) etapes.push(illisible("envoi", d.factures.erreur));
      else if (d.factures.valeur) etapes.push(C.etapeEnvoi({ factures: d.factures.valeur, id: a.id, mois, devise, dateService: (id) => dates.get(id) || null }));
    }
    if (rel) etapes.push(rel.erreur || !rel.valeur ? illisible("releves", rel.erreur) : C.etapeReleves({ releves: rel.valeur }));
    const sal = d.salaires.get(a.id);
    if (sal) etapes.push(sal.erreur || !sal.valeur ? illisible("salaires", sal.erreur) : C.etapeSalaires({ ...sal.valeur, mois }));
    return { id: a.id, nom: cx.nom(), devise, onglets: a.onglets, etapes, reste: C.resteAFaire(etapes).length, bouge: rel && rel.valeur ? C.bougeDepuisLEnvoi(rel.valeur) : [] };
  });
  // Une lecture des comptes qui échoue se dit sur les entreprises qui ont la Banque.
  if (d.comptes.erreur) for (const e of entreprises) if (e.onglets.includes("banque")) e.etapes.unshift(illisible("import", d.comptes.erreur)), e.reste++;
  return { mois, ajd, fini: ajd > C.finDe(mois), entreprises, reste: entreprises.reduce((s, e) => s + e.reste, 0) };
}

// « Du service à la banque », devise par devise, pour les entreprises choisies où la personne voit les nets. Les parts de la banque sont celles de
// tous les comptes de la devise : un compte ouvert sous une entreprise reçoit les commissions d'une autre.
export function recoupements(d, ids) {
  const parDevise = new Map();
  for (const a of d.acces.filter((x) => ids.includes(x.id))) {
    const cx = contexteEntreprise(a.id);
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
    const restants = comptes.flatMap((c) => c.valeur.mouvements.filter((m) => m.statut === "propose" || m.statut === "a_expliquer"));
    return {
      devise: g.devise,
      ids: g.ids,
      comptes: comptes.map((c) => c.compte),
      // « sans » : pas de Banque pour cette personne, il n'y a rien à comparer ni à réclamer.
      banque: !d.banque ? "sans" : d.comptes.erreur ? "illisible" : comptes.length ? "lue" : manquants.some((x) => x.pourquoi === "illisible") ? "illisible" : tous.length ? "absente" : "sans_compte",
      manquants,
      aExpliquer: { entrees: restants.filter((m) => m.montant > 0).length, sorties: restants.filter((m) => m.montant < 0).length },
      commission: C.duServiceALaBanque({ sens: "commission", mois: d.mois, services: g.services, parts }),
      net: C.duServiceALaBanque({ sens: "net", mois: d.mois, services: g.services, parts }),
    };
  }).filter((g) => g.commission.prevu || g.commission.total || g.commission.banque || g.net.prevu || g.net.total || g.net.banque);
}

// Les questions du mois (controles-compta-calc.mjs) : de la fiche vers le mouvement. Le mois d'avant et celui d'après sont lus quand leur relevé existe, un
// virement passe d'un mois à l'autre. Sans compte lisible, il n'y a rien à comparer. Une lecture en échec ne fait poser aucune question.
export async function chargerQuestions(d) {
  const s = etat.store;
  const lus = (d.comptes.valeur || []).filter((c) => c.valeur);
  const acces = d.acces.filter((a) => a.onglets.includes("encaisser") || a.onglets.includes("du"));
  if (!lus.length || !acces.length || typeof s.banquePartsFiches !== "function") return { constats: [], garde: false, erreur: null };
  const voisins = [moisVoisin(d.mois, -1), moisVoisin(d.mois, 1)];
  const jour = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  try {
    const [comptes, parts, reponses, paiements, factures] = await Promise.all([
      Promise.all(lus.map(async ({ compte, valeur }) => {
        const gardes = valeur.imports.filter((i) => i.statut === "garde");
        const autres = await Promise.all(voisins.filter((m) => gardes.some((i) => i.periode === m)).map((m) => s.banqueMois(compte.id, m, [])));
        const mois = [valeur, ...autres];
        return { ...compte, imports: gardes, mouvements: mois.flatMap((x) => x.mouvements), parts: mois.flatMap((x) => x.rapprochements.filter((r) => r.statut === "valide")), rapproche: contexteEntreprise(compte.entite_id).peut("banque.rapprocher") };
      })),
      s.banquePartsFiches(lus[0].compte.organisation_id),
      s.comptaReponses(acces.map((a) => a.id)),
      Promise.all(acces.filter((a) => contexteEntreprise(a.id).peut("finances.voir")).map((a) => s.paiementsPeriode({ entiteId: a.id, du: jour(`${d.mois}-01`, -3), au: jour(C.finDe(d.mois), 3) }))),
      d.factures.valeur || [],
    ]);
    const lues = new Map([...parts, ...comptes.flatMap((c) => c.parts)].map((p) => [p.id, p]));
    const entreprises = acces.map((a) => {
      const cx = contexteEntreprise(a.id);
      return { id: a.id, devise: cx.devise(), reglages: cx.reglages(), reservations: cx.voitNets() ? cx.db.reservations : [], netDe: cx.netDe, ecartees: cx.dossiersAnnules(), partenaires: cx.db.partenaires, peut: cx.peut };
    });
    const avecDevise = paiements.flat().map((p) => ({ ...p, devise: (contexteEntreprise(p.entite_id).dossierDe(p.dossier_id) || {}).devise || "" }));
    return { constats: constats({ mois: d.mois, ajd: d.ajd, entreprises, paiements: avecDevise, comptes, parts: [...lues.values()], factures, reponses }), garde: reponses !== null, erreur: null, paiements: avecDevise };
  } catch (err) {
    return { constats: [], garde: false, erreur: err.message || String(err) };
  }
}
