import type { Payment, Sale } from '../types';
import { dropExtraSlots as dropSlots, reconcileSalePaymentPlan as reconcile } from '../shared/salePlan.js';

// Один расчёт графика для приложения и подтверждённой отмены платежа на сервере.
export const dropExtraSlots: (sorted: Payment[], installments: number, totalDue: number) => Payment[] = dropSlots;
export const reconcileSalePaymentPlan: (sale: Sale) => Sale = reconcile;
