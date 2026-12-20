'use client';

import { useEffect, useState } from 'react';
import { Icone, PerfilVeiculo } from '../icones';
import { moeda } from '../../lib/custos';

function Placa({letras}:{letras:string}){
  return <span className="placa" aria-label={'Placa '+letras}>
    <span>Brasil</span>{letras}
  </span>;
}

function CartaoVeiculo(){
  const [exibir,mostrar]=useState(false);
  return <section className="quadro cartao-auto" aria-label="Cartão do veículo">
    <div className="capa-auto">
      <Placa letras="ABC1D23"/>
      <PerfilVeiculo/>
      <span>Ilustração de teste</span>
    </div>
    <div className="ficha-auto">
      <h2>Sedã 1.6 automático</h2>
      <p>2023/2024 · 18.250 km · Flex</p>
      <div className="selos-auto">
        <span><Icone nome="pago"/>Próprio</span><span><Icone nome="loja"/>Showroom</span>
      </div>
      <div className="preco-auto">
        <div><small>Preço de venda</small><strong aria-live="polite">{exibir?moeda(7890000):'R$ •••'}</strong></div>
        <button className="primario" aria-pressed={exibir} onClick={()=>mostrar(!exibir)}>
          {exibir?'Ocultar preço':'Mostrar preço'}
        </button>
      </div>
    </div>
  </section>;
}

function Indicador(){
  return <section className="quadro amostra-kpi" aria-label="Indicador">
    <div className="rotulo">Veículos em estoque</div>
    <strong>24</strong>
    <svg viewBox="0 0 280 88" role="img" aria-label="Últimos seis meses com 12, 16, 14, 18, 20 e 24 veículos">
      <path d="M5 78H275M5 46H275M5 14H275" stroke="var(--line)" strokeWidth="1"/>
      <path d="M5 29H275" stroke="var(--previous)" strokeWidth="2" strokeDasharray="6 5"/>
      <path d="M6 72 59 48 112 60 165 36 218 24 271 0" transform="translate(0 5)" stroke="var(--series)" strokeWidth="3" strokeLinejoin="round" fill="none"/>
      <circle cx="271" cy="5" r="4" fill="var(--series)"/>
    </svg>
    <p><b>+20%</b> em relação ao mês anterior</p>
    <small>Linha contínua · Últimos seis meses<br/>Linha tracejada · Mês anterior, 20 veículos</small>
  </section>;
}

export default function Kit(){
  const [claro,tema]=useState(false);
  const [km,odometro]=useState('');
  const [retorno,validar]=useState<'erro'|'ok'|null>(null);
  useEffect(()=>{
    const modo=localStorage.getItem('tema')==='light';
    document.documentElement.dataset.theme=modo?'light':'dark';
    tema(modo);
  },[]);
  function alternar(){
    const valor=claro?'dark':'light';
    document.documentElement.dataset.theme=valor;
    localStorage.setItem('tema',valor);
    tema(!claro);
  }
  return <>
    <header><div className="barra">
      <strong className="logo"><i>RP</i> MOTORS</strong>
      <div className="espaco"/>
      <a href="/" className="planilha">Voltar ao painel</a>
      <button type="button" className="icone" aria-label="Alternar tema" onClick={alternar}><Icone nome={claro?'lua':'sol'}/></button>
    </div></header>
    <main className="kit">
      <span className="rotulo">RP Motors · Demonstração local</span>
      <h1>Kit visual</h1>
      <p>Veículo e indicadores fictícios. Nenhum dado será salvo.</p>
      <div className="amostras">
        <CartaoVeiculo/>
        <div>
          <Indicador/>
          <form className="quadro amostra-campo" noValidate onSubmit={e=>{
            e.preventDefault();
            validar(/^\d{1,7}$/.test(km)?'ok':'erro');
          }}>
            <label>Quilometragem
              <input inputMode="numeric" placeholder="Ex. 18250" required aria-invalid={retorno==='erro'}
                aria-describedby="estado-km" value={km} onChange={e=>{odometro(e.target.value);validar(null)}}/>
            </label>
            <div id="estado-km" aria-live="polite">
              {retorno==='erro'?<span className="erro">Use de um a sete dígitos, sem pontos.</span>:
                retorno==='ok'?<span className="mensagem">Quilometragem válida.</span>:<small>Informe um número inteiro em km.</small>}
            </div>
            <button>Validar quilometragem</button>
          </form>
        </div>
      </div>
    </main>
  </>;
}
