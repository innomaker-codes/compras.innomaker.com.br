from pathlib import Path
from html import escape
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from pypdf import PdfReader
import pypdfium2 as pdfium

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output' / 'relatorios'
OUT.mkdir(parents=True, exist_ok=True)
stem = 'relatorio-finalizacao-erp-2026-12-17'
blocks = []
def title(t): blocks.append(('title',t))
def h(t): blocks.append(('h',t))
def p(t): blocks.append(('p',t))
def table(headers, rows, widths): blocks.append(('table',(headers,rows,widths)))
def page(): blocks.append(('page',None))

title('Relatório de finalização do ERP')
p('Sistema Integrado Innomaker — posição em 17/12/2026')
h('Objetivo e prazo')
p('Concluir o Comercial e o ciclo completo da Engenharia, validar os demais departamentos e preparar a entrada em produção. A meta de planejamento é 17/06/2027, com seis entregas mensais e revisões quinzenais. Gerentes e diretores de cada departamento serão os validadores. A data depende da capacidade disponível e do aceite das entregas.')
h('Situação atual')
table(['Frente','Situação e trabalho restante'],[
['Comercial','Falta implementar o fluxo completo: marketing, leads, clientes e contatos, oportunidades, criação de projeto em estudo, requisitos e proposta comercial. Há cadastros financeiros que podem ser reaproveitados.'],
['Engenharia','Há cronogramas, tarefas, dependências, linha de base e horas. Falta estruturar o ciclo de negócio: anteprojeto, projeto, prototipagem, fabricação e teste, entrega e pós-venda.'],
['Demais módulos','Suprimentos, estoque, Financeiro, RH, Manutenção e administração permanecem em homologação. Exigem testes reais, correções e aceite departamental.'],
['Acesso e operação','O acesso pelos outros computadores ainda precisa de comprovação e solução. Backup, restauração e publicação fazem parte da preparação operacional.']
],[1.15,5.35])
h('Integração esperada')
p('Campanha e lead → qualificação → cliente e oportunidade → projeto em estudo e requisitos → anteprojeto → proposta e aceite → projeto executivo → protótipo → fabricação → testes → entrega → pós-venda.')
p('O anteprojeto apoia a estimativa da proposta. O aceite libera a execução conforme as alçadas aprovadas. Cliente, projeto e histórico devem acompanhar todo o fluxo, sem recadastro e sem gerar cobrança a partir de lead ou proposta em rascunho.')

page()
title('Cronograma de seis meses')
p('Cada marco exige uma demonstração funcional e registro de validação. Os demais módulos continuam em teste durante todo o período.')
table(['Etapa e período','Entrega e critério de conclusão'],[
['1. Base e entrada comercial\n17/12/26 a 16/01/27','Resolver acesso, classificar falhas, definir permissões e iniciar clientes, campanhas, leads, oportunidades e requisitos. Aceite: Comercial registra um caso até requisitos e Engenharia o recebe; acessos indevidos são bloqueados.'],
['2. Anteprojeto e proposta\n17/01 a 16/02/27','Viabilidade, alternativas, estimativas, proposta com revisões, aprovação e aceite. Aceite: um caso percorre lead até proposta aceita, com histórico e passagem formal para execução.'],
['3. Projeto e protótipo\n17/02 a 16/03/27','Documentos e materiais por revisão, cronograma, horas, protótipos e ensaios. Aceite: protótipo rastreável a uma revisão aprovada; mudanças de requisito têm impacto e nova decisão registrados.'],
['4. Fabricação e qualidade\n17/03 a 16/04/27','Ordens de fabricação, roteiro, responsáveis, terceiros, materiais, inspeções e testes. Aceite: uma ordem percorre execução e qualidade sem duplicar saldo ou custo.'],
['5. Entrega e pós-venda\n17/04 a 16/05/27','Aceite final, documentação da versão entregue, entregas, chamados e garantia. Aceite: entrega rastreável aos requisitos e testes; chamado percorre abertura, atendimento e encerramento.'],
['6. Homologação e piloto\n17/05 a 17/06/27','Testes integrados, conciliação, treinamento, restauração de backup, piloto e estabilização. Aceite: aprovação departamental e ausência de falhas bloqueadoras.']
],[1.65,4.85])
h('Condições do calendário')
p('A equipe e sua disponibilidade ainda precisam ser registradas. Reservar capacidade para corrigir os módulos já em teste e apoiar os usuários. O primeiro mês inclui recesso e férias. Na revisão quinzenal, ajustar as entregas às dependências e à capacidade real, preservando os critérios de aceite.')

page()
title('Validação e pendências')
h('Resultado técnico inicial')
p('A bateria inicial de 17/12/2026 executou 635 testes: 632 aprovados e 3 falhas, sem testes cancelados ou ignorados. Duração aproximada: 8min13s. Esse resultado auxilia a avaliação técnica e não representa aceite dos usuários.')
table(['Falha identificada','Avaliação e encaminhamento'],[
['Correção de quantidade na chegada','O teste esperava negar a ação ao usuário Estoque, mas recebeu sucesso. Essa conta agora pertence ao Grupo_Suprimentos. Ajustar o cenário à política atual e testar negação com funcionário sem esse grupo.'],
['Baixa de inventário','O teste ainda espera impedir Suprimentos de baixar estoque. Recebeu erro 400, em vez de 403; a operação não teve sucesso. Rever a expectativa e investigar o erro de validação, conferindo o saldo após a operação.'],
['Publicação por pacote','O Git Bash falhou ao criar diretório por falta de permissão neste Windows. Reproduzir no ambiente de publicação antes de considerar o procedimento aprovado.']
],[1.65,4.85])
h('Prioridades e dependências')
p('Acesso: reproduzir o problema nas máquinas afetadas, conferir DNS, rede, login e redirecionamento. O site responder neste computador não comprova o acesso das demais equipes.')
p('Cadastros e integrações: reaproveitar clientes, projetos, centros de custo, documentos, cronogramas e horas. Materiais, terceiros e horas precisam conciliar com estoque e Financeiro. Repetir uma ação não pode duplicar lançamentos.')
p('Escopo: fechar na primeira etapa as alçadas de proposta e desconto, autorização de projeto interno, revisão de requisitos, autorização para fabricar, critérios de teste, entrega parcial, garantia e necessidades de integrações externas.')
h('Permissões')
p('Os grupos continuam vindo do LLDAP por meio do Authelia. Estoque fica com Suprimentos. Manutenção é o grupo gestor; funcionários podem atender como técnicos conforme atribuição. Gerentes e diretores mantêm Consulta, sem edição ou acesso financeiro irrestrito automaticamente.')
p('Sugestão: criar Grupo_Comercial após definir suas ações. Trata-se de uma proposta, ainda sem criação ou implementação neste relatório. Não reintroduzir concessões manuais de áreas em ADM.')

page()
title('Execução e aceite')
h('Primeira quinzena')
for text in [
'1. TI e usuários afetados: comprovar o acesso no endereço oficial em pelo menos dois computadores, registrando a rede e o resultado.',
'2. Desenvolvimento: classificar as três falhas iniciais, corrigir os cenários necessários e repetir os testes afetados.',
'3. Gerentes e diretores: nomear os validadores e registrar disponibilidade, alçadas e regras de passagem entre departamentos.',
'4. Comercial e Engenharia: definir um caso representativo, os campos obrigatórios, documentos e critérios de aprovação de requisitos e anteprojeto.',
'5. Desenvolvimento: iniciar clientes e leads sobre os cadastros existentes e demonstrar o fluxo na primeira revisão quinzenal.'
]: p(text)
h('Responsabilidades')
table(['Responsável','Compromisso'],[
['Gerentes','Definir regras e prioridades do departamento, executar ou coordenar os cenários de teste e registrar o aceite.'],
['Diretores','Validar alçadas e escopo, resolver dependências entre departamentos e aprovar os marcos de liberação.'],
['Desenvolvimento','Implementar, testar, corrigir, preservar dados existentes e demonstrar cada fluxo com evidências.'],
['TI / operação','Disponibilizar acesso e ambientes, verificar autenticação, publicação, backup, restauração e reversão.']
],[1.5,5.0])
h('Critérios para entrada em produção')
p('Nenhum defeito bloqueador aberto; cenários essenciais aprovados; saldos e custos conciliados; backup restaurado em ambiente isolado; usuários treinados; suporte e reversão definidos. Perda de dados, acesso indevido, saldo incorreto ou impossibilidade de concluir fluxo essencial impedem a liberação do escopo afetado.')
p('A cada quinzena, demonstrar o fluxo e registrar defeitos, evidências e decisões. Ao fim de cada mês, marcar a entrega como aceita, aceita com ressalvas ou bloqueada. Ressalvas exigem responsável, prazo e alternativa operacional.')
h('Base do relatório')
p('Fontes internas: docs/plano-finalizacao-erp.md, docs/homologacao-erp.md e log tmp/test-base-finalizacao-erp.log. Inspeção técnica iniciada no commit e93fb0c. A matriz detalhada contém 20 cenários de homologação. Este relatório registra o planejamento e o diagnóstico inicial; os novos fluxos ainda precisam ser desenvolvidos e validados.')

doc=Document()
sec=doc.sections[0]
sec.page_width=Inches(8.5);sec.page_height=Inches(11)
sec.top_margin=sec.bottom_margin=sec.left_margin=sec.right_margin=Inches(1)
for name in ['Normal','Title','Heading 1','Heading 2','Footer']:
 s=doc.styles[name];s.font.name='Times New Roman';s.font.color.rgb=RGBColor(0,0,0)
 s.font.size=Pt(12 if name=='Normal' else 18 if name=='Title' else 15 if name.startswith('Heading') else 10)
 s.paragraph_format.space_after=Pt(6);s.paragraph_format.line_spacing=1.1
 if name.startswith('Heading') or name=='Title': s.paragraph_format.keep_with_next=True
for border in doc.styles['Title'].element.xpath('./w:pPr/w:pBdr/w:bottom'): border.set(qn('w:val'),'nil')
foot=sec.footer.paragraphs[0];foot.alignment=2
foot.add_run('Innomaker — 17/12/2026 — ')
field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');foot._p.append(field)
styles={
 'title':ParagraphStyle('Title',fontName='Times-Bold',fontSize=18,leading=21,spaceAfter=12,keepWithNext=True),
 'h':ParagraphStyle('Heading',fontName='Times-Bold',fontSize=15,leading=17,spaceBefore=10,spaceAfter=6,keepWithNext=True),
 'p':ParagraphStyle('Body',fontName='Times-Roman',fontSize=12,leading=13.2,spaceAfter=6),
 'cell':ParagraphStyle('Cell',fontName='Times-Roman',fontSize=11,leading=12.4,spaceAfter=2),
 'head':ParagraphStyle('Header',fontName='Times-Bold',fontSize=11,leading=12.4)
}
story=[]
def para(text, style): return Paragraph(escape(text).replace('\n','<br/>'),styles[style])
for kind,data in blocks:
 if kind=='page': doc.add_page_break();story.append(PageBreak())
 elif kind in ['p','h','title']:
  doc.add_paragraph(data, 'Normal' if kind=='p' else 'Heading 1' if kind=='h' else 'Title')
  story.append(para(data,kind))
 else:
  headers,rows,widths=data
  t=doc.add_table(rows=1, cols=len(headers));t.autofit=False
  for col,w in zip(t.columns,widths): col.width=Inches(w)
  for c,txt in zip(t.rows[0].cells,headers): c.text=txt
  repeat=OxmlElement('w:tblHeader');t.rows[0]._tr.get_or_add_trPr().append(repeat)
  for row in rows:
   for c,txt in zip(t.add_row().cells,row): c.text=txt
  for ri,row in enumerate(t.rows):
   for ci,c in enumerate(row.cells):
    c.width=Inches(widths[ci]);c.vertical_alignment=0
    tcPr=c._tc.get_or_add_tcPr()
    borders=OxmlElement('w:tcBorders')
    for edge in ['top','left','bottom','right']:
     e=OxmlElement('w:'+edge);e.set(qn('w:val'),'single');e.set(qn('w:sz'),'4');e.set(qn('w:color'),'D9D9D9');borders.append(e)
    tcPr.append(borders)
    if ri==0:
     sh=OxmlElement('w:shd');sh.set(qn('w:fill'),'EEEEEE');tcPr.append(sh)
    for par in c.paragraphs:
     par.paragraph_format.space_after=Pt(4)
     for run in par.runs: run.font.size=Pt(11);run.bold=(ri==0)
  doc.add_paragraph('')
  vals=[[para(v,'head') for v in headers]]+[[para(v,'cell') for v in row] for row in rows]
  rt=Table(vals,colWidths=[w*72 for w in widths],repeatRows=1,hAlign='LEFT')
  rt.setStyle(TableStyle([('GRID',(0,0),(-1,-1),.4,colors.HexColor('#D9D9D9')),('BACKGROUND',(0,0),(-1,0),colors.HexColor('#EEEEEE')),('VALIGN',(0,0),(-1,-1),'TOP'),('LEFTPADDING',(0,0),(-1,-1),6),('RIGHTPADDING',(0,0),(-1,-1),6),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
  story.extend([rt,Spacer(1,6)])
doc.core_properties.title='Relatório de finalização do ERP Innomaker'
doc.core_properties.author='Innomaker'
doc.save(OUT/(stem+'.docx'))
def footer(canvas,document):
 canvas.setFont('Times-Roman',10);canvas.drawRightString(540,40,f'Innomaker — 17/12/2026 — {document.page}')
pdfpath=OUT/(stem+'.pdf')
SimpleDocTemplate(str(pdfpath),pagesize=(612,792),rightMargin=72,leftMargin=72,topMargin=60,bottomMargin=60,title='Relatório de finalização do ERP Innomaker',author='Innomaker').build(story,onFirstPage=footer,onLaterPages=footer)
reader=PdfReader(pdfpath)
assert all(p.extract_text().strip() for p in reader.pages)
alltext=' '.join(p.extract_text() for p in reader.pages)
assert all(x in alltext for x in ['17/06/2027','632','635','Pós-venda'.lower()])
render=ROOT/'tmp'/'relatorio-erp-render';render.mkdir(exist_ok=True)
pdf=pdfium.PdfDocument(str(pdfpath))
for i in range(len(pdf)):
 pdf[i].render(scale=1.3).to_pil().save(render/f'pagina-{i+1}.png')
print(f'PDF: {len(reader.pages)} páginas. Word: arquivo reaberto com {len(Document(OUT/(stem+".docx")).paragraphs)} parágrafos e {len(Document(OUT/(stem+".docx")).tables)} tabelas.')
print(OUT)
