import {defineConfig} from '@playwright/test';
import base from './playwright.config';

// Cada largura usa seu próprio banco em memória e seu próprio ciclo de sessões.
// Dentro do mesmo banco, cenários que mudam a loja ou a equipe rodam em série.
const projetos=(base.projects??[]).map((projeto,i)=>{
  const porta=String(3157+i);
  const baseURL='http://127.0.0.1:'+porta;
  return {
    projeto:{...projeto,workers:1,use:{...projeto.use,baseURL}},
    servidor:{command:'node scripts/serve.mjs --piloto --temporario',url:baseURL,
      timeout:120000,reuseExistingServer:false,env:{PORT:porta}}
  };
});
export default defineConfig({
  ...base,
  testDir:'./tests/piloto',
  outputDir:'test-results/piloto',
  workers:projetos.length,
  projects:projetos.map(p=>p.projeto),
  webServer:projetos.map(p=>p.servidor)
});
