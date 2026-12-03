-- Gestion : migration 255 (02.12.2026), la Banque note le paiement du partenaire.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise, et APRÈS les migrations 217 (Banque), 236 (paiements
-- aux partenaires) et 222 (fiduciaire) : contrôlé en tête, sans l'une d'elles la migration s'arrête sans rien laisser. Idempotente.
-- Retour en arrière : retour-255-nets-suivi-banque.sql, à jouer AVANT retour-236 (règle des retours, exploitation.md).
-- Seule écriture de données : la reprise du point 5 (sorties déjà validées dans Banque). Elle n'ajoute un versement qu'à un net où RIEN
-- n'est noté à la main : un net déjà noté ne change jamais de montant (quatrième relecture de la PR 404, R404-21), sauf si la
-- sortie qui l'avait noté a été rouverte entre un retour de la 255 et son rejeu : son versement part.
--
-- Avant : une sortie rapprochée d'un net (« net partenaire ») et validée dans Banque ne notait rien. Net payé vide, le module Fiduciaire
-- répondait « Le prestataire n'est pas encore payé » et il fallait saisir le paiement une seconde fois (demande de Jérémy du 02.12.2026).
-- Maintenant :
--   1. `reservations_nets.paye_liens` : les sorties de banque rattachées à ce net, [{ rapprochement, mouvement, montant, date, mode, sur }].
--      mode « ajoute » : la sortie est un versement de plus (moyen « @banque », lot = l'identifiant du rapprochement) ; « relie » : elle prouve
--      ce qui était noté à la main (`sur`). Les versements « @banque » se recalculent toujours depuis ces liens (nets_calcul, nets_recalculer). Les liens vivent ici, PAS dans `paye_versements` : le contenu des relevés envoyés aux partenaires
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
--      Elle refuse aussi le moyen réservé « @banque » : une sortie se note par `nets_trancher_sorties`, qui la rattache.
--      `paye_liens` ne s'écrit que par les fonctions de cette migration (déclencheur `garde_liens`) : un lien effacé à la main ferait
--      compter une sortie deux fois.
--   5. Reprise : les versements « @banque » écrits par l'écran avant cette migration sont rattachés à leur sortie quand l'appariement est sûr,
--      puis les sorties déjà validées passent par la même règle (2). Détail au point « Reprise » plus bas.
--   6. Fiduciaire, une règle INSÉRÉE dans `fiduciaire_cible` EN PLACE, celle de la 222 (R404-23) : « sortie_banque_attend », aucune facture tant
--      qu'une sortie validée attend sa réponse sur ce net. Le net payé peut encore changer (« autre paiement »), la marge facturée serait fausse.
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
  -- La 222 réécrit fiduciaire_cible en entier et refuse de passer après la 255 : sans ce contrôle, un ordre inversé la bloquerait.
  if position('''prestataire_partiel''' in pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure)) = 0 then
    raise exception 'migration 255 : jouer d''abord la migration 222 (fiduciaire, net payé en partie)';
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
  -- Une insertion aussi (relecture R465-B05) : un faux lien ferait noter d'office une sortie sans poser la question.
  if tg_op = 'INSERT' and new.paye_liens is null then return new; end if;
  if tg_op = 'UPDATE' and new.paye_liens is not distinct from old.paye_liens then return new; end if;
  if auth.uid() is null or current_setting('gestion.nets_liens', true) = '1' then return new; end if;
  raise exception 'Les sorties de banque rattachées à un paiement ne se modifient pas à la main : répondez dans le dossier, ou rouvrez le mouvement dans Banque' using errcode = '22023';
end
$$;
revoke all on function nets_garde_liens() from public, anon, authenticated;

drop trigger if exists garde_liens on reservations_nets;
create trigger garde_liens before insert or update of paye_liens on reservations_nets for each row execute function nets_garde_liens();

-- ---- Le calcul unique -----------------------------------------------------------------------------------------------------------------
-- Un lien garde la RÉPONSE, jamais un montant dérivé : { rapprochement, mouvement, montant, date, mode, sur }.
--   mode « ajoute » : la sortie est un paiement de plus, elle s'écrit en entier ;
--   mode « relie »  : elle est le même argent que ce qui était noté à la main. `sur` : les lots de ces versements-là, ceux qu'elle peut
--                     prouver. Un paiement noté plus tard n'en fait pas partie. Ce qui dépasse s'écrit, plafonné au net prévu.
-- Les versements « @banque » (lot = le rapprochement) se RECALCULENT toujours depuis les liens, jamais par petites touches (relecture
-- R465-01, 03, 04 et 06, quatre défauts de la même forme). D'où la propriété, jouée sur des suites d'actions au hasard par
-- verif-nets-suite-banque : les versements d'une sortie ne dépassent jamais son montant, et la rouvrir retire exactement ce qu'elle avait noté.
-- Le plafond ne retire jamais ce qui est déjà écrit : baisser le net prévu ne cache pas un paiement, le relever laisse paraître la part tue.
-- Même calcul à l'écran : calculerNets (sortie-banque-calc.mjs).
-- Rend { versements, total, libre } ; `libre` : ce qui est noté à la main et qu'aucune sortie reliée ne prouve.
create or replace function nets_calcul(p_vers jsonb, p_liens jsonb, p_prevu numeric) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v jsonb;
  l jsonb;
  k text;
  v_main jsonb := '{}'::jsonb;     -- lot → ce qu'il reste à prouver de ce versement noté à la main
  v_deja jsonb := '{}'::jsonb;     -- rapprochement → ce qui est déjà écrit pour lui
  v_veut jsonb := '{}'::jsonb;     -- rapprochement → ce que la sortie doit écrire
  v_ecrit jsonb := '{}'::jsonb;    -- rapprochement → ce qui s'écrit, plafond compris
  v_sortie jsonb := '[]'::jsonb;
  v_base numeric := 0;
  v_place numeric;
  v_reste numeric;
  v_pris numeric;
  v_total numeric := 0;
  v_libre numeric;
begin
  for v in select x from jsonb_array_elements(coalesce(p_vers, '[]'::jsonb)) x loop
    k := coalesce(v ->> 'lot', '');
    if v ->> 'moyen' = '@banque' and exists (select 1 from jsonb_array_elements(p_liens) x where x ->> 'rapprochement' = k) then
      v_deja := v_deja || jsonb_build_object(k, coalesce((v_deja ->> k)::numeric, 0) + (v ->> 'montant')::numeric);
    else
      v_main := v_main || jsonb_build_object(k, coalesce((v_main ->> k)::numeric, 0) + (v ->> 'montant')::numeric);
      v_base := v_base + (v ->> 'montant')::numeric;
    end if;
  end loop;
  for l in select x from jsonb_array_elements(p_liens) with ordinality t(x, o) order by t.o loop
    v_reste := (l ->> 'montant')::numeric;
    if l ->> 'mode' = 'relie' then
      for k in select x from jsonb_array_elements_text(coalesce(l -> 'sur', '[]'::jsonb)) with ordinality t(x, o) order by t.o loop
        v_pris := least(v_reste, coalesce((v_main ->> k)::numeric, 0));
        if v_pris > 0 then
          v_main := v_main || jsonb_build_object(k, (v_main ->> k)::numeric - v_pris);
          v_reste := v_reste - v_pris;
        end if;
      end loop;
    else
      v_base := v_base + v_reste;
    end if;
    v_veut := v_veut || jsonb_build_object(l ->> 'rapprochement', v_reste);
    v_ecrit := v_ecrit || jsonb_build_object(l ->> 'rapprochement', case when l ->> 'mode' = 'relie' then least(v_reste, coalesce((v_deja ->> (l ->> 'rapprochement'))::numeric, 0)) else v_reste end);
  end loop;
  -- La place qui reste sous le net prévu, pour les sorties reliées que le plafond avait coupées.
  v_place := case when p_prevu is null then 0 else p_prevu - v_base - (
    select coalesce(sum((v_ecrit ->> (x ->> 'rapprochement'))::numeric), 0) from jsonb_array_elements(p_liens) x where x ->> 'mode' = 'relie') end;
  for l in select x from jsonb_array_elements(p_liens) with ordinality t(x, o) where x ->> 'mode' = 'relie' order by t.o loop
    k := l ->> 'rapprochement';
    v_pris := greatest(0, least(v_place, (v_veut ->> k)::numeric - (v_ecrit ->> k)::numeric));
    v_ecrit := v_ecrit || jsonb_build_object(k, (v_ecrit ->> k)::numeric + v_pris);
    v_place := v_place - v_pris;
  end loop;
  -- Les versements notés à la main gardent leur place et leur contenu, ceux de la Banque sont récrits à la leur, les nouveaux suivent.
  for v in select x from jsonb_array_elements(coalesce(p_vers, '[]'::jsonb)) with ordinality t(x, o) order by t.o loop
    k := coalesce(v ->> 'lot', '');
    if v ->> 'moyen' = '@banque' and v_ecrit ? k then
      if (v_ecrit ->> k)::numeric > 0 then
        v_sortie := v_sortie || (v || jsonb_build_object('montant', (v_ecrit ->> k)::numeric));
        v_total := v_total + (v_ecrit ->> k)::numeric;
        v_ecrit := v_ecrit || jsonb_build_object(k, 0);
      end if;
    else
      v_sortie := v_sortie || v;
      v_total := v_total + (v ->> 'montant')::numeric;
    end if;
  end loop;
  for l in select x from jsonb_array_elements(p_liens) with ordinality t(x, o) order by t.o loop
    k := l ->> 'rapprochement';
    if (v_ecrit ->> k)::numeric > 0 then
      v_sortie := v_sortie || jsonb_build_object('date', l -> 'date', 'montant', (v_ecrit ->> k)::numeric, 'moyen', '@banque', 'note', null, 'lot', k);
      v_total := v_total + (v_ecrit ->> k)::numeric;
      v_ecrit := v_ecrit || jsonb_build_object(k, 0);
    end if;
  end loop;
  select coalesce(sum(x.value::numeric), 0) into v_libre from jsonb_each_text(v_main) x;
  return jsonb_build_object('versements', v_sortie, 'total', v_total, 'libre', v_libre);
end
$$;
revoke all on function nets_calcul(jsonb, jsonb, numeric) from public, anon, authenticated;

create or replace function nets_liens(n reservations_nets) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end
$$;
revoke all on function nets_liens(reservations_nets) from public, anon, authenticated;

-- Ce qui est noté à la main et qu'aucune sortie reliée ne prouve encore. Un versement « @banque » sans lien compte comme noté à la main :
-- la reprise a relié ceux qu'elle reconnaît à coup sûr, pour les autres la personne répond.
create or replace function nets_libre(n reservations_nets) returns numeric language sql volatile set search_path = public, pg_temp as $$
  select (nets_calcul(nets_versements(n), nets_liens(n), n.net_prevu) ->> 'libre')::numeric
$$;
revoke all on function nets_libre(reservations_nets) from public, anon, authenticated;

-- Dernier déclencheur « avant écriture » de la ligne (d'où son nom), après les gardes de la 236, qui jugent le geste de la personne.
-- Ne fait rien tant qu'aucune sortie n'est rattachée : les nets sans Banque s'écrivent comme avant.
create or replace function nets_recalculer() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_avant jsonb := nets_liens(old);
  v_liens jsonb := nets_liens(new);
  v_vers jsonb;
  v_dernier jsonb;
begin
  if v_avant = '[]'::jsonb and v_liens = '[]'::jsonb then return new; end if;
  if new.net_prevu is not distinct from old.net_prevu and new.net_paye is not distinct from old.net_paye
     and new.paye_versements is not distinct from old.paye_versements and v_liens = v_avant then
    return new;
  end if;
  -- Un net payé réécrit sans ses versements : on ne saurait plus ce que chaque sortie prouve.
  if v_avant <> '[]'::jsonb and coalesce(new.net_paye, 0) <> (
       select coalesce(sum((x ->> 'montant')::numeric), 0) from jsonb_array_elements(case when jsonb_typeof(new.paye_versements) = 'array' then new.paye_versements else '[]'::jsonb end) x) then
    raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
  end if;
  -- Les versements des liens retirés partent.
  select coalesce(jsonb_agg(t.x order by t.o), '[]'::jsonb) into v_vers from jsonb_array_elements(nets_versements(new)) with ordinality t(x, o)
   where not (t.x ->> 'moyen' = '@banque' and exists (select 1 from jsonb_array_elements(v_avant) l where l ->> 'rapprochement' = t.x ->> 'lot')
              and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = t.x ->> 'lot'));
  v_vers := nets_calcul(v_vers, v_liens, new.net_prevu) -> 'versements';
  new.paye_liens := nullif(v_liens, '[]'::jsonb);
  if v_vers = '[]'::jsonb then
    new.net_paye := null; new.paye_le := null; new.paye_moyen := null; new.paye_note := null; new.paye_lot := null; new.paye_versements := null;
    return new;
  end if;
  if jsonb_array_length(v_vers) > 50 then raise exception '50 versements au plus pour un service' using errcode = '22023'; end if;
  -- Le versement le plus récent donne la date, le moyen et la référence affichés (à date égale, le dernier noté ; R404-24).
  select t.x into v_dernier from jsonb_array_elements(v_vers) with ordinality t(x, o) order by (t.x ->> 'date')::date desc nulls last, t.o desc limit 1;
  select sum((x ->> 'montant')::numeric) into new.net_paye from jsonb_array_elements(v_vers) x;
  new.paye_versements := v_vers;
  new.paye_le := (v_dernier ->> 'date')::date; new.paye_moyen := v_dernier ->> 'moyen'; new.paye_note := v_dernier ->> 'note'; new.paye_lot := (v_dernier ->> 'lot')::uuid;
  return new;
end
$$;
revoke all on function nets_recalculer() from public, anon, authenticated;

drop trigger if exists zz_recalculer_liens on reservations_nets;
create trigger zz_recalculer_liens before update on reservations_nets for each row execute function nets_recalculer();

-- ---- Les sorties en attente ---------------------------------------------------------------------------------------------------------
-- Les sorties validées dans Banque pour ce net qui ne sont rattachées à rien et demandent une réponse. Interne, sans regarder qui demande.
--   * un service soldé dont le paiement est simplement vu en banque (600 notés, 600 sortis) ne demande rien : aucune réponse ne changerait
--     ce qui est payé ni ce qui reste. La question ne se pose que s'il reste à payer une fois la sortie comptée, ou s'il manque une part
--     de la sortie à ce qui est noté (même règle que l'écran, ligneAPayer) ;
--   * sans net prévu, quand quelque chose est noté à la main : rien n'attend, aucune réponse ne peut rien écrire.
create or replace function nets_sorties_libres(p_net uuid) returns table (rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_liens jsonb;
  v_libre numeric;
  v_sorti numeric;
  v_autres numeric;
begin
  if p_net is null or to_regclass('public.banque_rapprochements') is null then return; end if;
  select * into n from reservations_nets where id = p_net;
  if not found then return; end if;
  v_liens := nets_liens(n);
  select coalesce(sum(x.montant), 0) into v_sorti from banque_rapprochements x
   where x.cible = 'net' and x.statut = 'valide' and x.cible_id = n.id and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = x.id::text);
  if v_sorti = 0 then return; end if;
  v_libre := nets_libre(n);
  v_autres := coalesce(n.net_paye, 0) - v_libre;
  if v_libre > 0 and (n.net_prevu is null
       or (n.net_prevu - (v_autres + greatest(v_libre, v_sorti)) <= 0 and least(v_sorti, n.net_prevu - v_autres) - v_libre <= 0)) then
    return;
  end if;
  return query
    select x.id, x.mouvement_id, x.montant, m.date from banque_rapprochements x join banque_mouvements m on m.id = x.mouvement_id
     where x.cible = 'net' and x.statut = 'valide' and x.cible_id = n.id and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = x.id::text)
     order by m.date, x.montant, x.id;
end
$$;
revoke all on function nets_sorties_libres(uuid) from public, anon, authenticated;

-- La personne connectée lit-elle ce net ? Les droits dans l'entreprise du service ET la portée de son rôle : toute l'entreprise, sinon les
-- dossiers dont elle est responsable ou qu'elle a créés. Une seule écriture de cette règle pour toute la migration (R465-C01). Interne.
create or replace function nets_lisible(n reservations_nets) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(a_permission(n.entite_id, 'partenaires.nets') and a_permission(n.entite_id, 'dossiers.lire'), false)
     and (coalesce(voit_tout(n.entite_id), false)
          or exists (select 1 from reservations s join dossiers d on d.id = s.dossier_id where s.id = n.reservation_id and (d.responsable_id = auth.uid() or d.cree_par = auth.uid())))
$$;
revoke all on function nets_lisible(reservations_nets) from public, anon, authenticated;

-- Les sorties en attente pour le net de ce service, rendues à qui lit déjà ce net (mêmes conditions que banque_nets_sortis, migration
-- 217), même sans droit Banque : identifiant, montant et date, rien d'autre du relevé. Vide quand le module Banque est retiré.
create or replace function nets_sorties_a_trancher(p_reservation uuid) returns table (rapprochement uuid, mouvement uuid, montant numeric, date_sortie date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_net uuid;
begin
  select rn.id into v_net from reservations_nets rn where rn.reservation_id = p_reservation and nets_lisible(rn);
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
      cross join lateral nets_sorties_libres(rn.id) l
     where rn.entite_id = p_entite
       and exists (select 1 from banque_rapprochements x where x.cible = 'net' and x.statut = 'valide' and x.cible_id = rn.id)
       and nets_lisible(rn)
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
  -- « @banque » est le code des versements que la Banque écrit : une sortie se note par nets_trancher_sorties, qui la rattache.
  if char_length(coalesce(v_moyen, '')) > 60 or v_moyen = '@banque' then raise exception 'Moyen de paiement inconnu' using errcode = '22023'; end if;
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
-- Valider une sortie et la rouvrir demandent de lire les nets du service, portée du rôle comprise (nets_lisible, R465-05 et C01).
-- Les fonctions du déclencheur sont internes (fermées aux connectés) et s'exécutent dans la transaction de la Banque, après le verrou que
-- banque_valider_ligne pose sur la ligne de nets (migration 217).
-- Paramètres simples, pas la ligne de banque_rapprochements : ces fonctions ne dépendent pas du type de la table de la Banque, dont le
-- retour (retour-205) reste jouable sans celui de la 255.

create or replace function nets_noter_rapprochement(p_rapprochement uuid, p_net uuid, p_mouvement uuid, p_montant numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_date date;
  v_liens jsonb;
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
  v_liens := nets_liens(n);
  -- Déjà rattaché (migration rejouée, statut réécrit) : rien à refaire.
  if exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = p_rapprochement::text) then return; end if;
  -- (a) quelque chose est noté à la main que rien ne prouve : la personne dira si c'est le même argent. Même à montant égal : 250 en
  --     espèces puis 250 par virement sont deux paiements (R462-01).
  -- (c) net prévu inconnu, sortie qui dépasserait le net prévu, 50 versements ou 200 liens déjà : rien non plus, la sortie attend.
  if nets_libre(n) > 0 or n.net_prevu is null or coalesce(n.net_paye, 0) + p_montant > n.net_prevu
     or jsonb_array_length(nets_versements(n)) >= 50 or jsonb_array_length(v_liens) >= 200 then
    return;
  end if;
  -- (b) rien n'est noté à la main, ou tout ce qui l'est est déjà prouvé : la sortie est un paiement. nets_recalculer écrit le versement.
  perform set_config('gestion.nets_liens', '1', true);
  update reservations_nets set paye_liens = v_liens || jsonb_build_object('rapprochement', p_rapprochement, 'mouvement', p_mouvement, 'montant', p_montant, 'date', v_date, 'mode', 'ajoute') where id = n.id;
  perform set_config('gestion.nets_liens', '', true);
end
$$;
revoke all on function nets_noter_rapprochement(uuid, uuid, uuid, numeric) from public, anon, authenticated;

-- Une sortie rouverte, refusée, supprimée ou portée ailleurs : son lien part, nets_recalculer retire ce qu'elle avait noté et remet
-- d'aplomb ce que les autres sorties écrivent. Ce qui est noté à la main ne bouge pas.
create or replace function nets_retirer_rapprochement(p_rapprochement uuid, p_net uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  v_liens jsonb;
begin
  if p_net is null or p_rapprochement is null then return; end if;
  select * into n from reservations_nets where id = p_net for update;
  if not found then return; end if;
  -- R465-05 (orchestration, 03.12.2026) : rouvrir une sortie change le net payé du service. La personne doit pouvoir lire les nets de
  -- l'entreprise de ce service et, si son rôle se limite à ses dossiers, que ce service en soit (R465-C01) : mêmes conditions que les
  -- fonctions de lecture plus haut. Sans session (tâche, migration), rien n'est demandé.
  if auth.uid() is not null and not nets_lisible(n) then
    raise exception 'Cette sortie concerne un service dont vous ne voyez pas les prix nets : une personne qui les voit peut la rouvrir' using errcode = '42501';
  end if;
  if not exists (select 1 from jsonb_array_elements(nets_liens(n)) l where l ->> 'rapprochement' = p_rapprochement::text) then return; end if;
  select coalesce(jsonb_agg(t.l order by t.o), '[]'::jsonb) into v_liens from jsonb_array_elements(n.paye_liens) with ordinality t(l, o) where t.l ->> 'rapprochement' <> p_rapprochement::text;
  perform set_config('gestion.nets_liens', '1', true);
  update reservations_nets set paye_liens = v_liens where id = n.id;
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
-- Ce qui reste à prouver sur ce service, pour nets_trancher_sorties (qui tourne avec les droits de la personne). Mêmes conditions de
-- lecture que nets_sorties_a_trancher ; 0 sinon.
create or replace function nets_libre_service(p_reservation uuid) returns numeric language sql volatile security definer set search_path = public, pg_temp as $$
  select coalesce((select nets_libre(rn) from reservations_nets rn where rn.reservation_id = p_reservation and nets_lisible(rn)), 0)
$$;
revoke all on function nets_libre_service(uuid) from public, anon;
grant execute on function nets_libre_service(uuid) to authenticated;
drop function if exists nets_trancher_sorties(uuid, numeric, boolean);
create or replace function nets_trancher_sorties(p_reservation uuid, p_vu numeric, p_meme boolean, p_rapprochement uuid default null)
returns setof reservations_nets language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  s record;
  v_vers jsonb;
  v_liens jsonb;
  v_sur jsonb;
  v_total numeric := 0;
  v_nb int := 0;
begin
  if p_reservation is null or p_vu is null or p_meme is null then raise exception 'Réponse incomplète' using errcode = '22023'; end if;
  select * into n from reservations_nets where reservation_id = p_reservation for update;
  if not found then raise exception 'Service introuvable, ou sans net à payer' using errcode = '42501'; end if;
  if round(p_vu, 2) <> coalesce(n.net_paye, 0) then
    raise exception 'Ce service a changé depuis son affichage : vérifiez ce qui est déjà payé' using errcode = '22023';
  end if;
  v_vers := nets_versements(n);
  v_liens := case when jsonb_typeof(n.paye_liens) = 'array' then n.paye_liens else '[]'::jsonb end;
  if p_meme and nets_libre_service(n.reservation_id) <= 0 then
    raise exception 'Aucun paiement n''est noté à la main sur ce service' using errcode = '22023';
  end if;
  -- Ce que « le même argent » peut prouver : tout ce qui est noté à la main à cet instant.
  select coalesce(jsonb_agg(coalesce(t.x ->> 'lot', '') order by t.o), '[]'::jsonb) into v_sur from jsonb_array_elements(v_vers) with ordinality t(x, o)
   where not (t.x ->> 'moyen' = '@banque' and exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = t.x ->> 'lot'));
  for s in select * from nets_sorties_a_trancher(n.reservation_id) t where p_rapprochement is null or t.rapprochement = p_rapprochement loop
    v_nb := v_nb + 1;
    v_total := v_total + s.montant;
    v_liens := v_liens || (jsonb_build_object('rapprochement', s.rapprochement, 'mouvement', s.mouvement, 'montant', s.montant, 'date', s.date_sortie, 'mode', case when p_meme then 'relie' else 'ajoute' end)
                           || case when p_meme then jsonb_build_object('sur', v_sur) else '{}'::jsonb end);
  end loop;
  if v_nb = 0 then return next n; return; end if;
  if jsonb_array_length(v_liens) > 200 then raise exception 'Trop de sorties rattachées à ce service' using errcode = '22023'; end if;
  if jsonb_array_length(v_vers) + v_nb > 50 then raise exception '50 versements au plus pour un service' using errcode = '22023'; end if;
  if not p_meme then
    if n.net_prevu is null then raise exception 'Net à saisir avant de payer ce service' using errcode = '22023'; end if;
    if coalesce(n.net_paye, 0) + v_total > n.net_prevu then raise exception 'Le montant dépasse ce qui reste à payer' using errcode = '22023'; end if;
  end if;
  perform set_config('gestion.nets_liens', '1', true);
  -- Les versements sont écrits avec les liens : un ancien net payé sans versement noté reçoit ainsi le lot que `sur` désigne.
  update reservations_nets set paye_versements = nullif(v_vers, '[]'::jsonb), paye_liens = v_liens where id = n.id returning * into n;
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
  -- Classer une ligne pendant que son relevé se remplace (R465-C06) : la ligne de l'import départage. Celui qui remplace la tient déjà, le
  -- classement attend puis se refuse ; sinon c'est le remplacement qui attend, voit le rapprochement et le défait.
  if new.statut = 'valide' and new.cible = 'net' and (tg_op = 'INSERT' or old.statut <> 'valide') then
    perform 1 from banque_imports i where i.id = (select m.import_id from banque_mouvements m where m.id = new.mouvement_id) for share;
    if exists (select 1 from banque_imports i where i.id = (select m.import_id from banque_mouvements m where m.id = new.mouvement_id) and i.statut <> 'garde') then
      raise exception 'Ce relevé vient d''être remplacé ou annulé : rechargez la Banque' using errcode = '22023';
    end if;
  end if;
  -- Valider écrit un paiement : même règle que le retirer, droits et portée du rôle (orchestration, 03.12.2026). Personne ne note ce qu'il ne
  -- peut ni lire ni défaire. Sans session (tâche, migration), rien n'est demandé. La 217 refuse déjà qui n'a pas « prix nets » dans l'entreprise.
  if new.statut = 'valide' and new.cible = 'net' and auth.uid() is not null and (tg_op = 'INSERT' or old.statut <> 'valide' or new.cible is distinct from old.cible or new.cible_id is distinct from old.cible_id)
     and exists (select 1 from reservations_nets n where n.id = new.cible_id and not nets_lisible(n)) then
    raise exception 'Ce service n''est pas dans vos dossiers : demandez à une personne qui voit toute l''entreprise' using errcode = '42501';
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

-- ---- Reprise --------------------------------------------------------------------------------------------------------------------------
-- 1. Les versements « @banque » sans lien : ceux que l'écran écrivait par nets_payer avant cette migration (« Noter la sortie en banque »),
--    et ceux que le retour de la 255 a laissés sans leurs liens. Chacun est rattaché à sa sortie quand l'appariement est sûr (R465-01, 06) :
--      a. son lot est une sortie de ce net qui n'est plus validée : elle a été rouverte pendant le retour, le versement part ;
--      b. son lot est une sortie validée du même montant, ou une seule sortie (du même jour d'abord) a son montant : « ajoute » ;
--      c. il égale la somme des sorties restantes : « ajoute » pour chacune, le versement se découpe ;
--      d. « le même argent » pour les sorties restantes redonne EXACTEMENT le net payé : « relie ».
--    (c) et (d) s'essaient sur toutes les sorties restantes, puis sur celles du jour du versement ou d'avant.
--    Aucun rattachement ne change un net payé, sauf (a). Sans appariement sûr rien n'est deviné : le versement compte comme noté à la main
--    et la personne répond, sans pouvoir rien compter deux fois.
-- 2. Les autres sorties déjà validées, par la règle ordinaire : elles ne s'ajoutent qu'à un net où rien n'est noté à la main (R404-21).
-- La garde de la 236 juge un geste de personne, versement par versement et par montant : elle refuserait un découpage qui ne change aucun total,
-- et arrêterait la migration. Elle est levée pour la reprise seule, dans la même transaction.
alter table reservations_nets disable trigger garde_rapprochement;
do $$
declare
  n reservations_nets;
  r record;
  v_vers jsonb;
  v_liens jsonb;
  v_orph jsonb;
  v_main jsonb;
  v_essai jsonb;
  v_els jsonb;
  v_nv jsonb;
  v_somme numeric;
  v_date date;
  v_id text;
  v_n int;
begin
  for n in select * from reservations_nets x where jsonb_path_exists(nets_versements(x), '$[*] ? (@.moyen == "@banque")') order by x.id for update loop
    -- a. Sorties rouvertes pendant le retour : posées en lien puis retirées, pour passer par le calcul ordinaire.
    select coalesce(jsonb_agg(jsonb_build_object('rapprochement', x.id, 'mouvement', x.mouvement_id, 'montant', (v ->> 'montant')::numeric, 'date', v -> 'date', 'mode', 'ajoute')), '[]'::jsonb) into v_els
      from jsonb_array_elements(nets_versements(n)) v join banque_rapprochements x on x.id::text = v ->> 'lot'
     where v ->> 'moyen' = '@banque' and not (x.statut = 'valide' and x.cible = 'net' and x.cible_id = n.id)
       and not exists (select 1 from jsonb_array_elements(nets_liens(n)) l where l ->> 'rapprochement' = v ->> 'lot');
    if v_els <> '[]'::jsonb then
      update reservations_nets set paye_versements = nets_versements(n), paye_liens = nets_liens(n) || v_els where id = n.id;
      update reservations_nets set paye_liens = nets_liens(n) where id = n.id returning * into n;
    end if;
    v_vers := nets_versements(n);
    v_liens := nets_liens(n);
    -- b. Un versement, une sortie du même montant.
    for r in select t.v, t.o from jsonb_array_elements(v_vers) with ordinality t(v, o)
              where t.v ->> 'moyen' = '@banque' and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = t.v ->> 'lot') order by t.o loop
      v_id := null;
      select case when count(*) filter (where s.id::text = r.v ->> 'lot') = 1 then max(s.id::text) filter (where s.id::text = r.v ->> 'lot')
                  when count(*) filter (where m.date = (r.v ->> 'date')::date) = 1 then max(s.id::text) filter (where m.date = (r.v ->> 'date')::date)
                  when count(*) = 1 then max(s.id::text) end into v_id
        from banque_rapprochements s join banque_mouvements m on m.id = s.mouvement_id
       where s.cible = 'net' and s.statut = 'valide' and s.cible_id = n.id and s.montant = (r.v ->> 'montant')::numeric
         and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = s.id::text)
         -- La sortie qui porte déjà le lot d'un autre versement lui revient.
         and not exists (select 1 from jsonb_array_elements(v_vers) with ordinality a(x, p) where a.p <> r.o and a.x ->> 'moyen' = '@banque' and a.x ->> 'lot' = s.id::text);
      if v_id is not null then
        v_vers := jsonb_set(v_vers, array[(r.o - 1)::text, 'lot'], to_jsonb(v_id));
        select v_liens || jsonb_build_object('rapprochement', s.id, 'mouvement', s.mouvement_id, 'montant', s.montant, 'date', m.date, 'mode', 'ajoute') into v_liens
          from banque_rapprochements s join banque_mouvements m on m.id = s.mouvement_id where s.id::text = v_id;
      end if;
    end loop;
    -- c et d. Les versements restants face aux sorties restantes.
    select coalesce(jsonb_agg(t.v order by t.o), '[]'::jsonb), coalesce(sum((t.v ->> 'montant')::numeric), 0), max((t.v ->> 'date')::date) into v_orph, v_somme, v_date
      from jsonb_array_elements(v_vers) with ordinality t(v, o) where t.v ->> 'moyen' = '@banque' and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = t.v ->> 'lot');
    if v_orph <> '[]'::jsonb then
      select coalesce(jsonb_agg(t.v order by t.o), '[]'::jsonb) into v_main
        from jsonb_array_elements(v_vers) with ordinality t(v, o) where not exists (select 1 from jsonb_array_elements(v_orph) z where z = t.v);
      for v_n in 1..5 loop
        -- 1 et 2 : « ajoute » ; 3, 4 et 5 : « relie ». 1 et 3 : toutes les sorties restantes ; 2 et 4 : celles du jour du versement ou d'avant ;
        -- 5 : celles dont un versement porte le lot.
        select coalesce(jsonb_agg(jsonb_build_object('rapprochement', s.id, 'mouvement', s.mouvement_id, 'montant', s.montant, 'date', m.date, 'mode', case when v_n <= 2 then 'ajoute' else 'relie' end)
                 || case when v_n <= 2 then '{}'::jsonb else jsonb_build_object('sur', (select coalesce(jsonb_agg(coalesce(z ->> 'lot', '')), '[]'::jsonb) from jsonb_array_elements(v_main) z
                      where not exists (select 1 from jsonb_array_elements(v_liens) l where z ->> 'moyen' = '@banque' and l ->> 'rapprochement' = z ->> 'lot'))) end order by m.date, s.montant, s.id), '[]'::jsonb) into v_els
          from banque_rapprochements s join banque_mouvements m on m.id = s.mouvement_id
         where s.cible = 'net' and s.statut = 'valide' and s.cible_id = n.id and case when v_n in (1, 3) then true when v_n = 5 then exists (select 1 from jsonb_array_elements(v_orph) z where z ->> 'lot' = s.id::text) else m.date <= v_date end
           and not exists (select 1 from jsonb_array_elements(v_liens) l where l ->> 'rapprochement' = s.id::text);
        continue when v_els = '[]'::jsonb;
        v_nv := v_main;
        -- « Relie » : ce qui est déjà écrit l'est au nom de la dernière sortie, le plafond ne le retire pas.
        if v_n > 2 then v_nv := v_main || ((v_orph -> -1) || jsonb_build_object('montant', v_somme, 'lot', v_els -> -1 ->> 'rapprochement')); end if;
        v_essai := nets_calcul(v_nv, v_liens || v_els, n.net_prevu);
        if (v_essai ->> 'total')::numeric = coalesce(n.net_paye, 0)
           and (v_n > 2 or v_somme = (select sum((e ->> 'montant')::numeric) from jsonb_array_elements(v_els) e)) then
          v_vers := v_essai -> 'versements';
          v_liens := v_liens || v_els;
          v_orph := '[]'::jsonb;
          exit;
        end if;
      end loop;
      -- Sans appariement sûr, un versement ne garde pas le lot d'une sortie : il compte comme noté à la main, quoi que la personne réponde.
      if exists (select 1 from jsonb_array_elements(v_orph) z join banque_rapprochements s on s.id::text = z ->> 'lot') then
        select jsonb_agg(case when v_orph @> jsonb_build_array(t.x) and exists (select 1 from banque_rapprochements s where s.id::text = t.x ->> 'lot')
                              then t.x || jsonb_build_object('lot', gen_random_uuid()) else t.x end order by t.o) into v_vers from jsonb_array_elements(v_vers) with ordinality t(x, o);
        if v_liens = nets_liens(n) then
          update reservations_nets set paye_versements = v_vers, paye_lot = (select (z.x ->> 'lot')::uuid from jsonb_array_elements(v_vers) with ordinality z(x, o) order by (z.x ->> 'date')::date desc nulls last, z.o desc limit 1) where id = n.id returning * into n;
        end if;
      end if;
    end if;
    if v_liens <> nets_liens(n) and jsonb_array_length(v_liens) <= 200 and jsonb_array_length(v_vers) <= 50 then
      update reservations_nets set paye_versements = v_vers, paye_liens = v_liens where id = n.id;
    end if;
  end loop;
  for r in select id, cible_id, mouvement_id, montant from banque_rapprochements where cible = 'net' and statut = 'valide' order by (select m.date from banque_mouvements m where m.id = mouvement_id) nulls last, decide_le nulls last, id loop
    perform nets_noter_rapprochement(r.id, r.cible_id, r.mouvement_id, r.montant);
  end loop;
end $$;
alter table reservations_nets enable trigger garde_rapprochement;

-- ---- Fiduciaire : rien ne se facture tant qu'une sortie attend ------------------------------------------------------------------------------
-- R404-23 : la règle est insérée dans la fonction EN PLACE, celle de la 222 (« payé en partie » n'est pas payé), au lieu de la réécrire. Une
-- migration jouée APRÈS qui réécrit la fonction en entier doit la reprendre : verif-nets-suivi-banque-255 et
-- tests/gestion-paiements-partenaire.test.js le contrôlent. Mêmes droits. Rejouable.
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_pret constant text := $l$    if cardinality(manque) = 0 then$l$;
  v_attend constant text := $l$    if nets_sortie_attend(n.id) then manque := array_append(manque, 'sortie_banque_attend'); end if; -- migration 255$l$;
begin
  if position('''sortie_banque_attend''' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_pret, ''))) <> length(v_pret) then
    raise exception 'migration 255 : fiduciaire_cible ne contient plus une seule ligne « cardinality(manque) = 0 », la règle « sortie en attente » est à insérer à la main';
  end if;
  execute replace(v_def, v_pret, v_attend || chr(10) || v_pret);
end $$;

commit;
