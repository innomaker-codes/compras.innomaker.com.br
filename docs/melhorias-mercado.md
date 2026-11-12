# O que os sistemas de compras e inventário do mercado fazem, e o que dá para trazer

Pesquisa feita em 11/2026 em guias de sistemas de compras (procure-to-pay), de inventário e em ERPs brasileiros.
A maior parte das fontes é material de fornecedores, então vale como lista do que existe, não como avaliação deles.

## O que o sistema já tem (igual ao mercado)

- Solicitação → aprovação → cotação com várias propostas → aprovação comercial → compra → recebimento → inspeção → estoque, item a item.
- Aprovação em duas etapas (Gerente e Diretor), com histórico de quem decidiu, quando e por quê.
- Pagamento só com comprovante e nota fiscal; reembolsos com conflito de interesse bloqueado.
- Estoque com ID por item, série por unidade, baixa, estorno, etiquetas e histórico; saldo calculado pelas movimentações.
- Orçado × realizado por projeto, vouchers, indicadores de tempo por etapa, auditoria completa, exportação para Excel.
- Login único pelo Authelia, permissões por grupo.

## O que dá para implementar

Prioridade **Alta** = muito usado no mercado, ganho imediato e cabe no sistema atual sem depender de terceiros.

### Compras

| # | Recurso | Como funciona no mercado | Prioridade |
|---|---|---|---|
| 1 | **Alçadas por valor** | A aprovação muda conforme o valor: até R$ X só o Gerente; acima, também o Diretor. Os sistemas de compras roteiam por valor, categoria ou departamento. | Alta |
| 2 | **Importar o XML da NF-e** | O comprador envia o XML e o sistema lê fornecedor (CNPJ), itens, valores e chave de acesso, sem digitação. Avisa se o CNPJ ou o valor não batem com a compra. | Alta |
| 3 | **Conferência de 3 vias** | Antes de pagar, confere pedido × recebimento × nota fiscal, com tolerância. Só libera o pagamento quando os três batem. Para serviços, a conferência é de 2 vias (pedido × nota). | Alta |
| 4 | **Pedido de compra em PDF** | Gera o pedido formal (itens, valores, prazo, endereço de entrega, CNPJ da Innomaker) e envia por e-mail ao fornecedor. | Alta |
| 5 | **Saldo do orçamento na aprovação** | O aprovador vê, na hora de decidir, quanto o projeto ainda tem (orçado, realizado e voucher), com alerta quando a compra passa do saldo. | Alta |
| 6 | **Delegação de aprovação** | Gerente ou Diretor de férias indica um substituto por um período; as aprovações vão para ele e ficam registradas. | Alta |
| 7 | **Relatório de economia (saving)** | Diferença entre a maior proposta (ou a referência do solicitante) e a proposta escolhida, por mês, categoria e fornecedor. | Média |
| 8 | **Avaliação de fornecedores** | Nota automática por prazo cumprido (previsão × chegada), defeitos na inspeção e devoluções; aparece na hora de cotar. | Média |
| 9 | **Cotação pelo próprio fornecedor** | Suprimentos envia um link e o fornecedor preenche a proposta (preço, prazo, validade), sem precisar de conta. | Média |
| 10 | **Contratos e preços negociados** | Preço combinado com validade; a cotação já vem preenchida para itens recorrentes. | Média |
| 11 | **Previsão de pagamentos** | Contas a pagar por vencimento (boleto, parcelas), com visão semanal do caixa. | Média |
| 12 | **Rateio entre centros de custo** | Uma compra dividida entre projetos ou áreas, em percentual. | Média |
| 13 | **Manifestação do destinatário (SEFAZ)** | O sistema busca sozinho as notas emitidas contra o CNPJ e registra a ciência ou a confirmação da operação. Precisa de certificado digital A1. | Baixa (depende do certificado) |

### Inventário

| # | Recurso | Como funciona no mercado | Prioridade |
|---|---|---|---|
| 14 | **QR code na etiqueta e leitura pelo celular** | A etiqueta leva um QR com o ID (CON-CABRED-0001). A câmera do celular abre o item para consultar, dar baixa ou movimentar. É a forma mais barata de leitura. | Alta |
| 15 | **Estoque mínimo e reposição** | Cada item tem um ponto de reposição; ao chegar nele, o sistema avisa e pode abrir a solicitação de compra. | Alta |
| 16 | **Contagem cíclica** | Contagens pequenas e frequentes no lugar do inventário anual parado. A divergência é registrada e o ajuste precisa de aprovação. | Média |
| 17 | **Empréstimo de ferramentas e equipamentos** | Retirada e devolução com responsável e data prevista, com aviso de atraso e reserva antecipada. | Média |
| 18 | **Transferência entre locais** | Mudança de local com histórico (hoje é edição do item). | Média |
| 19 | **Manutenção e calibração** | Agenda de manutenção preventiva e calibração para itens TEC/ATI, com histórico e aviso de vencimento. | Média |
| 20 | **Reserva de material para projeto** | Separa saldo para um projeto antes da baixa, para não ser usado por outro. | Baixa |
| 21 | **Valor e depreciação de ativos** | Custo médio do consumível e depreciação mensal dos bens permanentes (ATI). | Baixa |

### Uso e integração

| # | Recurso | Prioridade |
|---|---|---|
| 22 | **Aplicativo no celular (PWA)**: instalar o site como app, com notificações no celular para aprovações. | Média |
| 23 | **Integração com o Innomaker_ERP** que já está no servidor: enviar compras pagas e centros de custo, sem digitar duas vezes. | Média |
| 24 | **Snipe-IT** (também no servidor): decidir entre migrar os ativos para o Inventário do sistema ou sincronizar os dois, para não manter dois cadastros de equipamentos. | Média |
| 25 | **Painel de gastos (spend analysis)**: gasto por fornecedor, categoria e projeto ao longo do tempo, com os maiores fornecedores. | Baixa (os indicadores já cobrem parte) |

## Sugestão de ordem

1. Alçadas por valor (1), saldo do orçamento na aprovação (5) e delegação (6): mexem só nas regras de aprovação que já existem.
2. QR code nas etiquetas e leitura pelo celular (14) e estoque mínimo (15).
3. XML da NF-e (2), conferência de 3 vias (3) e pedido em PDF (4).
4. Avaliação de fornecedores (8) e saving (7), que usam dados que o sistema já guarda.

## Fontes

- [Procurify: melhores sistemas procure-to-pay 2026](https://procurify.com/blog/best-procure-to-pay-software)
- [Stampli: sistemas procure-to-pay 2026](https://stampli.com/blog/ap-automation/procure-to-pay-software/)
- [ProcureDesk: sistema procure-to-pay](https://www.procuredesk.com/procure-to-pay-system/)
- [Order.co: como escolher um sistema procure-to-pay](https://www.order.co/blog/procurement/procure-to-pay-software-options)
- [eCommerce Platforms: plataformas de compras B2B](https://ecommerce-platforms.com/articles/what-is-b2b-procurement-platform)
- [Wikipedia: software de inventário](https://www.wikipedia.org/wiki/Inventory_software)
- [Hector: inventário com código de barras](https://hectorassetmanager.com/barcode-inventory-management/)
- [Cleverence: recursos de sistemas de inventário](https://www.cleverence.com/amp/articles/for-business/inventory-management-features-5832/)
- [G2: recursos do EZO](https://www.g2.com/products/ezo/features) e [do Asset Panda](https://www.g2.com/products/asset-panda/features)
- [Alterdata: compras no ERP4me One (importação de XML)](https://ajuda.alterdata.com.br/koop/movimentos-erp4me-one/compras-erp4me-one)
- [Systax: captura de DF-e](https://www.systax.com.br/faq-systax-dfe/)
- [Senior: recebimento eletrônico](https://documentacao.senior.com.br/gestaoempresarialerp/5.10.3/manuais_processos/recebimento-eletronico/recebimento-eletronico.htm)
- [Bluesoft ERP 2026](https://bluesoft-public.s3.amazonaws.com/flyer/Flyer-Bluesoft-2026.pdf)
- [Authelia: integração com Traefik](https://authelia.com/integration/proxies/traefik)
