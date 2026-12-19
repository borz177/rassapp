import {useAgentScreen} from '../src/agentScreen';
import {customerPaymentSchedule} from '../shared/customerPortal.js';
import {canManageCustomerPortal,customerPortalPlanAllowed} from '../shared/customerPortalAccess.js';
import {isIOSApp} from '../src/platform';
import GuarantorCard from './GuarantorCard';
import CopyablePhone from './CopyablePhone';
import { isContractSigningEnabled } from '../shared/contractSigning.js';
import React, { useState, useMemo, useEffect, useRef, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import SaleActionsMenu from './SaleActionsMenu';
import { FileText, MessageCircle, Printer, UserX, History, ChevronRight, MessageSquarePlus, Link2, LockKeyhole } from 'lucide-react';
import GlassSheet, { SheetToggle } from './GlassSheet';
import { appConfirm } from '../src/dialogs';
import { toast } from '../src/toast';
import { watchlistCanRequestAccess, watchlistCanSubmit, type WatchlistStatus } from '../src/watchlist';
import {Customer, CustomerRecord, Sale, Payment, Account, Investor, AppSettings, CustomerDocument, User, Supplier, Task, RetailSale} from '../types';
import { ICONS } from '../constants';
import TopBarBack from './TopBarBack';
import CustomerFormSheet from './CustomerFormSheet';
import CustomerDocumentsSheet from './CustomerDocumentsSheet';
import SubPage from './transitions/SubPage';
import { formatCurrency, formatDate, normalizePhoneForWhatsApp, retailCashIn, retailPaidAmount, retailRemaining } from '../src/utils';
import { fundingShares } from '../src/funding';
import { offlineStorage, sessionOwnerId } from '../services/offlineStorage';
import { api, API_URL } from '../services/api';
import { printContract } from './contractPrint';
import type {SaleGuarantorData} from '../src/saleGuarantor';
const GuarantorFormSheet = lazy(() => import('./GuarantorFormSheet'));
const CustomerPortalSheet=lazy(()=>import('./CustomerPortalSheet'));
const CustomerHistoryPage=lazy(()=>import('./CustomerHistoryPage'));

const WatchlistQuickAddSheet = lazy(() => import('./WatchlistQuickAddSheet'));
const ContractSigningPanel = lazy(() => import('./ContractSigningPanel'));
const installmentBadgeGradient = 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white';

interface CustomerDetailsProps {
  customer: Customer;
  /** Полный список клиентов нужен для общей нумерации договоров. */
  customers: Customer[];
  sales: Sale[];
  accounts: Account[];
  investors: Investor[];
  appSettings: AppSettings;
  onBack: () => void;
  onInitiatePayment: (sale: Sale, payment: Payment) => void;
  onUndoPayment?: (saleId: string, paymentId: string) => void;
  onEditPayment?: (saleId: string, paymentId: string, newDate: string) => void;
  onUpdateCustomer?: (customer: Customer) => void;
  onChangeReminders?: (customerId: string, enabled: boolean) => Promise<void>;
  initialSaleId?: string | null;
  /** Договор initialSaleId открыт сам по себе: «назад» с него закрывает карточку (по умолчанию да) */
  initialSaleDirect?: boolean;
  onDeleteCustomer?: (customerId: string) => void;
  user?: User | null;
  watchlistStatus?: WatchlistStatus | null;
  suppliers?: Supplier[];
  onPaySupplier?: (sale: Sale) => void;
  onCreateTask?: (draft: Partial<Task>) => void;
  /** Удаление договора из карточки клиента. Без него пункта в меню нет. */
  onDeleteSale?: (saleId: string) => void | Promise<void>;
  /** Та же форма редактирования, что в общем списке договоров. */
  onEditSale?: (sale: Sale) => void;
  onSaveGuarantor?: (saleId: string, fields: SaleGuarantorData) => Promise<void>;
  customerRecords?:CustomerRecord[];
  onAddCustomerRecord?:(customerId:string,saleId?:string)=>void;
  onDeleteCustomerRecord?:(id:string)=>Promise<void>;
  /** Вторая печатная форма доступна со «Стандарта» */
  contractTemplatesAllowed?: boolean;
  onOpenTariffs?: () => void;
  /** Покупки клиента в магазине. Пусто, когда магазин выключен. */
  retailSales?: RetailSale[];
  /** Открывает «Приход» с подставленным долгом магазина */
  onInitiateRetailPayment?: (sale: RetailSale) => void;
}


// 🔹 НОВОЕ: Модальное окно для управления документами

const CustomerDetails: React.FC<CustomerDetailsProps> = ({
    customer, customers, sales, accounts, investors, appSettings, onBack,
    onInitiatePayment, onUndoPayment, onEditPayment, onUpdateCustomer, onChangeReminders,
    initialSaleId, initialSaleDirect = true, onDeleteCustomer, user, watchlistStatus, suppliers, onPaySupplier, onCreateTask,
    onDeleteSale, onEditSale, onSaveGuarantor, contractTemplatesAllowed, onOpenTariffs, customerRecords=[],onAddCustomerRecord,onDeleteCustomerRecord,
    retailSales = [], onInitiateRetailPayment
}) => {
    const supplierList: Supplier[] = suppliers || [];
    const isEmployee = user?.role === 'employee';
    const portalAllowed=canManageCustomerPortal(user);
    const portalLockedLabel=isIOSApp()?'Недоступно':customerPortalPlanAllowed(user?.subscription?.plan)?'Продлить':'Со Стандарта';
    const watchlistAllowed = watchlistCanRequestAccess(user) && watchlistCanSubmit(watchlistStatus);
    const [watchlistOpen, setWatchlistOpen] = useState(false);
    const canWatchlist = watchlistAllowed && !customer.id.startsWith('system_');
    useEffect(() => setWatchlistOpen(false), [user?.id, customer.id]);
    useEffect(() => { if (!canWatchlist) setWatchlistOpen(false); }, [canWatchlist]);
    const [activeTab, setActiveTab] = useState<'INFO' | 'INSTALLMENTS' | 'HISTORY'>('INFO');
    const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  useAgentScreen('CUSTOMER_DETAILS',selectedSaleId ? {kind:'sales',id:selectedSaleId,customerId:customer.id,label:sales.find(s=>s.id===selectedSaleId)?.productName||'Договор'} : {kind:'customers',id:customer.id,label:customer.name});
    const [printError, setPrintError] = useState('');
    const [showEditModal, setShowEditModal] = useState(false);
    const [showDocumentsModal, setShowDocumentsModal] = useState(false);
    const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
    const [editDate, setEditDate] = useState('');
    const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [showBlockedDeleteModal, setShowBlockedDeleteModal] = useState(false);
    const [showActionsMenu, setShowActionsMenu] = useState(false);
    const [showReportPreview, setShowReportPreview] = useState(false);
    const [showPortal,setShowPortal]=useState(false);
    const [showCommunicationHistory,setShowCommunicationHistory]=useState(false);
    const communicationRecords=useMemo(()=>customerRecords.filter(r=>r.customerId===customer.id),[customerRecords,customer.id]);
    const [editingGuarantor, setEditingGuarantor] = useState<'first'|'second'|null>(null);
    const whatsappOpening = useRef(false);
    const canEditGuarantor = !!onSaveGuarantor && user?.role !== 'investor' && (!isEmployee || !!user?.permissions?.canEdit);
    const [reminderBusy, setReminderBusy] = useState(false);
    const reminderLock = useRef(false), alive = useRef(true), latestCustomer = useRef(customer);
    latestCustomer.current = customer;
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const canChangeReminders = !!onChangeReminders && user?.role !== 'investor' && (!isEmployee || !!user?.permissions?.canEdit);
    const reminderAccess = useRef(canChangeReminders);
    reminderAccess.current = canChangeReminders;
    const reminderSave = useRef(onChangeReminders);
    reminderSave.current = onChangeReminders;

    const changeReminders = async (enabled: boolean) => {
        if (!canChangeReminders || reminderLock.current) return;
        reminderLock.current = true;
        setReminderBusy(true);
        const customerId = customer.id, session = sessionOwnerId();
        try {
            const confirmed = await appConfirm({
                title: enabled ? 'Включить напоминания?' : 'Выключить напоминания?',
                message: `${enabled ? 'Разрешить' : 'Отключить'} автоматические напоминания о платежах для клиента «${customer.name}»?`,
                confirmLabel: enabled ? 'Включить' : 'Выключить', cancelLabel: 'Отмена',
            });
            if (!confirmed || !alive.current || !reminderAccess.current || latestCustomer.current.id !== customerId || sessionOwnerId() !== session) return;
            if ((latestCustomer.current.allowWhatsappNotification !== false) === enabled) return;
            await reminderSave.current?.(customerId, enabled);
        } catch {
            if (alive.current) toast.error('Не удалось изменить напоминания');
        } finally {
            reminderLock.current = false;
            if (alive.current) setReminderBusy(false);
        }
    };


    const formatFileSize = (bytes: number): string => {
        if (bytes === 0) return '0 Б';
        const k = 1024;
        const sizes = ['Б', 'КБ', 'МБ', 'ГБ'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    };

    useEffect(() => {
        if (initialSaleId) {
            setSelectedSaleId(initialSaleId);
            setActiveTab('INSTALLMENTS');
        }
    }, [initialSaleId]);

    useEffect(() => {
        setShowActionsMenu(false);
    }, [activeTab]);

    useEffect(() => { setPrintError(''); setEditingGuarantor(null); }, [selectedSaleId]);


    const customerSales = Array.isArray(sales) ? sales.filter(s => s.customerId === customer.id) : [];

    // Покупки в магазине и деньги по ним. Считаем по самим чекам: цена
    // зафиксирована в момент продажи, и пересчёт по нынешним ценам переписывал
    // бы прошлое после каждой переоценки.
    const customerRetail = useMemo(
        () => retailSales
            .filter(r => r.customerId === customer.id && !r.isCancelled)
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        [retailSales, customer.id]
    );

    const retailTotals = useMemo(() => ({
        bought: customerRetail.reduce((sum, r) => sum + r.total, 0),
        // Возврат — минус отданные покупателю деньги (retailCashIn)
        received: customerRetail.reduce((sum, r) => sum + retailCashIn(r) + retailPaidAmount(r), 0),
        debt: customerRetail.reduce((sum, r) => sum + retailRemaining(r), 0),
    }), [customerRetail]);

    // Единая лента: покупка и полученные по ней деньги — события одной истории,
    // и разложенные по двум спискам они перестают отвечать на вопрос «а что
    // между ними произошло».
    const retailTimeline = useMemo(() => {
        const events: {
            key: string; kind: 'BUY' | 'PAY' | 'RETURN'; date: string; amount: number;
            title: string; subtitle?: string; sale: RetailSale;
        }[] = [];
        customerRetail.forEach(r => {
            if (r.returnOf) {
                const original = customerRetail.find(x => x.id === r.returnOf);
                events.push({
                    key: `ret_${r.id}`, kind: 'RETURN', date: r.date, amount: Math.abs(r.total), sale: r,
                    title: r.items.map(i => `${i.name}${Math.abs(i.quantity) > 1 ? ` × ${Math.abs(i.quantity)}` : ''}`).join(', ') || 'Возврат',
                    subtitle: ['Возврат', original?.docNumber ? `по чеку №${original.docNumber}` : null, r.note].filter(Boolean).join(' · '),
                });
                return;
            }
            events.push({
                key: `buy_${r.id}`, kind: 'BUY', date: r.date, amount: r.total, sale: r,
                title: r.items.map(i => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ') || 'Покупка',
                subtitle: [r.docNumber ? `Чек №${r.docNumber}` : null, r.isCredit ? 'в долг' : 'оплачено'].filter(Boolean).join(' · '),
            });
            (r.payments || []).forEach(pm => {
                events.push({
                    key: `pay_${pm.id}`, kind: 'PAY', date: pm.date, amount: pm.amount, sale: r,
                    title: 'Оплата',
                    subtitle: [r.docNumber ? `по чеку №${r.docNumber}` : null, pm.note].filter(Boolean).join(' · '),
                });
            });
        });
        return events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }, [customerRetail]);

    // Вкладку показываем только когда за ней что-то есть: пустая «Рассрочка» у
    // розничного покупателя — обещание раздела, которого нет.
    const showInstallmentsTab = customerSales.length > 0;
    const showHistoryTab = customerRetail.length > 0;


    // Последняя рассрочка может быть удалена, пока вкладка открыта — оставить
    // пользователя на исчезнувшем разделе нельзя.
    useEffect(() => {
        if (activeTab === 'INSTALLMENTS' && !showInstallmentsTab) setActiveTab('INFO');
        if (activeTab === 'HISTORY' && !showHistoryTab) setActiveTab('INFO');
    }, [activeTab, showInstallmentsTab, showHistoryTab]);
    const selectedSale = customerSales.find(s => s.id === selectedSaleId);

    const handleEditClick = (payment: Payment) => {
        setEditingPayment(payment);
        setEditDate(payment.date ? new Date(payment.date).toISOString().split('T')[0] : '');
    };

    const saveEdit = () => {
        if (selectedSale && editingPayment && editDate && onEditPayment) {
            onEditPayment(selectedSale.id, editingPayment.id, editDate);
            setEditingPayment(null);
        }
    };

    const handleDeleteClick = (paymentId: string) => {
        setDeletingPaymentId(paymentId);
    };

    const confirmDelete = () => {
        if (selectedSale && deletingPaymentId && onUndoPayment) {
            onUndoPayment(selectedSale.id, deletingPaymentId);
            setDeletingPaymentId(null);
        }
    };

    const formatPaymentHistory = (
        payments: Array<{
            id?: string;
            date: string | Date;
            amount: number;
            isPaid?: boolean;
            isRealPayment?: boolean;
            discountAmount?: number;
        }>,
        limit: number = 5
    ): string => {
        const paidPayments = payments
            .filter(p => p.isPaid && p.isRealPayment !== false)
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

        if (paidPayments.length === 0) return '';

        let history = `\n📜 *История платежей:*\n`;
        paidPayments.forEach(p => {
            const dateString = typeof p.date === 'string' ? p.date : p.date.toISOString();
            history += `   • ${formatDate(dateString)} — *${formatCurrency(p.amount, appSettings.showCents)} ₽* ✅`;
            if (p.discountAmount && p.discountAmount > 0) {
                history += ` (🎁 скидка ${formatCurrency(p.discountAmount, appSettings.showCents)} ₽)`;
            }
            history += `\n`;
        });
        return history;
    };

    const handleDeleteRequest = () => {
        if (customerSales.length > 0) {
            alert('⛔ Невозможно удалить клиента! У него есть привязанные договоры.');
            return;
        }
        setShowDeleteModal(true);
    };

    const confirmDeleteCustomer = () => {
        if (onDeleteCustomer) {
            onDeleteCustomer(customer.id);
            onBack();
        }
    };

    // Собирает ссылку на WhatsApp. Номер нормализуется общим помощником из src/utils.ts:
    // здесь была своя копия, которая вызывала parsePhoneNumberFromString без страны
    // по умолчанию и на номерах вида 89001234567 возвращала null — он подставлялся
    // в адрес, и WhatsApp открывался с «Имя пользователя null не зарегистрировано».
    const openWhatsApp = async (text: string): Promise<void> => {
        if (whatsappOpening.current) return;
        const phone = normalizePhoneForWhatsApp(customer.phone);
        if (!phone) { toast.error('У клиента не указан корректный телефон'); return; }
        whatsappOpening.current = true;
        const session = sessionOwnerId(), customerId = customer.id;
        try {
            if (!await appConfirm({title:'Открыть чат WhatsApp?',message:`Откроется чат с клиентом «${customer.name}» и подготовленным текстом. Сообщение нужно отправить в WhatsApp.`,confirmLabel:'Открыть чат',cancelLabel:'Отмена'})) return;
            if (!alive.current || latestCustomer.current.id !== customerId || sessionOwnerId() !== session) return;
            window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
        } finally { whatsappOpening.current = false; }
    };

    // 🔥 ИСПРАВЛЕНИЕ: теперь ближайший платеж берётся из paymentSchedule,
    // который уже учитывает авансовые оплаты (surplus от переплат и скидок)
    const handleSendSaleReminder = () => {
        if (!selectedSale) return;

        const paymentHistory = formatPaymentHistory(selectedSale.paymentPlan || [], 5);
        const isClosed = selectedSale.status === 'COMPLETED' || selectedSale.remainingAmount <= 0;

        // 🔹 Ближайший платёж — первый из графика, который уже рассчитан с учётом surplus
        const nextPayment = paymentSchedule[0];

        let message = `
${customer.name}!

Информация по договору на "${selectedSale.productName}".

*Детали:*
- *Общая сумма:* ${formatCurrency(selectedSale.totalAmount, appSettings.showCents)} ₽
- *Статус:* ${isClosed ? '✅ Закрыт' : '⏳ Активен'}
- *Остаток долга:* *${formatCurrency(selectedSale.remainingAmount, appSettings.showCents)} ₽*`;

        if (totalDiscounts > 0) {
            message += `\n- *Предоставлено скидок:* ${formatCurrency(totalDiscounts, appSettings.showCents)} ₽`;
        }

        if (!isClosed && nextPayment) {
            message += `\n- *Ближайший платеж:* ${formatCurrency(nextPayment.amountToPay, appSettings.showCents)} ₽ до ${formatDate(nextPayment.date)}`;
        }

        message += paymentHistory;

        openWhatsApp(message.trim().replace(/^\s+/gm, ''));
    };

    const fullReportText = () => {
        let report = `${customer.name}!\n\nВаш полный отчет по всем рассрочкам!\n\n`;

        customerSales.forEach((sale, index) => {
            const totalDiscounts = sale.paymentPlan
                .filter(p => (p as any).discountAmount > 0)
                .reduce((sum, p) => sum + ((p as any).discountAmount || 0), 0);

            const isClosed = sale.status === 'COMPLETED' || sale.remainingAmount <= 0;

            report += `*Рассрочка №${index + 1}: ${sale.productName}*\n`;
            report += ` - Статус: ${isClosed ? '✅ Закрыто' : '⏳ Активно'}\n`;
            report += ` - Остаток долга: *${formatCurrency(sale.remainingAmount, appSettings.showCents)} ₽*\n`;
            
            if (totalDiscounts > 0) {
                report += ` - 🎁 Скидки: ${formatCurrency(totalDiscounts, appSettings.showCents)} ₽\n`;
            }

            const paymentHistory = formatPaymentHistory(sale.paymentPlan || [], 3);
            if (paymentHistory) {
                report += paymentHistory;
            }
            report += `\n`;
        });

        if (customerSales.length > 1) {
            const totalDebt = customerSales.reduce((sum, s) => sum + s.remainingAmount, 0);
            const totalDiscountsAll = customerSales.reduce((sum, s) => {
                return sum + s.paymentPlan
                    .filter(p => (p as any).discountAmount > 0)
                    .reduce((s2, p) => s2 + ((p as any).discountAmount || 0), 0);
            }, 0);

            report += `━━━━━━━━━━━━━━━━━\n`;
            report += `📊 *ОБЩИЙ ИТОГ:*\n`;
            report += `• Общий долг: *${formatCurrency(totalDebt, appSettings.showCents)} ₽*\n`;
            if (totalDiscountsAll > 0) {
                report += `• 🎁 Всего скидок: *${formatCurrency(totalDiscountsAll, appSettings.showCents)} ₽*\n`;
            }
        }

        return report;
    };

    const handleSendFullReport = () => openWhatsApp(fullReportText());

    // 🔥 ИСПРАВЛЕННЫЙ useMemo с учётом скидок и статуса договора
    const { paidPayments, paymentSchedule, totalDiscounts, totalRealPaid } = useMemo(() => {
        if (!selectedSale || !selectedSale.paymentPlan) {
            return { paidPayments: [], paymentSchedule: [], totalDiscounts: 0, totalRealPaid: 0 };
        }

        const paidPayments = selectedSale.paymentPlan
            .filter(p => p.isPaid && p.isRealPayment !== false)
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

        const totalDiscounts = selectedSale.paymentPlan
            .filter(p => (p as any).discountAmount > 0)
            .reduce((sum, p) => sum + ((p as any).discountAmount || 0), 0);

        // 🔒 Тот же фильтр, что и у paidPayments (isPaid && isRealPayment !== false) — раньше здесь
        // была строгая проверка isRealPayment === true, из-за чего "Оплачено клиентом" не учитывала
        // платежи графика, помеченные оплаченными без явного isRealPayment (например, при импорте
        // Excel), хотя remainingAmount (см. NewSale.tsx preservedPaymentsInfo) их уже учитывает —
        // из-за этого расхождения "Остаток долга" + "Оплачено клиентом" не сходилось с общей суммой.
        const totalRealPaid = selectedSale.paymentPlan
            .filter(p => p.isPaid && p.isRealPayment !== false)
            .reduce((sum, p) => sum + p.amount, 0);

        const isClosed = selectedSale.status === 'COMPLETED' || selectedSale.remainingAmount <= 0;
        
        if (isClosed) {
            return { paidPayments, paymentSchedule: [], totalDiscounts, totalRealPaid };
        }

        const scheduleForDisplay = customerPaymentSchedule(selectedSale, appSettings.showCents);

        return { paidPayments, paymentSchedule: scheduleForDisplay, totalDiscounts, totalRealPaid };
    }, [selectedSale, appSettings.showCents]);

    const getInvestorInfo = (sale: Sale) => {
        if (!accounts || !investors) return null;
        const nameOf = (accountId: string) => {
            const account = accounts.find(a => a.id === accountId);
            return account?.ownerId ? investors.find(i => i.id === account.ownerId)?.name || null : null;
        };
        // Совместный договор — все инвесторы, чьи счета дали на закуп
        const shares = fundingShares(sale);
        if (shares) {
            const names = shares.map(s => nameOf(s.accountId)).filter(Boolean);
            return names.length ? names.join(' + ') : null;
        }
        return nameOf(sale.accountId);
    };

    /**
     * Карточка договора. Не ранний return: список должен остаться смонтированным
     * под ней — иначе выезжать не из-за чего, а при возврате он перерисовывался
     * бы заново и терял позицию прокрутки.
     */
    const renderSale = (selectedSale: Sale, close: () => void) => {
        const paidAmount = totalRealPaid + totalDiscounts;
        const profit = selectedSale.buyPrice > 0 ? selectedSale.totalAmount - selectedSale.buyPrice : 0;
        const monthlyProfit = selectedSale.installments > 0 && profit > 0 ? profit / selectedSale.installments : 0;
        // Дата первого платежа по графику — самая ранняя плановая строка. Раньше брали
        // paymentPlan[0], а там вперемешку плановые строки и полученные платежи (и
        // достроенные при пересчёте месяцы) — первой могла оказаться не та запись.
        const firstPaymentDate = (selectedSale.paymentPlan || [])
            .filter(p => p.isRealPayment !== true && p.date)
            .map(p => p.date)
            .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] || null;
        const isClosed = selectedSale.status === 'COMPLETED' || selectedSale.remainingAmount <= 0;

        return (
            <div className="space-y-4 animate-fade-in pb-20 relative">
                <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-700 pb-4 pt-2">
                    <TopBarBack onClick={close} />
                    <h2 className="min-w-0 truncate text-xl font-bold text-slate-800 dark:text-white">{selectedSale.productName}</h2>
                </div>

                {isContractSigningEnabled(appSettings) && user && user.role !== 'investor' && <Suspense fallback={null}><ContractSigningPanel
                    key={selectedSale.id} collapsible
                    context={{ sale: selectedSale, sales, customers, appSettings, user, contractTemplatesAllowed }}
                /></Suspense>}

                <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-3">
                    {firstPaymentDate && (
                        <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                            <span className="text-slate-500 dark:text-slate-400">Первый платеж</span>
                            <span className="font-medium text-slate-800 dark:text-white">{formatDate(firstPaymentDate)}</span>
                        </div>
                    )}
                    <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                        <span className="text-slate-500 dark:text-slate-400">Цена закупа</span>
                        <span className="font-medium text-slate-800 dark:text-white">{formatCurrency(selectedSale.buyPrice, appSettings.showCents)} ₽</span>
                    </div>
                    {selectedSale.supplierId && (
                        <div className="border-b border-slate-50 dark:border-slate-700 pb-2 space-y-2">
                            <div className="flex justify-between">
                                <span className="text-slate-500 dark:text-slate-400">Поставщик</span>
                                <span className="font-medium text-slate-800 dark:text-white">{supplierList.find(s => s.id === selectedSale.supplierId)?.name || '—'}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500 dark:text-slate-400">Долг поставщику</span>
                                {/* Отдали больше закупа — показываем переплату, а не «Оплачено»:
                                    это деньги вперёд, они зачтутся в следующие поставки. */}
                                <span className={`font-medium ${selectedSale.isPartnerDebtPaid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                    {(selectedSale.partnerDebtPaidAmount || 0) > (selectedSale.buyPrice || 0)
                                        ? `Переплата +${formatCurrency((selectedSale.partnerDebtPaidAmount || 0) - (selectedSale.buyPrice || 0), appSettings.showCents)} ₽`
                                        : selectedSale.isPartnerDebtPaid
                                            ? 'Оплачено'
                                            : `${formatCurrency(selectedSale.buyPrice - (selectedSale.partnerDebtPaidAmount || 0), appSettings.showCents)} ₽`}
                                </span>
                            </div>
                            {!selectedSale.isPartnerDebtPaid && onPaySupplier && (
                                <button
                                    onClick={() => onPaySupplier(selectedSale)}
                                    className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-bold"
                                >
                                    Оплатить поставщику
                                </button>
                            )}
                        </div>
                    )}
                    <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                        <span className="text-slate-500 dark:text-slate-400">Цена в рассрочку</span>
                        <span className="font-medium text-slate-800 dark:text-white">{formatCurrency(selectedSale.totalAmount, appSettings.showCents)} ₽</span>
                    </div>
                    {selectedSale.downPayment > 0 && (
                        <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                            <span className="text-slate-500 dark:text-slate-400">Первый взнос</span>
                            <span className="font-bold text-slate-800 dark:text-white">{formatCurrency(selectedSale.downPayment, appSettings.showCents)} ₽</span>
                        </div>
                    )}
                    {selectedSale.installments > 0 && (
                        <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                            <span className="text-slate-500 dark:text-slate-400">Ежемесячный платеж</span>
                            <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                {formatCurrency(Math.round((selectedSale.totalAmount - selectedSale.downPayment) / selectedSale.installments), appSettings.showCents)} ₽
                            </span>
                        </div>
                    )}

                    <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                        <span className="text-slate-500 dark:text-slate-400">Остаток долга</span>
                        <span className={`font-bold ${isClosed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {isClosed ? '0 ₽' : `${formatCurrency(selectedSale.remainingAmount, appSettings.showCents)} ₽`}
                        </span>
                    </div>

                    <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2">
                        <span className="text-slate-500 dark:text-slate-400">Оплачено клиентом</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(totalRealPaid, appSettings.showCents)} ₽</span>
                    </div>
                    
                    {totalDiscounts > 0 && (
                        <div className="flex justify-between border-b border-slate-50 dark:border-slate-700 pb-2 bg-amber-50/50 dark:bg-amber-900/20 -mx-5 px-5 py-2">
                            <span className="text-amber-800 dark:text-amber-300 font-medium flex items-center gap-1">
                                🎁 Предоставлено скидок
                            </span>
                            <span className="font-bold text-amber-700 dark:text-amber-400">−{formatCurrency(totalDiscounts, appSettings.showCents)} ₽</span>
                        </div>
                    )}

                    {selectedSale.customerPhone2 && <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:gap-3 border-b border-slate-50 dark:border-slate-700 pb-2">
                      <span className="text-slate-500 dark:text-slate-400">Доп. телефон клиента</span>
                      <CopyablePhone phone={selectedSale.customerPhone2} className="font-medium text-slate-800 dark:text-white" />
                    </div>}
                    <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-700 grid grid-cols-2 gap-4">
                        <div className="bg-emerald-50 dark:bg-emerald-900/30 p-3 rounded-xl">
                            <p className="text-xs text-emerald-600 dark:text-emerald-400 mb-1">Прибыль (Общ)</p>
                            <p className="font-bold text-emerald-800 dark:text-emerald-300">{formatCurrency(profit, appSettings.showCents)} ₽</p>
                        </div>
                        <div className="bg-blue-50 dark:bg-blue-900/30 p-3 rounded-xl">
                            <p className="text-xs text-blue-600 dark:text-blue-400 mb-1">Прибыль / мес</p>
                            <p className="font-bold text-blue-800 dark:text-blue-300">~{formatCurrency(Math.round(monthlyProfit), appSettings.showCents)} ₽</p>
                        </div>
                    </div>
                </div>

                {/* Совместное финансирование: кто сколько дал на закуп и в какой доле
                    делятся платежи и прибыль (shared/funding.js) */}
                {(() => {
                    const shares = fundingShares(selectedSale);
                    if (!shares) return null;
                    const accName = (id: string) => accounts?.find(a => a.id === id)?.name || 'Счёт';
                    return (
                        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 p-4">
                            <h3 className="font-bold text-slate-800 dark:text-white mb-2">Финансирование</h3>
                            <div className="space-y-1.5">
                                {(selectedSale.funding || []).map(f => (
                                    <div key={f.accountId} className="flex items-center justify-between gap-3 text-sm">
                                        <span className="truncate text-slate-600 dark:text-slate-300">{accName(f.accountId)}</span>
                                        <span className="shrink-0 tabular-nums font-semibold text-slate-800 dark:text-white">
                                            {formatCurrency(f.amount, appSettings.showCents)} ₽ · {Math.round((shares.find(x => x.accountId === f.accountId)?.share || 0) * 100)}%
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">Платежи клиента и прибыль делятся между счетами в этих долях.</p>
                        </div>
                    );
                })()}

                <GuarantorCard key={`${selectedSale.id}:first`} sale={selectedSale} onEdit={canEditGuarantor?()=>setEditingGuarantor('first'):undefined}/>
                <GuarantorCard key={`${selectedSale.id}:second`} sale={selectedSale} second onEdit={canEditGuarantor?()=>setEditingGuarantor('second'):undefined}/>

                <div role="group" aria-label="Печать и отправка договора" className="grid grid-cols-2 gap-3">
                    <button type="button" onClick={async () => {
                        setPrintError('');
                        try {
                            await printContract({ sale: selectedSale, sales, customers, appSettings, user, contractTemplatesAllowed });
                        } catch (error: any) {
                            setPrintError(error?.message || 'Не удалось открыть договор для печати. Повторите ещё раз.');
                        }
                    }} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm font-semibold leading-tight text-slate-700 shadow-sm active:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:active:bg-slate-700">
                        <Printer size={18} className="shrink-0"/><span>Печать договора</span>
                    </button>
                    <button type="button" onClick={handleSendSaleReminder} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-emerald-600 px-3 py-3 text-sm font-semibold leading-tight text-white shadow-sm active:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500">
                        <MessageCircle size={18} className="shrink-0"/><span>WhatsApp</span>
                    </button>
                </div>
                {editingGuarantor && canEditGuarantor && onSaveGuarantor && <Suspense fallback={null}><GuarantorFormSheet key={`${selectedSale.id}:${editingGuarantor}`} sale={selectedSale} second={editingGuarantor==='second'} onClose={() => setEditingGuarantor(null)} onSave={fields => onSaveGuarantor(selectedSale.id, fields)}/></Suspense>}
                {printError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{printError}</p>}

                <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 overflow-hidden">
                    <div className="p-4 border-b border-slate-100 dark:border-slate-700 bg-emerald-50/50 dark:bg-emerald-900/20 flex justify-between items-center">
                        <h3 className="font-bold text-emerald-800 dark:text-emerald-300">История поступлений</h3>
                        <span className="bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400 text-xs px-2 py-1 rounded-full font-bold">{paidPayments.length}</span>
                    </div>
                    {paidPayments.length === 0 ? <div className="p-6 text-center text-slate-400 dark:text-slate-500 text-sm">Нет поступлений</div> : (
                        <table className="w-full text-sm text-left">
                            <thead className="text-xs text-slate-500 dark:text-slate-400 uppercase bg-slate-50 dark:bg-slate-700/50">
                                <tr>
                                    <th className="px-4 py-3">Дата</th>
                                    <th className="px-4 py-3">Сумма</th>
                                    <th className="px-4 py-3 text-right">Действия</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paidPayments.map((payment) => {
                                    return (
                                        <tr key={payment.id} className="border-b border-slate-50 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/50">
                                            <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{formatDate(payment.date)}</td>
                                            <td className="px-4 py-3">
                                                <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                                    +{formatCurrency(payment.amount, appSettings.showCents)} ₽
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-right">
                                                <div className="flex justify-end gap-2">
                                                    {(!isEmployee || user?.permissions?.canEdit) && (
                                                        <button onClick={() => handleEditClick(payment)} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-700 rounded">
                                                            {ICONS.Edit}
                                                        </button>
                                                    )}
                                                    {(!isEmployee || user?.permissions?.canDelete) && (
                                                        <button onClick={() => handleDeleteClick(payment.id)} className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-700 rounded">
                                                            {ICONS.Delete}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>

                <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 overflow-hidden">
                    <div className="p-4 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-700/50">
                        <h3 className="font-bold text-slate-700 dark:text-slate-300">График платежей</h3>
                    </div>
                    {paymentSchedule.length === 0 ? (
                        <div className="p-6 text-center text-slate-400 dark:text-slate-500 text-sm">
                            {isClosed ? '✅ Договор полностью закрыт! 🎉' : 'Все оплачено! 🎉'}
                        </div>
                    ) : (
                        <table className="w-full text-sm text-left">
                            <thead className="text-xs text-slate-500 dark:text-slate-400 uppercase bg-slate-50 dark:bg-slate-700/50">
                                <tr>
                                    <th className="px-4 py-3">Дата</th>
                                    <th className="px-4 py-3">Осталось</th>
                                    <th className="px-4 py-3">Действие</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paymentSchedule.map((payment) => (
                                    <tr key={payment.id} className="border-b border-slate-50 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/50">
                                        <td className={`px-4 py-3 ${new Date(payment.date) < new Date() ? 'text-red-500 dark:text-red-400 font-bold' : 'text-slate-700 dark:text-slate-300'}`}>
                                            {formatDate(payment.date)}
                                        </td>
                                        <td className="px-4 py-3 font-bold text-slate-800 dark:text-white">
                                            {formatCurrency(payment.amountToPay, appSettings.showCents)} ₽
                                        </td>
                                        <td className="px-4 py-3">
                                            <button
                                                onClick={() => {
                                                    const roundedAmount = appSettings.showCents !== false
                                                        ? payment.amountToPay
                                                        : Math.round(payment.amountToPay);
                                                    onInitiatePayment(selectedSale, {...payment, amount: roundedAmount});
                                                }}
                                                className="text-indigo-600 dark:text-indigo-400 font-bold text-xs border border-indigo-200 dark:border-indigo-800 px-3 py-1.5 rounded-lg hover:bg-indigo-600 hover:text-white transition-colors"
                                            >
                                                Принять
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>

                {editingPayment && createPortal(
                    <div className="app-modal-portal fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-fade-in">
                        <div className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-xl">
                            <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-4">Изменить дату платежа</h3>
                            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">Сумма: {formatCurrency(editingPayment.amount, appSettings.showCents)} ₽</p>
                            <input type="date" className="w-full p-3 border border-slate-300 dark:border-slate-600 dark:bg-slate-900 dark:text-white rounded-xl mb-6 outline-none" value={editDate} onChange={(e) => setEditDate(e.target.value)}/>
                            <div className="flex gap-3">
                                <button onClick={() => setEditingPayment(null)} className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 rounded-xl font-medium text-slate-600 dark:text-slate-300">Отмена</button>
                                <button onClick={saveEdit} className="flex-1 py-3 bg-indigo-600 text-white rounded-xl font-bold">Сохранить</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
                {deletingPaymentId && createPortal(
                    <div className="app-modal-portal fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-fade-in">
                        <div className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-xl">
                            <div className="w-12 h-12 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-full flex items-center justify-center mx-auto mb-4">{ICONS.Delete}</div>
                            <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-2">Отменить платеж?</h3>
                            <p className="text-center text-slate-500 dark:text-slate-400 mb-6 text-sm">Сумма вернется в долг, а статус платежа изменится на "Не оплачено".</p>
                            <div className="flex gap-3">
                                <button onClick={() => setDeletingPaymentId(null)} className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 rounded-xl font-medium text-slate-600 dark:text-slate-300">Нет</button>
                                <button onClick={confirmDelete} className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold">Да, отменить</button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
            </div>
        );
    };

    return (
        <>
        <div className="space-y-4 animate-fade-in pb-20" inert={!!selectedSale||showCommunicationHistory} aria-hidden={selectedSale||showCommunicationHistory ? true : undefined}>
            <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-700 pb-4 pt-2">
                <TopBarBack onClick={onBack} />
                <h2 className="flex-1 text-xl font-bold text-slate-800 dark:text-white truncate">{customer.name}</h2>
                {canWatchlist && <button type="button" onClick={() => setWatchlistOpen(true)} aria-label="В чёрный список" title="В чёрный список"
                    className="shrink-0 flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700">
                    <UserX size={18} aria-hidden="true" /><span className="hidden sm:inline">В ЧС</span>
                </button>}
            </div>
            {(showInstallmentsTab || showHistoryTab) && (
            <div className="flex border-b border-slate-200 dark:border-slate-700">
                <button onClick={() => setActiveTab('INFO')} className={`flex-1 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'INFO' ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 dark:text-slate-400'}`}>Информация</button>
                {showInstallmentsTab && (
                <button onClick={() => setActiveTab('INSTALLMENTS')} className={`flex-1 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'INSTALLMENTS' ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 dark:text-slate-400'}`}>Рассрочки</button>
                )}
                {showHistoryTab && (
                <button onClick={() => setActiveTab('HISTORY')} className={`flex-1 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === 'HISTORY' ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 dark:text-slate-400'}`}>История</button>
                )}
            </div>
            )}
            {activeTab === 'INFO' && (
                <div className="space-y-4 pt-2">
                    <div className="flex justify-center">
                        <div className="w-32 h-32 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden border-4 border-white dark:border-slate-800 shadow-lg">
                            {customer.photo ?
                                <img src={customer.photo} alt={customer.name} className="w-full h-full object-cover"/> :
                                <div className="w-full h-full flex items-center justify-center text-slate-400 text-4xl font-bold">{customer.name.charAt(0)}</div>
                            }
                        </div>
                    </div>
                    <div className="bg-white dark:bg-slate-800 rounded-xl p-5 shadow-sm border border-slate-100 dark:border-slate-700 space-y-4 relative">
                        {(onUpdateCustomer || onDeleteCustomer || onCreateTask) && (
                            <div className="absolute top-4 right-4 z-20">
                                <button onClick={(e) => {
                                    e.stopPropagation();
                                    setShowActionsMenu(!showActionsMenu);
                                }} className="p-2 bg-slate-50 dark:bg-slate-700 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors" title="Действия">
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                                        <circle cx="12" cy="6" r="2"/>
                                        <circle cx="12" cy="12" r="2"/>
                                        <circle cx="12" cy="18" r="2"/>
                                    </svg>
                                </button>
                                {showActionsMenu && (
                                    <>
                                        <div className="fixed inset-0 z-10" onClick={() => setShowActionsMenu(false)}/>
                                        <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-slate-100 dark:border-slate-700 py-1 z-20 animate-fade-in">
                                            {onUpdateCustomer && (!isEmployee || user?.permissions?.canEdit) && (
                                                <button onClick={() => {
                                                    setShowActionsMenu(false);
                                                    setShowEditModal(true);
                                                }} className="w-full px-4 py-2.5 text-left text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                                    <span className="text-indigo-600 dark:text-indigo-400">{ICONS.Edit}</span> Редактировать
                                                </button>
                                            )}
                                            {onCreateTask && (
                                                <button type="button" onClick={() => {
                                                    setShowActionsMenu(false);
                                                    onCreateTask({
                                                        title: `Связаться — ${customer.name}`,
                                                        note: customer.phone ? `Телефон: ${customer.phone}` : undefined,
                                                        customerId: customer.id,
                                                        customerName: customer.name,
                                                    });
                                                }} className="w-full px-4 py-2.5 text-left text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                                    <span className="text-indigo-600 dark:text-indigo-400">{ICONS.Tasks}</span>
                                                    <span>Создать задачу</span>
                                                </button>
                                            )}
                                            {/* 🔹 НОВОЕ: пункт "Документы" в меню действий */}
                                            <button onClick={() => {
                                                setShowActionsMenu(false);
                                                setShowDocumentsModal(true);
                                            }} className="w-full px-4 py-2.5 text-left text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                                <span className="text-slate-600 dark:text-slate-300">{ICONS.File}</span>
                                                <span>Документы</span>
                                                {customer.documents && customer.documents.length > 0 && (
                                                    <span className="ml-auto text-xs bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded-full font-medium">
                                                        {customer.documents.length}
                                                    </span>
                                                )}
                                            </button>
                                            {onUpdateCustomer && onDeleteCustomer && (!isEmployee || (user?.permissions?.canEdit && user?.permissions?.canDelete)) && (
                                                <div className="my-1 border-t border-slate-100 dark:border-slate-700"/>
                                            )}
                                            {onDeleteCustomer && (!isEmployee || user?.permissions?.canDelete) && (
                                                <button onClick={() => {
                                                    setShowActionsMenu(false);
                                                    handleDeleteRequest();
                                                }} className="w-full px-4 py-2.5 text-left text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 flex items-center gap-2">
                                                    <span>{ICONS.Delete}</span> Удалить
                                                </button>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                        <div>
                            <label className="block text-xs text-slate-400 uppercase">{(customer.extraPhones?.length || 0) > 0 ? 'Телефоны' : 'Телефон'}</label>
                            <CopyablePhone phone={customer.phone} className="text-lg font-medium text-slate-800 dark:text-white" />
                            {/* Основной и дополнительные номера копируются по нажатию. */}
                            {(customer.extraPhones || []).map((p, i) => (
                                <p key={i} className="mt-0.5 flex items-baseline gap-2 text-base font-medium text-slate-700 dark:text-slate-200">
                                    <CopyablePhone phone={p.phone} />
                                    {p.label && <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">{p.label}</span>}
                                </p>
                            ))}
                        </div>
                        {customer.address && (
                            <div>
                                <label className="text-xs text-slate-400 uppercase">Адрес</label>
                                <p className="text-base font-medium text-slate-800 dark:text-white">{customer.address}</p>
                            </div>
                        )}
                        {customer.birthDate && (
                            <div>
                                <label className="text-xs text-slate-400 uppercase">Дата рождения</label>
                                <p className="text-base font-medium text-slate-800 dark:text-white">
                                    {/* Из ISO в привычный вид. Возраст рядом: по дате рождения
                                        обычно и хотят узнать именно его. */}
                                    {new Date(customer.birthDate).toLocaleDateString('ru-RU')}
                                    {(() => {
                                        const born = new Date(customer.birthDate);
                                        const now = new Date();
                                        let age = now.getFullYear() - born.getFullYear();
                                        const m = now.getMonth() - born.getMonth();
                                        if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age--;
                                        return age >= 0 && age < 130
                                            ? <span className="text-slate-400 dark:text-slate-500 font-normal"> · {age} лет</span>
                                            : null;
                                    })()}
                                </p>
                            </div>
                        )}
                        {(customer.passportSeries || customer.passportNumber) && (
                            <div>
                                <label className="text-xs text-slate-400 uppercase flex items-center gap-1">Паспорт</label>
                                <p className="text-base font-medium text-slate-800 dark:text-white font-mono tracking-wider">
                                    {customer.passportSeries} {customer.passportNumber}
                                </p>
                                {customer.passportIssuedBy && (
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">{customer.passportIssuedBy}</p>
                                )}
                            </div>
                        )}
                        <div>
                            <label className="text-xs text-slate-400 uppercase">Рейтинг доверия</label>
                            <div className="flex items-center gap-2 mt-1">
                                <div className="flex-1 bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                                    <div className="bg-emerald-500 h-full" style={{width: `${customer.trustScore}%`}}></div>
                                </div>
                                <span className="text-sm font-bold dark:text-white">{customer.trustScore}%</span>
                            </div>
                        </div>
                        <div>
                            <label className="text-xs text-slate-400 uppercase">Заметки</label>
                            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">{customer.notes || 'Нет заметок'}</p>
                        </div>
                    </div>

                    {appSettings.whatsapp?.enabled && <section aria-label="Напоминания WhatsApp" aria-busy={reminderBusy} className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
                        <SheetToggle label="Напоминания WhatsApp" tone="indigo" size="sm"
                            description={customer.allowWhatsappNotification !== false ? 'Разрешены для этого клиента' : 'Отключены для этого клиента'}
                            checked={customer.allowWhatsappNotification !== false} disabled={!canChangeReminders || reminderBusy}
                            onChange={enabled => { void changeReminders(enabled); }} />
                    </section>}

                    {/* 🔹 Компактная ссылка на документы вместо полного списка */}
                    <button
                        onClick={() => setShowDocumentsModal(true)}
                        className="app-card customer-action-card w-full bg-white dark:bg-slate-800 rounded-2xl p-4 shadow-sm border border-slate-100 dark:border-slate-700 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                    >
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                                {ICONS.File}
                            </div>
                            <div className="text-left">
                                <p className="font-bold text-slate-800 dark:text-white">Документы</p>
                                <p className="text-xs text-slate-500 dark:text-slate-400">{customer.documents?.length || 0} файлов</p>
                            </div>
                        </div>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-slate-400">
                            <polyline points="9 18 15 12 9 6"/>
                        </svg>
                    </button>

                    {!user?.blocked&&(user?.role==='manager'||user?.role==='admin')&&!customer.id.startsWith('system_')&&<button type="button" disabled={!portalAllowed&&(isIOSApp()||!onOpenTariffs)} onClick={()=>portalAllowed?setShowPortal(true):onOpenTariffs?.()} className="app-card customer-action-card flex min-h-16 w-full items-center gap-3 rounded-2xl border border-slate-100 bg-white p-4 text-left shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-default dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300"><Link2 size={20} aria-hidden="true"/></span><span className="min-w-0 flex-1 text-sm font-semibold text-slate-800 dark:text-white">Кабинет клиента</span>{portalAllowed?<ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden="true"/>:<span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-primary-50 px-2 py-1 text-[10px] font-semibold text-primary-700 dark:bg-slate-700 dark:text-primary-300"><LockKeyhole size={12} aria-hidden="true"/>{portalLockedLabel}</span>}</button>}

                    {user?.role!=='investor'&&<section aria-label="История общения" className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
                      <button type="button" aria-label="История общения" onClick={()=>setShowCommunicationHistory(true)} className="flex min-h-16 w-full items-center gap-3 p-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-700">
                        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300"><History size={20} aria-hidden="true"/></span>
                        <span className="min-w-0 flex-1 text-sm font-semibold text-slate-800 dark:text-white">История общения</span><span className="text-xs tabular-nums text-slate-400">{communicationRecords.length}</span><ChevronRight size={18} className="text-slate-400" aria-hidden="true"/>
                      </button>
                      {onAddCustomerRecord&&<button type="button" onClick={()=>onAddCustomerRecord(customer.id)} className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-slate-100 px-4 py-3 text-sm font-semibold text-indigo-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-indigo-300 dark:hover:bg-slate-700"><MessageSquarePlus size={17} aria-hidden="true"/>Добавить запись</button>}
                    </section>}

                </div>
            )}
            {showPortal&&canManageCustomerPortal(user)&&<Suspense fallback={null}><CustomerPortalSheet key={(user?.id||'')+':'+customer.id} customer={customer} context={{sales,customers,appSettings,user,contractTemplatesAllowed}} onClose={()=>setShowPortal(false)}/></Suspense>}
            {activeTab === 'HISTORY' && (
                <div className="space-y-3 pt-2">
                    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4">
                        <div className="grid grid-cols-3 gap-2 text-center">
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Куплено на</p>
                                <p className="font-bold text-slate-800 dark:text-white">{formatCurrency(retailTotals.bought, appSettings.showCents)} ₽</p>
                            </div>
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Получено</p>
                                <p className="font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(retailTotals.received, appSettings.showCents)} ₽</p>
                            </div>
                            <div>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Долг</p>
                                <p className={`font-bold ${retailTotals.debt > 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                                    {formatCurrency(retailTotals.debt, appSettings.showCents)} ₽
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Незакрытые долги — отдельно и сверху: это то, ради чего в
                        историю чаще всего и заходят. */}
                    {customerRetail.filter(r => retailRemaining(r) > 0).map(r => (
                        <div key={`debt_${r.id}`} className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/50 rounded-2xl p-4 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <p className="font-bold text-amber-800 dark:text-amber-300 truncate">
                                    Долг {formatCurrency(retailRemaining(r), appSettings.showCents)} ₽
                                </p>
                                <p className="text-xs text-amber-700/80 dark:text-amber-400/80 truncate">
                                    {r.docNumber ? `Чек №${r.docNumber} · ` : ''}{formatDate(r.date)}
                                    {retailPaidAmount(r) > 0 ? ` · внесено ${formatCurrency(retailPaidAmount(r), appSettings.showCents)} ₽` : ''}
                                </p>
                            </div>
                            {onInitiateRetailPayment && !isEmployee && (
                                <button onClick={() => onInitiateRetailPayment(r)}
                                        className="shrink-0 px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold active:scale-95 transition-transform">
                                    Принять оплату
                                </button>
                            )}
                        </div>
                    ))}

                    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-700">
                        {retailTimeline.map(e => (
                            <div key={e.key} className="px-4 py-3 flex items-center gap-3">
                                <div className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-sm ${
                                    e.kind === 'BUY'
                                        ? 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400'
                                        : e.kind === 'RETURN' ? 'bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400'
                                        : 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400'
                                }`}>
                                    {e.kind === 'BUY' ? '🛒' : e.kind === 'RETURN' ? '↩' : '₽'}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="font-semibold text-slate-800 dark:text-white truncate">{e.title}</p>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                        {formatDate(e.date)}{e.subtitle ? ` · ${e.subtitle}` : ''}
                                    </p>
                                </div>
                                <p className={`font-bold shrink-0 ${e.kind === 'BUY' ? 'text-slate-800 dark:text-white' : e.kind === 'RETURN' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                    {e.kind === 'BUY' ? '' : e.kind === 'RETURN' ? '−' : '+'}{formatCurrency(e.amount, appSettings.showCents)} ₽
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {activeTab === 'INSTALLMENTS' && (
                <div className="space-y-3 pt-2">
                    {customerSales.length > 0 && <div role="group" aria-label="Отчёт по рассрочкам" className="grid grid-cols-1 gap-2 pb-1 min-[360px]:grid-cols-2">
                        <button type="button" aria-label="Посмотреть отчёт" onClick={() => setShowReportPreview(true)} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                            <FileText size={18} aria-hidden="true"/>Отчёт
                        </button>
                        <button type="button" aria-label="Отправить отчёт в WhatsApp" onClick={handleSendFullReport} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500">
                            <MessageCircle size={18} aria-hidden="true"/>В WhatsApp
                        </button>
                    </div>}
                    {customerSales.length === 0 && <div className="text-center py-10 text-slate-400">Нет активных рассрочек</div>}
                    {customerSales.map(sale => {
                        const investorName = getInvestorInfo(sale);
                        const isClosed = sale.status === 'COMPLETED' || sale.remainingAmount <= 0;
                        return (
                            <div key={sale.id} onClick={() => setSelectedSaleId(sale.id)} className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm active:bg-slate-50 dark:active:bg-slate-700 cursor-pointer">
                                <div className="flex justify-between items-start mb-2 gap-2">
                                    <h3 className="font-bold text-slate-800 dark:text-white min-w-0 truncate">{sale.productName}</h3>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <span className={`text-xs px-2 py-1 rounded-full ${isClosed ? 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' : installmentBadgeGradient}`}>
                                            {isClosed ? 'Закрыто' : 'Активно'}
                                        </span>
                                        {/* Печать и удаление — здесь же, чтобы не возвращаться
                                            на общий экран договоров ради одного действия. */}
                                        <SaleActionsMenu
                                            sale={sale}
                                            sales={sales}
                                            customer={customer}
                                            customers={customers}
                                            appSettings={appSettings}
                                            user={user}
                                            contractTemplatesAllowed={contractTemplatesAllowed}
                                            onAddToWatchlist={canWatchlist ? () => setWatchlistOpen(true) : undefined}
                                            onDeleteSale={onDeleteSale}
                                            onEditSale={onEditSale}
                                            onAddCustomerRecord={onAddCustomerRecord?()=>onAddCustomerRecord(customer.id,sale.id):undefined}
                                        />
                                    </div>
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">от {formatDate(sale.startDate)}</p>
                                {investorName && (
                                    <div className="mb-2">
                                        <span className="inline-block max-w-full break-words text-xs font-medium text-indigo-600 dark:text-indigo-400">{investorName}</span>
                                    </div>
                                )}
                                <div className="flex justify-between text-sm mt-3 pt-3 border-t border-slate-100 dark:border-slate-700">
                                    <span className="text-slate-500 dark:text-slate-400">Остаток:</span>
                                    <span className="font-bold text-slate-900 dark:text-white">
                                        {isClosed ? '0 ₽' : `${formatCurrency(sale.remainingAmount, appSettings.showCents)} ₽`}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
            {showEditModal && onUpdateCustomer && (
                <CustomerFormSheet customer={customer} onClose={() => setShowEditModal(false)} onUpdate={onUpdateCustomer}/>
            )}
            {/* 🔹 НОВОЕ: модалка документов */}
            {showDocumentsModal && onUpdateCustomer && (
                <CustomerDocumentsSheet
                    customer={customer}
                    onClose={() => setShowDocumentsModal(false)}
                    onUpdate={onUpdateCustomer}
                    isOnline={navigator.onLine}
                />
            )}
            {showDeleteModal && createPortal(
                <div className="app-modal-portal fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-fade-in">
                    <div className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-xl animate-scale-in">
                        <div className="w-14 h-14 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-full flex items-center justify-center mx-auto mb-4">{ICONS.Delete}</div>
                        <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-2">Удалить клиента?</h3>
                        <p className="text-center text-slate-500 dark:text-slate-400 mb-6 text-sm">Это действие нельзя отменить. Все данные клиента будут удалены безвозвратно.</p>
                        <div className="flex gap-3">
                            <button onClick={() => setShowDeleteModal(false)} className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition">Отмена</button>
                            <button onClick={confirmDeleteCustomer} className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition shadow-lg shadow-red-200 dark:shadow-red-900/30">Да, удалить</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {showBlockedDeleteModal && createPortal(
                <div className="app-modal-portal fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in" onClick={() => setShowBlockedDeleteModal(false)}>
                    <div className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-2xl animate-scale-in" onClick={e => e.stopPropagation()}>
                        <div className="w-16 h-16 bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
                            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="12" cy="12" r="10"/>
                                <line x1="12" y1="8" x2="12" y2="12"/>
                                <line x1="12" y1="16" x2="12.01" y2="16"/>
                            </svg>
                        </div>
                        <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-1">Невозможно удалить</h3>
                        <p className="text-center text-slate-500 dark:text-slate-400 mb-4 text-sm">У клиента <strong>{customer.name}</strong> есть активные договоры</p>
                        <div className="bg-slate-50 dark:bg-slate-900 rounded-xl p-4 mb-6 max-h-48 overflow-y-auto">
                            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 uppercase">Привязанные договоры ({sales.filter(s => s.customerId === customer.id).length})</p>
                            <ul className="space-y-2">
                                {sales.filter(s => s.customerId === customer.id).map(contract => (
                                    <li key={contract.id} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 px-3 py-2 rounded-lg border border-slate-100 dark:border-slate-700">
                                        <span className="text-slate-400 flex-shrink-0">
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                                <polyline points="14 2 14 8 20 8"/>
                                            </svg>
                                        </span>
                                        <span className="truncate">{contract.productName}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <p className="text-center text-slate-500 dark:text-slate-400 text-sm mb-6">Сначала удалите привязанные договоры.</p>
                        <div className="flex gap-3">
                            <button onClick={() => {
                                setShowBlockedDeleteModal(false);
                                setActiveTab('INSTALLMENTS');
                            }} className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors">Перейти к договорам</button>
                            <button onClick={() => setShowBlockedDeleteModal(false)} className="flex-1 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200 dark:shadow-indigo-900/30">Понятно</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>

        {/* Договор выезжает справа и уезжает обратно — тем же движением, что и
            остальные страницы. Держится до конца анимации ухода: состояние
            снимается в onClose, когда играть уже нечего. */}
        {selectedSale && (
            // Договор, открытый сразу (initialSaleId), — сам по себе страница:
            // «назад» с него возвращает туда, откуда пришли (окно на Главной,
            // «Договоры»), а не в список рассрочек клиента
            <SubPage onClose={() => setSelectedSaleId(null)} direct={initialSaleDirect && !!initialSaleId && selectedSale.id === initialSaleId}>
                {(close: () => void) => renderSale(selectedSale, initialSaleDirect && !!initialSaleId && selectedSale.id === initialSaleId ? onBack : close)}
            </SubPage>
        )}
        {showCommunicationHistory&&<SubPage onClose={()=>setShowCommunicationHistory(false)}>{(close:()=>void)=><Suspense fallback={null}><CustomerHistoryPage customer={customer} records={communicationRecords} user={user} onBack={close} onDelete={onDeleteCustomerRecord}/></Suspense>}</SubPage>}
        {showReportPreview && <GlassSheet title="Отчёт по рассрочкам" subtitle={customer.name}
            onClose={() => setShowReportPreview(false)} cancelLabel="Закрыть"
            footer={<button type="button" onClick={handleSendFullReport} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-700"><MessageCircle size={18} aria-hidden="true"/>Отправить в WhatsApp</button>}>
            <div className="whitespace-pre-wrap break-words rounded-2xl bg-white p-4 text-sm leading-relaxed text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                {fullReportText().split(/(\*[^*\n]+\*)/g).map((part, index) => part.startsWith('*') && part.endsWith('*') ? <strong key={index}>{part.slice(1, -1)}</strong> : <React.Fragment key={index}>{part}</React.Fragment>)}
            </div>
        </GlassSheet>}
        {watchlistOpen && user && canWatchlist && <Suspense fallback={null}><WatchlistQuickAddSheet userId={user.id} customerId={customer.id} onClose={() => setWatchlistOpen(false)} /></Suspense>}
        </>
    );
};

export default CustomerDetails;
