# Situação atual: Financeiro oficial

O módulo virou o Financeiro real (área Financeiro e ADM; perfil em ADM › Acessos). A virada (conferir,
limpar só os lançamentos de teste, ligar a partir de 01/01/2026) está em [financeiro-oficial.md](financeiro-oficial.md),
com o script `deploy/importacao/financeiro-real.sh`. As referências à simulação nas especificações abaixo
documentam fases anteriores. A ligação com compras e reembolsos fica em `src/lib/fin-real.js`.

Regras de 08/12/2026 (migração 051): quem paga escolhe o banco (cada conta bancária diz as formas que
aceita) e a linha da DRE de cada compra ou despesa de reembolso (`fin_classificacoes`); a categoria do
item é de quem compra e não decide a DRE. O que ficou sem banco ou sem linha é resolvido em lote em
**Financeiro › Acertos** (`src/routes/fin-acertos.js`). Os bens vêm do Inventário (`fin_ativos.estoque_item_id`).
A tela de integrações externas foi retirada (a tabela antiga fica guardada, sem uso).

# Financeiro ERP: projeto da expansão

Projeto da expansão do Financeiro: decisão, premissas, modelo de dados, regras, plano de contas,
telas, fases e casos de teste. As telas novas nascem na seção **Financeiro teste** (ADM e grupo
TesteFinanceiro) e só passam para o Financeiro depois de validadas.

> A DRE deste módulo é **gerencial**. Ela não substitui a escrituração contábil.

**Situação (dez/2026):** a simulação tem operação de títulos, baixas, bancos, importação OFX/CSV,
conciliação manual com sugestões, orçamento, projetos, DRE e fluxo de caixa com emissão de
relatórios, controles mensais/semanais, comparação de receitas e ativos com depreciação.
Contratos, cobrança, portal, documentos simulados e importação geral de
planilhas ainda não têm telas (saíram do menu até ficarem prontas); a existência de tabelas não
significa que esses fluxos estejam entregues. As seções abaixo também contêm o escopo futuro.

---

## 0. Decisão: construir no próprio site

### Referências e critérios da evolução de 07/12/2026

Os quadros de DRE, controle de gastos, projetos, receitas e despesas fixas enviados na conversa
são **somente exemplos de estrutura**. Nenhum valor, ano, responsável, contato ou projeto desses
quadros é importado. A migração 047 acrescenta apenas categorias ao plano da simulação e preserva
os cadastros já existentes. Os testes usam valores sintéticos.

**DRE Innomaker (08/12/2026):** segue linha por linha a planilha "DRE INNOMAKER" (ADM-REG-2026-004).

- **Linhas, em ordem:**
  1. Receitas Operacionais: venda de projetos, editais e serviços.
  2. Despesas Variáveis de Projeto: custos de projetos, editais e serviços.
  3. (=) LUCRO BRUTO.
  4. Os sete grupos de despesas e investimentos, com as categorias de cada um: Administrativas, Pessoal,
     Serviços de Terceiros, Materiais e Equipamentos, Investimentos em Marketing, Investimentos em Bens
     Materiais e Investimentos Empresarial.
  5. Lucro Operacional (EBITDA): lucro bruto menos as despesas e os investimentos, inclusive os bens
     materiais.
  6. Imposto (CSLL+IRPJ+PIS+COFINS+ISS), numa linha só. Soma as contas mapeadas em DED e IR.
  7. Lucro Líquido.
  8. Gastos totais do mês: despesas variáveis, despesas, investimentos e imposto.
- **Linhas que a planilha não tem:** depreciação e resultado financeiro entram antes do imposto e só
  aparecem quando têm valor. O mesmo vale para as linhas "fora do plano".
- **Margens** (bruta, EBITDA e líquida, sobre as receitas operacionais): ficam abaixo do quadro, fora dele.
- **AV:** na DRE Innomaker, a análise vertical também usa as receitas operacionais como base.
- **Visual da planilha:**
  - grade fina;
  - título e grupos em faixas verdes, com o nome centralizado;
  - categorias de despesas e investimentos em itálico;
  - uma linha em branco entre os blocos;
  - valor como na planilha: "R$" à esquerda, número à direita e "-" no zero.
- **Contraste:** o verde é um pouco mais escuro que o da planilha, para o texto branco ficar legível.
- **Colunas:**
  - com um ou dois períodos, o quadro fica estreito e centralizado;
  - nos comparativos, ele rola para o lado e a coluna dos nomes fica fixa.
- **DRE configurada:** usa o mesmo visual. As linhas de resultado viram faixas, e a composição das
  contas fica em "Composição", recolhida dentro da linha.
**Plano único (migração 048):** a simulação usa só a estrutura Innomaker. As contas genéricas
do plano inicial que a duplicavam ficam inativas: 3.1, 3.2 e 3.9 (receitas e deduções), 4.0 a 4.7
(custos e despesas) e 6.1.01. "Zerar simulação" mantém essas contas inativas. Nada é apagado.
Continuam ativas a depreciação (4.8), o resultado financeiro (5), o ativo, o passivo e o patrimônio.

Por isso a DRE não tem mais as linhas "Demais…" de cada grupo, nem as linhas finais
"Custos, despesas e tributos do período" e "Tributos reconhecidos".

Valor lançado antes numa conta que saiu do plano aparece em "… fora do plano · reclassificar",
com um aviso acima do quadro que lista as contas. Essas linhas só aparecem quando há valor.
Todas as categorias aparecem, com "-" quando não têm valor, como na planilha. Para escondê-las, use Mais filtros › Categorias sem valor › Esconder.

**Classificação ao lançar:**
- **Categoria na DRE:** o campo lista só contas ativas, agrupadas como na DRE
  (ex.: Despesas administrativas › Aluguel e condomínio).
- **Categoria sugerida:** ao escolher o favorecido, vem a categoria padrão do cadastro dele;
  sem padrão, vem a última categoria usada com ele. "Usar esta categoria como padrão deste
  favorecido" grava o padrão.
- **Projeto obrigatório:** receitas operacionais (tipo RECEITA) e custos de projeto (tipo CUSTO)
  exigem projeto, nos títulos e nas recorrências.
- **Reclassificar** (menu ⋯ do título): troca a categoria. O lançamento por competência vigente
  é estornado e lançado de novo na conta nova, na data da competência, de modo que a DRE do mês
  muda de linha. Se a categoria nova exige projeto, o projeto pode ser informado ali, quando o
  título não tem rateio. A visão de caixa segue a categoria do título.
- **Recorrências:** categoria e projeto podem ser editados. Uma recorrência com categoria fora
  do plano não gera títulos; "Gerar títulos previstos" avisa quais ajustar.
Visões mensal, acumulada, mensal comparativa, trimestral, semestral, anual, período livre e centros.
A média mensal divide pelo mesmo número de meses para todas as linhas, incluindo zeros e negativos;
as margens são calculadas sobre as bases agregadas. AV usa receita líquida; AH usa o período
anterior e não é apresentada quando não há base. Em comparação mensal, o primeiro mês compara
com o mês anterior ao intervalo; nos trimestres e semestres, compara as colunas do intervalo.

**Regime de caixa da DRE:** principal das baixas, reversões nas respectivas datas, juros e avulsos;
o rateio de recebimentos/pagamentos parciais distribui o resíduo em centavos sem criar diferenças.
Adiantamentos classificados entram na data financeira do adiantamento; valores ainda não
classificados não são atribuídos às categorias. A visão de competência continua baseada no razão.

**Controles dos exemplos:** Controle de gastos é a planilha de controle de um mês (Mês + Ano),
com previsto e valor real (caixa) em cinco quadros:
- **Renda:** uma linha por conta de receita com meta no Orçamento do mês. Recebimentos em contas
  sem meta somam em "Dinheiro inesperado".
- **Despesas fixas:** recorrências a pagar ativas. O previsto vem da recorrência; o real, dos
  títulos dela pagos no mês.
- **Despesas esperadas:** contas de despesa com meta no Orçamento do mês.
- **Gasto não planejado:** data, descrição e valor de cada pagamento em conta sem meta e fora
  das recorrências.
- **Resumo da receita:** Renda total, Despesas totais e Renda geral, com diferença = real − previsto.

Para não contar duas vezes, uma despesa que já é recorrência não deve ser orçada de novo.
Despesas fixas anuais projeta recorrências ativas sem gerar títulos. Recursos por projeto soma
recebimentos e gastos por caixa, incluindo bens; o saldo atribuído a um projeto não é
apresentado como saldo bancário. Cada projeto traz o quadro mês a mês "Despesa planejada ×
realizada × diferença", com o planejado vindo das metas do Orçamento ligadas ao projeto (o
planejado × realizado mensal existe só para projetos). Receitas entre anos compara os
recebimentos operacionais por projeto e exercício. Todos em abas internas de Financeiro teste,
com CSV e impressão/PDF.

**Bens materiais:** aquisições ficam no imobilizado e fora do EBITDA. O cadastro vinculado à
compra não repete o reconhecimento do ativo. A abertura de um bem existente não movimenta
dinheiro. Depreciação linear reconhece despesa e depreciação acumulada, sem obrigação a pagar,
respeitando vida útil e valor residual. A depreciação é mensal e explicitamente acionada pelo
operador; não há cálculo automático de vida útil ou tributo. Referência de reconhecimento:
[CPC 27 — Ativo Imobilizado](https://www.cpc.org.br/Arquivos/Documentos/316_CPC_27_rev%2006.pdf).

Foram consultadas as páginas públicas do [Meu Dinheiro](https://docs.meudinheiroweb.com.br/),
da [Visão geral](https://docs.meudinheiroweb.com.br/visao-geral) e do
[Fluxo de caixa](https://docs.meudinheiroweb.com.br/movimentacoes-e-caixa/fluxo-de-caixa).
As referências orientam os fluxos: posição de caixa, contas pendentes, projeção, orçamento,
centros e relatórios com possibilidade de conferir sua composição. A implementação usa o
modelo e a identidade Innomaker; não reproduz o código nem a interface do produto de referência.

Para DRE e caixa, foi consultada a explicação do
[Sebrae sobre gestão financeira e os regimes de competência e caixa](https://meuatendimento.sebrae.com.br/sites/PortalSebrae/artigos/como-fazer-a-gestao-financeira-do-pequeno-negocio%2Cd999a442d2e5a410VgnVCM1000003b74010aRCRD).
Critérios implementados e testados:

- A DRE reconhece os títulos confirmados na competência, independentemente do pagamento.
  Receita líquida = receita bruta − deduções. Lucro bruto = receita líquida − custos.
  EBITDA = lucro bruto − despesas operacionais; resultado operacional = EBITDA − depreciação
  e amortização. O resultado antes dos tributos inclui o financeiro; o líquido desconta IR/CSLL.
  Tributos e depreciação dependem de lançamentos classificados, sem alíquotas presumidas.
  (Essa é a DRE configurada. A DRE Innomaker segue a planilha da empresa: lucro bruto = receitas −
  despesas variáveis; EBITDA = lucro bruto − despesas e investimentos, inclusive bens materiais;
  lucro líquido = EBITDA − depreciação + resultado financeiro − imposto, que é uma linha só.)
- Saldo inicial e transferências entre contas próprias não são receita nem despesa na DRE.
  Na baixa, juros e tarifas são reconhecidos uma vez e o principal não repete o custo.
- O caixa usa as datas dos movimentos. O saldo final de cada período é o inicial mais aberturas,
  entradas, transferências líquidas e projeções de entrada, menos saídas, projeções de saída e
  compromissos. No consolidado, as duas pernas das transferências se anulam.
- A DRE oferece mês, acumulado, comparativo anual, período livre, área e projeto. O fluxo
  oferece datas livres, conta ou consolidado, agrupamento e cenários.
- Ambos permitem **Exportar CSV** e **Imprimir / PDF**. Para PDF, o usuário seleciona
  **Salvar como PDF** na impressão do navegador. A emissão contém Innomaker, identificação
  da simulação, filtros, período apurado e horário de Brasília. O CSS de impressão é externo
  para respeitar a política de segurança do site; o PDF não é gerado no servidor.
- Importar extrato não baixa títulos nem movimenta caixa. A conciliação manual exige soma exata
  e mesma conta, registra histórico e respeita fechamento. Regras apenas identificam descrições
  e sugerem categorias; não executam pagamentos ou vínculos automaticamente.

No desenho, mantêm-se Barlow/Barlow Semi Condensed, superfícies brancas, texto escuro,
verde Innomaker para saldo e âmbar para atenção. O foco é a sequência posição → pendências →
projeção → composição em tabela, com a mesma informação nos gráficos e relatórios.

**Escolha: (a), um módulo próprio dentro deste site.** O razão em partidas dobradas fica no próprio
PostgreSQL, no estilo Formance/TigerBeetle:
- os lançamentos são imutáveis e a correção é só por estorno;
- o banco recusa lançamento em que débito ≠ crédito;
- cada evento tem uma chave de idempotência única.

Os projetos open source servem de referência de padrões e telas. Não copiamos código.

| Critério | (a) Próprio | (b) ERPNext / Odoo + OCA | (c) Ledger externo + telas |
|---|---|---|---|
| Integração com Compras, Reembolsos, Manutenção e Estoque | Nativa, no mesmo banco | Cadastros duplicados, sincronização nos dois sentidos | Nativa, mais um serviço |
| Localização Brasil | NF-e já existe; CNAB, boleto e PIX via API (2D) | Melhor (l10n-brazil) | Igual a (a) |
| Custo de manter | Médio | Alto (outro servidor e outra stack) | Médio-alto |
| Licença | Nossa | GPL/AGPL (sem problema no uso interno) | MIT/Apache |
| Curva para 1 usuário | Baixa | Alta | Baixa |

---

## 1. Premissas assumidas e lacunas

### Premissas
Estas premissas valem até você corrigir.

| # | Premissa |
|---|---|
| P1 | **Stack:** a mesma do site: Node 22 + Express, PostgreSQL, telas em JS puro, Docker no naboserver. |
| P2 | **Simulação isolada até a virada.** As tabelas novas (`fin_*`) ficam no mesmo banco, mas são um mundo à parte: começam vazias, só o ADM e o grupo TesteFinanceiro (área `teste_financeiro`) leem e gravam, e o grupo TesteFinanceiro não ganha nenhum acesso ao Financeiro de verdade. **Nada de fora entra**: fornecedores, clientes e colaboradores são cadastros próprios (`fin_pessoas`) e áreas e projetos também (`fin_centros`); nenhuma tela ou integração do sistema grava nelas. **Nada sai**: o que se grava não muda compra, reembolso nem pagamento real. "Zerar simulação" (Configurações › Geral) apaga os dados (as configurações ficam) e volta ao plano de contas inicial. Na virada, um script em `deploy/importacao/` (com backup e confirmação) troca os cadastros da simulação pelos reais e carrega os saldos. |
| P3 | **O Financeiro de verdade continua como está** até a validação. As integrações com Compras, Reembolsos, Manutenção, Estoque e Lista prevista estão implementadas sobre **documentos simulados** dentro do Financeiro teste (Simulador de documentos), com as mesmas regras da tabela 3.3. Ligar nos módulos reais é um passo da virada, decisão sua. |
| P4 | **Os dados de dezembro/2026 do protótipo** (fictícios) são o roteiro dos testes automatizados e podem ser carregados na simulação pelo botão "Carregar dados de exemplo" (Importar planilha). A simulação começa vazia. A planilha protótipo pode ser importada (CSV): valor pago acumulado vira uma baixa por título; SALDO-INI vira saldo inicial da conta. |
| P5 | **Estoque.** Item de estoque de consumo vai para o ativo Estoques e vira custo na saída, pelo custo médio. Equipamento com classificação `ATI` no inventário vai para o Imobilizado, com depreciação, quando o contador definir as taxas. Até lá: depreciação desligada, compra de ATI no ativo. |
| P6 | **Tributos desligados.** A estrutura é parametrizável, mas fica desligada até o contador configurar. Até lá, o tributo apurado é lançado manualmente. |
| P7 | **Centros de custo e projetos.** Na simulação, cadastrados em `fin_centros`; na virada passam a ser os de `centros_custo`. No sistema, os dois já existem em `centros_custo`: tipo `AREA` é centro de custo, tipo `PROJETO` é projeto. Um lançamento de resultado tem uma área obrigatória e um projeto opcional. Projeto sem área ganha uma **área padrão** (campo novo no projeto). Outras dimensões ficam genéricas. |
| P8 | **Perfis.** Na simulação, quem testa escolhe com que perfil age (barra "Agindo como" no topo de cada tela): Administrador, Financeiro (operador), Aprovador/Diretoria, Solicitante e Consulta. O ADM define o perfil de cada pessoa em ADM › Acessos. O servidor aplica as permissões do perfil escolhido. O Financeiro (operador) não aprova pagamentos (separação de funções). Na virada, os perfis passam a vir dos grupos do site. |
| P9 | **Valores e datas.** Valores em `numeric(14,2)`. Competência e vencimento em `date`. Auditoria em `timestamptz`. Fuso America/Sao_Paulo. |
| P10 | **Extrato.** Leitura de OFX e CSV em JavaScript próprio, sem dependência nova. Open Finance: camada pronta, ativada em Configurações › Integrações; na simulação não conecta a nada. |
| P11 | **Nada sai da simulação.** Boleto, PIX, WhatsApp, e-mail, CNAB e webhooks estão implementados, mas na simulação só registram o envio como "simulado". Arquivos (anexos, comprovantes, extratos, XML, CNAB) ficam em `fin_arquivos`, não no repositório de documentos do site. A trilha de auditoria é própria (`fin_auditoria`), não o histórico do site. |
| P12 | **Exportação.** Excel = CSV com ponto e vírgula e acentos (abre direto no Excel). PDF = impressão do navegador ("Salvar como PDF"). |
| P13 | **Fechamento.** Duas datas de bloqueio (Configurações › Geral): até a de operadores, só o Administrador lança; até a geral, ninguém lança. Correção por estorno com data posterior. |

### Lacunas para decidir com o contador
1. Regime tributário: Simples Nacional, Lucro Presumido ou Lucro Real.
2. Retenções nas notas de serviço tomadas: ISS, IRRF, PIS, COFINS, CSLL e INSS. O título a pagar é pelo líquido; a retenção vira tributo a recolher.
3. Taxas e método de depreciação dos equipamentos (ATI).
4. Competência de salários, encargos e pró-labore (mês trabalhado ou mês pago).
5. Validação do plano de contas proposto (item 4).
6. Saldos de abertura na virada: data de corte e saldo de cada conta bancária; títulos em aberto nessa data.

### Lacunas para você decidir
1. Quais contas bancárias e caixas existem: bancos, aplicações, caixa físico.
2. **Cartão de crédito corporativo.** Não está no escopo do prompt. Proposta: o cartão vira uma "conta" do tipo cartão, as compras no cartão são movimentos nela, e a fatura é o título que liquida o cartão.
3. Clientes: lista inicial e quem cadastra.
4. Orçamento × voucher e teto dos centros. Hoje os centros têm voucher e teto de gasto. Proposta: o orçamento anual da 2C absorve o teto, e o voucher continua como está.
5. Alçada de pagamento: valor acima do qual o pagamento precisa de aprovação antes da baixa, além da alçada da compra que já existe.

---

## 2. Modelo de dados

Todas as tabelas novas têm o prefixo `fin_`. Têm também RLS para a área `financeiro`, `versao` para
controle de edição concorrente, auditoria e exclusão lógica (`ativo` ou `cancelado_em`).

```mermaid
erDiagram
  fin_contas ||--o{ fin_contas : "pai"
  fin_contas ||--o{ fin_lancamento_linhas : "conta"
  fin_contas_bancarias }o--|| fin_contas : "conta contábil"
  clientes ||--o{ fin_titulos : "recebe de"
  fornecedores ||--o{ fin_titulos : "paga a"
  usuarios ||--o{ fin_titulos : "reembolso a"
  fin_titulos ||--|{ fin_titulo_rateios : "rateio"
  fin_titulos ||--o{ fin_baixa_itens : "liquidado por"
  fin_baixas ||--|{ fin_baixa_itens : "itens"
  fin_baixas ||--|| fin_movimentos : "gera"
  fin_contas_bancarias ||--o{ fin_movimentos : "na conta"
  fin_transferencias ||--|{ fin_movimentos : "saída e entrada"
  fin_baixa_itens ||--o{ fin_alocacoes : "adiantamento alocado"
  fin_alocacoes }o--|| fin_titulos : "no título"
  fin_lancamentos ||--|{ fin_lancamento_linhas : "partidas"
  fin_lancamentos |o--o| fin_lancamentos : "estorno de"
  fin_extratos ||--|{ fin_extrato_itens : "itens"
  fin_extrato_itens |o--o| fin_movimentos : "conciliado com"
  fin_recorrencias ||--o{ fin_titulos : "gera"
  centros_custo ||--o{ fin_titulo_rateios : "área ou projeto"
  centros_custo ||--o{ fin_lancamento_linhas : "área ou projeto"
```

### Tabelas

| Tabela | Campos principais | Regras |
|---|---|---|
| `fin_contas` (plano de contas) | codigo, nome, pai_id, tipo (ATIVO, PASSIVO, PL, RECEITA, DEDUCAO, CUSTO, DESPESA, FINANCEIRA, IR), natureza (D/C), analitica, linha_dre, ativo | Só conta analítica recebe lançamento; código único. |
| `fin_contas_bancarias` | nome, tipo (CORRENTE, POUPANCA, APLICACAO, CAIXA, CARTAO), banco, agencia, conta, conta_contabil_id, abertura_data, saldo_inicial | O saldo inicial gera **um** lançamento de abertura (D banco / C 2.9.01 Saldos de abertura). Nunca é receita. |
| `clientes` | nome, cpf_cnpj (validado), email, telefone, endereco, pix, condicao_padrao, conta_padrao_id, centro_padrao_id, ativo | Espelha `fornecedores`. Fornecedores ganham os mesmos campos-padrão. |
| `fin_formas` / `fin_condicoes` | Formas: BOLETO, PIX, TED, CARTAO, DEBITO_AUTOMATICO, DINHEIRO. Condições: nome e lista de dias (ex.: [30, 60, 90]). | A condição gera as parcelas. |
| `fin_dimensoes` | codigo, nome, obrigatoria_em (tipos de conta), valores (tabela filha) | Dimensões genéricas futuras. As linhas guardam `dimensoes jsonb`, validado contra esta tabela. |
| `fin_titulos` | codigo (PAG-/REC-), tipo (PAGAR/RECEBER), um dos três favorecidos (`fornecedor_id`, `cliente_id` ou `usuario_id`), documento, emissao, competencia, vencimento, valor, conta_id, forma, previsto, origem (MANUAL, COMPRA, REEMBOLSO, MANUTENCAO, RECORRENCIA, CONTRATO, IMPORTACAO, NFE), origem_id, chave (única), grupo_id e parcela/total (parcelamento), recorrencia_id, cancelado_em, motivo_cancelamento, renegociado_de, observacoes | **Status nunca é gravado** (é calculado; ver 3.1). Título de integração não muda de valor por aqui. |
| `fin_titulo_rateios` | titulo_id, area_id, projeto_id, dimensoes, percentual, valor | Soma = valor do título (verificada pelo banco ao fim da transação). |
| `fin_baixas` | codigo, data, conta_bancaria_id, sentido (PAGAMENTO/RECEBIMENTO), valor_total, comprovante_id, chave (única), estorno_de, estornada_em, motivo | Uma baixa quita vários títulos; um título aceita várias baixas. |
| `fin_baixa_itens` | baixa_id, titulo_id (vazio = adiantamento), favorecido (para adiantamento), principal, juros, multa, desconto, tarifa | Movimento da baixa = Σ(principal + juros + multa − desconto) − tarifa, de acordo com o sentido. |
| `fin_alocacoes` | baixa_item_id (adiantamento), titulo_id, valor, data | Consome o crédito em aberto do favorecido. |
| `fin_movimentos` | conta_bancaria_id, data (liquidação), valor (+ entrada / − saída), tipo (BAIXA, AVULSO, TRANSFERENCIA, ABERTURA), baixa_id, transferencia_id, conta_id (avulso), descricao, conciliado (extrato_item_id), estorno_de | Saldo = Σ valor até a data. **Baixa e movimento nascem na mesma transação.** |
| `fin_transferencias` | origem_id, destino_id, data, valor, chave | Gera dois movimentos. Não é receita nem despesa. |
| `fin_lancamentos` (razão) | data, evento, origem_tabela, origem_id, chave (única), estorno_de (único), historico, criado_por | **Imutável:** o banco recusa update e delete. |
| `fin_lancamento_linhas` | lancamento_id, conta_id (analítica), debito, credito, area_id, projeto_id, dimensoes, conta_bancaria_id, favorecido | Uma linha tem débito ou crédito, nunca os dois. Por lançamento, Σ D = Σ C, verificado pelo banco ao fim da transação. |
| `fin_extratos` / `fin_extrato_itens` | Extrato: conta, arquivo, formato (OFX/CSV), período. Item: data, valor, descricao, fitid, hash, estado (PENDENTE, CONCILIADO, INVESTIGAR, IGNORADO), movimento_id, sugestoes | Único por (conta, fitid) ou, sem fitid, por (conta, hash de data+valor+descrição). |
| `fin_modelos_csv` | conta, mapeamento de colunas, formato da data, separador decimal | Um modelo por banco. |
| `fin_regras` | nome, ordem, condicoes (descricao_contem, valor_min, valor_max, conta, sentido), acoes (conta_id, area_id, projeto_id, sugerir_favorecido), ativa, aprendida | Regra aprendida entra como sugestão até você ativar. |
| `fin_checkpoints` | conta, data, saldo_banco | Mostra a diferença para o saldo do ERP e os itens que a explicam. |
| `fin_periodos` | Datas de bloqueio (`bloqueio_operadores`, `bloqueio_todos`); fechamento da conciliação por conta e mês | Antes da data de bloqueio, só estorno com justificativa. |
| `fin_recorrencias` | tipo, favorecido, valor, conta, rateio, periodicidade, dia, inicio, fim, proxima, gera_previsto; para contrato de receita: reajuste (índice e mês) e vigência | Cria os títulos da próxima ocorrência sozinha (rotina diária). |
| `fin_orcamentos` | ano, mes, conta_id, area_id, projeto_id, valor | Controle por conta ou projeto: IGNORAR, AVISAR ou BLOQUEAR. |
| `fin_dre_linhas` | ordem, codigo, nome, tipo (CONTAS ou FORMULA), expressao (ex.: `contas('3.1','3.2')` ou `RB - DED`), negrito | DRE e indicadores editáveis sem mexer no código. |
| `fin_tributos` | regime, aliquotas, retencoes, municipio, ativo = false | Desligado até o contador configurar. |
| `fin_regua` / `fin_cobrancas` | Régua: etapas (D−3, D+1, D+7, D+15) com modelo de mensagem. Cobranças: envios registrados por título | Fase 2D. |
| `fin_caixa_entrada` | documento_id, estado, sugestao (título ou movimento), score | Caixa de entrada de comprovantes. Reaproveita a tabela `documentos`. |

---

## 3. Regras e fluxos

### 3.1 Status do título (calculado)

`liquidado` = Σ principal das baixas não estornadas + Σ alocações.

Os status são verificados nesta ordem; vale o primeiro que se aplica:

| Ordem | Status | Condição |
|---|---|---|
| 1 | Cancelado | `cancelado_em` preenchido |
| 2 | Previsto | `previsto` (recorrência ainda não confirmada) |
| 3 | Excedente | liquidado > valor + 0,01 |
| 4 | Liquidado | liquidado ≥ valor − 0,01 |
| 5 | Vencido | vencimento < hoje |
| 6 | Parcial | liquidado > 0 |
| 7 | Em aberto | nenhuma das anteriores |

Um título parcial já vencido aparece como **Vencido**, e a tela mostra também "parcial".

Transições permitidas:
- Previsto → Em aberto, ao confirmar.
- Em aberto ou Vencido → Parcial → Liquidado, pelas baixas.
- Qualquer status sem baixa → Cancelado, com motivo.
- Liquidado → Parcial ou Em aberto, só por estorno da baixa.
- Renegociar: cancela o título e cria o novo com `renegociado_de`.

### 3.2 Baixa

Registrar a baixa faz, numa transação só:
1. Grava a baixa e os itens.
2. Grava o movimento na conta.
3. Grava o lançamento no razão.

Se uma das três falhar, nada fica gravado. É isso que torna impossível "pago no título e não no
caixa" e o contrário.

Estornar a baixa faz o caminho inverso:
- grava um movimento inverso;
- grava o lançamento de estorno, com vínculo ao original;
- o título reabre sozinho, porque o status é calculado.

### 3.3 Integrações (fase 2C)

| Origem | Gatilho | Efeito | Chave de idempotência |
|---|---|---|---|
| Lista prevista do projeto | Item planejado | Só orçamento do projeto | Nunca gera título |
| Compra | Aprovada pelo Diretor | "Comprometido" no fluxo projetado; sem lançamento | — |
| Compra paga pela empresa | Registro da compra (ou NF lida) | Títulos a pagar conforme a condição. Item de estoque: D Estoques. ATI: D Imobilizado. Demais: D despesa do centro. | `compra:{id}:parc:{n}` |
| Compra paga por funcionário | Registro da compra | **Não gera título ao fornecedor** (já foi paga). A despesa entra pelo reembolso. | — |
| Reembolso | Aprovado | Título a pagar ao colaborador: D despesa (da compra ou do formulário) / C 2.2.01 Reembolsos a pagar | `reembolso:{id}` |
| Despesa extra da compra (frete) | Registro | Como a compra: título ao fornecedor ou reembolso | `despesa:{id}` |
| Manutenção | Peça ou serviço comprado para a OM | Já é uma compra no centro Manutenção: segue a linha da compra. Sem caminho duplo. | — |
| Estoque | Saída para projeto ou manutenção | D 4.0.01 Materiais aplicados (no centro) / C Estoques, pelo custo médio | `saida:{movimento_id}` |
| Pagamento registrado no Financeiro atual | Pagamento | Até a virada, vira baixa no laboratório (espelho) | `pagamento:{id}` |

Título gerado por integração mantém a origem e não muda de valor pela tela do Financeiro. A
correção é feita no documento de origem (compra ou reembolso), que reenvia o evento.

### 3.4 Lançamentos por evento (exemplos)

| Evento | Débito | Crédito |
|---|---|---|
| Saldo inicial da conta | 1.1.02 Banco | 2.9.01 Saldos de abertura |
| Título a pagar (competência) | 4.x Despesa (por rateio) | 2.1.01 Fornecedores |
| Título a receber (competência) | 1.2.01 Clientes | 3.x Receita |
| Pagamento (baixa) | 2.1.01 Fornecedores | 1.1.02 Banco |
| Juros e multa pagos | 5.2.01 Juros e multas | 1.1.02 Banco |
| Desconto obtido | 2.1.01 Fornecedores (cheio) | 1.1.02 Banco (líquido) e 5.1.03 Descontos obtidos |
| Recebimento | 1.1.02 Banco | 1.2.01 Clientes |
| Tarifa (avulso do extrato) | 5.2.02 Tarifas bancárias | 1.1.02 Banco |
| Transferência A → B | Banco B | Banco A |
| Adiantamento de cliente | 1.1.02 Banco | 2.5.01 Adiantamentos de clientes |
| Alocação do adiantamento | 2.5.01 Adiantamentos de clientes | 1.2.01 Clientes |
| Adiantamento a fornecedor | 1.3.01 Adiantamentos a fornecedores | 1.1.02 Banco |
| Estorno de qualquer lançamento | As mesmas linhas, invertidas, com `estorno_de` | |

### 3.5 Conciliação

1. **Importar** o extrato (OFX ou CSV com o modelo do banco). Itens duplicados são ignorados (fitid ou hash).
2. **Aplicar as regras** ativas. Elas definem conta, centro e projeto, ou sugerem um título.
3. **Casar** pelo valor exato, com data dentro da tolerância (padrão ±3 dias, configurável). Um único candidato é casado; mais de um vira sugestões, ordenadas pela distância de data e pela semelhança da descrição.
4. **Decidir, item a item:** conciliar com um movimento, criar um lançamento a partir do extrato (tarifa, rendimento) ou marcar para investigação.
5. **Fechar** a conta e o mês. Os movimentos conciliados do período ficam travados.

Relatório da conciliação: conciliados, não localizados no ERP, não localizados no extrato,
divergências e saldo ERP × saldo banco.

---

## 4. Plano de contas proposto

As 11 contas do protótipo viram grupos. Cada conta analítica aponta para uma linha da DRE.
A antiga **5.1 Tributos sobre operações** passa a ser **3.9.01**, porque é dedução da receita.

| Código | Conta | Linha da DRE |
|---|---|---|
| **1** | **ATIVO** | — |
| 1.1 | Caixa e bancos: 1.1.01 Caixa; 1.1.02.xx uma por conta bancária; 1.1.03 Aplicações | — |
| 1.2 | Clientes a receber: 1.2.01 Clientes | — |
| 1.3 | Adiantamentos a fornecedores: 1.3.01 | — |
| 1.4 | Estoques: 1.4.01 Materiais | — |
| 1.5 | Imobilizado: 1.5.01 Equipamentos; 1.5.09 (−) Depreciação acumulada | — |
| **2** | **PASSIVO E PL** | — |
| 2.1 | Fornecedores a pagar: 2.1.01 Fornecedores | — |
| 2.2 | Reembolsos a pagar: 2.2.01 Colaboradores | — |
| 2.3 | Obrigações trabalhistas: 2.3.01 Salários a pagar | — |
| 2.4 | Tributos a recolher: 2.4.01 | — |
| 2.5 | Adiantamentos de clientes: 2.5.01 | — |
| 2.9 | Patrimônio líquido gerencial: 2.9.01 Saldos de abertura; 2.9.02 Resultados acumulados | — |
| **3** | **RECEITAS** | — |
| 3.1 | Receita de serviços: 3.1.01 Desenvolvimento; 3.1.02 Consultoria; 3.1.03 Suporte | Receita bruta |
| 3.2 | Receita de licenciamento: 3.2.01 | Receita bruta |
| 3.9 | (−) Deduções: 3.9.01 Tributos sobre receita; 3.9.02 Cancelamentos e abatimentos | Deduções |
| **4** | **CUSTOS E DESPESAS** | — |
| 4.0 | Custos diretos de projetos: 4.0.01 Materiais aplicados; 4.0.02 Terceiros em projetos; 4.0.03 Mão de obra alocada | Custos diretos |
| 4.1 | Pessoal: 4.1.01 Salários; 4.1.02 Encargos; 4.1.03 Benefícios | Despesas operacionais |
| 4.2 | Estrutura e ocupação: 4.2.01 Aluguel; 4.2.02 Energia; 4.2.03 Internet e telefone | Despesas operacionais |
| 4.3 | Tecnologia e sistemas: 4.3.01 Licenças de software | Despesas operacionais |
| 4.4 | Marketing e comercial: 4.4.01 | Despesas operacionais |
| 4.5 | Serviços terceirizados (administrativos): 4.5.01 | Despesas operacionais |
| 4.6 | Administrativas: 4.6.01 Material de escritório; 4.6.02 Viagens e deslocamentos | Despesas operacionais |
| 4.7 | Manutenção de equipamentos: 4.7.01 Peças; 4.7.02 Serviços | Despesas operacionais |
| 4.8 | Depreciação e amortização: 4.8.01 | D&A |
| **5** | **RESULTADO FINANCEIRO** | — |
| 5.1 | Receitas financeiras: 5.1.01 Rendimentos; 5.1.02 Juros recebidos; 5.1.03 Descontos obtidos | Resultado financeiro (+) |
| 5.2 | Despesas financeiras: 5.2.01 Juros e multas; 5.2.02 Tarifas bancárias; 5.2.03 IOF; 5.2.04 Descontos concedidos | Resultado financeiro (−) |
| **6** | **IR/CSLL**: 6.1.01 | IR/CSLL |

**DRE (fórmulas iniciais, editáveis):**
- RB = contas(3.1, 3.2)
- DED = contas(3.9)
- RL = RB − DED
- CD = contas(4.0)
- MB = RL − CD
- DO = contas(4.1 … 4.7)
- EBITDA = MB − DO
- DA = contas(4.8)
- RF = contas(5.1) − contas(5.2)
- LAIR = EBITDA − DA + RF
- IR = contas(6)
- RLIQ = LAIR − IR

---

## 5. Telas (na seção Financeiro teste)

| Tela | Conteúdo, filtros e ações |
|---|---|
| Painel financeiro | Saldo por conta; a pagar e a receber em 7, 15 e 30 dias; saldo projetado com alerta de negativo; inadimplência; resultado e margem do mês; previsto × realizado |
| Contas a pagar / Contas a receber | Filtros: status, vencimento, favorecido, conta, área, projeto, origem. Ações: novo (com parcelamento e rateio), baixar (um ou vários), cancelar, renegociar, anexos, histórico. Aging no topo. |
| Baixas | Lista das baixas; nova baixa em lote (escolhe títulos, informa juros, multa, desconto e tarifa); adiantamentos e alocação; estorno |
| Contas bancárias e movimentos | Saldo por data, extrato interno, lançamento avulso, transferência, checkpoint de saldo |
| Conciliação | Importar OFX ou CSV; lista do extrato com sugestões; conciliar, criar lançamento ou investigar; regras; fechar período; relatório |
| Caixa de entrada | Upload de boleto, nota ou recibo; sugestão do título ou movimento; confirmar |
| Fluxo de caixa | Realizado e projetado (7 a 90 dias); visão diária, semanal ou mensal; por conta ou consolidado; cenários otimista, realista e pessimista; o comprometido de compras aprovadas em destaque |
| DRE | Mensal, acumulado do ano, mês a mês, por área e por projeto; detalhamento até o lançamento; Excel e PDF |
| Orçamento | Grade conta × área × mês e orçamento por projeto; previsto × realizado com variação em R$ e %; ação Avisar ou Bloquear |
| Cadastros | Plano de contas (árvore), clientes, formas e condições de pagamento, dimensões, recorrências e contratos, linhas da DRE, tributos (desligado) |
| Fechamento | Datas de bloqueio (operadores e todos), fechamento da conciliação por conta |
| Razão e balancete | Consulta dos lançamentos com débito e crédito, balancete por período e balanço gerencial |

---

## 6. Fases e critérios de aceite

| Fase | Entrega | Aceite |
|---|---|---|
| **2A Núcleo** | Razão imutável (débito = crédito, idempotência); plano de contas hierárquico; contas bancárias com saldo inicial; clientes; títulos com rateio e parcelamento; baixas individuais e em lote; adiantamentos; movimentos avulsos e transferências; recorrências; auditoria; telas de Contas a pagar e a receber, Baixas, Contas bancárias e Cadastros | Casos T1 a T6 e T9 passam; nenhum caminho grava baixa sem movimento; o banco recusa lançamento desbalanceado |
| **2B Controle** | Conciliação OFX e CSV, regras, checkpoint, caixa de entrada, fluxo projetado com alertas, DRE por fórmulas, balancete, datas de bloqueio e fechamento | Casos T7, T8, T10 e T11 passam |
| **2C Integração** | Compras, reembolsos, despesas extras, estoque e imobilizado; orçamento com Avisar ou Bloquear; previsto × realizado; alçada de pagamento; contratos recorrentes; título a partir do XML da NF-e | Reenviar o mesmo evento não duplica; compra paga por funcionário não gera título ao fornecedor; virada validada por você |
| **2D Cobrança e bancos** | Régua de cobrança, boleto e PIX com baixa automática, CNAB 240 (remessa e retorno), portal do cliente, Open Finance | Definido quando o banco for escolhido |

---

## 7. Casos de teste (dados do item 8)

Os casos começam com: conta Banco com saldo inicial de R$ 10.000 em 01/12/2026; os títulos do
item 8 (a pagar somando R$ 12.500 e a receber somando R$ 25.000, todos com vencimento em dez/2026).

| # | Caso | Resultado esperado |
|---|---|---|
| T1 | Saldo inicial | Saldo de R$ 10.000 em 01/12, sem nada na DRE; o lançamento D Banco / C Saldos de abertura fecha |
| T2 | Baixas: Internet R$ 250, Terceirizados R$ 1.000 (parcial), Energia R$ 450 em 06/12, Alfa R$ 8.000, Beta R$ 3.000 (parcial), Gama R$ 4.000 | Cada baixa cria o movimento junto. A pagar em aberto = **R$ 10.800**. Terceirizados fica Parcial, com saldo de R$ 2.000. |
| T3 | Delta: no modelo novo não existe "recebido no título sem movimento" | A tentativa de marcar o título como pago sem baixa é recusada. Sem a baixa, a receber = **R$ 10.000**. Com a baixa de R$ 5.000, **R$ 5.000**, e o caixa sobe junto. |
| T4 | Energia "paga no caixa e não no título" | Também impossível: o movimento da Energia só existe como parte da baixa do título |
| T5 | Saldo de caixa sem o Delta | 10.000 + 15.000 − 1.700 = **R$ 23.300** |
| T6 | DRE de dezembro | Receita bruta de R$ 25.000 e despesas de R$ 12.500, por competência. O saldo inicial não aparece. Imposto zero (sem configuração), nunca o valor fixo de R$ 1.500. |
| T7 | Extrato de dezembro com as 6 baixas e a tarifa de R$ 50 em 07/12 | 6 itens conciliados; tarifa "não localizada no ERP"; criar o lançamento a partir do extrato leva o saldo a **R$ 23.250** |
| T8 | Regra "descrição contém TARIFA → 5.2.02 Tarifas bancárias, área Administrativo" | Na importação seguinte, a tarifa já vem classificada |
| T9 | Razão | Em todos os eventos acima, Σ débito = Σ crédito, e o balancete fecha em zero |
| T10 | Checkpoint de saldo do banco: R$ 23.250 em 07/12 | Antes de lançar a tarifa: diferença de R$ 50, apontando o item do extrato. Depois: diferença zero. |
| T11 | Reimportar o mesmo extrato | Nenhum item novo (fitid ou hash) |
| T12 (borda) | Pagamento de R$ 2.500 a um fornecedor com título de R$ 2.000 | R$ 2.000 liquidam o título e R$ 500 viram adiantamento, alocável depois |
| T13 (borda) | Estornar a baixa da Internet | Título volta para Em aberto; o caixa volta R$ 250; existem dois lançamentos (original e estorno) e nenhum é apagado |
| T14 (borda) | Lançar com data antes da data de bloqueio | Recusado para operador; para todos, se for antes do bloqueio geral |
| T15 (borda) | Rateio somando 99% | Recusado |
| T16 (borda) | Mesmo evento de compra enviado duas vezes | Um título só |

---

## 8. Mapa da simulação e escopo planejado

### 8.1 Mapa do menu (Financeiro teste)

O menu lateral tem uma única entrada **Financeiro teste**. Dentro dela, os grupos
abaixo são abas, organizadas pelas tarefas do dia a dia, e cada tela é uma subaba do grupo (grupo de uma
tela só não abre a segunda linha). Telas de uso raro ficam em **Ajustes › Outras telas** (uma lista que
abre ao clicar); quando uma delas está aberta, ela aparece como subaba normal.
Os endereços `fin-*` continuam abrindo diretamente a tela correspondente, com o grupo e a subaba
selecionados. Acima das abas fica uma linha só com o selo "Simulação" e o seletor "Agindo como".
Explicações longas ficam recolhidas em "Como ler" / "Como é calculado", e filtros pouco usados
(como os da DRE) em "Mais filtros". Os filtros aplicam sozinhos ao mudar (não há botão "Aplicar").
Os filtros ficam num painel igual ao do Financeiro, com **Limpar filtros** (volta ao padrão da tela).
Nas listas (Contas a pagar e a receber, Pagamentos e recebimentos, Transferências, Comprovantes e Aprovações)
a barra é a mesma do Financeiro: Buscar, Projeto, Período e De/Até. O Projeto lista só os projetos da simulação
(nos títulos, os do rateio; nos pagamentos e aprovações, os dos títulos ligados). O período usa o vencimento
nos títulos e, nas outras listas, a data do pagamento, da transferência ou do pedido. Transferência é entre
contas próprias e não tem projeto. Em Contas a pagar e a receber, os totais do topo seguem os filtros.
Nas tabelas, valor zero aparece como "—", e as grades de 12 meses mostram os meses sem "R$".

| Grupo | Telas |
|---|---|
| Início | Visão geral (sem subabas): saldo disponível, a pagar e a receber em 30 dias, saldo projetado, gráfico do caixa nos próximos 30 dias, resultado do mês, vencimentos de hoje e saldo por conta bancária |
| Contas | A pagar · A receber (detalhe: Dados, Parcelas, Pagamentos ou Recebimentos, Rateio, Anexos, Histórico) · Pagamentos e recebimentos |
| Caixa | Contas bancárias · Fluxo de caixa (padrão: por semana) · Importar extrato · Conciliação |
| Controle do mês | Controle de gastos · Despesas fixas · Orçamento |
| Resultado | DRE · Resultado por projeto · Recursos por projeto |
| Acertos | Pagamentos sem banco · Contas sem linha da DRE · Não entraram no Financeiro (ações em lote) |
| Ajustes | Categorias, projetos e recorrências (plano de contas filtrado por grupo) · Configurações (Geral, Alçadas, Formas e condições, Dimensões, Fiscal, Histórico) |
| Ajustes › Outras telas | Transferências · Aprovações · Atrasos · Orçado x gasto por projeto · Previsto x realizado · Receitas entre anos · Regras do extrato · Comprovantes · Bens e depreciação · Balancete e razão |

**O que o ADM controla fica no menu ADM** (08/12/2026), fora das abas do Financeiro teste:

- **ADM › Clientes e fornecedores (teste)** (`#/clientes-fornecedores-teste`): os clientes, fornecedores e
  colaboradores fictícios da simulação (Dados, Contas, Adiantamentos, Cobranças enviadas, Histórico), com o
  selo "Simulação". Não são os fornecedores de Suprimentos. Só o ADM do sistema cadastra e altera
  (`POST`/`PUT /api/fin/pessoas`), seja qual for o perfil com que ele age na simulação; quem testa só
  escolhe da lista ao lançar contas (`GET` continua livre na simulação).
- **ADM › Acessos**: coluna **Financeiro teste** com o perfil de cada pessoa que entra na simulação, e o
  campo **Perfil no Financeiro teste** em Editar (grava pelo `PUT /api/usuarios/:id`, campo `fin_perfil`,
  com motivo e auditoria). A pessoa ainda pode trocar o próprio perfil na barra "Agindo como" para testar
  outro perfil. As rotas `/api/fin/perfis-usuarios` saíram.

**Lançar conta** (botão "Lançar conta a pagar" ou "Lançar conta a receber"): à vista ficam só fornecedor ou
cliente, descrição, valor, vencimento, categoria e projeto. Marcando **"Já está pago"** ("Já foi recebido" na
receber), aparecem a conta bancária e a data do pagamento, e a conta é lançada e paga numa só gravação
(`POST /api/fin/titulos` com `pago: { conta_bancaria_id, data }`; se o pagamento falhar, nada é gravado).
Conta parcelada ou só prevista não pode ser lançada já paga. O resto (nota fiscal, data do documento, mês da
despesa, condição e parcelas, área, dimensões, forma de pagamento, "Só previsto", observações e "Usar esta
categoria sempre para este fornecedor") fica recolhido em **Mais detalhes**.

**Palavras nas telas:** a tela usa palavras do dia a dia; o código e este documento mantêm os termos técnicos.

| Nas telas | No código e neste documento |
|---|---|
| Conta (a pagar ou a receber) | Título |
| Pagamento ou recebimento; Pagar, Receber | Baixa; baixar |
| Quitado | Liquidado |
| Falta pagar, falta receber | Saldo do título |
| Mês da despesa, mês da receita | Competência |
| Data do documento | Emissão |
| Fornecedor, cliente | Favorecido |
| Trocar categoria | Reclassificar |
| Contar pelo: mês da despesa ou receita / dia do pagamento ou recebimento (DRE) | Regime de competência / de caixa |

### 8.2 Como configurar

1. **Plano de contas:** Ajustes › Categorias, projetos e recorrências › Plano de contas. Só conta analítica recebe lançamento; conta nova herda tipo e linha da DRE do grupo. Uma categoria que faltar (ex.: Energia) entra como conta nova dentro do grupo Innomaker certo, e a DRE já a soma no grupo.
2. **Categoria padrão de cada favorecido:** o ADM define em ADM › Clientes e fornecedores (teste), ou quem lança a conta marca "Usar esta categoria sempre para este fornecedor" (em Mais detalhes).
3. **Áreas, projetos e dimensões:** áreas e projetos só em Centros de custo (a aba Áreas e projetos do Financeiro saiu em 08/12/2026; a área padrão já gravada continua valendo); dimensões em Ajustes › Configurações › Dimensões (contrato, unidade de negócio…, sem mudar o banco).
4. **Perfis:** ADM › Acessos › Editar › Perfil no Financeiro teste (ou a própria pessoa, na barra "Agindo como").
5. **Alçadas:** Ajustes › Configurações › Alçadas. Pagamento, compra ou reembolso a partir do valor (geral ou por conta) vai para Aprovações (em Ajustes › Outras telas) antes de seguir.
6. **Fechamento:** Ajustes › Configurações › Geral e fechamento.
7. **Formas de cada banco:** Caixa e bancos › editar a conta › Formas de pagamento que a conta aceita.
8. **Tributos:** Ajustes › Configurações › Parâmetros fiscais, desligados até o contador validar.

### 8.3 Arquitetura

- Rotas: `src/routes/fin.js` (núcleo), `fin-config.js`, `fin-bancos.js`, `fin-planejamento.js`, `fin-cobranca.js`, `fin-relatorios.js`, `fin-integracoes.js`. Todas sob `/api/fin`, com `guardaFin` (área `financeiro` + perfil definido pelo ADM em Acessos; gravação em `/fin/pessoas` só para o ADM do sistema).
- Regras comuns: `src/lib/financeiro.js` (razão, títulos) e `src/lib/fin-base.js` (perfis, configuração, bloqueios, alçadas e aprovações com ganchos, arquivos). Ligação com compras e reembolsos: `src/lib/fin-real.js` (fila `fin_sync_pendentes`, processada em cada gravação).
- Migrações 037 a 050. Convenção: `fin_cfg_*` é configuração, as demais `fin_*` são dados. Toda tabela `fin_*` tem RLS da área `financeiro` (049) e trigger de auditoria (`fin_auditar_tabela`). As conferências do fim da transação rodam como sistema (050).
- Testes: `test/financeiro-erp.test.js`, `fin-config`, `fin-bancos`, `fin-planejamento`, `fin-cobranca`, `fin-relatorios`, `fin-integracoes`.
