import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const padrao = {
  funcionarios: 'Grupo_Funcionarios', admin: 'sac_admin', financeiro: 'Grupo_Financeiro',
  suprimentos: 'Grupo_Suprimentos', consulta: 'Grupo_Consulta', manutencao: 'Grupo_Manutencao',
  engenharia: 'Grupo_Engenharia', rh: 'Grupo_RH',
};
const variaveis = Object.keys(padrao).map((chave) => `GRUPO_${chave.toUpperCase()}`);
function carregar(valores = {}) {
  const env = { ...process.env, NODE_ENV: 'test', AUTH_MODE: 'proxy' };
  for (const chave of variaveis) delete env[chave];
  Object.assign(env, valores);
  const url = new URL('../src/config.js', import.meta.url).href;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { config } = await import(${JSON.stringify(url)}); console.log(JSON.stringify(config.grupos));`,
  ], { env, encoding: 'utf8' }));
}

test('sem variáveis de grupo usa os nomes atuais', () => {
  assert.deepEqual(carregar(), padrao);
});

test('configuração antiga do servidor passa a exigir os novos grupos do login', () => {
  assert.deepEqual(carregar({
    GRUPO_FUNCIONARIOS: ' funcionarios ', GRUPO_RH: 'RH', GRUPO_FINANCEIRO: 'Compras_Financeiro',
    GRUPO_SUPRIMENTOS: 'Compras_Suprimentos', GRUPO_MANUTENCAO: 'Compras_Manutencao',
    GRUPO_ENGENHARIA: 'Compras_Engenharia', GRUPO_CONSULTA: 'Compras_Consulta',
  }), padrao);
});

test('preserva nomes personalizados e nomes novos explícitos', () => {
  const personalizados = Object.fromEntries(Object.entries(padrao).map(([chave, nome]) =>
    [`GRUPO_${chave.toUpperCase()}`, ` ${nome}_Personalizado `]));
  assert.deepEqual(carregar(personalizados), Object.fromEntries(Object.entries(padrao).map(([chave, nome]) =>
    [chave, `${nome}_Personalizado`])));
  assert.deepEqual(carregar(Object.fromEntries(Object.entries(padrao).map(([chave, nome]) =>
    [`GRUPO_${chave.toUpperCase()}`, nome]))), padrao);
});
