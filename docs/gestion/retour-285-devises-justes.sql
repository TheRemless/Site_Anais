-- Gestion : retour de la migration 285. Refusé tant qu'un prix converti est noté : les relever puis les vider d'abord, rien ne se perd sans
-- le dire. Après ce retour, un service d'un dossier en devise étrangère se calcule de nouveau « prix de vente moins net », comme avant : ne
-- rien émettre pour ces dossiers. Rejouable.
begin;
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations_nets' and column_name = 'vente_convertie') then
    if exists (select 1 from reservations_nets where vente_convertie is not null) then
      raise exception 'Retour 285 refusé, rien n''est écrit : des prix convertis sont notés (reservations_nets.vente_convertie)';
    end if;
  end if;
end $$;
drop trigger if exists garder_devise on dossiers_resume;
drop function if exists garder_devise_dossier();
drop trigger if exists suivre_devise on dossiers_resume;
drop function if exists suivre_devise_dossier();
drop function if exists commissions_sur_vente(uuid, boolean);
drop function if exists fiduciaire_vente_convertie(uuid, numeric, numeric);

do $$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  if position('devise_vente_etrangere' in v_def) > 0 then
    execute regexp_replace(v_def, '\s*if devise_vente_etrangere\(p_res\) is not null then -- migration 285.*?prix_vente_devise''\); end if;\s*end if;', '');
  end if;
  v_def := pg_get_functiondef('public.fiduciaire_a_preparer()'::regprocedure);
  if position('prix_vente_devise' in v_def) > 0 then
    execute regexp_replace(v_def, 'if type is not null or c\.a_revoir\s+or \(actif.*?-- migration 285\s+then return next; end if;', 'if type is not null or c.a_revoir then return next; end if;');
  end if;
  v_def := pg_get_functiondef('public.fiduciaire_calcul(uuid)'::regprocedure);
  if position('devise_vente_etrangere' in v_def) > 0 then
    execute regexp_replace(v_def, '\s*\|\| case when devise_vente_etrangere\(p_res\) is null.*?end; -- migration 285', ';');
  end if;
  v_def := pg_get_functiondef('public.fiduciaire_releve_lignes(uuid,date)'::regprocedure);
  if position('releve_vente_convertie' in v_def) > 0 then
    execute regexp_replace(v_def, '\s*\|\| releve_vente_convertie\(s\.id, s\.montant_vente\)', '');
  end if;
  v_def := pg_get_functiondef('public.calculer_nets_reservation(uuid,boolean,boolean)'::regprocedure);
  if position('devise_vente_etrangere' in v_def) > 0 then
    execute replace(v_def, 'case when devise_vente_etrangere(r.id) is null then r.montant_vente end,', 'r.montant_vente,');
  end if;
end $$;

drop function if exists releve_vente_convertie(uuid, numeric);
drop function if exists vente_convertie_valable(uuid);
drop function if exists devise_vente_etrangere(uuid);
drop function if exists devise_entreprise(uuid);
alter table reservations_nets drop constraint if exists reservations_nets_vente_convertie_check;
alter table reservations_nets drop column if exists vente_convertie;
alter table reservations_nets drop column if exists vente_convertie_origine;
alter table reservations_nets drop column if exists vente_convertie_remise;
alter table reservations_nets drop column if exists vente_convertie_devise;
commit;
