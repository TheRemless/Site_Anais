-- Retour en arrière de la migration 360 : le remplacement d'un relevé revient à la version de la 206 (les rapprochements de l'ancien
-- relevé sont annulés) la garde des salaires à celle de la 213 et l'apprentissage des comptes à celui de la 206. Aucune donnée
-- n'est touchée. Se rejoue sans effet.
begin;
do $$
begin
  if to_regprocedure('public.banque_reprendre(uuid, uuid)') is null then return; end if;
  execute $f$
create or replace function banque_salaires_garde_mouvement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $g$
begin
  if auth.uid() is null or coalesce(a_permission(old.entite_id, 'salaires.voir'), false) then return new; end if;
  if banque_en_annulation() and new.note is not distinct from old.note then return new; end if;
  if banque_ligne_interdite(old.id) then perform banque_salaires_refus(); end if;
  return new;
end
$g$;
  $f$;
  execute $f$
create or replace function banque_import_remplacer(p_ancien uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $g$
declare
  a banque_imports;
  n banque_imports;
begin
  select * into a from banque_imports where id = p_ancien for update;
  if not found then raise exception 'Import introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(a.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  select * into n from banque_imports where id = p_nouveau for update;
  if not found or n.compte_id <> a.compte_id or n.periode <> a.periode or n.statut <> 'annule' or n.annule_le is not null or a.statut <> 'garde' then
    raise exception 'Remplacement impossible' using errcode = '22023';
  end if;
  perform set_config('gestion.banque_annulation', 'on', true);
  perform banque_import_annuler_interne(a.id, n.id);
  update banque_imports set statut = 'garde' where id = n.id;
  update banque_imports set statut = 'remplace', remplace_par = n.id where id = a.id;
end
$g$;
  $f$;
  execute $f$
create or replace function banque_apprendre(m banque_mouvements, apprendre jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $g$
declare
  v_banque text := coalesce(m.contrepartie ->> 'banque', '');
  v_compte text := regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g');
  v_nom text := left(btrim(coalesce(nullif(apprendre ->> 'nom', ''), m.contrepartie ->> 'nom', '')), 120);
  v_genre text := apprendre ->> 'genre';
  v_client uuid := nullif(apprendre ->> 'client_id', '')::uuid;
  v_partenaire uuid := nullif(apprendre ->> 'partenaire_id', '')::uuid;
  v_categorie text := left(coalesce(apprendre ->> 'categorie', ''), 40);
begin
  -- Un client, un partenaire ou une catégorie d'une autre organisation (ou inconnus) ne s'apprennent pas (relecture R407-05).
  if v_client is not null and not exists (select 1 from clients c where c.id = v_client and organisation_de(c.entite_id) = m.organisation_id) then v_client := null; end if;
  if v_partenaire is not null and not exists (select 1 from partenaires p where p.id = v_partenaire and organisation_de(p.entite_id) = m.organisation_id) then v_partenaire := null; end if;
  if v_categorie <> '' and not exists (select 1 from banque_categories c where c.organisation_id = m.organisation_id and c.cle = v_categorie) then v_categorie := ''; end if;
  if v_genre is null or v_genre not in ('client', 'partenaire', 'associe', 'personne', 'fournisseur', 'fiduciaire', 'interne', 'autre') then return; end if;
  if v_compte = '' and coalesce(m.contrepartie ->> 'nom', '') = '' then return; end if;
  if v_banque !~ '^\d{0,3}$' then v_banque := ''; end if;
  if v_compte <> '' then
    insert into banque_contreparties (organisation_id, banque, compte, nom, genre, client_id, partenaire_id, categorie, libelle, maj_par)
    values (m.organisation_id, v_banque, left(v_compte, 20), v_nom, v_genre, v_client, v_partenaire,
            v_categorie, left(coalesce(apprendre ->> 'libelle', ''), 120), auth.uid())
    on conflict (organisation_id, banque, compte) where compte <> '' do update set
      genre = excluded.genre, client_id = excluded.client_id, partenaire_id = excluded.partenaire_id, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      nom = case when excluded.nom <> '' then excluded.nom else banque_contreparties.nom end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  else
    insert into banque_contreparties (organisation_id, nom_cle, nom, genre, client_id, partenaire_id, categorie, libelle, maj_par)
    values (m.organisation_id, upper(left(btrim(m.contrepartie ->> 'nom'), 120)), v_nom, v_genre, v_client, v_partenaire,
            v_categorie, left(coalesce(apprendre ->> 'libelle', ''), 120), auth.uid())
    on conflict (organisation_id, nom_cle) where compte = '' do update set
      genre = excluded.genre, client_id = excluded.client_id, partenaire_id = excluded.partenaire_id, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  end if;
end
$g$;
  $f$;
  execute $f$
create or replace function banque_import_annuler_interne(p_import uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $g$
declare
  i banque_imports;
  x record;
  cible banque_mouvements;
begin
  select * into i from banque_imports where id = p_import for update;
  if not found or i.statut <> 'garde' then return; end if;
  -- Réglage de transaction lu par les gardes d'écriture des dépenses (migration 213, masquage des salaires) : une annulation de relevé
  -- touche des dépenses que la personne ne voit pas forcément, elle passe quand même (relecture R409-01).
  perform set_config('gestion.banque_annulation', 'on', true);
  update banque_imports set statut = 'annule', annule_le = now(), annule_par = auth.uid() where id = i.id;
  for x in
    select dep.id, dep.entite_id, dep.categorie, dep.libelle, r.montant, m.empreinte,
           p_nouveau is not null and (dep.piece is not null or btrim(dep.note) <> '') as garder
      from banque_depenses dep
      join banque_rapprochements r on r.id = dep.rapprochement_id
      join banque_mouvements m on m.id = r.mouvement_id
     where m.import_id = i.id and dep.annule_le is null
       and not exists (select 1 from banque_rapprochements y join banque_mouvements my on my.id = y.mouvement_id
                        where y.cible = 'depense' and y.cible_id = dep.id and y.statut = 'valide' and my.import_id <> i.id)
     for update of dep
  loop
    if not x.garder then
      update banque_depenses set annule_le = now() where id = x.id;
      continue;
    end if;
    select * into cible from banque_mouvements where import_id = p_nouveau and empreinte = x.empreinte and montant < 0 order by rang limit 1;
    if found then
      insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, cible_entite_id, montant, categorie, libelle, origine, confiance, raison, statut)
      values (cible.organisation_id, cible.entite_id, cible.id, gen_random_uuid(), 'depense', x.id, x.entite_id, least(x.montant, abs(cible.montant)), x.categorie,
              left(x.libelle, 200), 'regle', 90, 'Dépense du relevé remplacé, avec sa pièce ou sa note.', 'propose');
      update banque_mouvements set statut = 'propose' where id = cible.id and statut = 'a_expliquer';
    end if;
  end loop;
  update banque_rapprochements r set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(r.raison || ' (import annulé)', 500)
    from banque_mouvements m where m.id = r.mouvement_id and m.import_id = i.id and r.statut in ('propose', 'valide');
  update banque_questions set statut = 'close' where import_id = i.id and statut = 'ouverte';
end
$g$;
  $f$;
  execute $f$
create or replace function banque_ignorer(p_mouvement uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $g$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if exists (select 1 from banque_rapprochements where mouvement_id = m.id and statut = 'valide') then raise exception 'Mouvement déjà rapproché' using errcode = '22023'; end if;
  update banque_mouvements set statut = 'ignore', note = left(btrim(coalesce(p_note, '')), 500) where id = m.id;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid() where mouvement_id = m.id and statut = 'propose';
end
$g$;
  $f$;
  execute $f$
create or replace function banque_rouvrir(p_mouvement uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $g$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(raison || ' (rouvert)', 500)
   where mouvement_id = m.id and statut = 'valide';
  update banque_mouvements set statut = 'a_expliquer', note = '' where id = m.id;
  perform banque_mouvement_recalculer(m.id);
end
$g$;
  $f$;
  execute $f$
create or replace function paie_figer_fiche() returns trigger language plpgsql set search_path = public, pg_temp as $g$
begin
  if old.statut = 'annulee'
     or (to_jsonb(new) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) is distinct from (to_jsonb(old) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) then
    raise exception 'paie_refus:figee' using errcode = '42501', hint = 'Une fiche émise ne se modifie pas : annulez-la, puis émettez-en une nouvelle.';
  end if;
  return new;
end
$g$;
  $f$;
  drop function banque_client_du_mouvement(uuid);
  drop function banque_partenaire_du_mouvement(uuid);
  drop function banque_reprendre(uuid, uuid);
  drop function banque_lignes_reprises(uuid, uuid);
end
$$;
commit;
