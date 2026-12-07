export interface SigningRequest {
  id: string; saleId: string; version: number;
  status: 'pending'|'signed'|'expired'|'revoked'|'outdated';
  current: boolean; signedAt: string|null; expiresAt: string; createdAt: string;
  number: string; customerName: string; companyName: string;
  originalSha256: string; signedSha256: string|null;
  method: 'personal_link_drawn'; phoneVerified: false;
  url?: string; hasGuarantor?: boolean;
  delivery?: {status: string; message?: string|null}|null;
}
export type SignatureStrokes = number[][][];
export interface SigningChatShare {
  message: string; phone: string; customerName: string; number: string; warning: string; chatUrl: string;
}
export const signingLabel = (request: SigningRequest) => request.status==='signed'
  ? request.current?'Подписано':'Подписана предыдущая версия'
  : ({pending:'Ожидает подписи',expired:'Ссылка истекла',revoked:'Ссылка отозвана',outdated:'Условия изменились'}[request.status]);
