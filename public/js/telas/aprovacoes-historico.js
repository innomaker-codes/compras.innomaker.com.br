import { api, h, tabela, dataHora } from '../ui.js';
import { textoPedidoSemId } from './rh-pedido-texto.js';

const ETAPAS = { AGUARDANDO:'Análise',PENDENTE:'Análise',PENDENTE_RH:'RH',PENDENTE_GESTOR:'Gestor',PENDENTE_DIRETOR:'Diretor',AGUARDANDO_GERENTE:'Gerente',AGUARDANDO_DIRETOR:'Diretor' };
const ESTADOS = { AGUARDANDO:'Aguardando decisão',PENDENTE:'Pendente',PENDENTE_RH:'Aguardando RH',PENDENTE_GESTOR:'Aguardando gestor',PENDENTE_DIRETOR:'Aguardando diretor',AGUARDANDO_GERENTE:'Aguardando gerente',AGUARDANDO_DIRETOR:'Aguardando diretor',APROVADO:'Aprovado',APROVADA:'Aprovado',RECUSADO:'Recusado',RECUSADA:'Recusado',APLICADO:'Aplicado',FECHADA:'Fechada',CANCELADO:'Cancelado',CANCELADA:'Cancelado' };
export async function historicoAprovacoes(tipo) {
  const lista = await api(`/api/aprovacoes/historico?tipo=${encodeURIComponent(tipo)}`);
  return tabela({linhas:lista,vazio:'Você ainda não registrou decisões nesta categoria.',colunas:[
    {titulo:'Quando',valor:x=>dataHora(x.data)},
    {titulo:'Item',valor:x=>h`<strong>${textoPedidoSemId(x.item)||'Registro indisponível'}</strong>${x.pessoa?h`<span class="sub">${x.pessoa}</span>`:''}`},
    {titulo:'Minha decisão',valor:x=>h`<span class="selo ${x.decisao==='RECUSADO'?'vermelho':''}">${x.decisao==='RECUSADO'?'Recusado':'Aprovado'}</span>${x.etapa?h`<span class="sub">${ETAPAS[x.etapa]||x.etapa}</span>`:''}`},
    {titulo:'Situação atual',valor:x=>ESTADOS[x.estado]||x.estado||'—'},
    {titulo:'Motivo / observação',valor:x=>textoPedidoSemId(x.motivo)||'—'},
  ]});
}
