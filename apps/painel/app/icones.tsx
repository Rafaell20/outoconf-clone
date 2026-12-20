const icones = {
  negociacoes:'M3 7h17l-4-4m5 14H4l4 4M3 7v4m18 6v-4',
  anuncios:'M3 9h5l11-5v16L8 15H3zM8 9v6l2 6H6l-2-6m18-6v6',
  preparacao:'M8 5H4v16h16V5h-4M8 3h8v5H8zM8 14l3 3 5-6',
  pessoas:'M5 3h15v18H5zM3 7h3M3 12h3M3 17h3M15 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M9 17a3.5 3.5 0 0 1 7 0',
  equipe:'M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3 3 0 0 1 0 6m1 3a5 5 0 0 1 5 5v1',
  estoque:'M3 11l3-6h12l3 6M3 11h18v7H3zM5 18v2m14-2v2M6 14h2m8 0h2',
  sessoes:'M3 4h18v13H3zM12 17v3m-4 0h8',
  sino:'M5 10a7 7 0 0 1 14 0v3l2 4H3l2-4zM9 20q3 3 6 0M12 2v1',
  inicio:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  agenda:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2',
  arquivo:'M5 21V3h10l4 4v14H5ZM14 3v5h5M8 12h8m-8 4h8M12 12v4',
  menu:'M3 6h18M3 12h18M3 18h18',
  lateral:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM9 3v18',
  antes:'m15 6-6 6 6 6',depois:'m9 6 6 6-6 6',
  alerta:'M12 8v5m0 3v.2M10 4 2 18q-1 2 2 2h16q3 0 2-2L14 4q-2-3-4 0Z',
  loja:'M4 12v9h16v-9M2 9l3-6h14l3 6q-1 6-7 2-3 4-6 0Q3 15 2 9ZM9 21v-6h6v6',
  atualizar:'M21 10a9 9 0 1 0-2 8M21 4v6h-6',
  grafico:'M3 4v16h18M6 15l4-5 4 2 6-7',
  sol:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  lua:'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  mais:'M5 12h14M12 5v14', seta:'M4 12h16m-6-6 6 6-6 6',
  sair:'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5', fechar:'m6 6 12 12M6 18 18 6',
  busca:'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0M15 15l6 6',
  pago:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12l3 3 5-6',
  aberto:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  carteira:'M20 9V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-6v3h6',
  relatorio:'M4 20h16M6 16v-5m6 5V4m6 12V8'
};
export function Icone({nome}:{nome:keyof typeof icones}){
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icones[nome]}/></svg>;
}

export function PerfilVeiculo() {
  return <svg viewBox="0 0 640 215" aria-hidden="true" className="carro" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <g opacity=".26" strokeDasharray="4 5" strokeWidth="1"><path d="M6 158H634M132 30V210M502 30V210M210 12H420M6 200H634"/></g>
    <path d="M79 165L31 154 19 143 26 124 24 86 42 81 142 62Q182 35 260 30L326 29Q357 29 415 65L449 79Q549 89 596 111L612 128 618 150 603 163 557 164M183 165L449 165"/>
    <path d="M79 165a53 53 0 1 1 106 0M449 165a53 53 0 1 1 106 0M136 78l73-38 60-4 59 1q31 1 105 44l-240-1ZM259 37l-10 43M272 36l-8 45M254 82l4 71 107 1 47-7 3-65M290 93h24M23 98l45 8 22-11-65-6M545 107l46 6 12 13-43-10Z" opacity=".86"/>
    <path d="M184 151L395 143 444 106M395 96L183 105M580 142h31M192 172h252" strokeWidth="3"/>
    {[132,502].map(x=><g key={x} transform={'translate('+x+' 158)'}><circle r="41"/><circle r="29" opacity=".65"/><circle r="7"/>{[0,72,144,216,288].map(a=><path key={a} transform={'rotate('+a+')'} d="M-3-7-9-27M3-7 8-27" opacity=".75"/>)}</g>)}
  </svg>;
}
