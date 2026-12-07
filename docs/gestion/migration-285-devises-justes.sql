-- Gestion : migration 285 (audit argent du 07.12.2026, « chiffres justes »). À appliquer après la 280.
--
-- 1. La devise d'un dossier encaissé ne change plus. Un paiement n'a pas de devise à lui : il prend celle de la facture (dossiers_resume).
--    Changer la devise d'une facture relisait CHF 280 reçus comme EUR 280. Tous les chemins (modifier, créer, supprimer ou restaurer un
--    document) passent par recalculer_dossier : le contrôle est posé là, sur dossiers_resume.
-- 2. Un service d'un dossier vendu dans une autre devise que l'entreprise : le prix de vente est dans la devise du dossier, les nets et les
--    commissions dans celle de l'entreprise (règle de la migration 217). « Prix de vente moins net » donnait une facture fiduciaire de
--    THB 54 pour EUR 54. La marge ne se calcule plus qu'avec le prix de vente converti, noté à la main (reservations_nets.vente_convertie).
--
-- Aucune donnée n'est modifiée. Les factures déjà émises ne bougent pas : celles d'un tel service sortent « à revoir » tant que le prix
-- converti manque. Rejouable. Retour : retour-285-devises-justes.sql.

do $$
begin
  if to_regprocedure('public.fiduciaire_cible(uuid)') is null or to_regprocedure('public.fiduciaire_releve_lignes(uuid,date)') is null then
    raise exception 'migration 285 : jouer d''abord les migrations de la fiduciaire (28 à 222)';
  end if;
  if position('''prestataire_partiel''' in pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure)) = 0 then
    raise exception 'migration 285 : jouer d''abord la migration 222';
  end if;
end $$;

alter table reservations_nets add column if not exists vente_convertie numeric(14, 2);
alter table reservations_nets drop constraint if exists reservations_nets_vente_convertie_check;
alter table reservations_nets add constraint reservations_nets_vente_convertie_check check (vente_convertie is null or vente_convertie > 0);

-- La devise d'une entreprise : celle de ses réglages, sinon celle de son organisation. Interne.
create or replace function devise_entreprise(p_entite uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(g.valeur ->> 'devise', ''), nullif(o.devise, ''))
  from entites e
    left join reglages g on g.entite_id = e.id
    left join organisations o on o.id = e.organisation_id
  where e.id = p_entite
$$;
revoke all on function devise_entreprise(uuid) from public, anon, authenticated;

-- ---- 1. La devise d'un dossier encaissé ------------------------------------------------------------------------------------------
-- Sans utilisateur connecté (reprise de données, restauration d'une sauvegarde), rien n'est contrôlé. Un dossier en cours de suppression
-- emporte ses documents un à un : il n'existe déjà plus, rien n'est contrôlé non plus.
create or replace function garder_devise_dossier() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ent text;
begin
  if auth.uid() is null then return new; end if;
  if not exists (select 1 from dossiers where id = new.dossier_id) then return new; end if;
  ent := devise_entreprise(new.entite_id);
  if coalesce(nullif(old.devise, ''), ent) <> coalesce(nullif(new.devise, ''), ent) and exists (select 1 from paiements where dossier_id = new.dossier_id) then
    raise exception 'devise_paiements:%', coalesce(nullif(old.devise, ''), ent) using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function garder_devise_dossier() from public, anon, authenticated;
drop trigger if exists garder_devise on dossiers_resume;
create trigger garder_devise before update of devise on dossiers_resume for each row execute function garder_devise_dossier();

-- ---- 2. Le prix de vente d'un dossier en devise étrangère -----------------------------------------------------------------------
-- La devise du dossier d'un service quand elle n'est pas celle de l'entreprise, sinon null. Interne.
create or replace function devise_vente_etrangere(p_res uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select rs.devise from reservations r
    join dossiers_resume rs on rs.dossier_id = r.dossier_id
  where r.id = p_res and coalesce(rs.devise, '') <> '' and rs.devise <> devise_entreprise(r.entite_id)
$$;
revoke all on function devise_vente_etrangere(uuid) from public, anon, authenticated;

-- Ce qu'une ligne de relevé dit à la place de la vente quand le dossier est dans une autre devise. Vide sinon : les lignes des autres
-- services ne changent pas d'une clé, les relevés déjà préparés restent à jour.
create or replace function releve_vente_convertie(p_res uuid, p_vente numeric, p_convertie numeric) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when d.devise is null then '{}'::jsonb
              else jsonb_build_object('vente', p_convertie, 'vente_origine', p_vente, 'devise_vente', d.devise, 'remise', 0) end
  from (select devise_vente_etrangere(p_res) as devise) d
$$;
revoke all on function releve_vente_convertie(uuid, numeric, numeric) from public, anon, authenticated;

-- Les fonctions de la fiduciaire sont complétées EN PLACE (comme la 255) : les règles ajoutées depuis restent telles quelles.
-- La remise est déjà déduite du prix converti, que la personne note d'après ce qu'elle a encaissé.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_ligne constant text := $l$if vente is null then manque := array_append(manque, 'prix_vente'); end if;$l$;
  v_regle constant text := $l$
    if devise_vente_etrangere(p_res) is not null then -- migration 285
      remise := 0;
      vente := n.vente_convertie;
      manque := array_remove(manque, 'prix_vente');
      if vente is null then manque := array_append(manque, 'prix_vente_devise'); end if;
    end if;$l$;
begin
  if position('devise_vente_etrangere' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_ligne, ''))) <> length(v_ligne) then
      raise exception 'migration 285 : fiduciaire_cible ne contient plus une seule ligne « prix_vente », la règle des devises est à insérer à la main';
    end if;
    execute replace(v_def, v_ligne, v_ligne || v_regle);
  end if;
end $$;

-- « À préparer » montre aussi un service auquel il ne manque QUE le prix converti : sans cela il disparaîtrait sans rien dire.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_a_preparer()'::regprocedure);
  v_ligne constant text := $l$if type is not null or c.a_revoir then return next; end if;$l$;
  v_regle constant text := $l$if type is not null or c.a_revoir
        or (actif and c.manque = array['prix_vente_devise'] and (dep is null or coalesce((select nn.paye_le from reservations_nets nn where nn.reservation_id = r.id), dep) >= dep)) -- migration 285
      then return next; end if;$l$;
begin
  if position('prix_vente_devise' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_ligne, ''))) <> length(v_ligne) then
      raise exception 'migration 285 : fiduciaire_a_preparer a changé, la ligne « prix converti » est à insérer à la main';
    end if;
    execute replace(v_def, v_ligne, v_regle);
  end if;
end $$;

do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_releve_lignes(uuid,date)'::regprocedure);
  v_fin constant text := $l$else '{}'::jsonb end as l$l$;
begin
  if position('releve_vente_convertie' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_fin, ''))) <> length(v_fin) then
      raise exception 'migration 285 : fiduciaire_releve_lignes a changé, la ligne en devise étrangère est à insérer à la main';
    end if;
    execute replace(v_def, v_fin, $l$else '{}'::jsonb end
             || releve_vente_convertie(s.id, s.montant_vente, n.vente_convertie) as l$l$);
  end if;
end $$;

-- « Revoir le calcul » : la devise du dossier et le prix converti en plus, ajoutés à la fonction de la 222 sans la réécrire.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_calcul(uuid)'::regprocedure);
  v_fin constant text := $l$'a_revoir', c.a_revoir);$l$;
begin
  if position('devise_vente_etrangere' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_fin, ''))) <> length(v_fin) then
      raise exception 'migration 285 : fiduciaire_calcul a changé, la devise du dossier est à ajouter à la main';
    end if;
    execute replace(v_def, v_fin, $l$'a_revoir', c.a_revoir)
    || case when devise_vente_etrangere(p_res) is null then '{}'::jsonb else jsonb_build_object('devise_vente', devise_vente_etrangere(p_res), 'vente_convertie', n.vente_convertie) end; -- migration 285$l$);
  end if;
end $$;

-- Noter (ou corriger, ou retirer avec null) le prix converti. `p_vu` : ce que la personne avait sous les yeux, pour ne pas écraser la
-- saisie d'une autre. Mêmes droits que « Revoir le calcul ».
create or replace function fiduciaire_vente_convertie(p_res uuid, p_montant numeric, p_vu numeric default null) returns numeric
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r reservations;
  actuel numeric;
begin
  select * into r from reservations where id = p_res;
  if not found then raise exception 'Service introuvable' using errcode = '42501'; end if;
  if not coalesce(a_permission(r.entite_id, 'fiduciaire.gerer') and a_permission(r.entite_id, 'partenaires.nets') and fiduciaire_voit(r.entite_id, r.dossier_id), false) then
    raise exception 'Droit insuffisant' using errcode = '42501';
  end if;
  if devise_vente_etrangere(p_res) is null then raise exception 'Ce dossier est dans la devise de l''entreprise : rien à convertir' using errcode = '22023'; end if;
  if p_montant is not null and not (p_montant > 0 and p_montant < 1000000000) then raise exception 'Montant à noter : un nombre supérieur à zéro' using errcode = '22023'; end if;
  insert into reservations_nets (entite_id, reservation_id) values (r.entite_id, r.id) on conflict (reservation_id) do nothing;
  select vente_convertie into actuel from reservations_nets where reservation_id = p_res for update;
  if actuel is distinct from round(p_vu, 2) then raise exception 'Ce prix a changé depuis son affichage : rouvrez le calcul' using errcode = '22023'; end if;
  update reservations_nets set vente_convertie = round(p_montant, 2) where reservation_id = p_res;
  return round(p_montant, 2);
end
$$;
revoke all on function fiduciaire_vente_convertie(uuid, numeric, numeric) from public, anon;
grant execute on function fiduciaire_vente_convertie(uuid, numeric, numeric) to authenticated;
