export type UpdateConnectionIssue = 'offline' | 'timeout' | 'network' | 'server';

export const UPDATE_CONNECTION_MESSAGES: Record<UpdateConnectionIssue, { title: string; message: string }> = {
  offline: { title: 'Нет подключения к интернету', message: 'Подключитесь к Wi-Fi или мобильной сети и повторите проверку.' },
  timeout: { title: 'Сервер не ответил', message: 'Проверка заняла слишком много времени. Проверьте соединение и попробуйте ещё раз.' },
  network: { title: 'Нет связи с FinUchet', message: 'Не удалось связаться с нашим сервером. Проверьте интернет или попробуйте позже.' },
  server: { title: 'Сервер временно недоступен', message: 'Не удалось получить ответ от FinUchet. Попробуйте обновить приложение позже.' },
};

export class UpdateConnectionError extends Error {
  constructor(public readonly issue: UpdateConnectionIssue) {
    super(UPDATE_CONNECTION_MESSAGES[issue].message);
    this.name = 'UpdateConnectionError';
  }
}

/** Только свежий ответ нашего API разрешает ручную перезагрузку приложения. */
export async function checkAppUpdateConnection(healthUrl: string, options: {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  online?: () => boolean;
} = {}): Promise<void> {
  const online = options.online || (() => navigator.onLine);
  if (options.signal?.aborted) throw new DOMException('Проверка отменена', 'AbortError');
  if (!online()) throw new UpdateConnectionError('offline');

  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel, { once: true });
  let rejectAbort: () => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(timedOut ? new UpdateConnectionError('timeout') : new DOMException('Проверка отменена', 'AbortError'));
    controller.signal.addEventListener('abort', rejectAbort, { once: true });
  });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? 8000);

  try {
    // Уникальный адрес и no-store не позволяют принять старый ответ из HTTP-кеша.
    const url = `${healthUrl}${healthUrl.includes('?') ? '&' : '?'}_refresh=${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await Promise.race([
      (async () => {
        const response = await (options.fetchImpl || fetch)(url, {
          method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error',
          headers: { Accept: 'application/json' }, signal: controller.signal,
        });
        if (!response.ok) throw new UpdateConnectionError('server');
        const data = await response.json().catch(() => { throw new UpdateConnectionError('server'); });
        // HTML страницы входа в Wi-Fi и SPA fallback с HTTP 200 — не ответ API.
        if (!data || data.status !== 'ok') throw new UpdateConnectionError('server');
      })(),
      aborted,
    ]);
    if (options.signal?.aborted) throw new DOMException('Проверка отменена', 'AbortError');
    if (!online()) throw new UpdateConnectionError('offline');
  } catch (error) {
    if (options.signal?.aborted) throw new DOMException('Проверка отменена', 'AbortError');
    if (!online()) throw new UpdateConnectionError('offline');
    if (timedOut) throw new UpdateConnectionError('timeout');
    if (error instanceof UpdateConnectionError) throw error;
    throw new UpdateConnectionError('network');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
    controller.signal.removeEventListener('abort', rejectAbort!);
  }
}
