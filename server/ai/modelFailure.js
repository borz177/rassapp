// Только техническая мета: никаких заголовков, ключей, фото и содержимого переписки.
const safeDiagnostics = value => {
  const out = {};
  for (const key of ['model','httpStatus','providerCode','requestId','finishReason','stage']) {
    const item = value?.[key];
    if (typeof item === 'number' && Number.isFinite(item)) out[key] = item;
    else if (typeof item === 'string' && /^[a-zA-Z0-9_./:@ -]{1,120}$/.test(item) && !/\b(?:sk[-_]|fu_(?:agent|at)_|Bearer )/i.test(item)) out[key] = item;
  }
  return out;
};
function modelFailure({ response, data, model, stage }) {
  const providerCode = data?.error?.code;
  const status = Number(providerCode);
  const effective = status >= 400 && status <= 599 ? status : response.status;
  const diagnostics = safeDiagnostics({model,httpStatus:response.status,providerCode,requestId:response.headers?.get?.('x-request-id') || data?.id,finishReason:data?.choices?.[0]?.finish_reason,stage});
  return Object.assign(new Error(data?.error?.message || `Сервис ответов вернул ошибку (${response.status})`), {
    status:502,providerStatus:effective,clientError:[401,402,403].includes(effective),diagnostics,
  });
}
module.exports = {safeDiagnostics,modelFailure};
