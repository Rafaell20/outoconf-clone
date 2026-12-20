import {expect,test,type Page} from '@playwright/test';
import {edicaoInicial} from '../../apps/painel/lib/anuncios';

const origem='https://exemplo.vercel.app';
const versao='e'.repeat(64);
const botao=(p:Page,name:string)=>p.getByRole('button',{name,exact:true});
const rotulosTeste=/homologação|de teste|banco local|dados fictícios|demonstração local|conta de teste|entrar com google|@example\.invalid/i;

async function abrir(page:Page,nome:string){
  const menu=botao(page,'Abrir menu');
  if(await menu.isVisible())await menu.click();
  const nav=page.getByRole('navigation',{name:'Principal'});
  await nav.getByRole('link',{name:nome,exact:true}).click();
}

// O terceiro cenário exercita somente a apresentação defensiva de um perfil reduzido.
for(const [titulo,usuario,inicio,gestor] of [
  ['gestor na raiz','gestor','/#custos',true],
  ['segunda conta de gestão','vendedor','/conta#equipe',true],
  ['restrições visuais de vendedor','vendedor','/conta#anuncios',false],
] as const)test('F6-H06 · produção · '+titulo,async({page})=>{
  const email=usuario+'@example.invalid';
  const loja='1',nome='Loja Horizonte';
  const painel={loja,nome,lojas:[{id:loja,nome}],gestor,producaoRestrita:true,permissoes:[],alertas:[],equipe:[],cota:2};
  const inesperadas:string[]=[];
  const gravadas:string[]=[];
  const contatos:Record<string,string>[]=[];
  const pessoa={id:'00000000-0000-4000-8000-000000000001',nome:'Cliente da loja',tipo:'PF',documento:'00000000000',
    email:'',telefone:'',detalhes:{},ativo:true,nascimento:null,criado:'2026-12-20T12:00:00Z',versao:1};
  const ciclo='00000000-0000-4000-8000-000000000002';
  const carro={id:'1',placa:'ABC1A23',marca:'Marca',modelo:'Carro',versaoModelo:'1.0',anoModelo:'2025',km:1000,
    canal:'Showroom',bloqueado:false,venda:6100000,totalFotos:0,versao:1,versaoEstoque:1,opcionais:'',
    vendido:false,apto:false,pendencias:['Fotos'],edicao:edicaoInicial,ofertas:[]};
  let sessao=false;
  await page.context().route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origem){inesperadas.push('Origem externa');return route.abort()}
    if(!url.pathname.startsWith('/api/')){
      if(req.method()!=='GET')return route.abort();
      const response=await route.fetch({url:'http://127.0.0.1:3192'+url.pathname+url.search,maxRedirects:0,
        headers:{host:url.host,'x-forwarded-proto':'https','x-forwarded-host':url.host}});
      return route.fulfill({response});
    }
    const headers=await req.allHeaders();
    const body=req.method()==='POST'?req.postDataJSON():{};
    if(req.method()==='POST'&&headers.origin!==origem)inesperadas.push('Origem inválida');
    const acao=body.acao,rota=url.pathname,conta=rota==='/api/conta';
    const sucesso=(data:unknown)=>route.fulfill({headers:{'x-conta-versao':versao},json:{data}});
    if(conta&&acao==='entrar'&&body.email===email)sessao=true;
    if(!sessao)return route.fulfill({status:401,json:{detail:'Entre novamente.'}});
    if(conta&&(acao==='painel'||acao==='entrar'))return sucesso({painel});
    if(headers['x-conta-versao']!==versao||(conta?body.loja:headers['x-rp-loja'])!==loja)inesperadas.push('Contexto da sessão');
    if(conta&&acao==='sair'){sessao=false;return sucesso({encerrada:true})}
    if(gestor&&rota==='/api/custos'){
      if(req.method()==='GET')return sucesso({loja,itens:[]});
      if(req.method()==='POST'){
        gravadas.push('custo');
        return sucesso({...body,valor:4500,id:'1',versao:1,pagamento:null});
      }
    }
    if(rota==='/api/estoque'&&acao==='listar')return sucesso({gestor,veiculos:[],filtros:{},verCompra:gestor,exportar:gestor});
    if(gestor&&rota==='/api/pessoas'&&['listar','opcoes','contato'].includes(acao)){
      if(acao==='contato')contatos.push(body.dados);
      return sucesso({pessoas:[pessoa],contatos:contatos.map((c,i)=>({...c,id:String(i),criado:pessoa.criado,
        veiculo:c.ciclo?'ABC1A23':''})),estoque:[{id:ciclo,nome:'ABC1A23'}],catalogo:[]});
    }
    if(rota==='/api/crm'&&acao==='listar')return sucesso({usuario:'1',gestor,leads:[],lotes:[],equipe:[],
      veiculos:[],clientes:[],config:{},agora:'2026-12-20T12:00:00Z'});
    if(gestor&&rota==='/api/preparacao'&&acao==='listar')return sucesso({resumos:[],atual:null,clientes:[],
      fornecedores:[],minimo:1,estoque:[]});
    if(gestor&&rota==='/api/anuncios'&&['listar','salvar'].includes(acao)){
      if(acao==='salvar')gravadas.push('anuncio');
      return sucesso({loja:nome,veiculos:[carro],contas:[],config:{modelo:'{modelo}',telefone:''},agora:'2026-12-20T12:00:00Z'});
    }
    inesperadas.push(rota+' '+acao);
    return route.fulfill({status:403,json:{detail:'Operação indisponível.'}});
  });
  await page.goto(inicio);
  const corpo=page.locator('body');
  await expect(page.getByRole('heading',{name:'Entrar na conta'})).toBeVisible();
  await expect(corpo).toContainText('Produção');
  await expect(corpo).not.toContainText(rotulosTeste);
  await page.getByLabel('E-mail',{exact:true}).fill(email);
  await page.getByLabel('Senha',{exact:true}).fill('senha-sintetica');
  await botao(page,'Entrar').click();
  if(inicio==='/#custos'){
    await botao(page,'Novo custo').click();
    await page.locator('input[name="descricao"]').fill('Lavagem');
    await page.locator('input[name="valor"]').fill('45,00');
    await page.locator('input[name="vencimento"]').fill('2026-12-21');
    await botao(page,'Salvar custo').click();
    await expect(page.getByRole('article').getByText('Lavagem',{exact:true})).toBeVisible();
    await expect(corpo).not.toContainText(rotulosTeste);
    await abrir(page,'Equipe');
  }
  if(gestor){
    await expect(page.getByRole('heading',{name:'Equipe',exact:true})).toBeVisible();
    await expect(botao(page,'Convidar vendedor')).toHaveCount(0);
    await expect(corpo).toContainText(/convites.*indisponíveis/i);
    await abrir(page,'Anúncios');
    await botao(page,'Abrir anúncio ABC1A23').click();
    await expect(corpo).toContainText(/portais.*sem conexão/i);
    for(const nome of ['Simular venda','Publicar','Conexões','Fila e retorno'])await expect(botao(page,nome)).toHaveCount(0);
    await botao(page,'Salvar anúncio').click();
    await expect.poll(()=>gravadas).toEqual(inicio==='/#custos'?['custo','anuncio']:['anuncio']);
    await abrir(page,'Preparação');
    await botao(page,'Nova avaliação').click();
    await expect(corpo).toContainText(/consulta veicular indisponível/i);
    await expect(botao(page,'Consultar placa')).toHaveCount(0);
    await expect(corpo).not.toContainText(/RPT1A23|Ativar simulador/);
    await abrir(page,'Estoque');
    await botao(page,'Nova entrada').click();
    await botao(page,'Compra').click();
    await expect(corpo).toContainText(/cadastro manual/i);
    await expect(corpo).not.toContainText(/RPT1A23|dados fictícios/i);
    await abrir(page,'Pessoas');
    await botao(page,'Novo interesse de Cliente da loja').click();
    const dialogo=page.getByRole('dialog');
    await expect(dialogo.getByLabel('Fonte do veículo')).toHaveCount(0);
    await dialogo.getByLabel('Origem do contato').selectOption('SAC');
    await dialogo.getByLabel('Veículo de interesse').selectOption(ciclo);
    await botao(page,'Registrar interesse').click();
    await expect(page.getByText('Interesse registrado.',{exact:true})).toBeVisible();
    await botao(page,'Novo contato').click();
    await dialogo.getByRole('combobox',{name:'Cliente',exact:true}).selectOption(pessoa.id);
    await dialogo.getByLabel('Origem do contato').selectOption('WhatsApp');
    await botao(page,'Registrar contato').click();
    await expect(page.getByText('Contato registrado.',{exact:true})).toBeVisible();
    expect(contatos).toEqual([{pessoa:pessoa.id,origem:'SAC',ciclo},{pessoa:pessoa.id,origem:'WhatsApp'}]);
  }else{
    await expect(page.getByRole('heading',{name:'Pátio vazio'})).toBeVisible();
    await expect(botao(page,'Nova entrada')).toHaveCount(0);
    await expect(page.locator('nav a[aria-label="Custos"],nav a[aria-label="Anúncios"]')).toHaveCount(0);
  }
  await abrir(page,'CRM');
  await botao(page,'Cadastro e filas').click();
  await expect(page.getByRole('heading',{name:'Novo atendimento'})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Origem',exact:true}).locator('option')).toHaveText(['Manual']);
  await expect(corpo).not.toContainText(/Simular integração de leads|dados fictícios/i);
  await expect(corpo).toContainText(/captação automática indisponível/i);
  if(gestor){
    await expect(corpo).not.toContainText(/fila de integração simulada/i);
    await botao(page,'Agenda').click();
    await expect(corpo).not.toContainText('Exigir negociação vinculada');
    await botao(page,'Lotes e automações').click();
    await botao(page,'Automações').click();
    await expect(page.getByLabel('Resgatar insucessos')).toBeVisible();
    await expect(corpo).not.toContainText(/simular pós-venda/i);
  }
  await abrir(page,'Catálogo');
  await expect(corpo).toContainText(/cotações fictícios/i);
  await botao(page,'Sair').click();
  await expect(page.getByRole('heading',{name:'Entrar na conta'})).toBeVisible();
  await expect(corpo).toContainText('Produção');
  await expect.poll(()=>sessao).toBe(false);
  expect(inesperadas).toEqual([]);
});
