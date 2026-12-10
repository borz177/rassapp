/**
 * Печатные формы договора рассрочки.
 *
 * Два вида — не украшение: у них разное назначение. «Современный» короткий и
 * читается с экрана, его отправляют в WhatsApp. «Классический» повторяет
 * привычный типографский бланк с реквизитами, паспортными данными, поручителем и
 * графой для подписи под каждым платежом — такой подписывают на руках и
 * подшивают в папку.
 *
 * Разметку держим здесь, а не в экранах: договор печатают из трёх мест, и три
 * копии верстки разошлись бы на первой же правке — у одного пользователя в
 * договоре появился бы пункт, которого нет у другого.
 */

import type { CustomContractTemplate } from '../types';
import { customContractFragment } from './customContractTemplate';
import {sellerSignatureHtml} from '../shared/sellerSignature.js';
export type ContractTemplateId = 'MODERN' | 'CLASSIC' | `CUSTOM:${string}`;

export interface ContractTemplateInfo {
  id: ContractTemplateId;
  name: string;
  description: string;
}

/**
 * Формы, доступные не на всех тарифах. «Договор 2» — со «Стандарта» и выше.
 *
 * Список держим рядом с самими формами: разойдись он с проверкой доступа —
 * человек выбрал бы бланк, который потом молча заменится другим при печати.
 */
export const PAID_CONTRACT_TEMPLATES: ContractTemplateId[] = ['CLASSIC'];

/**
 * Какую форму печатать на самом деле.
 *
 * Тариф могли понизить уже после выбора: в настройках останется «Договор 2», а
 * права на него больше нет. Печатать по сохранённому значению значило бы отдавать
 * платную форму бесплатно; молча возвращаемся к базовой.
 */
export const resolveContractTemplate = (
  chosen: ContractTemplateId | undefined,
  allowPaid: boolean
): ContractTemplateId => {
  const id = chosen || 'MODERN';
  return !allowPaid && (PAID_CONTRACT_TEMPLATES.includes(id) || id.startsWith('CUSTOM:'))
    ? 'MODERN' : id;
};

export const CONTRACT_TEMPLATES: ContractTemplateInfo[] = [
  {
    id: 'MODERN',
    name: 'Договор 1',
    description: 'Короткий, на один лист: стороны, товар, график и подписи. Его же отправляют клиенту.',
  },
  {
    id: 'CLASSIC',
    name: 'Договор 2',
    description: 'Полный бланк: паспортные данные, адреса, поручитель, ответственность сторон и подпись под каждым платежом.',
  },
];

/** Одна строка графика: что и когда платят, сколько остаётся. */
export interface ContractScheduleRow {
  date: string;
  paid: number;
  remaining: number;
}

export interface ContractData {
  saleId?: string;
  customTemplate?: CustomContractTemplate;
  companyName: string;
  sellerPhone: string;
  sellerSignature?: import('../types').AppSettings['sellerSignature'];
  sellerExtraPhone?: string;
  customerName?: string;
  customerPhone?: string;
  customerBirthDate?: string;
  customerPhone2?: string;
  guarantorPhone2?: string;
  guarantorPassportSeries?: string;
  guarantorPassportNumber?: string;
  guarantorPassportIssuedBy?: string;
  guarantorAddress?: string;
  passportSeries?: string;
  passportNumber?: string;
  passportIssuedBy?: string;
  customerAddress?: string;
  deliveryAddress?: string;
  secondGuarantorName?: string;
  secondGuarantorPhone?: string;
  secondGuarantorPhone2?: string;
  secondGuarantorPassportSeries?: string;
  secondGuarantorPassportNumber?: string;
  secondGuarantorPassportIssuedBy?: string;
  secondGuarantorAddress?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  contractNumber?: string;
  productName: string;
  totalAmount: number;
  downPayment: number;
  installments: number;
  monthlyPayment: number;
  startDate: string;
  rows: ContractScheduleRow[];
  /**
   * Пустой бланк под заполнение от руки: подставлены только продавец и телефон.
   * Признак нужен разметке — по нему числа и даты уступают место линиям, а в
   * графике печатается запас пустых строк вместо одной.
   */
  isBlank?: boolean;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;
const day = (d: string) => new Date(d).toLocaleDateString('ru-RU');

/** Строк в графике пустого бланка: год рассрочки — самый частый срок. */
const BLANK_SCHEDULE_ROWS = 12;

/** Сумма или пусто: ноль в бланке — это не сумма, а место под неё. */
const moneyOrNothing = (n: number | undefined) => (n && Math.abs(n) > 0.005 ? money(n) : undefined);

/** Дата или пусто: пустую строку new Date превратил бы в «Invalid Date». */
const dayOrNothing = (value: string | undefined) => {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : day(value);
};

/**
 * Длина линий под ФИО и телефон. Одинаковые у покупателя и поручителя, чтобы
 * строки стояли одна под другой ровным столбцом. Раньше пустой телефон печатался
 * маской «+7 (___) ___-__-__»: она диктовала формат и стояла на другой высоте,
 * чем линии остальных полей.
 */
const PERSON_LINE = '300px';
const PHONE_LINE = '170px';

/**
 * Значение — или пустая линия под рукописное заполнение.
 *
 * Черта нужна ровно там, где писать будут от руки. Под уже подставленным
 * значением она превращает документ в бланк, который будто не заполнили: глаз
 * читает подчёркнутое как место для записи, а не как ответ.
 */
const orBlank = (value: string | number | undefined, width = '100%') => {
  const text = value === undefined || value === null ? '' : String(value).trim();
  return text
    ? `<span class="filled">${escapeHtml(text)}</span>`
    // Внутри неразрывный пробел, и он тут не для вида. У пустого inline-block
    // базовая линия проходит по нижнему краю, поэтому линейка вставала выше
    // строки, а соседние прочерки из подчёркиваний («20___ г.») — ниже: в
    // одном ряду две линии на разной высоте. С содержимым базовая линия у обоих
    // общая, и все прочерки в документе идут по одной высоте.
    : `<span class="blank" style="min-width:${width}">&nbsp;</span>`;
};

const personDetailsHtml = (series?:string,number?:string,issuedBy?:string,address?:string,extraPhone?:string):string => {
  const passport=[series,number].filter(Boolean).join(' ');
  return [passport||issuedBy?`Паспорт: ${passport}${issuedBy?`${passport?', ':''}выдан ${issuedBy}`:''}`:'',address?`Адрес: ${address}`:'',extraPhone?`Доп. телефон: ${extraPhone}`:''].filter(Boolean).map(text=>`<div style="font-size:10pt;line-height:1.35;overflow-wrap:anywhere;margin-top:3px">${escapeHtml(text)}</div>`).join('');
};
const secondGuarantorPresent = (d:ContractData)=>!!(d.secondGuarantorName||d.secondGuarantorPhone||d.secondGuarantorPhone2||d.secondGuarantorPassportSeries||d.secondGuarantorPassportNumber||d.secondGuarantorPassportIssuedBy||d.secondGuarantorAddress);

// ─── Современный ────────────────────────────────────────────────────────────

const modernBody = (d: ContractData): string => {
  // В пустом бланке место под поручителя есть всегда: заранее не знаешь, кому
  // из покупателей он понадобится, а дописывать строку от руки — не по-деловому.
  const hasGuarantor = !!(d.guarantorName||d.guarantorPhone||d.guarantorPhone2||d.guarantorPassportSeries||d.guarantorPassportNumber||d.guarantorPassportIssuedBy||d.guarantorAddress||d.isBlank);
  const hasSecond=secondGuarantorPresent(d);
  const signWidth=hasSecond?(hasGuarantor?'22%':'30%'):(hasGuarantor?'30%':'45%');
  const rows = d.rows.length > 0
    ? d.rows.map((p, i) => `
        <tr>
          <td class="c">${i + 1}</td>
          <td class="c">${day(p.date)}</td>
          <td class="c">${p.paid > 0.01 ? money(p.paid) : ''}</td>
          <td class="c">${p.paid > 0.01 ? money(p.remaining) : ''}</td>
        </tr>`).join('')
    // В бланке двенадцать строк — рассрочку чаще всего берут на год, и график
    // не приходится дочерчивать от руки. Высоту им задаёт .blank-row: клетки
    // выше обычных, потому что заполняют их ручкой.
    : Array.from({ length: d.isBlank ? BLANK_SCHEDULE_ROWS : Math.max(1, d.installments) }).map((_, i) => `
        <tr${d.isBlank ? ' class="blank-row"' : ''}><td class="c">${i + 1}</td><td class="c"${d.isBlank ? '' : ' style="height:30px"'}></td><td></td><td></td></tr>`).join('');

  return `
    <h1>ДОГОВОР КУПЛИ-ПРОДАЖИ ТОВАРА В РАССРОЧКУ</h1>
    <div class="header-info">Дата: ${orBlank(dayOrNothing(d.startDate), '120px')} · № ${orBlank(d.contractNumber, '90px')}</div>
    <div class="content-wrapper">
      <div class="section">
        <div class="field-row">
          <span><span class="field-label">Продавец:</span> ${escapeHtml(d.companyName)}</span>
          <span>Тел: ${orBlank(d.sellerPhone, PHONE_LINE)}</span>
        </div>
        <div class="field-row">
          <span><span class="field-label">Покупатель:</span> ${orBlank(d.customerName, PERSON_LINE)}</span>
          <span>Тел: ${orBlank(d.customerPhone, PHONE_LINE)}</span>
        </div>
        ${personDetailsHtml(d.passportSeries,d.passportNumber,d.passportIssuedBy,d.customerAddress,d.customerPhone2)}
        ${hasGuarantor ? `<div class="field-row">
          <span><span class="field-label">Поручитель:</span> ${orBlank(d.guarantorName, PERSON_LINE)}</span>
          <span>Тел: ${orBlank(d.guarantorPhone, PHONE_LINE)}</span>
        </div>${personDetailsHtml(d.guarantorPassportSeries,d.guarantorPassportNumber,d.guarantorPassportIssuedBy,d.guarantorAddress,d.guarantorPhone2)}` : ''}
        ${hasSecond?`<div class="field-row"><span><span class="field-label">Второй поручитель:</span> ${orBlank(d.secondGuarantorName,PERSON_LINE)}</span><span>Тел: ${orBlank(d.secondGuarantorPhone,PHONE_LINE)}</span></div>${personDetailsHtml(d.secondGuarantorPassportSeries,d.secondGuarantorPassportNumber,d.secondGuarantorPassportIssuedBy,d.secondGuarantorAddress,d.secondGuarantorPhone2)}`:''}
      </div>
      <div class="section">
        <div><span class="field-label">Товар:</span> ${orBlank(d.productName, '320px')}</div>
        <div class="two-col">
          <span><span class="field-label">Срок рассрочки:</span> ${orBlank(d.installments || undefined, '60px')} мес.</span>
          <span><span class="field-label">Стоимость:</span> ${orBlank(moneyOrNothing(d.totalAmount), '140px')}</span>
        </div>
        <div class="two-col">
          <span><span class="field-label">Ежемесячный платеж:</span> ${orBlank(moneyOrNothing(d.monthlyPayment), '140px')}</span>
          <span><span class="field-label">Первый взнос:</span> ${orBlank(moneyOrNothing(d.downPayment), '140px')}</span>
        </div>
      </div>
      <table>
        <thead><tr><th style="width:10%">№</th><th style="width:30%">Дата</th><th style="width:25%">Сумма</th><th style="width:35%">Остаток долга</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="obligation">
        Продавец обязуется передать Покупателю товар, а Покупатель обязуется принять
        и оплатить его в рассрочку на указанных выше условиях.
      </p>
    </div>
    <div class="footer-container">
      <div class="footer">
        <div class="signature-block" style="width:${signWidth}">
          <div class="signature-line" style="position:relative">${sellerSignatureHtml(d)}</div><div class="signature-label">Продавец</div>
        </div>
        ${hasGuarantor ? `<div class="signature-block" style="width:${signWidth}"><div class="signature-line" style="position:relative"><span data-guarantor-signature style="position:absolute;left:2px;right:2px;bottom:2px;height:32px"></span></div><div class="signature-label">Поручитель</div></div>` : ''}
        ${hasSecond?`<div class="signature-block" style="width:${signWidth}"><div class="signature-line"></div><div class="signature-label">Второй поручитель</div></div>`:''}
        <div class="signature-block" style="width:${signWidth}">
          <div class="signature-line" style="position:relative"><span data-buyer-signature style="position:absolute;left:2px;right:2px;bottom:2px;height:32px"></span></div><div class="signature-label">Покупатель</div>
        </div>
      </div>
    </div>`;
};

const MODERN_STYLES = `
  /* Ровно те правила, по которым эта форма печаталась до появления выбора: Arial,
     12pt, дата справа, поля 20 мм. Вид не меняли намеренно — у людей на руках
     подписанные договоры, и печать «того же» документа не должна отличаться от
     прошлой. Изменилось только одно: правила вложены в .contract-sheet, потому
     что лист теперь бывает и внутри страницы приложения (снимок для PDF). */
  .contract-sheet {
    font-family: 'Arial', Helvetica, sans-serif;
    font-size: 12pt;
    line-height: 1.5;
    padding: 20mm;
    color: #000;
    background: #fff;
  }
  .contract-sheet h1 { text-align: center; font-size: 15pt; font-weight: bold; margin: 0 0 25px 0; text-transform: uppercase; }
  .contract-sheet .header-info { text-align: right; margin-bottom: 20px; font-size: 11pt; }
  .contract-sheet .field-row { display: flex; justify-content: space-between; margin-bottom: 10px; }
  .contract-sheet .two-col { display: flex; justify-content: space-between; margin-top: 10px; }
  .contract-sheet .field-label { font-weight: bold; }
  .contract-sheet .section { margin: 0 0 20px 0; }
  .contract-sheet .section > div { margin-bottom: 12px; }
  .contract-sheet .section > div:last-child { margin-bottom: 0; }
  .contract-sheet table { width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 10.5pt; }
  .contract-sheet th, .contract-sheet td { border: 1px solid #000; padding: 8px; text-align: center; }
  .contract-sheet th { font-weight: bold; background: #f9f9f9; }
  .contract-sheet .content-wrapper { width: 100%; }
  .contract-sheet .obligation { margin: 25px 0; font-size: 11pt; line-height: 1.4; }
  .contract-sheet .footer-container { width: 100%; margin-top: 40px; break-inside: avoid; page-break-inside: avoid; }
  .contract-sheet .footer { display: flex; justify-content: space-between; align-items: flex-end; width: 100%; }
  .contract-sheet .signature-block { text-align: center; break-inside: avoid; page-break-inside: avoid; }
  .contract-sheet .signature-line { border-bottom: 1px solid #000; margin: 40px 0 5px 0; min-height: 1px; }
  .contract-sheet .signature-label { font-size: 10pt; font-style: italic; }
  @media print {
    .contract-sheet .field-row { flex-wrap: nowrap !important; gap: 0 !important; }
    .contract-sheet .field-row > span:last-child { text-align: right !important; margin-left: 10px; }
    .contract-sheet h1 { font-size: 14pt; }
    .contract-sheet table { font-size: 10pt; }
  }
  /* Линия под рукописное заполнение: в пустом бланке поля должны читаться как
     место для записи, а не как пропуск в вёрстке. */
  .contract-sheet .blank { display: inline-block; border-bottom: 1px solid #000; line-height: 1; }
  .contract-sheet .filled { padding: 0 2px; }
  /* Строки бланка выше обычных: их заполняют ручкой. Высоту задают равные поля,
     а не height у соседней клетки: на height html2canvas, которым снимается PDF,
     кладёт номер на базовую линию и прижимает к нижней линейке — на печати ровно,
     а в файле номер сидит на черте. С полями строка центрируется самой раскладкой. */
  .contract-sheet tr.blank-row td { padding-top: 9px; padding-bottom: 9px; }
`;

// ─── Классический ───────────────────────────────────────────────────────────

const classicBody = (d: ContractData): string => {
  // Строк ровно столько, сколько платежей по договору. График уже посчитан так
  // же, как в современной форме: каждое фактическое поступление — своя строка,
  // поэтому частичные оплаты добавляют строки сверх срока рассрочки, а не
  // сжимаются в один месяц. Пока графика нет (договор ещё не проведён) — рисуем
  // пустой бланк на срок рассрочки.
  const count = d.rows.length > 0 ? d.rows.length : (d.isBlank ? BLANK_SCHEDULE_ROWS : Math.max(1, d.installments));
  const rows = Array.from({ length: count }).map((_, i) => {
    const p = d.rows[i];
    return `
      <tr>
        <td class="c num">${i + 1}.</td>
        <td class="c">${p && p.paid > 0.01 ? money(p.paid) : ''}</td>
        <td class="c">${p ? day(p.date) : '__ / __ 20___ г.'}</td>
        <td></td>
        <td></td>
      </tr>`;
  }).join('');

  const passport = [d.passportSeries, d.passportNumber].filter(Boolean).join(' № ');

  return `
    <h1>ДОГОВОР КУПЛИ-ПРОДАЖИ</h1>
    <div class="subtitle">товаров с условием о рассрочке платежа.</div>

    <div class="row-line">
      <span>«${orBlank(d.startDate ? new Date(d.startDate).getDate() : undefined, '46px')}»
      ${orBlank(d.startDate ? new Date(d.startDate).toLocaleDateString('ru-RU', { month: 'long' }) : undefined, '110px')}
      ${d.startDate ? new Date(d.startDate).getFullYear() : '202__'} г.</span>
      <span>№ ${orBlank(d.contractNumber, '120px')}</span>
    </div>

    <p class="para">
      ${escapeHtml(d.companyName)}, именуемый в дальнейшем «Продавец», и
      ${orBlank(d.customerName, '340px')}, именуемый в дальнейшем «Покупатель»,
      действующий на основании паспорта серия ${orBlank(passport, '150px')},
      выданный ${orBlank(d.passportIssuedBy, '280px')}
    </p>

    <div class="label-line fill">Адрес Покупателя ${orBlank(d.customerAddress)}</div>
    <div class="label-line fill">Адрес Доставки ${orBlank(d.deliveryAddress)}</div>
    <div class="label-line fill">Поручитель ${orBlank(
      d.guarantorName ? `${d.guarantorName}${d.guarantorPhone ? `, тел. ${d.guarantorPhone}` : ''}` : undefined
    )}</div>

    ${personDetailsHtml(d.guarantorPassportSeries,d.guarantorPassportNumber,d.guarantorPassportIssuedBy,d.guarantorAddress,d.guarantorPhone2)}
    ${secondGuarantorPresent(d)?`<div class="label-line fill">Второй поручитель: ${orBlank(d.secondGuarantorName)}${d.secondGuarantorPhone?`, тел. ${escapeHtml(d.secondGuarantorPhone)}`:''}</div>${personDetailsHtml(d.secondGuarantorPassportSeries,d.secondGuarantorPassportNumber,d.secondGuarantorPassportIssuedBy,d.secondGuarantorAddress,d.secondGuarantorPhone2)}`:''}
    <p class="para">с другой стороны, заключили настоящий договор о нижеследующем.</p>

    <div class="clause"><b>4. Наименование, стоимость товаров и порядок расчетов:</b></div>
    <div class="label-line indent">4.1.1. Наименование Товара ${orBlank(d.productName, '430px')}</div>
    <div class="label-line indent">4.1.2. Общая стоимость товаров составляет
      ${orBlank(moneyOrNothing(d.totalAmount), '200px')}) руб., с учетом НДС</div>
    <div class="label-line">Предоплата составляет
      ${orBlank(moneyOrNothing(d.downPayment), '200px')}) руб., с учетом НДС</div>
    <div class="label-line monthly-payment">Ежемесячный платёж:
      <b>${orBlank(moneyOrNothing(d.monthlyPayment), '160px')}</b></div>
    <div class="clause indent">4.2. Расчеты производятся в кассу Продавца.</div>

    <table class="schedule">
      <thead>
        <tr>
          <th style="width:12%">Оплата</th>
          <th style="width:24%">Сумма</th>
          <th style="width:24%">Дата</th>
          <th style="width:20%">Подпись<br>продавца</th>
          <th style="width:20%">Подпись<br>покупателя</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <p class="para small">
      7.1 Настоящий договор вступает в силу с момента его подписания обеими сторонами и
      действует до полного выполнения сторонами всех принятых на себя обязательств в
      соответствии с условиями договора.
    </p>
    <div class="clause"><b>5. Ответственность Сторон:</b></div>
    <p class="para small">
      5.1 За неисполнение обязательств по настоящему договору стороны несут ответственность
      с действующим законодательством РФ.
    </p>
    <p class="para small">
      5.2 После подписания и соблюдения Договора сторонами, Товар возврату или обмену не подлежит.
    </p>
    <div class="clause"><b>6. Адреса и реквизиты сторон</b></div>

    <p class="para">
      Продавец: ${escapeHtml(d.companyName)} — Тел.: ${orBlank(d.sellerPhone, PHONE_LINE)}${
        d.sellerExtraPhone ? ` — Тел.: ${escapeHtml(d.sellerExtraPhone)} (WhatsApp)` : ''
      }
    </p>

    <div class="label-line sign fill">Продавец: Подпись <span class="blank grow" style="position:relative">${sellerSignatureHtml(d,16)}</span></div>
    <div class="label-line sign fill">Покупатель: Подпись <span class="blank grow" style="position:relative"><span data-buyer-signature style="position:absolute;left:2px;right:2px;bottom:2px;height:16px"></span></span></div>
    <div class="label-line sign fill">Поручитель: Подпись <span class="blank grow" style="position:relative"><span data-guarantor-signature style="position:absolute;left:2px;right:2px;bottom:2px;height:16px"></span></span></div>
    <div class="label-line sign fill">Номер Покупателя: ${orBlank(d.customerPhone)}</div>
    <div class="label-line sign fill">Номер Поручителя: ${orBlank(d.guarantorPhone)}</div>
    ${secondGuarantorPresent(d)?`<div class="label-line sign fill">Второй поручитель: Подпись <span class="blank grow"></span></div><div class="label-line sign fill">Телефон второго поручителя: ${orBlank(d.secondGuarantorPhone)}</div>`:''}`;
};

const CLASSIC_STYLES = `
  .contract-sheet { font-family: 'Times New Roman', serif; color: #000; background: #fff; padding: 16mm 17mm; font-size: 12pt; line-height: 1.32; }
  .contract-sheet h1 { text-align: center; font-size: 14pt; margin: 0; font-weight: bold; }
  .contract-sheet .subtitle { text-align: center; font-size: 11.5pt; margin-bottom: 10px; }
  .contract-sheet .row-line { display: flex; justify-content: space-between; margin-bottom: 6px; }
  .contract-sheet .para { margin: 5px 0; text-align: justify; }
  .contract-sheet .para.small { font-size: 11pt; margin: 6px 0; }
  .contract-sheet .clause { margin: 6px 0 3px; }
  .contract-sheet .indent { padding-left: 22px; }
  .contract-sheet .label-line { margin: 3px 0; }
  .contract-sheet .label-line.sign { margin: 7px 0; }
  /* Подпись и линия — на одной строке: с фиксированной шириной линия не влезала
     рядом с подписью и переносилась вниз, съедая по строке на каждый пункт. */
  .contract-sheet .label-line.fill { display: flex; align-items: baseline; gap: 6px; }
  .contract-sheet .label-line.fill .blank,
  .contract-sheet .label-line.fill .filled { flex: 1; min-width: 0 !important; }
  /* Пустая линия под рукописное заполнение — сплошная, как в типографском бланке */
  .contract-sheet .blank { display: inline-block; border-bottom: 1px solid #000; line-height: 1; }
  .contract-sheet .filled { padding: 0 4px; }
  .contract-sheet table.schedule { width: 100%; border-collapse: collapse; margin: 10px 0; }
  /* Высоту клетки задают равные поля сверху и снизу, а не height + vertical-align.
     На vertical-align полагаться нельзя: html2canvas, которым снимается PDF для
     WhatsApp, кладёт текст на базовую линию и прижимает его к нижней границе — в
     печати ровно, а в PDF текст сидит на линейке. Равные поля центрируют строку
     самой раскладкой, и обе картинки совпадают. */
  .contract-sheet table.schedule th, .contract-sheet table.schedule td {
    border: 1px solid #000; padding: 7px 6px; font-size: 11pt;
    line-height: 1.2; vertical-align: middle;
  }
  .contract-sheet table.schedule th { text-align: center; font-weight: bold; }
  .contract-sheet td.c { text-align: center; }
  .contract-sheet td.num { font-weight: bold; }
`;

// ─── Сборка документа ───────────────────────────────────────────────────────

/**
 * Ширина листа A4 при 96 dpi. По ней раскладывается договор везде: на печати, в
 * предпросмотре и в PDF — иначе один и тот же документ выглядел бы по-разному в
 * зависимости от того, с чего его открыли.
 */
export const CONTRACT_SHEET_WIDTH_PX = 794;

/** Высота листа A4 при 96 dpi. По ней решаем, поместится ли договор на страницу. */
export const CONTRACT_SHEET_HEIGHT_PX = 1123;

const SHARED_HEAD = `
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #fff; }
  .no-print { position: fixed; top: 10px; right: 10px; padding: 8px 14px; border: 0;
              border-radius: 8px; background: #4f46e5; color: #fff; font: inherit; cursor: pointer;
              z-index: 10; }

  /* Лист всегда раскладывается по ширине A4, а не по ширине экрана.
     Без этого договор, открытый с телефона, верстался на 375 точек: строки
     переносились, таблица растягивалась в высоту, и на бумаге тот же документ
     занимал две-три страницы вместо одной. На компьютере окно и так близко к
     A4, поэтому расхождение было видно только на телефоне. */
  .contract-sheet { width: ${CONTRACT_SHEET_WIDTH_PX}px; margin: 0 auto; transform-origin: top center; }

  @media print {
    /* Поля нулевые, а отступы даёт сам лист. Иначе печатная область уже экранной
       (A4 минус поля), текст перевёрстывается на другую ширину — и документ,
       занимавший один лист на экране, на бумаге уезжает на второй. */
    @page { size: A4 portrait; margin: 0; }
    .no-print { display: none }
    .contract-sheet { width: ${CONTRACT_SHEET_WIDTH_PX}px; margin: 0; transform: none !important; }
  }
`;

/**
 * Подгонка листа под узкий экран.
 *
 * Ширина листа фиксирована, поэтому на телефоне он не помещается и его пришлось
 * бы двигать пальцем. Уменьшаем целиком — так виден весь документ сразу, а
 * раскладка остаётся печатной. Только на экране: печать идёт по @page.
 */
const FIT_SCRIPT = `
  (function () {
    var sheet = document.querySelector('.contract-sheet');
    if (!sheet) return;

    /* Лист занимает страницу целиком — в обе стороны.
     *
     * Короткий договор на три платежа оставлял внизу половину пустого листа и
     * читался мелко; длинный не помещался и уезжал на второй. Задавать «правильный»
     * кегль руками бессмысленно: он зависит от числа платежей, а их бывает и три,
     * и пятнадцать. Поэтому базовый размер выбран удобным для чтения, а лист
     * подгоняется под страницу целиком — пропорционально растёт и текст, и поля,
     * и таблица.
     *
     * zoom, а не transform: transform не меняет высоту в потоке, и браузер разорвал
     * бы страницу в прежнем месте — выглядело бы как исправление, не будучи им.
     *
     * Пределы намеренно узкие. Ниже 0.65 договор становится нечитаемым, и честные
     * две страницы лучше. Выше 1.35 документ на один платёж превратился бы в
     * плакат с гигантскими буквами.
     */
    function fitPage() {
      sheet.style.zoom = '';
      var h = sheet.scrollHeight;
      if (!h) return;
      var z = ${CONTRACT_SHEET_HEIGHT_PX} / h;
      sheet.style.zoom = Math.min(1.35, Math.max(0.65, z));
    }

    /* Подгонка под узкий экран. Ширина листа фиксирована, поэтому на телефоне он
       не помещается и его пришлось бы двигать пальцем. Уменьшаем целиком — так
       виден весь документ сразу, а раскладка остаётся печатной. */
    function fitWidth() {
      var w = document.documentElement.clientWidth;
      var scale = Math.min(1, w / ${CONTRACT_SHEET_WIDTH_PX});
      sheet.style.transform = scale < 1 ? 'scale(' + scale + ')' : '';
      document.body.style.height = scale < 1 ? (sheet.offsetHeight * scale) + 'px' : '';
    }

    function refresh() { fitPage(); fitWidth(); }

    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('beforeprint', function () {
      // На бумаге лист не уменьшают под ширину экрана — только под страницу.
      sheet.style.transform = '';
      document.body.style.height = '';
      fitPage();
    });
    window.addEventListener('afterprint', refresh);
    // Печать с телефона идёт через системный диалог, и beforeprint там срабатывает
    // не всегда — подгоняем заранее, до самого вызова печати.
    window.__fitContractForPrint = function () {
      sheet.style.transform = '';
      document.body.style.height = '';
      fitPage();
    };
  })();
`;

/** Личные формы масштабируются только по ширине: число страниц не ограничено одним листом. */
const CUSTOM_FIT_SCRIPT = `
  (function () {
    var sheet = document.querySelector('.contract-sheet');
    function fit() {
      sheet.style.transform = '';
      var width = document.documentElement.clientWidth;
      var scale = Math.min(1, width / ${CONTRACT_SHEET_WIDTH_PX});
      sheet.style.transformOrigin = 'top left';
      sheet.style.margin = '0';
      sheet.style.marginLeft = Math.max(0, (width - ${CONTRACT_SHEET_WIDTH_PX} * scale) / 2) + 'px';
      sheet.style.transform = 'scale(' + scale + ')';
      document.body.style.overflowX = 'hidden';
      document.body.style.height = (sheet.offsetHeight * scale) + 'px';
    }
    window.__fitContractForPrint = function () {
      sheet.style.transform = '';
      document.body.style.height = '';
    };
    window.addEventListener('resize', fit);
    window.addEventListener('beforeprint', window.__fitContractForPrint);
    window.addEventListener('afterprint', fit);
    if (document.fonts) document.fonts.ready.then(fit);
    fit();
  })();
`;

/**
 * Разметка договора без обёртки документа: тот же лист, но пригодный для вставки
 * в страницу приложения — из него снимается PDF для WhatsApp.
 *
 * Стили вложены в `.contract-sheet` намеренно. Без этого правила вроде `body`,
 * `h1` и `table` разъехались бы по всему приложению: лист живёт внутри общей
 * страницы, а не в отдельном окне.
 */
export const buildContractFragment = (
  template: ContractTemplateId,
  data: ContractData
): { html: string; styles: string } => {
  if (template.startsWith('CUSTOM:')) {
    if (!data.customTemplate || template !== `CUSTOM:${data.customTemplate.id}`) {
      throw new Error('Личная форма договора недоступна. Выберите другой шаблон.');
    }
    return customContractFragment(data.customTemplate, data);
  }
  return {
    html: template === 'CLASSIC' ? classicBody(data) : modernBody(data),
    styles: template === 'CLASSIC' ? CLASSIC_STYLES : MODERN_STYLES,
  };
};

/**
 * Готовый HTML-документ договора.
 *
 * `withPrintButton` — для окна печати; в предпросмотре кнопка не нужна, там
 * закрывают само окно приложения.
 */
export const buildContractHtml = (
  template: ContractTemplateId,
  data: ContractData,
  options: { withPrintButton?: boolean } = {}
): string => {
  const { html: body, styles } = buildContractFragment(template, data);
  const custom = template.startsWith('CUSTOM:');

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Договор купли-продажи</title>
  <style>${SHARED_HEAD}${styles}</style>
</head>
<body>
  ${options.withPrintButton ? '<button class="no-print" onclick="window.close()">✕ Закрыть</button>' : ''}
  <div class="contract-sheet">${body}</div>
  <script>${custom ? CUSTOM_FIT_SCRIPT : FIT_SCRIPT}<\/script>
  ${options.withPrintButton ? '<script>window.onload = function () { setTimeout(function () { if (window.__fitContractForPrint) window.__fitContractForPrint(); window.print(); }, 300); }<\/script>' : ''}
</body>
</html>`;
};

/**
 * Пустой бланк для печати: заполнены только продавец и его телефон — остальное
 * вписывают от руки. Печатается тем же кодом, что и настоящий договор, поэтому
 * бланк не разойдётся с тем, что уйдёт клиенту после оформления.
 */
export const blankContractData = (companyName: string, sellerPhone: string): ContractData => ({
  companyName: companyName || '',
  sellerPhone: sellerPhone || '',
  customerName: '',
  customerPhone: '',
  passportSeries: '',
  passportNumber: '',
  passportIssuedBy: '',
  customerAddress: '',
  deliveryAddress: '',
  guarantorName: '',
  guarantorPhone: '',
  contractNumber: '',
  productName: '',
  totalAmount: 0,
  downPayment: 0,
  installments: 0,
  monthlyPayment: 0,
  startDate: '',
  rows: [],
  isBlank: true,
});

/** Образец для предпросмотра в настройках — с правдоподобными числами. */
export const sampleContractData = (companyName: string, sellerPhone: string, customTemplate?: CustomContractTemplate): ContractData => {
  const start = new Date();
  const installments = 6;
  const monthlyPayment = 30000 / installments;
  const rows: ContractScheduleRow[] = Array.from({ length: installments }).map((_, i) => {
    const date = new Date(start);
    date.setMonth(date.getMonth() + i + 1);
    return { date: date.toISOString(), paid: monthlyPayment, remaining: Math.max(0,30000 - monthlyPayment * (i + 1)) };
  });
  return {
    companyName: companyName || 'ООО «Пример»',
    sellerPhone: sellerPhone || '+7 (900) 000-00-00',
    customerName: 'Иванов Иван Иванович',
    customerPhone: '+7 (900) 111-22-33',
    customerPhone2: '+7 (900) 222-33-44',
    passportSeries: '4501',
    passportNumber: '123456',
    passportIssuedBy: 'ОВД г. Москвы',
    customerAddress: 'г. Москва, ул. Примерная, д. 1',
    guarantorName: 'Петров Пётр Петрович',
    guarantorPhone: '+7 (900) 444-55-66',
    guarantorPhone2: '+7 (900) 555-66-77',
    guarantorPassportSeries: '4502',
    guarantorPassportNumber: '234567',
    guarantorPassportIssuedBy: 'ОВД г. Москвы',
    guarantorAddress: 'г. Москва, ул. Примерная, д. 2',
    contractNumber: '0001',
    productName: 'Телефон Samsung Galaxy A55',
    totalAmount: 36000,
    downPayment: 6000,
    installments,
    monthlyPayment,
    startDate: start.toISOString(),
    rows,
  };
};
