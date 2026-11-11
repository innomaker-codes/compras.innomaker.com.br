// Prepara o projeto para teste no computador:
//  1. cria o arquivo .env a partir do .env.example (se ainda não existir);
//  2. cria o banco local e aplica as migrações;
//  3. inclui os dados de teste (pessoas, projetos, fornecedores, locais).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(raiz);

const [maior, menor] = process.versions.node.split('.').map(Number);
if (maior < 22 || (maior === 22 && menor < 12)) {
  console.error(`Node.js ${process.versions.node} é antigo. Instale o Node.js 22 LTS ou mais novo em https://nodejs.org`);
  process.exit(1);
}

if (!fs.existsSync('.env')) {
  fs.copyFileSync('.env.example', '.env');
  console.log('[setup] arquivo .env criado a partir do .env.example');
} else {
  console.log('[setup] arquivo .env já existe; mantido como está');
}
process.loadEnvFile('.env');

const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
await semear();
await (await obterBanco()).fechar();
console.log('[setup] banco de teste pronto em', process.env.PGLITE_DIR || './data/pglite');
console.log('[setup] agora rode:  npm run dev   e abra  http://localhost:' + (process.env.PORT || 3000));
