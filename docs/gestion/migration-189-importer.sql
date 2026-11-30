-- Gestion : migration 189 (29.11.2026), écriture des imports de clients, de partenaires et de tarifs par la base (constat AU-02).
-- À exécuter une seule fois, après les migrations 187 et 188, avant l'outil du même commit. Idempotente. Ne modifie aucune donnée existante.
-- Retour en arrière : retour-189-importer.sql.
--
-- Une fonction par objet : importer_clients, importer_partenaires, importer_tarifs (p_entite, p_import, p_lignes).
--   * p_import nul : essai. Rien n'est écrit, chaque ligne revient classée « nouvelle », « doublon » ou « erreur » avec sa raison (l'aperçu).
--   * p_import donné (commencer_import, migration 188) : les lignes nouvelles sont créées, dans la transaction de l'appel ; chaque ligne reçue
--     est notée dans imports_lignes avec sa clé. Un lot renvoyé après une coupure rend le même résultat sans rien recréer.
-- Chaque fonction vérifie, sur l'identité de la personne connectée : l'entreprise est de son organisation, son rôle permet d'écrire
-- l'objet dans cette entreprise ; et pour un tarif, le prix de vente (partenaires.prix) et les prix nets (partenaires.nets).
-- Chaque ligne est relue par la base : rien de ce que le navigateur a contrôlé n'est cru. Seul un refus du navigateur (`refus` : une cellule
-- qu'il n'a pas su lire, un montant « abc ») est noté tel quel en erreur, pour que les décomptes de l'import couvrent tout le fichier. Longueurs, téléphone au format international,
-- e-mail, nombres, unité, famille, champs propres contre leurs définitions (migration 187), champs obligatoires.
-- Clé d'import : md5 de l'objet et de la ligne normalisée. Une ligne déjà créée par un import non annulé revient en doublon.
-- Plafond : 500 lignes par appel ; 10 000 par import (migration 188).
begin;

-- Texte d'une cellule : sans caractère de contrôle ; sur une ligne sauf `p_lignes`.
create or replace function texte_import(p jsonb, p_lignes boolean default false) returns text language sql immutable as $$
  select btrim(case when p_lignes then regexp_replace(regexp_replace(coalesce(p #>> '{}', ''), '\r\n?', E'\n', 'g'), '[\x01-\x09\x0b-\x1f\x7f]', '', 'g')
                    else regexp_replace(coalesce(p #>> '{}', ''), '[\x01-\x1f\x7f]+', ' ', 'g') end)
$$;

-- Clé de comparaison d'un nom : minuscules, sans accents ni ponctuation (comme doublons_clients_partages).
create or replace function cle_nom_import(t text) returns text language sql immutable as $$
  select lower(regexp_replace(translate(coalesce(t, ''), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ', 'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY'), '[^a-zA-Z0-9]', '', 'g'))
$$;

-- Téléphone importé : vide, ou « + » puis 8 à 15 chiffres (règles de longueur de la migration 129 : +1, +33, +41). Rend l'erreur ou null.
create or replace function erreur_telephone_import(t text) returns text language sql immutable as $$
  select case
    when coalesce(t, '') = '' then null
    when t !~ '^\+[1-9][0-9]{7,14}$' then 'téléphone sans indicatif international (+…)'
    when (t ~ '^\+1' or t ~ '^\+33' or t ~ '^\+41') and length(t) <> 12 then 'téléphone au mauvais nombre de chiffres pour son pays'
    else null end
$$;
create or replace function erreur_email_import(t text) returns text language sql immutable as $$
  select case when coalesce(t, '') = '' then null when length(t) > 254 or t !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]{2,}$' then 'e-mail illisible' else null end
$$;
-- Montant importé : nombre de 0 à 999 999 999, deux décimales au plus. Rend l'erreur ou null.
create or replace function erreur_montant_import(p jsonb) returns text language sql immutable as $$
  select case when p is null or jsonb_typeof(p) = 'null' then null
    when jsonb_typeof(p) <> 'number' then 'montant illisible'
    when (p #>> '{}')::numeric < 0 or (p #>> '{}')::numeric >= 1e9 then 'montant hors limites'
    when (p #>> '{}')::numeric <> round((p #>> '{}')::numeric, 2) then 'montant à plus de deux décimales'
    else null end
$$;
create or replace function montant_import(p jsonb) returns numeric language sql immutable as $$
  select case when p is null or jsonb_typeof(p) <> 'number' then null else (p #>> '{}')::numeric end
$$;

-- Une cellule de texte qui n'est ni une chaîne ni vide (objet, tableau, nombre, booléen) : la ligne est refusée au lieu de créer une fiche au
-- nom « {"objet": 1} » (relecture R388-11). `p_listes` : des tableaux de chaînes (téléphones, e-mails d'un partenaire).
create or replace function cellules_non_texte(x jsonb, p_textes text[], p_listes text[] default '{}') returns boolean language sql immutable as $$
  select exists (select 1 from unnest(p_textes) k where x ? k and jsonb_typeof(x -> k) not in ('string', 'null'))
      or exists (select 1 from unnest(p_listes) k where x ? k and jsonb_typeof(x -> k) <> 'null'
                 and (jsonb_typeof(x -> k) <> 'array' or exists (select 1 from jsonb_array_elements(x -> k) e where jsonb_typeof(e) <> 'string')))
$$;
revoke all on function cellules_non_texte(jsonb, text[], text[]) from public, anon, authenticated;

-- Contrôle d'un lot : droit d'écrire l'objet, lot de 1 à 500 lignes, import en cours lancé par la même personne dans la même entreprise.
create or replace function ouvrir_lot_import(p_entite uuid, p_objet text, p_import uuid, p_lignes jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  imp imports;
begin
  perform exiger_droit_import(p_entite, p_objet, 'ecrire');
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) not between 1 and 500 then
    raise exception 'Un envoi compte de 1 à 500 lignes.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lignes) x where jsonb_typeof(x) <> 'object' or coalesce(x ->> 'n', '') !~ '^[0-9]{1,5}$' or (x ->> 'n')::int not between 1 and 10000) then
    raise exception 'Numéro de ligne illisible.' using errcode = '22023';
  end if;
  -- Deux lignes au même numéro : la seconde prendrait le résultat de la première sans être créée ni signalée (relecture R388-16).
  if (select count(distinct (x ->> 'n')::int) from jsonb_array_elements(p_lignes) x) <> jsonb_array_length(p_lignes) then
    raise exception 'Deux lignes portent le même numéro dans cet envoi.' using errcode = '22023';
  end if;
  if p_import is not null then
    select * into imp from imports where id = p_import for update;
    if not found or imp.entite_id <> p_entite or imp.objet <> p_objet or imp.cree_par <> auth.uid() then
      raise exception 'Import refusé : il appartient à une autre personne ou à une autre entreprise.' using errcode = '42501';
    end if;
    if imp.statut <> 'en_cours' then raise exception 'Cet import est terminé.' using errcode = '22023'; end if;
    -- Un seul lot à la fois par entreprise et par objet, jusqu'à la fin de la transaction : deux personnes qui importent le même fichier
    -- en même temps ne voient pas toutes les deux « aucune ligne déjà importée » (relecture R388-05). Et si la clé d'import d'une ligne
    -- est déjà prise, l'erreur de l'index unique annule le lot au lieu d'être avalée.
    perform pg_advisory_xact_lock(hashtext('import:' || p_entite::text || ':' || p_objet));
    if exists (select 1 from jsonb_array_elements(p_lignes) x where (x ->> 'n')::int > imp.lignes) then raise exception 'Ligne hors du fichier annoncé.' using errcode = '22023'; end if;
  end if;
end
$$;

-- Champs propres d'une ligne contre les définitions actives de l'organisation. Rend { champs, erreur }.
create or replace function champs_import(p_org uuid, p_objet text, p jsonb) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  k text;
  v jsonb;
  d record;
  e text;
  sortie jsonb := '{}';
begin
  if p is null or jsonb_typeof(p) = 'null' then p := '{}'; end if;
  if jsonb_typeof(p) <> 'object' then return jsonb_build_object('erreur', 'champs propres illisibles'); end if;
  for k, v in select * from jsonb_each(p) loop
    select * into d from champs_definitions where organisation_id = p_org and objet = p_objet and cle = k and masque_le is null;
    if not found then return jsonb_build_object('erreur', format('champ propre inconnu « %s »', left(k, 40))); end if;
    if jsonb_typeof(v) = 'string' then v := to_jsonb(texte_import(v)); if v #>> '{}' = '' then continue; end if; end if;
    e := erreur_champ(d.type, d.choix, v);
    if e is not null then return jsonb_build_object('erreur', format('%s : %s', d.libelle, e)); end if;
    if jsonb_typeof(v) <> 'null' then sortie := sortie || jsonb_build_object(k, v); end if;
  end loop;
  for d in select * from champs_definitions where organisation_id = p_org and objet = p_objet and obligatoire and masque_le is null order by ordre loop
    if not champ_rempli(sortie -> d.cle) then return jsonb_build_object('erreur', format('champ obligatoire vide : %s', d.libelle)); end if;
  end loop;
  return jsonb_build_object('champs', sortie);
end
$$;

-- Ligne déjà traitée par cet import (lot renvoyé après une coupure) : son résultat enregistré.
create or replace function ligne_deja_recue(p_import uuid, p_n integer) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('n', numero, 'statut', statut, 'raison', raison, 'id', cible_id) from imports_lignes where import_id = p_import and numero = p_n
$$;
-- Ligne déjà créée par un import non annulé de cette entreprise : plus haut dans ce même fichier, ou par un import précédent (sa date).
create or replace function ligne_deja_importee(p_entite uuid, p_objet text, p_cle text, p_import uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when l.import_id = p_import then 'même ligne que la ligne ' || l.numero else 'ligne déjà importée le ' || to_char(i.created_at, 'DD.MM.YYYY') end
  from imports_lignes l join imports i on i.id = l.import_id
  where l.entite_id = p_entite and l.objet = p_objet and l.cle = p_cle and l.statut = 'cree' limit 1
$$;

-- ---- Clients -------------------------------------------------------------------------------------------------------------------
create or replace function importer_clients(p_entite uuid, p_import uuid, p_lignes jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  essai boolean := p_import is null;
  org uuid := organisation_de(p_entite);
  -- Le nom d'une fiche existante n'apparaît dans la raison d'un doublon que pour qui voit toutes les fiches de l'entreprise.
  voit boolean := voit_tout(p_entite);
  tels jsonb;
  mails jsonb;
  noms jsonb;
  lot jsonb := '{}';
  x jsonb;
  n integer;
  r jsonb;
  res jsonb := '[]';
  civ text; pre text; nm text; tel text; mel text; adr text; nts text;
  ch jsonb;
  ligne jsonb;
  cle text;
  statut text;
  motif text;
  cid uuid;
  cmaj timestamptz;
  cn text;
begin
  perform ouvrir_lot_import(p_entite, 'clients', p_import, p_lignes);
  select coalesce(jsonb_object_agg(regexp_replace(telephone, '\D', '', 'g'), nv) filter (where length(regexp_replace(coalesce(telephone, ''), '\D', '', 'g')) >= 8), '{}'),
         coalesce(jsonb_object_agg(lower(btrim(email)), nv) filter (where coalesce(btrim(email), '') <> ''), '{}'),
         coalesce(jsonb_object_agg(cle_nom_import(coalesce(prenom, '') || nom), nv) filter (where length(cle_nom_import(coalesce(prenom, '') || nom)) >= 3), '{}')
    into tels, mails, noms
    from (select c.*, case when voit then btrim(coalesce(c.prenom, '') || ' ' || c.nom) else 'fiche existante' end nv from clients c where c.entite_id = p_entite) x;
  for x in select * from jsonb_array_elements(p_lignes) loop
    n := (x ->> 'n')::int;
    if not essai then
      r := ligne_deja_recue(p_import, n);
      if r is not null then res := res || jsonb_build_array(r); continue; end if;
    end if;
    motif := null; cid := null; cmaj := null;
    civ := texte_import(x -> 'civilite'); pre := texte_import(x -> 'prenom'); nm := texte_import(x -> 'nom');
    tel := regexp_replace(texte_import(x -> 'telephone'), '[\s.()-]', '', 'g'); mel := lower(texte_import(x -> 'email'));
    adr := texte_import(x -> 'adresse', true); nts := texte_import(x -> 'notes', true);
    ch := champs_import(org, 'client', x -> 'champs');
    if x ? 'refus' then motif := 'illisible dans le fichier : ' || left(texte_import(x -> 'refus'), 200);
    elsif cellules_non_texte(x, array['civilite', 'prenom', 'nom', 'telephone', 'email', 'adresse', 'notes']) then motif := 'cellule illisible (texte attendu)';
    elsif nm = '' then motif := 'nom manquant';
    elsif length(nm) > 150 or length(pre) > 100 or length(civ) > 30 then motif := 'nom ou prénom trop long';
    elsif length(adr) > 500 or length(nts) > 5000 then motif := 'adresse ou notes trop longues';
    else motif := coalesce(erreur_telephone_import(tel), erreur_email_import(mel), ch ->> 'erreur');
    end if;
    ligne := jsonb_build_object('civilite', civ, 'prenom', pre, 'nom', nm, 'telephone', tel, 'email', mel, 'adresse', adr, 'notes', nts, 'champs', coalesce(ch -> 'champs', '{}'));
    cle := md5('clients|' || ligne::text);
    if motif is not null then statut := 'erreur';
    else
      statut := 'doublon';
      motif := ligne_deja_importee(p_entite, 'clients', cle, p_import);
      cn := cle_nom_import(pre || nm);
      if motif is null and tel <> '' then motif := 'même téléphone que « ' || coalesce(tels ->> regexp_replace(tel, '\D', '', 'g'), lot ->> ('t' || regexp_replace(tel, '\D', '', 'g'))) || ' »'; end if;
      if motif is null and mel <> '' then motif := 'même e-mail que « ' || coalesce(mails ->> mel, lot ->> ('m' || mel)) || ' »'; end if;
      if motif is null and tel = '' and mel = '' then motif := 'même nom que « ' || coalesce(noms ->> cn, lot ->> ('n' || cn)) || ' », sans téléphone ni e-mail pour les distinguer'; end if;
      if motif is null then
        statut := case when essai then 'nouvelle' else 'cree' end;
        if not essai then
          begin
            insert into clients (entite_id, civilite, prenom, nom, telephone, email, adresse, notes, champs, cree_par)
            values (p_entite, nullif(civ, ''), pre, nm, tel, mel, adr, nts, ligne -> 'champs', auth.uid()) returning id, updated_at into cid, cmaj;
          exception when others then
            statut := 'erreur'; motif := 'refusée par la base : ' || left(sqlerrm, 200);
          end;
        end if;
        if statut <> 'erreur' then
          -- Index des lignes de ce lot, à part : recopier l'index des fiches existantes à chaque ligne coûtait 3 s par lot de 500.
          if tel <> '' then lot := lot || jsonb_build_object('t' || regexp_replace(tel, '\D', '', 'g'), btrim(pre || ' ' || nm) || format(' (ligne %s)', n)); end if;
          if mel <> '' then lot := lot || jsonb_build_object('m' || mel, btrim(pre || ' ' || nm) || format(' (ligne %s)', n)); end if;
          if length(cn) >= 3 then lot := lot || jsonb_build_object('n' || cn, btrim(pre || ' ' || nm) || format(' (ligne %s)', n)); end if;
        end if;
      end if;
    end if;
    if not essai then
      insert into imports_lignes (import_id, numero, entite_id, objet, statut, raison, cle, cible_id, cible_maj)
      -- La raison gardée en base ne nomme jamais une fiche : la ligne se relit par tout rôle « clients.lire », même limité à ses dossiers
      -- (relecture R388-04). Le nom ne part que dans la réponse à la personne qui importe, si elle voit toute l'entreprise.
      values (p_import, n, p_entite, 'clients', statut, left(regexp_replace(coalesce(motif, ''), '« [^»]* »', '« fiche existante »', 'g'), 300), cle, cid, cmaj) on conflict (import_id, numero) do nothing;
    end if;
    res := res || jsonb_build_array(jsonb_build_object('n', n, 'statut', statut, 'raison', coalesce(motif, ''), 'id', cid));
  end loop;
  return res;
end
$$;

-- ---- Partenaires ---------------------------------------------------------------------------------------------------------------
create or replace function importer_partenaires(p_entite uuid, p_import uuid, p_lignes jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  essai boolean := p_import is null;
  noms jsonb;
  lot jsonb := '{}';
  x jsonb;
  n integer;
  r jsonb;
  res jsonb := '[]';
  nm text; cat text; rol text; pers text; ligne_id text; web text; adr text; nts text;
  tels jsonb; mels jsonb; t jsonb;
  ligne jsonb;
  cle text;
  statut text;
  motif text;
  cid uuid;
  cmaj timestamptz;
  ordre_max integer;
begin
  perform ouvrir_lot_import(p_entite, 'partenaires', p_import, p_lignes);
  select coalesce(jsonb_object_agg(cle_nom_import(nom), case when a_permission(p_entite, 'partenaires.lire') then nom else 'fiche existante' end), '{}'), coalesce(max(ordre), 0) into noms, ordre_max from partenaires where entite_id = p_entite;
  for x in select * from jsonb_array_elements(p_lignes) loop
    n := (x ->> 'n')::int;
    if not essai then
      r := ligne_deja_recue(p_import, n);
      if r is not null then res := res || jsonb_build_array(r); continue; end if;
    end if;
    motif := null; cid := null; cmaj := null;
    nm := texte_import(x -> 'nom'); cat := texte_import(x -> 'categorie'); rol := texte_import(x -> 'role'); pers := texte_import(x -> 'personne');
    ligne_id := texte_import(x -> 'line'); web := texte_import(x -> 'web'); adr := texte_import(x -> 'adresse', true); nts := texte_import(x -> 'notes', true);
    tels := '[]'; mels := '[]';
    if jsonb_typeof(x -> 'telephones') = 'array' then
      for t in select * from jsonb_array_elements(x -> 'telephones') loop
        if texte_import(t) <> '' then tels := tels || jsonb_build_array(regexp_replace(texte_import(t), '[\s.()-]', '', 'g')); end if;
      end loop;
    end if;
    if jsonb_typeof(x -> 'emails') = 'array' then
      for t in select * from jsonb_array_elements(x -> 'emails') loop
        if texte_import(t) <> '' then mels := mels || jsonb_build_array(lower(texte_import(t))); end if;
      end loop;
    end if;
    if x ? 'refus' then motif := 'illisible dans le fichier : ' || left(texte_import(x -> 'refus'), 200);
    elsif cellules_non_texte(x, array['nom', 'categorie', 'role', 'personne', 'line', 'web', 'adresse', 'notes'], array['telephones', 'emails']) then motif := 'cellule illisible (texte attendu)';
    elsif nm = '' then motif := 'nom manquant';
    elsif length(nm) > 120 or length(cat) > 60 or length(rol) > 120 or length(pers) > 120 or length(ligne_id) > 80 or length(web) > 300 then motif := 'une cellule est trop longue';
    elsif length(adr) > 500 or length(nts) > 5000 then motif := 'adresse ou notes trop longues';
    elsif jsonb_array_length(tels) > 5 or jsonb_array_length(mels) > 5 then motif := 'cinq téléphones et cinq e-mails au plus';
    else
      select coalesce(min(erreur_telephone_import(v #>> '{}')), null) into motif from jsonb_array_elements(tels) v;
      if motif is null then select min(erreur_email_import(v #>> '{}')) into motif from jsonb_array_elements(mels) v; end if;
    end if;
    ligne := jsonb_build_object('nom', nm, 'categorie', cat, 'role', rol, 'personne', pers, 'telephones', tels, 'emails', mels, 'line', ligne_id, 'web', web, 'adresse', adr, 'notes', nts);
    cle := md5('partenaires|' || ligne::text);
    if motif is not null then statut := 'erreur';
    else
      statut := 'doublon';
      motif := ligne_deja_importee(p_entite, 'partenaires', cle, p_import);
      if motif is null then motif := 'partenaire déjà présent : « ' || coalesce(noms ->> cle_nom_import(nm), lot ->> cle_nom_import(nm)) || ' »'; end if;
      if motif is null then
        statut := case when essai then 'nouvelle' else 'cree' end;
        if not essai then
          begin
            ordre_max := ordre_max + 1;
            insert into partenaires (entite_id, nom, categorie, role, contact, notes, ordre, cree_par)
            values (p_entite, nm, cat, rol,
              jsonb_build_object('personne', pers, 'telephones', (select coalesce(jsonb_agg(jsonb_build_object('numero', v #>> '{}', 'libelle', '')), '[]') from jsonb_array_elements(tels) v),
                'emails', mels, 'line', ligne_id, 'web', web, 'adresse', adr),
              nts, ordre_max, auth.uid()) returning id, updated_at into cid, cmaj;
          exception when others then
            statut := 'erreur'; motif := 'refusée par la base : ' || left(sqlerrm, 200);
          end;
        end if;
        if statut <> 'erreur' then lot := lot || jsonb_build_object(cle_nom_import(nm), nm || format(' (ligne %s)', n)); end if;
      end if;
    end if;
    if not essai then
      insert into imports_lignes (import_id, numero, entite_id, objet, statut, raison, cle, cible_id, cible_maj)
      values (p_import, n, p_entite, 'partenaires', statut, left(coalesce(motif, ''), 300), cle, cid, cmaj) on conflict (import_id, numero) do nothing;
    end if;
    res := res || jsonb_build_array(jsonb_build_object('n', n, 'statut', statut, 'raison', coalesce(motif, ''), 'id', cid));
  end loop;
  return res;
end
$$;

-- ---- Tarifs (prestations d'un partenaire) -------------------------------------------------------------------------------------
create or replace function importer_tarifs(p_entite uuid, p_import uuid, p_lignes jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  essai boolean := p_import is null;
  peut_prix boolean := a_permission(p_entite, 'partenaires.prix');
  peut_nets boolean := a_permission(p_entite, 'partenaires.nets');
  parts jsonb;
  existants jsonb;
  lot jsonb := '{}';
  x jsonb;
  n integer;
  r jsonb;
  res jsonb := '[]';
  part text; fam text; lib text; lib_en text; grp text; uni text;
  pv jsonb; pe jsonb; nt jsonb; ne jsonb;
  pid uuid;
  ligne jsonb;
  cle text;
  cle_tarif text;
  statut text;
  motif text;
  cid uuid;
  cmaj timestamptz;
  ordre_max integer;
  vals jsonb;
begin
  perform ouvrir_lot_import(p_entite, 'tarifs', p_import, p_lignes);
  -- Un nom porté par deux partenaires de l'entreprise : « ? », la ligne est refusée plutôt que rattachée au hasard.
  select coalesce(jsonb_object_agg(k, case when c > 1 then '?' else i end), '{}') into parts
    from (select cle_nom_import(nom) k, count(*) c, min(id::text) i from partenaires where entite_id = p_entite group by 1) s;
  select coalesce(jsonb_object_agg(coalesce(partenaire_id::text, '') || '|' || cle_nom_import(libelle), case when a_permission(p_entite, 'partenaires.lire') then libelle else 'fiche existante' end), '{}'), coalesce(max(ordre), 0) into existants, ordre_max from prestations where entite_id = p_entite;
  for x in select * from jsonb_array_elements(p_lignes) loop
    n := (x ->> 'n')::int;
    if not essai then
      r := ligne_deja_recue(p_import, n);
      if r is not null then res := res || jsonb_build_array(r); continue; end if;
    end if;
    motif := null; cid := null; cmaj := null; pid := null; vals := '{}';
    part := texte_import(x -> 'partenaire'); fam := coalesce(nullif(texte_import(x -> 'famille'), ''), 'autre'); lib := texte_import(x -> 'libelle');
    lib_en := texte_import(x -> 'libelle_en'); grp := texte_import(x -> 'groupe'); uni := texte_import(x -> 'unite');
    pv := x -> 'prix_vente'; pe := x -> 'prix_enfant'; nt := x -> 'net'; ne := x -> 'net_enfant';
    if x ? 'refus' then motif := 'illisible dans le fichier : ' || left(texte_import(x -> 'refus'), 200);
    elsif cellules_non_texte(x, array['partenaire', 'famille', 'libelle', 'libelle_en', 'groupe', 'unite']) then motif := 'cellule illisible (texte attendu)';
    elsif part = '' then motif := 'partenaire manquant';
    elsif not parts ? cle_nom_import(part) then motif := format('partenaire « %s » introuvable : importez-le d''abord', left(part, 80));
    elsif parts ->> cle_nom_import(part) = '?' then motif := format('deux partenaires s''appellent « %s » : renommez l''un d''eux', left(part, 80));
    elsif lib = '' then motif := 'libellé manquant';
    elsif length(lib) > 200 or length(lib_en) > 200 or length(grp) > 80 then motif := 'une cellule est trop longue';
    elsif fam not in ('excursion', 'activite', 'location', 'transfert', 'frais', 'autre') then motif := 'famille inconnue';
    elsif uni not in ('', 'pp', 'ad', 'ch', 'boat', 'veh', 'day', 'ses', 'grp', 'sup') then motif := 'unité inconnue';
    else
      motif := coalesce(erreur_montant_import(pv), erreur_montant_import(pe), erreur_montant_import(nt), erreur_montant_import(ne));
      if motif is null and not peut_prix and (montant_import(pv) is not null or montant_import(pe) is not null) then motif := 'votre rôle ne permet pas de fixer un prix de vente'; end if;
      if motif is null and not peut_nets and (montant_import(nt) is not null or montant_import(ne) is not null) then motif := 'votre rôle ne permet pas d''écrire les prix nets'; end if;
    end if;
    if motif is null then pid := (parts ->> cle_nom_import(part))::uuid; end if;
    ligne := jsonb_build_object('partenaire', cle_nom_import(part), 'famille', fam, 'libelle', lib, 'libelle_en', lib_en, 'groupe', grp, 'unite', uni,
      'prix_vente', montant_import(pv), 'prix_enfant', montant_import(pe), 'net', montant_import(nt), 'net_enfant', montant_import(ne));
    cle := md5('tarifs|' || ligne::text);
    if motif is not null then statut := 'erreur';
    else
      statut := 'doublon';
      cle_tarif := pid::text || '|' || cle_nom_import(lib);
      motif := ligne_deja_importee(p_entite, 'tarifs', cle, p_import);
      if motif is null then motif := 'tarif déjà présent chez ce partenaire : « ' || coalesce(existants ->> cle_tarif, lot ->> cle_tarif) || ' »'; end if;
      if motif is null then
        statut := case when essai then 'nouvelle' else 'cree' end;
        if not essai then
          begin
            ordre_max := ordre_max + 1;
            insert into prestations (entite_id, partenaire_id, famille, groupe, libelle, libelle_en, prix_vente, unite, details, ordre, cree_par)
            values (p_entite, pid, fam, grp, lib, lib_en, montant_import(pv), uni,
              case when montant_import(pe) is null then '{}'::jsonb else jsonb_build_object('enfant', montant_import(pe)) end, ordre_max, auth.uid())
            returning id into cid;
            if montant_import(nt) is not null or montant_import(ne) is not null then
              insert into prestations_nets (entite_id, prestation_id, net, net_enfant) values (p_entite, cid, montant_import(nt), montant_import(ne));
              select jsonb_build_object('net', net, 'net_enfant', net_enfant) into vals from prestations_nets where prestation_id = cid;
            end if;
            select updated_at into cmaj from prestations where id = cid;
          exception when others then
            statut := 'erreur'; motif := 'refusée par la base : ' || left(sqlerrm, 200); cid := null; vals := '{}';
          end;
        end if;
        if statut <> 'erreur' then lot := lot || jsonb_build_object(cle_tarif, lib || format(' (ligne %s)', n)); end if;
      end if;
    end if;
    if not essai then
      insert into imports_lignes (import_id, numero, entite_id, objet, statut, raison, cle, cible_id, cible_maj, valeurs)
      values (p_import, n, p_entite, 'tarifs', statut, left(coalesce(motif, ''), 300), cle, cid, cmaj, vals) on conflict (import_id, numero) do nothing;
    end if;
    res := res || jsonb_build_array(jsonb_build_object('n', n, 'statut', statut, 'raison', coalesce(motif, ''), 'id', cid));
  end loop;
  return res;
end
$$;

-- Outils internes des fonctions d'import : fermés aux comptes (garde-fou G3, verif-etancheite).
revoke all on function texte_import(jsonb, boolean), cle_nom_import(text), erreur_telephone_import(text), erreur_email_import(text), erreur_montant_import(jsonb), montant_import(jsonb) from public, anon, authenticated;
revoke all on function ouvrir_lot_import(uuid, text, uuid, jsonb), champs_import(uuid, text, jsonb), ligne_deja_recue(uuid, integer), ligne_deja_importee(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function importer_clients(uuid, uuid, jsonb), importer_partenaires(uuid, uuid, jsonb), importer_tarifs(uuid, uuid, jsonb) from public, anon;
grant execute on function importer_clients(uuid, uuid, jsonb), importer_partenaires(uuid, uuid, jsonb), importer_tarifs(uuid, uuid, jsonb) to authenticated;

commit;
