-- Retour de la migration 165 (comptes WhatsApp par organisation). À passer APRÈS retour-167 (la 167 lit ces tables) : la garde l'exige.
-- Rejouable. Les fonctions edge du lot L10 lisent l'absence des tables comme « aucun compte » : elles reviennent au repli
-- WHATSAPP_ORGANISATION et TELNYX_MESSAGING_PROFILE_ID, l'état d'avant la 165. Les numéros et profils posés à la main sont perdus :
-- les noter avant (marche de mise en ligne, section « revenir en arrière »).
begin;

do $$
begin
  if to_regprocedure('public.entites_whatsapp(uuid)') is not null then
    raise exception 'Retour 165 refusé : la migration 167 est en place (entites_whatsapp). Passer d''abord retour-167-whatsapp-sans-slug.sql.';
  end if;
end
$$;

drop function if exists whatsapp_regler_compte(uuid, text, text, text, uuid[]);
drop function if exists whatsapp_nommer_entite(uuid, text);
drop table if exists whatsapp_compte_entites;
drop table if exists whatsapp_comptes;
drop table if exists whatsapp_evenements_ignores;
drop table if exists whatsapp_fonctions_vues;
drop function if exists whatsapp_compte_visible(uuid);
drop function if exists whatsapp_compte_entite_valide();
drop function if exists whatsapp_compte_normaliser();
drop function if exists whatsapp_e164(text);

commit;
