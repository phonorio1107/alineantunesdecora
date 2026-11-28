-- PASSO 1 (SÓ LEITURA): vendas com contrato, todas as versões canceladas, e contas ainda em aberto.
-- É o que acontecia antes de 28/11/2026: "Cancelar" no contrato não cancelava a venda nem as contas.
-- Vendas com alguma versão valendo (ex.: Luis Fernando, V.13) NÃO aparecem.
select e.titulo as venda, c.nome as cliente, to_char(e.data_evento, 'DD/MM/YYYY') as data_evento, e.status::text as situacao,
       (select max(k.versao) from public.contratos k where k.evento_id = e.id) as ultima_versao,
       (select count(*) from public.lancamentos l where l.evento_id = e.id and l.excluido_em is null and l.data_pagamento is null) as contas_em_aberto,
       (select coalesce(sum(l.valor) filter (where l.tipo = 'entrada'), 0) from public.lancamentos l where l.evento_id = e.id and l.excluido_em is null and l.data_pagamento is null) as a_receber,
       (select coalesce(sum(l.valor) filter (where l.tipo = 'saida'), 0) from public.lancamentos l where l.evento_id = e.id and l.excluido_em is null and l.data_pagamento is null) as a_pagar
from public.eventos e
left join public.clientes c on c.id = e.cliente_id
where e.excluido_em is null and e.status::text <> 'cancelado'
  and exists (select 1 from public.contratos k where k.evento_id = e.id and k.excluido_em is null)
  and not exists (select 1 from public.contratos k where k.evento_id = e.id and k.excluido_em is null and k.cancelado_em is null)
order by e.data_evento;
