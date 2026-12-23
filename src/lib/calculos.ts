// Os números que o sistema responde para a Aline (docs/fase-2-modelagem.md, seção 1).
// Funções puras: recebem os dados já carregados e não falam com o banco.
import type { Areas, Categoria, Evento, FonteReceita, ItemVenda, Lancamento, Peca, Recorrencia, ResultadoEvento } from '../data/tipos'
import { addMes, mesDe } from './format'

const soma = <T,>(lista: T[], valor: (x: T) => number) => lista.reduce((t, x) => t + valor(x), 0)
const arred = (v: number) => Math.round(v * 100) / 100

export interface ResumoMes {
  entradas: number
  custosVariaveis: number
  custosFixos: number
  retiradas: number
  /** Entradas menos custos, sem contar as retiradas da proprietária. */
  lucro: number
  /** O que ficou na empresa depois das retiradas. */
  ficouNaEmpresa: number
  entradasPorCategoria: [string, number][]
  variaveisPorCategoria: [string, number][]
  fixosPorCategoria: [string, number][]
}

const agrupar = (lista: Lancamento[]) => {
  const m = new Map<string, number>()
  for (const l of lista) m.set(l.categoria_id, (m.get(l.categoria_id) ?? 0) + Number(l.valor))
  return [...m.entries()].map(([c, v]) => [c, arred(v)] as [string, number]).sort((a, b) => b[1] - a[1])
}

/** Regime de caixa: conta o que foi pago ou recebido dentro do mês. */
export function resumoMes(lancamentos: Lancamento[], categorias: Categoria[], ym: string): ResumoMes {
  const natureza = new Map(categorias.map((c) => [c.id, c.natureza]))
  const pagos = lancamentos.filter((l) => !l.excluido_em && l.data_pagamento && mesDe(l.data_pagamento) === ym)
  const entradas = pagos.filter((l) => l.tipo === 'entrada')
  const saidas = pagos.filter((l) => l.tipo === 'saida')
  const variaveis = saidas.filter((l) => natureza.get(l.categoria_id) === 'variavel')
  const fixos = saidas.filter((l) => natureza.get(l.categoria_id) === 'fixo')
  const retiradas = saidas.filter((l) => natureza.get(l.categoria_id) === 'retirada')
  const r = {
    entradas: arred(soma(entradas, (l) => Number(l.valor))),
    custosVariaveis: arred(soma(variaveis, (l) => Number(l.valor))),
    custosFixos: arred(soma(fixos, (l) => Number(l.valor))),
    retiradas: arred(soma(retiradas, (l) => Number(l.valor))),
  }
  const lucro = arred(r.entradas - r.custosVariaveis - r.custosFixos)
  return {
    ...r,
    lucro,
    ficouNaEmpresa: arred(lucro - r.retiradas),
    entradasPorCategoria: agrupar(entradas),
    variaveisPorCategoria: agrupar(variaveis),
    fixosPorCategoria: agrupar(fixos),
  }
}

/** Soma só as saídas que se repetem todo mês (entradas recorrentes não são custo). */
export const custoFixoMensal = (recorrencias: Recorrencia[]) =>
  arred(soma(recorrencias.filter((r) => r.ativa && !r.excluido_em && (r.tipo ?? 'saida') === 'saida'), (r) => Number(r.valor)))

/** Divide um total em parcelas iguais; os centavos que sobram vão para a primeira. */
export function dividirEmParcelas(total: number, n: number) {
  const centavos = Math.round(total * 100)
  const cada = Math.floor(centavos / n)
  return Array.from({ length: n }, (_, i) => (i === 0 ? cada + (centavos - cada * n) : cada) / 100)
}

/**
 * Cartão de crédito com juros repassados: a Aline digita o total que a maquininha mostra.
 * Os juros são a diferença (nunca negativos); a parcela que o cliente vê é o total dividido pelas vezes.
 */
export function cartaoComJuros(valor: number, totalNoCartao: number | null | undefined, vezes: number) {
  const total = totalNoCartao && totalNoCartao > valor ? arred(totalNoCartao) : arred(valor)
  const n = Math.max(1, Math.trunc(vezes) || 1)
  return { juros: arred(total - valor), total, vezes: n, parcela: dividirEmParcelas(total, n)[n - 1] }
}

/** Quantos meses a empresa aguenta sem receber nada: saldo ÷ (custos fixos + retirada mínima). */
export function folego(saldo: number, fixosMensais: number, retiradaMinima: number) {
  const gastoMensal = fixosMensais + retiradaMinima
  if (gastoMensal <= 0) return saldo > 0 ? Infinity : 0
  return Math.max(0, saldo / gastoMensal)
}

/** Quanto ainda dá para retirar no mês sem passar do lucro e sem furar a reserva. */
export function podeRetirar(lucroMes: number, retiradoMes: number, saldo: number, reserva: number) {
  return arred(Math.max(0, Math.min(lucroMes - retiradoMes, saldo - reserva)))
}

export interface MesFluxo {
  ym: string
  entradas: number
  saidas: number
  saldoFinal: number
  previsto: boolean
}

/**
 * Fluxo de caixa: meses passados (realizado) e futuros (previsto).
 * O passado é reconstruído a partir do saldo de hoje, desfazendo os pagamentos posteriores a cada mês.
 * O futuro soma os lançamentos ainda não pagos e uma retirada mínima por mês.
 */
export function fluxoDeCaixa(params: {
  lancamentos: Lancamento[]
  saldoHoje: number
  hoje: string
  mesesAntes: number
  mesesDepois: number
  retiradaMinima: number
  /** Data do saldo inicial de cada conta: pagamentos anteriores a ela já estão dentro do saldo inicial. */
  inicioContas?: Map<string, string>
}): MesFluxo[] {
  const { lancamentos, saldoHoje, hoje, mesesAntes, mesesDepois, retiradaMinima, inicioContas } = params
  const ativos = lancamentos.filter((l) => !l.excluido_em)
  const entraNoSaldo = (l: Lancamento) => !inicioContas?.get(l.conta_id) || (l.data_pagamento ?? '') >= inicioContas.get(l.conta_id)!
  const sinal = (l: Lancamento) => (l.tipo === 'entrada' ? Number(l.valor) : -Number(l.valor))
  const mesAtual = mesDe(hoje)
  const out: MesFluxo[] = []

  for (let k = -mesesAntes; k <= 0; k++) {
    const ym = addMes(mesAtual, k)
    const pagos = ativos.filter((l) => l.data_pagamento && mesDe(l.data_pagamento) === ym)
    const depois = ativos.filter((l) => l.data_pagamento && mesDe(l.data_pagamento) > ym && entraNoSaldo(l))
    let saldoFinal = saldoHoje - soma(depois, sinal)
    let entradas = soma(pagos.filter((l) => l.tipo === 'entrada'), (l) => Number(l.valor))
    let saidas = soma(pagos.filter((l) => l.tipo === 'saida'), (l) => Number(l.valor))
    if (k === 0) {
      // Mês atual: o que já entrou e saiu + o que ainda está previsto até o fim do mês.
      const previstos = ativos.filter((l) => !l.data_pagamento && mesDe(l.data_vencimento) <= ym)
      entradas += soma(previstos.filter((l) => l.tipo === 'entrada'), (l) => Number(l.valor))
      saidas += soma(previstos.filter((l) => l.tipo === 'saida'), (l) => Number(l.valor))
      saldoFinal += soma(previstos, sinal)
    }
    out.push({ ym, entradas: arred(entradas), saidas: arred(saidas), saldoFinal: arred(saldoFinal), previsto: false })
  }

  let saldo = out[out.length - 1].saldoFinal
  for (let k = 1; k <= mesesDepois; k++) {
    const ym = addMes(mesAtual, k)
    const previstos = ativos.filter((l) => !l.data_pagamento && mesDe(l.data_vencimento) === ym)
    const entradas = soma(previstos.filter((l) => l.tipo === 'entrada'), (l) => Number(l.valor))
    const saidas = soma(previstos.filter((l) => l.tipo === 'saida'), (l) => Number(l.valor)) + retiradaMinima
    saldo += entradas - saidas
    out.push({ ym, entradas: arred(entradas), saidas: arred(saidas), saldoFinal: arred(saldo), previsto: true })
  }
  return out
}

export const primeiroMesNegativo = (fluxo: MesFluxo[]) => fluxo.find((m) => m.previsto && m.saldoFinal < 0)

export interface ResultadoArea {
  fonte: FonteReceita
  receita: number
  custos: number
  lucro: number
  margem: number
}

/** Lucro de cada evento: o valor fechado (ou o arrecadado, no workshop) menos os custos lançados. */
export function lucroEvento(r: ResultadoEvento) {
  const receita = r.fonte === 'workshop' ? Number(r.recebido) + Number(r.a_receber) : Number(r.valor_fechado)
  const lucro = receita - Number(r.custos)
  return { receita: arred(receita), custos: arred(Number(r.custos)), lucro: arred(lucro), margem: receita > 0 ? lucro / receita : 0 }
}

/**
 * Quanto de cada evento é de cada área. Venda com várias áreas divide receita e custos na proporção do valor
 * de cada área (o que a Aline informou ao fechar). Sem valores por área, tudo vai para a área principal.
 */
export function partesPorArea(r: Pick<ResultadoEvento, 'fonte' | 'areas'>): [FonteReceita, number][] {
  const lista = Object.entries(r.areas ?? {}).filter(([, v]) => Number(v) > 0) as [FonteReceita, number][]
  const total = soma(lista, ([, v]) => Number(v))
  return total > 0 ? lista.map(([a, v]) => [a, Number(v) / total]) : [[r.fonte, 1]]
}

export function lucroPorArea(resultados: ResultadoEvento[]): ResultadoArea[] {
  const areas: FonteReceita[] = ['decoracao', 'assessoria', 'workshop']
  const acc = new Map(areas.map((a) => [a, { receita: 0, custos: 0 }]))
  for (const r of resultados) {
    const l = lucroEvento(r)
    for (const [a, parte] of partesPorArea(r)) {
      const x = acc.get(a)!
      x.receita += l.receita * parte
      x.custos += l.custos * parte
    }
  }
  return areas.map((fonte) => {
    const receita = arred(acc.get(fonte)!.receita)
    const custos = arred(acc.get(fonte)!.custos)
    const lucro = arred(receita - custos)
    return { fonte, receita, custos, lucro, margem: receita > 0 ? lucro / receita : 0 }
  })
}

/** Áreas marcadas numa venda, na ordem do sistema. */
export const areasDe = (e: Pick<Evento, 'fonte' | 'areas'>): FonteReceita[] => {
  const marcadas = (['decoracao', 'assessoria', 'workshop'] as const).filter((a) => e.areas && a in e.areas)
  return marcadas.length ? marcadas : [e.fonte]
}

/** Valor do que há no estoque, pelo custo de compra. */
export const valorEstoque = (pecas: Pick<Peca, 'quantidade' | 'custo_unitario'>[]) =>
  arred(soma(pecas, (p) => Math.max(0, Number(p.quantidade)) * Number(p.custo_unitario)))

export const totalItens = (itens: Pick<ItemVenda, 'quantidade' | 'valor_unitario'>[]) =>
  arred(soma(itens, (i) => Number(i.quantidade) * Number(i.valor_unitario)))

/**
 * Peças de acervo comprometidas em outras vendas fechadas no mesmo dia (para avisar quando não dá).
 * Consumo não entra: ele já saiu do estoque quando a venda fechou.
 */
export function reservadasNoDia(params: { pecaId: string; dia: string; eventoAtual: string; eventos: Pick<Evento, 'id' | 'data_evento' | 'status'>[]; itens: Pick<ItemVenda, 'evento_id' | 'peca_id' | 'quantidade'>[] }) {
  const { pecaId, dia, eventoAtual, eventos, itens } = params
  const doDia = new Set(eventos.filter((e) => e.id !== eventoAtual && e.data_evento === dia && (e.status === 'confirmado' || e.status === 'realizado')).map((e) => e.id))
  return soma(itens.filter((i) => i.peca_id === pecaId && doDia.has(i.evento_id)), (i) => Number(i.quantidade))
}

/** Dia (aaaa-mm-dd) em Brasília de uma data com hora, como "2026-12-19T15:00:00Z". */
const diaBrasilia = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

/** Período em que o acervo fica fora: da entrega à devolução (sem elas, o dia do evento). */
export function periodoFora(e: { data_evento: string; entrega_em?: string | null; devolucao_em?: string | null }) {
  const ini = e.entrega_em ? diaBrasilia(e.entrega_em) : e.data_evento
  const fim = e.devolucao_em ? diaBrasilia(e.devolucao_em) : e.data_evento
  return { ini: [ini, e.data_evento].sort()[0], fim: [fim, e.data_evento].sort()[1] }
}

type EventoPeriodo = Pick<Evento, 'id' | 'data_evento' | 'status'> & { entrega_em?: string | null; devolucao_em?: string | null }

/**
 * Peças de acervo já comprometidas com outras vendas fechadas cujo período fora (entrega → devolução)
 * cruza com o deste evento. Ex.: a mesa sai sábado e volta segunda; uma festa no domingo não pode contar com ela.
 */
export function reservadasNoPeriodo(params: { pecaId: string; evento: EventoPeriodo; eventos: EventoPeriodo[]; itens: Pick<ItemVenda, 'evento_id' | 'peca_id' | 'quantidade' | 'perdidas'>[] }) {
  const { pecaId, evento, eventos, itens } = params
  const meu = periodoFora(evento)
  const cruzam = new Set(eventos.filter((e) => {
    if (e.id === evento.id || (e.status !== 'confirmado' && e.status !== 'realizado')) return false
    const o = periodoFora(e)
    return o.ini <= meu.fim && meu.ini <= o.fim
  }).map((e) => e.id))
  // Peça que não voltou de outro evento já saiu do estoque: não conta de novo como reservada.
  return soma(itens.filter((i) => i.peca_id === pecaId && cruzam.has(i.evento_id)), (i) => Number(i.quantidade) - Number(i.perdidas ?? 0))
}

/** Confere se o valor de cada área soma o total (centavo a centavo). */
export const areasSomam = (areas: Areas, total: number) =>
  Math.round(soma(Object.values(areas), (v) => Number(v ?? 0)) * 100) === Math.round(total * 100)

/** Divide o valor do evento em entrada (percentual) e saldo, como no banco (criar_evento). */
export function parcelasSugeridas(valor: number, entradaPercentual: number) {
  const entrada = arred((valor * Math.min(100, Math.max(0, entradaPercentual))) / 100)
  return { entrada, saldo: arred(valor - entrada) }
}
