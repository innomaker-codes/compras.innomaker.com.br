// Transporte do PontoFacil: sem dependencia de banco ou configuracao do app.
export function clientePontoFacil({ url, usuario, senha, fetch: buscar = globalThis.fetch, tempoMs = 30000 }) {
  let cookie = '';
  const endereco = (caminho) => `${url}/api${caminho}`;
  const espera = () => (typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(tempoMs) : undefined);

  async function entrar() {
    const r = await buscar(endereco('/login'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username: usuario, password: senha }), signal: espera(),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`O PontoFácil recusou o login (${dados.error || r.status}). Confira PONTO_USUARIO e PONTO_SENHA no .env do servidor.`);
    if (dados.role && dados.role !== 'admin') throw new Error('O usuário do PontoFácil precisa ser administrador para ler e corrigir as batidas.');
    const brutos = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    cookie = brutos.map((c) => String(c).split(';')[0]).join('; ');
    if (!cookie) throw new Error('O PontoFácil não devolveu a sessão do login.');
  }

  async function chamar(metodo, caminho, corpo, deNovo = false) {
    if (!cookie) await entrar();
    let r;
    try {
      r = await buscar(endereco(caminho), {
        method: metodo,
        headers: { Cookie: cookie, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined, signal: espera(),
      });
    } catch (e) {
      throw new Error(`Não deu para falar com o PontoFácil (${e.name === 'TimeoutError' ? 'demorou demais' : e.message}).`);
    }
    if (r.status === 401 && !deNovo) { cookie = ''; return chamar(metodo, caminho, corpo, true); }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`O PontoFácil respondeu: ${dados.error || `erro ${r.status}`}.`);
    return dados;
  }

  return {
    pessoas: () => chamar('GET', '/employees'),
    batidas: () => chamar('GET', '/records'),
    incluir: (b) => chamar('POST', '/records/manual', b),
    corrigir: (idLa, b) => chamar('PUT', `/records/${idLa}`, b),
    apagar: (idLa) => chamar('DELETE', `/records/${idLa}`),
  };
}

