import { createHash } from 'node:crypto';
import { lerCpf } from '../routes/rh.js';
import { hojeISO } from '../lib/http.js';
import { candidatosImportacaoRh,descreverConflitoRh } from '../lib/rh-conciliacao.js';

const normal = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export async function importarRh(db, carga, { aplicar = false } = {}) {
  if (carga.versao !== 1 || !Array.isArray(carga.funcionarios) || !carga.funcionarios.length || carga.pendencias?.length) throw new Error('Prepare e resolva as pendências da carga antes de importar.');
  const digest = createHash('sha256').update(JSON.stringify(carga)).digest('hex');
  return db.tx(async (q) => {
    const repetida = (await q.query('select resumo from rh_importacoes where digest = $1', [digest])).rows[0];
    if (repetida) return { ...repetida.resumo, repetida:true, aplicado:true };
    const existentes = (await q.query(`select u.id, u.email, u.nome, u.excluido, u.ativo, f.matricula,
      x.cpf from usuarios u left join rh_funcionarios f on f.usuario_id=u.id left join rh_fichas x on x.usuario_id=u.id`)).rows;
    const vistos = new Set();
    const plano = carga.funcionarios.map((f) => {
      if (normal(f.situacao) !== 'ativo' || !['CLT','ESTAGIO','BOLSISTA','PJ'].includes(f.vinculo_sugerido)) throw new Error(`Matrícula ${f.matricula}: situação ou vínculo inválido.`);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email) || !f.admissao || !f.efetivacao) throw new Error(`Matrícula ${f.matricula}: confira e-mail e datas.`);
      const cpf = lerCpf(f.cpf);
      const todosCandidatos = candidatosImportacaoRh(existentes,f,cpf);
      // Cadastro legado desativado (e-mail @legado.invalid, criado na migração) não disputa com um cadastro ativo.
      // Se sobrar mais de um candidato válido, a importação continua parando para conferência manual.
      const legadoInativo = (c) => (c.excluido || !c.ativo) && /@legado\.invalid$/i.test(String(c.email || ''));
      const candidatos = todosCandidatos.some((c) => !legadoInativo(c)) ? todosCandidatos.filter((c) => !legadoInativo(c)) : todosCandidatos;
      if (candidatos.length>1) throw new Error(descreverConflitoRh(f.matricula,candidatos));
      const atual = candidatos[0];
      if (atual && (atual.excluido || !atual.ativo)) throw new Error(`Matrícula ${f.matricula}: cadastro de destino está desativado; não será reativado pela importação.`);
      if (atual?.cpf && cpf && atual.cpf!==cpf) throw new Error(`Matrícula ${f.matricula}: CPF diverge do cadastro de destino.`);
      const chave = atual ? `id:${atual.id}` : `email:${normal(f.email)}`;
      if (vistos.has(chave)) throw new Error('Duas linhas da carga correspondem à mesma pessoa.');
      vistos.add(chave);
      return { f, cpf, atual };
    });
    const resumo = { total:plano.length, novos:plano.filter(p=>!p.atual).length, existentes:plano.filter(p=>p.atual).length,
      inativos_ignorados:carga.resumo.inativos_ignorados, aplicado:aplicar, repetida:false };
    if (!aplicar) return resumo;
    for (const { f, cpf, atual } of plano) {
      // Não altera grupos, permissões, credenciais nem vínculos do ponto de usuários existentes.
      const uid = atual?.id || (await q.query('insert into usuarios (email,nome,permissoes,grupos) values ($1,$2,\'{}\',\'{}\') returning id', [f.email,f.nome])).rows[0].id;
      await q.query(`insert into rh_funcionarios (usuario_id,matricula,cargo,setor,departamento,vinculo,admissao,banco_inicio,efetivacao)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (usuario_id) do update set
        matricula=excluded.matricula, cargo=excluded.cargo, setor=excluded.setor, departamento=excluded.departamento,
        vinculo=excluded.vinculo, admissao=excluded.admissao, banco_inicio=excluded.banco_inicio, efetivacao=excluded.efetivacao,
        atualizado_em=now(), versao=rh_funcionarios.versao+1`,
      [uid,f.matricula,f.dados.funcao || '',f.setor,f.departamento,f.vinculo_sugerido,f.admissao,f.banco_inicio,f.efetivacao]);
      const dados = Object.fromEntries(Object.entries(f.dados).filter(([,v])=>v!==null && v!==''));
      dados.sexo = f.origem[4];
      await q.query(`insert into rh_fichas (usuario_id,cpf,dados) values ($1,$2,$3)
        on conflict (usuario_id) do update set cpf=case when excluded.cpf<>'' then excluded.cpf else rh_fichas.cpf end,
        dados=rh_fichas.dados || excluded.dados, atualizado_em=now(), versao=rh_fichas.versao+1`, [uid,cpf,JSON.stringify(dados)]);
      for (const [tipo,nome] of [['CARGO',f.dados.funcao],['SETOR',f.setor],['DEPARTAMENTO',f.departamento]]) if (nome) {
        await q.query(`insert into rh_estrutura (tipo,nome) select $1,$2 where not exists (select 1 from rh_estrutura where tipo=$1 and lower(nome)=lower($2))`, [tipo,nome]);
      }
      // O CSV traz o salário atual, sem histórico de vigências. Não cria um salário retroativo.
      if (f.salario>0 && !(await q.query('select 1 from rh_salarios where usuario_id=$1 limit 1',[uid])).rows.length) {
        await q.query(`insert into rh_salarios (usuario_id,salario,inicio,observacao) values ($1,$2,$3,$4)`, [uid,f.salario,hojeISO(),'Salário atual do CSV oficial; histórico anterior não fornecido.']);
      }
      await q.query(`insert into auditoria (entidade,entidade_id,acao,motivo,depois) values ('rh_funcionario',$1,'IMPORTAR','CSV oficial: somente ativos',$2)`, [String(uid),JSON.stringify({matricula:f.matricula,fonte:digest})]);
    }
    await q.query('insert into rh_importacoes (digest,resumo,origem) values ($1,$2,$3)', [digest,JSON.stringify(resumo),JSON.stringify(carga)]);
    return resumo;
  });
}
