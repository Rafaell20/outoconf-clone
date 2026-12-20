import { notFound } from 'next/navigation';
import Conferencia from './conferencia';
import './conferencia.css';

export const dynamic = 'force-dynamic';

export default function PaginaConferencia(){
  if(process.env.RP_DEMO!=='local' || process.env.VERCEL) notFound();
  return <Conferencia/>;
}
