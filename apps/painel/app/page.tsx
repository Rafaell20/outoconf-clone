import { headers } from 'next/headers';
import { configuracaoOnline } from '../lib/ambiente-online.server';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Conta from './conta/conta';
import './conta/conta.css';
import Painel from './painel';
import { configuracao } from '../lib/homologacao.server';
import { configuracaoConta } from '../lib/conta-supabase.server';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function Inicio() {
  const online=configuracaoOnline();
  if(online&&online.origem==='https://'+(await headers()).get('host'))return <Conta remoto online financeiro producao={online.producao}/>;
  if(configuracaoConta())redirect('/conta');
  const marca = ['public','apps/painel/public'].some(dir=>existsSync(join(process.cwd(),dir,'brand','marca.png')));
  const config = configuracao();
  if(config?.piloto)return <Conta remoto={false} financeiro simularPush={process.env.RP_SIMULAR_PUSH==='1'}/>;
  const ambiente = config ? 'homologacao' : null;
  return <Painel marca={marca} local={process.env.RP_DEMO==='local' && !process.env.VERCEL} ambiente={ambiente} />;
}
