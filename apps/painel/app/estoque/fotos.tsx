import { useState } from 'react';
import { Icone } from '../icones';

async function reduzir(arquivo: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type)) throw new Error('Formato não aceito.');
  const imagem = await createImageBitmap(arquivo);
  try {
    const tela = document.createElement('canvas');
    const ctx = tela.getContext('2d', { alpha: false });
    if (!ctx || !imagem.width || !imagem.height) throw new Error('Imagem inválida.');
    let escala = Math.min(1, 1280 / Math.max(imagem.width, imagem.height));
    for (let n = 0; n < 6; n++) {
      tela.width = Math.max(1, Math.round(imagem.width * escala));
      tela.height = Math.max(1, Math.round(imagem.height * escala));
      ctx.drawImage(imagem, 0, 0, tela.width, tela.height);
      const jpeg = tela.toDataURL('image/jpeg', 0.82);
      if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length <= 300000) return jpeg;
      escala *= 0.75;
    }
    throw new Error('Não foi possível reduzir a foto.');
  } finally { imagem.close(); }
}

type Props = {
  fotos: string[];
  gestor: boolean;
  ocupado: boolean;
  processando: (ativo: boolean) => void;
  atualizar: (fotos: string[]) => void;
};

export default function Fotos({ fotos, gestor, ocupado, processando, atualizar }: Props) {
  const [falhas, avisar] = useState<string[]>([]);
  const [progresso, informar] = useState('');

  async function adicionar(arquivos: File[]) {
    if (ocupado || !arquivos.length) return;
    processando(true);
    avisar([]);
    const proximas = [...fotos];
    const erros: string[] = [];
    try {
      for (const [i, arquivo] of arquivos.entries()) {
        if (proximas.length >= 6) {
          erros.push('Limite de seis fotos atingido. Arquivos restantes sem inclusão.');
          break;
        }
        informar('Preparando foto ' + (i + 1) + ' de ' + arquivos.length + '…');
        try { proximas.push(await reduzir(arquivo)); }
        catch { erros.push('Confira ' + arquivo.name + '. Não foi possível ler esta foto.'); }
      }
      if (proximas.length !== fotos.length) atualizar(proximas);
      avisar(erros);
    } finally { processando(false); informar(''); }
  }
  function mover(indice: number, destino: number) {
    const proximas = [...fotos];
    const [foto] = proximas.splice(indice, 1);
    proximas.splice(destino, 0, foto);
    atualizar(proximas);
  }

  return <section className="et-fotos" aria-label="Fotos do veículo">
    <div className="et-topo">
      <h4>Fotos · {fotos.length} de 6</h4>
      {gestor && fotos.length > 0 && <button type="button" disabled={ocupado}
        onClick={() => { avisar([]); atualizar([]); }}>Excluir todas as fotos</button>}
    </div>
    {gestor && <>
      <label>Adicionar fotos
        <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={ocupado || fotos.length >= 6}
          onChange={e => {
            const arquivos = Array.from(e.target.files ?? []);
            e.target.value = '';
            void adicionar(arquivos);
          }} />
      </label>
      <small>A primeira imagem é a capa. Escolha JPEG, PNG ou WebP. Salve a ficha para confirmar a ordem.</small>
    </>}
    {progresso && <p role="status">{progresso}</p>}
    {!!falhas.length && <div className="et-erro" role="alert">
      {falhas.map((f, i) => <p key={i}>{f}</p>)}
    </div>}
    {fotos.length === 0 ? <p className="et-nota">Nenhuma foto adicionada.</p> :
      <ol>{fotos.map((foto, i) => <li key={i}>
        <img src={foto} alt={'Foto ' + (i + 1)} />
        <div className="et-topo">
          <strong>{i === 0 ? 'Capa' : 'Foto ' + (i + 1)}</strong>
          <a href={foto} download={'foto-' + (i + 1) + '.jpg'} aria-label={'Baixar foto ' + (i + 1)}>Baixar</a>
        </div>
        {gestor && <>
          <div className="et-ordem">
            <button type="button" aria-label={'Mover foto ' + (i + 1) + ' para a esquerda'}
              disabled={!i || ocupado} onClick={() => mover(i, i - 1)}><Icone nome="antes" /></button>
            <button type="button" aria-label={'Mover foto ' + (i + 1) + ' para a direita'}
              disabled={i === fotos.length - 1 || ocupado} onClick={() => mover(i, i + 1)}><Icone nome="depois" /></button>
            <button type="button" aria-label={'Remover foto ' + (i + 1)} disabled={ocupado}
              onClick={() => atualizar(fotos.filter((_, pos) => pos !== i))}><Icone nome="fechar" /></button>
          </div>
          {i > 0 && <button type="button" aria-label={'Definir capa da foto ' + (i + 1)} disabled={ocupado}
            onClick={() => mover(i, 0)}>Definir capa</button>}
        </>}
      </li>)}</ol>}
  </section>;
}
