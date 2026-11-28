-- =============================================================================
-- Aline Antunes Decora · 28/11/2026: novos tipos de evento "Festa" e "Natalina"
-- Cole no SQL Editor do Supabase e clique em Run. Não apaga nem muda nenhum dado.
-- =============================================================================

begin;

alter type public.tipo_evento add value if not exists 'festa' before 'outro';
alter type public.tipo_evento add value if not exists 'natalina' before 'outro';

insert into controle.migracoes (nome, como) values ('20261128100000_tipos_festa_natalina.sql', 'sql editor')
on conflict (nome) do nothing;

commit;
