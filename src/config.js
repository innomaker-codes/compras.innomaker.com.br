// Configuração lida das variáveis de ambiente (arquivo .env).
const env = process.env;

const lista = (v) => String(v || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

// Os .env existentes no servidor não mudam com o código. Atualiza os nomes padrão
// anteriores à renomeação, preservando nomes personalizados de outros ambientes.
const grupo = (valor, atual, antigo = '') => {
  const nome = String(valor || '').trim();
  return !nome || nome.toLowerCase() === antigo.toLowerCase() ? atual : nome;
};

export const config = {
  ambiente: env.NODE_ENV || 'development',
  porta: Number(env.PORT || 3000),
  host: env.HOST || '127.0.0.1',
  // 'authelia' = produção (como o vagas): o próprio app consulta o Authelia com o cookie de sessão.
  // 'proxy'    = produção atrás de um middleware do Authelia, que repassa Remote-* pelo proxy.
  // 'dev'      = teste no computador: escolhe-se a pessoa num seletor na tela.
  modoLogin: env.AUTH_MODE || 'proxy',
  emailsAdm: lista(env.ADMIN_EMAILS),
  segredoProxy: env.PROXY_SHARED_SECRET || '',
  authelia: {
    // Endereço público: para onde o navegador vai para fazer login e sair.
    url: (env.AUTHELIA_URL || 'https://auth.innomaker.com.br').replace(/\/+$/, ''),
    // Endereço que o servidor usa para consultar a sessão. No Docker, o ideal é a rede interna
    // (ex.: http://authelia:9091), porque o servidor nem sempre alcança o próprio endereço público.
    urlInterna: (env.AUTHELIA_URL_INTERNA || env.AUTHELIA_URL || 'https://auth.innomaker.com.br').replace(/\/+$/, ''),
    caminho: env.AUTHELIA_AUTHZ_PATH || '/api/authz/auth-request',
    cookie: env.AUTHELIA_COOKIE || 'authelia_session',
  },
  emailPadraoDev: (env.DEV_EMAIL || '').toLowerCase(),
  // Grupos do Authelia (lldap) que liberam as áreas. Os nomes podem ser trocados no .env.
  grupos: {
    funcionarios: grupo(env.GRUPO_FUNCIONARIOS, 'Grupo_Funcionarios', 'funcionarios'),
    admin: grupo(env.GRUPO_ADMIN, 'sac_admin'),
    financeiro: grupo(env.GRUPO_FINANCEIRO, 'Grupo_Financeiro', 'Compras_Financeiro'),
    suprimentos: grupo(env.GRUPO_SUPRIMENTOS, 'Grupo_Suprimentos', 'Compras_Suprimentos'),
    consulta: grupo(env.GRUPO_CONSULTA, 'Grupo_Consulta', 'Compras_Consulta'),
    // Gestão de manutenção: triagem, planos, ativos e indicadores.
    // Qualquer funcionário pode receber e atender uma OM, sem este grupo.
    manutencao: grupo(env.GRUPO_MANUTENCAO, 'Grupo_Manutencao', 'Compras_Manutencao'),
    // Engenharia: edita o cronograma e as tarefas de todos os projetos (o Gerente e o Diretor editam os seus).
    engenharia: grupo(env.GRUPO_ENGENHARIA, 'Grupo_Engenharia', 'Compras_Engenharia'),
    // RH: vê e altera o RH de todos (funcionários, salário, ponto, banco de horas, pedidos e folha).
    rh: grupo(env.GRUPO_RH, 'Grupo_RH', 'RH'),
  },
  // Endereço público do site, usado nos links dos e-mails.
  urlBase: (env.URL_BASE || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  // Pasta dos anexos (comprovantes, notas fiscais). Fica fora da pasta public.
  pastaAnexos: env.ANEXOS_DIR || './data/anexos',
  // E-mail por SMTP (Gmail com senha de app). Sem SMTP_HOST, os e-mails ficam só registrados (modo simulado).
  smtp: {
    host: env.SMTP_HOST || '',
    porta: Number(env.SMTP_PORT || 465),
    usuario: env.SMTP_USER || '',
    senha: env.SMTP_PASS || '',
    remetente: env.SMTP_FROM || env.SMTP_USER || '',
  },
  // Ponto: as batidas vêm do PontoFácil (o totem com QR). Sem endereço, usuário e senha, a integração fica
  // desligada (o RH vê o aviso). A senha fica só no .env do servidor, nunca no repositório.
  ponto: {
    url: (env.PONTO_URL || '').replace(/\/+$/, ''),
    usuario: env.PONTO_USUARIO || '',
    senha: env.PONTO_SENHA || '',
    minutos: Math.max(5, Number(env.PONTO_MINUTOS || 10)),
  },
  // Rotinas agendadas (fila de e-mails, lembretes). Desligadas nos testes automáticos.
  rotinas: env.ROTINAS !== 'off',
  banco: {
    driver: env.DB_DRIVER || (env.DATABASE_URL ? 'postgres' : 'pglite'),
    url: env.DATABASE_URL || '',
    pastaPglite: env.PGLITE_DIR || './data/pglite',
  },
};

export const producao = config.ambiente === 'production';
export const modoDev = config.modoLogin === 'dev';
export const modoAuthelia = config.modoLogin === 'authelia';

if (!['proxy', 'dev', 'authelia'].includes(config.modoLogin)) {
  throw new Error('AUTH_MODE deve ser "authelia", "proxy" ou "dev".');
}
if (producao && modoDev) {
  throw new Error('AUTH_MODE=dev não pode ser usado em produção. Use AUTH_MODE=authelia.');
}

// Em produção, recusa iniciar com configuração faltando ou ainda com o texto do exemplo.
if (producao) {
  const problemas = [];
  const vazio = (v) => !v || /TROQUE/i.test(v);
  if (vazio(env.DATABASE_URL)) problemas.push('DATABASE_URL (senha do banco)');
  // No modo proxy, o segredo garante que os cabeçalhos Remote-* vieram mesmo do proxy.
  // No modo authelia, os cabeçalhos do navegador são ignorados e o segredo não é usado.
  if (!modoAuthelia) {
    if (vazio(config.segredoProxy)) problemas.push('PROXY_SHARED_SECRET (segredo do proxy)');
    else if (config.segredoProxy.length < 32) problemas.push('PROXY_SHARED_SECRET muito curto (use openssl rand -hex 32)');
  }
  if (modoAuthelia && !/^https?:\/\//.test(config.authelia.url)) problemas.push('AUTHELIA_URL (ex.: https://auth.innomaker.com.br)');
  if (!env.URL_BASE || /localhost/.test(env.URL_BASE)) problemas.push('URL_BASE (endereço público do site)');
  if (config.smtp.host && vazio(config.smtp.senha)) problemas.push('SMTP_PASS (senha de app do Gmail) ou deixe SMTP_HOST vazio');
  if (problemas.length) {
    console.error(['', 'Configuração de produção incompleta no .env.producao:', ...problemas.map((p) => `  - ${p}`), ''].join('\n'));
    process.exit(1);
  }
}
