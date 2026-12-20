import {defineConfig} from '@playwright/test';
import base from './playwright.config';

// A origem HTTPS existe apenas no navegador. O servidor recebe tráfego pelo loopback.
export default defineConfig({
  ...base,
  testDir:'./tests/online',
  outputDir:'test-results/online',
  use:{
    ...base.use,baseURL:'https://exemplo.vercel.app',serviceWorkers:'block',
    launchOptions:{args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}
  },
  webServer:{
    command:'node node_modules/next/dist/bin/next start apps/painel --hostname 127.0.0.1 --port 3191',
    port:3191,reuseExistingServer:false,timeout:120000,
    env:{
      NEXT_TELEMETRY_DISABLED:'1',VERCEL:'1',VERCEL_ENV:'production',
      VERCEL_PROJECT_PRODUCTION_URL:'exemplo.vercel.app',RP_AMBIENTE:'homologacao-online',
      RP_DEMO:'',RP_SIMULAR_PUSH:'',
      SUPABASE_URL:'https://'+'a'.repeat(20)+'.supabase.co',
      SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+'exemplo'.repeat(5),
      RP_SESSAO_CHAVE:'ab'.repeat(32),
    },
  },
});
