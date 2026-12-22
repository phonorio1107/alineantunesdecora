// Fotos das peças do estoque. Uma por peça, só para uso interno (nunca vai para orçamento ou contrato).
// A foto é comprimida no próprio aparelho antes de subir: uma versão de ~800 px (~100 KB) e uma
// miniatura de ~240 px (~15 KB) para as listas. Assim 300 peças ocupam ~35 MB do 1 GB do plano gratuito.
// Arquivos no bucket privado "pecas", numa pasta por empresa: <empresa>/<peca>-<versão>.webp|.jpg
import { supabase, modoDemo } from './supabase'

const BUCKET = 'pecas'
const GRANDE = 800
const MINI = 240

/** Caminho da miniatura a partir do caminho da foto: "...-123.webp" → "...-123-p.webp". */
export const caminhoMiniatura = (foto: string) => foto.replace(/\.(webp|jpg)$/, '-p.$1')

async function carregarImagem(arquivo: Blob): Promise<ImageBitmap | HTMLImageElement> {
  // createImageBitmap já gira a foto de acordo com o celular (EXIF) nos navegadores atuais.
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }) } catch { /* cai para <img> */ }
  }
  const url = URL.createObjectURL(arquivo)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

function redimensionar(img: ImageBitmap | HTMLImageElement, lado: number) {
  const w = 'naturalWidth' in img ? img.naturalWidth : img.width
  const h = 'naturalHeight' in img ? img.naturalHeight : img.height
  const escala = Math.min(1, lado / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * escala))
  c.height = Math.max(1, Math.round(h * escala))
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Este aparelho não conseguiu preparar a foto.')
  ctx.fillStyle = '#ffffff' // foto com fundo transparente não fica preta no JPEG
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return c
}

const paraBlob = (c: HTMLCanvasElement, tipo: string, q: number) =>
  new Promise<Blob | null>((ok) => c.toBlob((b) => ok(b), tipo, q))

/** Comprime a foto: WebP onde o aparelho sabe gerar; senão JPEG (alguns iPhones). */
export async function comprimirFoto(arquivo: File) {
  if (!arquivo.type.startsWith('image/')) throw new Error('Escolha uma foto (imagem).')
  const img = await carregarImagem(arquivo)
  const grandeC = redimensionar(img, GRANDE)
  const miniC = redimensionar(img, MINI)
  let grande = await paraBlob(grandeC, 'image/webp', 0.8)
  let ext: 'webp' | 'jpg' = 'webp'
  if (!grande || grande.type !== 'image/webp') {
    grande = await paraBlob(grandeC, 'image/jpeg', 0.82)
    ext = 'jpg'
  }
  const mini = await paraBlob(miniC, ext === 'webp' ? 'image/webp' : 'image/jpeg', 0.75)
  if (!grande || !mini) throw new Error('Não foi possível preparar a foto. Tente outra.')
  return { grande, mini, ext, tipo: ext === 'webp' ? 'image/webp' : 'image/jpeg' }
}

// Prévia: as fotos ficam só na memória da aba (somem ao recarregar), como o resto dos dados de exemplo.
const memoria = new Map<string, Blob>()

/** Envia a foto nova da peça, grava o caminho na peça e apaga a foto antiga. Devolve o caminho novo. */
export async function enviarFoto(empresaId: string, pecaId: string, arquivo: File, fotoAntiga: string | null) {
  const f = await comprimirFoto(arquivo)
  const caminho = `${empresaId}/${pecaId}-${Date.now()}.${f.ext}`
  if (modoDemo) {
    memoria.set(caminho, f.grande)
    memoria.set(caminhoMiniatura(caminho), f.mini)
  } else {
    const opcoes = { contentType: f.tipo, cacheControl: '31536000', upsert: false }
    const a = await supabase.storage.from(BUCKET).upload(caminho, f.grande, opcoes)
    if (a.error) throw new Error(`Não foi possível enviar a foto: ${a.error.message}`)
    const b = await supabase.storage.from(BUCKET).upload(caminhoMiniatura(caminho), f.mini, opcoes)
    if (b.error) {
      await supabase.storage.from(BUCKET).remove([caminho])
      throw new Error(`Não foi possível enviar a foto: ${b.error.message}`)
    }
  }
  const r = await supabase.from('pecas').update({ foto: caminho }).eq('id', pecaId)
  if (r.error) {
    await apagarArquivos(caminho)
    throw new Error(`Não foi possível ligar a foto à peça: ${r.error.message}`)
  }
  if (fotoAntiga) await apagarArquivos(fotoAntiga)
  return caminho
}

/** Tira a foto da peça (e apaga os arquivos). */
export async function removerFoto(pecaId: string, foto: string) {
  const r = await supabase.from('pecas').update({ foto: null }).eq('id', pecaId)
  if (r.error) throw new Error(`Não foi possível tirar a foto: ${r.error.message}`)
  await apagarArquivos(foto)
}

async function apagarArquivos(foto: string) {
  if (modoDemo) { memoria.delete(foto); memoria.delete(caminhoMiniatura(foto)); return }
  // Se não conseguir apagar, só sobra um arquivo órfão: não impede o uso.
  await supabase.storage.from(BUCKET).remove([foto, caminhoMiniatura(foto)]).catch(() => undefined)
}

/** Baixa a foto (bucket privado, com o login de quem está usando) e devolve um endereço local para o <img>. */
export async function urlDaFoto(foto: string, mini: boolean) {
  const caminho = mini ? caminhoMiniatura(foto) : foto
  const blob = modoDemo ? memoria.get(caminho) : (await supabase.storage.from(BUCKET).download(caminho)).data
  if (!blob) throw new Error('Foto não encontrada.')
  return URL.createObjectURL(blob)
}
