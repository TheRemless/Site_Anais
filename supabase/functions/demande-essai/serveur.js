// Fonction publique « demande-essai » : le gestionnaire de requête, sans dépendance de Deno ni de Supabase (même forme que demande-site/serveur.js).
// index.ts lui passe la base (clé de service), fetch et les secrets ; les tests lui passent une base factice (tests/gestion-demande-essai.test.js)
// et exécutent ainsi le vrai chemin : CORS, pré-vol, refus, Turnstile, quotas, écriture, notification.
//
// Hostile par défaut. Une requête passe dans cet ordre, et s'arrête au premier refus :
//   méthode (GET pour la configuration, POST pour une demande, OPTIONS pour le pré-vol) ; origine de l'outil (INVITATION_ORIGINES, sinon tout
//   est refusé) ; type JSON ; taille annoncée puis lue (8 Ko au plus, lecture coupée au-delà) ; lecture stricte de chaque champ ; champ leurre ;
//   formulaire ouvert et clé Turnstile posée (sinon « fermee ») ; jeton Turnstile vérifié chez Cloudflare sur le nom d'hôte de l'outil (absent,
//   faux, expiré, déjà servi ou Cloudflare injoignable : refusé) ; sel posé ; dépôt en base avec ses quotas (deposer_demande_essai).
// Jamais dans un journal : l'IP, l'e-mail, le nom ou tout autre champ saisi. Seuls des codes d'erreur y vont.
import { TAILLE_MAX, REPONSES, reponseInvalide, reponseDepot, lireDemande, origineAdmise, lireOrigines, jetonValide, configPublique, texteNotification, texteAlertePlafond } from "./calc.js";
import { adresseIP } from "../demande-site/calc.js";
import { notifier as notifierParDefaut } from "../_socle/notifier.js";

// base() : un client Supabase (clé de service). env : { origines, sel }. attendre(promesse) : garder la fonction en vie après la réponse.
export function creerGestionnaire({ base, env = {}, fetch: recuperer = fetch, attendre = null, journal = console, notifier = notifierParDefaut }) {
  const ORIGINES = lireOrigines(env.origines);
  const ENTETES_ADRESSE = ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"];
  let entetesNotes = false;
  if (!ORIGINES.length) journal.error("demande-essai : INVITATION_ORIGINES vide, toute requête est refusée");

  function entetes(origine) {
    const h = { "Content-Type": "application/json", Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (origineAdmise(origine, ORIGINES)) {
      h["Access-Control-Allow-Origin"] = origine;
      h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      h["Access-Control-Allow-Headers"] = "Content-Type";
      h["Access-Control-Max-Age"] = "86400";
    }
    return h;
  }
  const repondre = (r, origine) => new Response(JSON.stringify(r.corps), { status: r.status, headers: entetes(origine) });

  async function empreinte(ip) {
    const octets = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`essai|${env.sel}|${ip}`)));
    return Array.from(octets.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  }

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
        await lecteur.cancel().catch(() => {});
        return null;
      }
      morceaux.push(value);
    }
    const tout = new Uint8Array(total);
    let i = 0;
    for (const m of morceaux) (tout.set(m, i), (i += m.length));
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(tout);
    } catch {
      return undefined;
    }
  }

  async function configuration(db) {
    const { data, error } = await db.rpc("essai_config");
    if (error) {
      journal.error("demande-essai : configuration non lue", error.code || "");
      return null;
    }
    return data;
  }

  // Rend "ok", "refuse" (jeton absent, faux, expiré, autre nom d'hôte, Cloudflare injoignable) ou "cle" (clé illisible : panne de notre côté).
  async function turnstileOk(db, jeton, ip, origine) {
    if (!jeton) return "refuse";
    const { data: secret, error } = await db.rpc("essai_turnstile");
    if (error || typeof secret !== "string" || !secret) {
      journal.error("demande-essai : clé Turnstile non lue", error?.code || "vide");
      return "cle";
    }
    try {
      const corps = new URLSearchParams({ secret, response: jeton, ...(ip ? { remoteip: ip } : {}) });
      const rep = await recuperer("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: corps, signal: AbortSignal.timeout(5000) });
      return jetonValide(await rep.json(), origine) ? "ok" : "refuse";
    } catch {
      // Cloudflare injoignable : refusé. Le prospect peut réessayer ; une demande non vérifiée n'entre jamais.
      return "refuse";
    }
  }

  async function prevenir(db, options) {
    const { data: org, error } = await db.rpc("organisation_editrice");
    if (error || !org) return void journal.error("demande-essai : organisation éditrice introuvable", error?.code || "vide");
    await notifier(db, { organisation: org, cible: { plateforme: true }, lien: "#/demandes-essai", ...options });
  }
  // Après la réponse quand la plateforme le permet : le prospect n'attend ni le distributeur ni la base.
  const ensuite = async (promesse, code) => {
    const envoi = promesse.catch((err) => journal.error("demande-essai : " + code, String(err?.code || "")));
    if (attendre) attendre(envoi);
    else await envoi;
  };

  return async function gerer(req) {
    const origine = req.headers.get("origin");
    if (!["GET", "POST", "OPTIONS"].includes(req.method)) return repondre(REPONSES.methode, origine);
    const admise = origineAdmise(origine, ORIGINES);
    if (req.method === "OPTIONS") return new Response(null, { status: admise ? 204 : 403, headers: entetes(origine) });
    if (!admise) return repondre(REPONSES.origine, origine);
    const db = base();

    if (req.method === "GET") {
      const cfg = await configuration(db);
      if (!cfg) return repondre(REPONSES.indisponible, origine);
      return repondre({ status: 200, corps: configPublique(cfg) }, origine);
    }

    const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return repondre(REPONSES.type, origine);
    if (Number(req.headers.get("content-length") || 0) > TAILLE_MAX) return repondre(REPONSES.trop_gros, origine);
    const corps = await lireCorps(req);
    if (corps === null) return repondre(REPONSES.trop_gros, origine);
    if (corps === undefined) return repondre(reponseInvalide("corps"), origine);
    let lu;
    try {
      lu = lireDemande(corps);
    } catch (e) {
      return repondre(reponseInvalide(e.champ || "corps"), origine);
    }
    // Robot : même réponse qu'une vraie demande, rien n'est écrit, rien n'est vérifié chez Cloudflare. Le refus est compté (réglages de
    // l'éditeur) et journalisé par son seul code : si de vraies personnes y tombent, Jérémy le voit (R393-14).
    if (lu.piege) {
      journal.error("demande-essai : leurre rempli");
      await ensuite(base().rpc("noter_essai", { p_genre: "leurre" }).then((r) => { if (r && r.error) throw r.error; }), "leurre non compté");
      return repondre(REPONSES.recue, origine);
    }

    const cfg = configPublique(await configuration(db));
    if (!cfg.pret) return repondre(REPONSES.fermee, origine);
    const ip = adresseIP(req.headers);
    // R393-03 : quel en-tête d'adresse la plateforme pose et écrase devant la fonction n'est pas encore prouvé. Une fois par instance, le
    // journal dit lesquels sont PRÉSENTS (oui ou non, jamais leur valeur), pour le vérifier sur le projet avant l'ouverture.
    if (!entetesNotes) {
      entetesNotes = true;
      (journal.warn || journal.error).call(journal, "demande-essai : en-têtes d'adresse présents", JSON.stringify(Object.fromEntries(ENTETES_ADRESSE.map((n) => [n, req.headers.has(n)]))));
    }
    const verifie = await turnstileOk(db, lu.jeton, ip, origine);
    if (verifie === "cle") return repondre(REPONSES.indisponible, origine);
    if (verifie !== "ok") return repondre(REPONSES.verification, origine);
    if (!env.sel) {
      journal.error("demande-essai : DEMANDES_SEL vide, dépôt refusé");
      return repondre(REPONSES.indisponible, origine);
    }

    try {
      // Sans adresse lisible, la demande compte dans un seau commun au lieu d'échapper au quota par appareil (R393-03).
      const ipEmpreinte = await empreinte(ip || "adresse-inconnue");
      const { data, error } = await db.rpc("deposer_demande_essai", { p_demande: lu.demande, p_ip: ipEmpreinte, p_cle: lu.cle });
      if (error) throw Object.assign(new Error("depot"), { code: error.code || "" });
      const resultat = data && data.resultat;
      if (resultat === "ecrite" && data.id) await ensuite(prevenir(db, { type: "plateforme.essai_demande", texte: texteNotification, cleUnique: `essai:${data.id}`, cleGroupe: "essais" }), "notification non envoyée");
      // Premier refus « plafond » de la fenêtre de 24 heures : l'éditeur le sait tout de suite (R393-02). Le compteur est déjà tenu en base.
      if (resultat === "plafond" && data.alerter === true) await ensuite(prevenir(db, { type: "plateforme.essai_plafond", texte: texteAlertePlafond, cleUnique: `essai-plafond:${new Date().toISOString().slice(0, 13)}` }), "alerte de plafond non envoyée");
      return repondre(reponseDepot(resultat), origine);
    } catch (err) {
      journal.error("demande-essai : dépôt impossible", String(err?.code || ""));
      return repondre(REPONSES.indisponible, origine);
    }
  };
}
