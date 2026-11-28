-- =============================================================================
-- Aline Antunes Decora · acesso sob medida (28/11/2026): a Amanda usa tudo, menos a aba Relatórios
-- Antes: Authentication → Users → "Add user" → crie a conta dela (e-mail e senha, "Auto Confirm User").
-- Cole tudo no SQL Editor e clique em Run. Se aparecer o aviso sobre RLS, escolha "Run and enable RLS".
-- Não apaga nem muda dado de ninguém. Quem já tem acesso continua com tudo.
-- =============================================================================

begin;

-- Acesso sob medida por pessoa (28/11/2026): a Amanda usa o sistema todo, menos a aba Relatórios.
-- Dois ajustes por pessoa, ambos "sim" por padrão (quem já existe não perde nada):
--   relatorios_liberado : vê a aba Relatórios (resumo do mês, fôlego, fechar mês).
--   gerencia_equipe     : convida, muda perfil e remove pessoas da empresa.
-- Relatórios é uma tela que soma os lançamentos: o bloqueio dela é da tela. Os números continuam
-- acessíveis a quem vê os Lançamentos (o banco decide isso por perfil e por financeiro liberado).

alter table public.usuarios_empresas
  add column relatorios_liberado boolean not null default true,
  add column gerencia_equipe boolean not null default true;

create function privado.gerencia_equipe(p_empresa uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.usuarios_empresas ue
    where ue.empresa_id = p_empresa and ue.usuario_id = auth.uid() and ue.excluido_em is null
      and ue.papel = 'proprietaria' and ue.gerencia_equipe
  );
$$;
revoke all on function privado.gerencia_equipe(uuid) from public;
grant execute on function privado.gerencia_equipe(uuid) to authenticated;

-- Quem não gerencia a equipe continua vendo a lista (select), mas não mexe nela.
drop policy usuarios_empresas_insert on public.usuarios_empresas;
drop policy usuarios_empresas_update on public.usuarios_empresas;
drop policy usuarios_empresas_delete on public.usuarios_empresas;
create policy usuarios_empresas_insert on public.usuarios_empresas for insert to authenticated
  with check (privado.gerencia_equipe(empresa_id));
create policy usuarios_empresas_update on public.usuarios_empresas for update to authenticated
  using (privado.gerencia_equipe(empresa_id)) with check (privado.gerencia_equipe(empresa_id));
create policy usuarios_empresas_delete on public.usuarios_empresas for delete to authenticated
  using (privado.gerencia_equipe(empresa_id) and usuario_id <> auth.uid());

-- Amanda: usa o sistema todo (financeiro, contratos, CPF, clientes, vendas, estoque, agenda),
-- sem a aba Relatórios e sem mexer na equipe (não convida, não remove, não muda perfil de ninguém).
do $$
declare
  v_email constant text := 'amandadossantossouza@hotmail.com';
  v_user uuid;
  v_emp uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(trim(v_email));
  if v_user is null then
    raise exception 'Usuário % não encontrado em Authentication → Users. Crie a conta dela primeiro.', v_email;
  end if;
  select id into v_emp from public.empresas where excluido_em is null order by criado_em limit 1;
  if v_emp is null then
    raise exception 'Nenhuma empresa criada ainda.';
  end if;
  if exists (select 1 from public.usuarios_empresas where usuario_id = v_user and excluido_em is null) then
    update public.usuarios_empresas
    set papel = 'proprietaria', relatorios_liberado = false, gerencia_equipe = false
    where usuario_id = v_user and empresa_id = v_emp and excluido_em is null;
  else
    insert into public.usuarios_empresas (empresa_id, usuario_id, papel, relatorios_liberado, gerencia_equipe)
    values (v_emp, v_user, 'proprietaria', false, false);
  end if;
  raise notice 'Pronto: % usa o sistema todo, sem Relatórios e sem gerenciar a equipe.', v_email;
end $$;

insert into controle.migracoes (nome, como) values ('20261128090000_acessos_por_pessoa.sql', 'sql editor')
on conflict (nome) do nothing;

commit;
