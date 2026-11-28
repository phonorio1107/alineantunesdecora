-- SÓ LEITURA: não muda nada. Mostra tudo o que foi criado para um cliente, em ordem, e por quem.
-- Troque o nome entre % % e clique em Run. Copie o resultado (ou um print) e mande ao Claude.
with cli as (
  select id, nome from public.clientes where nome ilike '%luis fernando%' or nome ilike '%luís fernando%'
), ev as (
  select e.* from public.eventos e join cli on cli.id = e.cliente_id
)
select * from (
  select 'cliente' as o_que, c.nome as titulo, null::text as detalhe, null::numeric as valor,
         c.criado_em, u.email as quem, case when c.excluido_em is not null then 'apagado' end as situacao
  from public.clientes c join cli on cli.id = c.id left join auth.users u on u.id = c.criado_por
  union all
  select 'venda', e.titulo, e.status::text || ' · evento ' || to_char(e.data_evento, 'DD/MM/YYYY'), e.valor_fechado,
         e.criado_em, u.email, case when e.excluido_em is not null then 'apagada' end
  from ev e left join auth.users u on u.id = e.criado_por
  union all
  select 'contrato', k.numero || ' V.' || k.versao, e.titulo, (k.dados -> 'totais' ->> 'total')::numeric,
         k.criado_em, u.email,
         concat_ws(' · ', case when k.cancelado_em is not null then 'cancelado' end, case when k.assinado_em is not null then 'assinado' end, case when k.excluido_em is not null then 'apagado' end)
  from public.contratos k join ev e on e.id = k.evento_id left join auth.users u on u.id = k.criado_por
  union all
  select 'conta ' || l.tipo::text, coalesce(l.descricao, '—'), 'vence ' || to_char(l.data_vencimento, 'DD/MM/YYYY') || coalesce(' · pago ' || to_char(l.data_pagamento, 'DD/MM/YYYY'), ''), l.valor,
         l.criado_em, u.email, case when l.excluido_em is not null then 'apagada' end
  from public.lancamentos l join ev e on e.id = l.evento_id left join auth.users u on u.id = l.criado_por
) t
order by criado_em;
