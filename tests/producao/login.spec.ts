import {expect,test,type Page,type Route} from '@playwright/test';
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

async function simularAPI(page:Page,inesperadas:string[],responder:(route:Route)=>Promise<void>){
  await page.context().route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origem){inesperadas.push('Origem externa');return route.abort()}
    if(!url.pathname.startsWith('/api/')){
      if(req.method()!=='GET')return route.abort();
      const response=await route.fetch({url:'http://127.0.0.1:3192'+url.pathname+url.search,maxRedirects:0,
        headers:{host:url.host,'x-forwarded-proto':'https','x-forwarded-host':url.host}});
      return route.fulfill({response});
    }
    if(req.method()==='POST'&&(await req.allHeaders()).origin!==origem)inesperadas.push('Origem inválida');
    await responder(route);
  });
}

for(const inicio of ['/','/conta'])
test('F6-H07 · cadastro autorizado sem login automático em '+inicio,async({page})=>{
  const email='gestor@example.invalid',senha='á'.repeat(36);
  const inesperadas:string[]=[],envios:unknown[]=[];
  const respostas=[422,429,503,200];
  await simularAPI(page,inesperadas,async route=>{
    const req=route.request(),body=req.postDataJSON();
    if(req.url()===origem+'/api/conta'&&body.acao==='painel')return route.fulfill({status:401,json:{}});
    if(req.url()===origem+'/api/conta'&&body.acao==='cadastrar'){
      envios.push(body);
      const status=respostas.shift()??500;
      return route.fulfill({status,json:status===200?{data:{cadastro:'confirmar'}}:{detail:'detalhe-privado '+email}});
    }
    inesperadas.push(body.acao);
    await route.fulfill({status:403,json:{}});
  });
  await page.goto(inicio);
  const entrar=page.getByRole('heading',{name:'Entrar na conta'});
  const criar=botao(page,'Criar conta');
  const erro=page.locator('main').getByRole('alert');
  await criar.click();
  await expect(page.getByRole('heading',{name:'Criar conta'})).toBeVisible();
  await expect(page.locator('main')).toContainText(/e-mail autorizado/i);
  await botao(page,'Voltar ao login').click();
  await expect(entrar).toBeVisible();
  await criar.click();
  await page.getByLabel('E-mail',{exact:true}).fill(email);
  const senhaCampo=page.getByLabel('Senha',{exact:true});
  const confirmacao=page.getByLabel('Confirmar senha',{exact:true});
  for(const [valor,repeticao,aviso] of [
    ['curta','curta',/8 caracteres/],['á'.repeat(37),'á'.repeat(37),/72 bytes/],
    [senha,'outra-senha',/senhas não coincidem/i],
  ] as const){
    await senhaCampo.fill(valor);
    await confirmacao.fill(repeticao);
    await criar.click();
    await expect(erro).toContainText(aviso);
  }
  expect(envios).toHaveLength(0);
  for(const aviso of [/e-mail autorizado/i,/tentativas/i,/indisponível/i]){
    await senhaCampo.fill(senha);
    await confirmacao.fill(senha);
    await criar.click();
    await expect(erro).toContainText(aviso);
    await expect(page.locator('body')).not.toContainText(/detalhe-privado|@example\.invalid/);
  }
  await senhaCampo.fill(senha);
  await confirmacao.fill(senha);
  await criar.click();
  await expect(entrar).toBeVisible();
  await expect(page.getByRole('status')).toContainText(/confirme o cadastro.*entrar.*autorização da loja/i);
  await expect(senhaCampo).toHaveValue('');
  await expect(confirmacao).toHaveCount(0);
  expect(envios).toEqual(Array(4).fill({acao:'cadastrar',email,senha}));
  expect(inesperadas).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
});

test('F6-H08 · a entrada distingue confirmação pendente de credenciais inválidas',async({page})=>{
  const inesperadas:string[]=[];
  const aviso='Confirme seu e-mail pelo link recebido e tente entrar novamente.';
  let entradas=0;
  await simularAPI(page,inesperadas,async route=>{
    const req=route.request();
    const acao=req.postDataJSON()?.acao;
    if(req.url()!==origem+'/api/conta'||!['painel','entrar'].includes(acao))inesperadas.push('Ação inesperada');
    if(acao==='painel')return route.fulfill({status:401,json:{}});
    entradas++;
    if(entradas===1)return route.fulfill({status:403,json:{code:'conta_email_nao_confirmado',detail:aviso}});
    return route.fulfill({status:401,json:{code:'conta_401',detail:'E-mail ou senha incorretos.'}});
  });
  await page.goto('/');
  await page.getByLabel('E-mail',{exact:true}).fill('conta@example.invalid');
  await page.getByLabel('Senha',{exact:true}).fill('teste-local');
  const alerta=page.locator('main').getByRole('alert');
  await botao(page,'Entrar').click();
  await expect(alerta).toHaveText(aviso);
  await botao(page,'Entrar').click();
  await expect(alerta).toHaveText('E-mail ou senha incorretos.');
  expect(await page.context().cookies()).toEqual([]);
  expect(inesperadas).toEqual([]);
});

test('F6-H07 · retorno da confirmação remove os fragmentos e orienta o login',async({page})=>{
  const inesperadas:string[]=[];
  await simularAPI(page,inesperadas,async route=>{
    const req=route.request();
    if(req.url()!==origem+'/api/conta'||req.postDataJSON().acao!=='painel')inesperadas.push('Ação inesperada');
    await route.fulfill({status:401,json:{}});
  });
  for(const sucesso of [true,false]){
    await page.goto('about:blank');
    const chave=sucesso?'access_token':'error';
    await page.goto('/#'+chave+'=marcador-local');
    await expect(page).toHaveURL(origem+'/');
    await expect(page.getByRole('heading',{name:'Entrar na conta'})).toBeVisible();
    await expect(page.locator('main').getByRole(sucesso?'status':'alert')).toContainText(sucesso?/entre com/i:/link.*inválido|link.*expirado/i);
    await expect(page.locator('body')).not.toContainText('marcador-local');
    expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,history.state]))).not.toContain('marcador-local');
  }
  await page.evaluate(()=>{window.location.hash='type=signup&refresh_token=marcador-local&access_token=marcador-local'});
  await expect(page).toHaveURL(origem+'/');
  await expect(page.getByRole('status')).toContainText(/entre com/i);
  await page.evaluate(()=>{window.location.hash='type=signup&error_code=marcador-local'});
  await expect(page).toHaveURL(origem+'/');
  await expect(page.locator('main').getByRole('alert')).toContainText(/inválido|expirado/i);
  await page.evaluate(()=>{window.location.hash='access_token=marcador-local'});
  await expect(page).toHaveURL(origem+'/');
  await expect(page.getByRole('status')).toContainText(/entre com/i);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  expect(inesperadas).toEqual([]);
});

test('F6-H07 · autorizar vendedor, compartilhar o painel e cancelar o convite pendente',async({page})=>{
  const nome='Pessoa convidada',email='vendedor@example.invalid',loja='1',id='6';
  const pessoa={id,nome,email,perfil:'Vendedor',status:'Pendente',permissoes:[]};
  const painel={loja,nome:'Loja Horizonte',lojas:[{id:loja,nome:'Loja Horizonte'}],gestor:true,
    producaoRestrita:true,cadastroEquipe:true,equipe:[] as typeof pessoa[],permissoes:[],alertas:[],cota:1};
  const inesperadas:string[]=[],envios:unknown[]=[];
  await simularAPI(page,inesperadas,async route=>{
    const req=route.request(),body=req.postDataJSON();
    if(req.url()!==origem+'/api/conta')inesperadas.push('Rota indevida');
    if(body.acao!=='painel'){
      if((await req.allHeaders())['x-conta-versao']!==versao)inesperadas.push('Versão da sessão');
      envios.push(body);
      if(body.acao==='convidar')painel.equipe=[pessoa];
      else if(body.acao==='cancelarConvite')painel.equipe=[];
      else inesperadas.push(body.acao);
    }
    await route.fulfill({headers:{'x-conta-versao':versao},json:{data:{painel}}});
  });
  await page.goto('/conta?origem=privada#equipe');
  const convidar=botao(page,'Convidar vendedor'),dialogo=page.getByRole('dialog');
  await convidar.click();
  await expect(dialogo).toContainText('Nenhum e-mail será enviado');
  await dialogo.getByLabel('Nome do vendedor').fill(nome);
  await dialogo.getByLabel('E-mail do vendedor').fill(email);
  await botao(page,'Criar convite').click();
  await expect(dialogo).toHaveCount(0);
  await expect(convidar).toBeDisabled();
  await expect(page.getByRole('link',{name:origem+'/'})).toHaveAttribute('href',origem+'/');
  await expect(page.locator('main')).toContainText(/Criar conta.*própria senha/i);
  const cancelar=botao(page,'Cancelar convite de '+nome);
  await cancelar.click();
  await expect(dialogo).toContainText(nome);
  await botao(page,'Manter convite').click();
  const convite={acao:'convidar',nome,email,perfil:'Vendedor',loja};
  expect(envios).toEqual([convite]);
  await cancelar.click();
  await botao(page,'Confirmar cancelamento').click();
  await expect(convidar).toBeEnabled();
  await expect(cancelar).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Convite cancelado.');
  expect(envios).toEqual([convite,{acao:'cancelarConvite',loja,id}]);
  expect(inesperadas).toEqual([]);
});

// O vendedor pertence a uma loja com convites habilitados e continua sem acesso à gestão.
for(const [titulo,usuario,inicio,gestor] of [
  ['gestor na raiz','gestor','/#custos',true],
  ['segunda conta de gestão','vendedor','/conta#equipe',true],
  ['restrições visuais de vendedor','vendedor','/conta#anuncios',false],
] as const)test('F6-H06 · produção · '+titulo,async({page})=>{
  const email=usuario+'@example.invalid';
  const loja='1',nome='Loja Horizonte';
  const painel={loja,nome,lojas:[{id:loja,nome}],gestor,producaoRestrita:true,cadastroEquipe:!gestor,permissoes:[],alertas:[],equipe:[],cota:2};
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
  await simularAPI(page,inesperadas,async route=>{
    const req=route.request(),url=new URL(req.url());
    const headers=await req.allHeaders();
    const body=req.method()==='POST'?req.postDataJSON():{};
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
    await expect(page.locator('nav a[aria-label="Custos"],nav a[aria-label="Anúncios"],nav a[aria-label="Equipe"]')).toHaveCount(0);
    await expect(botao(page,'Convidar vendedor')).toHaveCount(0);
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
