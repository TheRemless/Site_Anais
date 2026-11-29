// Fonction publique « demande-site » : le gestionnaire de requête, sans dépendance de Deno ni de Supabase (R378-10).
// index.ts lui passe la base (clé de service), l'envoi des notifications, fetch et les secrets ; les tests lui passent une base factice
// (tests/gestion-demande-site-serveur.test.js) et exécutent ainsi le vrai chemin : CORS, pré-vol, refus, Turnstile, écriture, repli.
// Le site est reconnu par l'origine de la requête : une ligne de la table « sites » (migration 159). Voir index.ts pour les protections.
import { origineAdmise, origineLisible, reglageTurnstile, jetonValide, lireDemande, adresseIP, notification, langueNotification, destinataires, REPONSES, reponseInvalide, choisirEntite, TAILLE_MAX, LIMITE_APPAREIL, LIMITE_TOTALE } from "./calc.js";
import { dateDans, fuseauValide } from "../rappels/calc.js";
import { siteDeRepli, repliPour, tableAbsente } from "./repli.js";

const DUREE = 60_000;
const MAX_CACHE = 500;

// base() : un client Supabase (clé de service). envoyerPush(abonnement, charge) : envoie une notification, lève { statusCode } en cas d'échec.
// env : { organisation, origines, turnstile, obligatoire, sel }. attendre(promesse) : garder la fonction en vie après la réponse (EdgeRuntime.waitUntil).
export function creerGestionnaire({ base, envoyerPush = async () => {}, env = {}, fetch: recuperer = fetch, attendre = null, journal = console }) {
  const REPLI = siteDeRepli(env);
  const REPLI_AVANT_159 = siteDeRepli(env, { avant159: true });
  const CACHE = new Map();
  const FUSEAUX = new Map();

  // Le site d'une origine, gardé une minute (une origine inconnue aussi). Une origine illisible n'est jamais lue en base (R378-07).
  async function siteDe(origine) {
    if (!origineLisible(origine)) return null;
    const vu = CACHE.get(origine);
    if (vu && Date.now() - vu.t < DUREE) return vu.site;
    let site = null;
    const { data, error } = await base().rpc("site_de_l_origine", { p_origine: origine });
    if (error) journal.error("site non lu :", error.message);
    else site = (Array.isArray(data) ? data[0] : data) || null;
    if (!site) {
      // Migration 159 pas encore appliquée : le chemin de master (repli.js). Sinon le repli des secrets, pour une origine que la table ne connaît pas.
      site = repliPour(tableAbsente(error) ? REPLI_AVANT_159 : REPLI, origine);
      if (site) journal.warn("site reconnu par le repli SITE_ORGANISATION :", origine);
    }
    // Une erreur de lecture n'est pas gardée : l'appel suivant relit. Au-delà de 500 origines, la plus ancienne sort.
    if (!error) {
      CACHE.delete(origine);
      if (CACHE.size >= MAX_CACHE) CACHE.delete(CACHE.keys().next().value);
      CACHE.set(origine, { site, t: Date.now() });
    }
    return site;
  }

  // Fuseau de l'organisation (organisations.fuseau) : « aujourd'hui » d'une demande est celui du site.
  async function fuseauDe(organisation) {
    const lu = FUSEAUX.get(organisation);
    if (lu) return lu;
    const { data, error } = await base().from("organisations").select("fuseau").eq("id", organisation).maybeSingle();
    if (error) return fuseauValide(null);
    const f = fuseauValide(data && data.fuseau);
    FUSEAUX.set(organisation, f);
    return f;
  }

  function entetesCors(origine, site) {
    const h = { "Content-Type": "application/json", Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (origine && origineAdmise(origine, site)) {
      h["Access-Control-Allow-Origin"] = origine;
      h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
      h["Access-Control-Allow-Headers"] = "Content-Type";
      h["Access-Control-Max-Age"] = "86400";
    }
    return h;
  }
  const repondre = (r, origine, site) => new Response(JSON.stringify(r.corps), { status: r.status, headers: entetesCors(origine, site) });

  async function empreinte(ip) {
    const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.sel || ""}|${ip}`)));
    return Array.from(octets.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // Cloudflare Turnstile : "verifie" pour un jeton valide sur le nom d'hôte de la requête, true pour une demande admise sans vérification, false pour un refus.
  async function turnstileOk(db, site, jeton, ip, origine) {
    const r = reglageTurnstile(site, env);
    if (!r.source) return !r.obligatoire;
    let secret = r.source === "env" ? env.turnstile : "";
    if (r.source === "vault") {
      const { data, error } = await db.rpc("site_turnstile", { p_site: site.id });
      if (error || typeof data !== "string" || !data) {
        journal.error("clé Turnstile non lue :", error?.message || "vide");
        return !r.obligatoire;
      }
      secret = data;
    }
    if (typeof jeton !== "string" || !jeton) return !r.obligatoire;
    try {
      const corps = new FormData();
      corps.append("secret", secret);
      corps.append("response", jeton.slice(0, 2048));
      if (ip) corps.append("remoteip", ip);
      const rep = await recuperer("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: corps, signal: AbortSignal.timeout(4000) });
      const res = await rep.json();
      return jetonValide(res, origine) ? "verifie" : false;
    } catch {
      // Cloudflare injoignable : on ne perd pas une vraie demande pour autant, sauf si la vérification est obligatoire.
      return !r.obligatoire;
    }
  }

  // Lit le corps sans jamais dépasser la taille admise (un en-tête Content-Length peut manquer ou mentir).
  async function lireCorps(req) {
    const lecteur = req.body?.getReader();
    if (!lecteur) return "";
    const morceaux = [];
    let total = 0;
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      total += value.length;
      if (total > TAILLE_MAX) {
        await lecteur.cancel();
        return null;
      }
      morceaux.push(value);
    }
    const tout = new Uint8Array(total);
    let i = 0;
    for (const m of morceaux) (tout.set(m, i), (i += m.length));
    return new TextDecoder().decode(tout);
  }

  // Envoie la notification aux appareils abonnés des personnes qui lisent les demandes de l'entreprise, chacune dans sa langue.
  async function prevenir(db, organisation, ecrite, ligne, aujourdhui, entreprise) {
    const [profils, membres, roles] = await Promise.all([
      // Seulement les comptes de l'organisation du site : un administrateur d'une autre organisation ne reçoit rien.
      db.from("profils").select("user_id, actif, super_admin, langue").eq("organisation_id", organisation),
      db.from("membres").select("user_id, entite_id, role_id").eq("entite_id", ecrite.entite_id),
      db.from("roles").select("id, portee, permissions").eq("entite_id", ecrite.entite_id),
    ]);
    for (const r of [profils, membres, roles]) if (r.error) throw new Error(r.error.message);
    const ids = destinataires({ entiteId: ecrite.entite_id, profils: profils.data, membres: membres.data, roles: roles.data });
    if (!ids.length) return;
    const abos = await db.from("abonnements_push").select("id, user_id, endpoint, p256dh, auth").in("user_id", ids);
    if (abos.error) throw new Error(abos.error.message);
    if (!abos.data?.length) return;
    const langueDe = new Map((profils.data || []).map((p) => [p.user_id, langueNotification(p.langue)]));
    // L'adresse ouvre la boîte dans la bonne entreprise (l'outil change d'entreprise s'il le faut).
    const charges = new Map();
    const charge = (langue) => {
      if (!charges.has(langue)) charges.set(langue, JSON.stringify({ ...notification(ligne, aujourdhui, entreprise, { langue }), url: `/gestion/#/demandes?entite=${ecrite.entite_id}` }));
      return charges.get(langue);
    };
    for (const abo of abos.data) {
      try {
        await envoyerPush({ endpoint: abo.endpoint, keys: { p256dh: abo.p256dh, auth: abo.auth } }, charge(langueDe.get(abo.user_id) || "fr"));
      } catch (err) {
        // 404 et 410 : l'appareil s'est désabonné, on retire l'abonnement (même règle que les rappels).
        const code = err?.statusCode;
        if (code === 404 || code === 410) await db.from("abonnements_push").delete().eq("id", abo.id);
      }
    }
  }

  return async function gerer(req) {
    const origine = req.headers.get("origin");
    // Méthode contrôlée avant toute lecture en base (R378-07).
    if (req.method !== "OPTIONS" && req.method !== "POST") return repondre(REPONSES.methode, origine, null);
    const site = await siteDe(origine);
    const admise = origineAdmise(origine, site);
    if (req.method === "OPTIONS") return new Response(null, { status: admise ? 204 : 403, headers: entetesCors(origine, site) });
    // Un navigateur envoie toujours l'origine sur un POST d'une autre adresse : sans elle, ou d'un site inconnu, on refuse.
    if (!admise || !site) return repondre(REPONSES.origine, origine, site);
    const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    // text/plain : le site l'envoie ainsi pour éviter la requête de contrôle CORS (un envoi « keepalive » doit rester simple).
    if (type !== "application/json" && type !== "text/plain") return repondre(REPONSES.type, origine, site);
    if (Number(req.headers.get("content-length") || 0) > TAILLE_MAX) return repondre(REPONSES.trop_gros, origine, site);
    const corps = await lireCorps(req);
    if (corps === null) return repondre(REPONSES.trop_gros, origine, site);

    const aujourdhui = dateDans(await fuseauDe(site.organisation_id));
    let ligne;
    try {
      ligne = lireDemande(corps, { aujourdhui, site, origine });
    } catch (e) {
      return repondre(e.code === "trop_gros" ? REPONSES.trop_gros : reponseInvalide(e), origine, site);
    }
    // Robot : on répond comme pour une vraie demande, sans rien écrire, pour ne pas lui apprendre le piège.
    if (ligne.piege) return repondre(REPONSES.ok, origine, site);

    const db = base();
    const ip = adresseIP(req.headers);
    let jeton = null;
    try {
      jeton = JSON.parse(corps).turnstile_token;
    } catch {
      /* déjà lu plus haut */
    }
    const turnstile = await turnstileOk(db, site, jeton, ip, origine);
    if (!turnstile) return repondre(REPONSES.captcha, origine, site);

    try {
      // Sans adresse IP connue, pas de limite par appareil (tous les visiteurs partageraient la même) : seule la limite de l'organisation s'applique.
      const ipEmpreinte = ip ? await empreinte(ip) : null;
      const depuis = (min) => new Date(Date.now() - min * 60000).toISOString();
      const [appareil, entites] = await Promise.all([
        ipEmpreinte ? db.from("demandes_site").select("id", { count: "exact", head: true }).eq("ip_empreinte", ipEmpreinte).gte("created_at", depuis(LIMITE_APPAREIL.minutes)) : Promise.resolve({ count: 0, error: null }),
        // Entreprises de l'organisation du site qui publient : la marque reçue doit être le slug de l'une d'elles, et une marque du site.
        db.from("entites").select("id, nom, slug").eq("organisation_id", site.organisation_id).eq("publie_site", true),
      ]);
      for (const r of [appareil, entites]) if (r.error) throw new Error(r.error.message);
      const ids = (entites.data || []).map((e) => e.id);
      // Garde-fou par organisation : seules ses demandes comptent, la rafale reçue par le site d'un autre client ne bloque pas celui-ci.
      const toutes = ids.length ? await db.from("demandes_site").select("id", { count: "exact", head: true }).in("entite_id", ids).gte("created_at", depuis(LIMITE_TOTALE.minutes)) : { count: 0, error: null };
      if (toutes.error) throw new Error(toutes.error.message);
      // Limites, puis marque inconnue, hors du site ou d'une autre organisation (la base la refuserait aussi, controler_marques_site) : rien n'est écrit.
      const { reponse, entite } = choisirEntite({ marque: ligne.marque, entites: entites.data, marques: site.marques, appareil: appareil.count || 0, organisation: toutes.count || 0, verifie: turnstile === "verifie" });
      if (reponse) return repondre(reponse, origine, site);

      const ecrire = (l) => db.from("demandes_site").insert({ ...l, entite_id: entite.id, ip_empreinte: ipEmpreinte }).select("id, entite_id").single();
      let { data: ecrite, error } = await ecrire(ligne);
      // Fonction déployée avant la migration 159 (colonne page_privee absente) : la demande est écrite sans ce champ plutôt que perdue.
      if (error && (error.code === "42703" || error.code === "PGRST204") && /page_privee/.test(error.message || "")) {
        const { page_privee: _ignore, ...sans } = ligne;
        ({ data: ecrite, error } = await ecrire(sans));
      }
      if (error || !ecrite) throw new Error(error ? error.message : "demande non relue");

      // La notification part après la réponse : le site n'attend pas Apple ni Google.
      const envoi = prevenir(db, site.organisation_id, ecrite, ligne, aujourdhui, entite.nom).catch((err) => journal.error("notification non envoyée :", String(err?.message || err)));
      if (attendre) attendre(envoi);
      else await envoi;
      return repondre(REPONSES.ok, origine, site);
    } catch (err) {
      journal.error("demande non écrite :", String(err?.message || err));
      return repondre(REPONSES.serveur, origine, site);
    }
  };
}
