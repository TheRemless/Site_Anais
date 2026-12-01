-- Gestion : migration 213 (01.12.2026), module Banque : les lignes de salaire sans le droit « salaires.voir ».
-- Décision de Jérémy (01.12.2026) : sans « salaires.voir » dans l'entreprise du compte, une ligne de salaire montre son montant (l'équation
-- du mois reste juste), jamais la contrepartie (nom, compte), la description du mouvement, le libellé ni la raison du rapprochement.
-- À exécuter après les migrations 200 à 206 et 211, avant l'outil et la fonction « banque » du même commit. Idempotente.
-- ATTENTION : rejouer la migration 205 remet la fonction banque_rapprochements_import() sans ce masquage : rejouer alors celle-ci.
-- Retour : retour-213-banque-masque-salaires.sql, AVANT les retours 212, 211 et 206 à 200.
--
-- Un mouvement est « de salaire » quand :
--   * il porte une part « salaire », ou « dépense » de catégorie « salaires », proposée ou validée ;
--   * il en a porté une et n'est pas entièrement expliqué autrement (refus, ligne ignorée ou rouverte, relevé annulé ou remplacé) ;
--   * une fiche de salaire le cite ;
--   * c'est une sortie vers le compte ou le nom d'une personne payée en salaire (contrepartie apprise, ou autre mouvement de salaire),
--     ou la même ligne qu'un mouvement de salaire (relevé importé de nouveau).
-- En base : les lectures directes (API) ne rendent plus ces lignes (politiques restrictives, qui restent même si 202 à 205 sont rejouées) ;
-- l'écran les lit par des fonctions qui rendent le montant sans le détail ; et aucun geste ne s'y fait sans « salaires.voir »
-- (déclencheurs), sinon refuser une proposition ou rouvrir la ligne rendrait le nom. Seule l'annulation d'un relevé entier reste permise :
-- ses lignes de salaire restent masquées.
begin;

do $$
begin
  if to_regclass('public.banque_rapprochements') is null or to_regclass('public.paie_fiches') is null then
    raise exception 'migration 213 : jouer d''abord les migrations 200 à 206 et 211';
  end if;
end $$;

-- ---- Qu'est-ce qu'un salaire ----------------------------------------------------------------------------------------------------
-- Les mouvements de salaire d'une organisation (outil interne).
create or replace function banque_salaire_mouvements(p_org uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  with parts as (
    select r.mouvement_id, r.statut,
           (r.cible = 'salaire' or (r.cible = 'depense' and (r.categorie = 'salaires'
              or exists (select 1 from banque_depenses d where d.id = r.cible_id and d.categorie = 'salaires')))) as salaire
      from banque_rapprochements r where r.organisation_id = p_org
  ),
  directs as (
    select p.mouvement_id as id from parts p where p.salaire and p.statut in ('propose', 'valide')
    union
    select m.id from banque_mouvements m
     where m.organisation_id = p_org
       and m.id in (select mouvement_id from parts where salaire)
       and not (m.statut = 'rapproche' and m.id in (select mouvement_id from parts where statut = 'valide'))
    union
    select f.mouvement_bancaire_id from paie_fiches f where f.organisation_id = p_org and f.mouvement_bancaire_id is not null
  ),
  sources as (
    select m.compte_id, m.empreinte, coalesce(m.contrepartie ->> 'banque', '') as banque,
           regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as compte,
           upper(btrim(coalesce(m.contrepartie ->> 'nom', ''))) as nom
      from banque_mouvements m join directs d on d.id = m.id
     where m.organisation_id = p_org and m.montant < 0
  ),
  personnes as (
    select banque, compte, nom from sources
    union
    select k.banque, k.compte, upper(btrim(coalesce(nullif(k.nom_cle, ''), k.nom))) from banque_contreparties k
     where k.organisation_id = p_org and k.categorie = 'salaires'
  )
  select m.id from banque_mouvements m join directs d on d.id = m.id where m.organisation_id = p_org
  union
  select m.id
    from banque_mouvements m
    cross join lateral (select coalesce(m.contrepartie ->> 'banque', '') as banque,
                               regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as compte,
                               upper(btrim(coalesce(m.contrepartie ->> 'nom', ''))) as nom) c
   where m.organisation_id = p_org and m.montant < 0
     and (exists (select 1 from personnes s
                   where (c.compte <> '' and s.compte = c.compte and (s.banque = '' or c.banque = '' or s.banque = c.banque))
                      or (c.nom <> '' and s.nom = c.nom and (c.compte = '' or s.compte = '')))
          or exists (select 1 from sources s where s.compte_id = m.compte_id and s.empreinte = m.empreinte))
$$;
revoke all on function banque_salaire_mouvements(uuid) from public, anon, authenticated;

-- La personne connectée voit-elle les salaires de toutes les entreprises de son organisation ? (outil interne, évite tout calcul)
create or replace function banque_voit_tous_salaires() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from entites e where e.organisation_id = mon_organisation() and not coalesce(a_permission(e.id, 'salaires.voir'), false))
$$;
revoke all on function banque_voit_tous_salaires() from public, anon, authenticated;

-- ---- Ce qui est masqué à la personne connectée (lu par les politiques : des identifiants seulement) ------------------------------
create or replace function banque_mouvements_masques() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or banque_voit_tous_salaires() then return; end if;
  return query
    select m.id from banque_mouvements m
     where m.id in (select banque_salaire_mouvements(mon_organisation()))
       and not coalesce(a_permission(m.entite_id, 'salaires.voir'), false);
end
$$;

create or replace function banque_depenses_masquees() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or banque_voit_tous_salaires() then return; end if;
  return query
    select d.id from banque_depenses d
     where d.organisation_id = mon_organisation()
       and not coalesce(a_permission(d.entite_id, 'salaires.voir'), false)
       and (d.categorie = 'salaires'
            or d.id in (select r.cible_id from banque_rapprochements r
                         where r.organisation_id = mon_organisation() and r.cible = 'depense' and r.cible_id is not null
                           and r.mouvement_id in (select banque_salaire_mouvements(mon_organisation()))));
end
$$;

-- Les contreparties valent pour toute l'organisation : celles des salaires demandent « salaires.voir » partout où la personne lit la banque.
create or replace function banque_contreparties_masquees() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or not exists (
    select 1 from entites e where e.organisation_id = mon_organisation()
       and coalesce(banque_peut(e.id, 'banque.voir'), false) and not coalesce(a_permission(e.id, 'salaires.voir'), false)
  ) then return; end if;
  return query
    with s as (
      select regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as compte,
             upper(btrim(coalesce(m.contrepartie ->> 'nom', ''))) as nom
        from banque_mouvements m
       where m.montant < 0 and m.id in (select banque_salaire_mouvements(mon_organisation()))
    )
    select k.id from banque_contreparties k
     where k.organisation_id = mon_organisation()
       and (k.categorie = 'salaires'
            or exists (select 1 from s
                        where (k.compte <> '' and s.compte = k.compte)
                           or (s.nom <> '' and upper(btrim(coalesce(nullif(k.nom_cle, ''), k.nom))) = s.nom)));
end
$$;

-- La pièce jointe « <entreprise>/<dépense>/<nom> » d'une dépense masquée.
create or replace function banque_piece_masquee(p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from banque_depenses_masquees() x where x::text = split_part(p_chemin, '/', 2))
$$;

-- ---- Lectures directes : les lignes masquées ne sortent pas ---------------------------------------------------------------------
drop policy if exists "banque : salaires, mouvements" on banque_mouvements;
create policy "banque : salaires, mouvements" on banque_mouvements as restrictive for select to authenticated
  using (id not in (select banque_mouvements_masques()));
drop policy if exists "banque : salaires, rapprochements" on banque_rapprochements;
create policy "banque : salaires, rapprochements" on banque_rapprochements as restrictive for select to authenticated
  using (mouvement_id not in (select banque_mouvements_masques())
         and ((cible <> 'salaire' and categorie <> 'salaires') or a_permission(entite_id, 'salaires.voir')));
drop policy if exists "banque : salaires, dépenses" on banque_depenses;
create policy "banque : salaires, dépenses" on banque_depenses as restrictive for select to authenticated
  using (id not in (select banque_depenses_masquees()));
drop policy if exists "banque : salaires, contreparties" on banque_contreparties;
create policy "banque : salaires, contreparties" on banque_contreparties as restrictive for select to authenticated
  using (id not in (select banque_contreparties_masquees()));
-- Une question de l'IA qui porte sur une ligne masquée (elle peut citer la personne) ne se lit pas.
drop policy if exists "banque : salaires, questions" on banque_questions;
create policy "banque : salaires, questions" on banque_questions as restrictive for select to authenticated
  using (not exists (select 1 from banque_mouvements_masques() x where x = any (mouvements)));
-- « case » : la fonction n'est appelée que pour les fichiers de la banque.
drop policy if exists "banque : salaires, pièces" on storage.objects;
create policy "banque : salaires, pièces" on storage.objects as restrictive for all to authenticated
  using (case when bucket_id = 'banque-pieces' then not banque_piece_masquee(name) else true end)
  with check (case when bucket_id = 'banque-pieces' then not banque_piece_masquee(name) else true end);

-- ---- Lectures de l'écran : le montant, sans le détail ---------------------------------------------------------------------------
create or replace function banque_mouvements_import(p_import uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with masques as (select x as id from banque_mouvements_masques() x)
  select coalesce(jsonb_agg(
           case when x.id is null then to_jsonb(m) || jsonb_build_object('masque', false)
           else to_jsonb(m) || jsonb_build_object('masque', true, 'description', '', 'cheque', '', 'contrepartie', '{}'::jsonb, 'empreinte', '', 'note', '') end
           order by m.rang), '[]'::jsonb)
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    left join masques x on x.id = m.id
   where i.id = p_import and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;

create or replace function banque_depenses_mois(p_entite uuid, p_debut date, p_fin date) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with masquees as (select x as id from banque_depenses_masquees() x)
  select coalesce(jsonb_agg(
           case when x.id is null then to_jsonb(d) || jsonb_build_object('masque', false)
           else to_jsonb(d) || jsonb_build_object('masque', true, 'libelle', '', 'fournisseur', '', 'note', '', 'piece', null) end
           order by d.date, d.cree_le), '[]'::jsonb)
    from banque_depenses d
    left join masquees x on x.id = d.id
   where d.entite_id = p_entite and d.date between p_debut and p_fin and coalesce(banque_peut(p_entite, 'banque.voir'), false)
$$;

-- La fonction de la migration 205, avec le masquage des salaires : libellé, raison et « apprendre » vides.
create or replace function banque_rapprochements_import(p_import uuid)
returns table (id uuid, mouvement_id uuid, lot uuid, cible text, cible_id uuid, cible_entite_id uuid, montant numeric, categorie text,
               libelle text, apprendre jsonb, origine text, confiance smallint, raison text, statut text, propose_le timestamptz, decide_le timestamptz,
               libelle_masque boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with masques as (select x as id from banque_mouvements_masques() x),
       depenses as (select x as id from banque_depenses_masquees() x)
  select r.id, r.mouvement_id, r.lot, r.cible, r.cible_id, r.cible_entite_id, r.montant, r.categorie,
         case when v.voit then r.libelle else '' end, case when s.cache then '{}'::jsonb else r.apprendre end, r.origine, r.confiance,
         -- La raison est écrite par l'IA et peut nommer quelqu'un : pour les sortes sans fiche, elle demande « finances.voir » dans
         -- l'entreprise du compte.
         case when v.voit and (r.cible in ('paiement', 'net', 'commission') or a_permission(i.entite_id, 'finances.voir')) then r.raison else '' end, r.statut, r.propose_le, r.decide_le, not v.voit
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    join banque_rapprochements r on r.mouvement_id = m.id
    cross join lateral (select
      m.id in (select masques.id from masques)
      or ((r.cible = 'salaire' or r.categorie = 'salaires') and not coalesce(a_permission(r.entite_id, 'salaires.voir'), false))
      or (r.cible = 'depense' and r.cible_id is not null and r.cible_id in (select depenses.id from depenses)) as cache) s
    cross join lateral (select not s.cache and case
      when r.cible = 'paiement' then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'finances.voir'), false)
      when r.cible in ('net', 'commission') then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'partenaires.nets'), false)
      else true end as voit) v
   where i.id = p_import and r.statut in ('propose', 'valide') and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;

-- ---- Gestes : aucun sur une ligne masquée ---------------------------------------------------------------------------------------
-- La clé de service (fonction « banque ») n'a pas de personne connectée : elle passe.
create or replace function banque_salaires_refus() returns void language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Droit « salaires.voir » manquant' using errcode = '42501';
end
$$;
revoke all on function banque_salaires_refus() from public, anon, authenticated;

create or replace function banque_salaires_garde_mouvement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and exists (select 1 from banque_mouvements_masques() x where x = old.id) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return new; end if;
  -- Annuler un relevé entier : permis, ses lignes de salaire restent masquées.
  if exists (select 1 from banque_mouvements m join banque_imports i on i.id = m.import_id where m.id = new.mouvement_id and i.statut <> 'garde') then return new; end if;
  if (new.cible = 'salaire' or new.categorie = 'salaires') and not coalesce(a_permission(new.entite_id, 'salaires.voir'), false) then perform banque_salaires_refus(); end if;
  if exists (select 1 from banque_mouvements_masques() x where x = new.mouvement_id) then perform banque_salaires_refus(); end if;
  if new.cible = 'depense' and new.cible_id is not null and exists (select 1 from banque_depenses_masquees() x where x = new.cible_id) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_depense() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return new; end if;
  if new.categorie = 'salaires' and not coalesce(a_permission(new.entite_id, 'salaires.voir'), false) then perform banque_salaires_refus(); end if;
  if tg_op = 'UPDATE' then
    if exists (select 1 from banque_depenses_masquees() x where x = old.id) then perform banque_salaires_refus(); end if;
  end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_question() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null
     and exists (select 1 from banque_imports i where i.id = old.import_id and i.statut = 'garde')
     and exists (select 1 from banque_mouvements_masques() x where x = any (old.mouvements)) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

-- Contreparties : l'apprentissage d'une autre ligne n'écrase pas en silence ce qu'on sait d'une personne salariée ; l'oubli est refusé.
create or replace function banque_salaires_garde_contrepartie() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and exists (select 1 from banque_contreparties_masquees() x where x = old.id) then
    if tg_op = 'DELETE' then perform banque_salaires_refus(); end if;
    return null;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

drop trigger if exists banque_salaires_garde on banque_mouvements;
create trigger banque_salaires_garde before update of statut, note on banque_mouvements for each row execute function banque_salaires_garde_mouvement();
drop trigger if exists banque_salaires_garde on banque_rapprochements;
create trigger banque_salaires_garde before insert or update of statut, cible, cible_id, categorie, libelle, raison, montant on banque_rapprochements for each row execute function banque_salaires_garde_rapprochement();
drop trigger if exists banque_salaires_garde on banque_depenses;
create trigger banque_salaires_garde before insert or update on banque_depenses for each row execute function banque_salaires_garde_depense();
drop trigger if exists banque_salaires_garde on banque_questions;
create trigger banque_salaires_garde before update of statut, reponse on banque_questions for each row execute function banque_salaires_garde_question();
drop trigger if exists banque_salaires_garde on banque_contreparties;
create trigger banque_salaires_garde before delete or update of genre, categorie, nom, libelle on banque_contreparties for each row execute function banque_salaires_garde_contrepartie();

revoke all on function banque_salaires_garde_mouvement(), banque_salaires_garde_rapprochement(), banque_salaires_garde_depense(),
  banque_salaires_garde_question(), banque_salaires_garde_contrepartie() from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array['banque_mouvements_masques()', 'banque_depenses_masquees()', 'banque_contreparties_masquees()', 'banque_piece_masquee(text)',
    'banque_mouvements_import(uuid)', 'banque_depenses_mois(uuid, date, date)', 'banque_rapprochements_import(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
