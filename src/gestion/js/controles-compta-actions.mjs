// Exécuter une réponse à une question de la comptabilité. Une réponse = UN appel (compta_repondre, migration 261) : les mouvements, les fiches et les réponses
// gardées s'écrivent ensemble ou pas du tout, et seulement si la base voit encore ce que la personne voyait. Seul « pas encore payé » passe par la fonction qui
// annule un paiement de partenaire (migration 236), avec sa propre garde sur le montant et les versements.
// Chaque fiche garde SON entreprise : rien ici ne lit celle du menu.
import { etat, appliquerLignes, annulerPaiementNets, chargerDossier, relireNets } from "./etat.mjs";
import { contexteEntreprise } from "./contexte-entreprise.mjs";
import { conflitPassager, reponsePerdue } from "./paiements-partenaire-calc.mjs";
import { valeursSolution, empreinteAttendue, empreinteAvecEcart, ATTENTE } from "./controles-compta-calc.mjs";
import { refusLisible } from "./banque-fiches.mjs";
import { avecReprise, RELEVE_OCCUPE } from "./banque-reprise.mjs";
import { tr } from "./i18n.mjs";

const change = () => Object.assign(new Error(tr("Cette fiche ou ce virement vient de changer : rien n'a été enregistré. Les questions se relisent.")), { perime: true });
const dans = (ajd, n) => new Date(Date.parse(`${ajd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// `saisie` : { moyen, date, montant, suite, motif_ecart, motif } quand la personne complète. `ajd` : le jour de l'organisation.
export async function executer(constat, solution, { saisie = {}, ajd, garde = true } = {}) {
  const cx = contexteEntreprise(constat.entite_id);
  if (!cx.accessible()) throw change();
  if (solution.code === "pas_paye") return annuler(constat);
  const envoi = preparer(constat, solution, { saisie, ajd, garde });
  if (!envoi.fiches.length && !envoi.reponses.length) return;
  const dossiers = constat.cible === "paiement" ? [...new Set(constat.fiches.map((f) => f.dossier_id))] : [];
  try {
    await appliquerLignes(async () => {
      // Interbloquée avec un autre geste : une réponse qui ne touche que des fiches se rejoue une fois (la base compare encore tout ce qui a été vu). Celle
      // qui touche un mouvement ne se rejoue jamais : les questions se relisent.
      const r = await avecReprise(() => etat.store.comptaRepondre(envoi), { rejouer: !envoi.mouvements.length });
      return { resultat: r, lignes: { reservations_nets: (r && r.nets) || [] } };
    });
  } catch (err) {
    const message = err.message || String(err);
    if (message.includes("compta_change")) throw change();
    if (err.relu) throw Object.assign(new Error(tr(RELEVE_OCCUPE)), { perime: true });
    if (conflitPassager(err)) throw new Error(tr("Un autre enregistrement touchait cette fiche au même moment. Rien n'a été enregistré : recommencez."));
    // La réponse s'est perdue en route : elle est passée en entier ou pas du tout. Les questions relues le diront.
    if (reponsePerdue(err)) throw Object.assign(new Error(tr("La connexion a coupé : la réponse est passée en entier, ou pas du tout. Les questions se relisent.")), { perime: true });
    throw new Error(tr(refusLisible(message)));
  }
  // Les paiements d'un dossier ne sont en mémoire qu'une fois le dossier lu en entier : sans cela, son total tomberait à zéro (RC-A06).
  for (const id of dossiers) await chargerDossier(id).catch(() => {});
}

export function preparer(constat, solution, { saisie = {}, ajd, garde = true }) {
  const parCle = new Map(constat.fiches.map((f) => [f.cle, f]));
  const valeurs = valeursSolution(solution, constat, saisie);
  if (!valeurs) throw new Error(tr("Dites si le reste viendra plus tard, ou pourquoi le montant est différent."));
  const fiche = (f, x = {}) => ({ cle: f.cle, vu: f.vu, rattache: f.rattache, ...x });
  const mouvements = (solution.mouvements || []).map((m) => ({ id: m.mouvement_id, vu: m.vu, parts: m.parts }));
  const visees = new Set([...valeurs.map((v) => v.cle), ...mouvements.flatMap((m) => m.parts.map((p) => `${p.cible}:${p.cible_id}`))]);
  const fiches = [...visees].map((cle) => fiche(parCle.get(cle), { valeurs: (valeurs.find((v) => v.cle === cle) || {}).valeurs }));
  const repondre = (f, x) => ({ entite_id: constat.entite_id, cle: f.cle, empreinte: f.empreinte, jusqua: null, motif: "", ...x });
  const reponses = [];
  switch (solution.code) {
    case "supprimer_paiement": {
      const f = constat.fiches[0];
      const a = constat.autre;
      return { mouvements: [], fiches: [fiche(f, { supprimer: true }), { cle: `paiement:${a.fiche_id}`, vu: a.vu, rattache: a.rattache }], reponses: [] };
    }
    case "rattacher":
      // L'écart de frais se garde avec la fiche telle qu'elle sera : la question « il manque 5 » ne revient pas.
      if (solution.ecart && garde) reponses.push(repondre(constat.fiches[0], { empreinte: empreinteAvecEcart(constat, solution), reponse: "normal", motif: `Frais ou arrondi : ${solution.ecart}` }));
      break;
    case "pas_recu":
      // La commission redevient attendue : la question suivante (« rien n'est noté ») attend, elle ne remplace pas celle-ci dans la minute.
      if (garde) reponses.push(repondre(constat.fiches[0], { empreinte: empreinteAttendue(solution.prevue), reponse: "attendre", jusqua: dans(ajd, solution.jours || ATTENTE) }));
      break;
    case "normal":
      reponses.push(...constat.fiches.map((f) => repondre(f, { reponse: "normal", motif: String(saisie.motif || solution.motif || "").trim().slice(0, 300) })));
      break;
    case "attendre":
    case "relancer":
      if (garde) reponses.push(...constat.fiches.map((f) => repondre(f, { reponse: "attendre", jusqua: dans(ajd, solution.jours || ATTENTE) })));
      break;
    default:
  }
  return { mouvements, fiches, reponses };
}

// Le paiement d'un partenaire s'annule tel qu'il a été vu : montant, versements et moyen. 600 annulés puis ressaisis en espèces ne partent pas (RC-A15).
async function annuler(constat) {
  const f = constat.fiches[0];
  if (!(await relireNets([f.reservation_id]))) throw new Error(tr("Ce service n'a pas pu être relu : rien n'a été enregistré. Réessayez."));
  const n = contexteEntreprise(constat.entite_id).db.reservations_nets.find((x) => x.id === f.fiche_id);
  if (!n || Number(n.net_paye) !== Number(f.vu.net_paye) || (n.paye_moyen || "") !== (f.vu.paye_moyen || "") || (n.paye_le || null) !== (f.vu.paye_le || null)) throw change();
  try {
    await annulerPaiementNets([{ reservation_id: f.reservation_id, vu: Number(f.vu.net_paye), lots: f.lots }]);
  } catch (err) {
    throw /a changé|autre paiement/i.test(err.message || "") ? change() : err;
  }
}
