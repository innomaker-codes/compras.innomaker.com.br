// QR code nas etiquetas do inventário. O QR leva o link da ficha do item: a câmera do celular abre a ficha
// direto. Sem login no celular, o login volta para a ficha (ui.js, loginComVolta). Equipamento mostra
// Solicitar manutenção no alto; para Estoque e Suprimentos, lá estão a baixa, a transferência e a reposição.
import qrcode from './vendor/qrcode.js';
import { h, seguro, estado } from './ui.js';

// SVG do QR em quadradinhos (nítido na impressão, sem imagem).
export function svgQr(texto, { margem = 2 } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) d += `M${c + margem},${r + margem}h1v1h-1z`;
  const lado = n + margem * 2;
  return `<svg class="qr" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${lado}" height="${lado}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// Sempre o endereço oficial do sistema (vem do servidor): etiqueta impressa de outro endereço
// (IP, localhost) não abriria fora da rede.
export const linkItem = (id) => `${estado.urlBase || location.origin}/#/estoque-item?id=${id}`;

// Folha A4 de etiquetas (3 colunas × 8 linhas por folha), uma por item: QR, ID e nome.
export function imprimirEtiquetasQr(itens) {
  const folha = h`<div class="folha-qr">${itens.map((e) => h`<div class="etiqueta-qr">${seguro(svgQr(linkItem(e.id)))}
    <div><strong>${e.codigo}</strong><span>${e.nome}</span></div></div>`)}</div>`;
  const destino = document.getElementById('impressao');
  destino.innerHTML = folha.toString();
  document.body.classList.add('imprimindo-etiquetas');
  window.addEventListener('afterprint', () => { document.body.classList.remove('imprimindo-etiquetas'); destino.replaceChildren(); }, { once: true });
  window.print();
}
