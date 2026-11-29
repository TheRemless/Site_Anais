-- Migration 160 (lot L4, fuite relevée par le garde-fou G3 de la PR 379, 29.11.2026) : organisation_de(e) ne répond plus qu'à qui voit l'organisation de l'entreprise.
-- Depuis la migration 42, tout compte connecté apprenait à quelle organisation appartient n'importe quelle entreprise dont il connaît
-- l'identifiant. Désormais, pour un compte (rôle authenticated ou anon) : son organisation, ou toutes pour l'éditeur ; pour une
-- entreprise d'une autre organisation, la même réponse que pour un identifiant inconnu (null). La clé de service, pg_cron et le
-- propriétaire gardent la réponse complète. Le contrôle est organisation_visible() (migration 157) ; dans une fonction security definer
-- il lit toujours l'appelant, donc les 26 fonctions et la politique qui appellent organisation_de() gardent leur résultat pour leur
-- propre organisation (verif-organisation-etanche.mjs). Mêmes droits qu'avant (create or replace les garde), même signature.
-- Ordre de mise en ligne : 157, puis 160. Rejouable sans effet. Retour : retour-160-organisation-de.sql (avant retour-157).
begin;

do $$
begin
  if to_regprocedure('public.organisation_visible(uuid)') is null then
    raise exception 'Migration 160 refusée : organisation_visible(uuid) est absente. Appliquer d''abord la migration 157.';
  end if;
end $$;

create or replace function organisation_de(e uuid) returns uuid language sql stable security definer set search_path = public as $$
  select x.organisation_id from entites x where x.id = e and organisation_visible(x.organisation_id)
$$;

commit;
