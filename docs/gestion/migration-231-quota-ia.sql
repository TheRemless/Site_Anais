-- Gestion : migration 231, quota IA par organisation (lot L9 du plan socle, AS-02, 30.11.2026).
--
-- Avant : un seul budget pour toute la plateforme (assistant_budget, migration 54), comparé à la dépense de toutes les organisations
-- (assistant_cout_depuis(timestamptz), migration 52), mois compté à Bangkok, limites par jour dans des secrets des fonctions. La 156 a
-- réservé ce budget à l'organisation éditrice ; le budget par organisation restait à faire (IS-3).
--
-- Ce que la migration fait :
--   1. assistant_journal.organisation_id : chaque ligne porte l'organisation, posée par la base (celle de l'entreprise, sinon l'organisation
--      éditrice, seule à recevoir aujourd'hui des lignes sans entreprise : le tri WhatsApp d'une conversation à trier). Lignes existantes reprises.
--   2. quotas_organisation : plafond du mois en dollars, seuil d'alerte, limites par jour et par personne (Assistant, Coller une demande),
--      sous-plafond WhatsApp, limite du jour des demandes d'amélioration. Une ligne par organisation, écrite par l'éditeur seul
--      (regler_quota_organisation, journal quotas_journal). Sans ligne : l'IA de l'organisation est refusée (« quota non réglé »), aucun
--      montant n'est inventé ici.
--   3. Reprise de Zwald (organisation_editrice(), comme la 156) : plafond et seuil lus dans assistant_budget, pas écrits ici. Les limites
--      vivent aujourd'hui dans des secrets que SQL ne lit pas : elles sont reprises des paramètres de session posés juste avant la migration
--      (gestion.quota_agent_limite_jour, gestion.quota_assistant_limite_jour, gestion.quota_wa_plafond_mois,
--      gestion.quota_ameliorations_limite_jour). Un paramètre absent laisse la colonne vide : la fonction garde alors son secret, puis son
--      défaut, exactement comme avant (_socle/quota.js). La 232 retirera ce repli.
--   4. assistant_cout_depuis(p_org, p_depuis) : la dépense d'une organisation. Le mois commence le 1er à minuit dans organisations.fuseau
--      (quota_ia_debut_mois). L'ancienne assistant_cout_depuis(debut) rend désormais la dépense de l'organisation éditrice : les fonctions
--      déjà déployées comparent ainsi le budget de Zwald à la dépense de Zwald, jamais à celle d'une agence (IS-3 fermé).
--   5. quota_ia_reserver(org, famille, personne) : le contrôle avant chaque appel au modèle. Option « assistant », puis dépense du mois plus
--      appels en cours sous le plafond (et sous le sous-plafond WhatsApp pour la boîte). Sous verrou de la ligne du quota (select … for
--      update) : deux réservations d'une même organisation passent l'une après l'autre. La réservation porte une estimation (le plus cher
--      des 50 derniers appels du même usage, jamais sous le plancher de l'usage, quota_ia_plancher), compte dans les appels en cours, et
--      disparaît quand la ligne du journal de l'appel arrive (déclencheur) ou au bout de 10 minutes. Vingt appels simultanés au bord du
--      plafond : autant d'appels que la place restante contient d'estimations, puis plus aucun. Les réservations en cours de la personne
--      sont rendues (en_vol_personne) pour compter dans sa limite du jour.
--   6. Écrans : quota_ia_etat() rend à un membre de l'organisation son pourcentage, la date de remise à zéro et le nombre de demandes du mois,
--      jamais un dollar ; les dollars (dépense, plafond) seulement à qui quota_ia_voit_dollars() autorise. quota_ia_organisations() : l'éditeur,
--      toutes les organisations en dollars. Le journal de l'assistant (coût, modèle, jetons) ne se lit plus directement que dans une
--      organisation qui voit ses dollars (politique restrictive) ; l'écran passe par assistant_journal_lignes(), coût masqué sinon.
--   7. assistant_budget reste lu par l'ancien code ; assistant_budget_etat() et regler_plafond_assistant() gardent leur garde de la 156 et
--      lisent ou écrivent la ligne de l'organisation éditrice dans quotas_organisation (les deux restent synchronisées).
--
-- Décision de Jérémy (01.12.2026) : l'organisation éditrice garde les dollars (Anaïs, administratrice de Zwald, voit le crédit en dollars
-- et l'alerte du fournisseur, comme avant) et voit en plus le pourcentage du quota, comme une agence. Une seule ligne le décide,
-- dans quota_ia_dollars_organisation() ci-dessous.
--
-- Ordre : après 156, 157, 162 (garde ci-dessous). Rejouable. Retour : retour-231-quota-ia.sql. Contrôle : verif-quota-ia.mjs.

begin;

do $garde$
begin
  if to_regprocedure('public.organisation_editrice()') is null then raise exception 'La migration 231 demande la 156 (organisation_editrice)'; end if;
  if to_regprocedure('public.jour_organisation(uuid)') is null then raise exception 'La migration 231 demande la 157 (contexte d''organisation)'; end if;
  if to_regprocedure('public.option_active(uuid,text)') is null or to_regclass('public.plateforme_reglages') is null then
    raise exception 'La migration 231 demande la 162 (option_active, plateforme_reglages)';
  end if;
end
$garde$;

-- ---- 0. L'horloge et le mois -----------------------------------------------------------------------------------------------------
-- Seul point où les fonctions du quota lisent l'heure (le contrôle PGlite la remplace pour simuler un changement de mois).
create or replace function quota_ia_maintenant() returns timestamptz language sql stable set search_path = public, pg_temp as $$
  select now()
$$;
revoke all on function quota_ia_maintenant() from public, anon, authenticated;

-- Le début du mois de p_a dans le fuseau de l'organisation (UTC si inconnue). Ne lit pas l'horloge.
create or replace function quota_ia_debut_mois(p_org uuid, p_a timestamptz) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select date_trunc('month', p_a at time zone f) at time zone f
  from (select coalesce((select nullif(o.fuseau, '') from organisations o where o.id = p_org), 'UTC') f) x
$$;
-- Le jour où le quota revient : le 1er du mois suivant, dans le fuseau de l'organisation.
create or replace function quota_ia_reprise(p_org uuid, p_a timestamptz) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  select (date_trunc('month', p_a at time zone f) + interval '1 month')::date
  from (select coalesce((select nullif(o.fuseau, '') from organisations o where o.id = p_org), 'UTC') f) x
$$;
-- Le mois (AAAA-MM) de p_a dans le fuseau de l'organisation : il entre dans la clé des alertes.
create or replace function quota_ia_mois(p_org uuid, p_a timestamptz) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select to_char(p_a at time zone f, 'YYYY-MM')
  from (select coalesce((select nullif(o.fuseau, '') from organisations o where o.id = p_org), 'UTC') f) x
$$;
revoke all on function quota_ia_debut_mois(uuid, timestamptz), quota_ia_reprise(uuid, timestamptz), quota_ia_mois(uuid, timestamptz) from public, anon, authenticated;

-- Le genre d'un appel : l'onglet Assistant (agent), la boîte WhatsApp, la Banque (lecture d'un relevé, rapprochement ; migration 205) ou un
-- usage de « Coller une demande » (fonction assistant).
create or replace function quota_ia_famille(p_usage text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_usage = 'agent' then 'agent' when p_usage = 'whatsapp' then 'whatsapp' when p_usage in ('banque', 'banque_pdf') then 'banque' else 'assistant' end
$$;
revoke all on function quota_ia_famille(text) from public, anon, authenticated;

-- ---- 1. L'organisation de chaque ligne du journal --------------------------------------------------------------------------------
alter table assistant_journal add column if not exists organisation_id uuid references organisations (id) on delete cascade;
update assistant_journal j set organisation_id = e.organisation_id from entites e where e.id = j.entite_id and j.organisation_id is null;
update assistant_journal set organisation_id = organisation_editrice() where organisation_id is null and organisation_editrice() is not null;
create index if not exists assistant_journal_organisation on assistant_journal (organisation_id, cree_le desc);

-- Posée par la base : l'organisation de l'entreprise prime ; sans entreprise, celle donnée par la fonction, sinon l'organisation éditrice.
create or replace function assistant_journal_organisation() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.entite_id is not null then
    new.organisation_id := coalesce((select e.organisation_id from entites e where e.id = new.entite_id), new.organisation_id);
  end if;
  new.organisation_id := coalesce(new.organisation_id, organisation_editrice());
  return new;
end
$$;
revoke all on function assistant_journal_organisation() from public, anon, authenticated;
drop trigger if exists assistant_journal_organisation on assistant_journal;
create trigger assistant_journal_organisation before insert or update of entite_id, organisation_id on assistant_journal
  for each row execute function assistant_journal_organisation();


-- ---- 2. Les quotas -----------------------------------------------------------------------------------------------------------------
create table if not exists quotas_organisation (
  organisation_id uuid primary key references organisations (id) on delete cascade,
  ia_plafond_mois numeric(8, 2) not null check (ia_plafond_mois between 0 and 1000),
  ia_seuil_alerte_pct smallint not null default 80 check (ia_seuil_alerte_pct between 50 and 99),
  agent_limite_jour integer check (agent_limite_jour between 1 and 1000),
  assistant_limite_jour integer check (assistant_limite_jour between 1 and 1000),
  wa_plafond_mois numeric(8, 2) check (wa_plafond_mois between 0 and 1000),
  ameliorations_limite_jour integer check (ameliorations_limite_jour between 0 and 100),
  maj_le timestamptz not null default now(),
  maj_par uuid
);
alter table quotas_organisation enable row level security;
revoke all on quotas_organisation from public, anon, authenticated;

create table if not exists quotas_journal (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  le timestamptz not null default now(),
  par uuid,
  avant jsonb,
  apres jsonb not null
);
create index if not exists quotas_journal_organisation on quotas_journal (organisation_id, le desc);
alter table quotas_journal enable row level security;
revoke all on quotas_journal from public, anon, authenticated;
grant select on quotas_journal to authenticated;
drop policy if exists "journal des quotas lu par l'editeur" on quotas_journal;
create policy "journal des quotas lu par l'editeur" on quotas_journal for select to authenticated using ((select est_plateforme()));

create table if not exists quotas_reservations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  famille text not null check (famille in ('agent', 'assistant', 'whatsapp', 'banque')),
  user_id uuid,
  estimation_usd numeric(10, 6) not null check (estimation_usd >= 0),
  cree_le timestamptz not null default now(),
  expire_le timestamptz not null
);
create index if not exists quotas_reservations_organisation on quotas_reservations (organisation_id, famille, cree_le);
alter table quotas_reservations enable row level security;
revoke all on quotas_reservations from public, anon, authenticated;

-- Reprise de Zwald : plafond et seuil de assistant_budget ; limites des paramètres de session s'ils sont posés (sinon vides : repli).
do $reprise$
declare
  org uuid := organisation_editrice();
  entier text;
  b assistant_budget;
  p record;
begin
  if org is null then return; end if;
  select * into b from assistant_budget where id;
  select nullif(current_setting('gestion.quota_agent_limite_jour', true), '')::integer as agent,
         nullif(current_setting('gestion.quota_assistant_limite_jour', true), '')::integer as assistant,
         nullif(current_setting('gestion.quota_wa_plafond_mois', true), '')::numeric as wa,
         nullif(current_setting('gestion.quota_ameliorations_limite_jour', true), '')::integer as ameliorations
    into p;
  insert into quotas_organisation (organisation_id, ia_plafond_mois, ia_seuil_alerte_pct, agent_limite_jour, assistant_limite_jour, wa_plafond_mois, ameliorations_limite_jour)
  values (org, coalesce(b.plafond_mois_usd, 50), coalesce(b.seuil_alerte_pct, 80), p.agent, p.assistant, p.wa, p.ameliorations)
  on conflict (organisation_id) do nothing;
  if found then
    insert into quotas_journal (organisation_id, avant, apres)
    select org, null, to_jsonb(q) - 'maj_le' - 'maj_par' - 'organisation_id' from quotas_organisation q where q.organisation_id = org;
  end if;
end
$reprise$;

-- ---- 3. Dépense et estimation ------------------------------------------------------------------------------------------------------
create or replace function assistant_cout_depuis(p_org uuid, p_depuis timestamptz) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(cout_estime_usd), 0) from assistant_journal where organisation_id = p_org and cree_le >= p_depuis
$$;
revoke all on function assistant_cout_depuis(uuid, timestamptz) from public, anon, authenticated;

-- L'ancienne signature (fonctions déjà déployées) : la dépense de l'organisation éditrice, celle dont assistant_budget est le plafond.
create or replace function assistant_cout_depuis(debut timestamptz) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select assistant_cout_depuis(organisation_editrice(), debut)
$$;
revoke all on function assistant_cout_depuis(timestamptz) from public, anon, authenticated;

-- Le plancher d'une estimation, par usage (R399-02) : un historique fait d'appels bon marché (« situer » à un centime) ne doit pas laisser
-- passer des dizaines d'appels chers (une brochure) au bord du plafond. Valeurs larges, au-dessus du coût habituel de chaque usage d'après
-- les prix tenus par les fonctions (assistant/calc.js, agent/prompt.js, banque/rapprocher.js) ; ce sont des réserves, jamais des prix.
create or replace function quota_ia_plancher(p_usage text) returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case p_usage
    when 'brochure' then 1.50
    when 'agent' then 0.50
    when 'banque_pdf' then 0.50
    when 'banque' then 0.50
    when 'whatsapp' then 0.20
    when 'situer' then 0.10
    when 'itineraire' then 0.05
    when 'repondre_itineraire' then 0.05
    when 'rediger' then 0.05
    else 0.05 end
$$;
revoke all on function quota_ia_plancher(text) from public, anon, authenticated;

-- L'estimation d'un appel : le plus cher des 50 derniers appels du même usage de l'organisation sur 30 jours, sinon de la plateforme,
-- jamais sous le plancher de l'usage. Large exprès : une réservation trop grosse refuse un peu tôt, une trop petite laisserait passer
-- plusieurs appels au bord.
drop function if exists quota_ia_estimation(uuid, text);
create or replace function quota_ia_estimation(p_org uuid, p_usage text) returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(quota_ia_plancher(p_usage), coalesce(
    (select max(c) from (select cout_estime_usd c from assistant_journal
      where organisation_id = p_org and usage = p_usage and cout_estime_usd > 0 and cree_le > quota_ia_maintenant() - interval '30 days'
      order by cree_le desc limit 50) x),
    (select max(c) from (select cout_estime_usd c from assistant_journal
      where usage = p_usage and cout_estime_usd > 0 and cree_le > quota_ia_maintenant() - interval '30 days'
      order by cree_le desc limit 50) y),
    0))
$$;
revoke all on function quota_ia_estimation(uuid, text) from public, anon, authenticated;

-- ---- 4. Qui voit les dollars --------------------------------------------------------------------------------------------------------
-- La ligne de la décision du 01.12.2026 : l'organisation éditrice voit ses dollars. Pour les réserver un jour à l'éditeur seul, remplacer
-- le corps par « select false ».
create or replace function quota_ia_dollars_organisation(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p_org is not null and p_org = organisation_editrice()
$$;
revoke all on function quota_ia_dollars_organisation(uuid) from public, anon;
-- Lue par la politique du journal, donc avec les droits de la session : elle ne dit que « cette organisation est l'éditrice ».
grant execute on function quota_ia_dollars_organisation(uuid) to authenticated;

-- Le compte connecté voit-il les dollars de son organisation : l'éditeur toujours ; sinon un administrateur (général, ou rôle qui règle et
-- lit le journal) d'une organisation que quota_ia_dollars_organisation() autorise. Même garde que assistant_budget_etat() (156).
create or replace function quota_ia_voit_dollars() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select est_plateforme()
    or (quota_ia_dollars_organisation(mon_organisation())
        and (est_super_admin() or exists (select 1 from entites e where e.organisation_id = mon_organisation() and a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))))
$$;
-- Appelée seulement par les fonctions security definer ci-dessous (quota_ia_etat, assistant_journal_lignes) : fermée aux sessions.
revoke all on function quota_ia_voit_dollars() from public, anon, authenticated;

-- Le contact affiché quand le quota est atteint : celui que l'éditeur a posé pour les options (plateforme_reglages, migration 162).
create or replace function quota_ia_contact() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select valeur from plateforme_reglages where cle = 'contact_options'
$$;
revoke all on function quota_ia_contact() from public, anon, authenticated;

-- ---- 5. Le contrôle avant chaque appel (clé de service) -----------------------------------------------------------------------------
-- p_wa_repli : le sous-plafond WhatsApp du secret, lu par la fonction tant que la colonne est vide (repli retiré par la 232).
-- Rend { ok, raison?, reservation?, cout, plafond, seuil, pct, reprise, dollars, contact } ; raison : option_inactive, quota_non_regle,
-- quota_atteint, plafond_whatsapp. Les dollars ne quittent la base que vers la fonction, qui ne les montre qu'à qui les voit.
-- p_usage : l'usage précis de l'appel (brochure, situer…) pour l'estimation ; sans lui, l'usage principal du genre.
-- en_vol_personne : les réservations en cours de la personne pour ce genre, celle-ci comprise (la fonction l'ajoute à sa limite du jour).
drop function if exists quota_ia_reserver(uuid, text, uuid, numeric);
create or replace function quota_ia_reserver(p_org uuid, p_famille text, p_user uuid default null, p_wa_repli numeric default null, p_usage text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  q quotas_organisation;
  maintenant timestamptz := quota_ia_maintenant();
  debut timestamptz;
  cout numeric;
  en_vol numeric;
  estimation numeric;
  wa numeric;
  r uuid;
  base jsonb;
begin
  if p_famille not in ('agent', 'assistant', 'whatsapp', 'banque') then raise exception 'genre d''appel inconnu' using errcode = '22023'; end if;
  -- La Banque a sa propre option (migration 200) ; son IA puise dans le même quota que l'Assistant.
  if p_org is null or not option_active(p_org, case when p_famille = 'banque' then 'banque' else 'assistant' end) then
    return jsonb_build_object('ok', false, 'raison', 'option_inactive', 'option', case when p_famille = 'banque' then 'banque' else 'assistant' end);
  end if;
  -- Le verrou : la ligne du quota de l'organisation, tenue jusqu'à la fin de la transaction de cet appel.
  select * into q from quotas_organisation where organisation_id = p_org for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'quota_non_regle', 'contact', quota_ia_contact()); end if;
  delete from quotas_reservations where organisation_id = p_org and expire_le <= maintenant;
  debut := quota_ia_debut_mois(p_org, maintenant);
  cout := assistant_cout_depuis(p_org, debut);
  select coalesce(sum(estimation_usd), 0) into en_vol from quotas_reservations where organisation_id = p_org;
  base := jsonb_build_object('cout', round(cout, 6), 'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'pct', case when q.ia_plafond_mois > 0 then floor(cout / q.ia_plafond_mois * 100)::int else 100 end,
    'reprise', quota_ia_reprise(p_org, maintenant), 'dollars', quota_ia_dollars_organisation(p_org));
  if cout + en_vol >= q.ia_plafond_mois then
    return base || jsonb_build_object('ok', false, 'raison', 'quota_atteint', 'contact', quota_ia_contact());
  end if;
  if p_famille = 'whatsapp' then
    wa := coalesce(q.wa_plafond_mois, p_wa_repli);
    if wa is not null and (select coalesce(sum(cout_estime_usd), 0) from assistant_journal where organisation_id = p_org and usage = 'whatsapp' and cree_le >= debut)
         + (select coalesce(sum(estimation_usd), 0) from quotas_reservations where organisation_id = p_org and famille = 'whatsapp') >= wa then
      return base || jsonb_build_object('ok', false, 'raison', 'plafond_whatsapp');
    end if;
  end if;
  estimation := quota_ia_estimation(p_org, coalesce(p_usage, case p_famille when 'assistant' then 'lire' else p_famille end));
  insert into quotas_reservations (organisation_id, famille, user_id, estimation_usd, cree_le, expire_le)
  values (p_org, p_famille, p_user, estimation, maintenant, maintenant + interval '10 minutes') returning id into r;
  return base || jsonb_build_object('ok', true, 'reservation', r, 'en_vol_personne',
    (select count(*) from quotas_reservations where organisation_id = p_org and famille = p_famille and user_id is not distinct from p_user));
end
$$;
revoke all on function quota_ia_reserver(uuid, text, uuid, numeric, text) from public, anon, authenticated;

-- Une réservation rendue sans appel (refus d'une limite du jour, panne avant le modèle).
create or replace function quota_ia_liberer(p_reservation uuid) returns void language sql volatile security definer set search_path = public, pg_temp as $$
  delete from quotas_reservations where id = p_reservation
$$;
revoke all on function quota_ia_liberer(uuid) from public, anon, authenticated;

-- La ligne du journal d'un appel arrive : sa réservation (la plus ancienne du même genre, de la même personne hors WhatsApp) disparaît,
-- son vrai coût la remplace dans la dépense.
create or replace function quota_ia_journal_arrive() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from quotas_reservations where id = (
    select r.id from quotas_reservations r
    where r.organisation_id = new.organisation_id and r.famille = quota_ia_famille(new.usage)
      and (r.famille = 'whatsapp' or r.user_id is not distinct from new.user_id)
    order by r.cree_le limit 1);
  return null;
end
$$;
revoke all on function quota_ia_journal_arrive() from public, anon, authenticated;
drop trigger if exists quota_ia_journal_arrive on assistant_journal;
create trigger quota_ia_journal_arrive after insert on assistant_journal for each row execute function quota_ia_journal_arrive();

-- Les réglages d'une organisation pour une fonction (clé de service) : limites, sous-plafond, option, et l'état du mois.
create or replace function quota_ia_lire(p_org uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'regle', q.organisation_id is not null,
    'option', option_active(p_org, 'assistant'),
    'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'agent_limite_jour', q.agent_limite_jour, 'assistant_limite_jour', q.assistant_limite_jour,
    'wa_plafond_mois', q.wa_plafond_mois, 'ameliorations_limite_jour', q.ameliorations_limite_jour,
    'cout', assistant_cout_depuis(p_org, quota_ia_debut_mois(p_org, quota_ia_maintenant())),
    'reprise', quota_ia_reprise(p_org, quota_ia_maintenant()),
    'mois', quota_ia_mois(p_org, quota_ia_maintenant()),
    'dollars', quota_ia_dollars_organisation(p_org),
    'contact', quota_ia_contact())
  from (select p_org) x left join quotas_organisation q on q.organisation_id = p_org
$$;
revoke all on function quota_ia_lire(uuid) from public, anon, authenticated;

-- Le bilan de toutes les organisations avec une option qui consomme le quota (« assistant » ou « banque », R399-04) et un quota, pour
-- les alertes (fonction rappels, clé de service).
create or replace function quota_ia_bilan() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'organisation_id', o.id, 'nom', o.nom, 'editrice', o.id = organisation_editrice(), 'dollars', quota_ia_dollars_organisation(o.id),
    'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'cout', assistant_cout_depuis(o.id, quota_ia_debut_mois(o.id, quota_ia_maintenant())),
    'mois', quota_ia_mois(o.id, quota_ia_maintenant()), 'reprise', quota_ia_reprise(o.id, quota_ia_maintenant())) order by o.created_at, o.id), '[]'::jsonb)
  from organisations o join quotas_organisation q on q.organisation_id = o.id
  where option_active(o.id, 'assistant') or option_active(o.id, 'banque')
$$;
revoke all on function quota_ia_bilan() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function quota_ia_reserver(uuid, text, uuid, numeric, text), quota_ia_liberer(uuid), quota_ia_lire(uuid), quota_ia_bilan(), assistant_cout_depuis(uuid, timestamptz), assistant_cout_depuis(timestamptz) to service_role';
  end if;
end
$$;

-- ---- 6. Les écrans ---------------------------------------------------------------------------------------------------------------
-- Ce que voit un membre de l'organisation (Suivi de l'assistant, bandeau) : pourcentage, seuil, date de remise à zéro, demandes du mois.
-- L'éditeur lit celui de sa propre organisation. Un compte sans entreprise de son organisation (compte partenaire) : null ; anon : refusé. Les dollars seulement pour qui les voit.
create or replace function quota_ia_etat() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  q quotas_organisation;
  maintenant timestamptz := quota_ia_maintenant();
  debut timestamptz;
  cout numeric;
  pct int;
  sortie jsonb;
begin
  if org is null or not (est_plateforme() or est_super_admin() or exists (select 1 from membres m join entites e on e.id = m.entite_id where m.user_id = auth.uid() and e.organisation_id = org)) then
    return null;
  end if;
  select * into q from quotas_organisation where organisation_id = org;
  debut := quota_ia_debut_mois(org, maintenant);
  cout := assistant_cout_depuis(org, debut);
  pct := case when q.organisation_id is null then null when q.ia_plafond_mois > 0 then floor(cout / q.ia_plafond_mois * 100)::int else 100 end;
  sortie := jsonb_build_object(
    'option', option_active(org, 'assistant') or option_active(org, 'banque'), 'regle', q.organisation_id is not null,
    'pct', pct, 'seuil', q.ia_seuil_alerte_pct, 'alerte', pct >= q.ia_seuil_alerte_pct, 'atteint', q.organisation_id is not null and cout >= q.ia_plafond_mois,
    'reprise', quota_ia_reprise(org, maintenant), 'debut', debut,
    'demandes', (select count(*) from assistant_journal where organisation_id = org and cree_le >= debut),
    'contact', quota_ia_contact(), 'dollars', false);
  if quota_ia_voit_dollars() then
    sortie := sortie || jsonb_build_object('dollars', true, 'cout', round(cout, 6), 'plafond', q.ia_plafond_mois, 'peut_regler', est_plateforme());
  end if;
  return sortie;
end
$$;
revoke all on function quota_ia_etat() from public, anon;
grant execute on function quota_ia_etat() to authenticated;

-- Le journal lu par l'écran (Suivi de l'assistant) : les lignes que la politique du journal laisse lire (les siennes, ou celles d'une
-- entreprise dont on lit le journal), dans son organisation. Le coût seulement pour qui voit les dollars (sinon null) ; jamais le modèle
-- ni les jetons.
create or replace function assistant_journal_lignes(p_entites uuid[], p_depuis timestamptz)
returns table (cree_le timestamptz, user_id uuid, entite_id uuid, usage text, statut text, cout_estime_usd numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select j.cree_le, j.user_id, j.entite_id, j.usage, j.statut, case when quota_ia_voit_dollars() then j.cout_estime_usd end
  from assistant_journal j
  where j.entite_id = any (p_entites) and j.cree_le >= p_depuis
    and (j.user_id = auth.uid() or a_permission(j.entite_id, 'journal.voir'))
    and j.organisation_id = mon_organisation()
  order by j.cree_le
  limit 50000
$$;
revoke all on function assistant_journal_lignes(uuid[], timestamptz) from public, anon;
grant execute on function assistant_journal_lignes(uuid[], timestamptz) to authenticated;

-- La table elle-même (coût, modèle, jetons) ne se lit plus avec une session que dans une organisation qui voit ses dollars (Zwald, tant
-- que la question ouverte n'est pas tranchée) : l'écran d'avant de Zwald continue de la lire, une agence passe par assistant_journal_lignes().
drop policy if exists "journal lu si dollars" on assistant_journal;
create policy "journal lu si dollars" on assistant_journal as restrictive for select to authenticated
  using ((select quota_ia_dollars_organisation(mon_organisation())));

-- L'éditeur : chaque organisation, son option, son quota et sa dépense du mois en dollars.
create or replace function quota_ia_organisations() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'organisation_id', o.id, 'nom', o.nom, 'fuseau', o.fuseau, 'option', option_active(o.id, 'assistant'), 'editrice', o.id = organisation_editrice(),
    'regle', q.organisation_id is not null, 'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'agent_limite_jour', q.agent_limite_jour, 'assistant_limite_jour', q.assistant_limite_jour,
    'wa_plafond_mois', q.wa_plafond_mois, 'ameliorations_limite_jour', q.ameliorations_limite_jour,
    'cout', assistant_cout_depuis(o.id, quota_ia_debut_mois(o.id, quota_ia_maintenant())),
    'demandes', (select count(*) from assistant_journal j where j.organisation_id = o.id and j.cree_le >= quota_ia_debut_mois(o.id, quota_ia_maintenant())),
    'reprise', quota_ia_reprise(o.id, quota_ia_maintenant()), 'maj_le', q.maj_le) order by o.created_at, o.id), '[]'::jsonb)
    from organisations o left join quotas_organisation q on q.organisation_id = o.id);
end
$$;
revoke all on function quota_ia_organisations() from public, anon;
grant execute on function quota_ia_organisations() to authenticated;

-- L'éditeur : le crédit du fournisseur d'IA refusé (statut « credit_epuise » du journal) dans les dernières 24 heures, toutes organisations.
create or replace function quota_ia_fournisseur() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  return jsonb_build_object('credit_epuise_le',
    (select max(cree_le) from assistant_journal where statut = 'credit_epuise' and cree_le > quota_ia_maintenant() - interval '24 hours'));
end
$$;
revoke all on function quota_ia_fournisseur() from public, anon;
grant execute on function quota_ia_fournisseur() to authenticated;

-- L'éditeur règle le quota d'une organisation (clés absentes : inchangées ; null explicite : vide, donc repli). Journal avant et après.
-- Pour l'organisation éditrice, assistant_budget suit (l'ancien code le lit encore jusqu'à la 232).
create or replace function regler_quota_organisation(p_org uuid, p_reglage jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  avant quotas_organisation;
  apres quotas_organisation;
  cles text[] := array['ia_plafond_mois', 'ia_seuil_alerte_pct', 'agent_limite_jour', 'assistant_limite_jour', 'wa_plafond_mois', 'ameliorations_limite_jour'];
  k text;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_reglage is null or jsonb_typeof(p_reglage) <> 'object' then raise exception 'Réglage manquant' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_reglage) loop
    if not k = any (cles) then raise exception 'Réglage inconnu : %', k using errcode = '22023'; end if;
  end loop;
  if not exists (select 1 from organisations where id = p_org) then raise exception 'Organisation inconnue' using errcode = '22023'; end if;
  select * into avant from quotas_organisation where organisation_id = p_org for update;
  if avant.organisation_id is null and not (p_reglage ? 'ia_plafond_mois') then raise exception 'Plafond du mois à donner' using errcode = '22023'; end if;
  insert into quotas_organisation as q (organisation_id, ia_plafond_mois, ia_seuil_alerte_pct, agent_limite_jour, assistant_limite_jour, wa_plafond_mois, ameliorations_limite_jour, maj_par)
  -- Une clé absente garde la valeur d'avant dès la ligne proposée (les contraintes « not null » s'y appliquent avant le « on conflict »).
  values (p_org, coalesce((p_reglage ->> 'ia_plafond_mois')::numeric, avant.ia_plafond_mois), coalesce((p_reglage ->> 'ia_seuil_alerte_pct')::smallint, avant.ia_seuil_alerte_pct, 80),
          (p_reglage ->> 'agent_limite_jour')::integer, (p_reglage ->> 'assistant_limite_jour')::integer,
          (p_reglage ->> 'wa_plafond_mois')::numeric, (p_reglage ->> 'ameliorations_limite_jour')::integer, auth.uid())
  on conflict (organisation_id) do update set
    ia_plafond_mois = case when p_reglage ? 'ia_plafond_mois' then excluded.ia_plafond_mois else q.ia_plafond_mois end,
    ia_seuil_alerte_pct = case when p_reglage ? 'ia_seuil_alerte_pct' then excluded.ia_seuil_alerte_pct else q.ia_seuil_alerte_pct end,
    agent_limite_jour = case when p_reglage ? 'agent_limite_jour' then excluded.agent_limite_jour else q.agent_limite_jour end,
    assistant_limite_jour = case when p_reglage ? 'assistant_limite_jour' then excluded.assistant_limite_jour else q.assistant_limite_jour end,
    wa_plafond_mois = case when p_reglage ? 'wa_plafond_mois' then excluded.wa_plafond_mois else q.wa_plafond_mois end,
    ameliorations_limite_jour = case when p_reglage ? 'ameliorations_limite_jour' then excluded.ameliorations_limite_jour else q.ameliorations_limite_jour end,
    maj_le = excluded.maj_le, maj_par = excluded.maj_par
  returning * into apres;
  insert into quotas_journal (organisation_id, par, avant, apres)
  values (p_org, auth.uid(), case when avant.organisation_id is null then null else to_jsonb(avant) - 'maj_le' - 'maj_par' - 'organisation_id' end,
          to_jsonb(apres) - 'maj_le' - 'maj_par' - 'organisation_id');
  if p_org = organisation_editrice() and apres.ia_plafond_mois >= 1 then
    update assistant_budget set plafond_mois_usd = apres.ia_plafond_mois, seuil_alerte_pct = apres.ia_seuil_alerte_pct, maj_par = auth.uid() where id;
  end if;
  return to_jsonb(apres) - 'maj_par';
end
$$;
revoke all on function regler_quota_organisation(uuid, jsonb) from public, anon;
grant execute on function regler_quota_organisation(uuid, jsonb) to authenticated;

-- ---- 7. Les fonctions d'avant, tolérées jusqu'à la 232 ----------------------------------------------------------------------------
-- Même garde que la 156. Le mois dans le fuseau de l'organisation éditrice (Asia/Bangkok chez Zwald : rien ne change), le plafond et le
-- seuil de sa ligne de quota.
create or replace function assistant_budget_etat() returns json language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := organisation_editrice();
  debut timestamptz := quota_ia_debut_mois(organisation_editrice(), quota_ia_maintenant());
  q quotas_organisation;
  b assistant_budget;
begin
  if not (
    est_plateforme()
    or (mon_organisation() = organisation_editrice()
        and (est_super_admin() or exists (select 1 from entites e where a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))))
  ) then
    return null;
  end if;
  select * into q from quotas_organisation where organisation_id = org;
  select * into b from assistant_budget where id;
  return json_build_object(
    'cout_mois', assistant_cout_depuis(org, debut),
    'plafond', coalesce(q.ia_plafond_mois, b.plafond_mois_usd, 50),
    'seuil', coalesce(q.ia_seuil_alerte_pct, b.seuil_alerte_pct, 80),
    'debut', debut,
    'peut_regler', est_plateforme() or est_super_admin()
  );
end
$$;
revoke all on function assistant_budget_etat() from public, anon;
grant execute on function assistant_budget_etat() to authenticated;

create or replace function regler_plafond_assistant(plafond numeric, seuil smallint default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := organisation_editrice();
  avant quotas_organisation;
  apres quotas_organisation;
begin
  if not (est_plateforme() or (est_super_admin() and mon_organisation() = organisation_editrice())) then
    raise exception 'réservé à l''administratrice générale' using errcode = '42501';
  end if;
  insert into assistant_budget (id, plafond_mois_usd, seuil_alerte_pct, maj_le, maj_par)
  values (true, plafond, coalesce(seuil, 80), now(), auth.uid())
  on conflict (id) do update set plafond_mois_usd = excluded.plafond_mois_usd, seuil_alerte_pct = coalesce(seuil, assistant_budget.seuil_alerte_pct), maj_le = now(), maj_par = auth.uid();
  if org is null then return; end if;
  select * into avant from quotas_organisation where organisation_id = org for update;
  insert into quotas_organisation as q (organisation_id, ia_plafond_mois, ia_seuil_alerte_pct, maj_par)
  select org, b.plafond_mois_usd, b.seuil_alerte_pct, auth.uid() from assistant_budget b where b.id
  on conflict (organisation_id) do update set ia_plafond_mois = excluded.ia_plafond_mois, ia_seuil_alerte_pct = excluded.ia_seuil_alerte_pct,
    maj_le = excluded.maj_le, maj_par = excluded.maj_par
  returning * into apres;
  insert into quotas_journal (organisation_id, par, avant, apres)
  values (org, auth.uid(), case when avant.organisation_id is null then null else to_jsonb(avant) - 'maj_le' - 'maj_par' - 'organisation_id' end,
          to_jsonb(apres) - 'maj_le' - 'maj_par' - 'organisation_id');
end
$$;
revoke all on function regler_plafond_assistant(numeric, smallint) from public, anon;
grant execute on function regler_plafond_assistant(numeric, smallint) to authenticated;

commit;
