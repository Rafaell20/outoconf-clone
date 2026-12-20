import { notFound } from 'next/navigation';
import { configuracao } from '../../lib/homologacao.server';
import Kit from './kit';
import './kit.css';

export const dynamic = 'force-dynamic';

export default function PaginaKit(){
  if(process.env.VERCEL || (process.env.RP_DEMO!=='local' && !configuracao()?.piloto)) notFound();
  return <Kit/>;
}
