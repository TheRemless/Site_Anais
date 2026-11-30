-- Gestion : migration 188 (29.11.2026), suivi et annulation des imports de tableurs (constat AU-02 de l'audit produit).
-- À exécuter une seule fois, après la migration 187, avant la 189 et avant l'outil du même commit. Idempotente. Ne modifie aucune donnée existante.
-- Retour en arrière : retour-188-imports.sql (après retour-189-importer.sql).
--
-- Tables :
--   * imports : un import d'un fichier dans une entreprise (qui, quand, quel objet, nom et empreinte du fichier, décomptes, état) ;
--   * imports_lignes : le sort de chaque ligne du fichier (créée, doublon, erreur, retirée), sa clé d'import et la fiche créée avec sa
--     version (updated_at) au moment de la création. Rien des données du client n'y est recopié : seuls les prix nets d'un tarif, pour savoir
--     à l'annulation s'ils ont été changés depuis ;
--   * imports_correspondances : la correspondance colonne du fichier → champ de l'outil, retenue par organisation et par objet.
-- Rien ne s'écrit dans ces tables en direct depuis l'application : seulement par les fonctions ci-dessous et celles de la 189, qui
-- vérifient l'organisation, l'entreprise et la permission de la personne connectée (auth.uid()).
-- Plafonds : 10 000 lignes par import, 500 lignes par envoi (189), 300 colonnes retenues par correspondance.
begin;

create table if not exists imports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  entite_id uuid not null references entites (id) on delete cascade,
  objet text not null check (objet in ('clients', 'partenaires', 'tarifs')),
  fichier text not null default '' check (length(fichier) <= 200),
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  lignes integer not null check (lignes between 1 and 10000),
  statut text not null default 'en_cours' check (statut in ('en_cours', 'termine', 'annule')),
  cree_par uuid not null default auth.uid(),
  termine_le timestamptz,
  annule_le timestamptz,
  annule_par uuid,
  crees integer not null default 0,
  doublons integer not null default 0,
  erreurs integer not null default 0,
  retires integer not null default 0,
  gardes integer not null default 0
);
create index if not exists imports_entite on imports (entite_id, created_at desc);

create table if not exists imports_lignes (
  import_id uuid not null references imports (id) on delete cascade,
  numero integer not null check (numero between 1 and 10000),
  entite_id uuid not null references entites (id) on delete cascade,
  objet text not null check (objet in ('clients', 'partenaires', 'tarifs')),
  statut text not null check (statut in ('cree', 'doublon', 'erreur', 'retiree')),
  raison text not null default '' check (length(raison) <= 300),
  cle text not null check (cle ~ '^[0-9a-f]{32}$'),
  cible_id uuid,
  cible_maj timestamptz,
  valeurs jsonb not null default '{}',
  primary key (import_id, numero)
);
-- Idempotence : une même ligne (même clé) n'est créée qu'une fois par entreprise et par objet, tant que son import n'est pas annulé.
create unique index if not exists imports_lignes_cle on imports_lignes (entite_id, objet, cle) where statut = 'cree';
create index if not exists imports_lignes_cible on imports_lignes (cible_id) where cible_id is not null;

create table if not exists imports_correspondances (
  organisation_id uuid not null references organisations (id) on delete cascade,
  objet text not null check (objet in ('clients', 'partenaires', 'tarifs')),
  correspondance jsonb not null default '{}' check (jsonb_typeof(correspondance) = 'object' and pg_column_size(correspondance) <= 32768),
  updated_at timestamptz not null default now(),
  modifie_par uuid default auth.uid(),
  primary key (organisation_id, objet)
);

alter table imports enable row level security;
alter table imports_lignes enable row level security;
alter table imports_correspondances enable row level security;
revoke all on imports, imports_lignes, imports_correspondances from anon, authenticated;
grant select on imports, imports_lignes, imports_correspondances to authenticated;

-- Le droit qui ouvre un objet : lire, écrire ou supprimer des clients, ou des partenaires (les tarifs sont des prestations des partenaires).
create or replace function droit_import(p_objet text, p_action text) returns text language sql immutable as $$
  select case when p_objet = 'clients' then 'clients.' else 'partenaires.' end || p_action
$$;

drop policy if exists "lire les imports" on imports;
create policy "lire les imports" on imports for select to authenticated using (a_permission(entite_id, case when objet = 'clients' then 'clients.lire' else 'partenaires.lire' end));
drop policy if exists "lire les lignes d'import" on imports_lignes;
-- Une ligne de tarif garde les nets écrits (pour savoir à l'annulation s'ils ont changé) : elle ne se lit qu'avec le droit des nets,
-- comme prestations_nets (relecture R388-02). Une empreinte md5 ne suffirait pas : des nets de quelques chiffres se retrouvent en un instant.
create policy "lire les lignes d'import" on imports_lignes for select to authenticated
  using (a_permission(entite_id, case when objet = 'clients' then 'clients.lire' else 'partenaires.lire' end) and (objet <> 'tarifs' or a_permission(entite_id, 'partenaires.nets')));
drop policy if exists "lire les correspondances" on imports_correspondances;
create policy "lire les correspondances" on imports_correspondances for select to authenticated using (organisation_id = mon_organisation());

-- Contrôle commun : la personne connectée a le droit `p_action` sur l'objet dans cette entreprise, de sa propre organisation.
create or replace function exiger_droit_import(p_entite uuid, p_objet text, p_action text) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or p_entite is null or p_objet not in ('clients', 'partenaires', 'tarifs')
     or organisation_de(p_entite) is distinct from mon_organisation()
     or not a_permission(p_entite, droit_import(p_objet, p_action)) then
    raise exception 'Import refusé : votre rôle ne le permet pas dans cette entreprise.' using errcode = '42501';
  end if;
end
$$;

-- Commencer un import (ou reprendre celui du même fichier, de la même personne, resté en cours après une coupure). Rend son identifiant.
create or replace function commencer_import(p_entite uuid, p_objet text, p_fichier text, p_empreinte text, p_lignes integer) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  i uuid;
begin
  perform exiger_droit_import(p_entite, p_objet, 'ecrire');
  if p_lignes is null or p_lignes < 1 or p_lignes > 10000 then raise exception 'Un import compte de 1 à 10 000 lignes.' using errcode = '22023'; end if;
  if p_empreinte is null or p_empreinte !~ '^[0-9a-f]{64}$' then raise exception 'Empreinte du fichier illisible.' using errcode = '22023'; end if;
  select id into i from imports where entite_id = p_entite and objet = p_objet and empreinte = p_empreinte and cree_par = auth.uid() and statut = 'en_cours' and lignes = p_lignes
    order by created_at desc limit 1;
  if i is not null then return i; end if;
  insert into imports (entite_id, objet, fichier, empreinte, lignes) values (p_entite, p_objet, left(coalesce(p_fichier, ''), 200), p_empreinte, p_lignes) returning id into i;
  return i;
end
$$;

-- Clore un import : les décomptes viennent des lignes enregistrées par la base, jamais du navigateur.
create or replace function terminer_import(p_import uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  imp imports;
begin
  select * into imp from imports where id = p_import for update;
  if not found then raise exception 'Import introuvable.' using errcode = '42501'; end if;
  perform exiger_droit_import(imp.entite_id, imp.objet, 'ecrire');
  if imp.cree_par <> auth.uid() then raise exception 'Seule la personne qui a lancé l''import le termine.' using errcode = '42501'; end if;
  if imp.statut = 'en_cours' then
    update imports set statut = 'termine', termine_le = now(),
      crees = (select count(*) from imports_lignes where import_id = p_import and statut = 'cree'),
      doublons = (select count(*) from imports_lignes where import_id = p_import and statut = 'doublon'),
      erreurs = (select count(*) from imports_lignes where import_id = p_import and statut = 'erreur')
    where id = p_import returning * into imp;
  end if;
  return jsonb_build_object('id', imp.id, 'statut', imp.statut, 'lignes', imp.lignes, 'crees', imp.crees, 'doublons', imp.doublons, 'erreurs', imp.erreurs,
    'recues', (select count(*) from imports_lignes where import_id = p_import));
end
$$;

-- Une fiche retenue par une autre table ? Toutes les clés étrangères vers `p_table` (sur sa colonne id) sont parcourues, celles d'une
-- migration à venir comprises : une table nouvelle qui pointe vers un client, un partenaire ou un tarif est couverte sans toucher ici
-- (relecture R388-06 : conversation WhatsApp, journal des souvenirs, banque et accès portail d'un partenaire, tâche). Rend la première
-- table qui garde un lien, ou null. `p_sauf` : les tables qui appartiennent à la fiche elle-même (nets d'un tarif importé avec lui).
create or replace function fiche_liee(p_table regclass, p_id uuid, p_sauf regclass[] default '{}') returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  f record;
  x boolean;
begin
  for f in
    select c.conrelid::regclass t, a.attname col
    from pg_constraint c
    cross join lateral unnest(c.conkey, c.confkey) as k (enfant, mere)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.enfant
    join pg_attribute m on m.attrelid = c.confrelid and m.attnum = k.mere
    where c.contype = 'f' and c.confrelid = p_table and m.attname = 'id' and not (c.conrelid = any (p_sauf))
    order by c.conrelid::regclass::text, a.attname
  loop
    execute format('select exists (select 1 from %s where %I = $1)', f.t, f.col) into x using p_id;
    if x then return f.t::text; end if;
  end loop;
  return null;
end
$$;
revoke all on function fiche_liee(regclass, uuid, regclass[]) from public, anon, authenticated;
drop function if exists souvenirs_client(uuid);

-- La raison lisible d'un lien trouvé par fiche_liee.
create or replace function raison_lien(t text) returns text language sql immutable as $$
  select case t
    when 'dossiers' then 'fiche utilisée par un dossier'
    when 'agent_memoire' then 'fiche qui a des souvenirs de l''assistant'
    when 'agent_memoire_journal' then 'fiche qui a des souvenirs de l''assistant'
    when 'whatsapp_conversations' then 'fiche reliée à une conversation WhatsApp'
    when 'partenaires_prives' then 'partenaire qui a ses coordonnées de paiement'
    when 'partenaires_acces' then 'partenaire qui a un accès à son espace'
    when 'taches' then 'fiche reliée à une tâche'
    when 'reservations' then 'fiche utilisée par une réservation'
    when 'prestations' then 'partenaire qui a des tarifs, des trajets ou des réservations'
    when 'trajets' then 'partenaire qui a des tarifs, des trajets ou des réservations'
    else 'fiche reliée ailleurs (' || t || ')' end
$$;
revoke all on function raison_lien(text) from public, anon, authenticated;

-- Annuler un import : retire chaque fiche créée par lui et pas modifiée depuis (même version qu'à sa création), qui ne sert nulle part ;
-- garde les autres et dit pourquoi. Il faut le droit de supprimer l'objet dans l'entreprise. Rend { retires, gardes: [{numero, raison}] }.
-- `p_essai` : rien n'est supprimé ni noté, la réponse dit ce que l'annulation ferait (l'écran l'affiche avant la confirmation, R388-09).
drop function if exists annuler_import(uuid);
create or replace function annuler_import(p_import uuid, p_essai boolean default false) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  imp imports;
  l record;
  maj timestamptz;
  motif text;
  n_retires integer := 0;
  l_gardes jsonb := '[]';
begin
  select * into imp from imports where id = p_import for update;
  if not found then raise exception 'Import introuvable.' using errcode = '42501'; end if;
  perform exiger_droit_import(imp.entite_id, imp.objet, 'supprimer');
  if imp.statut = 'annule' then raise exception 'Cet import est déjà annulé.' using errcode = '22023'; end if;
  -- Les tarifs d'abord : un partenaire n'est retiré que sans prestation.
  for l in select * from imports_lignes where import_id = p_import and statut = 'cree' order by numero desc loop
    motif := null;
    if imp.objet = 'clients' then
      select updated_at into maj from clients where id = l.cible_id;
      if not found then motif := 'fiche déjà supprimée';
      elsif maj is distinct from l.cible_maj then motif := 'fiche modifiée depuis l''import';
      elsif exists (select 1 from dossiers where client_id = l.cible_id) then motif := 'fiche utilisée par un dossier';
      -- Un dossier encore restaurable de la corbeille garde son client (proteger_client_corbeille, migration 22) : on le dit (R388-15).
      elsif exists (select 1 from corbeille where table_name = 'dossiers' and supprime_le > now() - interval '90 days' and ligne ->> 'client_id' = l.cible_id::text) then
        motif := 'dossier dans la corbeille : restaurez-le ou videz-le d''abord';
      else
        -- Souvenirs de l'assistant (migration 186, on delete cascade), conversation WhatsApp, tâche… : la fiche reste.
        motif := raison_lien(fiche_liee('clients', l.cible_id));
      end if;
    elsif imp.objet = 'partenaires' then
      select updated_at into maj from partenaires where id = l.cible_id;
      if not found then motif := 'fiche déjà supprimée';
      elsif maj is distinct from l.cible_maj then motif := 'fiche modifiée depuis l''import';
      elsif exists (select 1 from prestations where partenaire_id = l.cible_id) or exists (select 1 from trajets where partenaire_id = l.cible_id)
         or exists (select 1 from reservations where partenaire_id = l.cible_id) or exists (select 1 from dossiers where apporteur_id = l.cible_id) then
        motif := 'partenaire qui a des tarifs, des trajets ou des réservations';
      else
        motif := raison_lien(fiche_liee('partenaires', l.cible_id));
      end if;
    else
      select updated_at into maj from prestations where id = l.cible_id;
      if not found then motif := 'tarif déjà supprimé';
      elsif maj is distinct from l.cible_maj then motif := 'tarif modifié depuis l''import';
      elsif (select jsonb_build_object('net', n.net, 'net_enfant', n.net_enfant) from prestations_nets n where n.prestation_id = l.cible_id)
            is distinct from (case when l.valeurs ? 'net' then jsonb_build_object('net', l.valeurs -> 'net', 'net_enfant', l.valeurs -> 'net_enfant') end) then
        motif := 'prix nets modifiés depuis l''import';
      elsif exists (select 1 from reservations where prestation_id = l.cible_id) then motif := 'tarif utilisé par une réservation';
      else
        motif := raison_lien(fiche_liee('prestations', l.cible_id, array['prestations_nets'::regclass]));
      end if;
    end if;
    if motif is null and not p_essai then
      begin
        if imp.objet = 'clients' then delete from clients where id = l.cible_id;
        elsif imp.objet = 'partenaires' then delete from partenaires where id = l.cible_id;
        else delete from prestations where id = l.cible_id;
        end if;
      exception when others then
        motif := 'fiche utilisée ailleurs';
      end;
    end if;
    if motif is null then
      if not p_essai then update imports_lignes set statut = 'retiree', raison = '' where import_id = p_import and numero = l.numero; end if;
      n_retires := n_retires + 1;
    else
      l_gardes := l_gardes || jsonb_build_array(jsonb_build_object('numero', l.numero, 'id', l.cible_id, 'raison', motif));
      if not p_essai then update imports_lignes set raison = left(motif, 300) where import_id = p_import and numero = l.numero; end if;
    end if;
  end loop;
  if p_essai then return jsonb_build_object('retires', n_retires, 'gardes', l_gardes, 'essai', true); end if;
  -- Les lignes gardées restent « créées » : leur clé continue d'empêcher un doublon au prochain import du même fichier.
  update imports set statut = 'annule', annule_le = now(), annule_par = auth.uid(), retires = n_retires, gardes = jsonb_array_length(l_gardes)
    where id = p_import;
  return jsonb_build_object('retires', n_retires, 'gardes', l_gardes);
end
$$;

-- Retenir la correspondance des colonnes d'un fichier (en-tête → champ de l'outil, ou « » pour ignorer), fusionnée avec la précédente.
create or replace function memoriser_correspondance(p_entite uuid, p_objet text, p_correspondance jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  k text;
  v jsonb;
  org uuid := organisation_de(p_entite);
  fusion jsonb;
begin
  perform exiger_droit_import(p_entite, p_objet, 'ecrire');
  if jsonb_typeof(p_correspondance) is distinct from 'object' then raise exception 'Correspondance illisible.' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_correspondance) loop
    if length(k) not between 1 and 200 or jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^([a-z_]{0,40}|champ:[a-z][a-z0-9_]{0,39})$' then
      raise exception 'Correspondance illisible.' using errcode = '22023';
    end if;
  end loop;
  fusion := coalesce((select correspondance from imports_correspondances where organisation_id = org and objet = p_objet), '{}'::jsonb) || p_correspondance;
  if (select count(*) from jsonb_object_keys(fusion)) > 300 then fusion := p_correspondance; end if;
  insert into imports_correspondances (organisation_id, objet, correspondance) values (org, p_objet, fusion)
  on conflict (organisation_id, objet) do update set correspondance = excluded.correspondance, updated_at = now(), modifie_par = auth.uid();
end
$$;

revoke all on function exiger_droit_import(uuid, text, text), commencer_import(uuid, text, text, text, integer), terminer_import(uuid), annuler_import(uuid, boolean), memoriser_correspondance(uuid, text, jsonb) from public, anon;
-- Contrôle interne, appelé seulement par les fonctions de la base (garde-fou G3, verif-etancheite).
revoke all on function exiger_droit_import(uuid, text, text) from authenticated;
grant execute on function commencer_import(uuid, text, text, text, integer), terminer_import(uuid), annuler_import(uuid, boolean), memoriser_correspondance(uuid, text, jsonb) to authenticated;
revoke all on function droit_import(text, text) from public, anon, authenticated;

commit;
