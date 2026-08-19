const { addLog, updateStats, LOG_TYPES } = require('./logger');
const { getSession, addToHistory, resetSession } = require('./sessionStore');
const { triageMessage } = require('./aiTriageService');
const { startVerification, checkVerification, channelLabel } = require('./verifyService');
const { createIncident, getIncidentByNumber, updateIncidentComment } = require('./serviceNowClient');
const { handleHandoff } = require('./flexHandoffService');

// ─── Patterns ───────────────────────────────────────────────────────────────
const INC_REGEX = /\b(INC\d{5,})\b/i;
const STATUS_REGEX = /^(?:status|consultar?|ver)\s+(INC\d{5,})/i;
const UPDATE_REGEX = /^(?:atualizar?|update|att)\s+(INC\d{5,})\s*:\s*(.+)/is;
const VERIFY_CODE_REGEX = /^\d{4,10}$/;

const MENU_TRIGGERS = /^(oi|olá|ola|hi|hello|menu|start|começ|iniciar|ajuda|help)$/i;
const RESET_TRIGGERS = /^(reiniciar|reset|restart|recomeçar|recomecar|limpar|começar de novo|comecar de novo)$/i;
const OPEN_TRIGGERS = /\b(1|abrir|novo chamado|abrir chamado|criar chamado|problema|suporte|preciso de ajuda)\b/i;
const HUMAN_TRIGGERS = /\b(3|falar com especialista|especialista|atendente|humano|falar com alguém|falar com alguem|preciso falar|transferir)\b/i;
const RESEND_TRIGGERS = /^(reenviar|reenviar código|reenviar codigo|novo código|novo codigo|código novo)$/i;

const CATEGORIES = {
  '1': { label: 'Acesso / Login', snow: 'access', key: 'access_login' },
  '2': { label: 'Sistema Indisponível', snow: 'software', key: 'system_down' },
  '3': { label: 'Equipamento', snow: 'hardware', key: 'hardware' },
  '4': { label: 'Solicitação', snow: 'inquiry', key: 'request' },
  '5': { label: 'Outro', snow: 'software', key: 'other' },
  'acesso': { label: 'Acesso / Login', snow: 'access', key: 'access_login' },
  'login': { label: 'Acesso / Login', snow: 'access', key: 'access_login' },
  // button reply texts from list-picker template
  'acesso e login': { label: 'Acesso / Login', snow: 'access', key: 'access_login' },
  'sistema': { label: 'Sistema Indisponível', snow: 'software', key: 'system_down' },
  'sistema indisponivel': { label: 'Sistema Indisponível', snow: 'software', key: 'system_down' },
  'equipamento': { label: 'Equipamento', snow: 'hardware', key: 'hardware' },
  'solicitação': { label: 'Solicitação', snow: 'inquiry', key: 'request' },
  'solicitacao': { label: 'Solicitação', snow: 'inquiry', key: 'request' },
  'outro': { label: 'Outro', snow: 'software', key: 'other' },
};

function sanitize(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[<>]/g, '').trim().slice(0, 1000);
}

function welcomeMessage() {
  const fallback =
    `*EDX Service Desk* — powered by Twilio 🚀\n\n` +
    `Olá! Posso te ajudar com:\n\n` +
    `1️⃣  Abrir chamado\n` +
    `2️⃣  Consultar chamado\n` +
    `3️⃣  Falar com especialista\n\n` +
    `Envie o número da opção ou descreva sua necessidade.`;
  const sid = process.env.TWILIO_CONTENT_MENU_SID;
  return sid ? { _contentSid: sid, _fallback: fallback } : fallback;
}

function categoryMenu() {
  const fallback =
    `Qual tipo de problema você está enfrentando?\n\n` +
    `1️⃣  Acesso / Login\n` +
    `2️⃣  Sistema indisponível\n` +
    `3️⃣  Equipamento\n` +
    `4️⃣  Solicitação\n` +
    `5️⃣  Outro`;
  const sid = process.env.TWILIO_CONTENT_CATEGORY_SID;
  return sid ? { _contentSid: sid, _fallback: fallback } : fallback;
}

function helpMessage() {
  return (
    `Posso te ajudar com:\n\n` +
    `1️⃣  *Abrir chamado* — envie: "suporte" ou "1"\n` +
    `2️⃣  *Consultar chamado* — envie: INCxxxxxxx\n` +
    `3️⃣  *Atualizar chamado* — envie: "atualizar INCxxxxxxx: mensagem"\n` +
    `4️⃣  *Falar com especialista* — envie: "especialista"`
  );
}

// ─── Handlers ────────────────────────────────────────────────────────────────

async function handleVerifyCode(session, normalized, rawBody) {
  const { from, pendingAction } = session;

  // Allow escape to menu for human handoff or menu reset even while in verify state
  if (HUMAN_TRIGGERS.test(normalized) || MENU_TRIGGERS.test(normalized)) {
    session.step = 'MENU';
    session.pendingAction = null;
    return handleMenuState(session, from, normalized, rawBody);
  }

  if (RESEND_TRIGGERS.test(normalized) && pendingAction) {
    try {
      await startVerification(from);
      return 'Enviei um novo código de verificação. Digite o código para continuar.';
    } catch {
      return 'Não consegui reenviar o código. Tente novamente em instantes.';
    }
  }

  if (!VERIFY_CODE_REGEX.test(normalized)) {
    return (
      'Por favor, digite o código de verificação recebido (ou "reenviar código" para receber um novo).'
    );
  }

  addLog(LOG_TYPES.PROTECTED_ACTION_PENDING, `Checking verification code for ${from}`);

  let result;
  try {
    result = await checkVerification(from, normalized);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Verify check error: ${err.message}`);
    return 'Erro ao verificar o código. Tente novamente ou envie "reenviar código".';
  }

  if (!result.approved) {
    return (
      'Código inválido ou expirado. Tente novamente ou envie "reenviar código" para receber um novo.'
    );
  }

  session.verified = true;
  session.step = 'MENU';

  addLog(LOG_TYPES.PROTECTED_ACTION_EXECUTED, `Verified — executing pendingAction: ${pendingAction?.type}`);
  updateStats('lastVerifyAction', { type: pendingAction?.type, from, verified: true, status: 'approved', timestamp: new Date().toISOString() });

  const action = pendingAction;
  session.pendingAction = null;

  if (!action) return 'Identidade verificada ✅';

  if (action.type === 'STATUS') return executeStatus(session, action.incidentNumber);
  if (action.type === 'UPDATE') return executeUpdate(session, action.incidentNumber, action.comment);

  return 'Identidade verificada ✅';
}

async function requireVerify(session, action) {
  if (session.verified) return null; // already verified, proceed

  session.pendingAction = action;
  session.step = 'WAITING_VERIFY_CODE';

  addLog(LOG_TYPES.VERIFY_STARTED, `Starting verification for ${session.from} — action: ${action.type}`);

  const isDemoMode = !process.env.TWILIO_VERIFY_SERVICE_SID;

  let verifyResult;
  try {
    verifyResult = await startVerification(session.from);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Verify start error: ${err.message}`);
    return 'Não consegui iniciar a verificação agora. Tente novamente em instantes.';
  }

  if (isDemoMode) {
    return (
      '🔐 *Verificação de identidade*\n\n' +
      'Modo demo ativo.\nDigite *000000* para continuar.'
    );
  }

  const label = channelLabel(verifyResult.channel || process.env.VERIFY_CHANNEL || 'sms');
  const dest = verifyResult.to || '';
  const destHint = label === 'e-mail'
    ? `e-mail ${dest.replace(/(.{2}).+(@.+)/, '$1***$2')}`
    : `${label} para o número ${dest.slice(0, -4).replace(/./g, '*')}${dest.slice(-4)}`;

  return (
    '🔐 *Verificação de identidade*\n\n' +
    `Antes de prosseguir, preciso confirmar sua identidade.\n` +
    `Enviei um código de verificação via *${destHint}*.\n\n` +
    `Digite o código recebido aqui para continuar.`
  );
}

async function executeStatus(session, number) {
  try {
    const incident = await getIncidentByNumber(number);
    session.lastIncidentNumber = incident.number;
    session.lastIncidentSysId = incident.sys_id;
    session.lastServiceNowUrl = incident.servicenow_url;

    const updatedDate = incident.updated_on
      ? incident.updated_on.replace('T', ' ').split('.')[0]
      : 'N/A';

    return (
      `📋 *${incident.number}*\n` +
      `Status: ${incident.state}\n` +
      `Prioridade: ${incident.priority}\n` +
      `Última atualização: ${updatedDate}\n\n` +
      `_${incident.short_description}_`
    );
  } catch (err) {
    return `Não encontrei o incidente. Verifique o número e tente novamente.`;
  }
}

async function executeUpdate(session, number, comment) {
  try {
    await updateIncidentComment(number, comment);
    session.lastIncidentNumber = number;
    return `✏️ Chamado *${number}* atualizado com sucesso.\n\nSua atualização foi registrada e a equipe será notificada.`;
  } catch (err) {
    return `Não consegui atualizar o chamado agora. Tente novamente em instantes.`;
  }
}

async function handleDescription(session, rawBody) {
  session.step = 'MENU';

  addLog(LOG_TYPES.AI_TRIAGE, `Starting triage for: "${rawBody.slice(0, 80)}"`);

  const category = session.selectedCategory;
  let aiResult;
  try {
    aiResult = await triageMessage({ userMessage: rawBody, selectedCategory: category?.label });
  } catch {
    aiResult = { intent: 'unknown', category: 'software', urgency: '2', impact: '2',
      summary: rawBody.slice(0, 160), recommendedAction: 'Analisar a solicitação.', needsHuman: false, confidence: 0.4 };
  }

  session.lastAiTriage = aiResult;
  updateStats('lastAiTriage', aiResult);
  updateStats('lastAiIntent', aiResult.intent);
  updateStats('lastAiConfidence', aiResult.confidence);
  updateStats('lastAiSummary', aiResult.summary);

  const description =
    `Channel: WhatsApp via Twilio\n` +
    `Selected category: ${category?.label || 'not specified'}\n` +
    `Original message: ${rawBody}\n` +
    `AI intent: ${aiResult.intent}\n` +
    `AI confidence: ${aiResult.confidence}\n` +
    `AI summary: ${aiResult.summary}\n` +
    `Recommended action: ${aiResult.recommendedAction}\n` +
    `Needs human: ${aiResult.needsHuman}`;

  let incident;
  try {
    incident = await createIncident({
      short_description: aiResult.summary,
      description,
      urgency: aiResult.urgency,
      impact: aiResult.impact,
      category: category?.snow || aiResult.category || 'software',
      contact_type: 'self-service',
    });
    session.lastIncidentNumber = incident.number;
    session.lastIncidentSysId = incident.sys_id;
    session.lastServiceNowUrl = incident.servicenow_url;
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `ServiceNow create failed: ${err.message}`);
    return 'Não consegui criar o chamado agora. Tente novamente em instantes ou fale com um atendente.';
  }

  const priorityLabels = { '1': 'Crítica', '2': 'Alta', '3': 'Moderada', '4': 'Baixa', '5': 'Planejamento' };

  let reply =
    `✅ *Chamado criado com sucesso!*\n\n` +
    `📋 Número: *${incident.number}*\n` +
    `📝 Resumo: ${aiResult.summary}\n` +
    `⚡ Prioridade: ${priorityLabels[aiResult.urgency] || 'Moderada'}\n\n` +
    `💡 Próximo passo sugerido:\n_${aiResult.recommendedAction}_\n\n` +
    `━━━━━━━━━━━━━━━━━\n` +
    `Para *consultar* o status:\nDigite *${incident.number}*\n\n` +
    `Para *atualizar* o chamado:\nDigite *Atualizar ${incident.number}: sua mensagem*\n\n` +
    `Para *falar com um especialista*:\nDigite *especialista*`;

  if (aiResult.needsHuman) {
    reply += `\n\n⚠️ _Esse caso pode precisar de atendimento humano. Posso transferir você para um especialista agora._`;
  }

  return reply;
}

function handleCategorySelection(session, normalized, rawBody) {
  const cat = CATEGORIES[normalized] || CATEGORIES[rawBody.toLowerCase()];

  if (!cat) {
    return (
      `Não entendi a categoria. Por favor, envie o número:\n\n` +
      categoryMenu()
    );
  }

  session.selectedCategory = cat;
  session.step = 'WAITING_DESCRIPTION';

  addLog(LOG_TYPES.CATEGORY_SELECTED, `Category: ${cat.label}`, { category: cat });

  return `Certo! Categoria: *${cat.label}*\n\nMe conte em uma frase o que aconteceu. Seja direto — nossa IA vai organizar a informação automaticamente.`;
}

async function handleMenuState(session, from, normalized, rawBody) {
  // 1. New ticket flow
  if (OPEN_TRIGGERS.test(normalized) || normalized === '1') {
    if (normalized === '1' || /^(1|abrir chamado?|novo chamado?|abrir)$/i.test(normalized)) {
      session.step = 'WAITING_CATEGORY';
      addLog(LOG_TYPES.MENU_SENT, `Category menu sent to ${from}`);
      return categoryMenu();
    }
    // Direct description without category
    session.step = 'WAITING_DESCRIPTION';
    return `Entendido! Me conte em uma frase o que aconteceu para eu criar o chamado.`;
  }

  // 2. Human handoff
  if (HUMAN_TRIGGERS.test(normalized)) {
    return await handleHumanHandoff(session, from);
  }

  // 3. Update request — must come before INC_REGEX status check
  const updateMatch = rawBody.match(UPDATE_REGEX);
  if (updateMatch) {
    const [, number, comment] = updateMatch;
    const verifyMsg = await requireVerify(session, { type: 'UPDATE', incidentNumber: number.toUpperCase(), comment });
    if (verifyMsg) return verifyMsg;
    return executeUpdate(session, number.toUpperCase(), comment);
  }

  // 4. Status query — INC number directly
  const statusMatch = normalized.match(STATUS_REGEX) || normalized.match(INC_REGEX);
  if (statusMatch) {
    const number = (statusMatch[1] || statusMatch[0]).toUpperCase();
    const verifyMsg = await requireVerify(session, { type: 'STATUS', incidentNumber: number });
    if (verifyMsg) return verifyMsg;
    return executeStatus(session, number);
  }

  // "2" or "consultar" without number — ask for INC number
  if (/^(2|consultar?|ver chamado?|consultar chamado)$/i.test(normalized)) {
    return 'Qual o número do chamado? Envie no formato *INCxxxxxxx*.';
  }

  // 5. Welcome / menu reset
  if (MENU_TRIGGERS.test(normalized)) {
    addLog(LOG_TYPES.MENU_SENT, `Welcome menu sent to ${from}`);
    return welcomeMessage();
  }

  // Fallback
  return helpMessage();
}

async function handleHumanHandoff(session, from) {
  addLog(LOG_TYPES.HANDOFF_REQUESTED, `Handoff requested from ${from}`);
  session.flex.handoffStatus = 'PREPARED';

  // Fetch full incident from ServiceNow to get short_description, URL, state
  let incident = null;
  if (session.lastIncidentNumber) {
    try {
      incident = await getIncidentByNumber(session.lastIncidentNumber);
      // Keep servicenow_url from session if not in fetched object
      if (!incident.servicenow_url) incident.servicenow_url = session.lastServiceNowUrl;
    } catch (_) {
      incident = { number: session.lastIncidentNumber, sys_id: session.lastIncidentSysId, servicenow_url: session.lastServiceNowUrl };
    }
  }

  // Build fallback triage from incident data when AI triage didn't run
  const aiTriage = session.lastAiTriage || (incident?.short_description ? {
    summary: incident.short_description,
    recommendedAction: `Chamado ${incident.number} — Estado: ${incident.state || 'New'}. Verificar o problema relatado e acionar equipe responsável.`,
    intent: 'unknown',
    confidence: 1.0,
  } : null);

  const result = await handleHandoff({ session, incident, aiTriage });
  session.step = 'HANDED_TO_FLEX';

  if (result.success && !result.isFallback) {
    const verifiedLabel = session.verified ? 'Sim ✅' : 'Não ❌';
    return (
      `🤝 *Transferindo para um especialista*\n\n` +
      `Já enviei o contexto do seu atendimento para o agente:\n` +
      `📋 Chamado: ${session.lastIncidentNumber || 'nenhum aberto'}\n` +
      `📝 Resumo: ${aiTriage?.summary || 'aguardando'}\n` +
      `🔐 Identidade verificada: ${verifiedLabel}\n\n` +
      `_Você não vai precisar explicar tudo de novo. O agente já recebeu o contexto completo._`
    );
  }

  if (result.success && result.isFallback) {
    return (
      `⚠️ *Transferência em modo fallback*\n\n` +
      `Preparei o contexto para o atendimento, mas o ambiente entrou em modo fallback.\n` +
      `O agente receberá o contexto do atendimento via TaskRouter.`
    );
  }

  session.step = 'MENU';
  return (
    `Não consegui transferir para um especialista agora. ` +
    `Tente novamente em instantes ou fale diretamente com o suporte.`
  );
}

// ─── Main handler ─────────────────────────────────────────────────────────────

async function handleInboundMessage({ from, to, body, messageSid, conversationSid }) {
  const rawBody = sanitize(body);
  const normalized = rawBody.toLowerCase().trim();

  const session = getSession(from);
  session.lastUserMessage = rawBody;

  if (conversationSid) session.flex.conversationSid = conversationSid;

  addToHistory(session, 'user', rawBody);
  addLog(LOG_TYPES.INBOUND_MESSAGE, `[${session.channel}] ${from}: "${rawBody.slice(0, 80)}"`, {
    from, messageSid, step: session.step, body_preview: rawBody.slice(0, 120),
  });
  updateStats('totalMessages');
  updateStats('lastUser', from);
  updateStats('lastChannel', session.channel);

  // Session reset — always works regardless of state
  if (RESET_TRIGGERS.test(normalized)) {
    resetSession(from);
    addLog(LOG_TYPES.SESSION_RESET, `Session reset for ${from}`);
    return welcomeMessage();
  }

  // If handed to Flex: allow menu reset, otherwise let Flex handle it
  if (session.step === 'HANDED_TO_FLEX') {
    if (MENU_TRIGGERS.test(normalized)) {
      session.step = 'MENU';
      session.flex.handoffStatus = 'NOT_REQUESTED';
    } else {
      return null;
    }
  }

  let reply;

  try {
    if (session.step === 'WAITING_VERIFY_CODE') {
      reply = await handleVerifyCode(session, normalized, rawBody);
    } else if (session.step === 'WAITING_DESCRIPTION') {
      reply = await handleDescription(session, rawBody);
    } else if (session.step === 'WAITING_CATEGORY') {
      reply = handleCategorySelection(session, normalized, rawBody);
    } else {
      reply = await handleMenuState(session, from, normalized, rawBody);
    }
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `handleInboundMessage error: ${err.message}`, { error: err.message });
    reply = 'Não consegui processar sua mensagem agora. Tente novamente em instantes.';
  }

  if (reply) {
    const historyBody = typeof reply === 'object' ? (reply._fallback || '[template]') : reply;
    addToHistory(session, 'bot', historyBody);
  }
  return reply;
}

module.exports = { handleInboundMessage };
