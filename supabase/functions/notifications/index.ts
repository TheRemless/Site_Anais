// Fonction « notifications » : le distributeur des notifications de Gestion (lot L19, 29.11.2026). Elle n'écrit aucune notification, elle
// envoie celles que notifier() (migration 177) a mises en file.
// Façons de l'appeler (jeton du cron RAPPELS_SECRET ou clé de service, jamais une session de l'outil) :
// - { "mode": "distribuer" } chaque minute par pg_cron (cron-notifications.sql), et aussitôt par _socle/notifier.js quand une
//   notification urgente vient d'être écrite. Elle prend les push dus (fenêtre de regroupement passée, hors heures de silence de la
//   personne), un message par appareil et par groupe, les envoie, puis note le résultat. Un appareil qui répond 404 ou 410 est retiré.
// - { "mode": "purger" } : les notifications de plus de 90 jours (le cron le fait aussi en SQL, une fois par jour).
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { chargePush, optionsPush, paquets, parPaquets, resultatEnvoi } from "./calc.js";

const json = (corps: unknown, status = 200) => new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

// Comparaison en temps constant : on compare les empreintes pour que la durée ne révèle pas combien de caractères du secret sont justes.
async function memeSecret(a: string, b: string) {
  const empreinte = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)));
  const [ha, hb] = await Promise.all([empreinte(a), empreinte(b)]);
  let ecart = 0;
  for (let i = 0; i < ha.length; i++) ecart |= ha[i] ^ hb[i];
  return ecart === 0;
}

async function autorise(jeton: string) {
  if (!jeton) return false;
  for (const nom of ["RAPPELS_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) {
    const attendu = Deno.env.get(nom);
    if (attendu && (await memeSecret(jeton, attendu))) return true;
  }
  return false;
}

const LOT = 200; // envois pris par passage
const PASSAGES = 5; // au plus 1 000 envois par appel ; le reste attend la minute suivante
const LARGEUR = 10; // envois en parallèle
const NOTE = 20; // groupes envoyés avant de noter leurs résultats (R382-13 : une coupure ne fait repartir que le paquet en cours)

type Groupe = { envois: number[]; nombre: number; type: string; titre: string; corps: string; lien: string | null; urgence: string; expire_le: string; cle_groupe: string | null; endpoint: string; p256dh: string; auth: string; langue: string; nonlus: number };

// deno-lint-ignore no-explicit-any
async function distribuer(db: any) {
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT")!, Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);
  const total = { groupes: 0, envoyes: 0, echecs: 0, retires: 0 };
  for (let passage = 0; passage < PASSAGES; passage++) {
    const pris = await db.rpc("notifications_a_distribuer", { p_limite: LOT });
    if (pris.error) throw new Error(pris.error.message);
    const groupes = (pris.data || []) as Groupe[];
    if (!groupes.length) break;
    for (const paquet of paquets(groupes, NOTE)) {
      const resultats = await parPaquets(paquet, LARGEUR, async (g: Groupe) => {
        try {
          await webpush.sendNotification({ endpoint: g.endpoint, keys: { p256dh: g.p256dh, auth: g.auth } }, chargePush(g), optionsPush(g));
          return resultatEnvoi(g, null);
        } catch (err) {
          return resultatEnvoi(g, err);
        }
      });
      const note = await db.rpc("notifications_distribuees", { p_resultats: resultats });
      if (note.error) throw new Error(note.error.message);
      total.envoyes += note.data?.envoyes || 0;
      total.echecs += note.data?.echecs || 0;
      total.retires += note.data?.retires || 0;
    }
    total.groupes += groupes.length;
    if (groupes.reduce((n, g) => n + g.envois.length, 0) < LOT) break;
  }
  return total;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erreur: "méthode non permise" }, 405);
  const jeton = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!(await autorise(jeton))) return json({ erreur: "non autorisé" }, 401);
  const demande = (await req.json().catch(() => null)) || {};
  const mode = demande.mode || "distribuer";
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    if (mode === "distribuer") return json({ ok: true, ...(await distribuer(db)) });
    if (mode === "purger") {
      const r = await db.rpc("purger_notifications");
      if (r.error) throw new Error(r.error.message);
      return json({ ok: true, purgees: r.data });
    }
    return json({ erreur: "mode inconnu" }, 400);
  } catch (err) {
    return json({ erreur: String((err && (err as Error).message) || err).slice(0, 300) }, 500);
  }
});
