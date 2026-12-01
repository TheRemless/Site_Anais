-- Gestion : migration 207 (01.12.2026), relevé mensuel par partenaire pour la fiduciaire.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (ajout seulement). Idempotente. Suppose les migrations
-- 36 (fiduciaire par entreprise), 157 (jour de l'organisation) et 191 (fiduciaire par réglage). Retour : retour-207-releves-partenaires.sql.
--
-- Un relevé n'est pas une facture : il récapitule, pour un partenaire et un mois de service, les services, les factures déjà émises (une par
-- service, migration 28), les commissions reçues et les nets payés. Aucun numéro fiscal, aucune écriture dans les factures.
--   * Allumé par entreprise : reglages.fiduciaire.releves (faux sans réglage).
--   * La base rend les lignes brutes d'un mois (fiduciaire_releve_lignes) ; les totaux se calculent dans l'outil (releves-calc.mjs), la même
--     règle pour la base et la démonstration. Le navigateur ne fournit jamais un montant : « préparer » copie les lignes lues par la base.
--   * Un relevé a des versions. La version envoyée est figée : un avoir ou un net corrigé ensuite ne la modifie pas, l'outil montre l'écart et
--     une nouvelle version se prépare à côté.
--   * Le relevé contient les nets : droits « fiduciaire.gerer » ET « partenaires.nets », et vue de tous les dossiers de l'entreprise.
--   * Une version téléchargée ou partagée (telecharge_le, noté par l'outil) ne se réécrit plus : « préparer » en crée une nouvelle si les
--     chiffres ont changé, pour que la version marquée envoyée reste le PDF parti (relecture R405-02).
--   * Un service sans date est rangé au mois de sa première facture, sinon au mois de son paiement (net payé, sinon commission reçue)
--     (décision de Jérémy, relecture R405-01).

begin;

do $$
begin
  if to_regprocedure('public.fiduciaire_emetteur(uuid)') is null or to_regprocedure('public.jour_organisation(uuid)') is null then
    raise exception 'migration 207 : jouer d''abord les migrations 36 et 157';
  end if;
end $$;

create table if not exists fiduciaire_releves (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  entite_id uuid not null references entites (id) on delete cascade,
  -- Le partenaire : son identifiant, ou « nom:… » pour d'anciennes factures sans identifiant. Pas de clé étrangère : un partenaire
  -- supprimé ne réécrit pas un relevé.
  partenaire_cle text not null check (partenaire_cle <> ''),
  mois date not null check (extract(day from mois) = 1),
  version integer not null check (version >= 1),
  contenu jsonb not null check (jsonb_typeof(contenu) = 'object'),
  prepare_le timestamptz not null default now(),
  prepare_par uuid default auth.uid(),
  envoye_le date,
  envoye_par uuid,
  telecharge_le timestamptz,
  unique (entite_id, partenaire_cle, mois, version)
);
alter table fiduciaire_releves add column if not exists telecharge_le timestamptz;
create index if not exists fiduciaire_releves_mois on fiduciaire_releves (entite_id, mois);

-- Une version envoyée est figée : seule la mention d'envoi peut se retirer.
create or replace function fiduciaire_releve_figer() returns trigger language plpgsql as $$
begin
  if old.envoye_le is not null and (to_jsonb(new) - array['envoye_le', 'envoye_par']) is distinct from (to_jsonb(old) - array['envoye_le', 'envoye_par']) then
    raise exception 'Un relevé envoyé ne se modifie pas : préparez une nouvelle version.' using errcode = '42501';
  end if;
  return new;
end
$$;
drop trigger if exists figer on fiduciaire_releves;
create trigger figer before update on fiduciaire_releves for each row execute function fiduciaire_releve_figer();

-- Qui voit les relevés d'une entreprise.
create or replace function fiduciaire_releve_voit(p_entite uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(a_permission(p_entite, 'fiduciaire.gerer') and a_permission(p_entite, 'partenaires.nets') and voit_tout(p_entite), false)
$$;
revoke all on function fiduciaire_releve_voit(uuid) from public, anon;
grant execute on function fiduciaire_releve_voit(uuid) to authenticated;

alter table fiduciaire_releves enable row level security;
revoke all on fiduciaire_releves from anon, authenticated;
grant select on fiduciaire_releves to authenticated;
drop policy if exists "lire les releves fiduciaire" on fiduciaire_releves;
create policy "lire les releves fiduciaire" on fiduciaire_releves for select to authenticated using (fiduciaire_releve_voit(entite_id));

-- Les lignes d'un mois (date du service). Une ligne par service et par prestataire :
--   service     : un service du mois, avec ce que son prestataire actuel a comme factures ; un service annulé sans argent ni facture est omis ;
--   autre       : un prestataire qui n'est plus celui du service, encore porteur de factures sur ce service ;
--   supprime    : des factures d'un service supprimé, rangées au mois de la première (la date du service n'existe plus).
-- Le mois d'un service est celui de sa date ; sans date, celui de sa première facture, sinon de son net payé, sinon de sa commission reçue.
-- Mêmes règles que releveLignesLocales() dans src/gestion/js/releves-local.mjs.
create or replace function fiduciaire_releve_lignes(p_entite uuid, p_mois date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  -- Le premier jour du mois demandé (le jour courant n'est jamais lu ici).
  debut date := make_date(extract(year from p_mois)::int, extract(month from p_mois)::int, 1);
  fin date := (make_date(extract(year from p_mois)::int, extract(month from p_mois)::int, 1) + interval '1 month')::date;
  sortie jsonb;
begin
  if p_mois is null or not fiduciaire_releve_voit(p_entite) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  with serv as (
    select r.id, r.libelle, r.date_service, r.statut, coalesce(r.paye_sur_place, false) as sur_place, r.montant_vente, r.dossier_id,
           p.id as pid, p.nom as pnom, coalesce(p.contact->>'adresse', '') as padresse,
           d.ref, coalesce(d.annule, false) or r.statut = 'annule' as annule,
           fiduciaire_initiales(c.prenom) || fiduciaire_initiales(c.nom) as client,
           -- Le jour qui range le service dans un mois (relecture R405-01).
           coalesce(r.date_service,
                    (select min(f.date_facture) from fiduciaire_factures f where f.reservation_id = r.id and f.entite_id = p_entite),
                    n0.paye_le, n0.commission_recue_le) as jour
    from reservations r
      left join partenaires p on p.id = r.partenaire_id and p.entite_id = r.entite_id
      left join dossiers d on d.id = r.dossier_id
      left join clients c on c.id = d.client_id
      left join reservations_nets n0 on n0.reservation_id = r.id
    where r.entite_id = p_entite
  ), fac as (
    select f.reservation_id,
           coalesce(f.destinataire_id::text, case when f.destinataire->>'nom' = s.pnom then s.pid::text end, 'nom:' || coalesce(f.destinataire->>'nom', '')) as cle,
           f.id, f.numero, f.type, f.date_facture, f.montant, f.devise, f.libelle, f.cas, f.destinataire, f.created_at
    from fiduciaire_factures f left join serv s on s.id = f.reservation_id
    where f.entite_id = p_entite
  ), groupes as (
    select reservation_id, cle, min(date_facture) as premiere,
           jsonb_agg(jsonb_build_object('numero', numero, 'type', type, 'date', date_facture, 'montant', montant, 'devise', devise) order by date_facture, created_at, numero) as factures,
           (array_agg(libelle order by created_at desc))[1] as libelle, (array_agg(cas order by created_at desc))[1] as cas,
           (array_agg(destinataire order by created_at desc))[1] as dest
    from fac group by reservation_id, cle
  ), lignes as (
    select coalesce(s.pid::text, '') as cle, coalesce(s.jour, debut) as tri, coalesce(s.ref, '') as ref, s.id as res,
           jsonb_build_object(
             'cle', coalesce(s.pid::text, ''), 'partenaire', coalesce(s.pnom, ''), 'adresse', coalesce(s.padresse, ''), 'reservation_id', s.id,
             'origine', 'service', 'dossier', coalesce(s.ref, ''), 'client', coalesce(s.client, ''), 'libelle', s.libelle, 'date_service', s.date_service,
             'annule', s.annule, 'sur_place', s.sur_place, 'vente', s.montant_vente,
             'remise', case when s.sur_place or s.annule then 0 else remise_reservation(s.id) end,
             'net_prevu', n.net_prevu, 'net_paye', n.net_paye, 'paye_le', n.paye_le,
             -- Les versements d'un net payé en plusieurs fois (migration 198) : lus s'ils existent, la 207 n'en dépend pas.
             'versements', to_jsonb(n) -> 'paye_versements',
             'commission_prevue', n.commission_prevue, 'commission_recue', n.commission_recue, 'commission_recue_le', n.commission_recue_le,
             'client_regle', coalesce(rs.total, 0) > 0 and rs.recu >= rs.total,
             'client_regle_le', (select max(pa.date) from paiements pa where pa.dossier_id = s.dossier_id),
             'factures', coalesce(g.factures, '[]'::jsonb)) as l
    from serv s
      left join reservations_nets n on n.reservation_id = s.id
      left join dossiers_resume rs on rs.dossier_id = s.dossier_id
      left join groupes g on g.reservation_id = s.id and g.cle = s.pid::text
    where s.jour >= debut and s.jour < fin
      and (not s.annule or g.factures is not null or coalesce(n.net_paye, 0) <> 0 or coalesce(n.commission_recue, 0) <> 0)
    union all
    select g.cle, coalesce(s.jour, g.premiere), coalesce(s.ref, ''), g.reservation_id,
           jsonb_build_object(
             'cle', g.cle, 'partenaire', coalesce(g.dest->>'nom', ''), 'adresse', coalesce(g.dest->>'adresse', ''), 'reservation_id', g.reservation_id,
             'origine', case when s.id is null then 'supprime' else 'autre' end, 'dossier', coalesce(s.ref, ''), 'client', coalesce(s.client, ''),
             'libelle', coalesce(s.libelle, g.libelle), 'date_service', s.date_service, 'sur_place', g.cas = 'sur_place', 'factures', g.factures)
    from groupes g left join serv s on s.id = g.reservation_id
    where (s.id is not null and s.jour >= debut and s.jour < fin and g.cle is distinct from s.pid::text)
       or (s.id is null and g.premiere >= debut and g.premiere < fin)
  )
  select coalesce(jsonb_agg(l order by cle, tri, ref, res), '[]'::jsonb) into sortie from lignes;
  return sortie;
end
$$;
revoke all on function fiduciaire_releve_lignes(uuid, date) from public, anon;
grant execute on function fiduciaire_releve_lignes(uuid, date) to authenticated;

-- Les lignes d'un seul partenaire (interne).
create or replace function fiduciaire_releve_partenaire(p_entite uuid, p_partenaire text, p_mois date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.l order by x.i), '[]'::jsonb)
  from jsonb_array_elements(fiduciaire_releve_lignes(p_entite, p_mois)) with ordinality x(l, i)
  where x.l->>'cle' = p_partenaire
$$;
revoke all on function fiduciaire_releve_partenaire(uuid, text, date) from public, anon, authenticated;

-- Préparer : copie les lignes du moment. Une version ni envoyée ni téléchargée est remplacée ; après un envoi ou un téléchargement, une
-- nouvelle version naît seulement si quelque chose a changé (sinon cette version est rendue telle quelle).
create or replace function preparer_releve_fiduciaire(p_entite uuid, p_partenaire text, p_mois date) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  jour date := make_date(extract(year from p_mois)::int, extract(month from p_mois)::int, 1);
  lignes jsonb;
  dernier fiduciaire_releves;
  emet jsonb;
  qui jsonb;
  tout jsonb;
  nouveau uuid;
begin
  if p_mois is null or coalesce(p_partenaire, '') = '' then raise exception 'Relevé impossible sans partenaire ni mois'; end if;
  if not fiduciaire_releve_voit(p_entite) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  if not fiduciaire_concernee(p_entite) or coalesce((select valeur #>> '{fiduciaire,releves}' from reglages where entite_id = p_entite), '') <> 'true' then
    raise exception 'Les relevés par partenaire ne sont pas allumés dans cette entreprise (réglages de l''écran Fiduciaire)';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_entite::text || p_partenaire || jour::text, 207));
  lignes := fiduciaire_releve_partenaire(p_entite, p_partenaire, jour);
  select * into dernier from fiduciaire_releves where entite_id = p_entite and partenaire_cle = p_partenaire and mois = jour order by version desc limit 1;
  if (dernier.envoye_le is not null or dernier.telecharge_le is not null) and dernier.contenu->'lignes' = lignes then return dernier.id; end if;
  if jsonb_array_length(lignes) = 0 and not exists (select 1 from fiduciaire_releves where entite_id = p_entite and partenaire_cle = p_partenaire and mois = jour and envoye_le is not null) then
    raise exception 'Rien à mettre sur ce relevé';
  end if;
  emet := fiduciaire_emetteur(p_entite);
  qui := case when jsonb_array_length(lignes) > 0 then jsonb_build_object('nom', lignes->0->>'partenaire', 'adresse', lignes->0->>'adresse') else dernier.contenu->'partenaire' end;
  tout := jsonb_build_object('partenaire', qui, 'emetteur', emet->'emetteur', 'devise', emet->>'devise', 'lignes', lignes);
  -- Une version téléchargée a pu partir par e-mail : elle reste telle quelle (relecture R405-02).
  if dernier.id is not null and dernier.envoye_le is null and dernier.telecharge_le is null then
    update fiduciaire_releves set contenu = tout, prepare_le = now(), prepare_par = auth.uid() where id = dernier.id;
    return dernier.id;
  end if;
  insert into fiduciaire_releves (entite_id, partenaire_cle, mois, version, contenu)
  values (p_entite, p_partenaire, jour, coalesce(dernier.version, 0) + 1, tout) returning id into nouveau;
  return nouveau;
end
$$;
revoke all on function preparer_releve_fiduciaire(uuid, text, date) from public, anon;
grant execute on function preparer_releve_fiduciaire(uuid, text, date) to authenticated;

-- Noter qu'une version a été téléchargée ou partagée (l'outil l'appelle au moment de sortir le PDF). Une version envoyée n'est pas touchée.
create or replace function noter_telechargement_releve_fiduciaire(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r fiduciaire_releves;
begin
  select * into r from fiduciaire_releves where id = p_id for update;
  if not found or not fiduciaire_releve_voit(r.entite_id) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  if r.envoye_le is null and r.telecharge_le is null then update fiduciaire_releves set telecharge_le = now() where id = p_id; end if;
end
$$;
revoke all on function noter_telechargement_releve_fiduciaire(uuid) from public, anon;
grant execute on function noter_telechargement_releve_fiduciaire(uuid) to authenticated;

-- Marquer envoyé : seulement la dernière version, et seulement si elle dit encore la même chose que la base. Tout ou rien.
create or replace function envoyer_releves_fiduciaire(p_ids uuid[], p_date date) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r fiduciaire_releves;
  n integer := 0;
begin
  if p_date is null then raise exception 'La date d''envoi manque'; end if;
  for r in select * from fiduciaire_releves where id = any (p_ids) order by id for update loop
    if not fiduciaire_releve_voit(r.entite_id) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
    if p_date > jour_organisation(organisation_de(r.entite_id)) then raise exception 'La date d''envoi ne peut pas être dans le futur'; end if;
    if r.envoye_le is not null then raise exception 'Ce relevé est déjà marqué envoyé'; end if;
    if exists (select 1 from fiduciaire_releves x where x.entite_id = r.entite_id and x.partenaire_cle = r.partenaire_cle and x.mois = r.mois and x.version > r.version)
       or r.contenu->'lignes' is distinct from fiduciaire_releve_partenaire(r.entite_id, r.partenaire_cle, r.mois) then
      raise exception 'Le relevé de % a changé depuis sa préparation : préparez-le à nouveau', r.contenu->'partenaire'->>'nom';
    end if;
    update fiduciaire_releves set envoye_le = p_date, envoye_par = auth.uid() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function envoyer_releves_fiduciaire(uuid[], date) from public, anon;
grant execute on function envoyer_releves_fiduciaire(uuid[], date) to authenticated;

-- Retirer une mention d'envoi posée par erreur : seulement sur la dernière version.
create or replace function retirer_envoi_releve_fiduciaire(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r fiduciaire_releves;
begin
  select * into r from fiduciaire_releves where id = p_id for update;
  if not found or not fiduciaire_releve_voit(r.entite_id) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  if r.envoye_le is null then raise exception 'Ce relevé n''est pas marqué envoyé'; end if;
  if exists (select 1 from fiduciaire_releves x where x.entite_id = r.entite_id and x.partenaire_cle = r.partenaire_cle and x.mois = r.mois and x.version > r.version) then
    raise exception 'Une version plus récente existe : la mention d''envoi reste';
  end if;
  update fiduciaire_releves set envoye_le = null, envoye_par = null where id = p_id;
end
$$;
revoke all on function retirer_envoi_releve_fiduciaire(uuid) from public, anon;
grant execute on function retirer_envoi_releve_fiduciaire(uuid) to authenticated;

commit;
