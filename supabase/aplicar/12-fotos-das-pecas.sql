-- =============================================================================
-- Aline Antunes Decora · 22/12/2026: fotos das peças do estoque
-- Cria a "pasta" de fotos (bucket PRIVADO "pecas", só imagens, até 2 MB por arquivo), as regras de acesso
-- (só proprietária e assistente da empresa) e o campo da foto em cada peça.
-- Cole tudo no SQL Editor do Supabase e clique em Run. Roda uma vez só. Não apaga nem muda nenhum dado.
-- =============================================================================

begin;

alter table public.pecas add column foto text
  check (foto ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}-[0-9]{10,16}\.(webp|jpg)$' and split_part(foto, '/', 1) = empresa_id::text);
comment on column public.pecas.foto is 'Caminho da foto no bucket "pecas" (a miniatura tem -p antes da extensão). Vazio = sem foto.';

-- Bucket privado, só imagens comprimidas, até 2 MB por arquivo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pecas', 'pecas', false, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp', 'image/jpeg'];

-- Quem pode mexer na pasta de uma empresa: proprietária e assistente dela (freelancer e outras empresas, nada).
create function privado.pode_fotos_estoque(p_pasta text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.usuarios_empresas ue
    where ue.empresa_id::text = p_pasta and ue.usuario_id = auth.uid() and ue.excluido_em is null
      and ue.papel in ('proprietaria', 'assistente')
  );
$$;
revoke all on function privado.pode_fotos_estoque(text) from public;
grant execute on function privado.pode_fotos_estoque(text) to authenticated;

create policy pecas_fotos_select on storage.objects for select to authenticated
  using (bucket_id = 'pecas' and privado.pode_fotos_estoque((storage.foldername(name))[1]));
create policy pecas_fotos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'pecas' and privado.pode_fotos_estoque((storage.foldername(name))[1]));
create policy pecas_fotos_update on storage.objects for update to authenticated
  using (bucket_id = 'pecas' and privado.pode_fotos_estoque((storage.foldername(name))[1]))
  with check (bucket_id = 'pecas' and privado.pode_fotos_estoque((storage.foldername(name))[1]));
create policy pecas_fotos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'pecas' and privado.pode_fotos_estoque((storage.foldername(name))[1]));

-- A lista do estoque passa a trazer a foto (coluna nova no fim, como a view pede).
create or replace view public.estoque_pecas with (security_invoker = true) as
select p.id, p.empresa_id, p.codigo, p.nome, p.categoria, p.tipo, p.custo_unitario, p.observacoes, p.criado_em, p.atualizado_em,
       coalesce(sum(m.quantidade), 0)::int as quantidade,
       p.foto
from public.pecas p
left join public.estoque_movimentos m on m.peca_id = p.id and m.empresa_id = p.empresa_id
where p.excluido_em is null
group by p.id;

insert into controle.migracoes (nome, como) values ('20261222090000_fotos_das_pecas.sql', 'sql editor')
on conflict (nome) do nothing;

commit;
