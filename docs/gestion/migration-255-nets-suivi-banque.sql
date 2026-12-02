-- Gestion : migration 255 (02.12.2026), la Banque note le paiement du partenaire.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise, et APRÈS les migrations 217 (Banque) et 236 (paiements
-- aux partenaires) : contrôlé en tête, sans elles la migration s'arrête sans rien laisser. Idempotente.
-- Retour en arrière : retour-255-nets-suivi-banque.sql, à jouer AVANT retour-236 (règle des retours, exploitation.md).
-- Seule écriture de données : la reprise du point 5 (sorties déjà validées dans Banque). Elle n'ajoute un versement qu'à un net où RIEN
-- n'est noté à la main : un net déjà noté ne change jamais de montant (quatrième relecture de la PR 404, R404-21).
--
-- Avant : une sortie rapprochée d'un net (« net partenaire ») et validée dans Banque ne notait rien. Net payé vide, le module Fiduciaire
-- répondait « Le prestataire n'est pas encore payé » et il fallait saisir le paiement une seconde fois (demande de Jérémy du 02.12.2026).
-- Maintenant :
--   1. `reservations_nets.paye_liens` : les sorties de banque rattachées à ce net, [{ rapprochement, mouvement, montant, date, mode }].
--      mode « ajoute » : la sortie a écrit un versement (moyen « @banque », lot = l'identifiant du rapprochement) ; « relie » : elle prouve
--      un paiement déjà noté à la main. Les liens vivent ici, PAS dans `paye_versements` : le contenu des relevés envoyés aux partenaires
--      (migration 207) ne change pas quand un lien se pose (R404-28).
--   2. Le suivi (déclencheur `suivre_net` sur `banque_rapprochements`). Pour chaque rapprochement validé de cible « net » (montant M,
--      date du mouvement D) :
--        a. quelque chose est noté à la main que rien ne prouve encore : RIEN ne s'écrit. La base ne peut pas savoir si la sortie est
--           ce paiement (le même virement, découpé autrement, vu plus tard, avec des frais) ou un autre, même à montant égal : 250 en
--           espèces puis 250 par virement sont deux paiements. L'écran pose la question (R404-21, R404-22, R462-01) ;
--        b. sinon, si le net prévu est connu et que le net payé plus M ne le dépasse pas : un versement s'AJOUTE, moyen « @banque », date D,
--           lot = l'identifiant du rapprochement. Deux virements de 700 sur un net de 1 400 donnent 700 puis 1 400 ;
--        c. sinon rien ne s'écrit. Net prévu inconnu : écrire le net payé en ferait le plafond de la Banque (migration 217) et la sortie
--           suivante serait refusée à tort (R404-25) ; la sortie attend que le net prévu soit saisi.
--      Rapprochement rouvert, refusé, supprimé ou changé de fiche : le versement que la banque avait écrit pour lui se retire, son lien
--      part et ce qui est noté à la main reste. La date du paiement (`paye_le`) est toujours celle du versement le plus récent, quel
--      que soit l'ordre des validations (R404-24).
--   3. La question : `nets_sorties_a_trancher(service)` rend les sorties validées qui ne sont rattachées à rien, et
--      `nets_trancher_sorties(service, vu, meme)` écrit la réponse de la personne à « ce qui est noté fait-il partie de ce que la banque
--      a sorti ? ». Oui : la sortie est reliée, et si elle dépasse ce qui est noté la différence s'écrit (ce qui est rapproché du net
--      dans Banque EST ce qui a été payé pour ce net, règle de l'orchestration du 03.12.2026). Non : la sortie entière s'ajoute.
--      La base n'ajoute JAMAIS de versement d'elle-même quand quelque chose est noté à la main sans être relié, ni à la reprise ni au
--      quotidien.
--   4. `nets_payer` (migration 236) est redéfinie en entier, avec un seul refus de plus : tant qu'une sortie attend sur le service, on ne
--      paie pas encore à la main (R404-19, R404-22). Le retour remet le texte de la 236.
--      `nets_garde_rapprochement` (migration 236) est redéfinie aussi, avec une seule ligne de plus : elle laisse passer le retrait que le
--      suivi fait lui-même (`gestion.nets_suivi_banque`, posé pour la durée de l'écriture). Sans elle, rouvrir une sortie notée par la
--      banque était refusé dès qu'une autre sortie validée, d'un montant sans versement, pointait sur le même net (règle 3 de la garde).
--      `paye_liens` ne s'écrit que par les fonctions de cette migration (déclencheur `garde_liens`) : un lien effacé à la main ferait
--      compter une sortie deux fois.
--   5. Reprise : les sorties déjà validées avant cette migration passent par la même règle (2).
--   6. Fiduciaire, deux règles INSÉRÉES dans `fiduciaire_cible` EN PLACE, jamais réécrite depuis la migration 36 (R404-23) : une autre
--      migration qui a changé la même fonction garde sa règle.
--        * « prestataire_partiel » : un net payé en partie ne compte plus comme payé. Sans cela un versement partiel, noté à la main ou
--          par la Banque, faisait facturer une marge trop grande (net de 1 400 payé 700 : 700 de marge en trop) ;
--        * « sortie_banque_attend » : aucune facture tant qu'une sortie validée attend sa réponse sur ce net. Le net payé peut encore
--          changer (« autre paiement »), la marge facturée serait fausse.
-- Mêmes droits que les nets : lecture avec « partenaires.nets » et « dossiers.lire », réponse avec les droits d'écriture de nets_payer
-- (`security invoker`). Les fonctions du déclencheur sont internes, fermées aux connectés. Même journal (migration 37, toutes les colonnes).

begin;

-- R404-26 : la 217 d'abord (plafond et verrou de la fiche à la validation, banque_nets_sortis que l'écran lit), et la 236 (versements).
do $$
begin
  if to_regclass('public.banque_rapprochements') is null or to_regprocedure('public.banque_nets_sortis(uuid)') is null then
    raise exception 'migration 255 : jouer d''abord les migrations de la Banque, jusqu''à la 217';
  end if;
  if to_regprocedure('public.nets_versements(reservations_nets)') is null or to_regprocedure('public.nets_payer(jsonb, uuid, date, text, text)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations_nets' and column_name = 'paye_versements') then
    raise exception 'migration 255 : jouer d''abord la migration 236 (paiements aux partenaires)';
  end if;
end $$;

alter table reservations_nets add column if not exists paye_liens jsonb;
alter table reservations_nets drop constraint if exists reservations_nets_paye_liens_check;
alter table reservations_nets add constraint reservations_nets_paye_liens_check check (paye_liens is null or (jsonb_typeof(paye_liens) = 'array' and jsonb_array_length(paye_liens) <= 200));

-- ---- Les liens ne s'écrivent pas à la main -------------------------------------------------------------------------------------------
-- `paye_liens` dit quelles sorties sont déjà comptées. Écrit directement (les politiques de reservations_nets le permettent à qui paie
-- les partenaires), un lien effacé ferait réapparaître une sortie déjà notée, et « autre paiement » l'ajouterait une seconde fois.
-- Seules les fonctions de cette migration l'écrivent : elles ouvrent le passage `gestion.nets_liens` le temps de leur écriture (même
-- procédé que gestion.agent_verrou, migration 133). Une écriture sans session (restauration d'une sauvegarde, migration) passe.
create or replace function nets_garde_liens() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.paye_liens is not distinct from old.paye_liens then return new; end if;
  if auth.uid() is null or current_setting('gestion.nets_liens', true) = '1' then return new; end if;
  raise exception 'Les sorties de banque rattachées à un paiement ne se modifient pas à la main : répondez dans le dossier, ou rouvrez le mouvement dans Banque' using errcode = '22023';
end
$$;
revoke all on function nets_garde_liens() from public, anon, authenticated;

drop trigger if exists garde_liens on reservations_nets;
create trigger garde_liens before update of paye_liens on reservations_nets for each row execute function nets_garde_liens();

-- ---- La garde de la 236, avec le passage du suivi (texte de la 236, une ligne et son commentaire en plus) -------------------------------
create or replace function nets_garde_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_deja numeric;
  v_montant numeric;
begin
  -- Module Banque retiré (retour de la migration 205 joué sans celui de la 236) : rien à garder, les nets s'écrivent comme avant.
  if to_regclass('public.banque_rapprochements') is null then return new; end if;
  -- Migration 255 : le suivi de la Banque (nets_retirer_rapprochement) retire le versement qu'il avait lui-même noté : il sait ce qu'il fait.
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

-- ---- Les sorties en attente ---------------------------------------------------------------------------------------------------------
-- Ce qui est noté à la main sur un net et qu'aucune sortie reliée ne prouve encore.
--   * noté à la main : tout versement dont le moyen n'est pas « @banque ». Ce code est réservé aux versements que la Banque écrit (cette
--     migration) et aux sorties notées d'un geste depuis l'écran avant elle ; une agence peut nommer un de ses moyens « banque » (R462-06) ;
--   * prouvé : chaque lien « relie » retient ce qu'il prouve de ce qui est noté (`prouve`), jamais plus que la sortie ni que ce qui restait
--     à prouver. La part de la sortie qui dépassait est un versement « @banque », hors de ce compte : elle n'est donc pas retirée deux fois.
-- Interne : appelée par les fonctions du suivi (nets_trancher_sorties, avec les droits de la personne, refait le calcul sur sa ligne).
create or replace function nets_libre(n reservations_nets) returns numeric language sql volatile set search_path = public, pg_temp as $$
  select greatest(0,
    (select coalesce(sum((v ->> 'montant')::numeric), 0) from jsonb_array_elements(nets_versements(n)) v
      where v ->> 'moyen' is distinct from '@banque')
    - (select coalesce(sum(coalesce((l ->> 'prouve')::numeric, (l ->> 'montant')::numeric)), 0)
         from jsonb_array_elements(case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end) l where l ->> 'mode' = 'relie'))
$$;
revoke all on function nets_libre(reservations_nets) from public, anon, authenticated;

-- Les sorties validées dans Banque pour ce net qui attendent : ni rattachées par un lien, ni déjà expliquées. Sans regarder qui demande.
-- Interne. Même lecture que l'écran (sortie-banque-calc.mjs) :
--   * un versement « @banque » sans lien (sortie notée d'un geste avant cette migration, ou liens perdus par un retour) explique autant
--     des sorties, les plus anciennes d'abord : elles n'attendent pas et ne sont pas notées une seconde fois ;
--   * un service soldé dont le paiement est simplement vu en banque (600 notés, 600 sortis) ne demande rien : aucune réponse ne
--     changerait ce qui est payé ni ce qui reste. La question ne se pose que s'il reste à payer une fois la sortie comptée, ou s'il
--     manque une part de la sortie à ce qui est noté ;
--   * sans net prévu, quand quelque chose est noté à la main : rien n'attend non plus, aucune réponse ne peut rien écrire.
-- `volatile` exprès : appelée par le déclencheur du suivi, elle doit voir le rapprochement que l'instruction en cours vient de valider
-- (une fonction `stable` lirait l'état d'avant cette instruction).
create or replace function nets_sorties_libres(p_net uuid) returns table (rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_liens jsonb;
begin
  if p_net is null or to_regclass('public.banque_rapprochements') is null then return; end if;
  select * into n from reservations_nets where id = p_net;
  if not found then return; end if;
  v_liens := case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end;
  -- Les sorties sans lien, et les versements « @banque » sans lien. Un versement du même montant qu'une sortie l'explique (la plus
  -- ancienne de ce montant) ; ce qui reste de ces versements explique autant des sorties restantes, les plus anciennes d'abord.
  return query
    with sorties as (
      select x.id, x.mouvement_id, x.montant, m.date as jour, row_number() over (partition by x.montant order by m.date, x.id) as rang
        from banque_rapprochements x
        join banque_mouvements m on m.id = x.mouvement_id
       where x.cible = 'net' and x.statut = 'valide' and x.cible_id = n.id
         and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = x.id::text)
    ), deja as (
      select (v ->> 'montant')::numeric as montant, row_number() over (partition by (v ->> 'montant')::numeric order by o) as rang
        from jsonb_array_elements(nets_versements(n)) with ordinality t(v, o)
       where v ->> 'moyen' = '@banque' and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = v ->> 'lot')
    ), restent as (
      select s.* from sorties s where not exists (select 1 from deja d where d.montant = s.montant and d.rang = s.rang)
    ), pot as (
      select coalesce(sum(d.montant), 0) as montant from deja d where not exists (select 1 from sorties s where s.montant = d.montant and s.rang = d.rang)
    ), ranges as (
      select r.*, sum(r.montant) over (order by r.jour, r.montant, r.id) as cumul from restent r
    ), attendent as (
      select g.* from ranges g, pot p where g.cumul > p.montant
    ), total as (
      select coalesce(sum(a.montant), 0) as montant, nets_libre(n) as libre from attendent a
    )
    select a.id, a.mouvement_id, a.montant, a.jour
      from attendent a, total t
     -- Service soldé dont le paiement est simplement vu en banque, ou sans net prévu avec quelque chose de noté : rien n'attend.
     where not (t.libre > 0 and (n.net_prevu is null or (
             n.net_prevu - ((coalesce(n.net_paye, 0) - t.libre) + greatest(t.libre, t.montant)) <= 0
             and least(t.montant, n.net_prevu - (coalesce(n.net_paye, 0) - t.libre)) - t.libre <= 0)))
     order by a.jour, a.montant, a.id;
end
$$;
revoke all on function nets_sorties_libres(uuid) from public, anon, authenticated;

-- Les sorties en attente pour le net de ce service, rendues à qui lit déjà ce net (mêmes conditions que banque_nets_sortis, migration
-- 217), même sans droit Banque : identifiant, montant et date, rien d'autre du relevé. Vide quand le module Banque est retiré.
create or replace function nets_sorties_a_trancher(p_reservation uuid) returns table (rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_net uuid;
begin
  select rn.id into v_net
    from reservations_nets rn
    join reservations s on s.id = rn.reservation_id
    join dossiers d on d.id = s.dossier_id
   where rn.reservation_id = p_reservation
     and coalesce(a_permission(rn.entite_id, 'partenaires.nets') and a_permission(rn.entite_id, 'dossiers.lire'), false)
     and (coalesce(voit_tout(rn.entite_id), false) or d.responsable_id = auth.uid() or d.cree_par = auth.uid());
  if v_net is null then return; end if;
  return query select * from nets_sorties_libres(v_net);
end
$$;
revoke all on function nets_sorties_a_trancher(uuid) from public, anon;
grant execute on function nets_sorties_a_trancher(uuid) to authenticated;

-- Toutes les sorties en attente des nets d'une entreprise, pour les écrans du dû et du dossier : une ligne par sortie, avec la ligne de
-- nets qu'elle concerne. L'écran pose la question sortie par sortie (R462-09) : avec le seul total, 250 en espèces et 350 par virement
-- notés face à ces 350 et à 400 nouveaux n'avaient pas de bonne réponse. Mêmes conditions de lecture que nets_sorties_a_trancher.
create or replace function nets_sorties_en_attente(p_entite uuid) returns table (net_id uuid, rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_entite is null or to_regclass('public.banque_rapprochements') is null
     or not coalesce(a_permission(p_entite, 'partenaires.nets') and a_permission(p_entite, 'dossiers.lire'), false) then
    return;
  end if;
  return query
    select rn.id, l.rapprochement, l.mouvement, l.montant, l.date_sortie
      from reservations_nets rn
      join reservations s on s.id = rn.reservation_id
      join dossiers d on d.id = s.dossier_id
      cross join lateral nets_sorties_libres(rn.id) l
     where rn.entite_id = p_entite
       and exists (select 1 from banque_rapprochements x where x.cible = 'net' and x.statut = 'valide' and x.cible_id = rn.id)
       and (coalesce(voit_tout(rn.entite_id), false) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
     order by rn.id, l.date_sortie, l.montant, l.rapprochement;
end
$$;
revoke all on function nets_sorties_en_attente(uuid) from public, anon;
grant execute on function nets_sorties_en_attente(uuid) to authenticated;

-- Une sortie validée attend-elle sur cette ligne de nets ? Interne (fermée aux connectés) : sert à fiduciaire_cible, qui tourne pour des
-- personnes sans droit sur les nets.
create or replace function nets_sortie_attend(p_net uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from nets_sorties_libres(p_net))
$$;
revoke all on function nets_sortie_attend(uuid) from public, anon, authenticated;

-- ---- nets_payer de la 236, avec le refus tant qu'une sortie attend (texte de la 236, quatre lignes en plus) ------------------------------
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

-- ---- Le suivi -----------------------------------------------------------------------------------------------------------------------
-- Une sortie rapprochée d'un net et validée dans Banque prouve que le prestataire est payé. Avant, rien ne le notait : net payé vide, le
-- module Fiduciaire répondait « Le prestataire n'est pas encore payé » et il fallait le saisir une seconde fois.
-- La règle est dans l'en-tête de cette migration (point 2) : rien de noté à la main sans preuve, la sortie s'ajoute ; sinon elle attend
-- la réponse de la personne. Aucune liaison d'office, même à montant égal.
-- Les fonctions du déclencheur sont internes (fermées aux connectés) et s'exécutent dans la transaction de la Banque, après le verrou que
-- banque_valider_ligne pose sur la ligne de nets (migration 217).
-- Paramètres simples, pas la ligne de banque_rapprochements : ces fonctions ne dépendent pas du type de la table de la Banque, dont le
-- retour (retour-205) reste jouable sans celui de la 255.

create or replace function nets_noter_rapprochement(p_rapprochement uuid, p_net uuid, p_mouvement uuid, p_montant numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_date date;
  v_vers jsonb;
  v_liens jsonb;
  v_libre numeric;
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
  -- Ce qui est noté à la main et qu'aucune sortie reliée ne prouve encore.
  v_libre := nets_libre(n);
  v_lien := jsonb_build_object('rapprochement', p_rapprochement, 'mouvement', p_mouvement, 'montant', p_montant, 'date', v_date);
  -- (a) quelque chose est noté à la main que rien ne prouve : la personne dira si c'est le même argent. Même à montant égal : 250 en
  --     espèces puis 250 par virement sont deux paiements (R462-01).
  -- (c) net prévu inconnu, sortie qui dépasserait le net prévu, 50 versements ou 200 liens déjà : rien non plus, la sortie attend.
  if v_libre > 0 or n.net_prevu is null or coalesce(n.net_paye, 0) + p_montant > n.net_prevu
     or jsonb_array_length(v_vers) >= 50 or jsonb_array_length(v_liens) >= 200 then
    return;
  end if;
  -- Une sortie déjà expliquée par un versement « @banque » sans lien ne se note pas une seconde fois.
  if not exists (select 1 from nets_sorties_libres(n.id) t where t.rapprochement = p_rapprochement) then return; end if;
  perform set_config('gestion.nets_liens', '1', true);
  -- (b) rien n'est noté à la main, ou tout ce qui l'est est déjà prouvé : la banque note le versement.
  update reservations_nets set
    net_paye = coalesce(net_paye, 0) + p_montant,
    paye_le = greatest(paye_le, v_date),
    paye_moyen = case when paye_le is null or v_date >= paye_le then '@banque' else paye_moyen end,
    paye_note = case when paye_le is null or v_date >= paye_le then null else paye_note end,
    paye_lot = case when paye_le is null or v_date >= paye_le then p_rapprochement else paye_lot end,
    paye_versements = v_vers || jsonb_build_object('date', v_date, 'montant', p_montant, 'moyen', '@banque', 'note', null, 'lot', p_rapprochement),
    paye_liens = v_liens || (v_lien || jsonb_build_object('mode', 'ajoute'))
  where id = n.id;
  perform set_config('gestion.nets_liens', '', true);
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
  -- Aucun versement « banque » ne porte ce rapprochement (sortie reliée sans différence, ou versement disparu depuis) : ce qui est noté
  -- à la main reste, seul le lien part. Sinon ce versement part avec le lien : la sortie entière (« ajoute »), ou la différence qu'une
  -- réponse « c'est le même argent » avait écrite.
  perform set_config('gestion.nets_liens', '1', true);
  if jsonb_typeof(n.paye_versements) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(n.paye_versements) v where v ->> 'lot' = p_rapprochement::text and v ->> 'moyen' = '@banque') then
    update reservations_nets set paye_liens = v_liens where id = n.id;
    perform set_config('gestion.nets_liens', '', true);
    return;
  end if;
  select coalesce(jsonb_agg(t.v order by t.o), '[]'::jsonb) into v_restants
    from jsonb_array_elements(n.paye_versements) with ordinality t(v, o)
   where not (t.v ->> 'lot' = p_rapprochement::text and t.v ->> 'moyen' = '@banque');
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
  perform set_config('gestion.nets_liens', '', true);
end
$$;
revoke all on function nets_retirer_rapprochement(uuid, uuid) from public, anon, authenticated;

-- La réponse de la personne quand des sorties validées attendent sur un service (nets_sorties_a_trancher). Règle arrêtée par
-- l'orchestration le 03.12.2026 (R462-01) : ce qui est rapproché du net dans Banque EST ce qui a été payé pour ce net.
--   p_meme = true  : « ce qui est noté fait partie de la sortie ». Les sorties sont reliées. Si elles dépassent ce qui est noté à la
--                    main et que rien ne prouve encore, la différence (plafonnée au net prévu) s'écrit en versement « banque », à la
--                    date de la sortie la plus récente : 400 notés, 420 sortis, net payé 420. Sortie plus petite : rien ne s'ajoute.
--                    Des frais bancaires à la charge de l'agence se rapprochent à part dans Banque (une part sur le net, une part en
--                    dépense) : la sortie vue pour le net redevient alors le montant noté. Il faut quelque chose de noté à la main
--                    que rien ne prouve.
--   p_meme = false : « la sortie vient en plus » (ou rien n'était noté). Chaque sortie devient un versement, moyen « @banque », à la date
--                    de son mouvement. Refusé sans net prévu, ou si le total dépasse le net prévu : le net prévu se corrige d'abord.
-- Avec les droits de la personne (`security invoker`, comme nets_payer) et sur ce qu'elle a vu : `p_vu` est le net payé affiché.
-- Rejouée, elle est sans effet (plus aucune sortie n'attend). Rouvrir le mouvement dans Banque défait la réponse, différence comprise.
-- Un service annulé ou passé « payé sur place » reçoit la réponse comme les autres, à la différence de nets_payer : l'argent est sorti du
-- compte, le suivi le note déjà de lui-même sur un tel service, et l'écran le montre pour qu'il soit rendu.
-- `p_rapprochement` : la sortie à laquelle la personne répond (R462-09). Absent : toutes celles qui attendent sur le service.
drop function if exists nets_trancher_sorties(uuid, numeric, boolean);
create or replace function nets_trancher_sorties(p_reservation uuid, p_vu numeric, p_meme boolean, p_rapprochement uuid default null)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  s record;
  v_vers jsonb;
  v_liens jsonb;
  v_libre numeric;
  v_prouve numeric;
  v_ajout numeric;
  v_paye numeric;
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
  v_paye := coalesce(n.net_paye, 0);
  v_vers := nets_versements(n);
  v_liens := case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end;
  -- Ce qui est noté à la main et qu'aucune sortie reliée ne prouve encore : même calcul que nets_libre, fermée aux connectés.
  v_libre := greatest(0, (select coalesce(sum((v ->> 'montant')::numeric), 0) from jsonb_array_elements(v_vers) v where v ->> 'moyen' is distinct from '@banque')
                       - (select coalesce(sum(coalesce((l ->> 'prouve')::numeric, (l ->> 'montant')::numeric)), 0) from jsonb_array_elements(v_liens) l where l ->> 'mode' = 'relie'));
  if p_meme and v_libre <= 0 then
    raise exception 'Aucun paiement n''est noté à la main sur ce service' using errcode = '22023';
  end if;
  -- Sortie par sortie, la plus ancienne d'abord. Chaque lien « relie » retient ce qu'il prouve de ce qui est noté (`prouve`), et la part
  -- de SA sortie qui dépasse s'écrit avec SON lot : rouvrir une sortie ne retire que ce qu'elle avait elle-même écrit.
  for s in select * from nets_sorties_a_trancher(n.reservation_id) t where p_rapprochement is null or t.rapprochement = p_rapprochement loop
    v_nb := v_nb + 1;
    if p_meme then
      v_prouve := least(s.montant, v_libre);
      v_ajout := case when n.net_prevu is null then 0 else greatest(0, least(s.montant, n.net_prevu - (v_paye - v_libre)) - v_libre) end;
      v_libre := v_libre - v_prouve;
      v_liens := v_liens || jsonb_build_object('rapprochement', s.rapprochement, 'mouvement', s.mouvement, 'montant', s.montant, 'date', s.date_sortie, 'mode', 'relie', 'prouve', v_prouve);
    else
      v_ajout := s.montant;
      v_liens := v_liens || jsonb_build_object('rapprochement', s.rapprochement, 'mouvement', s.mouvement, 'montant', s.montant, 'date', s.date_sortie, 'mode', 'ajoute');
    end if;
    if v_ajout > 0 then
      v_vers := v_vers || jsonb_build_object('date', s.date_sortie, 'montant', v_ajout, 'moyen', '@banque', 'note', null, 'lot', s.rapprochement);
      v_total := v_total + v_ajout;
      v_paye := v_paye + v_ajout;
      if v_date is null or s.date_sortie >= v_date then v_date := s.date_sortie; v_dernier := s.rapprochement; end if;
    end if;
  end loop;
  if v_nb = 0 then return next n; return; end if;
  if jsonb_array_length(v_liens) > 200 then raise exception 'Trop de sorties rattachées à ce service' using errcode = '22023'; end if;
  perform set_config('gestion.nets_liens', '1', true);
  if v_total <= 0 then
    update reservations_nets set paye_liens = v_liens where id = n.id returning * into n;
  else
    if n.net_prevu is null then raise exception 'Net à saisir avant de payer ce service' using errcode = '22023'; end if;
    if coalesce(n.net_paye, 0) + v_total > n.net_prevu then raise exception 'Le montant dépasse ce qui reste à payer' using errcode = '22023'; end if;
    if jsonb_array_length(v_vers) > 50 then raise exception '50 versements au plus pour un service' using errcode = '22023'; end if;
    update reservations_nets set
      net_paye = coalesce(net_paye, 0) + v_total,
      paye_moyen = case when paye_le is null or v_date >= paye_le then '@banque' else paye_moyen end,
      paye_note = case when paye_le is null or v_date >= paye_le then null else paye_note end,
      paye_lot = case when paye_le is null or v_date >= paye_le then v_dernier else paye_lot end,
      paye_le = greatest(paye_le, v_date),
      paye_versements = v_vers, paye_liens = v_liens
    where id = n.id returning * into n;
  end if;
  perform set_config('gestion.nets_liens', '', true);
  return next n;
end
$$;
revoke all on function nets_trancher_sorties(uuid, numeric, boolean, uuid) from public, anon;
grant execute on function nets_trancher_sorties(uuid, numeric, boolean, uuid) to authenticated;

create or replace function nets_suivre_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Migration 236 retirée sans le retour de celle-ci (ordre des retours non tenu) : le suivi se tait, la Banque valide comme avant.
  if to_regprocedure('public.nets_versements(reservations_nets)') is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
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
-- Un net où quelque chose est noté à la main ne reçoit RIEN : la sortie attend la réponse de la personne à l'écran (R404-21). Une sortie
-- déjà notée d'un geste depuis l'écran (versement « @banque » sans lien) n'est pas notée une seconde fois.
do $$
declare
  r record;
begin
  for r in select id, cible_id, mouvement_id, montant from banque_rapprochements where cible = 'net' and statut = 'valide' order by (select m.date from banque_mouvements m where m.id = mouvement_id) nulls last, decide_le nulls last, id loop
    perform nets_noter_rapprochement(r.id, r.cible_id, r.mouvement_id, r.montant);
  end loop;
end $$;

-- ---- Fiduciaire : payé en partie n'est pas « payé », et rien ne se facture tant qu'une sortie attend ------------------------------------
-- R404-23 : les deux règles sont insérées dans la fonction EN PLACE, à la suite de la ligne « prestataire_non_paye », au lieu de réécrire
-- la fonction depuis la migration 36. Une migration jouée avant celle-ci qui a changé la même fonction (la 222, commission partielle)
-- garde donc sa règle. Une migration jouée APRÈS qui la réécrit en entier doit reprendre ces deux règles : verif-nets-suivi-banque-255 et
-- tests/gestion-paiements-partenaire.test.js le contrôlent. Même signature, mêmes attributs, mêmes droits. Rejouable.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_avant constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;$l$;
  v_apres constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye');
    elsif n.net_prevu is not null and n.net_paye < n.net_prevu then manque := array_append(manque, 'prestataire_partiel'); -- migration 255
    end if;
    if nets_sortie_attend(n.id) then manque := array_append(manque, 'sortie_banque_attend'); end if; -- migration 255$l$;
begin
  if position(v_apres in v_def) > 0 then return; end if;
  if position('prestataire_partiel' in v_def) > 0 or position('sortie_banque_attend' in v_def) > 0 or position(v_avant in v_def) = 0 then
    raise exception 'migration 255 : fiduciaire_cible ne contient plus la ligne « prestataire_non_paye » attendue, les règles « payé en partie » et « sortie en attente » sont à insérer à la main';
  end if;
  execute replace(v_def, v_avant, v_apres);
end $$;

commit;
