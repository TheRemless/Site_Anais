// Corriger ses erreurs en démonstration (14.12.2026) : les mêmes règles que les migrations 340 à 343 (corbeille du catalogue, déplacer et
// copier, fusionner, modifier en lot). Les refus portent les mêmes codes que la base.
import { permissionsDans } from "./droits.mjs";
import { fusionFiches, fusionPrive } from "./fusion-partenaires-calc.mjs";

const clone = (x) => structuredClone(x);
const uniques = (l) => [...new Set(l)];
const refus = (code) => Object.assign(new Error(code), { code: "42501" });
const bloc = (code, n) => (n === undefined ? { code } : { code, n });
const JOURS = 90;

export function methodesCorrections({ data, remplacer, sauve, uid, contexte, journaliser, utilisateur }) {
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
      for (const r of d().reservations || []) {
        if (r.partenaire_id === ligne.id) r.partenaire_id = null;
        if (ip.has(r.prestation_id)) r.prestation_id = null;
        if (it.has(r.trajet_id)) r.trajet_id = null;
      }
      for (const c of d().banque_contreparties || []) if (c.partenaire_id === ligne.id) c.partenaire_id = null;
      return poser(table, ligne, copie);
    }
    if (table === "prestations") {
      x.prestations_nets = nets("prestations_nets", "prestation_id", new Set([ligne.id]));
      x.options_de_moi = (d().prestations || []).filter((p) => (p.option_de || []).includes(ligne.id)).map((p) => p.id);
      const copie = clone(x);
      for (const p of d().prestations) if ((p.option_de || []).includes(ligne.id)) p.option_de = p.option_de.filter((i) => i !== ligne.id);
      d().prestations_nets = d().prestations_nets.filter((n) => n.prestation_id !== ligne.id);
      for (const r of d().reservations || []) if (r.prestation_id === ligne.id) r.prestation_id = null;
      return poser(table, ligne, copie);
    }
    x.trajets_nets = nets("trajets_nets", "trajet_id", new Set([ligne.id]));
    const copie = clone(x);
    d().trajets_nets = d().trajets_nets.filter((n) => n.trajet_id !== ligne.id);
    for (const r of d().reservations || []) if (r.trajet_id === ligne.id) r.trajet_id = null;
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
      .filter((c) => c.entite_id === e && Date.parse(c.supprime_le) > limite)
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
      oter();
      return { type: c.table_name, id: fid, partenaire_id: pid };
    }
    if (d().partenaires.some((x) => x.id === fid)) throw new Error("corbeille:deja");
    const l = c.liees;
    remettre("partenaires", [c.ligne]);
    remettre("partenaires_prives", l.partenaires_prives);
    remettre("prestations", (l.prestations || []).map((p) => ({ ...p, option_de: [] })));
    remettre("prestations_nets", l.prestations_nets);
    remettreOptions(Object.fromEntries((l.prestations || []).map((p) => [p.id, p.option_de || []])));
    remettre("trajets", l.trajets);
    remettre("trajets_nets", l.trajets_nets);
    remettre("partenaires_acces", l.partenaires_acces);
    const garde = l.fusion_dans || null;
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
    }
    for (const t of ["taches", "whatsapp_conversations", "banque_contreparties"]) for (const x of dans(t)) if ((x.partenaire_id || null) === garde) x.partenaire_id = fid;
    for (const x of dans("dossiers")) if ((x.apporteur_id || null) === garde) x.apporteur_id = fid;
    let gardeModifiee = false;
    const g = garde && d().partenaires.find((p) => p.id === garde);
    if (g && l.garde_avant) {
      if (JSON.stringify(fiche(g)) === JSON.stringify(l.garde_apres)) Object.assign(g, clone(l.garde_avant));
      else gardeModifiee = true;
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

  const fiche = (p) => clone({ nom_thai: p.nom_thai, role: p.role, contact: p.contact, regles: p.regles, contrat: p.contrat, notes: p.notes });

  // ---- Déplacer ou copier -----------------------------------------------------------------------------------------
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
    const services = d().reservations.filter((r) => r.partenaire_id === p.id || ip.has(r.prestation_id) || it.has(r.trajet_id)).length;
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
    if (de("partenaires_acces", p.id).length) deplacer.push(bloc("compte_chauffeur"));
    const conversations = de("whatsapp_conversations", p.id).filter((c) => c.entite_id && c.entite_id !== p_vers);
    const homonyme = d().partenaires.find((x) => x.entite_id === p_vers && x.nom.trim().toLowerCase() === p.nom.trim().toLowerCase());
    const res = { tarifs: prest.length, trajets: traj.length, taches: sansDossier.length, conversations: conversations.length, nets: avecNets, prive: avecPrive, deplacer, copier, homonyme: homonyme ? homonyme.id : null, devise_de: devise(e), devise_vers: devise(p_vers) };
    if (p_apercu) return res;
    const bloquants = p_copier ? copier : deplacer;
    if (bloquants.length) throw refus(`transfert:${bloquants[0].code}`);
    const ordre = maxOrdre("partenaires", p_vers) + 1;
    let numero = maxOrdre("trajets", p_vers, "numero");
    if (!p_copier) {
      Object.assign(p, { entite_id: p_vers, groupe: p_type || p.groupe, ordre, taxi_defaut: false, updated_at: new Date().toISOString() });
      for (const x of [...de("partenaires_prives", p.id), ...prest, ...traj, ...sansDossier, ...nets("prestations_nets", "prestation_id", ip), ...nets("trajets_nets", "trajet_id", it)]) x.entite_id = p_vers;
      for (const x of prest) x.details = genreDe(x.details, p_genres);
      for (const c of conversations) c.partenaire_id = null;
      const t = (reglagesDe(e).taxi || {}).chauffeur_id;
      if (t === p.id) delete d().reglages[e].taxi.chauffeur_id;
      journaliser("partenaires", "update", p, { entite_id: { avant: e, apres: p_vers } });
      return { ...res, id: p.id };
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
    const utilises = partent.filter((x) => d().reservations.some((r) => r.prestation_id === x.id)).map((x) => x.libelle).sort();
    if (utilises.length) deplacer.push(bloc("reservations", utilises.length));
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
    const ids = (table, champ = "partenaire_id") => (d()[table] || []).filter((x) => x[champ] === a.id).map((x) => x.id);
    const relier = { reservations: ids("reservations"), prestations: ids("prestations"), trajets: ids("trajets"), taches: ids("taches"), conversations: ids("whatsapp_conversations"), apporteurs: ids("dossiers", "apporteur_id"), contreparties: ids("banque_contreparties") };
    const res = { services: relier.reservations.length, tarifs: relier.prestations.length, trajets: relier.trajets.length, taches: relier.taches.length, conversations: relier.conversations.length, dossiers: relier.apporteurs.length, releves: (d().fiduciaire_releves || []).filter((r) => r.partenaire_cle === a.id).length, bloquants };
    if (p_apercu) return res;
    if (bloquants.length) throw refus(`fusion:${bloquants[0].code}`);
    const avant = fiche(g);
    const priveAvant = clone(prive(g.id));
    // Les services changent de fiche sans que leurs montants ni leurs nets bougent.
    for (const t of ["reservations", "prestations", "trajets", "taches", "whatsapp_conversations", "banque_contreparties", "partenaires_acces"]) for (const x of d()[t] || []) if (x.partenaire_id === a.id) x.partenaire_id = g.id;
    for (const x of d().dossiers || []) if (x.apporteur_id === a.id) x.apporteur_id = g.id;
    const taxi = (reglagesDe(g.entite_id).taxi || {}).chauffeur_id;
    if (taxi === a.id) d().reglages[g.entite_id].taxi.chauffeur_id = g.id;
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
    Object.assign(trace.liees, { relier, fusion_dans: g.id, fusion_nom: g.nom, garde_avant: avant, garde_apres: fiche(g), prive_avant: priveAvant, prive_apres: clone(prive(g.id)) });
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
    fusionner_partenaires: fusionner,
    tarifs_en_lot: tarifsEnLot,
  };

  return {
    archiver,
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
