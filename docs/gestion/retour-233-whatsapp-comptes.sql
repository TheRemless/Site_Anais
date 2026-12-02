-- Retour de la migration 233 (comptes WhatsApp par organisation). À passer APRÈS retour-234 (la 234 lit ces tables) : la garde l'exige.
-- Rejouable. Les fonctions edge du lot L10 lisent l'absence des tables comme « aucun compte » : elles reviennent au repli
-- WHATSAPP_ORGANISATION et TELNYX_MESSAGING_PROFILE_ID, l'état d'avant la 233. Les numéros et profils posés à la main sont perdus :
-- les noter avant (marche de mise en ligne, section « revenir en arrière »).
begin;

do $$
begin
  if to_regprocedure('public.entites_whatsapp(uuid)') is not null then
    raise exception 'Retour 233 refusé : la migration 234 est en place (entites_whatsapp). Passer d''abord retour-234-whatsapp-sans-slug.sql.';
  end if;
  -- R400-09 : des messages mis de côté par la garde du retour arrière (autre_organisation) ne seraient plus repris par personne.
  if exists (select 1 from whatsapp_evenements where erreur = 'autre_organisation' and traite_le is null) then
    raise exception 'Retour 233 refusé : % événement(s) mis de côté (autre_organisation) attendent la fonction du lot L10. La redéployer pour qu''elle les range, puis relancer ce retour.',
      (select count(*) from whatsapp_evenements where erreur = 'autre_organisation' and traite_le is null);
  end if;
end
$$;

drop trigger if exists whatsapp_evenement_garde on whatsapp_evenements;
drop function if exists whatsapp_evenement_garde();
drop function if exists whatsapp_numero_evenement(text, jsonb);
drop function if exists whatsapp_numero_json(jsonb);
drop function if exists whatsapp_regler_compte(uuid, text, text, text, uuid[]);
drop function if exists whatsapp_nommer_entite(uuid, text);
drop table if exists whatsapp_compte_entites;
drop table if exists whatsapp_comptes;
drop table if exists whatsapp_evenements_ignores;
drop table if exists whatsapp_fonctions_vues;
drop function if exists whatsapp_compte_visible(uuid);
drop function if exists whatsapp_compte_entite_valide();
drop function if exists whatsapp_compte_normaliser();
drop function if exists whatsapp_compte_retire();
drop function if exists whatsapp_temoin(text, text);
drop function if exists whatsapp_e164(text);

commit;
