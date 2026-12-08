-- Gestion : migration 285 (audit argent du 07.12.2026, « chiffres justes »). À appliquer après la 280.
--
-- 1. La devise d'un dossier encaissé ne change plus. Un paiement n'a pas de devise à lui : il prend celle de la facture (dossiers_resume).
--    Changer la devise d'une facture relisait CHF 280 reçus comme EUR 280. Tous les chemins (modifier, créer, supprimer ou restaurer un
--    document) passent par recalculer_dossier : le contrôle est posé là, sur dossiers_resume.
-- 2. Un service d'un dossier vendu dans une autre devise que l'entreprise : le prix de vente est dans la devise du dossier, les nets et les
--    commissions dans celle de l'entreprise (règle de la migration 217). « Prix de vente moins net » donnait une facture fiduciaire de
--    THB 54 pour EUR 54. La marge ne se calcule plus qu'avec le prix de vente converti, noté à la main (reservations_nets.vente_convertie).
--    Le prix, la remise et la devise du moment sont notés avec lui : si l'un change, le prix converti ne vaut plus.
-- 3. La commission calculée d'après la vente (pourcentage de la vente, vente moins net) reste vide pour un tel service.
--
-- Données : seules les commissions CALCULÉES D'APRÈS LA VENTE (jamais saisies à la main, jamais reçues) d'un dossier en devise
-- étrangère sont retirées. Le retour ne les remet pas : « Recalculer les commissions » le fait depuis l'écran.
-- Les factures déjà émises ne bougent pas : celles d'un tel service sortent « à revoir » tant que le prix converti manque. Rejouable.
-- Retour : retour-285-devises-justes.sql.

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
alter table reservations_nets add column if not exists vente_convertie_origine numeric(14, 2);
alter table reservations_nets add column if not exists vente_convertie_remise numeric(14, 2);
alter table reservations_nets add column if not exists vente_convertie_devise text;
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
-- emporte ses documents un à un : il n'existe déjà plus, rien n'est contrôlé non plus. L'effacement d'une personne (migration 268) et la
-- restauration depuis la corbeille (migration 269) ne sont jamais bloqués : le premier peut supprimer un devis et garder la facture locale,
-- la seconde remet les documents un par un.
create or replace function garder_devise_dossier() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ent text;
begin
  if auth.uid() is null or current_setting('gestion.effacement', true) = 'oui' or current_setting('gestion.restauration', true) = '1' then return new; end if;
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

-- Le prix converti d'un service, seulement s'il vaut encore : même devise du dossier, même prix de vente et même remise qu'à la saisie.
create or replace function vente_convertie_valable(p_res uuid) returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select n.vente_convertie from reservations r join reservations_nets n on n.reservation_id = r.id
  where r.id = p_res and n.vente_convertie_devise = devise_vente_etrangere(p_res)
    and n.vente_convertie_origine is not distinct from r.montant_vente
    and coalesce(n.vente_convertie_remise, 0) = coalesce(remise_reservation(p_res), 0)
$$;
revoke all on function vente_convertie_valable(uuid) from public, anon, authenticated;

-- Ce qu'une ligne de relevé dit à la place de la vente quand le dossier est dans une autre devise. Vide sinon : les lignes des autres
-- services ne changent pas d'une clé, les relevés déjà préparés restent à jour. Un service payé sur place n'a pas à être converti : sa
-- colonne « vente » reste vide, la note de la ligne dit le prix d'origine.
create or replace function releve_vente_convertie(p_res uuid, p_vente numeric) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when d.devise is null then '{}'::jsonb
              else jsonb_build_object('vente', vente_convertie_valable(p_res), 'vente_origine', p_vente, 'devise_vente', d.devise, 'remise', 0) end
  from (select devise_vente_etrangere(p_res) as devise) d
$$;
revoke all on function releve_vente_convertie(uuid, numeric) from public, anon, authenticated;

-- Les fonctions de la fiduciaire sont complétées EN PLACE (comme la 255) : les règles ajoutées depuis restent telles quelles.
-- La remise est déjà déduite du prix converti, que la personne note d'après ce qu'elle a encaissé.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_ligne constant text := $l$if vente is null then manque := array_append(manque, 'prix_vente'); end if;$l$;
  v_regle constant text := $l$
    if devise_vente_etrangere(p_res) is not null then -- migration 285
      remise := 0;
      vente := vente_convertie_valable(p_res);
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
             || releve_vente_convertie(s.id, s.montant_vente) as l$l$);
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
    || case when devise_vente_etrangere(p_res) is null then '{}'::jsonb else jsonb_build_object('devise_vente', devise_vente_etrangere(p_res), 'vente_convertie', n.vente_convertie, 'vente_convertie_perimee', n.vente_convertie is not null and vente_convertie_valable(p_res) is null) end; -- migration 285$l$);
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
  update reservations_nets set vente_convertie = round(p_montant, 2),
    vente_convertie_origine = case when p_montant is not null then r.montant_vente end,
    vente_convertie_remise = case when p_montant is not null then coalesce(remise_reservation(p_res), 0) end,
    vente_convertie_devise = case when p_montant is not null then devise_vente_etrangere(p_res) end
  where reservation_id = p_res;
  return round(p_montant, 2);
end
$$;
revoke all on function fiduciaire_vente_convertie(uuid, numeric, numeric) from public, anon;
grant execute on function fiduciaire_vente_convertie(uuid, numeric, numeric) to authenticated;

-- ---- 3. La commission calculée d'après la vente --------------------------------------------------------------------------------
-- Pour un dossier en devise étrangère, la vente n'est pas dans la monnaie des commissions : les règles « pourcentage de la vente » et
-- « vente moins net » ne donnent rien, les montants fixes et le pourcentage du net restent.
do $$
declare
  v_def text := pg_get_functiondef('public.calculer_nets_reservation(uuid,boolean,boolean)'::regprocedure);
  v_appel constant text := $l$commission_calculee(regle, r.montant_vente,$l$;
begin
  if position('devise_vente_etrangere' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_appel, ''))) <> length(v_appel) then
      raise exception 'migration 285 : calculer_nets_reservation a changé, la règle de devise de la commission est à ajouter à la main';
    end if;
    execute replace(v_def, v_appel, $l$commission_calculee(regle, case when devise_vente_etrangere(r.id) is null then r.montant_vente end,$l$);
  end if;
end $$;

-- Les commissions CALCULÉES d'après la vente (jamais saisies à la main, jamais reçues) d'un dossier : retirées quand il est en devise
-- étrangère, recalculées (vides seulement) quand il revient dans celle de l'entreprise. Les autres règles et les nets ne bougent pas.
create or replace function commissions_sur_vente(p_dossier uuid, p_etranger boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_etranger then
    update reservations_nets n set commission_prevue = null, commission_prevue_auto = null
    from reservations r join partenaires_prives pp on pp.partenaire_id = r.partenaire_id and pp.entite_id = r.entite_id
    where r.dossier_id = p_dossier and n.reservation_id = r.id and r.paye_sur_place
      and pp.commission_regle ->> 'type' in ('pourcent_vente', 'vente_moins_net')
      and n.commission_prevue is not null and n.commission_prevue = n.commission_prevue_auto
      and n.commission_recue is null and n.commission_recue_le is null;
  else
    update reservations_nets n set commission_prevue = x.c, commission_prevue_auto = x.c
    from (
      select r.id, commission_calculee(pp.commission_regle, r.montant_vente, nn.net_prevu, coalesce(nombre_json(r.personnes->'adultes'), 0), coalesce(nombre_json(r.personnes->'enfants'), 0)) as c
      from reservations r
        join partenaires_prives pp on pp.partenaire_id = r.partenaire_id and pp.entite_id = r.entite_id
        join reservations_nets nn on nn.reservation_id = r.id
      where r.dossier_id = p_dossier and r.paye_sur_place and r.statut <> 'annule' and pp.commission_regle ->> 'type' in ('pourcent_vente', 'vente_moins_net')
    ) x
    where n.reservation_id = x.id and x.c is not null and n.commission_prevue is null and n.commission_recue is null and n.commission_recue_le is null;
  end if;
end
$$;
revoke all on function commissions_sur_vente(uuid, boolean) from public, anon, authenticated;

-- La devise d'un dossier change (avant tout paiement) ou se fixe avec son premier document : ces commissions suivent.
create or replace function suivre_devise_dossier() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ent text := devise_entreprise(new.entite_id);
  etranger boolean := coalesce(new.devise, '') <> '' and new.devise <> ent;
  avant boolean := false;
begin
  if tg_op = 'UPDATE' then
    if new.devise is not distinct from old.devise then return null; end if;
    avant := coalesce(old.devise, '') <> '' and old.devise <> ent;
  end if;
  if etranger = avant or not exists (select 1 from dossiers where id = new.dossier_id) then return null; end if;
  if current_setting('gestion.effacement', true) = 'oui' or current_setting('gestion.restauration', true) = '1' then return null; end if;
  perform commissions_sur_vente(new.dossier_id, etranger);
  return null;
end
$$;
revoke all on function suivre_devise_dossier() from public, anon, authenticated;
drop trigger if exists suivre_devise on dossiers_resume;
create trigger suivre_devise after insert or update of devise on dossiers_resume for each row execute function suivre_devise_dossier();

-- Rattrapage : seules les commissions calculées d'après la vente d'un dossier en devise étrangère.
do $$
declare
  x record;
begin
  for x in
    select rs.dossier_id from dossiers_resume rs where coalesce(rs.devise, '') <> '' and rs.devise <> devise_entreprise(rs.entite_id)
  loop
    perform commissions_sur_vente(x.dossier_id, true);
  end loop;
end $$;
