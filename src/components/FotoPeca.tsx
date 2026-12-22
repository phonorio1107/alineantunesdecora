import { useQuery } from '@tanstack/react-query'
import { ImageOff, Package } from 'lucide-react'
import { urlDaFoto } from '../lib/fotos'

/** Foto (ou miniatura) da peça. Sem foto, mostra um ícone no mesmo tamanho, para a lista não pular. */
export function FotoPeca({ foto, nome, tamanho = 44, grande = false }: { foto: string | null | undefined; nome: string; tamanho?: number; grande?: boolean }) {
  const url = useQuery({
    queryKey: ['foto', foto, grande],
    enabled: !!foto,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: 1,
    queryFn: () => urlDaFoto(foto!, !grande),
  })
  const estilo = grande
    ? { width: '100%', aspectRatio: '4 / 3' }
    : { width: tamanho, height: tamanho, flex: `0 0 ${tamanho}px` }
  return (
    <span className={`foto-peca${grande ? ' grande' : ''}`} style={estilo} aria-hidden={!foto || undefined}>
      {foto && url.data ? <img src={url.data} alt={`Foto: ${nome}`} loading="lazy" decoding="async" />
        : foto && url.isError ? <ImageOff size={grande ? 28 : 18} aria-label="Foto indisponível" />
        : <Package size={grande ? 28 : 18} aria-hidden="true" />}
    </span>
  )
}
