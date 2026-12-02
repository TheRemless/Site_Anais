-- Retour en arrière de la migration 240 : la définition de proteger_profil de la migration 42 et le droit « update » sur toute la table
-- reviennent. Aucune donnée n'est touchée.
begin;

create or replace function proteger_profil() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Sans connexion (éditeur SQL de Supabase, clé de service), éditeur, ou mise à jour faite par un autre déclencheur : autorisé.
  -- Un compte déjà rattaché ne change jamais d'organisation, même avec la clé de service ou par un déclencheur : seul l'éditeur connecté
  -- le peut. Une fonction serveur trompée (invitation d'une adresse d'un autre client) ne déplace donc pas un compte (revue de sécurité, 17.11.2026).
  -- Un compte sans organisation reçoit la sienne (creer_organisation, controler_membre, invitation).
  if old.organisation_id is not null and new.organisation_id is distinct from old.organisation_id and not est_plateforme() then
    raise exception 'Organisation d''un compte non modifiable' using errcode = '42501';
  end if;
  if auth.uid() is null or est_plateforme() or pg_trigger_depth() > 1 then
    if new.plateforme is distinct from old.plateforme and auth.uid() is not null and not est_plateforme() then raise exception 'Statut d''éditeur non modifiable' using errcode = '42501'; end if;
    return new;
  end if;
  if new.plateforme is distinct from old.plateforme then raise exception 'Statut d''éditeur non modifiable' using errcode = '42501'; end if;
  if new.organisation_id is distinct from old.organisation_id then raise exception 'Organisation d''un compte non modifiable' using errcode = '42501'; end if;
  return new;
end
$$;

revoke update on profils from authenticated;
grant update on profils to authenticated;

commit;
