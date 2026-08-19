const { addLog, LOG_TYPES } = require('./logger');

const SYSTEM_PROMPT = `Você é uma camada de triagem operacional para uma demo Twilio + ServiceNow.
Sua função é transformar mensagens livres vindas do WhatsApp em dados estruturados para criação de incidentes no ServiceNow.
Responda APENAS com JSON válido, sem markdown, sem explicação.

Regras:
- Problemas de login, senha, acesso ou portal → intent: access_issue
- Sistema fora, indisponível, erro generalizado → intent: outage
- Notebook, computador, mouse, teclado, equipamento → intent: hardware_issue
- Pedidos administrativos → intent: service_request
- Default: urgency 2, impact 2
- Se muitas pessoas afetadas → impact 1 ou 2
- Se urgência crítica, produção parada, atendimento impactado → urgency 1
- Se risco operacional alto → needsHuman: true
- summary: máximo 160 caracteres, tom operacional, em português

Retorne exatamente este JSON:
{
  "intent": "access_issue | outage | hardware_issue | service_request | unknown",
  "category": "software | hardware | inquiry | network | access",
  "urgency": "1 | 2 | 3",
  "impact": "1 | 2 | 3",
  "summary": "resumo curto em português",
  "recommendedAction": "próxima ação para o time de suporte, em português",
  "needsHuman": true,
  "confidence": 0.85
}`;

function heuristicTriage(userMessage, selectedCategory) {
  const msg = userMessage.toLowerCase();

  let intent = 'unknown';
  let category = selectedCategory || 'software';
  let urgency = '2';
  let impact = '2';
  let needsHuman = false;

  if (/(login|senha|acesso|portal|entrar|autenti|credencial|bloqueado)/i.test(msg)) {
    intent = 'access_issue';
    category = 'access';
  } else if (/(fora do ar|indisponível|caiu|parou|sistema.*erro|erro.*sistema|crash|down)/i.test(msg)) {
    intent = 'outage';
    urgency = '1';
    needsHuman = true;
  } else if (/(notebook|computador|pc|mouse|teclado|monitor|equipamento|hardware)/i.test(msg)) {
    intent = 'hardware_issue';
    category = 'hardware';
  } else if (/(solicita|pedido|administrativo|rh|contrat)/i.test(msg)) {
    intent = 'service_request';
    category = 'inquiry';
  }

  if (/(urgente|crítico|produção|cliente|bloqueado|todos|equipe toda)/i.test(msg)) {
    urgency = '1';
    needsHuman = true;
  }

  const summary = userMessage.slice(0, 160);

  return {
    intent,
    category,
    urgency,
    impact,
    summary,
    recommendedAction: 'Verificar com o usuário os detalhes do problema e aplicar procedimento padrão de suporte.',
    needsHuman,
    confidence: 0.5,
    usedFallback: true,
  };
}

async function triageMessage({ userMessage, selectedCategory }) {
  if (!process.env.OPENAI_API_KEY) {
    addLog(LOG_TYPES.AI_FALLBACK_USED, 'OPENAI_API_KEY not set — using heuristic fallback');
    return heuristicTriage(userMessage, selectedCategory);
  }

  try {
    const OpenAI = require('openai');
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    const userContent = [
      selectedCategory ? `Categoria selecionada pelo usuário: ${selectedCategory}` : null,
      `Mensagem do usuário: ${userMessage}`,
    ]
      .filter(Boolean)
      .join('\n');

    const completion = await openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
      max_tokens: 400,
    });

    const raw = completion.choices[0].message.content;
    const result = JSON.parse(raw);

    addLog(LOG_TYPES.AI_TRIAGE, `AI triage: ${result.intent} | confidence: ${result.confidence}`, {
      intent: result.intent,
      category: result.category,
      urgency: result.urgency,
      impact: result.impact,
      needsHuman: result.needsHuman,
      confidence: result.confidence,
      summary: result.summary,
    });

    return { ...result, usedFallback: false };
  } catch (err) {
    addLog(LOG_TYPES.AI_FALLBACK_USED, `OpenAI error — using heuristic fallback: ${err.message}`);
    return heuristicTriage(userMessage, selectedCategory);
  }
}

module.exports = { triageMessage };
