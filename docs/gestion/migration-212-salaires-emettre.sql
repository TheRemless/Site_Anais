-- Gestion : migration 212 (01.12.2026), module « Salaires » : émettre et annuler une fiche de salaire.
-- À exécuter après la migration 211. Idempotente. Retour en arrière : retour-212-salaires-emettre.sql.
--
--   * paie_emettre(p) : « salaires.voir » et « salaires.gerer ». Le numéro vient du compteur de l'entreprise ; l'employeur est copié par la
--     base depuis les réglages de l'entreprise et le salarié depuis sa fiche ; les textes du modèle (clés connues, bornées) viennent de
--     l'écran, qui les a montrés à l'aperçu. Le même identifiant envoyé deux fois (double clic, reprise) ne crée qu'une fiche.
--   * paie_annuler(id, motif) : la fiche reste, marquée annulée avec la date, la personne et le motif. La nouvelle fiche la cite (remplace_id).
--   * Une fiche émise ne change plus, quel que soit le compte (clé de service et SQL Editor compris) : seule l'annulation s'écrit.
--     Elle ne s'efface pas non plus (relecture R406-03), sauf avec son entreprise ou son organisation (cascade) ou sous le réglage de
--     session gestion.paie_effacer = 'oui' (retour-211).
-- Les refus portent « paie_refus:<code> », traduits par l'écran (salaires-calc.mjs, MESSAGES_REFUS).
begin;

create or replace function paie_figer_fiche() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.statut = 'annulee'
     or (to_jsonb(new) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) is distinct from (to_jsonb(old) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) then
    raise exception 'paie_refus:figee' using errcode = '42501', hint = 'Une fiche émise ne se modifie pas : annulez-la, puis émettez-en une nouvelle.';
  end if;
  return new;
end
$$;
drop trigger if exists paie_figer_fiche on paie_fiches;
create trigger paie_figer_fiche before update on paie_fiches for each row execute function paie_figer_fiche();

create or replace function paie_garder_fiche() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  -- L'entreprise ou l'organisation s'efface (cascade) : la ligne parente n'existe déjà plus, ses fiches partent avec elle.
  if not exists (select 1 from entites where id = old.entite_id) or not exists (select 1 from organisations where id = old.organisation_id) then return old; end if;
  if current_setting('gestion.paie_effacer', true) = 'oui' then return old; end if;
  raise exception 'paie_refus:figee' using errcode = '42501', hint = 'Une fiche émise ne s''efface pas : annulez-la.';
end
$$;
drop trigger if exists paie_garder_fiche on paie_fiches;
create trigger paie_garder_fiche before delete on paie_fiches for each row execute function paie_garder_fiche();

-- Texte d'un champ envoyé : sans espaces autour, refusé au-delà de la borne (jamais coupé en silence).
create or replace function paie_texte(v jsonb, cle text, max integer) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  t text := btrim(coalesce(v ->> cle, ''));
begin
  if length(t) > max then raise exception 'paie_refus:trop_long' using errcode = '22023', detail = cle; end if;
  return t;
end
$$;
revoke all on function paie_texte(jsonb, text, integer) from public, anon, authenticated;

create or replace function paie_emettre(p jsonb) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_entite uuid;
  v_org uuid;
  v_employe uuid;
  v_mouvement uuid;
  v_remplace uuid;
  v_periode date;
  v_date date;
  v_net numeric;
  v_frais numeric;
  v_devise text;
  v_moyen text;
  v_prefixe text;
  v_annee integer;
  v_seq integer;
  v_numero text;
  v_jour date;
  v_modele jsonb := '{}';
  v_employeur jsonb;
  s paie_employes;
  r jsonb;
  em jsonb;
  sa jsonb;
  deja paie_fiches;
  pris text;
  pris_dans uuid;
  cle text;
  v_sortie boolean;
begin
  begin
    v_id := (p ->> 'id')::uuid;
    v_entite := (p ->> 'entite_id')::uuid;
    v_employe := (p ->> 'employe_id')::uuid;
    v_mouvement := nullif(p ->> 'mouvement_bancaire_id', '')::uuid;
    v_remplace := nullif(p ->> 'remplace_id', '')::uuid;
    v_periode := (p ->> 'periode')::date;
    v_date := (p ->> 'date_paiement')::date;
    v_net := (p ->> 'net')::numeric;
    v_frais := coalesce(nullif(p ->> 'frais', '')::numeric, 0);
  exception when others then
    raise exception 'paie_refus:saisie' using errcode = '22023';
  end;
  -- Le droit d'abord : sans lui, aucune réponse ne dit ce qui existe.
  if auth.uid() is null or v_entite is null or organisation_de(v_entite) is distinct from mon_organisation()
     or (a_permission(v_entite, 'salaires.voir') and a_permission(v_entite, 'salaires.gerer')) is not true then
    raise exception 'paie_refus:droit' using errcode = '42501';
  end if;
  v_org := organisation_de(v_entite);
  if v_id is null or v_employe is null then raise exception 'paie_refus:saisie' using errcode = '22023'; end if;

  -- Une émission à la fois par entreprise : le numéro, le double clic et le mouvement bancaire se jugent sous ce verrou.
  perform pg_advisory_xact_lock(hashtextextended(v_entite::text, 212));
  select * into deja from paie_fiches where id = v_id;
  if found then
    if deja.entite_id <> v_entite then raise exception 'paie_refus:droit' using errcode = '42501'; end if;
    -- Réponse perdue puis saisie corrigée : la correction ne se perd pas en silence.
    if (deja.employe_id, deja.periode, deja.date_paiement, deja.net, deja.frais, deja.devise, deja.moyen, deja.reference, deja.note)
       is distinct from (v_employe, v_periode, v_date, v_net, v_frais, upper(btrim(coalesce(p ->> 'devise', ''))), coalesce(p ->> 'moyen', ''), btrim(coalesce(p ->> 'reference', '')), btrim(coalesce(p ->> 'note', ''))) then
      raise exception 'paie_refus:deja_emise' using errcode = '23505', detail = deja.numero;
    end if;
    return deja.id;
  end if;

  select * into s from paie_employes where id = v_employe and entite_id = v_entite;
  if not found then raise exception 'paie_refus:salarie' using errcode = '22023'; end if;

  v_jour := jour_organisation(v_org);
  if v_date is null or v_date < date '2000-01-01' or v_date > v_jour then raise exception 'paie_refus:date' using errcode = '22023'; end if;
  if v_periode is null or extract(day from v_periode) <> 1 or v_periode < date '2000-01-01' or v_periode > (make_date(extract(year from v_jour)::int, extract(month from v_jour)::int, 1) + interval '1 month')::date then
    raise exception 'paie_refus:periode' using errcode = '22023';
  end if;
  if v_net is null or v_net <= 0 or v_net > 999999999999 or v_net <> round(v_net, 2) then raise exception 'paie_refus:montant' using errcode = '22023'; end if;
  if v_frais < 0 or v_frais > 999999999999 or v_frais <> round(v_frais, 2) then raise exception 'paie_refus:frais' using errcode = '22023'; end if;
  v_devise := upper(btrim(coalesce(p ->> 'devise', '')));
  if v_devise !~ '^[A-Z]{3}$' then raise exception 'paie_refus:devise' using errcode = '22023'; end if;
  v_moyen := coalesce(p ->> 'moyen', '');
  if v_moyen not in ('virement', 'especes', 'cheque', 'autre') then raise exception 'paie_refus:moyen' using errcode = '22023'; end if;

  if v_remplace is not null then
    -- La remplaçante vise le même salarié (relecture R406-05).
    perform 1 from paie_fiches where id = v_remplace and entite_id = v_entite and statut = 'annulee' and employe_id = v_employe;
    if not found then raise exception 'paie_refus:remplace' using errcode = '22023'; end if;
    if exists (select 1 from paie_fiches where remplace_id = v_remplace and statut = 'emise') then raise exception 'paie_refus:deja_remplacee' using errcode = '23505'; end if;
  end if;
  if v_mouvement is not null then
    -- Le mouvement cité est une sortie d'un compte de la même organisation ; sans module Banque, aucun identifiant n'est accepté
    -- (relecture R406-04). Requête dynamique : la table peut ne pas exister.
    if to_regclass('public.banque_mouvements') is null then raise exception 'paie_refus:mouvement' using errcode = '22023'; end if;
    -- Et une ligne d'un relevé gardé : pas d'un relevé annulé ou remplacé (relecture R409-07).
    execute 'select exists (select 1 from banque_mouvements m join banque_imports i on i.id = m.import_id
                             where m.id = $1 and m.organisation_id = $2 and m.montant < 0 and i.statut = ''garde'')' into v_sortie using v_mouvement, v_org;
    if v_sortie is not true then raise exception 'paie_refus:mouvement' using errcode = '22023'; end if;
    -- Deux entreprises d'une organisation partagent la règle : verrou propre au mouvement.
    perform pg_advisory_xact_lock(hashtextextended(v_org::text || v_mouvement::text, 212));
    select numero, entite_id into pris, pris_dans from paie_fiches where organisation_id = v_org and mouvement_bancaire_id = v_mouvement and statut = 'emise';
    if found then
      -- Le numéro n'est dit qu'à qui voit les salaires de l'entreprise de cette fiche.
      if a_permission(pris_dans, 'salaires.voir') is true then raise exception 'paie_refus:mouvement_pris' using errcode = '23505', detail = pris; end if;
      raise exception 'paie_refus:mouvement_ailleurs' using errcode = '23505';
    end if;
  end if;

  select valeur into r from reglages where entite_id = v_entite;
  em := coalesce(r -> 'emetteur', '{}'::jsonb);
  sa := coalesce(r -> 'salaires', '{}'::jsonb);
  v_employeur := jsonb_build_object(
    'nom', coalesce(nullif(btrim(sa ->> 'employeur_nom'), ''), btrim(coalesce(em ->> 'nom', ''))),
    'adresse', coalesce(nullif(btrim(sa ->> 'employeur_adresse'), ''), btrim(coalesce(em ->> 'adresse', ''))),
    'telephone', btrim(coalesce(em ->> 'telephone', '')),
    'numero_fiscal', btrim(coalesce(em ->> 'numero_fiscal', '')),
    'licence', btrim(coalesce(em ->> 'licence', '')),
    'licence_libelle', coalesce(nullif(btrim(em ->> 'licence_libelle_en'), ''), btrim(coalesce(em ->> 'licence_libelle', ''))));
  if v_employeur ->> 'nom' = '' then raise exception 'paie_refus:employeur' using errcode = '22023'; end if;

  if jsonb_typeof(p -> 'modele') = 'object' then
    foreach cle in array array['titre', 'attestation', 'mention', 'prepare_par', 'signataire', 'fonction_signataire', 'libelle_numero_fiscal', 'libelle_securite_sociale', 'libelle_licence'] loop
      v_modele := v_modele || jsonb_build_object(cle, paie_texte(p -> 'modele', cle, case when cle in ('attestation', 'mention') then 600 else 120 end));
    end loop;
    v_modele := v_modele || jsonb_build_object(
      'signature_salarie', coalesce(p -> 'modele' -> 'signature_salarie', 'true'::jsonb) = 'true'::jsonb,
      'afficher_compte', coalesce(p -> 'modele' ->> 'afficher_compte', 'masque'));
    if v_modele ->> 'afficher_compte' not in ('masque', 'complet', 'non') then raise exception 'paie_refus:saisie' using errcode = '22023'; end if;
  end if;

  v_prefixe := coalesce(nullif(btrim(sa ->> 'prefixe'), ''), 'PAY');
  if v_prefixe !~ '^[A-Za-z0-9/-]{1,12}$' then raise exception 'paie_refus:prefixe' using errcode = '22023'; end if;
  v_annee := extract(year from v_date)::integer;
  insert into paie_compteurs (entite_id, annee, dernier) values (v_entite, v_annee, 1)
    on conflict (entite_id, annee) do update set dernier = paie_compteurs.dernier + 1 returning dernier into v_seq;
  v_numero := v_prefixe || '-' || v_annee || '-' || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0');

  insert into paie_fiches (id, entite_id, organisation_id, employe_id, numero, annee, seq, periode, date_paiement, net, devise, moyen, reference, frais, note,
    employeur, salarie, modele, mouvement_bancaire_id, emise_le, emise_par, remplace_id)
  values (v_id, v_entite, v_org, v_employe, v_numero, v_annee, v_seq, v_periode, v_date, v_net, v_devise, v_moyen, paie_texte(p, 'reference', 120), v_frais, paie_texte(p, 'note', 400),
    v_employeur,
    jsonb_build_object('nom', s.nom, 'adresse', s.adresse, 'numero_fiscal', s.numero_fiscal, 'numero_securite_sociale', s.numero_securite_sociale, 'matricule', s.matricule,
      'poste', s.poste, 'date_entree', s.date_entree, 'banque', s.banque, 'compte', s.compte, 'titulaire', s.titulaire),
    v_modele, v_mouvement, v_jour, auth.uid(), v_remplace);
  return v_id;
end
$$;

create or replace function paie_annuler(p_id uuid, p_motif text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f paie_fiches;
  m text := btrim(coalesce(p_motif, ''));
begin
  select * into f from paie_fiches where id = p_id for update;
  -- Fiche inconnue ou d'ailleurs : la même réponse qu'un droit manquant.
  if not found or auth.uid() is null or organisation_de(f.entite_id) is distinct from mon_organisation()
     or (a_permission(f.entite_id, 'salaires.voir') and a_permission(f.entite_id, 'salaires.gerer')) is not true then
    raise exception 'paie_refus:droit' using errcode = '42501';
  end if;
  if f.statut <> 'emise' then raise exception 'paie_refus:deja_annulee' using errcode = '22023'; end if;
  if length(m) < 3 or length(m) > 300 then raise exception 'paie_refus:motif' using errcode = '22023'; end if;
  update paie_fiches set statut = 'annulee', annulee_le = now(), annulee_jour = jour_organisation(f.organisation_id), annulee_par = auth.uid(), motif_annulation = m where id = p_id;
end
$$;

revoke all on function paie_emettre(jsonb), paie_annuler(uuid, text) from public, anon;
grant execute on function paie_emettre(jsonb), paie_annuler(uuid, text) to authenticated;

commit;
