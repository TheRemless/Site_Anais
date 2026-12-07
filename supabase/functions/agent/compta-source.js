// Agent de Gestion : d'où les outils comptables lisent (ctx.compta de compta-lecture.js). LECTURE SEULE, avec la session de la personne
// (`sb`, jamais la clé de service) : la RLS et les fonctions de la base décident, comme pour les écrans. Aucun insert, update, upsert ni
// delete. Les seules fonctions appelées lisent : banque_devises_cachees, banque_parts_disparues, est_super_admin, permissions_dans, voit_tout, banque_peut, banque_nets_sortis, nets_sorties_en_attente, analyse_faits,
// fiduciaire_a_preparer, fiduciaire_releve_lignes, fiduciaire_calcul, equipe_de, et les deux lectures de la Banque (via banque-source.js).
// Un test lit ce fichier pour le vérifier.
//
// Chaque lecture d'une table nomme une entreprise de l'organisation (règle G7). Les tables longues se lisent par pages de 1000 jusqu'au
// bout ; au-delà de LECTURE_MAX, la lecture échoue : jamais un total calculé sur une partie des lignes.
//
// Fichier JS sans dépendance (Deno et essais sous Node).
const PAGE = 1000;
const LECTURE_MAX = 100000;

export function creerSourceCompta({ sb, organisation, banque, conversation = null, entite = null }) {
  const lire = async (requete, table) => {
    const { data, error } = await requete;
    if (error) throw new Error(`${table} : ${error.message}`);
    return data || [];
  };
  // `faire` rend une requête neuve à chaque page.
  const toutes = async (faire, table) => {
    const out = [];
    for (let de = 0; de < LECTURE_MAX; de += PAGE) {
      const page = await lire(faire().range(de, de + PAGE - 1), table);
      out.push(...page);
      if (page.length < PAGE) return out;
    }
    throw new Error(`${table} : trop de lignes pour un total juste`);
  };
  const parLots = async (ids, faire, table) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await lire(faire(ids.slice(i, i + 100)), table)));
    return out;
  };
  const absente = (e) => !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || e.code === "42883");
  const rpc = async (nom, args) => {
    const r = await sb.rpc(nom, args);
    if (r.error) throw new Error(`${nom} : ${r.error.message}`);
    return r.data;
  };
  return {
    permis: true,
    organisation,
    // Les entreprises de l'organisation avec les droits de la personne, relus à chaque appel d'outil. Un droit illisible : aucun droit.
    entreprises: async () => {
      const entites = await lire(sb.from("entites").select("id, slug, nom, publie_site").eq("organisation_id", organisation).limit(500), "entites");
      if (!entites.length) return [];
      if (entites.length >= 500) throw new Error("entites : trop d'entreprises pour un total juste");
      const reglages = new Map((await lire(sb.from("reglages").select("entite_id, valeur").in("entite_id", entites.map((e) => e.id)), "reglages")).map((x) => [x.entite_id, x.valeur]));
      return Promise.all(
        entites.map(async (e) => {
          const [p, v, b] = await Promise.all([sb.rpc("permissions_dans", { e: e.id }), sb.rpc("voit_tout", { e: e.id }), sb.rpc("banque_peut", { e: e.id, p: "banque.voir" })]);
          const panne = p.error || v.error || b.error;
          if (panne) throw new Error(`droits : ${panne.message}`);
          return { ...e, reglages: reglages.get(e.id) || {}, permissions: p.data || [], voit_tout: v.data === true, banque: b.data === true };
        })
      );
    },
    // Les devises où un compte de l'organisation lui échappe (migration 261), comme l'écran : l'administration de l'organisation voit tout ;
    // fonction absente ou refusée : on ne sait pas (null), rien n'est vérifiable. Toute autre panne lève.
    devisesCachees: async () => {
      const s = await sb.rpc("est_super_admin");
      if (!s.error && s.data === true) return [];
      const r = await sb.rpc("banque_devises_cachees", { p_organisation: organisation });
      if (r.error) {
        if (absente(r.error) || r.error.code === "42501") return null;
        throw new Error(`banque_devises_cachees : ${r.error.message}`);
      }
      return r.data || [];
    },
    // Ce que la Banque a appris d'un compte ou d'un nom, et les parts dont la fiche a disparu : comme l'écran.
    contreparties: () => toutes(() => sb.from("banque_contreparties").select("id, banque, compte, nom_cle, genre, client_id, partenaire_id").eq("organisation_id", organisation).order("id"), "banque_contreparties"),
    disparues: async () => {
      const r = await sb.rpc("banque_parts_disparues", { p_organisation: organisation });
      if (r.error) {
        if (absente(r.error)) return [];
        throw new Error(`banque_parts_disparues : ${r.error.message}`);
      }
      return (r.data || []).map((x) => (typeof x === "string" ? x : x.banque_parts_disparues));
    },
    // Les options payantes de l'organisation ne ferment aucun écran lu ici (dû, fiduciaire) ; la Banque se décide par banque_peut.
    options: async () => [],
    reservations: (e) => toutes(() => sb.from("reservations").select("id, entite_id, dossier_id, partenaire_id, libelle, date_service, statut, paye_sur_place, montant_vente, personnes").eq("entite_id", e).order("id"), "reservations"),
    nets: (e) => toutes(() => sb.from("reservations_nets").select("*").eq("entite_id", e).order("reservation_id"), "reservations_nets"),
    // Les dossiers avec leur résumé tenu par la base, fusionnés comme à l'écran.
    dossiers: async (e) => {
      const dossiers = await toutes(() => sb.from("dossiers").select("*").eq("entite_id", e).order("id"), "dossiers");
      const resumes = await parLots(dossiers.map((d) => d.id), (lot) => sb.from("dossiers_resume").select("*").eq("entite_id", e).in("dossier_id", lot).limit(100), "dossiers_resume");
      const par = new Map(resumes.map((r) => [r.dossier_id, r]));
      return dossiers.map((d) => {
        const r = par.get(d.id);
        return r ? { ...d, total: Number(r.total), devise: r.devise, recu: Number(r.recu), sur_place: Number(r.sur_place) || 0, a_rembourser: Number(r.a_rembourser) || 0, trop_percu: Number(r.trop_percu) || 0 } : d;
      });
    },
    // Les noms des clients visés (une fiche partagée d'une autre entreprise se lit aussi, la RLS décide).
    clients: async (_e, ids) => {
      const org = (await lire(sb.from("entites").select("id").eq("organisation_id", organisation), "entites")).map((x) => x.id);
      return parLots(ids, (lot) => sb.from("clients").select("id, prenom, nom").in("entite_id", org).in("id", lot).limit(100), "clients");
    },
    partenaires: (e) => toutes(() => sb.from("partenaires").select("id, nom, entite_id").eq("entite_id", e).order("id"), "partenaires"),
    // Comme l'écran du dû : sans la fonction ou en cas de refus, aucune sortie.
    sortisBanque: async (e) => {
      const r = await sb.rpc("banque_nets_sortis", { p_entite: e });
      if (r.error && !absente(r.error)) throw new Error(`banque_nets_sortis : ${r.error.message}`);
      return r.error ? [] : r.data || [];
    },
    // null : la fonction n'existe pas encore (avant la migration 255). Toute autre panne lève : le dû serait faux.
    sortiesEnAttente: async (e) => {
      const r = await sb.rpc("nets_sorties_en_attente", { p_entite: e });
      if (r.error) {
        if (absente(r.error)) return null;
        throw new Error(`nets_sorties_en_attente : ${r.error.message}`);
      }
      return r.data || [];
    },
    faits: (e, debut, fin, jour) => rpc("analyse_faits", { e, debut, fin, jour, parties: null }),
    // Toutes entreprises confondues, comme l'écran (le tri se fait ensuite).
    aPreparer: () => toutes(() => sb.rpc("fiduciaire_a_preparer").order("reservation_id").order("destinataire_cle"), "fiduciaire_a_preparer"),
    // null : la table des factures n'existe pas encore.
    factures: async (e) => {
      try {
        return await toutes(() => sb.from("fiduciaire_factures").select("*").eq("entite_id", e).order("numero").order("id"), "fiduciaire_factures");
      } catch (err) {
        if (/does not exist|schema cache/i.test(String(err && err.message))) return null;
        throw err;
      }
    },
    releveLignes: async (e, mois) => (await rpc("fiduciaire_releve_lignes", { p_entite: e, p_mois: `${mois}-01` })) || [],
    releveVersions: async (e, mois) => {
      const r = await sb.from("fiduciaire_releves").select("*").eq("entite_id", e).eq("mois", `${mois}-01`).order("version", { ascending: false }).limit(1000);
      if (r.error) {
        if (absente(r.error)) return null;
        throw new Error(`fiduciaire_releves : ${r.error.message}`);
      }
      return r.data || [];
    },
    calcul: (reservationId) => rpc("fiduciaire_calcul", { p_res: reservationId }),
    // La RLS réserve le journal à « journal.voir » (et les nets à « partenaires.nets », migration 37).
    journal: async (e, cibles, limite) => {
      const lignes = await lire(sb.from("journal").select("created_at, user_id, table_name, action, cible, details").eq("entite_id", e).in("cible", cibles).order("created_at", { ascending: false }).limit(limite), "journal");
      if (!lignes.length) return [];
      const equipe = await sb.rpc("equipe_de", { e });
      const noms = new Map((equipe.error ? [] : equipe.data || []).map((p) => [p.user_id, p.nom || ""]));
      return lignes.map((l) => ({ ...l, auteur: noms.get(l.user_id) || (l.user_id ? "une personne de l'équipe" : "") }));
    },
    comptes: async () => (await lire(sb.from("banque_comptes").select("id, organisation_id, entite_id, banque, libelle, numero, devise, actif").eq("organisation_id", organisation).limit(50), "banque_comptes")).filter((c) => c.organisation_id === organisation),
    // Un relevé du mois, comme l'écran Banque (banqueMois), par les fonctions qui masquent les salaires (migration 213).
    banqueMois: async (compteId, periode) => {
      const compte = (await lire(sb.from("banque_comptes").select("id, entite_id").eq("organisation_id", organisation).eq("id", compteId).limit(1), "banque_comptes"))[0];
      const vide = { imp: null, imports: [], mouvements: [], rapprochements: [], depenses: [], categories: [] };
      if (!compte) return vide;
      const imports = await lire(sb.from("banque_imports").select("id, periode, statut, demande_le, solde_debut, solde_fin, controles").eq("organisation_id", organisation).eq("compte_id", compteId).order("periode", { ascending: false }).limit(240), "banque_imports");
      const imp = imports.find((i) => i.periode === periode && i.statut === "garde") || null;
      if (!imp) {
        // Sans relevé importé, les dépenses saisies (espèces) se lisent quand même, comme à l'écran Banque.
        const [an, mo] = periode.split("-").map(Number);
        const [depenses, categories] = await Promise.all([
          rpc("banque_depenses_mois", { p_entite: compte.entite_id, p_debut: `${periode}-01`, p_fin: new Date(Date.UTC(an, mo, 0)).toISOString().slice(0, 10) }),
          lire(sb.from("banque_categories").select("cle, libelle, ordre").eq("organisation_id", organisation).order("ordre"), "banque_categories"),
        ]);
        return { ...vide, imports, depenses: depenses || [], categories };
      }
      const [a, m] = periode.split("-").map(Number);
      const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
      const [mouvements, rapprochements, depenses, categories] = await Promise.all([
        banque.mouvements(imp.id),
        banque.rapprochements(imp.id),
        rpc("banque_depenses_mois", { p_entite: compte.entite_id, p_debut: `${periode}-01`, p_fin: fin }),
        lire(sb.from("banque_categories").select("cle, libelle, ordre").eq("organisation_id", organisation).order("ordre"), "banque_categories"),
      ]);
      return { imp, imports, mouvements: mouvements.filter((x) => x.compte_id === compteId), rapprochements, depenses: depenses || [], categories };
    },
    // Pour les constats (controles-compta-calc.mjs) : les relevés gardés d'un compte, les parts validées qui visent une fiche et les
    // réponses déjà données (migration 261 ; null tant que la table n'existe pas).
    imports: (compteId) => lire(sb.from("banque_imports").select("periode, demande_le, statut, controles").eq("organisation_id", organisation).eq("compte_id", compteId).eq("statut", "garde").order("periode", { ascending: false }).limit(120), "banque_imports"),
    partsFiches: () => toutes(() => sb.from("banque_rapprochements").select("id, mouvement_id, cible, cible_id, montant, statut").eq("organisation_id", organisation).eq("statut", "valide").in("cible", ["paiement", "commission", "net", "depense", "rembourse_client"]).order("id"), "banque_rapprochements"),
    reponses: async (ids) => {
      const r = await sb.from("comptabilite_reponses").select("*").in("entite_id", ids).limit(5000);
      if (r.error) {
        if (absente(r.error)) return null;
        throw new Error(`comptabilite_reponses : ${r.error.message}`);
      }
      return r.data || [];
    },
    // Les versements des dossiers d'un client, et les documents d'un dossier (la RLS décide).
    paiementsDossiers: (e, ids) => parLots(ids, (lot) => sb.from("paiements").select("id, dossier_id, montant, date, moyen, type, note, origine_montant, origine_devise").eq("entite_id", e).in("dossier_id", lot).limit(1000), "paiements"),
    documents: (e, ids) => parLots(ids, (lot) => sb.from("documents").select("id, dossier_id, type, date_emission, envoye_le, numero:contenu->>numero").eq("entite_id", e).in("dossier_id", lot).limit(500), "documents"),
    // Les cartes d'argent de cette discussion, la dernière d'abord : « non, c'était 500 » corrige ce que la carte vient de noter.
    // Sans la colonne « resultat » (migration 263), la lecture échoue : la fonction ne propose alors aucune carte d'argent.
    cartes: async () => {
      if (!conversation) return [];
      const r = await sb.from("agent_cartes").select("id, statut, donnees, resultat, agent_conversations!inner(entite_id)").eq("agent_conversations.entite_id", entite).eq("conversation_id", conversation).eq("genre", "argent").neq("statut", "ecartee").order("cree_le", { ascending: false }).limit(10);
      if (r.error) throw new Error(`agent_cartes : ${r.error.message}`);
      return r.data || [];
    },
    paie: async (e) => {
      const [employes, fiches] = await Promise.all([sb.from("paie_employes").select("id, actif, date_entree").eq("entite_id", e).limit(1000), sb.from("paie_fiches").select("periode, statut, employe_id").eq("entite_id", e).order("periode", { ascending: false }).limit(2000)]);
      const err = employes.error || fiches.error;
      if (err) {
        if (absente(err)) return null;
        throw new Error(`paie : ${err.message}`);
      }
      return { employes: employes.data || [], fiches: fiches.data || [] };
    },
    paiements: (e, du, au) => toutes(() => sb.from("paiements").select("*").eq("entite_id", e).gte("date", du).lte("date", au).order("id"), "paiements"),
  };
}
