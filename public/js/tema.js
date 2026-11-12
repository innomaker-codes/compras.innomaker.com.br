// Aplica o tema escolhido antes de desenhar a página (evita piscar). Sem escolha, segue o sistema.
(function () {
  try {
    var t = localStorage.getItem('tema');
    if (t === 'claro' || t === 'escuro') document.documentElement.dataset.theme = t === 'claro' ? 'light' : 'dark';
  } catch (e) { /* armazenamento indisponível */ }
}());
