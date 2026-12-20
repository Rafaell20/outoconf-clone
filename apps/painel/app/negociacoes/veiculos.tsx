import {moeda} from '../../lib/custos';
import {Dinheiro,Perda} from '../estoque/valores';
import {Icone} from '../icones';
import {dia,tituloSaida,type Calculo,type Painel,type Rascunho} from './dados';

type Props={d:Rascunho;p:Painel;calculo:Calculo;mudar:(parte:Partial<Rascunho>)=>void};
export default function Veiculos({d,p,calculo:c,mudar}:Props){
  const v=d.entrada;
  const alterar=(parte:Partial<typeof v>)=>mudar({entrada:{...v,...parte}});
  const manual=d.tipo!=='Venda';
  const placaOpcional=v.zeroKm||v.autopropelido;
  const opcoes=p.veiculos.filter(x=>(!c.lead?.ciclo||x.id===c.lead.ciclo)&&(!x.consignado||d.tipo==='Venda'));
  function campo(chave:keyof typeof v,nome:string,max=100,numerico=false,obrigatorio=true){
    return <label>{nome}
      <input value={String(v[chave])} maxLength={max} autoComplete="off" required={obrigatorio}
        inputMode={numerico?'numeric':'text'}
        onChange={e=>alterar({[chave]:['chassi','placa'].includes(chave)?e.target.value.toUpperCase():e.target.value})}/>
    </label>;
  }
  return <div className="ng-blocos">
    {d.tipo!=='Compra'&&<div className="ng-campos">
      <h3>Saída do estoque</h3>
      <label>Veículo de saída
        <select required value={d.ciclo} onChange={e=>{
          const saida=opcoes.find(x=>x.id===e.target.value);
          mudar({ciclo:e.target.value,versaoEstoque:saida?.versao});
        }}>
          <option value="">Selecione um veículo</option>
          {opcoes.map(x=><option key={x.id} value={x.id}>{tituloSaida(x)} · {moeda(x.venda)}{x.consignado?' · Consignado':''}</option>)}
        </select>
      </label>
      {d.tipo==='Troca'&&<small>A troca aceita somente veículos próprios na saída. Para um consignado, selecione Venda na etapa Tipo.</small>}
      {!opcoes.length&&<p className="ng-nota">{c.lead?.ciclo?'O veículo do atendimento não está disponível. Volte à etapa Cliente para rever o vínculo.':'Nenhum veículo disponível. Confira o estoque e os bloqueios.'}</p>}
      {c.saida&&<div className="ng-par ng-faixa"><span><Icone nome="estoque"/> {c.saida.marca} {c.saida.modelo}</span>
        <strong>{moeda(c.saida.venda)}</strong>
      </div>}
      {c.saida?.consignado&&<p className="ng-nota">Veículo consignado. O comprador precisa ser diferente do proprietário.
        {c.saida.prazo&&' Prazo de consignação até '+dia(c.saida.prazo)+'.'}</p>}
      {c.saida&&c.saida.versao!==d.versaoEstoque&&<div className="ng-nota">
        <p>O veículo foi atualizado no estoque. Revise os dados e o preço acima para continuar.</p>
        <button type="button" onClick={()=>mudar({versaoEstoque:c.saida?.versao})}>Usar dados atuais</button>
      </div>}
    </div>}
    {manual&&<div className="ng-campos">
      <div><h3>{d.tipo==='Troca'?'Entrada da troca':'Veículo de compra'}</h3>
        <small>Identificação manual · Proprietário anterior — {c.cliente?.nome}</small>
      </div>
      <div className="ng-grade">
        <label>Tipo de veículo<select value={v.tipo} onChange={e=>alterar({tipo:e.target.value as typeof v.tipo})}>
          <option>Carro</option><option>Moto</option><option>Caminhão</option>
        </select></label>
        <label>Canal de venda<select value={v.canal} onChange={e=>alterar({canal:e.target.value as typeof v.canal})}>
          <option>Showroom</option><option>Atacado</option>
        </select></label>
      </div>
      <div className="ng-linha">
        <label className="ng-opcao"><input type="checkbox" checked={v.zeroKm} onChange={e=>alterar({zeroKm:e.target.checked})}/>Zero km</label>
        <label className="ng-opcao"><input type="checkbox" checked={v.autopropelido} onChange={e=>alterar({autopropelido:e.target.checked})}/>Autopropelido</label>
      </div>
      {placaOpcional&&<small>Para este veículo a placa é opcional.</small>}
      <div className="ng-grade">
        {campo('placa','Placa',8,false,!placaOpcional)}
        {campo('chassi','Chassi',17)}
        {campo('marca','Marca')}{campo('modelo','Modelo')}
        {campo('versaoModelo','Versão')}{campo('cor','Cor',60)}
        {campo('anoFabricacao','Ano de fabricação',4,true)}{campo('anoModelo','Ano modelo',4,true)}
        {campo('km','Quilometragem',7,true)}
        {v.tipo==='Caminhão'&&<>{campo('tracao','Tração',120)}{campo('cabine','Cabine',120)}</>}
      </div>
      {v.autopropelido&&<>
        <small>Preencha ao menos o número de série ou o motor.</small>
        <div className="ng-grade">{campo('serie','Número de série',60,false,false)}{campo('motor','Motor',60,false,false)}</div>
      </>}
      <label>Opcionais do veículo<input maxLength={600} value={v.opcionais} onChange={e=>alterar({opcionais:e.target.value})}/></label>
      <div className="ng-grade">
        <Dinheiro obrigatorio rotulo={d.tipo==='Troca'?'Avaliação da troca':'Valor de compra'} texto={v.compra} alterar={compra=>alterar({compra})}/>
        <Dinheiro obrigatorio rotulo="Preço de revenda" texto={v.venda} alterar={venda=>alterar({venda})}/>
      </div>
      {c.entrada&&<Perda modalidade={c.entrada.modalidade} base={c.entrada.compra||null} venda={Number.isFinite(c.entrada.venda)?c.entrada.venda:null}/>}
    </div>}
  </div>;
}
