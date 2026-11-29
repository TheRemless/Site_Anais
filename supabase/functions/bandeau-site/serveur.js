// Fonction publique « bandeau-site » : le gestionnaire de requête, sans dépendance de Deno ni de Supabase (R378-10). index.ts lui passe la base ;
// les tests (tests/gestion-demande-site-serveur.test.js) l'exécutent avec une base factice.
import { reponsePublique, siteDemande, entitesDuSite } from "./calc.js";
import { organisationDeRepli, tableAbsente } from "../demande-site/repli.js";

export const ENTETES = {
  "Content-Type": "application/json; charset=utf-8",
  // Données publiques sans cookie ni jeton : lisibles de partout, le site les lit côté navigateur.
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  // La réponse dépend du site : par son paramètre, ou par l'origine de la page.
  Vary: "Origin",
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  "X-Content-Type-Options": "nosniff",
};

export function creerBandeau({ base, env = {}, journal = console }) {
  const vide = (maintenant, cache = "public, max-age=15") => new Response(JSON.stringify({ version: 1, generated_at: maintenant, banners: [] }), { status: 200, headers: { ...ENTETES, "Cache-Control": cache } });
  return async function gerer(req) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: ENTETES });
    if (req.method !== "GET" && req.method !== "HEAD") return new Response(JSON.stringify({ error: "method" }), { status: 405, headers: ENTETES });
    const db = base();
    const maintenant = new Date().toISOString();
    const parametre = siteDemande(req.url);
    const origine = req.headers.get("origin");
    const lu = parametre
      ? await db.rpc("site_par_id", { p_site: parametre })
      : origine && origine.length <= 200
        ? await db.rpc("site_de_l_origine", { p_origine: origine })
        : { data: null, error: null };
    if (lu.error && !tableAbsente(lu.error)) journal.error("site non lu :", lu.error.message);
    const site = (Array.isArray(lu.data) ? lu.data[0] : lu.data) || null;
    // Sans site : le repli des secrets ; avant la migration 159, l'organisation de master (repli.js). Un site demandé par son identifiant et inconnu
    // n'a pas de repli : le repli ne vaut que pour l'ancien appel sans paramètre.
    const organisation = site ? site.organisation_id : parametre ? null : organisationDeRepli(env, { avant159: tableAbsente(lu.error) });
    if (!organisation) return vide(maintenant, lu.error ? "public, max-age=15" : "public, max-age=60");
    if (!site) journal.warn("bandeaux servis par le repli SITE_ORGANISATION");
    // Seulement les bandeaux des entreprises de l'organisation du site qui publient, parmi les marques du site.
    const ent = await db.from("entites").select("id, slug, publie_site").eq("organisation_id", organisation).eq("publie_site", true);
    const ids = entitesDuSite(ent.data, site ? site.marques : null).map((e) => e.id);
    if (ent.error || !ids.length) {
      if (ent.error) journal.error("entreprises non lues :", ent.error.message);
      return vide(maintenant);
    }
    const { data, error } = await db
      .from("bandeaux_site")
      .select("id, marques, type, texte, valeurs, lien, lien_page, cible, sections, produits, debut, fin, fermable, priorite, actif")
      .eq("actif", true)
      .in("entite_id", ids)
      .lte("debut", maintenant)
      .or(`fin.is.null,fin.gt.${maintenant}`)
      .limit(50);
    if (error) {
      journal.error("bandeaux non lus :", error.message);
      // Le site n'affiche rien plutôt qu'une erreur : liste vide, cache très court.
      return vide(maintenant);
    }
    return new Response(req.method === "HEAD" ? null : JSON.stringify(reponsePublique(data || [])), { status: 200, headers: ENTETES });
  };
}
