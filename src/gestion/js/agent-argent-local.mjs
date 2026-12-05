// Démonstration : agent_argent (migration 263) sur les données du navigateur, mêmes contrôles, mêmes refus. L'argent passe par les fonctions de la
// démonstration qui imitent la base (netsPayer, netsAnnulerPaiement, netsTrancherSorties, comptaRepondre). Tout ou rien.
import { REFUS_BASE } from "./refus-paiement.mjs";
import { arrondi } from "./calc.mjs";

const TABLES = ["agent_cartes", "banque_mouvements", "banque_rapprochements", "banque_contreparties", "banque_depenses", "reservations_nets", "paiements", "dossiers", "comptabilite_reponses"];
const change = () => new Error("compta_change");
const egal = (a, b) => String(a ?? "") === String(b ?? "") || (a !== null && b !== null && a !== "" && b !== "" && Number(a) === Number(b));

function cibles(g) {
  const r = (x) => `r:${x.reservation_id}`;
  return new Set([
    ...[...(g.nets_annuler || []), ...((g.nets_payer || {}).lignes || []), ...(g.nets_creer || []), ...((g.net_banque || {}).nets || []), ...(g.trancher ? [g.trancher] : [])].map(r),
    ...(g.actifs || []).map((x) => `r:${x}`), ...(g.rouvrir || []).map((x) => `m:${x}`), ...((g.compta || {}).mouvements || []).map((x) => `m:${x.id}`),
    ...(g.net_banque ? [`m:${g.net_banque.mouvement.id}`] : []), ...((g.compta || {}).fiches || []).map((x) => `f:${x.cle}`),
    ...[...((g.compta || {}).reponses || []), ...(g.redemander || [])].map((x) => `q:${x.entite_id}:${x.cle}`), ...(g.paiement ? [`p:${g.paiement.id}:${g.paiement.dossier_id}`] : []),
  ]);
}

export async function agentArgentLocal(data, { carte: c, utilisateur, droit, ajd, sauve, store }, p_geste, p_defaire) {
  if (!c || c.genre !== "argent") return { ok: false, raison: "introuvable" };
  if (p_geste ? c.statut === "validee" && c.resultat : c.resultat && c.resultat.defait_le) return { ok: true, deja: true, resultat: structuredClone(c.resultat), nets: [], dossiers: [] };
  if (p_geste) {
    if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
    if (!c.prise_le || c.prise_par !== utilisateur.user_id) return { ok: false, raison: c.prise_le ? "reprise" : "libre", par: c.prise_par || null };
  } else if (c.statut !== "validee" || !c.resultat) return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
  // Ce qui servira à annuler ne vise que ce que la carte écrit (agent_argent_cibles, migration 263).
  if (p_geste && p_defaire && [...cibles(p_defaire)].some((x) => !cibles(p_geste).has(x))) throw new Error("Réponse invalide");
  const g = p_geste || c.resultat.defaire;
  if (!g) return { ok: false, raison: "ecran" };
  const avant = TABLES.map((t) => [t, structuredClone(data[t] || [])]);
  const rattache = (cible, id) => arrondi((data.banque_rapprochements || []).filter((r) => r.cible === cible && r.cible_id === id && r.statut === "valide").reduce((s, r) => s + Number(r.montant), 0));
  const netDe = (res) => data.reservations_nets.find((n) => n.reservation_id === res);
  const nets = [];
  const dossiers = [];
  try {
    for (const id of g.actifs || []) {
      const r = data.reservations.find((x) => x.id === id);
      const d = r && data.dossiers.find((x) => x.id === r.dossier_id);
      if (!r || !d || r.statut === "annule" || !r.paye_sur_place || d.annule) throw change();
    }
    for (const x of g.nets_creer || []) {
      const r = data.reservations.find((y) => y.id === x.reservation_id);
      if (!r || netDe(r.id)) throw change();
      if (!droit(r.entite_id, "partenaires.nets") || !droit(r.entite_id, "dossiers.ecrire")) throw new Error("Droit « partenaires.nets » manquant");
      data.reservations_nets.push({ id: x.id, entite_id: r.entite_id, reservation_id: r.id, net_prevu: null, net_paye: null, paye_le: null, commission_prevue: null, commission_recue: null, commission_recue_le: null, net_prevu_auto: null, commission_prevue_auto: null });
    }
    for (const id of g.rouvrir || []) {
      const siennes = data.banque_rapprochements.filter((r) => r.mouvement_id === id && r.statut === "valide");
      const posees = ((c.resultat || {}).parts || []).filter((p) => p.mouvement === id).map((p) => p.cible_id);
      if (!posees.length || [...new Set(siennes.map((r) => r.cible_id))].sort().join() !== posees.sort().join()) throw change();
      // La démonstration ne suit pas la migration 255 : le versement écrit par la carte se retire ici.
      for (const r of siennes.filter((x) => x.cible === "net")) {
        const n = data.reservations_nets.find((x) => x.id === r.cible_id);
        if (n) Object.assign(n, { net_paye: null, paye_le: null, paye_moyen: null, paye_note: null, paye_lot: null, paye_versements: null });
      }
      await store.banqueRpc("banque_rouvrir", { p_mouvement: id });
    }
    if (g.nets_annuler) {
      if (g.nets_annuler.some((x) => arrondi(Number((netDe(x.reservation_id) || {}).net_paye) || 0) !== arrondi(Number(x.vu)))) throw change();
      const lus = await store.netsAnnulerPaiement(g.nets_annuler);
      if (lus.some((n) => arrondi(Number(n.net_paye) || 0) >= arrondi(Number(g.nets_annuler.find((x) => x.reservation_id === n.reservation_id).vu)))) throw change();
      nets.push(...lus);
    }
    if (g.nets_payer) nets.push(...(await store.netsPayer(g.nets_payer)));
    if (g.trancher) nets.push(...(await store.netsTrancherSorties(g.trancher)));
    if (g.net_banque) {
      for (const x of g.net_banque.nets) if (!netDe(x.reservation_id) || arrondi(Number(netDe(x.reservation_id).net_paye) || 0) !== arrondi(Number(x.vu)) || rattache("net", netDe(x.reservation_id).id)) throw change();
      const m = g.net_banque.mouvement;
      store.redecouper({ p_mouvement: m.id, p_vu: m.vu, p_parts: m.parts });
      const jour = data.banque_mouvements.find((x) => x.id === m.id).date;
      for (const x of g.net_banque.nets) nets.push(Object.assign(netDe(x.reservation_id), { net_paye: x.montant, paye_le: jour, paye_moyen: "@banque", paye_note: null, paye_lot: c.id, paye_versements: [{ date: jour, montant: x.montant, moyen: "@banque", note: null, lot: c.id }] }));
    }
    if (g.paiement) {
      const x = g.paiement;
      const v = x.valeurs || {};
      const d = data.dossiers.find((y) => y.id === x.dossier_id);
      if (!d) throw change();
      for (const k of ["dossiers.ecrire", "finances.voir", "paiements.ecrire"]) if (!droit(d.entite_id, k)) throw new Error(`Droit « ${k} » manquant`);
      if (v.date > ajd) throw new Error(REFUS_BASE.futur);
      const siens = data.paiements.filter((p) => p.dossier_id === d.id);
      const recu = arrondi(siens.reduce((s, p) => s + Number(p.montant), 0));
      if (x.action === "noter") {
        const resume = await store.resumeDossier(d.id);
        if (d.annule || recu !== arrondi(x.vu.recu) || siens.length !== x.vu.nombre || arrondi(Number((resume || {}).total) || 0) !== arrondi(x.vu.total)) throw change();
        data.paiements.push({ id: x.id, entite_id: d.entite_id, dossier_id: d.id, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), note: "", ...v });
        if (x.accepte && !d.accepte_le) d.accepte_le = x.accepte;
      } else {
        const p = siens.find((y) => y.id === x.id);
        if (!p || !["montant", "date", "moyen"].every((k) => egal(p[k], x.vu[k]))) throw change();
        if (rattache("paiement", p.id) > (x.action === "corriger" ? arrondi(v.montant) : 0)) throw new Error(REFUS_BASE.rapproche);
        if (x.action === "corriger") Object.assign(p, { date: v.date, montant: v.montant, moyen: v.moyen || "" });
        else {
          data.paiements = data.paiements.filter((y) => y !== p);
          if (x.accepte && d.accepte_le === x.accepte && !data.paiements.some((y) => y.dossier_id === d.id && y.created_at > p.created_at)) d.accepte_le = null;
        }
      }
      dossiers.push(d.id);
    }
    if (g.compta) {
      const fiches = g.compta.fiches.map((f) => {
        for (const k of ["commission_recue_le", "commission_partielle_le"]) if ((f.valeurs || {})[k] > ajd) throw new Error(REFUS_BASE.futur);
        const [cible, id] = f.cle.split(":");
        return "rattache" in f ? f : { ...f, rattache: rattache(cible, id) };
      });
      const r = await store.comptaRepondre({ ...g.compta, fiches });
      for (const n of r.nets) if (fiches.some((f) => f.cle === `commission:${n.id}` && "commission_recue" in (f.valeurs || {})) && (Number(n.commission_recue) || 0) < rattache("commission", n.id)) throw new Error(REFUS_BASE.rapproche);
      nets.push(...r.nets);
    }
    for (const x of g.redemander || []) if (!(data.comptabilite_reponses || []).some((y) => y.entite_id === x.entite_id && y.cle === x.cle && y.reponse === x.reponse && y.empreinte === x.empreinte && (y.jusqua || null) === (x.jusqua || null) && y.cree_par === c.decide_par)) throw change();
    for (const x of g.redemander || []) await store.comptaRedemander(x.entite_id, x.cle);
    const carte = data.agent_cartes.find((x) => x.id === c.id);
    const maintenant = new Date().toISOString();
    if (p_geste) {
      const parts = [...(g.net_banque ? [g.net_banque.mouvement] : []), ...((g.compta || {}).mouvements || [])].flatMap((m) => [...new Set(m.parts.map((p) => p.cible_id))].map((cible_id) => ({ mouvement: m.id, cible_id })));
      Object.assign(carte, { statut: "validee", decide_le: maintenant, decide_par: utilisateur.user_id, resultat: { fait_le: maintenant, defaire: p_defaire, parts } });
    } else carte.resultat = { ...carte.resultat, defait_le: maintenant, defait_par: utilisateur.user_id };
    sauve();
    return { ok: true, ...(p_geste ? {} : { defait: true }), resultat: structuredClone(carte.resultat), nets: structuredClone(nets), dossiers };
  } catch (err) {
    for (const [t, lignes] of avant) data[t] = lignes;
    sauve();
    throw err;
  }
}
