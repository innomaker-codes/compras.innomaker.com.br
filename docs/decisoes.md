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
| Permissões | Pelos grupos do Authelia (Remote-Groups): `funcionarios` é obrigatório para entrar e libera Minhas; `sac_admin` libera ADM; `Compras_Financeiro` libera Financeiro e Consulta; `Compras_Suprimentos` libera Suprimentos e Consulta. Gerente ou Diretor de um centro de custo (pelo e-mail) ganha Consulta. Áreas extras (ex.: Estoque) são dadas em ADM > Acessos. Os nomes dos grupos podem ser trocados no `.env`. |
| Endereço | `compras.innomaker.com.br` |
| Servidor | Servidor próprio da empresa, com Docker. |
| Proxy | Funciona com Caddy, Nginx ou Traefik (configurações em `deploy/proxy`). |
| E-mail de envio | processos.innomaker@gmail.com, SMTP do Gmail com senha de app. |
| Item previsto igual ao fechamento | Vai direto para cotação. |
| Item previsto acima do fechamento | Gerente e depois Diretor aprovam a necessidade. |
| Item não previsto | Gerente e depois Diretor aprovam a necessidade. |
| Item avulso de área | Gestor da área aprova a necessidade. |
| Aprovação comercial | Todo item cotado: Gerente e depois Diretor. |
| Reembolso | Só gerentes e diretores de projetos ativos (e o ADM) solicitam. |
| Estoque | Só entra depois da inspeção. Item passível de manutenção vira uma linha por unidade, com ID e série. |
| Número de série | Um campo por unidade; pode ficar em branco com aviso; nunca se repete. |
| IDs de estoque | `ATI`, `TEC`, `CON` + código curto + sequencial (ex.: `CON-CABRED-0001`). |
| Histórico | Migrar tudo, preservando os IDs atuais. Acesso às planilhas: rebecacarvalho.innomaker@gmail.com. |
| Canais de compra | Cadastrados na própria tela de Fornecedores (canal, nome na plataforma e link), junto com o site do fornecedor. A proposta de cotação indica o canal. |
| Menu lateral | Grupos em lista suspensa (abre e fecha): Minhas (Solicitações com Rascunhos, Aprovações, Reembolsos e Inspeções da pessoa), Suprimentos (Cotações, Comprar, Acompanhamento, Inspeções, Calendário, Fornecedores), Financeiro (Contas a pagar, Reembolsos, Centros de custo), ADM (Indicadores, Vouchers, Projetos, Acessos, Configurações); Consulta é um link direto (todos os pedidos). Categorias e unidades, Locais, E-mails, Auditoria e Como usar ficam em Configurações; Inventário (estoque) fica em Suprimentos, com Etiquetas dentro dele. |
| Centros de custo | O Financeiro cria, altera e ativa/desativa, mas a mudança fica pendente até o ADM aprovar. O ADM altera direto. |
| Ícone e marca | Ícone da aba verde e preto no tema claro e branco no tema escuro; logo branco no menu. Originais em `docs/marca`. |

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
