import {atenderOnline} from '../../../lib/online.server';
import {handle as demo} from '../../../lib/demo';
import {atender, configuracao, supabase} from '../../../lib/homologacao.server';
import {atenderConta,identidadeLocal} from '../../../lib/conta.server';
import {configuracaoConta,identidadeSupabase} from '../../../lib/conta-supabase.server';
import {problema} from '../../../lib/http';
import {atenderCustos} from '../../../lib/custos-conta.server';
import {atenderDocumentos} from '../../../lib/documentos.server';
import {atenderNegociacoes} from '../../../lib/negociacoes.server';
import {atenderAnuncios} from '../../../lib/anuncios.server';
import {atenderCRM} from '../../../lib/crm.server';
import {atenderPreparacao} from '../../../lib/preparacao.server';
import {atenderEstoque} from '../../../lib/estoque.server';
import {atenderPessoas} from '../../../lib/pessoas.server';

function handle(request:Request) {
  if(process.env.VERCEL||process.env.VERCEL_ENV)return atenderOnline(request);
  const path=new URL(request.url).pathname;
  if(!['/api/conta','/api/custos','/api/pessoas','/api/estoque','/api/preparacao','/api/crm','/api/negociacoes','/api/documentos','/api/anuncios','/api/sessao','/api/demo'].includes(path))
    return problema(404,'rota','Recurso não encontrado.');
  if(process.env.RP_AMBIENTE==='producao'){
    const banco=configuracaoConta();
    if(!banco||new URL(request.url).pathname!=='/api/conta')return problema(404,'rota','Recurso não encontrado.');
    return atenderConta(request,identidadeSupabase(supabase(banco)),true);
  }
  const config = configuracao();
  if(config?.piloto){
    if(path==='/api/documentos')return atenderDocumentos(request,identidadeLocal(config));
    if(path==='/api/negociacoes')return atenderNegociacoes(request,identidadeLocal(config));
    if(path==='/api/anuncios')return atenderAnuncios(request,identidadeLocal(config));
    if(path==='/api/crm')return atenderCRM(request,identidadeLocal(config));
    if(path==='/api/preparacao')return atenderPreparacao(request,identidadeLocal(config));
    if(path==='/api/estoque')return atenderEstoque(request,identidadeLocal(config));
    if(path==='/api/pessoas')return atenderPessoas(request,identidadeLocal(config));
    if(path==='/api/conta')return atenderConta(request,identidadeLocal(config));
    if(path==='/api/custos')return atenderCustos(request,identidadeLocal(config));
    return problema(404,'rota','Recurso não encontrado.');
  }
  return config ? atender(request,supabase(config)) : demo(request);
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE, handle as PUT, handle as OPTIONS };
