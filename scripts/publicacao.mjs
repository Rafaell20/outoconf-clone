import { lstatSync,readFileSync,realpathSync } from 'node:fs';
import { relative,isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

const reservado=/(^|\/)(?:\.piloto|\.supabase|\.vercel|\.next|node_modules|test-results|playwright-report|backups|exports|private|rp-motors(?:-privado)?|docs\/(?:agentes|anexos|interno)|public\/brand|supabase\/\.temp)(?:\/|$)/i;
const formato=/\.(?:xlsx?|xlsm|csv|pdf|zip|dump|bak|backup|bundle|sql\.gz|trace|webm|har|log|pem|key|p12|pfx|jks|local)$/i;
const segredos=[
  /\bsb_secret_[a-z0-9_-]+/i,
  /\b(?:gh[pousr]_|github_pat_|sbp_)[a-z0-9_]{20,}/i,
  /-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----/,
  /postgres(?:ql)?:\/\/[^/\s:@]+:[^/\s@]+@/i,
  /\beyJ[\w-]+\.[\w-]{10,}\.[\w-]{10,}\b/,
  /^\s*(?:SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY|DATABASE_URL|GITHUB_TOKEN|VERCEL_TOKEN)\s*=\s*["']?[^\s"'#]+/im,
];

function verificarCaminho(caminho){
  const nome=caminho.replaceAll('\\','/');
  if(!nome||isAbsolute(nome)||nome.split('/').includes('..')||reservado.test(nome)||formato.test(nome)||
    /(^|\/)(?:\.env(?!\.example$)(?:\.|$)|PRD\.md$|Plano-RP-Motors\.html$)/i.test(nome))
    throw Error('Caminho reservado para uso interno.');
}

function verificarTexto(texto){
  if(segredos.some(padrao=>padrao.test(texto))) throw Error('Possível credencial no conteúdo.');
}

export function verificarArquivo(caminho,conteudo){
  verificarCaminho(caminho);
  if(conteudo.includes(0)) throw Error('Binário sem revisão de publicação.');
  verificarTexto(conteudo.toString('utf8'));
}

// Recebe os nomes do índice em formato NUL. Não percorre diretórios privados.
function conferirIndice(){
  const entradas=readFileSync(0,'utf8').split('\0').filter(Boolean);
  if(!entradas.length) throw Error('Índice Git ausente.');
  const raiz=realpathSync('.');
  for(const entrada of entradas){
    const linha=/^100(?:644|755) [a-f0-9]+ 0\t(.+)$/s.exec(entrada);
    if(!linha) throw Error('Entrada do Git inválida, em conflito ou vinculada.');
    const caminho=linha[1];
    verificarCaminho(caminho);
    const local=relative(raiz,realpathSync(caminho));
    if(isAbsolute(local)||local.split(/[\\/]/).includes('..')||!lstatSync(caminho).isFile())
      throw Error('Entrada fora do repositório.');
    verificarArquivo(caminho,readFileSync(caminho));
  }
  console.log(entradas.length+' arquivos de trabalho verificados.');
}

// Histórico em fluxo. Conferir também linhas adicionadas e depois removidas.
async function conferirDiff(historico){
  let revisoes=0;
  for await(const linha of createInterface({input:process.stdin,crlfDelay:Infinity})){
    if(linha.startsWith('commit ')) revisoes++;
    if(linha.startsWith('+++ b/')) verificarCaminho(linha.slice(6).split('\t')[0]);
    else if(linha.startsWith('+++ "')) throw Error('Nome de arquivo escapado. Revise a entrada.');
    else if(linha.startsWith('Binary files ')) throw Error('Binário no histórico.');
    // Mensagens de commit e conteúdo adicionado, inclusive linhas que começam com ++.
    if(linha.startsWith('+') || linha.startsWith('    ')) verificarTexto(linha.trimStart().replace(/^\+/, ''));
  }
  if(historico&&!revisoes) throw Error('Histórico Git ausente.');
  console.log(historico?revisoes+' revisões verificadas.':'Alterações preparadas verificadas.');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.includes('--historico')) await conferirDiff(true);
    else if(process.argv.includes('--preparado')) await conferirDiff(false);
    else conferirIndice();
  }catch{
    console.error('Publicação bloqueada. Revise os arquivos, as credenciais e o histórico localmente.');
    process.exitCode=1;
  }
}
