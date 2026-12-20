# Gestão de revendas

Projeto em desenvolvimento. A fundação usa dados sintéticos para validar interface, isolamento por loja e rastreabilidade.

Não inclua credenciais, arquivos de clientes, extratos ou relatórios operacionais nas contribuições.

## Piloto com banco local

Com Node 22.23.4 e npm 10, execute na raiz do repositório

```sh
npm ci --ignore-scripts
npm run build
npm run piloto
```

Abra o [painel com banco local](http://127.0.0.1:3150). Escolha **Preencher com uma conta de teste**, **Gestor de duas lojas** e **Entrar**. Alterne entre Matriz e Filial em **Loja ativa** e confirme em **Trocar loja**. A mesma sessão atende painel e conta. O vendedor inicia em Estoque e não recebe dados financeiros. Use somente exemplos fictícios.

O simulador de Auth e da API de dados escuta em loopback. O PostgreSQL local usa PGlite com as migrações de `supabase/migrations`. Os registros permanecem no diretório ignorado `.piloto/` entre reinícios. A sessão termina na saída, após uma hora ou ao parar o processo. Use uma instância por diretório. Os testes automatizados rodam em outra base descartável.

### Testar a preparação e o CRM

- Em [Preparação](http://127.0.0.1:3150/conta#preparacao), avalie um veículo, preencha o recebimento e abra uma ordem de serviço. Uma nova vistoria precisa de parecer e foto. A consulta simulada registra uma despesa de teste.
- Em [CRM](http://127.0.0.1:3150/conta#crm), abra **Cadastro e filas**. Crie um atendimento manual, confira um exemplo de planilha ou simule uma entrega. Para testar a deduplicação, confirme a mesma entrega duas vezes. Mude o identificador para abrir outra oportunidade.
- Em **Atendimentos**, abra a ficha para iniciar, agendar, registrar uma proposta ou finalizar. O quadro fica disponível a partir de 1024 px. No celular, use a lista.
- A gestão define rodízio, disponibilidade e ações do vendedor por quadro. Em **Lotes e automações**, confira o conjunto de até 100 atendimentos antes de confirmar. A reversão ignora registros alterados depois do lote.
- O servidor local persistente verifica prazos e lotes a cada minuto e processa as regras diárias enquanto estiver ligado. A execução de teste usa relógio de São Paulo. A base temporária exercita as mesmas operações sob controle dos testes.
- Em **Pessoas** e **Estoque**, os exemplos abrem a prévia do Excel antes da confirmação. Use as oficinas de exemplo em Pessoas para testar os fornecedores da preparação.

Os canais, o vínculo da negociação e o pós-venda são simulações. Nenhum parceiro recebe dados. A fila opcional de integração conserva eventos de mudança de etapa para testar o consumidor local. A configuração online é descrita na seção da Vercel.

Ao digitar telefone ou e-mail já visível para o perfil, abra a ficha encontrada ou confirme o novo interesse. A prévia da importação separa os identificadores já recebidos dos novos. Essa conferência se repete ao salvar. O total de atendimentos ativos exclui os arquivados. Um aviso precede o registro de compromisso passado.

### Testar os anúncios

1. Entre como gestor. Em [Anúncios](http://127.0.0.1:3150/conta#anuncios), abra **Conexões** e crie uma conta de teste. Escolha o portal, a permissão de publicação e o quadro que receberá os leads. Todas as contas são simuladas, inclusive o site da loja.
2. Use um veículo de Showroom com avaliação aprovada e recebimento fechado. Conclua os serviços e remova bloqueios antes de publicar. No editor, confira fotos, descrições com e sem contato e preços. Revise os textos e salve. A quilometragem é do anúncio e as fotos são compartilhadas com o estoque.
3. Em **Destinos**, publique em uma conta e processe a fila. Exercite uma recusa por foto ou um aceite incerto. Neste último, use **Conciliar**. Em uma conta habilitada, simule o envio de um lead e repita o mesmo evento. Confira uma única ficha no CRM.
4. Confira o histórico e a fila. Use um veículo descartável para simular a venda. A confirmação encerra os anúncios do ciclo e programa as retiradas. Não há baixa financeira, transferência de propriedade ou venda real.

A rotina automática depende do processo local aberto e da permissão de quem a ativou. Os quatro portais e as sugestões de texto funcionam sem credenciais ou envio de dados externos.

### Usar o painel

O [kit visual local](http://127.0.0.1:3150/kit) permite conferir placa, cartão de veículo, indicador e validação de campo com exemplos fictícios, inclusive antes da entrada. Também está disponível na demonstração em memória na porta 3147. O kit não consulta o estoque nem cria registros.

- [Visão geral](http://127.0.0.1:3150/#visao-geral) abre na competência atual. Selecione outro mês pelas setas, pela lista de meses ou pelas barras do gráfico. Clique em um indicador ou em uma categoria para conferir as despesas que compõem o total. A variação percentual usa o custo integral do mês anterior e aparece quando há base para comparar.
- [Custos](http://127.0.0.1:3150/#custos) mostra os valores da competência e a soma dos lançamentos filtrados. Use **Novo custo** para cadastrar uma despesa. Uma baixa registra a data e o valor integral. É possível estornar um pagamento, editar um custo pendente ou excluí-lo logicamente. Cada operação guarda versão, autor e motivo no histórico. Nenhum pagamento movimenta dinheiro.
- [Vencimentos](http://127.0.0.1:3150/#vencimentos) reúne todas as competências, em ordem de vencimento. Escolha vencidos, hoje ou a vencer. Uma despesa em atraso já está incluída no total em aberto. A referência de data é São Paulo.
- [Conferência](http://127.0.0.1:3150/#conferencia) abre o leitor local de planilhas. Alternar de seção mantém o trabalho na aba. Baixe as alterações antes de recarregar a página ou encerrar a sessão. Arquivos não geram lançamentos.

- [Estoque](http://127.0.0.1:3150/conta#estoque) abre o pátio com 24 veículos por página. O gestor pode usar **Nova entrada**, escolher **Compra**, informar `RPT1A23` e usar **Buscar placa** para preencher um exemplo local. Confira os dados e os valores antes de confirmar. A troca registra somente a origem da entrada. O cartão de exemplo de permissões fica fora do estoque.
- **Ficha do veículo** permite organizar até seis fotos JPEG reduzidas, escolher a capa, editar opcionais e etiquetas e bloquear o veículo. A lista solicita apenas as capas da página. Os filtros salvos pertencem ao usuário e à loja.
- **Financeiro do veículo** permite ao gestor simular a margem, imprimir o resultado e aplicar um preço com motivo. O rateio grava uma despesa única em Custos e distribui o valor entre os veículos selecionados. A cobrança opcional cria um recebível de teste. Não há movimentação bancária.
- **Importar estoque** aceita o modelo XLSX de uma aba e até 30 linhas em 5 MB. A prévia separa duplicados e divergências. A confirmação incorpora apenas as linhas aceitas, com dados livres e sem títulos históricos. **Exportar estoque** aplica as permissões atuais e oferece colunas selecionáveis. Use somente dados e fotos fictícios.
- [Catálogo](http://127.0.0.1:3150/conta#catalogo) usa marcas e cotações fictícias. Compare outubro e dezembro de 2026 com novembro sem cotação.
- [Pessoas](http://127.0.0.1:3150/conta#pessoas) permite ao gestor criar clientes e fornecedores, acompanhar contatos e conferir planilhas de até 30 linhas e 128 KiB de dados enviados por lote. O cadastro no piloto usa CPF ou CNPJ numérico fictício. Revise o arquivo e confirme a prévia. A importação não altera cadastros existentes.
- [Sessões](http://127.0.0.1:3150/conta#sessoes) lista os acessos da conta. No piloto o IP representa a conexão local. Encerrar a sessão também bloqueia os custos e os cadastros.

Os ensaios de retorno de portais e recebimento de interesses usam parceiros fictícios em memória. Não há conexão externa nem anúncios ativos.

Use **Atualizar dados** para consultar novamente o banco. A preferência de menu recolhido fica salva no navegador. No celular, abra o menu no topo à esquerda.

## Homologação com Supabase

### Conta e equipe

No [piloto local de conta](http://127.0.0.1:3150/conta), escolha uma conta de teste de gestor, vendedor ou gestor com segundo fator. Use a tela de equipe para controlar a visibilidade de compra. No piloto a revogação e a recuperação valem para todos os módulos. Google, segundo fator e recuperação são simulados. A notificação de teste exige RP_SIMULAR_PUSH=1 no piloto.

### Acesso de conta ligado ao Supabase

O comando de loopback `npm run conta:supabase` usa apenas `.env.producao.local` com `RP_AMBIENTE=producao`, `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY`. O endereço é [Conta com Supabase](http://127.0.0.1:3153/conta). Este modo acessa o banco configurado e permite alterações reais. A chave deve ser publicável. Não cadastre contas de teste nesse ambiente.

A entrada exige identidade do Auth, usuário ativo, vínculo ativo, revenda ativa com nome e registro de equipe. O perfil Revenda administra apenas a própria unidade. Não há criação automática de usuários. O servidor mantém a credencial em memória até sair, expirar ou reiniciar. Contas com fator obrigatório permanecem bloqueadas até a integração da confirmação pelo provedor. Google, recuperação, notificação simulada, confirmação global e o piloto de custos ficam desabilitados neste processo. Nenhum dos comandos locais publica a aplicação.

### Custos no ambiente de homologação

Use somente um projeto de teste autorizado e dedicado. O servidor continua local. Após revisão, aplicar as migrações em ordem em uma base limpa. A terceira exige que a tabela mínima de custos esteja vazia. Manter `app_private` e `conferencia` fora dos esquemas expostos. As operações `rp_*` em `public` exigem o papel autenticado.

Uma conta de teste confirmada no Auth precisa de um registro ativo em `app_private.usuarios` ligado pelo UUID de Auth, de uma única revenda ativa e de um vínculo ativo em `app_private.usuario_revenda` com `gerencia_custos`. O administrador do teste prepara esses vínculos. Nenhum login concede permissões automaticamente.

Após confirmar o destino de teste, defina em `.env.homologacao.local` as variáveis `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` desse projeto e `RP_AMBIENTE=homologacao`. Nunca use chave administrativa. Execute `npm run homologacao` e acesse [o painel de homologação](http://127.0.0.1:3152). A aplicação guarda o token de acesso em memória por até uma hora. O navegador recebe um identificador opaco em cookie HttpOnly. O servidor não renova a sessão. As gravações da loja persistem depois da saída. A conferência de planilha continua separada e nenhum pagamento transfere dinheiro.

## Demonstração em loopback

Use Node 22.23.4 e npm 10. Faça a instalação limpa e inicie o servidor a partir desta pasta.

```sh
npm ci --ignore-scripts
npm run build
npm run demo
```

Abra [o painel local](http://127.0.0.1:3147) e escolha **Entrar na demonstração**. Para desenvolvimento com recarga, use `npm run dev` no lugar da compilação e do servidor de demonstração. A versão local aceita uma imagem opcional em `apps/painel/public/brand/marca.png`. Sem ela, exibe o nome em texto.

O modo de demonstração cria dados fictícios em memória para cada sessão. As alterações duram até a saída, o reinício do processo ou uma hora. Não há login real, transferência de valores, chamadas a parceiros ou escrita no Supabase. Um ambiente publicado deve manter a demonstração desativada. O servidor local de testes escuta somente em 127.0.0.1.

## Conferência de planilha

Abra [Conferência de custos](http://127.0.0.1:3147/conferencia) no servidor local ou use o link Planilha. O arquivo é processado pelo navegador, independentemente da sessão fictícia. Para dados reais, mantenha o arquivo em pasta privada e use um computador autorizado. Selecione o modelo XLSX com a aba Lancamentos, até 5.000 linhas e 5 MB. O modelo vazio está na própria tela. Origem identifica a linha de forma estável. Cada origem deve aparecer uma vez. Preencha valores positivos com até duas casas decimais, competência AAAA-MM e datas DD/MM/AAAA.

Filtre as pendências, edite e salve a revisão na memória da aba. Use **Baixar conferência** para preservar o trabalho. A cópia é um novo XLSX com a aba Lancamentos e todas as linhas, inclusive as ocultas pelos filtros. Mantenha o original para consultar as demais abas. Reabra a cópia para continuar. Nenhum arquivo fica gravado no servidor pela página.

A segunda migração prepara o esquema privado de conferência. Os testes usam credenciais simuladas e arquivos artificiais. A rotina de ingestão transacional permanece sem rota pública até existir sessão verificada, associação à loja correta e ambiente de homologação autorizado.

## Verificação

Na cópia Git, execute `npm run check:publicacao` antes do envio. A CI repete o controle sobre os arquivos rastreados, as diferenças preparadas no índice e o histórico disponível, incluindo mensagens de commit. O verificador rejeita diretórios operacionais, binários e padrões conhecidos de credenciais sem imprimir o conteúdo. A revisão humana deve conferir também dados pessoais e autorização de uso.

```sh
npm run lint
npm run typecheck
npm test
npm run test:http
npm run test:db
npm run build
npm run e2e
npm run e2e:piloto
```

O primeiro comando verifica tokens visuais e padrões de configuração. A verificação TypeScript roda separadamente. Os testes HTTP usam Request e Response. A suíte de banco aplica as migrações em bases PGlite descartáveis com as dependências do Auth simuladas. O painel aceita até mil registros por loja. O modelo de teste registra uma baixa integral e preserva o autor. O fluxo definitivo de títulos e conciliação permanece fora desta etapa.

No Windows local, a suíte Playwright usa o Google Chrome instalado. Em CI e nos demais ambientes use `npx playwright install chromium`. Pare a demonstração antes da rodada para garantir que a suíte execute a compilação mais recente. Os testes usam larguras de 390, 768 e 1440 pixels.

## Build do painel na Vercel

Use a raiz do repositório como **Root Directory**. O comando `npm run build` compila `apps/painel`. O arquivo `vercel.json` indica ao Next.js na Vercel onde encontrar `apps/painel/.next`. Depois de compilar, execute `node scripts/verificar-build.mjs` para validar a saída e a rota da API, como no CI.

Sem configuração, a página pública fica em **Acesso restrito**. O deploy não cria usuários. O piloto e as contas de demonstração são exclusivos do ambiente local.

### Produção com dois gestores e equipe por convite

Configure apenas um projeto na Vercel. Em **Production**, habilite as variáveis de sistema e defina as cinco variáveis abaixo no servidor.

| Variável | Valor |
|---|---|
| `RP_AMBIENTE` | `producao` |
| `RP_ACESSOS` | Os e-mails dos dois gestores, separados por vírgula |
| `SUPABASE_URL` | URL HTTPS do projeto dedicado |
| `SUPABASE_PUBLISHABLE_KEY` | Chave publicável desse projeto |
| `RP_SESSAO_CHAVE` | 32 bytes aleatórios em 64 caracteres hexadecimais, mantidos em segredo |

Use o domínio estável definido por `VERCEL_PROJECT_PRODUCTION_URL`. Se houver domínio próprio verificado, use `RP_ORIGEM` com a origem HTTPS exata, sem caminho nem barra final. Deixe `RP_DEMO` e `RP_SIMULAR_PUSH` ausentes. Faça novo deploy após salvar. A alteração da lista de acesso invalida os cookies anteriores no novo deploy.

Aplique as migrações em ordem. Mantenha `app_private` e `conferencia` fora da API de dados. Na revenda dedicada, habilite `producao_restrita` e `cadastro_equipe`, reserve as posições 1 e 2 em `app_private.gestores_iniciais` com os dois e-mails de gestão normalizados e defina a cota de vendedores da unidade. Não inclua os dados reais na migração. Para revogar o acesso de um gestor, retire a posição em `usuario_revenda` e atualize a lista de gestão do servidor. A retirada invalida as sessões.

Em **Supabase Auth**, habilite o cadastro por e-mail com confirmação obrigatória. Configure o [SMTP da loja](https://supabase.com/docs/guides/auth/auth-smtp) e a [URL de retorno](https://supabase.com/docs/guides/auth/redirect-urls) com a raiz HTTPS do domínio definitivo. Use o modelo de confirmação com o link do Supabase. Contas sem comprovante de envio da confirmação ficam sem acesso.

1. Em **Criar conta**, informe o e-mail autorizado e defina a senha. Confirme o e-mail e entre no painel. A primeira entrada vincula o usuário à reserva correspondente.
2. Em **Equipe → Convidar vendedor**, um gestor autoriza um e-mail e compartilha o endereço do painel. O convite fica pendente e ocupa uma vaga. Nenhuma mensagem é enviada nessa etapa.
3. O vendedor cria a própria senha, confirma o e-mail e entra. Se já tiver cadastro confirmado, pode entrar diretamente. O perfil inicial só concede acesso de vendedor. O gestor controla permissões, pode cancelar convites pendentes ou suspender acessos ativos. Vendedores não precisam de mudanças na Vercel.
4. Cadastrar uma identidade por si só não dá acesso a nenhuma loja. A API valida a sessão, a autorização individual e o e-mail atual do Auth.

O painel usa dados reais. O estoque e as avaliações usam identificação manual. O CRM recebe cadastros e planilhas manuais. Anúncios permitem salvar rascunhos. Consultas pagas, publicação em portais e demais simulações externas ficam bloqueados. O agendador do piloto local não roda na Vercel.

Teste o build em loopback com `npx playwright test --config=playwright.producao.config.ts`. No domínio publicado, confira os dois acessos individuais, encerramento e revogação. Preserve os dados do piloto apenas no ambiente local.

### Homologação online com Supabase

Escolha um único projeto Vercel dedicado aos testes. Reserve uma base Supabase para a equipe com as migrações revisadas e contas individuais confirmadas e vinculadas à loja. Use apenas cadastros fictícios. A simulação de parceiros e a fila manual continuam em vigor.

Na Vercel, defina somente no ambiente **Production** desse projeto de homologação as quatro variáveis de servidor abaixo. Deixe as variáveis de sistema habilitadas. Os deploys de prévia não habilitam esse fluxo.

| Variável | Valor |
|---|---|
| `RP_AMBIENTE` | `homologacao-online` |
| `SUPABASE_URL` | URL HTTPS do projeto de homologação |
| `SUPABASE_PUBLISHABLE_KEY` | Chave publicável do mesmo projeto |
| `RP_SESSAO_CHAVE` | 32 bytes aleatórios em 64 caracteres hexadecimais. Guarde como segredo. A rotação invalida os cookies existentes. |

O domínio permitido é o de `VERCEL_PROJECT_PRODUCTION_URL`. Para usar outro domínio verificado, configure `RP_ORIGEM` com uma origem HTTPS exata, sem caminho nem barra final. Não configure `RP_DEMO` nem `RP_SIMULAR_PUSH`. Não copie arquivos locais, chaves administrativas ou dados do piloto para o projeto. Após alterar variáveis, faça um novo deploy e abra o domínio estável.

A sessão termina em até uma hora e exige novo login. Teste entrada, troca de loja, acesso por perfil, encerramento e revogação em outro navegador antes de liberar à equipe. A opção de convite do cadastro não cria uma identidade no Supabase Auth.

Após o build, rode `npx playwright test --config=playwright.online.config.ts`. As identidades são sintéticas e o teste usa o servidor de loopback.

## Fluxo de contribuição

Inclua o identificador da história no commit. Mantenha os testes sintéticos e as migrações versionados. As revisões técnicas e de QA precedem a integração. Compare o histórico de versões antes de aplicar mudanças no destino autorizado. Nunca execute as rotinas de dados fictícios no banco remoto.

## Concorrência e recuperação da fila

O ensaio opcional `npm run test:postgres` exige um cluster PostgreSQL novo, descartável e restrito a 127.0.0.1. Ele cria papéis de teste, uma base e uma cópia no mesmo cluster. Não use uma instalação compartilhada. O ensaio deixa as bases para inspeção. Descarte a instância de teste ao concluir.

Instale `pg@8.23.1` em uma pasta temporária separada com `npm install --prefix <pasta> --save-exact --ignore-scripts pg@8.23.1`. Para essa execução, aponte `NODE_PATH` para o diretório node_modules dessa pasta e forneça `RP_PG_TESTE_PORTA` e `RP_PG_TESTE_SENHA` do usuário postgres da instância local. A aplicação não lê essas variáveis. O teste verifica bloqueio real, reconciliação após interrupção, reversão de alteração incompatível e cópia local de um arquivo sintético. A autenticação e o parceiro são simulados.
