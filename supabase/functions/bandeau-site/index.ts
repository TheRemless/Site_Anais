// Fonction publique « bandeau-site » : renvoie à un site public les bandeaux d'information en ligne de son organisation (JSON, lecture seule).
// Le site est reconnu par « ?site=<identifiant> » ou par l'origine de la page (table « sites », migration 159) : un nouveau client avec un site = une ligne.
// Aucun nom de client ni donnée interne : texte anglais, type, lien, pages visées, dates. Mise en cache courte (une minute) pour que
// « éteindre » dans Gestion se voie vite sur le site sans appeler la base à chaque visite. Contrat : docs/gestion/bandeau-site.md.
// Repli transitoire, à retirer au second temps du lot L12 (migration 175) : SITE_ORGANISATION, pour un appel qu'aucune ligne de « sites » ne reconnaît.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { creerBandeau } from "./serveur.js";

// Tout le traitement est dans serveur.js (testé en l'exécutant avec une base factice, R378-10).
const base = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
Deno.serve(creerBandeau({ base, env: { organisation: Deno.env.get("SITE_ORGANISATION") || "" } }));
