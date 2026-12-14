// Corriger ses erreurs en démonstration (14.12.2026) : les mêmes règles que les migrations 340 à 343 (corbeille du catalogue, déplacer et
// copier, fusionner, modifier en lot). Les refus portent les mêmes codes que la base.
import { permissionsDans } from "./droits.mjs";
import { fusionFiches, fusionPrive } from "./fusion-partenaires-calc.mjs";

const clone = (x) => structuredClone(x);
const uniques = (l) => [...new Set(l)];
const refus = (code) => Object.assign(new Error(code), { code: "42501" });
const bloc = (code, n) => (n === undefined ? { code } : { code, n });
const JOURS = 90;
// Ce que la base garde pour « Annuler » la suppression d'un service ou d'un client reste reprenable cinq minutes.
const REPRISE = 5 * 60000;
const NETS_PREVUS = ["net_prevu", "net_prevu_auto", "commission_prevue", "commission_prevue_auto"];

export function methodesCorrections({ data, remplacer, sauve, uid, contexte, journaliser, utilisateur, remplirNets = () => {} }) {
  const d = () => data();
  const droit = (e, c) => permissionsDans(contexte(), e).includes(c);
  const org = (e) => (d().entites.find((x) => x.id === e) || {}).organisation_id;
  const trash = () => (d().corbeille_catalogue ||= []);
  const de = (table, pid) => (d()[table] || []).filter((x) => x.partenaire_id === pid);
  const nets = (table, cle, ids) => (d()[table] || []).filter((n) => ids.has(n[cle]));
  const retirer = (table, ids) => (d()[table] = (d()[table] || []).filter((x) => !ids.has(x.id)));
  const reglagesDe = (e) => d().reglages[e] || {};
  const prive = (pid) => (d().partenaires_prives || []).find((x) => x.partenaire_id === pid) || null;

  // ---- Corbeille --------------------------------------------------------------------------------------------------
  const netDe = (rid) => (d().reservations_nets || []).find((n) => n.reservation_id === rid) || null;
  // Les services des dossiers supprimés (la corbeille des dossiers de la base) : ils bloquent un déplacement et se relient comme les autres.
  const enCorbeille = (e) => {
    const limite = Date.now() - JOURS * 86400000;
    return (d().corbeille_services || []).filter((x) => x.entite_id === e && x.supprime_le > limite);
  };

  // Comme services_lies (migration 340) : ce qui utilise ce qui part, avec ses liens et son net.
  function servicesLies(e, partenaire, prestations, trajets) {
    const vise = (r) => (partenaire && r.partenaire_id === partenaire) || prestations.has(r.prestation_id) || trajets.has(r.trajet_id);
    return [...(d().reservations || []).map((r) => [r, netDe(r.id)]), ...enCorbeille(e).map((x) => [x.reservation, x.nets])]
      .filter(([r]) => vise(r))
      .map(([r, n]) => ({ id: r.id, partenaire_id: partenaire && r.partenaire_id === partenaire ? partenaire : null, prestation_id: prestations.has(r.prestation_id) ? r.prestation_id : null, trajet_id: trajets.has(r.trajet_id) ? r.trajet_id : null, nets: clone(n) }));
  }

  // La suppression vide le lien du service : comme en base, le net calculé suit (un net saisi ou payé reste).
  function delier(concerne) {
    for (const r of d().reservations || []) {
      const champs = concerne(r);
      if (!champs.length) continue;
      const avant = clone(r);
      for (const k of champs) r[k] = null;
      remplirNets(r, avant);
    }
  }

  // Comme relier_services : les liens et le net prévu reviennent là où rien d'autre n'a été choisi ni saisi depuis.
  function relierServices(e, services) {
    const la = (table, id) => (id && d()[table].some((x) => x.id === id && x.entite_id === e) ? id : null);
    for (const s of services || []) {
      const liens = { partenaire_id: la("partenaires", s.partenaire_id), prestation_id: la("prestations", s.prestation_id), trajet_id: la("trajets", s.trajet_id) };
      const champs = Object.keys(liens).filter((k) => liens[k]);
      if (!champs.length) continue;
      const r = (d().reservations || []).find((x) => x.id === s.id && x.entite_id === e);
      if (!r) {
        for (const x of enCorbeille(e)) if (x.reservation.id === s.id) for (const k of champs) x.reservation[k] ||= liens[k];
        continue;
      }
      if (champs.every((k) => r[k])) continue;
      const net = clone(netDe(r.id));
      const avant = clone(r);
      for (const k of champs) r[k] ||= liens[k];
      remplirNets(r, avant);
      const apres = netDe(r.id);
      if (!net && !s.nets) {
        d().reservations_nets = d().reservations_nets.filter((n) => n.reservation_id !== r.id);
        continue;
      }
      if (!apres) {
        if (s.nets) d().reservations_nets.push(clone(s.nets));
        continue;
      }
      if (net) for (const k of NETS_PREVUS) apres[k] = net[k];
      if (!s.nets || !champs.every((k) => r[k] === liens[k])) continue;
      const libre = (valeur, paye, date) => !net || ((net[paye] ?? null) === null && !net[date] && ((net[valeur] ?? null) === null || net[valeur] === net[`${valeur}_auto`]));
      for (const [valeur, paye, date] of [["net_prevu", "net_paye", "paye_le"], ["commission_prevue", "commission_recue", "commission_recue_le"]])
        if (libre(valeur, paye, date)) for (const k of [valeur, `${valeur}_auto`]) apres[k] = s.nets[k];
    }
  }

  // ---- « Annuler » la suppression d'un service ou d'un client (ce que la base efface avec eux) ----------------------
  const retraits = () => (d().retraits = (d().retraits || []).filter((x) => x.le > Date.now() - REPRISE));
  // Toute suppression oublie les instantanés d'avant de cette ligne (retraits() a déjà écarté les expirés).
  const oublier = (table, id) => (d().retraits = retraits().filter((x) => x.table !== table || x.id !== id));
  const etatNets = (id) => JSON.stringify((d().reservations_nets || []).filter((n) => n.reservation_id === id));
  // Comme temoigner_retrait : l'état de la ligne remise est noté ; la base voit toute réécriture (xmin), la démo l'apprend par ligneChangee.
  function temoinRetrait(table, id) {
    if (table === "reservations") for (const x of retraits()) if (x.table === table && x.id === id && x.temoin === undefined) x.temoin = etatNets(id);
  }
  const ligneChangee = (id) => {
    for (const x of d().retraits || []) if (x.table === "reservations" && x.id === id && x.temoin !== undefined) x.temoin = null;
  };
  const retrouver = (table, id) => {
    const x = retraits().find((y) => y.table === table && y.id === id);
    if (x) d().retraits = d().retraits.filter((y) => y !== x);
    return x;
  };
  function retirerService(r) {
    const nets = (d().reservations_nets || []).filter((n) => n.reservation_id === r.id);
    d().reservations_nets = (d().reservations_nets || []).filter((n) => n.reservation_id !== r.id);
    oublier("reservations", r.id);
    if (nets.length) retraits().push({ table: "reservations", id: r.id, le: Date.now(), cle: cleService(r), nets: clone(nets) });
  }
  const cleService = (r) => JSON.stringify([r.dossier_id, r.partenaire_id || null, r.prestation_id || null, r.trajet_id || null]);
  // Comme rendre_retrait : seulement quand « Annuler » a recréé la ligne.
  function rendreRetrait(id) {
    const r = (d().reservations || []).find((x) => x.id === id);
    if (r) {
      const x = retrouver("reservations", id);
      if (!x || x.cle !== cleService(r)) return false;
      if (x.temoin !== etatNets(id)) throw new Error("corbeille:change");
      d().reservations_nets = [...(d().reservations_nets || []).filter((n) => n.reservation_id !== id), ...x.nets];
      return true;
    }
    const c = (d().clients || []).find((x) => x.id === id);
    return !!c && rendreClient(c);
  }
  // Un dossier supprimé garde ses services à part (rien d'autre n'est restaurable en démonstration).
  function garderDossier(dossierId) {
    const limite = Date.now() - JOURS * 86400000;
    d().corbeille_services = [
      ...(d().corbeille_services || []).filter((x) => x.supprime_le > limite),
      ...(d().reservations || []).filter((r) => r.dossier_id === dossierId).map((r) => ({ entite_id: r.entite_id, supprime_le: Date.now(), reservation: clone(r), nets: clone(netDe(r.id)) })),
    ];
  }
  // Avant memoireLocale().clientSupprime : la mémoire et son journal sont copiés, les liens notés puis vidés (on delete set null).
  function retirerClient(id) {
    const siens = (table) => (d()[table] || []).filter((x) => x.client_id === id);
    const garde = { table: "clients", id, le: Date.now(), memoire: clone(siens("agent_memoire")), journal: clone(siens("agent_memoire_journal")), conversations: siens("whatsapp_conversations").map((x) => x.id), contreparties: siens("banque_contreparties").map((x) => x.id) };
    for (const t of ["whatsapp_conversations", "banque_contreparties"]) for (const x of siens(t)) x.client_id = null;
    oublier("clients", id);
    if (garde.memoire.length || garde.journal.length || garde.conversations.length || garde.contreparties.length) retraits().push(garde);
  }
  function rendreClient(c) {
    const x = retrouver("clients", c.id);
    if (!x) return false;
    (d().agent_memoire ||= []).push(...x.memoire);
    (d().agent_memoire_journal ||= []).push(...x.journal);
    for (const [table, ids] of [["whatsapp_conversations", x.conversations], ["banque_contreparties", x.contreparties]])
      for (const y of d()[table] || []) if (ids.includes(y.id) && !y.client_id) y.client_id = c.id;
    return true;
  }

  // Comme le déclencheur archiver_catalogue, avec les cascades de la base. La ligne elle-même est retirée par l'appelant.
  function archiver(table, ligne) {
    const x = {};
    if (table === "partenaires") {
      const prest = de("prestations", ligne.id);
      const traj = de("trajets", ligne.id);
      const ip = new Set(prest.map((p) => p.id));
      const it = new Set(traj.map((t) => t.id));
      Object.assign(x, {
        partenaires_prives: de("partenaires_prives", ligne.id),
        prestations: prest,
        prestations_nets: nets("prestations_nets", "prestation_id", ip),
        trajets: traj,
        trajets_nets: nets("trajets_nets", "trajet_id", it),
        partenaires_acces: de("partenaires_acces", ligne.id),
        services: servicesLies(ligne.entite_id, ligne.id, ip, it),
        relier: {
          taches: de("taches", ligne.id).map((t) => t.id),
          conversations: de("whatsapp_conversations", ligne.id).map((t) => t.id),
          apporteurs: (d().dossiers || []).filter((t) => t.apporteur_id === ligne.id).map((t) => t.id),
          contreparties: de("banque_contreparties", ligne.id).map((t) => t.id),
        },
      });
      const copie = clone(x);
      for (const t of ["prestations", "trajets"]) retirer(t, t === "prestations" ? ip : it);
      d().prestations_nets = (d().prestations_nets || []).filter((n) => !ip.has(n.prestation_id));
      d().trajets_nets = (d().trajets_nets || []).filter((n) => !it.has(n.trajet_id));
      for (const t of ["partenaires_prives", "partenaires_acces"]) d()[t] = (d()[t] || []).filter((y) => y.partenaire_id !== ligne.id);
      for (const t of de("taches", ligne.id)) t.partenaire_id = null;
      delier((r) => [r.partenaire_id === ligne.id && "partenaire_id", ip.has(r.prestation_id) && "prestation_id", it.has(r.trajet_id) && "trajet_id"].filter(Boolean));
      for (const c of d().banque_contreparties || []) if (c.partenaire_id === ligne.id) c.partenaire_id = null;
      return poser(table, ligne, copie);
    }
    if (table === "prestations") {
      x.prestations_nets = nets("prestations_nets", "prestation_id", new Set([ligne.id]));
      x.options_de_moi = (d().prestations || []).filter((p) => (p.option_de || []).includes(ligne.id)).map((p) => p.id);
      x.services = servicesLies(ligne.entite_id, null, new Set([ligne.id]), new Set());
      const copie = clone(x);
      for (const p of d().prestations) if ((p.option_de || []).includes(ligne.id)) p.option_de = p.option_de.filter((i) => i !== ligne.id);
      d().prestations_nets = d().prestations_nets.filter((n) => n.prestation_id !== ligne.id);
      delier((r) => (r.prestation_id === ligne.id ? ["prestation_id"] : []));
      return poser(table, ligne, copie);
    }
    x.trajets_nets = nets("trajets_nets", "trajet_id", new Set([ligne.id]));
    x.services = servicesLies(ligne.entite_id, null, new Set(), new Set([ligne.id]));
    const copie = clone(x);
    d().trajets_nets = d().trajets_nets.filter((n) => n.trajet_id !== ligne.id);
    delier((r) => (r.trajet_id === ligne.id ? ["trajet_id"] : []));
    return poser(table, ligne, copie);
  }
  function poser(table, ligne, liees) {
    const entree = { id: uid(), entite_id: ligne.entite_id, table_name: table, ligne: clone(ligne), liees, supprime_par: utilisateur().user_id, supprime_le: new Date().toISOString() };
    const limite = Date.now() - JOURS * 86400000;
    d().corbeille_catalogue = [entree, ...trash().filter((c) => Date.parse(c.supprime_le) > limite)];
    return entree;
  }

  // Les liens d'option qui restent permis (migration 130) : même partenaire, même entreprise, vers un service qui n'est pas une option.
  function remettreOptions(liens) {
    for (const [id, ids] of Object.entries(liens)) {
      const a = d().prestations.find((p) => p.id === id);
      if (!a || a.sur_place || d().prestations.some((c) => c.id !== id && (c.option_de || []).includes(id))) continue;
      a.option_de = d().prestations.filter((b) => ids.includes(b.id) && b.id !== id && b.entite_id === a.entite_id && b.partenaire_id === a.partenaire_id && !(b.option_de || []).length && !b.sur_place).map((b) => b.id);
    }
  }
  const remettre = (table, lignes) => {
    for (const l of lignes || []) (d()[table] ||= []).push(clone(l));
  };

  function corbeilleCatalogue(e) {
    if (!droit(e, "partenaires.lire") || !droit(e, "partenaires.supprimer")) throw refus("corbeille:droit");
    const limite = Date.now() - JOURS * 86400000;
    return trash()
      .filter((c) => c.entite_id === e && c.table_name !== "transfert" && Date.parse(c.supprime_le) > limite)
      .map((c) => ({ id: c.id, type: c.table_name, ligne: clone(c.ligne), supprime_le: c.supprime_le, supprime_par: c.supprime_par, tarifs: (c.liees.prestations || []).length, trajets: (c.liees.trajets || []).length, fusion: c.liees.fusion_nom || null, partenaire: (d().partenaires.find((p) => p.id === c.ligne.partenaire_id) || {}).nom || "" }));
  }

  function restaurerCatalogue(id) {
    const c = trash().find((x) => x.id === id);
    if (!c) throw new Error("corbeille:introuvable");
    const e = c.entite_id;
    if (!droit(e, "partenaires.ecrire") || !droit(e, "partenaires.supprimer")) throw refus("corbeille:droit");
    const fid = c.ligne.id;
    const oter = () => (d().corbeille_catalogue = trash().filter((x) => x.id !== id));
    if (c.table_name !== "partenaires") {
      const pid = c.ligne.partenaire_id;
      if (pid) {
        const p = d().partenaires.find((x) => x.id === pid);
        if (!p) throw new Error("corbeille:partenaire_absent");
        if (p.entite_id !== e) throw new Error("corbeille:partenaire_ailleurs");
      }
      if (d()[c.table_name].some((x) => x.id === fid)) throw new Error("corbeille:deja");
      if (c.table_name === "prestations") {
        remettre("prestations", [{ ...c.ligne, option_de: [] }]);
        remettre("prestations_nets", c.liees.prestations_nets);
        const liens = { [fid]: c.ligne.option_de || [] };
        for (const o of d().prestations) if ((c.liees.options_de_moi || []).includes(o.id)) liens[o.id] = [...(o.option_de || []), fid];
        remettreOptions(liens);
      } else {
        remettre("trajets", [c.ligne]);
        remettre("trajets_nets", c.liees.trajets_nets);
      }
      relierServices(e, c.liees.services);
      oter();
      return { type: c.table_name, id: fid, partenaire_id: pid };
    }
    if (d().partenaires.some((x) => x.id === fid)) throw new Error("corbeille:deja");
    const l = c.liees;
    const garde = l.fusion_dans || null;
    if (garde) {
      const gardee = d().partenaires.find((x) => x.id === garde);
      if (!gardee || gardee.entite_id !== e) throw new Error(`corbeille:fusion_suite:${l.fusion_nom || ""}`);
      if ((l.prive_avant || l.prive_apres) && !droit(e, "partenaires.nets")) throw refus("corbeille:droit_nets");
    }
    remettre("partenaires", [c.ligne]);
    remettre("partenaires_prives", l.partenaires_prives);
    remettre("prestations", (l.prestations || []).map((p) => ({ ...p, option_de: [] })));
    remettre("prestations_nets", l.prestations_nets);
    remettreOptions(Object.fromEntries((l.prestations || []).map((p) => [p.id, p.option_de || []])));
    remettre("trajets", l.trajets);
    remettre("trajets_nets", l.trajets_nets);
    remettre("partenaires_acces", l.partenaires_acces);
    relierServices(e, l.services);
    const liens = l.relier || {};
    const dans = (table) => (d()[table] || []).filter((x) => (liens[table === "dossiers" ? "apporteurs" : table === "whatsapp_conversations" ? "conversations" : table === "banque_contreparties" ? "contreparties" : table] || []).includes(x.id));
    if (garde) {
      for (const r of dans("reservations")) if (r.partenaire_id === garde) r.partenaire_id = fid;
      const revenus = new Set((liens.prestations || []).filter((i) => d().prestations.some((p) => p.id === i && p.partenaire_id === garde)));
      const memoire = Object.fromEntries(d().prestations.filter((p) => revenus.has(p.id) && (p.option_de || []).length).map((p) => [p.id, p.option_de]));
      for (const p of d().prestations.filter((p) => p.partenaire_id === garde && (p.option_de || []).length)) p.option_de = revenus.has(p.id) ? [] : p.option_de.filter((i) => !revenus.has(i));
      for (const p of d().prestations) if (revenus.has(p.id)) p.partenaire_id = fid;
      remettreOptions(memoire);
      for (const t of dans("trajets")) if (t.partenaire_id === garde) t.partenaire_id = fid;
      for (const a of d().partenaires_acces || []) if (a.partenaire_id === garde && (liens.acces || []).includes(a.user_id)) a.partenaire_id = fid;
      for (const x of enCorbeille(e)) if (x.reservation.partenaire_id === garde && (liens.reservations || []).includes(x.reservation.id)) x.reservation.partenaire_id = fid;
      if (l.chauffeur && (reglagesDe(e).taxi || {}).chauffeur_id === garde) d().reglages[e].taxi.chauffeur_id = fid;
      for (const doc of l.documents || []) {
        const x = d().documents.find((y) => y.id === doc.id);
        if (x) x.contenu = { ...x.contenu, lignes: (x.contenu.lignes || []).map((v) => (v.partenaire_id === garde && doc.lignes.includes(v.id) ? { ...v, partenaire_id: fid } : v)) };
      }
    }
    for (const t of ["taches", "whatsapp_conversations", "banque_contreparties"]) for (const x of dans(t)) if ((x.partenaire_id || null) === garde) x.partenaire_id = fid;
    for (const x of dans("dossiers")) if ((x.apporteur_id || null) === garde) x.apporteur_id = fid;
    let gardeModifiee = false;
    const g = garde && d().partenaires.find((p) => p.id === garde);
    if (g && l.garde_avant) {
      const actuel = fiche(g);
      for (const [k, v] of Object.entries(l.garde_avant)) {
        if (JSON.stringify(actuel[k]) === JSON.stringify(l.garde_apres[k])) g[k] = clone(v);
        else if (JSON.stringify(v) !== JSON.stringify(l.garde_apres[k])) gardeModifiee = true;
      }
      if ("prive_apres" in l) {
        if (JSON.stringify(prive(garde)) === JSON.stringify(l.prive_apres)) {
          d().partenaires_prives = d().partenaires_prives.filter((x) => x.partenaire_id !== garde);
          if (l.prive_avant) remettre("partenaires_prives", [l.prive_avant]);
        } else gardeModifiee = true;
      }
    }
    oter();
    return { type: "partenaires", id: fid, garde_modifiee: gardeModifiee };
  }

  const fiche = (p) => clone({ nom_thai: p.nom_thai || "", role: p.role || "", contact: p.contact || {}, regles: p.regles || {}, contrat: p.contrat || {}, notes: p.notes || "", payer_avant_veille: !!p.payer_avant_veille, payer_avant_veille_sauf: p.payer_avant_veille_sauf || "", checkin_passeport: p.checkin_passeport || "", tarif_zone: !!p.tarif_zone, taxi_defaut: !!p.taxi_defaut });

  // Comme devis_en_attente (migration 341) : les devis et factures d'un dossier ouvert qui citent une de ces fiches sur une ligne sans service.
  function devisEnAttente(e, ids) {
    const ouvert = new Set((d().dossiers || []).filter((x) => !x.annule && !x.sans_suite_le).map((x) => x.id));
    return (d().documents || []).filter(
      (doc) =>
        doc.entite_id === e && ["devis", "facture"].includes(doc.type) && ouvert.has(doc.dossier_id) &&
        ((doc.contenu || {}).lignes || []).some(
          (l) =>
            !["texte", "remise"].includes(l.kind) && [l.partenaire_id, l.prestation_id, l.trajet_id].some((i) => i && ids.has(i)) &&
            !(d().reservations || []).some((r) => r.dossier_id === doc.dossier_id && (r.ligne_id === l.id || ((r.details || {}).lignes_ids || []).includes(l.id)))
        )
    ).length;
  }

  // ---- Déplacer ou copier -----------------------------------------------------------------------------------------
  // Un tarif pris en option par un service (details.options) est utilisé au même titre que son tarif principal.
  const tarifsDe = (r) => [r.prestation_id, ...(Array.isArray((r.details || {}).options) ? r.details.options : []).map((o) => o && o.prestation_id)].filter(Boolean);
  const chiffre = (prest, traj) => prest.some((p) => (p.prix_vente !== null && p.prix_vente !== undefined) || (p.details || {}).enfant !== undefined) || traj.some((t) => (t.prix_adulte ?? null) !== null || (t.prix_enfant ?? null) !== null);
  const aDesNets = (ip, it) => nets("prestations_nets", "prestation_id", ip).some((n) => (n.net ?? null) !== null || (n.net_enfant ?? null) !== null) || nets("trajets_nets", "trajet_id", it).some((n) => (n.net_adulte ?? null) !== null || (n.net_enfant ?? null) !== null);
  const devise = (e) => reglagesDe(e).devise || "";
  const maxOrdre = (table, e, champ = "ordre") => Math.max(0, ...d()[table].filter((x) => x.entite_id === e).map((x) => Number(x[champ]) || 0));
  const genreDe = (details, genres) => {
    const k = (details || {}).genre;
    if (!k || !(k in genres)) return details;
    const out = { ...details };
    if (genres[k]) out.genre = genres[k];
    else delete out.genre;
    return out;
  };

  function transfererPartenaire({ p_partenaire, p_vers, p_copier, p_type, p_genres = {}, p_masquer = true, p_apercu }) {
    const p = d().partenaires.find((x) => x.id === p_partenaire);
    if (!p || !droit(p.entite_id, "partenaires.lire")) throw refus("transfert:introuvable");
    const e = p.entite_id;
    if (e === p_vers) throw new Error("transfert:meme_entreprise");
    if (org(e) !== org(p_vers) || !droit(p_vers, "partenaires.lire")) throw refus("transfert:droit_cible");
    const prest = de("prestations", p.id);
    const traj = de("trajets", p.id);
    const ip = new Set(prest.map((x) => x.id));
    const it = new Set(traj.map((x) => x.id));
    const taches = de("taches", p.id);
    const sansDossier = taches.filter((t) => !t.dossier_id);
    const avecNets = aDesNets(ip, it);
    const avecPrive = !!prive(p.id);
    const commun = [];
    if (!droit(p_vers, "partenaires.ecrire")) commun.push(bloc("droit_cible"));
    if (chiffre(prest, traj) && !droit(p_vers, "partenaires.prix")) commun.push(bloc("droit_prix"));
    if ((avecNets || avecPrive) && !(droit(e, "partenaires.nets") && droit(p_vers, "partenaires.nets"))) commun.push(bloc("droit_nets"));
    const sert = (r) => r.partenaire_id === p.id || tarifsDe(r).some((i) => ip.has(i)) || it.has(r.trajet_id);
    const services = d().reservations.filter(sert).length;
    const deplacer = [...commun];
    const copier = [...commun];
    if (!(droit(e, "partenaires.ecrire") && droit(e, "partenaires.supprimer"))) deplacer.push(bloc("droit_deplacer"));
    if (p_masquer && !droit(e, "partenaires.ecrire")) copier.push(bloc("droit_masquer"));
    if (services) deplacer.push(bloc("reservations", services));
    const apporte = (d().dossiers || []).filter((x) => x.apporteur_id === p.id).length;
    if (apporte) deplacer.push(bloc("apporteur", apporte));
    if (taches.length > sansDossier.length) deplacer.push(bloc("taches_dossier", taches.length - sansDossier.length));
    const releves = (d().fiduciaire_releves || []).filter((r) => r.partenaire_cle === p.id).length;
    if (releves) deplacer.push(bloc("releves", releves));
    const supprimes = enCorbeille(e).filter(({ reservation: r }) => sert(r)).length;
    if (supprimes) deplacer.push(bloc("corbeille", supprimes));
    const devis = devisEnAttente(e, new Set([p.id, ...ip, ...it]));
    if (devis) deplacer.push(bloc("devis", devis));
    if (de("partenaires_acces", p.id).length) deplacer.push(bloc("compte_chauffeur"));
    const conversations = de("whatsapp_conversations", p.id).filter((c) => c.entite_id && c.entite_id !== p_vers);
    const homonyme = d().partenaires.find((x) => x.entite_id === p_vers && x.nom.trim().toLowerCase() === p.nom.trim().toLowerCase());
    const res = { tarifs: prest.length, trajets: traj.length, taches: sansDossier.length, conversations: conversations.length, contreparties: de("banque_contreparties", p.id).length, nets: avecNets, prive: avecPrive, deplacer, copier, homonyme: homonyme ? homonyme.id : null, devise_de: devise(e), devise_vers: devise(p_vers) };
    if (p_apercu) return res;
    const bloquants = p_copier ? copier : deplacer;
    if (bloquants.length) throw refus(`transfert:${bloquants[0].code}`);
    const ordre = maxOrdre("partenaires", p_vers) + 1;
    let numero = maxOrdre("trajets", p_vers, "numero");
    if (!p_copier) {
      const banque = de("banque_contreparties", p.id);
      // Ce que le déplacement change et que le retour doit rendre.
      const avant = {
        vers: p_vers, groupe: p.groupe, ordre: p.ordre, taxi_defaut: !!p.taxi_defaut,
        genres: prest.filter((x) => (x.details || {}).genre in p_genres).map((x) => ({ id: x.id, avant: x.details.genre, apres: p_genres[x.details.genre] || null })),
        trajets: traj.map((t) => ({ id: t.id, numero: t.numero })),
        chauffeur: (reglagesDe(e).taxi || {}).chauffeur_id === p.id,
        conversations: conversations.map((x) => x.id),
        contreparties: banque.map((x) => x.id),
      };
      for (const x of banque) x.partenaire_id = null;
      // Un numéro de trajet déjà pris à l'arrivée : le suivant.
      const pris = new Set(d().trajets.filter((x) => x.entite_id === p_vers).map((x) => x.numero));
      let suivant = Math.max(numero, ...traj.map((t) => t.numero || 0));
      for (const t of [...traj].sort((a, b) => (a.numero || 0) - (b.numero || 0))) if (t.numero && pris.has(t.numero)) t.numero = ++suivant;
      Object.assign(p, { entite_id: p_vers, groupe: p_type || p.groupe, ordre, taxi_defaut: false, updated_at: new Date().toISOString() });
      for (const x of [...de("partenaires_prives", p.id), ...prest, ...traj, ...sansDossier, ...nets("prestations_nets", "prestation_id", ip), ...nets("trajets_nets", "trajet_id", it)]) x.entite_id = p_vers;
      for (const x of prest) x.details = genreDe(x.details, p_genres);
      for (const c of conversations) c.partenaire_id = null;
      const t = (reglagesDe(e).taxi || {}).chauffeur_id;
      if (t === p.id) delete d().reglages[e].taxi.chauffeur_id;
      journaliser("partenaires", "update", p, { entite_id: { avant: e, apres: p_vers } });
      const annulation = poser("transfert", { id: p.id, entite_id: e }, avant).id;
      return { ...res, id: p.id, annulation };
    }
    const nouveau = uid();
    const maintenant = new Date().toISOString();
    const copie = { ...clone(p), id: nouveau, entite_id: p_vers, groupe: p_type || p.groupe, ordre, taxi_defaut: false, actif: true, created_at: maintenant, updated_at: maintenant, cree_par: utilisateur().user_id };
    d().partenaires.push(copie);
    journaliser("partenaires", "insert", copie);
    for (const x of de("partenaires_prives", p.id)) d().partenaires_prives.push({ ...clone(x), id: uid(), entite_id: p_vers, partenaire_id: nouveau });
    copierTarifs(prest, nouveau, p_vers, p_genres, ordre);
    for (const t of [...traj].sort((a, b) => (a.numero || 0) - (b.numero || 0))) {
      const id = uid();
      d().trajets.push({ ...clone(t), id, entite_id: p_vers, partenaire_id: nouveau, numero: ++numero, created_at: maintenant });
      for (const n of nets("trajets_nets", "trajet_id", new Set([t.id]))) d().trajets_nets.push({ ...clone(n), id: uid(), entite_id: p_vers, trajet_id: id });
    }
    if (p_masquer) Object.assign(p, { actif: false, updated_at: maintenant });
    return { ...res, id: nouveau };
  }

  // Comme annuler_transfert : le retour passe par les mêmes contrôles, puis ce que l'aller avait changé est rendu.
  function annulerTransfert({ p_id }) {
    const c = trash().find((x) => x.id === p_id && x.table_name === "transfert");
    if (!c) throw new Error("transfert:annulation_perdue");
    const e = c.entite_id;
    if (!droit(e, "partenaires.lire")) throw refus("transfert:introuvable");
    const pid = c.ligne.id;
    const a = c.liees;
    if (!d().partenaires.some((x) => x.id === pid && x.entite_id === a.vers)) throw new Error("transfert:annulation_perdue");
    const retour = transfererPartenaire({ p_partenaire: pid, p_vers: e, p_type: a.groupe });
    d().corbeille_catalogue = trash().filter((x) => x.id !== p_id && x.id !== retour.annulation);
    Object.assign(d().partenaires.find((x) => x.id === pid), { ordre: a.ordre, taxi_defaut: a.taxi_defaut, groupe: a.groupe });
    for (const g of a.genres) {
      const x = d().prestations.find((y) => y.id === g.id && y.partenaire_id === pid);
      if (x && ((x.details || {}).genre || null) === g.apres) x.details = { ...x.details, genre: g.avant };
    }
    for (const t of a.trajets) {
      const x = d().trajets.find((y) => y.id === t.id && y.partenaire_id === pid);
      if (x) x.numero = t.numero;
    }
    if (a.chauffeur && d().reglages[e].taxi && !d().reglages[e].taxi.chauffeur_id) d().reglages[e].taxi.chauffeur_id = pid;
    for (const [table, ids] of [["whatsapp_conversations", a.conversations], ["banque_contreparties", a.contreparties]])
      for (const x of d()[table] || []) if (ids.includes(x.id) && !x.partenaire_id) x.partenaire_id = pid;
    return { id: pid };
  }

  function copierTarifs(prest, partenaireId, e, genres, decalage) {
    const carte = new Map(prest.map((x) => [x.id, uid()]));
    const maintenant = new Date().toISOString();
    for (const x of prest) {
      d().prestations.push({ ...clone(x), id: carte.get(x.id), entite_id: e, partenaire_id: partenaireId, ordre: decalage + (x.ordre || 0), option_de: [], actif: true, details: genreDe(clone(x.details), genres), created_at: maintenant, updated_at: maintenant, cree_par: utilisateur().user_id });
      for (const n of nets("prestations_nets", "prestation_id", new Set([x.id]))) d().prestations_nets.push({ ...clone(n), id: uid(), entite_id: e, prestation_id: carte.get(x.id) });
    }
    remettreOptions(Object.fromEntries(prest.filter((x) => (x.option_de || []).length).map((x) => [carte.get(x.id), x.option_de.map((i) => carte.get(i)).filter(Boolean)])));
    return [...carte.values()];
  }

  function transfererTarifs({ p_ids, p_vers, p_copier, p_genres = {}, p_masquer = true, p_apercu }) {
    const cible = d().partenaires.find((x) => x.id === p_vers);
    if (!cible || !droit(cible.entite_id, "partenaires.lire")) throw refus("transfert:droit_cible");
    const choisis = d().prestations.filter((x) => p_ids.includes(x.id));
    const entreprises = uniques(choisis.map((x) => x.entite_id));
    if (choisis.length !== p_ids.length || entreprises.length !== 1) throw new Error("transfert:introuvable");
    const e = entreprises[0];
    if (!droit(e, "partenaires.lire") || org(e) !== org(cible.entite_id)) throw refus("transfert:introuvable");
    let ids = new Set(choisis.filter((x) => x.partenaire_id !== p_vers).map((x) => x.id));
    if (!ids.size) throw new Error("transfert:meme_partenaire");
    const suivent = d().prestations.filter((o) => !ids.has(o.id) && (o.option_de || []).length && o.option_de.every((i) => ids.has(i)));
    ids = new Set([...ids, ...suivent.map((o) => o.id)]);
    const partent = d().prestations.filter((x) => ids.has(x.id));
    const detachees = d().prestations.filter((o) => (o.option_de || []).length && (ids.has(o.id) ? !o.option_de.every((i) => ids.has(i)) : o.option_de.some((i) => ids.has(i)))).length;
    const avecNets = nets("prestations_nets", "prestation_id", ids).some((n) => (n.net ?? null) !== null || (n.net_enfant ?? null) !== null);
    const autre = cible.entite_id !== e;
    const commun = [];
    if (!droit(cible.entite_id, "partenaires.ecrire")) commun.push(bloc("droit_cible"));
    if ((p_copier || autre) && chiffre(partent, []) && !droit(cible.entite_id, "partenaires.prix")) commun.push(bloc("droit_prix"));
    if (avecNets && !(droit(e, "partenaires.nets") && droit(cible.entite_id, "partenaires.nets"))) commun.push(bloc("droit_nets"));
    const deplacer = [...commun];
    const copier = [...commun];
    if (!(droit(e, "partenaires.ecrire") && (!autre || droit(e, "partenaires.supprimer")))) deplacer.push(bloc("droit_deplacer"));
    if (p_masquer && !droit(e, "partenaires.ecrire")) copier.push(bloc("droit_masquer"));
    const pris = new Set([...d().reservations, ...enCorbeille(e).map((x) => x.reservation)].flatMap(tarifsDe));
    const utilises = partent.filter((x) => pris.has(x.id)).map((x) => x.libelle).sort();
    if (utilises.length) deplacer.push(bloc("reservations", utilises.length));
    const devis = devisEnAttente(e, ids);
    if (devis) deplacer.push(bloc("devis", devis));
    const res = { tarifs: ids.size, options: suivent.length, detachees, utilises, nets: avecNets, deplacer, copier, devise_de: devise(e), devise_vers: devise(cible.entite_id) };
    if (p_apercu) return res;
    const bloquants = p_copier ? copier : deplacer;
    if (bloquants.length) throw refus(`transfert:${bloquants[0].code}`);
    const ordre = maxOrdre("prestations", cible.entite_id);
    if (!p_copier) {
      for (const o of d().prestations) {
        const liens = o.option_de || [];
        if (!liens.length) continue;
        if (ids.has(o.id)) {
          if (!liens.every((i) => ids.has(i))) o.option_de = [];
        } else o.option_de = liens.filter((i) => !ids.has(i));
      }
      for (const n of nets("prestations_nets", "prestation_id", ids)) n.entite_id = cible.entite_id;
      for (const x of partent) Object.assign(x, { entite_id: cible.entite_id, partenaire_id: p_vers, ordre: ordre + (x.ordre || 0), details: genreDe(x.details, p_genres), updated_at: new Date().toISOString() });
      for (const x of partent) journaliser("prestations", "update", x, { partenaire_id: "modifié" });
      return { ...res, ids: [...ids] };
    }
    const nouveaux = copierTarifs(partent, p_vers, cible.entite_id, p_genres, ordre);
    if (p_masquer) for (const x of partent) Object.assign(x, { actif: false, updated_at: new Date().toISOString() });
    return { ...res, ids: nouveaux };
  }

  // ---- Fusion -----------------------------------------------------------------------------------------------------
  function fusionner({ p_garder, p_absorbe, p_apercu }) {
    const g = d().partenaires.find((x) => x.id === p_garder);
    const a = d().partenaires.find((x) => x.id === p_absorbe);
    if (!g || !a || g.id === a.id || g.entite_id !== a.entite_id || !droit(g.entite_id, "partenaires.lire")) throw refus("fusion:introuvable");
    const bloquants = [];
    if (!droit(g.entite_id, "partenaires.ecrire") || !droit(g.entite_id, "partenaires.supprimer")) bloquants.push(bloc("droit_fusion"));
    if ((g.categorie === "apporteur") !== (a.categorie === "apporteur")) bloquants.push(bloc("apporteur_melange"));
    if ((prive(g.id) || prive(a.id)) && !droit(g.entite_id, "partenaires.nets")) bloquants.push(bloc("droit_nets"));
    const ids = (table, champ = "partenaire_id") => (d()[table] || []).filter((x) => x[champ] === a.id).map((x) => x.id);
    const relier = { acces: (d().partenaires_acces || []).filter((x) => x.partenaire_id === a.id).map((x) => x.user_id), reservations: ids("reservations"), prestations: ids("prestations"), trajets: ids("trajets"), taches: ids("taches"), conversations: ids("whatsapp_conversations"), apporteurs: ids("dossiers", "apporteur_id"), contreparties: ids("banque_contreparties") };
    const res = { services: relier.reservations.length, tarifs: relier.prestations.length, trajets: relier.trajets.length, taches: relier.taches.length, conversations: relier.conversations.length, dossiers: relier.apporteurs.length, releves: (d().fiduciaire_releves || []).filter((r) => r.partenaire_cle === a.id).length, bloquants };
    if (p_apercu) return res;
    if (bloquants.length) throw refus(`fusion:${bloquants[0].code}`);
    const avant = fiche(g);
    const priveAvant = clone(prive(g.id));
    // Les services changent de fiche sans que leurs montants ni leurs nets bougent.
    for (const t of ["reservations", "prestations", "trajets", "taches", "whatsapp_conversations", "banque_contreparties", "partenaires_acces"]) for (const x of d()[t] || []) if (x.partenaire_id === a.id) x.partenaire_id = g.id;
    for (const x of d().dossiers || []) if (x.apporteur_id === a.id) x.apporteur_id = g.id;
    for (const { reservation: r } of enCorbeille(g.entite_id)) if (r.partenaire_id === a.id) (r.partenaire_id = g.id), relier.reservations.push(r.id);
    // Les lignes de devis et de factures : un service créé ensuite doit désigner la fiche gardée.
    const documents = [];
    for (const doc of (d().documents || []).filter((x) => x.entite_id === g.entite_id)) {
      // Sauf, sur un document envoyé, les lignes qui ont déjà leur service : les récrire le ferait ressortir « à renvoyer » sans rien de visible.
      const servie = (l) => d().reservations.some((r) => r.dossier_id === doc.dossier_id && (r.ligne_id === l.id || ((r.details || {}).lignes_ids || []).includes(l.id)));
      const citent = ((doc.contenu || {}).lignes || []).filter((l) => l.partenaire_id === a.id && !(doc.envoye_le && servie(l))).map((l) => l.id);
      if (!citent.length) continue;
      documents.push({ id: doc.id, lignes: citent });
      doc.contenu = { ...doc.contenu, lignes: doc.contenu.lignes.map((l) => (l.partenaire_id === a.id && citent.includes(l.id) ? { ...l, partenaire_id: g.id } : l)) };
    }
    const chauffeur = (reglagesDe(g.entite_id).taxi || {}).chauffeur_id === a.id;
    if (chauffeur) d().reglages[g.entite_id].taxi.chauffeur_id = g.id;
    Object.assign(g, fusionFiches(g, a), {
      payer_avant_veille: !!(g.payer_avant_veille || a.payer_avant_veille),
      payer_avant_veille_sauf: String(g.payer_avant_veille_sauf || "").trim() ? g.payer_avant_veille_sauf : a.payer_avant_veille_sauf || "",
      checkin_passeport: String(g.checkin_passeport || "").trim() ? g.checkin_passeport : a.checkin_passeport || "",
      tarif_zone: !!(g.tarif_zone || a.tarif_zone),
      taxi_defaut: !!(g.taxi_defaut || a.taxi_defaut),
      updated_at: new Date().toISOString(),
    });
    const pa = prive(a.id);
    if (pa) {
      const fusionne = fusionPrive(prive(g.id), pa, a.nom);
      d().partenaires_prives = d().partenaires_prives.filter((x) => x.partenaire_id !== g.id);
      d().partenaires_prives.push({ ...fusionne, id: (priveAvant && priveAvant.id) || uid(), entite_id: g.entite_id, partenaire_id: g.id });
    }
    const trace = archiver("partenaires", a);
    d().partenaires = d().partenaires.filter((x) => x.id !== a.id);
    Object.assign(trace.liees, { relier, fusion_dans: g.id, fusion_nom: g.nom, garde_avant: avant, garde_apres: fiche(g), prive_avant: priveAvant, prive_apres: clone(prive(g.id)), documents, chauffeur });
    journaliser("partenaires", "delete", a);
    return { ...res, id: g.id, corbeille: trace.id };
  }

  // ---- Modifier en lot --------------------------------------------------------------------------------------------
  function tarifsEnLot({ p_entite, p_lignes, p_strict = true }) {
    if (p_lignes.some((l) => "net" in l.valeurs || "net_enfant" in l.valeurs) && !droit(p_entite, "partenaires.nets")) throw refus("lot:droit");
    const sautes = [];
    let modifies = 0;
    for (const { id, attendu, valeurs } of p_lignes) {
      const x = d().prestations.find((p) => p.id === id && p.entite_id === p_entite);
      if (!x) {
        if (p_strict) throw new Error("lot:introuvable");
        sautes.push(id);
        continue;
      }
      if (!droit(p_entite, "partenaires.ecrire")) throw refus("lot:droit");
      const n = d().prestations_nets.find((y) => y.prestation_id === x.id) || null;
      const actuel = { prix_vente: x.prix_vente ?? null, enfant: (x.details || {}).enfant ?? null, net: (n && n.net) ?? null, net_enfant: (n && n.net_enfant) ?? null, genre: (x.details || {}).genre || null, groupe: x.groupe || "", actif: x.actif !== false };
      const change = Object.keys(valeurs).some((k) => {
        const a = attendu[k] ?? null;
        const b = actuel[k] ?? null;
        return a !== null && b !== null && !Number.isNaN(Number(a)) && typeof a !== "string" && typeof a !== "boolean" ? Number(a) !== Number(b) : a !== b;
      });
      if (change) {
        if (p_strict) throw new Error(`lot:change:${x.libelle}`);
        sautes.push(x.id);
        continue;
      }
      const prix = ("prix_vente" in valeurs && valeurs.prix_vente !== actuel.prix_vente) || ("enfant" in valeurs && valeurs.enfant !== actuel.enfant);
      if (prix && !droit(p_entite, "partenaires.prix")) throw refus("lot:prix");
      const details = { ...(x.details || {}) };
      for (const k of ["enfant", "genre"]) if (k in valeurs) valeurs[k] === null ? delete details[k] : (details[k] = valeurs[k]);
      const patch = {};
      for (const k of ["prix_vente", "groupe", "actif"]) if (k in valeurs) patch[k] = valeurs[k];
      if (["prix_vente", "enfant", "genre", "groupe", "actif"].some((k) => k in valeurs)) {
        Object.assign(x, patch, { details, updated_at: new Date().toISOString() });
        journaliser("prestations", "update", x, patch);
      }
      if ("net" in valeurs || "net_enfant" in valeurs) {
        const valeursNets = Object.fromEntries(["net", "net_enfant"].filter((k) => k in valeurs).map((k) => [k, valeurs[k]]));
        if (n) Object.assign(n, valeursNets);
        else d().prestations_nets.push({ id: uid(), entite_id: p_entite, prestation_id: x.id, net: null, net_enfant: null, note: "", details: {}, ...valeursNets });
      }
      modifies++;
    }
    return { modifies, sautes };
  }

  const FONCTIONS = {
    corbeille_catalogue: (a) => corbeilleCatalogue(a.p_entite),
    restaurer_catalogue: (a) => restaurerCatalogue(a.p_id),
    transferer_partenaire: transfererPartenaire,
    transferer_tarifs: transfererTarifs,
    annuler_transfert: annulerTransfert,
    rendre_retrait: (a) => rendreRetrait(a.p_id),
    fusionner_partenaires: fusionner,
    tarifs_en_lot: tarifsEnLot,
  };

  return {
    archiver,
    retirerService,
    retirerClient,
    temoinRetrait,
    ligneChangee,
    garderDossier,
    // Comme en base : tout ou rien, une seule transaction.
    async rpc(nom, args) {
      const f = FONCTIONS[nom];
      if (!f) throw Object.assign(new Error(`Could not find the function ${nom}`), { code: "PGRST202" });
      const copie = JSON.stringify(data());
      try {
        const out = f(args);
        sauve();
        return clone(out);
      } catch (err) {
        remplacer(JSON.parse(copie));
        throw err;
      }
    },
  };
}
