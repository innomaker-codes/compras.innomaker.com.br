-- Nomes e estrutura dos exemplos, sem importar valores, responsáveis ou projetos.
do $$
declare g record; n text; i integer; prefixo text; grupo_id integer;
begin
  for g in select * from (values
    ('3.10','Receitas operacionais Innomaker','RECEITA','C','RB',array['Venda de projetos','Venda de editais','Venda de serviços']),
    ('3.90','Tributos sobre receitas','DEDUCAO','D','DED',array['PIS','COFINS','ISS']),
    ('4.10','Custos variáveis de projetos','CUSTO','D','CD',array['Custos de projetos','Custos de editais','Custos de serviços']),
    ('4.20','Despesas administrativas','DESPESA','D','DO',array['Telefone e internet','Celular','Aluguel e condomínio','Água','IPTU','Starlink','Café','Outras despesas administrativas']),
    ('4.21','Despesas com pessoal','DESPESA','D','DO',array['Salários de funcionários','Bolsa de estágio','VT e VR','Rescisão','FGTS e DARF','INSS, federação e sindicato','Pró-labore','Plano de saúde','Outras despesas com pessoal']),
    ('4.22','Serviços de terceiros','DESPESA','D','DO',array['Contador','TI','Advogado','Motoboy','Impressão de cartões','Outros serviços de terceiros']),
    ('4.23','Materiais e equipamentos','DESPESA','D','DO',array['Manutenção de equipamentos de informática','Softwares e certificado digital','Materiais de expediente, manutenção e limpeza','Manutenção de veículos, barcos e drones','Outras despesas com materiais']),
    ('4.24','Marketing','DESPESA','D','DO',array['Papelaria','Hospedagem e domínio de site','Mídias e propaganda','Eventos e networking','Outras despesas de marketing']),
    ('4.25','Desenvolvimento empresarial','DESPESA','D','DO',array['Consultoria empresarial','Treinamentos','Outras despesas de desenvolvimento empresarial']),
    ('1.50','Aquisições de bens materiais','ATIVO','D','',array['Equipamentos de informática','Reformas e estrutura','Mobiliário','Barcos, drones e robôs para serviços','Outros bens materiais']),
    ('6.10','Tributos sobre o lucro','IR','D','IR',array['IRPJ','CSLL'])
  ) as x(codigo,nome,tipo,natureza,linha,nomes)
  loop
    prefixo := split_part(g.codigo, '.', 1);
    insert into fin_contas (codigo,nome,tipo,natureza,linha_dre,analitica,semente,pai_id)
      values (g.codigo,g.nome,g.tipo,g.natureza,g.linha,false,true,(select id from fin_contas where codigo = prefixo))
      on conflict (codigo) do nothing;
    select id into grupo_id from fin_contas where codigo = g.codigo;
    i := 0;
    foreach n in array g.nomes loop
      i := i + 1;
      insert into fin_contas (codigo,nome,tipo,natureza,linha_dre,analitica,semente,pai_id)
        values (g.codigo || '.' || lpad(i::text,2,'0'),n,g.tipo,g.natureza,g.linha,true,true,grupo_id)
        on conflict (codigo) do nothing;
    end loop;
  end loop;
end $$;
