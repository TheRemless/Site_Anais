-- Gestion : migration 236 (01.12.2026, renumérotée le 02.12.2026 : c'était la 198, les 200 à 215 sont déjà en production), le paiement d'un net au partenaire garde son moyen, sa référence et son lot.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (temps 1 : ajout seulement). Idempotente. Aucune donnée
-- existante n'est modifiée : un net déjà noté payé garde son montant et sa date, sans moyen ni référence.
-- Retour en arrière : retour-236-paiements-partenaires.sql.
--
-- Avant : un net payé ne gardait que son montant et sa date. Une sortie du compte bancaire ne se retrouvait pas dans l'outil (comptabilité
-- de novembre 2026, Jérémy) : ni moyen, ni référence du virement, ni lien entre les services réglés par un même virement.
-- Maintenant, dans `reservations_nets` :
--   1. `paye_moyen` : le moyen du paiement (même liste que les paiements des clients, réglée par entreprise) ;
--   2. `paye_note`  : la référence du virement ou une note libre (200 caractères) ;
--   3. `paye_lot`   : un même identifiant sur tous les services réglés d'un seul geste. Le total du lot est la somme de leurs `net_paye` :
--      c'est le montant sorti du compte. Aucune table nouvelle ;
--   4. `paye_versements` : la liste des versements d'un service payé en plusieurs fois, [{ date, montant, moyen, note, lot }]. Les trois
--      colonnes ci-dessus gardent le dernier versement. Chaque sortie du compte reste ainsi retrouvable par son montant et sa date.
--   5. Banque (migrations 205 et 206) : un mouvement bancaire se rapproche d'un net par sa ligne de `reservations_nets` (cible « net »),
--      sans rien y écrire. Le net payé a donc une seule source, `net_paye`, et la banque ne fait que pointer dessus. Garde ajoutée ici :
--      un net payé ne baisse pas et ne s'efface pas sous le montant que la banque a déjà rapproché de lui. Sans elle, annuler un paiement
--      dans Gestion remettait le service « à payer » alors que le relevé prouve la sortie, au risque de payer le partenaire deux fois.
--      Pour corriger, rouvrir d'abord le mouvement dans Banque. Une hausse, ou un net jamais marqué payé, ne sont pas concernés.
--      La garde protège aussi LE versement que la banque prouve (RB-03), reconnu par son montant : payé 250 puis 350, les 250
--      rapprochés, annuler les 250 est refusé même si 350 restent ; annuler les 350 passe.
--   6. Écriture (relecture R404-01 et R404-02) : l'écran n'écrit plus ces colonnes lui-même. Deux fonctions, avec les droits de la personne
--      (`security invoker` : les politiques de `reservations_nets` décident, comme avant) :
--        * `nets_payer(lignes, lot, date, moyen, note)` : verrouille chaque ligne de nets (`for update`), recalcule le reste EN BASE, refuse un
--          montant nul après arrondi, un montant au-delà du reste, une date future dans le fuseau de l'organisation, un 51e versement, un
--          service annulé ou payé sur place, puis ajoute le versement. Tous les services du lot passent dans la même transaction : tout ou
--          rien. Le même lot rejoué (double envoi) est sans effet. Deux personnes qui paient le même service : la seconde attend le verrou,
--          relit le reste, et les deux versements restent ;
--        * `nets_annuler_paiement(services, lot)` : retire les versements de CE lot (jamais un rang lu à l'écran), ou tout ce qui est payé
--          sur ces services quand le lot est vide. Rejouée, elle est sans effet.
--      La garde du point 5 vaut aussi à la suppression d'une ligne de nets (service supprimé), sauf quand toute l'entreprise est supprimée.
-- Mêmes droits que les nets (lecture avec « partenaires.nets », écriture avec « partenaires.nets » et « dossiers.ecrire »), même journal
-- (migration 37, qui note toutes les colonnes), même corbeille et même sauvegarde (toutes les colonnes).

begin;

alter table reservations_nets add column if not exists paye_moyen text;
alter table reservations_nets add column if not exists paye_note text;
alter table reservations_nets add column if not exists paye_lot uuid;
alter table reservations_nets add column if not exists paye_versements jsonb;

alter table reservations_nets drop constraint if exists reservations_nets_paye_note_check;
alter table reservations_nets add constraint reservations_nets_paye_note_check check (paye_note is null or char_length(paye_note) <= 200);
alter table reservations_nets drop constraint if exists reservations_nets_paye_moyen_check;
alter table reservations_nets add constraint reservations_nets_paye_moyen_check check (paye_moyen is null or char_length(paye_moyen) <= 60);

alter table reservations_nets drop constraint if exists reservations_nets_paye_versements_check;
alter table reservations_nets add constraint reservations_nets_paye_versements_check check (paye_versements is null or (jsonb_typeof(paye_versements) = 'array' and jsonb_array_length(paye_versements) <= 50));

-- Les versements qui font foi pour une ligne : ceux de `paye_versements` quand leur somme égale le net payé, sinon l'ancien net payé
-- (saisi avant cette migration, ou corrigé dans la fiche du service) repris comme un seul versement, à sa date, avec un lot à lui.
create or replace function nets_versements(n reservations_nets) returns jsonb language sql volatile set search_path = public, pg_temp as $$
  select case
    when coalesce(n.net_paye, 0) <= 0 then '[]'::jsonb
    when jsonb_typeof(n.paye_versements) = 'array' and jsonb_array_length(n.paye_versements) > 0
         and (select coalesce(sum((v ->> 'montant')::numeric), 0) from jsonb_array_elements(n.paye_versements) v) = n.net_paye then n.paye_versements
    else jsonb_build_array(jsonb_build_object('date', n.paye_le, 'montant', n.net_paye, 'moyen', n.paye_moyen, 'note', n.paye_note, 'lot', coalesce(n.paye_lot, gen_random_uuid())))
  end
$$;
revoke all on function nets_versements(reservations_nets) from public, anon;
grant execute on function nets_versements(reservations_nets) to authenticated;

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
  --    refusé (350 restent, mais la banque prouve justement les 250), annuler les 350 passe. Une hausse par un nouveau versement passe
  --    toujours : elle n'en retire aucun.
  for v_montant in
    select m.montant from (
      select x.montant, count(*) as rapproches,
             (select count(*) from jsonb_array_elements(nets_versements(old)) v where (v ->> 'montant')::numeric = x.montant) as avant,
             (select count(*) from jsonb_array_elements(nets_versements(new)) v where (v ->> 'montant')::numeric = x.montant) as apres
      from banque_rapprochements x where x.cible = 'net' and x.cible_id = old.id and x.statut = 'valide' group by x.montant
    ) m where m.apres < least(m.rapproches, m.avant)
  loop
    raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
  end loop;
  return new;
end
$$;
revoke all on function nets_garde_rapprochement() from public, anon, authenticated;

drop trigger if exists garde_rapprochement on reservations_nets;
create trigger garde_rapprochement before update of net_paye, paye_versements, paye_le, paye_lot on reservations_nets for each row execute function nets_garde_rapprochement();

-- Service supprimé (relecture R404-10) : la ligne de nets part en cascade. Refusé tant qu'un rapprochement validé pointe sur elle, sinon
-- le mouvement bancaire resterait expliqué par une fiche disparue. La suppression de toute l'entreprise (ou de l'organisation) passe :
-- ses rapprochements partent avec elle.
create or replace function nets_garde_suppression() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from entites e where e.id = old.entite_id) then return old; end if;
  if to_regclass('public.banque_rapprochements') is null then return old; end if;
  if exists (select 1 from banque_rapprochements x where x.cible = 'net' and x.cible_id = old.id and x.statut = 'valide') then
    raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
  end if;
  return old;
end
$$;
revoke all on function nets_garde_suppression() from public, anon, authenticated;

drop trigger if exists garde_suppression on reservations_nets;
create trigger garde_suppression before delete on reservations_nets for each row execute function nets_garde_suppression();

-- Payer un ou plusieurs services d'un même geste. `p_lignes` : [{ "reservation_id": uuid, "montant": nombre ou absent }] ; sans montant,
-- le service est soldé de son reste. Rend les lignes de nets écrites.
create or replace function nets_payer(p_lignes jsonb, p_lot uuid, p_date date, p_moyen text default null, p_note text default null)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  l jsonb;
  n reservations_nets;
  r reservations;
  v_montant numeric;
  v_reste numeric;
  v_vers jsonb;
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
    -- Le même lot rejoué (double envoi, reprise après une coupure) : déjà écrit, rien à refaire.
    if exists (select 1 from jsonb_array_elements(v_vers) v where v ->> 'lot' = p_lot::text) then
      return next n;
      continue;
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
$$;
revoke all on function nets_payer(jsonb, uuid, date, text, text) from public, anon;
grant execute on function nets_payer(jsonb, uuid, date, text, text) to authenticated;

-- Annuler un paiement. `p_lot` : le lot à retirer de chaque service ; vide : tout ce qui est payé sur ces services s'efface.
-- Les autres versements restent, et les colonnes du « dernier versement » reprennent le dernier qui reste. Rend les lignes de nets.
create or replace function nets_annuler_paiement(p_reservations uuid[], p_lot uuid default null)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_id uuid;
  v_vers jsonb;
  v_restants jsonb;
  v_dernier jsonb;
begin
  if p_reservations is null or cardinality(p_reservations) = 0 or cardinality(p_reservations) > 200 then
    raise exception 'Choix vide ou trop long' using errcode = '22023';
  end if;
  -- Même ordre de verrouillage que nets_payer : l'identifiant de la ligne de nets.
  perform 1 from reservations_nets rn where rn.reservation_id = any (p_reservations) order by rn.id for update;
  for v_id in select distinct x from unnest(p_reservations) x order by x loop
    select * into n from reservations_nets where reservation_id = v_id for update;
    if not found then raise exception 'Service introuvable, ou sans net à payer' using errcode = '42501'; end if;
    v_vers := nets_versements(n);
    if jsonb_array_length(v_vers) = 0 then
      return next n;
      continue;
    end if;
    if p_lot is null then
      v_restants := '[]'::jsonb;
    else
      -- Un ancien net payé sans versement noté n'a que le lot de sa colonne.
      if n.paye_versements is null or v_vers <> n.paye_versements then
        v_restants := case when n.paye_lot = p_lot then '[]'::jsonb else v_vers end;
      else
        select coalesce(jsonb_agg(v order by o), '[]'::jsonb) into v_restants from jsonb_array_elements(v_vers) with ordinality t(v, o) where v ->> 'lot' is distinct from p_lot::text;
      end if;
      -- Lot absent de ce service (déjà annulé, ou jamais posé) : sans effet.
      if jsonb_array_length(v_restants) = jsonb_array_length(v_vers) then
        return next n;
        continue;
      end if;
    end if;
    if jsonb_array_length(v_restants) = 0 then
      update reservations_nets set net_paye = null, paye_le = null, paye_moyen = null, paye_note = null, paye_lot = null, paye_versements = null
      where id = n.id returning * into n;
    else
      v_dernier := v_restants -> (jsonb_array_length(v_restants) - 1);
      update reservations_nets set
        net_paye = (select sum((v ->> 'montant')::numeric) from jsonb_array_elements(v_restants) v),
        paye_le = (v_dernier ->> 'date')::date, paye_moyen = v_dernier ->> 'moyen', paye_note = v_dernier ->> 'note', paye_lot = (v_dernier ->> 'lot')::uuid,
        paye_versements = v_restants
      where id = n.id returning * into n;
    end if;
    return next n;
  end loop;
end
$$;
revoke all on function nets_annuler_paiement(uuid[], uuid) from public, anon;
grant execute on function nets_annuler_paiement(uuid[], uuid) to authenticated;

create index if not exists reservations_nets_paye_lot_idx on reservations_nets (paye_lot) where paye_lot is not null;

commit;
