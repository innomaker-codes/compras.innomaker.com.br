# Levantamento de melhorias do sistema de gestão (17/12/2026)

Código conferido: commit `afa3d7a` ("att banco").

**Como foi feito.** O sistema foi rodado num computador à parte, com dados de teste. As 44 telas foram percorridas com 8 perfis: ADM, Gerente, Diretora, Suprimentos, Financeiro, Estoque, Solicitante e Técnico. O percurso foi feito no computador e no celular, num total de 273 visitas, todas com foto. Em paralelo, cinco revisões leram o código de cada área. O site real (gestao.innomaker.com.br) não foi acessado e nenhum arquivo do sistema foi alterado.

**Como ler.** Cada item tem um código (U1, F3, R2…). Para pedir uma correção, basta citar o código. As áreas são:
- **U**: urgente.
- **T**: todas as telas.
- **S**: Suprimentos.
- **F**: Financeiro.
- **R**: RH.
- **E**: Engenharia, Tarefas e Manutenção.
- **C**: celular.
- **P**: desempenho.
- **O**: operação do servidor.
- **X**: textos.
- **D**: decisões que dependem de você.

Os graus de gravidade são:
- **Urgente**: pode dar prejuízo, perder dados ou deixar alguém aprovar o próprio pedido.
- **Importante**: erro que o usuário vê ou número errado.
- **Melhoria**: deixa o uso mais fácil, mais rápido ou mais claro.

O "Onde" indica o arquivo para quem for corrigir.

---

## Resumo

O sistema está estável e o controle de acesso funciona:
- Nenhuma tela deu erro de programa.
- Em todos os perfis, quem abre uma tela fora do próprio menu vê "Sem acesso", e nenhum dado é buscado no servidor.
- Não há acento quebrado.
- As proteções principais estão no lugar: um pedido repetido não grava duas vezes, há travas na baixa, no LAVA e no recebimento, e os lançamentos do Financeiro não podem ser apagados.

Os problemas se concentram em cinco pontos:

1. **Cópia de segurança.** Não há garantia de que o backup roda. A cópia fica no mesmo disco do servidor. A restauração descrita no manual não funcionaria numa máquina nova.
2. **"Quem pediu não aprova".** A regra falha em vários lugares:
   - folga e férias pulam a etapa da própria pessoa em vez de subir um nível;
   - o Administrador do Financeiro aprova a própria conta;
   - o Gerente aprova a própria lista prevista e o aumento de quantidade do próprio pedido;
   - a compra registrada acima do valor aprovado passa sem aprovação.
3. **Números errados em casos comuns.**
   - O banco de horas erra no horário de almoço, no sábado previsto na grade e quando a planilha vence.
   - O custo do estoque é recalculado com o preço de hoje e muda meses já fechados.
   - No Financeiro, o razão vem cortado, o balancete mostra o movimento do mês no lugar do saldo e "Comprometido" fica sempre em R$ 0.
4. **Telas quebradas por uma regra de segurança.** O site bloqueia estilos escritos dentro das telas. Por isso:
   - o cronograma aparece sem barras;
   - as barras de andamento dos projetos aparecem sempre cheias;
   - a árvore de Locais perde os níveis.

   A correção é de uma linha.
5. **Celular e uso fora do escritório.**
   - Em Aprovações, os filtros ficam sempre abertos e o primeiro item só aparece depois de rolar cerca de 1.250 px.
   - Quando a sessão vence, a tela vai para o login e perde o que estava sendo digitado.
   - A tela não se atualiza quando a pessoa volta do bloqueio do celular.
   - A primeira abertura é pesada: 1,6 MB sem compressão.

---

## 1. Decisões que precisam de você

Nestes pontos, o código, os documentos e as decisões anteriores não batem, ou há mais de um jeito certo. É preciso uma resposta antes de corrigir.

- **D1. Gerente e Diretor veem tudo de todos os centros?**
  - Hoje: quem cuida de qualquer centro ativo ganha a área "Consulta" automaticamente. Com ela, vê compras com valores, cotações com preços, notas, boletos e históricos de todos os centros.
  - O conflito: a regra de 08/12 diz que cada um vê só os próprios centros. Já `docs/grupos-permissoes.md` e o teste `test/acessos.test.js:157`, alterados em 17/12, dizem que o Gerente recebe "Consulta geral".
  - Onde: `src/lib/auth.js:68, 245-260`; `src/lib/regras.js:109`.
- **D2. O ADM pode alterar o RH?**
  - Hoje o ADM altera salários, folha, créditos, planilha e fichas, e é a única pessoa que pode mudar o próprio salário.
  - A regra de 09/12 diz que só o RH altera, mas `docs/rh.md` diz "RH e ADM".
  - Onde: `src/lib/auth.js:305-307`; `src/routes/rh.js:72, 272, 472`.
- **D3. A pessoa do RH pode mexer nos próprios dados de horas?**
  - Hoje ela pode, sem passar por outra pessoa:
    - lançar crédito no próprio banco;
    - editar a própria planilha, inclusive com data passada;
    - mudar a própria data de efetivação, que define os pontos de férias.
  - Só o próprio salário tem trava.
  - Onde: `src/routes/rh.js:689-706, 396-424`; `src/routes/rh-gestao.js:41-70`; `src/routes/rh-central.js:218-228`.
- **D4. No Financeiro, o que Aprovador e Só leitura veem?**
  - A regra diz que eles só leem Contas a pagar e Reembolsos.
  - Hoje eles abrem tudo: Caixa e bancos, saldos, DRE, balancete, razão, conciliação e Ajustes.
  - Onde: `src/lib/fin-base.js:43-52`; `public/js/app.js:44, 88-101`.
- **D5. A necessidade do pedido do próprio Gerente vai ao Diretor?**
  - Hoje ela é dispensada e só a cotação sobe para o Diretor. O Gerente decide sozinho o que é necessário no próprio projeto.
  - Onde: `src/routes/pedidos.js:189-202`.
- **D6. Suprimentos pode cancelar item pela tela Comprar?**
  - Em Cotações só o ADM cancela (decisão de 09/12). Mas Suprimentos cancela o mesmo item, já aprovado, pela tela Comprar.
  - Onde: `src/routes/pedidos.js:773-802`; `public/js/telas/compras.js:1676`.
- **D7. Material comprado para o estoque e depois baixado num projeto conta duas vezes?**
  - Hoje o custo fica no centro do estoque e também no projeto, e o total geral do painel dobra.
  - Opções:
    - tirar o valor do centro do estoque quando houver a baixa;
    - ou não somar o centro do estoque no total geral.
  - Vale confirmar com o Financeiro.
  - Onde: `src/lib/regras.js:194-207`; `src/routes/painel.js:286-289`.
- **D8. O que fazer com folgas e atestados com data até 15/12?** Esse período já está fechado.
  - Hoje eles ainda são aceitos e reservam saldo. Quando aprovados, o desconto cai antes da virada e é ignorado.
  - É preciso decidir: bloquear pedidos novos nessas datas e definir o que acontece com os pendentes.
  - Onde: `src/routes/rh.js:538-546, 750-757`.
- **D9. Como calcular a folha de quem entrou ou saiu no meio do mês?**
  - Hoje vai o salário cheio. Quem foi desligado em 03/12 gera a conta de dezembro inteira.
  - Opções: o sistema calcula o proporcional, ou o RH ajusta à mão antes de enviar.
  - Onde: `src/routes/rh.js:1088-1100`; `src/lib/fin-real.js:608-620`.
- **D10. Gerentes devem ver "Atestado" no banco de horas da equipe?**
  - Hoje veem, e isso vale para qualquer gerente de qualquer centro.
  - No Calendário, o atestado já é visto só pelo RH. A opção seria mostrar "Ausência abonada".
  - Onde: `public/js/telas/rh-banco-tabela.js:10-14`.
- **D11. O que acontece ao cancelar uma OM preventiva?**
  - Hoje ela é aberta de novo no dia seguinte (ver E1).
  - Opções: passar para o próximo ciclo, ou perguntar a nova data.
- **D12. Onde aparece o aniversário de 29/02 em ano não bissexto?**
  - A Agenda mostra em 28/02. O Calendário não mostra.
  - É preciso escolher uma regra.

---

## 2. Urgente

**U1. Cópia de segurança (backup) não protege de fato.**
- O script existe, mas na conferência do servidor em 17/12 o agendamento (crontab) do usuário nabo não tinha a linha do backup. Pode estar no agendamento do root; é preciso conferir.
- A atualização (`git pull` e `docker compose up -d --build`) muda o banco sem fazer cópia antes.
- A cópia fica no mesmo disco do servidor: se o disco falhar, perde-se tudo.
- A restauração descrita no manual tem três falhas:
  - roda com o sistema ligado;
  - não devolve os anexos;
  - num banco novo, falha porque o usuário interno `compras_app` não vai na cópia (a confirmar num teste).
- Fazer:
  - agendar a cópia;
  - fazer uma cópia antes de cada atualização;
  - mandar a cópia para fora do servidor;
  - testar a restauração uma vez por mês, numa máquina à parte.
- Para conferir, você roda no servidor: `crontab -l | grep backup`, `sudo crontab -l | grep backup` e `ls -lt ~/backups/compras | head -5`.
- Onde: `deploy/backup.sh`; `deploy/LEIA-ME.md:344, 372-399`; `src/db/migrations/007_rls.sql:18-23`.

**U2. Folga e férias pulam a etapa da própria pessoa em vez de subir um nível.** (conferido no código)
- Exemplos:
  - a folga do gerente é aprovada só pelo RH;
  - a folga de alguém do RH que também é gerente já nasce aprovada, sem ninguém aprovar, e desconta do banco;
  - as férias do diretor são aprovadas pelo gerente, que é subordinado dele.
- O dia de prova do gerente fica parado sem ninguém que possa decidir. O botão "Atualizar responsáveis" aprova pedidos sem decisão de ninguém.
- Fazer:
  - gerente sobe para o diretor;
  - diretor sobe para a Diretoria ou o ADM;
  - a etapa do RH vai para outra pessoa do RH;
  - "Atualizar responsáveis" nunca aprova.
- `docs/rh-pedidos.md` descreve essa dispensa como regra e precisa ser corrigido junto.
- Onde: `src/lib/rh-pedidos-fluxo.js:5-13`; `src/routes/rh.js:922, 976`.

**U3. O banco de horas usa uma jornada de 08:00 às 18:00 quando a planilha vence.**
- Todo login tem uma jornada padrão (9 h por dia, válida desde 2000). Ela passa a valer quando a planilha tem "Válido até" vencido ou quando a pessoa não tem planilha.
- Exemplo: um estagiário com 4 h previstas passa a dever cerca de 5 h por dia, sem aviso, a partir do dia seguinte ao fim da versão.
- Fazer:
  - não usar a jornada padrão no banco;
  - avisar o RH quando uma versão estiver perto de vencer.
- Onde: `src/lib/rh-funcionarios.js:14-20`; `src/lib/rh-banco.js:69-72, 100-103`.

**U4. A sincronização do ponto pode apagar batidas sem avisar.**
- Se o PontoFácil responder com uma lista vazia ou incompleta, todas as batidas que não vieram são apagadas.
- A falha aparece só no status da tela. O RH não recebe nenhum aviso.
- Fazer:
  - recusar apagar acima de um limite;
  - avisar o RH quando o ponto ficar sem atualização por horas.
- Onde: `src/lib/ponto.js:23-31, 63`.

**U5. O Administrador do Financeiro aprova a própria conta acima da alçada.** (conferido no código)
- A rota não compara quem lançou com quem aprova.
- Fazer: recusar com a mensagem "peça a outra pessoa" e esconder o botão.
- Onde: `src/routes/fin-config.js:104-120`.

**U6. Compra registrada acima do valor aprovado segue sem aprovação.**
- Exemplo: a cotação de R$ 1.000 é aprovada, a compra é registrada por R$ 3.000 e vai para pagamento só com um aviso.
- Fazer: tratar a diferença como reajuste, com aprovação do Gerente e depois do Diretor. Abaixo do aprovado continua passando direto.
- Onde: `src/routes/compras.js:136, 164-170, 738-745`.

**U7. O aumento de quantidade vai para quem fez o pedido.**
- O sistema compara com quem pediu a mudança (Suprimentos), e não com quem fez o pedido original.
- Exemplo: o Gerente pediu o material e ele mesmo aprova o aumento.
- Onde: `src/lib/compra-quantidade.js:15-29`; `src/routes/compras.js:438`.

**U8. A lista prevista do projeto é aprovada por quem a enviou.**
- O Gerente envia a lista e ele mesmo aprova.
- Os substitutos do Diretor também não são avisados.
- Onde: `src/routes/materiais.js:287-360`.

**U9. Qualquer inspetor dá baixa direta, para qualquer centro.**
- O inspetor pode ser qualquer funcionário. A regra é que só o Estoque dá baixa.
- Fazer: na inspeção, só quem tem Estoque faz baixa direta. Os demais apenas guardam o material.
- Onde: `src/routes/compras.js:1021-1150`; `public/js/telas/compras.js:1975, 2207, 2234`.

**U10. O custo das baixas de estoque é refeito com o preço de hoje.**
- Quando o Estoque corrige o preço de um item, muda para trás o realizado, o voucher e os alertas de teto de todos os projetos que usaram esse item, inclusive em meses fechados.
- O custo de peça nas OMs tem o mesmo problema.
- Fazer: gravar o preço unitário no momento da baixa.
- Onde: `src/lib/regras.js:194-207`; `src/routes/estoque.js:137-173`; `src/routes/manutencao.js:188`.

---

## 3. Importante e melhorias, por área

### Todas as telas

**T1. Importante: a regra de segurança do site bloqueia estilos e quebra telas.** (visto no percurso e conferido no código)
- O cabeçalho de segurança não permite `style="..."` dentro das telas. Isso afeta 22 lugares:
  - o cronograma fica sem barras, com os nomes dos meses amontoados à esquerda;
  - em Projetos, as barras de andamento aparecem sempre cheias;
  - em Locais de estoque, a árvore perde os níveis;
  - as tabelas do RH perdem a rolagem.
- Vale também no site real, porque a regra é a mesma.
- Fazer, de um destes dois jeitos:
  - acrescentar `style-src-attr 'unsafe-inline'`, que continua bloqueando scripts;
  - ou aplicar as posições depois de desenhar a tela, como já faz `rh-central.js:24`.
- Onde: `src/server.js:65`. Telas afetadas:
  - `engenharia.js:69, 438-504`;
  - `materiais.js:70`;
  - `cadastros.js:426`;
  - `rh-painel.js:15`, `rh-pedidos.js:15` e `rh-creditos-legados.js:4`.

**T2. Importante: o Início diz "Tudo em dia" para quem tem pendências.**
- O servidor já conta tarefas atrasadas, tarefas para conferir, tarefas devolvidas, OMs para atender e rascunhos, mas a tela não mostra esses números.
- Os cartões "Orçado aprovado" e "Realizado" mostram R$ 0,00 para quem não pode ver valores. No percurso, o Técnico viu "Realizado R$ 0,00".
- Fazer: mostrar essas linhas, cada uma com link para a tela certa, e esconder os cartões de valor como a tela de Projetos já faz.
- Onde: `public/js/telas/painel.js:10-21`.

**T3. Importante: quando a sessão vence, a tela vai para o login e perde o que foi digitado.**
- O sistema continua recebendo avisos de mudança mesmo depois que a sessão vence. O próximo aviso já leva para o login.
- Exemplo: um Gerente escreve no celular o motivo de uma recusa e perde o texto.
- Fazer:
  - mostrar uma faixa "Sua sessão expirou: entrar de novo";
  - guardar o conteúdo do formulário aberto antes de sair.
- Onde: `public/js/ui.js:54-61`; `public/js/app.js:218-239, 345-353`; `src/lib/realtime.js:36-50`.

**T4. Importante: a tela não se atualiza quando o celular volta do bloqueio ou reconecta.**
- O número de Aprovações continua o de 20 minutos atrás.
- Depois de uma atualização do sistema, quem estava com a aba aberta recebe "Rota não encontrada".
- Fazer:
  - recarregar as pendências ao reconectar;
  - avisar "Nova versão: recarregar".
- Onde: `public/js/app.js:341-354`.

**T5. Importante: fotos e anexos do FAQ e das OMs só abrem para quem enviou e para o ADM.** (conferido no código)
- O técnico abre a OM e vê as fotos do defeito quebradas.
- Fazer:
  - FAQ: liberar para qualquer pessoa logada;
  - OM: liberar para o solicitante, o técnico e a equipe de manutenção.
- Onde: `src/routes/documentos.js:76-132`, que não trata `faq` nem `manutencao`.

**T6. Importante: um duplo clique duplica mensagens, notas, itens de checklist e comentários** em Tarefas e Engenharia.
- No celular, com a rede lenta, a mensagem sai em dobro e o responsável recebe dois avisos.
- Onde: `public/js/telas/tarefas.js:292-306`; `public/js/telas/engenharia.js:323-329`.

**T7. Melhoria: algumas mensagens de erro são técnicas.**
- "Erro 502." aparece durante uma atualização.
- "Erro interno" aparece quando o registro está em uso.
- "Rota não encontrada." aparece quando a aba está desatualizada.
- Fazer: trocar por "O sistema está sendo atualizado, tente em 1 minuto", "Este registro está em uso" e "Recarregue a página".
- Onde: `public/js/ui.js:49, 66`; `src/server.js:188-201`.

**T8. Melhoria: voltar para uma lista perde os filtros e a posição.**
- Exemplo: Suprimentos filtra o Acompanhamento, abre um pedido e, ao voltar, a lista vem sem filtro e no topo.
- Onde: `public/js/app.js:287-326`; `public/js/filtros.js:39`.

**T9. Melhoria: a busca do topo deixa resultados de fora.**
- Pode responder "Nada encontrado" para um material que está no projeto da pessoa.
- Não encontra projetos pelo nome nem tarefas.
- Onde: `src/routes/painel.js:183-190`.

**T10. Melhoria: o servidor aceita arquivos de até 15 MB de quem não fez login.** Com o site aberto para a internet, qualquer pessoa pode enviar esses arquivos e gastar memória e a cota de anexos.
- Fazer: conferir o login antes de ler o arquivo.
- Onde: `src/server.js:94-101`.

**T11. A confirmar: o IP real de quem acessa de fora.**
- Isso importa se o acesso de fora passou a usar o Cloudflare Tunnel. Nesse caso, todos podem chegar com o mesmo IP interno e dividir a mesma cota: uma aba em laço bloqueia todos por 1 minuto.
- Para conferir: abrir o site pelo 4G e olhar o IP no registro do Authelia. Se aparecer 172.x ou 192.168.x, é preciso ajustar o Traefik.
- Onde: `src/server.js:58, 75-91`.

**T12. A confirmar: há arquivos de trabalho guardados no Git.**
- São eles: `Consulta.txt` (valores de compras e um e-mail), `HTML.RH`, `manutençãocodigos.txt`, `tv.dashboard.TXT`, os relatórios em `output/relatorios/` e `tmp/compras-git-*/remote.git`.
- Fazer: confirmar se o repositório no GitHub é privado e tirar esses arquivos do Git.

### Suprimentos, Compras, Estoque, LAVA e Reembolsos

**S1. Importante: o substituto do Gerente é avisado para decidir a cotação-lista, mas recebe "sem permissão".** Com o Gerente de férias, a cotação fica parada.
- Onde: `src/routes/cotacoesLista.js:110, 164, 215`.

**S2. Importante: a equipe do projeto vê quanto foi pago em cada material.** A decisão de 15/12 é "equipe sem valores".
- Onde: `src/routes/materiais.js:85-113`; `public/js/telas/materiais.js:479, 598-612, 654`.

**S3. Importante: o Inventário carrega todos os itens para todo mundo, a cada abertura.** Isso inclui o botão "Guardar no LAVA".
- Onde: `src/routes/estoque.js:21-34`; `public/js/telas/emprestimos.js:138`.

**S4. Importante: algumas listas são cortadas sem aviso.**
- Os limites são: Acompanhamento 500, Cotações 500, Inspeções 300, Consulta 2.000 e pedidos 3.000.
- Exemplo: depois de 500 compras, a compra antiga que o Financeiro procura "não existe".
- Fazer: filtrar no servidor, ou pelo menos avisar "mostrando as 500 mais recentes".
- Onde: `src/routes/compras.js:85, 1017`; `src/routes/pedidos.js:84, 1170`; `src/routes/painel.js:246`.

**S5. Melhoria: Aprovações busca até 2.000 linhas de histórico a cada abertura.** O Diretor quer aprovar 2 itens pelo celular e espera tudo carregar.
- Fazer: carregar só os pendentes e mostrar o histórico quando a pessoa pedir.
- Onde: `src/routes/pedidos.js:859-896`.

**S6. Melhoria: editar um item do Inventário muda o local sem registrar transferência.**
- Onde: `src/routes/estoque.js:137-173`.

**S7. Melhoria: o Gerente pode trocar o centro do próprio item pela API.** A tela não mostra a opção, mas o servidor deixa.
- Onde: `src/routes/pedidos.js:1006-1027`.

**S8. Melhoria: falta trava para gravações simultâneas, em casos raros.**
- Uma devolução pode ser registrada em compra cancelada.
- É possível pagar enquanto a quantidade está mudando.
- Um estorno duplo mostra o erro cru do banco.
- Onde: `src/routes/compras.js:337-341, 553-567`; `src/routes/estoque.js:247-262`.

**S9. Melhoria: o formulário de inspeção pede dados técnicos de estoque a qualquer pessoa.**
- Fazer: o inspetor responde só "aprovado ou reprovado", com observação e fotos. O Estoque completa a classificação e o local.
- Onde: `public/js/telas/compras.js:2206-2315`.

**S10. Melhoria: o menu ⋯ do Acompanhamento tem até 11 ações e usa jargão.**
- Fazer: mostrar só as ações da etapa atual e usar palavras simples, como "Fornecedor devolveu dinheiro", "Nota fiscal" e "Desfazer baixa".
- Onde: `public/js/telas/compras.js:1903-1913`.

**S11. Melhoria: "Confirmo que o material foi etiquetado" aparece até para consumível.**
- Onde: `public/js/telas/estoque.js:229-238`; `public/js/telas/compras.js:2235`.

**S12. Melhoria: no LAVA, um item sem número de série devolvido com defeito só pode voltar ao saldo.**
- Fazer: ao concluir o conserto, oferecer "volta ao estoque" ou "sem conserto, dar baixa".
- Onde: `src/routes/emprestimos.js:229-253`.

**S13. Melhoria: o texto de ajuda do fluxo de compras está desatualizado.**
- Onde: `public/js/fluxo.js:142-152`; `src/routes/compras.js:257-259`.

### Financeiro

**F1. Importante: pagamentos que esperam banco em Acertos continuam como "a pagar".** Eles contam no Painel, no Fluxo de caixa e em Atrasos, e o caixa previsto fica mais baixo que o real.
- Fazer: avisar "N pagamentos aguardando banco em Acertos" e tirar esses pagamentos da projeção.
- Onde: `src/lib/fin-real.js:301-303, 425-430`; `src/routes/fin-planejamento.js:172-271`.

**F2. Importante: o razão corta os lançamentos mais recentes, sem aviso, quando passa de 5.000 linhas.**
- Exemplo: num período de janeiro a dezembro, os lançamentos de dezembro ficam de fora.
- Onde: `src/routes/fin.js:797-806`.

**F3. Importante: o balancete mostra só o movimento do período na coluna "saldo".** Comparado com o extrato, não fecha.
- Onde: `src/routes/fin.js:809-829`.

**F4. Importante: a data do pagamento aceita qualquer dia.**
- Uma data futura é aceita.
- Uma data em 2025 é aceita, mas o pagamento é descartado sem aviso e a conta continua aberta.
- Onde: `src/routes/financeiro.js:107, 561`.

**F5. Importante: não existe "Corrigir pagamento"** (banco, data ou valor), embora `docs/financeiro-oficial.md:111` diga que existe. Hoje é preciso anular, enviar o comprovante de novo e registrar outro pagamento.

**F6. Importante: a tela "Comprovantes" não mostra os comprovantes de Contas a pagar e Reembolsos.**
- Onde: `public/js/telas/fin-bancos.js:275`. Deveria usar `comprovante_legado_id`.

**F7. Importante: "Comprometido" é sempre R$ 0.** Nenhum código grava esse valor. Quem planeja o mês acha que tem mais folga do que tem.

**F8. Importante: as telas novas mostram botões de gravar para quem só pode ler.** A pessoa preenche o formulário inteiro e só no fim recebe a recusa.
- Onde:
  - `public/js/telas/fin.js`;
  - `public/js/telas/fin-acertos.js`;
  - `public/js/telas/fin-bancos.js:196`;
  - `public/js/telas/fin-config.js`.

**F9. Melhoria: o operador altera o plano de contas e o saldo inicial do banco, e desativa banco com saldo.** O documento diz que isso é só para o Administrador.
- Onde: `src/routes/fin.js:45-65, 107-135`.

**F10. Importante: o menu não é o de 6 tarefas decidido.**
- O decidido era: Início, Contas, Caixa, Controle do mês, Resultado e Ajustes.
- Hoje o menu tem 11 itens.
- Onde: `public/js/app.js:88-101`; `public/js/financeiro-nav.js:12-37`.

**F11. Importante: o campo "Mês da despesa" fica escondido e vem com a data de hoje.**
- Exemplo: a conta de luz de dezembro lançada em 05/01 cai no resultado de janeiro.
- Onde: `public/js/telas/fin.js:57-61`.

**F12. Melhoria: o botão "Estornar" aparece em pagamentos que o servidor recusa.**
- Onde: `public/js/telas/fin.js:375, 392`.

**F13. Melhoria: ainda há jargão e restos da simulação nas telas.**
- Exemplos: "não está cadastrada na simulação", "título", "baixa", "liquidado", "alçada", e as palavras PENDENTE e CONCILIADO em maiúsculas.
- Onde: `src/routes/fin-planejamento.js:486-487, 718`; `src/lib/financeiro.js:204-226`; `docs/financeiro-erp.md`.

**F14. Melhoria: o Painel e a DRE podem mostrar resultados diferentes para o mesmo mês.** Eles usam estruturas de DRE diferentes.
- Onde: `src/routes/fin-relatorios.js:899-902`.

**F15. Melhoria: Contas a pagar, DRE e Controle do mês ficam mais lentos a cada mês.** Carregam tudo de uma vez e não têm páginas.
- Onde: `src/routes/fin.js:262-273`; `src/lib/fin-apuracao.js`.

**F16. Melhoria: faltam validações menores.**
- Dá para acertar o banco de um pagamento que já foi acertado.
- Dá para lançar movimento em banco inativo.
- O comprovante fica solto quando o pagamento falha.
- Onde: `src/routes/fin-acertos.js:74-85`; `src/routes/fin.js`.

### RH e banco de horas

**R1. Importante: o dia de hoje conta como fechado na saída para o almoço.**
- Das 12:30 às 13:00, o saldo cai cerca de 5 h.
- Uma folga aprovada nesse horário pode ser recusada por falta de saldo.
- Onde: `src/lib/rh-banco.js:65, 174`.

**R2. Importante: o trabalho em sábado ou domingo previsto na grade conta em dobro.**
- Exemplo: 4 h previstas e 4 h trabalhadas no sábado dão +4 h de saldo, toda semana.
- Onde: `src/lib/rh-banco.js:137-142`.

**R3. Importante: pedidos com data no período fechado.** Ver D8.

**R4. Importante: a folha usa o salário cheio e não exclui logins desativados.** Ver D9.

**R5. Importante: os campos "Crédito inicial" e "Data de referência do banco" não fazem nada quando a pessoa já tem saldo oficial.** O RH salva e nada muda, sem aviso.
- Onde: `src/routes/rh.js:550`; `public/js/telas/rh-central.js:318-319`.

**R6. Importante: desligar um funcionário não avisa o ADM nem cancela os pedidos pendentes.**
- O ex-funcionário continua entrando no sistema. A readmissão, ao contrário, já avisa o ADM.
- Onde: `src/routes/rh.js:396-424`.

**R7. Importante: o Painel do RH recalcula o banco de cada pessoa desde o início a cada abertura.**
- A tela Créditos de horas carrega esse painel inteiro só para listar as pessoas.
- Onde: `src/lib/rh-painel-mensal.js:15-31`; `public/js/telas/rh-creditos.js:24`.

**R8. Importante: a sincronização do ponto, a cada 10 minutos, avisa "mudou" mesmo quando nada mudou.**
- Todas as telas de RH abertas recarregam.
- Cada sincronização baixa e grava de novo todo o histórico.
- Onde: `src/lib/rotinas.js:28`; `src/lib/ponto.js:46-56`.

**R9. Importante: ainda há notas explicativas nas telas do RH.** A decisão de 14/12 foi não ter.
- Onde:
  - `public/js/telas/rh.js:63, 306, 500`;
  - `public/js/telas/rh-painel.js:18-20`;
  - `public/js/telas/rh-creditos-legados.js:4`;
  - `public/js/telas/rh-central.js:307-319`;
  - `public/js/telas/rh-manual.js`.

**R10. Importante: "Editar ficha" é um formulário único com cerca de 55 campos.**
- Para trocar um telefone, é preciso abrir tudo.
- Fazer: dividir em partes salvas separadamente, com Remuneração à parte.
- Onde: `public/js/telas/rh-central.js:292-363`.

**R11. Melhoria: aprovar folga ou férias não pede confirmação.** Um toque basta, o que pesa para quem aprova pelo celular.
- Onde: `public/js/telas/rh.js:228-233`.

**R12. Melhoria: o aviso de versão de horário excluída tem um link quebrado** (`planilha-horas`) que leva ao Início.
- Onde: `src/routes/rh-central.js:278`.

**R13. Melhoria: o mesmo sistema de ponto aparece com dois nomes.** É "Chronos" no Painel e no Manual, e "PontoFácil" no resto.

**R14. Melhoria: a solicitação tem campos desnecessários.**
- O campo "Funcionário" tem uma única opção.
- Há dois campos de comprovante.
- Onde: `public/js/telas/solicitacao-rh-dialogo.js:9-14`.

**R15. Melhoria: o plano de estudo recusa aulas depois das 21h.**
- Exemplo: um aluno com aula das 19:00 às 22:30 não consegue gerar a grade.
- Onde: `public/js/telas/plano-estudo-grade.js:5, 14`.

**R16. Melhoria: há código antigo e duplicado.**
- `rh-ajuste-ponto.js` não é usado.
- Há rotas sem tela.
- Existem dois caminhos para lançar crédito.
- Quatro telas listam pedidos.
- A lista "Minhas" do RH corta em 500.

**R17. Melhoria: os documentos estão desatualizados.**
- `docs/rh.md` fala da virada em 01/12 num trecho e em 15/12 em outro.
- A carta de férias aparece como pendente, mas já existe.
- O manual contradiz a decisão de 15/12.
- O fuso está fixo em −3 h.

### Projetos, Engenharia, Tarefas, Manutenção e Calendário

**E1. Importante: uma OM preventiva cancelada é aberta de novo todo dia.**
- A cada dia, às 9h, aparece uma OM igual, com aviso ao técnico. Ver D11.
- Onde: `src/routes/manutencao.js:568-588`; `src/lib/manutencao.js:185-186`.

**E2. Importante: cancelar uma OM devolve o equipamento a uma situação antiga.**
- O equipamento pode voltar a "Inoperante" e bloquear o empréstimo no LAVA sem motivo.
- Onde: `src/routes/manutencao.js:577-582`.

**E3. Importante: cancelar uma OM não avisa das compras em andamento.** Suprimentos continua comprando a peça. Finalizar a OM já mostra esse aviso.
- Onde: `public/js/telas/manutencao.js:428-429`.

**E4. Importante: importar do MS Project com "Substituir" apaga muito mais do que as tarefas, sem avisar.**
- Apaga o chat, o checklist, as anotações, as compras ligadas e a linha de base. Não há como desfazer.
- Fazer: listar o que será perdido antes de confirmar. Melhor ainda: atualizar as tarefas em vez de apagar.
- Onde: `src/routes/engenharia.js:472`; `public/js/telas/engenharia.js:394`.

**E5. Importante: exportar e depois reimportar pelo MS Project perde dados.**
- Perde os prazos e as horas previstas.
- As datas ficam presas.
- Uma tarefa de 2 h vira marco.
- Onde: `src/lib/msproject.js:287-293, 494-548`.

**E6. Importante: o custo de cada lançamento de horas permite calcular o salário.**
- Exemplo: "8 h · R$ 400" dá R$ 11.000 de salário.
- Fazer: mostrar o custo só somado por tarefa ou por projeto.
- Onde: `src/routes/engenharia.js:271-275`; `public/js/telas/engenharia.js:281`.

**E7. Importante: uma tarefa com horas lançadas pode virar fase, e as horas somem do total do projeto.** Elas continuam no Financeiro, e os números deixam de bater.
- Onde: `src/routes/engenharia.js:77-82, 207-224`.

**E8. Importante: o departamento com voucher aparece na Engenharia, mas não aceita lançamento de horas.**
- Onde: `src/routes/engenharia.js:100` comparado com `:546`.

**E9. Importante: o cronograma tem problemas de exibição.** (visto no percurso)
- Além do T1, a coluna "Dias" sai colada à data de início (aparece "517/12").
- As datas dos cartões quebram no meio ("17/12/202" e, na linha de baixo, "6").

**E10. Melhoria: uma tarefa atrasada não empurra as seguintes.** O "Fim previsto" do projeto fica otimista.
- Onde: `src/lib/cronograma.js`.

**E11. Melhoria: aprovar um feriado recalcula todos os projetos e muda prazos sem avisar.** Isso inclui projetos desativados.
- Onde: `src/lib/calendario-edicao.js:180`.

**E12. Melhoria: o aviso de compra atrasada na tarefa só sai uma vez.** Se o fornecedor adiar de novo, ninguém é avisado.
- Onde: `src/lib/engenharia-avisos.js:31-42`.

**E13. Melhoria: o filtro "Para conferir" não segue a mesma regra de quem pode conferir.**
- Esconde tarefas que a pessoa pode conferir.
- Mostra outras em que ela recebe "sem permissão".
- Onde: `src/routes/tarefas.js:89-95`; `src/lib/tarefas.js:28`.

**E14. Melhoria: há duas falhas nas regras de ausência e feriados.**
- O Diretor decide ausências no lugar do Gerente.
- O aprovador de feriados é encontrado pelo nome "Diretoria": se o centro for renomeado, ninguém mais aprova.
- Onde: `src/lib/ausencias.js:104-105, 121`; `src/lib/calendario-edicao.js:24`.

**E15. Melhoria: o cronograma tem ações destrutivas sem confirmação.**
- Tirar uma ligação, tirar uma compra e aprovar horas não pedem confirmação.
- O texto de "excluir tarefa" não diz tudo o que se perde.
- O Gantt e a Disponibilidade são difíceis de usar no celular. A Disponibilidade tem 260 botões menores que 24 px.
- Onde: `public/js/telas/engenharia.js:296, 302-303, 427, 655-657`.

**E16. Melhoria: a tela de Tarefas é pesada e recarrega sem motivo.**
- Recarrega a cada compra ou sincronização de ponto de qualquer pessoa.
- A lista pisca e volta ao topo enquanto a pessoa lê.
- Onde: `src/routes/tarefas.js:102-137`; `public/js/telas/tarefas.js:536-554, 622`.

**E17. Melhoria: a marca "a confirmar" de Carnaval e Corpus Christi sumiu da tela.** Ninguém fica sabendo que precisa decidir se a empresa folga.
- Onde: `src/lib/feriados.js:9-10, 54-56`.

**E18. Melhoria: os documentos estão desatualizados.**
- As preventivas abrem às 9h, e não às 6h.
- Os feriados são de Niterói, e não de São Gonçalo.
- O valor da hora vem do salário.

### Celular

**C1. Importante: os filtros ficam sempre abertos, empilhados antes do conteúdo.** (visto no percurso)
- Em Aprovações, o Gerente só vê o primeiro item depois de rolar cerca de 1.250 px. Antes dele vêm o cabeçalho, a descrição, o botão de substituto, 6 a 7 abas e 7 filtros.
- Cada item ocupa cerca de 300 px.
- A barra do topo fica fixa e ocupa cerca de 159 px.
- Fazer: no celular, mostrar só a busca e um botão "Filtros (n)". O Financeiro já usa esse padrão.
- Onde: `public/js/filtros.js:47-55`; `public/css/app.css:786, 1050-1053`.

**C2. Importante: a barra do topo não cabe num celular de 360 px.**
- O botão Sair fica a 8 px do sino e desconecta sem confirmação.
- As caixas de seleção da aprovação em lote têm 16 px.
- Fazer: levar som, tema, nome e Sair para um menu de conta e usar caixas de pelo menos 24 px.
- Onde: `public/index.html:44-57`; `public/css/app.css:281, 338, 357, 441-448`.

**C3. Importante: algumas telas passam da largura do celular.** (visto no percurso)
- Manual: 265 px a mais, e cerca de 30.000 px de altura.
- Contas a receber: 175 px a mais.
- As tabelas do Banco de horas (largura mínima de 1.050 px) e da Disponibilidade também passam.
- Onde: `public/css/rh-integracao.css:100`.

**C4. Melhoria: as telas do RH têm outra aparência.**
- Usam outra fonte e outras cores.
- No celular, mostram tabelas com rolagem para o lado em vez de cartões, e janelas no meio da tela em vez de janelas que sobem de baixo.
- Onde: `public/css/rh-integracao.css:163-184`.

### Desempenho

**P1. Importante: cada gravação faz todas as abas abertas recalcularem o Início.**
- O Início faz 37 consultas ao banco por pessoa, e 58 para o ADM.
- Com 20 abas abertas, uma aprovação gera cerca de 750 consultas em menos de um segundo.
- A sincronização do ponto, a cada 10 minutos, também dispara esse recálculo.
- Fazer:
  - juntar as contagens;
  - avisar só quem foi afetado;
  - guardar o resultado por alguns segundos.
- Onde: `src/routes/painel.js:30-153`; `public/js/app.js:345-352`; `src/lib/realtime.js:59-63`.

**P2. Importante: a primeira abertura é pesada.** (medido no percurso)
- São 81 arquivos e cerca de 1,6 MB, sem compressão.
- Todas as telas de todas as áreas carregam de uma vez.
- Fazer:
  - ligar a compressão;
  - usar a versão reduzida do socket.io;
  - carregar cada tela só quando ela for aberta.
- Onde: `src/server.js:137-143`; `public/js/paginas.js:2-57`.

**P3. Melhoria: faltam índices no banco.** Os índices aceleram as buscas.
- Os que faltam:
  - `eng_horas(tarefa_id)`;
  - `compra_id` em recebimentos, pagamentos e devoluções;
  - `pagamentos(reembolso_id)`;
  - `reembolso_despesas(reembolso_id)`;
  - pedido_itens, pedidos, reembolsos, inspeções, manutenções, notificações e fila de e-mails.
- O efeito é pequeno hoje e cresce com o uso.
- Fazer: uma só migração com todos.

**P4. Melhoria: o teto é recalculado para todos os centros a cada gravação.**
- Onde: `src/lib/mutacao.js:289`; `src/lib/teto.js:176`.

**P5. Melhoria: as rotinas podem rodar duas vezes e mandar lembretes em dobro** quando uma volta demora mais de 1 minuto.
- Onde: `src/lib/rotinas.js:61-69, 178-199`.

### Operação do servidor

**O1. Cópia de segurança.** Ver U1.

**O2. Melhoria: quando uma migração falha, é difícil saber qual foi.**
- O registro não mostra o nome do arquivo.
- O sistema reinicia em laço.
- A imagem é sempre "latest", então voltar à versão anterior exige refazer o build.
- Fazer:
  - registrar o nome de cada migração aplicada;
  - marcar a imagem com o commit.
- Onde: `src/server.js:54, 229`; `deploy/docker-compose.yml:31`.

**O3. Melhoria: o teste de saúde só confere o banco.** Quando o sistema fica "unhealthy", o container não reinicia.
- Onde: `deploy/Dockerfile:16`.

**O4. Melhoria: o envio de e-mail tem limites e não tem limpeza.**
- Sai por uma conta Gmail comum, que tem limite por dia.
- Não há tempo máximo de espera.
- E-mails com erro só podem ser reenviados um a um.
- A fila de e-mails, incluindo os PDFs das cartas de férias, e as notificações nunca são limpas.
- Onde: `src/lib/email.js:16-21`.

**O5. Melhoria: sobram anexos sem uso.**
- Um arquivo enviado de novo depois de um erro fica duplicado para sempre, no disco e em todo backup.
- Onde: `public/js/ui.js:322-333`; `src/routes/documentos.js:66-72`.

**O6. Melhoria: os registros (logs) não têm rotação definida.**
- Um cookie vencido gera uma linha "Authelia respondeu 401" a cada 10 segundos.
- Onde: `deploy/docker-compose.yml`; `src/lib/auth.js:176-180`.

**O7. O acesso de fora caiu em 17/12.**
- O túnel WireGuard até o servidor do Google parou de responder depois do primeiro contato.
- O acesso voltou, mas não ficou registrado o que foi feito.
- Fazer: anotar a causa e a correção no `deploy/LEIA-ME.md`, para a próxima vez.

### Textos e nomes

**X1. Duas telas diferentes se chamam "Centros de custo":** o cadastro no ADM e os gastos no Financeiro.

**X2. Há termos difíceis.** "HH dos projetos" pode virar "Horas nos projetos". A mensagem "Envie os dados em JSON." deve ser trocada.

**X3. O grupo "Minhas" inclui telas que não são pessoais:** Inventário, Empréstimos LAVA e Banco de horas.

**X4. Falta uma tela "Sua conta" e o manual está desatualizado.**
- Não há uma tela "Sua conta" com áreas, grupos, perfil, tema, som e Sair.
- O manual cita lugares que mudaram e não fala do Sair.
- O fluxograma é um link externo.
- Onde: `public/js/telas/manual.js:31, 39, 132`.

Outros textos a revisar estão nos itens F13, R9, R13, R17, S13 e E18.

---

## 4. O que está bem

- **Acesso:**
  - Nos 8 perfis, toda tela fora do menu mostrou "Sem acesso" sem buscar dados.
  - Toda rota do servidor exige login.
  - Gravações vindas de outros sites são barradas.
- **Estabilidade:**
  - Nas 273 visitas não houve erro de programa, fora o bloqueio de estilos (T1).
  - Nenhum acento quebrado.
- **Segurança:**
  - Os textos são escapados.
  - Os anexos conferem tipo e tamanho.
  - O CSV é protegido contra fórmulas.
  - Não há senhas no código.
- **Compras:**
  - Um pedido repetido não grava duas vezes.
  - Baixa, LAVA e recebimento têm trava.
  - A compra dupla do mesmo item é barrada.
- **Financeiro:**
  - Os valores são guardados em centavos.
  - Os lançamentos não podem ser apagados.
  - O período conciliado fica bloqueado.
- **RH:** o cálculo básico do banco, a reserva e o estorno de pedidos e as travas do ajuste de ponto funcionam.
- **Engenharia:** o motor do cronograma e as regras de Tarefas pessoais e do Calendário funcionam.

---

## 5. Ordem sugerida

1. **Consertos rápidos**, de horas e não de dias:
   - T1 (estilos: cronograma, barras e locais);
   - T5 (anexos de FAQ e OM);
   - T2 (Início);
   - U5 (ADM aprova a própria conta);
   - F6 (comprovantes);
   - S1 (substituto);
   - E8 (voucher);
   - R12 (link quebrado);
   - F12 (Estornar);
   - P2, só a parte da compressão.

   No servidor, agendar a cópia (U1).
2. **Depois das suas respostas (D1 a D12)**:
   - U2 e U6 a U9 (quem pediu não aprova);
   - S2;
   - R3, R4 e R6.
3. **Números certos**:
   - U3, U4 e U10;
   - R1, R2 e R5;
   - F1 a F5 e F7;
   - E1, E2, E6 e E7.
4. **Celular e uso fora do escritório**:
   - C1 a C3;
   - T3, T4, T6 e T8;
   - E9;
   - R11.
5. **Desempenho e servidor**:
   - P1 e P3 a P5;
   - S3 a S5;
   - R7 e R8;
   - F15;
   - U1 completo e O2 a O6.
6. **Textos, menus e limpeza**:
   - F10 e F13;
   - R9, R10 e R13 a R17;
   - S9 a S13;
   - E15 a E18;
   - X1 a X4.
