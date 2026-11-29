-- Gestion : migration 178, préférences de notifications (lot L19, 29.11.2026). À passer après la 177 et la 157.
-- Dépend de la 157 (contexte de l'organisation) : son déclencheur organisations_fuseau_valide refuse un fuseau inconnu à l'écriture.
-- La 178 n'a pas de contrôle de fuseau à elle (les préférences n'ont pas de fuseau propre, les heures de silence se lisent dans celui de
-- l'organisation) ; elle échoue tout de suite si la 157 manque.
-- Trois niveaux : la personne, son rôle dans l'entreprise de la notification, l'organisation. Une valeur absente prend le niveau du dessus,
-- puis le défaut du catalogue (notifications_types). Dans un niveau, la ligne la plus précise l'emporte : type et canal, type, catégorie
-- et canal, catégorie, canal seul, puis la ligne générale. Les heures de silence et « laisser passer l'urgent » vivent sur la ligne générale
-- (ni type, ni catégorie, ni canal) de la personne, sinon de l'organisation, et se lisent dans le fuseau de l'organisation.
-- Reprise de l'organisation d'origine, rejouable : ses préférences reproduisent les envois d'aujourd'hui (aucun push pour ce qui ne
-- notifie pas encore, dont WhatsApp ; aucun courriel). Une nouvelle organisation garde les défauts du catalogue.
-- Retour arrière : retour-178.

begin;

do $$
begin
  if not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                 where c.relname = 'organisations' and t.tgname = 'organisations_fuseau_valide' and not t.tgisinternal) then
    raise exception 'migration 178 : la migration 157 (organisations_fuseau_valide) doit passer avant' using errcode = '55000';
  end if;
end
$$;

create table if not exists preferences_notifications (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  portee text not null check (portee in ('organisation', 'role', 'personne')),
  -- roles.id pour un rôle, profils.user_id pour une personne, vide pour l'organisation.
  portee_id uuid,
  type text references notifications_types (type) on delete cascade,
  categorie text check (categorie ~ '^[a-z_]+$'),
  canal text check (canal in ('centre', 'push', 'email')),
  actif boolean,
  silence_debut time,
  silence_fin time,
  laisser_urgent boolean,
  maj_le timestamptz not null default now(),
  maj_par uuid,
  check ((portee = 'organisation') = (portee_id is null)),
  check (type is null or categorie is null),
  check ((silence_debut is null) = (silence_fin is null)),
  check (silence_debut is null or silence_debut <> silence_fin),
  check ((silence_debut is null and laisser_urgent is null)
         or (portee in ('organisation', 'personne') and type is null and categorie is null and canal is null)),
  check (actif is not null or silence_debut is not null or laisser_urgent is not null)
);
-- R382-05 : une ligne générale (ni type ni catégorie) ne peut que couper. « Tout couper » reste un interrupteur de la personne ;
-- rallumer se fait par catégorie ou par type, donc une ligne générale ne rallume jamais ce que l'organisation a coupé (WhatsApp chez
-- l'organisation d'origine).
alter table preferences_notifications drop constraint if exists preferences_notifications_generale_coupe;
alter table preferences_notifications add constraint preferences_notifications_generale_coupe
  check (actif is not true or type is not null or categorie is not null);
create unique index if not exists preferences_notifications_cle on preferences_notifications
  (organisation_id, portee, coalesce(portee_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(type, ''), coalesce(categorie, ''), coalesce(canal, ''));
create index if not exists preferences_notifications_portee on preferences_notifications (organisation_id, portee, portee_id);

-- Une catégorie existe au catalogue ; un rôle appartient à une entreprise de l'organisation ; une personne est de l'organisation.
create or replace function controler_preference_notification() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.categorie is not null and not exists (select 1 from notifications_types where categorie = new.categorie) then
    raise exception 'catégorie de notification inconnue : %', new.categorie using errcode = '22023';
  end if;
  if new.portee = 'role' and not exists (select 1 from roles r join entites e on e.id = r.entite_id where r.id = new.portee_id and e.organisation_id = new.organisation_id) then
    raise exception 'rôle hors de l''organisation' using errcode = '42501';
  end if;
  if new.portee = 'personne' and not exists (select 1 from profils where user_id = new.portee_id and organisation_id = new.organisation_id) then
    raise exception 'personne hors de l''organisation' using errcode = '42501';
  end if;
  new.maj_le := now();
  new.maj_par := coalesce(auth.uid(), new.maj_par);
  return new;
end
$$;
drop trigger if exists controler_preference_notification on preferences_notifications;
create trigger controler_preference_notification before insert or update on preferences_notifications
  for each row execute function controler_preference_notification();

alter table preferences_notifications enable row level security;
revoke all on preferences_notifications from anon, authenticated;
grant select, insert, update, delete on preferences_notifications to authenticated;
-- Lecture : les défauts de son organisation (organisation et rôles) et ses propres lignes. Les réglages d'une autre personne restent à elle.
drop policy if exists "lire les preferences de notifications" on preferences_notifications;
create policy "lire les preferences de notifications" on preferences_notifications for select to authenticated
  using (organisation_id = (select mon_organisation()) and (portee <> 'personne' or portee_id = (select auth.uid())));
-- Écriture : chacun ses lignes ; les administrateurs de l'organisation, celles de l'organisation et des rôles.
drop policy if exists "ecrire les preferences de notifications" on preferences_notifications;
create policy "ecrire les preferences de notifications" on preferences_notifications for all to authenticated
  using (organisation_id = (select mon_organisation()) and ((portee = 'personne' and portee_id = (select auth.uid())) or (portee <> 'personne' and (select est_super_admin()))))
  with check (organisation_id = (select mon_organisation()) and ((portee = 'personne' and portee_id = (select auth.uid())) or (portee <> 'personne' and (select est_super_admin()))));

-- Résolution d'un canal pour une personne : personne, puis rôle dans l'entreprise de la notification, puis organisation, puis catalogue.
create or replace function notification_canal_actif(p_user uuid, p_org uuid, p_entite uuid, p_type text, p_canal text) returns boolean
language sql stable security definer set search_path = public as $$
  with t as (select categorie, push, email from notifications_types where type = p_type),
  candidats as (
    select pn.actif,
           case pn.portee when 'personne' then 1 when 'role' then 2 else 3 end as niveau,
           case when pn.type is not null and pn.canal is not null then 1
                when pn.type is not null then 2
                when pn.categorie is not null and pn.canal is not null then 3
                when pn.categorie is not null then 4
                when pn.canal is not null then 5
                else 6 end as precision
    from preferences_notifications pn cross join t
    where pn.organisation_id = p_org and pn.actif is not null
      and (pn.portee = 'organisation'
           or (pn.portee = 'personne' and pn.portee_id = p_user)
           or (pn.portee = 'role' and p_entite is not null
               and pn.portee_id in (select m.role_id from membres m where m.user_id = p_user and m.entite_id = p_entite)))
      and (pn.type = p_type or (pn.type is null and (pn.categorie is null or pn.categorie = t.categorie)))
      and (pn.canal is null or pn.canal = p_canal)
  )
  select coalesce(
    (select actif from candidats order by niveau, precision, actif limit 1),
    (select case p_canal when 'centre' then true when 'push' then t.push when 'email' then t.email else false end from t),
    false)
$$;

-- Heures de silence : rend l'heure à laquelle un push prévu à p_a peut partir (p_a s'il n'est pas dans le silence, ou s'il est urgent et
-- que l'urgent passe). Plage dans le fuseau de l'organisation, éventuellement à cheval sur minuit (22:00 à 07:00).
create or replace function notification_fin_silence(p_user uuid, p_org uuid, p_a timestamptz, p_urgence text) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  v_debut time;
  v_fin time;
  v_urgent boolean;
  v_fuseau text;
  v_local timestamp;
  v_t time;
  v_dedans boolean;
  v_sortie timestamptz;
begin
  select silence_debut, silence_fin into v_debut, v_fin from preferences_notifications
  where organisation_id = p_org and portee = 'personne' and portee_id = p_user and type is null and categorie is null and canal is null and silence_debut is not null;
  if v_debut is null then
    select silence_debut, silence_fin into v_debut, v_fin from preferences_notifications
    where organisation_id = p_org and portee = 'organisation' and type is null and categorie is null and canal is null and silence_debut is not null;
  end if;
  if v_debut is null then return p_a; end if;
  select coalesce(
    (select laisser_urgent from preferences_notifications where organisation_id = p_org and portee = 'personne' and portee_id = p_user and type is null and categorie is null and canal is null),
    (select laisser_urgent from preferences_notifications where organisation_id = p_org and portee = 'organisation' and type is null and categorie is null and canal is null),
    true) into v_urgent;
  if p_urgence = 'urgente' and v_urgent then return p_a; end if;

  select fuseau into v_fuseau from organisations where id = p_org;
  -- R382-02 : un fuseau inconnu se détecte à la conversion (pas de lecture de pg_timezone_names à chaque appel).
  begin
    v_local := p_a at time zone coalesce(nullif(v_fuseau, ''), 'UTC');
  exception when invalid_parameter_value then
    -- R382-15 : repli signalé dans les journaux de la base. Un fuseau inconnu ne passe plus à l'écriture (157) ; ce repli ne couvre qu'une
    -- valeur posée en contournant les déclencheurs.
    raise warning 'notification_fin_silence : fuseau inconnu « % » pour l''organisation %, heures de silence lues en UTC', v_fuseau, p_org;
    v_fuseau := 'UTC';
    v_local := p_a at time zone 'UTC';
  end;
  v_fuseau := coalesce(nullif(v_fuseau, ''), 'UTC');
  v_t := v_local::time;
  v_dedans := case when v_debut < v_fin then v_t >= v_debut and v_t < v_fin else v_t >= v_debut or v_t < v_fin end;
  if not v_dedans then return p_a; end if;
  v_sortie := (v_local::date + v_fin) at time zone v_fuseau;
  if v_sortie <= p_a then v_sortie := ((v_local::date + 1) + v_fin) at time zone v_fuseau; end if;
  return v_sortie;
end
$$;

-- R382-15 : un fuseau inconnu est refusé à l'écriture par le déclencheur organisations_fuseau_valide de la 157. Le contrôle que la
-- 178 posait à côté (controler_fuseau_organisation) faisait double emploi : retiré, y compris là où une version précédente l'a posé.
drop trigger if exists controler_fuseau_organisation on organisations;
drop function if exists controler_fuseau_organisation();

revoke all on function controler_preference_notification() from public, anon, authenticated;
revoke all on function notification_canal_actif(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function notification_fin_silence(uuid, uuid, timestamptz, text) from public, anon, authenticated;

-- Reprise de l'organisation d'origine : aujourd'hui, seuls les rappels, les demandes du site, le suivi des améliorations et les alertes de
-- la plateforme envoient un push ; personne ne reçoit de courriel. Les autres catégories gardent le centre, sans push. Une ligne déjà
-- posée (réglée depuis par l'organisation) n'est jamais écrasée.
insert into preferences_notifications (organisation_id, portee, categorie, canal, actif)
select o.id, 'organisation', c, 'push', false
from organisations o cross join unnest(array['whatsapp', 'assistant', 'paiement', 'tache', 'quota', 'abonnement', 'version']) c
where o.id = '00000000-0000-0000-0000-00000000a000' -- code-en-dur: reprise Zwald
on conflict do nothing;
insert into preferences_notifications (organisation_id, portee, canal, actif)
select o.id, 'organisation', 'email', false from organisations o
where o.id = '00000000-0000-0000-0000-00000000a000' -- code-en-dur: reprise Zwald
on conflict do nothing;
-- R382-06 : « Rappel 1 h avant » coupé dans le profil (profils.rappel_h1, migration 31) coupe aujourd'hui le rappel une heure avant et le
-- départ de demain. Il devient une préférence de la personne, pour ces deux types. Une ligne déjà posée n'est pas écrasée.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profils' and column_name = 'rappel_h1') then
    insert into preferences_notifications (organisation_id, portee, portee_id, type, canal, actif)
    select p.organisation_id, 'personne', p.user_id, t, 'push', false
    from profils p cross join unnest(array['rappel.h1', 'rappel.depart_demain']) t
    where p.organisation_id = '00000000-0000-0000-0000-00000000a000' -- code-en-dur: reprise Zwald
      and p.rappel_h1 = false
    on conflict do nothing;
  end if;
end $$;

commit;
