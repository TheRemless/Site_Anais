-- Gestion : migration 263 (04.12.2026), les cartes d'argent de l'Assistant.
-- À exécuter une seule fois, AVANT de déployer la fonction « agent » et de publier l'écran qui s'en servent (ajout seulement). Idempotente.
-- Ordre : 236, 255, 261, 262, 263 (contrôlé en tête). Retour : retour-263-cartes-argent.sql. Contrôle : verif-cartes-argent.mjs.
--
-- Une carte d'argent note, corrige ou annule une commission, un paiement de partenaire ou un paiement de client, ou répond à une question de la
-- comptabilité. Elle s'écrit au clic de la personne, en UNE transaction : la carte est verrouillée, la fiche comparée à ce qui était affiché, l'argent
-- écrit par les fonctions des écrans, la carte notée validée. Tout passe ou rien. Conséquences :
--   * double clic, deux onglets, deux personnes, réponse perdue par le réseau : la seconde demande trouve la carte validée et n'écrit rien ;
--   * la fiche a bougé depuis l'affichage : « compta_change », rien n'est écrit, la carte reste à décider.
-- AUCUNE règle d'argent nouvelle : nets_payer et nets_annuler_paiement (236), nets_trancher_sorties (255), compta_repondre et banque_redecouper (261),
-- banque_rouvrir (206). Les paiements des clients n'avaient pas de fonction : l'écran insère, modifie et supprime la ligne ; ici aussi, sous verrou.
-- SECURITY INVOKER : les politiques des tables décident, comme à l'écran. La fonction n'ouvre aucun droit (banque_rouvrir_parts redemande celui de banque_rouvrir).
--
-- agent_cartes.resultat : ce qu'il faut pour annuler ({ fait_le, defaire, parts, defait_le }) : des identifiants, des montants, des dates et des moyens, jamais
-- un nom ni une note libre. Écrit seulement par agent_argent. Lisible et effaçable comme la carte (262, 248 : la ligne entière part).
begin;

do $$
begin
  if to_regprocedure('public.nets_payer(jsonb, uuid, date, text, text)') is null or to_regprocedure('public.nets_trancher_sorties(uuid, numeric, boolean, uuid)') is null
     or to_regprocedure('public.compta_repondre(jsonb)') is null or to_regprocedure('public.agent_conversations_fermees()') is null then
    raise exception 'migration 263 : jouer d''abord les migrations 236, 255, 261 et 262';
  end if;
end $$;

-- ---- 1. Le genre « argent » ------------------------------------------------------------------------------------------------------------------------
do $$
declare
  c record;
  genres text[] := array['argent'];
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M'
  loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))',
    (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x));
end
$$;

-- ---- 2. Ce qu'il faut pour annuler -------------------------------------------------------------------------------------------------------------------
alter table agent_cartes add column if not exists resultat jsonb;
create or replace function figer_agent_resultat() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('gestion.agent_argent', true), '') <> '1' then
    new.resultat := case when tg_op = 'INSERT' then null else old.resultat end;
  end if;
  return new;
end
$$;
revoke all on function figer_agent_resultat() from public, anon, authenticated;
drop trigger if exists figer_agent_resultat on agent_cartes;
create trigger figer_agent_resultat before insert or update on agent_cartes for each row execute function figer_agent_resultat();

-- ---- 3. Rouvrir un mouvement, seulement s'il dit encore ce que la carte y a posé ---------------------------------------------------------------------
-- Sous le verrou du mouvement : une collègue qui l'a rouvert (et peut-être ignoré avec une note) ou expliqué autrement garde son travail. SECURITY DEFINER
-- comme banque_rouvrir, qu'elle appelle et qui vérifie aussi le droit : une personne ne verrouille pas ces lignes elle-même.
create or replace function banque_rouvrir_parts(p_mouvement uuid, p_cibles uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'compta_change' using errcode = 'P0001'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if coalesce(cardinality(p_cibles), 0) = 0
     or (select array_agg(distinct r.cible_id order by r.cible_id) from banque_rapprochements r where r.mouvement_id = m.id and r.statut = 'valide')
        is distinct from (select array_agg(distinct y order by y) from unnest(p_cibles) y) then
    raise exception 'compta_change' using errcode = 'P0001';
  end if;
  perform banque_rouvrir(m.id);
end
$$;
revoke all on function banque_rouvrir_parts(uuid, uuid[]) from public, anon;
grant execute on function banque_rouvrir_parts(uuid, uuid[]) to authenticated;

-- ---- 4. Ce qu'un geste touche --------------------------------------------------------------------------------------------------------------------
-- Les services, mouvements, fiches, paiements et réponses qu'un geste vise. Ce qui servira à annuler (p_defaire, venu de l'écran) ne vise jamais
-- autre chose que ce que la carte écrit : sinon une annulation pourrait écrire sur une fiche que la carte n'a pas touchée.
create or replace function agent_argent_cibles(g jsonb) returns text[] language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select 'r:' || (y ->> 'reservation_id') x from jsonb_array_elements(coalesce(g -> 'nets_annuler', '[]') || coalesce(g -> 'nets_payer' -> 'lignes', '[]')
      || coalesce(g -> 'nets_creer', '[]') || coalesce(g -> 'net_banque' -> 'nets', '[]') || case when g ? 'trancher' then jsonb_build_array(g -> 'trancher') else '[]' end) y
    union all select 'r:' || (y #>> '{}') from jsonb_array_elements(coalesce(g -> 'actifs', '[]')) y
    union all select 'm:' || (y #>> '{}') from jsonb_array_elements(coalesce(g -> 'rouvrir', '[]')) y
    union all select 'm:' || (y ->> 'id') from jsonb_array_elements(coalesce(g -> 'compta' -> 'mouvements', '[]')) y
    union all select 'm:' || (g -> 'net_banque' -> 'mouvement' ->> 'id') where g ? 'net_banque'
    union all select 'f:' || (y ->> 'cle') from jsonb_array_elements(coalesce(g -> 'compta' -> 'fiches', '[]')) y
    union all select 'q:' || (y ->> 'entite_id') || ':' || (y ->> 'cle') from jsonb_array_elements(coalesce(g -> 'compta' -> 'reponses', '[]') || coalesce(g -> 'redemander', '[]')) y
    union all select 'p:' || (g -> 'paiement' ->> 'id') || ':' || (g -> 'paiement' ->> 'dossier_id') where g ? 'paiement'
  ) z where x is not null
$$;
-- Pure, sans lecture : agent_argent (security invoker) l'appelle avec les droits de la personne.
revoke all on function agent_argent_cibles(jsonb) from public, anon;
grant execute on function agent_argent_cibles(jsonb) to authenticated;

-- ---- 5. Écrire, ou défaire ---------------------------------------------------------------------------------------------------------------------------
-- p_geste (agent-argent-calc.mjs, planArgent), chaque clé facultative, jouées dans cet ordre :
--   actifs       : [réservation]                                           des services encore payés sur place, ni annulés ni d'un dossier annulé ;
--   nets_creer   : [{ id, reservation_id }]                                la ligne de nets d'un service qui n'en a pas, vide ;
--   rouvrir      : [mouvement]                                             banque_rouvrir_parts (défaire un rattachement) ;
--   nets_annuler : [{ reservation_id, vu, lots }]                          nets_annuler_paiement ;
--   nets_payer   : { lignes, lot, date, moyen }                            nets_payer ;
--   trancher     : { reservation_id, vu, meme, rapprochement }             nets_trancher_sorties ;
--   net_banque   : { mouvement: { id, vu, parts }, nets: [{ reservation_id, vu, montant }] }   rattacher une sortie à un net pas encore noté ;
--   paiement     : { action: noter | corriger | retirer, id, dossier_id, vu, valeurs, accepte } ;
--   compta       : l'argument de compta_repondre ; une fiche sans « rattache » prend ce que la banque y rattache maintenant ;
--   redemander   : [{ entite_id, cle, reponse, empreinte, jusqua }]        retirer la réponse que cette carte a gardée, pas une autre.
-- p_defaire : le même format, gardé pour l'annulation ; null, elle se fait dans l'écran.
-- Sans p_geste, sur une carte validée : joue ce qui a été gardé, une fois.
-- Rend { ok: true, deja?, defait?, resultat, nets, dossiers } ou { ok: false, raison, statut?, par? } comme controler_agent_carte.
create or replace function agent_argent(p_carte uuid, p_geste jsonb default null, p_defaire jsonb default null) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  g jsonb;
  x jsonb;
  f jsonb;
  n reservations_nets;
  p paiements;
  d dossiers;
  v_nets jsonb := '[]'::jsonb;
  v_dossiers jsonb := '[]'::jsonb;
  v_fiches jsonb := '[]'::jsonb;
  v_res jsonb;
  v_le date;
  k text;
  v_change constant text := 'compta_change';
begin
  select * into c from agent_cartes where id = p_carte and genre = 'argent' for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if p_geste is null then
    if c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat, 'nets', '[]'::jsonb, 'dossiers', '[]'::jsonb); end if;
    g := c.resultat -> 'defaire';
    if jsonb_typeof(g) is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
  else
    if c.statut = 'validee' and c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat, 'nets', '[]'::jsonb, 'dossiers', '[]'::jsonb); end if;
    if c.statut <> 'proposee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.prise_le is null or c.prise_par is distinct from auth.uid() then
      return jsonb_build_object('ok', false, 'raison', case when c.prise_le is null then 'libre' else 'reprise' end, 'par', c.prise_par);
    end if;
    g := p_geste;
    if p_defaire is not null and (jsonb_typeof(p_defaire) <> 'object' or exists (select unnest(agent_argent_cibles(p_defaire)) except select unnest(agent_argent_cibles(p_geste)))) then
      raise exception 'Réponse invalide' using errcode = '22023';
    end if;
  end if;
  if jsonb_typeof(g) is distinct from 'object' or g = '{}'::jsonb or octet_length(g::text) > 60000 then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(g) loop
    if k not in ('actifs', 'nets_creer', 'rouvrir', 'nets_annuler', 'nets_payer', 'trancher', 'net_banque', 'paiement', 'compta', 'redemander') then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  end loop;

  -- Une commission ne se note pas sur un service annulé, supprimé ou passé « chez nous » depuis l'affichage (nets_payer le vérifie déjà pour un net).
  for x in select y from jsonb_array_elements(coalesce(g -> 'actifs', '[]')) y loop
    perform 1 from reservations r join dossiers do2 on do2.id = r.dossier_id where r.id = (x #>> '{}')::uuid and r.statut <> 'annule' and r.paye_sur_place and not do2.annule for share of r, do2;
    if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
  end loop;

  for x in select y from jsonb_array_elements(coalesce(g -> 'nets_creer', '[]')) y loop
    if exists (select 1 from reservations_nets where reservation_id = (x ->> 'reservation_id')::uuid) then raise exception '%', v_change using errcode = 'P0001'; end if;
    insert into reservations_nets (id, entite_id, reservation_id) select (x ->> 'id')::uuid, r.entite_id, r.id from reservations r where r.id = (x ->> 'reservation_id')::uuid;
    perform 1 from reservations_nets where id = (x ->> 'id')::uuid and reservation_id = (x ->> 'reservation_id')::uuid;
    if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
  end loop;

  for x in select y from jsonb_array_elements(coalesce(g -> 'rouvrir', '[]')) y loop
    perform banque_rouvrir_parts((x #>> '{}')::uuid, array(select (z ->> 'cible_id')::uuid from jsonb_array_elements(coalesce(c.resultat -> 'parts', '[]')) z where z ->> 'mouvement' = x #>> '{}'));
  end loop;

  if g ? 'nets_annuler' then
    for x in select y from jsonb_array_elements(g -> 'nets_annuler') y loop
      -- Un versement déjà retiré ailleurs ne passe pas pour annulé par la carte.
      select * into n from reservations_nets where reservation_id = (x ->> 'reservation_id')::uuid for update;
      if not found or coalesce(n.net_paye, 0) <> round((x ->> 'vu')::numeric, 2) then raise exception '%', v_change using errcode = 'P0001'; end if;
    end loop;
    for n in select * from nets_annuler_paiement(g -> 'nets_annuler') loop
      if coalesce(n.net_paye, 0) >= (select round((y ->> 'vu')::numeric, 2) from jsonb_array_elements(g -> 'nets_annuler') y where (y ->> 'reservation_id')::uuid = n.reservation_id limit 1) then raise exception '%', v_change using errcode = 'P0001'; end if;
      v_nets := v_nets || jsonb_build_array(to_jsonb(n));
    end loop;
  end if;
  if g ? 'nets_payer' then
    x := g -> 'nets_payer';
    for n in select * from nets_payer(x -> 'lignes', (x ->> 'lot')::uuid, (x ->> 'date')::date, x ->> 'moyen', null) loop v_nets := v_nets || jsonb_build_array(to_jsonb(n)); end loop;
  end if;
  if g ? 'trancher' then
    x := g -> 'trancher';
    select * into n from reservations_nets where reservation_id = (x ->> 'reservation_id')::uuid for update;
    v_res := n.paye_liens;
    for n in select * from nets_trancher_sorties((x ->> 'reservation_id')::uuid, (x ->> 'vu')::numeric, (x ->> 'meme')::boolean, (x ->> 'rapprochement')::uuid) loop
      -- Plus rien n'attendait : un autre a répondu, ou le mouvement a été rouvert.
      if n.paye_liens is not distinct from v_res then raise exception '%', v_change using errcode = 'P0001'; end if;
      v_nets := v_nets || jsonb_build_array(to_jsonb(n));
    end loop;
  end if;

  if g ? 'net_banque' then
    perform 1 from reservations_nets rn where rn.reservation_id in (select (y ->> 'reservation_id')::uuid from jsonb_array_elements(g -> 'net_banque' -> 'nets') y) order by rn.id for update;
    for x in select y from jsonb_array_elements(g -> 'net_banque' -> 'nets') y loop
      select * into n from reservations_nets where reservation_id = (x ->> 'reservation_id')::uuid;
      if not found or coalesce(n.net_paye, 0) <> round((x ->> 'vu')::numeric, 2) or coalesce(banque_rattache('net', n.id), -1) <> 0 then raise exception '%', v_change using errcode = 'P0001'; end if;
    end loop;
    perform banque_redecouper((g -> 'net_banque' -> 'mouvement' ->> 'id')::uuid, g -> 'net_banque' -> 'mouvement' -> 'vu', g -> 'net_banque' -> 'mouvement' -> 'parts');
    for x in select y from jsonb_array_elements(g -> 'net_banque' -> 'nets') y loop
      select * into n from reservations_nets where reservation_id = (x ->> 'reservation_id')::uuid;
      -- La sortie validée n'a pas encore écrit le versement : la réponse « c'est le paiement » le note.
      if coalesce(n.net_paye, 0) = round((x ->> 'vu')::numeric, 2) then select * into n from nets_trancher_sorties(n.reservation_id, coalesce(n.net_paye, 0), false, null); end if;
      if coalesce(n.net_paye, 0) <> round((x ->> 'vu')::numeric + (x ->> 'montant')::numeric, 2) then raise exception '%', v_change using errcode = 'P0001'; end if;
      v_nets := v_nets || jsonb_build_array(to_jsonb(n));
    end loop;
  end if;

  if g ? 'paiement' then
    x := g -> 'paiement';
    f := coalesce(x -> 'valeurs', '{}'::jsonb);
    -- Verrou du dossier : un paiement qu'un autre écran insère au même instant attend, ou a déjà été compté.
    select * into d from dossiers where id = (x ->> 'dossier_id')::uuid for update;
    if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
    -- Sans voir les montants du dossier, rien ne se compare.
    if not coalesce(a_permission(d.entite_id, 'finances.voir'), false) then raise exception 'Droit « finances.voir » manquant' using errcode = '42501'; end if;
    if (f ->> 'date')::date > jour_organisation((select e.organisation_id from entites e where e.id = d.entite_id)) then raise exception 'La date du paiement ne peut pas être dans le futur' using errcode = '22023'; end if;
    if f ? 'montant' and coalesce((f ->> 'montant')::numeric, 0) <= 0 then raise exception 'Le montant doit être plus grand que zéro' using errcode = '22023'; end if;
    if x ->> 'action' = 'noter' then
      if d.annule or (select coalesce(sum(montant), 0) from paiements where dossier_id = d.id) <> round((x -> 'vu' ->> 'recu')::numeric, 2)
         or (select count(*) from paiements where dossier_id = d.id) <> (x -> 'vu' ->> 'nombre')::int
         or coalesce((select total from dossiers_resume where dossier_id = d.id), 0) <> round((x -> 'vu' ->> 'total')::numeric, 2) then
        raise exception '%', v_change using errcode = 'P0001';
      end if;
      insert into paiements (id, entite_id, dossier_id, date, montant, type, moyen, origine_montant, origine_devise, note)
      values ((x ->> 'id')::uuid, d.entite_id, d.id, (f ->> 'date')::date, round((f ->> 'montant')::numeric, 2), f ->> 'type', coalesce(f ->> 'moyen', ''), (f ->> 'origine_montant')::numeric, coalesce(f ->> 'origine_devise', ''), '');
      -- Un premier paiement vaut acceptation du devis, comme dans le dossier.
      if x ->> 'accepte' is not null then update dossiers set accepte_le = (x ->> 'accepte')::date where id = d.id and accepte_le is null; end if;
    else
      select * into p from paiements where id = (x ->> 'id')::uuid and dossier_id = d.id for update;
      if not found or p.montant is distinct from (x -> 'vu' ->> 'montant')::numeric or p.date is distinct from (x -> 'vu' ->> 'date')::date or coalesce(p.moyen, '') <> coalesce(x -> 'vu' ->> 'moyen', '') then
        raise exception '%', v_change using errcode = 'P0001';
      end if;
      -- Ce que la banque prouve ne se retire pas et ne descend pas en dessous : le mouvement se rouvre d'abord.
      if coalesce(banque_rattache('paiement', p.id), 0) > (case when x ->> 'action' = 'corriger' then round((f ->> 'montant')::numeric, 2) else 0 end) then
        raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
      end if;
      if x ->> 'action' = 'corriger' then
        update paiements set date = (f ->> 'date')::date, montant = round((f ->> 'montant')::numeric, 2), moyen = coalesce(f ->> 'moyen', '') where id = p.id;
      elsif x ->> 'action' = 'retirer' then
        delete from paiements where id = p.id;
        -- L'acceptation que ce paiement a posée part avec lui, sauf si un autre paiement est venu depuis.
        if found and x ->> 'accepte' is not null and not exists (select 1 from paiements where dossier_id = d.id and created_at > p.created_at) then update dossiers set accepte_le = null where id = d.id and accepte_le = (x ->> 'accepte')::date; end if;
      else
        raise exception 'Réponse invalide' using errcode = '22023';
      end if;
      if exists (select 1 from paiements where id = p.id and x ->> 'action' = 'retirer') then raise exception 'Droit « paiements.ecrire » manquant' using errcode = '42501'; end if;
    end if;
    v_dossiers := jsonb_build_array(d.id);
  end if;

  if g ? 'compta' then
    for x in select y from jsonb_array_elements(coalesce(g -> 'compta' -> 'fiches', '[]')) y loop
      foreach k in array array['commission_recue_le', 'commission_partielle_le'] loop
        v_le := (x -> 'valeurs' ->> k)::date;
        if v_le is not null and v_le > jour_organisation((select e.organisation_id from entites e where e.id = (select entite_id from reservations_nets where id = split_part(x ->> 'cle', ':', 2)::uuid))) then
          raise exception 'La date du paiement ne peut pas être dans le futur' using errcode = '22023';
        end if;
      end loop;
      v_fiches := v_fiches || jsonb_build_array(case when x ? 'rattache' then x else x || jsonb_build_object('rattache', banque_rattache(split_part(x ->> 'cle', ':', 1), split_part(x ->> 'cle', ':', 2)::uuid)) end);
    end loop;
    v_res := compta_repondre(jsonb_set(g -> 'compta', '{fiches}', v_fiches));
    for x in select y from jsonb_array_elements(coalesce(v_res -> 'nets', '[]')) y loop
      -- Une commission que le geste écrit ne descend pas sous ce que la banque prouve.
      if exists (select 1 from jsonb_array_elements(v_fiches) y where y ->> 'cle' = 'commission:' || (x ->> 'id') and y -> 'valeurs' ? 'commission_recue') and coalesce((x ->> 'commission_recue')::numeric, 0) < coalesce(banque_rattache('commission', (x ->> 'id')::uuid), 0) then
        raise exception 'Ce paiement est rapproché d''une ligne de banque : rouvrez d''abord le mouvement dans Banque' using errcode = '22023';
      end if;
    end loop;
    v_nets := v_nets || coalesce(v_res -> 'nets', '[]'::jsonb);
  end if;

  for x in select y from jsonb_array_elements(coalesce(g -> 'redemander', '[]')) y loop
    -- Seulement la réponse de cette carte : celle qu'une collègue a donnée depuis dans l'écran reste.
    delete from comptabilite_reponses where entite_id = (x ->> 'entite_id')::uuid and cle = x ->> 'cle' and reponse = x ->> 'reponse' and empreinte = x ->> 'empreinte'
      and jusqua is not distinct from (x ->> 'jusqua')::date and cree_par is not distinct from c.decide_par;
    if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
  end loop;

  perform set_config('gestion.agent_argent', '1', true);
  if p_geste is null then
    update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
  else
    -- Ce que la carte a posé sur chaque mouvement : annuler ne défait que cela.
    select coalesce(jsonb_agg(distinct jsonb_build_object('mouvement', m ->> 'id', 'cible_id', q ->> 'cible_id')), '[]'::jsonb) into v_fiches
      from jsonb_array_elements(case when g ? 'net_banque' then jsonb_build_array(g -> 'net_banque' -> 'mouvement') else '[]'::jsonb end || coalesce(g -> 'compta' -> 'mouvements', '[]')) m
      cross join jsonb_array_elements(m -> 'parts') q;
    update agent_cartes set statut = 'validee', resultat = jsonb_build_object('fait_le', now(), 'defaire', p_defaire, 'parts', v_fiches) where id = c.id returning resultat into v_res;
  end if;
  perform set_config('gestion.agent_argent', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res, 'nets', v_nets, 'dossiers', v_dossiers) || case when p_geste is null then '{"defait": true}'::jsonb else '{}'::jsonb end;
end
$$;
revoke all on function agent_argent(uuid, jsonb, jsonb) from public, anon;
grant execute on function agent_argent(uuid, jsonb, jsonb) to authenticated;

commit;
