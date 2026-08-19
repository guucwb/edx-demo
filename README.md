# Twilio + ServiceNow — Demo de Service Desk Conversacional

Demo que transforma o **ServiceNow** em uma experiência de suporte via **WhatsApp/SMS**, usando a stack Twilio (Messaging, Conversations, Verify, Flex) com uma camada de **triagem por IA**.

O cliente abre, consulta e atualiza chamados por mensagem. Quando pede um humano, a conversa é transferida para o **Twilio Flex** com todo o contexto já montado — o agente vê o resumo da IA, o chamado no ServiceNow e o histórico da conversa sem precisar perguntar nada de novo.

---

## Índice

- [O que a demo faz](#o-que-a-demo-faz)
- [Arquitetura](#arquitetura)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Setup](#setup)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Fluxo conversacional](#fluxo-conversacional)
- [Módulos](#módulos)
- [Endpoints HTTP](#endpoints-http)
- [Flex Plugin](#flex-plugin)
- [Dashboard](#dashboard)
- [Testes via curl](#testes-via-curl)
- [Modos de degradação](#modos-de-degradação)
- [Limitações conhecidas](#limitações-conhecidas)

---

## O que a demo faz

| Capacidade | Como funciona |
|---|---|
| **Abrir chamado** | Menu → categoria → descrição livre → IA estrutura → `POST` incident no ServiceNow |
| **Consultar chamado** | Cliente manda `INC0010002` → verificação de identidade → status, prioridade e última atualização |
| **Atualizar chamado** | `atualizar INC0010002: texto` → verificação → comentário no Activity do incidente |
| **Triagem por IA** | OpenAI classifica intent, categoria, urgência, impacto e sugere a próxima ação |
| **Verificação de identidade** | Twilio Verify protege ações sensíveis (consulta e atualização) com código OTP |
| **Handoff para humano** | Twilio Flex Interactions API cria a tarefa com o contexto completo nos attributes |
| **Relay bidirecional** | Depois do handoff, mensagens do cliente e do agente trafegam nos dois sentidos |
| **Painel do agente** | Plugin de Flex que renderiza o contexto e permite comentar/resolver o chamado sem sair do Flex |
| **Dashboard de demo** | Página web com stats, logs ao vivo e botões para disparar cenários |

---

## Arquitetura

```
                    ┌──────────────────────────────────────────┐
   WhatsApp / SMS   │                                          │
        │           │        Node.js + Express (src/)          │
        ▼           │                                          │
   ┌─────────┐      │  ┌────────────────────────────────────┐  │
   │ Twilio  │─────▶│  │ twilioRoutes                       │  │
   │Messaging│      │  │  POST /webhooks/twilio/message     │  │  TwiML
   │  Conv.  │      │  │  POST /webhook/whatsapp            │  │  Conversations
   └─────────┘      │  │  POST /webhook/flex-relay          │  │  Agente → cliente
        ▲           │  └───────────────┬────────────────────┘  │
        │           │                  ▼                       │
        │           │  ┌────────────────────────────────────┐  │
        │           │  │ messageHandler (máquina de estados)│  │
        │           │  └───┬────────┬─────────┬─────────┬───┘  │
        │           │      ▼        ▼         ▼         ▼      │
        │           │  sessionStore aiTriage  verify   flexHandoff
        │           │   (memória)     │         │         │    │
        │           └─────────────────┼─────────┼─────────┼────┘
        │                             ▼         ▼         ▼
        │                        ┌────────┐ ┌──────┐ ┌─────────┐
        │                        │ OpenAI │ │Verify│ │  Flex   │
        │                        └────────┘ └──────┘ │Interact.│
        │                                            └────┬────┘
        │                             ┌───────────────────┘
        │                             ▼
        │                    ┌─────────────────┐      ┌──────────────┐
        └────────────────────│ serviceNowClient│─────▶│  ServiceNow  │
                             └─────────────────┘      │ /api/now/... │
                                                      └──────────────┘
```

Duas superfícies de UI consomem a mesma API:

- **Dashboard da demo** (`src/public/`) — servido pelo próprio Express em `/`
- **Flex Plugin** (`flex-plugin/`) — React, roda dentro do Flex e chama o backend via `REACT_APP_BACKEND_URL`

---

## Estrutura do repositório

```
.
├── .env.example                     # Template de variáveis do backend
├── package.json
├── src/
│   ├── server.js                    # Entry point: Express, CORS, /health, static
│   ├── routes/
│   │   ├── apiRoutes.js             # /api/* — incidentes, logs, stats, sessões, demo
│   │   └── twilioRoutes.js          # Webhooks Twilio + relay Flex→cliente
│   ├── services/
│   │   ├── messageHandler.js        # Máquina de estados conversacional (núcleo)
│   │   ├── sessionStore.js          # Sessões em memória por número
│   │   ├── aiTriageService.js       # OpenAI + fallback heurístico
│   │   ├── verifyService.js         # Twilio Verify + modo demo
│   │   ├── serviceNowClient.js      # REST do ServiceNow (Basic Auth)
│   │   ├── flexHandoffService.js    # Interactions API + fallback TaskRouter
│   │   ├── conversationService.js   # Resolução de Conversation SID
│   │   ├── twilioContentService.js  # Templates (Content API) + envio de texto
│   │   └── logger.js                # Log e stats em memória (alimenta o dashboard)
│   └── public/                      # Dashboard (HTML/CSS/JS puro, sem build)
└── flex-plugin/
    ├── .env.example                 # Template de variáveis do plugin
    ├── plugin.json
    └── src/
        ├── index.js                 # Bootstrap do plugin
        ├── EDXFlexPlugin.js         # Registra o painel no CRMContainer
        └── components/
            ├── EDXContextPanel.jsx  # Painel de contexto do agente
            └── EDXContextPanel.css
```

---

## Setup

### 1. Pré-requisitos

- Node.js 18+
- Conta Twilio com número habilitado para WhatsApp ou SMS
- Instância ServiceNow (um dev instance gratuito serve) com usuário de integração
- *(Opcional)* Chave da OpenAI, Twilio Verify Service, conta Flex
- ngrok (ou equivalente) para expor os webhooks localmente

### 2. Backend

```bash
npm install
cp .env.example .env
# edite o .env com suas credenciais
npm run dev      # hot reload via nodemon
# npm start      # produção
```

O servidor sobe em `http://localhost:3000` e valida na inicialização que `SERVICENOW_INSTANCE_URL`, `SERVICENOW_USERNAME` e `SERVICENOW_PASSWORD` existem — sem eles o processo aborta.

### 3. Expor com ngrok

```bash
ngrok http 3000
```

Anote a URL gerada (ex.: `https://SEU-SUBDOMINIO.ngrok-free.app`) e use-a em `PUBLIC_URL` no `.env`. Ela também é o prefixo dos webhooks.

### 4. Configurar os webhooks na Twilio

| Cenário | Onde configurar | URL |
|---|---|---|
| SMS / WhatsApp simples (TwiML) | Phone Numbers → Messaging Configuration | `https://SEU-NGROK/webhooks/twilio/message` |
| WhatsApp via Conversations | Conversations → Webhooks → `onMessageAdded` | `https://SEU-NGROK/webhook/whatsapp` |

Método: `HTTP POST` nos dois casos.

O webhook de relay (`/webhook/flex-relay`) **não** precisa de configuração manual — ele é registrado programaticamente na conversa do agente durante o handoff, usando `PUBLIC_URL`.

### 5. Usuário de integração no ServiceNow

O usuário configurado em `SERVICENOW_USERNAME` precisa das roles:

- `itil` — criar e atualizar incidentes
- `rest_service` — acesso via REST API

Configurar em **User Administration → Users → [usuário] → Roles**.

### 6. Flex Plugin (opcional)

```bash
cd flex-plugin
npm install
cp .env.example .env
# aponte REACT_APP_BACKEND_URL para a URL pública do backend
npm start        # dev server em http://localhost:3001
npm run build
npm run deploy && npm run release
```

O painel chama o backend direto do browser do agente, então `REACT_APP_BACKEND_URL` precisa ser uma URL pública com HTTPS (o backend já envia os headers de CORS necessários, incluindo `ngrok-skip-browser-warning`).

---

## Variáveis de ambiente

Todas ficam no `.env` da raiz — veja o [.env.example](.env.example). Só o bloco do ServiceNow é obrigatório.

| Variável | Obrigatória | Descrição |
|---|---|---|
| `PORT` | não | Porta do Express (default `3000`) |
| `PUBLIC_URL` | para relay | URL pública do backend; usada para registrar o webhook de relay |
| `SERVICENOW_INSTANCE_URL` | **sim** | Ex.: `https://devXXXXXX.service-now.com` |
| `SERVICENOW_USERNAME` | **sim** | Usuário de integração |
| `SERVICENOW_PASSWORD` | **sim** | Senha do usuário de integração |
| `TWILIO_ACCOUNT_SID` | para Twilio | Account SID (`AC...`) |
| `TWILIO_AUTH_TOKEN` | para Twilio | Auth token |
| `TWILIO_FROM_NUMBER` | para Twilio | Número remetente em E.164 |
| `TWILIO_MESSAGING_SERVICE_SID` | não | Se setado, o envio usa o Messaging Service em vez do número |
| `TWILIO_CONVERSATIONS_SERVICE_SID` | não | Escopo do serviço de Conversations |
| `TWILIO_FLEX_WORKSPACE_SID` | para Flex | Workspace do TaskRouter |
| `TWILIO_FLEX_WORKFLOW_SID` | para Flex | Workflow de roteamento |
| `TWILIO_FLEX_TASK_CHANNEL` | não | Task channel (default `chat`) |
| `TWILIO_FLEX_QUEUE_SID` | não | Fila de referência |
| `FLEX_TASK_TIMEOUT` | não | Timeout da tarefa em segundos (default `3600`) |
| `TWILIO_VERIFY_SERVICE_SID` | não | Sem ela, o Verify entra em **modo demo** |
| `VERIFY_CHANNEL` | não | `sms`, `whatsapp` ou `email` (default `sms`) |
| `VERIFY_PHONE` | não | Sobrescreve o destino do OTP (útil para formato BR de 9 dígitos) |
| `VERIFY_EMAIL` | se `VERIFY_CHANNEL=email` | Destino do OTP por e-mail |
| `OPENAI_API_KEY` | não | Sem ela, a triagem usa **fallback heurístico** |
| `OPENAI_MODEL` | não | Default `gpt-4o-mini` |
| `TWILIO_CONTENT_MENU_SID` | não | Template do menu principal (Content API) |
| `TWILIO_CONTENT_CATEGORY_SID` | não | Template do menu de categorias |
| `DEMO_BANNER_URL` | não | Imagem opcional da demo |

O plugin usa uma única variável, no `flex-plugin/.env`:

| Variável | Descrição |
|---|---|
| `REACT_APP_BACKEND_URL` | URL pública do backend consumida pelo painel |

---

## Fluxo conversacional

A sessão de cada número é uma máquina de estados guardada em memória (`sessionStore`). O campo `step` determina qual handler processa a mensagem:

```
                    ┌────────────────────────────────────────┐
                    │                MENU                    │◀──── "reiniciar" (de qualquer estado)
                    └───┬──────────┬─────────┬────────┬──────┘
        "1"/"abrir"     │          │         │        │  "especialista"
                        ▼          │         │        ▼
              ┌──────────────────┐ │         │   ┌─────────────────┐
              │ WAITING_CATEGORY │ │         │   │ HANDED_TO_FLEX  │
              └────────┬─────────┘ │         │   └─────────────────┘
        categoria 1-5  │           │         │    mensagens passam a ser
                       ▼           │         │    repassadas ao agente
           ┌──────────────────────┐│         │
           │ WAITING_DESCRIPTION  ││         │  "INC0010002" ou
           └──────────┬───────────┘│         │  "atualizar INC...: texto"
    IA + criação do   │            │         ▼
    incidente         │            │  ┌──────────────────────┐
                      └───────────▶│  │ WAITING_VERIFY_CODE  │
                                   │  └──────────┬───────────┘
                                   │   código OK │ executa a ação pendente
                                   └◀────────────┘
```

Pontos relevantes:

- **`reiniciar`/`reset`/`limpar`** zera a sessão a partir de qualquer estado.
- Em `WAITING_VERIFY_CODE`, o cliente ainda consegue escapar para o menu ou pedir um humano; `reenviar código` dispara um novo OTP.
- Uma vez verificada (`session.verified`), a sessão não pede OTP de novo — a ação pendente é executada direto.
- Em `HANDED_TO_FLEX`, `handleInboundMessage` retorna `null` e a rota repassa a mensagem para a conversa do agente em vez de responder pelo bot.
- O histórico guarda no máximo 10 turnos; os 8 últimos vão no pacote de contexto do handoff.

### Gatilhos reconhecidos

| Intenção | Padrões |
|---|---|
| Menu | `oi`, `olá`, `menu`, `start`, `ajuda`, `help`, `iniciar` |
| Reset | `reiniciar`, `reset`, `restart`, `recomeçar`, `limpar` |
| Abrir chamado | `1`, `abrir`, `novo chamado`, `problema`, `suporte`, `preciso de ajuda` |
| Falar com humano | `3`, `especialista`, `atendente`, `humano`, `transferir` |
| Consultar | `INC0010002` ou `status INC0010002` |
| Atualizar | `atualizar INC0010002: texto` (também `update`, `att`) |
| Reenviar OTP | `reenviar`, `reenviar código`, `novo código` |

### Categorias

`1` Acesso/Login → `2` Sistema Indisponível → `3` Equipamento → `4` Solicitação → `5` Outro.
Cada uma mapeia para uma categoria do ServiceNow (`access`, `software`, `hardware`, `inquiry`). Os textos dos botões dos templates de lista também são aceitos.

---

## Módulos

### `messageHandler.js`
Núcleo conversacional. Sanitiza a entrada (remove `<>`, corta em 1000 chars), roteia por `session.step`, monta as respostas e registra tudo no logger. Toda exceção vira uma mensagem genérica de erro para o cliente.

### `sessionStore.js`
`Map` em memória indexado pelo número do cliente. Detecta o canal pelo prefixo `whatsapp:`. Também expõe `findSessionByAgentConversationSid`, usado pelo relay para descobrir de quem é a conversa do lado do agente.

### `aiTriageService.js`
Manda a mensagem para a OpenAI com um system prompt que exige JSON puro e devolve `{ intent, category, urgency, impact, summary, recommendedAction, needsHuman, confidence }`. Sem chave — ou em qualquer erro/timeout — cai no `heuristicTriage`, que classifica por regex e marca `usedFallback: true`.

### `verifyService.js`
Envelopa o Twilio Verify. Resolve o destino do OTP conforme `VERIFY_CHANNEL` (`VERIFY_EMAIL` para e-mail, `VERIFY_PHONE` ou o próprio número do cliente para SMS/WhatsApp). Sem `TWILIO_VERIFY_SERVICE_SID`, entra em modo demo e aceita o código fixo `000000`.

### `serviceNowClient.js`
Basic Auth sobre a Table API, timeout de 15s. Traduz os códigos numéricos de `state`/`priority` para rótulos legíveis e monta a URL de navegação do incidente. Expõe `createIncident`, `getIncidentByNumber`, `updateIncidentComment` e `resolveIncident`.

### `flexHandoffService.js`
Monta o pacote de contexto (número, status de verificação, incidente, resumo da IA, ação recomendada, últimos 8 turnos) e tenta a **Interactions API**. Se falhar, cai para uma **task direta no TaskRouter** com os mesmos attributes. Em caso de sucesso pela Interactions API, extrai o `conversationSid` do lado do agente e registra ali o webhook de relay.

### `twilioContentService.js`
Envia templates da Content API quando `TWILIO_CONTENT_MENU_SID`/`TWILIO_CONTENT_CATEGORY_SID` estão setados; qualquer falha cai para texto puro. Prefere responder dentro da conversa existente (Conversations) e só usa a Messages API direta como fallback.

### `logger.js`
Buffer circular de 200 logs tipados (com ícone) e um objeto de stats, ambos em memória. É o que alimenta o dashboard — reiniciar o servidor limpa tudo.

---

## Endpoints HTTP

### Sistema

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/health` | Status + quais features estão configuradas (`openai`, `verify`, `flex`, `conversations`) |
| `GET` | `/` | Dashboard da demo |

### Webhooks Twilio

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/webhooks/twilio/message` | Webhook clássico de Messaging; responde TwiML |
| `POST` | `/webhook/whatsapp` | Webhook de Conversations (`onMessageAdded`); responde 200 e envia de forma assíncrona |
| `POST` | `/webhook/flex-relay` | Mensagens do agente no Flex → cliente |
| `POST` | `/webhook/conversations` | Log de eventos de Conversations |

O webhook de Conversations filtra as próprias mensagens do bot e os autores de relay (`bot`, `Agente`, `system`) para não entrar em loop.

### Incidentes

| Método | Rota | Body | Descrição |
|---|---|---|---|
| `POST` | `/api/incidents` | `{ short_description, description?, urgency?, impact?, category?, contact_type? }` | Cria incidente (`short_description` obrigatório) |
| `GET` | `/api/incidents/:number` | — | Consulta por número (`INCxxxxxxx`) |
| `PATCH` | `/api/incidents/:number/comments` | `{ comment }` | Comentário visível ao cliente |
| `PATCH` | `/api/incidents/:number/resolve` | `{ resolution_note? }` | Marca como Resolved (state `6`) |

### Observabilidade e sessões

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/logs?limit=50` | Últimos logs (máx. 200) |
| `GET` | `/api/stats` | Stats agregadas da sessão de demo |
| `GET` | `/api/sessions` | Sessões ativas com estado e status de handoff |
| `POST` | `/api/sessions/reset` | `{ phone }` reseta uma; body vazio reseta todas |

### Atalhos de demo

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/demo/create` | Cria um incidente de exemplo sem body |
| `POST` | `/api/demo/handoff` | Dispara um handoff simulado com triagem fixa |

---

## Flex Plugin

`EDXFlexPlugin` substitui o conteúdo do `CRMContainer` pelo painel de contexto — e, se o container não estiver disponível na versão do Flex, cai para `AgentDesktopView.Panel2`.

O `EDXContextPanel` lê os attributes da task ativa (`reserved`, `accepted` ou `wrapping`) assinando o store do Flex, e mostra:

- badges de identidade verificada e canal de origem
- número do cliente
- resumo da IA e ação recomendada
- número do chamado com link direto para o ServiceNow
- caixa para **adicionar comentário** (`PATCH /api/incidents/:number/comments`)
- botão para **resolver o chamado**, com nota opcional (`PATCH /api/incidents/:number/resolve`)

Sem task ativa, exibe um estado vazio.

---

## Dashboard

Servido em `/`, sem build step. Faz polling do backend e mostra em tempo real:

- status de saúde e features ativas
- contadores (mensagens, canal, último chamado, intent e confiança da IA, status do Flex)
- painéis de AI Triage, Verify, ServiceNow e Flex Handover
- stream de logs tipados
- botões para criar incidente de demo, simular handoff e resetar sessões

---

## Testes via curl

```bash
# Health
curl http://localhost:3000/health

# Criar incidente
curl -X POST http://localhost:3000/api/incidents \
  -H "Content-Type: application/json" \
  -d '{"short_description":"Test via curl","urgency":"2","impact":"2"}'

# Consultar
curl http://localhost:3000/api/incidents/INC0010002

# Comentar
curl -X PATCH http://localhost:3000/api/incidents/INC0010002/comments \
  -H "Content-Type: application/json" \
  -d '{"comment":"Update via API: customer confirmed issue"}'

# Resolver
curl -X PATCH http://localhost:3000/api/incidents/INC0010002/resolve \
  -H "Content-Type: application/json" \
  -d '{"resolution_note":"Credenciais resetadas."}'

# Simular webhook Twilio — abrir chamado
curl -X POST http://localhost:3000/webhooks/twilio/message \
  -d "From=%2B5511999999999&To=%2B5511888888888&Body=suporte&MessageSid=SMtest"

# Simular webhook Twilio — consultar (dispara verificação)
curl -X POST http://localhost:3000/webhooks/twilio/message \
  -d "From=%2B5511999999999&To=%2B5511888888888&Body=INC0010002&MessageSid=SMtest"

# Logs e sessões
curl http://localhost:3000/api/logs
curl http://localhost:3000/api/sessions
```

---

## Modos de degradação

A demo foi feita para rodar mesmo sem a stack completa configurada:

| Faltando | Comportamento |
|---|---|
| `OPENAI_API_KEY` | Triagem heurística por regex; log `AI_FALLBACK_USED` |
| `TWILIO_VERIFY_SERVICE_SID` | Modo demo: o código `000000` é aceito |
| SIDs do Flex | Handoff é pulado e a mensagem informa a indisponibilidade |
| Interactions API falha | Fallback para uma task direta no TaskRouter |
| Content SIDs | Menus são enviados como texto puro |
| `PUBLIC_URL` | Handoff funciona, mas sem relay do agente para o cliente |

`GET /health` mostra exatamente o que está ativo.

---

## Limitações conhecidas

Esta é uma **demo**, não código de produção:

- **Sem banco de dados** — sessões, logs e stats vivem em memória; reiniciar apaga tudo e não escala para além de uma instância.
- **Sem validação de assinatura nos webhooks** — a validação de assinatura da Twilio não está ativada, então os endpoints aceitam qualquer POST.
- **CORS aberto** — `Access-Control-Allow-Origin: *` para simplificar o desenvolvimento do plugin.
- **Sem autenticação na API** — `/api/*` é público; qualquer um com a URL cria e resolve chamados.
- **Sem rate limiting** — considere `express-rate-limit` em produção.
- **Chamadas síncronas ao ServiceNow** dentro do webhook — se o ServiceNow demorar, a Twilio pode fazer retry.
- **Sem testes automatizados.**
