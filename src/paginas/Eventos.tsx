import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Download, FileSignature, FileText, Handshake, Plus, Receipt, Send } from 'lucide-react'
import { useAvisar, useEmpresa, useFolhas } from '../app/contexto'
import {
  useContratos,
  buscarDocumento, useAtualizarEvento, useCategorias, useClientes, useContas, useCriarInscricao, useEventos, useFecharOrcamento, useInscricoes,
  useItens, useMarcarPago, usePagarInscricao, useResultadosEventos,
} from '../data/consultas'
import type { Areas, DadosContrato, Evento, FonteReceita, Lancamento, ResultadoEvento, StatusEvento } from '../data/tipos'
import { esquemaInscricao, valorEmReais } from '../data/esquemas'
import { LinhaLancamento, Situacao } from '../components/LinhaLancamento'
import { Campo, Carregando, Confirmar, ErroCaixa, Exportar, Folha, Vazio } from '../components/ui'
import { Conferencia, ItensVenda } from '../components/ItensVenda'
import { baixarContrato, baixarPdfEvento, baixarRecibo, gerarOrcamento } from '../export/acoes'
import { areasDe, areasSomam, cartaoComJuros, lucroEvento, parcelasSugeridas, totalItens } from '../lib/calculos'
import { addDias, dataBR, formatBRL, formatBRL0, formatPct, formatTelefone, hoje, MESES } from '../lib/format'
import { mensagemErro, verificar } from '../lib/erros'
import { capitalizarNome, formatarValorDigitado, mascaraTelefone } from '../lib/mascaras'
import { EmitirFolha } from './Contratos'
import { supabase } from '../lib/supabase'
import { useQuery } from '@tanstack/react-query'

export const FONTE_NOME = { decoracao: 'Decoração', assessoria: 'Assessoria', workshop: 'Workshop' } as const
const STATUS_NOME: Record<StatusEvento, string> = { orcamento: 'Orçamento', confirmado: 'Confirmado', realizado: 'Realizado', cancelado: 'Cancelado' }

export type Aba = 'orcamentos' | 'contratos' | 'eventos'
/** Em que etapa a venda está: orçamento, contrato (fechada, festa por vir) ou evento (festa passou ou cancelada). */
export const etapaDe = (e: Pick<Evento, 'status' | 'data_evento'>): Aba =>
  e.status === 'orcamento' ? 'orcamentos' : e.status === 'confirmado' && e.data_evento >= hoje() ? 'contratos' : 'eventos'
const naoFechou = (e: Evento) => e.status === 'cancelado' && !e.fechado_em

export function CartaoEvento({ evento: e, resultado }: { evento: Evento; resultado?: ResultadoEvento }) {
  const { empresaId, veFinanceiro } = useEmpresa()
  const clientes = useClientes(empresaId)
  const cliente = clientes.data?.find((c) => c.id === e.cliente_id)
  const l = resultado ? lucroEvento(resultado) : null
  const recebido = Number(resultado?.recebido ?? 0)
  const pct = l && l.receita ? Math.min(100, (recebido / l.receita) * 100) : 0
  return (
    <Link className="evento" to={`/vendas/${e.id}`}>
      <span className="data-bloco"><b>{e.data_evento.slice(8, 10)}</b><span>{MESES[Number(e.data_evento.slice(5, 7)) - 1].slice(0, 3)}</span></span>
      <span className="cresce">
        <span className="t">{e.titulo}</span>
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {areasDe(e).map((a) => <span key={a} className="pill marca">{FONTE_NOME[a]}</span>)}
          {e.status !== 'confirmado' ? <span className={`pill ${e.status === 'cancelado' ? 'ruim' : e.status === 'orcamento' ? 'atencao' : 'bom'}`}>{naoFechou(e) ? 'Não fechou' : STATUS_NOME[e.status]}</span> : null}
          <span className="muted" style={{ fontSize: 14 }}>{cliente?.nome ?? e.cidade ?? ''}</span>
        </span>
        {veFinanceiro && l ? (
          <span className="muted num" style={{ fontSize: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
            Recebido {formatBRL0(recebido)} de {formatBRL0(l.receita)}
            <span className="medidor"><i style={{ width: `${pct}%` }} /></span>
          </span>
        ) : null}
      </span>
    </Link>
  )
}

/** As três etapas da venda, com a atual marcada. */
function Etapas({ evento: e }: { evento: Evento }) {
  const atual = etapaDe(e)
  const ordem: Aba[] = ['orcamentos', 'contratos', 'eventos']
  const i = e.status === 'realizado' ? 3 : ordem.indexOf(atual)
  const nomes = ['Orçamento', 'Contrato', 'Evento']
  if (e.status === 'cancelado') return null
  return (
    <ol className="passos" aria-label="Etapa da venda">
      {nomes.map((n, k) => (
        <li key={n} className={k < i ? 'feito' : k === i ? 'agora' : ''} aria-current={k === i ? 'step' : undefined}>
          <span className="passo-bola" aria-hidden="true">{k < i ? <Check size={14} /> : k + 1}</span>{n}
        </li>
      ))}
    </ol>
  )
}

// ---------------------------------------------------------------------------
// Detalhe do evento
// ---------------------------------------------------------------------------
export function EventoDetalhe() {
  const { id = '' } = useParams()
  const { empresaId, empresa, veFinanceiro, ehProprietaria } = useEmpresa()
  const { abrir } = useFolhas()
  const avisar = useAvisar()
  const eventos = useEventos(empresaId)
  const clientes = useClientes(empresaId)
  const resultados = useResultadosEventos(empresaId)
  const categorias = useCategorias(empresaId)
  const atualizar = useAtualizarEvento()
  const marcar = useMarcarPago()
  const [gerando, setGerando] = useState<string | null>(null)
  const [fechando, setFechando] = useState(false)
  const [emitindo, setEmitindo] = useState(false)
  const [desistindo, setDesistindo] = useState(false)
  const [cancelandoVenda, setCancelandoVenda] = useState(false)
  const [orcamentoPdf, setOrcamentoPdf] = useState(false)
  const contratos = useContratos(empresaId, ehProprietaria)
  const [baixandoContrato, setBaixandoContrato] = useState(false)
  // Lançamentos do evento: busca direta (o evento pode estar fora do período carregado no painel).
  const lancs = useQuery({
    queryKey: ['lancamentos', empresaId, 'evento', id],
    enabled: veFinanceiro && !!id,
    queryFn: async () => (verificar('lançamentos do evento', await supabase.from('lancamentos').select('*').eq('evento_id', id).is('excluido_em', null).order('data_vencimento')) ?? []) as Lancamento[],
  })
  const ev = eventos.data?.find((e) => e.id === id)
  if (eventos.isPending) return <Carregando />
  if (eventos.isError) return <ErroCaixa erro={eventos.error} aoTentar={() => eventos.refetch()} />
  if (!ev) return <Vazio titulo="Venda não encontrada."><Link className="btn btn-s" to="/vendas">Voltar para vendas</Link></Vazio>

  const cliente = clientes.data?.find((c) => c.id === ev.cliente_id)
  const res = resultados.data?.find((r) => r.evento_id === ev.id)
  const l = res ? lucroEvento(res) : { receita: Number(ev.valor_fechado), custos: 0, lucro: Number(ev.valor_fechado), margem: 1 }
  const nomeCat = (cid: string) => categorias.data?.find((c) => c.id === cid)?.nome ?? '—'
  const lista = lancs.data ?? []
  const parcelas = lista.filter((x) => x.tipo === 'entrada')
  const custos = lista.filter((x) => x.tipo === 'saida')
  const ws = ev.fonte === 'workshop'
  const orc = ev.status === 'orcamento'
  const aba = etapaDe(ev)

  const recibo = async (lanc: Lancamento) => {
    setGerando(lanc.id)
    try {
      const doc = cliente && ehProprietaria ? await buscarDocumento(cliente.id) : null
      await baixarRecibo({ empresa, lancamento: lanc, evento: ev, clienteNome: cliente?.nome ?? 'Cliente', clienteDoc: doc })
    } finally {
      setGerando(null)
    }
  }

  return (
    <>
      <Link className="voltar" to={`/vendas?aba=${aba}`}><ArrowLeft size={18} aria-hidden="true" />{aba === 'orcamentos' ? 'Orçamentos' : aba === 'contratos' ? 'Contratos' : 'Eventos'}</Link>
      <Etapas evento={ev} />
      <div className="cabecalho">
        <div>
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {areasDe(ev).map((a) => <span key={a} className="pill marca">{FONTE_NOME[a]}{(ev.areas && Object.keys(ev.areas).length > 1 && Number(ev.areas[a])) ? ` · ${formatBRL0(Number(ev.areas[a]))}` : ''}</span>)}
            <span className={`pill ${ev.status === 'realizado' ? 'bom' : ev.status === 'cancelado' ? 'ruim' : orc ? 'atencao' : 'neutro'}`}>{naoFechou(ev) ? 'Não fechou' : STATUS_NOME[ev.status]}</span>
          </span>
          <h1>{ev.titulo}</h1>
          <p className="muted">{dataBR(ev.data_evento)}{cliente ? ` · ${cliente.nome}${cliente.telefone ? ` · ${formatTelefone(cliente.telefone)}` : ''}` : ''}{ev.cidade ? ` · ${ev.cidade}` : ''}</p>
        </div>
        <div className="acoes">
          {orc ? (
            <>
              <button type="button" className="btn btn-g" onClick={() => setDesistindo(true)}>Não fechou</button>
              <button type="button" className="btn btn-s" onClick={() => setOrcamentoPdf(true)}><FileText size={18} aria-hidden="true" />Orçamento em PDF</button>
              <button type="button" className="btn btn-p" onClick={() => setFechando(true)}><Handshake size={20} aria-hidden="true" />Fechar venda</button>
            </>
          ) : (
            <>
              {veFinanceiro ? (
                <Exportar rotulo="Resumo" opcoes={[{ rotulo: 'Resumo do evento (PDF)', formato: 'pdf', gerar: async () => {
                  const insc = ws ? (await supabase.from('inscricoes_workshop').select('*').eq('evento_id', ev.id).is('excluido_em', null)).data ?? [] : undefined
                  await baixarPdfEvento({ empresa, evento: ev, clienteNome: cliente?.nome ?? null, lancamentos: lista, nomeCategoria: nomeCat, resultado: res, inscricoes: insc })
                } }]} />
              ) : null}
              {ehProprietaria && !ws && ev.status !== 'cancelado' ? (() => {
                // Já tem contrato valendo: baixar o mesmo (sem criar versão). Versão nova só se mudou algo.
                const atual = (contratos.data ?? []).filter((c) => c.evento_id === ev.id && !c.cancelado_em).sort((a, b) => b.versao - a.versao)[0]
                return atual ? (
                  <>
                    <button type="button" className="btn btn-s" disabled={baixandoContrato}
                      onClick={async () => { setBaixandoContrato(true); try { await baixarContrato(atual) } finally { setBaixandoContrato(false) } }}>
                      <Download size={18} aria-hidden="true" />{baixandoContrato ? 'Baixando…' : `Baixar contrato V.${atual.versao}`}
                    </button>
                    <button type="button" className="btn btn-g" onClick={() => setEmitindo(true)}>Nova versão</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-s" onClick={() => setEmitindo(true)}><FileSignature size={18} aria-hidden="true" />Gerar contrato</button>
                )
              })() : null}
              {veFinanceiro ? <button type="button" className="btn btn-p" onClick={() => abrir({ tipo: 'lancar', lancamentoTipo: 'saida', eventoId: ev.id })}><Plus size={20} aria-hidden="true" />Lançar custo</button> : null}
            </>
          )}
        </div>
      </div>
      {desistindo ? (
        <Confirmar titulo="Este orçamento não fechou?" texto="Ele sai da lista de orçamentos e fica guardado como “Não fechou”. Nada é apagado." rotulo="Marcar que não fechou" perigo={false} ocupado={atualizar.isPending}
          aoCancelar={() => setDesistindo(false)} aoConfirmar={async () => { await atualizar.mutateAsync({ id: ev.id, status: 'cancelado' }); setDesistindo(false); avisar('Orçamento marcado como não fechado') }} />
      ) : null}

      {orc ? <Rascunho evento={ev} /> : null}

      {veFinanceiro && !orc ? (
        <section className="kv" aria-label="Números do evento">
          <div className="numero"><span className="rot">{ws ? 'Inscrições' : 'Valor fechado'}</span><span className="val">{formatBRL(l.receita)}</span></div>
          <div className="numero"><span className="rot">Recebido</span><span className="val">{formatBRL(Number(res?.recebido ?? 0))}</span><span className="sub">{Number(res?.a_receber ?? 0) ? `${formatBRL0(Number(res?.a_receber))} a receber` : 'Nada pendente'}</span></div>
          <div className="numero"><span className="rot">Custos</span><span className="val">{formatBRL(l.custos)}</span><span className="sub">{custos.length} lançamentos</span></div>
          <div className="numero destaque"><span className="rot">Lucro</span><span className="val">{formatBRL(l.lucro)}</span><span className="sub">margem de {formatPct(l.margem)}</span></div>
        </section>
      ) : null}

      {!orc && !naoFechou(ev) ? (
        <div className="cartao">
          <div className="cartao-h">
            <h2>Situação</h2>
            <div className="chips" role="group" aria-label="Situação do evento">
              {(['confirmado', 'realizado', 'cancelado'] as const).map((st) => (
                <button key={st} type="button" className="chip" aria-pressed={ev.status === st} disabled={atualizar.isPending}
                  onClick={async () => {
                    if (st === ev.status) return
                    if (st === 'cancelado') return setCancelandoVenda(true)
                    const voltando = ev.status === 'cancelado'
                    await atualizar.mutateAsync({ id: ev.id, status: st })
                    avisar(voltando ? 'Venda reativada; as contas em aberto voltaram para o caixa' : `Evento marcado como ${STATUS_NOME[st].toLowerCase()}`)
                  }}>{STATUS_NOME[st]}</button>
              ))}
            </div>
          </div>
          {cancelandoVenda ? (() => {
            const abertas = lista.filter((x) => !x.data_pagamento)
            const receber = abertas.filter((x) => x.tipo === 'entrada').reduce((t, x) => t + Number(x.valor), 0)
            const pagar = abertas.filter((x) => x.tipo === 'saida').reduce((t, x) => t + Number(x.valor), 0)
            return (
              <Confirmar titulo="Cancelar esta venda?"
                texto={veFinanceiro && abertas.length
                  ? `As contas ainda em aberto saem do caixa: ${formatBRL(receber)} a receber e ${formatBRL(pagar)} a pagar. O que já foi pago continua. Se reativar a venda, elas voltam.`
                  : 'As contas ainda em aberto desta venda saem do caixa. O que já foi pago continua. Se reativar a venda, elas voltam.'}
                rotulo="Cancelar venda" ocupado={atualizar.isPending} aoCancelar={() => setCancelandoVenda(false)}
                aoConfirmar={async () => { await atualizar.mutateAsync({ id: ev.id, status: 'cancelado' }); setCancelandoVenda(false); avisar('Venda cancelada; as contas em aberto saíram do caixa') }} />
            )
          })() : null}
          {atualizar.isError ? <p className="erro-caixa" role="alert">{mensagemErro(atualizar.error)}</p> : null}
        </div>
      ) : null}

      {ws ? <><Inscritas evento={ev} /><ItensVenda evento={ev} soMateriais /></> : <ItensVenda evento={ev} />}

      {veFinanceiro && !ws && !orc ? (
        <section className="cartao" aria-labelledby="t-parc">
          <div className="cartao-h">
            <h2 id="t-parc">Parcelas</h2>
            <button type="button" className="btn btn-g btn-sm" onClick={() => abrir({ tipo: 'lancar', lancamentoTipo: 'entrada', eventoId: ev.id })}><Plus size={18} aria-hidden="true" />Adicionar parcela</button>
          </div>
          {marcar.isError ? <p className="erro-caixa" role="alert">{mensagemErro(marcar.error)}</p> : null}
          <div className="linhas">
            {lancs.isPending ? <Carregando /> : parcelas.length ? parcelas.map((p) => (
              <LinhaLancamento key={p.id} l={p} categoria={nomeCat(p.categoria_id)} acao={p.data_pagamento ? (
                <button type="button" className="btn btn-s btn-sm" onClick={() => recibo(p)} disabled={gerando === p.id}><Receipt size={16} aria-hidden="true" />{gerando === p.id ? 'Gerando…' : 'Recibo'}</button>
              ) : (
                <button type="button" className="btn btn-s btn-sm" disabled={marcar.isPending} onClick={async () => { await marcar.mutateAsync({ id: p.id, data: hoje() }); avisar('Parcela recebida') }}>Marcar recebida</button>
              )} />
            )) : <Vazio titulo="Nenhuma parcela." texto="Adicione as parcelas combinadas com o cliente. Toque numa parcela para mudar valor ou data." />}
          </div>
        </section>
      ) : null}

      {veFinanceiro && !orc ? (
        <section className="cartao" aria-labelledby="t-custos">
          <div className="cartao-h"><h2 id="t-custos">Custos do evento</h2><button type="button" className="btn btn-g btn-sm" onClick={() => abrir({ tipo: 'lancar', lancamentoTipo: 'saida', eventoId: ev.id })}><Plus size={18} aria-hidden="true" />Lançar custo</button></div>
          <div className="linhas">
            {custos.length ? custos.map((c) => <LinhaLancamento key={c.id} l={c} categoria={nomeCat(c.categoria_id)} acao={<Situacao l={c} />} />)
              : <Vazio titulo="Nenhum custo lançado." texto="Lance flores, balões, freelancers e deslocamento para ver o lucro real." />}
          </div>
        </section>
      ) : null}

      <Conferencia evento={ev} />
      <Logistica evento={ev} />
      {fechando ? <FecharFolha evento={ev} aoFechar={() => setFechando(false)} /> : null}
      {orcamentoPdf ? <OrcamentoFolha evento={ev} clienteNome={cliente?.nome ?? null} clienteTelefone={cliente?.telefone ?? null} aoFechar={() => setOrcamentoPdf(false)} /> : null}
      {emitindo ? <EmitirFolha eventoInicial={ev.id} aoFechar={() => setEmitindo(false)} /> : null}
    </>
  )
}

/** Orçamento em PDF com a marca: baixar ou mandar direto para a cliente (WhatsApp) pelo compartilhar do celular. */
function OrcamentoFolha({ evento: ev, clienteNome, clienteTelefone, aoFechar }: { evento: Evento; clienteNome: string | null; clienteTelefone: string | null; aoFechar: () => void }) {
  const { empresa } = useEmpresa()
  const avisar = useAvisar()
  const itens = useItens(ev.id)
  const [comRascunho, setComRascunho] = useState(false)
  const [gerando, setGerando] = useState<null | 'baixar' | 'enviar'>(null)
  const [erro, setErro] = useState<string | null>(null)
  const VALIDADE = 10
  const lista = [...(itens.data ?? [])].sort((a, b) => (a.tipo === b.tipo ? a.ordem - b.ordem : a.tipo === 'peca' ? -1 : 1))
  const linhas: DadosContrato['itens'] = lista.length
    ? lista.map((i) => ({ codigo: '', descricao: i.descricao, quantidade: Number(i.quantidade), valor_unitario: Number(i.valor_unitario), tipo: i.tipo }))
    : areasDe(ev).map((a) => ({ codigo: '', descricao: FONTE_NOME[a], quantidade: 1, valor_unitario: Number(ev.areas?.[a] ?? 0) || (areasDe(ev).length === 1 ? Number(ev.valor_fechado) : 0), tipo: 'servico' as const }))
  const somaItens = linhas.reduce((t, i) => t + i.quantidade * i.valor_unitario, 0)
  const total = somaItens > 0 ? somaItens : Number(ev.valor_fechado)
  // 10 dias, mas nunca depois da véspera do evento (e nunca antes de hoje).
  const vespera = addDias(ev.data_evento, -1)
  const validoAte = [addDias(hoje(), VALIDADE), vespera < hoje() ? hoje() : vespera].sort()[0]
  const semValor = !(total > 0)
  const gerar = async (modo: 'baixar' | 'enviar') => {
    setErro(null); setGerando(modo)
    try {
      const r = await gerarOrcamento({
        empresa, cliente: clienteNome ? { nome: clienteNome, telefone: clienteTelefone } : null,
        evento: { titulo: ev.titulo, data_evento: ev.data_evento, local_nome: ev.local_nome, cidade: ev.cidade, areas: areasDe(ev).map((a) => FONTE_NOME[a]) },
        itens: linhas, total, emitido_em: hoje(), valido_ate: validoAte, validade_dias: VALIDADE,
        observacoes: comRascunho ? ev.observacoes : null,
      }, modo)
      if (r === 'cancelado') return
      avisar(r === 'compartilhado' ? 'Orçamento enviado' : 'Orçamento baixado. Anexe o PDF na conversa com a cliente.')
      aoFechar()
    } catch (e) {
      setErro(mensagemErro(e))
    } finally {
      setGerando(null)
    }
  }
  return (
    <Folha titulo="Orçamento em PDF" aoFechar={aoFechar}>
      <p className="muted">Sai com a marca, os itens, o total, as condições de pagamento e a validade de {VALIDADE} dias.</p>
      {itens.isPending ? <Carregando /> : (
        <div className="previa">
          <b>{ev.titulo}</b>
          <span>{clienteNome ?? 'Sem cliente'} · {dataBR(ev.data_evento)}</span>
          <span className="num">{lista.length ? `${lista.length} ${lista.length === 1 ? 'item' : 'itens'} · ` : ''}Total {formatBRL(total)}</span>
          <span className="num">Válido até {dataBR(validoAte)}</span>
          {semValor ? <span style={{ color: 'var(--bad)', fontWeight: 600 }}>Sem valor ainda: adicione os itens com preço ou o valor estimado antes de enviar.</span> : null}
        </div>
      )}
      {ev.observacoes ? (
        <label className="chave">
          <span>Incluir as anotações do rascunho <span className="muted">(a cliente vai ler)</span></span>
          <input type="checkbox" checked={comRascunho} onChange={(e) => setComRascunho(e.target.checked)} />
        </label>
      ) : null}
      {erro ? <p className="erro-caixa" role="alert">{erro}</p> : null}
      <div className="acoes">
        <button type="button" className="btn btn-s" disabled={!!gerando || itens.isPending} onClick={() => gerar('baixar')}><Download size={18} aria-hidden="true" />{gerando === 'baixar' ? 'Gerando…' : 'Baixar PDF'}</button>
        <button type="button" className="btn btn-p" disabled={!!gerando || itens.isPending} onClick={() => gerar('enviar')}><Send size={18} aria-hidden="true" />{gerando === 'enviar' ? 'Gerando…' : 'Enviar para a cliente'}</button>
      </div>
    </Folha>
  )
}

/** Rascunho do orçamento: anotações livres (tema, cores, ideias, combinados). */
function Rascunho({ evento: ev }: { evento: Evento }) {
  const atualizar = useAtualizarEvento()
  const avisar = useAvisar()
  const [texto, setTexto] = useState(ev.observacoes ?? '')
  const mudou = texto.trim() !== (ev.observacoes ?? '').trim()
  return (
    <section className="cartao" aria-labelledby="t-rasc">
      <div className="cartao-h">
        <h2 id="t-rasc">Rascunho</h2>
        {Number(ev.valor_fechado) ? <span className="muted num">Valor estimado {formatBRL(Number(ev.valor_fechado))}</span> : null}
      </div>
      <textarea aria-labelledby="t-rasc" rows={4} maxLength={2000} value={texto} onChange={(e) => setTexto(e.target.value)}
        placeholder="Tema, cores, número de convidados, ideias, o que o cliente pediu…" />
      {atualizar.isError ? <p className="erro-caixa" role="alert">{mensagemErro(atualizar.error)}</p> : null}
      {mudou ? (
        <div className="acoes" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-s btn-sm" onClick={() => setTexto(ev.observacoes ?? '')}>Desfazer</button>
          <button type="button" className="btn btn-s btn-sm" disabled={atualizar.isPending} onClick={async () => { await atualizar.mutateAsync({ id: ev.id, observacoes: texto.trim() || null }); avisar('Rascunho salvo') }}><Check size={16} aria-hidden="true" />Salvar rascunho</button>
        </div>
      ) : null}
    </section>
  )
}

/** Fechar o orçamento: vira contrato, com o valor de cada área e as parcelas previstas. */
function FecharFolha({ evento: ev, aoFechar }: { evento: Evento; aoFechar: () => void }) {
  const { empresaId, empresa, veFinanceiro, ehProprietaria } = useEmpresa()
  const avisar = useAvisar()
  const contas = useContas(empresaId)
  const itens = useItens(ev.id)
  const fechar = useFecharOrcamento()
  const atualizarEvento = useAtualizarEvento()
  const doItens = totalItens(itens.data ?? [])
  const inicial = doItens > 0 ? doItens : Number(ev.valor_fechado)
  const paraCampo = (v: number) => (v ? formatarValorDigitado(v.toFixed(2).replace('.', ',')) : '')
  const [areas, setAreas] = useState<FonteReceita[]>(areasDe(ev).filter((a) => a !== 'workshop' || areasDe(ev).length > 1))
  const [valor, setValor] = useState(paraCampo(inicial))
  const [porArea, setPorArea] = useState<Record<string, string>>({})
  const [pct, setPct] = useState(String(empresa.entrada_percentual))
  const [dataEntrada, setDataEntrada] = useState(hoje())
  const [conta, setConta] = useState('')
  const [noCartao, setNoCartao] = useState(false)
  const [vezes, setVezes] = useState(1)
  const [totalCartao, setTotalCartao] = useState('')
  const [dataCartao, setDataCartao] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [fechou, setFechou] = useState(false)
  const [descPct, setDescPct] = useState('')
  const reais = (v: string) => { const r = valorEmReais.safeParse(v || '0'); return r.success ? r.data : NaN }
  // Valor antes do desconto; o desconto (%) sai dele e o "total" daqui para baixo já é o valor final.
  const bruto = reais(valor)
  const pctDesc = Number(String(descPct).replace(',', '.')) || 0
  const desconto = Number.isFinite(bruto) && pctDesc > 0 && pctDesc < 100 ? Math.round(bruto * pctDesc) / 100 : 0
  const total = Number.isFinite(bruto) ? Math.round((bruto - desconto) * 100) / 100 : NaN
  const somaAreas = areas.reduce((t, a) => t + (reais(porArea[a] ?? '') || 0), 0)
  const contaEscolhida = conta || contas.data?.[0]?.id || null
  const prev = parcelasSugeridas(Number.isFinite(total) ? total : 0, Number(pct) || 0)
  const cartaoNoSaldo = noCartao && prev.saldo > 0
  const totalCartaoReais = totalCartao.trim() ? reais(totalCartao) : null
  const cartao = cartaoComJuros(prev.saldo, totalCartaoReais, vezes)

  const confirmar = async () => {
    setErro(null)
    if (!areas.length) return setErro('Escolha ao menos uma área.')
    if (!Number.isFinite(bruto) || bruto <= 0) return setErro('Informe o valor fechado.')
    if (pctDesc < 0 || pctDesc >= 100) return setErro('O desconto vai de 0 a 99%.')
    const valores: Areas = {}
    for (const a of areas) valores[a] = areas.length === 1 ? total : reais(porArea[a] ?? '') || 0
    if (areas.length > 1 && !areasSomam(valores, total)) return setErro(`A soma das áreas (${formatBRL(somaAreas)}) precisa dar ${formatBRL(total)}.`)
    if (veFinanceiro && !contaEscolhida) return setErro('Cadastre uma conta em Configurações para receber as parcelas.')
    if (veFinanceiro && cartaoNoSaldo && totalCartaoReais !== null && !(totalCartaoReais >= prev.saldo)) return setErro(`O total no cartão não pode ser menor que ${formatBRL(prev.saldo)}.`)
    // Guarda o desconto na venda (aparece no contrato); o valor fechado já vai com ele.
    if (desconto > 0 || Number(ev.desconto ?? 0) > 0) {
      await atualizarEvento.mutateAsync({ id: ev.id, desconto, desconto_percentual: desconto > 0 ? pctDesc : null })
    }
    await fechar.mutateAsync({
      evento: ev.id, valor: total, areas: valores, entrada_percentual: Number(pct) || 0, data_entrada: dataEntrada, conta: contaEscolhida,
      cartao: veFinanceiro && cartaoNoSaldo ? { vezes, juros: cartao.juros, data: dataCartao || dataEntrada || hoje() } : null,
    })
    avisar('Venda fechada! Agora ela é um contrato.')
    if (ehProprietaria) setFechou(true)
    else aoFechar()
  }

  if (fechou) {
    return (
      <Folha titulo="Venda fechada" aoFechar={aoFechar}>
        <p>Pronto: <b>{ev.titulo}</b> agora está em Contratos, com a entrada e o saldo previstos. Quer gerar o contrato em PDF para o cliente assinar?</p>
        <div className="acoes">
          <button type="button" className="btn btn-s" onClick={aoFechar}>Depois</button>
          <Link className="btn btn-p" to={`/vendas?aba=contratos`} onClick={aoFechar}><FileSignature size={18} aria-hidden="true" />Ir para Contratos</Link>
        </div>
      </Folha>
    )
  }

  return (
    <Folha titulo="Fechar venda" aoFechar={aoFechar}>
      <p className="muted">O orçamento vira contrato. {itens.data?.some((i) => i.peca_id) ? 'O material de consumo sai do estoque agora; o acervo fica reservado para o dia.' : ''}</p>
      <div className="campo">
        <span className="rotulo" id="f-areas">Áreas</span>
        <div className="chips" role="group" aria-labelledby="f-areas">
          {(['decoracao', 'assessoria', 'workshop'] as const).map((a) => {
            const marcada = areas.includes(a)
            return <button key={a} type="button" className="chip" aria-pressed={marcada} onClick={() => setAreas(marcada ? areas.filter((x) => x !== a) : (['decoracao', 'assessoria', 'workshop'] as const).filter((x) => x === a || areas.includes(x)))}>{marcada ? <Check size={16} aria-hidden="true" /> : null}{FONTE_NOME[a]}</button>
          })}
        </div>
      </div>
      <div className="duas">
        <Campo id="f-valor" rotulo={desconto > 0 ? 'Valor sem desconto' : 'Valor fechado'} dica={doItens > 0 ? `Os itens somam ${formatBRL(doItens)}.` : undefined}>
          <input id="f-valor" className="dinheiro" inputMode="decimal" placeholder="R$ 0,00" value={valor} onChange={(e) => setValor(e.target.value)} onBlur={(e) => setValor(formatarValorDigitado(e.target.value))} autoFocus />
        </Campo>
        <Campo id="f-desc" rotulo="Desconto (%)" dica="Opcional">
          <input id="f-desc" type="number" inputMode="decimal" min={0} max={99} step="0.5" placeholder="0" value={descPct} onChange={(e) => setDescPct(e.target.value)} />
        </Campo>
      </div>
      {desconto > 0 && Number.isFinite(total) ? (
        <div className="previa" aria-live="polite">
          <b className="num">Valor final: {formatBRL(total)}</b>
          <span className="num">{formatBRL(bruto)} − {pctDesc.toLocaleString('pt-BR')}% de desconto ({formatBRL(desconto)}). As parcelas e o contrato saem com o valor final.</span>
        </div>
      ) : null}
      {areas.length > 1 ? (
        <div className="campo">
          <span className="rotulo" id="f-va">Quanto é de cada área?</span>
          <div className="duas" role="group" aria-labelledby="f-va">
            {areas.map((a) => (
              <Campo key={a} id={`f-va-${a}`} rotulo={FONTE_NOME[a]}>
                <input id={`f-va-${a}`} inputMode="decimal" placeholder="R$ 0,00" value={porArea[a] ?? ''} onChange={(e) => setPorArea({ ...porArea, [a]: e.target.value })} onBlur={(e) => setPorArea({ ...porArea, [a]: formatarValorDigitado(e.target.value) })} />
              </Campo>
            ))}
          </div>
          <span className="dica num">Somando {formatBRL(somaAreas)} de {formatBRL(Number.isFinite(total) ? total : 0)}. Serve para o relatório de lucro por área.</span>
        </div>
      ) : null}
      {veFinanceiro ? (
        <>
          <div className="duas">
            <Campo id="f-pct" rotulo="Entrada (%)"><input id="f-pct" type="number" min={0} max={100} value={pct} onChange={(e) => setPct(e.target.value)} /></Campo>
            <Campo id="f-dent" rotulo="Data da entrada"><input id="f-dent" type="date" value={dataEntrada} onChange={(e) => setDataEntrada(e.target.value)} /></Campo>
          </div>
          <Campo id="f-conta" rotulo="Conta que recebe">
            <select id="f-conta" value={contaEscolhida ?? ''} onChange={(e) => setConta(e.target.value)}>{(contas.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
          </Campo>
          {prev.saldo > 0 ? (
            <div className="campo">
              <span className="rotulo" id="f-forma">{prev.entrada > 0 ? 'Como o cliente paga o saldo?' : 'Como o cliente paga?'}</span>
              <div className="seg" role="group" aria-labelledby="f-forma">
                <button type="button" aria-pressed={!noCartao} onClick={() => setNoCartao(false)}>Pix ou transferência</button>
                <button type="button" aria-pressed={noCartao} onClick={() => setNoCartao(true)}>Cartão de crédito</button>
              </div>
            </div>
          ) : null}
          {cartaoNoSaldo ? (
            <>
              <div className="duas">
                <Campo id="f-vezes" rotulo="Em quantas vezes?">
                  <select id="f-vezes" value={vezes} onChange={(e) => setVezes(Number(e.target.value))}>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}x</option>)}
                  </select>
                </Campo>
                <Campo id="f-ctotal" rotulo="Total com juros" dica="O que a maquininha mostra">
                  <input id="f-ctotal" inputMode="decimal" placeholder={formatBRL(prev.saldo)} value={totalCartao} onChange={(e) => setTotalCartao(e.target.value)} onBlur={(e) => setTotalCartao(formatarValorDigitado(e.target.value))} />
                </Campo>
              </div>
              <Campo id="f-dcartao" rotulo="Dia que passa no cartão" dica="O valor cai de uma vez na conta">
                <input id="f-dcartao" type="date" value={dataCartao || dataEntrada} onChange={(e) => setDataCartao(e.target.value)} />
              </Campo>
            </>
          ) : null}
          <div className="previa" aria-live="polite">
            <b>Parcelas previstas</b>
            {prev.entrada > 0 ? <span className="num">Entrada {formatBRL(prev.entrada)} em {dataBR(dataEntrada || hoje())}</span> : null}
            {prev.saldo > 0 ? (cartaoNoSaldo ? (
              <>
                <span className="num">{prev.entrada > 0 ? 'Saldo' : 'Valor'} {formatBRL(prev.saldo)} no cartão em {dataBR(dataCartao || dataEntrada || hoje())}, de uma vez</span>
                <span className="num">Cliente paga {formatBRL(cartao.total)} em {cartao.vezes}x de {formatBRL(cartao.parcela)}{cartao.juros > 0 ? ` (juros ${formatBRL(cartao.juros)}, fora do lucro)` : ''}</span>
              </>
            ) : (
              <span className="num">Saldo {formatBRL(prev.saldo)} até {dataBR(addDias(ev.data_evento, -Number(empresa.dias_saldo_antes_evento)))}</span>
            )) : null}
          </div>
        </>
      ) : <p className="muted">As parcelas ficam para quem cuida do financeiro cadastrar.</p>}
      {erro || fechar.isError || atualizarEvento.isError ? <p className="erro-caixa" role="alert">{erro ?? mensagemErro(fechar.error ?? atualizarEvento.error)}</p> : null}
      <div className="acoes">
        <button type="button" className="btn btn-s" onClick={aoFechar}>Cancelar</button>
        <button type="button" className="btn btn-p" onClick={confirmar} disabled={fechar.isPending}><Handshake size={18} aria-hidden="true" />{fechar.isPending ? 'Fechando…' : 'Fechar venda'}</button>
      </div>
    </Folha>
  )
}

function Logistica({ evento: ev }: { evento: Evento }) {
  const atualizar = useAtualizarEvento()
  const avisar = useAvisar()
  const [editando, setEditando] = useState(false)
  const local = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '')
  const [v, setV] = useState({ local_nome: ev.local_nome ?? '', local_endereco: ev.local_endereco ?? '', entrega: local(ev.entrega_em), devolucao: local(ev.devolucao_em) })
  const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')
  const salvar = async () => {
    await atualizar.mutateAsync({
      id: ev.id, local_nome: v.local_nome.trim() || null, local_endereco: v.local_endereco.trim() || null,
      entrega_em: v.entrega ? new Date(v.entrega).toISOString() : null, devolucao_em: v.devolucao ? new Date(v.devolucao).toISOString() : null,
    })
    setEditando(false)
    avisar('Logística salva')
  }
  return (
    <section className="cartao" aria-labelledby="t-log">
      <div className="cartao-h"><h2 id="t-log">Logística</h2>{!editando ? <button type="button" className="btn btn-g btn-sm" onClick={() => setEditando(true)}>Editar</button> : null}</div>
      {editando ? (
        <>
          <div className="duas">
            <Campo id="lg-local" rotulo="Local"><input id="lg-local" maxLength={120} value={v.local_nome} onChange={(e) => setV({ ...v, local_nome: e.target.value })} /></Campo>
            <Campo id="lg-end" rotulo="Endereço"><input id="lg-end" maxLength={200} value={v.local_endereco} onChange={(e) => setV({ ...v, local_endereco: e.target.value })} /></Campo>
            <Campo id="lg-ent" rotulo="Entrega"><input id="lg-ent" type="datetime-local" value={v.entrega} onChange={(e) => setV({ ...v, entrega: e.target.value })} /></Campo>
            <Campo id="lg-dev" rotulo="Devolução"><input id="lg-dev" type="datetime-local" value={v.devolucao} onChange={(e) => setV({ ...v, devolucao: e.target.value })} /></Campo>
          </div>
          {atualizar.isError ? <p className="erro-caixa" role="alert">{mensagemErro(atualizar.error)}</p> : null}
          <div className="acoes" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-s" onClick={() => setEditando(false)}>Cancelar</button>
            <button type="button" className="btn btn-s" onClick={salvar} disabled={atualizar.isPending}><Check size={18} aria-hidden="true" />Salvar logística</button>
          </div>
        </>
      ) : (
        <div className="dre">
          <div className="l"><span className="muted">Local</span><span>{ev.local_nome ?? '—'}</span></div>
          <div className="l"><span className="muted">Endereço</span><span>{ev.local_endereco ?? '—'}</span></div>
          <div className="l"><span className="muted">Entrega</span><span>{quando(ev.entrega_em)}</span></div>
          <div className="l"><span className="muted">Devolução</span><span>{quando(ev.devolucao_em)}</span></div>
        </div>
      )}
    </section>
  )
}

function Inscritas({ evento: ev }: { evento: Evento }) {
  const { empresaId, veFinanceiro } = useEmpresa()
  const avisar = useAvisar()
  const inscricoes = useInscricoes(ev.id)
  const contas = useContas(empresaId)
  const criar = useCriarInscricao(empresaId, ev.id, Number(ev.valor_inscricao ?? 0))
  const pagar = usePagarInscricao()
  const [nome, setNome] = useState('')
  const [tel, setTel] = useState('')
  const [erros, setErros] = useState<{ nome?: string; telefone?: string }>({})
  const lista = inscricoes.data ?? []
  const ocupadas = lista.filter((i) => i.status !== 'cancelada').length
  const pagas = lista.filter((i) => i.status === 'paga').length
  const vagas = ev.vagas ?? 0
  const adicionar = async (e: FormEvent) => {
    e.preventDefault()
    const r = esquemaInscricao.safeParse({ nome, telefone: tel })
    if (!r.success) {
      const f = r.error.flatten().fieldErrors
      setErros({ nome: f.nome?.[0], telefone: f.telefone?.[0] })
      return
    }
    setErros({})
    await criar.mutateAsync(r.data)
    setNome('')
    setTel('')
    avisar('Inscrita adicionada')
  }
  return (
    <section className="cartao" aria-labelledby="t-insc">
      <div className="cartao-h"><h2 id="t-insc">Inscritas</h2><span className="muted">{pagas} pagas · {ocupadas - pagas} reservadas · {Math.max(0, vagas - ocupadas)} vagas livres</span></div>
      {pagar.isError ? <p className="erro-caixa" role="alert">{mensagemErro(pagar.error)}</p> : null}
      <div className="linhas">
        {inscricoes.isPending ? <Carregando /> : lista.length ? lista.map((i) => (
          <div key={i.id} className="linha">
            <span className="bolinha saida" aria-hidden="true">{i.nome.charAt(0)}</span>
            <span className="cresce"><span className="t">{i.nome}</span><span className="s">{formatTelefone(i.telefone)}</span></span>
            {i.status === 'paga' ? <span className="pill bom">Paga</span> : i.status === 'cancelada' ? <span className="pill neutro">Cancelada</span> : veFinanceiro && contas.data?.[0] ? (
              <button type="button" className="btn btn-s btn-sm" disabled={pagar.isPending}
                onClick={async () => { await pagar.mutateAsync({ inscricao: i.id, conta: contas.data![0].id }); avisar('Inscrição paga e lançada') }}>Marcar paga</button>
            ) : <span className="pill neutro">Reservada</span>}
          </div>
        )) : <Vazio titulo="Nenhuma inscrita ainda." />}
      </div>
      {ocupadas < vagas || !vagas ? (
        <form className="duas" style={{ alignItems: 'end' }} onSubmit={adicionar} noValidate>
          <Campo id="i-nome" rotulo="Nome da aluna" erro={erros.nome}><input id="i-nome" value={nome} onChange={(e) => setNome(e.target.value)} onBlur={(e) => setNome(capitalizarNome(e.target.value))} autoCapitalize="words" autoComplete="off" aria-invalid={!!erros.nome} /></Campo>
          <Campo id="i-tel" rotulo="Telefone" erro={erros.telefone}><input id="i-tel" type="tel" inputMode="tel" placeholder="(11) 99999-9999" maxLength={15} value={tel} onChange={(e) => setTel(mascaraTelefone(e.target.value))} aria-invalid={!!erros.telefone} /></Campo>
          <button type="submit" className="btn btn-s" style={{ gridColumn: '1 / -1' }} disabled={criar.isPending}><Plus size={18} aria-hidden="true" />Adicionar inscrita</button>
          {criar.isError ? <p className="erro-caixa" style={{ gridColumn: '1 / -1' }} role="alert">{mensagemErro(criar.error)}</p> : null}
        </form>
      ) : <p className="muted">Turma completa.</p>}
    </section>
  )
}
