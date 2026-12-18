import {h,dataBR} from '../ui.js';

export const duracaoBanco = (min, sinal = false) => {
  if (min == null) return '—';
  const valor = Math.abs(Math.round(min));
  return `${min < 0 ? '−' : sinal && min > 0 ? '+' : ''}${Math.floor(valor/60)}h ${String(valor%60).padStart(2,'0')}m`;
};
const DIAS = ['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
const TIPOS = {FERIAS:'Férias',FOLGA:'Folga',ATESTADO:'Atestado',PROVA:'Dia de prova'};
export const diferencaDiaBanco = (dia) => dia.diferenca_dia === undefined ? dia.saldo : dia.diferenca_dia;
const situacaoDiferenca = (dia, hoje) => dia.apuracao_pendente ? 'Pendente de horário' : dia.data === hoje ? 'Em andamento' : dia.data > hoje ? 'Futuro' : 'Não apurado';
export const observacaoBanco = (dia, hoje) => [
  ...(dia.avisos||[]).map(a=>a.problema),
  dia.feriado && 'Feriado', ...(dia.eventos || []), ...(dia.pedidos || []).map(p=>TIPOS[p] || p),
  dia.dobra && dia.trabalhado > 0 && `Horas em dobro: ${duracaoBanco(dia.creditado)} creditadas`,
  dia.apuracao_pendente && 'Planilha sem vigência: o RH precisa cadastrar o horário. Saldo do dia pendente.',
  dia.alterado && 'Alteração de ponto registrada',
  dia.conta === false && diferencaDiaBanco(dia) != null && 'Histórico para conferência; fora da soma do saldo atual.',
  diferencaDiaBanco(dia) == null && !dia.apuracao_pendente && (dia.data === hoje ? 'Jornada em andamento (não apurada)' : dia.data > hoje ? 'Jornada futura (não apurada)' : 'Antes do início da apuração'),
].filter(Boolean).join(' · ');

// O previsto de hoje existe mesmo antes de fechar a jornada; não altera o saldo apurado.
export function resumoDiasBanco(dias,hoje,inicioBanco) {
  return dias.filter(d=>inicioBanco && d.data<=hoje && d.data>=inicioBanco)
    .reduce((s,d)=>({previsto:s.previsto+d.previsto,trabalhado:s.trabalhado+d.trabalhado,abono:s.abono+d.abono}),{previsto:0,trabalhado:0,abono:0});
}

export function tabelaDiasBanco(linhas, {hoje,abertos=new Set(),pede=false,direto=false,modo='semanal'} = {}) {
  const total = linhas.reduce((s,d)=>s+(diferencaDiaBanco(d) || 0),0);
  return h`<div class="bank-table-scroll" role="region" aria-label="Registros do banco de horas" tabindex="0"><table class="bank-days">
    <thead><tr><th scope="col">Data</th><th scope="col">Dia</th><th scope="col">Previsto</th><th scope="col">Trabalhado</th><th scope="col">Abono</th><th scope="col">Diferença do dia</th><th scope="col">Observação</th><th scope="col">Registros</th></tr></thead>
    ${linhas.map(d=>h`<tbody data-dia-banco="${d.data}"><tr class="bank-day-row${d.alterado?' bank-row-alterada':''}">
      <td><button type="button" class="bank-day-toggle" data-acao="expandirDia" data-id="${d.data}" aria-expanded="${String(abertos.has(d.data))}" aria-controls="batidas-${d.data}"><span class="bank-chevron" aria-hidden="true">▸</span>${dataBR(d.data)}</button></td>
      <td>${DIAS[new Date(`${d.data}T00:00:00Z`).getUTCDay()]}</td><td>${duracaoBanco(d.previsto)}</td><td>${duracaoBanco(d.trabalhado)}</td><td>${duracaoBanco(d.abono)}</td>
      <td class="${diferencaDiaBanco(d) < 0 ? 'neg' : ''}">${diferencaDiaBanco(d) == null ? h`<span class="sub" title="${observacaoBanco(d,hoje)}">${situacaoDiferenca(d,hoje)}</span>` : duracaoBanco(diferencaDiaBanco(d))}</td><td class="bank-observation">${observacaoBanco(d,hoje) || '—'}</td><td>${d.marcacoes.length} batida(s)</td>
    </tr><tr class="bank-day-detail" id="batidas-${d.data}" ${abertos.has(d.data) ? '' : 'hidden'}><td colspan="8">
      <div class="bank-records"><table aria-label="Batidas de ${dataBR(d.data)}"><thead><tr><th scope="col">Hora</th><th scope="col">Tipo</th><th scope="col">Observação</th><th scope="col">Origem</th><th scope="col">Totem</th><th scope="col">Ações</th></tr></thead>
        <tbody>${d.marcacoes.length ? d.marcacoes.map(m=>h`<tr class="${m.alterada?'bank-row-alterada':''}"><td>${m.hora}</td><td>${m.tipo === 'ENTRADA' ? 'Entrada' : 'Saída'}</td><td>${m.nota || '—'}${m.alterada?h`<span class="sub">Alteração registrada</span>`:''}</td><td>PontoFácil${m.manual ? ' · manual' : ' · QR'}</td><td>—</td><td>${pede ? h`<div class="acoes"><button type="button" class="btn btn-pequeno" data-acao="pedirAjuste" data-id="${d.data}|ALTERAR:${m.id}">Corrigir</button><button type="button" class="btn btn-pequeno" data-acao="pedirAjuste" data-id="${d.data}|EXCLUIR:${m.id}">${direto ? 'Excluir' : 'Pedir exclusão'}</button></div>` : '—'}</td></tr>`) : h`<tr><td colspan="6" class="bank-empty">Nenhuma batida neste dia.</td></tr>`}</tbody></table></div>
      ${pede && d.data <= hoje ? h`<button type="button" class="btn btn-pequeno bank-add" data-acao="pedirAjuste" data-id="${d.data}"><span aria-hidden="true">＋</span> Incluir batida</button>` : ''}
    </td></tr></tbody>`)}
    ${!linhas.length ? h`<tbody><tr><td colspan="8" class="bank-empty">Nenhum dia encontrado neste período.</td></tr></tbody>` : ''}
    <tfoot><tr><th colspan="5" scope="row">Total da diferença dos dias ${modo === 'semanal' ? 'da semana' : modo === 'mensal' ? 'do mês' : 'do período'}</th><td>${duracaoBanco(total)}</td><td colspan="2">${linhas.length} dia(s) exibido(s)</td></tr></tfoot>
  </table></div>`;
}
