// Estrutura gerencial da Innomaker. Os exemplos recebidos definem os nomes,
// nunca os valores: toda apuração vem dos registros da própria simulação.
export const GRUPOS_INNOMAKER = [
  ['3.10', 'Receitas operacionais Innomaker', 'RECEITA', 'C', 'RB', ['Venda de projetos', 'Venda de editais', 'Venda de serviços']],
  ['3.90', 'Tributos sobre receitas', 'DEDUCAO', 'D', 'DED', ['PIS', 'COFINS', 'ISS']],
  ['4.10', 'Custos variáveis de projetos', 'CUSTO', 'D', 'CD', ['Custos de projetos', 'Custos de editais', 'Custos de serviços']],
  ['4.20', 'Despesas administrativas', 'DESPESA', 'D', 'DO', ['Telefone e internet', 'Celular', 'Aluguel e condomínio', 'Água', 'IPTU', 'Starlink', 'Café', 'Outras despesas administrativas']],
  ['4.21', 'Despesas com pessoal', 'DESPESA', 'D', 'DO', ['Salários de funcionários', 'Bolsa de estágio', 'VT e VR', 'Rescisão', 'FGTS e DARF', 'INSS, federação e sindicato', 'Pró-labore', 'Plano de saúde', 'Outras despesas com pessoal']],
  ['4.22', 'Serviços de terceiros', 'DESPESA', 'D', 'DO', ['Contador', 'TI', 'Advogado', 'Motoboy', 'Impressão de cartões', 'Outros serviços de terceiros']],
  ['4.23', 'Materiais e equipamentos', 'DESPESA', 'D', 'DO', ['Manutenção de equipamentos de informática', 'Softwares e certificado digital', 'Materiais de expediente, manutenção e limpeza', 'Manutenção de veículos, barcos e drones', 'Outras despesas com materiais']],
  ['4.24', 'Marketing', 'DESPESA', 'D', 'DO', ['Papelaria', 'Hospedagem e domínio de site', 'Mídias e propaganda', 'Eventos e networking', 'Outras despesas de marketing']],
  ['4.25', 'Desenvolvimento empresarial', 'DESPESA', 'D', 'DO', ['Consultoria empresarial', 'Treinamentos', 'Outras despesas de desenvolvimento empresarial']],
  ['1.50', 'Aquisições de bens materiais', 'ATIVO', 'D', '', ['Equipamentos de informática', 'Reformas e estrutura', 'Mobiliário', 'Barcos, drones e robôs para serviços', 'Outros bens materiais']],
  ['6.10', 'Tributos sobre o lucro', 'IR', 'D', 'IR', ['IRPJ', 'CSLL']],
];

const linha = (codigo, nome, formula, destaque = false, nivel = 0, formato = 'MOEDA') => ({
  codigo, nome, formula, destaque, nivel, formato, tipo: formato === 'MOEDA' ? 'LINHA' : 'INDICADOR',
  sentido: ['CD', 'DO', 'DED', 'DA', 'IR'].includes(codigo) ? 'D' : 'C', ativo: true,
});
export function linhasInnomaker() {
  const out = [];
  const grupo = (codigo, nome, formula, prefixo) => {
    out.push(linha(codigo, nome, formula, true));
    const g = GRUPOS_INNOMAKER.find(([p]) => p === prefixo);
    for (const [i, nomeConta] of g[5].entries()) out.push(linha(`${codigo}_${i + 1}`, nomeConta, `S(${prefixo}.${String(i + 1).padStart(2, '0')})`, false, 1));
  };
  grupo('RB', '(+) Receitas operacionais', 'M(RB)', '3.10');
  out.push(linha('OUT_REC', 'Outras receitas operacionais', 'M(RB) - S(3.10)', false, 1));
  grupo('DED', '(−) Deduções e tributos sobre a receita', 'M(DED)', '3.90');
  out.push(linha('DED_OUT', 'Demais deduções e tributos sobre a receita', 'M(DED) - S(3.90)', false, 1));
  out.push(linha('RL', '(=) Receita líquida', 'L(RB) - L(DED)', true));
  grupo('CD', '(−) Despesas variáveis de projeto', 'M(CD)', '4.10');
  out.push(linha('OUT_CUS', 'Outros custos diretos', 'M(CD) - S(4.10)', false, 1));
  out.push(linha('MB', '(=) Lucro bruto', 'L(RL) - L(CD)', true));
  grupo('ADM', '(−) Despesas administrativas', 'S(4.20) + S(4.2) + S(4.6)', '4.20');
  out.push(linha('ADM_OUT', 'Demais contas administrativas', 'S(4.2) + S(4.6)', false, 1));
  grupo('PES', '(−) Despesas com pessoal', 'S(4.21) + S(4.1)', '4.21');
  out.push(linha('PES_OUT', 'Demais contas de pessoal', 'S(4.1)', false, 1));
  grupo('TER', '(−) Serviços de terceiros', 'S(4.22) + S(4.5)', '4.22');
  out.push(linha('TER_OUT', 'Demais serviços de terceiros', 'S(4.5)', false, 1));
  grupo('MAT', '(−) Materiais e equipamentos', 'S(4.23) + S(4.3) + S(4.7)', '4.23');
  out.push(linha('MAT_OUT', 'Demais materiais e manutenção', 'S(4.3) + S(4.7)', false, 1));
  grupo('MKT', '(−) Marketing', 'S(4.24) + S(4.4)', '4.24');
  out.push(linha('MKT_OUT', 'Demais contas de marketing', 'S(4.4)', false, 1));
  grupo('EMP', '(−) Desenvolvimento empresarial', 'S(4.25)', '4.25');
  out.push(linha('DO', '(−) Total das despesas operacionais', 'M(DO)', true));
  out.push(linha('OUT_DO', 'Outras despesas operacionais a classificar', 'L(DO) - L(ADM) - L(PES) - L(TER) - L(MAT) - L(MKT) - L(EMP)'));
  out.push(linha('EBITDA', '(=) Lucro operacional (EBITDA)', 'L(MB) - L(DO)', true));
  out.push(linha('DA', '(−) Depreciação e amortização', 'M(DA)'));
  out.push(linha('EBIT', '(=) Resultado operacional (EBIT)', 'L(EBITDA) - L(DA)', true));
  out.push(linha('RF', '(+/−) Resultado financeiro', 'M(RF)'));
  out.push(linha('LAIR', '(=) Resultado antes de IRPJ e CSLL', 'L(EBIT) + L(RF)', true));
  grupo('IR', '(−) Tributos sobre o lucro (IRPJ e CSLL)', 'M(IR)', '6.10');
  out.push(linha('IR_OUT', 'Demais tributos sobre o lucro', 'M(IR) - S(6.10)', false, 1));
  out.push(linha('RLQ', '(=) Lucro líquido', 'L(LAIR) - L(IR)', true));
  out.push(linha('GASTOS', 'Custos, despesas e tributos do período', 'L(DED) + L(CD) + L(DO) + L(DA) + L(IR) + D(5.2)', true));
  out.push(linha('TRIBUTOS', 'Tributos reconhecidos · já incluídos nas linhas anteriores', 'S(3.90) + S(3.9.01) + M(IR)'));
  grupo('BENS', 'Aquisições de bens materiais · fora do resultado', 'D(1.50)', '1.50');
  out.push(linha('MBP', 'Margem bruta', 'L(MB) / L(RL) * 100', false, 0, 'PERCENTUAL'));
  out.push(linha('EBP', 'Margem EBITDA', 'L(EBITDA) / L(RL) * 100', false, 0, 'PERCENTUAL'));
  out.push(linha('MLP', 'Margem líquida', 'L(RLQ) / L(RL) * 100', false, 0, 'PERCENTUAL'));
  return out.map((l, i) => ({ ...l, id: `innomaker-${l.codigo}`, ordem: i * 10 }));
}
