import {
  buildContractFragment, CONTRACT_SHEET_WIDTH_PX,
  type ContractData, type ContractTemplateId,
} from './contractTemplates';
import { paginateCustomContract } from './customContractTemplate';
import { measureContractSignatures, type SignaturePlacement } from './signaturePlacement';
import { signaturePlacementKeywords } from '../shared/signaturePlacement.js';

/**
 * PDF договора из той же вёрстки, что идёт на печать.
 *
 * Лист снимается html2canvas и кладётся картинкой на страницу A4. Рисовать тот же
 * документ второй раз средствами jsPDF нельзя: её встроенные шрифты кириллицы не
 * знают, и договор вышел бы набором вопросительных знаков — пришлось бы тащить в
 * бандл шрифт целиком. А снимок показывает ровно то, что человек видел в
 * предпросмотре: одна вёрстка — один результат.
 */

/** Во сколько раз снимок крупнее экранного листа: 794 px × 3 ≈ 290 dpi на A4. */
const SNAPSHOT_SCALE = 3;

/**
 * Правка для замера шрифта внутри html2canvas.
 *
 * Базовую линию текста библиотека меряет так: ставит в строку текст и рядом
 * картинку 1×1 с выравниванием по базовой линии. Но сброс стилей Tailwind делает
 * всем картинкам display: block — картинка уезжает на следующую строку, замер
 * получается на высоту строки больше, и весь текст в снимке рисуется ниже, чем
 * лежит на странице (у 12pt — примерно на 10 px). Линейки и рамки рисуются по
 * настоящим координатам, поэтому прочерки выглядели поднятыми над подписями, а
 * цифры в таблице — прижатыми к нижней черте.
 *
 * Правило задевает только служебную картинку html2canvas (её узнаём по data-адресу)
 * и живёт ровно на время снимка.
 */
const METRICS_FIX_CSS =
  'img[src^="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP"] { display: inline !important; }';

/**
 * Снимок html2canvas с правильно посаженным текстом. Через него должен идти
 * каждый снимок договора в приложении — иначе в PDF текст съезжает вниз.
 */
export const withHtml2canvasTextFix = async <T>(run: () => Promise<T>): Promise<T> => {
  const style = document.createElement('style');
  style.textContent = METRICS_FIX_CSS;
  document.head.appendChild(style);
  try {
    return await run();
  } finally {
    style.remove();
  }
};

/** A4 в миллиметрах — в них же считает jsPDF. */
const PAGE_W_MM = 210;
const PAGE_H_MM = 297;

/**
 * Снимок листа договора.
 *
 * Лист собирается за краем экрана: показывать его человеку незачем, а вот
 * отрисовать браузер обязан — `visibility: hidden` html2canvas уважает и снял бы
 * пустоту. Ширина фиксированная, печатная: без неё лист на телефоне сверстался бы
 * на 375 точек и на бумаге занял бы две страницы вместо одной.
 */
export const contractSheetCanvas = async (
  template: ContractTemplateId,
  data: ContractData,
  onSignatureBoxes?: (boxes:SignaturePlacement[])=>void,
): Promise<HTMLCanvasElement> => {
  const { default: html2canvas } = await import('html2canvas');
  const { html, styles } = buildContractFragment(template, data);

  const host = document.createElement('div');
  host.className = 'contract-sheet';
  host.style.cssText = [
    'position:fixed', 'left:-10000px', 'top:0', 'z-index:-1',
    'pointer-events:none', 'background:#fff', `width:${CONTRACT_SHEET_WIDTH_PX}px`,
  ].join(';');
  // Поля листа заданы в padding, поэтому модель размеров должна быть border-box:
  // при content-box лист стал бы на 40 мм шире и уехал бы за край страницы.
  host.innerHTML = `<style>.contract-sheet, .contract-sheet * { box-sizing: border-box; }
${styles}</style>${html}`;
  document.body.appendChild(host);

  try {
    // Кадр на раскладку и подгрузку шрифтов: без паузы снимок иногда выходит
    // с ненабранным текстом.
    await new Promise(resolve => setTimeout(resolve, 150));
    if ((document as any).fonts?.ready) await (document as any).fonts.ready.catch(() => {});
    onSignatureBoxes?.(measureContractSignatures(host));
    return await withHtml2canvasTextFix(() => html2canvas(host, {
      scale: SNAPSHOT_SCALE,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
    }));
  } finally {
    host.remove();
  }
};

/**
 * Договор одной страницей A4.
 *
 * Лист вписывается целиком: по ширине, а если он оказался длиннее страницы —
 * уменьшается до её высоты и встаёт по центру. Обрезать документ нельзя, а
 * растягивать по обеим сторонам — значит исказить пропорции печатной формы.
 */
export const contractPdfBlob = async (
  template: ContractTemplateId,
  data: ContractData,
  title = 'Договор'
): Promise<Blob> => {
  if (template.startsWith('CUSTOM:')) return customContractPdfBlob(template, data, title);
  let boxes:SignaturePlacement[]=[];
  const [{ default: jsPDF }, canvas] = await Promise.all([
    import('jspdf'),
    contractSheetCanvas(template, data, measured=>{boxes=measured;}),
  ]);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const ratio = canvas.height / canvas.width;

  let width = PAGE_W_MM;
  let height = PAGE_W_MM * ratio;
  if (height > PAGE_H_MM) {
    height = PAGE_H_MM;
    width = PAGE_H_MM / ratio;
  }

  // PNG, а не JPEG: документ — тонкие чёрные линии на белом, и JPEG разводит
  // вокруг них серую кайму. Заодно такая картинка и весит меньше.
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', (PAGE_W_MM - width) / 2, 0, width, height);
  setContractPdfProperties(pdf, title, data.companyName);
  pdf.setProperties({keywords:signaturePlacementKeywords(boxes.map(b=>({...b,
    x:((PAGE_W_MM-width)/2+b.x*width)/PAGE_W_MM, y:b.y*height/PAGE_H_MM,
    width:b.width*width/PAGE_W_MM,height:b.height*height/PAGE_H_MM,
  })))});
  return pdf.output('blob');
};

const customContractPdfBlob = async (
  template: ContractTemplateId, data: ContractData, title: string
): Promise<Blob> => {
  const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'), import('html2canvas'),
  ]);
  const { html, styles } = buildContractFragment(template, data);
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${CONTRACT_SHEET_WIDTH_PX}px;pointer-events:none;z-index:-1;background:white;`;
  host.className = 'contract-sheet';
  host.innerHTML = `<style>.contract-sheet,.contract-sheet *{box-sizing:border-box}${styles}</style>${html}`;
  document.body.append(host);
  try {
    await document.fonts?.ready;
    const pages = paginateCustomContract(host);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const boxes:SignaturePlacement[]=[];
    for (let i = 0; i < pages.length; i++) {
      boxes.push(...measureContractSignatures(pages[i],i));
      const canvas = await withHtml2canvasTextFix(() => html2canvas(pages[i], {
        scale: 2, backgroundColor: '#fff', logging: false, useCORS: false, scrollX: 0, scrollY: 0,
      }));
      if (i) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, PAGE_W_MM, PAGE_H_MM);
      canvas.width = 0;
      canvas.height = 0;
    }
    setContractPdfProperties(pdf, title, data.companyName);
    pdf.setProperties({keywords:signaturePlacementKeywords(boxes)});
    return pdf.output('blob');
  } finally {
    host.remove();
  }
};

/** Имя файла без символов, которых не терпят файловые системы. */
export const safeFileName = (name: string): string =>
  name.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();

/**
 * ФИО для названия: без лишних пробелов, длинное — обрезанное. Телефон показывает
 * имя файла одной-двумя строками, и хвост иначе уходит за край.
 */
const titleName = (customerName?: string): string => {
  const name = (customerName || '').replace(/\s+/g, ' ').trim();
  return name.length > 40 ? `${name.slice(0, 40).trim()}…` : name;
};

/**
 * Название договора — и для имени файла, и для заголовка внутри PDF.
 *
 * Клиент видит его в WhatsApp раньше, чем откроет сам документ. Раньше там было
 * «________20260917.pdf» (кириллица из названия товара вычищалась целиком), и по
 * имени нельзя было понять ни что это, ни чей это договор. Теперь:
 * «Договор №0042 — Иванов Иван».
 */
export const contractDocumentTitle = (opts: { number?: string; customerName?: string }): string =>
  [opts.number ? `Договор №${opts.number}` : 'Договор', titleName(opts.customerName)]
    .filter(Boolean)
    .join(' — ');

/**
 * Название документа, который уходит клиенту вместе с принятым платежом:
 * «Оплата — Иванов Иван».
 *
 * Номер договора и дату в имя не ставим: с ними имя не помещалось в строку
 * чата и обрезалось на середине. Что это за договор и когда внесены деньги,
 * клиент видит в самом документе, а дата — у сообщения в WhatsApp.
 */
export const paymentDocumentTitle = (customerName?: string): string =>
  ['Оплата', titleName(customerName)].filter(Boolean).join(' — ');

/** Имя PDF-файла: название без запрещённых символов и с расширением. */
export const pdfFileName = (title: string): string => `${safeFileName(title)}.pdf`;

/** Имя PDF-файла договора. */
export const contractFileName = (opts: Parameters<typeof contractDocumentTitle>[0]): string =>
  pdfFileName(contractDocumentTitle(opts));

/**
 * Свойства документа. Без них просмотрщики на телефоне и компьютере показывают
 * в заголовке имя, которое jsPDF ставит сам, а не название договора. Кириллицу
 * jsPDF пишет в UTF-16 — проверено: заголовок читается целиком, со скобками.
 */
export const setContractPdfProperties = (pdf: any, title: string, companyName?: string): void => {
  pdf.setProperties({
    title,
    subject: 'Договор купли-продажи товара в рассрочку',
    author: companyName || '',
    creator: companyName || '',
  });
};

/**
 * Отдать готовый PDF человеку.
 *
 * В приложении из маркета обычная ссылка со скачиванием до файлов не доходит —
 * WebView её не сохраняет. Там файл пишется плагином и уходит в системное окно
 * «Поделиться / Сохранить», как это уже сделано для выгрузки в Excel.
 */
export const saveContractPdf = (blob: Blob, fileName: string): Promise<void> => saveFile(blob, fileName, 'application/pdf');

/**
 * Сохранить или отправить файл любого вида (PDF, Excel): в приложении —
 * системным «Поделиться», с телефона в браузере — тоже, на компьютере —
 * скачиванием. Вызывать из нажатия кнопки: «Поделиться» без него запрещено.
 */
export const saveFile = async (blob: Blob, fileName: string, mime: string): Promise<void> => {
  const name = safeFileName(fileName);
  const native = !!(window as any).Capacitor?.isNativePlatform?.();

  if (native) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.readAsDataURL(blob);
    });
    const saved = await Filesystem.writeFile({ path: name, data: base64, directory: Directory.Cache });
    // Только файл: с title и url мессенджеры (WhatsApp, Telegram) добавляли к
    // документу ещё и подпись-ссылку, и клиент получал два сообщения.
    await Share.share({ files: [saved.uri], dialogTitle: 'Сохранить или отправить' });
    return;
  }

  // Телефон в браузере: системное «Поделиться» с самим файлом. Раньше файл
  // открывался в просмотрщике по временной ссылке blob:…, и при отправке оттуда
  // вместе с PDF уходила эта ссылка — у получателя она не открывается.
  // На компьютере — обычное скачивание: окно «Поделиться» там не к месту.
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const file = typeof File === 'function' ? new File([blob], name, { type: mime }) : null;
  if (touch && file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e: any) {
      // Человек закрыл окно — это ответ, а не сбой: не скачиваем вместо него
      if (e?.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Ссылку держим, пока браузер не заберёт файл: отозвать сразу — скачивание
  // обрывается на больших документах.
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
