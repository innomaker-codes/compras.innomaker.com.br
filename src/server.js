// Sistema Integrado Innomaker — servidor.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config, producao, modoDev, modoAuthelia } from './config.js';
import { obterBanco } from './db/index.js';
import { migrar } from './db/migrate.js';
import { rotasFinControles } from './routes/fin-controles.js';
import { autenticar, urlSairAuthelia } from './lib/auth.js';
import { HttpError } from './lib/http.js';
import { iniciarTempoReal } from './lib/realtime.js';
import { rotasMe, rotasDev } from './routes/me.js';
import { rotasCentros } from './routes/centros.js';
import { rotasLocais, rotasListas } from './routes/simples.js';
import { rotasFornecedores } from './routes/fornecedores.js';
import { rotasUsuarios, rotasConfig, rotasAuditoria, rotasHistorico } from './routes/adm.js';
import { rotasMateriais } from './routes/materiais.js';
import { rotasCotacoesLista } from './routes/cotacoesLista.js';
import { rotasPedidos } from './routes/pedidos.js';
import { rotasCompras } from './routes/compras.js';
import { rotasFinanceiro } from './routes/financeiro.js';
import { rotasEstoque } from './routes/estoque.js';
import { rotasEmprestimos } from './routes/emprestimos.js';
import { rotasDocumentos } from './routes/documentos.js';
import { rotasPainel } from './routes/painel.js';
import { rotasImportacoes } from './routes/importacoes.js';
import { rotasManutencao } from './routes/manutencao.js';
import { rotasFaq } from './routes/faq.js';
import { rotasCalendario } from './routes/calendario.js';
import { rotasCalendarioMudancas } from './routes/calendario-mudancas.js';
import { rotasHistoricoAprovacoes } from './routes/aprovacoes-historico.js';
import { rotasFin } from './routes/fin.js';
import { rotasFinConfig } from './routes/fin-config.js';
import { rotasFinAcertos } from './routes/fin-acertos.js';
import { rotasFinBancos } from './routes/fin-bancos.js';
import { rotasFinPlanejamento } from './routes/fin-planejamento.js';
import { rotasFinCobranca } from './routes/fin-cobranca.js';
import { rotasFinRelatorios } from './routes/fin-relatorios.js';
import { rotasFinIntegracoes } from './routes/fin-integracoes.js';
import { rotasEngenharia } from './routes/engenharia.js';
import { rotasFinHH } from './routes/fin-hh.js';
import { rotasRH } from './routes/rh.js';
import {rotasRHGestao} from './routes/rh-gestao.js';
import { rotasRHCentral } from './routes/rh-central.js';
import { rotasTarefas } from './routes/tarefas.js';
import { rotasEquipe } from './routes/equipe.js';
import { iniciarRotinas } from './lib/rotinas.js';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function criarServidor() {
  await migrar({ silencioso: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'upgrade-insecure-requests': producao ? [] : null,
      },
    },
    strictTransportSecurity: producao,
  }));

  app.use('/api', rateLimit({
    windowMs: 60 * 1000,
    limit: 600,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { erro: 'Muitas requisições em pouco tempo. Aguarde um minuto.' },
  }));

  // Envio de anexos: no máximo 60 arquivos a cada 10 minutos por endereço (protege o disco).
  app.use('/api/documentos', rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 60,
    skip: (req) => req.method !== 'POST',
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { erro: 'Muitos anexos enviados em pouco tempo. Aguarde alguns minutos.' },
  }));

  // Anexos chegam em base64 dentro do JSON (até 10 MB de arquivo).
  app.use('/api/documentos/plano-estudo', express.json({ limit: '17mb' }));
  app.use('/api/documentos', express.json({ limit: '15mb' }));
  app.use('/api/fin/extratos', express.json({ limit: '3mb' }));
  // Importação da lista de materiais por planilha (até 2000 linhas).
  app.use(/^\/api\/projetos\/\d+\/materiais\/importar$/, express.json({ limit: '5mb' }));
  // Arquivo XML do MS Project (cronograma importado).
  app.use(/^\/api\/eng\/projetos\/\d+\/msproject$/, express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '1mb' }));

  // Gravações só por JSON e vindas do próprio site (impede que outro site faça ações em nome da pessoa).
  app.use('/api', (req, _res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      if (!req.is('application/json')) throw new HttpError(415, 'Envie os dados em JSON.');
      const origem = req.get('origin');
      if (origem) {
        let host = '';
        try { host = new URL(origem).host; } catch { /* inválido */ }
        if (host !== req.get('host')) throw new HttpError(403, 'Origem da requisição não permitida.');
      }
    }
    next();
  });

  app.get('/healthz', async (_req, res) => {
    const db = await obterBanco();
    await db.query('select 1');
    res.json({ ok: true });
  });

  // Sair: encerra a sessão no Authelia (vale para todos os sites *.innomaker.com.br).
  app.get('/sair', (_req, res) => {
    if (!modoAuthelia) return res.redirect('/');
    res.redirect(urlSairAuthelia());
  });

  // Telas (HTML, JS e CSS): o navegador sempre confere com o servidor (resposta 304 rápida se nada
  // mudou), então uma versão nova aparece logo depois do deploy. Imagens e fontes ficam 1 hora em cache.
  // Leitura dos planos de estudo no navegador, com biblioteca e worker da mesma versão e origem.
  app.get('/vendor/pdfjs/:arquivo',(req,res)=>{
    if(!['pdf.min.mjs','pdf.worker.min.mjs'].includes(req.params.arquivo))return res.sendStatus(404);
    res.setHeader('Cache-Control','no-cache');
    res.sendFile(path.join(raiz,'node_modules/pdfjs-dist/build',req.params.arquivo));
  });
  app.use(express.static(path.join(raiz, 'public'), {
    index: 'index.html',
    maxAge: producao ? '1h' : 0,
    setHeaders: (res, arquivo) => {
      if (/\.(html|js|mjs|css)$/i.test(arquivo)) res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  app.use('/api/dev', rotasDev);

  const api = express.Router();
  api.use(autenticar);
  api.use(rotasMe);
  api.use('/centros', rotasCentros);
  api.use('/locais', rotasLocais);
  api.use('/listas', rotasListas);
  api.use('/fornecedores', rotasFornecedores);
  api.use('/usuarios', rotasUsuarios);
  api.use('/configuracoes', rotasConfig);
  api.use('/auditoria', rotasAuditoria);
  api.use('/historico', rotasHistorico);
  api.use('/importacoes-sc', rotasImportacoes);
  api.use(rotasMateriais);
  api.use(rotasEquipe);
  api.use(rotasCotacoesLista);
  api.use(rotasPedidos);
  api.use(rotasHistoricoAprovacoes);
  api.use(rotasCompras);
  api.use(rotasFinanceiro);
  api.use(rotasEstoque);
  api.use(rotasEmprestimos);
  api.use(rotasDocumentos);
  api.use(rotasPainel);
  api.use(rotasManutencao);
  api.use(rotasFaq);
  api.use(rotasCalendario);
  api.use(rotasCalendarioMudancas);
  api.use(rotasFin);
  api.use(rotasFinConfig);
  api.use(rotasFinAcertos);
  api.use(rotasFinBancos);
  api.use(rotasFinPlanejamento);
  api.use(rotasFinControles);
  api.use(rotasFinCobranca);
  api.use(rotasFinRelatorios);
  api.use(rotasFinIntegracoes);
  api.use(rotasFinHH);
  api.use(rotasEngenharia);
  api.use(rotasRH);
  api.use(rotasRHGestao);
  api.use(rotasRHCentral);
  api.use(rotasTarefas);
  api.use((_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));
  app.use('/api', api);

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ erro: err.message, ...err.extra });
    if (err.code === 'P0001' && /^(A conciliação desta conta está fechada|Este movimento foi conciliado)/.test(err.message)) {
      return res.status(409).json({ erro: err.message });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'Dados enviados em formato inválido.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ erro: 'Dados grandes demais.' });
    if (err.code === '23505') return res.status(409).json({ erro: 'Já existe um registro com esses dados.' });
    console.error(err);
    res.status(500).json({ erro: 'Erro interno. Tente de novo; se continuar, avise o administrador.' });
  });

  const server = http.createServer(app);
  iniciarTempoReal(server);
  return { app, server };
}

export async function iniciar() {
  const { server } = await criarServidor();
  server.listen(config.porta, config.host, () => {
    console.log(`Sistema Innomaker em http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.porta}`);
    console.log(`Banco: ${config.banco.driver}${config.banco.driver === 'pglite' ? ` (${config.banco.pastaPglite})` : ''}`);
    if (modoDev) console.log('Modo de TESTE: a pessoa é escolhida no topo da tela (sem Authelia).');
    if (modoAuthelia) console.log(`Login: Authelia ${config.authelia.url} (consulta em ${config.authelia.urlInterna})`);
  });
  if (config.rotinas) iniciarRotinas();
  const encerrar = async () => {
    server.close();
    try { await (await obterBanco()).fechar(); } catch { /* já fechado */ }
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  iniciar().catch((e) => {
    console.error('Falha ao iniciar:', e.message);
    process.exit(1);
  });
}
