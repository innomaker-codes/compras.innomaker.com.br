// Estrutura gerencial da Innomaker. Os exemplos recebidos definem os nomes,
// nunca os valores: toda apuração vem dos registros da própria simulação.
export const GRUPOS_INNOMAKER = [
  ['3.10', 'Receitas operacionais Innomaker', 'RECEITA', 'C', 'RB', ['Venda de projetos', 'Venda de editais', 'Venda de serviços']],
  ['3.90', 'Tributos sobre receitas', 'DEDUCAO', 'D', 'DED', ['PIS', 'COFINS', 'ISS']],
  ['4.10', 'Custos variáveis de projetos', 'CUSTO', 'D', 'CD', ['Custos de projetos', 'Custos de editais', 'Custos de serviços', 'Mão de obra de projetos (HH)']],
  ['4.20', 'Despesas administrativas', 'DESPESA', 'D', 'DO', ['Telefone e internet', 'Celular', 'Aluguel e condomínio', 'Água', 'IPTU', 'Starlink', 'Café', 'Outras despesas administrativas']],
  ['4.21', 'Despesas com pessoal', 'DESPESA', 'D', 'DO', ['Salários de funcionários', 'Bolsa de estágio', 'VT e VR', 'Rescisão', 'FGTS e DARF', 'INSS, federação e sindicato', 'Pró-labore', 'Plano de saúde', 'Outras despesas com pessoal', '(-) Mão de obra apropriada a projetos (HH)']],
  ['4.22', 'Serviços de terceiros', 'DESPESA', 'D', 'DO', ['Contador', 'TI', 'Advogado', 'Motoboy', 'Impressão de cartões', 'Outros serviços de terceiros']],
  ['4.23', 'Materiais e equipamentos', 'DESPESA', 'D', 'DO', ['Manutenção de equipamentos de informática', 'Softwares e certificado digital', 'Materiais de expediente, manutenção e limpeza', 'Manutenção de veículos, barcos e drones', 'Outras despesas com materiais']],
  ['4.24', 'Marketing', 'DESPESA', 'D', 'DO', ['Papelaria', 'Hospedagem e domínio de site', 'Mídias e propaganda', 'Eventos e networking', 'Outras despesas de marketing']],
  ['4.25', 'Desenvolvimento empresarial', 'DESPESA', 'D', 'DO', ['Consultoria empresarial', 'Treinamentos', 'Outras despesas de desenvolvimento empresarial']],
  ['1.50', 'Aquisições de bens materiais', 'ATIVO', 'D', '', ['Equipamentos de informática', 'Reformas e estrutura', 'Mobiliário', 'Barcos, drones e robôs para serviços', 'Outros bens materiais']],
  ['6.10', 'Tributos sobre o lucro', 'IR', 'D', 'IR', ['IRPJ', 'CSLL']],
];

// 4.10.04 e 4.21.10 (migração 053): custo de HH dos projetos (Engenharia) e a redutora da despesa com pessoal.

// Contas do plano genérico inicial que duplicam a estrutura Innomaker: ficam inativas (migração 048).
export const CONTAS_GENERICAS_SQL = String.raw`codigo ~ '^3\.(1|2|9)(\.|$)' or codigo ~ '^4\.[0-7](\.|$)' or codigo = '6.1.01'`;
// Receitas operacionais e custos de projeto só são lançados com projeto (DRE e resultado por projeto).
export const TIPOS_COM_PROJETO = ['RECEITA', 'CUSTO'];

const linha = (codigo, nome, formula, destaque = false, nivel = 0, formato = 'MOEDA') => ({
  codigo, nome, formula, destaque, nivel, formato, tipo: formato === 'MOEDA' ? 'LINHA' : 'INDICADOR',
  sentido: ['CD', 'DO', 'DED', 'DA', 'IR', 'IMP'].includes(codigo) ? 'D' : 'C', ativo: true,
});
// Mesmas linhas e na mesma ordem da planilha "DRE INNOMAKER" (ADM-REG-2026-004): receitas e despesas
// variáveis até o lucro bruto; os sete grupos de despesas e investimentos (inclusive bens materiais)
// até o EBITDA; um imposto só (CSLL+IRPJ+PIS+COFINS+ISS); lucro líquido e gastos totais do mês.
// Depreciação e resultado financeiro não estão na planilha: entram antes do imposto e a tela só os
// mostra quando têm valor. As linhas "fora do plano" também só aparecem com valor.
export function linhasInnomaker() {
  const out = [];
  const grupo = (codigo, nome, formula, prefixo, sinalCategoria = '') => {
    out.push(linha(codigo, nome, formula, true));
    const g = GRUPOS_INNOMAKER.find(([p]) => p === prefixo);
    for (const [i, nomeConta] of g[5].entries()) out.push(linha(`${codigo}_${i + 1}`, `${sinalCategoria}${nomeConta}`, `S(${prefixo}.${String(i + 1).padStart(2, '0')})`, false, 1));
  };
  grupo('RB', 'Receitas Operacionais', 'M(RB)', '3.10', '(+) ');
  out.push(linha('OUT_REC', 'Receitas fora do plano · trocar a categoria', 'M(RB) - S(3.10)', false, 1));
  grupo('CD', 'Despesas Variáveis de Projeto', 'M(CD)', '4.10', '(-) ');
  out.push(linha('OUT_CUS', 'Custos fora do plano · trocar a categoria', 'M(CD) - S(4.10)', false, 1));
  out.push(linha('MB', '(=) LUCRO BRUTO', 'L(RB) - L(CD)', true));
  grupo('ADM', 'Despesas Administrativas', 'S(4.20)', '4.20');
  grupo('PES', 'Despesas com pessoal', 'S(4.21)', '4.21');
  grupo('TER', 'Despesas com Serviços de Terceiros', 'S(4.22)', '4.22');
  grupo('MAT', 'Despesas com Materiais e Equipamentos', 'S(4.23)', '4.23');
  grupo('MKT', 'Investimentos em Marketing', 'S(4.24)', '4.24');
  grupo('BENS', 'Investimentos em Bens Materiais', 'D(1.50)', '1.50');
  grupo('EMP', 'Investimentos Empresarial', 'S(4.25)', '4.25');
  out.push(linha('OUT_DO', 'Despesas fora do plano · trocar a categoria', 'M(DO) - S(4.20) - S(4.21) - S(4.22) - S(4.23) - S(4.24) - S(4.25)', false, 1));
  out.push(linha('EBITDA', 'Lucro Operacional (EBITDA)', 'L(MB) - M(DO) - L(BENS)', true));
  out.push(linha('DA', 'Depreciação e amortização', 'M(DA)'));
  out.push(linha('RF', 'Resultado financeiro', 'M(RF)'));
  out.push(linha('IMP', 'Imposto (CSLL+IRPJ+PIS+COFINS+ISS)', 'M(DED) + M(IR)'));
  out.push(linha('RLQ', 'Lucro Líquido', 'L(EBITDA) - L(DA) + L(RF) - L(IMP)', true));
  out.push(linha('GT', 'Gastos totais do mês', 'L(CD) + M(DO) + L(BENS) + L(IMP)', true));
  out.push(linha('MBP', 'Margem bruta', 'L(MB) / L(RB) * 100', false, 0, 'PERCENTUAL'));
  out.push(linha('EBP', 'Margem EBITDA', 'L(EBITDA) / L(RB) * 100', false, 0, 'PERCENTUAL'));
  out.push(linha('MLP', 'Margem líquida', 'L(RLQ) / L(RB) * 100', false, 0, 'PERCENTUAL'));
  return out.map((l, i) => ({ ...l, id: `innomaker-${l.codigo}`, ordem: i * 10 }));
}
