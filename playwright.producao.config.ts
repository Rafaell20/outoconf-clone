import {defineConfig} from '@playwright/test';
import online from './playwright.online.config';

const servidor=online.webServer;
if(!servidor||Array.isArray(servidor))throw Error('Servidor do painel ausente.');
export default defineConfig({
  ...online,
  testDir:'./tests/producao',
  outputDir:'test-results/producao',
  webServer:{
    ...servidor,port:3192,command:'node node_modules/next/dist/bin/next start apps/painel --hostname 127.0.0.1 --port 3192',
    env:{...servidor.env,RP_AMBIENTE:'producao',RP_ACESSOS:'gestor@example.invalid,vendedor@example.invalid'},
  },
});
