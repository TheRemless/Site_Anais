-- Gestion : retour de la migration 285. Les prix convertis notés sont CONSERVÉS (colonne reservations_nets.vente_convertie), sans effet.
-- Après ce retour, un service d'un dossier en devise étrangère se calcule de nouveau « prix de vente moins net », comme avant : ne rien
-- émettre pour ces dossiers. Rejouable.
begin;
drop trigger if exists garder_devise on dossiers_resume;
drop function if exists garder_devise_dossier();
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
    execute regexp_replace(v_def, '\s*\|\| releve_vente_convertie\(s\.id, s\.montant_vente, n\.vente_convertie\)', '');
  end if;
end $$;

drop function if exists releve_vente_convertie(uuid, numeric, numeric);
drop function if exists devise_vente_etrangere(uuid);
commit;
