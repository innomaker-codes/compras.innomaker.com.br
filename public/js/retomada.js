// Detecta edição antes de atualizar o conteúdo. Não persiste dados pessoais em armazenamento local.
export function temEdicaoPendente(raiz) {
  return [...raiz.querySelectorAll('input, textarea, select, [contenteditable="true"]')].some((campo) => {
    if (campo.disabled || ['hidden', 'submit', 'button', 'reset'].includes(campo.type)) return false;
    if (campo.isContentEditable) return true;
    if (campo.type === 'file') return Boolean(campo.files?.length);
    if (['checkbox', 'radio'].includes(campo.type)) return campo.checked !== campo.defaultChecked;
    if (campo.tagName === 'SELECT') {
      const opcoes = [...campo.options], inicial = opcoes.filter((o) => o.defaultSelected);
      const selecionadas = opcoes.filter((o) => o.selected);
      const padrao = inicial.length ? inicial : campo.multiple ? [] : opcoes.slice(0, 1);
      return selecionadas.length !== padrao.length || selecionadas.some((o, i) => o !== padrao[i]);
    }
    return campo.value !== campo.defaultValue;
  });
}

// visibilitychange cobre desbloqueio; pageshow cobre restauração pelo navegador;
// online cobre retomada de rede. Eventos juntos geram apenas uma sincronização.
export function instalarRetomada({ janela, documento, atualizar, atraso = 300 }) {
  let timer = null, ativo = true;
  const agendar = () => {
    if (documento.visibilityState === 'hidden' || !ativo) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (ativo && documento.visibilityState !== 'hidden') Promise.resolve(atualizar()).catch(() => {}); }, atraso);
  };
  documento.addEventListener('visibilitychange', agendar);
  for (const evento of ['pageshow', 'online', 'focus']) janela.addEventListener(evento, agendar);
  return () => {
    ativo = false; clearTimeout(timer);
    documento.removeEventListener('visibilitychange', agendar);
    for (const evento of ['pageshow', 'online', 'focus']) janela.removeEventListener(evento, agendar);
  };
}
