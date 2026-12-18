// Manual completo do sistema (um só, para o site inteiro): menu lateral, embaixo, logo acima do FAQ (#/manual). Cada seção tem
// quem usa, o passo a passo e o atalho para a tela. Busca, índice por área e impressão.
import { h, cabecalho, normal, abre } from '../ui.js';
import { GUIAS_MANUTENCAO } from './manutencao.js';

// [id, área, título, rota da tela (ou ''), quem usa, passos]
const SECOES = [
  // ---------------- Começo ----------------
  ['primeiros-passos', 'Começo', 'Primeiros passos', 'inicio', 'Todos', [
    'Você entra com o login da Innomaker (o mesmo dos outros sistemas). As telas que aparecem no menu dependem das suas áreas e dos centros de custo em que você é Gerente ou Diretor.',
    'O menu da esquerda é dividido em grupos (Minhas, Engenharia, RH, Manutenção, Suprimentos, Financeiro, ADM). Clique no nome do grupo para abrir ou fechar. O número ao lado de cada tela é o que espera por você. No pé do menu ficam o Manual e o FAQ.',
    'No celular, use o botão Menu no topo. Todas as telas funcionam no celular; as tabelas viram cartões.',
    'A Busca do topo (atalho: tecla /) encontra pedidos, materiais, fornecedores, itens do estoque, equipamentos e ordens de manutenção.',
    'O Início mostra o que está pendente com você e os atalhos mais usados.',
    'As telas se atualizam sozinhas quando outra pessoa grava algo (a bolinha verde no topo indica a conexão em tempo real).',
  ]],
  ['topo', 'Começo', 'Os botões do topo: som, tema e avisos', '', 'Todos', [
    '🔊 / 🔇 liga ou desliga os sons. Os sons são curtos e só nos momentos importantes: algo salvo, um erro, um aviso novo e um alerta de emergência (manutenção emergencial). A escolha fica guardada no seu navegador.',
    '◐ troca entre tema claro e escuro.',
    'O sino mostra os avisos. Quando chega um aviso novo, ele balança e toca um som; abrir a lista marca tudo como lido. Os avisos também chegam por e-mail.',
    'Manual e FAQ ficam no pé do menu lateral, para todos: o Manual (este) em cima e o FAQ logo abaixo.',
    'Quem prefere menos movimento: com "reduzir movimento" ligado no computador ou no celular, o sistema desliga as animações.',
  ]],
  ['papeis', 'Começo', 'Quem faz o quê', '', 'Todos', [
    'Funcionário: pede compras, reembolsos, empréstimos LAVA e manutenção, e acompanha tudo em Minhas.',
    'Gerente (ou Gestor, nas áreas) do centro de custo: aprova a necessidade das compras, a cotação até a alçada e os reembolsos do centro. No projeto, cuida da lista de materiais.',
    'Diretor do centro de custo: aprova a lista prevista e a parte comercial das compras acima da alçada.',
    'Suprimentos: cota, compra, acompanha a entrega e cuida dos fornecedores.',
    'Estoque fica com Suprimentos: recebe, inspeciona, dá entrada e baixa, cuida das etiquetas, dos locais e do catálogo LAVA.',
    'Financeiro: paga as compras e os reembolsos e acompanha o gasto dos centros de custo.',
    'Manutenção: o grupo Grupo_Manutencao recebido no login concede gestão, triagem, planos e indicadores. Qualquer funcionário pode ser escolhido como técnico de uma OM e atender por Minhas › Manutenção.',
    'Consulta: gerentes, diretores e substitutos de centros ativos recebem automaticamente a consulta geral a pedidos e compras. O grupo Grupo_Consulta pode liberar esse acesso para outras pessoas.',
    'ADM: cadastros, acessos, configurações e importações.',
    'Quem vê o quê: Suprimentos, Financeiro, Consulta e o ADM veem todos os pedidos e compras. Gerentes, diretores e substitutos de centros ativos recebem Consulta; a gestão, as aprovações e os números financeiros de projetos continuam conforme os vínculos e as regras de cada projeto. Os demais veem o que pediram.',
    'O menu manda: cada pessoa vê no menu só as telas que pode abrir, e uma tela fora do menu dela não abre.',
    'Férias: em Aprovações › Substituto nas férias, cadastre quem aprova no seu lugar por um período. A decisão fica registrada como "substituto de".',
  ]],
  ['fluxograma', 'Começo', 'Fluxograma do sistema', '', 'Todos', [
    h`O fluxograma mostra, num desenho só, o caminho de cada assunto (compras, cotações, tarefas, ponto, ausências, RH e Financeiro) e quem age em cada etapa: <a href="https://claude.ai/artifact/Rs22WQ6AKmm9uyTG6SBj9k?sk=uJ8LsYCa_HSB-kvT_OynRA" target="_blank" rel="noopener">abrir o fluxograma</a> (abre numa aba nova).`,
    'Dentro do sistema, cada pedido também tem o botão Fluxo de compra, com o caminho daquele pedido.',
  ]],

  // ---------------- Minhas ----------------
  ['solicitar', 'Minhas', 'Pedir uma compra', 'solicitar', 'Todos', [
    'Em Minhas › Solicitações, use Solicitar compra. Escolha o centro de custo (projeto ou área) e preencha cada item: produto, descrição, categoria, quantidade, unidade, data desejada e prioridade. Valor, frete e link de compra são opcionais e servem de referência para Suprimentos.',
    'Num projeto, você também pode puxar itens da lista de materiais (se estiver no grupo do projeto).',
    'Salvar rascunho guarda o pedido para enviar depois. O que você digita fica guardado no navegador até enviar.',
    'Cada item segue o seu caminho: o Gerente/Gestor aprova a necessidade, Suprimentos cota, o Gerente (e o Diretor, acima da alçada) aprova a compra, Suprimentos compra e o Estoque recebe.',
    'Precisa de mais um item num pedido que já foi feito? Abra o pedido e use Adicionar itens: o Gestor é avisado.',
  ]],
  ['minhas', 'Minhas', 'Acompanhar as minhas solicitações', 'minhas', 'Todos', [
    'Em Minhas › Solicitações, a aba Compras separa Em andamento, Rascunhos salvos e Concluídos. A aba Reembolsos mostra os seus reembolsos; Manutenção, as ordens que você pediu e as que atende; Férias e folgas, os seus pedidos de férias, folga, atestado e dia de prova.',
    'Abra o pedido para ver a situação de cada item, quem decidiu e por quê, as cotações, a compra, a entrega e os documentos.',
    'Item devolvido para correção aparece em destaque: corrija e use Reenviar (vira uma nova revisão R01, R02…).',
    'Suprimentos pediu alteração ou mais detalhes na cotação? O item aparece em destaque com a pergunta. Corrija o item (se precisar) e use Responder a Suprimentos: a resposta é obrigatória e o item volta direto para a cotação, sem passar de novo pela aprovação da necessidade.',
    'Fluxo de compra mostra o caminho completo de uma compra, com quem age em cada etapa.',
  ]],
  ['ferias-folgas', 'Minhas', 'Férias e folgas', 'minhas?tipo=ferias', 'Todos', [
    'Em Minhas › Solicitações › Férias e folgas, clique em Nova solicitação. Na mesma janela, escolha Solicitar folga ou Solicitar férias e preencha o motivo e, se precisar, a observação. Todos solicitam somente para si, inclusive RH e Admin.',
    'Para folga, selecione Folga banco de horas, Atestado ou Dia de prova / exame. Adicione cada data e marque os horários de trabalho: cada botão, como 09:00, corresponde a 30 minutos; almoço e aulas ficam fora da seleção. Dia todo marca só o trabalho previsto. Se existir apenas o total do dia, o RH precisa cadastrar a grade em Planilha de horários. O total solicitado é automático. Atestado e prova exigem comprovante: PDF, JPG, PNG ou DOCX de até 10 MB, ou um link.',
    'Para férias, informe início e término: cada pedido corresponde a 15 dias corridos e reserva 1 ponto, acumulado a cada ano completo desde a efetivação.',
    'Antes de enviar, a janela informa se você pode pedir férias e se pode pedir todas as horas de folga selecionadas. Mostra pontos usados e reservados, próximo ponto, saldo livre e quanto sobra ou falta. Ao mudar datas ou horários, a conferência é atualizada. A disponibilidade para enviar continua sujeita às aprovações.',
    'Férias passam por RH, Gestor e Diretor; folga do banco, por RH e Gestor; atestado, pelo RH; prova, pelo Gestor. Você é avisado a cada passo. Férias aprovadas: a carta do RH chega por e-mail em PDF, com o convite que marca o período na sua agenda (o Gestor, o Diretor e a conta geral do RH recebem o convite). As horas da folga só são descontadas após a aprovação final; canceladas pelo RH, são devolvidas nas mesmas datas.',
  ]],
  ['aprovacoes', 'Minhas', 'Aprovações', 'aprovacoes', 'Gerentes, Gestores e Diretores', [
    'Em Minhas › Aprovações, a aba Compras mostra os itens e as listas previstas que esperam você; a aba Reembolsos, os reembolsos; Horas, as horas lançadas nos seus projetos; Folgas e férias, os pedidos de RH de quem você é Gestor ou Diretor; Folha do mês, a folha que o RH mandou para você aprovar; e Calendário, os feriados e eventos que o ADM ou o RH pediram (para o Diretor da Diretoria).',
    'Marque vários itens e decida de uma vez: aprovar ou recusar. Recusar pede para onde o item volta (solicitante, Suprimentos ou encerrar) e a observação.',
    'Todas as categorias têm Para aprovar e Já decidi. Para aprovar lista as pendências; Já decidi mostra somente o que você aprovou ou recusou, com data, etapa e situação atual. Sua aprovação de uma etapa continua no histórico enquanto o pedido espera outra pessoa. Folha do mês e Calendário permanecem disponíveis mesmo sem pendências; Pagamentos exige acesso ao Financeiro.',
    'Se você não decidir, o sistema manda lembretes depois de alguns dias úteis e, no fim, avisa quem pediu e o ADM.',
    'Os lembretes automáticos são enviados em lote por pessoa e por execução: as aprovações elegíveis vêm em um único e-mail, com os links de cada pendência. O sino continua mostrando cada aviso.',
    'As rotinas diárias começam às 9h, no horário de Brasília. O ADM altera o horário comum em Configurações › Regras gerais › Lembretes e rotinas. O resumo de segunda-feira usa o mesmo horário.',
    'Quem pediu nunca aprova o próprio pedido: se quem pediu é o Gerente do centro, aprova o Diretor (sem o atalho da alçada); se é o Diretor (ou a mesma pessoa é Gerente e Diretor), aprova o ADM. O substituto também não aprova o que ele mesmo pediu.',
  ]],
  ['reembolso', 'Minhas', 'Reembolso', 'reembolso', 'Quem pode pedir reembolso', [
    'Pedem reembolso o Gerente e o Diretor de projeto ativo (e o ADM). Em Minhas › Solicitações, use Solicitar reembolso, escolha o centro de custo e inclua cada despesa com o seu comprovante.',
    'O Gerente do centro aprova; o Financeiro paga e anexa o comprovante. Quem pediu ou vai receber não aprova nem paga o próprio reembolso.',
    'Reembolso devolvido para correção volta para você corrigir e reenviar.',
  ]],
  ['inspecoes', 'Minhas', 'Inspeções', 'tarefas', 'Quem foi escolhido como inspetor; Suprimentos e Estoque veem todas', [
    'Quando uma compra chega, Suprimentos ou o Estoque escolhe quem confere. A inspeção vira um cartão na coluna A fazer do quadro de Tarefas de quem vai conferir. Suprimentos e Estoque têm o filtro Inspeções de todos (e a tela completa de Inspeções, com as concluídas).',
    'Clique no cartão e informe a quantidade aprovada. O que tiver defeito fica fora do estoque e precisa de uma tratativa: troca, devolução ou nova cotação.',
    'Os itens aprovados entram no inventário com classificação, local e destino; equipamentos têm uma linha por unidade, com a série.',
  ]],

  ['calendario', 'Minhas', 'Calendário', 'calendario', 'Todos', [
    'O Calendário fica apenas em Minhas › Calendário, para todos, incluindo RH e ADM. Na visão Lista, RH e ADM usam Editar ou Excluir; a mudança só é publicada depois da aprovação.',
    'É um calendário só, com as mesmas camadas para todos, mesmo quando uma delas está vazia: Minhas datas, Compras, Financeiro, Empréstimos LAVA, Manutenção, Engenharia, RH e Eventos. Cada data aparece numa camada só, a do assunto.',
    'Compras: a data desejada dos seus pedidos, para todos; Suprimentos e Consulta veem todas as entregas e datas desejadas, e Gerente, Diretor e substituto, as dos centros de que cuidam. Empréstimos LAVA: as suas devoluções; Estoque e Suprimentos veem todas. Manutenção: as OMs que você pediu ou atende; a gestão vê preventivas e OMs. Financeiro: vencimentos, para o Financeiro. Minhas datas fica com as suas tarefas avulsas e pessoais.',
    'RH: todas as folgas, férias, atestados e provas aprovados. Para todos, as suas e as férias e folgas de todos; o RH vê também os atestados e provas; quem cuida de projetos vê as ausências de quem tem tarefa neles (clique para abrir as ausências no cronograma). Eventos: eventos da empresa (com a cor e o ícone do tipo), aniversários e feriados.',
    'Ligue e desligue as camadas; a escolha fica guardada no navegador.',
    'Clique em qualquer item para abrir um pop-up com os detalhes, inclusive na visão Agenda. Eventos e feriados mostram Editar e Excluir somente para quem pode gerenciá-los. Quando disponível, Abrir detalhes permite escolher ir à tela de origem; o clique no item não muda a página.',
    'Veja por Mês, Semana ou Lista. As suas tarefas (as que recebeu, as que passou e as pessoais) entram em Minhas datas no dia do prazo; as do cronograma aparecem do início ao fim. Clique numa tarefa para abri-la; clique num dia para criar uma tarefa com esse prazo. O ADM e o RH escolhem, nesse clique, entre Novo evento e Nova tarefa.',
    'Arraste a tarefa para outro dia para mudar o prazo: quem passou a tarefa (e o ADM) muda a avulsa, e a pessoa é avisada; a dona muda a pessoal. As do cronograma não se arrastam (a data é do Gerente, no Cronograma).',
    'Agenda (ao lado de Lista): feriados, eventos da empresa e aniversários, mês a mês, do mês atual em diante. Tem o período letivo, as férias coletivas com o dia de retorno, pesquisa, categorias e o botão para levar cada data ao Google Agenda.',
    'Somente o ADM e o RH veem Novo evento. O pop-up usa o cadastro Tipos de eventos para definir data única, período, horários, local e retorno. Feriado é um tipo dentro desse mesmo formulário. Tudo vira pedido e só muda depois que o Diretor da Diretoria aprovar (o pedido do próprio Diretor vai para o ADM). Enquanto espera, o pedido aparece em Aprovações › Calendário, com Cancelar.',
  ]],
  ['tarefas', 'Minhas', 'Tarefas', 'tarefas', 'Todos (passam tarefa: Gerentes, Gestores, Diretores e ADM)', [
    'Tarefas tem duas abas: Quadro e Planilha de Horas. O Calendário fica separado, em Minhas › Calendário. O Quadro reúne as tarefas dos cronogramas dos projetos, as tarefas avulsas (fora de projeto) e as inspeções que esperam você.',
    'O Quadro tem as colunas A fazer, Fazendo, Esperando conferência e Concluídas. Arraste o cartão para começar, concluir, conferir ou devolver (é o mesmo que os botões da tarefa). Inspeção abre com um clique e não se arrasta. Prefere a tabela? Use Ver como › Lista.',
    'Os filtros: Comigo (o que você recebeu e ainda não acabou), Para conferir (o que concluíram e espera você), Que passei (o que você passou para outras pessoas) e Concluídas. O número no menu soma as novas, as devolvidas, as que esperam a sua conferência e as inspeções.',
    'Nova tarefa: o que fazer, o prazo, a área ou projeto (opcional) e os detalhes. Quem é Gerente, Gestor ou Diretor de alguma área ou projeto (e o ADM) escolhe para quem: a pessoa recebe um aviso. Sem "Para quem", a tarefa é pessoal.',
    'Tarefa pessoal (todos): só você vê, nem o ADM. Não tem conversa nem conferência: concluir encerra. Para criar rápido, escreva no alto de A fazer e tecle Enter; a última palavra pode ser o prazo (hoje, amanhã, sexta, 18/12), como em "Ligar para o fornecedor amanhã".',
    'Filtre por busca, área ou projeto, prazo e pessoa (a escolha fica guardada no navegador). O prazo aparece por extenso (Hoje, Amanhã, sexta, Atrasada há 3 dias) e o ponto laranja marca mensagem nova. Compacto mostra mais cartões na tela. Ver como › Semana agrupa o que está em aberto: Atrasadas, Hoje, Amanhã, Esta semana, Próxima semana, Depois e Sem prazo.',
    'Checklist: dentro da tarefa, inclua itens e marque o que já fez; o cartão mostra o progresso (3/5). Quem recebeu e quem passou a tarefa mexem no checklist; arraste pela alça para mudar a ordem.',
    'Abra a tarefa: Começar, Concluir (com um comentário opcional), Anotações (só quem recebeu escreve; quem confere também lê) e a Conversa com quem passou a tarefa. Cada mensagem avisa a outra pessoa.',
    'Concluiu? A tarefa fica "Esperando conferência" e quem passou (no cronograma, o Gerente do projeto; se ele for o responsável, o Diretor) é avisado. Conferir aprova; Devolver volta a tarefa para Fazendo, com o que falta, e você é avisado.',
    'Quem passou uma tarefa avulsa pode alterar ou cancelar (com motivo) enquanto ela está aberta. As tarefas do cronograma têm os botões Abrir no cronograma e Lançar horas.',
  ]],
  ['planilha-horas', 'Minhas', 'Planilha de Horas', 'tarefas?aba=planilha', 'Todos veem a sua; o Gestor e o Diretor consultam; só o RH monta', [
    'A Planilha de Horas é a jornada de cada pessoa, em blocos de meia hora, das 06:00 à meia-noite, de domingo a sábado. Trabalho conta no previsto do banco de horas; Almoço e Aula não contam.',
    'Quem monta: só o RH. Escolha o pincel (Trabalho, Almoço, Aula ou Apagar) e clique ou arraste nos blocos. Os totais do dia e da semana aparecem embaixo.',
    'Salvar horário pede o período (2026.1 ou 2026.2) e a data em que passa a valer. Criar uma nova versão guarda a anterior no histórico; Atualizar a última versão do período serve para corrigir um erro. A pessoa é avisada.',
    'Adicionar plano de estudo: importe um PDF em tabela de até 12 MB ou informe aulas como Seg 18:00-20:00. Escolha a carga semanal, início, almoço e dias disponíveis e clique em Gerar grade. As aulas digitadas têm prioridade sobre o PDF. Confira a distribuição e use Salvar horário para gravar uma nova versão. PDFs digitalizados exigem o preenchimento manual das aulas.',
    'O banco de horas usa, em cada dia, a versão com a vigência mais recente até aquele dia. Sem planilha salva, vale a jornada antiga (segunda a sexta, 08:00 às 18:00 com almoço, se ninguém mudou).',
  ]],
  ['consulta', 'Minhas', 'Consulta', 'consulta', 'Suprimentos, Financeiro, Consulta e quem cuida de centros de custo', [
    'Todos os produtos pedidos, da solicitação à entrega, com filtros de mês de solicitação, de compra e de pagamento.',
    'Suprimentos, Financeiro e a área Consulta veem todos os itens; Gerente, Diretor e o substituto deles, só os itens dos centros de que cuidam. Exportar CSV sai com o que está na tela.',
  ]],
  ['inventario', 'Minhas', 'Inventário', 'estoque', 'Todos consultam; Estoque e Suprimentos gerenciam', [
    'Todos veem o Inventário: o que há, quanto está disponível, onde está guardado, para qual projeto vai, a foto e as movimentações. Quem não é do Estoque nem de Suprimentos só consulta: não vê valores, não vê o histórico de alterações e não tem botões que mudam alguma coisa.',
    'O Inventário tem ativos (ATI), equipamentos técnicos (TEC) e consumíveis (CON). Cada item tem um ID permanente; equipamentos têm uma linha por unidade, com série e QR.',
    'Registrar chegada (Estoque e Suprimentos): vinda de uma compra (Suprimentos registra o recebimento em Acompanhamento; a inspeção libera a entrada) ou avulsa (material antigo, doação, sobra).',
    'Dar baixa (só o Estoque): quantidade, centro de custo de destino e data. Unidade de equipamento sai inteira. Consumível para projeto com etiqueta obrigatória pede a confirmação da etiqueta. Baixa errada pode ser estornada com motivo.',
    'Na ficha do item, Estoque e Suprimentos têm foto, transferência de local, estoque mínimo (aviso para repor e botão Pedir reposição), valor e histórico. Equipamento tem a parte de manutenção, com Solicitar manutenção para todos.',
    'Etiquetas com QR (Estoque e Suprimentos): marque os itens e imprima. O QR abre a ficha do item para qualquer pessoa, mesmo sem login no celular: depois de entrar, a ficha abre. Em equipamento, Solicitar manutenção fica no alto da ficha.',
    'Excel: Estoque e Suprimentos baixam com o valor unitário; os demais, sem ele.',
    '"Passível de manutenção" marca o que é equipamento para o módulo Manutenção.',
    'Locais podem ter sublocais (ex.: LAVA › Armário 2, Almoxarifado › Prateleira 3): em Locais de estoque (menu Suprimentos, ou a aba Locais do Inventário para o Estoque), use Novo sublocal. Estoque e Suprimentos criam, editam, desativam e excluem locais. O local marcado como "Local dos empréstimos LAVA" faz tudo o que está nele e nos sublocais entrar no catálogo de empréstimos.',
  ]],

  // ---------------- Serviços ----------------
  ['servicos', 'Serviços (projetos)', 'Os projetos em Serviços', 'projetos', 'Quem está no projeto', [
    'Em Minhas › Serviços aparecem os projetos em que você está: pelo grupo do projeto no login, ou como Gerente ou Diretor.',
    'Cada projeto tem as abas Geral, Previstos, Não previstos, Pedidos, Cotações e Subprodutos. Gerente, Diretor e ADM veem também Revisões, Dashboard e Visão do cliente.',
    'As tabelas de materiais mostram preço unitário, frete, total, o link de compra (botão Abrir) e a situação da compra de cada material.',
    'Use os filtros do topo do projeto (busca, categoria e subproduto) e exporte para Excel ou PDF.',
  ]],
  ['servicos-funcionario', 'Serviços (projetos)', 'Funcionário do projeto', 'projetos', 'Quem está no grupo do projeto', [
    'Você inclui materiais (Incluir material) e importa planilhas (Importar planilha). O Gerente do projeto é avisado. Você só edita ou cancela os materiais que você incluiu.',
    'No cadastro do material, o "Link de compra (sugestão)" vai como referência para Suprimentos na cotação e na compra.',
    'Você vê os preços da lista; o teto de gastos, o voucher e as revisões são só do Gerente e do Diretor.',
    'Solicitar compra: marque os materiais e use o botão. O seu pedido sempre passa pelo Gerente, mesmo um item previsto que já foi aprovado na lista.',
    'Pedir cotação: marque os materiais e use o botão. O pedido vai primeiro para o Gerente, que confere (pode tirar materiais) e envia para Suprimentos. Na aba Cotações você vê só os seus pedidos.',
  ]],
  ['servicos-gerente', 'Serviços (projetos)', 'Gerente e Diretor do projeto', 'projetos', 'Gerente, Diretor e ADM', [
    'Lista prevista: inclua os materiais e use Fechar lista prevista. A revisão vai para o Gerente e depois para o Diretor; enquanto isso a lista fica travada. Aprovada, ela fica protegida e a lista não prevista é liberada.',
    'Cotações: peça a Suprimentos para cotar os materiais marcados (ou uma lista inteira). Material que está sendo cotado não entra em outro pedido até terminar. Quando a cotação volta, use Usar preços na lista.',
    'Pedidos dos funcionários chegam "Com o Gerente": use Conferir e enviar (dá para tirar materiais e mudar as observações) ou Recusar pedido.',
    'Teto de gastos (Diretor e ADM): passar do teto não bloqueia, só avisa Gerente, Diretor e ADM.',
    'Dashboard: orçado, realizado (compras, reembolsos e estoque), curva S, gasto fora da lista e voucher.',
  ]],

  // ---------------- Empréstimos ----------------
  // ---------------- Engenharia ----------------
  ['cronogramas', 'Engenharia', 'Projetos: Lista de compras e Cronograma', 'projetos', 'Quem está no projeto (vê); Gerente, Diretor, Engenharia e ADM (alteram)', [
    'Em Engenharia › Projetos aparecem os projetos, com a lista de compras e o andamento do cronograma (fim previsto e tarefas atrasadas). Entre pelo nome do projeto: ele tem as abas Lista de compras, Cronograma, Funcionários e Disponibilidade.',
    'Funcionários: a equipe do projeto. O Gerente e o Diretor do projeto (e o ADM) incluem e tiram pessoas, sem precisar do grupo do login. Quem está na equipe vê o projeto como o grupo do projeto: lista de compras, cronograma e as suas tarefas, sem os valores do projeto. Quem está no grupo do login aparece marcado e sai pelo login.',
    'Departamentos com voucher aparecem em Projetos como um projeto, com Cronograma, Funcionários e Disponibilidade. A equipe é só quem foi incluído.',
    'Gantt: cada tarefa é uma barra; o losango é um marco; a barra escura agrupa as tarefas de uma fase. As setas são as ligações (termina-inicia, inicia-inicia, termina-termina, inicia-termina, com atraso ou adiantamento em dias). Vermelho é o caminho crítico: se atrasar, o projeto atrasa. A faixa cinza embaixo da barra é a linha de base.',
    'As datas se recalculam sozinhas pelos dias de trabalho do projeto (segunda a sexta, ou com sábado) e pelos feriados do Calendário.',
    'Quadro: arraste o cartão entre A fazer, Fazendo e Feito. Lista: suba, desça, coloque uma tarefa dentro de uma fase ou tire dela.',
    'Clique numa tarefa para ver o detalhe: responsável, datas, andamento, ligações, comentários, compras ligadas (com aviso se a compra pode atrasar a tarefa) e horas lançadas.',
    'MS Project: exporte o cronograma em XML (abre no Project) ou importe um XML salvo no Project. A importação substitui as tarefas e só vale antes de haver horas lançadas.',
    'Conferência: tarefa concluída pelo responsável mostra "Esperando conferência" até o Gerente conferir em Tarefas; depois, "Conferida". Tarefa devolvida mostra "Devolvida" e volta para Fazendo. As suas tarefas, em todos os projetos, ficam em Tarefas (no alto do menu). Quando uma tarefa atrasa, você e o Gerente recebem um aviso uma vez.',
  ]],
  ['ausencias-cronograma', 'Engenharia', 'Ausências da equipe no cronograma', 'projetos', 'Gerente e Diretor do projeto (decidem); Engenharia e ADM (veem)', [
    'Férias, folgas e atestados de dia inteiro, já aprovados no RH, de quem tem tarefa aberta no projeto aparecem no cronograma: um aviso no alto e, no Gantt, dias riscados na linha das tarefas da pessoa. Folga de poucas horas aparece no Calendário, mas não mexe nas datas.',
    'O sistema mostra como ficariam as datas sem a pessoa nesses dias, mas nada muda sozinho. O Gerente do projeto decide em Ver as ausências (ou Decidir as datas): Mudar as datas (as tarefas da pessoa, e as que dependem delas, andam para frente; a pessoa é avisada) ou Manter as datas (a ausência fica só como aviso).',
    'Mudou de ideia? Desfazer volta as datas; Mudar as datas vale também depois de ter mantido. Tudo fica no histórico do cronograma.',
    'Quem decide: o Gerente do projeto; se o ausente for o Gerente, o Diretor; o ADM sempre. Ninguém decide sobre a própria ausência. O número ao lado de Projetos no menu mostra as ausências que esperam você.',
    'O resto da equipe vê só "Ausente" nos dias, sem o motivo.',
  ]],
  ['horas', 'Engenharia', 'Horas nos projetos', 'meu-rh?aba=horas', 'Todos', [
    'As horas são lançadas em Banco de Horas, aba Horas nos projetos: escolha a tarefa, o dia e quantas horas. Não vale dia futuro nem mais de 24 h no dia.',
    'O Gerente do projeto aprova (em Aprovações › Horas). Se quem lançou foi o Gerente, aprova o Diretor; se foi o Diretor, o ADM.',
    'No fim do mês o Financeiro fecha o HH (Financeiro › HH dos projetos): as horas aprovadas viram custo do projeto pelo valor da hora (salário do mês ÷ 220). Mês fechado não aceita mais horas.',
  ]],
  ['disponibilidade', 'Engenharia', 'Disponibilidade da equipe', 'disponibilidade', 'Gerentes e Diretores de projetos e de departamentos com voucher (as suas equipes), RH e ADM (todos)', [
    'Engenharia › Disponibilidade mostra, para a semana escolhida, quantas pessoas estão na jornada em cada meia hora (das 06:00 à meia-noite). Quanto mais escuro o verde, mais gente.',
    'Vem da Planilha de Horas de cada pessoa. Feriados, férias, atestados de dia inteiro e eventos que abonam horas tiram a pessoa do bloco. Jornada prevista não quer dizer livre para reunião: confira com a pessoa.',
    'Filtre por departamento, por projeto (quem tem tarefa aberta no cronograma) ou escolha as pessoas. Procurar pessoa destaca os blocos em que ela está na jornada. Clique num bloco para ver quem está e quem não está.',
    'A aba Painel traz as pessoas consideradas, a maior disponibilidade, os blocos com alguém e os 8 melhores horários. Baixar CSV e Imprimir / PDF levam o que está na tela.',
    'O Gerente e o Diretor veem as equipes dos seus projetos e departamentos com voucher; o RH e o ADM, todos. Cada projeto também tem a aba Disponibilidade, só com a equipe dele.',
  ]],
  ['feriados', 'Minhas', 'Feriados e eventos', 'calendario', 'ADM e RH pedem; o Diretor da Diretoria aprova', [
    'Feriados (nacionais, do RJ, de Niterói e da empresa) e eventos da empresa ficam no Calendário e valem para os cronogramas e o banco de horas. Os feriados padrão de cada ano entram sozinhos.',
    'O ADM e o RH pedem a mudança no próprio Calendário; o Diretor do centro Diretoria aprova em Aprovações › Calendário. Quem pediu não aprova: o pedido do Diretor (ou sem Diretor na Diretoria) vai para o ADM. Recusar pede motivo.',
    'Feriado padrão não muda de data; excluído, deixa de contar.',
  ]],
  // ---------------- RH ----------------
  ['meu-rh', 'RH', 'Banco de Horas', 'meu-rh', 'Todos', [
    'Banco de Horas: o Saldo atual é o acumulado até hoje e permanece igual nos modos Semanal, Mensal e Todos. Esses modos mudam apenas a variação, o previsto, o trabalhado e os abonos do período. Pesquise ou navegue entre semanas e meses; clique na data para ver as batidas. Amarelo-claro identifica dia ou batida com alteração registrada, incluindo exclusões e mudanças de data já aplicadas. O histórico antigo e os textos de crédito inicial ficam ocultos. As batidas vêm do PontoFácil; inclusões e correções seguem as permissões e aprovações do RH.',
    'Eventos da empresa aparecem no dia: os que abonam (recesso, Carnaval, férias coletivas…) tiram as horas previstas; os de horas em dobro contam o trabalhado em dobro. Sábado, domingo e feriado valem 2x para todos os vínculos, sem acumular multiplicadores.',
    'Ponto errado ou faltando? No dia, use ⋯ › Pedir ajuste do ponto: incluir uma batida que faltou, corrigir a hora ou o tipo de uma batida, ou tirar uma batida a mais. Explique o motivo e, se tiver, anexe o comprovante. O RH decide; aprovado, a correção vai para o PontoFácil (com o seu motivo) e o saldo se atualiza. Os seus pedidos e a situação de cada um ficam em Solicitações › Ajustes de ponto.',
    'Férias, folgas, atestados e dias de prova são pedidos em Minhas › Solicitações › Férias e folgas.',
    'Horas nos projetos: lance aqui as horas trabalhadas nas tarefas dos projetos.',
  ]],
  ['central-rh', 'RH', 'Central de RH', 'rh', 'Grupo RH', [
    'Só o grupo Grupo_RH vê e altera esta tela. Funcionários: todo login do sistema já aparece como funcionário (quem ainda não entrou, o ADM pré-cadastra em ADM › Acessos). O RH completa a ficha: dados pessoais (CPF, RG, CNH, CTPS, nascimento, tipo sanguíneo), contato e endereço, formação, cargo, setor, departamento, vínculo, remuneração, PIX, observações e a foto.',
    'Desligamento: na ficha, informe a data e escolha o motivo (demitido pela empresa, pediu demissão, fim de contrato ou outro); a pessoa fica Inativa e o cadastro continua. Se ela voltar, use Readmitir no cartão dela: informe a nova data de admissão (e, se já tiver, a de efetivação). O período anterior e o seu comentário vão para as Observações do funcionário, e o banco de horas e os pontos de férias recomeçam. Se o login estiver desativado, o ADM é avisado para reativar.',
    'Ver ficha mostra tudo em seções; Editar ficha altera. Cargo e setor vêm da Estrutura organizacional (o ADM cadastra novos). Departamento é um dos centros de custo que o ADM marcou como departamento: o Gerente e o Diretor desse centro aprovam as folgas e as férias da pessoa.',
    'Remuneração: uma linha por fonte (nome e valor mensal), com Adicionar fonte; a soma é o salário bruto. A mudança vale a partir da data informada e as anteriores ficam no Histórico.',
    'Crachá: imprima o de uma pessoa ou os de todos (10 por folha A4, 85 × 54 mm, com foto, nome, cargo, matrícula e QR com o CPF). Exportar resumo (CSV) e Fichas completas (CSV) abrem no Excel (sem as fotos).',
    'Crédito inicial (na ficha): o saldo de abertura do banco de horas da pessoa, no primeiro dia da apuração. Ninguém do RH muda o próprio.',
    'Ponto pelo PontoFácil: na ficha, escolha a "Pessoa no PontoFácil" (o sistema já liga sozinho quem tem o mesmo e-mail). Em Ponto e banco de horas, a linha do alto mostra quando o ponto foi lido pela última vez; Atualizar agora lê na hora.',
    'Relatório mensal: todos os funcionários do mês, com o dia a dia, o total, o saldo e as linhas de assinatura (Elaboração / RH, Conferência / Gestor, Aprovação / Direção). Abre a impressão; dá para salvar em PDF.',
    'Ajustes de ponto: o próprio ponto sempre exige aprovação do gerente ou diretor do RH, inclusive para RH e Admin. O gerente pode aprovar o diretor e vice-versa; ninguém aprova a si mesmo. Em ADM › Centros de custo, defina o departamento responsável pelo ponto e seus responsáveis. RH/Admin registram diretamente para outras pessoas.',
    'Entrada e saída complementares entram no mesmo pedido, com uma prévia antes e depois. Dias passados precisam de pares completos. Na tabela do banco, a coluna Observação de cada dia mostra os problemas do ponto, como batida incompleta ou duplicada. Trabalhar fora do horário previsto não gera aviso. Se o PontoFácil não confirmar todo o conjunto, o sistema informa a falha e pede a conferência da restauração.',
    'Versões da Planilha de horários: RH/Admin podem editar a versão selecionada ou excluí-la, informando o motivo. O banco é recalculado pelas versões restantes e o registro fica na auditoria.',
    'Folha do mês: gere a folha com o salário de cada pessoa (quem não tem salário fica fora). Ela vai para o Gerente e depois para o Diretor do centro de custo que o ADM marcou como "Aprova a folha do mês" (ADM › Centros de custo); aprovada, vira uma conta por fonte de remuneração em Contas a pagar do Financeiro, com vencimento no 5º dia útil.',
  ]],
  ['emprestimos', 'Empréstimos LAVA', 'Empréstimos de equipamentos LAVA', 'emprestimos-lava', 'Todos', [
    'Em Minhas › Empréstimos LAVA, abra Equipamentos, marque os itens (ou escolha um kit pronto) e use Solicitar empréstimo. Escolha o prazo: 2 ou 6 horas, 1 ou 3 dias, ou 1 semana. A confirmação já registra a retirada.',
    'Equipamento em manutenção, inoperante ou com um componente parado aparece como Indisponível, com o motivo, e não pode ser retirado.',
    'Meus empréstimos mostra prazos e pendências. O sino avisa quando o prazo está perto e quando atrasou; atraso bloqueia novas retiradas (o ADM pode liberar em Configurações).',
    'Para devolver, abra o empréstimo e informe a condição de cada item. Um equipamento devolvido com problema abre uma ordem de manutenção automaticamente; os demais ficam separados até o Estoque liberar.',
    'Cada equipamento mostra o armário onde fica. Na retirada, a tela diz de qual armário tirar; na devolução, em qual armário guardar. Dá para filtrar o catálogo por armário.',
    'O catálogo é automático: ativo ou equipamento técnico guardado no local LAVA (ou num armário dentro dele) está disponível para empréstimo. Para incluir um equipamento, use Guardar equipamento no LAVA (ou transfira o item para um armário do LAVA no Inventário); para tirar, transfira para fora do LAVA.',
    'Estoque e Suprimentos montam kits, veem todos os empréstimos, as devoluções com problema e a aba Armários: armário por armário, o que está lá e com quem está o que saiu.',
  ]],

  // ---------------- Suprimentos ----------------
  ['cotacoes', 'Suprimentos', 'Cotações', 'cotacoes', 'Suprimentos', [
    'Em Cotações aparecem os itens liberados para cotar. Inclua as propostas: fornecedor, canal, valor unitário, frete, desconto, prazo, condições e anexos. A referência de quem pediu já entra como proposta inicial.',
    'Escolha a proposta (com mais de uma, a escolha pede justificativa) e envie para a aprovação comercial: Gerente e, acima da alçada, Diretor.',
    'Em aprovação mostra quem precisa decidir agora e há quanto tempo; Reenviar pedido de aprovação avisa essa pessoa (uma vez por dia).',
    'A aba Listas mostra as cotações de listas de materiais pedidas pelos projetos: cote cada material e conclua.',
    'No ⋯ de cada item, em Para cotar: Pedir alteração ou detalhes (Suprimentos) manda a sua pergunta para quem pediu. O item sai da cotação até a pessoa responder (ou corrigir) e volta direto para Para cotar, sem nova aprovação da necessidade. As propostas já incluídas continuam guardadas.',
    'Só o ADM: Cancelar item (em todas as abas de Cotações, com motivo; quem pediu é avisado) e Trocar centro de custo (em Para cotar, antes da aprovação comercial).',
  ]],
  ['comprar', 'Suprimentos', 'Comprar', 'comprar', 'Suprimentos', [
    'Em Comprar ficam os itens aprovados. Registre fornecedor, data, valor, forma de pagamento, quem paga (empresa ou funcionário) e os documentos.',
    'Trocar o fornecedor ou o valor antes de comprar: se o novo total for igual ou menor que o aprovado, a compra segue aprovada, direto para Comprar, e o Gerente só recebe um aviso. Se ficar mais caro, volta para a aprovação comercial como reajuste.',
    'Compra paga por funcionário gera um reembolso para ele. Frete ou outras despesas pagas à parte entram como despesas da compra, cada uma com quem pagou e o comprovante.',
    'Escolheu a pessoa errada? Em Acompanhamento › Corrigir quem pagou, troque a pessoa (do valor da compra ou de uma despesa à parte) com o motivo, enquanto o Financeiro não registrou o pagamento do reembolso. As duas pessoas são avisadas.',
    'Cancelar uma compra cancela junto o reembolso dela; se já foi pago, vira um estorno a receber. A tela mostra tudo o que muda antes de confirmar.',
  ]],
  ['acompanhamento', 'Suprimentos', 'Acompanhamento e recebimento', 'acompanhamento', 'Suprimentos', [
    'Acompanhamento lista as compras feitas: previsão, transporte, rastreio, pagamento e documentos. Atrasadas aparecem em destaque.',
    'Só a categoria Serviço (Serviços no cadastro existente) define um serviço; a unidade comercial não define. O Admin corrige em ⋯ › Corrigir categoria (ADM), ou no detalhe do item, com motivo registrado no histórico. Trocar entre material e serviço exige regularizar os recebimentos que já existirem.',
    'Anexada a nota fiscal, a ação principal muda para Registrar chegada nos materiais ou Ver confirmação do serviço nos serviços. Boleto pendente continua em ⋯ › Anexar boleto e não bloqueia a chegada. Se o recebimento já aguarda inspeção, use Ver inspeção.',
    'Quando chegar, registre o recebimento (pode ser parcial) e escolha o inspetor. A inspeção libera a entrada no estoque.',
    'Chegou mais do que foi comprado (bonificação, envio a mais do fornecedor)? Registre a quantidade que chegou e explique nas observações: o sistema aceita, guarda quanto veio a mais e avisa quem pediu e Suprimentos. O que veio a mais entra no estoque pelo mesmo valor unitário da compra.',
    'Chegou a mais porque a quantidade da compra estava errada? Quem é de Suprimentos escolhe esse motivo na própria chegada e diz se o valor mudou: a quantidade da compra é corrigida junto. Até o valor aprovado, vale na hora; acima, a mudança espera o Gerente e o Diretor, e o pagamento e a entrada no estoque esperam a decisão. Compra já paga: corrige a quantidade só se o valor não mudar.',
    'Quando o Financeiro pede a nota fiscal ou o boleto de uma compra, o pedido aparece aqui para Suprimentos anexar.',
    'Comprou outra quantidade? Em ⋯ › Mudar quantidade comprada, informe a nova quantidade e confira o novo valor (já vem calculado pelo preço unitário). Vale enquanto o Financeiro não registrou o pagamento. Até o valor aprovado, muda na hora; acima, espera o Gerente e o Diretor, e o Financeiro só paga depois da decisão. Se foi paga por funcionário, o reembolso dele muda junto (enquanto não foi pago); se o valor sobe, o reembolso volta para aprovação.',
    'As previsões de entrega e as datas desejadas ficam no Calendário (camada Compras).',
  ]],
  ['etiquetas', 'Suprimentos', 'Etiquetas de projeto', 'etiquetas', 'Estoque e Suprimentos', [
    'Escolha o projeto (ou digite o nome) e a quantidade, de 1 a 100. A prévia ajusta a grade e a letra.',
    'Imprima em A4, escala 100%, sem cabeçalhos e rodapés do navegador.',
  ]],
  ['fornecedores', 'Suprimentos', 'Fornecedores', 'fornecedores', 'Suprimentos', [
    'Cadastre o fornecedor com os canais de compra (site, WhatsApp, marketplace) e o vendedor de cada canal.',
    'Fornecedor com histórico não é apagado: é desativado com motivo e pode ser reativado.',
  ]],

  // ---------------- Financeiro ----------------
  ['pagamentos', 'Financeiro', 'Contas a pagar', 'pagamentos', 'Financeiro', [
    'Compras pagas pela empresa aparecem em Contas a pagar, com o vencimento. Registre o pagamento (total ou parcial) com o comprovante.',
    'A nota fiscal e o boleto ficam ligados à compra. Faltou um documento? Peça a Suprimentos pela própria tela.',
  ]],
  ['reembolsos', 'Financeiro', 'Reembolsos e estornos', 'reembolsos', 'Financeiro', [
    'Reembolsos aprovados aparecem para pagar. Registre o pagamento com o comprovante.',
    'Estornos a receber: reembolsos já pagos de compras que foram canceladas. Registre quando o valor voltar.',
    'Reembolso de compra pago para a pessoa errada: anule o pagamento; depois Suprimentos corrige quem pagou na compra.',
  ]],
  ['centros-gastos', 'Financeiro', 'Centros de custo: gasto, voucher e teto', 'centros-gastos', 'Financeiro e ADM', [
    'Uma tela com duas abas: Gastos, vouchers e tetos, e Cadastro. Veja o gasto de cada centro ativo comparado com o voucher e o teto. Clique no centro para abrir o dashboard.',
    'Os vouchers ficam aqui: configurar, novo crédito mensal e Ver vigências do voucher.',
    'Mudanças no cadastro do centro e no voucher vão como pedido para o ADM aprovar. Pagar, anular e mexer em voucher pede o perfil Administrador ou Financeiro (o perfil Só leitura e o Aprovador só olham).',
  ]],

  // ---------------- Manutenção (do manual do módulo) ----------------
  ...GUIAS_MANUTENCAO.map(([id, titulo, passos]) => [`manutencao-${id}`, 'Manutenção', titulo, { solicitar: 'minhas-manutencoes', triagem: 'manutencao', preventivas: 'manutencao-planos', indicadores: 'manutencao-indicadores', equipamentos: 'manutencao-ativos' }[id] || 'minhas-manutencoes', id === 'triagem' ? 'Gestor de manutenção' : id === 'execucao' ? 'Técnicos' : 'Todos', passos]),
  ['manutencao-faq', 'Manutenção', 'FAQ de manutenção', 'faq', 'Todos', [
    'Antes de pedir manutenção, procure o problema no FAQ (assunto Manutenção): ele mostra a causa provável e o que fazer.',
    'O gestor e os técnicos incluem perguntas, com fotos. Ao finalizar uma OM, "Transformar em FAQ" já traz a causa e a solução.',
    'A pergunta pode valer para um equipamento (e os componentes dele) ou para todos de uma categoria: aparece também na OM e na ficha do equipamento (QR).',
  ]],

  // ---------------- ADM ----------------
  ['centros', 'ADM', 'Centros de custo', 'centros', 'ADM', [
    'Projetos e áreas com Gerente (Gestor), Diretor, grupo de acesso e etiqueta obrigatória. Quem define os aprovadores é o ADM; o Financeiro pode propor a mudança.',
    'Recebe compras: desmarcado, o centro some da escolha em Pedir uma compra (e nos itens). Aprova a folha do mês: um centro só; o Gerente dele aprova a folha primeiro e o Diretor depois. Também é departamento: o centro aparece no Departamento da ficha do funcionário, e o Gerente e o Diretor dele aprovam folgas e férias de quem está nele.',
    'O centro de custo Manutenção (área) precisa existir e ter Gerente e Diretor: o Gerente é o gestor de manutenção.',
    'Centros com histórico são desativados com motivo, nunca apagados.',
  ]],
  ['acessos', 'ADM', 'Acessos', 'acessos', 'ADM', [
    'As áreas vêm dos grupos do login (Authelia). Todo mundo precisa do grupo Grupo_Funcionarios para entrar.',
    'As áreas são concedidas exclusivamente pelos grupos recebidos no login. O ADM consulta os grupos e as permissões; os vínculos de Gerente, Diretor e substituto continuam nos centros de custo.',
    'Ser Gerente, Diretor ou substituto não dá área nova: a pessoa vê os pedidos, as compras e os números dos centros de que cuida.',
    'Perfil no Financeiro: Administrador, Financeiro (operador), Aprovador ou Só leitura. Só Administrador e Financeiro pagam, anulam e estornam.',
  ]],
  ['configuracoes', 'ADM', 'Configurações e estrutura', 'configuracoes', 'ADM', [
    'Regras gerais: lembretes de aprovação, alçadas, documentos obrigatórios, exceção de atraso no LAVA, e-mail da conta geral do RH (organiza os convites de férias)… Toda mudança pede motivo.',
    'Estrutura organizacional: Cargos e Setores (os menus da ficha do funcionário; renomear atualiza os funcionários; só exclui o que ninguém usa; os departamentos são os centros de custo marcados como departamento) e Tipos de eventos (quem organiza, como as datas são preenchidas, abono, horas em dobro, cor e ícone; tipo com eventos não se exclui, desativa).',
    'Categorias e unidades, locais de estoque e a fila de e-mails (com reenvio dos que falharam). Auditoria: tudo o que foi alterado, por quem, quando e por quê.',
  ]],
  ['importacoes', 'ADM', 'Importações e indicadores', 'importacoes', 'ADM', [
    'Importações traz pedidos e inventário de arquivos, com conferência antes de gravar.',
    'Indicadores mostram custos por centro, tempos de aprovação e gargalos.',
  ]],

  // ---------------- FAQ ----------------
  ['faq', 'FAQ', 'FAQ: perguntas frequentes', 'faq', 'Todos', [
    'O FAQ fica no pé do menu lateral, logo abaixo do Manual. Vale para o sistema inteiro, separado por assunto: Compras, Estoque, Empréstimos LAVA, Reembolso, Financeiro, Manutenção e Geral.',
    'Procure pela busca ou escolha o assunto. Clique na pergunta para ver a resposta.',
    'Não achou? Use "Não achei: enviar pergunta": escolha o assunto e escreva a dúvida. Ela vai para quem cuida do assunto, e a resposta chega no sino e na aba "Minhas perguntas".',
    'Quem cuida de cada assunto (inclui e edita as perguntas e responde as dúvidas enviadas): Compras, Suprimentos; Estoque e Empréstimos LAVA, Estoque e Suprimentos; Reembolso e Financeiro, o Financeiro; Manutenção, o gestor e os técnicos; Geral, o ADM. O ADM pode tudo.',
    'Quem cuida vê a aba "Para responder" e o número ao lado de FAQ no menu (perguntas ainda sem resposta). Ao responder, pode também publicar no FAQ, para outras pessoas com a mesma dúvida. Pergunta no assunto errado: "Mudar assunto" passa para quem cuida do certo.',
  ]],

  // ---------------- Dicas ----------------
  ['dicas', 'Dicas', 'Dicas que valem para todo o sistema', '', 'Todos', [
    'Histórico: quase todo registro tem o botão Histórico, com o antes e o depois de cada mudança.',
    'Excel e PDF: as listas principais exportam para Excel; o PDF usa a impressão do navegador.',
    '"Outra pessoa alterou este registro": a tela foi atualizada com a versão nova. Confira e repita.',
    'Clicou duas vezes ou a internet caiu no meio? O sistema não grava em dobro: reenvie com tranquilidade.',
    'Anexos aceitos: PDF, imagens (JPG, PNG, WEBP) e XML da nota fiscal, até 10 MB cada.',
    'Precisa de uma tela que não aparece no seu menu? Fale com o ADM.',
  ]],
];

const AREAS = [...new Set(SECOES.map((s) => s[1]))];

export const manual = {
  titulo: 'Manual do sistema', entidades: [],
  async montar(el, params) {
    el.innerHTML = h`${cabecalho('Manual do sistema', 'Tudo o que dá para fazer no Sistema Innomaker, passo a passo. Use a busca ou o índice.',
      h`<button class="btn" data-imprimir>Imprimir manual</button>`)}
      <div class="filtros"><label class="busca-grande">Buscar no manual<input type="search" data-busca placeholder="Ex.: reembolso, baixa, empréstimo, preventiva, cotação"></label></div>
      <div class="manual-layout">
        <nav class="manual-nav" aria-label="Índice do manual">${AREAS.map((a) => h`<div class="manual-nav-grupo"><strong>${a}</strong>
          ${SECOES.filter((s) => s[1] === a).map(([id, , titulo]) => h`<a href="#manual-${id}" data-secao="${id}">${titulo}</a>`)}</div>`)}</nav>
        <div class="manual manual-completo">${AREAS.map((a) => h`<h2 class="manual-area" data-area="${a}">${a}</h2>
          ${SECOES.filter((s) => s[1] === a).map(([id, , titulo, rota, quem, passos]) => h`<section class="bloco" id="manual-${id}" data-area="${a}">
            <div class="manual-topo"><h3>${titulo}</h3>${rota && abre(rota) ? h`<a class="btn btn-pequeno" href="#/${rota}">Abrir a tela</a>` : ''}</div>
            <p class="manual-quem">Quem usa: <span class="selo">${quem}</span></p>
            <ol>${passos.map((t) => h`<li>${t}</li>`)}</ol></section>`)}`)}
          <p class="vazio" data-vazio hidden>Nenhum tópico encontrado. Tente outra palavra.</p>
        </div>
      </div>`.toString();
    const filtrar = (termo) => {
      const t = normal(termo);
      let n = 0;
      el.querySelectorAll('.manual-completo section').forEach((s) => { s.hidden = Boolean(t) && !normal(s.textContent).includes(t); if (!s.hidden) n++; });
      el.querySelectorAll('.manual-area').forEach((a) => { a.hidden = ![...el.querySelectorAll(`.manual-completo section[data-area="${a.dataset.area}"]`)].some((s) => !s.hidden); });
      el.querySelector('[data-vazio]').hidden = n > 0;
    };
    el.querySelector('[data-busca]').addEventListener('input', (ev) => filtrar(ev.target.value));
    el.querySelector('[data-imprimir]').addEventListener('click', () => window.print());
    const irPara = (id) => {
      const s = el.querySelector(`#manual-${id}`);
      if (!s) return;
      s.hidden = false;
      s.scrollIntoView({ block: 'start', behavior: 'smooth' });
      s.classList.remove('realce'); void s.offsetWidth; s.classList.add('realce');
    };
    el.querySelector('.manual-nav').addEventListener('click', (ev) => { const a = ev.target.closest('[data-secao]'); if (a) { ev.preventDefault(); irPara(a.dataset.secao); } });
    // #/manual?secao=emprestimos abre direto na seção.
    if (params?.get('secao')) setTimeout(() => irPara(params.get('secao')), 50);
  },
};
