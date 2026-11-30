// Sons curtos gerados pelo navegador (Web Audio), sem arquivos. Ligados por padrão; o botão 🔊/🔇
// do topo desliga e a escolha fica guardada neste navegador. Só nos momentos importantes:
//   ok     — algo foi salvo
//   erro   — o servidor recusou ou falhou
//   aviso  — chegou um aviso novo no sino
//   alerta — chegou um aviso de emergência (OM emergencial ou crítica)
//   festa  — uma manutenção foi finalizada
const CHAVE = 'som';
let ctx = null;
let ultimo = 0;

export function somLigado() {
  try { return localStorage.getItem(CHAVE) !== 'desligado'; } catch { return true; }
}
export function ligarSom(ligado) {
  try { localStorage.setItem(CHAVE, ligado ? 'ligado' : 'desligado'); } catch { /* sem armazenamento */ }
}

function contexto() {
  if (!ctx) {
    if (typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// O navegador só libera o áudio depois de um toque ou clique: prepara no primeiro.
if (typeof window !== 'undefined') {
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => { if (somLigado()) contexto(); }, { once: true, capture: true }));
}

// Uma nota: frequência (Hz), início e duração (s), forma de onda e volume.
function nota(ac, { f, ini = 0, dur = 0.12, tipo = 'sine', vol = 0.12, ate = null }) {
  const t = ac.currentTime + ini;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = tipo;
  osc.frequency.setValueAtTime(f, t);
  if (ate) osc.frequency.exponentialRampToValueAtTime(ate, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const SONS = {
  ok: (ac) => { nota(ac, { f: 880, dur: 0.09 }); nota(ac, { f: 1318.5, ini: 0.07, dur: 0.16 }); },
  erro: (ac) => { nota(ac, { f: 220, dur: 0.16, tipo: 'triangle', vol: 0.14 }); nota(ac, { f: 165, ini: 0.12, dur: 0.22, tipo: 'triangle', vol: 0.14 }); },
  aviso: (ac) => { nota(ac, { f: 1046.5, dur: 0.35, vol: 0.09 }); nota(ac, { f: 1568, ini: 0.02, dur: 0.45, vol: 0.05 }); },
  alerta: (ac) => { for (let i = 0; i < 3; i++) nota(ac, { f: 740, ini: i * 0.26, dur: 0.18, tipo: 'square', vol: 0.06, ate: 988 }); },
  festa: (ac) => { [523.3, 659.3, 784, 1046.5].forEach((f, i) => nota(ac, { f, ini: i * 0.08, dur: 0.2, vol: 0.1 })); },
};

export function tocar(nome) {
  if (!somLigado() || !SONS[nome]) return;
  // Evita amontoar sons (ex.: vários avisos de uma vez).
  const agora = Date.now();
  if (agora - ultimo < 250) return;
  ultimo = agora;
  try {
    const ac = contexto();
    if (ac) SONS[nome](ac);
  } catch { /* sem áudio */ }
}
