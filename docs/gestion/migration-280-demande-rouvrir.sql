-- Gestion : migration 280 (06.12.2026, assemblage de la refonte, D18 b du lot Listes), remettre en attente une demande du site déjà traitée.
-- La base l'interdisait (demandes_site_une_fois, migration 72) : seul « Annuler ce lien » (demande_site_delier, 24 heures) revenait en arrière.
-- Règle validée par Jérémy : une demande refusée ou classée redevient « à traiter » ; une demande confirmée seulement si son dossier n'existe plus ou est annulé
-- (sinon le dossier vivant resterait sans sa demande, et une seconde confirmation en créerait un autre).
-- Rend { ok, motif, demande } ; motif : rouverte, introuvable, droit, deja (elle est déjà à traiter), dossier_actif, statut.
-- À exécuter une seule fois, APRÈS les migrations 30 et 72. Idempotente. Retour : retour-280-demande-rouvrir.sql. Contrôle : verif-demande-rouvrir.mjs.
begin;

do $$
begin
  if to_regprocedure('public.demande_site_delier(uuid)') is null or to_regprocedure('public.lit_demandes_site(uuid)') is null or to_regprocedure('public.demandes_site_une_fois()') is null then
    raise exception 'migration 280 : jouer d''abord les migrations 30 et 72';
  end if;
end $$;

create or replace function demande_site_rouvrir(p_demande uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d demandes_site;
  ligne demandes_site;
  vivant boolean;
begin
  if auth.uid() is null then
    raise exception 'Connexion requise.' using errcode = '42501';
  end if;
  -- La demande se verrouille : deux personnes qui la remettent en attente, ou une qui la confirme pendant ce temps, se suivent.
  select * into d from demandes_site where id = p_demande for update;
  if d.id is null or not lit_demandes_site(d.entite_id) then
    return jsonb_build_object('ok', false, 'motif', 'introuvable');
  end if;
  if not a_permission(d.entite_id, 'dossiers.ecrire') then
    return jsonb_build_object('ok', false, 'motif', 'droit');
  end if;
  if d.statut = 'nouvelle' then
    return jsonb_build_object('ok', false, 'motif', 'deja', 'demande', to_jsonb(d));
  end if;
  if d.statut = 'confirmee' then
    -- Le dossier relu sous verrou : une annulation ou une suppression en cours se termine d'abord.
    select not coalesce(x.annule, false) into vivant from dossiers x where x.id = d.dossier_id for update;
    if coalesce(vivant, false) then
      return jsonb_build_object('ok', false, 'motif', 'dossier_actif');
    end if;
  elsif d.statut not in ('refusee', 'classee') then
    return jsonb_build_object('ok', false, 'motif', 'statut');
  end if;
  -- La garde « une fois » (migration 72) laisse passer l'écriture d'une fonction qui pose ce réglage pour cette demande, le temps de la transaction.
  perform set_config('gestion.delier_demande', d.id::text, true);
  update demandes_site
  set statut = 'nouvelle', dossier_id = null,
    decision = (coalesce(d.decision, '{}'::jsonb) - 'final' - 'relie')
      || jsonb_build_object('rouverte', jsonb_build_object('le', now(), 'par', auth.uid(), 'statut', d.statut, 'dossier_id', d.dossier_id))
  where id = d.id;
  -- « figer » note qui et quand à chaque changement de statut : une demande de nouveau à traiter n'a pas de traitement.
  update demandes_site set traitee_le = null, traitee_par = null where id = d.id returning * into ligne;
  perform set_config('gestion.delier_demande', '', true);
  return jsonb_build_object('ok', true, 'motif', 'rouverte', 'demande', to_jsonb(ligne));
end
$$;
revoke all on function demande_site_rouvrir(uuid) from public, anon;
grant execute on function demande_site_rouvrir(uuid) to authenticated;

commit;
