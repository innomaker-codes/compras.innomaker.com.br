# Decisões do projeto

Resumo do que foi decidido na conversa de planejamento. A especificação completa, com os desenhos,
está no documento "Especificação — Sistema Integrado Innomaker" no Claude
(https://claude.ai/artifact/Xb1M43PWDeZ3Zjyei56UCA). Para guardar uma cópia aqui, abra o documento,
use o menu de exportação, escolha Markdown e salve como `docs/especificacao.md`.

## O sistema

Um único aplicativo Node.js substitui três sistemas em Google Apps Script:

| Módulo | Substitui |
| --- | --- |
| Lista de Materiais | Planilha de Projeto (uma por projeto) |
| Compras | Central de Suprimentos |
| Estoque | Planilha de Inventário |

Nenhuma parte do sistema novo depende de planilhas. Elas são lidas uma única vez, na migração.

## Decisões

| Assunto | Decisão |
| --- | --- |
| Login | O Authelia (já existente) autentica. O app recebe `Remote-Email`, `Remote-Name` e `Remote-Groups` e não guarda senha. |
| Contas e 2FA | Ficam no Authelia e no lldap, administrados à parte. |
| Permissões | Pelos grupos do Authelia (Remote-Groups): `funcionarios` é obrigatório para entrar e libera Minhas; `sac_admin` libera ADM; `Compras_Financeiro` libera Financeiro e Consulta; `Compras_Suprimentos` libera Suprimentos e Consulta. `Compras_Manutencao` libera Manutenção (técnico). Ser Gerente, Diretor ou substituto de um centro de custo não dá área (desde 08/12/2026): a pessoa vê os pedidos, as compras e os números só dos centros de que cuida. Áreas extras (ex.: Estoque, Consulta) são dadas em ADM > Acessos; Solicitação e Minhas não são extras, todos já têm. Os nomes dos grupos podem ser trocados no `.env`. |
| Endereço | `gestao.innomaker.com.br` desde 15/12/2026. `compras.innomaker.com.br` leva ao novo (etiquetas com QR e e-mails antigos). `sistema.innomaker.com.br` é de outro sistema (ponto e RH em desenvolvimento). |
| Servidor | Servidor próprio da empresa, com Docker. |
| Proxy | Funciona com Caddy, Nginx ou Traefik (configurações em `deploy/proxy`). |
| E-mail de envio | processos.innomaker@gmail.com, SMTP do Gmail com senha de app. |
| Item previsto igual ao fechamento | Vai direto para cotação. |
| Item previsto acima do fechamento | Gerente e depois Diretor aprovam a necessidade. |
| Item não previsto | Gerente e depois Diretor aprovam a necessidade. |
| Item avulso de área | Gestor da área aprova a necessidade. |
| Aprovação comercial | Todo item cotado: Gerente e depois Diretor. |
| Quem pediu não aprova (08/12/2026) | Sobe um nível. Gerente pediu: a cotação vai inteira para o Diretor, sem o atalho da alçada. Diretor pediu, ou a mesma pessoa é Gerente e Diretor: a etapa vai para o ADM. O substituto também não aprova o que ele mesmo pediu. |
| Quem vê o quê (08/12/2026) | Suprimentos, Financeiro, Consulta, Estoque (pedidos) e ADM veem todos os pedidos e compras. Números dos projetos (dashboard, resumo, revisões, voucher): Financeiro e ADM veem todos. Gerente, Diretor e o substituto deles veem pedidos, compras, Consulta, calendário e números só dos centros de que cuidam. Os demais, o que pediram. Uma regra só no servidor: `veNumeros`, `cuidaDoCentro`, `PEDIDO_VISIVEL_SQL` (src/lib/regras.js). |
| Inventário para todos (09/12/2026) | Qualquer pessoa logada abre o Inventário (menu, busca, QR, Excel) só para consultar: o que há, onde está, para qual projeto, foto, transferências e movimentações. Valor unitário, valores totais, resumo de valores, histórico de alterações (guarda o valor) e todos os botões que alteram ficam com Estoque, Suprimentos e ADM; dar baixa e estornar continuam só com o Estoque. A área Consulta e o Financeiro passam a ver o Inventário sem valores. O servidor tira o valor (`semValor`, `AREAS_GEREM_ESTOQUE` em src/lib/estoque.js). |
| QR das etiquetas (09/12/2026) | O QR leva o endereço oficial do sistema (URL_BASE, vindo de /api/me), não o de quem imprimiu. Sem login no celular, o login volta para a ficha lida (`?volta=` no endereço de retorno do Authelia; o `#` não passa pelo login). A ficha do item abre para todos; equipamento mostra Solicitar manutenção no alto para quem só consulta. Etiquetas já impressas continuam valendo. |
| Recusar com destino (15/12/2026) | Na aprovação, Recusar pede "Devolver para" e a observação: Solicitante (corrige e reenvia), Suprimentos (refaz a cotação; só na aprovação da cotação, nunca na de necessidade) ou Encerrar o item (recusa definitiva). "Pedir alteração" saiu da aprovação. Suprimentos vê quem recusou, a etapa e a observação no item em Cotações › Para cotar, e o aviso leva a observação. O solicitante vê "Recusado por …" na situação do item. |
| Cotações › ⋯ (09/12/2026) | Em Para cotar, Suprimentos tem "Pedir alteração ou detalhes": o item volta para quem pediu com a pergunta; a pessoa corrige ou só responde ("Responder a Suprimentos", resposta obrigatória) e o item volta direto para Para cotar, sem nova aprovação da necessidade. As propostas incluídas ficam guardadas. Só o ADM cancela o item (todas as abas de Cotações) e troca o centro de custo (Para cotar, antes da aprovação comercial). |
| Troca mais barata (09/12/2026) | Trocar o fornecedor ou o valor antes de comprar, com total igual ou menor que o aprovado, segue aprovado, direto para Comprar; o Gerente só é avisado. Mais caro volta para a aprovação comercial como reajuste. |
| Mudar quantidade comprada (14/12/2026) | Em Acompanhamento › ⋯ › Mudar quantidade comprada, Suprimentos muda a quantidade de uma compra paga pela Empresa enquanto o Financeiro não registrou pagamento. O novo valor do produto vem calculado pelo preço unitário da compra e Suprimentos confere (frete e despesas à parte continuam). Total igual ou menor que o aprovado vale na hora; quem pediu e o Gerente são avisados. Acima do aprovado, a mudança espera o Gerente e depois o Diretor (alçada e "quem pediu não aprova" como na aprovação comercial); até a decisão a compra segue com a quantidade e o valor antigos e o Financeiro não registra o pagamento. Aprovada, o novo total vira o aprovado; recusada, nada muda. Nunca abaixo do que já foi aceito. Serviço fica de fora. Compra paga por funcionário: a quantidade muda na hora e o valor do produto no reembolso muda junto, enquanto o reembolso não foi pago; se o valor sobe, o reembolso já aprovado volta para aprovação (`src/lib/compra-quantidade.js`, `compras.alteracao_quantidade`, `mudarComReembolso` em `src/routes/compras.js`). |
| Departamento é centro de custo (14/12/2026) | Em ADM › Centros de custo, o ADM marca "Também é departamento". Na ficha do funcionário, Departamento é um menu com esses centros; o Gestor do funcionário passa a ser o Gerente do centro e o Diretor, o Diretor do centro (aprovam folgas e férias). Os campos Gestor e Diretor saíram da ficha. Quando o ADM troca o Gerente, o Diretor ou o nome do centro, as fichas acompanham sozinhas (gatilho da migração 068). Gestor e Diretor iguais aprovam uma vez só. Na migração, o departamento já digitado foi ligado ao centro de mesmo nome (que ficou marcado); ficha sem centro continua com as aprovações de antes até o RH escolher o departamento. A aba Departamentos saiu da Estrutura organizacional. |
| Cargo e setor só da lista (14/12/2026) | Na ficha, Cargo e Setor são menus com a Estrutura organizacional; um novo é cadastrado pelo ADM. O valor que a ficha já tinha continua valendo. |
| Remuneração com várias fontes (14/12/2026) | Na ficha (Remuneração e pagamento), cada fonte tem nome livre e valor mensal; a soma é o salário bruto (é ele que vale para o valor da hora). Uma mudança vale a partir da data informada e as anteriores ficam no histórico; salvar a ficha sem mexer na remuneração não cria versão. Na folha, cada fonte vira uma conta a pagar no Financeiro (fonte única: uma conta, como antes). Quem é do RH não muda a própria remuneração. A ação Salário da lista saiu (`rh_salarios.partes`, migração 068). |
| Carta de férias (14/12/2026) | Férias que chegam a Aprovado (depois do Diretor) geram a carta do RH em PDF, no visual do modelo ADM-TEMP-2026-010-V2 (logo, faixa verde, marca d'água, carimbo e a observação fixa das férias universitárias), sem assinatura, com a data da aprovação final e o setor da ficha. Vai por e-mail para a pessoa, com o convite de calendário do período (dia inteiro). O Gestor e o Diretor da ficha e a conta geral do RH recebem só o convite; as pessoas do grupo RH não. O organizador do convite é a conta geral do RH, cadastrada em ADM › Configurações › Regras gerais (sem ela, o convite sai em nome do remetente do sistema e ninguém mais recebe cópia). Recusa não gera carta. O pedido mostra "Carta enviada por e-mail". Sem botão de baixar e sem ligação com a conta Google (`src/lib/rh-carta-ferias.js`, migração 070: anexos e convite na fila de e-mails). |
| Desligamento e readmissão (14/12/2026) | Ao informar a data de desligamento na ficha, o RH escolhe o motivo: demitido(a) pela empresa, pediu demissão, fim de contrato ou outro (ficha antiga desligada sem motivo continua como está até mudar a data). O cadastro nunca é apagado. Desligamento que já aconteceu não se apaga no Editar: a pessoa volta pelo botão Readmitir (cartão de quem está inativo), que pede a nova data de admissão (depois do desligamento), a nova efetivação (opcional) e um comentário. O sistema acrescenta nas Observações do funcionário "Readmitido(a) em … Período anterior: … a … (motivo). comentário". O banco de horas recomeça na nova admissão sem saldo, e os pontos de férias contam da nova efetivação: créditos e pedidos de férias de antes da readmissão deixam de contar (`readmitido_em`). Login desativado: o ADM é avisado para reativar em Acessos (migração 071). |
| Planilha de horários sem notas (14/12/2026) | Saíram o botão "Novos totais por dia" e as notas da planilha ("Esta versão registra…", "Mostrando a versão de… / Planilha original"); fica só o aviso de alterações não salvas. As versões em totais por dia que já existem continuam abrindo. |
| Locais no menu de Suprimentos (14/12/2026) | Suprimentos › Locais de estoque é a tela dos locais (criar, editar, sublocal, desativar, excluir), e Suprimentos passa a gerenciar locais junto com o Estoque (rotas e política do banco, migração 067). O Estoque continua pela aba Locais do Inventário; o ADM também por Configurações. |
| Chegou a mais (09/12/2026) | O recebimento aceita quantidade acima do que falta receber, com a explicação nas observações (bonificação, envio a mais). O que veio a mais fica registrado na chegada (`recebimentos.a_mais`), entra no estoque pelo valor unitário da compra, e quem pediu e Suprimentos são avisados. Em 15/12/2026: a janela pergunta "Por que chegou a mais?". Além de bonificação ou envio a mais, Suprimentos (só Suprimentos) pode escolher "A quantidade da compra estava errada": a quantidade comprada é corrigida junto com a chegada e a janela pergunta se o valor mudou (não: o total fica e o valor unitário cai; sim: novo valor do produto). Valem as regras de Mudar quantidade comprada: até o aprovado, na hora; acima, espera o Gerente e o Diretor, e o pagamento e a entrada no estoque esperam a decisão (vale para toda mudança de quantidade pendente). Compra já paga (ou reembolso já pago): a quantidade só é corrigida se o valor não mudar; mesmo valor nunca pede aprovação. |
| Tarefas (09/12/2026) | Aba Tarefas no alto do menu (junto de Calendário e Meu RH), no lugar de Minhas tarefas (o endereço antigo leva para ela). Reúne as tarefas do cronograma e as avulsas. Avulsa: quem cuida de alguma área ou projeto (e o ADM) passa para outra pessoa e confere. Do cronograma: confere o Gerente do projeto (ou o Diretor, se o Gerente for o responsável). Concluir deixa esperando conferência; devolver volta para Fazendo com o motivo. Anotações de quem recebeu (quem confere lê) e conversa entre os dois, com aviso. |
| Ponto pelo PontoFácil (09/12/2026) | As batidas vêm do PontoFácil (totem com QR), lidas a cada 10 minutos; ninguém lança ponto à mão no sistema. Ajuste: a pessoa pede no Meu RH (incluir, corrigir ou tirar batida, com motivo e comprovante), o RH decide e a correção vai para o PontoFácil. A senha da integração fica só no .env do servidor (PONTO_*). |
| Ausências no cronograma (09/12/2026) | Férias, folga e atestado de dia inteiro, aprovados no RH, de quem tem tarefa aberta no projeto aparecem no cronograma e no Calendário. O sistema mostra as novas datas; elas só mudam quando o Gerente aprova (o Diretor, se o ausente for o Gerente; o ADM sempre; nunca a própria pessoa). "Manter as datas" deixa só o aviso; dá para desfazer. |
| Equipe do projeto (15/12/2026) | Cada projeto e departamento com voucher tem as abas Funcionários e Disponibilidade. O Gerente e o Diretor (e o ADM) incluem a pessoa sem o grupo do login; quem está na equipe vê o que o grupo do projeto via, sem os valores do projeto. O grupo do login continua valendo. Departamento com voucher aparece em Projetos como projeto (Cronograma e Funcionários); a equipe é só quem foi incluído. Disponibilidade: o Gerente e o Diretor veem só as equipes dos seus centros. Detalhes em `docs/engenharia.md`. |
| Tarefas e Calendário (15/12/2026) | Tarefa pessoal para todos (só a dona vê, nem o ADM; sem conversa nem conferência); linha rápida no quadro; filtros, prazo por extenso, mensagem nova, modo compacto, visão Semana e checklist. Calendário com o EventCalendar (MIT): Mês, Semana e Lista; arrastar muda o prazo da avulsa (quem passou e o ADM) e da pessoal (a dona); tarefas do cronograma não arrastam. |
| Uma tela por assunto (08/12/2026) | Inspeções, Calendário e Centros de custo (com Vouchers) são uma tela só, para todos; cada pessoa vê o que é seu. Os endereços antigos levam à tela única. O menu manda: a tela que tem item no menu só abre para quem vê o item. |
| Perfis do Financeiro | Administrador, Financeiro (operador), Aprovador e Só leitura (antes chamado Consulta). Só Administrador e Financeiro pagam, anulam, estornam e mexem em voucher. |
| Reembolso | Só gerentes e diretores de projetos ativos (e o ADM) solicitam. |
| Estoque | Só entra depois da inspeção. Item passível de manutenção vira uma linha por unidade, com ID e série. |
| Número de série | Um campo por unidade; pode ficar em branco com aviso; nunca se repete. |
| IDs de estoque | `ATI`, `TEC`, `CON` + código curto + sequencial (ex.: `CON-CABRED-0001`). |
| Histórico | Migrar tudo, preservando os IDs atuais. Acesso às planilhas: rebecacarvalho.innomaker@gmail.com. |
| Canais de compra | Cadastrados na própria tela de Fornecedores (canal, nome na plataforma e link), junto com o site do fornecedor. A proposta de cotação indica o canal. |
| Menu lateral | Grupos em lista suspensa (abre e fecha): Minhas (Solicitações com Rascunhos, Aprovações, Calendário, Inspeções, Serviços, Inventário), Suprimentos (Cotações, Comprar, Acompanhamento, Fornecedores), Financeiro (Contas a pagar, Reembolsos, ..., Centros de custo com Vouchers), ADM (Indicadores, Acessos, Configurações...); Consulta é um link direto (todos os pedidos para quem vê todos; os dos seus centros para Gerente, Diretor e substituto). Categorias e unidades, Locais, E-mails, Auditoria e Como usar ficam em Configurações; Inventário (estoque) fica no alto do menu, para todos, com Etiquetas dentro dele (só Estoque e Suprimentos). |
| Centros de custo | O Financeiro cria, altera e ativa/desativa, mas a mudança fica pendente até o ADM aprovar. O ADM altera direto. |
| Ícone e marca | Ícone da aba verde e preto no tema claro e branco no tema escuro; logo branco no menu. Originais em `docs/marca`. |
| Engenharia | Cronogramas (Gantt, quadro, lista, MS Project), Minhas tarefas, horas aprovadas Gerente → Diretor → ADM e HH fechado por mês pelo Financeiro. Detalhes em `docs/engenharia.md`. |
| RH | Só o grupo RH altera; cada pessoa vê e pede o que é seu; o RH define o salário; a folha passa pelo Gerente e pelo Diretor do centro que o ADM marca ("Aprova a folha do mês"); o Financeiro paga. Valor da hora = salário ÷ 220. Detalhes em `docs/rh.md`. |
| Central de RH antiga (09/12/2026) | Trazida inteira, menos o ponto (vem do PontoFácil): Funcionários (dos logins, ficha completa, crachá, CSV, relatório mensal) em RH; Planilha de Horas e Calendário em Tarefas; Banco de Horas (era Meu RH); Férias e folgas em Solicitações; Eventos e Estrutura organizacional em ADM › Configurações; Disponibilidade em Engenharia. Detalhes em `docs/rh.md`. |
| Menu (09/12/2026) | Tarefas reúne o quadro (kanban com arrastar, SortableJS, MIT), as inspeções pendentes como cartões, o Calendário e a Planilha de Horas; Calendário e Inspeções saíram do menu (os endereços antigos levam a Tarefas). Engenharia tem Projetos (Lista de compras e Cronograma) e Disponibilidade. ADM tem Centros de custo (com "Recebe compras" e "Aprova a folha do mês"). |

## Regras gerais

- Nada é apagado: registros são cancelados, estornados ou desativados, sempre com motivo.
- Toda gravação vai para a auditoria (quem, quando, motivo, antes e depois).
- Repetir um envio não duplica nada.
- Se outra pessoa alterou o mesmo registro, a gravação é recusada e a tela atualiza.
- Toda regra é conferida no servidor; a tela só ajuda.

## Fases

1. Base e cadastros
2. Lista de Materiais
3. Compras
4. Financeiro
5. Estoque, inspeção e etiquetas
6. Indicadores, lembretes e exportações
7. Migração e entrada no ar
