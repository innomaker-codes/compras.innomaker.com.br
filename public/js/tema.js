// Aplica o tema escolhido antes de desenhar a página (evita piscar). Sem escolha, segue o sistema.
// Também troca o ícone da aba: verde e preto no tema claro, branco no tema escuro.
(function () {
  try {
    var t = localStorage.getItem('tema');
    if (t === 'claro' || t === 'escuro') document.documentElement.dataset.theme = t === 'claro' ? 'light' : 'dark';
  } catch (e) { /* armazenamento indisponível */ }

  var escuro = window.matchMedia('(prefers-color-scheme: dark)');
  window.aplicarIcone = function () {
    var tema = document.documentElement.dataset.theme;
    var ehEscuro = tema ? tema === 'dark' : escuro.matches;
    var link = document.getElementById('icone-aba');
    if (link) link.href = ehEscuro ? '/img/icone-escuro.png' : '/img/icone-claro.png';
  };
  if (escuro.addEventListener) escuro.addEventListener('change', window.aplicarIcone);
  document.addEventListener('DOMContentLoaded', window.aplicarIcone);
}());
