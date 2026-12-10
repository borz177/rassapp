export type SignerRole='buyer'|'guarantor';
export interface SigningParty { signerRole:SignerRole; signerName:string; status:'pending'|'signed'|'expired'|'revoked'|'outdated'; signedAt:string|null; url?:string; delivery?:{status:string;message?:string|null}|null; }
export interface SigningRequest {
  id: string; saleId: string; version: number;
  status: 'pending'|'signed'|'expired'|'revoked'|'outdated';
  current: boolean; signedAt: string|null; expiresAt: string; createdAt: string;
  number: string; customerName: string; companyName: string;
  originalSha256: string; signedSha256: string|null;
  method: 'personal_link_drawn'; phoneVerified: false;
  url?: string; hasGuarantor?: boolean;
  delivery?: {status: string; message?: string|null}|null;
  signerRole?:SignerRole; signerName?:string; otherPartyStatus?:SigningParty['status']; completed?:boolean; hasSignatures?:boolean; parties?:SigningParty[];
}
/** Подтверждение очереди ещё не означает, что WhatsApp отправил сообщение. */
export function signingSendState(request: SigningRequest | undefined, manualMode = false, includeGuarantor = false) {
  if (!request) return 'idle';
  if (!request.current || !['pending', 'signed'].includes(request.status)) return 'check';
  if (request.status === 'signed') return 'signed';
  if (manualMode) return 'ready';
  const parties = request.parties?.length
    ? request.parties.filter(p => p.signerRole === 'buyer' || includeGuarantor)
    : [{ signerRole: 'buyer', status: request.status, delivery: request.delivery }];
  const states = parties.map(p => p.status === 'signed' ? 'sent'
    : p.delivery?.status || (p.signerRole === 'buyer' ? request.delivery?.status : undefined) || 'ready');
  if (states.length && states.every(state => state === 'sent')) return 'sent';
  if (states.some(state => ['failed', 'skipped', 'enqueue_failed', 'not_connected', 'missing_phone'].includes(state))) {
    return states.includes('sent') ? 'partial' : 'failed';
  }
  if (states.includes('unknown')) return 'check';
  if (states.some(state => ['queued', 'sending'].includes(state))) return 'sending';
  return 'ready';
}
export type SignatureStrokes = number[][][];
export interface SigningChatShare {
  message: string; phone: string; customerName: string; number: string; warning: string; chatUrl: string;
}
export const signingLabel = (request: SigningRequest) => request.status==='signed'
  ? request.current?'Подписано':'Подписана предыдущая версия'
  : request.status==='pending'&&request.parties?.some(p=>p.status==='signed')?`Подписано ${request.parties.filter(p=>p.status==='signed').length} из ${request.parties.length}`
  : ({pending:'Ожидает подписи',expired:'Ссылка истекла',revoked:'Ссылка отозвана',outdated:'Условия изменились'}[request.status]);
