// Cronograma no XML do MS Project (MSPDI): exportar, importar de volta e ler arquivos do ProjectLibre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportarMspdi, importarMspdi } from '../src/lib/msproject.js';

// Conferência simples de XML bem formado: tags fechando na ordem certa, um elemento raiz,
// atributos entre aspas e nenhum & solto no texto.
function conferirBemFormado(xml) {
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"/);
  const corpo = xml.replace(/^<\?xml[^?]*\?>/, '');
  const pilha = [];
  let raizes = 0;
  for (const [pedaco] of corpo.matchAll(/<[^>]*>|[^<]+/g)) {
    if (pedaco.startsWith('<')) {
      const m = /^<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w:.-]+="[^"<&]*")*)\s*(\/?)>$/.exec(pedaco);
      assert.ok(m, `tag malformada: ${pedaco}`);
      if (m[1]) assert.equal(pilha.pop(), m[2], `fechamento fora de ordem: ${pedaco}`);
      else if (!m[4]) {
        if (!pilha.length) raizes++;
        pilha.push(m[2]);
      }
    } else {
      assert.ok(!pedaco.includes('>'), `texto com > solto: ${pedaco}`);
      for (const [ent] of pedaco.matchAll(/&[^;]*;?/g)) {
        assert.match(ent, /^&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);$/, `entidade inválida: ${ent}`);
      }
      if (!pilha.length) assert.equal(pedaco.trim(), '', 'texto fora do elemento raiz');
    }
  }
  assert.equal(pilha.length, 0, `tags sem fechar: ${pilha.join(', ')}`);
  assert.equal(raizes, 1);
}

const PROJETO = {
  nome: 'Obra Sede & Anexo',
  inicio: '2027-03-01', // segunda-feira
  diasSemana: [1, 2, 3, 4, 5, 6], // sábado também trabalha
  feriados: [{ data: '2027-04-21', nome: 'Tiradentes' }],
};

const T = (campos) => ({
  pai_id: null, marco: false, progresso: 0, base_inicio: null, base_fim: null,
  responsavel_nome: null, notas: null, ...campos,
});

// Fora de ordem de propósito: a exportação monta a árvore (pai antes dos filhos, irmãos pela ordem).
const TAREFAS = [
  T({ id: 12, pai_id: 10, ordem: 2, nome: 'Concreto', inicio: '2027-03-04', fim: '2027-03-06', duracao: 3, responsavel_nome: 'José <Mestre>' }),
  T({ id: 20, ordem: 2, nome: 'Estrutura', inicio: '2027-03-08', fim: '2027-03-12', duracao: 5, progresso: 25, responsavel_nome: 'Equipe Civil' }),
  T({ id: 10, ordem: 1, nome: 'Fundação & "Obra" <1>', inicio: '2027-03-01', fim: '2027-03-06', duracao: 6, progresso: 50 }),
  T({ id: 21, ordem: 3, nome: 'Entrega', inicio: '2027-03-13', fim: '2027-03-13', duracao: 0, marco: true, base_inicio: '2027-03-13', base_fim: '2027-03-13' }),
  T({
    id: 11, pai_id: 10, ordem: 1, nome: 'Escavação', inicio: '2027-03-01', fim: '2027-03-03', duracao: 3, progresso: 100,
    base_inicio: '2027-03-01', base_fim: '2027-03-03', responsavel_nome: 'Equipe Civil',
    notas: "Usar retro & caminhão\nconferir 'nível' <antes>",
  }),
];

const DEPENDENCIAS = [
  { tarefa_id: 12, predecessora_id: 11, tipo: 'FS', defasagem: 0 },
  { tarefa_id: 20, predecessora_id: 12, tipo: 'SS', defasagem: 2 },
  { tarefa_id: 21, predecessora_id: 20, tipo: 'FF', defasagem: -1 },
  { tarefa_id: 21, predecessora_id: 11, tipo: 'SF', defasagem: 3 },
];

// Recorta o bloco <Task> de um UID para conferir os campos.
function blocoDaTarefa(xml, uid) {
  const bloco = xml.split('<Task>').find((b) => b.trimStart().startsWith(`<UID>${uid}</UID>`));
  assert.ok(bloco, `tarefa ${uid} não encontrada`);
  return bloco.slice(0, bloco.indexOf('</Task>'));
}

test('exportar: cabeçalho, calendário, tarefas, ligações e recursos no formato MSPDI', () => {
  const xml = exportarMspdi({ projeto: PROJETO, tarefas: TAREFAS, dependencias: DEPENDENCIAS });
  conferirBemFormado(xml);

  assert.match(xml, /<Project xmlns="http:\/\/schemas\.microsoft\.com\/project">/);
  assert.match(xml, /<Name>Obra Sede &amp; Anexo<\/Name>\s*<Title>Obra Sede &amp; Anexo<\/Title>/);
  assert.match(xml, /<StartDate>2027-03-01T08:00:00<\/StartDate>/);
  assert.match(xml, /<FinishDate>2027-03-13T17:00:00<\/FinishDate>/);
  assert.match(xml, /<MinutesPerDay>480<\/MinutesPerDay>/);
  assert.match(xml, /<MinutesPerWeek>2880<\/MinutesPerWeek>/);
  assert.match(xml, /<DaysPerMonth>20<\/DaysPerMonth>/);
  assert.match(xml, /<CalendarUID>1<\/CalendarUID>/);

  // Calendário: domingo (1) folga, sábado (7) trabalha, feriado como exceção.
  assert.match(xml, /<DayType>1<\/DayType>\s*<DayWorking>0<\/DayWorking>/);
  assert.match(xml, /<DayType>7<\/DayType>\s*<DayWorking>1<\/DayWorking>\s*<WorkingTimes>/);
  assert.equal((xml.match(/<WeekDay>/g) || []).length, 7);
  assert.match(xml, /<FromDate>2027-04-21T00:00:00<\/FromDate><ToDate>2027-04-21T23:59:00<\/ToDate><\/TimePeriod>\s*<Occurrences>1<\/Occurrences>\s*<Name>Tiradentes<\/Name>/);

  // Resumo do projeto (UID 0): 01/03 a 13/03, segunda a sábado = 12 dias.
  const zero = blocoDaTarefa(xml, 0);
  assert.match(zero, /<OutlineLevel>0<\/OutlineLevel>/);
  assert.match(zero, /<Duration>PT96H0M0S<\/Duration>/);
  assert.match(zero, /<Summary>1<\/Summary>/);

  // Ordem da árvore: 10, 11, 12, 20, 21 com IDs 1..5 e tópicos 1, 1.1, 1.2, 2, 3.
  const uids = [...xml.matchAll(/<Task>\s*<UID>(\d+)<\/UID>\s*<ID>(\d+)<\/ID>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(uids, [['0', '0'], ['10', '1'], ['11', '2'], ['12', '3'], ['20', '4'], ['21', '5']]);
  const topicos = [...xml.matchAll(/<OutlineNumber>([\d.]+)<\/OutlineNumber>/g)].map((m) => m[1]);
  assert.deepEqual(topicos, ['0', '1', '1.1', '1.2', '2', '3']);

  const resumo = blocoDaTarefa(xml, 10);
  assert.match(resumo, /<Name>Fundação &amp; &quot;Obra&quot; &lt;1&gt;<\/Name>/);
  assert.match(resumo, /<Summary>1<\/Summary>/);
  assert.match(resumo, /<Duration>PT48H0M0S<\/Duration>/);
  assert.match(resumo, /<ConstraintType>0<\/ConstraintType>/);
  assert.doesNotMatch(resumo, /ConstraintDate/);

  const escavacao = blocoDaTarefa(xml, 11);
  assert.match(escavacao, /<WBS>1\.1<\/WBS>\s*<OutlineNumber>1\.1<\/OutlineNumber>\s*<OutlineLevel>2<\/OutlineLevel>/);
  assert.match(escavacao, /<Start>2027-03-01T08:00:00<\/Start>\s*<Finish>2027-03-03T17:00:00<\/Finish>\s*<Duration>PT24H0M0S<\/Duration>\s*<DurationFormat>7<\/DurationFormat>/);
  assert.match(escavacao, /<PercentComplete>100<\/PercentComplete>/);
  assert.match(escavacao, /<ConstraintType>4<\/ConstraintType>\s*<ConstraintDate>2027-03-01T08:00:00<\/ConstraintDate>/);
  assert.match(escavacao, /<Notes>Usar retro &amp; caminhão\nconferir &apos;nível&apos; &lt;antes&gt;<\/Notes>/);
  assert.match(escavacao, /<Baseline>\s*<Number>0<\/Number>\s*<Start>2027-03-01T08:00:00<\/Start>\s*<Finish>2027-03-03T17:00:00<\/Finish>\s*<Duration>PT24H0M0S<\/Duration>\s*<\/Baseline>/);

  // Ligações: códigos do MSPDI e defasagem em décimos de minuto.
  assert.match(blocoDaTarefa(xml, 12), /<PredecessorUID>11<\/PredecessorUID>\s*<Type>1<\/Type>\s*<CrossProject>0<\/CrossProject>\s*<LinkLag>0<\/LinkLag>\s*<LagFormat>7<\/LagFormat>/);
  assert.match(blocoDaTarefa(xml, 20), /<PredecessorUID>12<\/PredecessorUID>\s*<Type>3<\/Type>\s*<CrossProject>0<\/CrossProject>\s*<LinkLag>9600<\/LinkLag>/);
  const entrega = blocoDaTarefa(xml, 21);
  assert.match(entrega, /<PredecessorUID>20<\/PredecessorUID>\s*<Type>0<\/Type>\s*<CrossProject>0<\/CrossProject>\s*<LinkLag>-4800<\/LinkLag>/);
  assert.match(entrega, /<PredecessorUID>11<\/PredecessorUID>\s*<Type>2<\/Type>\s*<CrossProject>0<\/CrossProject>\s*<LinkLag>14400<\/LinkLag>/);

  // Marco: começa e termina às 08:00 do mesmo dia, duração zero, linha de base também zero.
  assert.match(entrega, /<Start>2027-03-13T08:00:00<\/Start>\s*<Finish>2027-03-13T08:00:00<\/Finish>\s*<Duration>PT0H0M0S<\/Duration>/);
  assert.match(entrega, /<Milestone>1<\/Milestone>/);
  assert.match(entrega, /<Baseline>\s*<Number>0<\/Number>\s*<Start>2027-03-13T08:00:00<\/Start>\s*<Finish>2027-03-13T08:00:00<\/Finish>\s*<Duration>PT0H0M0S<\/Duration>/);

  // Um recurso por responsável; alocação só nas tarefas que não são resumo.
  assert.match(xml, /<Resource><UID>1<\/UID><ID>1<\/ID><Name>Equipe Civil<\/Name><Type>1<\/Type><\/Resource>/);
  assert.match(xml, /<Resource><UID>2<\/UID><ID>2<\/ID><Name>José &lt;Mestre&gt;<\/Name><Type>1<\/Type><\/Resource>/);
  const alocacoes = [...xml.matchAll(/<Assignment><UID>(\d+)<\/UID><TaskUID>(\d+)<\/TaskUID><ResourceUID>(\d+)<\/ResourceUID><Units>1<\/Units><\/Assignment>/g)]
    .map((m) => m.slice(1).map(Number));
  assert.deepEqual(alocacoes, [[1, 11, 1], [2, 12, 2], [3, 20, 1]]);
});

test('exportar e importar de volta devolve o mesmo cronograma', () => {
  const xml = exportarMspdi({ projeto: PROJETO, tarefas: TAREFAS, dependencias: DEPENDENCIAS });
  const r = importarMspdi(xml);

  assert.deepEqual(r.projeto, {
    nome: 'Obra Sede & Anexo',
    inicio: '2027-03-01',
    diasSemana: [1, 2, 3, 4, 5, 6],
    feriados: [{ data: '2027-04-21', nome: 'Tiradentes' }],
  });
  assert.deepEqual(r.tarefas, [
    { uid: 10, pai_uid: null, ordem: 1, nome: 'Fundação & "Obra" <1>', inicio: '2027-03-01', duracao: 6, marco: false, progresso: 50, responsavel_nome: null, notas: null },
    { uid: 11, pai_uid: 10, ordem: 1, nome: 'Escavação', inicio: '2027-03-01', duracao: 3, marco: false, progresso: 100, responsavel_nome: 'Equipe Civil', notas: "Usar retro & caminhão\nconferir 'nível' <antes>" },
    { uid: 12, pai_uid: 10, ordem: 2, nome: 'Concreto', inicio: '2027-03-04', duracao: 3, marco: false, progresso: 0, responsavel_nome: 'José <Mestre>', notas: null },
    { uid: 20, pai_uid: null, ordem: 2, nome: 'Estrutura', inicio: '2027-03-08', duracao: 5, marco: false, progresso: 25, responsavel_nome: 'Equipe Civil', notas: null },
    { uid: 21, pai_uid: null, ordem: 3, nome: 'Entrega', inicio: '2027-03-13', duracao: 0, marco: true, progresso: 0, responsavel_nome: null, notas: null },
  ]);
  assert.deepEqual(r.dependencias, [
    { tarefa_uid: 12, predecessora_uid: 11, tipo: 'FS', defasagem: 0 },
    { tarefa_uid: 20, predecessora_uid: 12, tipo: 'SS', defasagem: 2 },
    { tarefa_uid: 21, predecessora_uid: 20, tipo: 'FF', defasagem: -1 },
    { tarefa_uid: 21, predecessora_uid: 11, tipo: 'SF', defasagem: 3 },
  ]);
  assert.deepEqual(r.avisos, []);
});

// No jeito do ProjectLibre: namespace padrão, tarefa 0 de resumo, feriados no formato antigo
// (WeekDay com DayType 0), recurso 0 sem nome, alocação sem recurso (-65535) e linha em branco.
const XML_PROJECTLIBRE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!-- gravado pelo ProjectLibre -->
<Project xmlns="http://schemas.microsoft.com/project" versao="a>b">
  <SaveVersion>9</SaveVersion>
  <Name>Galpão Norte.xml</Name>
  <ScheduleFromStart>1</ScheduleFromStart>
  <StartDate>2027-03-01T08:00:00</StartDate>
  <FinishDate>2027-03-15T08:00:00</FinishDate>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
  <MinutesPerWeek>2400</MinutesPerWeek>
  <ExtendedAttributes/>
  <Calendars>
    <Calendar>
      <UID>1</UID>
      <Name>Standard</Name>
      <IsBaseCalendar>1</IsBaseCalendar>
      <BaseCalendarUID>-1</BaseCalendarUID>
      <WeekDays>
        <WeekDay><DayType>1</DayType><DayWorking>0</DayWorking></WeekDay>
        <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking><WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime><WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime></WorkingTimes></WeekDay>
        <WeekDay><DayType>3</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>4</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>5</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>6</DayType><DayWorking>1</DayWorking></WeekDay>
        <WeekDay><DayType>7</DayType><DayWorking>0</DayWorking></WeekDay>
        <WeekDay><DayType>0</DayType><DayWorking>0</DayWorking><TimePeriod><FromDate>2027-02-08T00:00:00</FromDate><ToDate>2027-02-09T23:59:00</ToDate></TimePeriod></WeekDay>
        <WeekDay><DayType>0</DayType><DayWorking>0</DayWorking><TimePeriod><FromDate>2027-04-21T00:00:00</FromDate><ToDate>2027-04-22T00:00:00</ToDate></TimePeriod></WeekDay>
      </WeekDays>
    </Calendar>
    <Calendar><UID>2</UID><Name>Equipe Civil</Name><IsBaseCalendar>0</IsBaseCalendar><BaseCalendarUID>1</BaseCalendarUID></Calendar>
  </Calendars>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>Galpão Norte</Name><OutlineNumber>0</OutlineNumber><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
    <Task>
      <UID>1</UID><ID>1</ID><Name>Fundações</Name><OutlineNumber>1</OutlineNumber><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-01T08:00:00</Start><Finish>2027-03-08T17:00:00</Finish><Duration>PT48H0M0S</Duration><DurationFormat>7</DurationFormat>
      <Milestone>0</Milestone><Summary>1</Summary><PercentComplete>20</PercentComplete><Hyperlink/><HyperlinkAddress />
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>Escavação</Name><OutlineNumber>1.1</OutlineNumber><OutlineLevel>2</OutlineLevel>
      <Start>2027-03-01T08:00:00</Start><Finish>2027-03-03T17:00:00</Finish><Duration>PT24H0M0S</Duration><DurationFormat>7</DurationFormat>
      <Milestone>0</Milestone><Summary>0</Summary><PercentComplete>100</PercentComplete>
      <Notes><![CDATA[Usar retro & caminhão <grande>]]></Notes>
    </Task>
    <Task>
      <UID>3</UID><ID>3</ID><Name>Concreto &amp; cura &#8211; laje</Name><OutlineNumber>1.2</OutlineNumber><OutlineLevel>2</OutlineLevel>
      <Start>2027-03-04T08:00:00</Start><Duration>PT72H0M0S</Duration><DurationFormat>8</DurationFormat>
      <Milestone>0</Milestone><PercentComplete>40</PercentComplete>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>1</Type><CrossProject>0</CrossProject><LinkLag>0</LinkLag><LagFormat>7</LagFormat></PredecessorLink>
    </Task>
    <Task>
      <UID>4</UID><ID>4</ID><Name>Estrutura metálica</Name><OutlineNumber>2</OutlineNumber><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-08T08:00:00</Start><Duration>PT40H0M0S</Duration><DurationFormat>7</DurationFormat><Milestone>0</Milestone>
      <PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type><CrossProject>0</CrossProject><LinkLag>0</LinkLag><LagFormat>7</LagFormat></PredecessorLink>
      <PredecessorLink><PredecessorUID>3</PredecessorUID><Type>3</Type><CrossProject>0</CrossProject><LinkLag>-4800</LinkLag><LagFormat>7</LagFormat></PredecessorLink>
      <PredecessorLink><PredecessorUID>99</PredecessorUID><Type>1</Type></PredecessorLink>
    </Task>
    <Task><UID>5</UID><ID>5</ID><IsNull>1</IsNull></Task>
    <Task>
      <UID>6</UID><ID>6</ID><Name>Entrega</Name><OutlineNumber>3</OutlineNumber><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-15T08:00:00</Start><Finish>2027-03-15T08:00:00</Finish><Duration>PT0H0M0S</Duration><Milestone>1</Milestone><PercentComplete>0</PercentComplete>
      <PredecessorLink><PredecessorUID>4</PredecessorUID><Type>0</Type><LinkLag>4800</LinkLag><LagFormat>7</LagFormat></PredecessorLink>
      <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>2</Type><LinkLag>500</LinkLag><LagFormat>19</LagFormat></PredecessorLink>
    </Task>
  </Tasks>
  <Resources>
    <Resource><UID>0</UID><ID>0</ID><Type>1</Type><IsNull>0</IsNull></Resource>
    <Resource><UID>1</UID><ID>1</ID><Name>Equipe Civil</Name><Type>1</Type></Resource>
    <Resource><UID>2</UID><ID>2</ID><Name>Montadora Aço &amp; Cia</Name><Type>1</Type></Resource>
  </Resources>
  <Assignments>
    <Assignment><UID>1</UID><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
    <Assignment><UID>2</UID><TaskUID>3</TaskUID><ResourceUID>-65535</ResourceUID><Units>1</Units></Assignment>
    <Assignment><UID>3</UID><TaskUID>4</TaskUID><ResourceUID>2</ResourceUID></Assignment>
    <Assignment><UID>4</UID><TaskUID>4</TaskUID><ResourceUID>1</ResourceUID></Assignment>
  </Assignments>
</Project>
`;

test('importar arquivo do ProjectLibre: árvore, durações, ligações, responsável e avisos', () => {
  const r = importarMspdi(XML_PROJECTLIBRE);

  assert.deepEqual(r.projeto, {
    nome: 'Galpão Norte',
    inicio: '2027-03-01',
    diasSemana: [1, 2, 3, 4, 5],
    feriados: [
      { data: '2027-02-08', nome: 'Feriado' },
      { data: '2027-02-09', nome: 'Feriado' },
      { data: '2027-04-21', nome: 'Feriado' },
    ],
  });
  assert.deepEqual(r.tarefas, [
    { uid: 1, pai_uid: null, ordem: 1, nome: 'Fundações', inicio: '2027-03-01', duracao: 6, marco: false, progresso: 20, responsavel_nome: null, notas: null },
    { uid: 2, pai_uid: 1, ordem: 1, nome: 'Escavação', inicio: '2027-03-01', duracao: 3, marco: false, progresso: 100, responsavel_nome: 'Equipe Civil', notas: 'Usar retro & caminhão <grande>' },
    { uid: 3, pai_uid: 1, ordem: 2, nome: 'Concreto & cura – laje', inicio: '2027-03-04', duracao: 3, marco: false, progresso: 40, responsavel_nome: null, notas: null },
    { uid: 4, pai_uid: null, ordem: 2, nome: 'Estrutura metálica', inicio: '2027-03-08', duracao: 5, marco: false, progresso: 0, responsavel_nome: 'Montadora Aço & Cia', notas: null },
    { uid: 6, pai_uid: null, ordem: 3, nome: 'Entrega', inicio: '2027-03-15', duracao: 0, marco: true, progresso: 0, responsavel_nome: null, notas: null },
  ]);
  assert.deepEqual(r.dependencias, [
    { tarefa_uid: 3, predecessora_uid: 2, tipo: 'FS', defasagem: 0 },
    { tarefa_uid: 4, predecessora_uid: 3, tipo: 'SS', defasagem: -1 },
    { tarefa_uid: 6, predecessora_uid: 4, tipo: 'FF', defasagem: 1 },
    { tarefa_uid: 6, predecessora_uid: 2, tipo: 'SF', defasagem: 0 },
  ]);

  assert.equal(r.avisos.length, 4, r.avisos.join('\n'));
  assert.equal(r.avisos[0], 'A duração de "Concreto & cura – laje" estava em dias corridos; entrou como 3 dias de trabalho.');
  assert.match(r.avisos[1], /^A ligação de "Fundações" para "Estrutura metálica" ficou de fora: .*tarefa-resumo/);
  assert.match(r.avisos[2], /^"Estrutura metálica" dependia de uma tarefa que não está no arquivo \(UID 99\)/);
  assert.match(r.avisos[3], /^A defasagem da ligação de "Escavação" para "Entrega" estava em porcentagem; entrou como 0/);
});

test('importar com prefixo de namespace, calendário derivado e exceções que se repetem', () => {
  const dia = (tipo, trabalha) => `<ms:WeekDay><ms:DayType>${tipo}</ms:DayType><ms:DayWorking>${trabalha}</ms:DayWorking></ms:WeekDay>`;
  const xml = `<?xml version="1.0"?>
<ms:Project xmlns:ms="http://schemas.microsoft.com/project">
  <ms:Title>Retrofit &#x26; Ampliação</ms:Title>
  <ms:Name>retrofit.mpp</ms:Name>
  <ms:StartDate>2027-12-01T07:00:00</ms:StartDate>
  <ms:CalendarUID>3</ms:CalendarUID>
  <ms:MinutesPerDay>600</ms:MinutesPerDay>
  <ms:Calendars>
    <ms:Calendar>
      <ms:UID>1</ms:UID><ms:Name>Standard</ms:Name><ms:IsBaseCalendar>1</ms:IsBaseCalendar>
      <ms:WeekDays>${dia(1, 0)}${dia(2, 1)}${dia(3, 1)}${dia(4, 1)}${dia(5, 1)}${dia(6, 1)}${dia(7, 0)}</ms:WeekDays>
      <ms:Exceptions>
        <ms:Exception><ms:EnteredByOccurrences>1</ms:EnteredByOccurrences><ms:TimePeriod><ms:FromDate>2027-12-25T00:00:00</ms:FromDate><ms:ToDate>2029-12-25T23:59:00</ms:ToDate></ms:TimePeriod><ms:Occurrences>3</ms:Occurrences><ms:Name>Natal</ms:Name><ms:Type>2</ms:Type><ms:DayWorking>0</ms:DayWorking></ms:Exception>
        <ms:Exception><ms:TimePeriod><ms:FromDate>2027-12-27T00:00:00</ms:FromDate><ms:ToDate>2027-12-29T23:59:00</ms:ToDate></ms:TimePeriod><ms:Occurrences>1</ms:Occurrences><ms:Name>Recesso</ms:Name><ms:Type>1</ms:Type><ms:DayWorking>0</ms:DayWorking></ms:Exception>
      </ms:Exceptions>
    </ms:Calendar>
    <ms:Calendar>
      <ms:UID>3</ms:UID><ms:Name>Obra</ms:Name><ms:IsBaseCalendar>0</ms:IsBaseCalendar><ms:BaseCalendarUID>1</ms:BaseCalendarUID>
      <ms:WeekDays>${dia(7, 1)}</ms:WeekDays>
      <ms:Exceptions><ms:Exception><ms:TimePeriod><ms:FromDate>2027-12-19T00:00:00</ms:FromDate><ms:ToDate>2027-12-19T23:59:00</ms:ToDate></ms:TimePeriod><ms:Name>Concretagem</ms:Name><ms:Type>1</ms:Type><ms:DayWorking>1</ms:DayWorking></ms:Exception></ms:Exceptions>
    </ms:Calendar>
  </ms:Calendars>
  <ms:Tasks>
    <ms:Task><ms:UID>7</ms:UID><ms:Name>Demolição</ms:Name><ms:Start>2027-12-01T07:00:00</ms:Start><ms:Duration>PT20H0M0S</ms:Duration></ms:Task>
    <ms:Task>
      <ms:UID>8</ms:UID><ms:Name>Reboco</ms:Name><ms:Start>2027-12-03T07:00:00</ms:Start><ms:Duration>PT25H0M0S</ms:Duration><ms:PercentComplete>150</ms:PercentComplete>
      <ms:PredecessorLink><ms:PredecessorUID>7</ms:PredecessorUID><ms:LinkLag>12000</ms:LinkLag></ms:PredecessorLink>
      <ms:PredecessorLink><ms:PredecessorUID>7</ms:PredecessorUID><ms:Type>3</ms:Type></ms:PredecessorLink>
    </ms:Task>
  </ms:Tasks>
</ms:Project>`;
  const r = importarMspdi(xml);

  assert.deepEqual(r.projeto, {
    nome: 'Retrofit & Ampliação',
    inicio: '2027-12-01',
    diasSemana: [1, 2, 3, 4, 5, 6],
    feriados: [
      { data: '2027-12-25', nome: 'Natal' },
      { data: '2027-12-27', nome: 'Recesso' },
      { data: '2027-12-28', nome: 'Recesso' },
      { data: '2027-12-29', nome: 'Recesso' },
      { data: '2028-12-25', nome: 'Natal' },
      { data: '2029-12-25', nome: 'Natal' },
    ],
  });
  // Dia de 600 minutos: 20 h = 2 dias, 25 h = 2,5 → 3 dias; defasagem de 1200 min = 2 dias.
  assert.deepEqual(r.tarefas, [
    { uid: 7, pai_uid: null, ordem: 1, nome: 'Demolição', inicio: '2027-12-01', duracao: 2, marco: false, progresso: 0, responsavel_nome: null, notas: null },
    { uid: 8, pai_uid: null, ordem: 2, nome: 'Reboco', inicio: '2027-12-03', duracao: 3, marco: false, progresso: 100, responsavel_nome: null, notas: null },
  ]);
  assert.deepEqual(r.dependencias, [{ tarefa_uid: 8, predecessora_uid: 7, tipo: 'FS', defasagem: 2 }]);
  assert.deepEqual(r.avisos, [
    'A ligação de "Demolição" para "Reboco" estava repetida; ficou só a primeira.',
    'O calendário "Obra" tem 19/12/2027 como dia de trabalho extra; o sistema não guarda dia extra e ele ficou de fora.',
  ]);
});

test('importar sem título, nome ou calendário usa os padrões', () => {
  const r = importarMspdi('<Project><Tasks><Task><UID>1</UID><Name>Única</Name><Duration>PT8H0M0S</Duration></Task></Tasks></Project>');
  assert.deepEqual(r.projeto, { nome: 'Projeto importado', inicio: null, diasSemana: [1, 2, 3, 4, 5], feriados: [] });
  assert.deepEqual(r.tarefas, [
    { uid: 1, pai_uid: null, ordem: 1, nome: 'Única', inicio: null, duracao: 1, marco: false, progresso: 0, responsavel_nome: null, notas: null },
  ]);
});

test('texto que não é projeto do MS Project dá erro em português', () => {
  for (const ruim of [
    '',
    null,
    'isto não é xml',
    '<html><body><p>Oi</p></body></html>',
    '<?xml version="1.0"?><Workbook><Sheet/></Workbook>',
  ]) {
    assert.throws(() => importarMspdi(ruim), /não é um projeto do MS Project em XML/);
  }
  const semTarefas = `<Project xmlns="http://schemas.microsoft.com/project"><Name>Vazio</Name>
    <Tasks><Task><UID>0</UID><ID>0</ID><Name>Vazio</Name><OutlineLevel>0</OutlineLevel></Task><Task><UID>1</UID><IsNull>1</IsNull></Task></Tasks></Project>`;
  assert.throws(() => importarMspdi(semTarefas), /não tem nenhuma tarefa/);
  assert.throws(() => importarMspdi('<Project xmlns="http://schemas.microsoft.com/project"><Name>x</Name></Project>'), /não tem nenhuma tarefa/);
});
