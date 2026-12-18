// O histórico aplicado mantém o destaque mesmo quando uma batida foi excluída
// ou movida de data. Pedidos pendentes/recusados não alteraram o ponto.
export function marcarAlteracoesBanco(dias, ajustes) {
  const datas=new Set(),ids=new Set();
  for(const a of ajustes){
    if(a.estado!=='APLICADO')continue;
    for(const i of a.itens?.length?a.itens:[a]){
      if(i.data)datas.add(i.data);
      if(i.antes?.data)datas.add(i.antes.data);
      if(i.batida_id)ids.add(Number(i.batida_id));
    }
  }
  for(const d of dias){
    for(const m of d.marcacoes)m.alterada=Boolean(m.alterada||ids.has(Number(m.id))||/\[Compras ajuste \d+\/\d+\]/i.test(m.nota||''));
    d.alterado=datas.has(d.data)||d.marcacoes.some(m=>m.alterada);
  }
  return dias;
}
