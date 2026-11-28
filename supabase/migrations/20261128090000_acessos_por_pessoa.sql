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
