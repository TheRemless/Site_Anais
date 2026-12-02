-- Gestion : migration 205 (01.12.2026), module Banque, 6 sur 7 : rapprochements et questions de l'IA.
-- Règle de Jérémy : l'IA propose, la personne valide d'un clic, l'IA n'écrit jamais seule.
--   * banque_rapprochements : un lien entre un mouvement et ce qui l'explique, pour une part de son montant. Plusieurs à plusieurs : un dépôt
--     d'espèces couvre plusieurs paiements de plusieurs dossiers (plusieurs lignes, même mouvement), un paiement peut être payé en deux
--     virements (plusieurs lignes, même cible). Les lignes d'une même proposition partagent un « lot » et se valident ensemble.
--     cible : paiement (paiements.id), net (reservations_nets.id : un net payé à un partenaire), commission (reservations_nets.id :
--     commission reçue d'un partenaire), depense (banque_depenses.id, créée à la validation si la proposition n'en désigne pas),
--     salaire (fiche de la session « salaires », cible_id vide ici : le lien se fait de leur côté par mouvement_bancaire_id), transfert
--     (entre comptes de l'entreprise), apport (versement de l'associée sans paiement en espèces correspondant, décision du 01.12.2026),
--     autre. Les cibles d'une autre entreprise de l'organisation sont permises (décision du 01.12.2026) ;
--     origine : regle (frais rattachés à un virement), contrepartie (compte déjà connu), ia (fonction « banque »), personne ;
--     statut : propose, valide, refuse. Une proposition refusée reste, pour que l'IA ne la refasse pas ;
--   * banque_questions : ce que l'IA demande quand elle ne peut pas trancher, posé dans l'écran d'import, avec des choix et la réponse.
-- Écriture : la fonction « banque » (propositions, questions), les fonctions de la migration 206 (valider, refuser, répondre, classer).
-- Rejouable. Retour : retour-205-banque-rapprochements.sql.
begin;

create table if not exists banque_rapprochements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  mouvement_id uuid not null references banque_mouvements (id) on delete cascade,
  lot uuid not null,
  cible text not null check (cible in ('paiement', 'net', 'commission', 'depense', 'salaire', 'transfert', 'apport', 'autre')),
  cible_id uuid,
  cible_entite_id uuid references entites (id) on delete set null,
  montant numeric(14, 2) not null check (montant > 0),
  categorie text not null default '' check (length(categorie) <= 40),
  libelle text not null default '' check (length(libelle) <= 200),
  apprendre jsonb not null default '{}' check (jsonb_typeof(apprendre) = 'object' and pg_column_size(apprendre) <= 1024),
  origine text not null check (origine in ('regle', 'contrepartie', 'ia', 'personne')),
  confiance smallint check (confiance between 0 and 100),
  raison text not null default '' check (length(raison) <= 500),
  statut text not null default 'propose' check (statut in ('propose', 'valide', 'refuse')),
  propose_le timestamptz not null default now(),
  decide_le timestamptz,
  decide_par uuid,
  check (cible not in ('paiement', 'net', 'commission') or cible_id is not null)
);
create index if not exists banque_rapprochements_mouvement on banque_rapprochements (mouvement_id, statut);
create index if not exists banque_rapprochements_lot on banque_rapprochements (lot);
create index if not exists banque_rapprochements_cible on banque_rapprochements (cible, cible_id) where cible_id is not null;
-- Une même cible n'est validée qu'une fois par mouvement.
create unique index if not exists banque_rapprochements_unique on banque_rapprochements (mouvement_id, cible, cible_id) where statut = 'valide' and cible_id is not null;

create table if not exists banque_questions (
  id uuid primary key default gen_random_uuid(),
  cree_le timestamptz not null default now(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  import_id uuid not null references banque_imports (id) on delete cascade,
  mouvements uuid[] not null check (cardinality(mouvements) between 1 and 50),
  question text not null check (length(question) between 3 and 600),
  choix jsonb not null default '[]' check (jsonb_typeof(choix) = 'array' and jsonb_array_length(choix) <= 6 and pg_column_size(choix) <= 4096),
  statut text not null default 'ouverte' check (statut in ('ouverte', 'repondue', 'close')),
  reponse text not null default '' check (length(reponse) <= 600),
  repondu_le timestamptz,
  repondu_par uuid
);
create index if not exists banque_questions_import on banque_questions (import_id, statut);

alter table banque_rapprochements enable row level security;
alter table banque_questions enable row level security;
revoke all on banque_rapprochements, banque_questions from anon, authenticated;
-- Libellé et raison nomment la cible (client, dossier, partenaire) : pas lisibles en direct. L'écran les lit par
-- banque_rapprochements_import(), qui les masque à qui n'a pas le droit de voir la cible (décision de Jérémy du 01.12.2026).
grant select (id, organisation_id, entite_id, mouvement_id, lot, cible, cible_id, cible_entite_id, montant, categorie, apprendre, origine, confiance, statut, propose_le, decide_le, decide_par) on banque_rapprochements to authenticated;
grant select on banque_questions to authenticated;

drop policy if exists "banque : lire les rapprochements" on banque_rapprochements;
create policy "banque : lire les rapprochements" on banque_rapprochements for select to authenticated using (banque_peut(entite_id, 'banque.voir'));
-- Les questions de l'IA peuvent citer un client ou un partenaire : elles ne se lisent qu'avec « banque.rapprocher » (qui y répond) et
-- « finances.voir » dans l'entreprise du compte (décision de masquage du 01.12.2026).
drop policy if exists "banque : lire les questions" on banque_questions;
create policy "banque : lire les questions" on banque_questions for select to authenticated
  using (banque_peut(entite_id, 'banque.rapprocher') and a_permission(entite_id, 'finances.voir'));

-- Les rapprochements d'un import, pour l'écran. Lecture : « banque.voir » sur l'entreprise de l'import. Libellé et raison ne sont rendus
-- qu'à qui voit la cible : « finances.voir » pour un paiement client, « partenaires.nets » pour un net ou une commission, dans
-- l'entreprise de la cible ; les autres sortes (dépense, salaire, apport, transfert, autre) ne nomment ni client ni partenaire.
-- Sinon, le libellé devient la sorte seule (l'écran affiche « Paiement client ») et la raison disparaît.
-- La migration 213 remplace cette fonction pour masquer les salaires : une fois la 213 en place, rejouer la 205 ne l'écrase pas.
do $garde$
begin
  if to_regprocedure('public.banque_mouvements_masques()') is not null then return; end if;
  execute $fonction$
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
  $fonction$;
end $garde$;
revoke all on function banque_rapprochements_import(uuid) from public, anon;
grant execute on function banque_rapprochements_import(uuid) to authenticated;

-- Usages du journal de l'assistant : 'banque' (rapprochement) et 'banque_pdf' (lecture d'un relevé PDF). La liste existante est relue dans
-- la contrainte en place (des migrations ont pu en ajouter) et complétée, sans rien retirer.
do $$
declare
  def text;
  valeurs text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'assistant_journal_usage_check' and conrelid = 'assistant_journal'::regclass;
  if def is null then return; end if;
  -- Les valeurs écrites entre apostrophes, sous les deux formes que rend Postgres : ARRAY['a'::text, …] ou '{a,b}'::text[].
  select array_agg(distinct v) into valeurs
    from regexp_matches(def, '''([^'']*)''', 'g') m, regexp_split_to_table(m[1], '[{},]') v where v ~ '^[a-z_]+$' and v <> 'text';
  valeurs := array(select distinct x from unnest(coalesce(valeurs, '{}') || array['banque', 'banque_pdf']) x order by x);
  alter table assistant_journal drop constraint assistant_journal_usage_check;
  execute format('alter table assistant_journal add constraint assistant_journal_usage_check check (usage in (%s))', (select string_agg(quote_literal(x), ', ') from unnest(valeurs) x));
end $$;

-- Plafond du mois pour la fonction « banque » (clé de service seulement) : la dépense de l'IA depuis p_debut (début du mois, calculé par la
-- fonction), le plafond réglé (assistant_budget, 50 $ sans réglage) et les appels de la personne à l'IA de la Banque depuis 24 heures.
-- Point de jonction avec le lot L9 (quota par organisation) : il remplacera cette lecture par sa réservation.
create or replace function banque_budget(p_user uuid, p_debut timestamptz) returns json
language sql stable security definer set search_path = public, pg_temp as $$
  select json_build_object(
    'cout_mois', (select coalesce(sum(cout_estime_usd), 0) from assistant_journal where cree_le >= p_debut),
    'plafond', (select plafond_mois_usd from assistant_budget limit 1),
    'appels_jour', (select count(*) from assistant_journal where user_id = p_user and usage in ('banque', 'banque_pdf') and cree_le >= now() - interval '24 hours')
  )
$$;
revoke all on function banque_budget(uuid, timestamptz) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function banque_budget(uuid, timestamptz) to service_role';
  end if;
end $$;

commit;
