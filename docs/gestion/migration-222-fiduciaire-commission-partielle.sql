-- Gestion : migration 222 (02.12.2026, complétée le 03.12.2026), Fiduciaire : deux règles sur ce qui est payé en partie.
--   A. une commission reçue en partie se facture, datée de son dernier versement ;
--   B. un service encaissé chez nous ne se facture que lorsque le prestataire est payé en entier.
-- Règle B (fiduciaire_cible) : la migration 236 (paiement d'un net en plusieurs fois) a rendu courant un net payé en partie, que la fiduciaire
-- prenait pour « payé » : vente 3 000, net prévu 2 500, 1 000 versés, elle proposait 2 000 au lieu de 500. Reste à payer = celui de
-- nets_payer et de l'écran Dû (net prévu moins net payé, jamais sous zéro ; sans net prévu, rien ne reste). Tant qu'il reste : motif
-- « prestataire_partiel » (« prestataire_non_paye » si rien n'est versé). Soldé : marge = vente moins net payé, datée du plus tardif du
-- paiement du client et du dernier versement. Une facture déjà émise dont le prestataire n'est plus noté payé en entier passe « à revoir » :
-- ni avoir ni complément ne se proposent. Les sorties vues par la Banque et pas encore notées ne comptent pas (comme pour nets_payer).
-- Défaut de la règle A : l'encaissement partiel (migration 57) note commission_recue et commission_partielle_le ; commission_recue_le ne se remplit qu'au
-- solde. fiduciaire_cible exigeait commission_recue_le : un partiel sortait « La date de réception de la commission manque », alors que la
-- règle de Jérémy du 12.11.2026 dit qu'une commission partielle se facture pour ce qui est reçu, le complément plus tard. Aujourd'hui seul
-- l'écran « À encaisser » écrit un partiel ; la validation d'un virement dans Banque n'écrit pas encore la commission (migration 221 de la Banque) :
-- quand elle le fera, ses partiels porteront eux aussi commission_partielle_le.
-- Règle A : date de réception = la plus tardive de commission_recue_le (solde) et commission_partielle_le (dernier versement). Le reste :
-- montant = commission reçue, écart avec le prévu, complément facturé au solde (aEmettre), date du solde pour le complément.
--   1. fiduciaire_cible : les règles A et B.
--   2. fiduciaire_calcul (« Revoir le calcul », instantané figé à l'émission) : la date de réception affichée suit la même règle.
--   3. fiduciaire_releve_lignes (relevés par partenaire, migration 207) : la ligne porte en plus commission_partielle_le (seulement quand
--      elle change la date : les relevés déjà préparés restent identiques) ; un service sans date se range aussi au mois de ce versement, que releves-calc
--      passe à cibleAgence. Sans cela, un partiel facturé ressortait « écart » dans le relevé. commission_recue_le reste la date du solde.
-- Mêmes règles dans le code : fiduciaire-calc.mjs (cibleAgence), paiements-partenaire-calc.mjs (resteNet), releves-local.mjs. Contrôles :
-- verif-fiduciaire.mjs (cas « partielleDate » et « Net payé en partie »), verif-releves-fiduciaire.mjs.
-- À jouer après la 207 et la 236 (déjà en production). Rejouer ensuite la 28, la 36 ou la 207 remettrait l'ancienne version de la fonction concernée : rejouer alors la 222.
-- Rejouable, sauf après la 255 : la 222 et son retour refusent alors de passer. Retour : retour-222-fiduciaire-commission-partielle.sql.
begin;

-- La migration 255 ajoute à fiduciaire_cible la règle « une sortie attend » : passer par-dessus l'effacerait sans rien dire (relecture R446-B03).
do $$ begin
  if to_regprocedure('public.fiduciaire_cible(uuid)') is not null and pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure) like '%sortie_banque_attend%' then
    raise exception 'La migration 222 ne se joue plus : fiduciaire_cible porte déjà la règle de la migration 255 (une sortie en banque attend), la rejouer l''effacerait';
  end if;
end $$;

create or replace function fiduciaire_cible(p_res uuid)
returns table(cas text, cible numeric, date_cible date, pret boolean, manque text[], ecart numeric, a_revoir boolean, deja numeric, remise numeric, dossier_annule boolean, destinataire_id uuid)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r reservations;
  n reservations_nets;
  p partenaires;
  reg boolean;
  dpaie date;
  marge numeric;
  vente numeric;
  recue_le date;
  reste numeric;
  verse_le date;
  versements jsonb;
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
    -- Date de réception : la plus tardive entre le solde et le dernier versement partiel (migration 222, comme pour le net) : un solde
    -- saisi avec une date antérieure ne date pas le complément avant la facture précédente. greatest ignore les valeurs vides.
    recue_le := greatest(n.commission_recue_le, n.commission_partielle_le);
    if coalesce(n.commission_recue, 0) <= 0 then
      manque := array['commission_non_recue'];
    elsif recue_le is null then
      manque := array['date_reception'];
    else
      cible := round(n.commission_recue, 2);
      date_cible := recue_le;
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
    -- Payé en partie n'est pas « payé » : la marge calculée sur un acompte serait trop haute. Le reste est celui de nets_payer (migration
    -- 236) et de l'écran Dû : net prévu moins net payé ; sans net prévu, rien ne reste.
    reste := case when n.net_prevu is null then 0 else greatest(0, round(n.net_prevu - coalesce(n.net_paye, 0), 2)) end;
    if coalesce(n.net_paye, 0) > 0 and reste > 0 then manque := array_append(manque, 'prestataire_partiel');
    elsif n.net_paye is null or n.paye_le is null or reste > 0 then manque := array_append(manque, 'prestataire_non_paye');
    end if;
    if cardinality(manque) = 0 then
      marge := round(vente - n.net_paye, 2);
      if marge <= 0 then
        manque := array['marge_nulle'];
      else
        cible := marge;
        -- La date du dernier versement : la plus tardive quand le net a été payé en plusieurs fois, même saisi dans le désordre. Lue par
        -- to_jsonb : la fonction se crée aussi avant la colonne de la 236. Des versements qui ne font plus le net payé ne comptent pas.
        verse_le := n.paye_le;
        versements := to_jsonb(n) -> 'paye_versements';
        if jsonb_typeof(versements) = 'array' then
          select case when count(*) > 1 and round(sum((v ->> 'montant')::numeric), 2) = round(n.net_paye, 2) then greatest(n.paye_le, max((v ->> 'date')::date)) else n.paye_le end
            into verse_le from jsonb_array_elements(versements) v where (v ->> 'montant')::numeric > 0;
        end if;
        date_cible := greatest(dpaie, verse_le);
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
 SET search_path TO 'public', 'pg_temp'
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
    'commission_prevue', n.commission_prevue, 'commission_recue', n.commission_recue, 'commission_recue_le', greatest(n.commission_recue_le, n.commission_partielle_le),
    'cible', c.cible, 'date', c.date_cible, 'deja_facture', c.deja, 'pret', c.pret, 'manque', c.manque, 'ecart', c.ecart, 'a_revoir', c.a_revoir);
end
$function$;

CREATE OR REPLACE FUNCTION public.fiduciaire_releve_lignes(p_entite uuid, p_mois date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
                    n0.paye_le, n0.commission_recue_le, n0.commission_partielle_le) as jour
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
             'factures', coalesce(g.factures, '[]'::jsonb))
             -- La clé n'existe que si elle change la date : partiel sans solde, ou solde daté avant le partiel. Un relevé préparé avant la 222 se
             -- compare à l'identique (envoyer_releves_fiduciaire) : une clé ajoutée sans besoin le rendait périmé (relectures R446-01 et B01).
             || case when n.commission_partielle_le is not null and (n.commission_recue_le is null or n.commission_partielle_le > n.commission_recue_le)
                     then jsonb_build_object('commission_partielle_le', n.commission_partielle_le) else '{}'::jsonb end as l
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
