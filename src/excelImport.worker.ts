import { readWorkbook } from './excelWorkbook';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ sheets: readWorkbook(data) });
  } catch (e: any) {
    self.postMessage({
      error: /[а-яё]/i.test(e.message) ? e.message : 'Файл не читается. Проверьте формат и защиту паролем.',
    });
  }
};
