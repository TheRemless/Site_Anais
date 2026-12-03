// Agent de Gestion : d'où l'Assistant lit les relevés de la Banque (ctx.banque de banque-lecture.js). LECTURE SEULE, avec la session de la
// personne (`sb`, jamais la clé de service) : aucun insert, update, upsert ni delete, aucun appel d'une fonction de geste (banque_valider,
// banque_refuser, banque_classer, banque_ignorer, banque_rouvrir). Les seules fonctions appelées : permissions_dans, banque_peut,
// banque_mouvements_import, banque_rapprochements_import (migration 213, qui masque les lignes de salaire sans « salaires.voir ») et
// banque_nets_sortis (migration 217) et voit_tout (la portée, pour réserver la discussion). Un test lit ce fichier pour le vérifier ; la vérification sur une base Postgres en mémoire
// (docs/gestion/verif-agent-banque.mjs) le fait tourner contre les vraies migrations, avec les règles RLS.
//
// Fichier JS sans dépendance, pour que le même code tourne dans Deno (fonction « agent ») et dans les essais sous Node.
// Chaque lecture d'une table nomme l'organisation ou les entreprises de l'organisation (règle G7 des contrôles de code en dur).

// Les identifiants par lots de 100 (une adresse trop longue serait refusée).
async function parLots(ids, lire) {
  const tous = [...new Set((ids || []).filter(Boolean))];
  const out = [];
  for (let i = 0; i < tous.length; i += 100) out.push(...(await lire(tous.slice(i, i + 100))));
  return out;
}

// `candidats` : paiementsCandidats de l'écran « Expliquer » (compta-lecture.js, regroupé depuis banque-fiches.mjs), passé par la fonction.
export function creerSourceBanque({ sb, organisation, candidats = null }) {
  const lire = async (requete, table) => {
    const { data, error } = await requete;
    if (error) throw new Error(`${table} : ${error.message}`);
    return data || [];
  };
  // « banque.voir » : l'option allumée pour l'organisation et le droit tenu dans l'entreprise (banque_peut).
  const peutBanque = async (e) => {
    const r = await sb.rpc("banque_peut", { e, p: "banque.voir" });
    if (r.error) throw new Error(`banque_peut : ${r.error.message}`);
    return r.data === true;
  };
  const entitesOrg = async () => (await lire(sb.from("entites").select("id").eq("organisation_id", organisation), "entites")).map((x) => x.id);
  // Les pages de 1000 lignes d'une fonction qui rend un tableau de lignes (l'API coupe à mille).
  const pages = async (nom, args) => {
    const out = [];
    for (let de = 0; de < 5000; de += 1000) {
      const r = await sb.rpc(nom, args).order("id").range(de, de + 999);
      if (r.error) throw new Error(`${nom} : ${r.error.message}`);
      out.push(...(r.data || []));
      if ((r.data || []).length < 1000) break;
    }
    return out;
  };
  const COL_NET = "id, entite_id, reservation_id, net_prevu, net_paye, commission_prevue, commission_recue, commission_recue_le";
  const permissionsDe = async (e) => {
    const r = await sb.rpc("permissions_dans", { e });
    if (r.error) throw new Error(`permissions_dans : ${r.error.message}`);
    return r.data || [];
  };
  // Au-delà, une liste coupée donnerait une réservation incomplète : on refuse.
  const toutesLesEntreprises = async () => {
    const ids = await entitesOrg();
    if (!ids.length || ids.length >= 500) throw new Error("entites : liste des entreprises inutilisable");
    return ids;
  };
  return {
    permis: true,
    organisation,
    peutBanque,
    // Pour réserver une discussion (droitsAReserver) : les droits et la portée de la personne dans chaque entreprise. Toute panne lève.
    droitsStricts: async () =>
      Promise.all(
        (await toutesLesEntreprises()).map(async (id) => {
          const [permissions, v] = await Promise.all([permissionsDe(id), sb.rpc("voit_tout", { e: id })]);
          if (v.error) throw new Error(`voit_tout : ${v.error.message}`);
          return { id, permissions, voit_tout: v.data === true };
        })
      ),
    // « banque.voir » reste dans la liste d'une entreprise seulement si banque_peut le confirme ; une lecture en échec : une panne.
    droits: async () => {
      const out = {};
      await Promise.all(
        (await entitesOrg()).map(async (id) => {
          const [p, v] = await Promise.all([permissionsDe(id), peutBanque(id)]);
          out[id] = p.filter((d) => d !== "banque.voir" || v);
        })
      );
      return out;
    },
    comptes: () => lire(sb.from("banque_comptes").select("id, organisation_id, entite_id, banque, libelle, numero, devise").eq("organisation_id", organisation).limit(50), "banque_comptes"),
    imports: (ids) => lire(sb.from("banque_imports").select("id, compte_id, periode, statut, controles").eq("organisation_id", organisation).in("compte_id", ids).eq("statut", "garde").order("periode", { ascending: false }).limit(120), "banque_imports"),
    // Les fonctions de l'écran : le montant sans le détail pour une ligne de salaire sans « salaires.voir » (migration 213).
    mouvements: async (importId) => {
      const r = await sb.rpc("banque_mouvements_import", { p_import: importId });
      if (r.error) throw new Error(`banque_mouvements_import : ${r.error.message}`);
      return Array.isArray(r.data) ? r.data : [];
    },
    rapprochements: (importId) => pages("banque_rapprochements_import", { p_import: importId }),
    questions: (mouvementId) => lire(sb.from("banque_questions").select("question, choix, statut, reponse, mouvements").eq("organisation_id", organisation).contains("mouvements", [mouvementId]).order("cree_le").limit(5), "banque_questions"),
    // Une ligne par sa référence « M-… » (huit premiers caractères) : la base décide (une ligne de salaire cachée ne se voit pas ici).
    trouver: async (p, compteIds) => {
      const l = await lire(sb.from("banque_mouvements").select("id, import_id").eq("organisation_id", organisation).in("compte_id", compteIds).gte("id", `${p}-0000-0000-0000-000000000000`).lte("id", `${p}-ffff-ffff-ffff-ffffffffffff`).limit(2), "banque_mouvements");
      if (l.length !== 1) return null;
      const i = await lire(sb.from("banque_imports").select("id, periode").eq("organisation_id", organisation).eq("id", l[0].import_id).limit(1), "banque_imports");
      return i[0] ? { import_id: i[0].id, periode: i[0].periode } : null;
    },
    // Les services (commissions et nets) visés ou possibles, avec leur dossier, leur client, leur partenaire et ce qui est déjà rapproché.
    fiches: async (c) => {
      const org = await entitesOrg();
      let nets = [];
      if (c.ids && c.ids.length) nets = await parLots(c.ids.slice(0, 300), (lot) => lire(sb.from("reservations_nets").select(COL_NET).in("entite_id", org).in("id", lot).limit(100), "reservations_nets"));
      else if (c.entites && c.entites.length && c.min !== undefined && c.max !== undefined) {
        const [a, b] = c.cible === "net" ? ["net_prevu", "net_paye"] : ["commission_prevue", "commission_recue"];
        const [min, max] = [Number(c.min).toFixed(2), Number(c.max).toFixed(2)];
        nets = await lire(sb.from("reservations_nets").select(COL_NET).in("entite_id", c.entites.filter((x) => org.includes(x))).or(`and(${a}.gte.${min},${a}.lte.${max}),and(${b}.gte.${min},${b}.lte.${max})`).limit(300), "reservations_nets");
      }
      const reservations = await parLots(nets.map((n) => n.reservation_id), (lot) => lire(sb.from("reservations").select("id, dossier_id, partenaire_id, libelle, date_service, statut").in("entite_id", org).in("id", lot).limit(100), "reservations"));
      const dossiers = await parLots(reservations.map((r) => r.dossier_id), (lot) => lire(sb.from("dossiers").select("id, ref, client_id, annule").in("entite_id", org).in("id", lot).limit(100), "dossiers"));
      const [clients, partenaires, valides, reglages] = await Promise.all([
        parLots(dossiers.map((d) => d.client_id), (lot) => lire(sb.from("clients").select("id, prenom, nom").in("entite_id", org).in("id", lot).limit(100), "clients")),
        parLots(reservations.map((r) => r.partenaire_id), (lot) => lire(sb.from("partenaires").select("id, nom").in("entite_id", org).in("id", lot).limit(100), "partenaires")),
        parLots(nets.map((n) => n.id), (lot) => lire(sb.from("banque_rapprochements").select("id, cible, cible_id, montant").eq("organisation_id", organisation).eq("statut", "valide").in("cible", ["net", "commission"]).in("cible_id", lot).limit(1000), "banque_rapprochements")),
        lire(sb.from("reglages").select("entite_id, devise:valeur->>devise").in("entite_id", [...new Set(nets.map((n) => n.entite_id))]), "reglages"),
      ]);
      return { nets, reservations, dossiers, clients, partenaires, valides, devises: Object.fromEntries(reglages.map((g) => [g.entite_id, g.devise || ""])) };
    },
    // Les paiements des clients autour d'une date, par entreprise (la base les réserve à « finances.voir »), classés comme à l'écran.
    paiements: candidats
      ? async ({ entites, date, montant, recherche, devise }) => {
          const org = await entitesOrg();
          const ids = (entites || []).filter((x) => org.includes(x));
          if (!ids.length) return [];
          const jour = date ? Date.parse(`${date}T00:00:00Z`) : null;
          const borne = (n) => new Date(jour + n * 86400000).toISOString().slice(0, 10);
          let q = sb.from("paiements").select("id, entite_id, dossier_id, montant, date, moyen").in("entite_id", ids);
          if (jour !== null) q = q.gte("date", borne(-45)).lte("date", borne(45));
          const paiements = await lire(q.order("date", { ascending: false }).limit(1000), "paiements");
          const dossiers = await parLots(paiements.map((p) => p.dossier_id), (lot) => lire(sb.from("dossiers").select("id, ref, client_id").in("entite_id", ids).in("id", lot).limit(100), "dossiers"));
          const [clients, resumes, valides, reglages] = await Promise.all([
            parLots(dossiers.map((d) => d.client_id), (lot) => lire(sb.from("clients").select("id, prenom, nom").in("entite_id", org).in("id", lot).limit(100), "clients")),
            parLots(dossiers.map((d) => d.id), (lot) => lire(sb.from("dossiers_resume").select("dossier_id, devise").in("entite_id", ids).in("dossier_id", lot).limit(100), "dossiers_resume")),
            parLots(paiements.map((p) => p.id), (lot) => lire(sb.from("banque_rapprochements").select("cible_id, montant").eq("organisation_id", organisation).eq("statut", "valide").eq("cible", "paiement").in("cible_id", lot).limit(1000), "banque_rapprochements")),
            lire(sb.from("reglages").select("entite_id, devise:valeur->>devise").in("entite_id", ids), "reglages"),
          ]);
          const devises = new Map(resumes.map((r) => [r.dossier_id, r.devise]));
          const deja = new Map();
          for (const v of valides) deja.set(`paiement:${v.cible_id}`, (deja.get(`paiement:${v.cible_id}`) || 0) + Math.round(Number(v.montant) * 100));
          const parEntite = Object.fromEntries(reglages.map((g) => [g.entite_id, g.devise || ""]));
          return candidats({ dossiers: dossiers.map((d) => ({ ...d, devise: devises.get(d.id) || "" })), clients }, paiements, { montant, date, recherche, deja, devise, deviseDe: (e) => parEntite[e] || "", autresDevises: true, limite: 40 });
        }
      : undefined,
    // La fonction de la migration 217 revérifie « partenaires.nets » et « dossiers.lire ».
    netsSortis: async (entiteId) => {
      const r = await sb.rpc("banque_nets_sortis", { p_entite: entiteId });
      if (r.error) throw new Error(`banque_nets_sortis : ${r.error.message}`);
      return r.data || [];
    },
  };
}
