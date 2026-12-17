import {chromium} from 'file:///C:/Users/rebec/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const context=await browser.newContext({viewport:{width:1365,height:900}});
await context.addCookies([{name:'dev_email',value:'rebecacarvalho.innomaker@gmail.com',domain:'127.0.0.1',path:'/'}]);
const page=await context.newPage();let erros=[];page.on('pageerror',e=>erros.push(e.message));
await page.goto('http://127.0.0.1:3092/#/planilha-horarios');
await page.locator('[data-totais]').waitFor();
if(await page.locator('[data-pessoa]').count()){
 const pessoas=await page.locator('[data-pessoa] option').evaluateAll(os=>os.map(o=>({id:o.value,nome:o.textContent})));
 await page.locator('[data-pessoa]').selectOption(pessoas.find(p=>p.nome.includes('Gerente de Teste')).id);
}
await page.locator('[data-totais]').getByText('30h00').waitFor();
const nome=await page.locator('.planilha-cabecalho').boundingBox(),resumo=await page.locator('[data-totais]').boundingBox();
console.log(JSON.stringify({nome,resumo,textoResumo:await page.locator('[data-totais]').innerText(),erros}));
await page.screenshot({path:'tmp/planilha-rh-compacta.png',fullPage:false});
await page.goto('http://127.0.0.1:3092/#/rh-pedidos');
await page.locator('[data-pedidos-tabela] table').waitFor();
const texto=await page.locator('#conteudo').innerText();
if(/FER-20261211125127-2355/.test(texto))throw Error('Código visível no pedido');
await page.locator('summary').filter({hasText:'Ver etapas'}).first().click();
if(/FER-20261211125127-2355/.test(await page.locator('#conteudo').innerText()))throw Error('Código visível no histórico');
await page.goto('http://127.0.0.1:3092/#/rh-painel');
await page.getByRole('columnheader',{name:'Saldo atual',exact:true}).waitFor();
await page.getByRole('columnheader',{name:'Saldo do mês',exact:true}).waitFor();
console.log(JSON.stringify({idsOcultos:true,colunasCorretas:true,erros}));
await browser.close();
