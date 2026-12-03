-- Gestion : retour de la migration 222 (02.12.2026). Remet les trois fonctions telles qu'elles étaient en production avant la 222 (fiduciaire_cible,
-- fiduciaire_calcul, fiduciaire_releve_lignes) : seule commission_recue_le date une commission reçue, un versement partiel
-- (commission_partielle_le seule) ressort « La date de réception de la commission manque », et un net payé en partie repasse pour « payé »
-- (la facture proposée est alors trop haute : ne rien facturer sur un tel service tant que la 222 est retirée). Aucune donnée touchée. Rejouable.
begin;

-- La migration 255 ajoute à fiduciaire_cible la règle « une sortie attend » : passer par-dessus l'effacerait sans rien dire (relecture R446-B03).
do $$ begin
  if to_regprocedure('public.fiduciaire_cible(uuid)') is not null and pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure) like '%sortie_banque_attend%' then
    raise exception 'Le retour de la migration 222 ne se joue pas par-dessus la migration 255 : jouer d''abord le retour de la 255';
  end if;
end $$;

create or replace function fiduciaire_cible(p_res uuid)
returns table(cas text, cible numeric, date_cible date, pret boolean, manque text[], ecart numeric, a_revoir boolean, deja numeric, remise numeric, dossier_annule boolean, destinataire_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  r reservations;
  n reservations_nets;
  p partenaires;
  reg boolean;
  dpaie date;
  marge numeric;
  vente numeric;
begin
  select * into r from reservations where id = p_res;
  if not found then return; end if;
  select * into n from reservations_nets where reservation_id = p_res;
  select * into p from partenaires where id = r.partenaire_id and entite_id = r.entite_id;
  destinataire_id := p.id;
  select coalesce(sum(f.montant), 0) into deja from fiduciaire_factures f
    where f.reservation_id = p_res and p.id is not null and (f.destinataire_id = p.id or (f.destinataire_id is null and f.destinataire->>'nom' = p.nom));
  select coalesce(d.annule, false) into dossier_annule from dossiers d where d.id = r.dossier_id;
  dossier_annule := coalesce(dossier_annule, false);
  remise := 0;
  cas := case when r.paye_sur_place then 'sur_place' else 'chez_nous' end;
  cible := 0;
  date_cible := null;
  pret := false;
  manque := '{}';
  ecart := null;
  if r.paye_sur_place then
    -- Ce que le prestataire a reversé fait foi, même si le service ou le dossier a été annulé ensuite.
    if coalesce(n.commission_recue, 0) <= 0 then
      manque := array['commission_non_recue'];
    elsif n.commission_recue_le is null then
      manque := array['date_reception'];
    else
      cible := round(n.commission_recue, 2);
      date_cible := n.commission_recue_le;
      pret := true;
      if n.commission_prevue is not null then ecart := round(n.commission_recue - n.commission_prevue, 2); end if;
    end if;
  elsif r.statut = 'annule' or dossier_annule then
    pret := deja > 0;
  else
    remise := remise_reservation(p_res);
    vente := case when r.montant_vente is null then null else round(r.montant_vente - remise, 2) end;
    if vente is null then manque := array_append(manque, 'prix_vente'); end if;
    select (coalesce(rs.total, 0) > 0 and rs.recu >= rs.total), (select max(pa.date) from paiements pa where pa.dossier_id = r.dossier_id)
      into reg, dpaie from dossiers_resume rs where rs.dossier_id = r.dossier_id;
    if not coalesce(reg, false) then manque := array_append(manque, 'client_non_solde'); end if;
    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;
    if cardinality(manque) = 0 then
      marge := round(vente - n.net_paye, 2);
      if marge <= 0 then
        manque := array['marge_nulle'];
      else
        cible := marge;
        date_cible := greatest(dpaie, n.paye_le);
        pret := true;
      end if;
    end if;
  end if;
  a_revoir := not pret and deja > 0;
  return next;
end
$$;
revoke all on function fiduciaire_cible(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fiduciaire_calcul(p_res uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r reservations;
  n reservations_nets;
  c record;
begin
  select * into r from reservations where id = p_res;
  if not found then return null; end if;
  if not (a_permission(r.entite_id, 'fiduciaire.gerer') and a_permission(r.entite_id, 'partenaires.nets') and fiduciaire_voit(r.entite_id, r.dossier_id)) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  select * into n from reservations_nets where reservation_id = p_res;
  select * into c from fiduciaire_cible(p_res);
  return jsonb_build_object('cas', c.cas, 'montant_vente', r.montant_vente, 'remise', coalesce(c.remise, 0), 'dossier_annule', c.dossier_annule, 'net_prevu', n.net_prevu, 'net_paye', n.net_paye, 'paye_le', n.paye_le,
    'commission_prevue', n.commission_prevue, 'commission_recue', n.commission_recue, 'commission_recue_le', n.commission_recue_le,
    'cible', c.cible, 'date', c.date_cible, 'deja_facture', c.deja, 'pret', c.pret, 'manque', c.manque, 'ecart', c.ecart, 'a_revoir', c.a_revoir);
end
$function$;

CREATE OR REPLACE FUNCTION public.fiduciaire_releve_lignes(p_entite uuid, p_mois date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

commit;
