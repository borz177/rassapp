import { buildReportSnapshot } from './reportSnapshot';
import type { ReportInput } from './reportData';

// Отчёт локальный. Не обращаемся к API, IndexedDB или данным других сессий.
self.onmessage = ({ data }: MessageEvent<ReportInput>) => {
  try {
    self.postMessage(buildReportSnapshot(data));
  } catch {
    self.postMessage(null);
  }
};
