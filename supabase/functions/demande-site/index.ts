// Fonction publique « demande-site » : reçoit la copie d'une demande de réservation envoyée depuis la feuille d'un site public (ou d'une de ses pages privées),
// l'écrit dans demandes_site de l'entreprise visée et prévient son équipe par une notification sur téléphone.
// Le site l'appelle sans attendre la réponse, juste avant d'ouvrir WhatsApp : une panne ici n'empêche jamais la demande d'arriver sur WhatsApp.
// Contrat et réponses : docs/gestion/demandes-site.md. Logique pure : ./calc.js (testée par tests/gestion-demandes-site.test.js).
//
// Le site est reconnu par l'origine de la requête : une ligne de la table « sites » (migration 159) donne son organisation, ses marques, ses pages
// privées et sa clé Turnstile (Vault). Un nouveau client avec un site = une ligne, aucun déploiement.
// Protections : origine d'un site connu seulement (CORS), méthode POST, taille et formats contrôlés, champ piège pour les robots, limite par appareil
// (empreinte salée de l'IP, jamais l'IP elle-même) et limite par organisation, vérification Cloudflare Turnstile par site.
// Secrets : DEMANDES_SEL (sel de l'empreinte d'IP), VAPID_* (déjà posés pour les rappels).
// Repli transitoire, à retirer au second temps du lot L12 (migration 175) : SITE_ORGANISATION, SITE_ORIGINES, TURNSTILE_SECRET, TURNSTILE_OBLIGATOIRE,
// lus seulement pour une origine qu'aucune ligne de « sites » ne connaît (et, pour Turnstile, un site de l'organisation SITE_ORGANISATION sans clé à lui).
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { creerGestionnaire } from "./serveur.js";

// Tout le traitement est dans serveur.js (testé en l'exécutant avec une base factice, R378-10) : ici seulement Deno, Supabase et web-push.
const base = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
let vapid = false;
const envoyerPush = (abonnement: unknown, charge: string) => {
  if (!vapid) {
    webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT")!, Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);
    vapid = true;
  }
  // deno-lint-ignore no-explicit-any
  return webpush.sendNotification(abonnement as any, charge, { TTL: 12 * 3600 });
};
// deno-lint-ignore no-explicit-any
const runtime = (globalThis as any).EdgeRuntime;

Deno.serve(
  creerGestionnaire({
    base,
    envoyerPush,
    env: {
      organisation: Deno.env.get("SITE_ORGANISATION") || "",
      origines: Deno.env.get("SITE_ORIGINES") || "",
      turnstile: Deno.env.get("TURNSTILE_SECRET") || "",
      obligatoire: Deno.env.get("TURNSTILE_OBLIGATOIRE") || "",
      sel: Deno.env.get("DEMANDES_SEL") || "",
    },
    attendre: runtime?.waitUntil ? (p: Promise<unknown>) => runtime.waitUntil(p) : null,
  }),
);
