-- Gestion : retour de la migration 255. À lancer seulement après être revenu à la version de l'outil d'avant, et AVANT retour-236.
-- Les versements que la Banque a notés RESTENT dans les nets payés (montant, date, moyen « banque ») : seuls les liens vers les sorties
-- (`paye_liens`) sont perdus, donc ces versements redeviennent des versements ordinaires, que la garde de la 236 protège par leur montant.
-- Remet nets_payer et nets_garde_rapprochement de la migration 236, mot pour mot, et retire de fiduciaire_cible les deux règles de la 255
-- et rien d'autre (R404-23).
begin;
-- fiduciaire_cible d'abord : elle appelle nets_sortie_attend, retirée plus bas.
do $$
declare
  v_def text;
  v_avant constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;$l$;
  v_apres constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye');
    elsif n.net_prevu is not null and n.net_paye < n.net_prevu then manque := array_append(manque, 'prestataire_partiel'); -- migration 255
    end if;
    if nets_sortie_attend(n.id) then manque := array_append(manque, 'sortie_banque_attend'); end if; -- migration 255$l$;
begin
  if to_regprocedure('public.fiduciaire_cible(uuid)') is null then return; end if;
  v_def := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  if position(v_apres in v_def) > 0 then execute replace(v_def, v_apres, v_avant);
  elsif position('nets_sortie_attend' in v_def) > 0 then
    raise exception 'retour 255 : fiduciaire_cible a été réécrite depuis, la règle « sortie en attente » est à retirer à la main avant ce retour';
  end if;
end $$;
-- La table de la Banque peut déjà avoir été retirée (retour-205 joué avant) : son déclencheur est alors parti avec elle.
do $$ begin if to_regclass('public.banque_rapprochements') is not null then execute 'drop trigger if exists suivre_net on banque_rapprochements'; end if; end $$;
drop function if exists nets_suivre_rapprochement();
drop function if exists nets_retirer_rapprochement(uuid, uuid);
drop function if exists nets_noter_rapprochement(uuid, uuid, uuid, numeric);
drop function if exists nets_trancher_sorties(uuid, numeric, boolean, uuid);
drop function if exists nets_trancher_sorties(uuid, numeric, boolean);
drop function if exists nets_sorties_en_attente(uuid);
drop function if exists nets_sortie_attend(uuid);
drop function if exists nets_sorties_libres(uuid);
drop function if exists nets_libre(reservations_nets);
drop trigger if exists garde_liens on reservations_nets;
drop function if exists nets_garde_liens();

-- nets_payer et nets_garde_rapprochement de la migration 236 (si elle est encore en place : sinon rien à remettre).
do $r$
begin
  if to_regprocedure('public.nets_versements(reservations_nets)') is null then
    drop function if exists nets_sorties_a_trancher(uuid);
    return;
  end if;
  execute $f$
create or replace function nets_garde_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_deja numeric;
  v_montant numeric;
begin
  -- Module Banque retiré (retour de la migration 205 joué sans celui de la 236) : rien à garder, les nets s'écrivent comme avant.
  if to_regclass('public.banque_rapprochements') is null then return new; end if;
  -- Rien de rapproché : la garde ne dit rien (le cas de presque toutes les écritures).
  select coalesce(sum(x.montant), 0) into v_deja from banque_rapprochements x where x.cible = 'net' and x.cible_id = old.id and x.statut = 'valide';
  if v_deja = 0 then return new; end if;
  -- 1. Le total : ce qui reste payé ne passe pas sous ce que la banque a rapproché.
  if coalesce(new.net_paye, 0) < coalesce(old.net_paye, 0) and v_deja > coalesce(new.net_paye, 0) then
    raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
  end if;
  -- 2. Le versement que la banque prouve (rencontre avec la Banque, RB-03). Le rapprochement ne porte pas le lot du versement (tables de
  --    la Banque, non touchées ici) : il est reconnu par son montant. Pour chaque montant rapproché qui avait un versement du même
  --    montant, il doit en rester au moins autant après l'écriture. Net de 600 payé 250 puis 350, les 250 rapprochés : annuler les 250 est
  --    refusé (350 restent, mais la banque prouve justement les 250), annuler les 350 passe.
  -- 3. Un rapprochement dont le montant ne correspond à aucun versement (200 rapprochés sur un versement de 250, relecture R404-18) : on
  --    ne sait pas quel versement la banque prouve. Dans le doute, rien ne se retire de ce net : toute baisse est refusée.
  for v_montant in
    select m.montant from (
      select x.montant, count(*) as rapproches,
             (select count(*) from jsonb_array_elements(nets_versements(old)) v where (v ->> 'montant')::numeric = x.montant) as avant,
             (select count(*) from jsonb_array_elements(nets_versements(new)) v where (v ->> 'montant')::numeric = x.montant) as apres
      from banque_rapprochements x where x.cible = 'net' and x.cible_id = old.id and x.statut = 'valide' group by x.montant
    ) m where m.apres < least(m.rapproches, m.avant) or (m.avant = 0 and coalesce(new.net_paye, 0) < coalesce(old.net_paye, 0))
  loop
    raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
  end loop;
  return new;
end
$$
  $f$;
  execute 'revoke all on function nets_garde_rapprochement() from public, anon, authenticated';
  execute $f$
create or replace function nets_payer(p_lignes jsonb, p_lot uuid, p_date date, p_moyen text default null, p_note text default null)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  l jsonb;
  n reservations_nets;
  r reservations;
  v_montant numeric;
  v_reste numeric;
  v_vers jsonb;
  v_deja jsonb;
  v_org uuid;
  v_moyen text := nullif(btrim(coalesce(p_moyen, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_lot is null or p_date is null then raise exception 'Paiement incomplet : date ou lot manquant' using errcode = '22023'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Choix vide ou trop long' using errcode = '22023';
  end if;
  if char_length(coalesce(v_note, '')) > 200 then raise exception 'Référence trop longue' using errcode = '22023'; end if;
  if char_length(coalesce(v_moyen, '')) > 60 then raise exception 'Moyen de paiement inconnu' using errcode = '22023'; end if;
  -- Tous les verrous d'abord, dans l'ordre de l'identifiant de la ligne de nets (reservations_nets.id) : deux lots qui se croisent ne
  -- s'interbloquent pas. C'est l'ordre à tenir aussi par toute autre fonction qui verrouille plusieurs lignes de nets (validation en lot de
  -- la Banque, migration 217) : sans ordre commun, la base peut annuler l'un des deux gestes (40P01), que l'écran propose de rejouer.
  perform 1 from reservations_nets rn
   where rn.reservation_id in (select (x.value ->> 'reservation_id')::uuid from jsonb_array_elements(p_lignes) x)
   order by rn.id for update;
  for l in select x.value from jsonb_array_elements(p_lignes) x order by x.value ->> 'reservation_id' loop
    -- Le verrou : une seconde personne qui paie le même service attend ici, puis lit le net payé à jour.
    select * into n from reservations_nets where reservation_id = (l ->> 'reservation_id')::uuid for update;
    if not found then raise exception 'Service introuvable, ou sans net à payer' using errcode = '42501'; end if;
    select * into r from reservations where id = n.reservation_id;
    if not found or r.statut = 'annule' or coalesce(r.paye_sur_place, false) or exists (select 1 from dossiers d where d.id = r.dossier_id and d.annule) then
      raise exception 'Ce service ne compte plus dans le dû : annulé ou payé sur place' using errcode = '22023';
    end if;
    select e.organisation_id into v_org from entites e where e.id = n.entite_id;
    if p_date > jour_organisation(v_org) then raise exception 'La date du paiement ne peut pas être dans le futur' using errcode = '22023'; end if;
    v_vers := nets_versements(n);
    -- Le même lot rejoué (double envoi, reprise après une coupure) : déjà écrit, rien à refaire. Mais rejoué avec un autre montant ou
    -- une autre date (fenêtre corrigée après une réponse perdue, R404-15) : refusé, la correction ne serait pas enregistrée.
    select v into v_deja from jsonb_array_elements(v_vers) v where v ->> 'lot' = p_lot::text limit 1;
    if v_deja is not null then
      if (v_deja ->> 'date')::date is distinct from p_date or (l ? 'montant' and l ->> 'montant' is not null and round((l ->> 'montant')::numeric, 2) <> (v_deja ->> 'montant')::numeric) then
        raise exception 'Ce paiement est déjà enregistré avec un autre montant ou une autre date : fermez la fenêtre et vérifiez le service' using errcode = '22023';
      end if;
      return next n;
      continue;
    end if;
    -- Ce que la personne a vu : le net payé affiché. S'il a changé, elle relit avant de payer encore.
    if not (l ? 'vu') or l ->> 'vu' is null then raise exception 'Paiement incomplet : net payé affiché manquant' using errcode = '22023'; end if;
    if round((l ->> 'vu')::numeric, 2) <> coalesce(n.net_paye, 0) then
      raise exception 'Ce service a changé depuis son affichage : vérifiez ce qui est déjà payé' using errcode = '22023';
    end if;
    if n.net_prevu is null then raise exception 'Net à saisir avant de payer ce service' using errcode = '22023'; end if;
    v_reste := greatest(0, n.net_prevu - coalesce(n.net_paye, 0));
    v_montant := round(coalesce((l ->> 'montant')::numeric, v_reste), 2);
    if v_montant <= 0 then raise exception 'Rien à payer : montant nul, ou service déjà réglé' using errcode = '22023'; end if;
    if v_montant > v_reste then raise exception 'Le montant dépasse ce qui reste à payer' using errcode = '22023'; end if;
    if jsonb_array_length(v_vers) >= 50 then raise exception '50 versements au plus pour un service' using errcode = '22023'; end if;
    update reservations_nets set
      net_paye = coalesce(net_paye, 0) + v_montant, paye_le = p_date, paye_moyen = v_moyen, paye_note = v_note, paye_lot = p_lot,
      paye_versements = v_vers || jsonb_build_object('date', p_date, 'montant', v_montant, 'moyen', v_moyen, 'note', v_note, 'lot', p_lot)
    where id = n.id returning * into n;
    return next n;
  end loop;
end
$$
  $f$;
  execute 'revoke all on function nets_payer(jsonb, uuid, date, text, text) from public, anon';
  execute 'grant execute on function nets_payer(jsonb, uuid, date, text, text) to authenticated';
  drop function if exists nets_sorties_a_trancher(uuid);
end $r$;

alter table reservations_nets drop constraint if exists reservations_nets_paye_liens_check;
alter table reservations_nets drop column if exists paye_liens;
commit;
