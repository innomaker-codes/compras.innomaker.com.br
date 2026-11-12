// Configuração lida das variáveis de ambiente (arquivo .env).
const env = process.env;

const lista = (v) => String(v || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

export const config = {
  ambiente: env.NODE_ENV || 'development',
  porta: Number(env.PORT || 3000),
  host: env.HOST || '127.0.0.1',
  // 'proxy' = produção: a identidade vem do Authelia, repassada pelo proxy.
  // 'dev'   = teste no computador: escolhe-se a pessoa num seletor na tela.
  modoLogin: env.AUTH_MODE || 'proxy',
  emailsAdm: lista(env.ADMIN_EMAILS),
  segredoProxy: env.PROXY_SHARED_SECRET || '',
  emailPadraoDev: (env.DEV_EMAIL || '').toLowerCase(),
  // Grupos do Authelia (lldap) que liberam as áreas. Os nomes podem ser trocados no .env.
  grupos: {
    funcionarios: env.GRUPO_FUNCIONARIOS || 'funcionarios',
    admin: env.GRUPO_ADMIN || 'sac_admin',
    financeiro: env.GRUPO_FINANCEIRO || 'Compras_Financeiro',
    suprimentos: env.GRUPO_SUPRIMENTOS || 'Compras_Suprimentos',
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

if (!['proxy', 'dev'].includes(config.modoLogin)) {
  throw new Error('AUTH_MODE deve ser "proxy" ou "dev".');
}
if (producao && modoDev) {
  throw new Error('AUTH_MODE=dev não pode ser usado em produção. Use AUTH_MODE=proxy.');
}

// Em produção, recusa iniciar com configuração faltando ou ainda com o texto do exemplo.
if (producao) {
  const problemas = [];
  const vazio = (v) => !v || /TROQUE/i.test(v);
  if (vazio(env.DATABASE_URL)) problemas.push('DATABASE_URL (senha do banco)');
  if (vazio(config.segredoProxy)) problemas.push('PROXY_SHARED_SECRET (segredo do proxy)');
  else if (config.segredoProxy.length < 32) problemas.push('PROXY_SHARED_SECRET muito curto (use openssl rand -hex 32)');
  if (!env.URL_BASE || /localhost/.test(env.URL_BASE)) problemas.push('URL_BASE (endereço público do site)');
  if (config.smtp.host && vazio(config.smtp.senha)) problemas.push('SMTP_PASS (senha de app do Gmail) ou deixe SMTP_HOST vazio');
  if (problemas.length) {
    console.error(['', 'Configuração de produção incompleta no .env.producao:', ...problemas.map((p) => `  - ${p}`), ''].join('\n'));
    process.exit(1);
  }
}
