-- Migration 174 (lot L13, 29.11.2026) : la base date dans le fuseau de l'organisation. Avant, les fonctions ci-dessous prenaient
-- current_date, le jour UTC du serveur : de minuit à 7 h à Bangkok, la base croyait être la veille (avoir daté de la veille, date de
-- réception ou d'envoi du jour refusée « dans le futur », analyses comptées au jour d'avant). Elles lisent désormais le jour local de
-- l'organisation de la ligne traitée (service, facture, entreprise), jamais celui de la personne connectée : elles tiennent aussi
-- appelées par la clé de service ou par une tâche planifiée.
-- Chaque fonction est redéfinie à l'identique (signature, volatilité, security definer, search_path ; create or replace garde le
-- propriétaire et les droits) sauf la source du jour. verif-jour-organisation.mjs compare pg_get_functiondef et proacl avant et après.
-- Aucune date déjà enregistrée n'est réécrite. Aucune tâche pg_cron ne lit le jour en SQL : rappels-auto et whatsapp-reprise appellent
-- des fonctions edge qui lisent déjà le fuseau de l'organisation (fn/rappels/calc.js) ; leur heure ne change pas.
-- Le jour vient de jour_organisation(organisation_de(entreprise)) : les deux sont exécutables par les connectés (migration 157 pour la
-- première), donc utilisables aussi par corriger_commission, qui tourne avec les droits de l'appelant. Depuis la migration 160, elles ne
-- répondent qu'à qui voit l'organisation (autrement : jour UTC, null) ; les sept fonctions ne travaillent que sur l'organisation de la
-- ligne, que l'appelant voit, ou en security definer, clé de service et pg_cron. Le fuseau est contrôlé par la 157.
-- Mise en ligne : 157, puis 160, puis 174.
-- Après la migration 157 corrigée : sinon la garde (section 0) arrête tout avant la première redéfinition. Rejouable sans effet. Retour : retour-174-jour-organisation.sql (à passer AVANT retour-160 et retour-157 ; retour-157 retire
-- jour_organisation ; la section 8 fait échouer retour-157 tant que retour-174 n'est pas passé). Contrôle : verif-jour-organisation.mjs (PGlite).
begin;

-- 0. Garde : la 174 suppose la 157 corrigée (jour_organisation ouverte aux connectés, fuseau contrôlé par organisations_fuseau_valide).
-- Sur l'ancienne 157, corriger_commission (droits de l'appelant) échouerait à l'appel dès qu'une correction solde la commission.
do $$
begin
  if to_regprocedure('public.jour_organisation(uuid)') is null then
    raise exception 'Migration 174 refusée : jour_organisation(uuid) est absente. Appliquer d''abord la migration 157 corrigée.';
  end if;
  if not has_function_privilege('authenticated', 'public.jour_organisation(uuid)', 'execute') then
    raise exception 'Migration 174 refusée : jour_organisation(uuid) n''est pas ouverte à authenticated (ancienne 157). Appliquer d''abord la migration 157 corrigée.';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'organisations_fuseau_valide' and tgrelid = 'public.organisations'::regclass) then
    raise exception 'Migration 174 refusée : le déclencheur organisations_fuseau_valide manque (ancienne 157). Appliquer d''abord la migration 157 corrigée.';
  end if;
end $$;

-- 1. Facture pour la fiduciaire : « date de réception dans le futur » et date de l'avoir par défaut, au jour de l'entreprise du service.
CREATE OR REPLACE FUNCTION public.emettre_facture_fiduciaire(p_res uuid, p_date date DEFAULT NULL::date, p_attendu text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r reservations;
  e entites;
  c record;
  g jsonb;
  emet jsonb;
  dest jsonb;
  adresse text;
  nom text;
  genre text;
  montant numeric;
  jour date;
  num record;
  precedente fiduciaire_factures;
  nouveau uuid;
begin
  -- Le service est verrouillé : deux clics en même temps ne font pas deux factures.
  perform pg_advisory_xact_lock(hashtextextended(p_res::text, 28));
  select * into r from reservations where id = p_res for update;
  if not found then raise exception 'Service introuvable : s''il est supprimé et déjà facturé, annulez la facture par un avoir'; end if;
  select * into e from entites where id = r.entite_id;
  if not fiduciaire_concernee(r.entite_id) then raise exception 'Les factures pour la fiduciaire ne concernent que les entreprises d''excursions'; end if;
  if not (a_permission(r.entite_id, 'fiduciaire.preparer') and fiduciaire_voit(r.entite_id, r.dossier_id)) then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
  g := fiduciaire_reglages(r.entite_id);

  select * into c from fiduciaire_cible(p_res);
  if not c.pret then raise exception 'Rien à facturer pour ce service : %', coalesce(nullif(array_to_string(c.manque, ', '), ''), 'à revoir'); end if;
  if c.deja = 0 and fiduciaire_depuis(r.entite_id) is not null and c.date_cible < fiduciaire_depuis(r.entite_id) then raise exception 'Ce service est antérieur à la date de départ des factures pour la fiduciaire (%)', fiduciaire_depuis(r.entite_id); end if;
  if c.cible - c.deja > 0 then genre := 'facture'; montant := round(c.cible - c.deja, 2);
  elsif c.cible - c.deja < 0 then genre := 'avoir'; montant := -round(c.deja - c.cible, 2);
  else raise exception 'Ce service est déjà facturé pour ce montant';
  end if;
  if p_attendu is not null and p_attendu <> genre then raise exception 'La situation de ce service a changé depuis l''affichage : rechargez l''écran'; end if;
  if genre = 'facture' and not (g->>'actif')::boolean then raise exception '% n''émet pas de factures pour la fiduciaire (réglage de l''écran Fiduciaire)', e.nom; end if;
  if genre = 'avoir' and not a_permission(r.entite_id, 'fiduciaire.gerer') then raise exception 'Seuls les responsables émettent un avoir' using errcode = '42501'; end if;

  -- Destinataire : le prestataire actuel, de la même entreprise que le service, nom et adresse tels qu'en base. Sans adresse, pas de facture.
  select p.nom, coalesce(trim(p.contact->>'adresse'), '') into nom, adresse from partenaires p where p.id = c.destinataire_id;
  if nom is null then raise exception 'Ce service n''a pas de prestataire : le destinataire de la facture manque'; end if;
  if adresse = '' then raise exception 'L''adresse de % manque dans sa fiche partenaire', nom; end if;
  dest := jsonb_build_object('nom', nom, 'adresse', adresse);
  emet := fiduciaire_emetteur(r.entite_id);

  if genre = 'facture' then
    -- Une facture prend la date de réception, jamais une date à venir (faute de frappe : le numéro porterait la mauvaise année).
    if c.date_cible > jour_organisation(organisation_de(r.entite_id)) then raise exception 'La date de réception (%) est dans le futur : corrigez-la avant de facturer', c.date_cible; end if;
    jour := c.date_cible;
  else
    jour := coalesce(p_date, jour_organisation(organisation_de(r.entite_id)));
    select * into precedente from fiduciaire_factures f where f.reservation_id = p_res and f.type = 'facture'
      and (f.destinataire_id = c.destinataire_id or (f.destinataire_id is null and f.destinataire->>'nom' = nom)) order by f.created_at desc limit 1;
    if jour > jour_organisation(organisation_de(r.entite_id)) or (precedente.id is not null and jour < precedente.date_facture) then raise exception 'La date de l''avoir doit se situer entre la date de la facture et aujourd''hui'; end if;
  end if;

  select * into num from fiduciaire_prochain_numero(genre, jour, case when genre = 'avoir' then g->>'prefixe_avoir' else g->>'prefixe_facture' end);
  insert into fiduciaire_factures (entite_id, entite_slug, reservation_id, type, annee, seq, numero, date_facture, montant, devise, libelle, cas, destinataire, destinataire_id, emetteur, avoir_de, avoir_de_numero)
  values (r.entite_id, e.slug, p_res, genre, num.o_annee, num.o_seq, num.o_numero, jour, montant, emet->>'devise', fiduciaire_libelle(p_res), c.cas, dest, c.destinataire_id,
          jsonb_build_object('entite_id', emet->'entite_id', 'emetteur', emet->'emetteur', 'paiement', emet->'paiement', 'titres', emet->'titres'), precedente.id, precedente.numero)
  returning id into nouveau;
  return nouveau;
end
$function$;

-- 2. Avoir d'annulation : date par défaut et borne « aujourd'hui » au jour de l'entreprise de la facture.
CREATE OR REPLACE FUNCTION public.annuler_facture_fiduciaire(p_res uuid, p_date date DEFAULT NULL::date, p_destinataire text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cle text;
  n integer;
  derniere fiduciaire_factures;
  total numeric;
  jour date;
  num record;
  nouveau uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_res::text, 28));
  cle := p_destinataire;
  if cle is null then
    select count(*), min(k) into n, cle from (
      select coalesce(f.destinataire_id::text, 'nom:' || coalesce(f.destinataire->>'nom', '')) as k from fiduciaire_factures f where f.reservation_id = p_res group by 1 having sum(f.montant) <> 0) x;
    if n > 1 then raise exception 'Ce service est facturé à plusieurs prestataires : choisissez celui dont la facture s''annule'; end if;
  end if;
  select * into derniere from fiduciaire_factures f where f.reservation_id = p_res and f.type = 'facture'
    and (cle is null or coalesce(f.destinataire_id::text, 'nom:' || coalesce(f.destinataire->>'nom', '')) = cle) order by f.created_at desc limit 1;
  if derniere.id is null then raise exception 'Aucune facture pour ce service'; end if;
  if not a_permission(derniere.entite_id, 'fiduciaire.gerer') then raise exception 'Seuls les responsables émettent un avoir' using errcode = '42501'; end if;
  cle := coalesce(derniere.destinataire_id::text, 'nom:' || coalesce(derniere.destinataire->>'nom', ''));
  select coalesce(sum(f.montant), 0) into total from fiduciaire_factures f where f.reservation_id = p_res and coalesce(f.destinataire_id::text, 'nom:' || coalesce(f.destinataire->>'nom', '')) = cle;
  if total <= 0 then raise exception 'Rien à annuler : le total facturé pour ce service est déjà à zéro'; end if;
  jour := coalesce(p_date, jour_organisation(organisation_de(derniere.entite_id)));
  if jour > jour_organisation(organisation_de(derniere.entite_id)) or jour < derniere.date_facture then raise exception 'La date de l''avoir doit se situer entre la date de la facture et aujourd''hui'; end if;
  select * into num from fiduciaire_prochain_numero('avoir', jour, fiduciaire_reglages(derniere.entite_id)->>'prefixe_avoir');
  insert into fiduciaire_factures (entite_id, entite_slug, reservation_id, type, annee, seq, numero, date_facture, montant, devise, libelle, cas, destinataire, destinataire_id, emetteur, avoir_de, avoir_de_numero)
  values (derniere.entite_id, derniere.entite_slug, p_res, 'avoir', num.o_annee, num.o_seq, num.o_numero, jour, -total, derniere.devise, derniere.libelle, derniere.cas, derniere.destinataire, derniere.destinataire_id, derniere.emetteur, derniere.id, derniere.numero)
  returning id into nouveau;
  return nouveau;
end
$function$;

-- 3. Mention d'envoi : « pas dans le futur » au jour de l'entreprise de chaque facture (plusieurs entreprises possibles dans un appel).
-- Sans facture à borner (liste vide ou id inconnu), une date future ne lève plus d'erreur : l'appel rend 0 et n'écrit rien.
CREATE OR REPLACE FUNCTION public.marquer_envoyee_fiduciaire(p_ids uuid[], p_date date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  f fiduciaire_factures;
  n integer := 0;
begin
  if p_date is not null and exists (select 1 from fiduciaire_factures x where x.id = any (p_ids) and p_date > jour_organisation(organisation_de(x.entite_id))) then raise exception 'La date d''envoi ne peut pas être dans le futur'; end if;
  for f in select * from fiduciaire_factures where id = any (p_ids) for update loop
    if not a_permission(f.entite_id, 'fiduciaire.preparer') then raise exception 'Droit insuffisant' using errcode = '42501'; end if;
    if (p_date is null or f.envoyee_le is not null) and not a_permission(f.entite_id, 'fiduciaire.gerer') then
      raise exception 'Seuls les responsables retirent ou corrigent la mention d''envoi' using errcode = '42501';
    end if;
    update fiduciaire_factures set envoyee_le = p_date, envoyee_par = case when p_date is null then null else auth.uid() end where id = f.id;
    n := n + 1;
  end loop;
  return n;
end
$function$;

-- 4. Faits des statistiques : sans jour donné, le jour de l'entreprise analysée. Un défaut de paramètre ne peut pas lire l'entreprise :
-- il passe à null et la fonction le remplit après le contrôle des droits. L'écran envoie toujours son jour : rien ne change pour lui.
CREATE OR REPLACE FUNCTION public.analyse_faits(e uuid, debut date, fin date, jour date DEFAULT NULL::date, parties text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dev text;
  nets boolean;
  res jsonb;
begin
  if not (a_permission(e, 'analytics.voir') and a_permission(e, 'finances.voir')) then
    raise exception 'Droit insuffisant pour voir les analyses' using errcode = '42501';
  end if;
  jour := coalesce(jour, jour_organisation(organisation_de(e)));
  nets := a_permission(e, 'partenaires.nets');
  select coalesce(valeur->>'devise', '') into dev from reglages where entite_id = e;
  dev := coalesce(dev, '');
  with dos as (
    select d.id, d.ref, d.client_id, d.pays, d.responsable_id, d.accepte_le, d.annule, d.date_depart, d.date_retour,
      f.contenu as fc, f.date_emission as f_date, v.contenu as dc, v.date_emission as v_date
    from dossiers d
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'facture' order by x.date_emission desc, x.created_at desc limit 1) f on true
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'devis' order by x.date_emission desc, x.created_at desc limit 1) v on true
    where d.entite_id = e and (voit_tout(e) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
  ), tot as (
    select dos.*,
      coalesce(nullif(coalesce(fc, dc)->>'devise', ''), dev) as devise,
      case when coalesce(fc, dc) is null then 0 else total_document(coalesce(fc, dc)) end as total,
      case when coalesce(fc, dc) is null then 0 else montant_sur_place(coalesce(fc, dc)) end as sur_place,
      coalesce((select sum(p.montant) from paiements p where p.dossier_id = dos.id), 0) as recu,
      trim(coalesce(c.prenom, '') || ' ' || coalesce(c.nom, '')) as client,
      coalesce(nullif(trim(coalesce(pr.nom, '')), ''), nullif(trim(coalesce(pr.email, '')), '')) as responsable
    from dos
    left join clients c on c.id = dos.client_id
    left join profils pr on pr.user_id = dos.responsable_id
  ), depuis as (
    select client_id, min(coalesce(f_date, accepte_le, v_date)) as premier
    from tot where (fc is not null or dc is not null) and not annule and (accepte_le is not null or fc is not null) group by client_id
  ), pertinents as (
    select t.*, d.premier from tot t left join depuis d on d.client_id = t.client_id
    where (fc is not null or dc is not null) and (
      coalesce(f_date, accepte_le, v_date) between debut and fin or v_date between debut and fin or accepte_le between debut and fin or f_date between debut and fin
      or (not annule and fc is not null and round(total - recu, 2) > 0)
      or (not annule and accepte_le is null and fc is null and dc is not null and v_date <= jour)
      or date_depart >= jour)
  )
  select jsonb_build_object(
    'nets', nets,
    'devise_defaut', dev,
    'dossiers', case when parties is null or 'dossiers' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'ref', coalesce(ref, ''), 'client_id', client_id, 'client', client, 'pays', nullif(pays, ''), 'responsable', responsable,
        'accepte_le', to_char(accepte_le, 'YYYY-MM-DD'), 'annule', annule, 'date_depart', to_char(date_depart, 'YYYY-MM-DD'), 'date_retour', to_char(date_retour, 'YYYY-MM-DD'),
        'f_date', to_char(f_date, 'YYYY-MM-DD'), 'v_date', to_char(v_date, 'YYYY-MM-DD'), 'devise', devise,
        'total', total, 'sur_place', sur_place, 'recu', recu, 'client_depuis', to_char(premier, 'YYYY-MM-DD')) order by id) from pertinents), '[]'::jsonb) else '[]'::jsonb end,
    'paiements', case when parties is null or 'paiements' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'dossier_id', p.dossier_id, 'ref', t.ref, 'client', t.client, 'date', to_char(p.date, 'YYYY-MM-DD'), 'montant', p.montant,
        'moyen', nullif(p.moyen, ''), 'type', nullif(p.type, ''), 'devise', t.devise) order by p.id)
        from paiements p join tot t on t.id = p.dossier_id where p.entite_id = e and p.date between debut and fin), '[]'::jsonb) else '[]'::jsonb end,
    'reservations', case when parties is null or 'reservations' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'dossier_id', x.dossier_id, 'ref', x.ref, 'client', x.client, 'devise', x.devise, 'dossier_annule', x.annule,
        'libelle', coalesce(x.libelle, ''), 'partenaire_id', x.partenaire_id, 'partenaire', x.partenaire, 'famille', x.famille,
        'date_service', to_char(x.date_service, 'YYYY-MM-DD'), 'date_fin', x.date_fin, 'statut', x.statut, 'montant_vente', x.montant_vente, 'paye_sur_place', x.paye_sur_place,
        'adultes', x.adultes, 'enfants', x.enfants, 'bebes', x.bebes,
        'net_prevu', x.net_prevu, 'net_paye', x.net_paye, 'paye_le', to_char(x.paye_le, 'YYYY-MM-DD'),
        'commission_prevue', x.commission_prevue, 'commission_recue', x.commission_recue, 'commission_recue_le', to_char(x.commission_recue_le, 'YYYY-MM-DD')) order by x.id)
      from (
        select r.id, r.dossier_id, t.ref, t.client, t.devise, t.annule, r.libelle, r.partenaire_id, pa.nom as partenaire,
          coalesce(pr.famille, case when r.trajet_id is not null then 'billet' else 'autre' end) as famille,
          r.date_service, r.statut, r.montant_vente, r.paye_sur_place,
          case when r.details->>'retour_date' ~ '^\d{4}-\d{2}-\d{2}$' and (r.details->>'retour_date') collate "C" > to_char(r.date_service, 'YYYY-MM-DD') collate "C"
            then r.details->>'retour_date' else to_char(r.date_service, 'YYYY-MM-DD') end as date_fin,
          case when r.personnes->>'adultes' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'adultes')::numeric else 0 end as adultes,
          case when r.personnes->>'enfants' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'enfants')::numeric else 0 end as enfants,
          case when r.personnes->>'bebes' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'bebes')::numeric else 0 end as bebes,
          case when nets then n.net_prevu end as net_prevu, case when nets then n.net_paye end as net_paye, case when nets then n.paye_le end as paye_le,
          case when nets then n.commission_prevue end as commission_prevue, case when nets then n.commission_recue end as commission_recue,
          case when nets then n.commission_recue_le end as commission_recue_le
        from reservations r
        join tot t on t.id = r.dossier_id
        left join reservations_nets n on n.reservation_id = r.id
        left join prestations pr on pr.id = r.prestation_id
        left join partenaires pa on pa.id = r.partenaire_id
        where r.entite_id = e
      ) x
      where x.date_service is null or x.date_service between debut and fin or x.date_service >= jour
        or (nets and (x.commission_recue_le between debut and fin or x.paye_le between debut and fin))
        or (nets and x.statut <> 'annule' and not x.annule and x.paye_sur_place and x.commission_recue_le is null and (x.commission_prevue is null or round(x.commission_prevue - coalesce(x.commission_recue, 0), 2) > 0))
        or (nets and x.statut <> 'annule' and not x.annule and not x.paye_sur_place and x.net_prevu is not null and round(x.net_prevu - coalesce(x.net_paye, 0), 2) > 0)
      ), '[]'::jsonb) else '[]'::jsonb end
  ) into res;
  return res;
end
$function$;

-- 5. Tableau analytique : même règle.
CREATE OR REPLACE FUNCTION public.tableau_analytique(e uuid, du date, au date, jour date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dev text;
  res jsonb;
begin
  if not (a_permission(e, 'analytics.voir') and a_permission(e, 'finances.voir')) then
    raise exception 'Droit insuffisant pour voir les analyses' using errcode = '42501';
  end if;
  jour := coalesce(jour, jour_organisation(organisation_de(e)));
  select coalesce(valeur->>'devise', '') into dev from reglages where entite_id = e;
  dev := coalesce(dev, '');
  with dos as (
    select d.id, d.client_id, d.pays, d.responsable_id, d.accepte_le, d.annule, d.created_at,
      f.contenu as fc, f.date_emission as f_date, v.contenu as dc, v.date_emission as v_date
    from dossiers d
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'facture' order by x.date_emission desc, x.created_at desc limit 1) f on true
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'devis' order by x.date_emission desc, x.created_at desc limit 1) v on true
    where d.entite_id = e and (voit_tout(e) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
  ), tot as (
    select dos.*, total_document(coalesce(fc, dc)) as total, coalesce(coalesce(fc, dc)->>'devise', dev) as devise,
      coalesce((select sum(p.montant) from paiements p where p.dossier_id = dos.id), 0) as recu,
      coalesce(f_date, accepte_le, v_date) as date_ref
    from dos where coalesce(fc, dc) is not null
  ), retenus as (
    select * from tot where not annule and (accepte_le is not null or fc is not null) and date_ref between du and au
  )
  select jsonb_build_object(
    -- Une facture par dossier (la dernière) et pas de dossier annulé : « Facturé » moins « Encaissé » retombe alors sur les impayés.
    'facture_par_mois', coalesce((select jsonb_agg(x order by x.mois, x.devise) from (
        select to_char(f_date, 'YYYY-MM') as mois, coalesce(fc->>'devise', dev) as devise, round(sum(total_document(fc)), 2) as montant, count(*)::int as nombre
        from dos where fc is not null and not annule and f_date between du and au group by 1, 2) x), '[]'::jsonb),
    'encaisse_par_mois', coalesce((select jsonb_agg(x order by x.mois, x.devise) from (
        select to_char(p.date, 'YYYY-MM') as mois, coalesce(t.devise, dev) as devise, round(sum(p.montant), 2) as montant, count(*)::int as nombre
        from paiements p left join tot t on t.id = p.dossier_id where p.entite_id = e and p.date between du and au and coalesce(p.type, '') <> 'ecart' group by 1, 2) x), '[]'::jsonb),
    -- Écarts soldés (frais Wise, change) : le dossier est soldé, l'argent n'est pas arrivé chez nous. À part, jamais dans l'encaissé.
    'ecart_par_mois', coalesce((select jsonb_agg(x order by x.mois, x.devise) from (
        select to_char(p.date, 'YYYY-MM') as mois, coalesce(t.devise, dev) as devise, round(sum(p.montant), 2) as montant, count(*)::int as nombre
        from paiements p left join tot t on t.id = p.dossier_id where p.entite_id = e and p.date between du and au and p.type = 'ecart' group by 1, 2) x), '[]'::jsonb),
    'devis', (select jsonb_build_object(
        'emis', count(*)::int,
        'acceptes', (count(*) filter (where accepte_le is not null))::int,
        'delai_moyen_jours', (select round(avg(accepte_le - v_date), 1) from dos where v_date between du and au and accepte_le is not null and accepte_le >= v_date))
        from dos where v_date between du and au),
    'impayes', coalesce((select jsonb_agg(jsonb_build_object('tranche', x.tranche, 'devise', x.devise, 'montant', x.montant, 'nombre', x.nombre) order by x.ordre, x.devise) from (
        select case when age <= 30 then 1 when age <= 60 then 2 when age <= 90 then 3 else 4 end as ordre,
               case when age <= 30 then '0-30' when age <= 60 then '31-60' when age <= 90 then '61-90' else '90+' end as tranche,
               devise, round(sum(reste), 2) as montant, count(*)::int as nombre
        from (select devise, total - recu as reste, jour - f_date as age from tot where not annule and fc is not null and total - recu > 0) q
        group by 1, 2, 3) x), '[]'::jsonb),
    'top_clients', coalesce((select jsonb_agg(x) from (
        select trim(coalesce(c.prenom, '') || ' ' || coalesce(c.nom, '')) as client, r.devise, round(sum(r.total), 2) as montant, count(*)::int as nombre
        from retenus r join clients c on c.id = r.client_id group by r.client_id, c.prenom, c.nom, r.devise order by sum(r.total) desc, 1 limit 10) x), '[]'::jsonb),
    'par_pays', coalesce((select jsonb_agg(x) from (
        select coalesce(nullif(pays, ''), 'Non renseigné') as pays, devise, round(sum(total), 2) as montant, count(*)::int as nombre
        from retenus group by 1, 2 order by sum(total) desc, 1) x), '[]'::jsonb),
    'par_responsable', coalesce((select jsonb_agg(x) from (
        select coalesce(nullif(trim(coalesce(p.nom, p.email, '')), ''), 'Sans responsable') as responsable, r.devise, round(sum(r.total), 2) as montant, count(*)::int as nombre
        from retenus r left join profils p on p.user_id = r.responsable_id group by 1, 2 order by sum(r.total) desc, 1) x), '[]'::jsonb),
    -- Devis en attente au jour donné : émis, ni acceptés, ni annulés, ni facturés. C'est le chiffre d'affaires possible.
    'pipeline', coalesce((select jsonb_agg(x order by x.devise) from (
        select devise, round(sum(total), 2) as montant, count(*)::int as nombre
        from tot where not annule and accepte_le is null and fc is null and dc is not null and v_date <= jour group by 1) x), '[]'::jsonb),
    'activite', jsonb_build_object('dossiers', (select count(*)::int from retenus), 'clients', (select count(distinct client_id)::int from retenus))
  ) into res;
  return res;
end
$function$;

-- 6. Correction de commission soldée : date de réception au jour de l'entreprise ('Asia/Bangkok' écrit en dur avant).
CREATE OR REPLACE FUNCTION public.corriger_commission(p_reservation uuid, p_entite uuid, p_commission numeric, p_prix numeric, p_motif text, p_note text, p_lu jsonb, p_documents jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  r reservations%rowtype;
  n reservations_nets%rowtype;
  d jsonb;
  doc documents%rowtype;
  recu numeric;
  prix_final numeric;
  prix_change boolean;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  solde boolean;
  docs_ecrits jsonb := '[]'::jsonb;
begin
  select * into r from reservations where id = p_reservation for update;
  if r.id is null then raise exception 'corriger_commission:introuvable'; end if;
  if p_entite is null or r.entite_id <> p_entite then raise exception 'corriger_commission:entite' using errcode = '42501'; end if;
  if not (a_permission(r.entite_id, 'partenaires.nets') and a_permission(r.entite_id, 'dossiers.ecrire')) then
    raise exception 'corriger_commission:droits' using errcode = '42501';
  end if;
  select * into n from reservations_nets where reservation_id = r.id for update;
  -- Sans la lecture de la feuille (objet avec les trois montants, même vides), rien ne prouve qu'on corrige la ligne vue : refus.
  if p_lu is null or jsonb_typeof(p_lu) <> 'object' or not (p_lu ? 'commission_prevue' and p_lu ? 'commission_recue' and p_lu ? 'montant_vente') then
    raise exception 'corriger_commission:lecture_manquante';
  end if;
  -- Ce que la feuille a lu doit être encore vrai : sinon un encaissement, une saisie ou un prix changé entre-temps serait écrasé.
  if (n.commission_prevue is distinct from (p_lu->>'commission_prevue')::numeric)
     or (n.commission_recue is distinct from (p_lu->>'commission_recue')::numeric)
     or (r.montant_vente is distinct from (p_lu->>'montant_vente')::numeric) then
    raise exception 'corriger_commission:change';
  end if;
  if n.commission_recue_le is not null then raise exception 'corriger_commission:reglee'; end if;
  if p_commission is null or p_commission < 0 or p_commission <> round(p_commission, 2) then raise exception 'corriger_commission:commission'; end if;
  if p_prix is not null and (p_prix <= 0 or p_prix <> round(p_prix, 2)) then raise exception 'corriger_commission:prix'; end if;
  recu := coalesce(n.commission_recue, 0);
  if p_commission < recu then raise exception 'corriger_commission:sous_recu'; end if;
  prix_final := coalesce(p_prix, r.montant_vente);
  if prix_final is not null and p_commission > prix_final then raise exception 'corriger_commission:au_dessus_prix'; end if;
  prix_change := p_prix is not null and p_prix is distinct from r.montant_vente;
  if n.commission_prevue is not distinct from p_commission and not prix_change then raise exception 'corriger_commission:inchange'; end if;
  if p_motif is null or p_motif not in ('remboursement_partiel', 'geste_commercial', 'erreur_saisie', 'autre') then raise exception 'corriger_commission:motif'; end if;
  if p_motif = 'autre' and note is null then raise exception 'corriger_commission:note'; end if;
  if length(coalesce(note, '')) > 200 then raise exception 'corriger_commission:note'; end if;
  if jsonb_typeof(coalesce(p_documents, '[]'::jsonb)) <> 'array' then raise exception 'corriger_commission:documents'; end if;
  if jsonb_array_length(coalesce(p_documents, '[]'::jsonb)) > 0 and (not prix_change or not a_permission(r.entite_id, 'documents.ecrire')) then
    raise exception 'corriger_commission:documents' using errcode = '42501';
  end if;
  solde := p_commission = recu;

  -- 1. Les nets d'abord : commission_prevue_auto vidée, le déclencheur de la migration 32 ne touchera plus cette commission.
  if n.id is null then
    insert into reservations_nets (entite_id, reservation_id) values (r.entite_id, r.id) returning * into n;
  end if;
  update reservations_nets set
    commission_prevue = p_commission,
    commission_prevue_auto = null,
    commission_avant_correction = n.commission_prevue,
    prix_avant_correction = case when prix_change then r.montant_vente end,
    commission_apres_correction = p_commission,
    commission_corrigee_le = now(),
    commission_corrigee_motif = p_motif,
    commission_corrigee_note = note,
    commission_partenaire = null,
    commission_partenaire_le = null,
    commission_recue_le = case when solde then coalesce(n.commission_partielle_le, jour_organisation(organisation_de(r.entite_id))) end,
    commission_soldee_par_correction = solde
  where id = n.id
  returning * into n;

  -- 2. Le prix de la réservation, puis les documents qui le suivent : tout ou rien.
  if prix_change then
    update reservations set montant_vente = p_prix where id = r.id returning * into r;
  end if;
  for d in select * from jsonb_array_elements(coalesce(p_documents, '[]'::jsonb)) loop
    select * into doc from documents where id = (d->>'id')::uuid for update;
    if doc.id is null or doc.dossier_id <> r.dossier_id or doc.entite_id <> r.entite_id or doc.type not in ('facture', 'facture_locale', 'devis') then
      raise exception 'corriger_commission:documents' using errcode = '42501';
    end if;
    if doc.updated_at is distinct from (d->>'updated_at')::timestamptz then raise exception 'corriger_commission:change'; end if;
    if jsonb_typeof(d->'contenu') <> 'object' then raise exception 'corriger_commission:documents'; end if;
    update documents set contenu = d->'contenu', updated_at = now() where id = doc.id returning * into doc;
    docs_ecrits := docs_ecrits || jsonb_build_object('id', doc.id, 'updated_at', doc.updated_at);
  end loop;

  return jsonb_build_object('nets', to_jsonb(n), 'reservation', jsonb_build_object('id', r.id, 'montant_vente', r.montant_vente, 'updated_at', to_jsonb(r)->'updated_at'), 'documents', docs_ecrits, 'solde', solde);
end
$function$;

-- 7. Accès partenaire : même jour qu'avant (fuseau de l'organisation), lu par jour_organisation au lieu d'un repli Bangkok écrit en dur.
-- Le repli ne servait jamais : sans organisation, la condition sur pr.organisation_id ne rend aucune ligne.
CREATE OR REPLACE FUNCTION public.partenaire_acces_de(p_user uuid)
 RETURNS TABLE(partenaire_id uuid, entite_id uuid, jour date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select a.partenaire_id, pa.entite_id, jour_organisation(e.organisation_id)
  from partenaires_acces a
  join profils pr on pr.user_id = a.user_id
  join partenaires pa on pa.id = a.partenaire_id
  join entites e on e.id = pa.entite_id
  join reglages g on g.entite_id = e.id
  where p_user is not null and a.user_id = p_user
    and pr.actif and not pr.super_admin and not coalesce((to_jsonb(pr)->>'plateforme')::boolean, false)
    and pr.organisation_id = e.organisation_id
    and e.actif and coalesce(pa.actif, true)
    and g.valeur->>'fonctionnement' = 'taxi'
    and not exists (select 1 from membres m where m.user_id = a.user_id)
  limit 1
$function$;

-- 8. Garde de l'ordre des retours. Postgres ne suit pas les appels faits dans un corps plpgsql ou sql entre $$ : retour-157 passé avant
-- retour-174 réussirait, puis les sept fonctions ci-dessus échoueraient à chaque appel. Cette fonction en begin atomic dépend de
-- jour_organisation, dépendance que Postgres suit : le drop function de retour-157 est alors refusé et rien ne change. Elle n'est
-- appelée par personne et fermée à tous les rôles de l'API. retour-174 la retire en premier.
create or replace function public.retour_174_avant_retour_157() returns date
 language sql stable
begin atomic
  select jour_organisation(null::uuid);
end;
revoke all on function public.retour_174_avant_retour_157() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on function public.retour_174_avant_retour_157() from service_role;
  end if;
end $$;
comment on function public.retour_174_avant_retour_157() is 'Garde de la migration 174 : passer retour-174 avant retour-157.';

commit;
