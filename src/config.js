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
