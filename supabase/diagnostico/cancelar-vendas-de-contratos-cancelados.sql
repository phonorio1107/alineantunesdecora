-- PASSO 2 (MUDA DADOS): cancela as vendas da lista do passo 1. As contas em aberto delas saem do caixa
-- (as já pagas ficam). Dá para desfazer: na venda, Situação → Confirmado traz as contas de volta.
-- Só rode se TODAS as vendas da lista do passo 1 são mesmo desistências.
begin;
update public.eventos e set status = 'cancelado'
where e.excluido_em is null and e.status::text <> 'cancelado'
  and exists (select 1 from public.contratos k where k.evento_id = e.id and k.excluido_em is null)
  and not exists (select 1 from public.contratos k where k.evento_id = e.id and k.excluido_em is null and k.cancelado_em is null);
commit;
