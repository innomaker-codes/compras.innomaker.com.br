// Anexos: comprovantes, notas fiscais, boletos e propostas.
// O arquivo vai para uma pasta do servidor (fora da pasta pública). O tipo real é conferido
// pelos primeiros bytes, não pela extensão. O download só sai para quem pode ver o registro.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { pode } from '../lib/auth.js';
import { cuidaDoCentro } from '../lib/regras.js';
import { config } from '../config.js';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, opcao, erro } from '../lib/http.js';
import {ehDocx} from '../lib/documento-docx.js';
import {podeSolicitarPor} from '../lib/rh-solicitante.js';
import {nomePlanoRh} from '../lib/rh-cadastro.js';

export const rotasDocumentos = Router();

const MAX = 10 * 1024 * 1024;
const TIPOS = ['NFE', 'COMPROVANTE', 'BOLETO', 'PROPOSTA', 'FOTO', 'OUTRO'];

function tipoReal(buf) {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  const inicio = buf.subarray(0, 200).toString('utf8').replace(/^﻿/, '').trimStart();
  if (inicio.startsWith('<?xml') || inicio.startsWith('<nfeProc') || inicio.startsWith('<NFe')) return { mime: 'application/xml', ext: 'xml' };
  return null;
}

rotasDocumentos.post(['/documentos','/documentos/plano-estudo','/documentos/solicitacao-rh','/documentos/credito-rh'], mutacao(async ({ q, user }, req) => {
  const planoEstudo=req.path==='/documentos/plano-estudo';
  const solicitacaoRh=req.path==='/documentos/solicitacao-rh';
  const creditoRh=req.path==='/documentos/credito-rh';
  let nomeFuncionarioPlano='';
  if(creditoRh&&!pode(user,'rh'))throw erro(403,'Somente RH e Admin podem enviar comprovantes de crédito.');
  if(solicitacaoRh&&!podeSolicitarPor(user,id(req.body.usuario_id,'Funcionário')))throw erro(403,'Você só pode enviar comprovante para a sua solicitação.');
  if(solicitacaoRh&&!(await q.query('select 1 from usuarios where id=$1 and ativo and not excluido',[id(req.body.usuario_id)])).rows.length)throw erro(400,'Selecione um funcionário ativo.');
  if(planoEstudo){
    const usuarioId=id(req.body.usuario_id,'Funcionário');
    const f=(await q.query("select f.gestor_id,f.diretor_id,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id where f.usuario_id=$1",[usuarioId])).rows[0];
    if(!f)throw erro(404,'Funcionário não encontrado.');
    if(!pode(user,'rh'))throw erro(403,'Só o RH anexa o plano de estudo.');
    nomeFuncionarioPlano=f.nome;
  }
  const tipo = opcao(req.body.tipo, TIPOS, 'Tipo de documento');
  let nome = texto(req.body.nome, 'Nome do arquivo', { max: 200, obrigatorio: true }).replace(/[\\/:*?"<>|]/g, '_');
  if(planoEstudo)nome=nomePlanoRh(texto(req.body.nome_plano,'Nome do plano',{max:80}),nome,nomeFuncionarioPlano);
  const b64 = String(req.body.conteudo || '');
  if (!b64) throw erro(400, 'Arquivo vazio.');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw erro(400, 'Arquivo vazio.');
  if (buf.length > (planoEstudo ? 12*1024*1024 : MAX)) throw erro(413, `Arquivo maior que ${planoEstudo ? 12 : 10} MB.`);
  const real = (solicitacaoRh||creditoRh)&&ehDocx(buf) ? {mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',ext:'docx'} : tipoReal(buf);
  if(solicitacaoRh&&!['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(real?.mime))throw erro(400,'Envie PDF, JPG, PNG ou DOCX como comprovante.');
  if(creditoRh&&!['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(real?.mime))throw erro(400,'Envie PDF, JPG, PNG ou DOCX como comprovante.');
  if(planoEstudo && real?.mime!=='application/pdf')throw erro(400,'O plano de estudo precisa ser um PDF.');
  if (!real) throw erro(400, 'Tipo de arquivo não aceito. Envie PDF, imagem (JPG, PNG, WEBP) ou XML da nota fiscal.');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const hoje = new Date().toISOString().slice(0, 7);
  const pasta = path.resolve(config.pastaAnexos, hoje);
  fs.mkdirSync(pasta, { recursive: true });
  const arquivo = `${crypto.randomUUID()}.${real.ext}`;
  fs.writeFileSync(path.join(pasta, arquivo), buf);
  const doc = (await q.query(
    `insert into documentos (tipo, nome, mime, tamanho, caminho, sha256, enviado_por)
     values ($1, $2, $3, $4, $5, $6, $7) returning id, tipo, nome, mime, tamanho`,
    [tipo, nome, real.mime, buf.length, `${hoje}/${arquivo}`, sha, user.id],
  )).rows[0];
  return { status: 201, corpo: doc };
}));

// Confere se a pessoa pode ver o registro ao qual o anexo pertence.
async function podeBaixar(db, user, d) {
  if (user.adm || d.enviado_por === user.id) return true;
  if (!d.entidade) return false;
  if(d.entidade==='rh_credito')return pode(user,'rh')||Boolean((await db.query('select 1 from rh_creditos where documento_id=$1 and usuario_id=$2',[d.id,user.id])).rows[0]);
  if(d.entidade==='rh_ajuste_ponto'){
    if(pode(user,'rh'))return true;
    return Boolean((await db.query(`select 1 from rh_ajustes_ponto a join centros_custo c on c.ativo and c.departamento and c.aprova_ponto_rh
      where a.id=$1 and a.usuario_id<>$2 and coalesce(a.criado_por,a.usuario_id)<>$2 and ($2=c.gerente_id or $2=c.diretor_id)`,[d.entidade_id,user.id])).rows[0]);
  }
  // Um comprovante pode ser compartilhado por despesas de vários reembolsos.
  // Confira todas as referências, inclusive quando o arquivo pertence à compra.
  if (['despesa', 'compra'].includes(d.entidade)) {
    const acesso = (await db.query(
      `select 1 from reembolso_despesas x
        join reembolsos r on r.id = x.reembolso_id
        join centros_custo c on c.id = r.centro_id
        where x.documento_id = $1 and ($2 in (r.solicitante_id, r.favorecido_id, c.gerente_id, c.diretor_id) or c.id = any($3::int[]))
        limit 1`, [d.id, user.id, user.cuida || []],
    )).rows[0];
    if (acesso) return true;
  }
  // Foto de item do inventário: aparece também no catálogo de empréstimos LAVA.
  if (d.entidade === 'estoque') return true;
  if (['compra', 'cotacao'].includes(d.entidade)) {
    if (pode(user, 'suprimentos', 'financeiro', 'consulta')) return true;
    const sql = d.entidade === 'compra'
      ? 'select p.solicitante_id, c.id as centro_id, c.gerente_id, c.diretor_id from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id where co.id = $1'
      : 'select p.solicitante_id, c.id as centro_id, c.gerente_id, c.diretor_id from cotacoes ct join pedido_itens i on i.id = ct.item_id join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id where ct.id = $1';
    const r = (await db.query(sql, [d.entidade_id])).rows[0];
    return Boolean(r && ([r.solicitante_id, r.gerente_id, r.diretor_id].includes(user.id) || cuidaDoCentro(user, r.centro_id)));
  }
  // Comprovante de pedido do RH (atestado, prova): o RH e o Gestor ou Diretor do pedido.
  if (d.entidade === 'rh_pedido') {
    if (pode(user, 'rh')) return true;
    const r = (await db.query('select usuario_id,gestor_id, diretor_id from rh_pedidos where id = $1', [d.entidade_id])).rows[0];
    return Boolean(r && [r.usuario_id,r.gestor_id, r.diretor_id].includes(user.id));
  }
  // PDF do plano de estudo (Planilha de Horas): a pessoa, o RH e o Gestor ou Diretor dela.
  if (d.entidade === 'rh_planilha') {
    if (pode(user, 'rh')) return true;
    const r = (await db.query(
      'select p.usuario_id, f.gestor_id, f.diretor_id from rh_planilhas p join rh_funcionarios f on f.usuario_id = p.usuario_id where p.id = $1', [d.entidade_id],
    )).rows[0];
    return Boolean(r && [r.usuario_id, r.gestor_id, r.diretor_id].includes(user.id));
  }
  if (d.entidade === 'despesa' || d.entidade === 'pagamento') {
    if (pode(user, 'financeiro')) return true;
    const sql = d.entidade === 'despesa'
      ? 'select r.solicitante_id, r.favorecido_id from reembolso_despesas x join reembolsos r on r.id = x.reembolso_id where x.id = $1'
      : 'select r.solicitante_id, r.favorecido_id from pagamentos pg join reembolsos r on r.id = pg.reembolso_id where pg.id = $1';
    const r = (await db.query(sql, [d.entidade_id])).rows[0];
    if (!r && d.entidade === 'pagamento') return pode(user, 'suprimentos');
    // Comprovante de pagamento (dados bancários de quem recebeu): só o favorecido, além do Financeiro.
    if (d.entidade === 'pagamento') return Boolean(r && r.favorecido_id === user.id);
    return Boolean(r && [r.solicitante_id, r.favorecido_id].includes(user.id));
  }
  return false;
}

rotasDocumentos.get('/documentos/:id', async (req, res) => {
  const db = await obterBanco();
  const d = (await db.query('select * from documentos where id = $1 and ativo', [id(req.params.id)])).rows[0];
  if (!d) throw erro(404, 'Anexo não encontrado.');
  if (!(await podeBaixar(db, req.user, d))) throw erro(403, 'Você não tem acesso a este anexo.');
  // Arquivos do histórico continuam no Drive, com a permissão do registro e do próprio Drive.
  if (d.origem_url) {
    const origem = new URL(d.origem_url);
    if (origem.protocol !== 'https:' || origem.hostname !== 'drive.google.com'
      || !/^\/file\/d\/[a-zA-Z0-9_-]+(?:\/|$)/.test(origem.pathname)) throw erro(404, 'Referência de documento inválida.');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.redirect(303, origem.href);
  }
  const base = path.resolve(config.pastaAnexos);
  const caminho = path.resolve(base, d.caminho);
  if (!caminho.startsWith(base + path.sep) || !fs.existsSync(caminho)) throw erro(404, 'Arquivo não encontrado no servidor.');
  res.setHeader('Content-Type', d.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const inline = d.mime.startsWith('image/') || d.mime === 'application/pdf';
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.nome)}`);
  fs.createReadStream(caminho).pipe(res);
});
