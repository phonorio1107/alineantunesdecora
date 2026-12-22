-- Teste de isolamento entre empresas e entre perfis (Fase 4).
-- Roda dentro de uma transação e desfaz tudo no fim: não deixa nenhum dado para trás.
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/isolamento.sql
-- Rodar a cada migração que cria ou altera tabela. Qualquer falha interrompe com a mensagem "FALHOU: ...".

begin;

-- ---------------------------------------------------------------------------
-- Dados de teste (como superusuário, sem RLS)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'prop-a@teste.local'),
  ('00000000-0000-0000-0000-0000000000a2', 'assist-a@teste.local'),
  ('00000000-0000-0000-0000-0000000000a3', 'free-a@teste.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'prop-b@teste.local');

insert into public.empresas (id, nome) values
  ('eeeeeeee-0000-0000-0000-00000000000a', 'Empresa A'),
  ('eeeeeeee-0000-0000-0000-00000000000b', 'Empresa B');

insert into public.usuarios_empresas (empresa_id, usuario_id, papel) values
  ('eeeeeeee-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1', 'proprietaria'),
  ('eeeeeeee-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a2', 'assistente'),
  ('eeeeeeee-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a3', 'freelancer'),
  ('eeeeeeee-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000b1', 'proprietaria');

insert into public.clientes (id, empresa_id, nome, telefone) values
  ('cccccccc-0000-0000-0000-00000000000a', 'eeeeeeee-0000-0000-0000-00000000000a', 'Cliente da A', '11999990000'),
  ('cccccccc-0000-0000-0000-00000000000b', 'eeeeeeee-0000-0000-0000-00000000000b', 'Cliente da B', '11988880000');
insert into public.clientes_documentos (cliente_id, empresa_id, cpf_cnpj) values
  ('cccccccc-0000-0000-0000-00000000000a', 'eeeeeeee-0000-0000-0000-00000000000a', '52998224725'),
  ('cccccccc-0000-0000-0000-00000000000b', 'eeeeeeee-0000-0000-0000-00000000000b', '11144477735');

insert into public.eventos (id, empresa_id, cliente_id, titulo, data_evento, valor_fechado) values
  ('dddddddd-0000-0000-0000-00000000000a', 'eeeeeeee-0000-0000-0000-00000000000a', 'cccccccc-0000-0000-0000-00000000000a', 'Festa da A', '2026-11-20', 3000),
  ('dddddddd-0000-0000-0000-00000000000b', 'eeeeeeee-0000-0000-0000-00000000000b', 'cccccccc-0000-0000-0000-00000000000b', 'Festa da B', '2026-11-21', 4000);

insert into public.contas (id, empresa_id, nome, saldo_inicial, data_saldo_inicial) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'eeeeeeee-0000-0000-0000-00000000000a', 'Banco A', 1000, '2026-01-01'),
  ('aaaaaaaa-0000-0000-0000-00000000000b', 'eeeeeeee-0000-0000-0000-00000000000b', 'Banco B', 5000, '2026-01-01');

insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, data_pagamento, conta_id, categoria_id, evento_id, descricao)
select e, 'entrada', 900, '2026-10-10', '2026-10-10', k, (select id from public.categorias where empresa_id = e and nome = 'Decoração'), ev, 'Entrada (30%)'
from (values ('eeeeeeee-0000-0000-0000-00000000000a'::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid, 'dddddddd-0000-0000-0000-00000000000a'::uuid),
             ('eeeeeeee-0000-0000-0000-00000000000b'::uuid, 'aaaaaaaa-0000-0000-0000-00000000000b'::uuid, 'dddddddd-0000-0000-0000-00000000000b'::uuid)) v(e, k, ev);

insert into public.recorrencias (empresa_id, descricao, valor, dia_vencimento, categoria_id, conta_id)
select e, 'Aluguel', 1200, 5, (select id from public.categorias where empresa_id = e and nome = 'Aluguel'), k
from (values ('eeeeeeee-0000-0000-0000-00000000000a'::uuid, 'aaaaaaaa-0000-0000-0000-00000000000a'::uuid),
             ('eeeeeeee-0000-0000-0000-00000000000b'::uuid, 'aaaaaaaa-0000-0000-0000-00000000000b'::uuid)) v(e, k);

insert into public.inscricoes_workshop (empresa_id, evento_id, nome, valor)
values ('eeeeeeee-0000-0000-0000-00000000000b', 'dddddddd-0000-0000-0000-00000000000b', 'Aluna da B', 280);

insert into public.fechamentos_mensais (empresa_id, mes_referencia)
values ('eeeeeeee-0000-0000-0000-00000000000b', '2026-08-01');

insert into public.contratos (empresa_id, evento_id, numero, dados)
values ('eeeeeeee-0000-0000-0000-00000000000b', 'dddddddd-0000-0000-0000-00000000000b', '261121/001', '{"cliente":{"cpf_cnpj":"11144477735"}}');

-- 0. RLS ligado em todas as tabelas do public
do $$
declare n int;
begin
  select count(*) into n from pg_tables where schemaname = 'public' and not rowsecurity;
  if n > 0 then raise exception 'FALHOU: % tabela(s) do public sem RLS', n; end if;
  raise notice 'ok  0. RLS ligado em todas as tabelas do public';
end $$;

-- ---------------------------------------------------------------------------
-- 1. Proprietária da empresa A não enxerga, cria, altera nem apaga nada da B
-- ---------------------------------------------------------------------------
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true); end $$;

do $$
declare
  t text; n int;
  b constant uuid := 'eeeeeeee-0000-0000-0000-00000000000b';
begin
  foreach t in array array['clientes', 'clientes_documentos', 'eventos', 'contas', 'categorias', 'recorrencias', 'lancamentos',
                           'inscricoes_workshop', 'fechamentos_mensais', 'registros_atividades', 'usuarios_empresas',
                           'contratos', 'saldos_contas', 'resultado_eventos'] loop
    execute format('select count(*) from public.%I where empresa_id = $1', t) into n using b;
    if n <> 0 then raise exception 'FALHOU: A leu % linha(s) da B em %', n, t; end if;
  end loop;
  select count(*) into n from public.empresas where id = b;
  if n <> 0 then raise exception 'FALHOU: A leu a empresa B'; end if;
  raise notice 'ok  1a. A não lê nada da B (14 tabelas e views + empresas)';

  begin
    insert into public.clientes (empresa_id, nome) values (b, 'Intrusa');
    raise exception 'FALHOU: A criou cliente na B';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id)
    values (b, 'saida', 10, '2026-10-01', 'aaaaaaaa-0000-0000-0000-00000000000b',
            (select id from public.categorias where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000a' limit 1));
    raise exception 'FALHOU: A criou lançamento na B';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  1b. A não cria registros na B';

  update public.clientes set nome = 'Alterado' where empresa_id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A alterou % cliente(s) da B', n; end if;
  update public.lancamentos set valor = 1 where empresa_id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A alterou lançamento da B'; end if;
  delete from public.clientes where empresa_id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A apagou cliente da B'; end if;
  delete from public.lancamentos where empresa_id = b;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A apagou lançamento da B'; end if;
  raise notice 'ok  1c. A não altera nem apaga nada da B';

  -- Referência cruzada: lançamento da A apontando para a conta da B
  begin
    insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id)
    values ('eeeeeeee-0000-0000-0000-00000000000a', 'saida', 10, '2026-10-01', 'aaaaaaaa-0000-0000-0000-00000000000b',
            (select id from public.categorias where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000a' and nome = 'Flores'));
    raise exception 'FALHOU: lançamento da A usou a conta da B';
  exception when foreign_key_violation then null;
  end;
  -- Mover um registro da A para a B
  begin
    update public.clientes set empresa_id = b where id = 'cccccccc-0000-0000-0000-00000000000a';
    raise exception 'FALHOU: A moveu cliente para a B';
  exception when insufficient_privilege then null;
  end;
  -- Dar a si mesma acesso à empresa B
  begin
    insert into public.usuarios_empresas (empresa_id, usuario_id, papel)
    values (b, '00000000-0000-0000-0000-0000000000a1', 'proprietaria');
    raise exception 'FALHOU: A se colocou como proprietária da B';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  1d. Sem referência cruzada, sem mover registro, sem se dar acesso à B';

  -- A enxerga os próprios dados, incluindo CPF
  select count(*) into n from public.clientes_documentos where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000a';
  if n <> 1 then raise exception 'FALHOU: proprietária A não vê o CPF da própria cliente'; end if;
  select count(*) into n from public.lancamentos where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000a';
  if n <> 1 then raise exception 'FALHOU: proprietária A não vê os próprios lançamentos'; end if;
  raise notice 'ok  1e. A vê os próprios dados (clientes, CPF, lançamentos)';
end $$;

-- 2. Autor não pode ser forjado; mês fechado trava lançamentos; log sem dados pessoais
do $$
declare v_autor uuid; n int; v_id uuid;
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
begin
  insert into public.clientes (empresa_id, nome, criado_por)
  values (a, 'Cliente nova', '00000000-0000-0000-0000-0000000000b1') returning id, criado_por into v_id, v_autor;
  if v_autor <> '00000000-0000-0000-0000-0000000000a1' then raise exception 'FALHOU: criado_por foi forjado'; end if;
  raise notice 'ok  2a. criado_por é sempre quem está logado';

  insert into public.fechamentos_mensais (empresa_id, mes_referencia) values (a, '2026-09-01');
  begin
    insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, data_pagamento, conta_id, categoria_id)
    values (a, 'saida', 50, '2026-09-15', '2026-09-15', 'aaaaaaaa-0000-0000-0000-00000000000a',
            (select id from public.categorias where empresa_id = a and nome = 'Flores'));
    raise exception 'FALHOU: lançou em mês fechado';
  exception when insufficient_privilege then null;
  end;
  update public.fechamentos_mensais set excluido_em = now() where empresa_id = a and mes_referencia = '2026-09-01';
  insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, data_pagamento, conta_id, categoria_id)
  values (a, 'saida', 50, '2026-09-15', '2026-09-15', 'aaaaaaaa-0000-0000-0000-00000000000a',
          (select id from public.categorias where empresa_id = a and nome = 'Flores'));
  raise notice 'ok  2b. Mês fechado trava lançamentos; reaberto, volta a aceitar';

  update public.clientes set telefone = '11977776666' where id = v_id;
  select count(*) into n from public.registros_atividades
  where registro_id = v_id and acao = 'update' and colunas_alteradas = '{telefone}';
  if n <> 1 then raise exception 'FALHOU: alteração de cliente não foi registrada'; end if;
  select count(*) into n from public.registros_atividades
  where empresa_id = a and colunas_alteradas::text ~ '[0-9]{8,}';
  if n <> 0 then raise exception 'FALHOU: registro de atividades contém dado pessoal'; end if;
  begin
    insert into public.registros_atividades (empresa_id, tabela, registro_id, acao) values (a, 'x', v_id, 'insert');
    raise exception 'FALHOU: usuário escreveu direto no registro de atividades';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  2c. Registro de atividades guarda só nomes de colunas e não aceita escrita direta';
end $$;

-- 2d. Operações atômicas respeitam a empresa
do $$
declare v_ev uuid; n int; v_dt date;
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
begin
  v_ev := public.criar_evento(a, 'Festa com parcelas', 'infantil', 'decoracao', 'cccccccc-0000-0000-0000-00000000000a',
                              '2026-12-20', 'Louveira', 4000, 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000a');
  select count(*) into n from public.lancamentos where evento_id = v_ev;
  if n <> 2 then raise exception 'FALHOU: criar_evento gerou % parcela(s), esperado 2', n; end if;
  select data_vencimento into v_dt from public.lancamentos where evento_id = v_ev and descricao = 'Saldo';
  if v_dt <> date '2026-12-15' then raise exception 'FALHOU: saldo vence em %, esperado 15/12', v_dt; end if;
  select count(*) into n from public.lancamentos where evento_id = v_ev and valor = 1200 and descricao = 'Entrada (30%)';
  if n <> 1 then raise exception 'FALHOU: entrada de 30%% não é R$ 1.200'; end if;
  begin
    perform public.criar_evento('eeeeeeee-0000-0000-0000-00000000000b', 'Intrusa', 'infantil', 'decoracao',
      'cccccccc-0000-0000-0000-00000000000b', '2026-12-20', null, 1000, 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000b');
    raise exception 'FALHOU: A criou evento na B pela função';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.pagar_inscricao((select id from public.inscricoes_workshop limit 1), 'aaaaaaaa-0000-0000-0000-00000000000a');
    raise exception 'FALHOU: A pagou inscrição da B';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  2d. criar_evento gera entrada de 30%% e saldo 5 dias antes; funções não atravessam empresas';
end $$;

-- 2e. Contratos e custos fixos
do $$
declare c public.contratos; n int;
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
begin
  c := public.emitir_contrato('dddddddd-0000-0000-0000-00000000000a', '{"modelo":"teste"}');
  if c.numero <> '261120/001' or c.versao <> 1 then raise exception 'FALHOU: contrato saiu % V.%, esperado 261120/001 V.1', c.numero, c.versao; end if;
  c := public.emitir_contrato('dddddddd-0000-0000-0000-00000000000a', '{"modelo":"teste"}');
  if c.numero <> '261120/001' or c.versao <> 2 then raise exception 'FALHOU: reemissão saiu % V.%, esperado V.2', c.numero, c.versao; end if;
  begin
    perform public.emitir_contrato('dddddddd-0000-0000-0000-00000000000b', '{}');
    raise exception 'FALHOU: A emitiu contrato de evento da B';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  2e. Contrato numerado AAMMDD/NNN, reemissão sobe a versão, sem atravessar empresas';

  n := public.gerar_recorrencias(a, (current_date + 60));
  if n < 2 then raise exception 'FALHOU: gerar_recorrencias criou % lançamento(s), esperado ao menos 2', n; end if;
  n := public.gerar_recorrencias(a, (current_date + 60));
  if n <> 0 then raise exception 'FALHOU: gerar_recorrencias duplicou % lançamento(s)', n; end if;
  begin
    perform public.gerar_recorrencias('eeeeeeee-0000-0000-0000-00000000000b', current_date + 60);
    raise exception 'FALHOU: A gerou custos fixos na B';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  2f. Custos fixos gerados uma vez por mês, sem duplicar, só na própria empresa';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Assistente sem financeiro liberado
-- ---------------------------------------------------------------------------
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true); end $$;
do $$
declare n int; a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
begin
  select count(*) into n from public.clientes where empresa_id = a;
  if n = 0 then raise exception 'FALHOU: assistente não vê clientes'; end if;
  select count(*) into n from public.clientes_documentos;
  if n <> 0 then raise exception 'FALHOU: assistente vê CPF/CNPJ'; end if;
  select count(*) into n from public.lancamentos;
  if n <> 0 then raise exception 'FALHOU: assistente sem liberação vê lançamentos'; end if;
  select count(*) into n from public.contas;
  if n <> 0 then raise exception 'FALHOU: assistente sem liberação vê contas'; end if;
  select count(*) into n from public.registros_atividades;
  if n <> 0 then raise exception 'FALHOU: assistente vê o registro de atividades'; end if;
  select count(*) into n from public.contratos;
  if n <> 0 then raise exception 'FALHOU: assistente vê contratos (que têm CPF)'; end if;
  begin
    perform public.emitir_contrato('dddddddd-0000-0000-0000-00000000000a', '{}');
    raise exception 'FALHOU: assistente emitiu contrato';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id)
    values (a, 'saida', 10, '2026-10-01', 'aaaaaaaa-0000-0000-0000-00000000000a',
            (select id from public.categorias where empresa_id = a limit 1));
    raise exception 'FALHOU: assistente sem liberação lançou';
  exception when insufficient_privilege then null;
  end;
  update public.usuarios_empresas set papel = 'proprietaria', financeiro_liberado = true
  where usuario_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: assistente se promoveu'; end if;
  delete from public.clientes where empresa_id = a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: assistente apagou cliente'; end if;
  raise notice 'ok  3a. Assistente vê clientes, mas não CPF, contratos, financeiro nem log; não se promove nem apaga';
end $$;

reset role;
update public.usuarios_empresas set financeiro_liberado = true where usuario_id = '00000000-0000-0000-0000-0000000000a2';
set local role authenticated;
do $$
declare n int;
begin
  select count(*) into n from public.lancamentos where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000a';
  if n = 0 then raise exception 'FALHOU: assistente liberada não vê lançamentos'; end if;
  select count(*) into n from public.lancamentos where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000b';
  if n <> 0 then raise exception 'FALHOU: assistente liberada vê lançamentos da B'; end if;
  raise notice 'ok  3b. Com o financeiro liberado, assistente vê só os lançamentos da própria empresa';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Freelancer: nenhum dado de cliente nem valor (v1)
-- ---------------------------------------------------------------------------
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', true); end $$;
do $$
declare t text; n int;
begin
  foreach t in array array['clientes', 'clientes_documentos', 'eventos', 'lancamentos', 'contas', 'inscricoes_workshop', 'contratos', 'resultado_eventos'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'FALHOU: freelancer leu % linha(s) de %', n, t; end if;
  end loop;
  raise notice 'ok  4. Freelancer não vê clientes, eventos nem valores';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Proprietária da B não enxerga a A
-- ---------------------------------------------------------------------------
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true); end $$;
do $$
declare t text; n int;
begin
  foreach t in array array['clientes', 'clientes_documentos', 'eventos', 'lancamentos', 'usuarios_empresas', 'registros_atividades'] loop
    execute format('select count(*) from public.%I where empresa_id = $1', t) into n using 'eeeeeeee-0000-0000-0000-00000000000a'::uuid;
    if n <> 0 then raise exception 'FALHOU: B leu % linha(s) da A em %', n, t; end if;
  end loop;
  begin
    insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, data_pagamento, conta_id, categoria_id)
    values ('eeeeeeee-0000-0000-0000-00000000000b', 'saida', 10, '2026-08-10', '2026-08-10', 'aaaaaaaa-0000-0000-0000-00000000000b',
            (select id from public.categorias where empresa_id = 'eeeeeeee-0000-0000-0000-00000000000b' and nome = 'Flores'));
    raise exception 'FALHOU: B lançou no próprio mês fechado';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  5. B não lê nada da A e respeita o próprio mês fechado';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Visitante sem login (anon) não lê nada
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
do $$ begin perform set_config('request.jwt.claims', '', true); end $$;
do $$
declare t text;
begin
  foreach t in array array['empresas', 'usuarios_empresas', 'clientes', 'clientes_documentos', 'eventos', 'lancamentos',
                           'contas', 'categorias', 'contratos', 'saldos_contas', 'resultado_eventos'] loop
    begin
      execute format('select count(*) from public.%I', t);
      raise exception 'FALHOU: anon conseguiu consultar %', t;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'ok  6. Visitante sem login não consulta nenhuma tabela';
end $$;

-- ---------------------------------------------------------------------------
-- 7. Agenda e Google: compromissos isolados por empresa e perfil; tokens do Google invisíveis
-- ---------------------------------------------------------------------------
reset role;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true); end $$;
insert into public.compromissos (empresa_id, titulo, inicio, fim) values
  ('eeeeeeee-0000-0000-0000-00000000000a', 'Visita ao salão da A', '2026-11-10 14:00-03', '2026-11-10 15:00-03');
insert into public.google_contas (empresa_id, token_cifrado) values ('eeeeeeee-0000-0000-0000-00000000000a', 'cifrado-da-A');
insert into public.google_vinculos (empresa_id, origem, origem_id, google_evento_id)
  values ('eeeeeeee-0000-0000-0000-00000000000a', 'evento', 'dddddddd-0000-0000-0000-00000000000a', 'g-123');
set local role authenticated;
do $$
declare quem text; n int;
begin
  foreach quem in array array['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1'] loop
    perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', quem), true);
    select count(*) into n from public.compromissos;
    if quem in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2') and n <> 1 then raise exception 'FALHOU: % não vê o compromisso da própria empresa', quem; end if;
    if quem in ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1') and n <> 0 then raise exception 'FALHOU: % vê compromisso que não devia', quem; end if;
    begin
      perform count(*) from public.google_contas;
      raise exception 'FALHOU: % leu google_contas', quem;
    exception when insufficient_privilege then null;
    end;
    begin
      perform count(*) from public.google_vinculos;
      raise exception 'FALHOU: % leu google_vinculos', quem;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
  begin
    insert into public.compromissos (empresa_id, titulo, inicio, fim) values ('eeeeeeee-0000-0000-0000-00000000000a', 'Invasão', now(), now());
    raise exception 'FALHOU: B criou compromisso na A';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  7. Compromissos isolados por empresa e perfil; tokens e vínculos do Google invisíveis para quem está logado';
end $$;
reset role;
set local role anon;
do $$
begin
  perform set_config('request.jwt.claims', '', true);
  begin
    perform count(*) from public.compromissos;
    raise exception 'FALHOU: anon consultou compromissos';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Vendas e estoque: orçamento não gera parcela nem baixa; fechar gera; perdas e cancelamento acertam o estoque
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
do $$
declare
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
  v_ev uuid; v_mesa uuid; v_balao uuid; v_item uuid; n int; v_qtd int; v_areas jsonb; v_fonte text;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  insert into public.pecas (empresa_id, codigo, nome, tipo, custo_unitario) values (a, '12', 'Mesa azul baixa', 'acervo', 350) returning id into v_mesa;
  insert into public.pecas (empresa_id, codigo, nome, tipo, custo_unitario) values (a, '40', 'Balão 9 pol. rosa', 'consumo', 0.5) returning id into v_balao;
  insert into public.estoque_movimentos (empresa_id, peca_id, quantidade, motivo) values (a, v_mesa, 3, 'ajuste'), (a, v_balao, 500, 'ajuste');
  begin
    insert into public.pecas (empresa_id, codigo, nome) values (a, ' 12', 'Código repetido');
    raise exception 'FALHOU: aceitou código de peça repetido';
  exception when unique_violation then null;
  end;
  begin
    insert into public.estoque_movimentos (empresa_id, peca_id, evento_id, quantidade, motivo) values (a, v_mesa, 'dddddddd-0000-0000-0000-00000000000a', -1, 'evento');
    raise exception 'FALHOU: usuário criou movimento de evento direto';
  exception when insufficient_privilege then null;
  end;

  -- Orçamento com duas áreas: sem parcela, sem baixa.
  v_ev := public.criar_evento(a, 'Orçamento com duas áreas', 'infantil', 'decoracao', 'cccccccc-0000-0000-0000-00000000000a',
                              '2026-12-27', 'Louveira', 0, 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000a',
                              null, null, '{"decoracao":0,"assessoria":0}', true);
  insert into public.eventos_itens (empresa_id, evento_id, tipo, peca_id, descricao, quantidade, valor_unitario)
  values (a, v_ev, 'peca', v_mesa, 'Mesa de apoio', 2, 0) returning id into v_item;
  insert into public.eventos_itens (empresa_id, evento_id, tipo, peca_id, descricao, quantidade, valor_unitario)
  values (a, v_ev, 'peca', v_balao, 'Arco de balões', 200, 0), (a, v_ev, 'servico', null, 'Assessoria do dia', 1, 1500);
  select count(*) into n from public.lancamentos where evento_id = v_ev;
  if n <> 0 then raise exception 'FALHOU: orçamento gerou % parcela(s)', n; end if;
  select quantidade into v_qtd from public.estoque_pecas where id = v_balao;
  if v_qtd <> 500 then raise exception 'FALHOU: orçamento baixou balões (estoque %)', v_qtd; end if;
  select count(*) into n from public.resultado_eventos where evento_id = v_ev;
  if n <> 0 then raise exception 'FALHOU: orçamento entrou no resultado dos eventos'; end if;
  begin
    perform public.emitir_contrato(v_ev, '{}');
    raise exception 'FALHOU: emitiu contrato de orçamento';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.fechar_orcamento(v_ev, 5000, '{"decoracao":3000,"assessoria":1000}', 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000a');
    raise exception 'FALHOU: fechou com áreas que não somam o valor';
  exception when invalid_parameter_value then null;
  end;

  -- Fechar: parcelas, áreas guardadas, área principal pela maior, consumo baixado, acervo não.
  perform public.fechar_orcamento(v_ev, 5000, '{"decoracao":1500,"assessoria":3500}', 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000a');
  select count(*) into n from public.lancamentos where evento_id = v_ev;
  if n <> 2 then raise exception 'FALHOU: fechar gerou % parcela(s), esperado 2', n; end if;
  select areas, fonte::text into v_areas, v_fonte from public.eventos where id = v_ev;
  if v_areas <> '{"decoracao":1500,"assessoria":3500}'::jsonb or v_fonte <> 'assessoria' then raise exception 'FALHOU: áreas % / principal %', v_areas, v_fonte; end if;
  if (select fechado_em from public.eventos where id = v_ev) is null then raise exception 'FALHOU: fechar não marcou fechado_em'; end if;
  select quantidade into v_qtd from public.estoque_pecas where id = v_balao;
  if v_qtd <> 300 then raise exception 'FALHOU: estoque de balões %, esperado 300', v_qtd; end if;
  select quantidade into v_qtd from public.estoque_pecas where id = v_mesa;
  if v_qtd <> 3 then raise exception 'FALHOU: acervo saiu do estoque ao fechar (%)', v_qtd; end if;
  begin
    perform public.fechar_orcamento(v_ev, 5000, null, 30, '2026-11-01', 'aaaaaaaa-0000-0000-0000-00000000000a');
    raise exception 'FALHOU: fechou duas vezes';
  exception when invalid_parameter_value then null;
  end;

  -- Conferência: uma mesa não voltou; mais balões depois; cancelar devolve tudo, menos nada.
  update public.eventos_itens set perdidas = 1 where id = v_item;
  select quantidade into v_qtd from public.estoque_pecas where id = v_mesa;
  if v_qtd <> 2 then raise exception 'FALHOU: perda não baixou a mesa (%)', v_qtd; end if;
  update public.eventos_itens set quantidade = 250 where evento_id = v_ev and peca_id = v_balao;
  select quantidade into v_qtd from public.estoque_pecas where id = v_balao;
  if v_qtd <> 250 then raise exception 'FALHOU: mudar quantidade não acertou balões (%)', v_qtd; end if;
  update public.eventos set status = 'cancelado' where id = v_ev;
  select quantidade into v_qtd from public.estoque_pecas where id = v_balao;
  if v_qtd <> 500 then raise exception 'FALHOU: cancelar não devolveu os balões (%)', v_qtd; end if;
  select quantidade into v_qtd from public.estoque_pecas where id = v_mesa;
  if v_qtd <> 3 then raise exception 'FALHOU: cancelar não devolveu a mesa (%)', v_qtd; end if;

  -- IE só com CNPJ.
  begin
    update public.clientes_documentos set inscricao_estadual = '123456789012' where cliente_id = 'cccccccc-0000-0000-0000-00000000000a';
    raise exception 'FALHOU: aceitou IE em CPF';
  exception when check_violation then null;
  end;

  -- Assistente usa o estoque; freelancer e a outra empresa não veem nada.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
  select count(*) into n from public.estoque_pecas;
  if n <> 2 then raise exception 'FALHOU: assistente vê % peça(s), esperado 2', n; end if;
  insert into public.estoque_movimentos (empresa_id, peca_id, quantidade, motivo) values (a, v_mesa, 1, 'ajuste');
  update public.pecas set excluido_em = now() where id = v_balao;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: assistente não arquivou peça'; end if;
  foreach v_fonte in array array['00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1'] loop
    perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', v_fonte), true);
    select (select count(*) from public.pecas) + (select count(*) from public.estoque_movimentos) + (select count(*) from public.eventos_itens)
         + (select count(*) from public.estoque_pecas) into n;
    if n <> 0 then raise exception 'FALHOU: % vê % linha(s) do estoque da A', v_fonte, n; end if;
    begin
      insert into public.pecas (empresa_id, codigo, nome) values (a, '99', 'Intrusa');
      raise exception 'FALHOU: % criou peça na A', v_fonte;
    exception when insufficient_privilege then null;
    end;
    update public.eventos_itens set descricao = 'Invasão' where empresa_id = a;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FALHOU: % alterou itens da A', v_fonte; end if;
  end loop;
  raise notice 'ok  8. Orçamento sem parcela nem baixa; fechar baixa consumo e cria parcelas; perdas e cancelamento acertam o estoque; estoque isolado';
end $$;

-- ---------------------------------------------------------------------------
-- 9. Cartão de crédito: saldo no cartão cai de uma vez, com vezes e juros; juros só no crédito
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
do $$
declare
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
  v_ev uuid; v_l public.lancamentos; n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  v_ev := public.criar_evento(a, 'Venda no cartão', 'infantil', 'decoracao', 'cccccccc-0000-0000-0000-00000000000a',
                              '2026-12-20', 'Louveira', 3300, 30, '2026-11-26', 'aaaaaaaa-0000-0000-0000-00000000000a',
                              null, null, null, true);
  begin
    perform public.fechar_orcamento(v_ev, 3300, null, 30, '2026-11-26', 'aaaaaaaa-0000-0000-0000-00000000000a', 'cartao_credito', 13, 100, null);
    raise exception 'FALHOU: aceitou 13x no cartão';
  exception when invalid_parameter_value then null;
  end;
  perform public.fechar_orcamento(v_ev, 3300, null, 30, '2026-11-26', 'aaaaaaaa-0000-0000-0000-00000000000a', 'cartao_credito', 10, 168.4, '2026-11-27');
  select * into v_l from public.lancamentos where evento_id = v_ev and forma_pagamento = 'cartao_credito';
  if v_l.valor <> 2310 or v_l.cartao_vezes <> 10 or v_l.cartao_juros <> 168.4 or v_l.data_vencimento <> '2026-11-27' or v_l.descricao <> 'Saldo no cartão (10x)' then
    raise exception 'FALHOU: saldo no cartão errado (% · %x · juros % · %)', v_l.valor, v_l.cartao_vezes, v_l.cartao_juros, v_l.data_vencimento;
  end if;
  select count(*) into n from public.lancamentos where evento_id = v_ev;
  if n <> 2 then raise exception 'FALHOU: venda no cartão gerou % parcela(s), esperado 2', n; end if;
  if (select valor_fechado from public.resultado_eventos where evento_id = v_ev) <> 3300 then raise exception 'FALHOU: juros entraram no valor da venda'; end if;
  begin
    update public.lancamentos set forma_pagamento = 'pix' where id = v_l.id;
    raise exception 'FALHOU: aceitou juros de cartão numa parcela no Pix';
  exception when check_violation then null;
  end;
  -- Sem os parâmetros novos, o saldo continua como antes (vence dias antes do evento).
  v_ev := public.criar_evento(a, 'Venda no Pix', 'infantil', 'decoracao', 'cccccccc-0000-0000-0000-00000000000a', '2026-12-20', 'Louveira', 1000, 30, '2026-11-26',
                              'aaaaaaaa-0000-0000-0000-00000000000a', null, null, null, false);
  select * into v_l from public.lancamentos where evento_id = v_ev and descricao = 'Saldo';
  if v_l.data_vencimento <> date '2026-12-20' - 5 or v_l.forma_pagamento is not null then raise exception 'FALHOU: saldo antigo mudou (% · %)', v_l.data_vencimento, v_l.forma_pagamento; end if;
  -- A outra empresa não vê as parcelas do cartão.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
  select count(*) into n from public.lancamentos where forma_pagamento is not null;
  if n <> 0 then raise exception 'FALHOU: outra empresa vê % parcela(s) no cartão', n; end if;
  raise notice 'ok  9. Saldo no cartão de crédito com vezes e juros, fora do lucro; Pix como antes; isolado';
end $$;

-- ---------------------------------------------------------------------------
-- 10. Acesso sob medida: proprietária sem Relatórios e sem gerenciar a equipe (a funcionária de confiança)
-- ---------------------------------------------------------------------------
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a4', 'gestora-a@teste.local');
insert into public.usuarios_empresas (empresa_id, usuario_id, papel, relatorios_liberado, gerencia_equipe)
values ('eeeeeeee-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a4', 'proprietaria', false, false);
set local role authenticated;
do $$
declare
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
  n int;
begin
  -- Padrão: quem já existia continua com tudo.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  if not (select relatorios_liberado and gerencia_equipe from public.usuarios_empresas where usuario_id = '00000000-0000-0000-0000-0000000000a1') then
    raise exception 'FALHOU: proprietária antiga perdeu acesso';
  end if;
  if not privado.gerencia_equipe(a) then raise exception 'FALHOU: proprietária não gerencia a equipe'; end if;
  update public.usuarios_empresas set relatorios_liberado = false where usuario_id = '00000000-0000-0000-0000-0000000000a2';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: proprietária não consegue esconder Relatórios de alguém'; end if;
  update public.usuarios_empresas set relatorios_liberado = true where usuario_id = '00000000-0000-0000-0000-0000000000a2';

  -- A funcionária de confiança: usa o sistema como proprietária...
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}', true);
  select count(*) into n from public.lancamentos where empresa_id = a;
  if n = 0 then raise exception 'FALHOU: funcionária não vê os lançamentos'; end if;
  if not privado.ve_financeiro(a) or not privado.tem_papel(a, '{proprietaria}') then raise exception 'FALHOU: funcionária sem financeiro/contratos'; end if;
  -- ...mas não mexe na equipe: nem convida, nem muda perfil, nem remove, nem se promove.
  if privado.gerencia_equipe(a) then raise exception 'FALHOU: funcionária gerencia a equipe'; end if;
  begin
    insert into public.usuarios_empresas (empresa_id, usuario_id, papel) values (a, '00000000-0000-0000-0000-0000000000a3', 'assistente');
    raise exception 'FALHOU: funcionária convidou alguém';
  exception when insufficient_privilege or unique_violation then null;
  end;
  update public.usuarios_empresas set papel = 'freelancer' where usuario_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: funcionária rebaixou a proprietária'; end if;
  update public.usuarios_empresas set relatorios_liberado = true, gerencia_equipe = true where usuario_id = '00000000-0000-0000-0000-0000000000a4';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: funcionária devolveu os acessos a si mesma'; end if;
  delete from public.usuarios_empresas where usuario_id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: funcionária removeu a proprietária'; end if;
  -- Ela ainda enxerga a própria linha e a lista da equipe.
  select count(*) into n from public.usuarios_empresas where empresa_id = a;
  if n < 4 then raise exception 'FALHOU: funcionária não vê a lista da equipe (%)', n; end if;
  -- A outra empresa não ganha nada com isso.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
  update public.usuarios_empresas set relatorios_liberado = false where empresa_id = a;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: outra empresa mudou acessos da A'; end if;
  raise notice 'ok  10. Proprietária sem Relatórios e sem gerenciar equipe: usa tudo, não mexe em pessoas; padrão preservado';
end $$;

-- ---------------------------------------------------------------------------
-- 11. Cancelar venda leva as contas pendentes (e reativar traz); recorrência apagada não volta;
--     alterar valor/data deste e dos seguintes (recorrente e parcelado)
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
do $$
declare
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
  conta constant uuid := 'aaaaaaaa-0000-0000-0000-00000000000a';
  v_cat uuid; v_rec uuid; v_ev uuid; v_l uuid; v_grupo uuid := gen_random_uuid(); n int; v numeric; d date;
  m0 date := date_trunc('month', current_date)::date;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  select id into v_cat from public.categorias where empresa_id = a and natureza = 'fixo' limit 1;

  -- Recorrência: 4 meses gerados; apagar um mês; gerar de novo não traz de volta.
  insert into public.recorrencias (empresa_id, tipo, descricao, valor, dia_vencimento, categoria_id, conta_id, inicio)
  values (a, 'saida', 'Aluguel teste', 1000, 10, v_cat, conta, m0) returning id into v_rec;
  perform public.gerar_recorrencias(a, (m0 + interval '3 months')::date);
  select count(*) into n from public.lancamentos where recorrencia_id = v_rec and excluido_em is null;
  if n <> 4 then raise exception 'FALHOU: recorrência gerou % meses, esperado 4', n; end if;
  update public.lancamentos set excluido_em = now() where recorrencia_id = v_rec and recorrencia_mes = (m0 + interval '1 month')::date;
  perform public.gerar_recorrencias(a, (m0 + interval '3 months')::date);
  perform public.gerar_recorrencias(a, (m0 + interval '3 months')::date);
  select count(*) into n from public.lancamentos where recorrencia_id = v_rec and excluido_em is null;
  if n <> 3 then raise exception 'FALHOU: mês apagado voltou (% ativos, esperado 3)', n; end if;
  select count(*) into n from public.lancamentos where recorrencia_id = v_rec;
  if n <> 4 then raise exception 'FALHOU: geração duplicou meses (% linhas)', n; end if;

  -- Alterar só este mês.
  select id into v_l from public.lancamentos where recorrencia_id = v_rec and recorrencia_mes = (m0 + interval '2 months')::date;
  perform public.alterar_lancamento(v_l, 999, (m0 + interval '2 months' + interval '4 days')::date, false);
  select valor into v from public.recorrencias where id = v_rec;
  if v <> 1000 then raise exception 'FALHOU: "só este" mudou a recorrência'; end if;
  -- Alterar este e os próximos: mês 0 → 1.200 no dia 15; meses 2 e 3 acompanham; o apagado fica apagado.
  select id into v_l from public.lancamentos where recorrencia_id = v_rec and recorrencia_mes = m0;
  select public.alterar_lancamento(v_l, 1200, m0 + 14, true) into n;
  if n <> 3 then raise exception 'FALHOU: "e os próximos" alterou % lançamento(s), esperado 3', n; end if;
  select valor, data_vencimento into v, d from public.lancamentos where recorrencia_id = v_rec and recorrencia_mes = (m0 + interval '3 months')::date;
  if v <> 1200 or extract(day from d) <> 15 then raise exception 'FALHOU: mês seguinte ficou % em %', v, d; end if;
  if (select valor from public.recorrencias where id = v_rec) <> 1200 or (select dia_vencimento from public.recorrencias where id = v_rec) <> 15 then
    raise exception 'FALHOU: a recorrência não ficou com o valor e o dia novos';
  end if;
  if exists (select 1 from public.lancamentos where recorrencia_id = v_rec and recorrencia_mes = (m0 + interval '1 month')::date and excluido_em is null) then
    raise exception 'FALHOU: alterar trouxe de volta o mês apagado';
  end if;
  perform public.gerar_recorrencias(a, (m0 + interval '4 months')::date);
  select valor into v from public.lancamentos where recorrencia_id = v_rec and recorrencia_mes = (m0 + interval '4 months')::date;
  if v <> 1200 then raise exception 'FALHOU: mês novo gerado com o valor antigo (%)', v; end if;

  -- Parcelado: alterar a 2ª e as seguintes; a 1ª fica.
  insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id, descricao, parcela_grupo, parcela_num, parcela_total)
  select a, 'saida', 300, (m0 + make_interval(months => i - 1))::date + 4, conta, v_cat, 'Compra (' || i || '/3)', v_grupo, i, 3 from generate_series(1, 3) i;
  select id into v_l from public.lancamentos where parcela_grupo = v_grupo and parcela_num = 2;
  perform public.alterar_lancamento(v_l, 350, (m0 + interval '1 month')::date + 19, true);
  if (select valor from public.lancamentos where parcela_grupo = v_grupo and parcela_num = 1) <> 300
     or (select valor from public.lancamentos where parcela_grupo = v_grupo and parcela_num = 3) <> 350
     or extract(day from (select data_vencimento from public.lancamentos where parcela_grupo = v_grupo and parcela_num = 3)) <> 20 then
    raise exception 'FALHOU: alterar parcelas seguintes';
  end if;

  -- Cancelar venda: 2 contas pendentes saem, a paga fica; reativar traz de volta. Vale mesmo para a assistente sem financeiro.
  v_ev := public.criar_evento(a, 'Venda que cancela', 'infantil', 'decoracao', 'cccccccc-0000-0000-0000-00000000000a',
                              (current_date + 40), 'Louveira', 2000, 30, current_date, conta, null, null, null, false);
  update public.lancamentos set data_pagamento = current_date where evento_id = v_ev and descricao like 'Entrada%';
  insert into public.lancamentos (empresa_id, tipo, valor, data_vencimento, conta_id, categoria_id, evento_id, descricao)
  values (a, 'saida', 150, current_date + 30, conta, v_cat, v_ev, 'Flores');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
  update public.eventos set status = 'cancelado' where id = v_ev;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  select count(*) into n from public.lancamentos where evento_id = v_ev and excluido_em is null;
  if n <> 1 then raise exception 'FALHOU: cancelar deixou % conta(s) ativa(s), esperado só a entrada paga', n; end if;
  select count(*) into n from public.lancamentos where evento_id = v_ev and cancelado_com_evento;
  if n <> 2 then raise exception 'FALHOU: cancelar marcou % conta(s), esperado 2', n; end if;
  update public.eventos set status = 'confirmado' where id = v_ev;
  select count(*) into n from public.lancamentos where evento_id = v_ev and excluido_em is null;
  if n <> 3 then raise exception 'FALHOU: reativar trouxe % conta(s), esperado 3', n; end if;

  -- Outra empresa não altera nem vê nada disso.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
  begin
    perform public.alterar_lancamento(v_l, 1, current_date, true);
    raise exception 'FALHOU: outra empresa alterou lançamento da A';
  exception when insufficient_privilege then null;
  end;
  update public.eventos set status = 'cancelado' where id = v_ev;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: outra empresa cancelou venda da A'; end if;
  raise notice 'ok 11. Cancelar venda leva as contas pendentes e reativar traz; mês recorrente apagado não volta; alterar este e os seguintes';
end $$;

-- ---------------------------------------------------------------------------
-- 12. Fotos das peças: bucket privado; só proprietária e assistente da empresa veem e enviam
-- ---------------------------------------------------------------------------
reset role;
set local role authenticated;
do $$
declare
  a constant uuid := 'eeeeeeee-0000-0000-0000-00000000000a';
  b constant uuid := 'eeeeeeee-0000-0000-0000-00000000000b';
  v_peca uuid; v_nome text; n int;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  insert into public.pecas (empresa_id, codigo, nome) values (a, 'F1', 'Painel redondo') returning id into v_peca;
  v_nome := a || '/' || v_peca || '-1766400000000.webp';
  insert into storage.objects (bucket_id, name) values ('pecas', v_nome), ('pecas', replace(v_nome, '.webp', '-p.webp'));
  update public.pecas set foto = v_nome where id = v_peca;
  begin
    update public.pecas set foto = b || '/' || v_peca || '-1766400000000.webp' where id = v_peca;
    raise exception 'FALHOU: foto apontando para a pasta de outra empresa';
  exception when check_violation then null;
  end;
  begin
    update public.pecas set foto = 'qualquer/coisa.png' where id = v_peca;
    raise exception 'FALHOU: aceitou caminho de foto inválido';
  exception when check_violation then null;
  end;
  -- Assistente da A vê e envia.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
  select count(*) into n from storage.objects where bucket_id = 'pecas';
  if n <> 2 then raise exception 'FALHOU: assistente vê % foto(s), esperado 2', n; end if;
  insert into storage.objects (bucket_id, name) values ('pecas', a || '/' || v_peca || '-1766400000001.webp');
  -- Freelancer da A e a empresa B: não veem, não enviam, não apagam.
  foreach v_nome in array array['00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000b1'] loop
    perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', v_nome), true);
    select count(*) into n from storage.objects where bucket_id = 'pecas';
    if n <> 0 then raise exception 'FALHOU: % vê % foto(s) da A', v_nome, n; end if;
    begin
      insert into storage.objects (bucket_id, name) values ('pecas', a || '/intrusa-1766400000002.webp');
      raise exception 'FALHOU: % enviou foto na pasta da A', v_nome;
    exception when insufficient_privilege then null;
    end;
    delete from storage.objects where bucket_id = 'pecas';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FALHOU: % apagou fotos da A', v_nome; end if;
  end loop;
  -- A empresa B tem a própria pasta.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
  insert into storage.objects (bucket_id, name) values ('pecas', b || '/' || gen_random_uuid() || '-1766400000003.webp');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  select count(*) into n from storage.objects where bucket_id = 'pecas';
  if n <> 3 then raise exception 'FALHOU: proprietária da A vê % foto(s), esperado 3 (sem as da B)', n; end if;
  -- Sessão sem usuário: nada.
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  select count(*) into n from storage.objects where bucket_id = 'pecas';
  if n <> 0 then raise exception 'FALHOU: sessão sem usuário vê fotos'; end if;
  raise notice 'ok 12. Fotos das peças: pasta por empresa, só proprietária e assistente; freelancer, outra empresa e sessão sem usuário sem acesso';
end $$;
-- Visitante sem login (anon): as políticas das fotos são só para quem está logado.
reset role;
set local role anon;
do $$
declare n int;
begin
  begin
    select count(*) into n from storage.objects where bucket_id = 'pecas';
    if n <> 0 then raise exception 'FALHOU: visitante vê % foto(s)', n; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
\echo 'TESTE DE ISOLAMENTO: TUDO OK'
rollback;
