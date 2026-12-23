-- Desconto ao fechar a venda (pedido de 23/12/2026). A Aline digita o percentual; o sistema calcula o valor final.
-- O valor fechado (valor_fechado) já é o valor COM desconto: é ele que vira parcelas, lucro e relatórios.
-- O desconto fica guardado para aparecer no contrato ("Subtotal · Desconto 10% · Total").
alter table public.eventos
  add column desconto numeric(12, 2) not null default 0 check (desconto >= 0),
  add column desconto_percentual numeric(5, 2) check (desconto_percentual > 0 and desconto_percentual < 100);
comment on column public.eventos.desconto is 'Desconto dado ao fechar a venda, em R$ (o valor fechado já está com o desconto).';
comment on column public.eventos.desconto_percentual is 'Percentual do desconto, só para mostrar no contrato.';
