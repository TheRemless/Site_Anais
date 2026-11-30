// Fonction publique « demande-essai » : reçoit une demande d'essai envoyée depuis l'écran « Demander un essai » de l'outil (sans compte), la dépose
// dans demandes_essai (migration 192) et prévient l'éditeur par notifier(). Elle ne crée ni organisation ni compte : l'éditeur rappelle le prospect,
// puis crée l'organisation dans l'écran Clients, comme avant.
// GET : ce que le formulaire doit savoir (ouvert, délai de rappel annoncé, clé publique Turnstile). POST : une demande.
// Protections et ordre des contrôles : serveur.js. Logique pure : calc.js (tests/gestion-demande-essai.test.js).
// Secrets : INVITATION_ORIGINES (origines de l'outil, déjà posé pour invitation), DEMANDES_SEL (sel de l'empreinte d'IP, déjà posé pour
// demande-site). La clé Turnstile est dans Vault (essai_poser_turnstile, écran Demandes d'essai), jamais dans un secret.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { creerGestionnaire } from "./serveur.js";

const base = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
const runtime = (globalThis as any).EdgeRuntime;

Deno.serve(
  creerGestionnaire({
    base,
    env: { origines: Deno.env.get("INVITATION_ORIGINES") || "", sel: Deno.env.get("DEMANDES_SEL") || "" },
    attendre: runtime?.waitUntil ? (p: Promise<unknown>) => runtime.waitUntil(p) : null,
  }),
);
