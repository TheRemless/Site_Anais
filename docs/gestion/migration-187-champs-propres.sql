-- Gestion : migration 187 (29.11.2026), champs propres à l'agence (constat AU-07 de l'audit produit).
-- Une organisation ajoute ses champs sur la fiche client, le dossier et la réservation : texte, nombre, date, oui ou non, liste de choix.
-- À exécuter une seule fois, après la migration 186, avant l'outil du même commit. Idempotente. Ne modifie aucune donnée existante.
-- Retour en arrière : retour-187-champs-propres.sql (garde les définitions et les valeurs, inertes).
--
-- Stockage :
--   * champs_definitions : une ligne par champ et par organisation (libellé, type, choix, ordre, obligatoire, imprimé ou non, masqué le).
--   * clients.champs, dossiers.champs, reservations.champs : les valeurs, un objet jsonb { cle: valeur }, vide par défaut.
-- Règles tenues par la base :
--   * seule l'administratrice de l'organisation (est_super_admin) crée, modifie, masque ou restaure un champ ; tout membre les lit ;
--   * 20 champs actifs au plus par objet et 40 en tout, masqués compris ; 50 choix au plus par liste ;
--   * la clé, le type et l'objet d'un champ ne changent plus après sa création (les valeurs déjà saisies resteraient fausses) ;
--   * une valeur écrite depuis l'application est contrôlée contre sa définition : type, choix, longueur ; un champ obligatoire est exigé dès que
--     l'écriture touche aux champs (une fiche créée par WhatsApp ou l'Assistant, sans champs, passe et montre « à compléter ») ;
--   * supprimer un champ le masque : ses valeurs restent en base, ne se modifient plus et reviennent à la restauration. Les effacer passe par
--     purger_champ, que l'écran ne propose qu'après confirmation écrite.
-- Une organisation sans définition (Zwald) : aucune colonne lue par ses écrans ne change, tous ses champs restent « {} ».
begin;

create table if not exists champs_definitions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  organisation_id uuid not null default mon_organisation() references organisations (id) on delete cascade,
  objet text not null check (objet in ('client', 'dossier', 'reservation')),
  cle text not null check (cle ~ '^[a-z][a-z0-9_]{0,39}$'),
  libelle text not null check (length(btrim(libelle)) between 1 and 60),
  type text not null check (type in ('texte', 'nombre', 'date', 'oui_non', 'liste')),
  choix text[] not null default '{}' check (cardinality(choix) <= 50),
  ordre integer not null default 0 check (ordre between 0 and 1000),
  obligatoire boolean not null default false,
  sur_documents boolean not null default false,
  masque_le timestamptz,
  cree_par uuid default auth.uid(),
  unique (organisation_id, objet, cle)
);
create index if not exists champs_definitions_org on champs_definitions (organisation_id, objet);
alter table champs_definitions enable row level security;
revoke all on champs_definitions from anon, authenticated;
grant select, insert, update on champs_definitions to authenticated;

drop policy if exists "lire les champs de son organisation" on champs_definitions;
create policy "lire les champs de son organisation" on champs_definitions for select to authenticated using (organisation_id = mon_organisation());
drop policy if exists "créer un champ" on champs_definitions;
create policy "créer un champ" on champs_definitions for insert to authenticated with check (est_super_admin() and organisation_id = mon_organisation());
drop policy if exists "régler un champ" on champs_definitions;
create policy "régler un champ" on champs_definitions for update to authenticated
  using (est_super_admin() and organisation_id = mon_organisation())
  with check (est_super_admin() and organisation_id = mon_organisation());

-- Contrôle d'une définition : plafonds, choix d'une liste, clé et type figés.
create or replace function controler_champ_definition() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  actifs integer;
  total integer;
  c text;
begin
  if tg_op = 'UPDATE' then
    if new.cle is distinct from old.cle or new.type is distinct from old.type or new.objet is distinct from old.objet or new.organisation_id is distinct from old.organisation_id then
      raise exception 'La clé, le type et la fiche d''un champ ne changent plus après sa création : créez un autre champ.' using errcode = '22023';
    end if;
    new.updated_at := clock_timestamp();
  end if;
  new.libelle := btrim(new.libelle);
  if new.type = 'liste' then
    if cardinality(new.choix) = 0 then raise exception 'Une liste a au moins un choix.' using errcode = '22023'; end if;
    foreach c in array new.choix loop
      if c is null or length(btrim(c)) not between 1 and 80 or c <> btrim(c) then raise exception 'Chaque choix fait de 1 à 80 caractères, sans espace au bout.' using errcode = '22023'; end if;
    end loop;
    if (select count(distinct lower(x)) from unnest(new.choix) x) <> cardinality(new.choix) then raise exception 'Deux choix de la liste sont identiques.' using errcode = '22023'; end if;
  elsif cardinality(new.choix) > 0 then
    raise exception 'Seule une liste a des choix.' using errcode = '22023';
  end if;
  if new.masque_le is null and (tg_op = 'INSERT' or old.masque_le is not null) then
    select count(*) filter (where masque_le is null), count(*) into actifs, total from champs_definitions
      where organisation_id = new.organisation_id and objet = new.objet and id <> new.id;
    if actifs >= 20 then raise exception 'Vingt champs actifs au plus sur une même fiche.' using errcode = '22023'; end if;
    if tg_op = 'INSERT' and total >= 40 then raise exception 'Quarante champs au plus sur une même fiche, masqués compris : effacez un champ masqué.' using errcode = '22023'; end if;
  end if;
  return new;
end
$$;
drop trigger if exists controler_champ_definition on champs_definitions;
create trigger controler_champ_definition before insert or update on champs_definitions for each row execute function controler_champ_definition();

-- Erreur d'une valeur pour un type donné (null si la valeur est bonne). Une valeur nulle vaut « vide » et passe toujours.
create or replace function erreur_champ(p_type text, p_choix text[], p_valeur jsonb) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  t text;
  d date;
begin
  if p_valeur is null or jsonb_typeof(p_valeur) = 'null' then return null; end if;
  if p_type = 'texte' then
    if jsonb_typeof(p_valeur) <> 'string' then return 'texte attendu'; end if;
    if length(p_valeur #>> '{}') > 500 then return 'texte de plus de 500 caractères'; end if;
  elsif p_type = 'nombre' then
    if jsonb_typeof(p_valeur) <> 'number' then return 'nombre attendu'; end if;
    if abs((p_valeur #>> '{}')::numeric) >= 1e12 then return 'nombre trop grand'; end if;
  elsif p_type = 'date' then
    t := p_valeur #>> '{}';
    if jsonb_typeof(p_valeur) <> 'string' or t !~ '^\d{4}-\d{2}-\d{2}$' then return 'date attendue (AAAA-MM-JJ)'; end if;
    begin
      d := t::date;
    exception when others then
      return 'date impossible';
    end;
    if to_char(d, 'YYYY-MM-DD') <> t or extract(year from d) not between 1900 and 2200 then return 'date impossible'; end if;
  elsif p_type = 'oui_non' then
    if jsonb_typeof(p_valeur) <> 'boolean' then return 'oui ou non attendu'; end if;
  elsif p_type = 'liste' then
    if jsonb_typeof(p_valeur) <> 'string' or not ((p_valeur #>> '{}') = any (p_choix)) then return 'valeur absente de la liste'; end if;
  else
    return 'type inconnu';
  end if;
  return null;
end
$$;

-- Une valeur « remplie » pour un champ obligatoire : non nulle, et pas une chaîne vide.
create or replace function champ_rempli(p_valeur jsonb) returns boolean language sql immutable as $$
  select p_valeur is not null and jsonb_typeof(p_valeur) <> 'null' and not (jsonb_typeof(p_valeur) = 'string' and btrim(p_valeur #>> '{}') = '')
$$;

-- Les valeurs : un objet jsonb par ligne, 16 ko au plus.
alter table clients add column if not exists champs jsonb not null default '{}';
alter table dossiers add column if not exists champs jsonb not null default '{}';
alter table reservations add column if not exists champs jsonb not null default '{}';
do $$
declare t text;
begin
  foreach t in array array['clients', 'dossiers', 'reservations'] loop
    if not exists (select 1 from pg_constraint where conname = t || '_champs_objet' and conrelid = ('public.' || t)::regclass) then
      execute format('alter table %I add constraint %I check (jsonb_typeof(champs) = ''object'' and pg_column_size(champs) <= 16384)', t, t || '_champs_objet');
    end if;
  end loop;
end
$$;

-- Contrôle des valeurs écrites. Depuis l'application (rôles authenticated et anon) : chaque clé changée a sa définition active dans l'organisation
-- de la ligne, sa valeur correspond au type ; une valeur d'un champ masqué ne change plus ; les champs obligatoires sont remplis quand l'écriture
-- touche aux champs. Les fonctions de la base (import, fusion, restauration, purge) passent sous leur propre contrôle.
create or replace function controler_champs() returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  o text := case tg_table_name when 'clients' then 'client' when 'dossiers' then 'dossier' else 'reservation' end;
  org uuid := organisation_de(new.entite_id);
  ancien jsonb := case when tg_op = 'UPDATE' then coalesce(old.champs, '{}'::jsonb) else '{}'::jsonb end;
  -- Une ligne restaurée d'une sauvegarde (insérée avec sa date de création d'origine) : la valeur d'un champ masqué depuis est reprise,
  -- et un champ devenu obligatoire depuis peut manquer (la fiche le montre « à compléter », comme une fiche créée par WhatsApp). Chaque
  -- clé doit toujours avoir une définition dans l'organisation et chaque valeur le bon type (relecture R388-08) : une vieille date de
  -- création n'ouvre ni clé inventée ni objet imbriqué.
  restauree boolean := tg_op = 'INSERT' and new.created_at < now() - interval '1 minute';
  k text;
  v jsonb;
  d record;
  e text;
  jour date;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'UPDATE' and new.champs is not distinct from old.champs then return new; end if;
  for k, v in select * from jsonb_each(new.champs) loop
    continue when ancien -> k is not distinct from v;
    select * into d from champs_definitions where organisation_id = org and objet = o and cle = k;
    if not found then raise exception 'Champ inconnu « % » pour cette fiche.', k using errcode = '22023'; end if;
    if d.masque_le is not null and not restauree then raise exception 'Le champ « % » est supprimé : restaurez-le pour modifier sa valeur.', d.libelle using errcode = '22023'; end if;
    -- Même règle que erreur_champ(), écrite ici : ce déclencheur tourne avec les droits de la personne, et les outils de contrôle
    -- restent fermés aux comptes (garde-fou G3). verif-champs éprouve les deux.
    e := null;
    if jsonb_typeof(v) <> 'null' then
      if d.type = 'texte' then
        e := case when jsonb_typeof(v) <> 'string' then 'texte attendu' when length(v #>> '{}') > 500 then 'texte de plus de 500 caractères' end;
      elsif d.type = 'nombre' then
        e := case when jsonb_typeof(v) <> 'number' then 'nombre attendu' when abs((v #>> '{}')::numeric) >= 1e12 then 'nombre trop grand' end;
      elsif d.type = 'date' then
        if jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then
          e := 'date attendue (AAAA-MM-JJ)';
        else
          begin
            jour := (v #>> '{}')::date;
            if to_char(jour, 'YYYY-MM-DD') <> (v #>> '{}') or extract(year from jour) not between 1900 and 2200 then e := 'date impossible'; end if;
          exception when others then
            e := 'date impossible';
          end;
        end if;
      elsif d.type = 'oui_non' then
        e := case when jsonb_typeof(v) <> 'boolean' then 'oui ou non attendu' end;
      elsif d.type = 'liste' then
        e := case when jsonb_typeof(v) <> 'string' or not ((v #>> '{}') = any (d.choix)) then 'valeur absente de la liste' end;
      else
        e := 'type inconnu';
      end if;
    end if;
    if e is not null then raise exception 'Champ « % » : %.', d.libelle, e using errcode = '22023'; end if;
  end loop;
  -- Une clé retirée de l'objet : seulement celle d'un champ actif (vider la valeur). Celle d'un champ masqué reste.
  for k in select jsonb_object_keys(ancien) loop
    if not new.champs ? k and exists (select 1 from champs_definitions where organisation_id = org and objet = o and cle = k and masque_le is not null) then
      raise exception 'La valeur d''un champ supprimé reste gardée : elle ne s''efface pas ici.' using errcode = '22023';
    end if;
  end loop;
  if not restauree and (tg_op = 'UPDATE' or new.champs <> '{}'::jsonb) then
    for d in select * from champs_definitions where organisation_id = org and objet = o and obligatoire and masque_le is null loop
      if not (new.champs ? d.cle and jsonb_typeof(new.champs -> d.cle) <> 'null' and not (jsonb_typeof(new.champs -> d.cle) = 'string' and btrim(new.champs ->> d.cle) = '')) then raise exception 'Champ obligatoire : « % ».', d.libelle using errcode = '22023'; end if;
    end loop;
  end if;
  return new;
end
$$;
drop trigger if exists controler_champs on clients;
create trigger controler_champs before insert or update of champs on clients for each row execute function controler_champs();
drop trigger if exists controler_champs on dossiers;
create trigger controler_champs before insert or update of champs on dossiers for each row execute function controler_champs();
drop trigger if exists controler_champs on reservations;
create trigger controler_champs before insert or update of champs on reservations for each row execute function controler_champs();

-- Effacer pour de bon un champ masqué et toutes ses valeurs. L'écran le demande après une confirmation écrite. Rend le nombre de fiches touchées.
create or replace function purger_champ(p_id uuid) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d record;
  n integer := 0;
  m integer;
  t text;
begin
  select * into d from champs_definitions where id = p_id for update;
  if not found or not est_super_admin() or d.organisation_id is distinct from mon_organisation() then
    raise exception 'Réservé à l''administratrice de l''organisation.' using errcode = '42501';
  end if;
  if d.masque_le is null then raise exception 'Supprimez d''abord le champ : il est masqué, puis seulement effacé.' using errcode = '22023'; end if;
  t := case d.objet when 'client' then 'clients' when 'dossier' then 'dossiers' else 'reservations' end;
  execute format('update %I x set champs = x.champs - $1 where x.champs ? $1 and x.entite_id in (select id from entites where organisation_id = $2)', t) using d.cle, d.organisation_id;
  get diagnostics m = row_count;
  n := n + m;
  delete from champs_definitions where id = p_id;
  return n;
end
$$;
revoke all on function purger_champ(uuid) from public, anon;
grant execute on function purger_champ(uuid) to authenticated;
-- Outils de contrôle, appelés seulement par les fonctions de la base : fermés aux comptes (garde-fou G3).
revoke all on function erreur_champ(text, text[], jsonb), champ_rempli(jsonb) from public, anon, authenticated;

commit;
