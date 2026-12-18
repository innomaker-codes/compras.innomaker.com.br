# Correções de homologação — 17/12/2026

Implementação local; a atualização do servidor ainda precisa ser publicada. Folgas e férias mantêm a dispensa das etapas do próprio solicitante, conforme solicitado.

## Aprovações e compras

- O solicitante da aprovação financeira e o criador do título não podem decidir a própria conta, inclusive com perfil Administrador. Outro usuário com perfil Aprovador ou Administrador deve decidir. O servidor bloqueia a decisão e a tela identifica os casos que aguardam outro aprovador.
- O registro da compra considera produto e despesas. Se a soma excede a cotação aprovada, recusa a gravação e orienta usar “Trocar fornecedor ou pedir reajuste” antes de comprar. A nova cotação passa pelas aprovações existentes.
- Despesa posterior que exceda um valor aprovado conhecido também é bloqueada. Pagamento direto de compra já registrada acima desse valor é impedido até a regularização. Compras legadas sem referência de aprovação não recebem um valor aprovado inventado.

## Banco de horas

- O almoço definido na grade/jornada é excluído somente da parte em que cruza intervalos efetivamente registrados. Se a saída e a volta do almoço já existem, a pausa não é descontada novamente. Não se deduz almoço de uma planilha que só informa totais diários.
- Sábado, domingo e feriado dobram o trabalhado, inclusive no estágio e no sábado previsto na jornada. As condições não se multiplicam: domingo com feriado continua 2x. O saldo continua sendo crédito + abono − previsto; a observação mostra o crédito dobrado.
- Após vencer a planilha, não se usa silenciosamente uma jornada antiga ou uma planilha anterior sem prazo. O RH precisa cadastrar a vigência seguinte. Horas efetivamente trabalhadas continuam registradas, mas o saldo do dia fica pendente, sem inventar crédito nem dívida. O painel sinaliza a falta de jornada antes do fechamento.

## Estoque e relatórios

A migração `082_custo_historico_estoque.sql` registra `unitario_custo` no movimento de estoque. Novas baixas usam o preço do momento da baixa; estornos usam o custo original. Editar o preço do cadastro não altera o custo dos movimentos anteriores nos projetos ou nas ordens de manutenção. A consulta comum de inventário não expõe esse custo.

Na migração, movimentos antigos são inicializados pelo preço disponível no cadastro. Essa operação congela a referência disponível e não reconstrói preços históricos que já haviam sido alterados antes da atualização. Recuperar esses valores exige conferência documental própria.

O razão retorna todos os lançamentos do período consultado, sem o corte silencioso de 5.000 linhas. O balancete separa saldo anterior, débitos e créditos do período e saldo final acumulado, preservando contas com saldo mesmo sem movimentação no mês.

## Celular e sessão

No celular, Aprovações usa um seletor de tipo, filtros recolhidos e operações em lote exibidas quando há seleção. A lista aparece antes dos filtros completos.

Quando uma sessão já autenticada vence, o formulário permanece aberto. O usuário abre “Entrar novamente” em outra aba, autentica com o mesmo usuário, volta, confirma “Já entrei, continuar” e reenvia o formulário. Não há reenvio automático de gravações nem cópia de dados pessoais para armazenamento local. Fechar a aba original ou o navegador pode descartar os campos e anexos ainda não enviados.

Desbloqueio, foco, retorno da rede e reconexão de tempo real solicitam atualização dos dados. Formulários em edição e diálogos abertos adiam a atualização para não substituir o que está sendo preenchido. O envio permanece sujeito à versão atual do registro no servidor.

## Ajustes de RH e fechamento confirmado

Os códigos de origem dos pedidos foram retirados da tabela, observação e histórico visível de folgas e férias; os identificadores internos permanecem para evitar duplicidade e preservar auditoria. O resumo de trabalho, aula e almoço da planilha ficou em uma linha compacta ao lado da pessoa. No Painel RH e no resumo do PDF, “Saldo do mês” usa o saldo mensal com lançamentos; “Saldo atual” usa o acumulado até a apuração.

O fechamento solicitado tem data de corte em 15/12/2026 e nova apuração em 16/12/2026. As horas decimais foram convertidas para minutos por arredondamento ao minuto mais próximo. Os pedidos pendentes de folga posteriores ao corte não reduzem esse saldo fechado. As férias já existentes são preservadas, sem retroceder etapas nem criar outro pedido.

Carga feita. Em 18/12/2026 saíram do projeto `importar-fechamento-rh.mjs` e `montar-carga-fechamento-rh.mjs`; voltam pelo histórico do git. `scripts/importar-fechamento-rh.mjs` conferia um JSON privado e só grava com `--aplicar`, com cópia anterior e transação conjunta para fechamento e pedidos. `scripts/montar-carga-fechamento-rh.mjs` gera uma carga privada portátil para executar por stdin no container. Identidades divergentes e saldos oficiais conflitantes são bloqueados. Nomes abreviados só são aceitos quando explicitamente informados como alternativas conferidas; matrícula e e-mail informado continuam verificados. Cadastros ausentes ficam sinalizados, sem criar uma conta automaticamente.

## Verificação final

Testes de regressão em `test/correcoes-banco-retomada.test.js` e `test/correcoes-homologacao.test.js` cobrem almoço, dobra, vigência, edição, retomada, autoaprovação, compras excedentes, 5.002 linhas no razão, saldos acumulados e custo histórico/estorno. Os fluxos de despesas divididas continuam exigindo que o frete esteja dentro do total aprovado.

Conferência adicional em Edge headless a 390 × 844: seletor de Aprovações, filtros recolhidos, manutenção do comentário após 401, retorno à edição, envio após renovação e atualização depois de perder e recuperar a rede. Ambiente de teste isolado em memória, sem alterações no banco de produção.

Resultado integrado: 646 testes executados, 645 aprovados e um impedido pela restrição de arquivos do Git Bash (`Permission denied`). A repetição isolada de `test/deploy-rh.test.js`, fora dessa restrição, aprovou os dois testes de publicação/recuperação, com Docker simulado e sem acesso ao servidor. Regressões dirigidas finais: 27 testes de banco/RH e 8 de aprovação/compra aprovados. A conferência visual também confirmou os códigos ocultos, o resumo compacto e as colunas de saldo no Painel RH. A carga portátil foi executada por stdin em modo de conferência, sem gravação.
