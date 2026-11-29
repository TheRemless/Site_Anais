-- Retour en arrière de la migration 134 : whatsapp_nuit_motif reprend sa version de la migration 132 (le message de nuit part aussi aux
-- personnes déjà connues).
begin;

create or replace function whatsapp_nuit_motif(p_conversation uuid, p_quand timestamptz, out motif text, out nuit date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c record;
  r record;
begin
  select w.id, w.organisation_id, w.telephone, w.reponses, w.type_contact, w.partenaire_id into c from whatsapp_conversations w where w.id = p_conversation;
  if c.id is null then motif := 'conversation'; return; end if;
  if c.telephone is null then motif := 'sans_numero'; return; end if;
  -- Contact personnel (reponses = 'jamais', migration 60), partenaire ou apporteur (migrations 68 et 110), fiche partenaire.
  if c.reponses = 'jamais' then motif := 'personnel'; return; end if;
  if coalesce(c.type_contact, 'client') <> 'client' or c.partenaire_id is not null then motif := 'pas_client'; return; end if;
  if c.type_contact is null and whatsapp_numero_partenaire(c.organisation_id, c.telephone) then motif := 'pas_client'; return; end if;
  select x.nuit_active, x.nuit_debut, x.nuit_fin, x.numero into r from whatsapp_reglages x where x.organisation_id = c.organisation_id;
  if r.nuit_active is null or not r.nuit_active then motif := 'coupe'; return; end if;
  if r.numero is null then motif := 'numero_inconnu'; return; end if;
  nuit := whatsapp_nuit_cle(p_quand, r.nuit_debut, r.nuit_fin);
  if nuit is null then motif := 'jour'; return; end if;
  -- Le message est de cette nuit, et c'est encore cette nuit : un message de 05:59 rangé à 06:01 n'appelle aucune réponse.
  if nuit is distinct from whatsapp_nuit_cle(now(), r.nuit_debut, r.nuit_fin) then motif := 'nuit_finie'; return; end if;
  -- L'équipe a déjà écrit depuis le début de la nuit (app ou Gestion ; un envoi en échec n'est pas une réponse).
  if exists (select 1 from whatsapp_messages s where s.conversation_id = c.id and s.sens = 'sortant' and s.automatique is null
      and coalesce(s.statut_envoi, '') <> 'echec' and s.envoye_le >= ((nuit + r.nuit_debut) at time zone 'Asia/Bangkok')) then
    motif := 'deja_repondu'; return;
  end if;
end
$$;

commit;
