# Barbearia na Vercel + Supabase (projeto sistema-barbearia)

Pacote pronto para deploy. **Não foi feito deploy ainda.**

## Estrutura
- `index.html` — cliente/chatbot (sem numeração/tesouras; agendamento nasce confirmado; cliente só nome + WhatsApp; endereço Neozor Mantovanelli, 701 só na mensagem de WhatsApp)
- `painel/index.html` — painel do master/barbeiros (agenda, cancelar, faturamento separado por barbeiro, meu link, cadastro até o limite — máx. 5)
- `dono/index.html` — Painel do Dono separado (faturamento, PDF só de faturamento via imprimir, ativos/bloqueados, renovar, 🗑️ cancelar sem apagar dados, códigos vitalícios, logins e troca de senha)
- `api/publico.js`, `api/auth.js`, `api/painel.js`, `api/dono.js`, `api/social.js`, `api/_lib.js`
- `seed.sql` — dados iniciais (Bruno Prado, serviços/preços reais, master e dono com senhas temporárias para trocar)

## Regras embutidas
- Faixas: até 1 barbeiro R$30/mês ou R$240/ano; até 3 R$70/R$560; até 5 R$100/R$800
- Bloqueio sem plano ativo (cliente, login e social); aviso faltando 7 dias até vencer; vitalício sem aviso
- Pix de renovação: +5514991920991 · WhatsApp barbearia: +55 14 99128-6052
- Social: clientes/barbeiros postam e comentam; só o master remove/fixa/promove
- Cancelar plano/usuário só bloqueia; dados anteriores ficam salvos

## Variáveis na Vercel (Settings → Environment Variables)
- `SUPABASE_URL` — Project URL do Supabase (sistema-barbearia)
- `SUPABASE_SERVICE_ROLE_KEY` — service_role (só no servidor, nunca no navegador/GitHub)
- `SESSION_SECRET` — texto longo aleatório para assinar sessões

## Falta para deploy
1. Rodar `seed.sql` no SQL Editor do Supabase (trocar as senhas temporárias antes).
2. Criar repositório no GitHub (ex.: `sistema-barbearia`) e subir esta pasta — sem chaves.
3. Importar na Vercel (Root Directory = esta pasta), cadastrar as 3 envs acima e fazer deploy.
4. Testar: abrir `/`, agendar, conferir no `/painel/`, entrar no `/dono/`, cancelar/renovar plano.
5. Opcional depois: API oficial do WhatsApp (Meta) para envio automático e recuperação de senha automática; hoje as mensagens são links wa.me prontos e a recuperação é redefinida pelo dono/master.
