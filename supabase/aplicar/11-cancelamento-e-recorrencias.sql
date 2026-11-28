-- =============================================================================
-- Aline Antunes Decora · 28/11/2026: cancelamento, contas recorrentes e alteração em série
-- 1) Cancelar a venda tira do caixa as contas dela ainda em aberto (reativar traz de volta).
-- 2) Conta recorrente apagada (ex.: aluguel) não volta mais sozinha; sem meses em dobro.
-- 3) Mudar valor/data de uma conta recorrente ou parcelada pode valer para os meses seguintes.
-- Cole tudo no SQL Editor do Supabase e clique em Run. Roda uma vez só.
-- Vendas que JÁ estão canceladas: as contas em aberto delas saem do caixa agora (as pagas ficam).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Colunas novas
-- ---------------------------------------------------------------------------
alter table public.lancamentos
  add column recorrencia_mes date,
  add column cancelado_com_evento boolean not null default false;
comment on column public.lancamentos.recorrencia_mes is 'Conta recorrente: mês a que este lançamento pertence (mesmo se a data mudar ou ele for apagado).';
comment on column public.lancamentos.cancelado_com_evento is 'Saiu do caixa porque a venda foi cancelada; volta se a venda for reativada.';

-- Preenche o mês das recorrências que já existem (sem passar pela trava de mês fechado nem encher o histórico).
alter table public.lancamentos disable trigger travar_mes_fechado;
alter table public.lancamentos disable trigger registrar_atividade;
update public.lancamentos set recorrencia_mes = date_trunc('month', data_vencimento)::date
where recorrencia_id is not null and recorrencia_mes is null;
alter table public.lancamentos enable trigger travar_mes_fechado;
alter table public.lancamentos enable trigger registrar_atividade;

-- Todo lançamento recorrente novo já nasce com o mês.
create function privado.mes_da_recorrencia()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.recorrencia_id is not null and new.recorrencia_mes is null then
    new.recorrencia_mes := date_trunc('month', new.data_vencimento)::date;
  end if;
  return new;
end;
$$;
create trigger mes_da_recorrencia before insert on public.lancamentos
  for each row execute function privado.mes_da_recorrencia();

-- ---------------------------------------------------------------------------
-- 2) Gerar recorrências: um por mês, contando os apagados; uma geração por vez por empresa
-- ---------------------------------------------------------------------------
create or replace function public.gerar_recorrencias(p_empresa uuid, p_ate date)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  r public.recorrencias;
  v_mes date;
  v_venc date;
  v_criados int := 0;
begin
  if not privado.ve_financeiro(p_empresa) then
    raise exception 'Sem acesso ao financeiro desta empresa.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('recorrencias:' || p_empresa::text));
  for r in select * from public.recorrencias where empresa_id = p_empresa and ativa and excluido_em is null loop
    v_mes := greatest(date_trunc('month', current_date)::date, date_trunc('month', coalesce(r.inicio, current_date))::date);
    while v_mes <= p_ate loop
      v_venc := least(v_mes + (r.dia_vencimento - 1), (v_mes + interval '1 month - 1 day')::date);
      if not privado.mes_fechado(p_empresa, v_venc)
         and not exists (
           select 1 from public.lancamentos l
           where l.recorrencia_id = r.id and l.recorrencia_mes = v_mes   -- apagado também conta: não volta
         ) then
        insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id, recorrencia_id, recorrencia_mes, descricao)
        values (p_empresa, r.tipo, r.valor, v_venc, r.conta_id, r.categoria_id, r.id, v_mes, r.descricao);
        v_criados := v_criados + 1;
      end if;
      v_mes := (v_mes + interval '1 month')::date;
    end loop;
  end loop;
  return v_criados;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1) Cancelar a venda leva as contas pendentes; reativar traz de volta
-- ---------------------------------------------------------------------------
create function privado.contas_do_evento_cancelado()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status::text = 'cancelado' and old.status::text <> 'cancelado' then
    update public.lancamentos l set excluido_em = now(), cancelado_com_evento = true
    where l.evento_id = new.id and l.data_pagamento is null and l.excluido_em is null
      and not privado.mes_fechado(l.empresa_id, l.data_vencimento);
  elsif old.status::text = 'cancelado' and new.status::text <> 'cancelado' then
    update public.lancamentos l set excluido_em = null, cancelado_com_evento = false
    where l.evento_id = new.id and l.cancelado_com_evento
      and not privado.mes_fechado(l.empresa_id, l.data_vencimento);
  end if;
  return new;
end;
$$;
revoke all on function privado.contas_do_evento_cancelado() from public;
create trigger contas_do_evento_cancelado after update of status on public.eventos
  for each row execute function privado.contas_do_evento_cancelado();

-- Vendas que já estavam canceladas: as contas pendentes delas saem agora.
update public.lancamentos l set excluido_em = now(), cancelado_com_evento = true
from public.eventos e
where l.evento_id = e.id and e.status::text = 'cancelado' and l.data_pagamento is null and l.excluido_em is null
  and not privado.mes_fechado(l.empresa_id, l.data_vencimento);

-- ---------------------------------------------------------------------------
-- 3) Mudar valor ou data de um lançamento e, se pedido, dos seguintes (recorrente ou parcelado)
-- ---------------------------------------------------------------------------
create function public.alterar_lancamento(p_lancamento uuid, p_valor numeric, p_data date, p_seguintes boolean default false)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  l public.lancamentos;
  v_dia int := extract(day from p_data)::int;
  v_n int := 0;
begin
  if coalesce(p_valor, 0) <= 0 or p_data is null then
    raise exception 'Informe valor e data.' using errcode = '22023';
  end if;
  select * into l from public.lancamentos where id = p_lancamento and excluido_em is null;
  if not found then
    raise exception 'Lançamento não encontrado.' using errcode = '42501';
  end if;
  update public.lancamentos set valor = round(p_valor, 2), data_vencimento = p_data where id = l.id;
  if not p_seguintes then
    return 1;
  end if;
  if l.recorrencia_id is not null then
    update public.recorrencias set valor = round(p_valor, 2), dia_vencimento = v_dia where id = l.recorrencia_id;
    update public.lancamentos x
    set valor = round(p_valor, 2),
        data_vencimento = least(x.recorrencia_mes + (v_dia - 1), (x.recorrencia_mes + interval '1 month - 1 day')::date)
    where x.recorrencia_id = l.recorrencia_id and x.id <> l.id and x.data_pagamento is null and x.excluido_em is null
      and x.recorrencia_mes > l.recorrencia_mes
      and not privado.mes_fechado(x.empresa_id, x.data_vencimento);
    get diagnostics v_n = row_count;
  elsif l.parcela_grupo is not null then
    update public.lancamentos x
    set valor = round(p_valor, 2),
        data_vencimento = least(date_trunc('month', x.data_vencimento)::date + (v_dia - 1),
                                (date_trunc('month', x.data_vencimento) + interval '1 month - 1 day')::date)
    where x.parcela_grupo = l.parcela_grupo and x.parcela_num > l.parcela_num and x.data_pagamento is null and x.excluido_em is null
      and not privado.mes_fechado(x.empresa_id, x.data_vencimento);
    get diagnostics v_n = row_count;
  end if;
  return 1 + v_n;
end;
$$;
revoke all on function public.alterar_lancamento(uuid, numeric, date, boolean) from public, anon;
grant execute on function public.alterar_lancamento(uuid, numeric, date, boolean) to authenticated;

insert into controle.migracoes (nome, como) values ('20261128110000_cancelamento_e_recorrencias.sql', 'sql editor')
on conflict (nome) do nothing;

commit;
