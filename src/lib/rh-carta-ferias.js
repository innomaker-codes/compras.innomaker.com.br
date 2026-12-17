// Carta de férias (decisão de 14/12/2026, modelo ADM-TEMP-2026-010-V2).
// Férias que chegam a APROVADO geram a carta em PDF, com a cara do modelo antigo (logo, faixa verde,
// marca d'água e carimbo), sem assinatura. Vai por e-mail para a pessoa, com o convite de calendário;
// o Gestor e o Diretor da ficha e a conta geral do RH (ADM › Configurações › Regras gerais) recebem só
// o convite. O organizador do convite é a conta geral do RH. Tudo entra na fila de e-mails dentro da
// mesma transação da aprovação.
import PDFDocument from 'pdfkit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enfileirarEmail } from './avisos.js';
import {destinatariosCalendarioRh} from './rh-destinatarios-calendario.js';

const PASTA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'carta-ferias');
const VERDE = '#42A73F';
const TEXTO = '#202124';
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const CHAVE_EMAIL_RH = 'rh_email_geral';

const br = (iso) => iso.split('-').reverse().join('/');
const dataLonga = (iso) => { const [a, m, d] = iso.split('-'); return `${Number(d)} de ${MESES[Number(m) - 1]} de ${a}`; };
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
const somarDia = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
// Data e hora de Brasília (o servidor pode estar em UTC).
const emBrasilia = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(d)).replace(', ', ' às ');
export const hojeEmBrasilia = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

// d: { data (ISO, aprovação final), nome, email, setor, departamento, inicio, fim, solicitadoEm }
export function pdfCartaFerias(d) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 72, bottom: 60, left: 72, right: 72 },
      info: { Title: 'Resposta à Solicitação de Férias', Author: 'Innomaker · Recursos Humanos' } });
    const partes = [];
    doc.on('data', (b) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
    const L = 72;
    const largura = doc.page.width - 144;

    // Marca d'água no centro, faixa verde e logo no topo, como no modelo.
    doc.image(path.join(PASTA, 'marca.png'), (doc.page.width - 451) / 2, (doc.page.height - 397) / 2, { width: 451 });
    doc.rect(0, 28, 400, 9).fill(VERDE);
    doc.image(path.join(PASTA, 'logo.png'), 405, 14, { width: 170 });
    doc.image(path.join(PASTA, 'carimbo.png'), 425, 92, { width: 142 });

    const par = (txt, { negrito = false, cor = TEXTO, tamanho = 11, depois = 10 } = {}) => {
      doc.font(negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamanho).fillColor(cor).text(txt, L, doc.y, { width: largura, align: 'left' });
      doc.moveDown(depois / tamanho);
    };
    const rotulado = (rotulo, valor) => {
      doc.font('Helvetica-Bold').fontSize(11).fillColor(TEXTO).text(`${rotulo} `, L, doc.y, { continued: true, width: largura });
      doc.font('Helvetica').text(valor || '—');
    };

    doc.y = 84;
    par('INNOMAKER\nDEPARTAMENTO DE RECURSOS HUMANOS', { negrito: true, depois: 22 });
    par('Resposta à Solicitação de Férias', { negrito: true, tamanho: 14, depois: 14 });
    par(`Niterói, ${dataLonga(d.data)}`, { depois: 14 });
    rotulado('À:', d.nome);
    rotulado('E-mail:', d.email);
    rotulado('Setor:', d.setor);
    rotulado('Departamento:', d.departamento);
    doc.moveDown(0.9);
    rotulado('De:', 'Departamento de Recursos Humanos');
    doc.moveDown(0.9);
    rotulado('Assunto:', 'Resposta à Solicitação de Férias');
    doc.moveDown(1.2);
    par(`Prezado(a) Sr./Sra. ${d.nome},`);
    par(`Após análise de sua solicitação, informamos que as suas férias foram solicitadas para o período de ${diasEntre(d.inicio, d.fim)} dias consecutivos, com início em ${br(d.inicio)} e término em ${br(d.fim)}.`);
    par('Com base em nossa análise, comunicamos que sua solicitação foi:', { depois: 6 });
    par('Aprovada', { negrito: true, cor: VERDE, tamanho: 13, depois: 4 });
    par('Suas férias estão confirmadas para o período solicitado.', { depois: 14 });
    par('Observações:', { negrito: true, depois: 4 });
    par('Conforme a política interna da Innomaker, a partir de 2025, não haverá interrupção das atividades durante o período de férias universitárias. Caso você esteja em período de férias acadêmicas, suas atividades deverão continuar normalmente.', { depois: 14 });
    rotulado('Data da Solicitação:', emBrasilia(d.solicitadoEm));
    doc.moveDown(1.2);
    par('Em caso de dúvidas ou necessidade de ajustes, estamos à disposição.', { depois: 14 });
    par('Atenciosamente,', { depois: 14 });
    par('Departamento de Recursos Humanos - Innomaker', { negrito: true, depois: 0 });
    doc.end();
  });
}

// Texto de convite (.ics) de dia inteiro, do início ao fim das férias.
const escapar = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Linhas de até 75 octetos, as seguintes começando com espaço (RFC 5545).
function dobrar(linha) {
  const bytes = Buffer.from(linha, 'utf8');
  if (bytes.length <= 75) return linha;
  const saida = [];
  let atual = '';
  for (const ch of linha) {
    if (Buffer.byteLength(atual + ch, 'utf8') > (saida.length ? 74 : 75)) { saida.push(atual); atual = ''; }
    atual += ch;
  }
  saida.push(atual);
  return saida.join('\r\n ');
}
export function conviteFerias({ uid, inicio, fim, resumo, descricao, organizador, participantes, agora = new Date(),periodos=null,cancelado=false }) {
  const stamp = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const utc=(data,hora)=>{
    const alvo=Date.parse(`${data}T${hora}:00Z`);let instante=alvo;
    const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    for(let i=0;i<3;i++)instante-=Date.parse(fmt.format(new Date(instante)).replace(' ','T')+'Z')-alvo;
    return new Date(instante).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  };
  const faixas=[];
  for(const d of periodos||[]){let faixa=null;for(const h of [...d.blocos].sort()){
    const m=Number(h.slice(0,2))*60+Number(h.slice(3));
    if(faixa&&faixa.fim===m)faixa.fim=m+30;else{faixa={data:d.data,inicio:m,fim:m+30};faixas.push(faixa);}
  }}
  const hora=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
  // iTIP exige o mesmo UID em todos os VEVENT de um REQUEST. As faixas são instâncias
  // de uma série explícita (RDATE); RECURRENCE-ID preserva a duração real de cada faixa.
  const eventos=(faixas.length?(cancelado?[faixas[0]]:faixas):[null]).flatMap((f,i)=>[
    'BEGIN:VEVENT',`UID:${uid}`,`DTSTAMP:${stamp}`,
    ...(f&&i===0&&faixas.length>1&&!cancelado?[`RDATE:${faixas.slice(1).map(o=>utc(o.data,hora(o.inicio))).join(',')}`]:[]),
    ...(f&&i>0?[`RECURRENCE-ID:${utc(f.data,hora(f.inicio))}`]:[]),
    ...(f?[`DTSTART:${utc(f.data,hora(f.inicio))}`,`DTEND:${utc(f.data,hora(f.fim))}`]:[`DTSTART;VALUE=DATE:${inicio.replace(/-/g,'')}`,`DTEND;VALUE=DATE:${somarDia(fim).replace(/-/g,'')}`]),
    `SUMMARY:${escapar(resumo)}`,`DESCRIPTION:${escapar(descricao)}`,
    `ORGANIZER;CN=${escapar(organizador.nome)}:mailto:${organizador.email}`,
    ...participantes.map(p=>`ATTENDEE;CN=${escapar(p.nome)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${p.email}`),
    'TRANSP:TRANSPARENT',`STATUS:${cancelado?'CANCELLED':'CONFIRMED'}`,`SEQUENCE:${cancelado?1:0}`,'END:VEVENT',
  ]);
  const linhas = [
    'BEGIN:VCALENDAR', 'PRODID:-//Innomaker//Sistema Integrado//PT', 'VERSION:2.0', 'CALSCALE:GREGORIAN',cancelado?'METHOD:CANCEL':'METHOD:REQUEST',...eventos,'END:VCALENDAR',
  ];
  return `${linhas.map(dobrar).join('\r\n')}\r\n`;
}

// Chamado na aprovação final de férias (p: o pedido, já APROVADO). Põe os e-mails na fila e marca o pedido.
export async function enviarCartaFerias(q, p, { remetente,calendario=null }) {
  if(!calendario)calendario=await destinatariosCalendarioRh(q,{...p,tipo:'FERIAS'},{remetente});
  const f = calendario.funcionario;
  if (!f?.email) return false;
  const data = hojeEmBrasilia();
  const pdf = await pdfCartaFerias({
    data, nome: f.nome, email: f.email, setor: f.setor, departamento: f.departamento, inicio: p.inicio, fim: p.fim, solicitadoEm: p.criado_em,
  });
  const periodo = `${br(p.inicio)} a ${br(p.fim)}`;
  const organizador = calendario.organizador;
  const unicos = calendario.participantes;
  const convite = conviteFerias({
    uid: `ferias-${p.id}@innomaker`, inicio: p.inicio, fim: p.fim, resumo: `Férias: ${f.nome}`,
    descricao: `Férias aprovadas de ${f.nome}${f.departamento ? ` (${f.departamento})` : ''}: ${periodo}.`, organizador, participantes: unicos,
  });
  const primeiro = f.nome.split(' ')[0] || f.nome;
  await enfileirarEmail(q, f.email, `[Innomaker] Férias aprovadas: ${periodo}`,
    `Olá, ${primeiro}.\n\nSuas férias de ${periodo} foram aprovadas. A carta do RH está em anexo e o convite já marca o período na sua agenda.\n\nEste e-mail foi enviado pelo Sistema Integrado Innomaker.`,
    { anexos: [{ nome: `Carta de ferias - ${f.nome}.pdf`, tipo: 'application/pdf', conteudo: pdf }], convite });
  const soConvite = unicos
    .filter((x, i, l) => x.email && x.email.toLowerCase() !== f.email.toLowerCase() && l.findIndex((y) => y.email.toLowerCase() === x.email.toLowerCase()) === i);
  for (const c of soConvite) {
    await enfileirarEmail(q, c.email, `[Innomaker] Férias de ${f.nome}: ${periodo}`,
      `Férias aprovadas de ${f.nome}${f.departamento ? ` (${f.departamento})` : ''}: ${periodo}. O convite marca o período na agenda.\n\nEste e-mail foi enviado pelo Sistema Integrado Innomaker.`,
      { convite });
  }
  await q.query(`update rh_pedidos set carta_em = now(), historico = historico || $2::jsonb where id = $1`,
    [p.id, JSON.stringify([{ quando: new Date().toISOString(), quem: 'Sistema', acao: 'Carta enviada por e-mail' }])]);
  return true;
}
