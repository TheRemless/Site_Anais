-- Gestion : migration 268 (06.12.2026), la carte de l'effacement d'une personne connaît les paiements retirés, le montant gardé et la trace des annulations
-- (refonte de la fiche, migrations 265 à 267). À exécuter une seule fois, APRÈS la 267. Idempotente. Retour : retour-268-carte-effacement-fiche.sql.
-- La 248 est en production et ne change plus : cette migration en redéfinit seulement les deux fonctions de relevé (carte_effacement, eff_montrable), avec les lignes des tables de la fiche en plus (corps de la 248 repris tel quel, effacement des paiements retirés, du montant gardé et des traces d'annulation).
-- Même règle que pour les autres textes libres d'un dossier : « mots » (le nom de la personne et ses coordonnées partent, le reste de la ligne est celui d'une autre personne).
-- Le contrôle : verif-effacement.mjs (la carte SQL est comparée à donnees-personnelles.json).
begin;

do $$
begin
  if to_regprocedure('public.carte_effacement()') is null or to_regclass('public.dossier_annulations') is null or to_regclass('public.paiements_retires') is null or to_regclass('public.dossiers_gardes') is null then
    raise exception 'migration 268 : jouer d''abord les migrations 248 et 265 à 267';
  end if;
end $$;

create or replace function carte_effacement() returns table (rang integer, nom_table text, colonnes text[], sort text, condition text)
language sql immutable set search_path = public, pg_temp as $$
  values
    (1, 'agent_memoire', array['texte'], 'ligne', null),
    (2, 'agent_memoire_journal', array['avant', 'apres'], 'ligne', null),
    (3, 'agent_apprentissages', array['contexte', 'avant', 'apres'], 'ligne', null),
    (4, 'agent_cartes', array['titre', 'donnees', 'avertissements'], 'ligne', null),
    (5, 'agent_brouillons', array['texte'], 'ligne', null),
    (6, 'whatsapp_brouillons', array['texte'], 'ligne', null),
    (7, 'demandes_site', array['nom', 'telephone', 'telephone_saisi'], 'ligne', null),
    (8, 'whatsapp_evenements', array['brut', 'erreur'], 'ligne', 'x.traite_le is not null or x.essais >= 5'),
    (9, 'whatsapp_evenements_ignores', array['brut'], 'ligne', null),
    -- Lieux calculés par l'outil : une villa au nom de la personne. La ligne se recalcule.
    (10, 'hotels_lieux', array['cle', 'nom', 'lieu'], 'ligne', null),
    (11, 'lieux_geo', array['cle', 'nom', 'label'], 'ligne', null),
    (12, 'temps_trajets', array['de', 'vers', 'cle'], 'ligne', null),
    (13, 'trajets_ors', array['cle', 'de_trouve', 'vers_trouve'], 'ligne', null),
    (20, 'demandes_site', array['message', 'pickup', 'decision', 'page_url'], 'mots', null),
    (21, 'agent_fichiers', array['nom'], 'mots', null),
    (22, 'agent_messages', array['contenu'], 'mots', null),
    (23, 'agent_conversations', array['titre', 'apercu'], 'mots', null),
    (24, 'ameliorations', array['titre', 'texte'], 'mots', null),
    (25, 'whatsapp_messages', array['texte', 'medias'], 'mots', null),
    (26, 'whatsapp_notes', array['texte'], 'mots', null),
    (27, 'whatsapp_propositions', array['texte', 'avertissements', 'erreur'], 'mots', null),
    (28, 'whatsapp_conversations', array['tri', 'resume', 'paiement_signale', 'dernier_texte', 'pret_reserver', 'avancee', 'type_avis', 'type_signaux'], 'mots', null),
    (29, 'clients', array['notes', 'champs', 'adresse'], 'mots', null),
    (30, 'dossiers', array['notes', 'bandeau', 'sans_suite_motif', 'champs'], 'mots', null),
    (31, 'reservations', array['libelle', 'lieu_pickup', 'notes', 'details', 'champs', 'reference_partenaire'], 'mots', null),
    -- Une facture émise ne se réécrit pas, celle d'un autre client non plus.
    (32, 'documents', array['contenu'], 'mots', 'x.type = ''devis'' and not x.contenu ? ''client_fige'''),
    (33, 'paiements', array['note'], 'mots', null),
    (33, 'reservations_nets', array['commission_ecart_note', 'commission_corrigee_note', 'paye_note', 'paye_versements'], 'mots', null),
    (34, 'taches', array['titre', 'description'], 'mots', null),
    (35, 'pieces_jointes', array['nom'], 'mots', null),
    (36, 'imports', array['fichier'], 'mots', null),
    (37, 'imports_lignes', array['valeurs', 'raison'], 'mots', null),
    (38, 'bandeaux_site', array['texte', 'valeurs'], 'mots', null),
    (39, 'banque_contreparties', array['nom', 'nom_cle', 'libelle'], 'ligne', null),
    (40, 'banque_questions', array['question', 'choix', 'reponse'], 'mots', null),
    (44, 'comptabilite_reponses', array['motif'], 'mots', null),
    (45, 'paiements_retires', array['note', 'motif'], 'mots', null),
    (46, 'dossiers_gardes', array['motif'], 'mots', null),
    (47, 'dossier_annulations', array['motif', 'avant', 'apres'], 'mots', null),
    (48, 'dossier_annulations_documents', array['contenu'], 'mots', null),
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', 'not historique_comptable(x.document_id, x.ligne)'),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

create or replace function eff_montrable(p_table text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p_table in ('clients', 'dossiers', 'reservations', 'documents', 'documents_historique', 'taches', 'pieces_jointes', 'demandes_site', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_conversations', 'paiements', 'paiements_retires', 'dossiers_gardes', 'dossier_annulations', 'dossier_annulations_documents', 'reservations_nets',
    'imports_lignes', 'hotels_lieux', 'lieux_geo', 'bandeaux_site', 'corbeille', 'journal', 'banque_rapprochements', 'banque_questions', 'comptabilite_reponses')
$$;
revoke all on function eff_montrable(text) from public, anon, authenticated;

-- ---- L'effacement : les dossiers gardés pour la comptabilité ----
-- La 248 vide le texte libre de ce qu'elle connaît (paiements.note, dossiers.notes…). Ici elle apprend à vider celui des paiements retirés, du montant gardé et de la trace des annulations.
-- La fonction est reprise telle quelle, avec ces quelques lignes de plus.
create or replace function effacer_personne_interne(p_org uuid, p_clients uuid[], p_conversations uuid[], p_distincts uuid[], p_demandes uuid[], p_noms text[], p_saisi jsonb, p_choix jsonb, p_rejeu effacements) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rejeu constant boolean := (p_rejeu).id is not null;
  avant constant timestamptz := (p_rejeu).fait_le;
  choix constant jsonb := coalesce(case when (p_rejeu).id is not null then (p_rejeu).choix else p_choix end, '{}'::jsonb);
  retirer constant text[] := array(select jsonb_array_elements_text(case jsonb_typeof(choix -> 'retirer') when 'array' then choix -> 'retirer' else '[]'::jsonb end));
  garder constant text[] := array(select jsonb_array_elements_text(case jsonb_typeof(choix -> 'garder') when 'array' then choix -> 'garder' else '[]'::jsonb end));
  mot text := case when (select langue from organisations where id = p_org) = 'fr' then '[effacé]' else '[erased]' end;
  nom_vide text := case when (select langue from organisations where id = p_org) = 'fr' then 'Personne effacée' else 'Erased person' end;
  jour date := jour_organisation(p_org);
  cs uuid[] := coalesce(p_clients, '{}');
  vs uuid[] := coalesce(p_conversations, '{}');
  distincts uuid[] := coalesce(p_distincts, '{}');
  ss uuid[] := coalesce(p_demandes, '{}');
  anciens uuid[] := '{}';           -- fiches déjà supprimées ou absorbées par une fusion, que le journal et la corbeille nomment encore
  s_prenom text := btrim(coalesce(p_saisi ->> 'prenom', ''));
  s_nom text := btrim(coalesce(p_saisi ->> 'nom', ''));
  s_tel text := regexp_replace(coalesce(p_saisi ->> 'telephone', ''), '\s', '', 'g');
  s_mail text := btrim(coalesce(p_saisi ->> 'email', ''));
  ds uuid[]; dk uuid[]; dt uuid[]; supprimes jsonb; seules jsonb; voyages uuid[]; docs_gardes uuid[]; rs uuid[]; fils uuid[]; liees text[];
  noms text[] := '{}'; dits text[] := '{}'; nom_affiche text; seuls text[] := '{}'; tels text[] := '{}'; mails text[] := '{}'; ids_wa text[] := '{}';
  prenoms text[] := '{}'; noms_f text[] := '{}';
  cand text[] := '{}'; cand_de uuid[] := '{}'; noms_de uuid[] := '{}'; attente text[] := '{}';
  vieux jsonb := '[]'; vieux_de jsonb := '[]'; tous_tels text[]; a_part text[] := '{}';
  parties jsonb; qui_wa jsonb; n_fichier integer := 0; fichiers_choisis integer := 0; ses_noms text[]; ses_prenoms text[];
  familles text[]; tels_partages text[] := '{}'; ecartes jsonb := '[]';
  v2 uuid[];
  crible text; motif text; motif_lie text; motif_ids text; motif_seul text; motif_mots text; m_prenoms text; m_noms text; regle text; exacte text; large text; collee text;
  a_retirer jsonb := '{}';          -- { table: [clés] }
  r record; r2 record;
  n integer; i integer;
  un_nom text;
  reserves text[] := '{}';
  vus text[] := '{}';               -- les lignes d'autres tables déjà listées
  liste jsonb; passe jsonb;
  efface jsonb := '{}'; remplace jsonb := '{}'; garde jsonb := '[]'; laisses jsonb := '{}'; candidats jsonb := '[]'; mentions jsonb := '[]'; ouvert jsonb;
  composes text[]; motif_compose text; avis text; n_numero integer := 0; n_sur integer := 0; n_voyage integer := 0; n_collee integer := 0; n_seul integer := 0; n_retirees integer := 0; n_gardees integer := 0;
  refs_supprimes jsonb; refs_gardes jsonb; entreprises jsonb;
  homonymes integer := 0; relies integer := 0; fichiers integer := 0;
  qui text; jeton_jwt text;
begin
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise exception 'Effacement indisponible : la migration 233 manque' using errcode = '0A000'; end if;
  -- Un seul effacement à la fois par organisation. Les lignes sont prises dans le même ordre que whatsapp_ranger (la conversation d'abord) : un message entrant
  -- attend, puis ouvre une conversation neuve qui ne contient que lui.
  perform pg_advisory_xact_lock(hashtextextended('effacement:' || p_org::text, 248));

  -- Au rejeu : ce que le registre nomme et qui existe encore, jamais une fiche déjà réduite.
  if rejeu then
    cs := array(select c.id from clients c where c.id = any ((p_rejeu).cibles) and not (c.telephone is null and c.email is null and c.prenom is null and c.nom in ('Personne effacée ' || left(c.id::text, 8), 'Erased person ' || left(c.id::text, 8))));
    vs := (p_rejeu).cibles; ss := (p_rejeu).cibles; distincts := (p_rejeu).distincts;
  end if;
  cs := array(select c.id from clients c join entites e on e.id = c.entite_id where c.id = any (cs) and e.organisation_id = p_org);
  -- Une conversation ou une demande d'une autre organisation ne sert pas à retrouver un numéro dans celle-ci.
  vs := array(select id from whatsapp_conversations where id = any (vs) and organisation_id = p_org);
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where s.id = any (ss) and e.organisation_id = p_org);

  -- Ses noms de fiche, aujourd'hui et avant. Le prénom et le nom se cherchent dans toute l'agence dès cinq lettres à eux deux ; plus courts, ils attendent un oui.
  for r in select c.id de, prenom p, nom n from clients c where id = any (cs)
    union all select c.id, j.details #>> '{prenom,avant}', coalesce(j.details #>> '{nom,avant}', c.nom) from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{prenom,avant}' is not null
    union all select c.id, c.prenom, j.details #>> '{nom,avant}' from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{nom,avant}' is not null
    union all select null, nullif(s_prenom, ''), nullif(s_nom, '')
  loop
    if eff_mots(r.n) = '' then continue; end if;
    if eff_mots(r.p) <> '' and length(btrim(r.p) || btrim(r.n)) >= 5 then
      if not (btrim(r.p) || ' ' || btrim(r.n)) = any (dits) then
        dits := dits || (btrim(r.p) || ' ' || btrim(r.n)); prenoms := prenoms || btrim(r.p); noms_f := noms_f || btrim(r.n);
      end if;
    else cand := cand || btrim(concat_ws(' ', btrim(r.p), btrim(r.n))); cand_de := cand_de || r.de;
    end if;
    seuls := seuls || array[btrim(r.p), btrim(r.n)];
  end loop;

  -- Ses numéros et ses adresses D'AUJOURD'HUI : la fiche et la saisie. Un ancien numéro a pu être une faute de frappe, ou revenir à quelqu'un d'autre : il ne désigne
  -- personne à lui seul (« vieux », plus bas).
  tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (select telephone t from clients where id = any (cs) union select nullif(s_tel, '')) z where eff_motif_telephone(t) is not null);
  mails := array(select distinct btrim(m) from (select email m from clients where id = any (cs) union select nullif(s_mail, '')) z where btrim(coalesce(m, '')) <> '');
  -- Les fiches déjà supprimées de la même personne, à coup sûr : désignées, absorbées par une fusion (même instant au journal), ou à son nom ET au dernier numéro ou à la dernière
  -- adresse qu'elles portaient. Un seul des deux (une homonyme, un conjoint) est une question, plus bas.
  parties := (select coalesce(jsonb_agg(to_jsonb(z)), '[]'::jsonb) from (select j.cible id, (array_agg(btrim(j.libelle) order by j.id desc) filter (where eff_mots(j.libelle) not in ('', eff_mots(mot))))[1] nom, (array_agg(j.entite_id order by j.id desc))[1] entite_id, min(j.created_at) ne, max(j.created_at) le,
      (array_agg(j.details #>> '{telephone,apres}' order by j.id desc) filter (where j.details ? 'telephone'))[1] tel, (array_agg(btrim(j.details #>> '{email,apres}') order by j.id desc) filter (where j.details ? 'email'))[1] mail
    from journal j where j.table_name = 'clients' and (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org)) and j.cible ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and not exists (select 1 from clients c where c.id::text = j.cible) group by j.cible) z);
  if rejeu then anciens := array(select x.id from jsonb_to_recordset(parties) x(id uuid) where x.id = any ((p_rejeu).cibles));
  else
    anciens := array(select x.id from jsonb_to_recordset(parties) x(id uuid, nom text, tel text, mail text) where x.id <> all (distincts) and (x.id = any (coalesce(p_clients, '{}')) or (eff_mots(x.nom) ~ ' ' and eff_est_elle(x.nom, dits || cand, prenoms, true)
      and (exists (select 1 from unnest(tels) t where meme_telephone(t, x.tel)) or exists (select 1 from unnest(mails) m where lower(m) = lower(x.mail))))));
    for i in 1..2 loop
      anciens := array(select distinct y from (select unnest(anciens) y union select x.id from jsonb_to_recordset(parties) x(id uuid) join journal j on j.cible = x.id::text and j.table_name = 'clients' and j.action = 'delete' where x.id <> all (distincts)
        and exists (select 1 from journal k where k.created_at = j.created_at and k.user_id is not distinct from j.user_id
          and ((k.table_name = 'clients' and k.action = 'update' and k.cible = any ((cs || anciens)::text[])) or (k.table_name = 'dossiers' and k.details #>> '{client_id,avant}' = j.cible and k.details #>> '{client_id,apres}' = any ((cs || anciens)::text[]))))) z);
    end loop;
  end if;
  -- Ce qu'elle a porté un jour : anciennes valeurs du journal, « Autre téléphone » et « Autre e-mail » rangés dans les notes par une fusion ou à la main. Chacun avec sa source.
  for r in select distinct on (regexp_replace(v, '\s', '', 'g')) g, case g when 'telephone' then regexp_replace(v, '\s', '', 'g') else btrim(v) end v, source from (
      select y.g, y.v, 'journal:' || j.id || ':' || y.k source from journal j, lateral (values ('telephone', j.details #>> '{telephone,avant}', 'avant'), ('telephone', j.details #>> '{telephone,apres}', 'apres'), ('email', j.details #>> '{email,avant}', 'avant'), ('email', j.details #>> '{email,apres}', 'apres')) y(g, v, k)
        where j.table_name = 'clients' and j.cible = any ((cs || anciens)::text[])
      union all select 'telephone', m[1], 'notes:' || c.id || ':t' || z.rang from clients c, regexp_matches(c.notes, '(?:Autre téléphone|Other phone) : ([^\n]+)', 'g') with ordinality z(m, rang) where c.id = any (cs)
      union all select 'email', m[1], 'notes:' || c.id || ':e' || z.rang from clients c, regexp_matches(c.notes, '(?:Autre e-mail|Other email) : ([^\n]+)', 'g') with ordinality z(m, rang) where c.id = any (cs)) x
    where case g when 'telephone' then eff_motif_telephone(v) is not null else btrim(coalesce(v, '')) ~ '^[^@\s]+@[^@\s]+$' end order by regexp_replace(v, '\s', '', 'g'), source
  loop
    continue when case r.g when 'telephone' then exists (select 1 from unnest(tels) t where right(regexp_replace(t, '[^0-9]', '', 'g'), 9) = right(regexp_replace(r.v, '[^0-9]', '', 'g'), 9)) else exists (select 1 from unnest(mails) m where lower(m) = lower(r.v)) end;
    vieux := vieux || jsonb_build_object('g', r.g, 'v', r.v, 'source', r.source);
  end loop;
  for r in select distinct j.cible::uuid de, btrim(j.libelle) n from journal j where j.table_name = 'clients' and j.cible = any (anciens::text[]) and eff_mots(j.libelle) not in ('', eff_mots(mot)) loop
    cand := cand || r.n; cand_de := cand_de || r.de;
  end loop;

  distincts := array(select distinct y from unnest(distincts) y where y <> all (cs) and y <> all (vs));
  -- Conversations : celles qu'on désigne, celles que WhatsApp dit être de la même personne, celles reliées à ses fiches ou à son numéro ET à son nom. Ni le numéro ni le lien ne
  -- suffisent : whatsapp_ranger relie d'office un inconnu à la fiche qui porte son numéro, par erreur ou depuis avant. Sans nom de profil, ou avec un seul mot, il faut le lien et le numéro d'aujourd'hui.
  -- Les autres sont soumises à une réponse plus bas.
  for i in 1..6 loop
    tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (select unnest(tels) t union select telephone from whatsapp_conversations where id = any (vs)
      union select telephone from demandes_site where id = any (ss) union select telephone_saisi from demandes_site where id = any (ss)) y where eff_motif_telephone(t) is not null);
    exit when rejeu and i > 1;
    v2 := array(select distinct c.id from whatsapp_conversations c where c.organisation_id = p_org and c.id <> all (distincts) and (c.client_id is null or c.client_id <> all (distincts))
      and (c.id = any (vs) or (c.client_id = any (cs) and (eff_mots(c.nom) = '' or eff_est_elle(c.nom, dits || cand, prenoms)) and (eff_mots(c.nom) ~ ' ' or exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)))) or (not rejeu and (c.meme_client_que = any (vs) or exists (select 1 from whatsapp_conversations o where o.id = any (vs) and o.meme_client_que = c.id)
        or (c.client_id is null and eff_mots(c.nom) ~ ' ' and exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) and eff_est_elle(c.nom, dits || cand, prenoms)))))
      and (not rejeu or c.created_at <= avant)
      -- Numéro partagé avec une fiche gardée : la conversation est aussi la sienne.
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, c.telephone)));
    exit when v2 @> vs and vs @> v2 and not rejeu;
    vs := v2;
  end loop;
  tous_tels := tels || array(select x ->> 'v' from jsonb_array_elements(vieux) x where x ->> 'g' = 'telephone');
  perform 1 from whatsapp_conversations where id = any (vs) order by id for update;
  perform 1 from clients where id = any (cs) order by id for update;
  vs := array(select id from whatsapp_conversations where id = any (vs));
  cs := array(select id from clients where id = any (cs));
  if cardinality(cs) = 0 and cardinality(vs) = 0 and cardinality(ss) = 0 and p_saisi is null and not rejeu then
    return jsonb_build_object('refus', case when exists (select 1 from whatsapp_conversations where id = any (p_conversations) and organisation_id = p_org) then 'numero_partage' else 'introuvable' end);
  end if;
  qui_wa := (select coalesce(jsonb_agg(jsonb_build_object('nom', w.nom, 'telephone', w.telephone, 'n', (select count(*) from whatsapp_messages m where m.conversation_id = w.id)) order by w.id), '[]'::jsonb) from whatsapp_conversations w where w.id = any (vs));
  ids_wa := array(select distinct bsuid from whatsapp_conversations where id = any (vs) and bsuid is not null);

  nom_affiche := coalesce((select btrim(coalesce(prenom, '') || ' ' || nom) from clients where id = any (cs) order by array_position(p_clients, id) limit 1), nullif(btrim(s_prenom || ' ' || s_nom), ''),
    (select coalesce(nom, telephone) from whatsapp_conversations where id = any (vs) order by array_position(p_conversations, id) limit 1), nullif(s_tel, ''), s_mail, '');

  -- Les noms qui ne viennent pas d'une fiche : profil WhatsApp, demande du site. Un emoji n'est pas un nom. Un nom déjà contenu dans celui de la fiche n'apprend rien.
  for r in select id de, nom n from whatsapp_conversations where id = any (vs) and eff_mots(nom) <> '' union all select id, nom from demandes_site where id = any (ss) and eff_mots(nom) <> '' loop
    cand := cand || btrim(r.n); cand_de := cand_de || r.de; seuls := seuls || btrim(r.n);
  end loop;
  for i in 1..cardinality(cand) loop
    if exists (select 1 from unnest(dits) d where string_to_array(eff_mots(d), ' ') @> string_to_array(eff_mots(cand[i]), ' ')) then noms_de := noms_de || cand_de[i];
    elsif (rejeu and cand_de[i] = any ((p_rejeu).noms_de)) or (not rejeu and cand[i] = any (coalesce(p_noms, '{}'))) then noms := noms || cand[i]; noms_de := noms_de || cand_de[i];
    elsif not cand[i] = any (attente) then attente := attente || cand[i];
    end if;
  end loop;
  seuls := array(select distinct y from unnest(seuls) y where eff_mots(y) <> '' and length(y) >= 2 and lower(y) <> lower(nom_vide));

  -- Fiche ou conversation d'un partenaire : ce n'est pas un client.
  if not rejeu then
    select jsonb_agg(distinct coalesce(p.nom, c.nom, c.telephone)) into liste from whatsapp_conversations c left join partenaires p on p.id = c.partenaire_id
      where c.id = any (vs) and (c.partenaire_id is not null or whatsapp_numero_partenaire(p_org, c.telephone));
    if liste is null then
      select jsonb_agg(distinct y.t) into liste from (select telephone t from clients where id = any (cs) union select nullif(s_tel, '')) y where y.t is not null and whatsapp_numero_partenaire(p_org, y.t);
    end if;
    if liste is not null then return jsonb_build_object('refus', 'partenaire', 'noms', liste); end if;
  end if;

  -- D'autres fiches ou conversations qui peuvent être la même personne : même téléphone, même e-mail, même nom. À trancher par la personne, jamais ici.
  -- Au rejeu, une autre fiche n'est jamais touchée : elle compte comme une autre personne.
  with siens as (select eff_mots(d) m from unnest(dits || noms || attente) d union select eff_mots(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k),
  autres as (
    select c.id, 'client' genre, btrim(coalesce(c.prenom, '') || ' ' || c.nom) nom, e.nom entreprise,
      array_remove(array[
        case when exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) then 'telephone' end,
        case when exists (select 1 from unnest(mails) m where lower(m) = lower(btrim(c.email))) then 'email' end,
        case when exists (select 1 from whatsapp_conversations w where w.id = any (vs) and w.client_id = c.id) then 'conversation' end,
        case when eff_mots(coalesce(c.prenom, '') || ' ' || c.nom) in (select m from siens where m <> '') then 'nom' end], null) raisons, null::text telephone, null::timestamptz supprimee_le
    from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and (not rejeu or c.created_at <= avant)
    union all
    select w.id, 'conversation', coalesce(w.nom, w.telephone, ''), w.telephone, array_remove(array[case when w.client_id = any (cs) then 'reliee' end, case when exists (select 1 from unnest(tous_tels) t where meme_telephone(t, w.telephone)) then case when exists (select 1 from unnest(tels) t where meme_telephone(t, w.telephone)) then 'telephone' else 'ancien_telephone' end end,
      case when eff_mots(w.nom) in (select m from siens where m <> '') then 'nom' end], null), null, null
    from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id is null or w.client_id <> all (distincts)) and (not rejeu or w.created_at <= avant)
      and w.partenaire_id is null and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, w.telephone))
    union all
    select x.id, 'supprimee', coalesce(x.nom, ''), (select e.nom from entites e where e.id = x.entite_id), array_remove(array[case when exists (select 1 from unnest(tels) t where meme_telephone(t, x.tel)) then 'telephone' end, case when exists (select 1 from unnest(mails) m where lower(m) = lower(x.mail)) then 'email' end,
      case when eff_mots(x.nom) in (select m from siens where m <> '') or (eff_mots(x.nom) ~ ' ' and eff_est_elle(x.nom, dits || cand, prenoms, true)) then 'nom' end], null), x.tel, x.le
    from jsonb_to_recordset(parties) x(id uuid, nom text, entite_id uuid, ne timestamptz, le timestamptz, tel text, mail text) where x.id <> all (anciens) and (not rejeu or x.ne <= avant))
  select jsonb_agg(to_jsonb(a) order by a.nom, a.id) filter (where a.id <> all (distincts)), count(*) filter (where (rejeu or a.id = any (distincts)) and 'nom' = any (a.raisons)),
    array_agg(a.id) filter (where (rejeu or a.id = any (distincts)) and 'telephone' = any (a.raisons))
  into liste, homonymes, v2 from autres a where cardinality(a.raisons) > 0;
  if liste is not null and not rejeu then return jsonb_build_object('refus', 'autres_fiches', 'fiches', liste); end if;
  -- Numéro d'une fiche gardée, ou d'une conversation qui n'est pas la sienne : il reste le numéro de l'autre, dans tous les textes.
  tels_partages := array(select t from unnest(tous_tels) t where exists (select 1 from clients c where c.id = any (v2) and meme_telephone(t, c.telephone)) or exists (select 1 from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and meme_telephone(t, c.telephone))
    or exists (select 1 from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and meme_telephone(t, w.telephone)));
  tels := array(select t from unnest(tels) t where t <> all (tels_partages));
  -- Un ancien numéro ou une ancienne adresse ne se retire des textes des autres qu'après un oui, comme un nom de profil. Le registre retient d'où vient chaque oui.
  for r in select x ->> 'g' g, x ->> 'v' v, x ->> 'source' source from jsonb_array_elements(vieux) x loop
    continue when r.v = any (tels_partages) or (r.g = 'telephone' and exists (select 1 from unnest(tels) t where meme_telephone(t, r.v)));
    if (rejeu and choix -> 'vieux_de' ? r.source) or (not rejeu and r.v = any (coalesce(p_noms, '{}'))) then
      if r.g = 'telephone' then tels := tels || r.v; else mails := mails || r.v; end if;
      vieux_de := vieux_de || to_jsonb(r.source);
    else a_part := a_part || r.v;
    end if;
  end loop;
  mails := array(select m from unnest(mails) m where not exists (select 1 from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and lower(btrim(c.email)) = lower(m)));

  -- Ce qui ne se retire pas des textes des autres : le nom d'un lieu, d'un service ou d'un partenaire de l'agence, celui d'une personne de l'équipe (elle a aussi sa
  -- fiche, pour un essai ou un voyage privé), les numéros et les adresses de l'agence et de ses comptes. Un homonyme gardé : son nom est aussi celui d'un autre.
  ses_noms := dits || cand || noms; ses_prenoms := prenoms;
  if homonymes > 0 then dits := '{}'; prenoms := '{}'; noms_f := '{}'; noms := '{}'; attente := '{}'; end if;
  foreach un_nom in array dits || noms || attente loop
    if exists (select 1 from (select nom v from profils where organisation_id = p_org union all select p.nom from paie_employes p join entites e on e.id = p.entite_id where e.organisation_id = p_org) y
        where string_to_array(eff_mots(y.v), ' ') @> string_to_array(eff_mots(un_nom), ' ')) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'equipe');
    elsif exists (select 1 from (select nom v from partenaires where entite_id in (select id from entites where organisation_id = p_org) union all select p.libelle from prestations p where p.entite_id in (select id from entites where organisation_id = p_org)
        union all select t.de from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org union all select t.vers from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org
        union all select nom from entites where organisation_id = p_org union all select nom from organisations where id = p_org) y where y.v ~ eff_motif_nom(un_nom)) or eff_est_lieu(p_org, un_nom, un_nom <> all (dits)) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'lieu');
    end if;
  end loop;
  attente := array(select a from unnest(attente) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  noms := array(select a from unnest(noms) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  for i in reverse cardinality(dits)..1 loop
    if ecartes @> jsonb_build_array(jsonb_build_object('nom', dits[i])) then dits := dits[:i-1] || dits[i+1:]; prenoms := prenoms[:i-1] || prenoms[i+1:]; noms_f := noms_f[:i-1] || noms_f[i+1:]; end if;
  end loop;
  for r in select t v, 'telephone' g from unnest(tels) t where exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and meme_telephone(t, c.numero_e164))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_telephone(t))
    union all select m, 'email' from unnest(mails) m where exists (select 1 from profils p where p.organisation_id = p_org and lower(btrim(p.email)) = lower(m))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_exact(m)) loop
    ecartes := ecartes || jsonb_build_object('nom', r.v, 'raison', 'equipe');
    tels := array_remove(tels, r.v); mails := array_remove(mails, r.v);
  end loop;

  -- Les dossiers.
  ds := array(select id from dossiers where client_id = any (cs) order by id);
  perform 1 from dossiers where id = any (ds) order by id for update;
  select jsonb_agg(jsonb_build_object('ref', d.ref, 'fin', f.fin) order by d.ref) into liste
    from dossiers d cross join lateral (select greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) fin) f
    where d.id = any (ds) and ((not d.annule and d.sans_suite_le is null and (f.fin >= jour or (f.fin is null and d.accepte_le is not null))) or (rejeu and d.created_at > avant));
  -- Au rejeu, un voyage en cours ou un dossier ouvert depuis : la personne est revenue. Rien n'est effacé, quelqu'un doit regarder.
  if rejeu and (liste is not null or exists (select 1 from whatsapp_messages m where m.conversation_id = any (vs) and m.envoye_le > avant)) then return jsonb_build_object('refus', 'a_revoir', 'dossiers', coalesce(liste, '[]'::jsonb)); end if;
  if liste is not null then return jsonb_build_object('refus', 'en_cours', 'dossiers', liste); end if;
  -- L'argent encore ouvert, dans les deux sens : dit avec ses montants. Il reste au dossier quoi qu'il arrive, mais on ne pourra plus joindre la personne : il faut le savoir.
  ouvert := (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from dossiers_argent_ouvert(ds) o);
  if jsonb_array_length(ouvert) > 0 and coalesce(choix ->> 'argent', '') <> 'true' then return jsonb_build_object('refus', case when rejeu then 'a_revoir' else 'argent' end, 'argent', ouvert, 'dossiers', (select jsonb_agg(distinct o -> 'ref') from jsonb_array_elements(ouvert) o)); end if;

  -- Ce qui la désigne sans équivoque, et (motif_lie) tout mot de son nom dans ce qui lui est relié.
  motif := nullif(array_to_string(array(select distinct y from unnest(array(select eff_motif_telephone(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails) m)
    || array(select eff_motif_exact(b) from unnest(ids_wa) b) || array(select eff_motif_nom(v) from unnest(noms || dits) d, lateral (values (d), (eff_inverse(d))) z(v)) || array(select eff_motif_nom(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k)) y where y is not null order by 1), '|'), '');
  motif_seul := nullif(array_to_string(array(select distinct eff_borner(eff_motif_lettres(y), y, true) from unnest(seuls) y where eff_motif_lettres(y) is not null order by 1), '|'), '');
  motif_lie := nullif(concat_ws('|', motif, motif_seul, (select string_agg(case x ->> 'g' when 'telephone' then eff_motif_telephone(x ->> 'v') else eff_motif_exact(x ->> 'v') end, '|') from jsonb_array_elements(vieux) x)), '');
  m_prenoms := nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(prenoms) y order by 1), '|'), '');
  m_noms := nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(noms_f) y order by 1), '|'), '');
  crible := eff_crible(dits || noms || mails || ids_wa, tels);
  -- Les deux relectures : ce qui est sûrement elle, et ce que quelqu'un doit lire (nom de famille seul, nom collé, coupé ou voisin).
  regle := eff_regle_sure(noms || array(select eff_inverse(y) from unnest(noms) y) || dits || array(select noms_f[k] || ' ' || prenoms[k] from generate_subscripts(noms_f, 1) k), tels);
  exacte := eff_regle_exacte(mails || ids_wa);
  familles := array(select distinct y from unnest(noms_f || array(select regexp_replace(a, '^.*\s', '') from unnest(noms) a where a ~ '\s')) y where length(replace(eff_mots(y), ' ', '')) >= 2);
  large := (select string_agg(eff_regle_mot(y), '|') from unnest(familles) y);
  collee := eff_regle_collee(prenoms, noms_f);
  large := nullif(concat_ws('|', large, collee), '');
  motif_mots := nullif(array_to_string(array(select distinct y from unnest(array(select eff_telephone_souple(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails || ids_wa) m)
    || array(select eff_borner(eff_motif_lettres(prenoms[k]) || '[ _-]?' || eff_motif_lettres(noms_f[k]), 'a') from generate_subscripts(noms_f, 1) k) || array(select eff_borner(eff_motif_lettres(noms_f[k]) || '[ _-]?' || eff_motif_lettres(prenoms[k]), 'a') from generate_subscripts(noms_f, 1) k)
    || array(select eff_motif_souple(y) from unnest(prenoms || noms_f || noms || array(select w from unnest(noms) z, regexp_split_to_table(z, '\s+') w where length(w) > 0)) y)) y where y is not null order by 1), '|'), '');

  motif_compose := (select string_agg('[[:upper:]][[:alpha:]]{1,20}[‐‑-]' || m || '|' || m || '[‐‑-][[:upper:]][[:alpha:]]+', '|') from (select eff_motif_lettres(v) m from unnest(dits || noms) d, lateral (values (d), (eff_inverse(d))) z(v) where v ~ '[A-Za-z]') y where m is not null);

  -- Citée dans le voyage en cours d'un autre client (accompagnante) : son nom y sert encore. Ces lignes ne bougent que si quelqu'un le décide.
  voyages := case when rejeu then '{}'::uuid[] else array(select d.id from dossiers d join entites e on e.id = d.entite_id where e.organisation_id = p_org and d.id <> all (ds) and not d.annule and d.sans_suite_le is null
    and greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) >= jour) end;

  -- Demandes du site : celles de ses dossiers, de son numéro ou à son nom exact.
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org
    and (s.id = any (ss) or s.dossier_id = any (ds) or (not rejeu and (eff_mots(s.nom) in (select eff_mots(d) from unnest(dits || noms) d where eff_mots(d) <> '')
      or (exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi)) and eff_mots(s.nom) ~ ' ' and eff_est_elle(s.nom, ses_noms, ses_prenoms))))));
  -- Une demande à son numéro mais au nom de quelqu'un d'autre, ou d'un seul mot : montrée, jamais supprimée sans un choix.
  reserves := array(select 'demandes_site:' || s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org and s.id <> all (ss) and exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi)));

  -- Dossiers à garder (dk) : dossier_comptable. Ceux que quelqu'un a supprimés (dt) partent en entier, qu'ils soient en corbeille ou qu'il n'en reste que des copies.
  dk := array(select d.id from dossiers d where d.id = any (ds) and dossier_comptable(d.id));
  dt := array(select (c.ligne ->> 'id')::uuid from corbeille c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.table_name = 'dossiers' and c.ligne ->> 'client_id' = any ((cs || anciens)::text[]) and (not rejeu or c.supprime_le <= avant)
    union select x.dossier_id from dossiers_disparus x join entites e on e.id = x.entite_id where e.organisation_id = p_org and x.client_id = any (cs || anciens) and (not rejeu or x.disparu_le <= avant) and not exists (select 1 from dossiers d where d.id = x.dossier_id));
  supprimes := (select coalesce(jsonb_agg(jsonb_build_object('ref', c.ligne ->> 'ref', 'recu', (select coalesce(sum((v ->> 'montant')::numeric), 0) from jsonb_array_elements(case jsonb_typeof(c.liees -> 'paiements') when 'array' then c.liees -> 'paiements' else '[]'::jsonb end) v), 'devise', coalesce((select h.ligne #>> '{contenu,devise}' from documents_historique h where h.dossier_id = (c.ligne ->> 'id')::uuid and h.ligne #>> '{contenu,devise}' <> '' order by h.ligne ->> 'type' = 'devis', h.archive_le desc, h.id desc limit 1), (select g.valeur ->> 'devise' from reglages g where g.entite_id = c.entite_id limit 1)),
      'factures', (select count(distinct h.document_id) from documents_historique h where h.dossier_id = (c.ligne ->> 'id')::uuid and h.ligne ->> 'type' <> 'devis')) order by c.ligne ->> 'ref', c.id), '[]'::jsonb) from corbeille c where c.table_name = 'dossiers' and c.ligne ->> 'id' = any (dt::text[]));
  -- La pièce qui justifie un dossier payé : ses factures ou, sans facture, son dernier devis.
  docs_gardes := array(select id from documents where dossier_id = any (dk) and type in ('facture', 'facture_locale'))
    || array(select distinct on (x.dossier_id) x.id from documents x where x.dossier_id = any (dk) and x.type = 'devis'
      and not exists (select 1 from documents y where y.dossier_id = x.dossier_id and y.type in ('facture', 'facture_locale')) order by x.dossier_id, x.date_emission desc, x.created_at desc);
  -- Une facture ou un devis que quelqu'un a supprimé dans un dossier qui reste : sa copie part avec la personne, l'aperçu le dit.
  seules := (select coalesce(jsonb_agg(jsonb_build_object('ref', d.ref, 'type', z.t, 'n', z.n) order by d.ref, z.t), '[]'::jsonb) from (select h.dossier_id, h.ligne ->> 'type' t, count(distinct h.document_id) n from documents_historique h
      where h.dossier_id = any (dk) and not exists (select 1 from documents y where y.id = h.document_id) group by 1, 2) z join dossiers d on d.id = z.dossier_id);
  rs := array(select id from reservations where dossier_id = any (ds));
  fils := array(select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.dossier_id = any (ds) or a.whatsapp_conversation_id = any (vs)));
  select jsonb_agg(ref order by ref) into refs_supprimes from dossiers where id = any (ds) and id <> all (dk);
  select jsonb_agg(ref order by ref) into refs_gardes from dossiers where id = any (dk);
  select jsonb_agg(distinct e.nom) into entreprises from entites e where e.id in (
    select entite_id from clients where id = any (cs) union select entite_id from dossiers where id = any (ds) union select entite_id from whatsapp_conversations where id = any (vs) union select entite_id from demandes_site where id = any (ss));
  -- Les identifiants par lesquels le journal, les notifications et les copies la désignent.
  liees := array(select distinct x from (select unnest(cs || anciens || vs || ss || ds || dt || rs)::text x union select id::text from documents where dossier_id = any (ds) union select id::text from paiements where dossier_id = any (ds)
    union select id::text from taches where dossier_id = any (ds) or whatsapp_conversation_id = any (vs) union select id::text from pieces_jointes where dossier_id = any (ds)
    union select document_id::text from documents_historique where dossier_id = any (ds || dt)
    -- Parti avec un de ses dossiers, dans le même geste : ses pièces jointes, ses paiements et ses tâches n'ont plus d'autre trace que le journal.
    union select j.cible from journal k join journal j on j.created_at = k.created_at and j.user_id is not distinct from k.user_id and j.entite_id = k.entite_id where k.table_name = 'dossiers' and k.action = 'delete' and k.cible = any (dt::text[])
      -- Deux clients supprimés dans la même requête : rien ne dit quelle ligne était à qui.
      and not exists (select 1 from journal a where a.table_name = 'dossiers' and a.action = 'delete' and a.created_at = k.created_at and a.cible <> all ((ds || dt)::text[]))
      and j.action = 'delete' and j.table_name in ('documents', 'reservations', 'reservations_nets', 'paiements', 'taches', 'pieces_jointes')
    union select y ->> 'id' from corbeille c, lateral jsonb_array_elements(case jsonb_typeof(c.liees -> 'reservations') when 'array' then c.liees -> 'reservations' else '[]'::jsonb end
      || case jsonb_typeof(c.liees -> 'taches') when 'array' then c.liees -> 'taches' else '[]'::jsonb end) y where c.table_name = 'dossiers' and (c.ligne ->> 'id')::uuid = any (dt)) z where x is not null);
  motif_ids := nullif(array_to_string(array(select x from unnest(liees) x where x ~ '^[0-9a-f-]{36}$'), '|'), '');

  -- « gestion.effacement » : posée seulement par les fonctions de cette migration. Elle ouvre les demandes du site figées et le verrou de l'abonnement (migration
  -- 251) : une agence en lecture seule doit pouvoir répondre à une personne qui demande son effacement.
  perform set_config('gestion.effacement', 'oui', true);

  -- Les fichiers, avant les lignes qui les nomment. Un chemin qui n'est pas celui du dossier n'est jamais suivi.
  -- Les siens seulement. Un dossier supprimé depuis longtemps a pu laisser ses fichiers : ils sont à elle si la base a noté que ce dossier était le sien. Un fichier à son
  -- nom dans un dossier dont on ne sait plus à qui il était est montré, décoché, plus bas. Les fichiers oubliés des autres sont l'affaire de la purge (migration 249), avec son propre compte.
  insert into fichiers_a_effacer (organisation_id, seau, chemin)
    select distinct p_org, x.s, x.c from (
      select 'pieces' s, p.chemin c from pieces_jointes p where p.dossier_id = any (ds) and split_part(p.chemin, '/', 1) = p.entite_id::text and split_part(p.chemin, '/', 2) = p.dossier_id::text
        and not exists (select 1 from pieces_jointes a where a.chemin = p.chemin and a.dossier_id <> all (ds))
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 2) = any ((ds || dt)::text[]) and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org)
        and not exists (select 1 from pieces_jointes p where p.chemin = o.name and p.dossier_id <> all (ds))
      union select o.bucket_id, o.name from storage.objects o join dossiers_disparus x on x.dossier_id::text = split_part(o.name, '/', 2) where o.bucket_id = 'pieces' and split_part(o.name, '/', 1) = x.entite_id::text and x.entite_id in (select id from entites where organisation_id = p_org)
        and x.client_id = any (cs || anciens) and (not rejeu or x.disparu_le <= avant) and dossier_disparu(x.dossier_id::text) and not exists (select 1 from pieces_jointes p where p.chemin = o.name)
      -- Au rejeu, une conversation effacée née après la sauvegarde n'a plus de ligne, mais son numéro interne est au registre.
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp' and split_part(o.name, '/', 1) = p_org::text and (split_part(o.name, '/', 2) = any (vs::text[]) or (rejeu and split_part(o.name, '/', 2) = any ((p_rejeu).cibles::text[]) and not exists (select 1 from whatsapp_conversations w where w.id::text = split_part(o.name, '/', 2))))
      union select 'whatsapp', m ->> 'chemin' from whatsapp_messages w, jsonb_array_elements(w.medias) m where w.conversation_id = any (vs) and m ->> 'chemin' like p_org::text || '/' || w.conversation_id::text || '/%'
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp-sortant' and split_part(o.name, '/', 1) = p_org::text
        and exists (select 1 from whatsapp_messages w where w.conversation_id = any (vs) and w.medias::text like '%' || o.name || '%')
    ) x where x.c is not null on conflict do nothing;
  get diagnostics fichiers = row_count;

  -- Numéro partagé : la conversation reste à l'autre fiche. Déclarée par une personne connectée (whatsapp_proteger_classement remet le client sans cela).
  qui := coalesce(current_setting('request.jwt.claim.sub', true), ''); jeton_jwt := coalesce(current_setting('request.jwt.claims', true), '');
  if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
  update whatsapp_conversations w set client_id = (select c.id from clients c where c.id = any (distincts) and c.entite_id = w.entite_id and meme_telephone(c.telephone, w.telephone) limit 1), dossier_id = null
    where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id = any (cs) or w.dossier_id = any (ds));
  get diagnostics relies = row_count;
  perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);

  -- L'assistant : ses fils et sa mémoire. Les fichiers d'un autre fil qui la cite sont peut-être ceux d'un autre client : ils restent, et l'aperçu les compte.
  if motif is not null then
    select count(*) into n from agent_fichiers f where f.conversation_id <> all (fils) and (not rejeu or f.cree_le <= avant) and f.conversation_id in (
      select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.titre ~ motif or a.apercu ~ motif or exists (select 1 from agent_messages m where m.conversation_id = a.id and eff_plat(m.contenu::text) ~ motif)));
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'agent_fichiers', 'n', n, 'raison', 'fil_cite'); end if;
  end if;
  delete from agent_fichiers f where f.conversation_id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_fichiers', n);
  delete from agent_apprentissages where whatsapp_conversation_id = any (vs) or carte_id in (select id from agent_cartes where conversation_id = any (fils));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_apprentissages', n);
  delete from agent_memoire where client_id = any (cs) or conversation_id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire', n);
  delete from agent_memoire_journal where client_id = any (cs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire_journal', n);
  select count(*) into n from agent_messages where conversation_id = any (fils); efface := efface || jsonb_build_object('agent_messages', n);
  delete from agent_conversations where id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_conversations', n);

  -- WhatsApp. Les événements bruts d'abord : un événement encore à traiter ne doit pas recréer la conversation avec un ancien message.
  delete from whatsapp_evenements v where v.organisation_id is not distinct from p_org and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or exists (select 1 from unnest(tels) t where meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,from}'))) or meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,to}'))))
    or exists (select 1 from unnest(ids_wa) b where position(b in v.brut::text) > 0));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', n);
  -- Événement reçu avant le rattachement des numéros (migration 233) : sans organisation. Le sien seulement s'il vient d'un de ses messages ou d'un numéro de l'agence.
  delete from whatsapp_evenements v where v.organisation_id is null and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or (exists (select 1 from unnest(tels) t where eff_plat(v.brut::text) ~ eff_motif_telephone(t)) and (exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and c.numero_e164 = whatsapp_numero_evenement(v.type, v.brut))
      or (select count(*) from whatsapp_reglages) <= 1)));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', (efface ->> 'whatsapp_evenements')::integer + n);
  select count(*) into n from whatsapp_messages where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_messages', n);
  select count(*) into n from whatsapp_notes where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_notes', n);
  select count(*) into n from whatsapp_propositions where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_propositions', n);
  delete from taches where whatsapp_conversation_id = any (vs) or dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('taches', n);
  delete from notifications_evenements where organisation_id = p_org and (conversation_id = any (vs) or details::text ~ motif_ids);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications_evenements', n);
  delete from whatsapp_conversations where id = any (vs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_conversations', n);
  delete from demandes_site where id = any (ss);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('demandes_site', n);

  -- Les réponses aux questions de la comptabilité (migration 261, si elle est là) sur ses fiches : la réponse reste avec sa pièce, sinon la question reviendrait ; le motif est un
  -- texte libre, il part. La base resigne la ligne : elle porte alors le nom de qui efface.
  if to_regclass('public.comptabilite_reponses') is not null then
    execute 'update public.comptabilite_reponses set motif = '''' where motif <> '''' and entite_id in (select id from public.entites where organisation_id = $1) and split_part(cle, '':'', 2) in (select unnest($2)
      union all select n.id::text from public.reservations_nets n where n.reservation_id::text = any ($2) union all select b.id::text from public.banque_rapprochements b where b.organisation_id = $1 and (b.cible_id::text = any ($2) or b.cible_id in (select n.id from public.reservations_nets n where n.reservation_id::text = any ($2))))' using p_org, liees;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('comptabilite_reponses', n);
  end if;

  -- Les dossiers sans pièce comptable partent en entier (documents, réservations et pièces jointes avec eux).
  delete from pieces_jointes where dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('pieces_jointes', n);
  delete from partenaires_notifs_courses where reservation_id = any (rs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('partenaires_notifs_courses', n);
  select count(*) into n from reservations where dossier_id = any (ds) and dossier_id <> all (dk); efface := efface || jsonb_build_object('reservations', n);
  select count(*) into n from documents where dossier_id = any (ds) and id <> all (docs_gardes); efface := efface || jsonb_build_object('documents', n);
  delete from dossiers where id = any (ds) and id <> all (dk);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('dossiers', n);

  -- Les autres sont réduits à ce que la comptabilité demande.
  if cardinality(dk) > 0 then
    update documents d set contenu = d.contenu || jsonb_build_object('client_fige', (select jsonb_build_object('civilite', c.civilite, 'prenom', c.prenom, 'nom', c.nom, 'adresse', c.adresse) from clients c join dossiers x on x.client_id = c.id where x.id = d.dossier_id))
      where d.id = any (docs_gardes) and not d.contenu ? 'client_fige';
    delete from documents where dossier_id = any (dk) and id <> all (docs_gardes);
    update reservations rv set lieu_pickup = '', notes = '', champs = '{}', libelle = eff_texte(rv.libelle, motif_lie, mot), reference_partenaire = eff_texte(rv.reference_partenaire, motif_lie, mot),
      details = coalesce((select jsonb_object_agg(k, v) from jsonb_each(rv.details) x(k, v) where k in ('jours', 'lignes_ids', 'options', 'personnes_du_dossier')), '{}'::jsonb)
      where rv.dossier_id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('reservations', n);
    -- Les notes de ses propres nets : tout mot de son nom, pas seulement le nom entier (colonnes de la carte, certaines arrivent avec la migration 236).
    for r in select a.attname::text nom, format_type(a.atttypid, null) ty from pg_attribute a join carte_effacement() e on e.nom_table = 'reservations_nets' and a.attname = any (e.colonnes) where a.attrelid = 'public.reservations_nets'::regclass and not a.attisdropped loop
      execute format('update reservations_nets z set %1$I = %2$s(z.%1$I, $1, $2) from reservations y where y.id = z.reservation_id and y.dossier_id = any ($3) and z.%1$I::text ~ $1', r.nom, case r.ty when 'jsonb' then 'eff_json' else 'eff_texte' end) using motif_lie, mot, dk;
    end loop;
    update paiements set note = null where dossier_id = any (dk) and note is not null;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('paiements', n);
    -- Fiche dossier (migrations 265 à 267, carte étendue par la 268) : le texte libre laissé sur un dossier gardé pour la comptabilité part ; une annulation dont le contenu est effacé ne se défait plus.
    update paiements_retires pr set note = null, motif = '' where pr.dossier_id = any (dk) and (pr.note is not null or pr.motif <> '');
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('paiements_retires', n);
    update dossiers_gardes g set motif = null where g.dossier_id = any (dk) and g.motif is not null;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('dossiers_gardes', n);
    delete from dossier_annulations_documents dd where dd.dossier_id = any (dk);
    update dossier_annulations an set motif = '', avant = '{}'::jsonb, apres = '{}'::jsonb, prevenu_le = coalesce(an.prevenu_le, now()) where an.dossier_id = any (dk) and (an.motif <> '' or an.avant <> '{}'::jsonb or an.apres <> '{}'::jsonb);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('dossier_annulations', n);
    update dossiers set notes = null, bandeau = null, champs = '{}', sans_suite_motif = null where id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('dossiers', n);
    garde := garde || jsonb_build_object('quoi', 'dossiers', 'n', cardinality(dk), 'raison', 'comptabilite');
    if cardinality(docs_gardes) > 0 then garde := garde || jsonb_build_object('quoi', 'documents', 'n', cardinality(docs_gardes), 'raison', 'facture'); end if;
    select count(*) into n from paiements where dossier_id = any (dk);
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'paiements', 'n', n, 'raison', 'comptabilite'); end if;
  end if;

  -- Les copies : corbeille, historique des documents, imports, coordonnées bancaires apprises. Une version de facture émise reste telle quelle, avec le nom qui y était imprimé.
  update documents_historique h set ligne = jsonb_set(h.ligne, '{contenu}', coalesce(h.ligne -> 'contenu', '{}'::jsonb) || jsonb_build_object('client_fige', y.c))
    from (select distinct on (z.d) z.d, jsonb_build_object('civilite', c.civilite, 'prenom', c.prenom, 'nom', c.nom, 'adresse', c.adresse) c from (select id d, client_id k from dossiers where id = any (ds)) z join clients c on c.id = z.k) y
    where h.dossier_id = y.d and historique_comptable(h.document_id, h.ligne) and jsonb_typeof(coalesce(h.ligne -> 'contenu', '{}'::jsonb)) = 'object' and not coalesce(h.ligne -> 'contenu', '{}'::jsonb) ? 'client_fige';
  -- Figer le nom sur une facture gardée vient d'en archiver une copie à l'instant même : elle n'apprend rien, elle ne compte pas.
  delete from documents_historique where dossier_id = any (dk) and archive_le = now() and document_id = any (docs_gardes);
  select count(*) into n from documents_historique where dossier_id = any (ds) and historique_comptable(document_id, ligne);
  if n > 0 then garde := garde || jsonb_build_object('quoi', 'documents_historique', 'n', n, 'raison', 'facture'); end if;
  delete from documents_historique where dossier_id = any (ds || dt) and not historique_comptable(document_id, ligne);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('documents_historique', n);
  delete from documents_nets_corbeille where document_id::text = any (liees);
  delete from corbeille where table_name = 'dossiers' and entite_id in (select id from entites where organisation_id = p_org) and ligne ->> 'id' = any ((ds || dt)::text[]);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('corbeille', n);
  delete from banque_contreparties where organisation_id = p_org and client_id = any (cs || anciens);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('banque_contreparties', n);
  update imports_lignes set valeurs = '{}', raison = '', cle = md5(gen_random_uuid()::text), cible_id = null, statut = case statut when 'cree' then 'retiree' else statut end where cible_id = any (cs || anciens);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('imports_lignes', n);

  -- La fiche : effacée, ou réduite à un numéro quand un dossier comptable la désigne encore.
  update clients c set civilite = null, prenom = null, nom = nom_vide || ' ' || left(c.id::text, 8), adresse = null, telephone = null, email = null, notes = null, champs = '{}'
    where c.id = any (cs) and (exists (select 1 from dossiers d where d.client_id = c.id) or exists (select 1 from corbeille k where k.table_name = 'dossiers' and k.ligne ->> 'client_id' = c.id::text));
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('clients', n);
  delete from clients c where c.id = any (cs) and not exists (select 1 from dossiers d where d.client_id = c.id) and not exists (select 1 from corbeille k where k.table_name = 'dossiers' and k.ligne ->> 'client_id' = c.id::text);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('clients', n);

  -- Les textes des autres : seuls son nom complet et ses coordonnées en partent.
  passe := eff_passer(p_org, crible, motif, m_prenoms, m_noms, mot, cs, avant, voyages, garder || reserves);
  remplace := (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (select k, sum(v::integer) v from (select * from jsonb_each_text(remplace) union all select * from jsonb_each_text(passe -> 'comptes')) z(k, v) group by k) y);
  -- Numéro partagé : son nom de profil était resté sur la conversation de l'autre. Le nom de l'autre fiche le remplace (posé par une personne, migration 70).
  if cardinality(tels_partages) > 0 then
    if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
    update whatsapp_conversations w set nom = (select btrim(coalesce(c.prenom, '') || ' ' || c.nom) from clients c where c.id = w.client_id)
      where w.organisation_id = p_org and w.id <> all (vs) and exists (select 1 from unnest(tels_partages) t where meme_telephone(t, w.telephone)) and eff_mots(w.nom) in (select eff_mots(d) from unnest(dits || noms) d);
    perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);
  end if;
  if motif_ids is not null then
    delete from notifications where organisation_id = p_org and concat_ws(' ', lien, donnees::text, cle_unique, cle_groupe) ~ motif_ids;
    get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications', n);
  end if;
  -- Le journal en dernier : les lignes que cet effacement vient d'écrire y passent aussi.
  update journal j set libelle = y.libelle, details = y.details
    from (select k.id, case when k.table_name in ('dossiers', 'documents', 'paiements', 'reservations_nets') then eff_texte(k.libelle, motif_lie, mot) else mot end libelle, eff_details(k.details) details from journal k
      where k.cible = any (liees) and (k.entite_id in (select id from entites where organisation_id = p_org) or k.organisation_id = p_org)) y
    where y.id = j.id and (j.libelle, j.details) is distinct from (y.libelle, y.details);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('journal', coalesce((remplace ->> 'journal')::integer, 0) + n);

  -- Le contrôle : tout relire. Ce qui reste est gardé pour une raison connue, ou c'est une ligne d'un autre qui la cite.
  for r in select * from eff_balayer(p_org, crible, regle, exacte, docs_gardes, avant) loop
    if r.raison is not null then
      -- Ses propres factures et leurs versions sont déjà comptées plus haut.
      if r.t <> 'documents_historique' then garde := garde || jsonb_build_object('quoi', case when r.t = 'documents' then 'documents_autres' else r.t end, 'n', cardinality(r.cles), 'raison', r.raison); end if;
    elsif not exists (select 1 from carte_effacement() c where c.nom_table = r.t) then laisses := laisses || jsonb_build_object(r.t, cardinality(r.cles));
    elsif r.t = 'journal' then
      -- Une copie : elle se nettoie sans question, sauf si la ligne qu'elle raconte a été gardée exprès.
      a_retirer := jsonb_set(a_retirer, '{journal}', (select coalesce(jsonb_agg(j.id::text), '[]'::jsonb) from journal j where j.id = any (r.cles::bigint[]) and not exists (select 1 from unnest(garder) g where g = j.table_name || ':' || j.cible)));
    else
      -- « Marie-Sue Leeman » contient « Sue Leeman » sans être elle : le contrôle, qui ignore les traits d'union, la voit ; elle se montre, décochée.
      composes := eff_composes(p_org, r.t, r.cles, motif_compose, regle, exacte);
      for r2 in select m from jsonb_array_elements(eff_phrases(p_org, r.t, r.cles, motif_mots, voyages, 2147483647)) m loop
        avis := case when r2.m ? 'voyage' then 'voyage' when r2.m ->> 'cle' = any (reserves) then 'numero' when r2.m ->> 'cle' = any (composes) then 'nom_seul' else 'sur' end;
        if avis = 'voyage' then n_voyage := n_voyage + 1; elsif avis = 'numero' then n_numero := n_numero + 1; elsif avis = 'nom_seul' then n_seul := n_seul + 1; else n_sur := n_sur + 1; end if;
        if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array((r2.m - 'voyage') || jsonb_build_object('avis', avis)
          -- À qui est la demande : sans ce nom, personne ne peut trancher.
          || case when avis = 'numero' then (select jsonb_build_object('extrait', btrim(concat_ws(' ', d.nom, d.telephone))) from demandes_site d where 'demandes_site:' || d.id = r2.m ->> 'cle') else '{}'::jsonb end); end if;
        if (avis <> 'sur' and r2.m ->> 'cle' = any (retirer)) or (avis = 'sur' and not r2.m ->> 'cle' = any (garder)) then
          a_retirer := jsonb_set(a_retirer, array[r.t], coalesce(a_retirer -> r.t, '[]'::jsonb) || to_jsonb(substr(r2.m ->> 'cle', length(r.t) + 2)));
        else n_gardees := n_gardees + 1;
        end if;
      end loop;
    end if;
  end loop;
  -- Son nom de famille seul (« Mme Quartefeuille ») est peut-être celui d'un proche. Collé, coupé ou écrit autrement, c'est sans doute elle. Jamais retiré sans un choix,
  -- toujours compté, et montré quand le texte n'est pas celui d'un collègue.
  for r in select * from eff_chercher(p_org, eff_crible(familles || dits, '{}'), large, collee, cs || docs_gardes, avant) loop
    -- Une ligne du journal sur une ligne déjà listée suivra sa décision.
    if r.t = 'journal' then r.cles := array(select j.id::text from journal j where j.id = any (r.cles::bigint[]) and j.cible <> all (vus)); else vus := vus || r.cles; end if;
    for r2 in select m, substr(m ->> 'cle', length(r.t) + 2) = any (r.collees) proche from jsonb_array_elements(eff_phrases(p_org, r.t, array(select k from unnest(r.cles) k where not mentions @> jsonb_build_array(jsonb_build_object('cle', r.t || ':' || k)) and not coalesce(a_retirer -> r.t, '[]'::jsonb) ? k), motif_mots, '{}', 2147483647)) m loop
      if r2.proche then n_collee := n_collee + 1; else n_seul := n_seul + 1; end if;
      if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array((r2.m - 'voyage') || jsonb_build_object('avis', case when r2.proche then 'proche' else 'nom_seul' end)); end if;
      if r2.m ->> 'cle' = any (retirer) then a_retirer := jsonb_set(a_retirer, array[r.t], coalesce(a_retirer -> r.t, '[]'::jsonb) || to_jsonb(substr(r2.m ->> 'cle', length(r.t) + 2)));
      else n_gardees := n_gardees + 1;
      end if;
    end loop;
  end loop;
  -- Un nom qui n'est pas celui d'une fiche attend un oui : combien de lignes le portent, et lesquelles.
  foreach un_nom in array attente loop
    liste := '[]'; n := 0;
    for r in select * from eff_chercher(p_org, eff_crible(array[un_nom], '{}'), eff_regle_sure(array[un_nom, eff_inverse(un_nom)], '{}'), null, cs || docs_gardes, avant) loop
      continue when r.t = 'journal';
      n := n + cardinality(r.cles);
      liste := liste || eff_phrases(p_org, r.t, r.cles, eff_motif_nom(un_nom) || '|' || eff_motif_nom(eff_inverse(un_nom)), '{}', case when eff_montrable(r.t) then least(5, 20 - jsonb_array_length(liste)) else 0 end);
    end loop;
    candidats := candidats || jsonb_build_object('nom', un_nom, 'n', n, 'extraits', liste);
  end loop;

  -- Un ancien numéro ou une ancienne adresse : de même.
  foreach un_nom in array a_part loop
    liste := '[]'; n := 0;
    for r in select * from eff_chercher(p_org, eff_crible(case when un_nom ~ '@' then array[un_nom] else '{}' end, case when un_nom ~ '@' then '{}' else array[un_nom] end), case when un_nom ~ '@' then replace(eff_mots(un_nom), ' ', ' ?') else eff_regle_sure('{}', array[un_nom]) end, null, cs || docs_gardes, avant) loop
      continue when r.t = 'journal';
      n := n + cardinality(r.cles);
      liste := liste || eff_phrases(p_org, r.t, r.cles, case when un_nom ~ '@' then eff_motif_exact(un_nom) else eff_telephone_souple(un_nom) end, '{}', case when eff_montrable(r.t) then least(5, 20 - jsonb_array_length(liste)) else 0 end);
    end loop;
    candidats := candidats || jsonb_build_object('nom', un_nom, 'ancien', true, 'n', n, 'extraits', liste);
  end loop;

  -- Un fichier à son nom entier, dans un dossier supprimé avant la 248 : rien ne dit à qui était le dossier. La clé ne porte pas le nom, elle va au registre.
  for r in select o.name chemin, md5('pieces/' || o.name) c from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org) and regle is not null and eff_touche(case when motif_compose is null then substr(o.name, 75) else regexp_replace(regexp_replace(regexp_replace(substr(o.name, 75), '(passe?ports?|visas?|billets?|tickets?|photos?|scans?|copies?|copy|cartes?|card|contrats?|factures?|vouchers?|devis|permis)[ _‐‑-]+', '', 'gi'), '[ _‐‑-]+(passe?ports?|visas?|billets?|tickets?|photos?|scans?|copies?|copy|cartes?|card|contrats?|factures?|vouchers?|devis|permis)(?![[:alpha:]])', '', 'gi'), motif_compose, ' ¤ ', 'g') end, regle, null)
        and dossier_disparu(split_part(o.name, '/', 2), case when rejeu then avant else 'infinity' end)
      and not exists (select 1 from dossiers_disparus x where x.dossier_id::text = split_part(o.name, '/', 2) and x.client_id is not null) and not exists (select 1 from fichiers_a_effacer f where f.seau = 'pieces' and f.chemin = o.name) order by o.name
  loop
    n_fichier := n_fichier + 1;
    if jsonb_array_length(mentions) < 100 then mentions := mentions || jsonb_build_array(jsonb_build_object('cle', 'fichier:' || r.c, 'table', 'pieces_jointes', 'extrait', substr(r.chemin, 75), 'avis', 'fichier')); end if;
    if 'fichier:' || r.c = any (retirer) then
      insert into fichiers_a_effacer (organisation_id, seau, chemin) values (p_org, 'pieces', r.chemin) on conflict do nothing;
      n_retirees := n_retirees + 1; fichiers_choisis := fichiers_choisis + 1;
    else n_gardees := n_gardees + 1;
    end if;
  end loop;

  -- Les décisions, puis une dernière lecture des tables touchées : ce qui résiste est dit.
  if a_retirer <> '{}'::jsonb then
    a_retirer := jsonb_set(a_retirer, '{journal}', (select coalesce(jsonb_agg(distinct y), '[]'::jsonb) from (select jsonb_array_elements_text(coalesce(a_retirer -> 'journal', '[]'::jsonb)) y union select j.id::text from journal j
      where j.cible in (select jsonb_array_elements_text(v) from jsonb_each(a_retirer) z(k, v) where k <> 'journal') and (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org))) z));
  end if;
  for r in select k t, array(select jsonb_array_elements_text(v)) cles from jsonb_each(a_retirer) z(k, v) loop
    n := eff_retirer(p_org, r.t, r.cles, motif_mots, m_prenoms, m_noms, mot, nullif(concat_ws('|', regle, large), ''), exacte);
    if r.t <> 'journal' or exists (select 1 from unnest(r.cles) k where 'journal:' || k = any (retirer)) then n_retirees := n_retirees + case when r.t = 'journal' then (select count(*)::integer from unnest(r.cles) k where 'journal:' || k = any (retirer)) else n end; end if;
  end loop;
  if a_retirer <> '{}'::jsonb then
    for r in select b.t, (select count(*) from unnest(b.cles) k where a_retirer -> b.t ? k) reste from eff_balayer(p_org, crible, regle, exacte, docs_gardes, avant, array(select jsonb_object_keys(a_retirer))) b where b.raison is null loop
      if r.reste > 0 then laisses := laisses || jsonb_build_object(r.t, r.reste); end if;
    end loop;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'nom', nom_affiche, 'entreprises', coalesce(entreprises, '[]'::jsonb), 'dossiers_effaces', coalesce(refs_supprimes, '[]'::jsonb), 'dossiers_gardes', coalesce(refs_gardes, '[]'::jsonb),
    'efface', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(efface) z(k, v) where v <> '0'::jsonb),
    'remplace', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(remplace) z(k, v) where v <> '0'::jsonb),
    'garde', garde, 'argent', ouvert, 'dossiers_supprimes', supprimes, 'documents_supprimes', seules, 'fichiers', fichiers, 'homonymes', homonymes, 'ecartes', ecartes, 'extraits', passe -> 'extraits', 'candidats', candidats, 'anciennes', cardinality(anciens), 'conversations', qui_wa,
    'mentions', mentions, 'mentions_n', jsonb_build_object('sur', n_sur, 'voyage', n_voyage, 'numero', n_numero, 'proche', n_collee, 'nom_seul', n_seul, 'fichier', n_fichier),
    -- Ce qui dépend des choix : hors du jeton, pour que cocher une ligne ne périme pas l'aperçu.
    'decisions', jsonb_build_object('retirees', n_retirees, 'gardees', n_gardees, 'laisses', laisses, 'fichiers_choisis', fichiers_choisis),
    'cherches', to_jsonb(array(select distinct y from unnest(dits || noms || mails || tels) y order by 1)), 'numeros_partages', cardinality(tels_partages), 'conversations_gardees', relies,
    'cibles', to_jsonb(array(select distinct y from unnest(cs || anciens || vs || ss) y order by 1)), 'distincts', to_jsonb(distincts), 'noms_de', to_jsonb(array(select distinct y from unnest(noms_de) y where y is not null order by 1)), 'vieux_de', vieux_de));
end
$$;
revoke all on function effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, jsonb, effacements) from public, anon, authenticated;

commit;
