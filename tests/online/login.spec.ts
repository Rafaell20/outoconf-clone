import {expect,test,type Page,type Route} from '@playwright/test';
import type {Painel} from '../../apps/painel/app/conta/tipos';

const origem='https://exemplo.vercel.app';
const versao='c'.repeat(64);
const botao=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});
const login=(page:Page)=>page.getByRole('heading',{name:'Entrar na conta'});
const demonstracao=/conta de teste|banco local|ambiente local|demonstração local|entrar na demonstração|preencher com uma conta|simular notificação|código do coletor|abrir link de teste|entrar com google|esqueci minha senha|@example\.invalid|teste-local/i;

test('F6-H05 · Next valida o domínio e a origem antes de exigir sessão',async({request})=>{
  const host=new URL(origem).host;
  // A requisição chega diretamente ao Next sem cookie ou interceptador de navegador.
  for(const [dominio,origin,status] of [
    [host,origem,401],
    ['outra.example.invalid',origem,403],
    [host,'https://outra.example.invalid',403],
    [host,'null',403],
  ] as const){
    const r=await request.post('http://127.0.0.1:3191/api/conta',{
      maxRedirects:0,headers:{host:dominio,origin,'x-forwarded-proto':'https'},data:{acao:'painel'},
    });
    expect(r.status(),dominio+' · '+origin).toBe(status);
    expect(r.headers()['set-cookie']).toBeUndefined();
    expect(await r.json()).toMatchObject({status,trace_id:expect.any(String),detail:expect.any(String)});
  }
});

async function simular(page:Page,gestor:boolean){
  const painel:Painel={
    loja:'42',nome:'Loja Horizonte',lojas:[{id:'42',nome:'Loja Horizonte'}],
    gestor,permissoes:[],alertas:[],...(gestor&&{equipe:[],cota:2}),
  };
  const email=(gestor?'gestor':'vendedor')+'@example.invalid';
  const senha='acesso-ficticio';
  const inesperadas:string[]=[];
  const paginas=new Set<string>();
  let liberar!:()=>void;
  const entrada=new Promise<void>(resolver=>{liberar=resolver});
  let conectado=false,saidas=0,falhaEstoque=true;
  const erro=(r:Route,status:number,detail:string)=>r.fulfill({status,contentType:'application/problem+json',
    json:{type:'about:blank',title:'Acesso',status,detail,code:'conta_'+status,trace_id:'interface-online'}});
  await page.context().route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.origin!==origem){
      inesperadas.push('Origem externa');
      return route.abort();
    }
    if(!url.pathname.startsWith('/api/')){
      if(req.method()!=='GET')return route.abort();
      const response=await route.fetch({
        url:'http://127.0.0.1:3191'+url.pathname+url.search,maxRedirects:0,
        headers:{host:url.host,'x-forwarded-host':url.host,'x-forwarded-port':'443','x-forwarded-proto':'https'},
      });
      if(req.isNavigationRequest()&&response.status()===200)paginas.add(url.pathname);
      return route.fulfill({response});
    }
    const headers=await req.allHeaders();
    if(req.method()==='POST'&&headers.origin!==origem){
      inesperadas.push('Origem inválida em '+url.pathname);
      return erro(route,403,'O POST exige a origem HTTPS de homologação.');
    }
    const corpo=req.method()==='POST'?req.postDataJSON():{};
    const {acao}=corpo;
    const conta=url.pathname==='/api/conta';
    if(conta&&acao==='entrar'){
      if(corpo.email!==email||corpo.senha!==senha)return erro(route,401,'E-mail ou senha incorretos.');
      await entrada;
      conectado=true;
    }
    if(!conectado)return erro(route,401,'Entre novamente.');
    if(conta&&(acao==='painel'||acao==='entrar')){
      return route.fulfill({headers:{'x-conta-versao':versao},json:{data:{painel}}});
    }
    if(headers['x-conta-versao']!==versao||(conta?corpo.loja:headers['x-rp-loja'])!==painel.loja){
      inesperadas.push('Versão ou loja ausente em '+url.pathname);
      return erro(route,403,'Contexto da sessão inválido.');
    }
    if(conta&&acao==='sair'){
      conectado=false;
      saidas++;
      return route.fulfill({json:{data:{encerrada:true}}});
    }
    if(conta&&acao==='sessoes'){
      return route.fulfill({json:{data:{sessoes:[{id:'1',loja:painel.loja,atual:true,inicio:'2026-12-20T12:00:00Z'}]}}});
    }
    if(gestor&&url.pathname==='/api/custos'&&!url.search&&req.method()==='GET'){
      return route.fulfill({json:{data:{loja:painel.loja,itens:[]}}});
    }
    if(url.pathname==='/api/estoque'&&acao==='listar'){
      if(falhaEstoque){
        falhaEstoque=false;
        return erro(route,503,'Pátio temporariamente indisponível.');
      }
      return route.fulfill({json:{data:{gestor,veiculos:[],filtros:{},verCompra:gestor,exportar:gestor}}});
    }
    if(gestor&&url.pathname==='/api/anuncios'&&acao==='listar'){
      return route.fulfill({json:{data:{loja:painel.nome,agora:'2026-12-20T12:00:00Z',veiculos:[],contas:[],
        config:{automatico:false,pausada:false,intervalo:15,modelo:'{marca}',telefone:''}}}});
    }
    inesperadas.push(url.pathname+' '+acao);
    return erro(route,403,'Operação inesperada.');
  });
  return {email,senha,inesperadas,paginas,liberar,saidas:()=>saidas};
}

async function menu(page:Page){
  const abrir=botao(page,'Abrir menu');
  if(await abrir.isVisible())await abrir.click();
  const nav=page.getByRole('navigation',{name:'Principal'});
  await expect(nav).toBeVisible();
  return (name:string)=>nav.getByRole('link',{name,exact:true});
}

for(const gestor of [true,false])test('F6-H05 · acesso online de '+(gestor?'gestor':'vendedor'),async({page})=>{
  const c=await simular(page,gestor);
  // Um favorito de gestor não concede ao vendedor a página de anúncios.
  const inicio=gestor?'/#custos':'/conta#anuncios';
  const alerta=page.getByRole('main').getByRole('alert');
  await page.goto(inicio);
  await expect(page).toHaveURL(origem+inicio);
  await expect(login(page)).toBeVisible();
  await expect(page.locator('body')).toContainText(/homologação/i);
  await expect(page.locator('body')).not.toContainText(demonstracao);
  await expect(alerta).toHaveCount(0);
  const email=page.getByLabel('E-mail',{exact:true});
  const senha=page.getByLabel('Senha',{exact:true});
  await email.fill(c.email);
  await senha.fill('incorreta');
  await botao(page,'Entrar').click();
  await expect(alerta).toHaveText('E-mail ou senha incorretos.');
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await email.fill(c.email);
  await senha.fill(c.senha);
  await botao(page,'Entrar').click();
  try{
    await expect(botao(page,'Entrar')).toBeDisabled();
    await expect(alerta).toHaveCount(0);
  }finally{c.liberar()}
  if(gestor){
    await expect(page.getByRole('heading',{name:'Custos',exact:true})).toBeVisible();
    await expect(botao(page,'Novo custo')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(demonstracao);
    const financeiro=await menu(page);
    await expect(financeiro('Custos')).toHaveAttribute('aria-current','page');
    await expect(financeiro('Conferência')).toHaveCount(0);
    await financeiro('Estoque').click();
    await expect(page).toHaveURL(origem+'/conta#estoque');
  }
  await expect(alerta).toHaveText('Pátio temporariamente indisponível.');
  expect([...c.paginas]).toEqual(gestor?['/','/conta']:['/conta']);
  await botao(page,'Tentar novamente').click();
  await expect(page.getByRole('heading',{name:'Pátio vazio'})).toBeVisible();
  await expect(botao(page,'Nova entrada')).toHaveCount(gestor?1:0);
  await expect(page.locator('body')).not.toContainText(demonstracao);
  const link=await menu(page);
  await expect(link('Estoque')).toHaveAttribute('aria-current','page');
  await expect(link('CRM')).toBeVisible();
  await expect(link('Conferência')).toHaveCount(0);
  for(const nome of ['Equipe','Lojas','Anúncios','Preparação','Pessoas','Custos']){
    await expect(link(nome)).toHaveCount(gestor?1:0);
  }
  if(gestor){
    await link('Anúncios').click();
    await expect(page.getByRole('heading',{name:'Anúncios',exact:true})).toBeVisible();
    await expect(page.getByText('Cadastre um veículo no estoque para preparar o primeiro anúncio.')).toBeVisible();
    await (await menu(page))('Sessões').click();
  }else{
    await link('Sessões').click();
  }
  await expect(page.getByText('Nesta janela · Loja Horizonte')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(demonstracao);
  await botao(page,'Sair').click();
  await expect.poll(c.saidas).toBe(1);
  await expect(login(page)).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.reload();
  await expect(login(page)).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/Loja Horizonte/);
  expect(c.inesperadas).toEqual([]);
});
