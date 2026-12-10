-- Gestion : migration 248, effacer une personne (client ou contact WhatsApp), file des fichiers à effacer, registre des effacements.
-- Retour en arrière : retour-248-effacer-personne.sql. Idempotente. N'efface et ne modifie aucune ligne quand on la joue ; elle note seulement, d'après le journal,
-- les dossiers déjà supprimés (dossiers_disparus, des identifiants).
-- Contrôle : verif-effacement.mjs (la carte des données personnelles est dans donnees-personnelles.json, vérifiée contre le schéma réel).
--
--   * effacer_personne(clients, conversations, distincts, essai, jeton, noms, saisi, choix) : l'administration générale seule, dans son organisation. Toujours en
--     deux temps. « essai » fait TOUT l'effacement puis l'annule et rend le compte exact avec un jeton ; l'exécution refait le même compte et s'annule d'elle-même si le
--     jeton ne correspond plus (un message vient d'arriver, une fiche a changé) ;
--   * effacer quelqu'un retire son identité, JAMAIS une pièce d'argent d'un dossier qui existe : facture émise et ses versions, paiement, net, commission due ou reçue,
--     ligne de banque. La même règle sert à la purge (section 3). L'argent encore ouvert est dit avec ses montants avant de confirmer. Un dossier que quelqu'un a SUPPRIMÉ n'est
--     plus protégé : il part en entier, paiements et factures compris (décision du propriétaire, 03.12.2026) ;
--   * la fiche devient « Personne effacée » quand une pièce la désigne encore, la facture garde ce qui y était imprimé (contenu.client_fige) ;
--   * chez les autres clients : ce qui est sûrement elle se retire, le reste est montré ligne par ligne (« mentions ») et se retire ou se garde. Rien de cela n'empêche
--     l'effacement, et ce qui reste est compté, jamais tu ;
--   * le journal garde ses événements, sans nom ni téléphone ;
--   * un effacement ne touche que ce qui est à la personne au moment où il se fait : ses numéros d'aujourd'hui, les dossiers et les conversations qui lui sont reliés. Un
--     numéro partagé, réattribué ou corrigé un jour ne désigne personne à lui seul : la conversation est une question, l'ancien numéro attend un oui ;
--   * les fichiers du stockage ne s'effacent pas en SQL (storage.protect_delete) : les siens, et eux seuls, entrent dans fichiers_a_effacer, y compris ceux d'un de ses
--     dossiers supprimé depuis longtemps. Dès ce moment aucune session ne les lit ni ne crée de lien (politique restrictive). L'écran les efface par l'API du stockage, puis fichiers_vides() vérifie ;
--   * effacements : le registre, sans nom, coordonnées ni empreinte (identifiants internes et comptes). rejouer_effacements() refait ces effacements après la
--     restauration d'une sauvegarde plus ancienne, par identifiant et jamais sur ce qui est arrivé depuis, à blanc d'abord. Fermée aux comptes.

begin;

do $$
begin
  if to_regprocedure('public.suivre_profil()') is null then raise exception 'migration 248 : jouer d''abord la migration 242'; end if;
  -- Les numéros WhatsApp par organisation : l'effacement refuse de travailler sans eux (effacer_personne_interne).
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise warning 'migration 248 : la 233 manque, aucun effacement ne sera possible avant elle'; end if;
end
$$;

-- ---- 1. Registre et file -------------------------------------------------------------------------------------------------------------------------------------
-- Sans clé étrangère : le registre survit à l'organisation effacée.
create table if not exists effacements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  genre text not null check (genre in ('personne', 'organisation')),
  fait_le timestamptz not null default now(),
  fait_par uuid,
  cibles uuid[] not null default '{}',      -- fiches (déjà supprimées comprises), conversations et demandes effacées
  distincts uuid[] not null default '{}',   -- fiches déclarées « une autre personne »
  noms_de uuid[] not null default '{}',     -- conversations, demandes et anciennes fiches dont le nom a été confirmé pour toute l'agence
  choix jsonb not null default '{}',        -- { argent, retirer, garder } : les lignes décidées à l'écran, par identifiant interne
  perimetre jsonb not null default '{}',    -- comptes par table
  rejoue_le timestamptz
);
create index if not exists effacements_org on effacements (organisation_id, fait_le desc);
alter table effacements enable row level security;
revoke all on effacements from public, anon, authenticated;

create table if not exists fichiers_a_effacer (
  id bigint generated always as identity primary key,
  organisation_id uuid not null,
  seau text not null,
  chemin text not null,
  ajoute_le timestamptz not null default now(),
  essais integer not null default 0,
  unique (seau, chemin)
);
create index if not exists fichiers_a_effacer_org on fichiers_a_effacer (organisation_id, ajoute_le);
alter table fichiers_a_effacer enable row level security;
revoke all on fichiers_a_effacer from public, anon, authenticated;

-- À qui était un dossier qui quitte la corbeille : des identifiants seulement. Le bouton « Supprimer le dossier » laisse ses fichiers au stockage ; sans cette ligne, plus
-- rien ne dirait, des mois plus tard, lesquels sont ceux de la personne qu'on efface.
create table if not exists dossiers_disparus (
  dossier_id uuid primary key,
  entite_id uuid not null references entites (id) on delete cascade,
  client_id uuid,
  disparu_le timestamptz not null default now()
);
create index if not exists dossiers_disparus_client on dossiers_disparus (client_id);
create index if not exists dossiers_disparus_entite on dossiers_disparus (entite_id);
alter table dossiers_disparus enable row level security;
revoke all on dossiers_disparus from public, anon, authenticated;
-- Au même moment partent toutes les copies de ses documents, anciennes versions comprises, et ses fichiers joints entrent dans la file : « si on supprime un dossier, il doit
-- disparaître de partout » (propriétaire, 03.12.2026). Même chemin pour le ménage à 90 jours et pour la purge. Une restauration retire aussi la ligne de la corbeille : le
-- dossier existe alors de nouveau, rien ne part.
create or replace function noter_dossier_disparu() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d uuid;
  org uuid := (select organisation_id from entites where id = old.entite_id);
  debut text;
begin
  -- L'effacement met lui-même en file les fichiers des dossiers qu'il retire : rien à retenir.
  if old.table_name <> 'dossiers' or org is null or coalesce(current_setting('gestion.effacement', true), '') = 'oui' or coalesce(old.ligne ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return null; end if;
  d := (old.ligne ->> 'id')::uuid;
  insert into dossiers_disparus (dossier_id, entite_id, client_id) values (d, old.entite_id, (old.ligne ->> 'client_id')::uuid) on conflict (dossier_id) do update set client_id = excluded.client_id, disparu_le = excluded.disparu_le;
  -- Restauré, ou supprimé une seconde fois et encore en corbeille : il n'est pas parti.
  if exists (select 1 from dossiers where id = d) or exists (select 1 from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = d::text) then return null; end if;
  delete from documents_nets_corbeille where document_id in (select h.document_id from documents_historique h where h.dossier_id = d);
  -- La réponse « rien à faire » sur une facture de la fiduciaire reste avec la facture (migration 261, si elle est là), plus son motif, un texte libre.
  if to_regclass('public.comptabilite_reponses') is not null then
    execute 'update public.comptabilite_reponses set motif = '''' where motif <> '''' and entite_id = $1 and cle in (select ''facture:'' || (r ->> ''id'') from jsonb_array_elements($2) r)' using old.entite_id, case jsonb_typeof(old.liees -> 'reservations') when 'array' then old.liees -> 'reservations' else '[]'::jsonb end;
  end if;
  delete from documents_historique where dossier_id = d;
  -- Un fichier qu'une pièce jointe d'un dossier vivant désigne encore (d'anciennes lignes, controler_chemin_piece n'en laisse plus créer) reste.
  debut := old.entite_id || '/' || d || '/';
  insert into fichiers_a_effacer (organisation_id, seau, chemin) select org, o.bucket_id, o.name from storage.objects o where o.bucket_id = 'pieces' and o.name like debut || '%'
    and not exists (select 1 from pieces_jointes p where p.chemin = o.name) on conflict do nothing;
  return null;
end
$$;
revoke all on function noter_dossier_disparu() from public, anon, authenticated;
drop trigger if exists noter_dossier_disparu on corbeille;
create trigger noter_dossier_disparu after delete on corbeille for each row execute function noter_dossier_disparu();

-- Ceux d'avant cette migration : le journal sait qu'ils ont été supprimés, plus à qui ils étaient.
insert into dossiers_disparus (dossier_id, entite_id, disparu_le)
  select j.cible::uuid, j.entite_id, max(j.created_at) from journal j where j.table_name = 'dossiers' and j.action = 'delete' and j.cible ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and exists (select 1 from entites e where e.id = j.entite_id)
    and not exists (select 1 from dossiers d where d.id::text = j.cible) and not exists (select 1 from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = j.cible)
  group by 1, 2 on conflict do nothing;

-- Un dossier est vraiment parti : ni actif, ni dans la corbeille, et la base a elle-même noté sa suppression. Sans cette trace, un fichier dont le dossier manque peut être
-- celui d'un client arrivé après la sauvegarde qu'on vient de restaurer : on n'y touche pas.
create or replace function dossier_disparu(p_dossier text, p_avant timestamptz default 'infinity') returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_dossier ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then not exists (select 1 from dossiers d where d.id = p_dossier::uuid) and not exists (select 1 from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = p_dossier)
    and (exists (select 1 from dossiers_disparus x where x.dossier_id = p_dossier::uuid and x.disparu_le <= p_avant) or exists (select 1 from journal j where j.table_name = 'dossiers' and j.action = 'delete' and j.cible = p_dossier and j.created_at <= p_avant)) else false end
$$;
revoke all on function dossier_disparu(text, timestamptz) from public, anon, authenticated;

-- ---- 2. À qui est une ligne ----------------------------------------------------------------------------------------------------------------------------------
-- La même règle que sauvegarde/organisation-lib.mjs (PARENTS, PLATEFORME, SANS_ENTREPRISE), en SQL : verif-effacement.mjs compare les deux table par table.
-- Rend une condition sur l'alias « x », l'organisation en $1 ; null pour une table de la plateforme.
create or replace function filtre_organisation(p_table text, p_alias text default 'x') returns text
language plpgsql stable set search_path = public, pg_temp as $$
declare
  p record;
  parts text[] := '{}';
  suivant text := p_alias || 'p';
begin
  if p_table = 'organisations' then return format('%s.id = $1', p_alias); end if;
  select * into p from (values
    ('abonnements_push', 'user_id', 'profils', 'user_id'), ('agent_arrets', 'conversation_id', 'agent_conversations', 'id'),
    ('agent_cartes', 'conversation_id', 'agent_conversations', 'id'), ('agent_fichiers', 'conversation_id', 'agent_conversations', 'id'),
    ('agent_messages', 'conversation_id', 'agent_conversations', 'id'), ('notifications_envois', 'notification_id', 'notifications', 'id'),
    ('notifications_presence', 'user_id', 'profils', 'user_id'), ('partenaires_acces', 'user_id', 'profils', 'user_id'),
    ('partenaires_notifs_courses', 'user_id', 'partenaires_acces', 'user_id'), ('partenaires_notifs_envois', 'user_id', 'partenaires_acces', 'user_id'),
    ('partenaires_notifs_etat', 'user_id', 'partenaires_acces', 'user_id'), ('prix_site_publies', 'prestation_id', 'prestations', 'id'),
    ('rappels_depart_envois', 'dossier_id', 'dossiers', 'id'), ('rappels_h1_envois', 'reservation_id', 'reservations', 'id'),
    ('whatsapp_messages', 'conversation_id', 'whatsapp_conversations', 'id'), ('whatsapp_compte_entites', 'compte_id', 'whatsapp_comptes', 'id'),
    ('whatsapp_propositions', 'conversation_id', 'whatsapp_conversations', 'id'),
    ('langues_avant_237', 'user_id', 'profils', 'user_id')
  ) v(enfant, col, mere, cible) where v.enfant = p_table;
  if found then
    return format('%s.%I in (select %s.%I from public.%I %s where %s)', p_alias, p.col, suivant, p.cible, p.mere, suivant, filtre_organisation(p.mere, suivant));
  end if;
  if exists (select 1 from pg_attribute where attrelid = format('public.%I', p_table)::regclass and attname = 'organisation_id' and not attisdropped) then
    parts := parts || format('%s.organisation_id = $1', p_alias);
  end if;
  if exists (select 1 from pg_attribute where attrelid = format('public.%I', p_table)::regclass and attname = 'entite_id' and not attisdropped) then
    parts := parts || format('%s.entite_id in (select id from public.entites where organisation_id = $1)', p_alias);
  end if;
  if p_table = 'assistant_journal' then
    parts := parts || format('(%s.entite_id is null and %s.user_id in (select user_id from public.profils where organisation_id = $1))', p_alias, p_alias);
  end if;
  if p_table = 'assistant_alertes' then return format('%s.cle like $1::text || '':%%''', p_alias); end if;
  return nullif(array_to_string(parts, ' or '), '');
end
$$;
revoke all on function filtre_organisation(text, text) from public, anon, authenticated;

-- ---- 3. Ce que la comptabilité garde -------------------------------------------------------------------------------------------------------------------------
-- UNE seule règle, lue par l'effacement d'une personne et par la purge (migration 249) : effacer quelqu'un retire son identité, jamais une pièce d'argent qui existe.
-- Ce que quelqu'un a supprimé, un dossier ou une facture, n'est plus protégé : « si on supprime un dossier, ce n'est pas pour rien » (propriétaire, 03.12.2026).
-- Une version d'une facture est gardée tant que la facture existe.
create or replace function historique_comptable(p_document uuid, p_ligne jsonb) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p_ligne ->> 'type' in ('facture', 'facture_locale'), false) and exists (select 1 from documents d where d.id = p_document)
$$;
create or replace function journal_comptable(p_table text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_table in ('paiements', 'documents', 'reservations_nets', 'fiduciaire_factures', 'fiduciaire_releves', 'paie_fiches'), false)
$$;
-- Un dossier : une facture, un paiement, un net payé, une commission reçue, une pièce de la fiduciaire ou une ligne de banque. Et, dès
-- qu'il a été accepté ou confirmé, ce qui reste à recevoir ou à payer : un service payé au prestataire n'a ni facture ni paiement chez nous, seulement sa commission due.
create or replace function dossier_comptable(p_dossier uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from documents y where y.dossier_id = p_dossier and y.type in ('facture', 'facture_locale'))
    or exists (select 1 from paiements y where y.dossier_id = p_dossier)
    or exists (select 1 from reservations y join reservations_nets z on z.reservation_id = y.id where y.dossier_id = p_dossier and (coalesce(z.net_paye, 0) <> 0 or coalesce(z.commission_recue, 0) <> 0))
    or exists (select 1 from reservations y join fiduciaire_factures z on z.reservation_id = y.id where y.dossier_id = p_dossier)
    or exists (select 1 from banque_rapprochements b where b.statut <> 'refuse' and b.cible_id in (select p_dossier union select y.id from reservations y where y.dossier_id = p_dossier
      union select z.id from reservations y join reservations_nets z on z.reservation_id = y.id where y.dossier_id = p_dossier))
    or exists (select 1 from dossiers d where d.id = p_dossier and not d.annule and d.sans_suite_le is null and (
      ((d.accepte_le is not null or d.a_facture) and (exists (select 1 from dossiers_resume s where s.dossier_id = d.id and coalesce(s.total, 0) <> 0)
        or exists (select 1 from reservations y where y.dossier_id = d.id and y.statut <> 'annule' and coalesce(y.montant_vente, 0) <> 0)))
      or exists (select 1 from reservations y left join reservations_nets z on z.reservation_id = y.id where y.dossier_id = d.id and y.statut <> 'annule' and (d.accepte_le is not null or d.a_facture or y.statut = 'confirme')
        and (coalesce(z.net_prevu, 0) <> 0 or coalesce(z.commission_prevue, 0) <> 0 or (y.paye_sur_place and coalesce(y.montant_vente, 0) <> 0)))))
$$;
-- L'argent encore ouvert de ces dossiers, dans les deux sens. « total » ne compte déjà pas ce qui se paie au prestataire (recalculer_dossier, migration 131).
create or replace function dossiers_argent_ouvert(p_dossiers uuid[]) returns table (ref text, quoi text, montant numeric, devise text) language sql stable security definer set search_path = public, pg_temp as $$
  with d as (select d.*, s.total, s.recu, s.a_rembourser, s.trop_percu, s.devise, (select g.valeur ->> 'devise' from reglages g where g.entite_id = d.entite_id limit 1) devise_entite
      from dossiers d left join dossiers_resume s on s.dossier_id = d.id where d.id = any (p_dossiers)),
    n as (select d.ref, d.devise_entite, r.paye_sur_place, z.* from d join reservations r on r.dossier_id = d.id join reservations_nets z on z.reservation_id = r.id
      where not d.annule and d.sans_suite_le is null and r.statut <> 'annule' and (d.accepte_le is not null or d.a_facture or r.statut = 'confirme' or coalesce(d.recu, 0) <> 0))
  select d.ref, 'rembourser', round(greatest(d.a_rembourser, d.trop_percu), 2), d.devise from d where greatest(d.a_rembourser, d.trop_percu) > 0.005
  union all select d.ref, 'solde', round(d.total - d.recu, 2), d.devise from d where not d.annule and d.sans_suite_le is null and (d.a_facture or d.accepte_le is not null) and d.total - d.recu > 0.005
  union all select n.ref, 'commission', round(sum(n.commission_prevue - coalesce(n.commission_recue, 0)), 2), n.devise_entite from n where n.paye_sur_place and n.commission_recue_le is null and n.commission_prevue - coalesce(n.commission_recue, 0) > 0.005 group by 1, 4
  union all select n.ref, 'net', round(sum(n.net_prevu - coalesce(n.net_paye, 0)), 2), n.devise_entite from n where not n.paye_sur_place and n.paye_le is null and n.net_prevu - coalesce(n.net_paye, 0) > 0.005 group by 1, 4
  order by 1, 2
$$;
revoke all on function historique_comptable(uuid, jsonb), journal_comptable(text), dossier_comptable(uuid), dossiers_argent_ouvert(uuid[]) from public, anon, authenticated;

-- La corbeille se vide d'elle-même à 90 jours, au premier dossier supprimé (migration 16) : le dossier part avec ses paiements, les copies de ses documents et
-- ses fichiers joints (noter_dossier_disparu). Chaque agence vide la sienne, par index, au lieu de relire celle de toutes les autres. Un effacement supprime des dossiers : ce n'est pas à lui de vider la corbeille des autres.
create index if not exists corbeille_dossier on corbeille ((ligne ->> 'id')) where table_name = 'dossiers';
create index if not exists corbeille_client on corbeille ((ligne ->> 'client_id')) where table_name = 'dossiers';
create index if not exists documents_historique_menage on documents_historique (entite_id, archive_le) where action = 'delete';
create or replace function archiver_dossier() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par)
  values (old.entite_id, 'dossiers', to_jsonb(old), jsonb_build_object(
    'paiements', coalesce((select jsonb_agg(to_jsonb(p)) from paiements p where p.dossier_id = old.id), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(to_jsonb(r)) from reservations r where r.dossier_id = old.id), '[]'::jsonb),
    'reservations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from reservations_nets n join reservations r on r.id = n.reservation_id where r.dossier_id = old.id), '[]'::jsonb),
    'documents_nets', coalesce((select jsonb_agg(to_jsonb(n)) from documents_nets n join documents d on d.id = n.document_id where d.dossier_id = old.id), '[]'::jsonb),
    'taches', coalesce((select jsonb_agg(to_jsonb(t)) from taches t where t.dossier_id = old.id), '[]'::jsonb)), auth.uid());
  if coalesce(current_setting('gestion.effacement', true), '') <> 'oui' then
    delete from corbeille c where c.entite_id in (select e.id from entites e where e.organisation_id = (select organisation_id from entites where id = old.entite_id)) and c.supprime_le < now() - interval '90 days';
  end if;
  return old;
end
$$;

-- La copie d'un document supprimé seul (migration 15) : 90 jours, facture et anciennes versions comprises. Ceux d'un dossier encore dans la corbeille l'attendent, sinon il reviendrait sans eux.
create or replace function archiver_document() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.contenu is not distinct from new.contenu and old.date_emission = new.date_emission and old.envoye_le is not distinct from new.envoye_le then
      return new;
    end if;
    if exists (select 1 from documents_historique h where h.document_id = old.id and h.action = 'update' and h.archive_le > now() - interval '5 minutes') then
      return new;
    end if;
    insert into documents_historique (document_id, entite_id, dossier_id, action, ligne) values (old.id, old.entite_id, old.dossier_id, 'update', to_jsonb(old));
    delete from documents_historique where document_id = old.id and action = 'update'
      and id not in (select h.id from documents_historique h where h.document_id = old.id and h.action = 'update' order by h.archive_le desc, h.id desc limit 30);
    return new;
  end if;
  insert into documents_historique (document_id, entite_id, dossier_id, action, ligne) values (old.id, old.entite_id, old.dossier_id, 'delete', to_jsonb(old));
  if coalesce(current_setting('gestion.effacement', true), '') <> 'oui' then
    with partis as (delete from documents_historique h where h.entite_id in (select e.id from entites e where e.organisation_id = (select organisation_id from entites where id = old.entite_id)) and h.action = 'delete' and h.archive_le < now() - interval '90 days'
      and not exists (select 1 from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = h.dossier_id::text) returning h.document_id)
    -- Ses versions d'avant et ses nets partent avec la dernière copie. Remis, ou supprimé de nouveau depuis moins de 90 jours : il se restaure encore, elles restent.
    , finis as (select distinct p.document_id from partis p where not exists (select 1 from documents d where d.id = p.document_id) and not exists (select 1 from documents_historique r where r.document_id = p.document_id and r.action = 'delete' and r.archive_le >= now() - interval '90 days'))
    , nets as (delete from documents_nets_corbeille n using finis where n.document_id = finis.document_id)
    delete from documents_historique h using finis where h.document_id = finis.document_id and h.action = 'update';
  end if;
  return old;
end
$$;

-- Combien de jours un dossier ou un document supprimé se restaure vraiment : 90, ou moins quand l'agence a allumé la purge avec une durée plus courte (migration 249). L'écran le dit
-- partout où il parle de la corbeille (R451-B41).
create or replace function delais_corbeille(p_entite uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  j jsonb;
begin
  if not coalesce(a_permission(p_entite, 'dossiers.lire'), false) then raise exception 'Entreprise introuvable' using errcode = '42501'; end if;
  if to_regclass('public.conservation_etat') is not null then
    execute 'select jsonb_build_object(''dossiers'', least(90, conservation_jours(c.organisation_id, ''corbeille'')), ''documents'', least(90, conservation_jours(c.organisation_id, ''documents_historique''))) from conservation_etat c join entites e on e.organisation_id = c.organisation_id where e.id = $1 and c.active' into j using p_entite;
  end if;
  return coalesce(j, '{"dossiers": 90, "documents": 90}'::jsonb);
end
$$;
revoke all on function delais_corbeille(uuid) from public, anon;
grant execute on function delais_corbeille(uuid) to authenticated;
-- Ce que la confirmation « Supprimer le dossier » doit savoir. « jours » : combien de temps il attend en corbeille. Ce qui restera pour la fiduciaire : ses factures et ses avoirs (figés par la migration 28), les relevés envoyés ou téléchargés qui le comptent ; des
-- numéros et des mois, aucun montant. À qui peut supprimer ce dossier.
create or replace function dossier_suppression(p_dossier uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  ent uuid := (select entite_id from dossiers where id = p_dossier);
begin
  if ent is null or not coalesce(a_permission(ent, 'dossiers.supprimer') and fiduciaire_voit(ent, p_dossier), false) then raise exception 'Dossier introuvable' using errcode = '42501'; end if;
  return jsonb_build_object('jours', delais_corbeille(ent) -> 'dossiers',
    'factures', (select coalesce(jsonb_agg(f.numero order by f.numero), '[]'::jsonb) from fiduciaire_factures f join reservations r on r.id = f.reservation_id where r.dossier_id = p_dossier),
    'releves', (select coalesce(jsonb_agg(distinct to_char(x.mois, 'YYYY-MM')), '[]'::jsonb) from fiduciaire_releves x where x.entite_id = ent and (x.envoye_le is not null or x.telecharge_le is not null)
      and exists (select 1 from jsonb_array_elements(case jsonb_typeof(x.contenu -> 'lignes') when 'array' then x.contenu -> 'lignes' else '[]'::jsonb end) l join reservations r on r.id::text = l ->> 'reservation_id' where r.dossier_id = p_dossier)));
end
$$;
revoke all on function dossier_suppression(uuid) from public, anon;
grant execute on function dossier_suppression(uuid) to authenticated;

-- ---- 4. Reconnaître une personne dans un texte ---------------------------------------------------------------------------------------------------------------
-- Les motifs sont construits à partir des valeurs de la fiche, caractère par caractère : rien de saisi n'est interprété comme une expression. Chaque lettre porte ses deux
-- casses et ses accents, composés ou non (les noms de fichiers du Mac écrivent « e » puis l'accent) ; œ vaut oe, ß vaut ss, ü vaut aussi ue. Les espaces insécables
-- sont nommées : [[:space:]] ne les prend pas partout.
create or replace function eff_motif_lettres(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  t text := btrim(regexp_replace(normalize(coalesce(p, ''), NFC), '\s+', ' ', 'g'));
  c text;
  sortie text := '';
  sep constant text := '[[:space:]    ''’.,;/_‐‑‒–—―−-]+';
  acc constant text := '[̀-ͯ]*';
  classes constant text[] := array['aàáâãäåāăąAÀÁÂÃÄÅĀĂĄ', 'cçćčCÇĆČ', 'dďđDĎĐ', 'eèéêëēėęěEÈÉÊËĒĖĘĚ', 'gğGĞ', 'iìíîïīįıIÌÍÎÏĪĮİ', 'lłLŁ', 'nñńňNÑŃŇ', 'oòóôõöøōőOÒÓÔÕÖØŌŐ', 'rřRŘ', 'sśšşșSŚŠŞȘ', 'tťţțTŤŢȚ', 'uùúûüūůűUÙÚÛÜŪŮŰ', 'yýÿYÝŸ', 'zźżžZŹŻŽ'];
  e constant text := '[' || classes[4] || ']';
  k text;
  vu boolean;
begin
  if length(t) < 1 then return null; end if;
  t := regexp_replace(regexp_replace(regexp_replace(regexp_replace(t, 'oe|OE|Oe', 'œ', 'g'), 'ae|AE|Ae', 'æ', 'g'), 'ss|SS', 'ß', 'g'), 'ue|UE|Ue', 'ǖ', 'g');
  foreach c in array string_to_array(t, null) loop
    vu := true;
    case
      when c in ('œ', 'Œ') then sortie := sortie || '(?:[œŒöÖ]|[' || classes[9] || ']' || acc || e || acc || ')';
      when c in ('æ', 'Æ') then sortie := sortie || '(?:[æÆäÄ]|[' || classes[1] || ']' || acc || e || acc || ')';
      when c in ('ß', 'ẞ') then sortie := sortie || '(?:[ßẞ]|[sS][sS])';
      -- « ue » écrit dans le nom : « Sue » ne devient pas « Su ». « ü » écrit dans le nom : « u » et « ue » en sont deux écritures.
      when c = 'ǖ' then sortie := sortie || '(?:[' || classes[13] || ']' || acc || e || acc || '|[üÜ])';
      when c in ('ü', 'Ü') then sortie := sortie || '(?:[uüUÜ]' || acc || '[eE]?' || acc || ')';
      when c in ('ö', 'Ö') then sortie := sortie || '(?:[oöOÖ]' || acc || '[eE]?' || acc || ')';
      when c in ('ä', 'Ä') then sortie := sortie || '(?:[aäAÄ]' || acc || '[eE]?' || acc || ')';
      else vu := false;
    end case;
    if vu then continue; end if;
    foreach k in array classes loop
      if position(c in k) > 0 then sortie := sortie || '[' || k || ']' || acc; vu := true; exit; end if;
    end loop;
    if vu then continue; end if;
    if c ~ '[[:space:]    ''’.,;/_‐‑‒–—―−-]' then sortie := sortie || sep;
    elsif c ~ '[A-Za-z]' then sortie := sortie || '[' || lower(c) || upper(c) || ']' || acc;
    elsif ascii(c) > 127 then sortie := sortie || '(?:[' || lower(c) || upper(c) || ']|' || normalize(c, NFKD) || ')';
    elsif c ~ '[0-9]' then sortie := sortie || c;
    else sortie := sortie || '\' || c;
    end if;
  end loop;
  return replace(sortie, sep || sep, sep);
end
$$;
-- Un nom en écriture latine s'arrête aux lettres voisines et à un trait d'union suivi d'un autre nom : « Marie-Sue Leeman » n'est pas « Sue Leeman »
-- (p_compose : dans ce qui est à elle, tout part). En thaï ou en chinois, les mots se touchent : pas de frontière.
create or replace function eff_borner(p_motif text, p_nom text, p_compose boolean default false) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_motif is null then null when p_nom ~ '[A-Za-zÀ-ž]' then '(?<![[:alnum:]À-ž])' || case when p_compose then '' else '(?<![[:upper:]][[:alpha:]]{1,20}[‐‑-])' end || p_motif || '(?![[:alnum:]À-ž̀-ͯ])' || case when p_compose then '' else '(?![‐‑-][[:upper:]][[:alpha:]])' end else p_motif end
$$;
-- « Wu Li » pour « Li Wu » : le dernier mot passe devant.
create or replace function eff_inverse(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when btrim(p) ~ '\s' then regexp_replace(btrim(p), '^(.*\S)\s+(\S+)$', '\2 \1') else p end
$$;
create or replace function eff_motif_nom(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select eff_borner(eff_motif_lettres(p), p)
$$;
-- Le même mot, coupé ou collé (« QUARTE-FEUILLE », « OBRIEN », « Quartefeuille2 ») : seulement dans une ligne que quelqu'un a lue et choisi de nettoyer.
create or replace function eff_motif_souple(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p ~ '[A-Za-zÀ-ž]' then '(?<![A-Za-zÀ-ž])' || replace(replace(m, '[̀-ͯ]*', '[̀-ͯ''’ ‐‑-]*'), '−-]+', '−-]*') || '(?![A-Za-zÀ-ž])' else m end from (select eff_motif_lettres(p) m) x
$$;

-- Un téléphone sous toutes ses formes : +41 79 …, 0041…, 079…, avec ou sans séparateurs. Les 9 derniers chiffres font foi (meme_telephone).
create or replace function eff_motif_telephone(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  n text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
  s constant text := '[[:space:]    ()._/‐‑‒–—―−-]{0,3}';
  noyau text;
  debut text;
  pre text := '';
  i integer;
begin
  if left(n, 2) = '00' then n := substr(n, 3); end if;
  if length(n) < 7 then return null; end if;
  noyau := right(n, 9);
  debut := regexp_replace(left(n, greatest(length(n) - 9, 0)), '^0+', '');
  for i in 1..length(debut) loop pre := '(?:' || pre || substr(debut, i, 1) || s || '(?:\(0\)' || s || ')?)?'; end loop;
  -- Un indicatif absent de la fiche : écrit avec + ou 00, ou collé au numéro.
  return '(?<![0-9])(?:(?:\+|00)' || s || '[0-9]{1,3}' || s || '|[1-9][0-9]{0,2}|(?:\+|00|0)' || s || ')?' || pre || '(?:\(?0\)?' || s || ')?' || array_to_string(string_to_array(noyau, null), s) || '(?![0-9])';
end
$$;
-- N'importe quel nombre de signes entre les chiffres, pour une ligne où le contrôle final l'a reconnu.
create or replace function eff_telephone_souple(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when length(d) >= 7 then '(?<![0-9])\+?(?:[0-9][^0-9A-Za-z]{0,12}){0,5}' || array_to_string(string_to_array(right(d, 9), null), '[^0-9A-Za-z]*') || '(?![0-9])' end from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') d) x
$$;

create or replace function eff_motif_exact(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when length(btrim(coalesce(p, ''))) >= 5 then '(?<![[:alnum:]._+-])' || (select string_agg(case when c ~ '[[:alpha:]]' then '[' || lower(c) || upper(c) || ']' when c ~ '[0-9@_-]' then c else '\' || c end, '' order by n) from unnest(string_to_array(btrim(p), null)) with ordinality x(c, n)) || '(?![[:alnum:]_-])' end
$$;

-- Le texte d'un JSON écrit « \n » pour un retour à la ligne : ce « n » collerait au mot suivant et le nom ne serait plus reconnu.
create or replace function eff_plat(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when position('\' in p) > 0 then regexp_replace(p, '\\(u[0-9a-fA-F]{4}|[nrtbf"\\/])', ' ', 'g') else p end
$$;

-- Remplacer dans un texte. Jamais plus long que l'original : les limites de longueur des colonnes tiennent.
create or replace function eff_texte(p text, p_motif text, p_mot text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p is null or p_motif is null or p !~ p_motif then p
    when length(regexp_replace(p, p_motif, p_mot, 'g')) <= length(p) then regexp_replace(p, p_motif, p_mot, 'g')
    else regexp_replace(p, p_motif, '…', 'g') end
$$;

-- p_prenoms et p_noms : un objet qui range le prénom et le nom dans deux champs ({"prenom": …, "nom": …}) est vidé des deux.
create or replace function eff_json(p jsonb, p_motif text, p_mot text, p_prenoms text default null, p_noms text default null) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  paire boolean;
begin
  if p is null then return p; end if;
  case jsonb_typeof(p)
    when 'string' then return to_jsonb(eff_texte(p #>> '{}', p_motif, p_mot));
    when 'number' then return case when (p #>> '{}') ~ p_motif then to_jsonb(p_mot) else p end;
    when 'array' then return coalesce((select jsonb_agg(eff_json(e, p_motif, p_mot, p_prenoms, p_noms) order by n) from jsonb_array_elements(p) with ordinality x(e, n)), '[]'::jsonb);
    when 'object' then
      paire := p_prenoms is not null and p_noms is not null and (select bool_or((v #>> '{}') ~ ('^\s*(?:' || p_prenoms || ')\s*$')) and bool_or((v #>> '{}') ~ ('^\s*(?:' || p_noms || ')\s*$')) from jsonb_each(p) x(k, v) where jsonb_typeof(v) = 'string');
      return coalesce((select jsonb_object_agg(eff_texte(k, p_motif, p_mot), case when paire and jsonb_typeof(v) = 'string' and (v #>> '{}') ~ ('^\s*(?:' || p_prenoms || '|' || p_noms || ')\s*$') then to_jsonb(p_mot) else eff_json(v, p_motif, p_mot, p_prenoms, p_noms) end) from jsonb_each(p) x(k, v)), '{}'::jsonb);
    else return p;
  end case;
end
$$;
-- Vider tous les textes d'un JSON en gardant sa forme : dernier recours, dans une ligne où rien de plus fin ne suffit.
create or replace function eff_json_vide(p jsonb, p_mot text) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
begin
  case jsonb_typeof(p)
    when 'string' then return to_jsonb(p_mot);
    when 'number' then return case when length(p #>> '{}') >= 7 then to_jsonb(p_mot) else p end;
    when 'array' then return coalesce((select jsonb_agg(eff_json_vide(e, p_mot) order by n) from jsonb_array_elements(p) with ordinality x(e, n)), '[]'::jsonb);
    when 'object' then return coalesce((select jsonb_object_agg(k, eff_json_vide(v, p_mot)) from jsonb_each(p) x(k, v)), '{}'::jsonb);
    else return p;
  end case;
end
$$;

create or replace function eff_liste(p text[], p_motif text, p_mot text) returns text[] language sql immutable set search_path = public, pg_temp as $$
  select case when p is null then null else coalesce((select array_agg(eff_texte(e, p_motif, p_mot) order by n) from unnest(p) with ordinality x(e, n)), '{}') end
$$;

-- Le détail d'une ligne du journal qui concerne la personne : les montants, les dates, les oui ou non et les identifiants restent, tout texte devient « modifié ».
create or replace function eff_details(p jsonb) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p) <> 'object' then '{}'::jsonb else coalesce((select jsonb_object_agg(k, case
    when jsonb_typeof(v) = 'object' and v ? 'avant' and v ? 'apres'
      and not exists (select 1 from jsonb_each(v) y(a, b) where not (jsonb_typeof(b) in ('null', 'boolean')
        or (jsonb_typeof(b) = 'number' and k !~ 'telephone|numero')
        or (jsonb_typeof(b) = 'string' and (b #>> '{}') ~ '^(\d{4}-\d{2}-\d{2}([T ][0-9:.+Z-]*)?|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$')
        or (k in ('statut', 'type', 'devise', 'etat') and jsonb_typeof(b) = 'string')))
      then v else to_jsonb('modifié'::text) end) from jsonb_each(p) x(k, v)), '{}'::jsonb) end
$$;

-- Le même travail que les motifs, autrement, pour le contrôle final : accents, casse, échappements (sans eff_plat) et séparateurs disparaissent avant la comparaison.
create or replace function eff_fondre(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select replace(replace(replace(lower(translate(regexp_replace(normalize(regexp_replace(coalesce(p, ''), '\\(?:u[0-9a-fA-F]{4}|.)', ' ', 'g'), NFKD), '[̀-ͯ]+', '', 'g'), 'ØøŁłĐđı', 'OoLlDdi')), 'œ', 'oe'), 'æ', 'ae'), 'ß', 'ss')
$$;
-- Les mots d'un texte, dans toutes les écritures ; la ponctuation et les emoji n'en sont pas. Vide : il n'y a aucun mot, donc rien à comparer.
create or replace function eff_mots(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(eff_fondre(p), '[^0-9a-zÀ-῿Ⰰ-ⷿぁ-퟿豈-﫿ﹰ-ﻼ]+', ' ', 'g'))
$$;
-- Un nom trouvé à côté d'un numéro ou d'un lien (profil WhatsApp, demande du site, fiche supprimée) est-il le sien ? Tous ses mots sont dans un de ses noms, et pas seulement
-- le nom de famille : « Paul Passavant » et « Passavant » ne sont pas « Ursule Passavant ». p_large : il peut aussi en dire plus (« Ursule Passavant Martin »), jamais deux personnes,
-- et jamais pour une fiche sans prénom : « Passavant » n'est pas « Paul Passavant ».
create or replace function eff_est_elle(p_nom text, p_noms text[], p_prenoms text[], p_large boolean default false) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select m <> '{}' and exists (select 1 from unnest(p_noms) d, lateral (select string_to_array(eff_mots(d), ' ') w) y where w <> '{}' and (w @> m or (p_large and cardinality(p_prenoms) > 0 and m @> w and not m && array['et', 'and', 'und', 'avec', 'with'] and p_nom !~ '[&+/]')))
    and (cardinality(p_prenoms) = 0 or m && array(select w from unnest(p_prenoms) d, unnest(string_to_array(eff_mots(d), ' ')) w)) from (select string_to_array(eff_mots(p_nom), ' ') m) x
$$;
-- Les écritures voisines d'un mot sans accent : « muller » s'écrit aussi « mueller », et l'inverse.
create or replace function eff_variantes(p text) returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array(select distinct v from unnest(array[replace(eff_mots(p), ' ', ''), replace(eff_mots(replace(replace(replace(replace(replace(replace(normalize(p, NFC), 'ü', 'ue'), 'ö', 'oe'), 'ä', 'ae'), 'Ü', 'ue'), 'Ö', 'oe'), 'Ä', 'ae')), ' ', ''),
    -- « Mueller » s'écrit aussi « Muller », mais « Sue » n'est pas « Su » : jamais un mot de moins de quatre lettres.
    (select case when length(c) >= 4 then c end from (select regexp_replace(replace(eff_mots(p), ' ', ''), '([uoa])e', '\1', 'g') c) y)]) v where v <> '')
$$;
-- Un premier tri, large et rapide : sans lui, les motifs liraient chaque caractère de la base et l'aperçu dépasserait la durée d'un appel. Pour chaque nom ou adresse, le
-- début de son mot le plus long, où une lettre accentuée vaut n'importe quelle lettre et où deux signes peuvent se glisser ; dans une autre écriture, ses deux premiers
-- caractères ; pour un téléphone, ses quatre derniers chiffres. Une ligne qui n'a rien de tout cela ne peut pas la citer ; une ligne qui l'a passe aux motifs.
create or replace function eff_crible(p_mots text[], p_tels text[]) returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(array_to_string(
    array(select distinct (select string_agg(case when c ~ '[a-z]' then case when (c = 'e' and avant in ('a', 'o', 'u')) or (c = 's' and avant = 's') then '(?:[' || c || upper(c) || '\u0080-￿])?' else '[' || c || upper(c) || '\u0080-￿]' || case when c in ('a', 'o', 'u') then '[^0-9A-Za-z]{0,2}[eE]?' else '' end end else c end, '[^0-9A-Za-z]{0,2}' order by n)
        from (select c, n, lag(c) over (order by n) avant from unnest(string_to_array(left(m, 8), null)) with ordinality l(c, n)) l)
      from unnest(p_mots) x, lateral (select w m from unnest(string_to_array(eff_mots(x), ' ')) w where w ~ '^[0-9a-z]+$' order by length(w) desc, w limit 1) y where length(m) > 1)
    || array(select distinct v from unnest(p_mots) x, lateral (values (normalize(x, NFC)), (normalize(x, NFKD))) f(t),
        lateral (select left(w, 2) d from regexp_split_to_table(t, '[^0-9A-Za-zÀ-῿Ⰰ-ⷿぁ-퟿豈-﫿ﹰ-ﻼ]+') w where w <> '' order by length(w) desc, w limit 1) y, lateral (values (d), (upper(d)), (lower(d))) c(v)
      where eff_mots(x) <> '' and eff_mots(x) !~ '[0-9a-z]{2}')
    || array(select distinct array_to_string(string_to_array(right(d, 4), null), '(?:\\[nrtbf]|[^0-9A-Za-z])*') from unnest(p_tels) x, lateral (select regexp_replace(x, '[^0-9]', '', 'g') d) y where length(d) >= 7), '|'), '')
$$;
-- Les trois expressions du contrôle final. Sûres : le nom entier, un numéro, une adresse. Larges : le nom de famille seul, collé, coupé ou voisin, à faire lire par quelqu'un.
create or replace function eff_regle_sure(p_noms text[], p_tels text[]) returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(array_to_string(array(select distinct case when m ~ '[a-z]' then '(?:^| )' || replace(m, ' ', '(?: (?:prenom|nom|name|first|last|firstname|lastname|surname|first name|last name|given name|family name))? ') || '(?: |$)' else replace(m, ' ', ' ?(?:(?:prenom|nom|name|first|last|firstname|lastname|surname|first name|last name|given name|family name) )?') end
      from unnest(p_noms) x, lateral (select eff_mots(x) m) y where length(m) > 1)
    || array(select distinct '(?<![0-9])(?:[0-9] ?){0,5}' || array_to_string(string_to_array(right(d, 9), null), ' ?') || '(?![0-9])' from unnest(p_tels) x, lateral (select regexp_replace(x, '[^0-9]', '', 'g') d) y where length(d) >= 7), '|'), '')
$$;
create or replace function eff_regle_exacte(p_exacts text[]) returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(array_to_string(array(select distinct '(?<![[:alnum:]._+-])' || regexp_replace(eff_fondre(btrim(x)), '([^[:alnum:]@_-])', '\\\1', 'g') || '(?![[:alnum:]_-])' from unnest(p_exacts) x where length(btrim(x)) >= 5), '|'), '')
$$;
create or replace function eff_regle_mot(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select string_agg(case when v !~ '[a-z]' then v else '(?:^| )' || case when length(v) >= 6 then array_to_string(string_to_array(v, null), ' ?') else v end || '(?=[0-9 ]|$)' end, '|') from unnest(eff_variantes(p)) v where length(v) >= 2
$$;
-- Le nom entier collé (« zeliequartefeuille ») ou dans une écriture voisine (« Zélie Mueller »).
create or replace function eff_regle_collee(p_prenoms text[], p_noms text[]) returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(string_agg(distinct '(?:^| )' || case when length(a) >= 6 then array_to_string(string_to_array(a, null), ' ?') else a end || ' ?' || case when length(b) >= 6 then array_to_string(string_to_array(b, null), ' ?') else b end || '(?=[0-9 ]|$)', '|'), '')
  from generate_subscripts(p_noms, 1) k, unnest(eff_variantes(p_prenoms[k])) p, unnest(eff_variantes(p_noms[k])) n, lateral (values (p, n), (n, p)) z(a, b) where length(p || n) >= 5 and p || n ~ '[a-z]'
$$;
create or replace function eff_touche(p text, p_regle text, p_exacte text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select (p_exacte is not null and f ~ p_exacte) or (p_regle is not null and regexp_replace(f, '[^0-9a-zÀ-῿Ⰰ-ⷿぁ-퟿豈-﫿ﹰ-ﻼ]+', ' ', 'g') ~ p_regle) from (select eff_fondre(p) f offset 0) x
$$;
-- Ce qu'on montre autour du mot trouvé : assez pour reconnaître la phrase, pas plus.
create or replace function eff_extrait(p text, p_motif text) returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(replace(case when m is null then left(y.t, 120) else substring(y.t from greatest(1, position(m in y.t) - 40) for length(m) + 80) end, '¤colonne¤', ' '), '[[:space:]    "{}\[\]]+', ' ', 'g'))
  from (select eff_plat(p) t) y, lateral (select (regexp_match(y.t, '(' || p_motif || ')'))[1] m) z
$$;
revoke all on function eff_motif_lettres(text), eff_borner(text, text, boolean), eff_inverse(text), eff_motif_nom(text), eff_motif_souple(text), eff_motif_telephone(text), eff_telephone_souple(text), eff_motif_exact(text), eff_plat(text), eff_texte(text, text, text),
  eff_json(jsonb, text, text, text, text), eff_json_vide(jsonb, text), eff_liste(text[], text, text), eff_details(jsonb), eff_fondre(text), eff_mots(text), eff_est_elle(text, text[], text[], boolean), eff_variantes(text), eff_crible(text[], text[]),
  eff_regle_sure(text[], text[]), eff_regle_exacte(text[]), eff_regle_mot(text), eff_regle_collee(text[], text[]), eff_touche(text, text, text), eff_extrait(text, text) from public, anon, authenticated;

-- ---- 5. Où un texte libre peut citer la personne -------------------------------------------------------------------------------------------------------------
-- « ligne » : la ligne part. « mots » : seuls le nom et les coordonnées partent, le reste de la ligne est celui de quelqu'un d'autre. L'ordre compte : les copies
-- (historique, corbeille, journal) passent après ce qui les alimente. Le même relevé est dans donnees-personnelles.json, comparé par le contrôle.
create or replace function carte_effacement() returns table (rang integer, nom_table text, colonnes text[], sort text, condition text)
language sql immutable set search_path = public, pg_temp as $$
  values
    (1, 'agent_memoire', array['texte'], 'ligne', null),
    (2, 'agent_memoire_journal', array['avant', 'apres'], 'ligne', null),
    (3, 'agent_apprentissages', array['contexte', 'avant', 'apres'], 'ligne', null),
    (4, 'agent_cartes', array['titre', 'donnees', 'avertissements'], 'ligne', null),
    (5, 'agent_brouillons', array['texte'], 'ligne', null),
    (6, 'whatsapp_brouillons', array['texte'], 'ligne', null),
    (7, 'demandes_site', array['nom', 'telephone', 'telephone_saisi'], 'ligne', null),
    (8, 'whatsapp_evenements', array['brut', 'erreur'], 'ligne', 'x.traite_le is not null or x.essais >= 5'),
    (9, 'whatsapp_evenements_ignores', array['brut'], 'ligne', null),
    -- Lieux calculés par l'outil : une villa au nom de la personne. La ligne se recalcule.
    (10, 'hotels_lieux', array['cle', 'nom', 'lieu'], 'ligne', null),
    (11, 'lieux_geo', array['cle', 'nom', 'label'], 'ligne', null),
    (12, 'temps_trajets', array['de', 'vers', 'cle'], 'ligne', null),
    (13, 'trajets_ors', array['cle', 'de_trouve', 'vers_trouve'], 'ligne', null),
    (20, 'demandes_site', array['message', 'pickup', 'decision', 'page_url'], 'mots', null),
    (21, 'agent_fichiers', array['nom'], 'mots', null),
    (22, 'agent_messages', array['contenu'], 'mots', null),
    (23, 'agent_conversations', array['titre', 'apercu'], 'mots', null),
    (24, 'ameliorations', array['titre', 'texte'], 'mots', null),
    (25, 'whatsapp_messages', array['texte', 'medias'], 'mots', null),
    (26, 'whatsapp_notes', array['texte'], 'mots', null),
    (27, 'whatsapp_propositions', array['texte', 'avertissements', 'erreur'], 'mots', null),
    (28, 'whatsapp_conversations', array['tri', 'resume', 'paiement_signale', 'dernier_texte', 'pret_reserver', 'avancee', 'type_avis', 'type_signaux'], 'mots', null),
    (29, 'clients', array['notes', 'champs', 'adresse'], 'mots', null),
    (30, 'dossiers', array['notes', 'bandeau', 'sans_suite_motif', 'champs'], 'mots', null),
    (31, 'reservations', array['libelle', 'lieu_pickup', 'notes', 'details', 'champs', 'reference_partenaire'], 'mots', null),
    -- Une facture émise ne se réécrit pas, celle d'un autre client non plus.
    (32, 'documents', array['contenu'], 'mots', 'x.type = ''devis'' and not x.contenu ? ''client_fige'''),
    (33, 'paiements', array['note'], 'mots', null),
    (33, 'reservations_nets', array['commission_ecart_note', 'commission_corrigee_note', 'paye_note', 'paye_versements'], 'mots', null),
    (34, 'taches', array['titre', 'description'], 'mots', null),
    (35, 'pieces_jointes', array['nom'], 'mots', null),
    (36, 'imports', array['fichier'], 'mots', null),
    (37, 'imports_lignes', array['valeurs', 'raison'], 'mots', null),
    (38, 'bandeaux_site', array['texte', 'valeurs'], 'mots', null),
    (39, 'banque_contreparties', array['nom', 'nom_cle', 'libelle'], 'ligne', null),
    (40, 'banque_questions', array['question', 'choix', 'reponse'], 'mots', null),
    (44, 'comptabilite_reponses', array['motif'], 'mots', null),
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', 'not historique_comptable(x.document_id, x.ligne)'),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

-- Ce qui reste volontairement, avec la raison dite à l'écran. « colonnes » : seulement elles. « condition » : seulement ces lignes ; les autres se nettoient.
create or replace function carte_gardee() returns table (nom_table text, raison text, colonnes text[], condition text) language sql immutable set search_path = public, pg_temp as $$
  values ('documents', 'facture', null::text[], 'x.type <> ''devis'' or x.contenu ? ''client_fige'''), ('documents_historique', 'facture', null, 'historique_comptable(x.document_id, x.ligne)'),
    ('documents_nets', 'facture', null, null), ('fiduciaire_factures', 'facture', null, null), ('fiduciaire_releves', 'releve', null, null), ('banque_mouvements', 'banque', null, null), ('banque_depenses', 'banque', null, null),
    ('partenaires', 'partenaire', null, null), ('partenaires_prives', 'partenaire', null, null), ('profils', 'equipe', null, null), ('paie_employes', 'equipe', null, null), ('paie_fiches', 'equipe', null, null),
    ('membres', 'equipe', null, null), ('options_journal', 'equipe', null, null), ('journaux_archives', 'equipe', null, null), ('reglages', 'reglage', null, null), ('reglages_historique', 'reglage', null, null),
    ('entites', 'reglage', null, null), ('organisations', 'reglage', null, null),
    -- Le fichier d'un autre dossier porte son nom : seul le nom affiché se corrige, l'adresse du fichier ne change pas sans le recopier.
    ('pieces_jointes', 'fichier', array['chemin'], null)
$$;
revoke all on function carte_gardee() from public, anon, authenticated;

-- La date d'arrivée d'une ligne, pour ne jamais toucher, au rejeu, ce qui est venu après l'effacement.
-- Les lignes que cet effacement écrit lui-même (journal, copies) y passent aussi. Rend la condition à ajouter (p_param : le numéro du paramètre qui porte la date), vide pour une table sans date.
create or replace function eff_avant(p_table text, p_param text) returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce((select format(' and (%s is null or x.%I <= %s or x.%I >= now())', p_param, a.attname, p_param, a.attname) from unnest(array['created_at', 'cree_le', 'recu_le', 'envoye_le', 'propose_le', 'archive_le', 'supprime_le', 'le']) with ordinality d(n, r)
    join pg_attribute a on a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attname = d.n and not a.attisdropped order by d.r limit 1), '')
$$;
-- Ce que l'administration générale lit déjà à l'écran. Les fils de l'assistant et les brouillons d'un collègue n'en font pas partie : un compte, jamais un extrait.
create or replace function eff_montrable(p_table text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p_table in ('clients', 'dossiers', 'reservations', 'documents', 'documents_historique', 'taches', 'pieces_jointes', 'demandes_site', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_conversations', 'paiements', 'reservations_nets',
    'imports_lignes', 'hotels_lieux', 'lieux_geo', 'bandeaux_site', 'corbeille', 'journal', 'banque_rapprochements', 'banque_questions', 'comptabilite_reponses')
$$;
revoke all on function eff_avant(text, text), eff_montrable(text) from public, anon, authenticated;

-- Les colonnes d'une table en un seul texte (p_cols vide : toutes celles qui portent du texte). La barrière entre deux colonnes empêche de lire un nom à cheval sur elles.
create or replace function eff_colonnes(p_table text, p_cols text[], p_sauf text[] default '{}') returns text language sql stable set search_path = public, pg_temp as $$
  select string_agg(format(case when format_type(a.atttypid, null) = 'text[]' then 'coalesce(array_to_string(x.%I, '' ''), '''')' else 'coalesce(x.%I::text, '''')' end, a.attname), ' || '' ¤colonne¤ '' || ' order by a.attnum)
  from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attnum > 0 and not a.attisdropped and a.attname <> all (p_sauf) and (p_cols is null or a.attname = any (p_cols))
    and format_type(a.atttypid, null) in ('text', 'jsonb', 'json', 'text[]', 'character varying', 'jsonb[]')
    and not (p_table = 'agent_fichiers' and a.attname = 'data')  -- contenu du fichier en base64 : rien à y chercher
$$;
-- Ce qui nomme une ligne d'une table, pour que quelqu'un puisse dire « retirer » ou « garder » : sa clé primaire. Toujours relue avec l'organisation.
create or replace function eff_cle(p_table text) returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce((select string_agg(format('x.%I::text', a.attname), ' || ''/'' || ' order by k.r) from pg_index i, unnest(i.indkey::smallint[]) with ordinality k(n, r), pg_attribute a
    where i.indrelid = to_regclass('public.' || quote_ident(p_table)) and i.indisprimary and a.attrelid = i.indrelid and a.attnum = k.n), 'x.ctid::text')
$$;
-- Le dossier d'une ligne : elle-même, ou sa colonne dossier_id. Vide : la table n'en a pas.
create or replace function eff_dossier(p_table text) returns text language sql stable set search_path = public, pg_temp as $$
  select case when p_table = 'dossiers' then 'x.id' when exists (select 1 from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attname = 'dossier_id' and not a.attisdropped) then 'x.dossier_id' end
$$;

-- Quelques phrases de lignes déjà trouvées : { cle, table, ref, extrait, voyage }. Une ligne privée d'un collègue garde sa clé, jamais son texte.
create or replace function eff_phrases(p_org uuid, p_table text, p_cles text[], p_motif text, p_voyages uuid[], p_max integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  dossier text := eff_dossier(p_table);
  cols text := eff_colonnes(p_table, (select array_agg(distinct k) from carte_effacement() c, unnest(c.colonnes) k where c.nom_table = p_table));
  sortie jsonb;
begin
  if p_max < 1 or cardinality(p_cles) = 0 or cols is null then return '[]'::jsonb; end if;
  execute format('select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(''cle'', %L || '':'' || z.cle, ''table'', %L, ''ref'', z.ref, ''extrait'', z.e, ''voyage'', nullif(z.v, false))) order by z.ref, z.e, z.cle), ''[]''::jsonb)
      from (select %s cle, %s ref, %s e, %s v from public.%I x where (%s) and %s = any ($5) order by 2, 3, 1 limit $4) z', p_table, p_table, eff_cle(p_table),
      case when dossier is null or not eff_montrable(p_table) then 'null::text' else format('(select d.ref from public.dossiers d where d.id = %s)', dossier) end,
      case when eff_montrable(p_table) then format('eff_extrait(%s, $2)', cols) else 'null::text' end, case when dossier is null then 'false' else format('coalesce(%s = any ($3), false)', dossier) end, p_table, filtre_organisation(p_table), eff_cle(p_table))
    into sortie using p_org, p_motif, p_voyages, p_max, p_cles;
  return sortie;
end
$$;
revoke all on function eff_colonnes(text, text[], text[]), eff_cle(text), eff_dossier(text), eff_phrases(uuid, text, text[], text, uuid[], integer) from public, anon, authenticated;

-- Chercher une règle dans les textes libres de l'organisation, sans rien changer : les clés par table. Pour un nom de famille seul ou un nom pas encore confirmé.
create or replace function eff_chercher(p_org uuid, p_crible text, p_regle text, p_collee text, p_sauf uuid[], p_avant timestamptz) returns table (t text, cles text[], collees text[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  texte text;
begin
  if p_regle is null or p_crible is null then return; end if;
  -- Les copies (corbeille, versions) ne se relisent pas une à une. Le journal, si : il garde le nom d'un fichier ou d'une tâche supprimés depuis.
  for r in select c.nom_table nom, min(c.rang) rang, array_agg(distinct k) cols, min(c.condition) filter (where c.sort = 'mots') cond from carte_effacement() c, unnest(c.colonnes) k
      where to_regclass('public.' || quote_ident(c.nom_table)) is not null and (c.rang < 60 or c.nom_table = 'journal') and c.nom_table not like 'whatsapp\_evenements%' group by 1 order by 2 loop
    texte := eff_colonnes(r.nom, r.cols);
    if texte is null then continue; end if;
    execute format('select coalesce(array_agg(z.cle order by z.cle), ''{}''), coalesce(array_agg(z.cle order by z.cle) filter (where $6 is not null and eff_touche(z.c, $6, null)), ''{}'') from (select %s cle, %s c from public.%I x where (%s) and (%s) ~ $5%s%s%s offset 0) z where eff_touche(z.c, $2, null)',
        eff_cle(r.nom), texte, r.nom, filtre_organisation(r.nom), texte, coalesce(' and (' || r.cond || ')', ''), eff_avant(r.nom, '$4'), case when r.nom in ('clients', 'documents') then ' and x.id <> all ($3)' else '' end)
      into cles, collees using p_org, p_regle, p_sauf, p_avant, p_crible, p_collee;
    if cardinality(cles) > 0 then t := r.nom; return next; end if;
  end loop;
end
$$;
revoke all on function eff_chercher(uuid, text, text, text, uuid[], timestamptz) from public, anon, authenticated;

-- La passe sur les textes libres d'une organisation. Rend { comptes: lignes touchées par table, extraits: ce qui change chez les autres }.
-- p_prenoms et p_noms : les deux moitiés du nom, pour un JSON qui les range à part. p_avant (rejeu) : rien de ce qui est arrivé après cette date.
-- p_voyages : les voyages en cours d'autres clients. Son nom y sert encore : ces lignes attendent une décision. p_garder : les lignes qu'on a choisi de garder.
create or replace function eff_passer(p_org uuid, p_crible text, p_motif text, p_prenoms text, p_noms text, p_mot text, p_exclure_clients uuid[], p_avant timestamptz, p_voyages uuid[], p_garder text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  c text;
  ty text;
  affectations text[];
  tests text[];
  n integer;
  qui text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  jeton text := coalesce(current_setting('request.jwt.claims', true), '');
  comptes jsonb := '{}'; extraits jsonb := '[]';
  ou text;
  lignes tid[];
  cles text[];
begin
  if p_motif is null or p_crible is null then return jsonb_build_object('comptes', comptes, 'extraits', extraits); end if;
  for r in select * from carte_effacement() order by rang loop
    if to_regclass('public.' || quote_ident(r.nom_table)) is null then continue; end if;
    affectations := '{}'; tests := '{}';
    foreach c in array r.colonnes loop
      select format_type(atttypid, null) into ty from pg_attribute where attrelid = to_regclass('public.' || quote_ident(r.nom_table)) and attname = c and not attisdropped;
      if ty is null then continue; end if;
      if ty = 'jsonb' then
        tests := tests || format('((eff_plat(x.%1$I::text) ~ $2 or ($5 is not null and x.%1$I::text ~ $5 and x.%1$I::text ~ $6)) and eff_json(x.%1$I, $2, $3, $5, $6) is distinct from x.%1$I)', c);
        affectations := affectations || format('%1$I = eff_json(x.%1$I, $2, $3, $5, $6)', c);
      elsif ty = 'text[]' then
        tests := tests || format('array_to_string(x.%I, '' | '') ~ $2', c);
        affectations := affectations || format('%1$I = eff_liste(x.%1$I, $2, $3)', c);
      else
        tests := tests || format('x.%I ~ $2', c);
        affectations := affectations || format('%1$I = eff_texte(x.%1$I, $2, $3)', c);
      end if;
    end loop;
    if cardinality(tests) = 0 then continue; end if;
    ou := '(' || filtre_organisation(r.nom_table) || ') and (' || eff_colonnes(r.nom_table, r.colonnes) || ') ~ $8 and (' || array_to_string(tests, ' or ') || ')' || coalesce(' and (' || r.condition || ')', '')
      || case when r.nom_table = 'clients' then ' and x.id <> all ($4)' else '' end || coalesce(' and coalesce(' || eff_dossier(r.nom_table) || ' <> all ($9), true)', '') || format(' and %L || '':'' || %s <> all ($10)', r.nom_table, eff_cle(r.nom_table)) || eff_avant(r.nom_table, '$7');
    execute format('select coalesce(array_agg(x.ctid), ''{}''), coalesce(array_agg(%s), ''{}'') from public.%I x where %s', eff_cle(r.nom_table), r.nom_table, ou) into lignes, cles using p_org, p_motif, p_mot, p_exclure_clients, p_prenoms, p_noms, p_avant, p_crible, p_voyages, p_garder;
    if cardinality(lignes) = 0 then continue; end if;
    if r.rang < 60 and eff_montrable(r.nom_table) then extraits := extraits || eff_phrases(p_org, r.nom_table, cles, p_motif, '{}', least(4, 30 - jsonb_array_length(extraits))); end if;
    -- Le tri d'une conversation ne se réécrit que sans compte (whatsapp_proteger_classement).
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true); end if;
    if r.sort = 'ligne' then execute format('delete from public.%I x where x.ctid = any ($4)', r.nom_table) using null::uuid, p_motif, p_mot, lignes, p_prenoms, p_noms;
    else execute format('update public.%I x set %s where x.ctid = any ($4)', r.nom_table, array_to_string(affectations, ', ')) using null::uuid, p_motif, p_mot, lignes, p_prenoms, p_noms;
    end if;
    get diagnostics n = row_count;
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton, true); end if;
    if n > 0 then comptes := comptes || jsonb_build_object(r.nom_table, coalesce((comptes ->> r.nom_table)::integer, 0) + n); end if;
  end loop;
  return jsonb_build_object('comptes', comptes, 'extraits', extraits);
end
$$;
revoke all on function eff_passer(uuid, text, text, text, text, text, uuid[], timestamptz, uuid[], text[]) from public, anon, authenticated;

-- Le contrôle final, écrit autrement que la passe pour ne pas partager ses angles morts : accents, casse, échappements, guillemets et séparateurs disparaissent,
-- puis le nom, les numéros et les adresses sont cherchés dans TOUTES les colonnes texte et JSON de TOUTES les tables de l'organisation, celles qu'une migration
-- future ajoutera comprises. Il rend les lignes : ce qui est gardé exprès porte sa raison, le reste est à retirer ou à décider.
create or replace function eff_balayer(p_org uuid, p_crible text, p_regle text, p_exacte text, p_docs_gardes uuid[], p_avant timestamptz, p_tables text[] default null) returns table (t text, raison text, cles text[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  g record;
  f text;
begin
  if (p_regle is null and p_exacte is null) or p_crible is null then return; end if;
  for r in select c.relname::text nom from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('effacements', 'fichiers_a_effacer') and (p_tables is null or c.relname = any (p_tables)) order by 1 loop
    f := filtre_organisation(r.nom);
    if f is null then continue; end if;
    for g in
      select k.raison r, eff_colonnes(r.nom, k.colonnes) cols, '' cond from carte_gardee() k where k.nom_table = r.nom and k.condition is null
      union all select k.raison, eff_colonnes(r.nom, null), case when r.nom = 'documents' then ' and x.id <> all ($4)' else '' end || ' and (' || k.condition || ')' from carte_gardee() k where k.nom_table = r.nom and k.condition is not null
      union all select null, eff_colonnes(r.nom, null), case when r.nom = 'documents' then ' and x.id <> all ($4)' else '' end || ' and not (' || k.condition || ')' from carte_gardee() k where k.nom_table = r.nom and k.condition is not null
      union all select null, eff_colonnes(r.nom, null, coalesce((select k.colonnes from carte_gardee() k where k.nom_table = r.nom), '{}')), '' where not exists (select 1 from carte_gardee() k where k.nom_table = r.nom and (k.colonnes is null or k.condition is not null))
    loop
      if g.cols is null then continue; end if;
      execute format('select coalesce(array_agg(z.cle order by z.cle), ''{}'') from (select %s cle, %s c from public.%I x where (%s)%s%s offset 0) z where z.c ~ $6 and eff_touche(z.c, $2, $3)', eff_cle(r.nom), g.cols, r.nom, f, eff_avant(r.nom, '$5'), g.cond)
        into cles using p_org, p_regle, p_exacte, p_docs_gardes, p_avant, p_crible;
      if cardinality(cles) > 0 then t := r.nom; raison := g.r; return next; end if;
    end loop;
  end loop;
end
$$;
revoke all on function eff_balayer(uuid, text, text, text, uuid[], timestamptz, text[]) from public, anon, authenticated;

-- Parmi des lignes que le contrôle a vues, celles où il ne reste rien d'elle une fois ôtés les noms composés (« Marie-Sue Leeman », « Sue Leeman-Martin »).
create or replace function eff_composes(p_org uuid, p_table text, p_cles text[], p_compose text, p_regle text, p_exacte text) returns text[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  sortie text[];
begin
  if p_compose is null then return '{}'; end if;
  execute format('select coalesce(array_agg(%L || '':'' || z.cle), ''{}'') from (select %s cle, eff_plat(%s) c from public.%I x where (%s) and %s = any ($2) offset 0) z where z.c ~ $3 and not eff_touche(regexp_replace(z.c, $3, '' ¤ '', ''g''), $4, $5)', p_table, eff_cle(p_table), eff_colonnes(p_table, null), p_table, filtre_organisation(p_table), eff_cle(p_table))
    into sortie using p_org, p_cles, p_compose, p_regle, p_exacte;
  return sortie;
end
$$;
revoke all on function eff_composes(uuid, text, text[], text, text, text) from public, anon, authenticated;

-- Retirer la personne de lignes précises, que la passe ne sait pas lire ou que quelqu'un a choisies : d'abord les mots, et si la colonne la nomme encore, la colonne entière.
-- Rend le nombre de lignes. Une contrainte de la table qui refuse n'arrête pas l'effacement : la ligne reste et le contrôle final la comptera.
create or replace function eff_retirer(p_org uuid, p_table text, p_cles text[], p_motif text, p_prenoms text, p_noms text, p_mot text, p_regle text, p_exacte text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c record;
  affectations text[] := '{}';
  n integer := 0;
  k text;
  fait integer;
  qui text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  jeton text := coalesce(current_setting('request.jwt.claims', true), '');
begin
  for c in select a.attname::text nom, format_type(a.atttypid, null) ty from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_table)) and not a.attisdropped and a.attname in (select unnest(e.colonnes) from carte_effacement() e where e.nom_table = p_table) loop
    affectations := affectations || case c.ty
      when 'jsonb' then format('%1$I = case when not eff_touche(x.%1$I::text, $7, $8) then x.%1$I when eff_touche(eff_json(x.%1$I, $2, $3, $5, $6)::text, $7, $8) then eff_json_vide(x.%1$I, $3) else eff_json(x.%1$I, $2, $3, $5, $6) end', c.nom)
      when 'text[]' then format('%1$I = case when not eff_touche(array_to_string(x.%1$I, '' ''), $7, $8) then x.%1$I when eff_touche(array_to_string(eff_liste(x.%1$I, $2, $3), '' ''), $7, $8) then array[$3] else eff_liste(x.%1$I, $2, $3) end', c.nom)
      else format('%1$I = case when not eff_touche(x.%1$I, $7, $8) then x.%1$I when eff_touche(eff_texte(x.%1$I, $2, $3), $7, $8) then case when length(x.%1$I) < length($3) then ''…'' else $3 end else eff_texte(x.%1$I, $2, $3) end', c.nom) end;
  end loop;
  if cardinality(affectations) = 0 then return 0; end if;
  foreach k in array p_cles loop
    begin
      if p_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true); end if;
      -- Une copie sans valeur propre part en entier.
      if p_table = 'demandes_site' or not exists (select 1 from carte_effacement() e where e.nom_table = p_table and e.sort <> 'ligne') then execute format('delete from public.%I x where (%s) and %s = $4', p_table, filtre_organisation(p_table), eff_cle(p_table)) using p_org, p_motif, p_mot, k;
      else execute format('update public.%I x set %s where (%s) and %s = $4', p_table, array_to_string(affectations, ', '), filtre_organisation(p_table), eff_cle(p_table)) using p_org, p_motif, p_mot, k, p_prenoms, p_noms, p_regle, p_exacte;
      end if;
      get diagnostics fait = row_count;
      n := n + fait;
    exception when check_violation or not_null_violation or string_data_right_truncation or unique_violation or foreign_key_violation or raise_exception or insufficient_privilege then null;
    end;
    if p_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton, true); end if;
  end loop;
  return n;
end
$$;
revoke all on function eff_retirer(uuid, text, text[], text, text, text, text, text, text) from public, anon, authenticated;

-- Un nom qui est celui d'un hôtel ou d'un lieu connu de l'agence. « p_large » : le lieu peut aussi commencer par ce nom (« Pimalai Resort & Spa »).
create or replace function eff_est_lieu(p_org uuid, p_nom text, p_large boolean) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  vu boolean;
begin
  for r in select * from (values ('hotels_lieux', 'nom'), ('lieux_geo', 'nom')) v(t, c) where to_regclass('public.' || v.t) is not null loop
    execute format('select exists (select 1 from public.%I x where (%s) and (eff_mots(x.%I) = $2 or ($3 and starts_with(eff_mots(x.%I), $2 || '' ''))))', r.t, filtre_organisation(r.t), r.c, r.c) into vu using p_org, eff_mots(p_nom), p_large;
    if vu then return true; end if;
  end loop;
  return false;
end
$$;
revoke all on function eff_est_lieu(uuid, text, boolean) from public, anon, authenticated;

-- ---- 6. Le stockage ------------------------------------------------------------------------------------------------------------------------------------------
-- L'organisation que ce compte administre, vide sinon. Une agence suspendue (migration 251, si elle est là) répond encore à qui demande son effacement : c'est une
-- obligation, pas un service.
create or replace function eff_administre() returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  admise boolean := false;
begin
  if org is not null then return case when coalesce(est_super_admin(), false) then org end; end if;
  if to_regprocedure('public.organisation_du_compte()') is null or to_regprocedure('public.administre_son_compte()') is null then return null; end if;
  execute 'select public.organisation_du_compte(), public.administre_son_compte()' into org, admise;
  return case when coalesce(admise, false) then org end;
end
$$;
revoke all on function eff_administre() from public, anon, authenticated;

-- La file, lue une fois par requête par les politiques (un sous-select sans lien avec la ligne), jamais une fonction par fichier listé. Chaque fichier : le code de « seau/chemin »,
-- jamais le chemin. Tout compte connecté appelle ces fonctions à travers les politiques, et un nom de fichier dit souvent celui de la personne.
-- Ce que personne ne lit plus : la file de l'organisation du compte, pas celle de mon_organisation(), vide pour une agence suspendue qui télécharge encore ses
-- fichiers (migration 251). Une session sans son second facteur (migration 247, si elle est là) ne reçoit rien ; ses autres droits sur le stockage sont déjà fermés.
create or replace function fichiers_caches() returns setof text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  admise boolean := true;
  org uuid := (select p.organisation_id from profils p where p.user_id = auth.uid() and p.actif);
begin
  if to_regprocedure('public.session_admise()') is not null then execute 'select public.session_admise()' into admise; end if;
  if not coalesce(admise, false) then return; end if;
  return query select md5(f.seau || '/' || f.chemin) from fichiers_a_effacer f where f.organisation_id = org or coalesce(est_plateforme(), false);
end
$$;
-- Ce que le compte peut vider : l'administration générale de l'organisation, ou l'éditeur (agence partie).
create or replace function fichiers_vidables() returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select md5(f.seau || '/' || f.chemin) from fichiers_a_effacer f where coalesce(f.organisation_id = (select eff_administre()) or (select est_plateforme()), false)
$$;
-- Les mêmes questions pour un seul fichier (l'export et la politique de la migration 251).
create or replace function fichier_en_effacement(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select md5(p_seau || '/' || p_chemin) in (select fichiers_caches())
$$;
create or replace function peut_vider_fichier(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select md5(p_seau || '/' || p_chemin) in (select fichiers_vidables())
$$;
revoke all on function fichiers_caches(), fichiers_vidables(), fichier_en_effacement(text, text), peut_vider_fichier(text, text) from public, anon;
grant execute on function fichiers_caches(), fichiers_vidables(), fichier_en_effacement(text, text), peut_vider_fichier(text, text) to authenticated;
-- La politique vaut aussi pour un visiteur : sans ce droit, sa lecture du stockage tomberait en erreur au lieu de ne rien rendre. Il reçoit toujours une file vide.
grant execute on function fichiers_caches() to anon;

-- L'API du stockage annonce son geste (storage.operation) et relit la ligne qu'elle efface : la lecture n'est ouverte qu'à l'effacement. Toute autre lecture
-- (télécharger, créer un lien signé, lister) d'un fichier de la file est refusée à tout le monde. Sans cette annonce, rien ne se lit ni ne s'efface.
drop policy if exists "effacement : jamais lu" on storage.objects;
create policy "effacement : jamais lu" on storage.objects as restrictive for select to public
  using (md5(bucket_id || '/' || name) not in (select fichiers_caches()) or coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$');
drop policy if exists "effacement : relire pour effacer" on storage.objects;
create policy "effacement : relire pour effacer" on storage.objects for select to authenticated
  using (coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$' and md5(bucket_id || '/' || name) in (select fichiers_vidables()));
drop policy if exists "effacement : effacer" on storage.objects;
create policy "effacement : effacer" on storage.objects for delete to authenticated using (md5(bucket_id || '/' || name) in (select fichiers_vidables()));

-- Les fichiers à effacer maintenant. Ajoute ceux qu'un message reçu pendant un effacement a pu déposer après coup : le dossier WhatsApp d'une conversation que le registre dit
-- effacée. Une conversation absente sans être au registre est peut-être arrivée après une sauvegarde restaurée : ses fichiers restent.
create or replace function fichiers_a_vider(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := coalesce(p_org, eff_administre());
begin
  if org is null or not coalesce(org = eff_administre() or est_plateforme(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  perform set_config('gestion.effacement', 'oui', true);
  insert into fichiers_a_effacer (organisation_id, seau, chemin)
    select org, o.bucket_id, o.name from storage.objects o
    where o.bucket_id = 'whatsapp' and split_part(o.name, '/', 1) = org::text
      and not exists (select 1 from whatsapp_conversations c where c.id::text = split_part(o.name, '/', 2))
      and exists (select 1 from effacements e where e.organisation_id = org and split_part(o.name, '/', 2) = any (e.cibles::text[]))
    on conflict do nothing;
  perform set_config('gestion.effacement', '', true);
  return (select coalesce(jsonb_agg(jsonb_build_object('seau', f.seau, 'chemin', f.chemin) order by f.essais, f.id), '[]'::jsonb)
    from (select * from fichiers_a_effacer where organisation_id = org order by essais, id limit 500) f);
end
$$;
-- L'écran annonce ce qu'il a effacé ; la base regarde elle-même s'il en reste quelque chose.
create or replace function fichiers_vides(p_fichiers jsonb, p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := coalesce(p_org, eff_administre());
  n integer;
begin
  if org is null or not coalesce(org = eff_administre() or est_plateforme(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if jsonb_typeof(p_fichiers) is distinct from 'array' or jsonb_array_length(p_fichiers) > 1000 then raise exception 'Liste de fichiers invalide' using errcode = '22023'; end if;
  perform set_config('gestion.effacement', 'oui', true);
  delete from fichiers_a_effacer f using jsonb_to_recordset(p_fichiers) as x(seau text, chemin text)
    where f.organisation_id = org and f.seau = x.seau and f.chemin = x.chemin
      and not exists (select 1 from storage.objects o where o.bucket_id = f.seau and o.name = f.chemin);
  get diagnostics n = row_count;
  update fichiers_a_effacer f set essais = f.essais + 1 from jsonb_to_recordset(p_fichiers) as x(seau text, chemin text)
    where f.organisation_id = org and f.seau = x.seau and f.chemin = x.chemin;
  perform set_config('gestion.effacement', '', true);
  return jsonb_build_object('effaces', n, 'restent', (select count(*) from fichiers_a_effacer where organisation_id = org));
end
$$;
revoke all on function fichiers_a_vider(uuid), fichiers_vides(jsonb, uuid) from public, anon;
grant execute on function fichiers_a_vider(uuid), fichiers_vides(jsonb, uuid) to authenticated;

-- Une pièce jointe désigne un fichier de SON dossier, rangé sous « entreprise/dossier/ » : sans cela, effacer un dossier pourrait effacer le fichier d'un autre.
-- Posée sur les nouvelles lignes seulement ; l'effacement ignore de son côté un chemin qui n'est pas celui du dossier.
create or replace function controler_chemin_piece() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if split_part(new.chemin, '/', 1) is distinct from new.entite_id::text or split_part(new.chemin, '/', 2) is distinct from new.dossier_id::text then
    raise exception 'Le fichier n''est pas rangé dans ce dossier' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function controler_chemin_piece() from public, anon, authenticated;
drop trigger if exists controler_chemin_piece on pieces_jointes;
create trigger controler_chemin_piece before insert or update of chemin on pieces_jointes for each row execute function controler_chemin_piece();

-- Une demande du site ne se modifie pas (migration 39 et suivantes), sauf pour en retirer le nom d'une personne effacée. La variable ne suffit pas : il faut aussi
-- tourner dans une fonction de la base (une session connectée a le rôle authenticated ici).
create or replace function demandes_site_figer() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') and current_setting('gestion.effacement', true) = 'oui' then return new; end if;
  if (to_jsonb(new) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) is distinct from (to_jsonb(old) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) then
    raise exception 'Une demande du site ne se modifie pas : seul son traitement change.' using errcode = '42501';
  end if;
  if new.statut <> old.statut then
    new.traitee_le := now();
    new.traitee_par := auth.uid();
  end if;
  return new;
end
$$;

-- ---- 7. Effacer --------------------------------------------------------------------------------------------------------------------------------------------
-- Le travail lui-même, sans contrôle de droits : appelé par effacer_personne (écran) et par rejouer_effacements (maintenance).
-- Rend { refus: code, … } sans rien toucher, ou le compte de ce qui a été fait.
--   p_noms    : les noms qui ne viennent pas d'une fiche (profil WhatsApp, demande du site, nom d'un seul tenant ou de moins de cinq lettres), confirmés un à un à l'écran.
--               Un profil « Bonne Journée » ou « Pimalai Resort » ne se cherche pas dans les dossiers des autres tant que personne ne l'a lu ;
--   p_saisi   : { prenom, nom, telephone, email } quand la fiche n'existe plus ;
--   p_choix   : { argent: true, retirer: [clés], garder: [clés] }. argent : on sait qu'il reste de l'argent ouvert. retirer, garder : les lignes d'autres clients où elle est
--               citée, une par une (« mentions »). Rien de tout cela n'empêche l'effacement ;
--   p_rejeu   : la ligne du registre à refaire. Seuls comptent alors ses identifiants et ce qui existait à sa date : ni le téléphone ni le nom ne font trouver une
--               fiche créée depuis.
create or replace function effacer_personne_interne(p_org uuid, p_clients uuid[], p_conversations uuid[], p_distincts uuid[], p_demandes uuid[], p_noms text[], p_saisi jsonb, p_choix jsonb, p_rejeu effacements) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rejeu constant boolean := (p_rejeu).id is not null;
  avant constant timestamptz := (p_rejeu).fait_le;
  choix constant jsonb := coalesce(case when (p_rejeu).id is not null then (p_rejeu).choix else p_choix end, '{}'::jsonb);
  retirer constant text[] := array(select jsonb_array_elements_text(case jsonb_typeof(choix -> 'retirer') when 'array' then choix -> 'retirer' else '[]'::jsonb end));
  garder constant text[] := array(select jsonb_array_elements_text(case jsonb_typeof(choix -> 'garder') when 'array' then choix -> 'garder' else '[]'::jsonb end));
  mot text := case when (select langue from organisations where id = p_org) = 'fr' then '[effacé]' else '[erased]' end;
  nom_vide text := case when (select langue from organisations where id = p_org) = 'fr' then 'Personne effacée' else 'Erased person' end;
  jour date := jour_organisation(p_org);
  cs uuid[] := coalesce(p_clients, '{}');
  vs uuid[] := coalesce(p_conversations, '{}');
  distincts uuid[] := coalesce(p_distincts, '{}');
  ss uuid[] := coalesce(p_demandes, '{}');
  anciens uuid[] := '{}';           -- fiches déjà supprimées ou absorbées par une fusion, que le journal et la corbeille nomment encore
  s_prenom text := btrim(coalesce(p_saisi ->> 'prenom', ''));
  s_nom text := btrim(coalesce(p_saisi ->> 'nom', ''));
  s_tel text := regexp_replace(coalesce(p_saisi ->> 'telephone', ''), '\s', '', 'g');
  s_mail text := btrim(coalesce(p_saisi ->> 'email', ''));
  ds uuid[]; dk uuid[]; dt uuid[]; supprimes jsonb; seules jsonb; voyages uuid[]; docs_gardes uuid[]; rs uuid[]; fils uuid[]; liees text[];
  noms text[] := '{}'; dits text[] := '{}'; nom_affiche text; seuls text[] := '{}'; tels text[] := '{}'; mails text[] := '{}'; ids_wa text[] := '{}';
  prenoms text[] := '{}'; noms_f text[] := '{}';
  cand text[] := '{}'; cand_de uuid[] := '{}'; noms_de uuid[] := '{}'; attente text[] := '{}';
  vieux jsonb := '[]'; vieux_de jsonb := '[]'; tous_tels text[]; a_part text[] := '{}';
  parties jsonb; qui_wa jsonb; n_fichier integer := 0; fichiers_choisis integer := 0; ses_noms text[]; ses_prenoms text[];
  familles text[]; tels_partages text[] := '{}'; ecartes jsonb := '[]';
  v2 uuid[];
  crible text; motif text; motif_lie text; motif_ids text; motif_seul text; motif_mots text; m_prenoms text; m_noms text; regle text; exacte text; large text; collee text;
  a_retirer jsonb := '{}';          -- { table: [clés] }
  r record; r2 record;
  n integer; i integer;
  un_nom text;
  reserves text[] := '{}';
  vus text[] := '{}';               -- les lignes d'autres tables déjà listées
  liste jsonb; passe jsonb;
  efface jsonb := '{}'; remplace jsonb := '{}'; garde jsonb := '[]'; laisses jsonb := '{}'; candidats jsonb := '[]'; mentions jsonb := '[]'; ouvert jsonb;
  composes text[]; motif_compose text; avis text; n_numero integer := 0; n_sur integer := 0; n_voyage integer := 0; n_collee integer := 0; n_seul integer := 0; n_retirees integer := 0; n_gardees integer := 0;
  refs_supprimes jsonb; refs_gardes jsonb; entreprises jsonb;
  homonymes integer := 0; relies integer := 0; fichiers integer := 0;
  qui text; jeton_jwt text;
begin
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise exception 'Effacement indisponible : la migration 233 manque' using errcode = '0A000'; end if;
  -- Un seul effacement à la fois par organisation. Les lignes sont prises dans le même ordre que whatsapp_ranger (la conversation d'abord) : un message entrant
  -- attend, puis ouvre une conversation neuve qui ne contient que lui.
  perform pg_advisory_xact_lock(hashtextextended('effacement:' || p_org::text, 248));

  -- Au rejeu : ce que le registre nomme et qui existe encore, jamais une fiche déjà réduite.
  if rejeu then
    cs := array(select c.id from clients c where c.id = any ((p_rejeu).cibles) and not (c.telephone is null and c.email is null and c.prenom is null and c.nom in ('Personne effacée ' || left(c.id::text, 8), 'Erased person ' || left(c.id::text, 8))));
    vs := (p_rejeu).cibles; ss := (p_rejeu).cibles; distincts := (p_rejeu).distincts;
  end if;
  cs := array(select c.id from clients c join entites e on e.id = c.entite_id where c.id = any (cs) and e.organisation_id = p_org);
  -- Une conversation ou une demande d'une autre organisation ne sert pas à retrouver un numéro dans celle-ci.
  vs := array(select id from whatsapp_conversations where id = any (vs) and organisation_id = p_org);
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where s.id = any (ss) and e.organisation_id = p_org);

  -- Ses noms de fiche, aujourd'hui et avant. Le prénom et le nom se cherchent dans toute l'agence dès cinq lettres à eux deux ; plus courts, ils attendent un oui.
  for r in select c.id de, prenom p, nom n from clients c where id = any (cs)
    union all select c.id, j.details #>> '{prenom,avant}', coalesce(j.details #>> '{nom,avant}', c.nom) from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{prenom,avant}' is not null
    union all select c.id, c.prenom, j.details #>> '{nom,avant}' from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{nom,avant}' is not null
    union all select null, nullif(s_prenom, ''), nullif(s_nom, '')
  loop
    if eff_mots(r.n) = '' then continue; end if;
    if eff_mots(r.p) <> '' and length(btrim(r.p) || btrim(r.n)) >= 5 then
      if not (btrim(r.p) || ' ' || btrim(r.n)) = any (dits) then
        dits := dits || (btrim(r.p) || ' ' || btrim(r.n)); prenoms := prenoms || btrim(r.p); noms_f := noms_f || btrim(r.n);
      end if;
    else cand := cand || btrim(concat_ws(' ', btrim(r.p), btrim(r.n))); cand_de := cand_de || r.de;
    end if;
    seuls := seuls || array[btrim(r.p), btrim(r.n)];
  end loop;

  -- Ses numéros et ses adresses D'AUJOURD'HUI : la fiche et la saisie. Un ancien numéro a pu être une faute de frappe, ou revenir à quelqu'un d'autre : il ne désigne
  -- personne à lui seul (« vieux », plus bas).
  tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (select telephone t from clients where id = any (cs) union select nullif(s_tel, '')) z where eff_motif_telephone(t) is not null);
  mails := array(select distinct btrim(m) from (select email m from clients where id = any (cs) union select nullif(s_mail, '')) z where btrim(coalesce(m, '')) <> '');
  -- Les fiches déjà supprimées de la même personne, à coup sûr : désignées, absorbées par une fusion (même instant au journal), ou à son nom ET au dernier numéro ou à la dernière
  -- adresse qu'elles portaient. Un seul des deux (une homonyme, un conjoint) est une question, plus bas.
  parties := (select coalesce(jsonb_agg(to_jsonb(z)), '[]'::jsonb) from (select j.cible id, (array_agg(btrim(j.libelle) order by j.id desc) filter (where eff_mots(j.libelle) not in ('', eff_mots(mot))))[1] nom, (array_agg(j.entite_id order by j.id desc))[1] entite_id, min(j.created_at) ne, max(j.created_at) le,
      (array_agg(j.details #>> '{telephone,apres}' order by j.id desc) filter (where j.details ? 'telephone'))[1] tel, (array_agg(btrim(j.details #>> '{email,apres}') order by j.id desc) filter (where j.details ? 'email'))[1] mail
    from journal j where j.table_name = 'clients' and (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org)) and j.cible ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and not exists (select 1 from clients c where c.id::text = j.cible) group by j.cible) z);
  if rejeu then anciens := array(select x.id from jsonb_to_recordset(parties) x(id uuid) where x.id = any ((p_rejeu).cibles));
  else
    anciens := array(select x.id from jsonb_to_recordset(parties) x(id uuid, nom text, tel text, mail text) where x.id <> all (distincts) and (x.id = any (coalesce(p_clients, '{}')) or (eff_mots(x.nom) ~ ' ' and eff_est_elle(x.nom, dits || cand, prenoms, true)
      and (exists (select 1 from unnest(tels) t where meme_telephone(t, x.tel)) or exists (select 1 from unnest(mails) m where lower(m) = lower(x.mail))))));
    for i in 1..2 loop
      anciens := array(select distinct y from (select unnest(anciens) y union select x.id from jsonb_to_recordset(parties) x(id uuid) join journal j on j.cible = x.id::text and j.table_name = 'clients' and j.action = 'delete' where x.id <> all (distincts)
        and exists (select 1 from journal k where k.created_at = j.created_at and k.user_id is not distinct from j.user_id
          and ((k.table_name = 'clients' and k.action = 'update' and k.cible = any ((cs || anciens)::text[])) or (k.table_name = 'dossiers' and k.details #>> '{client_id,avant}' = j.cible and k.details #>> '{client_id,apres}' = any ((cs || anciens)::text[]))))) z);
    end loop;
  end if;
  -- Ce qu'elle a porté un jour : anciennes valeurs du journal, « Autre téléphone » et « Autre e-mail » rangés dans les notes par une fusion ou à la main. Chacun avec sa source.
  for r in select distinct on (regexp_replace(v, '\s', '', 'g')) g, case g when 'telephone' then regexp_replace(v, '\s', '', 'g') else btrim(v) end v, source from (
      select y.g, y.v, 'journal:' || j.id || ':' || y.k source from journal j, lateral (values ('telephone', j.details #>> '{telephone,avant}', 'avant'), ('telephone', j.details #>> '{telephone,apres}', 'apres'), ('email', j.details #>> '{email,avant}', 'avant'), ('email', j.details #>> '{email,apres}', 'apres')) y(g, v, k)
        where j.table_name = 'clients' and j.cible = any ((cs || anciens)::text[])
      union all select 'telephone', m[1], 'notes:' || c.id || ':t' || z.rang from clients c, regexp_matches(c.notes, '(?:Autre téléphone|Other phone) : ([^\n]+)', 'g') with ordinality z(m, rang) where c.id = any (cs)
      union all select 'email', m[1], 'notes:' || c.id || ':e' || z.rang from clients c, regexp_matches(c.notes, '(?:Autre e-mail|Other email) : ([^\n]+)', 'g') with ordinality z(m, rang) where c.id = any (cs)) x
    where case g when 'telephone' then eff_motif_telephone(v) is not null else btrim(coalesce(v, '')) ~ '^[^@\s]+@[^@\s]+$' end order by regexp_replace(v, '\s', '', 'g'), source
  loop
    continue when case r.g when 'telephone' then exists (select 1 from unnest(tels) t where right(regexp_replace(t, '[^0-9]', '', 'g'), 9) = right(regexp_replace(r.v, '[^0-9]', '', 'g'), 9)) else exists (select 1 from unnest(mails) m where lower(m) = lower(r.v)) end;
    vieux := vieux || jsonb_build_object('g', r.g, 'v', r.v, 'source', r.source);
  end loop;
  for r in select distinct j.cible::uuid de, btrim(j.libelle) n from journal j where j.table_name = 'clients' and j.cible = any (anciens::text[]) and eff_mots(j.libelle) not in ('', eff_mots(mot)) loop
    cand := cand || r.n; cand_de := cand_de || r.de;
  end loop;

  distincts := array(select distinct y from unnest(distincts) y where y <> all (cs) and y <> all (vs));
  -- Conversations : celles qu'on désigne, celles que WhatsApp dit être de la même personne, celles reliées à ses fiches ou à son numéro ET à son nom. Ni le numéro ni le lien ne
  -- suffisent : whatsapp_ranger relie d'office un inconnu à la fiche qui porte son numéro, par erreur ou depuis avant. Sans nom de profil, ou avec un seul mot, il faut le lien et le numéro d'aujourd'hui.
  -- Les autres sont soumises à une réponse plus bas.
  for i in 1..6 loop
    tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (select unnest(tels) t union select telephone from whatsapp_conversations where id = any (vs)
      union select telephone from demandes_site where id = any (ss) union select telephone_saisi from demandes_site where id = any (ss)) y where eff_motif_telephone(t) is not null);
    exit when rejeu and i > 1;
    v2 := array(select distinct c.id from whatsapp_conversations c where c.organisation_id = p_org and c.id <> all (distincts) and (c.client_id is null or c.client_id <> all (distincts))
      and (c.id = any (vs) or (c.client_id = any (cs) and (eff_mots(c.nom) = '' or eff_est_elle(c.nom, dits || cand, prenoms)) and (eff_mots(c.nom) ~ ' ' or exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)))) or (not rejeu and (c.meme_client_que = any (vs) or exists (select 1 from whatsapp_conversations o where o.id = any (vs) and o.meme_client_que = c.id)
        or (c.client_id is null and eff_mots(c.nom) ~ ' ' and exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) and eff_est_elle(c.nom, dits || cand, prenoms)))))
      and (not rejeu or c.created_at <= avant)
      -- Numéro partagé avec une fiche gardée : la conversation est aussi la sienne.
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, c.telephone)));
    exit when v2 @> vs and vs @> v2 and not rejeu;
    vs := v2;
  end loop;
  tous_tels := tels || array(select x ->> 'v' from jsonb_array_elements(vieux) x where x ->> 'g' = 'telephone');
  perform 1 from whatsapp_conversations where id = any (vs) order by id for update;
  perform 1 from clients where id = any (cs) order by id for update;
  vs := array(select id from whatsapp_conversations where id = any (vs));
  cs := array(select id from clients where id = any (cs));
  if cardinality(cs) = 0 and cardinality(vs) = 0 and cardinality(ss) = 0 and p_saisi is null and not rejeu then
    return jsonb_build_object('refus', case when exists (select 1 from whatsapp_conversations where id = any (p_conversations) and organisation_id = p_org) then 'numero_partage' else 'introuvable' end);
  end if;
  qui_wa := (select coalesce(jsonb_agg(jsonb_build_object('nom', w.nom, 'telephone', w.telephone, 'n', (select count(*) from whatsapp_messages m where m.conversation_id = w.id)) order by w.id), '[]'::jsonb) from whatsapp_conversations w where w.id = any (vs));
  ids_wa := array(select distinct bsuid from whatsapp_conversations where id = any (vs) and bsuid is not null);

  nom_affiche := coalesce((select btrim(coalesce(prenom, '') || ' ' || nom) from clients where id = any (cs) order by array_position(p_clients, id) limit 1), nullif(btrim(s_prenom || ' ' || s_nom), ''),
    (select coalesce(nom, telephone) from whatsapp_conversations where id = any (vs) order by array_position(p_conversations, id) limit 1), nullif(s_tel, ''), s_mail, '');

  -- Les noms qui ne viennent pas d'une fiche : profil WhatsApp, demande du site. Un emoji n'est pas un nom. Un nom déjà contenu dans celui de la fiche n'apprend rien.
  for r in select id de, nom n from whatsapp_conversations where id = any (vs) and eff_mots(nom) <> '' union all select id, nom from demandes_site where id = any (ss) and eff_mots(nom) <> '' loop
    cand := cand || btrim(r.n); cand_de := cand_de || r.de; seuls := seuls || btrim(r.n);
  end loop;
  for i in 1..cardinality(cand) loop
    if exists (select 1 from unnest(dits) d where string_to_array(eff_mots(d), ' ') @> string_to_array(eff_mots(cand[i]), ' ')) then noms_de := noms_de || cand_de[i];
    elsif (rejeu and cand_de[i] = any ((p_rejeu).noms_de)) or (not rejeu and cand[i] = any (coalesce(p_noms, '{}'))) then noms := noms || cand[i]; noms_de := noms_de || cand_de[i];
    elsif not cand[i] = any (attente) then attente := attente || cand[i];
    end if;
  end loop;
  seuls := array(select distinct y from unnest(seuls) y where eff_mots(y) <> '' and length(y) >= 2 and lower(y) <> lower(nom_vide));

  -- Fiche ou conversation d'un partenaire : ce n'est pas un client.
  if not rejeu then
    select jsonb_agg(distinct coalesce(p.nom, c.nom, c.telephone)) into liste from whatsapp_conversations c left join partenaires p on p.id = c.partenaire_id
      where c.id = any (vs) and (c.partenaire_id is not null or whatsapp_numero_partenaire(p_org, c.telephone));
    if liste is null then
      select jsonb_agg(distinct y.t) into liste from (select telephone t from clients where id = any (cs) union select nullif(s_tel, '')) y where y.t is not null and whatsapp_numero_partenaire(p_org, y.t);
    end if;
    if liste is not null then return jsonb_build_object('refus', 'partenaire', 'noms', liste); end if;
  end if;

  -- D'autres fiches ou conversations qui peuvent être la même personne : même téléphone, même e-mail, même nom. À trancher par la personne, jamais ici.
  -- Au rejeu, une autre fiche n'est jamais touchée : elle compte comme une autre personne.
  with siens as (select eff_mots(d) m from unnest(dits || noms || attente) d union select eff_mots(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k),
  autres as (
    select c.id, 'client' genre, btrim(coalesce(c.prenom, '') || ' ' || c.nom) nom, e.nom entreprise,
      array_remove(array[
        case when exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) then 'telephone' end,
        case when exists (select 1 from unnest(mails) m where lower(m) = lower(btrim(c.email))) then 'email' end,
        case when exists (select 1 from whatsapp_conversations w where w.id = any (vs) and w.client_id = c.id) then 'conversation' end,
        case when eff_mots(coalesce(c.prenom, '') || ' ' || c.nom) in (select m from siens where m <> '') then 'nom' end], null) raisons, null::text telephone, null::timestamptz supprimee_le
    from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and (not rejeu or c.created_at <= avant)
    union all
    select w.id, 'conversation', coalesce(w.nom, w.telephone, ''), w.telephone, array_remove(array[case when w.client_id = any (cs) then 'reliee' end, case when exists (select 1 from unnest(tous_tels) t where meme_telephone(t, w.telephone)) then case when exists (select 1 from unnest(tels) t where meme_telephone(t, w.telephone)) then 'telephone' else 'ancien_telephone' end end,
      case when eff_mots(w.nom) in (select m from siens where m <> '') then 'nom' end], null), null, null
    from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id is null or w.client_id <> all (distincts)) and (not rejeu or w.created_at <= avant)
      and w.partenaire_id is null and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, w.telephone))
    union all
    select x.id, 'supprimee', coalesce(x.nom, ''), (select e.nom from entites e where e.id = x.entite_id), array_remove(array[case when exists (select 1 from unnest(tels) t where meme_telephone(t, x.tel)) then 'telephone' end, case when exists (select 1 from unnest(mails) m where lower(m) = lower(x.mail)) then 'email' end,
      case when eff_mots(x.nom) in (select m from siens where m <> '') or (eff_mots(x.nom) ~ ' ' and eff_est_elle(x.nom, dits || cand, prenoms, true)) then 'nom' end], null), x.tel, x.le
    from jsonb_to_recordset(parties) x(id uuid, nom text, entite_id uuid, ne timestamptz, le timestamptz, tel text, mail text) where x.id <> all (anciens) and (not rejeu or x.ne <= avant))
  select jsonb_agg(to_jsonb(a) order by a.nom, a.id) filter (where a.id <> all (distincts)), count(*) filter (where (rejeu or a.id = any (distincts)) and 'nom' = any (a.raisons)),
    array_agg(a.id) filter (where (rejeu or a.id = any (distincts)) and 'telephone' = any (a.raisons))
  into liste, homonymes, v2 from autres a where cardinality(a.raisons) > 0;
  if liste is not null and not rejeu then return jsonb_build_object('refus', 'autres_fiches', 'fiches', liste); end if;
  -- Numéro d'une fiche gardée, ou d'une conversation qui n'est pas la sienne : il reste le numéro de l'autre, dans tous les textes.
  tels_partages := array(select t from unnest(tous_tels) t where exists (select 1 from clients c where c.id = any (v2) and meme_telephone(t, c.telephone)) or exists (select 1 from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and meme_telephone(t, c.telephone))
    or exists (select 1 from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and meme_telephone(t, w.telephone)));
  tels := array(select t from unnest(tels) t where t <> all (tels_partages));
  -- Un ancien numéro ou une ancienne adresse ne se retire des textes des autres qu'après un oui, comme un nom de profil. Le registre retient d'où vient chaque oui.
  for r in select x ->> 'g' g, x ->> 'v' v, x ->> 'source' source from jsonb_array_elements(vieux) x loop
    continue when r.v = any (tels_partages) or (r.g = 'telephone' and exists (select 1 from unnest(tels) t where meme_telephone(t, r.v)));
    if (rejeu and choix -> 'vieux_de' ? r.source) or (not rejeu and r.v = any (coalesce(p_noms, '{}'))) then
      if r.g = 'telephone' then tels := tels || r.v; else mails := mails || r.v; end if;
      vieux_de := vieux_de || to_jsonb(r.source);
    else a_part := a_part || r.v;
    end if;
  end loop;
  mails := array(select m from unnest(mails) m where not exists (select 1 from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and lower(btrim(c.email)) = lower(m)));

  -- Ce qui ne se retire pas des textes des autres : le nom d'un lieu, d'un service ou d'un partenaire de l'agence, celui d'une personne de l'équipe (elle a aussi sa
  -- fiche, pour un essai ou un voyage privé), les numéros et les adresses de l'agence et de ses comptes. Un homonyme gardé : son nom est aussi celui d'un autre.
  ses_noms := dits || cand || noms; ses_prenoms := prenoms;
  if homonymes > 0 then dits := '{}'; prenoms := '{}'; noms_f := '{}'; noms := '{}'; attente := '{}'; end if;
  foreach un_nom in array dits || noms || attente loop
    if exists (select 1 from (select nom v from profils where organisation_id = p_org union all select p.nom from paie_employes p join entites e on e.id = p.entite_id where e.organisation_id = p_org) y
        where string_to_array(eff_mots(y.v), ' ') @> string_to_array(eff_mots(un_nom), ' ')) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'equipe');
    elsif exists (select 1 from (select nom v from partenaires where entite_id in (select id from entites where organisation_id = p_org) union all select p.libelle from prestations p where p.entite_id in (select id from entites where organisation_id = p_org)
        union all select t.de from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org union all select t.vers from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org
        union all select nom from entites where organisation_id = p_org union all select nom from organisations where id = p_org) y where y.v ~ eff_motif_nom(un_nom)) or eff_est_lieu(p_org, un_nom, un_nom <> all (dits)) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'lieu');
    end if;
  end loop;
  attente := array(select a from unnest(attente) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  noms := array(select a from unnest(noms) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  for i in reverse cardinality(dits)..1 loop
    if ecartes @> jsonb_build_array(jsonb_build_object('nom', dits[i])) then dits := dits[:i-1] || dits[i+1:]; prenoms := prenoms[:i-1] || prenoms[i+1:]; noms_f := noms_f[:i-1] || noms_f[i+1:]; end if;
  end loop;
  for r in select t v, 'telephone' g from unnest(tels) t where exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and meme_telephone(t, c.numero_e164))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_telephone(t))
    union all select m, 'email' from unnest(mails) m where exists (select 1 from profils p where p.organisation_id = p_org and lower(btrim(p.email)) = lower(m))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_exact(m)) loop
    ecartes := ecartes || jsonb_build_object('nom', r.v, 'raison', 'equipe');
    tels := array_remove(tels, r.v); mails := array_remove(mails, r.v);
  end loop;

  -- Les dossiers.
  ds := array(select id from dossiers where client_id = any (cs) order by id);
  perform 1 from dossiers where id = any (ds) order by id for update;
  select jsonb_agg(jsonb_build_object('ref', d.ref, 'fin', f.fin) order by d.ref) into liste
    from dossiers d cross join lateral (select greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) fin) f
    where d.id = any (ds) and ((not d.annule and d.sans_suite_le is null and (f.fin >= jour or (f.fin is null and d.accepte_le is not null))) or (rejeu and d.created_at > avant));
  -- Au rejeu, un voyage en cours ou un dossier ouvert depuis : la personne est revenue. Rien n'est effacé, quelqu'un doit regarder.
  if rejeu and (liste is not null or exists (select 1 from whatsapp_messages m where m.conversation_id = any (vs) and m.envoye_le > avant)) then return jsonb_build_object('refus', 'a_revoir', 'dossiers', coalesce(liste, '[]'::jsonb)); end if;
  if liste is not null then return jsonb_build_object('refus', 'en_cours', 'dossiers', liste); end if;
  -- L'argent encore ouvert, dans les deux sens : dit avec ses montants. Il reste au dossier quoi qu'il arrive, mais on ne pourra plus joindre la personne : il faut le savoir.
  ouvert := (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from dossiers_argent_ouvert(ds) o);
  if jsonb_array_length(ouvert) > 0 and coalesce(choix ->> 'argent', '') <> 'true' then return jsonb_build_object('refus', case when rejeu then 'a_revoir' else 'argent' end, 'argent', ouvert, 'dossiers', (select jsonb_agg(distinct o -> 'ref') from jsonb_array_elements(ouvert) o)); end if;

  -- Ce qui la désigne sans équivoque, et (motif_lie) tout mot de son nom dans ce qui lui est relié.
  motif := nullif(array_to_string(array(select distinct y from unnest(array(select eff_motif_telephone(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails) m)
    || array(select eff_motif_exact(b) from unnest(ids_wa) b) || array(select eff_motif_nom(v) from unnest(noms || dits) d, lateral (values (d), (eff_inverse(d))) z(v)) || array(select eff_motif_nom(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k)) y where y is not null order by 1), '|'), '');
  motif_seul := nullif(array_to_string(array(select distinct eff_borner(eff_motif_lettres(y), y, true) from unnest(seuls) y where eff_motif_lettres(y) is not null order by 1), '|'), '');
  motif_lie := nullif(concat_ws('|', motif, motif_seul, (select string_agg(case x ->> 'g' when 'telephone' then eff_motif_telephone(x ->> 'v') else eff_motif_exact(x ->> 'v') end, '|') from jsonb_array_elements(vieux) x)), '');
  m_prenoms := nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(prenoms) y order by 1), '|'), '');
  m_noms := nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(noms_f) y order by 1), '|'), '');
  crible := eff_crible(dits || noms || mails || ids_wa, tels);
  -- Les deux relectures : ce qui est sûrement elle, et ce que quelqu'un doit lire (nom de famille seul, nom collé, coupé ou voisin).
  regle := eff_regle_sure(noms || array(select eff_inverse(y) from unnest(noms) y) || dits || array(select noms_f[k] || ' ' || prenoms[k] from generate_subscripts(noms_f, 1) k), tels);
  exacte := eff_regle_exacte(mails || ids_wa);
  familles := array(select distinct y from unnest(noms_f || array(select regexp_replace(a, '^.*\s', '') from unnest(noms) a where a ~ '\s')) y where length(replace(eff_mots(y), ' ', '')) >= 2);
  large := (select string_agg(eff_regle_mot(y), '|') from unnest(familles) y);
  collee := eff_regle_collee(prenoms, noms_f);
  large := nullif(concat_ws('|', large, collee), '');
  motif_mots := nullif(array_to_string(array(select distinct y from unnest(array(select eff_telephone_souple(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails || ids_wa) m)
    || array(select eff_borner(eff_motif_lettres(prenoms[k]) || '[ _-]?' || eff_motif_lettres(noms_f[k]), 'a') from generate_subscripts(noms_f, 1) k) || array(select eff_borner(eff_motif_lettres(noms_f[k]) || '[ _-]?' || eff_motif_lettres(prenoms[k]), 'a') from generate_subscripts(noms_f, 1) k)
    || array(select eff_motif_souple(y) from unnest(prenoms || noms_f || noms || array(select w from unnest(noms) z, regexp_split_to_table(z, '\s+') w where length(w) > 0)) y)) y where y is not null order by 1), '|'), '');

  motif_compose := (select string_agg('[[:upper:]][[:alpha:]]{1,20}[‐‑-]' || m || '|' || m || '[‐‑-][[:upper:]][[:alpha:]]+', '|') from (select eff_motif_lettres(v) m from unnest(dits || noms) d, lateral (values (d), (eff_inverse(d))) z(v) where v ~ '[A-Za-z]') y where m is not null);

  -- Citée dans le voyage en cours d'un autre client (accompagnante) : son nom y sert encore. Ces lignes ne bougent que si quelqu'un le décide.
  voyages := case when rejeu then '{}'::uuid[] else array(select d.id from dossiers d join entites e on e.id = d.entite_id where e.organisation_id = p_org and d.id <> all (ds) and not d.annule and d.sans_suite_le is null
    and greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) >= jour) end;

  -- Demandes du site : celles de ses dossiers, de son numéro ou à son nom exact.
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org
    and (s.id = any (ss) or s.dossier_id = any (ds) or (not rejeu and (eff_mots(s.nom) in (select eff_mots(d) from unnest(dits || noms) d where eff_mots(d) <> '')
      or (exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi)) and eff_mots(s.nom) ~ ' ' and eff_est_elle(s.nom, ses_noms, ses_prenoms))))));
  -- Une demande à son numéro mais au nom de quelqu'un d'autre, ou d'un seul mot : montrée, jamais supprimée sans un choix.
  reserves := array(select 'demandes_site:' || s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org and s.id <> all (ss) and exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi)));

  -- Dossiers à garder (dk) : dossier_comptable. Ceux que quelqu'un a supprimés (dt) partent en entier, qu'ils soient en corbeille ou qu'il n'en reste que des copies.
  dk := array(select d.id from dossiers d where d.id = any (ds) and dossier_comptable(d.id));
  dt := array(select (c.ligne ->> 'id')::uuid from corbeille c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.table_name = 'dossiers' and c.ligne ->> 'client_id' = any ((cs || anciens)::text[]) and (not rejeu or c.supprime_le <= avant)
    union select x.dossier_id from dossiers_disparus x join entites e on e.id = x.entite_id where e.organisation_id = p_org and x.client_id = any (cs || anciens) and (not rejeu or x.disparu_le <= avant) and not exists (select 1 from dossiers d where d.id = x.dossier_id));
  supprimes := (select coalesce(jsonb_agg(jsonb_build_object('ref', c.ligne ->> 'ref', 'recu', (select coalesce(sum((v ->> 'montant')::numeric), 0) from jsonb_array_elements(case jsonb_typeof(c.liees -> 'paiements') when 'array' then c.liees -> 'paiements' else '[]'::jsonb end) v), 'devise', coalesce((select h.ligne #>> '{contenu,devise}' from documents_historique h where h.dossier_id = (c.ligne ->> 'id')::uuid and h.ligne #>> '{contenu,devise}' <> '' order by h.ligne ->> 'type' = 'devis', h.archive_le desc, h.id desc limit 1), (select g.valeur ->> 'devise' from reglages g where g.entite_id = c.entite_id limit 1)),
      'factures', (select count(distinct h.document_id) from documents_historique h where h.dossier_id = (c.ligne ->> 'id')::uuid and h.ligne ->> 'type' <> 'devis')) order by c.ligne ->> 'ref', c.id), '[]'::jsonb) from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = any (dt::text[]));
  -- La pièce qui justifie un dossier payé : ses factures ou, sans facture, son dernier devis.
  docs_gardes := array(select id from documents where dossier_id = any (dk) and type in ('facture', 'facture_locale'))
    || array(select distinct on (x.dossier_id) x.id from documents x where x.dossier_id = any (dk) and x.type = 'devis'
      and not exists (select 1 from documents y where y.dossier_id = x.dossier_id and y.type in ('facture', 'facture_locale')) order by x.dossier_id, x.date_emission desc, x.created_at desc);
  -- Une facture ou un devis que quelqu'un a supprimé dans un dossier qui reste : sa copie part avec la personne, l'aperçu le dit.
  seules := (select coalesce(jsonb_agg(jsonb_build_object('ref', d.ref, 'type', z.t, 'n', z.n) order by d.ref, z.t), '[]'::jsonb) from (select h.dossier_id, h.ligne ->> 'type' t, count(distinct h.document_id) n from documents_historique h
      where h.dossier_id = any (dk) and not exists (select 1 from documents y where y.id = h.document_id) group by 1, 2) z join dossiers d on d.id = z.dossier_id);
  rs := array(select id from reservations where dossier_id = any (ds));
  fils := array(select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.dossier_id = any (ds) or a.whatsapp_conversation_id = any (vs)));
  select jsonb_agg(ref order by ref) into refs_supprimes from dossiers where id = any (ds) and id <> all (dk);
  select jsonb_agg(ref order by ref) into refs_gardes from dossiers where id = any (dk);
  select jsonb_agg(distinct e.nom) into entreprises from entites e where e.id in (
    select entite_id from clients where id = any (cs) union select entite_id from dossiers where id = any (ds) union select entite_id from whatsapp_conversations where id = any (vs) union select entite_id from demandes_site where id = any (ss));
  -- Les identifiants par lesquels le journal, les notifications et les copies la désignent.
  liees := array(select distinct x from (select unnest(cs || anciens || vs || ss || ds || dt || rs)::text x union select id::text from documents where dossier_id = any (ds) union select id::text from paiements where dossier_id = any (ds)
    union select id::text from taches where dossier_id = any (ds) or whatsapp_conversation_id = any (vs) union select id::text from pieces_jointes where dossier_id = any (ds)
    union select document_id::text from documents_historique where dossier_id = any (ds || dt)
    -- Parti avec un de ses dossiers, dans le même geste : ses pièces jointes, ses paiements et ses tâches n'ont plus d'autre trace que le journal.
    union select j.cible from journal k join journal j on j.created_at = k.created_at and j.user_id is not distinct from k.user_id and j.entite_id = k.entite_id where k.table_name = 'dossiers' and k.action = 'delete' and k.cible = any (dt::text[])
      -- Deux clients supprimés dans la même requête : rien ne dit quelle ligne était à qui.
      and not exists (select 1 from journal a where a.table_name = 'dossiers' and a.action = 'delete' and a.created_at = k.created_at and a.cible <> all ((ds || dt)::text[]))
      and j.action = 'delete' and j.table_name in ('documents', 'reservations', 'reservations_nets', 'paiements', 'taches', 'pieces_jointes')
    union select y ->> 'id' from corbeille c, lateral jsonb_array_elements(case jsonb_typeof(c.liees -> 'reservations') when 'array' then c.liees -> 'reservations' else '[]'::jsonb end
      || case jsonb_typeof(c.liees -> 'taches') when 'array' then c.liees -> 'taches' else '[]'::jsonb end) y where c.table_name = 'dossiers' and (c.ligne ->> 'id')::uuid = any (dt)) z where x is not null);
  motif_ids := nullif(array_to_string(array(select x from unnest(liees) x where x ~ '^[0-9a-f-]{36}$'), '|'), '');

  -- « gestion.effacement » : posée seulement par les fonctions de cette migration. Elle ouvre les demandes du site figées et le verrou de l'abonnement (migration
  -- 251) : une agence en lecture seule doit pouvoir répondre à une personne qui demande son effacement.
  perform set_config('gestion.effacement', 'oui', true);

  -- Les fichiers, avant les lignes qui les nomment. Un chemin qui n'est pas celui du dossier n'est jamais suivi.
  -- Les siens seulement. Un dossier supprimé depuis longtemps a pu laisser ses fichiers : ils sont à elle si la base a noté que ce dossier était le sien. Un fichier à son
  -- nom dans un dossier dont on ne sait plus à qui il était est montré, décoché, plus bas. Les fichiers oubliés des autres sont l'affaire de la purge (migration 249), avec son propre compte.
  insert into fichiers_a_effacer (organisation_id, seau, chemin)
    select distinct p_org, x.s, x.c from (
      select 'pieces' s, p.chemin c from pieces_jointes p where p.dossier_id = any (ds) and split_part(p.chemin, '/', 1) = p.entite_id::text and split_part(p.chemin, '/', 2) = p.dossier_id::text
        and not exists (select 1 from pieces_jointes a where a.chemin = p.chemin and a.dossier_id <> all (ds))
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 2) = any ((ds || dt)::text[]) and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org)
        and not exists (select 1 from pieces_jointes p where p.chemin = o.name and p.dossier_id <> all (ds))
      union select o.bucket_id, o.name from storage.objects o join dossiers_disparus x on x.dossier_id::text = split_part(o.name, '/', 2) where o.bucket_id = 'pieces' and split_part(o.name, '/', 1) = x.entite_id::text and x.entite_id in (select id from entites where organisation_id = p_org)
        and x.client_id = any (cs || anciens) and (not rejeu or x.disparu_le <= avant) and dossier_disparu(x.dossier_id::text) and not exists (select 1 from pieces_jointes p where p.chemin = o.name)
      -- Au rejeu, une conversation effacée née après la sauvegarde n'a plus de ligne, mais son numéro interne est au registre.
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp' and split_part(o.name, '/', 1) = p_org::text and (split_part(o.name, '/', 2) = any (vs::text[]) or (rejeu and split_part(o.name, '/', 2) = any ((p_rejeu).cibles::text[]) and not exists (select 1 from whatsapp_conversations w where w.id::text = split_part(o.name, '/', 2))))
      union select 'whatsapp', m ->> 'chemin' from whatsapp_messages w, jsonb_array_elements(w.medias) m where w.conversation_id = any (vs) and m ->> 'chemin' like p_org::text || '/' || w.conversation_id::text || '/%'
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp-sortant' and split_part(o.name, '/', 1) = p_org::text
        and exists (select 1 from whatsapp_messages w where w.conversation_id = any (vs) and w.medias::text like '%' || o.name || '%')
    ) x where x.c is not null on conflict do nothing;
  get diagnostics fichiers = row_count;

  -- Numéro partagé : la conversation reste à l'autre fiche. Déclarée par une personne connectée (whatsapp_proteger_classement remet le client sans cela).
  qui := coalesce(current_setting('request.jwt.claim.sub', true), ''); jeton_jwt := coalesce(current_setting('request.jwt.claims', true), '');
  if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
  update whatsapp_conversations w set client_id = (select c.id from clients c where c.id = any (distincts) and c.entite_id = w.entite_id and meme_telephone(c.telephone, w.telephone) limit 1), dossier_id = null
    where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id = any (cs) or w.dossier_id = any (ds));
  get diagnostics relies = row_count;
  perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);

  -- L'assistant : ses fils et sa mémoire. Les fichiers d'un autre fil qui la cite sont peut-être ceux d'un autre client : ils restent, et l'aperçu les compte.
  if motif is not null then
    select count(*) into n from agent_fichiers f where f.conversation_id <> all (fils) and (not rejeu or f.cree_le <= avant) and f.conversation_id in (
      select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.titre ~ motif or a.apercu ~ motif or exists (select 1 from agent_messages m where m.conversation_id = a.id and eff_plat(m.contenu::text) ~ motif)));
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'agent_fichiers', 'n', n, 'raison', 'fil_cite'); end if;
  end if;
  delete from agent_fichiers f where f.conversation_id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_fichiers', n);
  delete from agent_apprentissages where whatsapp_conversation_id = any (vs) or carte_id in (select id from agent_cartes where conversation_id = any (fils));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_apprentissages', n);
  delete from agent_memoire where client_id = any (cs) or conversation_id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire', n);
  delete from agent_memoire_journal where client_id = any (cs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire_journal', n);
  select count(*) into n from agent_messages where conversation_id = any (fils); efface := efface || jsonb_build_object('agent_messages', n);
  delete from agent_conversations where id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_conversations', n);

  -- WhatsApp. Les événements bruts d'abord : un événement encore à traiter ne doit pas recréer la conversation avec un ancien message.
  delete from whatsapp_evenements v where v.organisation_id is not distinct from p_org and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or exists (select 1 from unnest(tels) t where meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,from}'))) or meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,to}'))))
    or exists (select 1 from unnest(ids_wa) b where position(b in v.brut::text) > 0));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', n);
  -- Événement reçu avant le rattachement des numéros (migration 233) : sans organisation. Le sien seulement s'il vient d'un de ses messages ou d'un numéro de l'agence.
  delete from whatsapp_evenements v where v.organisation_id is null and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or (exists (select 1 from unnest(tels) t where eff_plat(v.brut::text) ~ eff_motif_telephone(t)) and (exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and c.numero_e164 = whatsapp_numero_evenement(v.type, v.brut))
      or (select count(*) from whatsapp_reglages) <= 1)));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', (efface ->> 'whatsapp_evenements')::integer + n);
  select count(*) into n from whatsapp_messages where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_messages', n);
  select count(*) into n from whatsapp_notes where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_notes', n);
  select count(*) into n from whatsapp_propositions where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_propositions', n);
  delete from taches where whatsapp_conversation_id = any (vs) or dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('taches', n);
  delete from notifications_evenements where organisation_id = p_org and (conversation_id = any (vs) or details::text ~ motif_ids);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications_evenements', n);
  delete from whatsapp_conversations where id = any (vs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_conversations', n);
  delete from demandes_site where id = any (ss);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('demandes_site', n);

  -- Les réponses aux questions de la comptabilité (migration 261, si elle est là) sur ses fiches : la réponse reste avec sa pièce, sinon la question reviendrait ; le motif est un
  -- texte libre, il part. La base resigne la ligne : elle porte alors le nom de qui efface.
  if to_regclass('public.comptabilite_reponses') is not null then
    execute 'update public.comptabilite_reponses set motif = '''' where motif <> '''' and entite_id in (select id from public.entites where organisation_id = $1) and split_part(cle, '':'', 2) in (select unnest($2)
      union all select n.id::text from public.reservations_nets n where n.reservation_id::text = any ($2) union all select b.id::text from public.banque_rapprochements b where b.organisation_id = $1 and (b.cible_id::text = any ($2) or b.cible_id in (select n.id from public.reservations_nets n where n.reservation_id::text = any ($2))))' using p_org, liees;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('comptabilite_reponses', n);
  end if;

  -- Les dossiers sans pièce comptable partent en entier (documents, réservations et pièces jointes avec eux).
  delete from pieces_jointes where dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('pieces_jointes', n);
  delete from partenaires_notifs_courses where reservation_id = any (rs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('partenaires_notifs_courses', n);
  select count(*) into n from reservations where dossier_id = any (ds) and dossier_id <> all (dk); efface := efface || jsonb_build_object('reservations', n);
  select count(*) into n from documents where dossier_id = any (ds) and id <> all (docs_gardes); efface := efface || jsonb_build_object('documents', n);
  delete from dossiers where id = any (ds) and id <> all (dk);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('dossiers', n);

  -- Les autres sont réduits à ce que la comptabilité demande.
  if cardinality(dk) > 0 then
    update documents d set contenu = d.contenu || jsonb_build_object('client_fige', (select jsonb_build_object('civilite', c.civilite, 'prenom', c.prenom, 'nom', c.nom, 'adresse', c.adresse) from clients c join dossiers x on x.client_id = c.id where x.id = d.dossier_id))
      where d.id = any (docs_gardes) and not d.contenu ? 'client_fige';
    delete from documents where dossier_id = any (dk) and id <> all (docs_gardes);
    update reservations rv set lieu_pickup = '', notes = '', champs = '{}', libelle = eff_texte(rv.libelle, motif_lie, mot), reference_partenaire = eff_texte(rv.reference_partenaire, motif_lie, mot),
      details = coalesce((select jsonb_object_agg(k, v) from jsonb_each(rv.details) x(k, v) where k in ('jours', 'lignes_ids', 'options', 'personnes_du_dossier')), '{}'::jsonb)
      where rv.dossier_id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('reservations', n);
    -- Les notes de ses propres nets : tout mot de son nom, pas seulement le nom entier (colonnes de la carte, certaines arrivent avec la migration 236).
    for r in select a.attname::text nom, format_type(a.atttypid, null) ty from pg_attribute a join carte_effacement() e on e.nom_table = 'reservations_nets' and a.attname = any (e.colonnes) where a.attrelid = 'public.reservations_nets'::regclass and not a.attisdropped loop
      execute format('update reservations_nets z set %1$I = %2$s(z.%1$I, $1, $2) from reservations y where y.id = z.reservation_id and y.dossier_id = any ($3) and z.%1$I::text ~ $1', r.nom, case r.ty when 'jsonb' then 'eff_json' else 'eff_texte' end) using motif_lie, mot, dk;
    end loop;
    update paiements set note = null where dossier_id = any (dk) and note is not null;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('paiements', n);
    update dossiers set notes = null, bandeau = null, champs = '{}', sans_suite_motif = null where id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('dossiers', n);
    garde := garde || jsonb_build_object('quoi', 'dossiers', 'n', cardinality(dk), 'raison', 'comptabilite');
    if cardinality(docs_gardes) > 0 then garde := garde || jsonb_build_object('quoi', 'documents', 'n', cardinality(docs_gardes), 'raison', 'facture'); end if;
    select count(*) into n from paiements where dossier_id = any (dk);
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'paiements', 'n', n, 'raison', 'comptabilite'); end if;
  end if;

  -- Les copies : corbeille, historique des documents, imports, coordonnées bancaires apprises. Une version de facture émise reste telle quelle, avec le nom qui y était imprimé.
  update documents_historique h set ligne = jsonb_set(h.ligne, '{contenu}', coalesce(h.ligne -> 'contenu', '{}'::jsonb) || jsonb_build_object('client_fige', y.c))
    from (select distinct on (z.d) z.d, jsonb_build_object('civilite', c.civilite, 'prenom', c.prenom, 'nom', c.nom, 'adresse', c.adresse) c from (select id d, client_id k from dossiers where id = any (ds)) z join clients c on c.id = z.k) y
    where h.dossier_id = y.d and historique_comptable(h.document_id, h.ligne) and jsonb_typeof(coalesce(h.ligne -> 'contenu', '{}'::jsonb)) = 'object' and not coalesce(h.ligne -> 'contenu', '{}'::jsonb) ? 'client_fige';
  -- Figer le nom sur une facture gardée vient d'en archiver une copie à l'instant même : elle n'apprend rien, elle ne compte pas.
  delete from documents_historique where dossier_id = any (dk) and archive_le = now() and document_id = any (docs_gardes);
  select count(*) into n from documents_historique where dossier_id = any (ds) and historique_comptable(document_id, ligne);
  if n > 0 then garde := garde || jsonb_build_object('quoi', 'documents_historique', 'n', n, 'raison', 'facture'); end if;
  delete from documents_historique where dossier_id = any (ds || dt) and not historique_comptable(document_id, ligne);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('documents_historique', n);
  delete from documents_nets_corbeille where document_id::text = any (liees);
  delete from corbeille where table_name = 'dossiers' and entite_id in (select id from entites where organisation_id = p_org) and ligne ->> 'id' = any ((ds || dt)::text[]);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('corbeille', n);
  delete from banque_contreparties where organisation_id = p_org and client_id = any (cs || anciens);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('banque_contreparties', n);
  update imports_lignes set valeurs = '{}', raison = '', cle = md5(gen_random_uuid()::text), cible_id = null, statut = case statut when 'cree' then 'retiree' else statut end where cible_id = any (cs || anciens);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('imports_lignes', n);

  -- La fiche : effacée, ou réduite à un numéro quand un dossier comptable la désigne encore.
  update clients c set civilite = null, prenom = null, nom = nom_vide || ' ' || left(c.id::text, 8), adresse = null, telephone = null, email = null, notes = null, champs = '{}'
    where c.id = any (cs) and (exists (select 1 from dossiers d where d.client_id = c.id) or exists (select 1 from corbeille k where k.table_name = 'dossiers' and k.ligne ->> 'client_id' = c.id::text));
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('clients', n);
  delete from clients c where c.id = any (cs) and not exists (select 1 from dossiers d where d.client_id = c.id) and not exists (select 1 from corbeille k where k.table_name = 'dossiers' and k.ligne ->> 'client_id' = c.id::text);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('clients', n);

  -- Les textes des autres : seuls son nom complet et ses coordonnées en partent.
  passe := eff_passer(p_org, crible, motif, m_prenoms, m_noms, mot, cs, avant, voyages, garder || reserves);
  remplace := (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (select k, sum(v::integer) v from (select * from jsonb_each_text(remplace) union all select * from jsonb_each_text(passe -> 'comptes')) z(k, v) group by k) y);
  -- Numéro partagé : son nom de profil était resté sur la conversation de l'autre. Le nom de l'autre fiche le remplace (posé par une personne, migration 70).
  if cardinality(tels_partages) > 0 then
    if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
    update whatsapp_conversations w set nom = (select btrim(coalesce(c.prenom, '') || ' ' || c.nom) from clients c where c.id = w.client_id)
      where w.organisation_id = p_org and w.id <> all (vs) and exists (select 1 from unnest(tels_partages) t where meme_telephone(t, w.telephone)) and eff_mots(w.nom) in (select eff_mots(d) from unnest(dits || noms) d);
    perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);
  end if;
  if motif_ids is not null then
    delete from notifications where organisation_id = p_org and concat_ws(' ', lien, donnees::text, cle_unique, cle_groupe) ~ motif_ids;
    get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications', n);
  end if;
  -- Le journal en dernier : les lignes que cet effacement vient d'écrire y passent aussi.
  update journal j set libelle = y.libelle, details = y.details
    from (select k.id, case when k.table_name in ('dossiers', 'documents', 'paiements', 'reservations_nets') then eff_texte(k.libelle, motif_lie, mot) else mot end libelle, eff_details(k.details) details from journal k
      where k.cible = any (liees) and (k.entite_id in (select id from entites where organisation_id = p_org) or k.organisation_id = p_org)) y
    where y.id = j.id and (j.libelle, j.details) is distinct from (y.libelle, y.details);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('journal', coalesce((remplace ->> 'journal')::integer, 0) + n);

  -- Le contrôle : tout relire. Ce qui reste est gardé pour une raison connue, ou c'est une ligne d'un autre qui la cite.
  for r in select * from eff_balayer(p_org, crible, regle, exacte, docs_gardes, avant) loop
    if r.raison is not null then
      -- Ses propres factures et leurs versions sont déjà comptées plus haut.
      if r.t <> 'documents_historique' then garde := garde || jsonb_build_object('quoi', case when r.t = 'documents' then 'documents_autres' else r.t end, 'n', cardinality(r.cles), 'raison', r.raison); end if;
    elsif not exists (select 1 from carte_effacement() c where c.nom_table = r.t) then laisses := laisses || jsonb_build_object(r.t, cardinality(r.cles));
    elsif r.t = 'journal' then
      -- Une copie : elle se nettoie sans question, sauf si la ligne qu'elle raconte a été gardée exprès.
      a_retirer := jsonb_set(a_retirer, '{journal}', (select coalesce(jsonb_agg(j.id::text), '[]'::jsonb) from journal j where j.id = any (r.cles::bigint[]) and not exists (select 1 from unnest(garder) g where g = j.table_name || ':' || j.cible)));
    else
      -- « Marie-Sue Leeman » contient « Sue Leeman » sans être elle : le contrôle, qui ignore les traits d'union, la voit ; elle se montre, décochée.
      composes := eff_composes(p_org, r.t, r.cles, motif_compose, regle, exacte);
      for r2 in select m from jsonb_array_elements(eff_phrases(p_org, r.t, r.cles, motif_mots, voyages, 2147483647)) m loop
        avis := case when r2.m ? 'voyage' then 'voyage' when r2.m ->> 'cle' = any (reserves) then 'numero' when r2.m ->> 'cle' = any (composes) then 'nom_seul' else 'sur' end;
        if avis = 'voyage' then n_voyage := n_voyage + 1; elsif avis = 'numero' then n_numero := n_numero + 1; elsif avis = 'nom_seul' then n_seul := n_seul + 1; else n_sur := n_sur + 1; end if;
        if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array((r2.m - 'voyage') || jsonb_build_object('avis', avis)
          -- À qui est la demande : sans ce nom, personne ne peut trancher.
          || case when avis = 'numero' then (select jsonb_build_object('extrait', btrim(concat_ws(' ', d.nom, d.telephone))) from demandes_site d where 'demandes_site:' || d.id = r2.m ->> 'cle') else '{}'::jsonb end); end if;
        if (avis <> 'sur' and r2.m ->> 'cle' = any (retirer)) or (avis = 'sur' and not r2.m ->> 'cle' = any (garder)) then
          a_retirer := jsonb_set(a_retirer, array[r.t], coalesce(a_retirer -> r.t, '[]'::jsonb) || to_jsonb(substr(r2.m ->> 'cle', length(r.t) + 2)));
        else n_gardees := n_gardees + 1;
        end if;
      end loop;
    end if;
  end loop;
  -- Son nom de famille seul (« Mme Quartefeuille ») est peut-être celui d'un proche. Collé, coupé ou écrit autrement, c'est sans doute elle. Jamais retiré sans un choix,
  -- toujours compté, et montré quand le texte n'est pas celui d'un collègue.
  for r in select * from eff_chercher(p_org, eff_crible(familles || dits, '{}'), large, collee, cs || docs_gardes, avant) loop
    -- Une ligne du journal sur une ligne déjà listée suivra sa décision.
    if r.t = 'journal' then r.cles := array(select j.id::text from journal j where j.id = any (r.cles::bigint[]) and j.cible <> all (vus)); else vus := vus || r.cles; end if;
    for r2 in select m, substr(m ->> 'cle', length(r.t) + 2) = any (r.collees) proche from jsonb_array_elements(eff_phrases(p_org, r.t, array(select k from unnest(r.cles) k where not mentions @> jsonb_build_array(jsonb_build_object('cle', r.t || ':' || k)) and not coalesce(a_retirer -> r.t, '[]'::jsonb) ? k), motif_mots, '{}', 2147483647)) m loop
      if r2.proche then n_collee := n_collee + 1; else n_seul := n_seul + 1; end if;
      if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array((r2.m - 'voyage') || jsonb_build_object('avis', case when r2.proche then 'proche' else 'nom_seul' end)); end if;
      if r2.m ->> 'cle' = any (retirer) then a_retirer := jsonb_set(a_retirer, array[r.t], coalesce(a_retirer -> r.t, '[]'::jsonb) || to_jsonb(substr(r2.m ->> 'cle', length(r.t) + 2)));
      else n_gardees := n_gardees + 1;
      end if;
    end loop;
  end loop;
  -- Un nom qui n'est pas celui d'une fiche attend un oui : combien de lignes le portent, et lesquelles.
  foreach un_nom in array attente loop
    liste := '[]'; n := 0;
    for r in select * from eff_chercher(p_org, eff_crible(array[un_nom], '{}'), eff_regle_sure(array[un_nom, eff_inverse(un_nom)], '{}'), null, cs || docs_gardes, avant) loop
      continue when r.t = 'journal';
      n := n + cardinality(r.cles);
      liste := liste || eff_phrases(p_org, r.t, r.cles, eff_motif_nom(un_nom) || '|' || eff_motif_nom(eff_inverse(un_nom)), '{}', case when eff_montrable(r.t) then least(5, 20 - jsonb_array_length(liste)) else 0 end);
    end loop;
    candidats := candidats || jsonb_build_object('nom', un_nom, 'n', n, 'extraits', liste);
  end loop;

  -- Un ancien numéro ou une ancienne adresse : de même.
  foreach un_nom in array a_part loop
    liste := '[]'; n := 0;
    for r in select * from eff_chercher(p_org, eff_crible(case when un_nom ~ '@' then array[un_nom] else '{}' end, case when un_nom ~ '@' then '{}' else array[un_nom] end), case when un_nom ~ '@' then replace(eff_mots(un_nom), ' ', ' ?') else eff_regle_sure('{}', array[un_nom]) end, null, cs || docs_gardes, avant) loop
      continue when r.t = 'journal';
      n := n + cardinality(r.cles);
      liste := liste || eff_phrases(p_org, r.t, r.cles, case when un_nom ~ '@' then eff_motif_exact(un_nom) else eff_telephone_souple(un_nom) end, '{}', case when eff_montrable(r.t) then least(5, 20 - jsonb_array_length(liste)) else 0 end);
    end loop;
    candidats := candidats || jsonb_build_object('nom', un_nom, 'ancien', true, 'n', n, 'extraits', liste);
  end loop;

  -- Un fichier à son nom entier, dans un dossier supprimé avant la 248 : rien ne dit à qui était le dossier. La clé ne porte pas le nom, elle va au registre.
  for r in select o.name chemin, md5('pieces/' || o.name) c from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org) and regle is not null and eff_touche(case when motif_compose is null then substr(o.name, 75) else regexp_replace(regexp_replace(regexp_replace(substr(o.name, 75), '(passe?ports?|visas?|billets?|tickets?|photos?|scans?|copies?|copy|cartes?|card|contrats?|factures?|vouchers?|devis|permis)[ _‐‑-]+', '', 'gi'), '[ _‐‑-]+(passe?ports?|visas?|billets?|tickets?|photos?|scans?|copies?|copy|cartes?|card|contrats?|factures?|vouchers?|devis|permis)(?![[:alpha:]])', '', 'gi'), motif_compose, ' ¤ ', 'g') end, regle, null)
        and dossier_disparu(split_part(o.name, '/', 2), case when rejeu then avant else 'infinity' end)
      and not exists (select 1 from dossiers_disparus x where x.dossier_id::text = split_part(o.name, '/', 2) and x.client_id is not null) and not exists (select 1 from fichiers_a_effacer f where f.seau = 'pieces' and f.chemin = o.name) order by o.name
  loop
    n_fichier := n_fichier + 1;
    if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array(jsonb_build_object('cle', 'fichier:' || r.c, 'table', 'pieces_jointes', 'extrait', substr(r.chemin, 75), 'avis', 'fichier')); end if;
    if 'fichier:' || r.c = any (retirer) then
      insert into fichiers_a_effacer (organisation_id, seau, chemin) values (p_org, 'pieces', r.chemin) on conflict do nothing;
      n_retirees := n_retirees + 1; fichiers_choisis := fichiers_choisis + 1;
    else n_gardees := n_gardees + 1;
    end if;
  end loop;

  -- Les décisions, puis une dernière lecture des tables touchées : ce qui résiste est dit.
  if a_retirer <> '{}'::jsonb then
    a_retirer := jsonb_set(a_retirer, '{journal}', (select coalesce(jsonb_agg(distinct y), '[]'::jsonb) from (select jsonb_array_elements_text(coalesce(a_retirer -> 'journal', '[]'::jsonb)) y union select j.id::text from journal j
      where j.cible in (select jsonb_array_elements_text(v) from jsonb_each(a_retirer) z(k, v) where k <> 'journal') and (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org))) z));
  end if;
  for r in select k t, array(select jsonb_array_elements_text(v)) cles from jsonb_each(a_retirer) z(k, v) loop
    n := eff_retirer(p_org, r.t, r.cles, motif_mots, m_prenoms, m_noms, mot, nullif(concat_ws('|', regle, large), ''), exacte);
    if r.t <> 'journal' or exists (select 1 from unnest(r.cles) k where 'journal:' || k = any (retirer)) then n_retirees := n_retirees + case when r.t = 'journal' then (select count(*)::integer from unnest(r.cles) k where 'journal:' || k = any (retirer)) else n end; end if;
  end loop;
  if a_retirer <> '{}'::jsonb then
    for r in select b.t, (select count(*) from unnest(b.cles) k where a_retirer -> b.t ? k) reste from eff_balayer(p_org, crible, regle, exacte, docs_gardes, avant, array(select jsonb_object_keys(a_retirer))) b where b.raison is null loop
      if r.reste > 0 then laisses := laisses || jsonb_build_object(r.t, r.reste); end if;
    end loop;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'nom', nom_affiche, 'entreprises', coalesce(entreprises, '[]'::jsonb), 'dossiers_effaces', coalesce(refs_supprimes, '[]'::jsonb), 'dossiers_gardes', coalesce(refs_gardes, '[]'::jsonb),
    'efface', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(efface) z(k, v) where v <> '0'::jsonb),
    'remplace', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(remplace) z(k, v) where v <> '0'::jsonb),
    'garde', garde, 'argent', ouvert, 'dossiers_supprimes', supprimes, 'documents_supprimes', seules, 'fichiers', fichiers, 'homonymes', homonymes, 'ecartes', ecartes, 'extraits', passe -> 'extraits', 'candidats', candidats, 'anciennes', cardinality(anciens), 'conversations', qui_wa,
    'mentions', mentions, 'mentions_n', jsonb_build_object('sur', n_sur, 'voyage', n_voyage, 'numero', n_numero, 'proche', n_collee, 'nom_seul', n_seul, 'fichier', n_fichier),
    -- Ce qui dépend des choix : hors du jeton, pour que cocher une ligne ne périme pas l'aperçu.
    'decisions', jsonb_build_object('retirees', n_retirees, 'gardees', n_gardees, 'laisses', laisses, 'fichiers_choisis', fichiers_choisis),
    'cherches', to_jsonb(array(select distinct y from unnest(dits || noms || mails || tels) y order by 1)), 'numeros_partages', cardinality(tels_partages), 'conversations_gardees', relies,
    'cibles', to_jsonb(array(select distinct y from unnest(cs || anciens || vs || ss) y order by 1)), 'distincts', to_jsonb(distincts), 'noms_de', to_jsonb(array(select distinct y from unnest(noms_de) y where y is not null order by 1)), 'vieux_de', vieux_de));
end
$$;
revoke all on function effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, jsonb, effacements) from public, anon, authenticated;

-- Écrire au registre : des identifiants internes et des comptes, rien qui désigne la personne hors de la base, pas même une empreinte (un numéro de téléphone haché
-- se retrouve en essayant tous les numéros).
create or replace function noter_effacement(p_org uuid, p_genre text, p_bilan jsonb, p_choix jsonb default '{}') returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  recu uuid;
begin
  insert into effacements (organisation_id, genre, fait_par, cibles, distincts, noms_de, choix, perimetre)
    values (p_org, p_genre, auth.uid(), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'cibles', '[]'::jsonb))::uuid), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'distincts', '[]'::jsonb))::uuid),
      array(select jsonb_array_elements_text(coalesce(p_bilan -> 'noms_de', '[]'::jsonb))::uuid), coalesce(p_choix, '{}'::jsonb) || jsonb_build_object('vieux_de', coalesce(p_bilan -> 'vieux_de', '[]'::jsonb)),
      jsonb_build_object('efface', coalesce(p_bilan -> 'efface', '{}'::jsonb), 'remplace', coalesce(p_bilan -> 'remplace', '{}'::jsonb), 'fichiers', coalesce(p_bilan -> 'fichiers', '0'::jsonb)) || coalesce(p_bilan -> 'decisions', '{}'::jsonb))
    returning id into recu;
  return recu;
end
$$;
revoke all on function noter_effacement(uuid, text, jsonb, jsonb) from public, anon, authenticated;

-- « statement_timeout » : PostgREST le lit sur la fonction et l'applique à l'appel (8 secondes sinon). Relire toute l'agence peut demander plus.
create or replace function effacer_personne(p_clients uuid[] default '{}', p_conversations uuid[] default '{}', p_distincts uuid[] default '{}', p_essai boolean default true, p_jeton text default null, p_noms text[] default '{}', p_saisi jsonb default null, p_choix jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public, pg_temp set statement_timeout = '60s' as $$
declare
  org uuid := eff_administre();
  b jsonb;
  jeton text;
  recu uuid;
begin
  if org is null then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if cardinality(coalesce(p_clients, '{}')) + cardinality(coalesce(p_conversations, '{}')) > 20 or cardinality(coalesce(p_distincts, '{}')) > 200 or cardinality(coalesce(p_noms, '{}')) > 50 then raise exception 'Une personne à la fois' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_choix, '{}'::jsonb)) <> 'object' or length(p_choix::text) > 40000 then raise exception 'Choix invalides' using errcode = '22023'; end if;
  if p_saisi is not null then
    -- Un nom de famille seul effacerait des inconnus : il faut le prénom avec, un numéro entier ou une adresse.
    if jsonb_typeof(p_saisi) <> 'object' or length(p_saisi::text) > 1000 then raise exception 'Saisie invalide' using errcode = '22023'; end if;
    if not (eff_mots(p_saisi ->> 'prenom') <> '' and eff_mots(p_saisi ->> 'nom') <> '') and (coalesce(btrim(p_saisi ->> 'prenom'), '') || coalesce(btrim(p_saisi ->> 'nom'), '') <> ''
        or (eff_motif_telephone(p_saisi ->> 'telephone') is null and coalesce(p_saisi ->> 'email', '') !~ '^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$')) then return jsonb_build_object('refus', 'saisie'); end if;
  elsif cardinality(coalesce(p_clients, '{}')) + cardinality(coalesce(p_conversations, '{}')) = 0 then raise exception 'Une personne à la fois' using errcode = '22023';
  end if;
  begin
    b := effacer_personne_interne(org, p_clients, p_conversations, p_distincts, '{}', p_noms, p_saisi, p_choix, null);
    if b ->> 'refus' = 'introuvable' then raise exception 'Personne introuvable dans votre agence' using errcode = '42501'; end if;
    -- Saisie sans la moindre trace : le dire, sans écrire au registre. Les fichiers oubliés d'autres dossiers ne sont pas une trace d'elle.
    if not b ? 'refus' and p_saisi is not null and b -> 'efface' = '{}' and b -> 'remplace' = '{}' and jsonb_array_length(b -> 'garde') = 0 and jsonb_array_length(b -> 'mentions') = 0 and b #> '{decisions,laisses}' = '{}'
      and not exists (select 1 from jsonb_array_elements(b -> 'candidats') c where (c ->> 'n')::integer > 0) then b := jsonb_build_object('refus', 'aucune_trace'); end if;
    -- Un refus ne touche rien (les contrôles passent avant la première écriture). L'exception le garantit même si un contrôle futur arrivait trop tard.
    if b ? 'refus' then raise exception 'refus' using errcode = 'GE250'; end if;
    jeton := md5((b - 'nom' - 'cherches' - 'decisions')::text);
    -- L'essai a tout fait : il s'annule ici et ne garde que le compte.
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
    recu := noter_effacement(org, 'personne', b, p_choix);
    insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'effacements', 'delete', recu::text, '', jsonb_build_object('lignes', (select coalesce(sum(v::integer), 0) from jsonb_each_text(b -> 'efface') x(k, v)), 'fichiers', b -> 'fichiers'));
  exception
    when sqlstate 'GE248' then return (b - 'cibles' - 'distincts' - 'noms_de' - 'vieux_de') || jsonb_build_object('essai', true, 'jeton', jeton);
    when sqlstate 'GE249' then return jsonb_build_object('refus', 'perime');
    when sqlstate 'GE250' then return b;
  end;
  perform set_config('gestion.effacement', '', true);
  return (b - 'cibles' - 'distincts' - 'noms_de' - 'vieux_de' - 'nom' - 'cherches' - 'extraits' - 'mentions' - 'candidats' - 'conversations') || jsonb_build_object('essai', false, 'recu', recu, 'fait_le', now());
end
$$;
revoke all on function effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb, jsonb) from public, anon;
grant execute on function effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb, jsonb) to authenticated;

-- Le registre de l'organisation, pour son administration générale : date, portée, comptes. Pas les identifiants.
create or replace function effacements_faits(p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := eff_administre();
begin
  if org is null or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  return jsonb_build_object(
    'effacements', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'genre', e.genre, 'fait_le', e.fait_le, 'fait_par', e.fait_par, 'perimetre', e.perimetre, 'rejoue_le', e.rejoue_le) order by e.fait_le desc), '[]'::jsonb)
      from (select * from effacements where organisation_id = org order by fait_le desc limit 100) e),
    'fichiers_en_attente', (select count(*) from fichiers_a_effacer where organisation_id = org));
end
$$;
revoke all on function effacements_faits(uuid) from public, anon;
grant execute on function effacements_faits(uuid) to authenticated;

-- ---- 8. Après la restauration d'une sauvegarde ----------------------------------------------------------------------------------------------------------------
-- Le registre sort en JSON (registre_effacements) et revient en paramètre : celui de la base restaurée est aussi vieux que la sauvegarde.
create or replace function registre_effacements() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.fait_le, e.id), '[]'::jsonb) from effacements e
$$;
-- À blanc d'abord : la liste de ce qui serait refait, ligne par ligne du registre, et un jeton. Puis le même appel avec p_essai = false et ce jeton.
--   a_refaire : la personne ou l'agence est revenue avec la sauvegarde ;      deja_fait : rien à reprendre ;
--   a_revoir  : elle a un voyage en cours, un solde, un dossier ou un message d'après l'effacement. Rien n'est touché : à décider depuis l'écran ;
--   sans_cible: effacement fait sur un nom saisi, sans fiche. Le registre ne garde pas les noms : à refaire depuis l'écran avec la demande reçue.
-- « fichiers » : chaque fichier que le passage réel mettra en file, un par un. Rien d'autre ne sera supprimé du stockage.
-- « ok » est faux dès qu'il reste quelque chose à faire à la main.
create or replace function rejouer_effacements(p_registre jsonb default '[]', p_essai boolean default true, p_jeton text default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e effacements;
  b jsonb;
  liste jsonb := '[]';
  etat text;
  jeton text;
  sortie jsonb;
  derniere bigint;
begin
  if jsonb_typeof(coalesce(p_registre, '[]'::jsonb)) <> 'array' then raise exception 'Registre attendu : la liste rendue par registre_effacements()' using errcode = '22023'; end if;
  begin
    insert into effacements select * from jsonb_populate_recordset(null::effacements, coalesce(p_registre, '[]'::jsonb)) on conflict (id) do nothing;
    for e in select * from effacements order by fait_le, id loop
      b := '{}';
      derniere := coalesce((select max(id) from fichiers_a_effacer), 0);
      if not exists (select 1 from organisations where id = e.organisation_id) then etat := 'deja_fait';
      elsif e.genre = 'organisation' then
        if to_regprocedure('public.effacer_organisation_interne(uuid)') is null then raise exception 'migration 249 absente : effacement d''une organisation non rejoué'; end if;
        execute 'select effacer_organisation_interne($1)' into b using e.organisation_id;
        if b ? 'refus' then raise exception 'effacement % (agence) non rejoué : %', e.id, b ->> 'refus'; end if;
        etat := 'a_refaire';
      elsif cardinality(e.cibles) = 0 then etat := 'sans_cible';
      else
        b := effacer_personne_interne(e.organisation_id, '{}', '{}', '{}', '{}', '{}', null, null, e);
        etat := case when b ->> 'refus' = 'a_revoir' then 'a_revoir' when b ? 'refus' then null when b -> 'efface' = '{}' and b -> 'remplace' = '{}' and b #>> '{decisions,retirees}' = '0' and b -> 'fichiers' = '0' then 'deja_fait' else 'a_refaire' end;
        if etat is null then raise exception 'effacement % non rejoué : %', e.id, b ->> 'refus'; end if;
      end if;
      if etat = 'a_refaire' then update effacements set rejoue_le = now() where id = e.id; end if;
      liste := liste || jsonb_strip_nulls(jsonb_build_object('id', e.id, 'genre', e.genre, 'organisation_id', e.organisation_id, 'fait_le', e.fait_le, 'etat', etat, 'efface', b -> 'efface', 'remplace', b -> 'remplace', 'dossiers', coalesce(b -> 'dossiers', b -> 'dossiers_effaces'),
        'reste', nullif(b #> '{decisions,laisses}', '{}'::jsonb), 'fichiers', (select coalesce(jsonb_agg(f.seau || '/' || f.chemin order by f.seau, f.chemin), '[]'::jsonb) from fichiers_a_effacer f where f.id > derniere)));
    end loop;
    jeton := md5(liste::text);
    sortie := jsonb_build_object('ok', not exists (select 1 from jsonb_array_elements(liste) l where l ->> 'etat' in ('a_revoir', 'sans_cible') or l ? 'reste'), 'essai', coalesce(p_essai, true), 'registre', jsonb_array_length(liste),
      'rejoues', (select count(*) from jsonb_array_elements(liste) l where l ->> 'etat' = 'a_refaire'), 'liste', liste);
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
  exception
    when sqlstate 'GE248' then return sortie || jsonb_build_object('jeton', jeton);
    when sqlstate 'GE249' then raise exception 'La base ou le registre a changé depuis le passage à blanc : relancer rejouer_effacements(registre), relire la liste, puis donner son jeton' using errcode = '22023';
  end;
  perform set_config('gestion.effacement', '', true);
  return sortie || jsonb_build_object('fichiers_en_attente', (select count(*) from fichiers_a_effacer));
end
$$;
revoke all on function registre_effacements(), rejouer_effacements(jsonb, boolean, text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function registre_effacements(), rejouer_effacements(jsonb, boolean, text) to service_role;
    grant select on effacements, fichiers_a_effacer to service_role;
  end if;
end
$$;

commit;
