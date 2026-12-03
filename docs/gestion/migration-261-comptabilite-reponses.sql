-- Gestion : migration 261 (03.12.2026), les réponses aux questions de la comptabilité.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (ajout seulement). Idempotente. Suppose la migration 205.
-- Retour : retour-261-comptabilite-reponses.sql.
--
-- L'écran Comptabilité demande pourquoi une commission, un paiement ou un net noté par virement n'est rattaché à aucun mouvement de la banque
-- (controles-compta-calc.mjs). Deux réponses n'écrivent rien sur la fiche et doivent quand même se garder, sinon la question revient à chaque ouverture :
--   * « normal »   : c'est normal, avec un motif ;
--   * « attendre » : pas encore, la question revient après `jusqua`.
-- Une ligne par fiche (`cle` : commission, net ou paiement, et l'identifiant de la ligne). `empreinte` : ce que disait la fiche au moment de la réponse
-- (montants, date, moyen, part rattachée en banque). L'outil ne tient compte de la réponse que si la fiche dit encore la même chose.
-- Aucune table existante ne convient : banque_questions porte les questions de l'IA sur les mouvements d'UN relevé, jamais sur une fiche.
--
-- Étanchéité : `entite_id` est l'entreprise de la FICHE. Les politiques le vérifient en lisant la fiche avec les droits de la personne (les politiques de
-- reservations_nets et de paiements s'appliquent dans la sous-requête) : une réponse ne peut ni se lire ni s'écrire sans voir la fiche, ni se ranger sous une
-- autre entreprise qu'elle. Écrire demande en plus « dossiers.ecrire ». Aucune fonction.
begin;

create table if not exists comptabilite_reponses (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  cle text not null check (cle ~ '^(commission|net|paiement):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  empreinte text not null check (length(empreinte) between 1 and 200),
  reponse text not null check (reponse in ('normal', 'attendre')),
  jusqua date,
  motif text not null default '' check (length(motif) <= 300),
  cree_le timestamptz not null default now(),
  cree_par uuid,
  constraint comptabilite_reponses_jusqua check ((reponse = 'attendre') = (jusqua is not null)),
  constraint comptabilite_reponses_fiche unique (entite_id, cle)
);

-- Qui a répondu et quand : écrit par la base, jamais par le navigateur.
create or replace function comptabilite_reponse_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.cree_le := now();
  new.cree_par := auth.uid();
  return new;
end
$$;
revoke all on function comptabilite_reponse_signer() from public, anon, authenticated;
drop trigger if exists signer on comptabilite_reponses;
create trigger signer before insert or update on comptabilite_reponses for each row execute function comptabilite_reponse_signer();

alter table comptabilite_reponses enable row level security;
revoke all on comptabilite_reponses from anon, authenticated;
grant select, insert, update, delete on comptabilite_reponses to authenticated;

drop policy if exists "lire les réponses de la comptabilité" on comptabilite_reponses;
create policy "lire les réponses de la comptabilité" on comptabilite_reponses for select to authenticated using (
  case split_part(cle, ':', 1)
    when 'paiement' then exists (select 1 from paiements p where p.id = split_part(cle, ':', 2)::uuid and p.entite_id = comptabilite_reponses.entite_id)
    else exists (select 1 from reservations_nets n where n.id = split_part(cle, ':', 2)::uuid and n.entite_id = comptabilite_reponses.entite_id)
  end
);
drop policy if exists "répondre aux questions de la comptabilité" on comptabilite_reponses;
create policy "répondre aux questions de la comptabilité" on comptabilite_reponses for all to authenticated using (
  a_permission(entite_id, 'dossiers.ecrire') and case split_part(cle, ':', 1)
    when 'paiement' then exists (select 1 from paiements p where p.id = split_part(cle, ':', 2)::uuid and p.entite_id = comptabilite_reponses.entite_id)
    else exists (select 1 from reservations_nets n where n.id = split_part(cle, ':', 2)::uuid and n.entite_id = comptabilite_reponses.entite_id)
  end
) with check (
  a_permission(entite_id, 'dossiers.ecrire') and case split_part(cle, ':', 1)
    when 'paiement' then exists (select 1 from paiements p where p.id = split_part(cle, ':', 2)::uuid and p.entite_id = comptabilite_reponses.entite_id)
    else exists (select 1 from reservations_nets n where n.id = split_part(cle, ':', 2)::uuid and n.entite_id = comptabilite_reponses.entite_id)
  end
);

commit;
