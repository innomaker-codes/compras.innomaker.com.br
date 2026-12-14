# Módulo Manutenção — especificação

Substitui o sistema de manutenção em Google Apps Script (Portal do Gestor, Portal do Técnico e App
QR). Começa do zero, sem importar a planilha antiga.

## Papéis
- **Qualquer funcionário:** solicita manutenção e acompanha as que abriu (Minhas › Manutenção).
- **Técnico da OM:** qualquer funcionário pode ser escolhido na triagem. Atende por Minhas ›
  Manutenção › Que atendo: registra o serviço, dá baixa de peças do estoque, pede peças, finaliza
  e pode transformar a OM em FAQ.
- **Grupo de técnicos:** grupo `Compras_Manutencao` do login (área `manutencao`). Vê também o menu
  Manutenção: Painel de ativos e Ordens de manutenção. Cuida (com o gestor) do assunto Manutenção
  do FAQ do site.
- **Gestor de manutenção:** o Gerente do centro de custo "Manutenção" (e os substitutos dele).
  Faz a triagem e distribui as OMs, cria planos preventivos, cuida do assunto Manutenção do FAQ, vê o painel e os
  indicadores. Aprova as compras de peças (é o Gerente do centro).
- **Diretor do centro Manutenção:** vê tudo; faz a aprovação comercial das compras de peças.
- **ADM:** tudo.

## Equipamentos (pai e filhos)
- Equipamento = item do Inventário marcado "passível de manutenção". Todo equipamento precisa
  estar no inventário (cada unidade tem código e QR próprios).
- Campos novos no item: **equipamento principal** (pai), **impede o uso do principal?** e
  **situação** (Operacional, Operacional com restrição, Em manutenção, Inoperante, Descartado).
- Pai fica **Indisponível** quando algum filho que impede o uso está Em manutenção ou Inoperante,
  com o motivo à vista ("Bateria 2 em manutenção"). Volta sozinho quando o filho volta a operar.
- **Empréstimos LAVA:** equipamento em manutenção, inoperante ou indisponível fica bloqueado para
  retirada. Devolução com problema abre uma OM automaticamente (no lugar da manutenção simples).

## Solicitação de manutenção
- Por Minhas › Solicitações › "Solicitar manutenção", por Minhas › Manutenção ou pelo QR Code do
  equipamento (já preenchido).
- Campos: equipamento (busca no inventário; pai → componente), tipo (Preventiva, Corretiva
  emergencial, Corretiva programada, Preditiva, Pró-ativa), prioridade (Baixa, Média, Alta,
  Crítica), como foi identificado (Inspeção, Solicitação, Falha, Preventiva programada, Outro),
  situação do equipamento agora, descrição, fotos, observações e, se souber, peças necessárias.
- Ao enviar: o gestor é avisado (emergencial com destaque e som próprio); a situação do
  equipamento muda na hora.

## Ordem de manutenção (OM)
- Triagem pelo gestor: a OM nasce **Em análise**; o gestor confirma tipo e prioridade e escolhe
  o técnico (pode trocar depois). Depois: Em andamento → (Aguardando peça / Aguardando terceiro) →
  Finalizada (ou Cancelada).
- **Diagnóstico e caminho:** depois da triagem, o primeiro passo do técnico é dizer o que encontrou e
  escolher um de três caminhos:
  1. **Resolve sem comprar:** registra o serviço (pode usar peça do estoque) e finaliza.
  2. **Resolve, mas precisa comprar:** "Comprar peça" abre um pedido de material no centro
     Manutenção, ligado à OM. A OM fica **Aguardando peça** até a compra ser entregue.
  3. **Precisa contratar um terceiro:** "Contratar serviço" abre um pedido de **serviço**
     (categoria Serviços, unidade Serviço) no centro Manutenção, ligado à OM. É uma compra como
     outra qualquer: a aprovação do gestor é a concordância com o caminho; Suprimentos cota e
     contrata. A OM fica **Aguardando terceiro**. Quando o terceiro termina, o técnico usa
     "Confirmar serviço prestado" (data, o que foi feito, garantia): o serviço vira um registro da
     OM, a compra fica Entregue e a OM volta para Em andamento para finalizar.
- O caminho pode ser trocado ("Trocar caminho"), com motivo; cada troca fica na linha do tempo.
  Pedir peça ou serviço pela OM também ajusta o caminho sozinho. Sem caminho escolhido, não dá para
  registrar serviço nem finalizar.
- Compra da OM **recusada ou cancelada**: o técnico e o gestor são avisados; se nada mais estiver a
  caminho, a OM sai da espera e volta para Em andamento, para o técnico escolher outro caminho.
- Registros de serviço (um ou mais por OM): data, início, fim, técnico, auxiliares, causa,
  serviço feito, referência técnica, componentes trocados.
- Peças: do estoque (baixa no inventário, centro Manutenção) ou compra — vira solicitação de
  compra no centro Manutenção, no fluxo normal (gestor aprova a necessidade → cotação → gestor →
  diretor, com a alçada de sempre). A OM fica "Aguardando peça" até a compra ser recebida.
- Custo da OM = compras ligadas (peças e serviços de terceiros) + peças tiradas do estoque.
- Finalizar: situação final do equipamento; preventiva recalcula a próxima data; "Transformar em
  FAQ" com um clique.
- O solicitante é avisado a cada mudança.

## Preventivas
- Planos por equipamento: atividade, periodicidade só por tempo (dias, semanas, meses),
  checklist, tempo estimado, responsável.
- Status: Em dia, Vence em breve (7 dias), Atrasada.
- 7 dias antes do vencimento o sistema abre a OM preventiva sozinho e avisa o gestor.

## Telas
- **Minhas › Manutenção:** minhas solicitações, OMs que atendo, "Solicitar manutenção", atalhos
  para o FAQ (assunto Manutenção) e para o Manual.
- **Menu Manutenção (grupo de técnicos, gestor, diretor, ADM):** Painel de ativos (pais com
  filhos e situação), OMs.
- **Só gestor, diretor e ADM:** Calendário das manutenções (preventivas e OMs por dia/semana/mês),
  Planos preventivos, Indicadores (disponibilidade, MTTR, MTBF, lead time, preventiva × corretiva,
  custo por equipamento, itens que mais falham, divisão pelos três caminhos com tempo e custo de
  cada um, gasto com terceiros; Excel e PDF).
- **Ficha do item (QR):** situação, componentes, última e próxima manutenção, manual do
  fabricante, histórico, FAQ do equipamento, "Solicitar manutenção" (todos) e "Registrar serviço"
  (técnico da OM).
- **Manual:** as seções de Manutenção do Manual do sistema (pé do menu lateral, para todos).

## Serviço comprado (qualquer área)
- Item da categoria **Serviços** (ou **Serviço**, no singular) é comprado no fluxo normal, mas **não tem
  chegada nem inspeção e não entra no estoque**. Em Acompanhamento, Suprimentos não registra
  chegada de serviço.
- Quem confirma que o serviço foi prestado: o técnico da OM (ou o gestor de manutenção), quando o
  pedido é de uma OM; nos outros pedidos, quem fez o pedido (Minhas solicitações › pedido ›
  "Confirmar serviço prestado"). O ADM sempre pode. Suprimentos é avisado.

## FAQ (base de conhecimento)
- O FAQ agora é do site inteiro (docs/faq.md). As perguntas de manutenção são o assunto Manutenção.
- Entradas por equipamento ou categoria (ou gerais do assunto): problema, causa, solução, anexos e fotos.
- Gestor e técnicos alimentam; todos consultam (no FAQ, pelo QR e pela OM).

## Visual do site inteiro
- Mesmo estilo (verde Innomaker, mesmas fontes), com mais vida: entrada suave das telas, cartões
  que sobem no hover, sublinhado deslizante nas abas, janelas com zoom leve, números que contam,
  carregamento em esqueleto, check animado ao salvar, sino que balança, selo pulsando na
  emergencial, ícones no menu.
- Sons curtos gerados pelo navegador (sem arquivos): salvar, erro, aviso novo, OM emergencial.
  Ligados por padrão, com botão 🔊/🔇 no menu do usuário (guardado no navegador).
- "Reduzir movimento" do sistema desliga as animações.

## Implantação
1. Deploy normal: as migrações `032`, `033`, `035` (caminhos da OM e serviço prestado) e `036` (FAQ do site) rodam
   sozinhas ao subir o servidor. OMs que já estavam em andamento precisam do diagnóstico antes de
   registrar serviço ou finalizar.
2. No login (lldap/Authelia), criar o grupo `Compras_Manutencao` e colocar nele quem deve ver o
   menu Manutenção (padrão; outro nome com `GRUPO_MANUTENCAO` no `.env`). Não precisa estar no
   grupo para ser escolhido como técnico de uma OM.
3. Em Centros de custo, conferir que a área **Manutenção** existe e está ativa, com o Gerente
   (gestor de manutenção) e o Diretor cadastrados.
4. No Inventário, marcar os equipamentos como "passível de manutenção" (TEC já é) e, na ficha de
   manutenção de cada componente, ligar ao equipamento principal ("Equipamento principal").
5. As preventivas são abertas pela rotina diária (a partir das 6h), 7 dias antes do vencimento.
