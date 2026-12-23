-- =============================================================================
-- Aline Antunes Decora · 23/12/2026: desconto ao fechar a venda
-- Cole no SQL Editor do Supabase e clique em Run. Roda uma vez só. Não apaga nem muda nenhum dado.
-- =============================================================================

begin;

alter table public.eventos
  add column desconto numeric(12, 2) not null default 0 check (desconto >= 0),
  add column desconto_percentual numeric(5, 2) check (desconto_percentual > 0 and desconto_percentual < 100);
comment on column public.eventos.desconto is 'Desconto dado ao fechar a venda, em R$ (o valor fechado já está com o desconto).';
comment on column public.eventos.desconto_percentual is 'Percentual do desconto, só para mostrar no contrato.';

insert into controle.migracoes (nome, como) values ('20261223090000_desconto_na_venda.sql', 'sql editor')
on conflict (nome) do nothing;

commit;
