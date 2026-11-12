import { estado, api, h, cabecalho, numeros, tabela, abas, aoClicar, aoDigitar, painel, dataHora } from '../ui.js';
const nomes={pedidos:'Pedidos',pedido_itens:'Itens',cotacoes:'Cotações',compras:'Compras',reembolsos:'Reembolsos',pagamentos:'Quitações',recebimentos:'Recebimentos',fornecedores:'Fornecedores'};
export const importacoes={
  titulo:'Importações',ver:()=>estado.usuario.adm,
  async montar(el){
    const cargas=await api('/api/importacoes-sc');
    let aba='pendencias',linhas=[],inicio=0,busca='';
    const carga=cargas[0];
    el.innerHTML=h`${cabecalho('Importações','Histórico migrado e informações ausentes na origem.')}${!carga?h`<p class="vazio">Nenhuma importação registrada.</p>`:h`<p>${carga.arquivo} · importado em ${dataHora(carga.aplicado_em)}</p><div data-kpis></div><div data-abas></div><div class="filtros"><label>Buscar no histórico<input type="search" data-filtro="busca" placeholder="Código, nome ou informação"></label></div><div data-lista></div><div class="acoes"><button class="btn" data-acao="anterior">Anterior</button><button class="btn" data-acao="proxima">Próxima</button></div>`}`.toString();
    if(!carga)return;
    el.querySelector('[data-kpis]').innerHTML=numeros(Object.entries(carga.resumo.registros||{}).filter(([k])=>nomes[k]).map(([k,v])=>[nomes[k],String(v)])).toString();
    const carregar=async()=>{
      linhas=await api(`/api/importacoes-sc/${carga.sha256}/${aba}?inicio=${inicio}&q=${encodeURIComponent(busca)}`);
      el.querySelector('[data-abas]').innerHTML=abas([['pendencias','Informações a conferir'],['historico','Arquivo da origem']],aba).toString();
      el.querySelector('[data-lista]').innerHTML=tabela({linhas,vazio:'Nenhum registro nesta consulta.',colunas:aba==='pendencias'?[
        {titulo:'Registro',valor:r=>r.chave},{titulo:'Informação a conferir',valor:r=>r.motivo},
      ]:[{titulo:'Origem',valor:r=>r.colecao},{titulo:'Identificador',valor:r=>r.chave},{titulo:'',valor:r=>h`<button class="btn btn-pequeno" data-acao="detalhe" data-id="${linhas.indexOf(r)}">Ver dados</button>`}]}).toString();
    };
    aoDigitar(el,async(c,v)=>{if(c==='busca'){busca=v;inicio=0;await carregar();}},350);
    aoClicar(el,{aba:async id=>{aba=id;inicio=0;await carregar();},anterior:async()=>{inicio=Math.max(0,inicio-(aba==='historico'?50:100));await carregar();},proxima:async()=>{if(linhas.length===(aba==='historico'?50:100)){inicio+=linhas.length;await carregar();}},detalhe:id=>{const r=linhas[Number(id)];if(r)painel({titulo:`${r.colecao} · ${r.chave}`,corpo:h`<pre class="historico-json">${JSON.stringify(r.dados,null,2)}</pre>`});}});
    await carregar();
  },
};
