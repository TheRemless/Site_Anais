-- Gestion : migration 176, liste « reste à faire » et état « prêt à travailler » d'une organisation (lot L17, 29.11.2026).
-- Une organisation neuve voit sur son accueil ce qui manque avant de travailler ; elle passe « prête » d'elle-même, sans geste de l'éditeur,
-- dès que les étapes obligatoires sont faites. La règle de chaque étape est la même que dans src/gestion/js/mise-en-route-calc.mjs
-- (verif-mise-en-route-liste.mjs compare les deux sur les mêmes données).
--
-- Ce que la migration crée :
--   * organisations.pret_le : date du passage à « prêt », posée une seule fois par etat_mise_en_route(), jamais par un compte ;
--   * mise_en_route_etapes : les étapes que seule une personne peut confirmer (taxes, numérotation) et la liste masquée par l'administrateur ;
--   * etat_mise_en_route(p_org) : étape, entreprise, obligatoire, fait. Aucune donnée métier (ni nom, ni montant, ni texte). Lisible par
--     l'éditeur (est_plateforme) pour toute organisation et par l'administrateur de l'organisation (est_super_admin) pour la sienne ;
--   * cocher_mise_en_route(p_etape, p_entite, p_fait) : l'administrateur de l'organisation confirme une étape humaine ou masque la liste.
-- Reprise : une organisation qui travaillait déjà avant cette migration (au moins un dossier) est marquée prête, sa liste n'apparaît pas.
-- À exécuter après les migrations précédentes. Idempotente : la rejouer ne change rien.

begin;

-- 1. Date du passage à « prêt ». Lue par les membres avec le reste de l'organisation, jamais écrite par eux (pas dans le grant update).
alter table organisations add column if not exists pret_le timestamptz;

-- 2. Étapes humaines confirmées. Une étape d'entreprise porte son entreprise ; la liste masquée et le message « prête » fermé
-- (pret_vu) portent l'organisation seule.
create table if not exists mise_en_route_etapes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid references entites (id) on delete cascade,
  etape text not null check (etape in ('taxes', 'numerotation', 'liste_masquee', 'pret_vu')),
  fait_le timestamptz not null default now(),
  fait_par uuid default auth.uid(),
  check ((etape in ('liste_masquee', 'pret_vu')) = (entite_id is null))
);
create unique index if not exists mise_en_route_etapes_une on mise_en_route_etapes (organisation_id, etape, coalesce(entite_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table mise_en_route_etapes enable row level security;
revoke all on mise_en_route_etapes from anon, authenticated;
grant select on mise_en_route_etapes to authenticated;
drop policy if exists "mise en route : administrateur et éditeur" on mise_en_route_etapes;
create policy "mise en route : administrateur et éditeur" on mise_en_route_etapes for select to authenticated
  using ((est_super_admin() and organisation_id = mon_organisation()) or est_plateforme());

-- 3. Le calcul, étape par étape. Interne : seul etat_mise_en_route() l'appelle, après avoir vérifié qui demande.
-- Réglages enregistrés lus comme completerReglages() les complète (valeurs vides par défaut, ancien format des coordonnées et du paiement).
create or replace function mise_en_route_texte(v jsonb, chemin text[]) returns boolean language sql immutable set search_path = public, pg_temp as $$
  -- Au moins un caractère visible, comme trim() dans l'outil : espaces, tabulations et retours à la ligne seuls ne comptent pas (R381-11).
  select coalesce(v #>> chemin, '') ~ '\S'
$$;

-- WhatsApp relié : numéro connu et compte pas retiré. Une base sans le module WhatsApp (migration 58 absente) répond « non » au lieu d'échouer.
create or replace function mise_en_route_whatsapp(p_org uuid) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v boolean;
begin
  if to_regclass('public.whatsapp_reglages') is null then return false; end if;
  execute 'select exists (select 1 from whatsapp_reglages w where w.organisation_id = $1 and w.numero is not null
    and coalesce(w.etat_compte, '''') not in (''ACCOUNT_OFFBOARDED'', ''PARTNER_REMOVED''))' into v using p_org;
  return v;
end
$$;

create or replace function mise_en_route_calcul(p_org uuid)
returns table (etape text, entite_id uuid, obligatoire boolean, fait boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with e as (
    select en.id, coalesce(r.valeur, '{}'::jsonb) v, coalesce(r.valeur ->> 'fonctionnement', 'sur_mesure') = 'taxi' taxi, en.created_at,
      -- L'écran « Demandes du site » n'existe que pour une entreprise qui publie sur un site, en excursions ou en transferts (modules.mjs).
      en.publie_site and coalesce(r.valeur ->> 'fonctionnement', 'sur_mesure') in ('excursions', 'taxi') site
    from entites en left join reglages r on r.entite_id = en.id
    -- Une entreprise désactivée ne s'ouvre plus : ses étapes ne comptent pas.
    where en.organisation_id = p_org and en.actif
  ),
  par_entreprise as (
    select e.id, e.created_at, e.taxi,
      -- reglagesIncomplets(), partie identité : nom, adresse, devise, coordonnées du pied de page.
      mise_en_route_texte(e.v, '{emetteur,nom}') and mise_en_route_texte(e.v, '{emetteur,adresse}') and mise_en_route_texte(e.v, '{devise}')
        and (mise_en_route_texte(e.v, '{emetteur,contact}') or (e.v #> '{emetteur,contact}' is null
          and (mise_en_route_texte(e.v, '{emetteur,contact_nom}') or mise_en_route_texte(e.v, '{emetteur,whatsapp}') or mise_en_route_texte(e.v, '{emetteur,email}')))) identite,
      mise_en_route_texte(e.v, '{apparence,logo}') logo,
      -- reglagesIncomplets(), partie paiement : informations de paiement (ou QR) et au moins une variante de conditions écrite.
      (mise_en_route_texte(e.v, '{paiement,texte}') or (e.v #> '{paiement,texte}' is null and (mise_en_route_texte(e.v, '{paiement,banque}') or mise_en_route_texte(e.v, '{paiement,iban}')))
        or mise_en_route_texte(e.v, '{apparence,qr_image}'))
        and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(e.v #> '{textes,variantes}') = 'array' then e.v #> '{textes,variantes}' else '[]'::jsonb end) x
          where coalesce(x ->> 'corps', '') ~ '\S') paiement,
      exists (select 1 from mise_en_route_etapes m where m.organisation_id = p_org and m.entite_id = e.id and m.etape = 'taxes') taxes,
      exists (select 1 from mise_en_route_etapes m where m.organisation_id = p_org and m.entite_id = e.id and m.etape = 'numerotation') numerotation,
      -- Une formule avec un prix (le catalogue d'exemple du modèle n'en a pas) ou une prestation de partenaire.
      -- Une formule active au prix positif (un supplément seul ou un prix à 0 ne fait pas un catalogue) ou une prestation active (R381-12).
      exists (select 1 from catalogue c where c.entite_id = e.id and c.actif and c.kind = 'formule' and c.prix > 0)
        or exists (select 1 from prestations p where p.entite_id = e.id and p.actif) catalogue
    from e
  ),
  lignes as (
    select 10 o, x.created_at, 'identite' etape, x.id entite_id, true obligatoire, x.identite fait from par_entreprise x
    union all select 20, x.created_at, 'logo', x.id, false, x.logo from par_entreprise x
    -- Transferts : le client paie le chauffeur, ni paiement ni conditions ni taxes à fournir (comme reglagesIncomplets).
    union all select 30, x.created_at, 'paiement', x.id, true, x.paiement from par_entreprise x where not x.taxi
    union all select 40, x.created_at, 'taxes', x.id, true, x.taxes from par_entreprise x where not x.taxi
    union all select 50, x.created_at, 'numerotation', x.id, true, x.numerotation from par_entreprise x
    union all select 60, x.created_at, 'catalogue', x.id, true, x.catalogue from par_entreprise x
    union all select 110, null, 'equipe', null, false,
      -- Deux personnes qui travaillent dans l'outil : comptes actifs qui administrent l'organisation ou ont un rôle dans l'une de ses
      -- entreprises (un compte sans rôle ou un partenaire n'en est pas une, R381-12).
      (select count(*) from profils p where p.organisation_id = p_org and p.actif
        and (p.super_admin or exists (select 1 from membres m join entites en on en.id = m.entite_id where m.user_id = p.user_id and en.organisation_id = p_org))) >= 2
    -- Site : seulement si une entreprise a l'écran des demandes du site, sinon l'étape n'aurait aucun écran où se faire (R381-04).
    union all select 120, null, 'site', null, false,
      exists (select 1 from demandes_site d join entites en on en.id = d.entite_id where en.organisation_id = p_org)
      where exists (select 1 from e where e.site)
    -- WhatsApp : seulement si l'option est prise. Relié quand le numéro est connu et que le compte n'a pas été retiré.
    -- Facultative : le numéro se relie avec l'éditeur tant que le libre-service (lots L10 et L15) n'existe pas ; obligatoire, elle
    -- empêcherait l'organisation de devenir prête seule (relecture R381-02).
    union all select 130, null, 'whatsapp', null, false, mise_en_route_whatsapp(p_org)
      from organisations o where o.id = p_org and 'whatsapp' = any (o.options)
    -- Premier document envoyé : un devis ou une facture noté envoyé, ou un voucher envoyé (figé au premier envoi). Un brouillon, créé
    -- d'office avec le dossier en excursions et en transferts, ne compte pas (R381-05).
    union all select 140, null, 'essai', null, true,
      exists (select 1 from documents d join entites en on en.id = d.entite_id where en.organisation_id = p_org and d.envoye_le is not null)
      or exists (select 1 from reservations r join entites en on en.id = r.entite_id where en.organisation_id = p_org and r.details ? 'voucher_fige')
  )
  select l.etape, l.entite_id, l.obligatoire, l.fait from lignes l order by l.created_at nulls last, l.entite_id, l.o
$$;
revoke all on function mise_en_route_texte(jsonb, text[]), mise_en_route_whatsapp(uuid), mise_en_route_calcul(uuid) from public, anon, authenticated;

-- 4. Ce que l'accueil et l'éditeur lisent. Pose pret_le la première fois que tout l'obligatoire est fait (jamais retiré ensuite).
-- Trois lignes d'état en fin de liste : 'pret' (organisation prête), 'liste_masquee' (l'administrateur a masqué la liste) et
-- 'pret_vu' (le message « prête » a été fermé).
create or replace function etat_mise_en_route(p_org uuid default null)
returns table (etape text, entite_id uuid, obligatoire boolean, fait boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := coalesce(p_org, mon_organisation());
  v_pret timestamptz;
begin
  if v_org is null or not (est_plateforme() or (est_super_admin() and v_org = mon_organisation())) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select o.pret_le into v_pret from organisations o where o.id = v_org;
  if not found then raise exception 'Organisation inconnue' using errcode = 'P0002'; end if;
  if v_pret is null and exists (select 1 from entites x where x.organisation_id = v_org and x.actif)
     and not exists (select 1 from mise_en_route_calcul(v_org) c where c.obligatoire and not c.fait) then
    update organisations set pret_le = now() where id = v_org and pret_le is null;
    -- Relue : une autre lecture simultanée a pu la poser la première.
    select o.pret_le into v_pret from organisations o where o.id = v_org;
  end if;
  return query
    select c.etape, c.entite_id, c.obligatoire, c.fait from mise_en_route_calcul(v_org) c
    union all select 'pret', null::uuid, false, v_pret is not null
    union all select 'liste_masquee', null::uuid, false, exists (select 1 from mise_en_route_etapes m where m.organisation_id = v_org and m.etape = 'liste_masquee')
    -- Message « votre agence est prête » fermé (R381-06).
    union all select 'pret_vu', null::uuid, false, exists (select 1 from mise_en_route_etapes m where m.organisation_id = v_org and m.etape = 'pret_vu');
end
$$;
revoke all on function etat_mise_en_route(uuid) from public, anon;
grant execute on function etat_mise_en_route(uuid) to authenticated;

-- 5. L'administrateur de l'organisation confirme une étape humaine (ou la défait), ou masque la liste. L'éditeur ne coche rien.
create or replace function cocher_mise_en_route(p_etape text, p_entite uuid default null, p_fait boolean default true)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := mon_organisation();
begin
  if v_org is null or not est_super_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_etape not in ('taxes', 'numerotation', 'liste_masquee', 'pret_vu') then raise exception 'Étape inconnue' using errcode = '22023'; end if;
  if (p_etape in ('liste_masquee', 'pret_vu')) <> (p_entite is null) then raise exception 'Entreprise attendue pour cette étape' using errcode = '22023'; end if;
  if p_entite is not null and not exists (select 1 from entites x where x.id = p_entite and x.organisation_id = v_org) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  -- Masquer la liste ne doit jamais laisser une organisation sans issue : les taxes et la numérotation ne se confirment que dans la liste.
  -- Tant que l'une d'elles reste à faire, la base refuse de la masquer (le reste se fait depuis son propre écran).
  if p_etape = 'liste_masquee' and coalesce(p_fait, true)
     and exists (select 1 from mise_en_route_calcul(v_org) c where c.etape in ('taxes', 'numerotation') and c.obligatoire and not c.fait) then
    raise exception 'Confirmez d''abord les taxes et la numérotation' using errcode = 'P0001';
  end if;
  if coalesce(p_fait, true) then
    insert into mise_en_route_etapes (organisation_id, entite_id, etape) values (v_org, p_entite, p_etape)
    on conflict (organisation_id, etape, coalesce(entite_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing;
  else
    delete from mise_en_route_etapes m where m.organisation_id = v_org and m.etape = p_etape and m.entite_id is not distinct from p_entite;
  end if;
end
$$;
revoke all on function cocher_mise_en_route(text, uuid, boolean) from public, anon;
grant execute on function cocher_mise_en_route(text, uuid, boolean) to authenticated;

-- 6. Reprise : une organisation qui avait déjà des dossiers avant cette migration travaille déjà, elle est prête. Borne de date fixe :
-- rejouer la migration plus tard ne marque jamais une organisation créée depuis.
update organisations o set pret_le = now()
where o.pret_le is null and o.created_at < timestamptz '2026-11-30 00:00:00+00'
  and exists (select 1 from entites en join dossiers d on d.entite_id = en.id where en.organisation_id = o.id);
-- Ces organisations travaillent déjà : le message « votre agence est prête » ne leur est jamais montré.
insert into mise_en_route_etapes (organisation_id, entite_id, etape)
select o.id, null, 'pret_vu' from organisations o
where o.pret_le is not null and o.created_at < timestamptz '2026-11-30 00:00:00+00'
  and exists (select 1 from entites en join dossiers d on d.entite_id = en.id where en.organisation_id = o.id)
on conflict (organisation_id, etape, coalesce(entite_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing;

commit;
