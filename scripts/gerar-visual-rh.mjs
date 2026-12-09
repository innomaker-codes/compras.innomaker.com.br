// Mantém os tokens e os componentes originais auditáveis a partir da referência recebida.
import { readFile, writeFile } from 'node:fs/promises';
const fonte = await readFile(new URL('../HTML.RH', import.meta.url), 'utf8');
const estilos = [...fonte.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
const original = estilos.find((s) => s.startsWith(':root'));
if (!original) throw new Error('CSS principal não encontrado em HTML.RH.');
const claro = original.match(/^:root\{([^}]+)\}/)[1];
const escuro = original.match(/:root\[data-theme=dark\]\{([^}]+)\}/)[1];
// @scope impede que .nav, .btn, table, etc. afetem outros módulos do sistema.
const componentes = original.replace(/^:root\{[^}]+\}/, '').replace(/:root\[data-theme=dark\]\{[^}]+\}/, '')
  .replace(/:root\[data-theme=dark\]/g, ':scope[data-theme=dark]');
const css = `/* Gerado de HTML.RH por scripts/gerar-visual-rh.mjs. Ajustes de integração: rh-integracao.css. */
[data-rh-visual] { ${claro}; color:var(--ink); font:13.5px/1.5 var(--font); --fonte:var(--font); --fonte-titulo:var(--font); --tinta:var(--ink); --tinta-2:var(--muted); --superficie:var(--surface); --papel:var(--bg); --linha:var(--line); --verde-forte:var(--leaf); --verde-claro:var(--tint); --ambar:var(--amber); --ambar-fundo:var(--amber-bg); --vermelho:var(--red); --vermelho-fundo:var(--red-bg); --raio:var(--r-lg); --raio-controle:var(--r-sm); }
:root[data-theme=dark] [data-rh-visual] { ${escuro} }
@media(prefers-color-scheme:dark) { :root:not([data-theme=light]) [data-rh-visual] { ${escuro} } }
@scope ([data-rh-visual]) { ${componentes} }
`;
await writeFile(new URL('../public/css/rh-referencia.css', import.meta.url), css);
