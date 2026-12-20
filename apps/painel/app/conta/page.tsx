import { headers } from 'next/headers';
import { configuracaoOnline } from '../../lib/ambiente-online.server';
import { notFound } from 'next/navigation';
import { configuracao } from '../../lib/homologacao.server';
import { configuracaoConta } from '../../lib/conta-supabase.server';
import Conta from './conta';
import './conta.css';

export const dynamic='force-dynamic';
export const metadata={title:'RP Motors · Conta e acesso'};
export default async function Pagina(){
  const online=configuracaoOnline();
  if(online&&online.origem==='https://'+(await headers()).get('host'))return <Conta remoto online producao={online.producao}/>;
  const remoto=!!configuracaoConta();
  if(!remoto&&!configuracao()?.piloto)notFound();
  return <Conta remoto={remoto} simularPush={!remoto&&process.env.RP_SIMULAR_PUSH==='1'}/>;
}
