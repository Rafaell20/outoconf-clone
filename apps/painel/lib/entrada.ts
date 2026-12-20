import {catalogoFicticio,exemploInicial} from './catalogo.ts';
import type {EntradaVeiculo} from './estoque.ts';

const pesos=[8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2];
const letras='ABCDEFGHJKLMNPRSTUVWXYZ';
const valores='12345678123457923456789';
const campos=new Set(['tracao','cabine','especie','categoria','corSecundaria','combustivel','portas','carroceria',
  'cambio','garantia','vencimentoGarantia','publicado']);
const texto=(v:unknown,max:number,obrigatorio=false):v is string=>
  typeof v==='string'&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)&&(!obrigatorio||!!v.trim());

// O piloto usa o dígito da nona posição. Exceções por categoria exigem validação antes de receber dados reais.
export function digitoChassi(chassi:string):string{
  if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(chassi))return '';
  let total=0;
  for(let i=0;i<pesos.length;i++){
    const indice=letras.indexOf(chassi[i]);
    total+=pesos[i]*Number(indice<0?chassi[i]:valores[indice]);
  }
  return '0123456789X'[total%11];
}

export function placaValida(placa:string):boolean{
  return /^[a-z]{3}-?\d[a-z0-9]\d{2}$/i.test(placa.trim());
}

export function consultarPlaca(placa:string):Partial<EntradaVeiculo>|null{
  if(!placaValida(placa)||placa.toUpperCase().replace('-','').trim()!=='RPT1A23')return null;
  const {anoFabricacao,anoModelo,marca,modelo,versao}=exemploInicial;
  return {placa:'RPT1A23',chassi:'9RPTEST0600000001',marca,modelo,versaoModelo:versao,cor:'Prata',
    tipo:'Carro',km:14500,anoModelo,anoFabricacao,semFipe:false};
}

const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const valor=(v:unknown,minimo=0)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=minimo&&v<=99999999999;
const erro=(campo:string,motivo:string)=>({campo,motivo});
function prazoValido(data:unknown){
  if(typeof data!=='string'||!/^\d{4}-\d\d-\d\d$/.test(data))return false;
  const prazo=new Date(data+'T00:00:00Z');
  const hoje=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  return !isNaN(prazo.getTime())&&prazo.toISOString().slice(0,10)===data&&data>=hoje;
}

type AcaoEntrada='entrar'|'importar';
export function validarEntrada(d:unknown,acao:AcaoEntrada='entrar'):string|null{
  return erroEntrada(d,acao)?.motivo??null;
}

export function erroEntrada(d:unknown,acao:AcaoEntrada){
  if(!d||typeof d!=='object'||Array.isArray(d))return erro('entrada','Confira os dados da entrada.');
  const v=d as EntradaVeiculo;
  if(!uuid(v.chave))return erro('chave','Identificador da entrada inválido.');
  if(!['Compra','Troca','Consignação'].includes(v.modalidade))return erro('modalidade','Selecione a modalidade.');
  if(!['Carro','Moto','Caminhão'].includes(v.tipo)||!['Showroom','Atacado'].includes(v.canal))
    return erro('tipo','Confira o tipo do veículo e o canal de venda.');
  if([v.autopropelido,v.semFipe,v.zeroKm].some(x=>typeof x!=='boolean'))return erro('entrada','Confira as opções do veículo.');
  if(!texto(v.placa,7)||!(v.placa===''&&(v.zeroKm||v.autopropelido))&&!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(v.placa))
    return erro('placa','Use placa ABC1234 ou ABC1D23. Só zero km e autopropelido podem ficar sem placa.');
  if(!texto(v.chassi,17,true)||!digitoChassi(v.chassi)||digitoChassi(v.chassi)!==v.chassi[8]||/^(.)\1+$/.test(v.chassi))
    return erro('chassi','Confira os 17 caracteres e o dígito verificador do chassi.');
  if(!texto(v.serie,60)||!texto(v.motor,60)||(v.autopropelido&&!v.serie.trim()&&!v.motor.trim()))
    return erro('serie','Informe a série ou o motor do autopropelido.');
  if(!Number.isInteger(v.km)||v.km<0||v.km>9999999)return erro('km','Informe a quilometragem inteira de 0 a 9.999.999.');
  if(!valor(v.venda))return erro('venda','Confira o valor de venda.');
  // A planilha histórica preserva a base original e não formaliza novas negociações.
  const troca=acao==='entrar'&&v.modalidade==='Troca';
  const consignado=acao==='entrar'&&v.modalidade==='Consignação';
  if(troca||consignado){
    if(!uuid(v.cliente))return erro('cliente','Selecione um cliente ativo desta loja.');
  }else if(v.cliente!==undefined)return erro('cliente','Esta entrada não admite vínculo de cliente.');
  if(consignado){
    if(v.compra!==undefined)return erro('compra','Consignação usa o repasse em lugar do valor de compra.');
    if(!valor(v.repasse,1))return erro('repasse','Informe um repasse maior que zero.');
    if(!valor(v.comissao))return erro('comissao','Confira a comissão acordada.');
    if(!prazoValido(v.prazo))return erro('prazo','Escolha um prazo válido a partir de hoje.');
    if(v.contrato!==undefined&&!texto(v.contrato,120))return erro('contrato','Use até 120 caracteres na referência do contrato.');
  }else{
    if([v.repasse,v.comissao,v.prazo,v.contrato].some(x=>x!==undefined))
      return erro('modalidade','As condições de consignação não se aplicam a esta entrada.');
    if(troca&&!valor(v.compra,1))return erro('compra','Informe uma avaliação maior que zero.');
    if(!valor(v.compra))return erro('compra','Confira o valor de compra.');
  }
  if(![v.marca,v.modelo,v.versaoModelo].every(x=>texto(x,100,true))||!texto(v.cor,60,true))
    return erro('entrada','Preencha marca, modelo, versão e cor.');
  const ano=Number(v.anoFabricacao);
  if(![v.anoModelo,v.anoFabricacao].every(a=>typeof a==='string'&&/^\d{4}$/.test(a))||
     ano<1900||ano>new Date().getFullYear()+1||![ano,ano+1].includes(Number(v.anoModelo)))
    return erro('anoModelo','Confira o ano de fabricação. O ano modelo deve ser o mesmo ou o seguinte.');
  if(!v.semFipe&&catalogoFicticio.consultar({...v,versao:v.versaoModelo,mes:exemploInicial.mes}).estado==='invalida')
    return erro('modelo','Selecione uma combinação do catálogo ou revise os dados em Sem FIPE.');
  const info=v.detalhes;
  if(!info||typeof info!=='object'||Array.isArray(info)||Object.entries(info).some(([k,x])=>!campos.has(k)||!texto(x,120)))
    return erro('detalhes','Confira os detalhes da ficha técnica.');
  if(v.tipo==='Caminhão'&&(!info.tracao?.trim()||!info.cabine?.trim()))return erro('detalhes','Informe tração e cabine do caminhão.');
  if(typeof v.opcionais!=='string'||v.opcionais.length>600||v.opcionais.includes('\0'))
    return erro('opcionais','Descreva os opcionais em até 600 caracteres.');
  return null;
}
