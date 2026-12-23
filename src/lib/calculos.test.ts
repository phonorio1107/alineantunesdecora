import { describe, expect, it } from 'vitest'
import { cartaoComJuros, custoFixoMensal, dividirEmParcelas, fluxoDeCaixa, folego, lucroEvento, lucroPorArea, partesPorArea, areasSomam, valorEstoque, reservadasNoDia, reservadasNoPeriodo, periodoFora, totalItens, parcelasSugeridas, podeRetirar, primeiroMesNegativo, resumoMes } from './calculos'
import { cnpjValido, cpfValido, esquemaCliente, esquemaLancamento, valorEmReais } from '../data/esquemas'
import { addMes, fimMes, mascararDoc, nomeMes, paraBusca } from './format'
import type { Categoria, Lancamento, Recorrencia, ResultadoEvento } from '../data/tipos'

const base = { empresa_id: 'e', criado_em: '', atualizado_em: '', criado_por: null, excluido_em: null }
const cat = (id: string, natureza: Categoria['natureza']): Categoria => ({
  ...base, id, nome: id, tipo: natureza === 'receita' ? 'entrada' : 'saida', natureza, fonte: null, ativa: true,
})
const categorias = [cat('dec', 'receita'), cat('flores', 'variavel'), cat('aluguel', 'fixo'), cat('ret', 'retirada')]
let n = 0
const lanc = (tipo: 'entrada' | 'saida', valor: number, cat: string, venc: string, pago: string | null): Lancamento => ({
  ...base, id: `l${++n}`, tipo, valor, categoria_id: cat, conta_id: 'c', data_vencimento: venc, data_pagamento: pago,
  evento_id: null, recorrencia_id: null, descricao: null,
})

describe('resumo do mês', () => {
  const ls = [
    lanc('entrada', 3000, 'dec', '2026-10-05', '2026-10-05'),
    lanc('entrada', 1000, 'dec', '2026-10-30', null), // previsto: não conta
    lanc('saida', 500, 'flores', '2026-10-03', '2026-10-03'),
    lanc('saida', 1200, 'aluguel', '2026-10-05', '2026-10-05'),
    lanc('saida', 800, 'ret', '2026-10-10', '2026-10-10'),
    lanc('saida', 99, 'flores', '2026-09-30', '2026-09-30'), // outro mês
  ]
  const r = resumoMes(ls, categorias, '2026-10')
  it('lucro não desconta a retirada da proprietária', () => {
    expect(r.entradas).toBe(3000)
    expect(r.custosVariaveis).toBe(500)
    expect(r.custosFixos).toBe(1200)
    expect(r.lucro).toBe(1300)
    expect(r.retiradas).toBe(800)
    expect(r.ficouNaEmpresa).toBe(500)
  })
  it('ignora lançamento excluído', () => {
    const exc = { ...lanc('entrada', 999, 'dec', '2026-10-01', '2026-10-01'), excluido_em: '2026-10-02' }
    expect(resumoMes([...ls, exc], categorias, '2026-10').entradas).toBe(3000)
  })
})

describe('fôlego e retirada', () => {
  it('fôlego = saldo ÷ (fixos + retirada mínima)', () => {
    expect(folego(10_000, 1500, 2500)).toBe(2.5)
    expect(folego(-100, 1500, 2500)).toBe(0)
  })
  it('pode retirar respeita lucro e reserva', () => {
    expect(podeRetirar(5000, 2000, 10_000, 4500)).toBe(3000)
    expect(podeRetirar(5000, 2000, 6000, 4500)).toBe(1500)
    expect(podeRetirar(1000, 2000, 6000, 4500)).toBe(0)
  })
  it('custo fixo mensal soma só as recorrências ativas', () => {
    const rec = (valor: number, ativa: boolean): Recorrencia => ({
      ...base, id: String(valor), descricao: 'x', valor, dia_vencimento: 5, categoria_id: 'aluguel', conta_id: 'c', ativa,
    })
    expect(custoFixoMensal([rec(1200, true), rec(180, true), rec(500, false)])).toBe(1380)
  })
  it('não conta entrada que se repete como custo', () => {
    const r = { ...base, id: 'r', descricao: 'mensalidade', valor: 300, dia_vencimento: 5, categoria_id: 'dec', conta_id: 'c', ativa: true, tipo: 'entrada' as const }
    expect(custoFixoMensal([r])).toBe(0)
  })
})

describe('parcelamento', () => {
  it('divide sem perder centavos', () => {
    expect(dividirEmParcelas(500, 3)).toEqual([166.68, 166.66, 166.66])
    expect(dividirEmParcelas(1000, 4)).toEqual([250, 250, 250, 250])
    expect(dividirEmParcelas(100, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10)
  })
})

describe('fluxo de caixa', () => {
  const ls = [
    lanc('entrada', 2000, 'dec', '2026-09-10', '2026-09-10'),
    lanc('saida', 500, 'flores', '2026-10-02', '2026-10-02'),
    lanc('entrada', 3000, 'dec', '2026-11-16', null),
    lanc('saida', 1200, 'aluguel', '2026-12-05', null),
  ]
  const f = fluxoDeCaixa({ lancamentos: ls, saldoHoje: 4000, hoje: '2026-10-28', mesesAntes: 1, mesesDepois: 3, retiradaMinima: 1000 })
  it('reconstrói o passado a partir do saldo de hoje', () => {
    expect(f[0]).toMatchObject({ ym: '2026-09', saldoFinal: 4500, previsto: false })
    expect(f[1]).toMatchObject({ ym: '2026-10', saldoFinal: 4000, previsto: false })
  })
  it('não desconta do histórico pagamentos anteriores ao saldo inicial da conta', () => {
    const g = fluxoDeCaixa({ lancamentos: ls, saldoHoje: 4000, hoje: '2026-10-28', mesesAntes: 2, mesesDepois: 0, retiradaMinima: 0, inicioContas: new Map([['c', '2026-10-01']]) })
    // O saldo inicial (1º/10) já inclui a entrada de setembro: antes de outubro o saldo é 4500 (só desfaz a saída de outubro).
    expect(g.map((m) => m.saldoFinal)).toEqual([4500, 4500, 4000])
  })
  it('projeta o futuro com previstos e retirada mínima', () => {
    expect(f[2]).toMatchObject({ ym: '2026-11', entradas: 3000, saidas: 1000, saldoFinal: 6000, previsto: true })
    expect(f[3]).toMatchObject({ ym: '2026-12', saidas: 2200, saldoFinal: 3800 })
    expect(f[4]).toMatchObject({ ym: '2027-01', saldoFinal: 2800 })
    expect(primeiroMesNegativo(f)).toBeUndefined()
    const apertado = fluxoDeCaixa({ lancamentos: [], saldoHoje: 1500, hoje: '2026-10-28', mesesAntes: 0, mesesDepois: 3, retiradaMinima: 1000 })
    expect(primeiroMesNegativo(apertado)?.ym).toBe('2026-12')
  })
})

describe('eventos e áreas', () => {
  const r = (fonte: ResultadoEvento['fonte'], valor: number, recebido: number, aReceber: number, custos: number): ResultadoEvento => ({
    empresa_id: 'e', evento_id: fonte + valor, titulo: 'x', fonte, data_evento: '2026-10-01', valor_fechado: valor, recebido, a_receber: aReceber, custos,
  })
  it('lucro do evento usa o valor fechado; workshop usa o arrecadado', () => {
    expect(lucroEvento(r('decoracao', 4000, 1200, 2800, 1000))).toMatchObject({ receita: 4000, lucro: 3000, margem: 0.75 })
    expect(lucroEvento(r('workshop', 0, 1680, 0, 1250))).toMatchObject({ receita: 1680, lucro: 430 })
  })
  it('agrupa por área', () => {
    const a = lucroPorArea([r('decoracao', 4000, 0, 0, 1000), r('decoracao', 2000, 0, 0, 500), r('assessoria', 5000, 0, 0, 600)])
    expect(a.find((x) => x.fonte === 'decoracao')).toMatchObject({ receita: 6000, custos: 1500, lucro: 4500 })
    expect(a.find((x) => x.fonte === 'workshop')).toMatchObject({ receita: 0, margem: 0 })
  })
  it('venda com duas áreas divide receita e custos pelo valor de cada área', () => {
    const misto = { ...r('assessoria', 5000, 0, 0, 1000), areas: { decoracao: 1500, assessoria: 3500 } }
    const a = lucroPorArea([misto, r('decoracao', 2000, 0, 0, 500)])
    expect(a.find((x) => x.fonte === 'decoracao')).toMatchObject({ receita: 3500, custos: 800, lucro: 2700 })
    expect(a.find((x) => x.fonte === 'assessoria')).toMatchObject({ receita: 3500, custos: 700, lucro: 2800 })
  })
  it('áreas sem valor (workshop) contam inteiras na área principal', () => {
    expect(partesPorArea({ fonte: 'workshop', areas: { workshop: 0 } })).toEqual([['workshop', 1]])
    expect(areasSomam({ decoracao: 1500.1, assessoria: 3499.9 }, 5000)).toBe(true)
    expect(areasSomam({ decoracao: 1500, assessoria: 3400 }, 5000)).toBe(false)
  })
  it('estoque: valor pelo custo e peças reservadas no mesmo dia', () => {
    expect(valorEstoque([{ quantidade: 3, custo_unitario: 350 }, { quantidade: 500, custo_unitario: 0.5 }, { quantidade: -2, custo_unitario: 10 }])).toBe(1300)
    const eventos = [
      { id: 'a', data_evento: '2026-11-21', status: 'confirmado' as const },
      { id: 'b', data_evento: '2026-11-21', status: 'orcamento' as const },
      { id: 'c', data_evento: '2026-11-22', status: 'confirmado' as const },
      { id: 'd', data_evento: '2026-11-21', status: 'confirmado' as const },
    ]
    const itens = ['a', 'b', 'c', 'd'].map((evento_id) => ({ evento_id, peca_id: 'mesa', quantidade: 2 }))
    expect(reservadasNoDia({ pecaId: 'mesa', dia: '2026-11-21', eventoAtual: 'd', eventos, itens })).toBe(2)
    expect(totalItens([{ quantidade: 2, valor_unitario: 150 }, { quantidade: 1, valor_unitario: 1500.5 }])).toBe(1800.5)
  })
  it('parcelas sugeridas: 30% de entrada', () => {
    expect(parcelasSugeridas(5770, 30)).toEqual({ entrada: 1731, saldo: 4039 })
  })
})

describe('validação', () => {
  it('valor em reais aceita formatos brasileiros', () => {
    expect(valorEmReais.parse('1.250,50')).toBe(1250.5)
    expect(valorEmReais.parse('1250,5')).toBe(1250.5)
    expect(valorEmReais.parse('R$ 3.100')).toBe(3100)
    expect(valorEmReais.safeParse('abc').success).toBe(false)
  })
  it('CPF e CNPJ com dígito verificador', () => {
    expect(cpfValido('52998224725')).toBe(true)
    expect(cpfValido('52998224724')).toBe(false)
    expect(cpfValido('11111111111')).toBe(false)
    expect(cnpjValido('11222333000181')).toBe(true)
    expect(cnpjValido('11222333000180')).toBe(false)
  })
  it('cliente: telefone com DDD e documento válido', () => {
    const ok = esquemaCliente.safeParse({ nome: 'Camila Ferreira', telefone: '(11) 98765-4321', email: '', endereco: '', cidade: 'Louveira', origem: 'instagram', cpf_cnpj: '529.982.247-25' })
    expect(ok.success && ok.data.telefone).toBe('11987654321')
    expect(ok.success && ok.data.cpf_cnpj).toBe('52998224725')
    const ruim = esquemaCliente.safeParse({ nome: 'Ca', telefone: '1234', email: 'x', endereco: '', cidade: '', origem: 'outra', cpf_cnpj: '123' })
    expect(ruim.success).toBe(false)
  })
  it('lançamento exige valor positivo e categoria', () => {
    const r = esquemaLancamento.safeParse({ tipo: 'saida', valor: '0', categoria_id: '', conta_id: '', data: '2026-10-28', pago: true })
    expect(r.success).toBe(false)
  })
})

describe('formatos', () => {
  it('meses e máscara de documento', () => {
    expect(addMes('2026-12', 1)).toBe('2027-01')
    expect(addMes('2026-01', -1)).toBe('2025-12')
    expect(fimMes('2027-02')).toBe('2027-02-28')
    expect(nomeMes('2026-10')).toBe('outubro de 2026')
    expect(mascararDoc('52998224725')).toBe('***.982.247-**')
    expect(mascararDoc('11222333000181')).toBe('**.***.333/0001-**')
  })
})

import { reaisPorExtenso } from './extenso'
import { gerarCSV } from '../export/planilha'

describe('valor por extenso', () => {
  it('recibos', () => {
    expect(reaisPorExtenso(1)).toBe('um real')
    expect(reaisPorExtenso(100)).toBe('cem reais')
    expect(reaisPorExtenso(101.01)).toBe('cento e um reais e um centavo')
    expect(reaisPorExtenso(1250.5)).toBe('mil, duzentos e cinquenta reais e cinquenta centavos')
    expect(reaisPorExtenso(1100)).toBe('mil e cem reais')
    expect(reaisPorExtenso(2770)).toBe('dois mil, setecentos e setenta reais')
    expect(reaisPorExtenso(5770)).toBe('cinco mil, setecentos e setenta reais')
    expect(reaisPorExtenso(21000)).toBe('vinte e um mil reais')
    expect(reaisPorExtenso(1000000)).toBe('um milhão de reais')
    expect(reaisPorExtenso(0.5)).toBe('cinquenta centavos')
  })
})

describe('CSV', () => {
  it('ponto e vírgula, vírgula decimal, BOM e proteção contra fórmula', async () => {
    const blob = gerarCSV({
      nome: 'x', titulo: 'x',
      colunas: [{ titulo: 'Descrição', chave: 'd', tipo: 'texto' }, { titulo: 'Valor', chave: 'v', tipo: 'moeda' }, { titulo: 'Data', chave: 'dt', tipo: 'data' }],
      linhas: [{ d: '=HYPERLINK("x")', v: 1250.5, dt: '2026-10-28' }, { d: 'Flores; folhas', v: -10, dt: null }],
    })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const linhas = new TextDecoder().decode(bytes).split('\r\n')
    expect(linhas[0]).toBe('Descrição;Valor;Data')
    expect(linhas[1]).toBe(`"'=HYPERLINK(""x"")";1250,50;28/10/2026`)
    expect(linhas[2]).toBe('"Flores; folhas";-10,00;')
  })
})

describe('máscaras', async () => {
  const { mascaraTelefone, mascaraDoc, mascaraCNPJ, mascaraCEP, formatarValorDigitado, capitalizarNome } = await import('./mascaras')
  it('telefone', () => {
    expect(mascaraTelefone('11987654321')).toBe('(11) 98765-4321')
    expect(mascaraTelefone('1134567890')).toBe('(11) 3456-7890')
    expect(mascaraTelefone('119')).toBe('(11) 9')
    expect(mascaraTelefone('(11) 98765-43210000')).toBe('(11) 98765-4321')
  })
  it('CPF e CNPJ', () => {
    expect(mascaraDoc('52998224725')).toBe('529.982.247-25')
    expect(mascaraDoc('5299')).toBe('529.9')
    expect(mascaraDoc('11222333000181')).toBe('11.222.333/0001-81')
    expect(mascaraCNPJ('11222333000181')).toBe('11.222.333/0001-81')
    expect(mascaraCNPJ('112223330')).toBe('11.222.333/0')
    expect(mascaraCEP('13290000')).toBe('13290-000')
  })
  it('valor', () => {
    expect(formatarValorDigitado('1250,5')).toBe('1.250,50')
    expect(formatarValorDigitado('3.100')).toBe('3.100,00')
    expect(formatarValorDigitado('R$ 80')).toBe('80,00')
    expect(valorEmReais.parse(formatarValorDigitado('1250,5'))).toBe(1250.5)
  })
  it('nome', () => {
    expect(capitalizarNome('  maria   da silva ')).toBe('Maria da Silva')
  })
})

describe('cartão de crédito com juros repassados', () => {
  it('juros são a diferença entre o total da maquininha e o valor', () => {
    expect(cartaoComJuros(3300, 3540, 10)).toEqual({ juros: 240, total: 3540, vezes: 10, parcela: 354 })
  })
  it('sem total ou total menor que o valor: sem juros', () => {
    expect(cartaoComJuros(2310, null, 10).juros).toBe(0)
    expect(cartaoComJuros(2310, 2000, 10)).toMatchObject({ juros: 0, total: 2310 })
  })
  it('lançamento no cartão: juros calculados, cai de uma vez e só nas entradas', () => {
    const base = { tipo: 'entrada', valor: '2.310,00', categoria_id: '00000000-0000-4000-8000-000000000001', conta_id: '00000000-0000-4000-8000-000000000002', data: '2026-11-26', pago: true, repetir: 'parcelado', parcelas: 3 } as const
    const r = esquemaLancamento.parse({ ...base, forma_pagamento: 'cartao_credito', cartao_vezes: '10', cartao_total: '2.478,40' })
    expect(r).toMatchObject({ forma_pagamento: 'cartao_credito', cartao_vezes: 10, cartao_juros: 168.4, repetir: 'nao' })
    expect(esquemaLancamento.safeParse({ ...base, forma_pagamento: 'cartao_credito', cartao_vezes: '10', cartao_total: '2.000,00' }).success).toBe(false)
    expect(esquemaLancamento.safeParse({ ...base, forma_pagamento: 'cartao_credito' }).success).toBe(false)
    const pix = esquemaLancamento.parse({ ...base, forma_pagamento: 'pix' })
    expect(pix).toMatchObject({ forma_pagamento: 'pix', cartao_vezes: null, cartao_juros: null, repetir: 'parcelado' })
    expect(esquemaLancamento.parse({ ...base, tipo: 'saida', forma_pagamento: 'pix' }).forma_pagamento).toBeNull()
  })
})

describe('busca no estoque', () => {
  it('acha sem acento e sem diferença de maiúscula', () => {
    expect(paraBusca('Balão 16 pol. BRANCO')).toContain(paraBusca('balao'))
    expect(paraBusca('Coração de Pérola')).toContain(paraBusca('perola'))
    expect(paraBusca(null)).toBe('')
  })
})

describe('peça de acervo ocupada por período (entrega → devolução)', () => {
  const ev = (id: string, data: string, entrega?: string, devolucao?: string, status: 'confirmado' | 'orcamento' | 'realizado' = 'confirmado') =>
    ({ id, data_evento: data, status, entrega_em: entrega ?? null, devolucao_em: devolucao ?? null })
  it('o período usa entrega e devolução em Brasília', () => {
    expect(periodoFora(ev('a', '2026-12-19', '2026-12-19T12:00:00Z', '2026-12-21T13:00:00Z'))).toEqual({ ini: '2026-12-19', fim: '2026-12-21' })
    expect(periodoFora(ev('b', '2026-12-19'))).toEqual({ ini: '2026-12-19', fim: '2026-12-19' })
    // 01:00 de domingo em UTC ainda é sábado em Brasília
    expect(periodoFora(ev('c', '2026-12-19', undefined, '2026-12-20T01:00:00Z')).fim).toBe('2026-12-19')
  })
  it('festa de domingo vê a mesa que saiu sábado e só volta segunda', () => {
    const sabado = ev('sab', '2026-12-19', '2026-12-19T12:00:00Z', '2026-12-21T13:00:00Z')
    const domingo = ev('dom', '2026-12-20')
    const terca = ev('ter', '2026-12-22')
    const orc = ev('orc', '2026-12-20', undefined, undefined, 'orcamento')
    const itens = [
      { evento_id: 'sab', peca_id: 'mesa', quantidade: 3, perdidas: 0 },
      { evento_id: 'orc', peca_id: 'mesa', quantidade: 5, perdidas: 0 },
    ]
    expect(reservadasNoPeriodo({ pecaId: 'mesa', evento: domingo, eventos: [sabado, domingo, terca, orc], itens })).toBe(3)
    expect(reservadasNoPeriodo({ pecaId: 'mesa', evento: terca, eventos: [sabado, domingo, terca, orc], itens })).toBe(0)
  })
  it('o que não voltou de outro evento não conta duas vezes', () => {
    const a = ev('a', '2026-12-19'); const b = ev('b', '2026-12-19')
    expect(reservadasNoPeriodo({ pecaId: 'mesa', evento: b, eventos: [a, b], itens: [{ evento_id: 'a', peca_id: 'mesa', quantidade: 3, perdidas: 1 }] })).toBe(2)
  })
})
