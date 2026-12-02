-- Gestion : migration 236 (01.12.2026, renumérotée le 02.12.2026 : c'était la 198, les 200 à 215 sont déjà en production), le paiement d'un net au partenaire garde son moyen, sa référence et son lot.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (temps 1 : ajout seulement), et APRÈS la migration 217
-- de la Banque (contrôlé en tête : sans elle, la migration s'arrête). Idempotente. Un net déjà noté payé garde son montant et sa date, sans
-- moyen ni référence. Seule écriture de données : la reprise du point 7 (sorties déjà validées dans Banque). Elle n'ajoute un versement
-- qu'à un net où RIEN n'est noté à la main : un net déjà noté ne change jamais de montant (quatrième relecture, R404-21).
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
--      Pour corriger, rouvrir d'abord le mouvement dans Banque. Un nouveau versement par nets_payer passe toujours (il ne retire rien),
--      et un net jamais marqué payé n'est pas concerné. Une écriture directe qui remplace les versements, même à la hausse, est refusée
--      si le versement rapproché ne s'y retrouve plus (relecture R404-17).
--      La garde protège aussi LE versement que la banque prouve (RB-03), reconnu par son montant : payé 250 puis 350, les 250
--      rapprochés, annuler les 250 est refusé même si 350 restent ; annuler les 350 passe.
--      Un rapprochement d'un montant qui ne correspond à aucun versement (R404-18) : on ne sait pas lequel il prouve, toute baisse du
--      net payé est refusée tant qu'il est validé.
--   6. Écriture (relecture R404-01 et R404-02) : l'écran n'écrit plus ces colonnes lui-même. Deux fonctions, avec les droits de la personne
--      (`security invoker` : les politiques de `reservations_nets` décident, comme avant) :
--        * `nets_payer(lignes, lot, date, moyen, note)` : verrouille chaque ligne de nets (`for update`), recalcule le reste EN BASE, refuse un
--          montant nul après arrondi, un montant au-delà du reste, une date future dans le fuseau de l'organisation, un 51e versement, un
--          service annulé ou payé sur place, puis ajoute le versement. Tous les services du lot passent dans la même transaction : tout ou
--          rien. Le même lot rejoué (double envoi) est sans effet. Deux personnes qui paient le même service : la seconde attend le verrou,
--          relit le reste, et les deux versements restent ;
--        * `nets_annuler_paiement(vus)` : retire des versements PRÉCIS, désignés par leur lot, jamais « tout ce qui est payé », et jamais un
--          rang lu à l'écran. Rejouée, elle est sans effet ;
--        * « ce que j'ai vu » (relecture R404-14 à R404-16) : payer comme annuler reçoivent le net payé que l'écran affichait et refusent
--          s'il a changé. Écran resté sur 250, un collègue paie 350 : l'annulation n'efface plus les 600, elle est refusée et l'écran se
--          relit. Un lot rejoué avec un autre montant ou une autre date est refusé aussi.
--   7. La Banque note le paiement : une sortie validée sur un net où rien n'est noté à la main écrit le versement, et le retire quand le
--      rapprochement est rouvert (déclencheur suivre_net sur banque_rapprochements, détail plus bas). Dès qu'un versement noté à la main
--      n'est relié à aucune sortie, la base n'ajoute RIEN : elle ne peut pas savoir si c'est le même paiement (R404-21, R404-22). L'écran
--      pose alors la question, et `nets_trancher_sorties` écrit la réponse : « même paiement » (la sortie est reliée, le montant ne bouge
--      pas) ou « autre paiement » (la sortie s'ajoute). Les liens vivent dans `paye_liens`, pas dans `paye_versements` : le contenu des
--      relevés envoyés aux partenaires (migration 207) ne change pas quand un lien se pose (R404-28).
--   8. Fiduciaire : un net payé en partie ne compte plus comme payé (fiduciaire_cible, motif « prestataire_partiel »). Sans cela, un
--      versement partiel, noté à la main ou par la Banque, faisait facturer une marge trop grande. La règle est INSÉRÉE dans la fonction
--      en place, pas réécrite depuis la migration 36 : une autre migration qui a changé la même fonction garde sa règle (R404-23).
--      La garde du point 5 vaut aussi à la suppression d'une ligne de nets (service supprimé), sauf quand toute l'entreprise est supprimée.
-- Mêmes droits que les nets (lecture avec « partenaires.nets », écriture avec « partenaires.nets » et « dossiers.ecrire »), même journal
-- (migration 37, qui note toutes les colonnes), même corbeille et même sauvegarde (toutes les colonnes).

begin;

-- R404-26 : la 217 d'abord (plafond et verrou de la fiche à la validation, banque_nets_sortis que l'écran lit).
do $$
begin
  if to_regclass('public.banque_rapprochements') is null or to_regprocedure('public.banque_nets_sortis(uuid)') is null then
    raise exception 'migration 236 : jouer d''abord les migrations de la Banque, jusqu''à la 217';
  end if;
end $$;

alter table reservations_nets add column if not exists paye_moyen text;
alter table reservations_nets add column if not exists paye_note text;
alter table reservations_nets add column if not exists paye_lot uuid;
alter table reservations_nets add column if not exists paye_versements jsonb;
-- Les sorties de banque déjà rattachées à ce net : [{ rapprochement, mouvement, montant, date, mode }]. mode « ajoute » : la sortie a
-- écrit un versement (moyen « banque », lot = l'identifiant du rapprochement) ; « relie » : elle prouve un paiement déjà noté à la main.
alter table reservations_nets add column if not exists paye_liens jsonb;
alter table reservations_nets drop constraint if exists reservations_nets_paye_liens_check;
alter table reservations_nets add constraint reservations_nets_paye_liens_check check (paye_liens is null or (jsonb_typeof(paye_liens) = 'array' and jsonb_array_length(paye_liens) <= 200));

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
  -- Le suivi de la Banque (nets_retirer_rapprochement) retire le versement qu'il avait lui-même noté : il sait ce qu'il fait.
  if current_setting('gestion.nets_suivi_banque', true) = '1' then return new; end if;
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
$$;
revoke all on function nets_garde_rapprochement() from public, anon, authenticated;

drop trigger if exists garde_rapprochement on reservations_nets;
create trigger garde_rapprochement before update of net_paye, paye_versements, paye_le, paye_lot on reservations_nets for each row execute function nets_garde_rapprochement();

-- Les sorties validées dans Banque pour le net de ce service qui ne sont rattachées à rien : ni versement écrit par la banque, ni réponse « même
-- paiement ». Rendu à qui lit déjà ce net (mêmes conditions que banque_nets_sortis, migration 217), même sans droit Banque : identifiant,
-- montant et date, rien d'autre du relevé. Vide quand le module Banque est retiré.
create or replace function nets_sorties_a_trancher(p_reservation uuid) returns table (rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if to_regclass('public.banque_rapprochements') is null then return; end if;
  return query
    select x.id, x.mouvement_id, x.montant, m.date
      from banque_rapprochements x
      join banque_mouvements m on m.id = x.mouvement_id
      join reservations_nets rn on rn.id = x.cible_id
      join reservations s on s.id = rn.reservation_id
      join dossiers d on d.id = s.dossier_id
     where x.cible = 'net' and x.statut = 'valide' and rn.reservation_id = p_reservation
       and coalesce(a_permission(rn.entite_id, 'partenaires.nets') and a_permission(rn.entite_id, 'dossiers.lire'), false)
       and (coalesce(voit_tout(rn.entite_id), false) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
       and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(rn.paye_liens) = 'array' then rn.paye_liens else '[]'::jsonb end) l
                        where l ->> 'rapprochement' = x.id::text)
     order by m.date, x.montant, x.id;
end
$$;
revoke all on function nets_sorties_a_trancher(uuid) from public, anon;
grant execute on function nets_sorties_a_trancher(uuid) to authenticated;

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

-- Payer un ou plusieurs services d'un même geste.
-- `p_lignes` : [{ "reservation_id": uuid, "vu": net payé affiché à l'écran (nombre, 0 si rien), "montant": nombre ou absent }] ; sans
-- montant, le service est soldé de son reste. Rend les lignes de nets écrites.
-- « Ce que j'ai vu » (relecture R404-14 à R404-16) : la base refuse quand le net payé n'est plus celui que l'écran affichait. Un collègue
-- a payé entre-temps, ou un premier envoi dont la réponse s'est perdue est passé : la personne relit avant de payer encore.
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
    -- Une sortie validée dans Banque attend sur ce service (R404-19, R404-22) : on dit d'abord si c'est un paiement déjà noté.
    if exists (select 1 from nets_sorties_a_trancher(n.reservation_id)) then
      raise exception 'Une sortie en banque attend sur ce service : dites d''abord si elle est déjà notée' using errcode = '22023';
    end if;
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

-- Annuler des versements précis, jamais « tout ce qui est payé » (relecture R404-14).
-- `p_vus` : [{ "reservation_id": uuid, "vu": net payé affiché à l'écran, "lots": [uuid ou null, …] }]. `lots` : les versements à retirer,
-- par leur lot ; null désigne l'ancien net payé sans versement noté (saisi avant cette migration, ou corrigé à la main).
-- La base refuse quand le net payé n'est plus celui que l'écran affichait : écran resté sur 250, un collègue paie 350, l'annulation
-- effaçait les 600. Rejouée (les lots demandés n'existent plus), elle est sans effet. Rend les lignes de nets.
drop function if exists nets_annuler_paiement(uuid[], uuid);
create or replace function nets_annuler_paiement(p_vus jsonb)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  l jsonb;
  n reservations_nets;
  v_vers jsonb;
  v_restants jsonb;
  v_dernier jsonb;
  v_ancien boolean;
begin
  if p_vus is null or jsonb_typeof(p_vus) <> 'array' or jsonb_array_length(p_vus) = 0 or jsonb_array_length(p_vus) > 200 then
    raise exception 'Choix vide ou trop long' using errcode = '22023';
  end if;
  -- Même ordre de verrouillage que nets_payer : l'identifiant de la ligne de nets.
  perform 1 from reservations_nets rn
   where rn.reservation_id in (select (x.value ->> 'reservation_id')::uuid from jsonb_array_elements(p_vus) x)
   order by rn.id for update;
  for l in select x.value from jsonb_array_elements(p_vus) x order by x.value ->> 'reservation_id' loop
    if jsonb_typeof(l -> 'lots') is distinct from 'array' or jsonb_array_length(l -> 'lots') = 0 then
      raise exception 'Annulation incomplète : versements à retirer manquants' using errcode = '22023';
    end if;
    select * into n from reservations_nets where reservation_id = (l ->> 'reservation_id')::uuid for update;
    if not found then raise exception 'Service introuvable, ou sans net à payer' using errcode = '42501'; end if;
    v_vers := nets_versements(n);
    -- Un ancien net payé sans versement noté : désigné par un lot null (ou par le lot de sa colonne).
    v_ancien := coalesce(n.net_paye, 0) > 0 and (n.paye_versements is null or v_vers <> n.paye_versements);
    if v_ancien then
      v_restants := case when exists (select 1 from jsonb_array_elements(l -> 'lots') x where jsonb_typeof(x) = 'null' or x #>> '{}' = n.paye_lot::text) then '[]'::jsonb else v_vers end;
    else
      select coalesce(jsonb_agg(v order by o), '[]'::jsonb) into v_restants from jsonb_array_elements(v_vers) with ordinality t(v, o)
       where not exists (select 1 from jsonb_array_elements(l -> 'lots') x where x #>> '{}' = v ->> 'lot');
    end if;
    -- Aucun des versements demandés n'existe (déjà annulés, annulation rejouée) : sans effet.
    if jsonb_array_length(v_restants) = jsonb_array_length(v_vers) then
      return next n;
      continue;
    end if;
    -- Ce que la personne a vu : le net payé affiché. S'il a changé, rien ne s'annule, elle relit d'abord.
    if not (l ? 'vu') or l ->> 'vu' is null then raise exception 'Annulation incomplète : net payé affiché manquant' using errcode = '22023'; end if;
    if round((l ->> 'vu')::numeric, 2) <> coalesce(n.net_paye, 0) then
      raise exception 'Ce service a changé depuis son affichage : vérifiez ce qui est déjà payé' using errcode = '22023';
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
revoke all on function nets_annuler_paiement(jsonb) from public, anon;
grant execute on function nets_annuler_paiement(jsonb) to authenticated;

-- ---- La Banque note le paiement (demande du 02.12.2026, règle reprise après la quatrième relecture) -------------------------------------
-- Une sortie rapprochée d'un net et validée dans Banque prouve que le prestataire est payé. Avant, rien ne le notait : net payé vide, le
-- module Fiduciaire répondait « Le prestataire n'est pas encore payé » et il fallait le saisir une seconde fois.
-- Règle, pour chaque rapprochement validé de cible « net » (montant M, date du mouvement D) :
--   a. un versement noté à la main du même montant, à trois jours près, que rien ne prouve encore : c'est le même virement. La sortie est
--      RELIÉE (une entrée « relie » dans paye_liens), rien ne s'ajoute, le net payé ne bouge pas ;
--   b. sinon, s'il reste un versement noté à la main que rien ne prouve : RIEN ne s'écrit. La base ne peut pas savoir si la sortie est ce
--      paiement découpé autrement (500 notés, 200 et 300 en banque), le même virement vu plus tard (noté le 6, sorti le 10), le même avec
--      des frais (400 notés, 420 sortis) ou un autre paiement. L'écran pose la question et nets_trancher_sorties écrit la réponse
--      (R404-21, R404-22) ;
--   c. sinon, si le net prévu est connu et que le net payé plus M ne le dépasse pas : un versement s'AJOUTE, moyen « banque », date D,
--      lot = l'identifiant du rapprochement (entrée « ajoute »). Deux virements de 700 sur un net de 1 400 donnent 700 puis 1 400 ;
--   d. sinon rien ne s'écrit. Net prévu inconnu : écrire le net payé en ferait le plafond de la Banque (migration 217) et la sortie
--      suivante serait refusée à tort (R404-25) ; la sortie attend que le net prévu soit saisi.
-- Rapprochement rouvert, refusé, supprimé ou changé de fiche : le versement ajouté en (c) se retire, le lien posé en (a) part et le
-- versement noté à la main reste. La date du paiement (paye_le) est toujours celle du versement le plus récent, quel que soit l'ordre
-- des validations (R404-24).
-- Les fonctions du déclencheur sont internes (fermées aux connectés) et s'exécutent dans la transaction de la Banque, après le verrou que
-- banque_valider_ligne pose sur la ligne de nets (migration 217).
-- Paramètres simples, pas la ligne de banque_rapprochements : ces fonctions ne dépendent pas du type de la table de la Banque, dont le
-- retour (retour-205) reste jouable sans celui de la 236.

-- Les versements notés à la main : tous sauf ceux que la banque a écrits elle-même (moyen « banque », lot = un rapprochement « ajoute »).
create or replace function nets_versements_main(p_vers jsonb, p_liens jsonb) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(t.v order by t.o), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_vers, '[]'::jsonb)) with ordinality t(v, o)
   where not (t.v ->> 'moyen' = 'banque' and exists (
     select 1 from jsonb_array_elements(coalesce(p_liens, '[]'::jsonb)) l where l ->> 'mode' = 'ajoute' and l ->> 'rapprochement' = t.v ->> 'lot'))
$$;
revoke all on function nets_versements_main(jsonb, jsonb) from public, anon, authenticated;

create or replace function nets_noter_rapprochement(p_rapprochement uuid, p_net uuid, p_mouvement uuid, p_montant numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_date date;
  v_vers jsonb;
  v_liens jsonb;
  v_main jsonb;
  v_relies int;
  v_lien jsonb;
begin
  if p_net is null or p_rapprochement is null or p_montant is null then return; end if;
  select * into n from reservations_nets where id = p_net for update;
  if not found then return; end if;
  -- R404-27 : le mouvement et le net sont de la même organisation. banque_valider_ligne le garantit déjà ; une ligne écrite par la clé de
  -- service vers le net d'une autre organisation ne note rien.
  select m.date into v_date from banque_mouvements m
    join entites em on em.id = m.entite_id
    join entites en on en.id = n.entite_id
   where m.id = p_mouvement and em.organisation_id is not distinct from en.organisation_id;
  -- La date du versement est celle du mouvement de banque, jamais le jour courant : sans mouvement daté, rien n'est noté.
  if v_date is null then return; end if;
  v_liens := case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end;
  -- Déjà rattaché (migration rejouée, statut réécrit) : rien à refaire.
  if exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = p_rapprochement::text) then return; end if;
  v_vers := nets_versements(n);
  v_main := nets_versements_main(v_vers, v_liens);
  select count(*) into v_relies from jsonb_array_elements(v_liens) l where l ->> 'mode' = 'relie';
  v_lien := jsonb_build_object('rapprochement', p_rapprochement, 'mouvement', p_mouvement, 'montant', p_montant, 'date', v_date);
  -- (a) le même virement, déjà noté à la main : même montant, à trois jours près, et pas déjà prouvé par une autre sortie de ce montant.
  if jsonb_array_length(v_main) > v_relies and (select count(*) from jsonb_array_elements(v_main) v
       where (v ->> 'montant')::numeric = p_montant and (v ->> 'date' is null or abs((v ->> 'date')::date - v_date) <= 3))
     > (select count(*) from jsonb_array_elements(v_liens) l where l ->> 'mode' = 'relie' and (l ->> 'montant')::numeric = p_montant) then
    update reservations_nets set paye_liens = v_liens || (v_lien || jsonb_build_object('mode', 'relie')) where id = n.id;
    return;
  end if;
  -- (b) un versement noté à la main que rien ne prouve : la personne dira si c'est le même paiement.
  if jsonb_array_length(v_main) > v_relies then return; end if;
  -- (d) net prévu inconnu, ou sortie qui dépasserait le net prévu : rien.
  if n.net_prevu is null or coalesce(n.net_paye, 0) + p_montant > n.net_prevu then return; end if;
  if jsonb_array_length(v_vers) >= 50 or jsonb_array_length(v_liens) >= 200 then return; end if;
  -- (c) la banque note le versement.
  update reservations_nets set
    net_paye = coalesce(net_paye, 0) + p_montant,
    paye_le = greatest(paye_le, v_date),
    paye_moyen = case when paye_le is null or v_date >= paye_le then 'banque' else paye_moyen end,
    paye_note = case when paye_le is null or v_date >= paye_le then null else paye_note end,
    paye_lot = case when paye_le is null or v_date >= paye_le then p_rapprochement else paye_lot end,
    paye_versements = v_vers || jsonb_build_object('date', v_date, 'montant', p_montant, 'moyen', 'banque', 'note', null, 'lot', p_rapprochement),
    paye_liens = v_liens || (v_lien || jsonb_build_object('mode', 'ajoute'))
  where id = n.id;
end
$$;
revoke all on function nets_noter_rapprochement(uuid, uuid, uuid, numeric) from public, anon, authenticated;

create or replace function nets_retirer_rapprochement(p_rapprochement uuid, p_net uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_liens jsonb;
  v_lien jsonb;
  v_restants jsonb;
  v_dernier jsonb;
begin
  if p_net is null or p_rapprochement is null then return; end if;
  select * into n from reservations_nets where id = p_net for update;
  if not found or n.paye_liens is null or jsonb_typeof(n.paye_liens) <> 'array' then return; end if;
  select l into v_lien from jsonb_array_elements(n.paye_liens) l where l ->> 'rapprochement' = p_rapprochement::text limit 1;
  if v_lien is null then return; end if;
  select nullif(coalesce(jsonb_agg(t.l order by t.o), '[]'::jsonb), '[]'::jsonb) into v_liens
    from jsonb_array_elements(n.paye_liens) with ordinality t(l, o) where t.l ->> 'rapprochement' <> p_rapprochement::text;
  -- Un lien « relie » : le versement noté à la main reste, seul le lien part. Pareil si le versement de la banque a disparu depuis
  -- (net payé réécrit dans la fiche du service).
  if v_lien ->> 'mode' <> 'ajoute' or jsonb_typeof(n.paye_versements) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(n.paye_versements) v where v ->> 'lot' = p_rapprochement::text and v ->> 'moyen' = 'banque') then
    update reservations_nets set paye_liens = v_liens where id = n.id;
    return;
  end if;
  select coalesce(jsonb_agg(t.v order by t.o), '[]'::jsonb) into v_restants
    from jsonb_array_elements(n.paye_versements) with ordinality t(v, o)
   where not (t.v ->> 'lot' = p_rapprochement::text and t.v ->> 'moyen' = 'banque');
  perform set_config('gestion.nets_suivi_banque', '1', true);
  if jsonb_array_length(v_restants) = 0 then
    update reservations_nets set net_paye = null, paye_le = null, paye_moyen = null, paye_note = null, paye_lot = null, paye_versements = null, paye_liens = v_liens where id = n.id;
  else
    -- Le versement le plus récent donne la date, le moyen et la référence affichés (à date égale, le dernier noté).
    select t.v into v_dernier from jsonb_array_elements(v_restants) with ordinality t(v, o) order by (t.v ->> 'date')::date desc nulls last, t.o desc limit 1;
    update reservations_nets set
      net_paye = (select sum((v ->> 'montant')::numeric) from jsonb_array_elements(v_restants) v),
      paye_le = (v_dernier ->> 'date')::date, paye_moyen = v_dernier ->> 'moyen', paye_note = v_dernier ->> 'note', paye_lot = (v_dernier ->> 'lot')::uuid,
      paye_versements = v_restants, paye_liens = v_liens
    where id = n.id;
  end if;
  perform set_config('gestion.nets_suivi_banque', '', true);
end
$$;
revoke all on function nets_retirer_rapprochement(uuid, uuid) from public, anon, authenticated;

-- La réponse de la personne quand des sorties validées attendent sur un service (nets_sorties_a_trancher) :
--   p_meme = true  : « c'est le même paiement ». Les sorties sont reliées, le net payé ne bouge pas. Il faut un versement noté à la main.
--   p_meme = false : « c'est un autre paiement » (ou rien n'était noté). Chaque sortie devient un versement, moyen « banque », à la date
--                    de son mouvement. Refusé sans net prévu, ou si le total dépasse le net prévu : le net prévu se corrige d'abord.
-- Avec les droits de la personne (`security invoker`, comme nets_payer) et sur ce qu'elle a vu : `p_vu` est le net payé affiché.
-- Rejouée, elle est sans effet (plus aucune sortie n'attend). Rouvrir le mouvement dans Banque défait la réponse.
create or replace function nets_trancher_sorties(p_reservation uuid, p_vu numeric, p_meme boolean)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  s record;
  v_vers jsonb;
  v_liens jsonb;
  v_total numeric := 0;
  v_nb int := 0;
  v_date date;
  v_dernier uuid;
begin
  if p_reservation is null or p_vu is null or p_meme is null then raise exception 'Réponse incomplète' using errcode = '22023'; end if;
  select * into n from reservations_nets where reservation_id = p_reservation for update;
  if not found then raise exception 'Service introuvable, ou sans net à payer' using errcode = '42501'; end if;
  if round(p_vu, 2) <> coalesce(n.net_paye, 0) then
    raise exception 'Ce service a changé depuis son affichage : vérifiez ce qui est déjà payé' using errcode = '22023';
  end if;
  v_vers := nets_versements(n);
  v_liens := case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end;
  -- Un versement noté à la main : tout sauf ceux que la banque a écrits (même règle que nets_versements_main, fermée aux connectés).
  if p_meme and not exists (select 1 from jsonb_array_elements(v_vers) v where not (v ->> 'moyen' = 'banque' and exists (
       select 1 from jsonb_array_elements(v_liens) l where l ->> 'mode' = 'ajoute' and l ->> 'rapprochement' = v ->> 'lot'))) then
    raise exception 'Aucun paiement n''est noté à la main sur ce service' using errcode = '22023';
  end if;
  for s in select * from nets_sorties_a_trancher(n.reservation_id) loop
    v_nb := v_nb + 1;
    v_liens := v_liens || jsonb_build_object('rapprochement', s.rapprochement, 'mouvement', s.mouvement, 'montant', s.montant, 'date', s.date_sortie,
                                             'mode', case when p_meme then 'relie' else 'ajoute' end);
    if not p_meme then
      v_vers := v_vers || jsonb_build_object('date', s.date_sortie, 'montant', s.montant, 'moyen', 'banque', 'note', null, 'lot', s.rapprochement);
      v_total := v_total + s.montant;
      if v_date is null or s.date_sortie >= v_date then v_date := s.date_sortie; v_dernier := s.rapprochement; end if;
    end if;
  end loop;
  if v_nb = 0 then return next n; return; end if;
  if jsonb_array_length(v_liens) > 200 then raise exception 'Trop de sorties rattachées à ce service' using errcode = '22023'; end if;
  if p_meme then
    update reservations_nets set paye_liens = v_liens where id = n.id returning * into n;
  else
    if n.net_prevu is null then raise exception 'Net à saisir avant de payer ce service' using errcode = '22023'; end if;
    if coalesce(n.net_paye, 0) + v_total > n.net_prevu then raise exception 'Le montant dépasse ce qui reste à payer' using errcode = '22023'; end if;
    if jsonb_array_length(v_vers) > 50 then raise exception '50 versements au plus pour un service' using errcode = '22023'; end if;
    update reservations_nets set
      net_paye = coalesce(net_paye, 0) + v_total,
      paye_moyen = case when paye_le is null or v_date >= paye_le then 'banque' else paye_moyen end,
      paye_note = case when paye_le is null or v_date >= paye_le then null else paye_note end,
      paye_lot = case when paye_le is null or v_date >= paye_le then v_dernier else paye_lot end,
      paye_le = greatest(paye_le, v_date),
      paye_versements = v_vers, paye_liens = v_liens
    where id = n.id returning * into n;
  end if;
  return next n;
end
$$;
revoke all on function nets_trancher_sorties(uuid, numeric, boolean) from public, anon;
grant execute on function nets_trancher_sorties(uuid, numeric, boolean) to authenticated;

create or replace function nets_suivre_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if old.statut = 'valide' and old.cible = 'net' then perform nets_retirer_rapprochement(old.id, old.cible_id); end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.statut = 'valide' and old.cible = 'net'
     and (new.statut <> 'valide' or new.cible is distinct from old.cible or new.cible_id is distinct from old.cible_id or new.montant is distinct from old.montant) then
    perform nets_retirer_rapprochement(old.id, old.cible_id);
  end if;
  if new.statut = 'valide' and new.cible = 'net' and (tg_op = 'INSERT' or old.statut <> 'valide' or new.cible is distinct from old.cible or new.cible_id is distinct from old.cible_id or new.montant is distinct from old.montant) then
    perform nets_noter_rapprochement(new.id, new.cible_id, new.mouvement_id, new.montant);
  end if;
  return new;
end
$$;
revoke all on function nets_suivre_rapprochement() from public, anon, authenticated;

drop trigger if exists suivre_net on banque_rapprochements;
create trigger suivre_net after insert or delete or update of statut, cible, cible_id, montant on banque_rapprochements
  for each row execute function nets_suivre_rapprochement();

-- Reprise : les sorties déjà validées avant cette migration, par la même règle (rejouable : un rapprochement déjà rattaché est sauté).
-- Un net déjà noté à la main (le cas normal avant cette migration : la fiche ne gardait qu'un cumul et une date) ne reçoit RIEN de plus
-- qu'un lien quand le montant et la date concordent ; sinon la sortie attend la réponse de la personne à l'écran (R404-21).
do $$
declare
  r record;
begin
  for r in select id, cible_id, mouvement_id, montant from banque_rapprochements where cible = 'net' and statut = 'valide' order by (select m.date from banque_mouvements m where m.id = mouvement_id) nulls last, decide_le nulls last, id loop
    perform nets_noter_rapprochement(r.id, r.cible_id, r.mouvement_id, r.montant);
  end loop;
end $$;

-- ---- Fiduciaire : un net payé en partie n'est pas « payé » ----------------------------------------------------------------------------------
-- fiduciaire_cible reçoit une règle de plus, motif « prestataire_partiel » : tant que le net payé est sous le net prévu, rien ne se
-- facture (noter le solde, ou corriger le net prévu si le prestataire a coûté moins). Depuis que la fenêtre « Payer » et la Banque notent
-- des versements partiels, un net de 1 400 payé 700 passait pour réglé et la marge facturée comptait 700 de trop.
-- R404-23 : la règle est insérée dans la fonction EN PLACE, à la suite de la ligne « prestataire_non_paye », au lieu de réécrire la
-- fonction depuis la migration 36. Une migration jouée avant celle-ci qui a changé la même fonction (la 222, commission partielle) garde
-- donc sa règle. Une migration jouée APRÈS qui la réécrit en entier doit reprendre cette règle : verif-paiements-partenaires le contrôle.
-- Même signature, mêmes attributs, mêmes droits. Rejouable : sans effet si la règle y est déjà.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_avant constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;$l$;
  v_apres constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye');
    elsif n.net_prevu is not null and n.net_paye < n.net_prevu then manque := array_append(manque, 'prestataire_partiel'); -- migration 236
    end if;$l$;
begin
  if position('prestataire_partiel' in v_def) > 0 then return; end if;
  if position(v_avant in v_def) = 0 then
    raise exception 'migration 236 : fiduciaire_cible ne contient plus la ligne « prestataire_non_paye » attendue, la règle « payé en partie » est à insérer à la main';
  end if;
  execute replace(v_def, v_avant, v_apres);
end $$;

commit;
