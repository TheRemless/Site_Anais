-- Retour en arrière de la migration 213 (module Banque, masquage des salaires) : politiques, déclencheurs et fonctions retirés, et
-- banque_rapprochements_import() revient à sa version de la migration 205. À jouer AVANT les retours 212, 211 et 206 à 200.
-- ATTENTION : après ce retour, « banque.voir » seul relit le nom, le compte et le libellé des lignes de salaire. Revenir aussi à
-- l'outil et à la fonction « banque » d'avant. Se rejoue sans effet.
begin;
do $$
declare
  t text;
  p text;
begin
  foreach t in array array['mouvements', 'rapprochements', 'depenses', 'contreparties', 'questions'] loop
    if to_regclass('public.banque_' || t) is null then continue; end if;
    execute format('drop trigger if exists banque_salaires_garde on %I', 'banque_' || t);
    p := case t when 'depenses' then 'dépenses' else t end;
    execute format('drop policy if exists %I on %I', 'banque : salaires, ' || p, 'banque_' || t);
  end loop;
end $$;
drop policy if exists "banque : salaires, pièces" on storage.objects;

do $bloc$
begin
  if to_regclass('public.banque_rapprochements') is null then return; end if;
  execute $retour$
-- Les rapprochements d'un import, pour l'écran. Lecture : « banque.voir » sur l'entreprise de l'import. Libellé et raison ne sont rendus
-- qu'à qui voit la cible : « finances.voir » pour un paiement client, « partenaires.nets » pour un net ou une commission, dans
-- l'entreprise de la cible ; les autres sortes (dépense, salaire, apport, transfert, autre) ne nomment ni client ni partenaire.
-- Sinon, le libellé devient la sorte seule (l'écran affiche « Paiement client ») et la raison disparaît.
create or replace function banque_rapprochements_import(p_import uuid)
returns table (id uuid, mouvement_id uuid, lot uuid, cible text, cible_id uuid, cible_entite_id uuid, montant numeric, categorie text,
               libelle text, apprendre jsonb, origine text, confiance smallint, raison text, statut text, propose_le timestamptz, decide_le timestamptz,
               libelle_masque boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.mouvement_id, r.lot, r.cible, r.cible_id, r.cible_entite_id, r.montant, r.categorie,
         case when v.voit then r.libelle else '' end, r.apprendre, r.origine, r.confiance,
         -- La raison est écrite par l'IA et peut nommer quelqu'un : pour les sortes sans fiche, elle demande « finances.voir » dans
         -- l'entreprise du compte.
         case when v.voit and (r.cible in ('paiement', 'net', 'commission') or a_permission(i.entite_id, 'finances.voir')) then r.raison else '' end, r.statut, r.propose_le, r.decide_le, not v.voit
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    join banque_rapprochements r on r.mouvement_id = m.id
    cross join lateral (select case
      when r.cible = 'paiement' then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'finances.voir'), false)
      when r.cible in ('net', 'commission') then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'partenaires.nets'), false)
      else true end as voit) v
   where i.id = p_import and r.statut in ('propose', 'valide') and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;
  $retour$;
end $bloc$;

drop function if exists banque_salaires_garde_mouvement();
drop function if exists banque_salaires_garde_rapprochement();
drop function if exists banque_salaires_garde_depense();
drop function if exists banque_salaires_garde_question();
drop function if exists banque_salaires_garde_contrepartie();
drop function if exists banque_salaires_refus();
drop function if exists banque_mouvements_import(uuid);
drop function if exists banque_depenses_mois(uuid, date, date);
drop function if exists banque_masques_liste();
drop function if exists banque_piece_masquee(text);
drop function if exists banque_contreparties_masquees();
drop function if exists banque_depenses_masquees();
drop function if exists banque_mouvements_masques();
drop function if exists banque_voit_tous_salaires();
drop function if exists banque_voit_salaires_comptes();
drop function if exists banque_ligne_interdite(uuid);
drop function if exists banque_depense_interdite(uuid);
drop function if exists banque_calcul_du_geste(text);
drop function if exists banque_en_annulation();
drop function if exists banque_a_la_banque();
drop function if exists banque_mouvements_caches();
drop function if exists banque_depenses_cachees();
drop function if exists banque_contreparties_cachees();
drop function if exists banque_salaire_mouvements(uuid);
drop function if exists banque_tiers(jsonb);
drop function if exists banque_salaire_directs(uuid);
commit;
