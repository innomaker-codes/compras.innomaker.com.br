// Motor do cronograma (src/lib/cronograma.js): calendário de dias úteis, ligações FS/SS/FF/SF com
// defasagem, marcos, início fixo, fases (resumo) e caminho crítico. Sem banco e sem servidor.
// Dezembro de 2026: seg 07, qua 09, sex 11, sáb 12, seg 14, seg 21, qui 24, sex 25 (Natal, feriado), seg 28.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarioDeTrabalho, agendar } from '../src/lib/cronograma.js';

const cal = calendarioDeTrabalho({ diasSemana: [1, 2, 3, 4, 5], feriados: ['2026-12-25'] });
const INICIO = '2026-12-07';

const tarefa = (nome, duracao, extra = {}) => ({
  id: nome, pai_id: null, nome, duracao, marco: false, inicio_fixo: null, progresso: 0, ...extra,
});
const marco = (nome, extra = {}) => tarefa(nome, 0, { marco: true, ...extra });
const liga = (pre, suc, tipo = 'FS', defasagem = 0) => ({ tarefa_id: suc, predecessora_id: pre, tipo, defasagem });

function rodar(tarefas, dependencias = [], inicioProjeto = INICIO) {
  const r = agendar({ tarefas, dependencias, calendario: cal, inicioProjeto });
  return { ...r, por: Object.fromEntries(r.tarefas.map((t) => [t.id, t])) };
}
const datas = (t) => [t.inicio, t.fim];

test('calendário: pula fim de semana e feriado', () => {
  assert.equal(cal.util('2026-12-07'), true);
  assert.equal(cal.util('2026-12-12'), false);
  assert.equal(cal.util('2026-12-25'), false);
  assert.equal(cal.proximoUtil('2026-12-09'), '2026-12-09');
  assert.equal(cal.proximoUtil('2026-12-12'), '2026-12-14');
  assert.equal(cal.proximoUtil('2026-12-25'), '2026-12-28');
  assert.equal(cal.anteriorUtil('2026-12-13'), '2026-12-11');
  assert.equal(cal.anteriorUtil('2026-12-27'), '2026-12-24');
});

test('calendário: somar dias úteis para frente, para trás e zero', () => {
  assert.equal(cal.somarDiasUteis('2026-12-07', 1), '2026-12-08');
  assert.equal(cal.somarDiasUteis('2026-12-11', 1), '2026-12-14');
  assert.equal(cal.somarDiasUteis('2026-12-24', 1), '2026-12-28');
  assert.equal(cal.somarDiasUteis('2026-12-12', 1), '2026-12-14');
  assert.equal(cal.somarDiasUteis('2026-12-21', 5), '2026-12-29');
  assert.equal(cal.somarDiasUteis('2026-12-28', -1), '2026-12-24');
  assert.equal(cal.somarDiasUteis('2026-12-14', -5), '2026-12-07');
  assert.equal(cal.somarDiasUteis('2026-12-12', 0), '2026-12-12');
  assert.throws(() => cal.somarDiasUteis('2026-12-07', 1.5), /número inteiro/);
  assert.throws(() => cal.util('2026-02-30'), /Data inválida/);
});

test('calendário: dias úteis entre duas datas, nos dois sentidos', () => {
  assert.equal(cal.diasUteisEntre('2026-12-07', '2026-12-14'), 5);
  assert.equal(cal.diasUteisEntre('2026-12-21', '2026-12-28'), 4);
  assert.equal(cal.diasUteisEntre('2026-12-28', '2026-12-21'), -4);
  assert.equal(cal.diasUteisEntre('2026-12-09', '2026-12-09'), 0);
  assert.equal(cal.diasUteisEntre('2026-12-12', '2026-12-14'), 0);
});

test('calendário: sábado como dia útil', () => {
  const seisDias = calendarioDeTrabalho({ diasSemana: [1, 2, 3, 4, 5, 6] });
  assert.equal(seisDias.util('2026-12-12'), true);
  assert.equal(seisDias.util('2026-12-13'), false);
  assert.equal(seisDias.somarDiasUteis('2026-12-11', 1), '2026-12-12');
  assert.equal(seisDias.somarDiasUteis('2026-12-12', 1), '2026-12-14');
  assert.equal(seisDias.diasUteisEntre('2026-12-07', '2026-12-14'), 6);
});

test('calendário: sem dia de trabalho na semana dá erro', () => {
  assert.throws(() => calendarioDeTrabalho({ diasSemana: [] }), /pelo menos um dia de trabalho/);
  assert.throws(() => calendarioDeTrabalho({ diasSemana: [7] }), /Dia da semana inválido/);
});

test('tarefa solta começa no primeiro dia útil do projeto e atravessa o feriado', () => {
  const r = rodar([tarefa('A', 5), tarefa('B', 1, { inicio_fixo: '2026-12-01' })], [], '2026-12-19');
  assert.deepEqual(datas(r.por.A), ['2026-12-21', '2026-12-28']);
  assert.deepEqual(datas(r.por.B), ['2026-12-21', '2026-12-21']);
  assert.equal(r.fim, '2026-12-28');
});

test('FS: termina-começa com defasagem zero, positiva e negativa', () => {
  const r = rodar(
    [tarefa('A', 3), tarefa('B0', 2), tarefa('B2', 2), tarefa('Bm', 2)],
    [liga('A', 'B0'), liga('A', 'B2', 'FS', 2), liga('A', 'Bm', 'FS', -1)],
  );
  assert.deepEqual(datas(r.por.A), ['2026-12-07', '2026-12-09']);
  assert.deepEqual(datas(r.por.B0), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(datas(r.por.B2), ['2026-12-14', '2026-12-15']);
  assert.deepEqual(datas(r.por.Bm), ['2026-12-09', '2026-12-10']);
});

test('SS: começa-começa com defasagem zero, positiva e negativa', () => {
  const r = rodar(
    [tarefa('A', 3), tarefa('B', 2), tarefa('C0', 1), tarefa('C2', 1), tarefa('Cm', 1)],
    [liga('A', 'B'), liga('B', 'C0', 'SS'), liga('B', 'C2', 'SS', 2), liga('B', 'Cm', 'SS', -1)],
  );
  assert.deepEqual(datas(r.por.B), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(datas(r.por.C0), ['2026-12-10', '2026-12-10']);
  assert.deepEqual(datas(r.por.C2), ['2026-12-14', '2026-12-14']);
  assert.deepEqual(datas(r.por.Cm), ['2026-12-09', '2026-12-09']);
});

test('FF: termina-termina com defasagem zero, positiva e negativa', () => {
  const r = rodar(
    [tarefa('A', 5), tarefa('B0', 2), tarefa('B1', 2), tarefa('Bm', 2)],
    [liga('A', 'B0', 'FF'), liga('A', 'B1', 'FF', 1), liga('A', 'Bm', 'FF', -2)],
  );
  assert.deepEqual(datas(r.por.A), ['2026-12-07', '2026-12-11']);
  assert.deepEqual(datas(r.por.B0), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(datas(r.por.B1), ['2026-12-11', '2026-12-14']);
  assert.deepEqual(datas(r.por.Bm), ['2026-12-08', '2026-12-09']);
});

test('SF: começa-termina com defasagem zero, positiva e negativa', () => {
  const r = rodar(
    [
      tarefa('A', 2, { inicio_fixo: '2026-12-09' }), tarefa('A2', 2, { inicio_fixo: '2026-12-11' }),
      tarefa('B0', 2), tarefa('B3', 2), tarefa('Bm', 1),
    ],
    [liga('A', 'B0', 'SF'), liga('A', 'B3', 'SF', 3), liga('A2', 'Bm', 'SF', -1)],
  );
  assert.deepEqual(datas(r.por.A), ['2026-12-09', '2026-12-10']);
  assert.deepEqual(datas(r.por.A2), ['2026-12-11', '2026-12-14']);
  assert.deepEqual(datas(r.por.B0), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(datas(r.por.B3), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(datas(r.por.Bm), ['2026-12-09', '2026-12-09']);
});

test('marco como predecessora conta a partir do dia do marco', () => {
  const r = rodar(
    [marco('M', { inicio_fixo: '2026-12-09' }), tarefa('B', 2), tarefa('C', 1)],
    [liga('M', 'B'), liga('M', 'C', 'FS', 1)],
  );
  assert.deepEqual(datas(r.por.M), ['2026-12-09', '2026-12-09']);
  assert.equal(r.por.M.duracao, 0);
  assert.deepEqual(datas(r.por.B), ['2026-12-09', '2026-12-10']);
  assert.deepEqual(datas(r.por.C), ['2026-12-10', '2026-12-10']);
});

test('marco como sucessora: FS no dia útil seguinte, FF no dia do fim', () => {
  const r = rodar(
    [tarefa('A', 3), marco('M1', { duracao: 5 }), marco('M2')],
    [liga('A', 'M1'), liga('A', 'M2', 'FF')],
  );
  assert.deepEqual(datas(r.por.M1), ['2026-12-10', '2026-12-10']);
  assert.equal(r.por.M1.duracao, 0, 'marco não tem duração, mesmo se vier preenchida');
  assert.deepEqual(datas(r.por.M2), ['2026-12-09', '2026-12-09']);
});

test('início fixo empurra a tarefa, mas não puxa para antes da ligação', () => {
  const r = rodar(
    [
      tarefa('A', 2), tarefa('B', 2, { inicio_fixo: '2026-12-12' }), tarefa('C', 2, { inicio_fixo: '2026-12-07' }),
      tarefa('D', 1, { inicio_fixo: '2026-12-25' }),
    ],
    [liga('A', 'B'), liga('A', 'C')],
  );
  assert.deepEqual(datas(r.por.B), ['2026-12-14', '2026-12-15']);
  assert.deepEqual(datas(r.por.C), ['2026-12-09', '2026-12-10']);
  assert.deepEqual(datas(r.por.D), ['2026-12-28', '2026-12-28']);
});

test('fase (resumo): datas, duração, progresso pesado e nível', () => {
  const r = rodar(
    [
      tarefa('Projeto', 0),
      tarefa('Fundação', 99, { id: 'F', pai_id: 'Projeto', inicio_fixo: '2027-01-04' }),
      tarefa('A', 4, { pai_id: 'F', progresso: 50 }),
      tarefa('B', 2, { pai_id: 'F', progresso: 100 }),
      marco('M', { pai_id: 'F' }),
      tarefa('C', 3, { pai_id: 'Projeto' }),
    ],
    [liga('A', 'B'), liga('B', 'M', 'FF'), liga('B', 'C')],
  );
  const { F, Projeto, A, M } = r.por;
  assert.deepEqual(datas(r.por.B), ['2026-12-11', '2026-12-14']);
  assert.deepEqual(datas(r.por.C), ['2026-12-15', '2026-12-17']);
  assert.deepEqual(datas(F), ['2026-12-07', '2026-12-14']);
  assert.equal(F.duracao, 6);
  assert.equal(F.progresso, 67);
  assert.deepEqual(datas(Projeto), ['2026-12-07', '2026-12-17']);
  assert.equal(Projeto.duracao, 9);
  assert.equal(Projeto.progresso, 44);
  assert.equal(F.resumo, true);
  assert.equal(A.resumo, false);
  assert.deepEqual([Projeto.nivel, F.nivel, A.nivel], [0, 1, 2]);
  assert.equal(F.folga, null);
  assert.equal(F.inicio_tarde, null);
  assert.equal(F.fim_tarde, null);
  assert.equal(F.critica, true);
  assert.equal(M.folga, 3);
  assert.equal(M.critica, false);
  assert.equal(r.fim, '2026-12-17');
});

test('fase só de marcos: progresso pela média simples e duração entre os marcos', () => {
  const r = rodar([
    tarefa('G', 0), marco('M1', { pai_id: 'G', progresso: 100 }),
    marco('M2', { pai_id: 'G', inicio_fixo: '2026-12-09' }),
    tarefa('H', 0), marco('M3', { pai_id: 'H', inicio_fixo: '2026-12-11' }),
  ]);
  assert.deepEqual(datas(r.por.G), ['2026-12-07', '2026-12-09']);
  assert.equal(r.por.G.duracao, 2);
  assert.equal(r.por.G.progresso, 50);
  assert.equal(r.por.H.duracao, 0);
});

test('caminho crítico: o ramo paralelo curto tem folga', () => {
  const r = rodar(
    [
      tarefa('A', 3), tarefa('R1', 0), tarefa('B', 5, { pai_id: 'R1' }),
      tarefa('R2', 0), tarefa('C', 2, { pai_id: 'R2' }), tarefa('E', 1, { pai_id: 'R2' }), tarefa('D', 1),
    ],
    [liga('A', 'B'), liga('A', 'C'), liga('B', 'D'), liga('C', 'D')],
  );
  const { A, B, C, D, E, R1, R2 } = r.por;
  assert.deepEqual(datas(B), ['2026-12-10', '2026-12-16']);
  assert.deepEqual(datas(D), ['2026-12-17', '2026-12-17']);
  assert.equal(r.fim, '2026-12-17');
  assert.deepEqual([A.folga, B.folga, C.folga, D.folga, E.folga], [0, 0, 3, 0, 8]);
  assert.deepEqual([A.critica, B.critica, C.critica, D.critica, E.critica], [true, true, false, true, false]);
  assert.deepEqual([C.inicio_tarde, C.fim_tarde], ['2026-12-15', '2026-12-16']);
  assert.deepEqual([E.inicio_tarde, E.fim_tarde], ['2026-12-17', '2026-12-17']);
  assert.deepEqual([A.inicio_tarde, A.fim_tarde], ['2026-12-07', '2026-12-09']);
  assert.equal(R1.critica, true);
  assert.equal(R2.critica, false);
  assert.equal(R2.folga, null);
});

test('caminho crítico: ninguém termina depois do fim do projeto (SS com sucessora curta)', () => {
  const r = rodar([tarefa('A', 5), tarefa('B', 1)], [liga('A', 'B', 'SS')]);
  assert.equal(r.por.A.folga, 0);
  assert.equal(r.por.A.fim_tarde, '2026-12-11');
  assert.equal(r.por.B.folga, 4);
});

test('caminho crítico com FF e SF: a predecessora pode escorregar até travar a sucessora', () => {
  // FF: A pode terminar até o fim de B (quarta 09), então tem 1 dia de folga.
  const ff = rodar([tarefa('A', 2), tarefa('B', 3)], [liga('A', 'B', 'FF')]);
  assert.deepEqual(datas(ff.por.B), ['2026-12-07', '2026-12-09']);
  assert.deepEqual([ff.por.A.folga, ff.por.A.fim_tarde, ff.por.B.folga], [1, '2026-12-09', 0]);
  // SF: Y (crítica, segura Z) só precisa terminar na véspera do início de X, então X pode começar até quarta 09.
  const sf = rodar([tarefa('X', 1), tarefa('Y', 2), tarefa('Z', 5)], [liga('X', 'Y', 'SF'), liga('Y', 'Z')]);
  assert.deepEqual(datas(sf.por.Z), ['2026-12-09', '2026-12-15']);
  assert.deepEqual([sf.por.X.folga, sf.por.X.inicio_tarde, sf.por.Y.folga], [2, '2026-12-09', 0]);
});

test('caminho crítico atravessa o feriado', () => {
  const r = rodar([tarefa('A', 2), tarefa('B', 1)], [], '2026-12-23');
  assert.deepEqual(datas(r.por.A), ['2026-12-23', '2026-12-24']);
  assert.equal(r.por.B.inicio_tarde, '2026-12-24');
  assert.equal(r.por.B.folga, 1);
  const r2 = rodar([tarefa('A', 3), tarefa('B', 1)], [], '2026-12-23');
  assert.equal(r2.por.A.fim, '2026-12-28');
  assert.equal(r2.por.B.inicio_tarde, '2026-12-28');
  assert.equal(r2.por.B.folga, 2);
});

test('ligações em ciclo dão erro com o caminho', () => {
  assert.throws(
    () => rodar(
      [tarefa('D', 1), tarefa('A', 1), tarefa('B', 1), tarefa('C', 1)],
      [liga('A', 'B'), liga('B', 'C'), liga('C', 'A'), liga('C', 'D')],
    ),
    { message: 'As ligações formam um ciclo: "A" → "B" → "C" → "A".' },
  );
});

test('ligação com fase dá erro: ligue as tarefas', () => {
  const tarefas = [tarefa('Fundação', 0, { id: 'F' }), tarefa('A', 2, { pai_id: 'F' }), tarefa('B', 1)];
  assert.throws(() => rodar(tarefas, [liga('F', 'B')]), { message: 'Ligue as tarefas, não a fase "Fundação".' });
  assert.throws(() => rodar(tarefas, [liga('B', 'F', 'SS')]), /não a fase "Fundação"/);
});

test('outros erros: ligação consigo mesma, tarefa inexistente, fases em ciclo, duração e tipo', () => {
  assert.throws(() => rodar([tarefa('A', 1)], [liga('A', 'A')]), /"A" não pode depender dela mesma/);
  assert.throws(() => rodar([tarefa('A', 1)], [liga('X', 'A')]), /"A" depende de uma tarefa que não existe/);
  assert.throws(() => rodar([tarefa('A', 1)], [liga('A', 'X')]), /tarefa que não existe \(id X\)/);
  assert.throws(() => rodar([tarefa('A', 1, { pai_id: 'X' })]), /"A" está dentro de uma fase que não existe/);
  assert.throws(
    () => rodar([tarefa('A', 1, { pai_id: 'B' }), tarefa('B', 1, { pai_id: 'A' })]),
    /As fases formam um ciclo: "A" → "B" → "A"/,
  );
  assert.throws(() => rodar([tarefa('A', -1)]), /duração de "A"/);
  assert.throws(() => rodar([tarefa('A', 1), tarefa('B', 1)], [liga('A', 'B', 'XX')]), /Tipo de ligação inválido/);
  assert.throws(() => rodar([tarefa('A', 1), tarefa('A', 2)]), /aparece duas vezes/);
});

test('lista vazia', () => {
  assert.deepEqual(agendar({ tarefas: [], calendario: cal, inicioProjeto: INICIO }), { tarefas: [], fim: null });
});

test('não altera a entrada, mantém a ordem e os campos extras', () => {
  const tarefas = [tarefa('B', 2, { responsavel: 'Ana' }), tarefa('A', 1)].map(Object.freeze);
  const dependencias = [Object.freeze(liga('A', 'B'))];
  const r = agendar({ tarefas, dependencias, calendario: { diasSemana: [1, 2, 3, 4, 5] }, inicioProjeto: INICIO });
  assert.deepEqual(r.tarefas.map((t) => t.id), ['B', 'A']);
  assert.equal(r.tarefas[0].responsavel, 'Ana');
  assert.notEqual(r.tarefas[0], tarefas[0]);
  assert.equal(tarefas[0].inicio, undefined);
  assert.deepEqual(datas(r.tarefas[0]), ['2026-12-08', '2026-12-09']);
});
