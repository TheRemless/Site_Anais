-- Gestion : migration 276 (06.12.2026), le journal d'usage, ÉTEINT tant que la personne n'a pas touché « Accepter » sur l'écran « Ce que l'outil note »
-- (refonte, lot Signaler). À exécuter une seule fois, après la migration 275. Idempotente. Retour : retour-276-usage.sql. Contrôle : verif-usage.mjs.
--
-- La liste des codes (usage_codes) est posée par la migration 275 : elle sert aussi au contexte d'un retour.
-- Ce que la base garde : des codes. AUCUNE colonne de texte libre : chaque colonne de texte des tables usage_* est soit une clé étrangère vers usage_codes (la liste
-- des écrans, des gestes et des tâches, copie de src/gestion/js/retours-codes.mjs, comparée par tests/gestion-retours-codes.test.js ; migration 275), soit contrainte à quelques valeurs.
-- Un code hors liste est refusé par la base (clé étrangère), le paquet entier avec lui. Jamais le texte d'un bouton, d'un champ ni d'un message, jamais un nom,
-- un numéro ni un montant.
-- Ce que la personne décide : accepter (accepte_le), mettre en pause à tout moment (pause_depuis ; l'éditeur le voit), effacer à tout moment (usage_effacer).
-- Sans accord, ou en pause, usage_envoyer n'écrit rien. Un refus n'enlève aucune fonction : Signaler marche sans journal.
-- Lecture : la personne lit et efface SES lignes. L'éditeur ne lit que par usage_synthese (migration 277), jamais par un select.
begin;

do $$
begin
  if to_regclass('public.retours') is null or to_regclass('public.usage_codes') is null then raise exception 'migration 276 : jouer d''abord la migration 275'; end if;
end $$;

-- ---- 1. L'accord de chaque personne ------------------------------------------------------------------------------------------------------------------------
create table if not exists usage_accords (
  user_id uuid primary key references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  accepte_le timestamptz,
  pause_depuis timestamptz,
  efface_le timestamptz
);

-- Les périodes de pause de chaque personne : « du » à « au » (au vide : la pause court encore). Une ligne datée dans une pause n'est jamais gardée, même envoyée
-- après la reprise (file locale). usage_accords.pause_depuis est le début de la pause en cours.
create table if not exists usage_pauses (
  id bigint generated always as identity primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  du timestamptz not null,
  au timestamptz,
  check (au is null or au >= du)
);
create index if not exists usage_pauses_user on usage_pauses (user_id, du desc);
create unique index if not exists usage_pauses_une_ouverte on usage_pauses (user_id) where au is null;

-- ---- 2. Le journal -------------------------------------------------------------------------------------------------------------------------------------------
-- Un paquet reçu : le même paquet rejoué (file locale après une coupure) n'écrit rien de plus.
create table if not exists usage_paquets (
  id uuid primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  recu_le timestamptz not null default now(),
  lignes integer not null default 0 check (lignes >= 0)
);
create index if not exists usage_paquets_recu on usage_paquets (recu_le);
create index if not exists usage_paquets_user on usage_paquets (user_id);

create table if not exists usage_evenements (
  id bigint generated always as identity primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  cree_le timestamptz not null,
  ecran text not null,
  genre text not null check (genre in ('ecran', 'geste', 'refus', 'abandon', 'fini', 'vide', 'allerretour')),
  code text,
  appareil text not null check (appareil in ('tel', 'bureau')),
  paquet uuid not null references usage_paquets (id) on delete cascade,
  -- Les clés des listes de codes : écran, puis geste (pour un geste et pour un refus de saisie, dont le code est celui du champ touché).
  g_ecran text generated always as ('ecran') stored,
  g_geste text generated always as (case when genre in ('geste', 'refus') then 'geste' end) stored,
  foreign key (g_ecran, ecran) references usage_codes (genre, code),
  foreign key (g_geste, code) references usage_codes (genre, code),
  check ((genre in ('geste', 'refus')) = (code is not null))
);
create index if not exists usage_evenements_user on usage_evenements (user_id, cree_le desc);
create index if not exists usage_evenements_cree on usage_evenements (cree_le);
create index if not exists usage_evenements_paquet on usage_evenements (paquet);

create table if not exists usage_taches (
  id bigint generated always as identity primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  type text not null,
  issue text not null check (issue in ('fini', 'abandon')),
  secondes integer not null check (secondes between 1 and 7200),
  touchers integer not null default 0 check (touchers between 0 and 500),
  refus integer not null default 0 check (refus between 0 and 50),
  commence_le timestamptz not null,
  paquet uuid not null references usage_paquets (id) on delete cascade,
  g_tache text generated always as ('tache') stored,
  foreign key (g_tache, type) references usage_codes (genre, code)
);
create index if not exists usage_taches_user on usage_taches (user_id, commence_le desc);
create index if not exists usage_taches_cree on usage_taches (commence_le);
create index if not exists usage_taches_paquet on usage_taches (paquet);

-- Ce que devient une proposition de l'Assistant : validée telle quelle, corrigée puis validée, redemandée autrement, refaite à la main (déduit : la même tâche
-- dans les 3 minutes), écartée ou laissée. « champs » : combien de champs la personne a corrigés, jamais lesquels.
create table if not exists usage_assistant (
  id bigint generated always as identity primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  issue text not null check (issue in ('telle', 'corrigee', 'redemande', 'main', 'abandon')),
  champs integer not null default 0 check (champs between 0 and 50),
  cree_le timestamptz not null,
  paquet uuid not null references usage_paquets (id) on delete cascade
);
create index if not exists usage_assistant_user on usage_assistant (user_id, cree_le desc);
create index if not exists usage_assistant_cree on usage_assistant (cree_le);
create index if not exists usage_assistant_paquet on usage_assistant (paquet);

-- Sécurité par ligne : la personne lit les siennes. Rien ne s'écrit par un select ou un insert : tout passe par les fonctions ci-dessous.
do $$
declare t text;
begin
  foreach t in array array['usage_accords', 'usage_pauses', 'usage_paquets', 'usage_evenements', 'usage_taches', 'usage_assistant'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop policy if exists "usage : lire les siennes" on %I', t);
    execute format('create policy "usage : lire les siennes" on %I for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- ---- 3. Les gestes de la personne -----------------------------------------------------------------------------------------------------------------------------
-- Où elle en est, et ses 20 dernières lignes telles que l'éditeur les lirait (écran « Ce que l'outil note ») : mêmes colonnes que celles de usage_synthese.
create or replace function usage_etat() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  a usage_accords;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into a from usage_accords where user_id = v_uid;
  return jsonb_build_object('accepte_le', a.accepte_le, 'pause_depuis', a.pause_depuis, 'efface_le', a.efface_le,
    'lignes', coalesce((select jsonb_agg(jsonb_build_object('cree_le', l.cree_le, 'ecran', l.ecran, 'genre', l.genre, 'code', l.code, 'entite_id', l.entite_id, 'appareil', l.appareil) order by l.cree_le desc, l.id desc)
      from (select * from usage_evenements where user_id = v_uid order by cree_le desc, id desc limit 20) l), '[]'::jsonb));
end
$$;
revoke all on function usage_etat() from public, anon;
grant execute on function usage_etat() to authenticated;

-- Accepter : la première fois, accepte_le = maintenant ; accepter de nouveau ne le déplace pas (un paquet en file ne perd rien) et remet en marche si la personne
-- était en pause.
create or replace function usage_accepter() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  v_org := mon_organisation();
  if v_org is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  insert into usage_accords (user_id, organisation_id, accepte_le, pause_depuis) values (v_uid, v_org, now(), null)
    on conflict (user_id) do update set accepte_le = coalesce(usage_accords.accepte_le, now()), pause_depuis = null, organisation_id = excluded.organisation_id;
  update usage_pauses set au = now() where user_id = v_uid and au is null;
  return usage_etat();
end
$$;
revoke all on function usage_accepter() from public, anon;
grant execute on function usage_accepter() to authenticated;

-- Pause à tout moment (vrai), reprise (faux). Sans accord, rien à mettre en pause. La période est gardée (usage_pauses).
create or replace function usage_pause(p_pause boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  v_org := mon_organisation();
  if v_org is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  perform 1 from usage_accords where user_id = v_uid and accepte_le is not null for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'pas_accepte'); end if;
  if coalesce(p_pause, false) then
    update usage_accords set pause_depuis = coalesce(pause_depuis, now()) where user_id = v_uid;
    insert into usage_pauses (user_id, organisation_id, du) values (v_uid, v_org, now()) on conflict (user_id) where au is null do nothing;
  else
    update usage_accords set pause_depuis = null where user_id = v_uid;
    update usage_pauses set au = now() where user_id = v_uid and au is null;
  end if;
  return usage_etat();
end
$$;
revoke all on function usage_pause(boolean) from public, anon;
grant execute on function usage_pause(boolean) to authenticated;

-- Efface ce qui est noté : les lignes, les tâches et les propositions de la personne, chez l'éditeur aussi. L'accord, ses périodes de pause et ses retours restent.
-- Les numéros de paquets restent aussi (ils s'éteignent à 7 jours, purger_usage) : un paquet rejoué après l'effacement n'écrit rien. Les lignes datées d'avant
-- l'effacement sont refusées ensuite (efface_le). Rend le nombre de lignes effacées.
create or replace function usage_effacer() returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  n integer := 0;
  k integer;
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  delete from usage_evenements where user_id = v_uid; get diagnostics k = row_count; n := n + k;
  delete from usage_taches where user_id = v_uid; get diagnostics k = row_count; n := n + k;
  delete from usage_assistant where user_id = v_uid; get diagnostics k = row_count; n := n + k;
  update usage_accords set efface_le = now() where user_id = v_uid;
  return n;
end
$$;
revoke all on function usage_effacer() from public, anon;
grant execute on function usage_effacer() to authenticated;

-- « Éteindre le journal » : retire l'accord ET efface ce qui est noté (comme usage_effacer). La personne devra accepter de nouveau pour qu'il reprenne ;
-- ce qui est daté d'avant ne sera jamais accepté. Rend l'état.
create or replace function usage_retirer() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  perform usage_effacer();
  update usage_accords set accepte_le = null, pause_depuis = null, efface_le = now() where user_id = v_uid;
  delete from usage_pauses where user_id = v_uid;
  return usage_etat();
end
$$;
revoke all on function usage_retirer() from public, anon;
grant execute on function usage_retirer() to authenticated;

-- L'envoi par paquets (toutes les minutes, ou à la reprise du réseau). Rend { ok, recus, ignorees } ; { ok, recus: 0, rejoue: true } pour un paquet déjà reçu (même après
-- un effacement) ; { ok: false, refuse: 'pas_accepte' | 'en_pause' } sans rien écrire ; { ok: false, erreur } sans rien écrire : paquet_invalide, paquet_trop_gros,
-- code_inconnu, valeur_invalide, date_hors_bornes, entite_refusee, trop_de_paquets (120 paquets par heure ou 5000 lignes par jour et par personne).
-- Tout ou rien pour les erreurs : un seul code hors liste refuse le paquet entier. Ce qui est daté d'avant l'accord, d'avant le dernier effacement ou pendant une pause
-- n'est pas gardé : « ignorees » les compte, le reste est écrit.
create or replace function usage_envoyer(p_paquet uuid, p_evenements jsonb, p_taches jsonb, p_assistant jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  a usage_accords;
  v_ev jsonb := coalesce(p_evenements, '[]'::jsonb);
  v_ta jsonb := coalesce(p_taches, '[]'::jsonb);
  v_as jsonb := coalesce(p_assistant, '[]'::jsonb);
  v_min timestamptz := now() - interval '2 days';
  v_max timestamptz := now() + interval '5 minutes';
  v_depuis timestamptz;
  n integer := 0;
  v_total integer;
  k integer;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  v_org := mon_organisation();
  if v_org is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into a from usage_accords where user_id = v_uid;
  if not found or a.accepte_le is null then return jsonb_build_object('ok', false, 'refuse', 'pas_accepte'); end if;
  if a.pause_depuis is not null then return jsonb_build_object('ok', false, 'refuse', 'en_pause'); end if;
  if p_paquet is null or jsonb_typeof(v_ev) <> 'array' or jsonb_typeof(v_ta) <> 'array' or jsonb_typeof(v_as) <> 'array' then return jsonb_build_object('ok', false, 'erreur', 'paquet_invalide'); end if;
  if jsonb_array_length(v_ev) > 200 or jsonb_array_length(v_ta) > 50 or jsonb_array_length(v_as) > 50 then return jsonb_build_object('ok', false, 'erreur', 'paquet_trop_gros'); end if;
  v_total := jsonb_array_length(v_ev) + jsonb_array_length(v_ta) + jsonb_array_length(v_as);
  v_depuis := greatest(a.accepte_le, coalesce(a.efface_le, a.accepte_le));
  begin
    if exists (select 1 from usage_paquets where id = p_paquet and user_id = v_uid) then
      return jsonb_build_object('ok', true, 'recus', 0, 'rejoue', true);
    end if;
    -- Limites par personne : 120 paquets par heure, 5000 lignes par jour (les paquets restent après un effacement, ils comptent encore).
    if (select count(*) from usage_paquets where user_id = v_uid and recu_le > now() - interval '1 hour') >= 120
       or coalesce((select sum(lignes) from usage_paquets where user_id = v_uid and recu_le > now() - interval '1 day'), 0) + v_total > 5000 then
      return jsonb_build_object('ok', false, 'erreur', 'trop_de_paquets');
    end if;
    -- Les entreprises citées : celles de la personne, jamais une autre.
    if exists (select 1 from (select (x ->> 'entite_id')::uuid e from jsonb_array_elements(v_ev) x union select (x ->> 'entite_id')::uuid from jsonb_array_elements(v_ta) x
                              union select (x ->> 'entite_id')::uuid from jsonb_array_elements(v_as) x) z where e is null or organisation_de(e) is distinct from v_org or not est_membre(e)) then
      return jsonb_build_object('ok', false, 'erreur', 'entite_refusee');
    end if;
    if exists (select 1 from jsonb_array_elements(v_ev) x where (x ->> 'cree_le')::timestamptz not between v_min and v_max)
       or exists (select 1 from jsonb_array_elements(v_ta) x where (x ->> 'commence_le')::timestamptz not between v_min and v_max)
       or exists (select 1 from jsonb_array_elements(v_as) x where (x ->> 'cree_le')::timestamptz not between v_min and v_max) then
      return jsonb_build_object('ok', false, 'erreur', 'date_hors_bornes');
    end if;
    insert into usage_paquets (id, user_id, organisation_id, lignes) values (p_paquet, v_uid, v_org, v_total);
    insert into usage_evenements (user_id, organisation_id, entite_id, cree_le, ecran, genre, code, appareil, paquet)
      select v_uid, v_org, x.entite_id, x.cree_le, x.ecran, x.genre, x.code, x.appareil, p_paquet
      from jsonb_to_recordset(v_ev) as x(entite_id uuid, cree_le timestamptz, ecran text, genre text, code text, appareil text)
      where x.cree_le >= v_depuis and not exists (select 1 from usage_pauses q where q.user_id = v_uid and x.cree_le >= q.du and (q.au is null or x.cree_le < q.au));
    get diagnostics k = row_count; n := n + k;
    insert into usage_taches (user_id, organisation_id, entite_id, type, issue, secondes, touchers, refus, commence_le, paquet)
      select v_uid, v_org, x.entite_id, x.type, x.issue, x.secondes, coalesce(x.touchers, 0), coalesce(x.refus, 0), x.commence_le, p_paquet
      from jsonb_to_recordset(v_ta) as x(entite_id uuid, type text, issue text, secondes integer, touchers integer, refus integer, commence_le timestamptz)
      where x.commence_le >= v_depuis and not exists (select 1 from usage_pauses q where q.user_id = v_uid and x.commence_le >= q.du and (q.au is null or x.commence_le < q.au));
    get diagnostics k = row_count; n := n + k;
    insert into usage_assistant (user_id, organisation_id, entite_id, issue, champs, cree_le, paquet)
      select v_uid, v_org, x.entite_id, x.issue, coalesce(x.champs, 0), x.cree_le, p_paquet
      from jsonb_to_recordset(v_as) as x(entite_id uuid, issue text, champs integer, cree_le timestamptz)
      where x.cree_le >= v_depuis and not exists (select 1 from usage_pauses q where q.user_id = v_uid and x.cree_le >= q.du and (q.au is null or x.cree_le < q.au));
    get diagnostics k = row_count; n := n + k;
    update usage_paquets set lignes = n where id = p_paquet;
  exception
    when foreign_key_violation then return jsonb_build_object('ok', false, 'erreur', 'code_inconnu');
    when check_violation then return jsonb_build_object('ok', false, 'erreur', 'valeur_invalide');
    when others then return jsonb_build_object('ok', false, 'erreur', 'paquet_invalide');
  end;
  return jsonb_build_object('ok', true, 'recus', n, 'ignorees', v_total - n);
end
$$;
revoke all on function usage_envoyer(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function usage_envoyer(uuid, jsonb, jsonb, jsonb) to authenticated;

commit;
