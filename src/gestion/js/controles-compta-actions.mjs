// Exécuter une réponse à une question de la comptabilité, par les fonctions déjà là. Trois règles :
//   * la fiche s'écrit dans SON entreprise (contexteEntreprise(constat.entite_id)), et seulement si elle dit encore ce que la question disait ;
//   * un mouvement déjà expliqué se redécoupe dans l'ordre sûr : relire, vérifier que rien n'a changé, rouvrir, reclasser en plusieurs parts ; si la base refuse,
//     l'explication d'avant revient ;
//   * la banque d'abord, la fiche ensuite : jamais une commission « reçue par virement » sans son mouvement.
import { etat, appliquerLignes, annulerPaiementNets, relireNets, supprimer, chargerDossier } from "./etat.mjs";
import { contexteEntreprise } from "./contexte-entreprise.mjs";
import { VALEURS_ANNULATION } from "./encaisser-calc.mjs";
import { ligneAPayer, vuPourAnnuler } from "./paiements-partenaire-calc.mjs";
import { valeursSolution, partsVues, memesParts, empreinteAttendue, cleFiche, ATTENTE } from "./controles-compta-calc.mjs";
import { refusLisible } from "./banque-fiches.mjs";
import { tr } from "./i18n.mjs";

const change = () => Object.assign(new Error(tr("Cette fiche ou ce mouvement vient de changer : rien n'a été enregistré. Les questions se relisent.")), { perime: true });
const cle = (c) => cleFiche({ cible: c.cible, id: c.fiche_id });
const dans = (ajd, n) => new Date(Date.parse(`${ajd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// La ligne privée de la fiche, relue en base, et la preuve qu'elle n'a pas bougé depuis la question.
async function ficheLue(constat) {
  const cx = contexteEntreprise(constat.entite_id);
  await relireNets([constat.reservation_id]);
  const n = cx.db.reservations_nets.find((x) => x.id === constat.fiche_id);
  const [centimes, attendu, date, moyen] = constat.empreinte.split("|");
  const c2 = (x) => Math.round((Number(x) || 0) * 100);
  const vu = n && (constat.cible === "commission" ? [c2(n.commission_recue), c2(n.commission_prevue), (c2(n.commission_recue) && (n.commission_recue_le || n.commission_partielle_le)) || "", (c2(n.commission_recue) && n.commission_recue_moyen) || ""] : [c2(n.net_paye), c2(n.net_prevu), date, moyen]);
  if (!vu || vu[0] !== Number(centimes) || vu[1] !== Number(attendu) || vu[2] !== date || vu[3] !== moyen) throw change();
  return n;
}
// Écrit sur la commission si elle est encore telle que lue (modifierNetSi : condition en base sur les montants et la date).
const ecrireCommission = (n, valeurs) =>
  appliquerLignes(async () => {
    const x = await etat.store.modifierNetSi(n.id, valeurs, n).catch((err) => {
      throw err.conflit ? change() : err;
    });
    return { resultat: x, lignes: { reservations_nets: [x] } };
  });

async function rattacher(constat, solution) {
  const s = etat.store;
  const n = constat.cible === "paiement" ? null : await ficheLue(constat);
  const lire = async () => {
    const d = await s.banqueMois(solution.compte_id, solution.periode, []);
    return { m: d.mouvements.find((x) => x.id === solution.mouvement_id), valides: d.rapprochements.filter((r) => r.mouvement_id === solution.mouvement_id && r.statut === "valide") };
  };
  const { m, valides } = await lire();
  if (!m || m.masque || m.statut === "ignore" || !memesParts(partsVues(valides), solution.avant)) throw change();
  const classer = (parts) => s.banqueRpc("banque_classer", { p_mouvement: solution.mouvement_id, p_parts: parts });
  if (solution.rouvrir) await s.banqueRpc("banque_rouvrir", { p_mouvement: solution.mouvement_id });
  try {
    await classer(solution.parts);
  } catch (err) {
    // La réponse a pu se perdre après l'enregistrement : on relit avant de défaire quoi que ce soit.
    const apres = await lire().catch(() => null);
    const voulu = solution.rouvrir ? solution.parts : [...solution.avant, ...solution.parts];
    if (!apres) throw new Error(tr("La connexion a coupé pendant l'enregistrement : vérifiez ce mouvement dans Banque avant de recommencer."));
    if (!memesParts(partsVues(apres.valides), voulu)) {
      const raison = tr(refusLisible(err.message || String(err)));
      if (solution.rouvrir && solution.avant.length && !apres.valides.length)
        await classer(solution.avant).catch(() => {
          throw new Error(tr("{raison} L'ancienne explication du mouvement n'a pas pu être remise : expliquez-le dans Banque.", { raison }));
        });
      throw new Error(raison);
    }
  }
  const valeurs = valeursSolution(solution, constat);
  if (!valeurs) return;
  if (constat.cible === "paiement") return void (await contexteEntreprise(constat.entite_id).modifier("paiements", constat.fiche_id, valeurs));
  await ecrireCommission(n, valeurs).catch((err) => {
    throw new Error(tr("Le mouvement est rattaché, mais la fiche n'a pas pu être complétée : {message}", { message: err.message }));
  });
}

// `saisie` : { moyen, date, montant, motif } quand la personne complète. `ajd` : le jour de l'organisation.
export async function executer(constat, solution, { saisie = {}, ajd, garde = true } = {}) {
  const cx = contexteEntreprise(constat.entite_id);
  if (!cx.accessible()) throw change();
  const repondre = (x) => etat.store.comptaRepondre({ entite_id: constat.entite_id, cle: cle(constat), empreinte: constat.empreinte, jusqua: null, motif: "", ...x });
  switch (solution.code) {
    case "rattacher":
      return rattacher(constat, solution);
    case "autrement":
    case "moyen_especes":
    case "recu_especes":
    case "corriger_montant": {
      const valeurs = valeursSolution(solution, constat, saisie);
      if (constat.cible === "paiement") return void (await cx.modifier("paiements", constat.fiche_id, valeurs));
      return void (await ecrireCommission(await ficheLue(constat), valeurs));
    }
    case "pas_recu": {
      const n = await ficheLue(constat);
      await ecrireCommission(n, VALEURS_ANNULATION);
      // La commission redevient attendue : la question suivante (« rien n'est noté ») attend, elle ne remplace pas celle-ci dans la minute.
      if (garde && Number(n.commission_prevue) > 0) await repondre({ empreinte: empreinteAttendue(n.commission_prevue), reponse: "attendre", jusqua: dans(ajd, solution.jours || ATTENTE) });
      return;
    }
    case "pas_paye": {
      await ficheLue(constat);
      const r = cx.db.reservations.find((x) => x.id === constat.reservation_id);
      return void (await annulerPaiementNets([vuPourAnnuler(ligneAPayer(r, cx.netReservation(r)))]));
    }
    case "supprimer_paiement":
      await chargerDossier(constat.dossier_id);
      if (!etat.brut.paiements.some((p) => p.id === constat.fiche_id && p.entite_id === constat.entite_id)) throw change();
      return supprimer("paiements", constat.fiche_id);
    case "normal":
      return void (await repondre({ reponse: "normal", motif: String(saisie.motif || "").trim().slice(0, 300) }));
    case "attendre":
    case "relancer":
      return void (garde && (await repondre({ reponse: "attendre", jusqua: dans(ajd, solution.jours || ATTENTE) })));
    default:
      throw new Error(tr("Réponse inconnue"));
  }
}
