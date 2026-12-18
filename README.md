# Barbearia na Vercel + Supabase (projeto sistema-barbearia)

Versão do servidor igual ao sistema aprovado no Muse: design simples/limpo
preto/dourado/branco, responsivo para celular.

## Estrutura
- `index.html` — cliente (link do barbeiro): chat de agendamento, aba
  **Meus horários** e a **Loja** daquele negócio, mais nada — barra inferior
  Agendar/Meus horários/Loja, sem
  planos/assinar/entrar e sem aba de serviços solta (serviços e
  preços ficam dentro do chat); abre no chatbot estilo WhatsApp
  (sem numeração/tesouras), agendamento guiado
  serviço → barbeiro (só pergunta quando há mais de um barbeiro ativo
  atendendo o serviço; com um só, seleciona direto) → calendário →
  horários → nome/WhatsApp → resumo →
  confirmado direto + mensagem de WhatsApp pronta; em Meus horários o
  cliente informa o WhatsApp (nome/telefone salvos neste celular preenchem
  automaticamente agendamento e Meus horários, e com telefone salvo a busca
  já abre feita) e vê só os próprios agendamentos confirmados futuros
  daquela barbearia — API devolve campos enxutos, sem nome/WhatsApp nem
  dados de outros clientes — podendo cancelar horário ainda futuro
  (horário que já passou não cancela pela tela/API);
  Loja do negócio (substituiu a área social na tela; posts antigos ficam
  preservados no banco/API, sem aba): vitrine em grade com foto, nome,
  descrição e preço dos produtos ativos, carregada só ao abrir a aba
  (`/api/publico?loja=1&so_loja=1`), e botão **Pedir no WhatsApp** que abre
  `wa.me` do WhatsApp Business do negócio com o produto e o preço na
  mensagem; plano pausado mostra só “agendamento temporariamente indisponível” ao cliente (planos/Pix/código vitalício só no Painel Usuário (master)).
  Endereço Neozor Mantovanelli, 701, Jaú/SP só nas mensagens de WhatsApp.
  Topo do chat/painel sempre com o nome da barbearia daquele link/login
  (nunca nome fixo de outra), sem cidade fixa: embaixo só o @instagram,
  e só quando houver. A logo de cada barbearia (upload comprimido no
  celular em Meu negócio no Painel Usuário (master), com prévia e
  remover — sem opção de logo no Painel ADM) aparece no círculo do topo
  do chat e do painel no lugar da tesoura/iniciais; sem logo, volta o
  ícone padrão. Fica em `configuracoes` no perfil da barbearia, sem
  migration nova. Tema visual por barbearia, escolhido pelo master em
  Meu negócio (toque aplica e salva na hora, ação `salvar_tema`):
  Barbearia preto/dourado (padrão), Estética claro/rosa/dourado suave
  tipo Bortotto Glow, Verde claro/verde ou Azul claro/azul
  (`body.tema-estetica`/`body.tema-verde`/`body.tema-azul` em `assets/estilo.css`,
  `aplicarTema` em `assets/comum.js`); salvo no mesmo perfil em
  `configuracoes`, sem migration nova, e refletindo no painel
  (inclusive tela de plano bloqueado) e no chat/loja do cliente.
  Barbeiro comum vê o tema aplicado, só o master troca. O fundo do
  `<html>` acompanha o tema (sem margem/faixa preta lateral nos temas
  claros) e o layout é responsivo sem overflow horizontal no celular:
  grades/flex com `minmax(0,1fr)`/`min-width:0`, inclusive os inputs de
  hora de Meus horários.
- `painel/index.html` — master/barbeiros: agenda simples no celular (filtros Hoje/Amanhã/Todos, lista limpa por dia com horário/cliente/serviço/barbeiro/status, cancelar fácil e WhatsApp do cliente, apagar cancelado pelo ícone de lixeira em SVG (só individual) e confirmação — servidor só apaga status cancelado, master qualquer um da barbearia e barbeiro comum só os da própria agenda; anteriores recolhidos em Todos; agendamentos atualizam sozinhos a cada 30s sem recarregar a página e sem perder aba/filtro — endpoint leve `?agenda=1&so_agenda=1`, redesenha só a lista quando algo muda, mantendo rolagem), faturamento
  (separado por barbeiro + total só para master com equipe, planos 3/5;
  master único do plano 1 vê o dele), cadastro de barbeiros só pelo master
  com equipe até o limite da faixa (máx. 5), horários/serviços próprios de
  cada barbeiro, aba **Loja** (master cadastra/edita/oculta/remove
  produtos com foto da galeria/câmera comprimida no celular ou link,
  nome, preço, descrição e visível/oculto; barbeiro comum só vê a lista;
  produtos em `configuracoes`, chave `barbearia:<id>:loja`, sem migration
  nova, máx. 60 — ações `salvar_produto`/`alternar_produto`/
  `remover_produto` em `api/painel.js`, leitura leve `?loja=1&so_loja=1`
  no painel e no público, cliente só recebe ativos), Meu link,
  esqueci minha senha; cada usuário (master/barbeiro) salva o próprio
  número/WhatsApp de recuperação em “Meus horários e serviços → Número
  para recuperação de senha” (senha atual para confirmar, número único
  entre usuários ativos, salvo canônico com DDI em `usuarios.telefone`);
  master edita nome/WhatsApp/Instagram/logo/tema da própria barbearia em
  “Meus horários e serviços” — reflete no chatbot/loja/mensagens,
  gera slug/link novo e o slug antigo continua resolvendo (alias em
  `configuracoes`, sem migration nova além da já existente)
  pelo telefone.
- `dono/index.html` — Painel ADM separado em `/dono/`: dashboard de
  faturamento (mês/ano/total/previsão, gráfico 12 meses, mensal detalhado,
  PDF só de faturamento), sistemas ativos/bloqueados com filtro, renovar
  mensal/anual por faixa, 🗑️ cancelar sem apagar dados, códigos vitalícios,
  lista de logins com troca de senha, aba Configurações com faixas/Pix
  editáveis, troca da senha do próprio dono logado (senha atual + nova +
  confirmação, mín. 6 caracteres, só hash no servidor, sucesso/erro na tela)
  e número/WhatsApp de recuperação do próprio dono (senha atual para
  confirmar, único entre usuários ativos, em `usuarios.telefone`).
  Sem botão/parte do site do cliente (Chat) no Painel ADM: no topo só
  Instalar app, Painel Usuário e Sair; em Sistemas, o slug aparece só
  como identificador em texto, sem link clicável para o site do cliente.
- `assets/estilo.css`, `assets/comum.js` — visual e utilidades compartilhados.
- `api/publico.js`, `api/social.js`, `api/auth.js`, `api/painel.js`,
  `api/dono.js`, `api/pagamento-webhook.js`, `api/_assinatura.js`,
  `api/_whatsapp.js`, `api/_push.js`, `api/_lib.js` — APIs usando só env
  do servidor.
- `seed.sql` — Bruno Prado, serviços/preços reais, master e dono iniciais.
- `migration.sql` — rode no Supabase depois do schema: curtidas
  (`post_likes`), recuperação de senha (`password_resets`), configurações
  editáveis (`configuracoes`), fingerprint do autor e unicidade de horários.

## Regras
- Faixas: até 1 barbeiro R$30/mês ou R$240/ano; até 3 R$70/R$560;
  até 5 R$100/R$800 (editáveis no Painel ADM).
- Master em toda faixa: no plano até 1 ele é o master único (só ele, sem
  cadastrar outros barbeiros); master com equipe — cadastra barbeiros,
  faturamento separado por barbeiro — só nos planos até 3 ou 5. Bruno Prado
  está na faixa 5: master com equipe, sem mudança.
- Cliente não faz login: só nome e WhatsApp. No link público criado no
  painel (link da barbearia para clientes) NÃO aparece botão Painel para
  ninguém — nem para quem tem plano/logado. O painel só é acessado pelo
  link separado `/painel/`, por quem tem plano.
  Login do master (único no plano 1, com equipe nos planos 3/5), dos
  barbeiros e do dono, com plano ativo.
  O link do painel sempre abre na página de login e senha — não entra direto
  por sessão salva. Se já fez login naquele aparelho, o usuário fica salvo
  nele e já vem preenchido (só o login, nunca a senha); o token fica só na
  memória da aba depois de entrar. "Esquecer usuário salvo" apaga o login
  lembrado daquele aparelho.
- Recuperação de senha pelo número salvo por usuário
  (`usuarios.telefone`, canônico com DDI): Painel Usuário em “Meus horários
  e serviços → Número para recuperação de senha” e Painel ADM em
  “Configurações → Número para recuperação de senha”, sempre com a senha
  atual para confirmar e sem repetir o número de outro usuário ativo.
  “Esqueci minha senha” aceita o número com/sem DDI e com máscara, gera
  código de 6 dígitos por 10 minutos só se o número for de um único
  usuário ativo, e o código pendente aparece para master/ADM enviar pelo
  WhatsApp (sem API oficial, não sai sozinho).
- Agendamento nasce confirmado; duplicidade de horário do barbeiro é recusada
  (duração do serviço considerada). Sem a API oficial ativa, as mensagens
  são links wa.me prontos; com ela configurada/ativada por barbearia, a
  confirmação ao agendar sai automática pelo WhatsApp Business cadastrado
  (se não configurada ou se a Meta recusar/falhar, a mensagem pronta continua disponível).
- **Aviso de novo agendamento ao usuário** (master recebe de todos os
  barbeiros; barbeiro, só dos horários dele; usuário desativado não
  recebe; mesmo aparelho/número nunca recebe dobrado), por três caminhos
  independentes — falha de um não desfaz o agendamento nem bloqueia os
  outros, e a resposta ao cliente traz só contagens/status
  (`notificacoes_usuario`), sem número nem endpoint de ninguém:
  1. **Push no celular** (Web Push/VAPID, `api/_push.js`, sem dependência):
     cada master/barbeiro ativa no próprio aparelho em Painel Usuário >
     Meus horários e serviços > **Notificações no celular** (ativar,
     enviar teste, desativar aqui). Inscrições em `configuracoes`, chave
     `barbearia:<id>:push_subscriptions`, sem migration (máx. 5 aparelhos
     por usuário, 30 por negócio; endpoint só de serviço de push conhecido
     — FCM/Mozilla/Apple/Windows — e nunca devolvido a outro usuário;
     inscrição morta 404/410 é removida no envio). Toque na notificação
     abre/foca o Painel Usuário. Sem as envs VAPID (abaixo), o botão
     explica que o push não está configurado e nada é fingido. No
     primeiro login de cada usuário em cada aparelho aparece um aviso
     para ativar (**Ativar agora** / **Agora não**), uma única vez por
     usuário/aparelho — respondido, não repete nos próximos logins (a
     ativação continua disponível no card acima); o aviso só aparece
     quando ativar é possível (VAPID configurado, navegador com suporte
     e permissão ainda não decidida), sem queimar a vez enquanto o push
     não estiver configurado ou o app não estiver instalado no iPhone.
  2. **WhatsApp ao usuário pela API oficial da Meta** já configurada da
     barbearia, nos números pessoais salvos de master/barbeiro
     (`usuarios.telefone`, o mesmo do "Esqueci minha senha"; o número
     Business remetente nunca é destinatário de si mesmo). No modo
     template exige **template próprio de novo agendamento** aprovado
     (aba WhatsApp; variáveis `cliente, whatsapp_cliente, servico, data,
     hora, barbearia, barbeiro` por padrão) — o template de confirmação
     do cliente não é reaproveitado; no modo texto livre, só dentro da
     janela de 24h. Sem API ativa, sem número salvo ou sem template, o
     resultado é fallback honesto e o último aviso fica no status da aba.
  3. **Painel aberto** (fallback sempre disponível): a atualização
     automática de 30s detecta agendamento confirmado novo e mostra aviso
     na tela + vibração + título com 🔔 (e notificação do aparelho se a
     permissão já foi dada e não há push ativo naquele celular, para não
     duplicar). A primeira carga só marca a base, sem alertar o passado.
- WhatsApp Business por barbearia (Painel Usuário, aba WhatsApp;
  só o master altera): número cadastrado e mensagens editáveis de
  boas-vindas, confirmação, lembrete e cancelamento, com sugestões prontas,
  variáveis {nome}, {servico}, {data}, {hora}, {barbearia}, {barbeiro} e
  {endereco}, e prévia. Salvo no perfil da barbearia em configuracoes
  (sem migration nova) e usado nas mensagens wa.me geradas: boas-vindas no
  chat, confirmação ao agendar, cancelamento e lembrete pelo botão WhatsApp
  de cada agendamento na agenda. Na mesma aba, o master pode ligar a
  **API oficial da Meta** daquela barbearia: Phone Number ID, token
  permanente (só servidor, criptografado AES-256-GCM em chave separada de
  `configuracoes`, nunca devolvido ao navegador), template de confirmação
  aprovado + idioma + ordem dos parâmetros (ou texto livre, só na janela
  de 24h), ativar/desativar, remover token, status e envio de teste.
  Ao agendar, o servidor tenta o envio automático e registra último
  envio/teste; falha não desfaz o agendamento e mantém os links wa.me.
- Carregando nos dois painéis (usuário e ADM): toda ação que chama a
  API mostra na hora o botão clicado desabilitado com spinner e texto
  ("Carregando…" ou o específico, ex.: "Salvando…", "Cancelando…")
  mais um aviso leve flutuante com spinner (`mostrarCarregando`/
  `botaoOcupado` em `assets/comum.js`, CSS em `assets/estilo.css`).
  O aviso é só visual (`pointer-events:none`): não trava a tela nem a
  rolagem; ao terminar, some e a tela mostra sucesso/erro como antes.
  Carregar listas (painel, ADM, loja, planos) também
  mostra spinner. Atualizações automáticas em segundo plano (agenda a
  cada 30s, verificação de cadastro, carregamento da loja) são
  silenciosas para não piscar na tela. Preparar logo/foto/vídeo mostra
  "Preparando…" e desabilita salvar/publicar até ficar pronto.
- Bloqueio sem plano (cliente, loja e agenda do painel); aviso de renovação
  faltando 7 dias até vencer; vitalício sem aviso. Login com plano inativo
  entra só na tela de bloqueio/renovação do painel.
- Cadastro pelo Painel ADM (Sistemas > Cadastrar novo sistema): slug e login
  normalizados sem acento/maiúscula (slug opcional, gera do nome), vínculo
  completo usuario.barbearia_id + barbeiro + serviços padrão, sem cadastro
  parcial; nasce bloqueado até renovar/código. Login não diferencia
  maiúsculas. Slug/link antigo ou link pelo login do master resolve para a
  barbearia certa, e o vínculo usuário->barbearia é conferido/reparado no
  banco a cada login/painel (token antigo não dá "barbearia não encontrada").
  Trocar senha em ADM > Logins confirma sucesso/erro com mensagem clara.
  Em ADM > Configurações o dono troca a própria senha informando a atual,
  a nova (mín. 6) e a confirmação; o servidor confere o hash da atual e
  grava só o hash da nova — senha atual errada, confirmação diferente ou
  nova igual à atual retornam erro sem trocar nada.
  Em ADM > Configurações também dá para trocar só o usuário ADM
  (ação `trocar_meu_login`, campo já preenchido com `kauan.fscintra`):
  exige a senha atual, confere se o novo login está livre e faz PATCH
  só no `login`, mantendo a senha atual intacta. Alternativa manual:
  `trocar-usuario-adm.sql` no Supabase SQL Editor (mesma troca, idempotente).
- Cancelar plano/usuário só bloqueia: agendamentos, clientes, posts e
  histórico ficam salvos e voltam ao renovar/reativar.
- Pix de renovação: +5514991920991 · WhatsApp barbearia: +55 14 99128-6052.

## Variáveis na Vercel (Settings → Environment Variables)
- `SUPABASE_URL` — Project URL do Supabase (sistema-barbearia)
- `SUPABASE_SERVICE_ROLE_KEY` — service_role (só no servidor, nunca no navegador/GitHub)
- `SESSION_SECRET` — texto longo aleatório para assinar sessões
- `WHATSAPP_ENCRYPTION_SECRET` — recomendado: texto longo aleatório (mín.
  16 caracteres) só para criptografar os tokens da API oficial do WhatsApp
  de cada barbearia. Sem ela, usa `SESSION_SECRET`; sem nenhum segredo
  forte, o painel se recusa a salvar token. Não troque esse segredo depois
  de salvar tokens, ou eles ficam ilegíveis e precisam ser colados de novo.
- `WHATSAPP_GRAPH_VERSION` — opcional: versão da Graph API da Meta
  (padrão `v23.0`). Só mude seguindo a documentação da Meta.
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — notificações
  push no celular do master/barbeiro (Web Push). As três juntas ligam o
  push; sem elas, o botão de ativar avisa que não está configurado e vale
  o fallback (painel aberto + WhatsApp). Formato: pública = ponto EC P-256
  não comprimido (65 bytes) em base64url; privada = escalar (32 bytes) em
  base64url, **só no servidor** (nunca no navegador/GitHub — a pública é
  pública por natureza e vai ao aparelho como `applicationServerKey`);
  subject = contato do remetente (`mailto:...` ou `https://...`, ex.:
  `https://nexagenda-phi.vercel.app/`). Gerar o par uma vez, fora do
  repositório, e colar só na Vercel:
  `node -e "const c=require('crypto');const k=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'});const p=k.publicKey.export({format:'jwk'});console.log('VAPID_PUBLIC_KEY='+Buffer.concat([Buffer.from([4]),Buffer.from(p.x,'base64url'),Buffer.from(p.y,'base64url')]).toString('base64url'));console.log('VAPID_PRIVATE_KEY='+k.privateKey.export({format:'jwk'}).d)"`
  Não troque o par depois que os usuários ativarem: inscrição feita com a
  chave antiga para de receber até a pessoa tocar em **Reativar neste
  aparelho** (o painel detecta a troca de chave e refaz a inscrição).
- `CRON_SECRET` — texto longo aleatório (mín. 16 caracteres) para o
  lembrete diário ao cliente: a Vercel manda
  `Authorization: Bearer <CRON_SECRET>` ao chamar `/api/cron-lembretes`
  (cron diário 13:00 UTC = 10:00 em Brasília, em `vercel.json`). Sem ela,
  o endpoint responde 503 e nenhum lembrete sai — configurar na Vercel
  (Production) e redeployar para ligar.
- `PAGAMENTO_WEBHOOK_SECRET` — opcional, só quando houver provedor/adaptador
  de pagamento ligado: segredo longo (mín. 16 caracteres) para assinar o
  webhook de confirmação. Sem provedor, não preencha achando que isso liga o
  banco: segredo sozinho não confirma Pix nenhum.

## Para publicar (deploy é decisão do Kauan)
1. Rodar `migration.sql` no SQL Editor do Supabase (e `seed.sql` se ainda não rodou).
2. Subir esta pasta no repositório `Kscintra/sistema-barbearia`.
3. Vercel importa o repo, envs acima, deploy.
4. Testar: `/` agendar → `/painel/` conferir/cancelar → `/dono/` cancelar/renovar.

## Cadastrar-se / assinar plano (novo usuário)
Na tela de login do painel (`/painel/` > “Não tem conta? Cadastrar-se e
escolher plano”) — nunca no site do cliente — novo usuário informa nome da
barbearia, nome, WhatsApp, login e senha (com confirmação), escolhe faixa
1/3/5 e mensal/anual e pode preencher o campo opcional **código de
ativação vitalício** (só códigos gerados pelo dono no Painel ADM). Ao
colocar o código, aparece a opção **Criar** no cadastro. Sem código, paga
o Pix (QR/copia e cola): com provedor/webhook ligado, a confirmação libera o
login direto; no Pix manual atual, envia o comprovante no WhatsApp para
verificação. Tocando em
Criar com código válido, o servidor cria a barbearia já ativa como
`vitalicio` na faixa escolhida, o **login é criado** e liberado na hora,
consome o código e não gera Pix nem espera confirmação do ADM (inclusive
se já havia cadastro pendente do mesmo login/WhatsApp). Código
inválido/revogado/já usado mostra **“Código inválido”** e não cria login,
barbearia nem cadastro pendente, nem consome código. O cadastro nasce pendente em `configuracoes` (`assinatura:<id>`,
senha só em hash, referência/txid do Pix derivada do pedido): nenhuma
barbearia/login é criado e ele não entra no painel antes da confirmação
segura do pagamento. Repetir o cadastro com mesmo login/WhatsApp devolve o
mesmo pedido pendente/Pix, sem duplicar. Depois de pagar, a tela verifica o
status sozinha a cada 5s e também tem **“Já paguei”** e **“Verificar
confirmação”**; o “Já paguei” só registra o aviso do usuário e consulta o
estado — **não libera login sem verificação segura**.

**Confirmação automática (estrutura pronta, provedor ainda não ligado):**
`POST /api/pagamento-webhook` recebe a confirmação de um provedor/adaptador
de pagamento e libera o login direto, sem aprovação manual do ADM. O webhook
exige header `x-pagamento-assinatura: sha256=<HMAC-SHA256 do corpo bruto>`
com `PAGAMENTO_WEBHOOK_SECRET`, status pago (`paid`/`approved`/`confirmed`/
`payment.paid` etc.), `assinatura_id`, `pagamento_id`, valor exato do
cadastro e moeda BRL. A liberação é idempotente e tem trava de estado
(`pendente` → `processando_pagamento` → `aprovada`), então webhook repetido
ou ADM clicando ao mesmo tempo não cria duas contas; origem, provedor,
pagamento/evento e valor confirmado ficam registrados no pedido.

**Limite atual:** o Pix de hoje é manual, com chave estática — o banco não
avisa este servidor quando alguém paga, então **não existe confirmação
automática só com a chave Pix**. Enquanto nenhum provedor/adaptador estiver
ligado ao webhook acima, o fluxo seguro continua sendo: usuário paga, envia
o comprovante no WhatsApp e o ADM confirma em Painel ADM > Planos >
Assinaturas pendentes (a mesma função de liberação do webhook). Para ligar a
automação de verdade, contratar/configurar um provedor Pix/PSP (ou adaptador
do banco) que crie a cobrança vinculada ao `assinatura_id`/referência e
envie o webhook assinado no formato documentado em
`api/pagamento-webhook.js`; só então definir `PAGAMENTO_WEBHOOK_SECRET` na
Vercel. Renovar fica no Painel Usuário (master) (aba Planos
e tela de bloqueio do painel). No Painel ADM > Vitalícios, os códigos ficam
separados em **Disponíveis**, **Usados** e **Revogados**: dá para gerar mais
códigos de uma vez (1, 5, 10 ou 20) e **excluir um código disponível**
gerado sem querer; código usado/revogado não é apagado, fica no histórico
(revogar um usado bloqueia o sistema vitalício dele).


## WhatsApp Business API oficial (Meta) — passo a passo por barbearia
A ligação é **por barbearia/assinante**: cada master usa o próprio número,
Phone Number ID, token e template. Sem preencher/ativar, nada muda: o
cliente continua recebendo a mensagem pronta para enviar pelo WhatsApp.

1. **Conta e portfólio:** entre no Meta Business Suite com a conta da
   barbearia, confirme os dados da empresa e, se a Meta pedir, conclua a
   verificação do negócio. Guarde o acesso de administrador — token de
   produção não deve depender de uma pessoa só.
2. **App na Meta:** em developers.facebook.com, crie um app do tipo
   empresarial com o caso de uso de WhatsApp e conecte/adicione o produto
   **WhatsApp**. Vincule o app à conta do WhatsApp Business (WABA) da
   barbearia.
3. **Número:** em WhatsApp > Configuração da API / Números de telefone,
   cadastre o número Business da barbearia e conclua a verificação por
   SMS/ligação e o nome de exibição. Atenção: número já usado no app
   WhatsApp Business pode exigir migração/coexistência conforme as regras
   atuais da Meta; não apague o número do celular antes de confirmar o
   caminho na tela da Meta. Anote o **Phone Number ID** (é o ID numérico
   do número, diferente do telefone e do WABA ID).
4. **Token permanente:** no Business Suite > Usuários do sistema, crie um
   usuário do sistema para a barbearia, atribua o app e a WABA, gere um
   token permanente com as permissões `whatsapp_business_messaging` e
   `whatsapp_business_management`. O token temporário da tela de teste
   expira rápido e serve só para o primeiro teste. Nunca mande o token por
   WhatsApp/e-mail nem coloque no GitHub.
5. **Template de confirmação:** no Gerenciador do WhatsApp > Modelos de
   mensagem, crie um template de **utilidade** em `pt_BR`, por exemplo
   nome `confirmacao_agendamento`, com corpo na ordem dos parâmetros que
   serão preenchidos no painel. Exemplo de corpo:
   `Olá, {{1}}! Seu agendamento na {{5}} está confirmado. Serviço: {{2}}. Data: {{3}} às {{4}}. Barbeiro: {{6}}. Te esperamos!`
   Nesse exemplo, os parâmetros no painel ficam
   `nome, servico, data, hora, barbearia, barbeiro`. Aguarde o status
   **Aprovado**; template rejeitado/pendente não envia. Se mudar a ordem
   das variáveis no template, mude a ordem dos parâmetros no painel.
6. **Template de novo agendamento (aviso ao usuário):** crie outro template
   de **utilidade** aprovado, por exemplo nome `novo_agendamento`, corpo
   `Novo agendamento na {{6}}: {{1}} ({{2}}) marcou {{3}} em {{4}} às {{5}} com {{7}}.` —
   ajuste o texto/ordem ao que aprovar e informe no painel os parâmetros
   na mesma ordem (padrão: `cliente, whatsapp_cliente, servico, data,
   hora, barbearia, barbeiro`). O aviso vai para o WhatsApp pessoal salvo
   do master e do barbeiro do horário; sem esse template (modo template),
   o aviso ao usuário não sai pelo WhatsApp.
7. **Ligar no painel:** Painel Usuário > aba **WhatsApp** > seção
   **API oficial do WhatsApp (Meta)**: cole Phone Number ID e token,
   escolha **Template aprovado**, informe nome/idioma/parâmetros dos dois
   templates, marque **Ativar confirmação automática** e salve. O token é
   criptografado no servidor e nunca aparece de novo; campo vazio ao
   salvar mantém o token atual, e a caixa de remover apaga o token salvo.
8. **Testar:** informe um WhatsApp seu em “WhatsApp para receber o teste”
   e toque em **Enviar teste pela API**. Confira a chegada e o status na
   tela. Depois faça um agendamento de teste pelo link do cliente: ele
   deve ver “Confirmação enviada automaticamente para o seu WhatsApp”.
9. **Se falhar:** o agendamento continua confirmado e os links `wa.me`
   continuam disponíveis. Confira no status o último erro e revise:
   token expirado/sem permissão, Phone Number ID de outra WABA, template
   não aprovado, nome/idioma/parâmetros diferentes do template, número de
   destino sem DDI/DDD, limite/qualidade da conta ou cobrança da Meta.
   Texto livre só funciona dentro da janela de atendimento de 24h depois
   de o cliente falar com a empresa; para confirmação iniciada pela
   barbearia, use template aprovado.
10. **Trocar/revogar token:** gere outro token do usuário do sistema na
   Meta, cole no painel e salve; depois revogue o antigo na Meta. Para
   desligar sem apagar a configuração, desmarque **Ativar** e salve.

## Identidade NexAgenda nos painéis

A paleta da logo NexAgenda (navy, azul e ciano) e o ícone oficial
(`assets/icons/nexagenda-192.png`) valem para:

- **Painel Usuário antes do login**: entrar, cadastrar-se/escolher plano
  e recuperar senha sempre abrem com a identidade NexAgenda, sem herdar
  o tema de nenhum assinante. O tema configurado pelo assinante
  (Barbearia, Estética, Verde ou Azul) só é aplicado
  **depois do login**, junto do nome/logo da barbearia dele.
- **Site do cliente entra direto no tema do assinante**: sem tela de
  carregamento da marca. Tema, nome, Instagram e logo ficam salvos no
  aparelho por slug (`clienteTema:`/`clientePerfil:`) e são aplicados
  antes do primeiro desenho (CSS crítico no `index.html`); os dados
  recentes em cache local (até 5 min) abrem a conversa na hora enquanto
  a API — cuja busca começa já no `<head>`, em paralelo com CSS/JS —
  atualiza por baixo sem recomeçar a conversa. Na primeira visita,
  quando o tema ainda não é conhecido, a página fica oculta só até a
  API responder, para não piscar o tema errado.
- **Painel ADM inteiro**: login e todas as abas usam a paleta e a logo
  NexAgenda. No campo de senha do login do ADM há um botão de olho
  para mostrar/ocultar a senha digitada (só alterna a exibição no
  aparelho; a senha continua guardada só criptografada no servidor).

## PWA NexAgenda — painéis instaláveis

Os dois painéis são **PWAs instaláveis separados**, com ícone NexAgenda
(símbolo da logo sobre fundo escuro, em `assets/icons/`):

- **Painel Usuário** (`/painel/`): manifest
  `painel/manifest.webmanifest` (nome *NexAgenda — Painel Usuário*,
  `start_url`/`scope` `/painel/`) + `painel/sw.js`.
- **Painel ADM** (`/dono/`): manifest `dono/manifest.webmanifest`
  (nome *NexAgenda — Painel ADM*, `start_url`/`scope` `/dono/`) +
  `dono/sw.js`. Dá para instalar os dois lado a lado no mesmo celular.
- O **link do cliente também é PWA** (pedido do Kauan em 2026-12-18),
  por barbearia: manifest e ícone dinâmicos por slug
  (`/api/cliente-pwa?slug=<slug>&tipo=manifest|icone`, nome/tema/logo de
  *Meu negócio*; sem logo, ícone padrão) + `sw-cliente.js` na raiz —
  sem botão nem entrada de painel: continua só chat de agendamento +
  Meus horários + loja daquele negócio. O card **Instalar app / Ativar
  notificações** (`assets/cliente-pwa.js`) fica acima do chat;
  "Agora não" esconde por 7 dias naquele aparelho/negócio.

**Botão Instalar app** (`assets/pwa.js`, só nos painéis): aparece no topo
quando o aparelho oferece instalação — Android/Chrome pelo convite oficial
(`beforeinstallprompt`); no iPhone/iPad, onde o Safari não tem convite, o
botão abre o passo a passo *Compartilhar → Adicionar à Tela de Início*.
Abrindo já pelo ícone instalado (`standalone`), o botão some. Metas
iOS/Android (`apple-mobile-web-app-*`, `theme-color`, `viewport-fit=cover`)
nos dois painéis; nos temas claros a cor da barra acompanha o tema.

**Lembrete diário ao cliente (push no link público):** cliente que toca
em **Ativar notificações** recebe todo dia às **10h de Brasília** um
lembrete para agendar (cron da Vercel em `vercel.json` →
`/api/cron-lembretes`, regra em `api/_push_cliente.js`, inscrições em
`configuracoes` na chave `barbearia:<id>:push_clientes`, máx. 500 por
negócio, sem migration). **Agendou, para**: a pausa é de 7 dias da
marcação (ou 7 dias depois do horário marcado, se ele for mais longe) e
só volta na outra semana; quem tem horário futuro confirmado nunca
recebe; cancelou sem outro horário futuro, volta no dia seguinte. Um
lembrete por dia no máximo (reexecução do cron não duplica) e inscrição
morta (404/410) é removida. Exige as envs VAPID (já usadas pelo painel)
**e** `CRON_SECRET` na Vercel (abaixo) — sem `CRON_SECRET` o cron se
recusa a rodar. No iPhone, push só pelo app do cliente instalado na
Tela de Início e aberto pelo ícone.

**Notificações push (Painel Usuário):** com as envs VAPID na Vercel,
cada master/barbeiro ativa em Meus horários e serviços > **Notificações
no celular**; o `painel/sw.js` mostra o aviso de novo agendamento mesmo
com o painel fechado e o toque abre/foca `/painel/`. No iPhone, push só
com o app instalado na Tela de Início (iOS 16.4+) e aberto pelo ícone —
o card explica isso quando detecta Safari sem instalar. Permissão negada
também é explicada na tela, sem fingir que ativou. Quem já permitiu tem a
inscrição sincronizada sozinha ao entrar (troca de login no mesmo celular
e inscrição renovada pelo navegador, via `pushsubscriptionchange`).

**Cache seguro:** cada service worker guarda só a casca estática do próprio
painel (HTML de login, CSS/JS versionados, manifest e ícones). Navegação é
*network-first* (versão nova entra na hora; a casca guardada só abre sem
internet). **Nunca** entra em cache: `/api/`, requisições com login
(`Authorization`), POST, mídia/fotos de clientes e qualquer endereço de
fora — agenda, faturamento e senhas sempre vêm da rede. Ao trocar a versão
dos assets (`?v=`), subir também a versão do cache nos dois `sw.js`
(`nexagenda-<painel>-v<versão>`); o cache antigo daquele painel é apagado
na ativação, sem mexer no outro painel.

## Chat do cliente fluido (tipo WhatsApp)

No link do cliente, a conversa de agendamento anda em sequência, como
no WhatsApp: a bolha do cliente entra na hora (com hora e ✓✓), aparece
o **“digitando…”** com o status no topo e só então vem a resposta com
respostas rápidas, serviços, calendário ou horários (agrupados em
Manhã/Tarde/Noite) — tudo com rolagem suave até a última mensagem.

- Uma trava de sequência impede toque duplo e as opções anteriores são
  travadas a cada passo, então não dá para disparar dois passos ao
  mesmo tempo. O calendário continua ativo ao ver os horários, para
  trocar o dia sem recomeçar.
- Animações só com `transform`/`opacity` e respeito a
  `prefers-reduced-motion` (sem animação e sem espera do “digitando…”),
  para não travar o celular.
- Temas preservados: Barbearia, Estética, Verde e Azul ganham o
  mesmo chat fluido nas próprias cores.
