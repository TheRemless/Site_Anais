-- Gestion : migration 221 (02.12.2026), module Banque : une commission validée sur le relevé se note reçue dans le dossier.
-- Constat (session Fiduciaire, 02.12.2026) : valider « ce virement est la commission de ce service » n'écrivait rien sur le service. À encaisser la
-- disait encore due et la fiduciaire la réclamait. Désormais, sur la ligne privée du service (reservations_nets) :
--   * commission_recue = total des parts validées en banque sur cette commission, tous relevés confondus ;
--   * commission_partielle_le = date du dernier mouvement ;
--   * commission_recue_le (soldée) = cette date, seulement quand le total atteint la commission prévue ; vide sinon. Le virement suivant reste donc
--     rapprochable (la 217 plafonne au reçu une commission soldée).
-- Jamais par-dessus une saisie : si un reçu ou une date de solde est déjà noté par quelqu'un, la banque n'écrit rien. Si quelqu'un change ces champs
-- après la banque, la banque ne les touche plus. Rouvrir un mouvement, annuler ou remplacer un relevé remet le total juste, ou l'état d'avant quand
-- il ne reste aucune part. Le net payé aux partenaires n'est jamais écrit ici (PR 404).
-- Comment : un déclencheur sur banque_rapprochements, au passage vers ou depuis « valide ». Il couvre tous les chemins (valider, classer, rouvrir,
-- annuler ou remplacer un relevé) sans réécrire les fonctions des migrations 206, 216 et 217. Une ligne insérée déjà validée (restauration d'une
-- sauvegarde) ne déclenche rien. Trace : le journal des nets (migration 37) garde avant, après et la personne.
-- banque_commissions_notees garde, par service, l'état d'avant et ce que la banque a écrit. Ni anon ni un compte connecté ne la lit.
-- Droits : la personne qui valide a déjà « banque.rapprocher » et « partenaires.nets » (banque_cible_visible). « dossiers.ecrire » n'est pas exigé :
-- c'est la conséquence de la validation, pas une saisie.
-- Aucune donnée existante modifiée : les commissions déjà validées avant cette migration se rattrapent à part (rattrapage-221-commissions.sql).
-- À jouer après la 217, et après la 222 ou avec elle (la fiduciaire lit alors la date d'un versement partiel).
-- Rejouable. Retour : retour-221-banque-commission-recue.sql. Contrôle : verif-banque-221.mjs.
begin;

do $$
begin
  if to_regprocedure('banque_nets_sortis(uuid)') is null then raise exception 'migration 221 : jouer d''abord la migration 217'; end if;
end $$;

create table if not exists banque_commissions_notees (
  net_id uuid primary key references reservations_nets (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  avant jsonb not null,
  ecrit jsonb not null,
  maj_le timestamptz not null default now()
);
create index if not exists banque_commissions_notees_entite on banque_commissions_notees (entite_id);
alter table banque_commissions_notees enable row level security;
revoke all on banque_commissions_notees from public, anon, authenticated;
comment on table banque_commissions_notees is 'Commissions notées reçues par la validation d''un mouvement bancaire (migration 221) : état d''avant et valeurs écrites.';

-- Remet le reçu d'une commission en accord avec ses parts validées. Interne : l'appelant a déjà vérifié les droits.
create or replace function banque_commission_noter(p_net uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n reservations_nets;
  note banque_commissions_notees;
  v_total numeric;
  v_dernier date;
  v_solde date;
begin
  -- Même verrou que banque_valider_ligne (217) : deux gestes sur la même commission passent l'un après l'autre.
  select * into n from reservations_nets where id = p_net for update;
  if not found then return; end if;
  select sum(r.montant), max(m.date) into v_total, v_dernier
    from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id
   where r.cible = 'commission' and r.cible_id = p_net and r.statut = 'valide';
  select * into note from banque_commissions_notees where net_id = p_net;
  if found then
    -- Encore ce que la banque a écrit ? Sinon quelqu'un a repris la main : on ne touche plus à rien. Un reçu égal au total de la banque lui
    -- appartient toujours : c'est la correction d'une commission faite depuis la Banque (le service passe de 200 à 225 avec un complément de 25).
    if (n.commission_recue, n.commission_recue_le, n.commission_partielle_le)
         is distinct from ((note.ecrit ->> 'commission_recue')::numeric, (note.ecrit ->> 'commission_recue_le')::date, (note.ecrit ->> 'commission_partielle_le')::date)
       and not (v_total is not null and n.commission_recue is not distinct from v_total) then
      delete from banque_commissions_notees where net_id = p_net;
      return;
    end if;
  elsif v_total is null or n.commission_recue is not null or n.commission_recue_le is not null then
    return;
  end if;

  if v_total is null then
    update reservations_nets set commission_recue = (note.avant ->> 'commission_recue')::numeric, commission_recue_le = (note.avant ->> 'commission_recue_le')::date,
           commission_partielle_le = (note.avant ->> 'commission_partielle_le')::date where id = p_net;
    delete from banque_commissions_notees where net_id = p_net;
    return;
  end if;
  v_solde := case when n.commission_prevue is not null and v_total >= n.commission_prevue then v_dernier end;
  update reservations_nets set commission_recue = v_total, commission_recue_le = v_solde, commission_partielle_le = v_dernier
   where id = p_net and (commission_recue, commission_recue_le, commission_partielle_le) is distinct from (v_total, v_solde, v_dernier);
  insert into banque_commissions_notees (net_id, entite_id, avant, ecrit)
  values (p_net, n.entite_id,
          jsonb_build_object('commission_recue', n.commission_recue, 'commission_recue_le', n.commission_recue_le, 'commission_partielle_le', n.commission_partielle_le),
          jsonb_build_object('commission_recue', v_total, 'commission_recue_le', v_solde, 'commission_partielle_le', v_dernier))
  on conflict (net_id) do update set ecrit = excluded.ecrit, maj_le = now();
end
$$;
revoke all on function banque_commission_noter(uuid) from public, anon, authenticated;

create or replace function banque_commission_suivre() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.cible = 'commission' and old.cible_id is not null and old.statut = 'valide' and (new.statut <> 'valide' or new.cible <> 'commission' or new.cible_id is distinct from old.cible_id) then
    perform banque_commission_noter(old.cible_id);
  end if;
  if new.cible = 'commission' and new.cible_id is not null and new.statut = 'valide' and (old.statut <> 'valide' or old.cible <> 'commission' or new.cible_id is distinct from old.cible_id or new.montant <> old.montant) then
    perform banque_commission_noter(new.cible_id);
  end if;
  return null;
end
$$;
revoke all on function banque_commission_suivre() from public, anon, authenticated;

drop trigger if exists banque_commission_suivre on banque_rapprochements;
create trigger banque_commission_suivre after update of statut, cible, cible_id, montant on banque_rapprochements
  for each row execute function banque_commission_suivre();

commit;
