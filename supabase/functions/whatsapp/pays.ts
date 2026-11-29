// Le pays de l'organisation (organisations.pays, ISO 2, migrations 157 et 158) pour le tri, les repères sans IA et les consignes de la
// préparation (relecture R377-02 du 29.11.2026). Colonne absente, ligne illisible ou pays vide : null, et le code reste neutre (aucune
// langue locale, aucune borne de pays). Une erreur est écrite dans la console, jamais levée.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
export async function paysOrganisation(db: SupabaseClient, organisationId: string | null | undefined): Promise<string | null> {
  if (!organisationId) return null;
  const { data, error } = await db.from("organisations").select("pays").eq("id", organisationId).maybeSingle();
  if (error) {
    console.error("whatsapp : pays de l'organisation illisible", error.message.slice(0, 120));
    return null;
  }
  const p = data && typeof (data as { pays?: unknown }).pays === "string" ? String((data as { pays: string }).pays) : "";
  return /^[A-Za-z]{2}$/.test(p) ? p.toUpperCase() : null;
}
