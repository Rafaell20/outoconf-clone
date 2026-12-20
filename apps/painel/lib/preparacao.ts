import type {EntradaVeiculo} from './estoque.ts';

type Opcao={id:string;nome:string};
export type Item={descricao:string;valor:number};
export type Veiculo=Omit<EntradaVeiculo,'chave'>;
export type Laudo={cliente?:string;etapa:number;estado?:string;pericia?:string;documentacao?:string;
  fotos:string[];previsoes:Item[];referencia?:number};
export type Recebimento={fechado:boolean;itens:string[];despachante:string;observacao:string;fotos:string[]};
export type Consulta={protocolo:string;placa:string;tipo:string;resultado:'Incerta'|'Concluída';quando:string};
export type Ordem={id:string;numero:number;descricao:string;fornecedor:string;nomeFornecedor:string;
  prazo:string;responsavel:string;itens:Item[];status:'A fazer'|'Fazendo'|'Finalizado';criado:string;
  fim?:string;realizado:number;vistorias:{aprovada:boolean;motivo:string;fotos:string[];quando:string;autor:string}[]};
export type Resumo={id:string;ciclo:string|null;versao:number;status:'Rascunho'|'Em aprovação'|'Aprovada';
  placa:string;modelo:string;marca:string;bloqueado:boolean;fotos:number;venda:number;recebido:boolean;
  abertas:number;atualizado:string;criado:string;previsto:number;realizado:number};
export type Avaliacao=Resumo & {veiculo:Veiculo;laudo:Laudo;recebimento:Recebimento|null;consultas:Consulta[];
  ordens:Ordem[];historico:{acao:string;quando:string;autor:string;motivo?:string}[]};
export type PainelPreparacao={resumos:Resumo[];atual:Avaliacao|null;clientes:Opcao[];fornecedores:Opcao[];
  minimo:number;estoque:{id:string;placa:string;modelo:string;marca:string}[]};
export type Operar=(acao:string,dados?:Record<string,unknown>)=>Promise<boolean>;
export type PedirPreparacao=(acao:string,dados?:Record<string,unknown>)=>Promise<PainelPreparacao>;
export type PropsFicha={atual:Avaliacao;painel:PainelPreparacao;ocupado:boolean;operar:Operar};
export const checklist=['Chave cópia','Certificado de garantia','Itens de segurança','Manual'];

export function simularCompra(referencia:number,previsto:number){
  const margem=Math.round(referencia*15/100);
  return {margem,teto:referencia-margem-previsto};
}
export function pendencias(r:Pick<Resumo,'status'|'bloqueado'|'fotos'|'venda'|'recebido'|'abertas'>,minimo:number){
  const itens:string[]=[];
  if(r.status!=='Aprovada')itens.push('Avaliação');
  if(r.bloqueado)itens.push('Bloqueio');
  if(!r.fotos||r.fotos<minimo)itens.push('Fotos');
  if(!r.venda)itens.push('Precificação');
  if(!r.recebido)itens.push('Recebimento');
  if(r.abertas>0)itens.push('Serviços');
  return {itens:[...itens,'Anúncios'],elegivel:itens.length===0};
}

// Relatório simples de uma página. Conteúdo e deslocamentos em ASCII, sem recursos externos.
export function relatorioConsulta(c:Consulta){
  if(c.resultado!=='Concluída')throw new Error('Concilie a consulta antes de abrir o relatório.');
  const texto=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9 .,:/\-]/g,' ');
  const linhas=['RP MOTORS     /     CONSULTA VEICULAR','SIMULACAO LOCAL   -   SEM VALIDADE OFICIAL',
    'Placa     '+c.placa,'Pesquisa     '+c.tipo,'Protocolo     '+c.protocolo,
    'Consulta     '+new Date(c.quando).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}),
    c.tipo==='Débitos'?'Debitos simulados     R$ 0,00':'Historico simulado     Nenhuma ocorrencia',
    'Custo simulado     R$ 12,00','O resultado usa apenas dados ficticios.'];
  const conteudo='BT 48 758 Td '+linhas.map((t,i)=>'/F1 '+(i?12:18)+' Tf ('+texto(t)+') Tj 0 -34 Td').join('\n')+' ET';
  const objetos=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+conteudo.length+' >>\nstream\n'+conteudo+'\nendstream'];
  let pdf='%PDF-1.4\n',indice='xref\n0 6\n0000000000 65535 f \n';
  objetos.forEach((obj,i)=>{
    indice+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  });
  return pdf+indice+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
}
