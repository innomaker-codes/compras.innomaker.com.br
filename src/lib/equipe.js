// Equipe de cada projeto e de cada departamento com voucher (decisões de 15/12/2026, docs/engenharia.md).
//  - O Gerente ou o Diretor do centro (e o ADM) incluem e tiram pessoas, sem precisar do grupo do login.
//  - No projeto, quem está no grupo do login ("Projeto_<nome>") continua valendo e aparece junto, marcado.
//  - No departamento com voucher, a equipe é só quem foi incluído (não vem da ficha do RH).
//  - Quem está na equipe vê o que o grupo do projeto via; os números do projeto continuam com quem cuida.
import { noGrupoDoProjeto } from './regras.js';

// Mapa centro_id -> pessoas da equipe ({ usuario_id, nome, departamento, cargo, origem: 'EQUIPE' | 'GRUPO', ... }).
export async function equipesDe(q, centros) {
  const mapa = new Map(centros.map((c) => [Number(c.id), []]));
  if (!centros.length) return mapa;
  const incluidos = (await q.query(
    `select e.centro_id, e.usuario_id, u.nome, u.email, f.departamento, f.cargo, e.incluido_em, i.nome as incluido_por_nome
       from centro_equipe e join usuarios u on u.id = e.usuario_id
       left join usuarios i on i.id = e.incluido_por left join rh_funcionarios f on f.usuario_id = e.usuario_id
      where e.centro_id = any($1::int[]) and u.ativo`, [[...mapa.keys()]],
  )).rows;
  for (const r of incluidos) mapa.get(r.centro_id).push({ ...r, origem: 'EQUIPE' });
  const projetos = centros.filter((c) => c.tipo === 'PROJETO');
  if (projetos.length) {
    const comGrupo = (await q.query(
      `select u.id as usuario_id, u.nome, u.email, u.grupos, f.departamento, f.cargo
         from usuarios u left join rh_funcionarios f on f.usuario_id = u.id
        where u.ativo and cardinality(u.grupos) > 0`,
    )).rows;
    for (const c of projetos) {
      const lista = mapa.get(Number(c.id));
      for (const u of comGrupo) {
        if (!noGrupoDoProjeto(u.grupos, c)) continue;
        const ja = lista.find((x) => x.usuario_id === u.usuario_id);
        if (ja) { ja.no_grupo = true; continue; }
        const { grupos, ...pessoa } = u;
        lista.push({ ...pessoa, centro_id: Number(c.id), origem: 'GRUPO', no_grupo: true });
      }
    }
  }
  for (const lista of mapa.values()) lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return mapa;
}

// Centros com equipe: projetos e departamentos com voucher (ativos ou não).
export const CENTROS_COM_EQUIPE_SQL = `(c.tipo = 'PROJETO' or (c.departamento and exists (select 1 from vouchers vv where vv.centro_id = c.id)))`;
