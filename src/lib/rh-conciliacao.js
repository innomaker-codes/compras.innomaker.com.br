const normal=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const cpfChave=s=>String(s||'').replace(/\D/g,'');

// Identificadores divergentes continuam sendo conflito: nunca escolhe um usuário nem funde contas por suposição.
export function candidatosImportacaoRh(existentes,pessoa,cpf) {
  const diretos=existentes.map(u=>({...u,correspondencias:[
    normal(u.email)===normal(pessoa.email) && 'email',
    u.matricula && u.matricula===pessoa.matricula && 'matricula',
    cpfChave(cpf) && cpfChave(u.cpf)===cpfChave(cpf) && 'CPF',
  ].filter(Boolean)})).filter(u=>u.correspondencias.length);
  return diretos.length ? diretos : existentes.filter(u=>normal(u.nome)===normal(pessoa.nome)).map(u=>({...u,correspondencias:['nome']}));
}

export function descreverConflitoRh(matricula,candidatos) {
  const detalhes=candidatos.map(u=>`ID ${u.id}: ${u.nome} <${u.email}> (${u.correspondencias.join(', ')}; ${u.excluido ? 'excluido' : u.ativo ? 'ativo' : 'inativo'})`).join('; ');
  return `Matrícula ${matricula}: mais de um cadastro corresponde à pessoa. Candidatos: ${detalhes}. Confira o vínculo antes de importar; nenhuma conta foi unificada.`;
}
