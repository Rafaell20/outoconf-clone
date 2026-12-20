import type {Documento} from './documentos.ts';

// Formato de emissão v1. O PDF original depende exclusivamente dos campos
// imutáveis da emissão. Nem a hora de download nem o envelope o alteram.
const especiais='€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ';
const regular=(c:string)=>c>=' '&&c<='~'||c>='\u00a0'&&c<='ÿ';
export function textoCompativel(texto:string){
  return Array.from(texto.normalize('NFC')).every(c=>regular(c)||'\r\n\t'.includes(c)||c!=='\0'&&especiais.includes(c));
}
function literal(texto:string){
  let saida='';
  for(const c of texto.normalize('NFC')){
    if(c==='('||c===')'||c==='\\')saida+='\\'+c;
    else if(regular(c))saida+=c;
    else if(c!=='\0'&&especiais.includes(c))saida+=String.fromCharCode(128+especiais.indexOf(c));
    else throw new Error('Há um caractere incompatível com o PDF. Revise o texto da minuta.');
  }
  return '('+saida+')';
}
function linhas(s:string,limite:number){
  const resultado:string[]=[];
  for(let linha of s.normalize('NFC').replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n')){
    while(linha.length>limite){
      const espaco=linha.lastIndexOf(' ',limite);
      const corte=espaco>limite/2?espaco:limite;
      resultado.push(linha.slice(0,corte));
      linha=linha.slice(corte+Number(linha[corte]===' '));
    }
    resultado.push(linha);
  }
  return resultado;
}
function instante(iso:string){
  const d=new Date(iso).toISOString();
  return d.slice(0,10).split('-').reverse().join('/')+' às '+d.slice(11,16)+' UTC';
}
const tinta='0.08 0.14 0.12',verde='0.02 0.36 0.20',cinza='0.27 0.33 0.31';
function texto(x:number,y:number,s:string,tamanho=10,fonte='F1',cor=tinta){
  return 'BT '+cor+' rg /'+fonte+' '+tamanho+' Tf '+x+' '+y+' Td '+literal(s)+' Tj ET\n';
}
const barra=(y:number)=>'0.78 0.83 0.81 rg 46 '+y+' 503 0.8 re f\n';

export function pdfNegociacao(d:Documento,comprovante=false){
  if(comprovante&&(d.estado!=='Assinado'||!d.concluidoEm||!d.signatarios.length||d.signatarios.some(p=>!p.assinadoEm)))
    throw new Error('A simulação exige todas as assinaturas antes de gerar o comprovante.');
  const paginas:string[]=[];
  let y=0;
  const pagina=()=>{
    const etiqueta=comprovante?'SIMULAÇÃO DE ASSINATURA':'MINUTA PARA CONFERÊNCIA';
    paginas.push('0.08 0.14 0.12 rg 0 778 595 64 re f\n'+texto(46,803,'RP',17,'F2','0.37 0.90 0.35')+
      texto(74,803,'MOTORS',14,'F2','1 1 1')+texto(346,804,etiqueta,11,'F2','1 1 1')+
      texto(46,748,'NEGOCIAÇÃO  #'+String(d.numero).padStart(4,'0')+'    /    '+d.tipo.toUpperCase(),10,'F2',verde)+
      texto(352,748,'Modelo v'+d.versaoModelo+'   ·   Emissão '+d.versao,10,'F1',cinza)+barra(735));
    y=708;
  };
  function adicionar(s:string,fonte='F3',tamanho=10,altura=15,cor=tinta,limite=82){
    for(const linha of linhas(s,limite)){
      if(y<91)pagina();
      paginas[paginas.length-1]+=texto(46,y,linha,tamanho,fonte,cor);
      y-=altura;
    }
  }
  pagina();
  adicionar(d.titulo,'F2',17,22,tinta,30);
  y-=5;
  adicionar('Loja  ·  '+d.loja,'F3',10,15,cinza);
  adicionar('Cliente  ·  '+d.cliente,'F3',10,15,cinza);
  const total=(d.total/100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g,' ').replace('.',',').replaceAll(' ','.');
  adicionar('Placa  ·  '+(d.placa||'Sem placa')+'     /     Total  ·  R$ '+total,'F3',10,15,cinza);
  adicionar('Emissão  ·  '+instante(d.quando)+' por '+d.autor,'F3',10,15,cinza);
  y-=15;
  adicionar(d.conteudo);
  if(comprovante){
    if(y<199)pagina();
    y-=19;
    adicionar('Registro de assinaturas simuladas','F2',14,21,verde,34);
    adicionar('Conclusão do teste em '+instante(d.concluidoEm!));
    for(const parte of d.signatarios){
      if(y<158)pagina();
      y-=9;
      adicionar(parte.nome+'  ·  '+parte.papel);
      adicionar('Confirmação simulada em '+instante(parte.assinadoEm!),'F3',10,15,cinza);
    }
  }
  // Strings de um byte. A tabela xref e o tamanho de cada stream são medidos
  // na mesma codificação que será baixada pelo navegador.
  const objetos=['<< /Type /Catalog /Pages 2 0 R >>','',
    ...['Helvetica','Helvetica-Bold','Courier'].map(nome=>
      '<< /Type /Font /Subtype /Type1 /BaseFont /'+nome+' /Encoding /WinAnsiEncoding >>')];
  const refs:string[]=[];
  paginas.forEach((conteudo,i)=>{
    const aviso=comprovante?'SIMULAÇÃO LOCAL  ·  Sem assinatura digital real':'Documento de conferência  ·  Sem assinatura digital';
    const dados=conteudo+barra(73)+texto(46,54,aviso,9,'F2',verde)+
      texto(46,37,'Emissão  '+d.id,8,'F3',cinza)+texto(469,46,(i+1)+' / '+paginas.length,10,'F2');
    const id=objetos.length+1;
    refs.push(id+' 0 R');
    objetos.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents '+(id+1)+' 0 R >>',
      '<< /Length '+dados.length+' >>\nstream\n'+dados+'endstream');
  });
  objetos[1]='<< /Type /Pages /Count '+refs.length+' /Kids ['+refs.join(' ')+'] >>';
  let pdf='%PDF-1.4\n%âãÏÓ\n',indice='xref\n0 '+(objetos.length+1)+'\n0000000000 65535 f \n';
  objetos.forEach((obj,i)=>{
    indice+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  });
  pdf+=indice+'trailer\n<< /Size '+(objetos.length+1)+' /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
  const bytes=new Uint8Array(pdf.length);
  for(let i=0;i<pdf.length;i++)bytes[i]=pdf.charCodeAt(i);
  return bytes;
}
export function baixarDocumento(d:Documento,comprovante=false){
  const url=URL.createObjectURL(new Blob([pdfNegociacao(d,comprovante)],{type:'application/pdf'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=(comprovante?'Simulacao':'Minuta')+'-'+d.numero+'-'+d.id+'.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
