import { notFound } from 'next/navigation';
import { configuracao } from '../../lib/homologacao.server';
import { configuracaoConta } from '../../lib/conta-supabase.server';
import Conta from './conta';
import './conta.css';

export const dynamic='force-dynamic';
export const metadata={title:'RP Motors · Conta e acesso'};
export default function Pagina(){
  const remoto=!!configuracaoConta();
  if(!remoto&&!configuracao()?.piloto)notFound();
  return <Conta remoto={remoto} simularPush={!remoto&&process.env.RP_SIMULAR_PUSH==='1'}/>;
}
