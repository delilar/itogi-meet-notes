import schema from './schema.json' with { type: 'json' };
import { instructions } from './meeting.js';

export class GatewayError extends Error {
  constructor(status, verificationRequired = false) {
    super('Gateway request failed');
    this.status = status;
    this.verificationRequired = verificationRequired;
  }
}

export async function summarizeViaGateway(text, token, signal) {
  if (!token) throw new GatewayError(401);
  const response = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'openai/gpt-5',
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: JSON.stringify({ transcript: text }) }
      ],
      reasoning: { effort: 'low' },
      max_tokens: 3000,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'meeting', strict: true, schema }
      }
    })
  });
  if (!response.ok) {
    // The provider message can contain the owner's private dashboard URL.
    const error = response.status === 403
      ? (await response.json().catch(() => null))?.error
      : null;
    const needsVerification = [error?.type, error?.code].includes('customer_verification_required');
    throw new GatewayError(response.status, needsVerification);
  }
  const { choices } = await response.json();
  const choice = choices?.[0];
  if (choice?.finish_reason !== 'stop' || !choice.message?.content) {
    throw new Error('Incomplete response');
  }
  return JSON.parse(choice.message.content);
}
