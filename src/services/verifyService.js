const twilio = require('twilio');
const { addLog, updateStats, LOG_TYPES } = require('./logger');

const DEMO_CODE = '000000';

function getClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

function normalizeNumber(to) {
  return to.replace(/^whatsapp:/i, '');
}

function resolveVerifyTarget(phoneFrom) {
  const channel = process.env.VERIFY_CHANNEL || 'sms';

  if (channel === 'email') {
    const email = process.env.VERIFY_EMAIL;
    if (!email) throw new Error('VERIFY_EMAIL not set in .env');
    return { to: email, channel };
  }

  // sms or any phone-based channel — allow explicit override (e.g. BR 9-digit format)
  const to = process.env.VERIFY_PHONE || normalizeNumber(phoneFrom);
  return { to, channel };
}

function channelLabel(channel) {
  if (channel === 'email') return 'e-mail';
  if (channel === 'sms') return 'SMS';
  return channel;
}

async function startVerification(phoneFrom) {
  const verifySid = process.env.TWILIO_VERIFY_SERVICE_SID;

  if (!verifySid) {
    addLog(LOG_TYPES.VERIFY_DISABLED, `Verify not configured — demo mode (code: ${DEMO_CODE})`);
    return { demoMode: true };
  }

  const { to, channel } = resolveVerifyTarget(phoneFrom);
  const client = getClient();

  const verification = await client.verify.v2
    .services(verifySid)
    .verifications.create({ to, channel });

  addLog(LOG_TYPES.VERIFY_STARTED, `Verification sent to ${to} via ${channel}`, {
    to,
    channel,
    status: verification.status,
  });

  return { demoMode: false, status: verification.status, to, channel };
}

async function checkVerification(phoneFrom, code) {
  const verifySid = process.env.TWILIO_VERIFY_SERVICE_SID;

  if (!verifySid) {
    const approved = code === DEMO_CODE;
    addLog(approved ? LOG_TYPES.VERIFY_APPROVED : LOG_TYPES.VERIFY_FAILED,
      approved ? 'Demo mode: code accepted' : 'Demo mode: wrong code');
    updateStats('lastVerifyAction', {
      type: 'CHECK', status: approved ? 'approved' : 'failed',
      verified: approved, from: phoneFrom, timestamp: new Date().toISOString(),
    });
    return { approved, demoMode: true };
  }

  const { to } = resolveVerifyTarget(phoneFrom);
  const client = getClient();

  const check = await client.verify.v2
    .services(verifySid)
    .verificationChecks.create({ to, code });

  const approved = check.status === 'approved';

  addLog(approved ? LOG_TYPES.VERIFY_APPROVED : LOG_TYPES.VERIFY_FAILED,
    approved ? `Identity verified (${to})` : `Verification failed: ${check.status}`);

  updateStats('lastVerifyAction', {
    type: 'CHECK', status: check.status,
    verified: approved, to, from: phoneFrom, timestamp: new Date().toISOString(),
  });

  return { approved, demoMode: false };
}

module.exports = { startVerification, checkVerification, channelLabel, resolveVerifyTarget };
