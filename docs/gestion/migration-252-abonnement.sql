-- Gestion : migration 252 (lot V6, 02.12.2026), l'abonnement : ce que l'éditeur règle et note, ce que l'agence voit.
-- Retour en arrière : retour-252-abonnement.sql. Idempotente. Après la 251. Contrôle : verif-abonnement.mjs.
--
-- Formule, montant, devise et période sont des réglages posés par l'éditeur, vides au départ. L'encaissement est noté à la main : aucun
-- prestataire de paiement ici, aucune facture d'abonnement non plus (hors de ce lot).
--   * editeur_changer_statut, editeur_retablir : les gestes de l'éditeur sur une agence ;
--   * editeur_regler_abonnement, editeur_abonnement_defauts : la formule et les durées ;
--   * editeur_noter_encaissement, editeur_annuler_encaissement : un encaissement ne s'efface pas, il s'annule avec sa raison. Il peut être
--     partiel (aucune échéance avancée), dans une autre devise, ou négatif (remboursement, qui ne pose jamais d'échéance) ;
--   * mon_abonnement : l'agence lit son statut, ses dates et ce qui se passe ensuite. Sa formule, son montant et ses règlements sont pour son
--     administration. Elle répond aussi à une agence suspendue.
-- Toutes les fonctions editeur_* refusent tout compte qui n'est pas éditeur (est_plateforme).

begin;

do $$ begin if to_regprocedure('public.verrou_abonnement()') is null then raise exception 'migration 252 : jouer d''abord la 251'; end if; end $$;

create table if not exists abonnements_encaissements (
  id uuid primary key,
  organisation_id uuid not null references organisations (id) on delete cascade,
  recu_le date not null,
  montant numeric(12, 2) not null check (montant <> 0),
  devise text not null check (devise ~ '^[A-Z]{3}$'),
  moyen text not null check (length(btrim(moyen)) between 1 and 60),
  reference text check (length(reference) <= 120),
  -- L'échéance posée par cet encaissement. Vide : il ne la change pas (partiel, remboursement).
  echeance date,
  cree_le timestamptz not null default now(),
  cree_par uuid,
  cree_par_nom text check (length(cree_par_nom) <= 200),
  annule_le timestamptz,
  annule_par_nom text check (length(annule_par_nom) <= 200),
  annule_motif text check (length(annule_motif) <= 300),
  check ((annule_le is null) = (annule_motif is null)),
  check (montant > 0 or echeance is null)
);
create index if not exists abonnements_encaissements_org on abonnements_encaissements (organisation_id, recu_le desc);
alter table abonnements_encaissements enable row level security;
revoke all on abonnements_encaissements from public, anon, authenticated;

-- ---- 1. Gardes communes -------------------------------------------------------------------------------------------------------------
-- L'éditeur, une agence qui existe et qui n'est pas l'organisation éditrice. Verrouille l'organisation et garantit sa ligne d'abonnement.
create or replace function editeur_agence_verrouiller(p_org uuid) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_statut text;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  select statut into v_statut from organisations where id = p_org for no key update;
  if not found then raise exception 'Organisation introuvable' using errcode = 'P0002'; end if;
  if organisation_hors_cycle(p_org) then raise exception 'L''organisation éditrice est hors du cycle d''abonnement.' using errcode = '42501'; end if;
  insert into abonnements_organisation (organisation_id) values (p_org) on conflict do nothing;
  return v_statut;
end
$$;

create or replace function abonnement_noter(p_org uuid, p_genre text, p_motif text, p_details jsonb) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into abonnements_historique (organisation_id, genre, par, par_nom, motif, details) values (p_org, p_genre, auth.uid(), abonnement_auteur(), left(nullif(btrim(p_motif), ''), 500), p_details)
$$;

-- La prochaine échéance, calculée depuis la liste entière : la plus tardive entre la date posée à la main et celles des encaissements valables notés après
-- elle. Rien ne s'ajoute ni ne se retire : l'ordre de saisie et l'ordre d'annulation ne comptent pas, et un ancien règlement saisi après coup ne la fait pas
-- reculer. Pour l'avancer, l'éditeur écrit la date à la main.
create or replace function abonnement_echeance(p_org uuid) returns date language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v date;
begin
  select greatest(a.echeance_reglee, (select max(e.echeance) from abonnements_encaissements e where e.organisation_id = p_org and e.annule_le is null
    and e.cree_le > coalesce(a.echeance_reglee_le, '-infinity')))
  into v from abonnements_organisation a where a.organisation_id = p_org;
  update abonnements_organisation set prochaine_echeance = v, maj_le = now() where organisation_id = p_org and prochaine_echeance is distinct from v;
  return v;
end
$$;
-- Un instant plus grand que tout ce qui est déjà noté pour cette agence, même si deux gestes tombent dans la même microseconde ou si l'horloge recule.
create or replace function abonnement_instant(p_org uuid) returns timestamptz language sql volatile security definer set search_path = public, pg_temp as $$
  select greatest(clock_timestamp(), (select max(cree_le) from abonnements_encaissements where organisation_id = p_org) + interval '1 microsecond',
    (select echeance_reglee_le from abonnements_organisation where organisation_id = p_org) + interval '1 microsecond')
$$;

-- ---- 2. Les gestes de l'éditeur -------------------------------------------------------------------------------------------------------
-- p_date : la fin d'essai (essai), la prochaine échéance (actif) ou le dernier jour de grâce (impaye). Sans date, celle du calcul habituel.
-- Le même statut avec une autre date prolonge : l'essai, ou le délai de grâce.
create or replace function editeur_changer_statut(p_org uuid, p_vers text, p_motif text default null, p_date date default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_de text := editeur_agence_verrouiller(p_org);
  v_jour date := jour_organisation(p_org);
  v_avant date;
begin
  if p_vers is null or p_vers not in ('essai', 'actif', 'impaye', 'lecture_seule', 'suspendu') then raise exception 'Statut non proposé à l''éditeur' using errcode = '22023'; end if;
  if p_date is not null and p_vers in ('essai', 'actif', 'impaye') and (p_date < v_jour or p_date > v_jour + 1100) then
    raise exception 'Choisissez une date à partir d''aujourd''hui, dans les trois ans.' using errcode = '22023';
  end if;
  if v_de = p_vers then
    if p_vers not in ('essai', 'impaye') or p_date is null then return v_de; end if;
    select case p_vers when 'essai' then essai_fin else grace_fin end into v_avant from abonnements_organisation where organisation_id = p_org;
    if v_avant = p_date then return v_de; end if;
    update abonnements_organisation set essai_fin = case when p_vers = 'essai' then p_date else essai_fin end, essai_averti_le = case when p_vers = 'essai' then null else essai_averti_le end, grace_fin = case when p_vers = 'impaye' then p_date else grace_fin end, maj_le = now() where organisation_id = p_org;
    perform abonnement_noter(p_org, case p_vers when 'essai' then 'essai' else 'grace' end, p_motif, jsonb_build_object('avant', v_avant, 'apres', p_date));
    perform abonnement_prevenir(p_org, p_vers, p_date, false);
    return v_de;
  end if;
  if p_date is not null then
    if p_vers = 'actif' then
      update abonnements_organisation set echeance_reglee = p_date, echeance_reglee_le = abonnement_instant(p_org) where organisation_id = p_org;
      perform abonnement_echeance(p_org);
    end if;
    update abonnements_organisation set
      essai_fin = case when p_vers = 'essai' then p_date else essai_fin end,
      grace_fin = case when p_vers = 'impaye' then p_date else grace_fin end
    where organisation_id = p_org;
  end if;
  return organisation_transition(p_org, p_vers, p_motif);
end
$$;

create or replace function editeur_retablir(p_org uuid, p_motif text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform editeur_agence_verrouiller(p_org);
  return organisation_retablir(p_org, p_motif);
end
$$;

-- Les champs présents dans p_reglage sont écrits, les autres gardés. Un texte vide ou null vide le champ.
create or replace function editeur_regler_abonnement(p_org uuid, p_reglage jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a abonnements_organisation;
  b abonnements_organisation;
  v_avant jsonb;
  v_apres jsonb;
  v_ecart jsonb;
begin
  perform editeur_agence_verrouiller(p_org);
  if jsonb_typeof(p_reglage) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_reglage) k where k not in ('formule', 'montant', 'devise', 'periode', 'prochaine_echeance', 'grace_jours')) then
    raise exception 'Réglage inconnu' using errcode = '22023';
  end if;
  select * into a from abonnements_organisation where organisation_id = p_org;
  b := a;
  if p_reglage ? 'formule' then b.formule := nullif(btrim(p_reglage ->> 'formule'), ''); end if;
  if p_reglage ? 'montant' then b.montant := nullif(p_reglage ->> 'montant', '')::numeric; end if;
  if p_reglage ? 'devise' then b.devise := nullif(upper(btrim(p_reglage ->> 'devise')), ''); end if;
  if p_reglage ? 'periode' then b.periode := coalesce(nullif(p_reglage ->> 'periode', ''), 'mois'); end if;
  if p_reglage ? 'prochaine_echeance' then b.prochaine_echeance := nullif(p_reglage ->> 'prochaine_echeance', '')::date; end if;
  if p_reglage ? 'grace_jours' then b.grace_jours := nullif(p_reglage ->> 'grace_jours', '')::smallint; end if;
  if b.montant is not null and b.devise is null then raise exception 'Choisissez la devise du montant.' using errcode = '22023'; end if;
  if b.prochaine_echeance > jour_organisation(p_org) + 1100 then raise exception 'Choisissez une date à partir d''aujourd''hui, dans les trois ans.' using errcode = '22023'; end if;
  v_avant := jsonb_build_object('formule', a.formule, 'montant', a.montant, 'devise', a.devise, 'periode', a.periode, 'prochaine_echeance', a.prochaine_echeance, 'grace_jours', a.grace_jours);
  v_apres := jsonb_build_object('formule', b.formule, 'montant', b.montant, 'devise', b.devise, 'periode', b.periode, 'prochaine_echeance', b.prochaine_echeance, 'grace_jours', b.grace_jours);
  v_ecart := (select jsonb_object_agg(k, jsonb_build_object('avant', v_avant -> k, 'apres', v_apres -> k)) from jsonb_object_keys(v_apres) k where v_avant -> k is distinct from v_apres -> k);
  if v_ecart is null then return v_apres; end if;
  update abonnements_organisation set formule = b.formule, montant = b.montant, devise = b.devise, periode = b.periode, grace_jours = b.grace_jours, maj_le = now() where organisation_id = p_org;
  if b.prochaine_echeance is distinct from a.prochaine_echeance then
    update abonnements_organisation set echeance_reglee = b.prochaine_echeance, echeance_reglee_le = abonnement_instant(p_org) where organisation_id = p_org;
    perform abonnement_echeance(p_org);
  end if;
  perform abonnement_noter(p_org, 'reglage', null, v_ecart);
  return v_apres;
end
$$;

-- Les durées par défaut : elles valent pour les essais et les délais de grâce ouverts ensuite, jamais pour ceux en cours.
create or replace function editeur_abonnement_defauts(p_essai_jours integer default null, p_grace_jours integer default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_essai_jours is not null or p_grace_jours is not null then
    if coalesce(p_essai_jours, 0) not between 1 and 365 or coalesce(p_grace_jours, -1) not between 0 and 120 then
      raise exception 'Essai : de 1 à 365 jours. Délai de grâce : de 0 à 120 jours.' using errcode = '22023';
    end if;
    insert into plateforme_reglages (cle, valeur, maj_par) values ('abonnement', jsonb_build_object('essai_jours', p_essai_jours, 'grace_jours', p_grace_jours), auth.uid())
    on conflict (cle) do update set valeur = excluded.valeur, maj_le = excluded.maj_le, maj_par = excluded.maj_par;
  end if;
  return (select to_jsonb(d) from abonnement_defauts() d);
end
$$;

-- p_id vient de l'écran : un double clic ou un renvoi après une coupure rend le même encaissement, jamais un second.
-- Une échéance à partir d'aujourd'hui rouvre l'agence en essai, en impayé ou en lecture seule. Une agence suspendue ne se rouvre
-- que par editeur_retablir.
create or replace function editeur_noter_encaissement(p_org uuid, p_id uuid, p_encaissement jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_statut text := editeur_agence_verrouiller(p_org);
  v_jour date := jour_organisation(p_org);
  v_echeance date := nullif(p_encaissement ->> 'echeance', '')::date;
  v_recu date := nullif(p_encaissement ->> 'recu_le', '')::date;
  v_deja uuid;
begin
  if p_id is null then raise exception 'Identifiant manquant' using errcode = '22023'; end if;
  select organisation_id into v_deja from abonnements_encaissements where id = p_id;
  if v_deja = p_org then return v_statut; end if;
  if v_deja is not null then raise exception 'Identifiant déjà pris' using errcode = '23505'; end if;
  if v_recu is null or v_recu > v_jour + 1 then raise exception 'La date de réception ne peut pas être dans le futur.' using errcode = '22023'; end if;
  if v_echeance is not null and (p_encaissement ->> 'montant')::numeric < 0 then raise exception 'Un remboursement ne change pas l''échéance : videz-la.' using errcode = '22023'; end if;
  if v_echeance > v_jour + 1100 then raise exception 'Choisissez une date à partir d''aujourd''hui, dans les trois ans.' using errcode = '22023'; end if;
  insert into abonnements_encaissements (id, organisation_id, recu_le, montant, devise, moyen, reference, echeance, cree_le, cree_par, cree_par_nom)
  values (p_id, p_org, v_recu, (p_encaissement ->> 'montant')::numeric, upper(btrim(p_encaissement ->> 'devise')), btrim(p_encaissement ->> 'moyen'), nullif(btrim(p_encaissement ->> 'reference'), ''),
    v_echeance, abonnement_instant(p_org), auth.uid(), abonnement_auteur());
  perform abonnement_noter(p_org, 'encaissement', null, jsonb_build_object('id', p_id, 'montant', (p_encaissement ->> 'montant')::numeric, 'devise', upper(btrim(p_encaissement ->> 'devise')), 'echeance', v_echeance));
  if v_echeance is null then return v_statut; end if;
  perform abonnement_echeance(p_org);
  if v_echeance >= v_jour and v_statut in ('essai', 'impaye', 'lecture_seule') then return organisation_transition(p_org, 'actif'); end if;
  return v_statut;
end
$$;

-- Annuler recalcule l'échéance depuis les encaissements qui restent valables. Le statut ne recule pas ici : le passage daté suivant le recalcule, avec
-- son délai de grâce.
create or replace function editeur_annuler_encaissement(p_id uuid, p_motif text) returns date
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e abonnements_encaissements;
  v_echeance date;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  select * into e from abonnements_encaissements where id = p_id;
  if not found then raise exception 'Encaissement introuvable' using errcode = 'P0002'; end if;
  perform editeur_agence_verrouiller(e.organisation_id);
  select * into e from abonnements_encaissements where id = p_id;
  select prochaine_echeance into v_echeance from abonnements_organisation where organisation_id = e.organisation_id;
  if e.annule_le is not null then return v_echeance; end if;
  if nullif(btrim(p_motif), '') is null then raise exception 'Dites pourquoi cet encaissement est annulé.' using errcode = '22023'; end if;
  update abonnements_encaissements set annule_le = now(), annule_motif = left(btrim(p_motif), 300), annule_par_nom = abonnement_auteur() where id = p_id;
  v_echeance := abonnement_echeance(e.organisation_id);
  perform abonnement_noter(e.organisation_id, 'encaissement_annule', p_motif, jsonb_build_object('id', p_id, 'montant', e.montant, 'devise', e.devise, 'echeance', v_echeance));
  return v_echeance;
end
$$;

-- ---- 3. Ce que l'agence voit --------------------------------------------------------------------------------------------------------------
-- L'organisation vient du profil de la personne, jamais d'un paramètre. Un compte désactivé ou sans organisation ne reçoit rien.
create or replace function mon_abonnement() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when organisation_hors_cycle(o.id) then jsonb_build_object('hors_cycle', true)
    else jsonb_build_object(
      'hors_cycle', false, 'organisation', o.nom, 'statut', o.statut, 'ecrit', organisation_peut_ecrire(o.id), 'ouverte', organisation_ouverte(o.id),
      'jour', jour_organisation(o.id),
      'essai_fin', a.essai_fin, 'grace_fin', a.grace_fin, 'contact', quota_ia_contact(), 'administre', p.super_admin)
      || case when not p.super_admin or not organisation_ouverte(o.id) then '{}'::jsonb else jsonb_build_object(
        'formule', a.formule, 'montant', a.montant, 'devise', a.devise, 'periode', coalesce(a.periode, 'mois'), 'prochaine_echeance', a.prochaine_echeance,
        'grace_jours', coalesce(a.grace_jours, (select d.grace_jours from abonnement_defauts() d)), 'options', to_jsonb(o.options),
        'encaissements', coalesce((select jsonb_agg(jsonb_build_object('recu_le', e.recu_le, 'montant', e.montant, 'devise', e.devise, 'moyen', e.moyen, 'reference', e.reference, 'echeance', e.echeance) order by e.recu_le desc, e.cree_le desc)
          from (select * from abonnements_encaissements x where x.organisation_id = o.id and x.annule_le is null order by x.recu_le desc, x.cree_le desc limit 24) e), '[]'::jsonb),
        'historique', coalesce((select jsonb_agg(jsonb_build_object('le', h.le, 'genre', h.genre, 'avant', h.avant, 'apres', coalesce(h.apres, h.details ->> 'apres')) order by h.id desc)
          from (select * from abonnements_historique x where x.organisation_id = o.id and x.genre in ('statut', 'essai', 'grace') order by x.id desc limit 24) h), '[]'::jsonb)) end
    end
  from profils p join organisations o on o.id = p.organisation_id left join abonnements_organisation a on a.organisation_id = o.id
  where p.user_id = auth.uid() and p.organisation_id = organisation_du_compte()
$$;

revoke all on function editeur_agence_verrouiller(uuid), abonnement_noter(uuid, text, text, jsonb), abonnement_echeance(uuid), abonnement_instant(uuid) from public, anon, authenticated;
revoke all on function editeur_changer_statut(uuid, text, text, date), editeur_retablir(uuid, text), editeur_regler_abonnement(uuid, jsonb), editeur_abonnement_defauts(integer, integer),
  editeur_noter_encaissement(uuid, uuid, jsonb), editeur_annuler_encaissement(uuid, text), mon_abonnement() from public, anon;
grant execute on function editeur_changer_statut(uuid, text, text, date), editeur_retablir(uuid, text), editeur_regler_abonnement(uuid, jsonb), editeur_abonnement_defauts(integer, integer),
  editeur_noter_encaissement(uuid, uuid, jsonb), editeur_annuler_encaissement(uuid, text), mon_abonnement() to authenticated;

select verifier_verrou_abonnement();
commit;
