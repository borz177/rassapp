const {customerPortalPlanAllowed,canManageCustomerPortal}=require('../shared/customerPortalAccess.js');
// В проде переменные лежат в /var/www/env/rassapp.env; локально (Windows/dev) такого пути нет —
// в этом случае просто откатываемся к обычному поиску .env рядом с проектом (server/.env).
require('dotenv').config(
  require('fs').existsSync('/var/www/env/rassapp.env')
    ? { path: '/var/www/env/rassapp.env' }
    : {}
);
// FORCE TIMEZONE TO MOSCOW
process.env.TZ = 'Europe/Moscow';

console.log('Server Timezone:', new Date().toString());

const path = require('path');
const crypto = require('crypto');
const helmet = require('helmet');
const express = require('express');
const multer = require('multer');
const { Pool } = require('pg');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const axios = require('axios');
const { normalizePhone } = require('./phone-utils');
const { createWaTransport, waField } = require('./waTransport');
const { WA_DAY_SQL } = require('./waDates');
const { startWaHealth } = require('./waHealth');
const { createMoyNalog } = require('./moyNalog');
const { v4: uuidv4 } = require('uuid');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const fsPromises = fs.promises;
const sharp = require('sharp');

// 🔔 Push-уведомления на устройство (Web Push) — необязательная фича, и пакет, и ключи могут
// отсутствовать (например, сразу после деплоя нового кода до `npm install` на сервере).
// require() и настройка обёрнуты так, чтобы это НИКОГДА не роняло весь бэкенд — раньше
// отсутствующий пакет валил весь процесс на старте (MODULE_NOT_FOUND), из-за чего переставали
// работать вообще все эндпоинты, включая регистрацию/логин, до ручного npm install.
let webpush = null;
try {
  webpush = require('web-push');
} catch (e) {
  console.warn('⚠️ Пакет web-push не установлен (npm install в server/) — push-уведомления отключены');
}
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const PUSH_ENABLED = !!(webpush && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (PUSH_ENABLED) {
  webpush.setVapidDetails('mailto:support@rassrochka.pro', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
} else if (webpush) {
  console.warn('⚠️ VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY не заданы — push-уведомления отключены');
}
// Push на iPhone (нативное приложение) — через APNs, см. apns.js
const apns = require('./apns').createApns();


const app = express();


const compression = require('compression');
app.use(compression());
app.set('trust proxy', 1);


// 🔹 ТАЙМАУТЫ СЕРВЕРА (защита от зависших запросов)
const serverTimeout = 30000;
app.use((req, res, next) => {
  req.setTimeout(serverTimeout, () => {
    console.warn(`⏱️ Request timeout: ${req.method} ${req.url}`);
    if (!res.headersSent) {
      res.status(504).json({ error: 'Request timeout' });
    }
  });
  next();
});


// ✅ БЕЛЫЙ СПИСОК ТИПОВ ДАННЫХ (защита от инъекций)
const VALID_DATA_TYPES = ['customers', 'products', 'sales', 'expenses', 'accounts', 'investors', 'partnerships', 'suppliers', 'settings', 'tasks', 'stockMovements', 'retailSales', 'warehouses', 'customerRecords'];

// ✅ ХЕЛПЕР: Определение целевого пользователя для загрузки данных
const getTargetUserId = (user) => {
  // Сотрудники видят данные своего менеджера
  if (user.role === 'employee') {
    return user.managerId;
  }
  // Инвесторы, менеджеры и админы видят СВОИ данные
  return user.id;
};


// ✅ КОНФИГУРАЦИЯ ЛИМИТОВ ТАРИФОВ
// ai — распознавание паспорта, тарифы «Бизнес» и «Бизнес Pro». Работает через Яндекс
// Vision OCR (YANDEX_VISION_API_KEY): российский сервис, данные не уходят за
// рубеж (ч. 3 ст. 12 152-ФЗ), и с этого сервера он отвечает — зарубежные модели
// (OpenRouter, Google, Anthropic) с адреса в Москве отвечают 403.
const PLAN_LIMITS = {
  TRIAL:        { customerPortal: customerPortalPlanAllowed('TRIAL'), contracts: 1000,  investors: 1,  employees: 0,  whatsapp: false, ai: false,  suppliers: true, investorPools: true, notifications: true,  tasks: true , shop: true , contractTemplates: true , api: true  },
  // contractsCountAll — на «Старте» лимит на все договоры за всё время, а не только на
  // договоры в работе (как на «Стандарте»). Зеркало — src/contractLimit.ts.
  START:        { customerPortal: customerPortalPlanAllowed('START'), contracts: 100, contractsCountAll: true, investors: 1,  employees: 0,  whatsapp: false, ai: false, suppliers: false, investorPools: false, notifications: false, tasks: false , shop: false , contractTemplates: false, api: false },
  // whatsapp — встроенный способ; Green API тарифом не ограничен
  STANDARD:     { customerPortal: customerPortalPlanAllowed('STANDARD'), contracts: 500, investors: 5,  employees: 0,  whatsapp: false,  ai: false, suppliers: false, investorPools: false, notifications: true,  tasks: false , shop: false , contractTemplates: true , api: false },
  BUSINESS:     { customerPortal: customerPortalPlanAllowed('BUSINESS'), contracts: -1,  investors: -1, employees: -1, whatsapp: true,  ai: true,   suppliers: false, investorPools: false, notifications: true,  tasks: true  , shop: false , contractTemplates: true , api: true  },
  BUSINESS_PRO: { customerPortal: customerPortalPlanAllowed('BUSINESS_PRO'), contracts: -1,  investors: -1, employees: -1, whatsapp: true,  ai: true,   suppliers: true,  investorPools: true,  notifications: true,  tasks: true  , shop: true , contractTemplates: true , api: true  },
};


// 🔹 Фильтрация данных для сотрудника по allowed_investor_ids
// 🔥 По умолчанию сотрудник видит только СВОИ записи (createdByUserId === employeeId).
//    Если счёт/инвестор входит в fullAccessInvestorIds — сотрудник видит ВСЕ записи по нему.
// Чьи уведомления показываем.
// Менеджер и админ — только свой ящик.
// Сотрудник всегда видит адресованное лично ему (поручения), а события по общим данным
// менеджера — лишь если ему открыт полный доступ хотя бы к одному счёту или инвестору
// (галочка «Видит все данные по этому счёту», поле full_access_investor_ids).
// Без неё сотрудник ограничен своими записями, и показывать ему чужие платежи,
// расходы и договоры в колокольчике было бы шире, чем его доступ к самим данным.
const notificationAudience = async (user) => {
  const target = getTargetUserId(user);
  if (target === user.id) return [target];

  try {
    const res = await pool.query(
      `SELECT full_access_investor_ids FROM users WHERE id = $1`,
      [user.id]
    );
    const full = res.rows[0]?.full_access_investor_ids;
    const hasFullAccess = Array.isArray(full) && full.length > 0;
    return hasFullAccess ? [target, user.id] : [user.id];
  } catch (e) {
    // При сбое базы показываем только личные — безопаснее, чем открыть лишнее
    console.error('❌ notificationAudience error:', e);
    return [user.id];
  }
};

const filterDataForEmployee = (dataByType, allowedInvestorIds, fullAccessInvestorIds, employeeId, permissions) => {
    // 🛒 Магазин — отдельный раздел, а не часть доступа к счетам: продавцу за
    // прилавком незачем видеть закупочные цены и остатки, если его туда не
    // пускали. Право отсутствует у всех, кто заведён до появления магазина, —
    // и это верно: доступа у них не было.
    const shopAllowed = !!permissions?.canUseShop;
    if (!shopAllowed) {
        dataByType = { ...dataByType };
        SHOP_DATA_TYPES.forEach(type => { dataByType[type] = []; });
    }

    // 🔥 Если доступов нет вообще — возвращаем пустоту (безопасность)
    if (!allowedInvestorIds || allowedInvestorIds.length === 0) {
        return {
            ...dataByType,
            investors: [],
            accounts: [],
            sales: [],
            expenses: [],
            customers: [], // Сотрудник без прав не видит никого
            customerRecords: [],
            // Поручения приходят лично, поэтому доступны и без прав на инвесторов
            tasks: (dataByType.tasks || []).filter(t => t.assigneeId === employeeId)
        };
    }

    const filtered = { ...dataByType };

    // 0. Задачи: сотруднику видны только назначенные ему лично.
    // Личные задачи менеджера и поручения другим сотрудникам скрыты.
    filtered.tasks = (filtered.tasks || []).filter(t => t.assigneeId === employeeId);
    const hasMainAccess = allowedInvestorIds.includes('MAIN_ACCOUNT');
    const investorIds = allowedInvestorIds.filter(id => id !== 'MAIN_ACCOUNT');

    // 🔒 Полный доступ считаем только по тем пунктам, на которые есть базовый доступ
    const safeFullAccessIds = (fullAccessInvestorIds || []).filter(id => allowedInvestorIds.includes(id));
    const hasFullMainAccess = safeFullAccessIds.includes('MAIN_ACCOUNT');
    const fullAccessInvestorIdsSet = new Set(safeFullAccessIds.filter(id => id !== 'MAIN_ACCOUNT'));

    // 1. Инвесторы: только явно разрешенные
    filtered.investors = (filtered.investors || []).filter(inv => investorIds.includes(inv.id));

    // 🔒 Принадлежность счёта инвестору: и обычный счёт (ownerId), и общий пул
    // (poolMemberIds). Раньше проверялся только ownerId — а у пула его нет, участники
    // лежат в poolMemberIds. Из-за этого пул подпадал под условие «нет ownerId → основной
    // счёт», и сотрудник с доступом к участнику пула не видел ни сам пул, ни договоры
    // в нём, сколько бы прав ему ни выдали.
    const accountBelongsTo = (acc, ids) =>
        (acc.ownerId && ids.includes(acc.ownerId)) ||
        (acc.type === 'POOL' && (acc.poolMemberIds || []).some(id => ids.includes(id)));

    // Основным считаем счёт без владельца И не являющийся пулом.
    const isMainAccount = (acc) => acc.type === 'MAIN' || (!acc.ownerId && acc.type !== 'POOL');

    // 2. Счета: Основной (если есть доступ) ИЛИ счета разрешенных инвесторов / пулы с ними
    filtered.accounts = (filtered.accounts || []).filter(acc => {
        if (isMainAccount(acc) && hasMainAccess) return true;
        return accountBelongsTo(acc, investorIds);
    });

    // 2.1 Счета с полным доступом (видны ВСЕ записи, не только свои)
    const fullAccessAccountIds = new Set(
        filtered.accounts
            .filter(acc => {
                if (isMainAccount(acc) && hasFullMainAccess) return true;
                return accountBelongsTo(acc, [...fullAccessInvestorIdsSet]);
            })
            .map(acc => acc.id)
    );

    // 3. Продажи и расходы: СТРОГО по разрешенным счетам,
    //    и только свои — если по счёту не выдан полный доступ
    const allowedAccountIds = new Set(filtered.accounts.map(acc => acc.id));
    // Совместный договор (Sale.funding) относится ко всем своим счетам
    const recordAccounts = (record) =>
        [record.accountId, ...((record.funding || []).map(f => f && f.accountId))].filter(Boolean);
    const canSeeRecord = (record) => {
        const ids = recordAccounts(record);
        if (!ids.some(id => allowedAccountIds.has(id))) return false;
        if (ids.some(id => fullAccessAccountIds.has(id))) return true;
        return record.createdByUserId === employeeId;
    };
    filtered.sales = (filtered.sales || []).filter(canSeeRecord);
    filtered.expenses = (filtered.expenses || []).filter(canSeeRecord);

    // 4. 🔥 КЛИЕНТЫ: те, у кого есть продажи на разрешенных счетах, + клиенты, которых сотрудник
    // сам добавил (иначе только что созданный клиент без договора «пропадает» из списка).
    const allowedCustomerIds = new Set(filtered.sales.map(s => s.customerId));
    filtered.customers = (filtered.customers || []).filter(cust => allowedCustomerIds.has(cust.id) || cust.createdByUserId === employeeId);
    const visibleCustomers = new Set(filtered.customers.map(c=>c.id));
    const visibleSales = new Set(filtered.sales.map(s=>s.id));
    filtered.customerRecords = (filtered.customerRecords || []).filter(r=>visibleCustomers.has(r.customerId)&&(!r.saleId||visibleSales.has(r.saleId)));

    return filtered;
};

/**
 * 🔒 Проверка прав сотрудника при ЗАПИСИ данных.
 *
 * Права canCreate/canEdit/canDelete и список доступных счетов раньше существовали
 * только в интерфейсе: сервер их не смотрел вовсе, поэтому сотрудник без права
 * на удаление спокойно удалял записи прямым запросом к API, а имея id чужого
 * счёта — проводил по нему расходы, хотя сам этот счёт даже не видел.
 * Чтение фильтровалось (filterDataForEmployee), запись — нет.
 *
 * @returns {Promise<{ok: true} | {ok: false, status: number, body: object}>}
 */
// У части записей логический id одинаков во всех аккаунтах: основной склад у
// всех «main» — на этот id завязаны остатки товаров, движения без склада и права
// сотрудников. А id строки в data_items — общий первичный ключ на всю базу.
// Первый же аккаунт, сохранивший склад «main», занимал ключ за всех: у остальных
// сохранение молча не проходило, а в ответ приходил чужой склад. Поэтому такие
// записи храним под id с владельцем; в самих данных id остаётся «main», и клиент
// разницы не видит.
const OWNER_SCOPED_IDS = { warehouses: new Set(['main']) };
const storageIdFor = (type, id, ownerId) =>
  OWNER_SCOPED_IDS[type] && OWNER_SCOPED_IDS[type].has(id) ? `${id}:${ownerId}` : id;

const checkEmployeeWriteAccess = async ({ user, type, itemId, accountId, isDelete, item }) => {
  if (user.role !== 'employee') return { ok: true };
  // Настройки сотрудник правит свои собственные — сюда не относится.
  if (type === 'settings') return { ok: true };

  const res = await pool.query(
    'SELECT permissions, allowed_investor_ids, full_access_investor_ids FROM users WHERE id = $1',
    [user.id]
  );
  const row = res.rows[0];
  if (!row) return { ok: false, status: 403, body: { msg: 'Профиль сотрудника не найден' } };

  const perms = (typeof row.permissions === 'string' ? JSON.parse(row.permissions) : row.permissions) || {};

  // 1. Права на действие. Создание отличаем от правки по факту существования записи.
  if (isDelete) {
    if (!perms.canDelete) {
      return { ok: false, status: 403, body: { msg: 'Нет прав на удаление' } };
    }
  } else {
    // Существование ищем в своём аккаунте: чужая строка с тем же id не делает
    // нашу запись «правкой».
    const ownerId = getTargetUserId(user);
    const existing = await pool.query(
      'SELECT 1 FROM data_items WHERE id = $1 AND user_id = $2',
      [storageIdFor(type, itemId, ownerId), ownerId]
    );
    const isNew = existing.rowCount === 0;
    if (isNew && !perms.canCreate) {
      return { ok: false, status: 403, body: { msg: 'Нет прав на создание записей' } };
    }
    if (!isNew && !perms.canEdit) {
      return { ok: false, status: 403, body: { msg: 'Нет прав на изменение записей' } };
    }
  }

  // 1.5 Магазин: без права на раздел писать в него нельзя. Проверяем здесь же,
  //     а не только в интерфейсе — иначе запрет обходится прямым запросом к API.
  if (SHOP_DATA_TYPES.includes(type) && !perms.canUseShop) {
    return { ok: false, status: 403, body: { msg: 'Нет доступа к магазину и складу' } };
  }

  // 1.6 Склады: если сотруднику открыты только некоторые склады, движения по
  //     другим складам и сами карточки чужих складов ему писать нельзя. Пустой
  //     список — все склады. Как и в интерфейсе (employeeWarehouseScope в
  //     src/utils.ts), ограничение действует лишь при нескольких живых складах:
  //     иначе после архивации склада сотрудник остался бы без работы вовсе.
  const warehouseScope = Array.isArray(perms.allowedWarehouseIds) && perms.allowedWarehouseIds.length > 0
    ? perms.allowedWarehouseIds : null;
  if (warehouseScope && item && (type === 'stockMovements' || type === 'warehouses')) {
    const whRes = await pool.query(
      `SELECT data FROM data_items WHERE type = 'warehouses' AND user_id = $1`,
      [getTargetUserId(user)]
    );
    const live = whRes.rows.filter(r => !r.data?.isArchived).map(r => r.data);
    // Пока основным не назначен свой склад, в списке есть ещё один — подставной
    // «Основной», на котором лежит товар, заведённый до складов (listedWarehouses
    // в src/utils.ts). Он такой же склад, как остальные: без него первый же
    // новый склад отключал бы проверку прав.
    const liveCount = live.length + (live.some(w => w?.isMain || w?.id === 'main') ? 0 : 1);
    if (liveCount > 1) {
      const outside = (warehouseId) => !warehouseScope.includes(warehouseId || 'main');
      const denied = type === 'warehouses'
        ? outside(item.id)
        : outside(item.warehouseId) || (!!item.toWarehouseId && outside(item.toWarehouseId));
      if (denied) {
        return { ok: false, status: 403, body: { msg: 'Нет доступа к этому складу' } };
      }
    }
  }

  // 2. Область счетов: писать можно только по счетам, к которым выдан доступ.
  //    Сопоставление такое же, как при чтении, — с поддержкой пулов.
  if (accountId) {
    const allowedIds = parseAllowedInvestorIds(row.allowed_investor_ids);
    if (allowedIds.length === 0) {
      return { ok: false, status: 403, body: { msg: 'Нет доступа ни к одному счёту' } };
    }
    const hasMainAccess = allowedIds.includes('MAIN_ACCOUNT');
    const investorIds = allowedIds.filter(id => id !== 'MAIN_ACCOUNT');

    const accRes = await pool.query(
      `SELECT data FROM data_items WHERE type = 'accounts' AND data->>'id' = $1 LIMIT 1`,
      [accountId]
    );
    const acc = accRes.rows[0]?.data;
    if (!acc) return { ok: false, status: 403, body: { msg: 'Счёт не найден' } };

    const isMain = acc.type === 'MAIN' || (!acc.ownerId && acc.type !== 'POOL');
    const belongs = (acc.ownerId && investorIds.includes(acc.ownerId)) ||
      (acc.type === 'POOL' && (acc.poolMemberIds || []).some(id => investorIds.includes(id)));

    if (!((isMain && hasMainAccess) || belongs)) {
      return { ok: false, status: 403, body: { msg: 'Нет доступа к этому счёту' } };
    }
  }

  return { ok: true };
};

// 🔹 ХЕЛПЕР: Парсинг allowed_investor_ids (может быть строкой JSON или массивом)
const parseAllowedInvestorIds = (ids) => {
  if (!ids) return [];
  if (Array.isArray(ids)) return ids;
  if (typeof ids === 'string') {
    try {
      const parsed = JSON.parse(ids);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

// ✅ ХЕЛПЕР: Проверка платежа на дубликат
const checkPaymentDuplicate = async (saleData, amount, date, excludePaymentId = null) => {
  const paymentPlan = saleData.paymentPlan || [];
  const paymentDate = new Date(date);

  return paymentPlan.some(p => {
    // Пропускаем платеж, который обновляем (для edit-режима)
    if (excludePaymentId && p.id === excludePaymentId) return false;

    // Проверяем только реальные оплаченные платежи
    if (!p.isPaid || !p.isRealPayment) return false;

    // Сравниваем сумму с допуском 0.01
    const sameAmount = Math.abs((p.amount || 0) - amount) < 0.01;

    // Сравниваем даты по дням (игнорируем время)
    const pDate = new Date(p.date || p.actualDate);
    const sameDate =
      pDate.getDate() === paymentDate.getDate() &&
      pDate.getMonth() === paymentDate.getMonth() &&
      pDate.getFullYear() === paymentDate.getFullYear();

    return sameAmount && sameDate;
  });
};

const uploadDir = '/var/www/rassapp/server/uploads/documents';

// Картинки товаров лежат ОТДЕЛЬНО от документов клиентов и раздаются
// без токена. Иначе их невозможно показать: <img src> не шлёт заголовок
// x-auth-token, а маршрут /uploads/documents требует его и сверх того проверяет, что
// файл записан документом клиента — картинка товара там не числится никогда.
//
// Паспорт и договор — личные документы, их закрываем. Фото товара — витрина,
// её и показывают покупателю. Имя файла содержит случайный хвост, перебрать папку
// нельзя — express.static без списка файлов каталог не отдаёт.
const productImageDir = '/var/www/rassapp/server/uploads/products';
try { fs.mkdirSync(productImageDir, { recursive: true }); } catch (e) { console.error('mkdir products:', e); }
const upload = multer({
  // 🔹 Временное хранение в памяти для обработки
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedExts = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

    const ext = path.extname(file.originalname).toLowerCase();
    const isExtAllowed = allowedExts.includes(ext);
    const isMimeAllowed = allowedMimes.includes(file.mimetype);

    if (isExtAllowed && isMimeAllowed) {
      cb(null, true);
    } else {
      cb(new Error('Недопустимый формат. Разрешены: JPG, PNG, WEBP, PDF'));
    }
  }
});




// ✅ ХЕЛПЕР: Проверка прав доступа
const canAccessUserData = (currentUser, targetUserId) => {
  if (currentUser.role === 'admin') return true;
  if (currentUser.role === 'manager' && targetUserId === currentUser.id) return true;
  if (currentUser.role === 'employee' && targetUserId === currentUser.managerId) return true;
  if (currentUser.role === 'investor' && targetUserId === currentUser.id) return true;
  return false;
};

// ✅ Проверка доступа к платному модулю (например "suppliers" — модуль "Партнеры", тариф BUSINESS_PRO)
// Тариф действует только до даты окончания. Раньше проверки читали лишь subscription.plan,
// поэтому у не продлившего пользователя в базе навсегда оставался, например, BUSINESS —
// и все его возможности продолжали работать бесплатно. Теперь по истечении срока
// пользователь получает возможности START, пока не оплатит снова.
const EXPIRED_FALLBACK_PLAN = 'START';

const getEffectivePlan = (subscription) => {
  if (!subscription?.plan) return null;
  const expiresAt = subscription.expiresAt ? new Date(subscription.expiresAt) : null;
  if (expiresAt && !isNaN(expiresAt) && expiresAt < new Date()) return EXPIRED_FALLBACK_PLAN;
  return subscription.plan;
};

// Активна ли подписка. Админы и сотрудники не привязаны к собственному тарифу:
// сотрудник работает в данных менеджера, и его подписка проверяется по менеджеру.
const getSubscriptionState = async (userId) => {
  try {
    const res = await pool.query(`SELECT role, subscription FROM users WHERE id = $1`, [userId]);
    const row = res.rows[0];
    if (!row) return { expired: false };
    if (row.role === 'admin') return { expired: false };

    const sub = typeof row.subscription === 'string' ? JSON.parse(row.subscription) : row.subscription;
    if (!sub?.expiresAt) return { expired: false, plan: sub?.plan };

    const expiresAt = new Date(sub.expiresAt);
    if (isNaN(expiresAt)) return { expired: false, plan: sub.plan };
    return { expired: expiresAt < new Date(), plan: sub.plan, expiresAt: sub.expiresAt };
  } catch (e) {
    // При сбое базы не запираем пользователя — иначе временная ошибка остановит всю работу
    console.error('❌ getSubscriptionState error:', e);
    return { expired: false };
  }
};

const SUBSCRIPTION_EXPIRED_MESSAGE = {
  msg: 'Срок действия подписки истёк.',
  hint: 'Продлите тариф, чтобы снова пользоваться функциями своего плана.'
};

const FEATURE_DENIED_MESSAGES = {
  suppliers: { msg: 'Модуль «Партнеры» доступен только на тарифе Бизнес Pro.', hint: 'Оформите тариф Бизнес Pro для работы с поставщиками.' },
  investorPools: { msg: 'Общий инвестиционный пул доступен только на тарифе Бизнес Pro.', hint: 'Оформите тариф Бизнес Pro для распределения дохода между инвесторами в одном пуле.' },
  notifications: { msg: 'Уведомления доступны начиная с тарифа Стандарт.', hint: 'Оформите тариф Стандарт для доступа к уведомлениям о событиях.' },
  tasks: { msg: 'Задачи доступны на тарифах Бизнес и Бизнес Pro.', hint: 'Оформите тариф Бизнес для работы с задачами и поручениями сотрудникам.' },
  shop: { msg: 'Магазин и склад доступны только на тарифе Бизнес Pro.', hint: 'Оформите тариф Бизнес Pro для розничных продаж и учёта остатков.' },
  customerPortal: { msg: 'Кабинет клиента доступен начиная с тарифа Стандарт.', hint: 'Оформите тариф Стандарт для доступа к кабинету клиента.' },
  contractTemplates: { msg: 'Вторая форма договора доступна начиная с тарифа Стандарт.', hint: 'Оформите тариф Стандарт, чтобы печатать полный бланк договора.' },
  api: { msg: 'API доступно на тарифах Бизнес и Бизнес Pro.', hint: 'Оформите тариф Бизнес, чтобы подключить сайт, бота или 1С к своим данным.' },
};

// 🛒 Данные, принадлежащие модулю «Магазин и склад». Перечислены в одном месте:
// по этому списку и тариф проверяется, и доступ сотрудника — разойдись они,
// одна из проверок молча перестала бы работать.
const SHOP_DATA_TYPES = ['retailSales', 'stockMovements', 'warehouses'];
// 🔒 Лимит инвесторов по тарифу.
//
// Раньше он проверялся только при создании ЛОГИНА инвестора (/api/users/manage), то есть
// считал строки в users. Но инвестор без e-mail логина не получает и в users не попадает —
// он живёт только записью в data_items. Из-за этого на тарифе «Старт» с лимитом 1 можно
// было завести сколько угодно инвесторов, просто не заполняя почту.
//
// Считаем по data_items — это и есть настоящий список инвесторов.
//
// При понижении тарифа лишние инвесторы НЕ удаляются: данные и история расчётов должны
// остаться нетронутыми. Вместо этого те, что сверх лимита, блокируются до повышения тарифа.
// Кого оставить — определяем по created_at (порядок создания), а не по joinedDate: дату
// вступления пользователь может отредактировать и тем самым менять состав разрешённых.
const getInvestorLimitState = async (userId) => {
  const userResult = await pool.query(`SELECT role, subscription FROM users WHERE id = $1`, [userId]);
  // Во всех ранних возвратах поля те же, что и в основном: вызывающий код обращается
  // к lockedAccountIds напрямую, и undefined уронил бы сохранение данных.
  if (userResult.rows.length === 0) return { limit: -1, lockedIds: [], lockedAccountIds: [], plan: null };

  const user = userResult.rows[0];
  if (user.role === 'admin') return { limit: -1, lockedIds: [], lockedAccountIds: [], plan: 'ADMIN' };

  const subscription = typeof user.subscription === 'string'
    ? JSON.parse(user.subscription) : user.subscription;
  const plan = getEffectivePlan(subscription) || 'TRIAL';
  const limit = PLAN_LIMITS?.[plan]?.investors ?? -1;

  if (limit === -1) return { limit, lockedIds: [], lockedAccountIds: [], plan };

  const rows = await pool.query(
    `SELECT id FROM data_items WHERE user_id = $1 AND type = 'investors'
      ORDER BY created_at ASC, id ASC`,
    [userId]
  );
  const lockedIds = rows.rows.slice(limit).map(r => r.id);
  if (lockedIds.length === 0) return { limit, plan, lockedIds, lockedAccountIds: [] };

  // Счета заблокированных инвесторов закрываем вместе с ними — иначе деньги можно
  // продолжать проводить через счёт, просто не указывая инвестора.
  //
  // Общий пул закрываем ТОЛЬКО если заблокированы все его участники: у пула бывают
  // и разрешённые инвесторы, и они не должны страдать из-за соседа сверх лимита.
  const accRes = await pool.query(
    `SELECT data FROM data_items WHERE user_id = $1 AND type = 'accounts'`,
    [userId]
  );
  const locked = new Set(lockedIds);
  const lockedAccountIds = accRes.rows
    .map(r => r.data)
    .filter(acc => {
      if (!acc) return false;
      if (acc.type === 'POOL') {
        const members = acc.poolMemberIds || [];
        return members.length > 0 && members.every(id => locked.has(id));
      }
      return !!acc.ownerId && locked.has(acc.ownerId);
    })
    .map(acc => acc.id);

  return { limit, plan, lockedIds, lockedAccountIds };
};

const checkFeatureAccess = async (userId, featureKey) => {
  try {
    const userResult = await pool.query(`SELECT role, subscription FROM users WHERE id = $1`, [userId]);
    if (userResult.rows.length === 0) {
      return { allowed: false, msg: 'Пользователь не найден' };
    }
    const user = userResult.rows[0];
    if (user.role === 'admin' || user.role === 'employee') {
      return { allowed: true };
    }
    const subscription = typeof user.subscription === 'string'
      ? JSON.parse(user.subscription)
      : user.subscription;
    const effectivePlan = getEffectivePlan(subscription);
    const isExpired = effectivePlan !== subscription?.plan;
    const limits = PLAN_LIMITS?.[effectivePlan];
    if (!limits?.[featureKey] || featureKey === 'customerPortal' && !canManageCustomerPortal({role:user.role,subscription})) {
      // Истёкшей подписке объясняем причину прямо, а не предлагаем тариф, который уже был оплачен
      const denied = isExpired
        ? SUBSCRIPTION_EXPIRED_MESSAGE
        : (FEATURE_DENIED_MESSAGES[featureKey] || FEATURE_DENIED_MESSAGES.suppliers);
      return { allowed: false, ...denied };
    }
    return { allowed: true };
  } catch (e) {
    console.error('❌ checkFeatureAccess error:', e);
    return { allowed: false, msg: 'Ошибка проверки доступа' };
  }
};

// ✅ УВЕДОМЛЕНИЯ: дефолтные настройки + создание записи (с учётом тумблеров пользователя)
const NOTIFICATION_DEFAULT_SETTINGS = {
  enabled: true,
  events: {
    payment: true,
    newContract: true,
    contractClosed: true,
    expense: true,
    whatsappSent: true,
    adminBroadcast: true,
    supportMessage: true,
  },
};
const NOTIFICATION_EVENT_TOGGLE_KEYS = {
  PAYMENT: 'payment',
  NEW_CONTRACT: 'newContract',
  CONTRACT_CLOSED: 'contractClosed',
  EXPENSE: 'expense',
  WHATSAPP_SENT: 'whatsappSent',
  SUPPORT_MESSAGE: 'supportMessage',
  // Все события задач подчиняются одному тумблеру «Напоминания о задачах»
  TASK_DUE: 'taskDue',
  TASK_ASSIGNED: 'taskDue',
  TASK_DONE: 'taskDue',
};
// 🔔 Push на устройства нативных приложений (iPhone), с автоочисткой мёртвых токенов
const sendNativePushToUser = async (userId, title, body) => {
  if (!apns.enabled) return;
  try {
    const { rows } = await pool.query(
      `SELECT token, environment FROM native_push_tokens WHERE user_id = $1 AND platform = 'ios'`,
      [userId]
    );
    for (const row of rows) {
      const result = await apns.send(row.token, { title, body }, row.environment);
      if (result.gone) {
        await pool.query(`DELETE FROM native_push_tokens WHERE token = $1`, [row.token]);
      } else if (result.ok && result.environment !== row.environment) {
        await pool.query(`UPDATE native_push_tokens SET environment = $2 WHERE token = $1`, [row.token, result.environment]);
      }
    }
  } catch (e) {
    console.error('❌ sendNativePushToUser error:', e);
  }
};

// 🔔 Отправка Web Push всем подпискам пользователя (с автоочисткой протухших подписок)
// url — что открыть по нажатию (свой адрес приложения, например /app?open=ai); без него — главная
const sendPushToUser = async (userId, title, body, url = null) => {
  await sendNativePushToUser(userId, title, body);
  if (!PUSH_ENABLED) return;
  try {
    const subsResult = await pool.query(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1`,
      [userId]
    );
    // Только адрес внутри приложения: из данных уведомления не уводим на чужой сайт
    const safeUrl = typeof url === 'string' && /^\/(?!\/)/.test(url) ? url : undefined;
    const payload = JSON.stringify({ title, body, ...(safeUrl ? { url: safeUrl } : {}) });
    for (const sub of subsResult.rows) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload
        );
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
        } else {
          console.error('❌ web-push send error:', err.message);
        }
      }
    }
  } catch (e) {
    console.error('❌ sendPushToUser error:', e);
  }
};

const createNotification = async (userId, type, title, body, data = null) => {
  try {
    const settingsResult = await pool.query(
      `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'settings'`,
      [`settings_${userId}`, userId]
    );
    const notifSettings = settingsResult.rows[0]?.data?.notifications || NOTIFICATION_DEFAULT_SETTINGS;
    if (notifSettings.enabled === false) return;
    const eventKey = NOTIFICATION_EVENT_TOGGLE_KEYS[type];
    const waProblem = type === 'WHATSAPP_SENT' && ['wa_queue_result', 'wa_queue_connection'].includes(data?.reason);
    if (eventKey && notifSettings.events?.[eventKey] === false && !waProblem) return;

    const id = `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    await pool.query(
      `INSERT INTO notifications (id, user_id, type, title, body, data) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, userId, type, title, body, data ? JSON.stringify(data) : null]
    );

    if (notifSettings.pushEnabled !== false) {
      await sendPushToUser(userId, title, body, data?.url || null);
    }
  } catch (e) {
    console.error('❌ createNotification error:', e);
  }
};

// 📣 Рассылки администратора.
// Видит рассылку тот, кто был зарегистрирован на момент отправки: новому
// пользователю вся прошлая история (устаревшие объявления) приходила
// непрочитанной. Условие подставляется в запросы к broadcast_messages.
const broadcastSinceSql = (userParam) =>
  `created_at >= COALESCE((SELECT created_at FROM users WHERE id = ${userParam}), '-infinity'::timestamp)`;

// Выключен ли у пользователя тумблер «Уведомления → От администратора».
// Раньше тумблер был, но ни на что не влиял.
const broadcastsMuted = async (userId) => {
  const r = await pool.query(
    `SELECT data->'notifications' AS n FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'settings'`,
    [`settings_${userId}`, userId]
  );
  const n = r.rows[0]?.n;
  return !!n && (n.enabled === false || n.events?.adminBroadcast === false);
};

// Push о рассылке — тем, у кого есть подписка на push и не выключены уведомления
// от администратора. Идёт в фоне: ответ администратору не ждёт сотни отправок.
const pushBroadcast = async (title, message, targetRole) => {
  try {
    const { rows } = await pool.query(`
      SELECT u.id, s.data->'notifications' AS n FROM users u
      LEFT JOIN data_items s ON s.id = 'settings_' || u.id AND s.user_id = u.id AND s.type = 'settings'
      WHERE u.role <> 'admin' AND ($1::text IS NULL OR u.role = $1)
        AND (EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = u.id)
          OR EXISTS (SELECT 1 FROM native_push_tokens t WHERE t.user_id = u.id))
    `, [targetRole || null]);
    const body = message.length > 180 ? `${message.slice(0, 177)}…` : message;
    let sent = 0;
    for (const { id, n } of rows) {
      if (n && (n.enabled === false || n.events?.adminBroadcast === false || n.pushEnabled === false)) continue;
      await sendPushToUser(id, title, body);
      sent++;
    }
    console.log(`📣 Рассылка «${title}»: push отправлен ${sent} пользователям`);
  } catch (e) {
    console.error('❌ pushBroadcast error:', e);
  }
};

// 🔔 Уведомить ВСЕХ админов о новом сообщении от пользователя в техподдержку
// (каждый админ сам решает, получать ли это, через свой тумблер "Сообщения от пользователей").
const notifyAdminsOfSupportMessage = async (fromUserId, title, body, data) => {
  try {
    const admins = await pool.query(`SELECT id FROM users WHERE role = 'admin'`);
    for (const admin of admins.rows) {
      if (admin.id === fromUserId) continue; // на случай если сообщение оставил сам админ
      await createNotification(admin.id, 'SUPPORT_MESSAGE', title, body, data);
    }
  } catch (e) {
    console.error('❌ notifyAdminsOfSupportMessage error:', e);
  }
};

// ✅ ПРОДАКШЕН-ВЕРСИЯ: checkContractLimit
const checkContractLimit = async (userId, action = 'create', itemData = null) => {
  try {
    // 1. Получаем пользователя
    const userResult = await pool.query(
      `SELECT id, role, subscription FROM users WHERE id = $1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      return { allowed: false, msg: 'Пользователь не найден' };
    }

    const user = userResult.rows[0];

    // 2. Админы и сотрудники — без ограничений
    if (user.role === 'admin' || user.role === 'employee') {
      return { allowed: true };
    }

    // 3. Парсим подписку
    const subscription = typeof user.subscription === 'string'
      ? JSON.parse(user.subscription)
      : user.subscription;

    if (!subscription?.plan) {
      return { allowed: false, msg: 'Нет активной подписки' };
    }

    // 🔹 Безопасное получение лимитов (защита от undefined).
    // По истечении подписки действуют лимиты START, а не последнего оплаченного тарифа.
    const effectivePlan = getEffectivePlan(subscription);
    const limits = PLAN_LIMITS?.[effectivePlan];
    if (!limits || typeof limits.contracts !== 'number') {
      console.error(`⚠️ Invalid plan limits for plan: ${effectivePlan}`);
      return { allowed: false, msg: 'Ошибка конфигурации тарифа' };
    }

    // 4. Безлимитные тарифы
    if (limits.contracts === -1) {
      return { allowed: true };
    }

    // 5. 🔥 РАЗНАЯ ЛОГИКА ДЛЯ РАЗНЫХ ДЕЙСТВИЙ

    // ✅ УДАЛЕНИЕ: всегда разрешено
    if (action === 'delete') {
      return { allowed: true };
    }

    // ✅ ОБНОВЛЕНИЕ существующего
    if (action === 'update' && itemData?.id) {
      const exists = await pool.query(
        `SELECT 1 FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'sales'`,
        [itemData.id, userId]
      );
      if (exists.rows.length > 0) {
        return { allowed: true };
      }
      // Если не существует — считаем как создание
    }

    // 🔥 СОЗДАНИЕ нового: строгая проверка
    if (action === 'create') {
      // Служебные приходы (пополнение, прочий приход) — тоже записи sales, но не договоры
      const countResult = await pool.query(
        limits.contractsCountAll
          ? `SELECT COUNT(*) as count FROM data_items
             WHERE user_id = $1 AND type = 'sales'
             AND COALESCE(data->>'status', '') <> 'DELETED'
             AND COALESCE(data->>'customerId', '') NOT LIKE 'system_%'
             AND id NOT LIKE 'inc_%'`
          : `SELECT COUNT(*) as count FROM data_items
             WHERE user_id = $1 AND type = 'sales'
             AND (data->>'status' = 'ACTIVE' OR data->>'status' = 'DRAFT')`,
        [userId]
      );

      // 🔹 Безопасное парсинг числа
      const currentCount = parseInt(countResult.rows[0]?.count || '0', 10);

      if (currentCount >= limits.contracts) {
        // 🔹 Логируем попытку превышения для аналитики
        const expired = effectivePlan !== subscription.plan;
        console.log(`🚫 LIMIT_HIT: user=${userId}, plan=${effectivePlan}${expired ? ` (истёк ${subscription.plan})` : ''}, count=${currentCount}, limit=${limits.contracts}`);

        return {
          allowed: false,
          msg: expired
            ? `Срок действия подписки истёк, действует лимит тарифа "${effectivePlan}". Максимум: ${limits.contracts}.`
            : limits.contractsCountAll
              ? `На тарифе «Старт» доступно ${limits.contracts} договоров. У вас уже ${currentCount}.`
              : `Превышен лимит договоров для тарифа "${subscription.plan}". Максимум: ${limits.contracts}.`,
          details: { current: currentCount, limit: limits.contracts },
          hint: expired
            ? 'Продлите подписку, чтобы снова оформлять договоры без ограничений.'
            : limits.contractsCountAll
              ? 'Перейдите на «Стандарт» — там ограничены только договоры в работе, а закрытые не считаются.'
              : 'Удалите ненужные договоры или оформите подписку выше.'
        };
      }
    }

    return { allowed: true };

  } catch (err) {
    // 🔐 ПРОДАКШЕН: логируем в мониторинг, но не блокируем пользователя
    console.error('❌ checkContractLimit DB error:', {
      userId,
      action,
      error: err.message,
      stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });

    // 🔹 Опционально: отправить алерт в Sentry/Telegram
    // if (process.env.SENTRY_DSN) { Sentry.captureException(err); }

    // Fail-safe: разрешаем при ошибке БД, но с предупреждением в ответе
    return {
      allowed: true,
      warning: 'Временная ошибка проверки. Если проблема повторится — обратитесь в поддержку.'
    };
  }
};



// 🔹 Раньше один и тот же лимитер (5 запросов/15 мин) висел сразу на send-code, register
// и reset-password — то есть делил ОДИН общий счётчик на все три. Обычный сценарий
// регистрации (запросить код → код не пришёл/устарел → переотправить → пару раз ошибиться
// при вводе) легко съедал весь лимит за пару минут, и пользователь упирался в 429 без
// возможности вообще завершить регистрацию. Плюс тело ответа лимитера отдавало { error: ... },
// а фронтенд везде читает { msg: ... } — из-за этого вместо "Слишком много попыток" человек
// видел безликую "Ошибка регистрации" и не понимал, в чём дело.
// Теперь у каждого шага свой счётчик и разумный запас на опечатки/повторную отправку кода.
const makeAuthLimiter = (max) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  message: { msg: 'Слишком много попыток. Попробуйте снова через 15 минут.' },
  standardHeaders: true,
  legacyHeaders: false,
});
const sendCodeLimiter = makeAuthLimiter(8);
const registerLimiter = makeAuthLimiter(10);
const resetPasswordLimiter = makeAuthLimiter(10);



const compressImage = async (inputBuffer, mimetype, maxWidth = 1920, quality = 80) => {
  try {
    const image = sharp(inputBuffer);
    const metadata = await image.metadata();

    // 🔹 Если изображение шире maxWidth — ресайзим
    let pipeline = image;
    if (metadata.width && metadata.width > maxWidth) {
      pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
    }

    // 🔹 Конвертируем в JPEG для максимальной совместимости
    // (можно оставить оригинальный формат, если нужно)
    const outputBuffer = await pipeline
      .jpeg({ quality, progressive: true }) // 👈 меняйте quality: 60-90
      .toBuffer();

    return {
      buffer: outputBuffer,
      ext: '.jpg',
      mimetype: 'image/jpeg'
    };
  } catch (err) {
    console.error('❌ Compression error:', err);
    // 🔹 Фолбэк: возвращаем оригинал, если сжатие не удалось
    return { buffer: inputBuffer, ext: path.extname(inputBuffer), mimetype };
  }
};


// Middleware
// capacitor://localhost — адрес iOS-приложения: интерфейс лежит внутри него,
// а данные оно берёт отсюда, то есть с другого источника.
const IOS_APP_ORIGIN = 'capacitor://localhost';
app.use(cors({
  origin: [...(process.env.ALLOWED_ORIGINS?.split(',') || ['https://rassrochka.pro']), IOS_APP_ORIGIN],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token', 'x-api-key', 'x-ai-eval', 'x-watchlist-admin', 'If-None-Match'],
  // Иначе iOS-приложение (другой origin) не увидит продлённый токен
  exposedHeaders: ['x-renewed-token', 'ETag']
}));




// ✅ Файлы для скачивания (APK/EXE) отдаются отсюда, а не из public/downloads.
// Раньше они лежали в public/, которую Vite бандлит в dist/, а Capacitor копирует
// в саму Android-сборку — из-за этого APK на каждом релизе упаковывал сам себя
// (и все предыдущие версии) как «веб-ресурс», раздуваясь без предела. Эта папка
// вне пайплайна Vite/Capacitor — сборки её больше не увидят.
app.use('/downloads', express.static(path.join(__dirname, 'downloads'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    } else if (filePath.endsWith('.exe')) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    }
  }
}));

app.use('/api/customer-portal/public',express.json({limit:'4kb'}),(err,req,res,next)=>{if(err)return res.status(err.type==='entity.too.large'?413:400).json({error:'Проверьте персональную ссылку.'});next();});
app.use(express.json({
  limit: '15mb',
  type: (req) => {
    if (req.url.startsWith('/api/payment/webhook')) return false;
    if (req.url.startsWith('/api/upload-image')) return false;
    if (req.url.startsWith('/api/upload')) return false;
    if (req.url.startsWith('/api/integrations/whatsapp/webhook')) return false;
    // Обмен токенов по стандарту приходит формой (application/x-www-form-urlencoded),
    // а этот разборщик пытается читать как JSON любое тело и отвечает 400 ещё до
    // маршрута. Тело этого адреса разбирает сам маршрут — см. api/oauthRoutes.js.
    if (req.url.startsWith('/api/oauth/token')) return false;
    if (req.url.startsWith('/api/contract-templates/recognize')) return false;
    if (req.url.startsWith('/api/contract-signing/public')) return false;
    if (req.url.startsWith('/api/contract-signing/') && req.is('multipart/form-data')) return false;
    if (req.url === '/api/admin/watchlist/archives' && req.is('multipart/form-data')) return false;
    return true;
  }
}));


// ✅ Helmet — безопасность заголовков
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      // blob: — документы клиентов больше не отдаются по прямой ссылке, клиент качает их
      // с токеном и показывает через URL.createObjectURL(). Без blob: в этой директиве
      // браузер блокирует такую картинку молча, в консоли остаётся только ошибка CSP.
      imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
      connectSrc: ["'self'", 'https://api.yookassa.ru', 'https://api.green-api.com'],
      frameSrc: ["'self'", 'https://yoomoney.ru','blob:'],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: []
    },
  },
  xFrameOptions: { action: 'sameorigin' },
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  permissionsPolicy: {
    camera: [],
    microphone: [],
    geolocation: []
  }
}));


// Logging Middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// ✅ RATE LIMITING для защиты от подбора пароля
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 минут
  max: 10, // 5 попыток
  message: { error: 'Слишком много попыток входа, попробуйте позже' },
  standardHeaders: true,
  legacyHeaders: false,
});

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('❌ JWT_SECRET not set or too weak!');
  process.exit(1); // Остановить сервер в продакшене
}

// Nodemailer Transporter
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: process.env.SMTP_PORT || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

const poolTransactions = require('./pools/transactions').createPoolTransactions(new Pool({
  connectionString: process.env.DATABASE_URL || undefined,
}));
const pool = poolTransactions.db;
const { settleInvestorCash } = require('./investorCash');
const cashDeps = {pool, getSubscriptionState, getInvestorLimitState};
let settlingCash = false;
setInterval(async () => {
  if (settlingCash) return;
  settlingCash = true;
  try { await settleInvestorCash(cashDeps); }
  catch (error) { console.error('Проверка реинвестирования', error.code || error.message); }
  finally { settlingCash = false; }
}, 60000).unref();
const poolAccountingService = require('./pools/service').createPoolService({ pool, checkFeatureAccess, getSubscriptionState, getInvestorLimitState });

// Force Postgres Session Timezone
pool.on('connect', (client) => {
  client.query("SET TIME ZONE 'Europe/Moscow'", (err) => {
    if(err) console.error("Error setting DB timezone", err);
  });
});

// Initialize Database Tables
const initDB = async () => {
  try {
    // === ОСНОВНЫЕ ТАБЛИЦЫ ===

    // Users Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'manager',
        manager_id TEXT,
        permissions JSONB,
        allowed_investor_ids JSONB,
        phone TEXT,
        subscription JSONB,
        whatsapp_settings JSONB,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Ensure subscription column exists (Migration for existing DBs)
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='subscription') THEN
          ALTER TABLE users ADD COLUMN subscription JSONB;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='whatsapp_settings') THEN
          ALTER TABLE users ADD COLUMN whatsapp_settings JSONB;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='api_key') THEN
          ALTER TABLE users ADD COLUMN api_key TEXT UNIQUE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='full_access_investor_ids') THEN
          ALTER TABLE users ADD COLUMN full_access_investor_ids JSONB;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='blocked') THEN
          ALTER TABLE users ADD COLUMN blocked BOOLEAN DEFAULT FALSE;
        END IF;
        -- 💰 Процент от прибыли для сотрудника (мотивация).
        -- profit_base — от чего считается: договоры, которые он оформил (CONTRACTS),
        -- платежи, которые он принял (PAYMENTS), или вся прибыль менеджера (ALL).
        -- profit_reduces_manager — уменьшать ли прибыль менеджера сразу при начислении
        -- или только когда зарплата фактически выплачена.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='profit_percentage') THEN
          ALTER TABLE users ADD COLUMN profit_percentage NUMERIC;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='profit_base') THEN
          ALTER TABLE users ADD COLUMN profit_base TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='profit_reduces_manager') THEN
          ALTER TABLE users ADD COLUMN profit_reduces_manager BOOLEAN DEFAULT TRUE;
        END IF;
        -- Из чьей прибыли платится премия: MANAGER (доля менеджера) или SHARED (общее дело)
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='profit_source') THEN
          ALTER TABLE users ADD COLUMN profit_source TEXT;
        END IF;
        -- С какой даты начисляется премия (платежи раньше неё не учитываются)
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='profit_since') THEN
          ALTER TABLE users ADD COLUMN profit_since DATE;
        END IF;
        -- 🤝 Бизнес-партнёрство: процент с оплат приведённых клиентов.
        -- Отдельно от реферальной программы (та даёт дни и срабатывает один раз
        -- за клиента) — здесь начисление идёт с КАЖДОЙ оплаты.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='partner_percent') THEN
          ALTER TABLE users ADD COLUMN partner_percent NUMERIC(5,2);
        END IF;
        -- С какой даты начисляем. Без неё включение партнёрства сегодня создало бы
        -- долг за всю прошлую историю клиентов.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='partner_since') THEN
          ALTER TABLE users ADD COLUMN partner_since TIMESTAMP;
        END IF;
        -- Сколько месяцев с РЕГИСТРАЦИИ клиента действует процент.
        -- NULL — бессрочно. Считаем от регистрации, а не от платежа: иначе срок
        -- обнулялся бы с каждым продлением и никогда не заканчивался.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='partner_term_months') THEN
          ALTER TABLE users ADD COLUMN partner_term_months INTEGER;
        END IF;
        -- 🎁 Реферальная программа
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='referral_code') THEN
          ALTER TABLE users ADD COLUMN referral_code TEXT UNIQUE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='referred_by') THEN
          ALTER TABLE users ADD COLUMN referred_by TEXT;
        END IF;
        -- Награда выдаётся ОДИН раз за приглашённого — при его первой оплате.
        -- Без этого флага повторные платежи начисляли бы рефереру дни снова и снова.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='referral_rewarded_at') THEN
          ALTER TABLE users ADD COLUMN referral_rewarded_at TIMESTAMP;
        END IF;
        -- referral_rewarded_at = «обработано» (в т.ч. отказ при самоприглашении),
        -- а этот флаг = награда действительно начислена. Считать статистику надо по нему.
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='referral_reward_granted') THEN
          ALTER TABLE users ADD COLUMN referral_reward_granted BOOLEAN DEFAULT FALSE;
        END IF;
        -- Когда пригласивший в последний раз видел поздравление о начислении
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='referral_seen_at') THEN
          ALTER TABLE users ADD COLUMN referral_seen_at TIMESTAMP;
        END IF;
      END $$;
    `);

    // Код нужен всем существующим пользователям, иначе они не смогут никого пригласить
    await pool.query(`
      UPDATE users SET referral_code = UPPER(SUBSTRING(MD5(id || 'finuchet-ref') FROM 1 FOR 8))
       WHERE referral_code IS NULL
    `);

    // Data Items Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS data_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);



// 🔹 B-tree индексы для точных совпадений (ещё быстрее для простых запросов)
await pool.query(`
  CREATE INDEX IF NOT EXISTS idx_data_items_data_user_id_btree 
  ON data_items ((data->>'userId'))
`);

await pool.query(`
  CREATE INDEX IF NOT EXISTS idx_data_items_data_owner_id_btree 
  ON data_items ((data->>'ownerId'))
`);

await pool.query(`
  CREATE INDEX IF NOT EXISTS idx_data_items_data_account_id_btree 
  ON data_items ((data->>'accountId'))
`);

    // Verification Codes Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS verification_codes (
        email TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        attempts INTEGER DEFAULT 0
      );
    `);
    await require('./profileSecurity').ensureProfileSecurityTable(pool);

    // Indexes
    // Indexes
await pool.query(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower 
  ON users (LOWER(email))
`);

// 🔹 Обычные индексы для производительности
await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_manager_id ON users(manager_id);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_data_items_user_id ON data_items(user_id);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_data_items_type ON data_items(type);`);

    // === ТАБЛИЦЫ ТЕХПОДДЕРЖКИ ===

// Тикеты поддержки
await pool.query(`
  CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT DEFAULT 'OPEN',
    priority TEXT DEFAULT 'NORMAL',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMP,
    assigned_admin_id TEXT
  );
`);

// Сообщения тикетов
await pool.query(`
  CREATE TABLE IF NOT EXISTS support_messages (
    id TEXT PRIMARY KEY,
    ticket_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    message TEXT NOT NULL,
    is_from_user BOOLEAN DEFAULT TRUE,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES support_tickets(id)
  );
`);

await require('./support/attachments').ensureSupportAttachments(pool);

// Массовые уведомления (broadcast)
await pool.query(`
  CREATE TABLE IF NOT EXISTS broadcast_messages (
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    target_role TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    read_by_users JSONB DEFAULT '[]'
  );
`);

// Индексы для производительности
await pool.query(`CREATE INDEX IF NOT EXISTS idx_support_tickets_user_id ON support_tickets(user_id);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_support_messages_ticket_id ON support_messages(ticket_id);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_support_messages_is_read ON support_messages(is_read);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_broadcast_messages_is_active ON broadcast_messages(is_active);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_broadcast_messages_target_role ON broadcast_messages(target_role);`);

// Уведомления (события: платёж, договор, расход, whatsapp и т.д.)
await pool.query(`
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    data JSONB,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);`);
await pool.query(`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_archived ON notifications(user_id, is_archived);`);

// Push-подписки устройств (Web Push)
await pool.query(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);`);

// Токены устройств нативных приложений (пока — iPhone через APNs). Веб-push сюда
// не подходит: у него другая подписка (endpoint + ключи), у APNs — один токен.
// environment — в какой среде APNs токен сработал (production / sandbox), см. apns.js
// Сколько раз за день аккаунт распознавал паспорт — дневной лимит (PASSPORT_DAILY_LIMIT)
await pool.query(`
  CREATE TABLE IF NOT EXISTS ai_usage (
    user_id TEXT NOT NULL,
    day DATE NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  );
`);

await pool.query(`
  CREATE TABLE IF NOT EXISTS native_push_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    environment TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_native_push_tokens_user_id ON native_push_tokens(user_id);`);

// === ЖУРНАЛ ДЕЙСТВИЙ АДМИНА ===
await pool.query(`
  CREATE TABLE IF NOT EXISTS admin_audit_log (
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_user_id TEXT,
    details JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at ON admin_audit_log(created_at DESC);`);
await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_audit_log_target_user_id ON admin_audit_log(target_user_id);`);

// === РЕЗЕРВНОЕ КОПИРОВАНИЕ НА ПОЧТУ ===
// Отдельная таблица, а не поле в settings: клиент сохраняет настройки целиком
// (PUT со всем объектом AppSettings) и затирал бы служебные отметки планировщика —
// next_run_at/last_run_at. Из-за этого копия либо ушла бы повторно, либо не ушла вовсе.
await pool.query(`
  -- 💳 Журнал оплат подписки. Раньше нигде не сохранялся: вебхук продлевал
  -- подписку и забывал платёж. Без журнала нельзя ни посчитать долю партнёра,
  -- ни свести выручку, ни разобрать спорную оплату.
  -- id — идентификатор платежа ЮKassa: вебхук может прийти дважды, и первичный
  -- ключ по нему делает повторную запись невозможной.
  CREATE TABLE IF NOT EXISTS subscription_payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL,
    plan TEXT NOT NULL,
    months INTEGER NOT NULL,
    paid_at TIMESTAMP NOT NULL DEFAULT NOW(),
    refunded_at TIMESTAMP,
    -- Чек НПД выписывается в «Мой налог» вручную; сюда кладём его номер и ссылку,
    -- чтобы отправить человеку и не искать потом, за что был перевод.
    receipt_number TEXT,
    receipt_url TEXT
  );

  -- 🤝 Начисления партнёру. Процент и срок КОПИРУЮТСЯ в строку начисления, а не
  -- берутся из настроек партнёра при показе: иначе изменение процента переписало
  -- бы задним числом всю историю, включая уже выплаченное.
  -- payment_id UNIQUE — на один платёж не больше одного начисления.
  CREATE TABLE IF NOT EXISTS partner_commissions (
    id TEXT PRIMARY KEY,
    partner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payment_id TEXT NOT NULL UNIQUE REFERENCES subscription_payments(id) ON DELETE CASCADE,
    base_amount NUMERIC(12,2) NOT NULL,
    percent NUMERIC(5,2) NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    status TEXT NOT NULL DEFAULT 'accrued',
    payout_id TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  );

  -- 💸 Выплаты партнёру. receipt — номер чека самозанятого: единственное
  -- подтверждение, что перевод был за услугу, а не подарок.
  CREATE TABLE IF NOT EXISTS partner_payouts (
    id TEXT PRIMARY KEY,
    partner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL,
    method TEXT,
    receipt TEXT,
    note TEXT,
    created_by TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  );

  -- 📨 Заявка партнёра на вывод. Отдельно от partner_payouts: там факт перевода,
  -- здесь просьба о нём. Смешать их в одной таблице значило бы либо считать
  -- непереведённые деньги выплаченными, либо потерять историю отказов.
  CREATE TABLE IF NOT EXISTS partner_payout_requests (
    id TEXT PRIMARY KEY,
    partner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL,
    method TEXT,
    details TEXT,
    comment TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    payout_id TEXT,
    reject_reason TEXT,
    reviewed_by TEXT,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS backup_settings (
    user_id TEXT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    frequency TEXT NOT NULL DEFAULT 'MONTHLY',
    extra_email TEXT,
    extra_email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    extra_email_pending TEXT,
    extra_email_code TEXT,
    extra_email_code_expires TIMESTAMP,
    next_run_at TIMESTAMP,
    last_run_at TIMESTAMP,
    last_status TEXT,
    last_error TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`);
// Планировщик каждые 15 минут выбирает «кому пора» — без индекса это seq scan
// по всей таблице пользователей на каждом тике.
await pool.query(`CREATE INDEX IF NOT EXISTS idx_backup_settings_due ON backup_settings(next_run_at) WHERE enabled = TRUE;`);

// Индексы партнёрских таблиц и колонки под чек НПД — строго ПОСЛЕ их создания.
// Стояли выше по файлу, там таблиц ещё не существует: запрос падал с
// «relation does not exist» и обрывал всю инициализацию, из-за чего таблицы так
// и не создавались.
await pool.query(`
  CREATE INDEX IF NOT EXISTS idx_subscription_payments_user ON subscription_payments(user_id);
  CREATE INDEX IF NOT EXISTS idx_partner_commissions_partner ON partner_commissions(partner_id, status);
  CREATE INDEX IF NOT EXISTS idx_partner_payouts_partner ON partner_payouts(partner_id);
  CREATE INDEX IF NOT EXISTS idx_partner_requests_partner ON partner_payout_requests(partner_id, status);
  ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS receipt_number TEXT;
  ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS receipt_url TEXT;
  -- FinUchetGPT, добавленный к оплате основного тарифа (тот же срок), и его доля суммы
  ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS ai_addon TEXT;
  ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS ai_addon_amount NUMERIC(12,2);
`);

// 📈 Удержание: когда человек заходил, сколько дней в месяц работал, почему ушёл.
// Отдельным запросом и со своим catch: ошибка здесь не должна оборвать запуск.
await pool.query(`
  ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS last_platform TEXT;
  CREATE TABLE IF NOT EXISTS user_activity_days (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    platform TEXT,
    PRIMARY KEY (user_id, day)
  );
  CREATE TABLE IF NOT EXISTS churn_feedback (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    details TEXT,
    plan TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_churn_feedback_user ON churn_feedback(user_id, created_at DESC);
`).catch(err => console.error('❌ Retention tables:', err.message));

// 🤖 ИИ-агент: согласие на передачу данных провайдеру модели, своя подписка
// (отдельно от основной) и счётчик запросов по месяцам
await pool.query(`
  ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_consent_at TIMESTAMPTZ;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_subscription JSONB;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_trial_used INTEGER NOT NULL DEFAULT 0;
  -- Сколько паспортов распознано в пробном периоде (на аккаунт менеджера, с сотрудниками)
  ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_trial_used INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_settings JSONB;
  CREATE TABLE IF NOT EXISTS ai_assistant_usage (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    prompt_tokens BIGINT NOT NULL DEFAULT 0,
    completion_tokens BIGINT NOT NULL DEFAULT 0,
    cost_usd NUMERIC(12,5) NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month)
  );
  -- Сколько токенов подсказки взято из кэша провайдера (в ~10 раз дешевле)
  ALTER TABLE ai_assistant_usage ADD COLUMN IF NOT EXISTS cached_tokens BIGINT NOT NULL DEFAULT 0;
`).catch(err => console.error('❌ AI assistant tables:', err.message));

    initSuperAdmin();

  } catch (err) {
    console.error('❌ Error initializing database:', err);
  }
};

const initSuperAdmin = async () => {
  const adminEmail = process.env.SUPER_ADMIN_EMAIL;
  const adminPass = process.env.SUPER_ADMIN_PASSWORD;
  if (!adminEmail || !adminPass) {
    console.error('❌ SUPER_ADMIN_EMAIL и SUPER_ADMIN_PASSWORD должны быть заданы в .env');
    return;
  }
  try {
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(adminPass, salt);
    // Upsert Admin User
    await pool.query(`
      INSERT INTO users (id, name, email, password, role, subscription)
      VALUES ('super_admin', 'Super Admin', $1, $2, 'admin', '{"plan":"BUSINESS","expiresAt":"2099-12-31T23:59:59.999Z"}')
      ON CONFLICT (email) DO UPDATE SET
        role = 'admin',
        password = $2
    `, [adminEmail, hashedPassword]);

  } catch (e) {
    console.error('Failed to init super admin', e);
  }
};

// Вызов функции
// Таблицы публичного API создаются после основных: перенос ключей читает users,
// а на чистой установке этой таблицы ещё нет.
initDB()
  .then(() => require('./api/keys').ensureApiTables(pool))
  .then(() => require('./api/oauth').ensureOAuthTables(pool))
  .catch(e => console.error('❌ ensureApiTables:', e.message));

// --- MIDDLEWARE ---
const auth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (!token) return res.status(401).json({ code: 'NO_TOKEN', msg: 'Нет токена' });

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    trackActivity(req, decoded.id);
  } catch (e) {
    // В middleware auth на сервере:
if (e.name === 'TokenExpiredError') {
  return res.status(401).json({
    msg: 'Сессия истекла',
    code: 'TOKEN_EXPIRED'
  });
}
    return res.status(401).json({ code: 'INVALID_TOKEN', msg: 'Невалидный токен' });
  }

  // Скользящий срок: кто пользуется приложением, тот не вылетает. Токену старше
  // недели выдаём новый на полные 90 дней (заголовок x-renewed-token, клиент
  // его сохраняет). Данные для нового берём из базы, а не из старого токена:
  // удалённый пользователь продления не получит, сменившаяся роль обновится.
  const ageSec = Math.floor(Date.now() / 1000) - (decoded.iat || 0);
  if (ageSec < TOKEN_RENEW_AFTER_SEC) return next();
  pool.query('SELECT id, role, manager_id FROM users WHERE id = $1', [decoded.id])
    .then(r => {
      const u = r.rows[0];
      if (u) {
        const fresh = jwt.sign({ id: u.id, role: u.role, managerId: u.manager_id }, JWT_SECRET, { expiresIn: '90d' });
        res.setHeader('x-renewed-token', fresh);
      }
    })
    .catch(err => console.error('❌ Token renew:', err.message))
    .finally(() => next());
};
const TOKEN_RENEW_AFTER_SEC = 7 * 24 * 3600;

// 📈 Посещения — для вкладки «Удержание» в админке. Пишем не чаще раза в 10 минут
// на человека (кэш в памяти), и запись не задерживает сам запрос. Устройство —
// по заголовкам: так учёт работает и в старых сборках iPhone и компьютера.
const ACTIVITY_WRITE_EVERY_MS = 10 * 60 * 1000;
const activitySeen = new Map();
const clientPlatform = (req) => {
  const ua = req.get('user-agent') || '';
  if ((req.get('origin') || '').startsWith('capacitor://')) return 'ios';
  if (/Electron\//.test(ua)) return /Windows/.test(ua) ? 'windows' : 'mac';
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return 'android';
  if (/iPhone|iPad|Android|Mobile/.test(ua)) return 'mobile-web';
  return 'web';
};
const trackActivity = (req, userId) => {
  if (!userId) return;
  const now = Date.now();
  if (now - (activitySeen.get(userId) || 0) < ACTIVITY_WRITE_EVERY_MS) return;
  activitySeen.set(userId, now);
  if (activitySeen.size > 50000) activitySeen.clear();
  const platform = clientPlatform(req);
  pool.query('UPDATE users SET last_seen_at = NOW(), last_platform = $2 WHERE id = $1', [userId, platform])
    .then(() => pool.query(
      `INSERT INTO user_activity_days (user_id, day, platform)
       VALUES ($1, (NOW() AT TIME ZONE 'Europe/Moscow')::date, $2) ON CONFLICT DO NOTHING`, [userId, platform]))
    .catch(() => {});
};

const adminAuth = (req, res, next) => {
  auth(req, res, () => {
    if (req.user.role === 'admin') {
      next();
    } else {
      res.status(403).json({ msg: 'Access denied: Admins only' });
    }
  });
};

// ✅ Журнал действий администратора (используется вкладкой "Логи" в Админ-панели)
const logAdminAction = async (adminId, action, targetUserId, details) => {
  try {
    await pool.query(
      `INSERT INTO admin_audit_log (id, admin_id, action, target_user_id, details) VALUES ($1, $2, $3, $4, $5)`,
      [`log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, adminId, action, targetUserId || null, details ? JSON.stringify(details) : null]
    );
  } catch (e) {
    console.error('❌ Failed to write admin audit log:', e);
  }
};

// Отдельные таблицы/права/ключи. Не расширяет доступ к data_items других аккаунтов.
const watchlist = require('./watchlist/routes').registerWatchlistRoutes(app, { pool, auth });

// --- HELPER FUNCTIONS ---
// Безопасное прибавление месяцев. Обычный setMonth на 29-31 числе «переливается»
// в следующий месяц: 31 января + 1 месяц даёт 3 марта, потому что 31 февраля не
// существует. Для подписки это лишние дни доступа, оплаченные как один месяц.
// Тот же расчёт во фронте — addMonthsClamped в src/utils.ts.
const addMonthsClamped = (date, months) => {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1,
                          date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
  const daysInTarget = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), daysInTarget));
  return target;
};

// Совместное финансирование договоров (shared/funding.js) — тоже ESM
let fundingModulePromise = null;
/**
 * Удаляет расходы закупа вторых счетов договора (exp_sale_<id>__<счёт>), кроме
 * тех, чьи счета есть в funding. funding = null — удалить все (договор удалён
 * или стал договором на одном счёте).
 */
const removeStaleCoFundExpenses = async (userId, saleId, funding) => {
  const prefix = `exp_sale_${saleId}__`;
  const keep = (Array.isArray(funding) ? funding.slice(1) : []).map(f => prefix + f.accountId);
  await pool.query(
    `DELETE FROM data_items WHERE user_id = $1 AND type = 'expenses'
       AND left(id, length($2)) = $2 AND NOT (id = ANY($3))`,
    [userId, prefix, keep]
  );
};

const getFundingModule = () => {
  if (!fundingModulePromise) {
    const url = require('url').pathToFileURL(require('path').join(__dirname, '..', 'shared', 'funding.js')).href;
    fundingModulePromise = import(url);
  }
  return fundingModulePromise;
};

// Срок подписки после оплаты — общий с окном оплаты, тоже ESM
let subscriptionTermPromise = null;
const getSubscriptionTermModule = () => {
  if (!subscriptionTermPromise) {
    const url = require('url').pathToFileURL(require('path').join(__dirname, '..', 'shared', 'subscriptionTerm.js')).href;
    subscriptionTermPromise = import(url);
  }
  return subscriptionTermPromise;
};

// Колонка типа DATE приходит из pg объектом Date в ЛОКАЛЬНОЙ полуночи. toISOString()
// переводит её в UTC и в поясах восточнее Гринвича сдвигает дату на сутки назад:
// 2026-06-01 превращалось в 2026-05-31. Собираем строку по локальным компонентам.
// Общий модуль расчёта прибыли (тот же, что использует интерфейс) — ESM,
// поэтому подключается динамическим импортом, как shared/excelReport.js.
let profitModulePromise = null;
const getProfitModule = () => {
  if (!profitModulePromise) {
    const url = require('url').pathToFileURL(require('path').join(__dirname, '..', 'shared', 'profit.js')).href;
    profitModulePromise = import(url);
  }
  return profitModulePromise;
};

const toDateString = (value) => {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return undefined;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const generateCode = () => Math.floor(100000 + Math.random() * 900000).toString();

// E-mail как его вводят на телефоне: с невидимыми символами направления текста
// (U+200E/U+200F — приходят при копировании адреса и из подсказок клавиатуры),
// неразрывными пробелами и заглавными. С ними письмо не доставлялось, а сервер
// отвечал «Код отправлен». Чистим везде, где адрес приходит снаружи
const normalizeEmail = (email) => typeof email === 'string'
  ? email.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00A0\s]/g, '').toLowerCase()
  : '';
// Один «@», латиница, точка в домене — иначе почта адрес не примет
const isValidEmail = (email) => /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) && email.length <= 254;
const BAD_EMAIL_MSG = 'Проверьте e-mail: в адресе ошибка. Нужен вид name@mail.ru — латиницей, один знак @.';

const sendEmail = async (email, subject, text, html = null) => {
  // 🔐 Если SMTP не настроен — симулируем успех (для разработки)
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return true;
  }

  try {
    await transporter.sendMail({
      from: `"FinUchet" <${process.env.SMTP_USER}>`,
      to: email,
      subject,
      text,
      html: html || text,

      // 📬 Опционально: заголовки для улучшения доставляемости
      headers: {
        'X-Priority': '3',
        'X-Mailer': 'FinUchet Auth System'
      }
    });

    console.log(`✅ Email sent to ${email}`);
    return true;

  } catch (error) {
    console.error('❌ Email send error:', error.message);
    return false;
  }
};

// --- ROUTES ---

const profileHandlers = require('./profileSecurity').createProfileHandlers({
  pool, sendEmail, secret: JWT_SECRET,
  emailReady: () => !!(process.env.SMTP_USER && process.env.SMTP_PASS),
});
app.patch('/api/auth/profile', auth, profileHandlers.update);
app.post('/api/auth/password-code', auth, makeAuthLimiter(8), profileHandlers.sendCode);
app.post('/api/auth/change-password', auth, makeAuthLimiter(20), profileHandlers.changePassword);

// Health Check
app.get('/', (req, res) => {
  res.send('InstallMate API is running');
});

// --- INTEGRATIONS ---
app.post('/api/integrations/whatsapp/create', auth, async (req, res) => {

  const { phoneNumber } = req.body;
  const partnerToken = process.env.GREEN_API_PARTNER_TOKEN ? process.env.GREEN_API_PARTNER_TOKEN.trim() : null;
  
  if (!partnerToken) {
    console.error("Partner Token Missing on Server");
    return res.status(500).json({ msg: 'Partner Token not configured on server' });
  }
  
  try {

    const cleanPhone = phoneNumber ? phoneNumber.replace(/\D/g, '') : '';
    
    const response = await axios.post('https://api.green-api.com/partner/createInstance', {
      type: "whatsapp",
      mark: `User ${req.user.email} (ID: ${req.user.id}) ${cleanPhone ? `[Phone: ${cleanPhone}]` : ''}`
    }, {
      headers: {
        'Authorization': `Bearer ${partnerToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'InstallMate/1.0 (NodeJS)'
      }
    });
    

    res.json(response.data);
  } catch (error) {
    let errorDetails = error.message;
    if (error.response) {
      console.error('Green API Response Status:', error.response.status);
      console.error('Green API Response Headers:', JSON.stringify(error.response.headers));
      errorDetails = error.response.data;
      if (typeof errorDetails === 'string' && errorDetails.trim().startsWith('<html')) {
        console.error('Green API returned HTML error (likely WAF or 403 Forbidden):', errorDetails.substring(0, 200));
        errorDetails = `Green API returned HTML error (${error.response.status}). Check Partner Token and permissions.`;
      }
    } else {
      console.error('Green API Network Error:', error.message);
    }
    res.status(500).json({
      msg: 'Failed to create WhatsApp instance',
      details: typeof errorDetails === 'object' ? JSON.stringify(errorDetails) : errorDetails
    });
  }
});



// =====================================================
// === 📅 WHATSAPP: СРОК ПОДПИСКИ ИНСТАНСА =============
// =====================================================

// Партнёрский метод отдаёт СРАЗУ ВСЕ инстансы партнёра, а не один. Дёргать его
// на каждое открытие настроек — качать весь список ради одной строки, поэтому
// держим короткий кэш в памяти: срок меняется раз в месяц, минута погрешности
// роли не играет.
let greenApiInstancesCache = { at: 0, list: null };
const GREEN_API_CACHE_MS = 5 * 60 * 1000;

async function getGreenApiInstances() {
  const now = Date.now();
  if (greenApiInstancesCache.list && now - greenApiInstancesCache.at < GREEN_API_CACHE_MS) {
    return greenApiInstancesCache.list;
  }
  const partnerToken = process.env.GREEN_API_PARTNER_TOKEN ? process.env.GREEN_API_PARTNER_TOKEN.trim() : null;
  if (!partnerToken) return null;

  const url = `https://api.green-api.com/partner/getInstances/${partnerToken}`;
  const { data } = await axios.get(url, {
    timeout: 10000,
    headers: { 'User-Agent': 'InstallMate/1.0 (NodeJS)' }
  });
  const list = Array.isArray(data) ? data : [];
  greenApiInstancesCache = { at: now, list };
  return list;
}

app.get('/api/integrations/whatsapp/subscription', auth, async (req, res) => {
  try {
    const targetId = getTargetUserId(req.user);
    // idInstance берём из настроек на сервере, а не из запроса: партнёрский
    // список общий на всех, и по чужому номеру клиент увидел бы чужой срок.
    const result = await pool.query(
      `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'settings'`,
      [`settings_${targetId}`, targetId]
    );
    const wa = result.rows[0]?.data?.whatsapp;
    const idInstance = wa?.idInstance ? String(wa.idInstance).trim() : '';
    if (!idInstance) return res.json({ connected: false });

    const list = await getGreenApiInstances();
    if (!list) return res.json({ connected: true, available: false, reason: 'no_partner_token' });

    const found = list.find(i => String(i.idInstance) === idInstance);
    if (!found) {
      // Инстанс заведён мимо нашего партнёрского аккаунта. Точный срок Green API
      // по нему не отдаёт — эти данные видит только владелец в своём кабинете.
      // Но по коду ответа можно отличить исчерпанный тариф от живого инстанса:
      // 466 — кончился лимит тарифа, 401/403 — инстанс недоступен.
      let planIssue = null;
      const token = wa?.apiTokenInstance ? String(wa.apiTokenInstance).trim() : '';
      if (token) {
        try {
          const probe = await axios.get(
            `https://api.green-api.com/waInstance${idInstance}/getStateInstance/${token}`,
            { timeout: 8000, validateStatus: () => true }
          );
          if (probe.status === 466) planIssue = 'quota';
          else if (probe.status === 401 || probe.status === 403) planIssue = 'unavailable';
        } catch { /* сеть недоступна — просто не показываем предупреждение */ }
      }
      return res.json({ connected: true, available: false, reason: 'not_partner_instance', planIssue });
    }

    let daysLeft = null;
    if (found.expirationDate) {
      const end = new Date(found.expirationDate).getTime();
      if (!Number.isNaN(end)) {
        daysLeft = Math.ceil((end - Date.now()) / (24 * 60 * 60 * 1000));
      }
    }

    res.json({
      connected: true,
      available: true,
      expirationDate: found.expirationDate || null,
      isExpired: !!found.isExpired,
      isFree: !!found.isFree,
      tariff: found.tariff || null,
      daysLeft
    });
  } catch (e) {
    console.warn('⚠️ Не удалось получить срок подписки Green API:', e.message);
    // Настройки не должны падать из-за недоступности стороннего сервиса
    res.json({ connected: true, available: false, reason: 'request_failed' });
  }
});

// =====================================================
// === 🔔 WHATSAPP: ОТПРАВКА НАПОМИНАНИЯ О ПРОСРОЧКЕ ===
// =====================================================

// Отправка двумя способами — встроенный WhatsApp (свой сервис) или Green API.
// Общий модуль с автоматической рассылкой: server/waTransport.js
let contractSigningService;
const waTransport = createWaTransport(pool, {
  prepareSigning: (ownerId, requestId) => contractSigningService
    ? contractSigningService.prepareDelivery(ownerId, requestId)
    : Promise.resolve({ retry: 'Сервис подписания ещё не готов' }),
  allowAgentContract: ownerId=>canSendAgentContract(ownerId),
  onQueueResult: async (job,contractActionId,isReceipt) => {
    if(contractActionId && job.kind==='document'){
      const outbox=require('./ai/contractOutbox');
      await outbox.record(pool,job.user_id,contractActionId,outbox.outcome(job),isReceipt);
    }
    const connectionProblem = job.state === 'skipped' && job.reason?.startsWith('Green API:');
    if (job.state !== 'unknown' && job.state !== 'failed' && !connectionProblem) return;
    if (connectionProblem) {
      const recent = await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1
        AND data->>'reason'='wa_queue_connection' AND created_at>NOW()-INTERVAL '20 hours' LIMIT 1`, [job.user_id]);
      if (recent.rowCount) return;
    }
    await createNotification(job.user_id, 'WHATSAPP_SENT',
      job.state === 'unknown' ? 'Проверьте отправку WhatsApp' : 'WhatsApp не отправил сообщение',
      job.reason, { reason: connectionProblem ? 'wa_queue_connection' : 'wa_queue_result', jobId: job.id, state: job.state });
  },
});
const initializeWaQueue = async () => {
  try { await waTransport.ensureTable(); waTransport.startQueue(); }
  catch (e) {
    console.error('WA queue initialization:', e.code || e.message);
    const retry = setTimeout(initializeWaQueue, 10000); retry.unref();
  }
};
initializeWaQueue();

// Присмотр за встроенным WhatsApp: сам переподключает номера после сбоя сервиса,
// предупреждает владельца, если номер отвязан, и администраторов — о сбое сервиса.
startWaHealth({
  pool,
  waTransport,
  // Как в whatsapp-reminders.js: тревога не глушится тумблером «об отправленных»,
  // только общим выключателем уведомлений
  notifyUser: async (userId, state = {}) => {
    try {
      const s = await pool.query(
        `SELECT data->'notifications' AS n FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'settings'`,
        [`settings_${userId}`, userId]
      );
      const n = s.rows[0]?.n;
      if (n?.enabled === false) return;
      const title = state.linked ? 'Нет связи с WhatsApp' : 'WhatsApp отключился';
      const body = state.linked ? 'Связь с WhatsApp временно недоступна. Привязка сохранена, сервис пытается восстановить соединение.' : 'WhatsApp недоступен. Проверьте номер в Настройки → Интеграции. Сохранённая сессия не удалена.';
      await pool.query(
        `INSERT INTO notifications (id, user_id, type, title, body, data) VALUES ($1, $2, 'WHATSAPP_SENT', $3, $4, $5)`,
        [`notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`, userId, title, body, JSON.stringify({ reason: 'whatsapp_disconnected' })]
      );
      if (n?.pushEnabled !== false) await sendPushToUser(userId, title, body);
    } catch (e) {
      console.error('❌ WA health notifyUser:', e.message);
    }
  },
  notifyAdmins: async (title, body) => {
    try {
      const admins = await pool.query(`SELECT id FROM users WHERE role = 'admin'`);
      for (const a of admins.rows) await createNotification(a.id, 'ADMIN_BROADCAST', title, body, { reason: 'wa_health' });
    } catch (e) {
      console.error('❌ WA health notifyAdmins:', e.message);
    }
  },
});

// ── Встроенный WhatsApp: подключение номера прямо в приложении ─────────────
// Порядок: start (создать сессию и подключиться к серверам WhatsApp) → qr или
// pair (код для привязки по номеру) → status, пока номер не привяжут.
const readWaSettings = async (userId) => {
  const r = await pool.query('SELECT whatsapp_settings, subscription FROM users WHERE id = $1', [userId]);
  const row = r.rows[0] || {};
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  return { settings: parse(row.whatsapp_settings) || null, subscription: parse(row.subscription) || null };
};

const waBuiltinGate = async (req, res) => {
  if (!waTransport.builtinAvailable()) {
    res.status(503).json({ error: 'Встроенный WhatsApp пока не настроен на сервере' });
    return false;
  }
  if (req.user.role !== 'manager' && req.user.role !== 'admin') {
    res.status(403).json({ error: 'WhatsApp подключает владелец аккаунта' });
    return false;
  }
  if (req.user.role !== 'admin') {
    const { subscription } = await readWaSettings(req.user.id);
    const plan = getEffectivePlan(subscription) || 'TRIAL';
    if (!PLAN_LIMITS[plan] || !PLAN_LIMITS[plan].whatsapp) {
      res.status(403).json({ error: 'Недоступно на вашем тарифе', msg: 'Подключение WhatsApp в приложении входит в тарифы «Бизнес» и «Бизнес Pro». На вашем тарифе можно подключить через Green API.' });
      return false;
    }
  }
  return true;
};

const waSleep = (ms) => new Promise(r => setTimeout(r, ms));

// Сессия должна быть на связи с серверами WhatsApp: QR живёт около минуты, потом
// сервис закрывает канал, и без нового connect ни QR, ни код по номеру не выдаст.
// 409 «уже подключён» — не ошибка: окно могли открыть повторно.
const ensureBuiltinConnected = async (token) => {
  const st = await waTransport.builtin.status(token);
  if (waField(st, 'LoggedIn') && waField(st, 'Connected')) return { loggedIn: true };
  if (!waField(st, 'Connected')) {
    try { await waTransport.builtin.connect(token); }
    catch (e) { if (e.response?.status !== 409) throw e; }
    await waSleep(1500);
  }
  const next = await waTransport.builtin.status(token);
  return { loggedIn: !!waField(next, 'LoggedIn') && !!waField(next, 'Connected') };
};

// QR появляется не мгновенно. Ожидание QR не должно разрывать действующее соединение.
const fetchBuiltinQr = async (token) => {
  const tryQr = async () => {
    for (let i = 0; i < 3; i++) {
      try {
        const q = await waTransport.builtin.qr(token);
        const code = waField(q, 'QRCode');
        if (code) return code;
      } catch { /* QR ещё не готов */ }
      await waSleep(1200);
    }
    return null;
  };
  const qr = await tryQr();
  if (qr) return qr;
  // QR мог исчезнуть из-за успешной привязки. Не рвём канал и не сбрасываем устройство.
  const st = await waTransport.builtin.status(token);
  if (!waField(st, 'Connected') && !waField(st, 'LoggedIn')) {
    await ensureBuiltinConnected(token);
    return tryQr();
  }
  return null;
};

// Повторное открытие подключения сохраняет существующее устройство и ключ.
// Удаление доступно только отдельным явным действием «Отключить».
const freshBuiltinSession = userId => waTransport.ensureBuiltinSession(userId);

const waBuiltinError = (res, e, what) => {
  console.error(`🔴 WA builtin ${what}:`, e.response?.status || '', e.message);
  res.status(502).json({ error: 'WhatsApp-сервис не ответил. Попробуйте ещё раз через минуту.' });
};

app.post('/api/integrations/whatsapp/builtin/start', auth, async (req, res) => {
  if (!(await waBuiltinGate(req, res))) return;
  try {
    const session = await freshBuiltinSession(req.user.id);
    const r = await ensureBuiltinConnected(session.token);
    res.json({ loggedIn: r.loggedIn });
  } catch (e) { waBuiltinError(res, e, 'start'); }
});

app.get('/api/integrations/whatsapp/builtin/qr', auth, async (req, res) => {
  if (!(await waBuiltinGate(req, res))) return;
  try {
    const session = await waTransport.getBuiltin(req.user.id);
    if (!session) return res.status(409).json({ error: 'Сначала начните подключение' });
    const r = await ensureBuiltinConnected(session.token);
    if (r.loggedIn) return res.json({ loggedIn: true });
    res.json({ loggedIn: false, qr: await fetchBuiltinQr(session.token) });
  } catch (e) { waBuiltinError(res, e, 'qr'); }
});

app.post('/api/integrations/whatsapp/builtin/pair', auth, async (req, res) => {
  if (!(await waBuiltinGate(req, res))) return;
  const { phone, reason } = normalizePhone(String(req.body?.phone || ''));
  if (!phone) return res.status(400).json({ error: `Проверьте номер: ${reason}` });
  try {
    const session = await waTransport.getBuiltin(req.user.id);
    if (!session) return res.status(409).json({ error: 'Сначала начните подключение' });
    const conn = await ensureBuiltinConnected(session.token);
    if (conn.loggedIn) return res.json({ loggedIn: true });
    const r = await waTransport.builtin.pairPhone(session.token, phone);
    const linking = waField(r, 'LinkingCode');
    if (!linking) return res.status(502).json({ error: 'Не удалось получить код. Попробуйте ещё раз.' });
    res.json({ code: linking });
  } catch (e) { waBuiltinError(res, e, 'pair'); }
});

app.get('/api/integrations/whatsapp/builtin/status', auth, async (req, res) => {
  try {
    const session = await waTransport.getBuiltin(req.user.id);
    if (!session || !waTransport.builtinAvailable()) return res.json({ exists: false, loggedIn: false });
    const st = await waTransport.builtin.status(session.token);
    const loggedIn = !!waField(st, 'LoggedIn');
    let phone = session.phone || null;
    if (loggedIn) {
      // Номер из идентификатора сессии: 79001234567:12@s.whatsapp.net
      const jid = String(waField(st, 'Jid') || '');
      const fromJid = jid.split(/[:@]/)[0];
      if (/^\d{10,15}$/.test(fromJid) && fromJid !== phone) {
        phone = fromJid;
        await pool.query('UPDATE wa_builtin SET phone = $2, updated_at = NOW() WHERE user_id = $1', [req.user.id, phone]);
      }
      // Проверка статуса не включает рассылку и не переключает провайдера.
      // Подключение подтверждает пользователь, настройки сохраняет экран интеграций.
    }
    // Остаток дневного лимита — приложение предупреждает, когда он исчерпан
    const quota = loggedIn ? await waTransport.builtinQuota(req.user.id, session.created_at) : null;
    res.json({ exists: true, loggedIn, connected: !!waField(st, 'Connected'), phone, quota });
  } catch (e) { waBuiltinError(res, e, 'status'); }
});

// Отвязать номер и снять встроенный способ из настроек (сам пользователь или админ)
const disconnectBuiltinWa = async (userId) => {
  await waTransport.removeBuiltinSession(userId);
  const { settings } = await readWaSettings(userId);
  if (settings?.provider === 'builtin') {
    const next = { ...settings, enabled: false };
    delete next.provider;
    await pool.query('UPDATE users SET whatsapp_settings = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(next), userId]);
  }
};

app.post('/api/integrations/whatsapp/builtin/disconnect', auth, async (req, res) => {
  try {
    await disconnectBuiltinWa(req.user.id);
    res.json({ success: true });
  } catch (e) { waBuiltinError(res, e, 'disconnect'); }
});

// ── Админ-панель: кто подключил WhatsApp, на связи ли, сколько отправлено ──
// Ключи сессий и токены Green API наружу не отдаём.
app.get('/api/admin/whatsapp', adminAuth, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT u.id, u.email, u.name, u.subscription, u.whatsapp_settings,
             b.phone AS builtin_phone, b.created_at AS builtin_since,
             COALESCE(t.sent, 0) AS sent_today, COALESCE(t.failed, 0) AS failed_today, COALESCE(t.skipped, 0) AS skipped_today, COALESCE(t.uncertain, 0) AS uncertain_today,
             COALESCE(q.pending, 0) AS queued,
             COALESCE(w.sent, 0) AS sent_7d, COALESCE(w.failed, 0) AS failed_7d, COALESCE(w.skipped, 0) AS skipped_7d, COALESCE(w.uncertain, 0) AS uncertain_7d,
             w.last_at, w.last_error
      FROM users u
      LEFT JOIN wa_builtin b ON b.user_id = u.id
      LEFT JOIN wa_daily t ON t.user_id = u.id AND t.day = ${WA_DAY_SQL}
      LEFT JOIN (
        SELECT user_id, SUM(sent) AS sent, SUM(failed) AS failed, SUM(skipped) AS skipped, SUM(uncertain) AS uncertain, MAX(last_at) AS last_at,
               (ARRAY_AGG(last_error ORDER BY day DESC) FILTER (WHERE last_error IS NOT NULL))[1] AS last_error
        FROM wa_daily WHERE day > ${WA_DAY_SQL} - 7 GROUP BY user_id
      ) w ON w.user_id = u.id
      LEFT JOIN (SELECT user_id,COUNT(*)::int AS pending FROM wa_outbox
        WHERE state IN ('queued','sending') GROUP BY user_id) q ON q.user_id=u.id
      WHERE (u.whatsapp_settings->>'enabled') = 'true' OR b.user_id IS NOT NULL
      ORDER BY (b.user_id IS NOT NULL) DESC, u.email`);

    const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
    const rows = await Promise.all(r.rows.map(async (row) => {
      const settings = parse(row.whatsapp_settings) || {};
      const sub = parse(row.subscription) || {};
      const builtin = settings.provider === 'builtin' || (!settings.provider && !!row.builtin_since);
      let live = null;
      let quota = null;
      if (builtin && waTransport.builtinAvailable()) {
        const session = await waTransport.getBuiltin(row.id);
        if (session) {
          try {
            const st = await waTransport.builtin.status(session.token);
            live = { loggedIn: !!waField(st, 'LoggedIn'), connected: !!waField(st, 'Connected') };
          } catch { live = null; }
          quota = await waTransport.builtinQuota(row.id, session.created_at);
        }
      }
      return {
        userId: row.id,
        email: row.email,
        name: row.name,
        plan: getEffectivePlan(sub) || sub.plan || null,
        provider: builtin ? 'builtin' : 'greenapi',
        enabled: !!settings.enabled,
        phone: row.builtin_phone || null,
        idInstance: builtin ? null : (settings.idInstance || null),
        since: row.builtin_since,
        reminderTime: settings.reminderTime || null,
        reminderDays: settings.reminderDays || null,
        live, quota,
        today: { sent: row.sent_today, failed: row.failed_today, skipped: row.skipped_today, uncertain: row.uncertain_today },
        queue: { pending: row.queued },
        week: { sent: Number(row.sent_7d), failed: Number(row.failed_7d), skipped: Number(row.skipped_7d), uncertain: Number(row.uncertain_7d) },
        lastAt: row.last_at,
        lastError: row.last_error,
      };
    }));

    // Сам WhatsApp-сервис: отвечает ли и сколько в нём сессий
    let service = { available: waTransport.builtinAvailable(), reachable: false };
    if (service.available) {
      try {
        const users = await axios.get(`${process.env.WA_BUILTIN_URL.replace(/\/+$/, '')}/admin/users`,
          { headers: { Authorization: process.env.WA_BUILTIN_ADMIN_TOKEN }, timeout: 8000 });
        const list = users.data?.data ?? users.data;
        service = { available: true, reachable: true, sessions: Array.isArray(list) ? list.length : null };
      } catch { service = { available: true, reachable: false }; }
    }

    res.json({ service, rows });
  } catch (e) {
    console.error('❌ admin whatsapp:', e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/admin/whatsapp/:userId/disconnect', adminAuth, async (req, res) => {
  try {
    await disconnectBuiltinWa(String(req.params.userId));
    res.json({ success: true });
  } catch (e) { waBuiltinError(res, e, 'admin disconnect'); }
});

// PDF договора и истории платежей при встроенном WhatsApp — через сервер:
// ключ сессии в приложение не отдаём. При Green API приложение шлёт само.
// Документы уходят при каждом договоре и приходе — лимит щедрее, чем у напоминаний
const waDocumentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Слишком много отправок, попробуйте позже' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.post('/api/integrations/whatsapp/send-document', auth, waDocumentLimiter, async (req, res) => {
  try {
    const userId = getTargetUserId(req.user);
    const { settings } = await readWaSettings(userId);
    if (settings?.provider !== 'builtin' || !settings.enabled) {
      return res.status(400).json({ error: 'Встроенный WhatsApp не подключён' });
    }
    const { phone, fileName, base64 } = req.body || {};
    if (!phone || !base64) return res.status(400).json({ error: 'Нет номера или файла' });
    const name = String(fileName || 'document.pdf').slice(0, 120);
    // Старые сборки приписывали «7» к иностранному номеру (+49 176… → 7 49 176…):
    // такой номер есть в карточке клиента без семёрки — отправляем на него
    let target = String(phone);
    const digits = target.replace(/\D/g, '');
    if (digits.length > 11 && digits.startsWith('7')) {
      const hit = await pool.query(`SELECT 1 FROM data_items WHERE user_id = $1 AND type = 'customers'
        AND regexp_replace(coalesce(data->>'phone', ''), '\\D', '', 'g') = $2 LIMIT 1`, [userId, digits.slice(1)]);
      if (hit.rowCount) target = digits.slice(1);
    }
    const r = await waTransport.sendDocument(userId, target, String(base64), name, 'application/pdf', { operationKey: req.get('Idempotency-Key') ? `document:${String(req.get('Idempotency-Key')).slice(0,128)}` : undefined });
    if (r.queued) return res.status(202).json({ success: true, queued: true, jobId: r.jobId, message: 'Документ в очереди WhatsApp' });
    if (r.unknown) return res.status(409).json({ error: r.reason, code: 'WA_RESULT_UNKNOWN', jobId: r.jobId });
    // Не отправляли (номер с ошибкой, нет WhatsApp, лимит) — 422 с причиной; сбой доставки — 502
    if (!r.ok) return res.status(r.skipped ? 422 : 502).json({ error: r.skipped ? `Не отправлено: ${r.reason}` : 'Не удалось отправить файл', reason: r.reason });
    res.json({ success: true });
  } catch (e) {
    console.error('🔴 send-document:', e.message);
    res.status(500).json({ error: 'Server error' });
  }
});
/**
 * POST /api/integrations/whatsapp/send-reminder
 * Отправка напоминания о просрочке одному клиенту
 */


const reminderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 минут
  max: 20, // максимум 20 напоминаний
  message: { error: 'Слишком много запросов, попробуйте позже' },
  standardHeaders: true,
  legacyHeaders: false,
});



const massReminderLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 часа
  max: 1, // 1 запрос
  message: {
    error: 'Массовая рассылка доступна только 1 раз в 24 часа',
    nextAttempt: 'Попробуйте завтра'
  },
  standardHeaders: true,
  legacyHeaders: false,
 
});

/**
 * POST /api/integrations/whatsapp/send-reminder
 * Отправка напоминания о просрочке одному клиенту
 */
app.post('/api/integrations/whatsapp/send-reminder', auth, reminderLimiter, async (req, res) => {
  try {
    const {
      customerId,
      phone,
      customerName,
      productName,
      overdueAmount,      // Реальный долг (после частичных оплат)
      monthlyPayment,     // Фиксированный платёж из графика
      monthsOverdue,
      template = 'overdue',
      // Человек явно решил отправить, хотя у клиента напоминания отключены
      // (FinUchetGPT спрашивает «Всё равно отправить?» кнопками)
      sendDespiteMuted = false,
      // Готовый текст вместо шаблона — письмо по стадии взыскания от FinUchetGPT
      // (человек видел его целиком в карточке «Подтвердить»)
      customMessage = ''
      // 🔹 totalToPay больше не нужен — ИТОГО = только долг
    } = req.body;

    const userId = req.user.id;

    // 🔹 1. Валидация
    if (!phone || !customerName || overdueAmount === undefined) {
      return res.status(400).json({ error: 'Missing required fields: phone, customerName, overdueAmount' });
    }

    // ✅ Уважаем тумблер "Разрешить WhatsApp-уведомления" на карточке клиента —
    // раньше этот эндпоинт слепо отправлял всё, что пришло от фронтенда, не сверяясь
    // с клиентом в базе вообще.
    if (customerId) {
      const customerRes = await pool.query(
        `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'customers'`,
        [customerId, userId]
      );
      const customerData = customerRes.rows[0]?.data;
      if (customerData?.allowWhatsappNotification === false && sendDespiteMuted !== true) {
        return res.status(403).json({ error: 'Клиент отключил WhatsApp-уведомления', code: 'NOTIFICATIONS_DISABLED' });
      }
    }

    // 🔹 2. Получаем настройки пользователя
    const userRes = await pool.query(
      `SELECT id, name, whatsapp_settings FROM users WHERE id = $1`,
      [userId]
    );

    const user = userRes.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const settings = typeof user.whatsapp_settings === 'string'
      ? JSON.parse(user.whatsapp_settings)
      : user.whatsapp_settings;

    if (!(await waTransport.isConfigured(userId, settings))) {
      return res.status(400).json({ error: 'WhatsApp not configured for this user' });
    }

    // 🔹 3. Формируем сообщение
    // 🔹 3. Формируем сообщение
const defaultOverdueTemplate =
  `🔔 *Напоминание о просрочке*\n\n` +
  `*{имя}!*\n\n` +
  `⚠️ Оплата по договору просрочена!\n\n` +
  `{товары_блок}\n\n` +
  `{итого_блок}\n\n` +
  `\`И будьте верны своим обещаниям, ибо за обещания вас призовут к ответу. Quran(17:34)\``;

const rawTemplate = settings.templates?.[template] || defaultOverdueTemplate;

// 🔹 4. Заменяем переменные
const monthlyPaymentValue = monthlyPayment !== undefined ? monthlyPayment : overdueAmount;

const monthlyPaymentText = monthlyPaymentValue.toLocaleString('ru-RU');
const overdueAmountText = overdueAmount.toLocaleString('ru-RU');
const monthsText = String(monthsOverdue || 0);

const productsBlock =
  `🔸 *${productName || ''}*\n` +
  `   • Ежемесячный платёж: *${monthlyPaymentText} ₽*\n` +
  `   • Задолженность: *${overdueAmountText} ₽* (${monthsText} мес.)`;

const totalBlock =
  `💰 *ИТОГО К ОПЛАТЕ: ${overdueAmountText} ₽*`;

const message = typeof customMessage === 'string' && customMessage.trim()
  ? customMessage.trim().slice(0, 2000)
  : rawTemplate
  .replace(/{имя}/g, customerName)
  .replace(/{товар}/g, productName || '')
  .replace(/{сумма}/g, monthlyPaymentText)
  .replace(/{долг}/g, overdueAmountText)
  .replace(/{итого}/g, overdueAmountText)
  .replace(/{месяцы}/g, monthsText)
  .replace(
    /{дата}/g,
    new Date().toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    })
  )
  .replace(/{товары_блок}/g, productsBlock)
  .replace(/{платеж_блок}/g, `   • Ежемесячный платёж: *${monthlyPaymentText} ₽*\n`)
  .replace(/{долг_блок}/g, '')
  .replace(/{итого_блок}/g, totalBlock)
  .replace(/\n{3,}/g, '\n\n')
  .trim();

// 🔹 5. Отправка — встроенным WhatsApp или через Green API (waTransport)
const outcome = await waTransport.sendText(userId, settings, phone, message, '', {
  operationKey: req.get('Idempotency-Key') ? `reminder:${String(req.get('Idempotency-Key')).slice(0,128)}` : undefined,
});
if (outcome.queued) return res.status(202).json({ success: true, queued: true, jobId: outcome.jobId, message: 'Напоминание в очереди WhatsApp' });
if (outcome.unknown) return res.status(409).json({ error: outcome.reason, code: 'WA_RESULT_UNKNOWN', jobId: outcome.jobId });
const sent = outcome.ok;

if (sent) {
  console.log(`✅ Reminder sent to ${customerName} (${phone}) by user ${userId}`);
  await createNotification(
    userId,
    'WHATSAPP_SENT',
    'Напоминание отправлено',
    `WhatsApp-напоминание отправлено клиенту ${customerName}`,
    { customerId: customerId || null }
  );
  return res.json({ success: true, message: 'Reminder sent successfully' });
} else {
  return res.status(outcome.skipped ? 422 : 502).json({ error: outcome.reason || 'Не удалось отправить сообщение в WhatsApp' });
}

  } catch (err) {
    console.error('💥 /send-reminder error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/integrations/whatsapp/send-reminder-all
 * Массовая отправка напоминаний всем просроченным клиентам
 */
app.post('/api/integrations/whatsapp/send-reminder-all', auth, massReminderLimiter, async (req, res) => {
  try {
    const userId = req.user.id;
    const { template = 'overdue' } = req.body;

    // 🔹 1. Получаем настройки WhatsApp
    const userRes = await pool.query(
      `SELECT id, name, whatsapp_settings FROM users WHERE id = $1`,
      [userId]
    );

    const user = userRes.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const settings = typeof user.whatsapp_settings === 'string'
      ? JSON.parse(user.whatsapp_settings)
      : user.whatsapp_settings;

    if (!(await waTransport.isConfigured(userId, settings))) {
      return res.status(400).json({ error: 'WhatsApp not configured' });
    }

    // 🔹 2. Получаем ВСЕ договоры пользователя
    const salesRes = await pool.query(
      `SELECT data FROM data_items WHERE user_id = $1 AND type = 'sales'`,
      [userId]
    );
    const sales = salesRes.rows.map(r => r.data);

    // 🔹 3. Получаем всех клиентов
    const customersRes = await pool.query(
      `SELECT data FROM data_items WHERE user_id = $1 AND type = 'customers'`,
      [userId]
    );
    const customers = customersRes.rows.map(r => r.data);

    // 🔹 4. Фильтруем только ПРОСРОЧЕННЫЕ договоры
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const overdueSales = [];

    for (const sale of sales) {
      if (sale.status !== 'ACTIVE' && sale.status !== 'DRAFT') continue;

      // 🔹 Считаем задолженность (FIFO-логика)
      let expectedTotal = sale.downPayment || 0;
      for (const p of (sale.paymentPlan || [])) {
        if (!p.isRealPayment && new Date(p.date) < today) {
          expectedTotal += (p.amount || 0);
        }
      }
      // Больше суммы договора ожидать нельзя: лишние строки старой сверки графика
      // иначе давали «просрочку» при остатке 0 ₽ (как calculateSaleOverdue)
      expectedTotal = Math.min(expectedTotal, sale.totalAmount || 0);
      const totalPaid = (sale.totalAmount || 0) - (sale.remainingAmount || 0);
      // Округляем до копеек: суммы вроде 48100/6 в double дают расхождение ~1e-12,
      // и без округления договор без долга проходил проверку «> 0». Клиенту при этом
      // уходило сообщение «Оплата просрочена, задолженность 0 ₽» — то же расхождение
      // ломало и вкладку «Просроченные». См. calculateSaleOverdue в src/utils.ts.
      const overdueAmount = Math.round((expectedTotal - totalPaid) * 100) / 100;

      // Порог в 1 ₽: остаток в копейки — артефакт округления долей платежа, а не долг.
      // Иначе клиенту уходило напоминание о «задолженности» в 0,33 ₽.
      if (overdueAmount >= 1) {
        const overduePayments = (sale.paymentPlan || []).filter(p =>
          !p.isPaid && !p.isRealPayment && new Date(p.date) < today
        );
        const customer = customers.find(c => c.id === sale.customerId);

        // ✅ Уважаем тумблер "Разрешить WhatsApp-уведомления" на карточке клиента —
        // раньше этот флаг нигде не проверялся, поэтому массовая рассылка писала
        // даже тем, кто явно отключил уведомления.
        if (customer && customer.phone && customer.allowWhatsappNotification !== false) {
          // 🔹 НОВОЕ: считаем фиксированный ежемесячный платёж из графика
          const monthlyPayment = (sale.paymentPlan || [])
            .filter(p => !p.isRealPayment)
            .map(p => p.amount)[0] || 0;

          overdueSales.push({
            sale,
            customer,
            overdueAmount,              // Реальный долг (после частичных оплат)
            monthlyPayment,             // Фиксированный платёж из графика
            monthsOverdue: overduePayments.length
          });
        }
      }
    }

    if(req.body.agentPreview!==undefined){
      const commitments=await require('./ai/promises').createPromises(pool).list(userId);
      const selected=require('./ai/reminderAudience').audience(sales,customers,commitments);
      if(selected.fingerprint!==req.body.agentPreview || !selected.rows.length)
        return res.status(409).json({code:'AUDIENCE_CHANGED',msg:'Получатели или задолженность изменились. Подготовьте рассылку заново.'});
      overdueSales.length=0;
      for(const row of selected.rows)overdueSales.push(row);
    }

    // 🔹 5. Отправляем сообщения
    const results = { total: overdueSales.length, sent: 0, queued: 0, uncertain: 0, failed: 0, errors: [] };
    const defaultOverdueTemplate = `🔔 *Напоминание о просрочке*\n\n*{имя}!*\n\n⚠️ Оплата по договору просрочена!\n\n🔸 *{товар}*\n   • Ежемесячный платёж: *{сумма} ₽*\n   • Задолженность: *{долг} ₽* ({месяцы} мес.)\n\n💰 *ИТОГО К ОПЛАТЕ: {итого} ₽*\n\n\`И будьте верны своим обещаниям, ибо за обещания вас призовут к ответу. Quran(17:34)\``;

    const rawTemplate = settings.templates?.[template] || defaultOverdueTemplate;

    // Сначала сохраняем все задания; HTTP-ответ не выдаёт постановку в очередь за отправку.
    const runMass = async () => {
    for (const item of overdueSales) {
  try {
    const monthlyPaymentText = item.monthlyPayment.toLocaleString('ru-RU');
    const overdueAmountText = item.overdueAmount.toLocaleString('ru-RU');
    const monthsText = String(item.monthsOverdue || 0);

    const productsBlock =
      `🔸 *${item.sale.productName || ''}*\n` +
      `   • Ежемесячный платёж: *${monthlyPaymentText} ₽*\n` +
      `   • Задолженность: *${overdueAmountText} ₽* (${monthsText} мес.)`;

    const totalBlock =
      `💰 *ИТОГО К ОПЛАТЕ: ${overdueAmountText} ₽*`;

    const message = rawTemplate
      .replace(/{имя}/g, item.customer.name)
      .replace(/{товар}/g, item.sale.productName || '')
      .replace(/{сумма}/g, monthlyPaymentText)
      .replace(/{долг}/g, overdueAmountText)
      .replace(/{итого}/g, overdueAmountText)
      .replace(/{месяцы}/g, monthsText)
      .replace(
        /{дата}/g,
        new Date().toLocaleDateString('ru-RU', {
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        })
      )
      .replace(/{товары_блок}/g, productsBlock)
      .replace(/{платеж_блок}/g, `   • Ежемесячный платёж: *${monthlyPaymentText} ₽*\n`)
      .replace(/{долг_блок}/g, '')
      .replace(/{итого_блок}/g, totalBlock)
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const outcome = await waTransport.sendText(userId, settings, item.customer.phone, message, '', { waitMs: 0 });
    const sent = outcome.ok;
    if (outcome.queued) { results.queued++; continue; }
    if (outcome.unknown) { results.uncertain++; continue; }

    if (sent) {
      results.sent++;
    } else {
      results.failed++;
      results.errors.push({
        customer: item.customer.name,
        error: 'WhatsApp failed'
      });
    }


  } catch (err) {
    results.failed++;
    results.errors.push({
      customer: item.customer.name,
      error: err.message
    });
    console.error(`❌ Failed to send to ${item.customer.name}:`, err.message);
  }
}


    if (results.sent > 0 || results.queued > 0) {
      await createNotification(
        userId,
        'WHATSAPP_SENT',
        results.queued > 0 ? 'Напоминания в очереди' : 'Напоминания отправлены',
        `В очереди WhatsApp: ${results.queued}. Отправлено: ${results.sent} из ${results.total}`,
        { sent: results.sent, queued: results.queued, total: results.total }
      );
    }

    return results;
    };

    await runMass();
    return res.json({ success: true, background: results.queued > 0, results });

  } catch (err) {
    console.error('💥 /send-reminder-all error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});



// --- WHATSAPP WEBHOOK ---
// Ключ для сопоставления входящего сообщения с карточкой клиента.
// Отдаёт строку: нормализованный номер, а если номер непригоден — просто его цифры,
// чтобы сравнение всё равно могло сойтись.
const phoneKey = (phone) =>
  normalizePhone(phone).phone || String(phone || '').replace(/\D/g, '');

async function sendMessage(idInstance, apiTokenInstance, chatId, message) {
  try {
    const stateUrl = `https://api.green-api.com/waInstance${idInstance}/getStateInstance/${apiTokenInstance}`;
    const stateResponse = await axios.get(stateUrl, { timeout: 5000 });

    if (stateResponse.data?.stateInstance !== 'authorized') {
      return false;
    }

    const sendUrl = `https://api.green-api.com/waInstance${idInstance}/sendMessage/${apiTokenInstance}`;
    const response = await axios.post(
      sendUrl,
      { chatId, message },
      { timeout: 10000 }
    );

    return !!response.data?.idMessage;

  } catch (e) {
    return false;
  }
}

app.post(
  '/api/integrations/whatsapp/webhook',
  (req, res, next) => {

    express.json({ limit: '15mb' })(req, res, (err) => {
      if (err) {
        console.warn('⚠️ Webhook получил не-JSON данные. Игнорируем.');
        return res.status(200).send('OK');
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const body = req.body;
      const { typeWebhook, senderData, messageData, instanceData } = body;

      res.status(200).send('OK');
      if (!senderData?.chatId || typeWebhook !== 'incomingMessageReceived') return;
      if (messageData?.typeMessage !== 'textMessage') return;

      const chatId = senderData.chatId;
      if (chatId.includes('@g.us')) return;

      const rawPhone = chatId.replace('@c.us', '');
      const senderPhone = phoneKey(rawPhone);
      const text = (messageData.textMessageData.textMessage || '').trim().toLowerCase();

      const instanceId = String(instanceData?.idInstance || instanceData?.instanceId || body?.idInstance || '');
      if (!instanceId) return;

      // Поиск менеджера
      const managerResult = await pool.query(`
        SELECT id, name, whatsapp_settings
        FROM users
        WHERE whatsapp_settings->>'idInstance' = $1
        AND (whatsapp_settings->>'botEnabled')::boolean = true
        LIMIT 1
      `, [instanceId]);

      if (managerResult.rows.length === 0) return;

      const manager = managerResult.rows[0];
      const { id: managerId, name: managerName, whatsapp_settings: settings } = manager;
      const parsedSettings = typeof settings === 'string' ? JSON.parse(settings) : settings;
      if (!parsedSettings?.botEnabled) return;
      const companyName = parsedSettings?.companyName || 'Наша Компания';

      // Поиск клиента
      const customersResult = await pool.query(`
        SELECT id, data FROM data_items
        WHERE type = 'customers' AND user_id = $1
      `, [managerId]);

      const customerRow = customersResult.rows.find(row =>
        phoneKey(row.data?.phone || '') === senderPhone
      );

      if (!customerRow) return;

      const customerId = customerRow.id;
      let customerData = customerRow.data;

      if (customerData.lastBotResponse === undefined) customerData.lastBotResponse = null;
      if (customerData.lastNoContractsMessage === undefined) customerData.lastNoContractsMessage = null;

      // Поиск договоров
      const salesResult = await pool.query(`
        SELECT data FROM data_items
        WHERE user_id = $1 AND type = 'sales'
        AND data->>'customerId' = $2
        AND (data->>'status' = 'ACTIVE' OR data->>'status' = 'DRAFT')
      `, [managerId, String(customerId)]);

      const activeSales = salesResult.rows.map(r => r.data);

      const formatMoney = (amount) => Number(amount).toLocaleString('ru-RU').replace(',', ' ');
      const formatDate = (dateStr) => new Date(dateStr).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });

      // Проверка команд — теперь идёт ПЕРВОЙ: раньше бот отвечал "у вас нет
      // активных договоров" на ЛЮБОЕ входящее сообщение (если нет команды —
      // тоже), просто не чаще раза в сутки. Теперь бот вообще не реагирует на
      // произвольный текст — только на распознанные команды ниже.
      let command = null;
      if (text.includes('история') || text.includes('остаток') || text.includes('долг')) command = 'history';
      else if (text.includes('условия')) command = 'conditions';

      if (!command) return;

      // Проверка: нет договоров (тоже не чаще раза в сутки, но теперь только
      // в ответ на распознанную команду, а не на любое слово)
      if (activeSales.length === 0) {
        const now = Date.now();
        const lastMsg = customerData.lastNoContractsMessage || 0;
        if (!customerData.lastNoContractsMessage || (now - lastMsg) > (24 * 60 * 60 * 1000)) {
          await sendMessage(parsedSettings.idInstance, parsedSettings.apiTokenInstance, chatId,
            `Здравствуйте 👋 Я ассистент ${managerName}. У вас нет активных договоров.`);
          customerData.lastNoContractsMessage = now;
          await pool.query(`UPDATE data_items SET data = $1 WHERE id = $2`, [JSON.stringify({ ...customerData, lastNoContractsMessage: now }), customerId]);
        }
        return;
      }

      {
          if (customerData.lastCommandTime === undefined) {
    customerData.lastCommandTime = null;
  }
  if (customerData.lastCommand === undefined) {
    customerData.lastCommand = null;
  }

  // 🔥 ЗАЩИТА ОТ СПАМА: 30 секунд между одинаковыми командами
  const now = Date.now();
  const lastCommandTime = customerData.lastCommandTime || 0;
  const lastCommand = customerData.lastCommand;

  if (lastCommand === command && (now - lastCommandTime) < 30000) {
    const secondsLeft = Math.ceil((30000 - (now - lastCommandTime)) / 1000);
    // Можно отправить сообщение клиенту (опционально):
     await sendMessage(parsedSettings.idInstance, parsedSettings.apiTokenInstance, chatId,
     `⏳ Пожалуйста, подождите ${secondsLeft} сек. перед повторным запросом.`);
    return;
  }

        let responseText = '';

        if (command === 'history') {
  let totalDebt = 0;
  let totalMonthly = 0;
  const productsMap = new Map();

  for (const sale of activeSales) {
    const productName = sale.productName || sale.product || `Товар #${sale.id}`;

    if (!productsMap.has(productName)) {
      productsMap.set(productName, { name: productName, debt: 0, monthly: 0, payments: [] });
    }

    const productData = productsMap.get(productName);
    const paymentPlan = sale.paymentPlan || [];

    // 🔥 ЛОГИКА РАСЧЁТА ДОЛГА (как в React)
    const totalPlanAmount = paymentPlan.reduce((sum, p) => sum + (parseFloat(p.amount || p.sum || 0) || 0), 0);

    const totalRealMoney = paymentPlan
      .filter(p => p.isRealPayment === true)
      .reduce((sum, p) => sum + (parseFloat(p.amount || p.sum || 0) || 0), 0);

    const totalAllocated = paymentPlan
      .filter(p => p.isPaid && p.isRealPayment !== true)
      .reduce((sum, p) => sum + (parseFloat(p.amount || p.sum || 0) || 0), 0);

    let surplus = Math.max(0, totalRealMoney - totalAllocated);
    let currentDebt = 0;

    paymentPlan.forEach(p => {
      if (!p.isPaid && p.isRealPayment !== true) {
        const amountDue = parseFloat(p.amount || p.sum || 0) || 0;
        const covered = Math.min(amountDue, surplus);
        surplus = Math.max(0, surplus - covered);
        currentDebt += (amountDue - covered);
      }
    });
    currentDebt = Math.max(0, currentDebt);

    const monthly = parseFloat(sale.monthlyPayment || paymentPlan[0]?.amount || 0) || 0;
    productData.debt += currentDebt;
    productData.monthly += monthly;

    // История платежей
    const paidHistory = paymentPlan
      .filter(p => p.isPaid && p.isRealPayment !== false)
      .map(p => ({
        date: new Date(p.actualDate || p.date),
        amount: parseFloat(p.amount || p.sum || 0) || 0
      }))
      .filter(p => !isNaN(p.date.getTime()) && p.amount > 0);

    productData.payments.push(...paidHistory);
  }

  // 🔥 Формируем ответ
  responseText = `╔══════════════╗\n     *📋 Детали договоров*\n╚══════════════╝\n\n`;

  for (const [productName, data] of productsMap) {
    totalDebt += data.debt;
    totalMonthly += data.monthly;

    responseText += `━━━━━━━━━━━━━━━━━\n`;
    responseText += `🔹 *${productName}*\n`;
    responseText += `• Ежемесячный платёж: *${formatMoney(data.monthly)} ₽*\n`;

    if (data.debt > 0.01) {
      responseText += `• 🔴 Остаток долга: *${formatMoney(data.debt)} ₽*\n`;
    } else {
      responseText += `• ✅ Погашен полностью\n`;
    }

    if (data.payments.length > 0) {
      const uniquePayments = data.payments
        .sort((a, b) => b.date - a.date)
        .filter((p, i, arr) => {
          const prev = arr[i - 1];
          if (!prev) return true;
          return p.date.toISOString() !== prev.date.toISOString() || p.amount !== prev.amount;
        })
        .slice(0, 10);

      responseText += `\n📜 *История платежей:*\n`;
      for (const p of uniquePayments) {
        responseText += `   • ${formatDate(p.date)} — *${formatMoney(p.amount)} ₽* ✅\n`;
      }
    }
    responseText += `\n`;
  }

  // 🔥 ПОКАЗЫВАЕМ ОБЩИЙ ИТОГ ТОЛЬКО ЕСЛИ ТОВАРОВ > 1
  if (productsMap.size > 1) {
    responseText += `━━━━━━━━━━━━━━━━━\n`;
    responseText += `📊 *ОБЩИЙ ИТОГ:*\n`;
    responseText += `• Ежемесячно: *${formatMoney(totalMonthly)} ₽*\n`;
    responseText += `• Общий долг: *${formatMoney(totalDebt)} ₽*\n`;
  }
}
       else if (command === 'conditions') {
  const cleanCompany = (companyName || 'НашаКомпания').trim().replace(/\s+/g, '-');
  const baseUrl = 'https://rassrochka.pro';

  // 🔥 Читаем настройки калькулятора
  const calcSettings = parsedSettings?.calculator || {
    defaultInterestRate: 30,
    maxMonths: 12,
    termRates: []
  };

  const defaultRate = calcSettings.defaultInterestRate || 30;
  const maxMonths = calcSettings.maxMonths || 12;
  const termRates = calcSettings.termRates || [];

  // 🔥 Кодируем специальные ставки в короткий формат: 4:25,5:25,6:30
  const shortRules = termRates.length > 0
    ? termRates.map(r => `${r.months}:${r.rate}`).join(',')
    : null;

  // 🔥 Формируем ссылку с параметрами
  let calculatorUrl = `${baseUrl}/calc/${cleanCompany}?r=${defaultRate}`;
  if (shortRules) {
    calculatorUrl += `&l=${encodeURIComponent(shortRules)}`;
  }
  // Есть постоянная ссылка продавца (rassrochka.pro/c/название) — она короче и
  // знает всё: категории, скидку за взнос, округление
  try {
    const stable = await pool.query(
      `SELECT id, data->>'slug' AS slug FROM data_items WHERE user_id = $1 AND type = 'calculator_configs' AND data->>'stable' = 'true' LIMIT 1`,
      [managerId]
    );
    const row = stable.rows[0];
    if (row) calculatorUrl = `${baseUrl}/c/${row.slug || row.id.replace(/^cfg_/, '')}`;
  } catch (e) { /* остаётся прежняя ссылка */ }



  // Формируем красивое сообщение
  responseText = `╔════════════════╗
   *📝 Условия рассрочки*
╚════════════════╝\n\n`;

  responseText += `🏢 *${companyName}*\n\n`;
  responseText += `━━━━━━━━━━━━━━━━━\n\n`;
  responseText += `🔗 *Рассчитайте платёж онлайн:*\n`;
  responseText += `${calculatorUrl}\n\n`;
  responseText += `_(Нажмите на ссылку выше)_`;
}

        await sendMessage(parsedSettings.idInstance, parsedSettings.apiTokenInstance, chatId, responseText);

        const updatedCustomer = { ...customerData, lastBotResponse: command, lastCommand: command,              // ← Для защиты от повторов
          lastCommandTime: now, lastNoContractsMessage: customerData.lastNoContractsMessage };
        await pool.query(`UPDATE data_items SET data = $1 WHERE id = $2`, [JSON.stringify(updatedCustomer), customerId]);
        return;
      }

    } catch (error) {
      console.error('❌ Ошибка в вебхуке WhatsApp:', error.message);

    }
  }
);

// Send Verification Code
app.post('/api/auth/send-code', sendCodeLimiter, async (req, res) => {
  const { email, type } = req.body;

  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) return res.status(400).json({ msg: BAD_EMAIL_MSG });
  try {
    const userCheck = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
    const userExists = userCheck.rows.length > 0;

    if (type === 'REGISTER' && userExists) {
      return res.status(400).json({ msg: 'Пользователь с таким Email уже существует' });
    }
    if (type === 'RESET' && !userExists) {
      return res.status(400).json({ msg: 'Пользователь не найден' });
    }

    const code = generateCode();
    // 🔹 Было 10 минут — часть реальных ошибок регистрации оказалась "Код истёк" из-за
    // задержки доставки письма (почтовые провайдеры/мобильные сети). 15 минут даёт запас.
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

   await pool.query(`
      INSERT INTO verification_codes (email, code, expires_at, attempts)
      VALUES ($1, $2, $3, 0)
      ON CONFLICT (email)
      DO UPDATE SET code = $2, expires_at = $3, attempts = 0
    `, [normalizedEmail, code, expiresAt]);

    const subject = type === 'REGISTER'
      ? '🔐 Код подтверждения регистрации — FinUchet'
      : '🔄 Код восстановления пароля — FinUchet';

    // 🎨 Простой шаблон с инлайн-стилями (работает во всех почтовиках)
    const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc">
  <div style="max-width:480px;margin:20px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08)">
    
    <!-- Шапка с градиентом -->
    <div style="background:linear-gradient(135deg,#4f46e5,#7c3aed);padding:24px;text-align:center">
      <div style="color:#fff;font-size:20px;font-weight:600;margin-bottom:4px">FinUchet</div>
      <div style="color:rgba(255,255,255,0.9);font-size:16px">
        ${type === 'REGISTER' ? 'Добро пожаловать!' : 'Восстановление доступа'}
      </div>
    </div>
    
    <!-- Контент -->
    <div style="padding:28px 24px">
      <p style="margin:0 0 20px;color:#334155;font-size:15px;line-height:1.5">
        Здравствуйте!<br><br>
        ${type === 'REGISTER' 
          ? 'Подтвердите ваш email для завершения регистрации в FinUchet.' 
          : 'Используйте код ниже для сброса пароля.'}
      </p>
      
      <!-- Блок с кодом -->
      <div style="background:#f1f5f9;border:2px dashed:#cbd5e1;border-radius:10px;padding:20px;text-align:center;margin:24px 0">
        <div style="font-size:28px;font-weight:700;color:#1e293b;letter-spacing:6px;font-family:monospace">
          ${code}
        </div>
        <div style="color:#64748b;font-size:13px;margin-top:8px">⏱ Действителен 15 минут</div>
      </div>
      
      <p style="margin:0;color:#64748b;font-size:14px">
        💡  ${type === 'REGISTER' 
          ? 'Если вы не регистрировались, просто проигнорируйте это письмо.' 
          : 'Если вы не запрашивали сброс пароля, проигнорируйте это письмо.'}
      </p>
    </div>
    
    <!-- Футер -->
    <div style="background:#f8fafc;padding:16px 24px;text-align:center;border-top:1px solid #e2e8f0">
      
      <p style="margin:8px 0 0;color:#94a3b8;font-size:13px">
        © ${new Date().getFullYear()} FinUchet • <a href="https://rassrochka.pro" style="color:#4f46e5;text-decoration:none">rassrochka.pro</a>
      </p>
    </div>
    
  </div>
</body>
</html>
    `;

    // Текстовая версия для фолбэка
    const text = `Ваш код подтверждения для FinUchet: ${code}. Код действителен 15 минут.`;

    // 📧 Отправка с поддержкой HTML. Почта отвергла адрес — говорим сразу, а не
    // «Код отправлен»: иначе человек ждёт письмо, которого не будет
    const sent = await sendEmail(normalizedEmail, subject, text, html);
    if (!sent) {
      return res.status(502).json({ msg: 'Не удалось отправить письмо на этот адрес. Проверьте e-mail или попробуйте другой.' });
    }

    res.json({ msg: 'Код отправлен' });

  } catch (err) {
    console.error('Send Code Error:', err);
    res.status(500).json({ msg: 'Ошибка сервера при отправке кода' });
  }
});

app.post('/api/auth/register', registerLimiter, async (req, res) => {
  const { name, email, password, code, permissions, allowedInvestorIds } = req.body;
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) return res.status(400).json({ msg: BAD_EMAIL_MSG });

  // 🔒 Открытая регистрация создаёт ТОЛЬКО менеджера — role и managerId из тела запроса
  // игнорируются. Сотрудники и инвесторы заводятся авторизованным менеджером через
  // /api/users/manage, где managerId берётся из его сессии и проверяются лимиты тарифа.
  //
  // Раньше их принимали снаружи: в БД роль уже подменялась на 'manager', но JWT всё равно
  // выписывался с ролью из запроса — а доступ строится на роли из токена (см. adminAuth),
  // поэтому role:'admin' открывал данные всех тенантов. Второе следствие — role:'employee'
  // с чужим managerId давал доступ к данным чужого менеджера через getTargetUserId.
  const safeRole = 'manager';
  const safeManagerId = null;

  try {
    // 1. Verify Code
    const codeCheck = await pool.query('SELECT * FROM verification_codes WHERE email = $1', [normalizedEmail]);
    if (codeCheck.rows.length === 0) {
      return res.status(400).json({ msg: 'Сначала запросите код' });
    }
    const record = codeCheck.rows[0];
    if (new Date() > new Date(record.expires_at)) {
      return res.status(400).json({ msg: 'Код истек' });
    }
    if (record.code !== code) {
      return res.status(400).json({ msg: 'Неверный код' });
    }

    // 2. Check User Existence
    const userCheck = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
    if (userCheck.rows.length > 0) {
      return res.status(400).json({ msg: 'Пользователь уже существует' });
    }

    const id = safeRole === 'investor' ? `u_inv_${Date.now()}` : (safeRole === 'employee' ? `u_emp_${Date.now()}` : `u_${Date.now()}`);
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Initial Subscription (3 Days Trial) for Managers
    let subscription = null;
    if (safeRole === 'manager') {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 3);
      subscription = {
        plan: 'TRIAL',
        expiresAt: expiresAt.toISOString()
      };
    }
    
    // 🎁 Реферальная программа. Код выдаётся только менеджерам: сотрудники и инвесторы —
    // подчинённые учётные записи, приглашать они никого не могут.
    const referralCode = safeRole === 'manager'
      ? crypto.createHash('md5').update(id + 'finuchet-ref').digest('hex').slice(0, 8).toUpperCase()
      : null;

    // Кто пригласил. Проверяем существование кода на сервере, а не доверяем клиенту.
    let referredBy = null;
    if (safeRole === 'manager' && req.body.referralCode) {
      const ref = await pool.query(
        `SELECT id FROM users WHERE referral_code = $1 AND role = 'manager' LIMIT 1`,
        [String(req.body.referralCode).trim().toUpperCase()]
      );
      // Пригласить самого себя нельзя: id нового пользователя ещё не существует,
      // но код мог быть подставлен от уже существующего аккаунта того же человека —
      // на этот случай ниже, при начислении награды, стоит проверка по e-mail и телефону.
      if (ref.rowCount > 0 && ref.rows[0].id !== id) {
        referredBy = ref.rows[0].id;
      }
    }

    // Insert User
    await pool.query(
      `INSERT INTO users (id, name, email, password, role, manager_id, permissions, allowed_investor_ids, subscription, referral_code, referred_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        name,
        normalizedEmail,
        hashedPassword,
        safeRole,
        safeManagerId,
        JSON.stringify(permissions || {}),
        JSON.stringify(allowedInvestorIds || []),
        subscription ? JSON.stringify(subscription) : null,
        referralCode,
        referredBy
      ]
    );
    
    // Clean up code
      await pool.query('DELETE FROM verification_codes WHERE email = $1', [normalizedEmail]);
    
    // Create default account for managers
    if (safeRole === 'manager') {
      const accId = `acc_main_${id}`;
      const accData = { id: accId, userId: id, name: 'Основной счет', type: 'MAIN' };
      await pool.query(
        `INSERT INTO data_items (id, user_id, type, data) VALUES ($1, $2, $3, $4)`,
        [accId, id, 'accounts', JSON.stringify(accData)]
      );
    }
    
    // Токен выписываем строго по safeRole: именно из него берётся роль при проверке доступа
    const token = jwt.sign({ id, role: safeRole, managerId: safeManagerId }, JWT_SECRET, { expiresIn: '90d' });
    res.json({ token, user: { id, name, email: normalizedEmail, role: safeRole, managerId: safeManagerId, permissions, allowedInvestorIds, subscription } });
  } catch (err) {
    console.error('Register Error:', err);
    res.status(500).send('Server error');
  }
});

app.post('/api/auth/reset-password', resetPasswordLimiter, async (req, res) => {
  const { email, code, newPassword } = req.body;
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return res.status(400).json({ msg: BAD_EMAIL_MSG });
  try {
    // 1. Verify Code
    const codeCheck = await pool.query('SELECT * FROM verification_codes WHERE email = $1', [normalizedEmail]);
    if (codeCheck.rows.length === 0) {
      return res.status(400).json({ msg: 'Сначала запросите код' });
    }
    const record = codeCheck.rows[0];
    if (new Date() > new Date(record.expires_at)) {
      return res.status(400).json({ msg: 'Код истек' });
    }
    if (record.code !== code) {
      return res.status(400).json({ msg: 'Неверный код' });
    }
    
    // 2. Update Password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    await pool.query('UPDATE users SET password = $1, updated_at = NOW() WHERE LOWER(email) = $2', [hashedPassword, normalizedEmail]);
    
    // Clean up code
    await pool.query('DELETE FROM verification_codes WHERE email = $1', [normalizedEmail]);
    res.json({ msg: 'Пароль успешно изменен' });
  } catch (err) {
    console.error('Reset Password Error:', err);
    res.status(500).send('Server error');
  }
});

// ✅ ИСПРАВЛЕННЫЙ ЛОГИН С RATE LIMITING
app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ msg: 'Email и пароль обязательны' });
    }
    const normalizedEmail = normalizeEmail(email);

    try {
        // Без учёта регистра: сотрудников и инвесторов раньше сохраняли с адресом как набрали
        // («Sher…@») — и они не могли войти, вход искал строку в нижнем регистре
        const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
        if (result.rows.length === 0) return res.status(400).json({ msg: 'Неверные учетные данные' });
        
        const user = result.rows[0];

        if (user.blocked) {
            return res.status(403).json({ msg: 'Аккаунт заблокирован. Обратитесь в поддержку.', code: 'BLOCKED' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ msg: 'Неверные учетные данные' });

        // 🔥 Подставляем подписку владельца для сотрудника
        let subscription = user.subscription;
        if (user.role === 'employee' && user.manager_id) {
            const managerRes = await pool.query('SELECT subscription FROM users WHERE id = $1', [user.manager_id]);
            if (managerRes.rows.length > 0 && managerRes.rows[0].subscription) {
                subscription = managerRes.rows[0].subscription;
            }
        }

        const token = jwt.sign({ id: user.id, role: user.role, managerId: user.manager_id }, JWT_SECRET, { expiresIn: '90d' });
        
        res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                role: user.role,
                managerId: user.manager_id,
                permissions: user.permissions,
                allowedInvestorIds: user.allowed_investor_ids,
                fullAccessInvestorIds: user.full_access_investor_ids,
                profitPercentage: user.profit_percentage !== null && user.profit_percentage !== undefined ? Number(user.profit_percentage) : undefined,
                profitBase: user.profit_base || undefined,
                profitReducesManager: user.profit_reduces_manager !== false,
            profitSource: user.profit_source || undefined,
            profitSince: toDateString(user.profit_since),
                profitSource: user.profit_source || undefined,
                profitSince: toDateString(user.profit_since),
                subscription: subscription, // <- Передаем подписку владельца!
                whatsapp_settings: user.whatsapp_settings
            }
        });
    } catch (err) {
        console.error('Login Error:', err);
        res.status(500).send('Server error');
    }
});

// Get current user
app.get('/api/auth/me', auth, async (req, res) => {
    try {
        // 🔥 ДОБАВИЛИ permissions и allowed_investor_ids в SELECT
        const result = await pool.query(
            'SELECT id, name, email, phone, role, manager_id, subscription, whatsapp_settings, api_key, permissions, allowed_investor_ids, full_access_investor_ids, blocked, partner_percent FROM users WHERE id = $1',
            [req.user.id]
        );
        if (result.rows.length === 0) return res.status(404).json({ msg: 'User not found' });
        const user = result.rows[0];

        if (user.blocked) {
            return res.status(403).json({ msg: 'Аккаунт заблокирован. Обратитесь в поддержку.', code: 'BLOCKED' });
        }

        // 🔥 НАСЛЕДОВАНИЕ ТАРИФА: Если это сотрудник, подставляем подписку менеджера
        let subscription = user.subscription;
        if (user.role === 'employee' && user.manager_id) {
            const managerRes = await pool.query('SELECT subscription FROM users WHERE id = $1', [user.manager_id]);
            if (managerRes.rows.length > 0 && managerRes.rows[0].subscription) {
                subscription = managerRes.rows[0].subscription;
            }
        }

        res.json({
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            role: user.role,
            managerId: user.manager_id,
            subscription: subscription, // <- Подписка владельца
            whatsapp_settings: user.whatsapp_settings,
            permissions: user.permissions, // 🔥 ВОЗВРАЩАЕМ ПРАВА (canEdit, canDelete)
            allowedInvestorIds: user.allowed_investor_ids, // 🔥 ВОЗВРАЩАЕМ СПИСОК ИНВЕСТОРОВ
            fullAccessInvestorIds: user.full_access_investor_ids,
            profitPercentage: user.profit_percentage !== null && user.profit_percentage !== undefined ? Number(user.profit_percentage) : undefined,
            profitBase: user.profit_base || undefined,
            profitReducesManager: user.profit_reduces_manager !== false,
            // Процент партнёра нужен интерфейсу, чтобы решить, показывать ли пункт
            // «Бизнес-партнёр». Сами суммы приходят отдельным запросом.
            partnerPercent: user.partner_percent !== null && user.partner_percent !== undefined
                ? Number(user.partner_percent) : undefined,
            apiKey: user.role === 'admin' ? user.api_key : undefined
        });
    } catch (err) {
        console.error('Me Error:', err);
        res.status(500).send('Server error');
    }
});

// Update WhatsApp Settings
app.post('/api/user/whatsapp', auth, async (req, res) => {
  const settings = req.body;
  try {
    // Green API — с тарифа «Стандарт». Кто подключил его раньше на «Старте» или
    // «Пробном», работает как прежде: не пускаем только новое подключение —
    // включение заново или другие ключи.
    if (settings?.enabled && settings.provider !== 'builtin' && req.user.role !== 'admin') {
      const cur = await pool.query('SELECT subscription, whatsapp_settings FROM users WHERE id = $1', [req.user.id]);
      const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
      const plan = getEffectivePlan(parse(cur.rows[0]?.subscription)) || 'TRIAL';
      if (plan === 'START' || plan === 'TRIAL') {
        const old = parse(cur.rows[0]?.whatsapp_settings) || {};
        const alreadyConnected = old.enabled && old.provider !== 'builtin' && old.idInstance && old.idInstance === settings.idInstance;
        if (!alreadyConnected) {
          return res.status(403).json({ error: 'Недоступно на вашем тарифе', msg: 'WhatsApp-напоминания — с тарифа «Стандарт».' });
        }
      }
    }
    await pool.query('UPDATE users SET whatsapp_settings = $1, updated_at = NOW() WHERE id = $2',
      [JSON.stringify(settings), req.user.id]
    );
    res.json({ success: true });
  } catch (e) {
    console.error("WhatsApp settings update error:", e);
    res.status(500).send('Server Error');
  }
});

// Subscription Management (только admin — обновление через UI не поддерживается, используется webhook)
app.post('/api/user/subscription', auth, async (req, res) => {
  const { plan, months } = req.body;

  if (req.user.role !== 'admin') {
    return res.status(403).json({ msg: 'Forbidden' });
  }

  const VALID_PLANS = ['TRIAL', 'START', 'STANDARD', 'BUSINESS'];
  if (!VALID_PLANS.includes(plan)) {
    return res.status(400).json({ msg: 'Invalid plan' });
  }
  if (!months || months < 1 || months > 24) {
    return res.status(400).json({ msg: 'Invalid months (1–24)' });
  }
  
  try {
    const userResult = await pool.query('SELECT subscription FROM users WHERE id = $1', [req.user.id]);
    let currentSub = userResult.rows[0]?.subscription || { plan: 'TRIAL', expiresAt: new Date().toISOString() };
    
    let newExpiresAt = new Date(currentSub.expiresAt);
    if (newExpiresAt < new Date()) {
      newExpiresAt = new Date();
    }
    newExpiresAt = addMonthsClamped(newExpiresAt, Number(months));
    
    const updatedSub = {
      plan: plan,
      expiresAt: newExpiresAt.toISOString()
    };
    
    await pool.query('UPDATE users SET subscription = $1 WHERE id = $2', [JSON.stringify(updatedSub), req.user.id]);
    res.json({ subscription: updatedSub });
  } catch (e) {
    console.error("Subscription update error:", e);
    res.status(500).send('Server Error');
  }
});


app.get('/api/data', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);

    if (!canAccessUserData(req.user, targetUserId)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }

    const cashOwner = req.user.role === 'investor' ? req.user.managerId : targetUserId;
    if (cashOwner) await settleInvestorCash(cashDeps, cashOwner);
    await poolAccountingService.settleOwner(cashOwner);

    let query;
    let params;

    // 🔹 ОПТИМИЗИРОВАННЫЕ ЗАПРОСЫ (без вложенных подзапросов)
    if (req.user.role === 'manager' || req.user.role === 'admin') {
      // 🔑 Используем UNION вместо OR — работает в 10-50 раз быстрее
      query = `
        SELECT * FROM data_items WHERE user_id = $1
        UNION
        SELECT * FROM data_items WHERE type = 'investors' AND data->>'userId' = $1
        UNION
        SELECT d.* FROM data_items d
        INNER JOIN data_items inv ON d.data->>'ownerId' = inv.data->>'id'
        WHERE d.type IN ('accounts') AND inv.type = 'investors' AND inv.data->>'userId' = $1
        UNION
        SELECT d.* FROM data_items d
        INNER JOIN data_items acc ON d.data->>'accountId' = acc.data->>'id'
        INNER JOIN data_items inv ON acc.data->>'ownerId' = inv.data->>'id'
        WHERE d.type IN ('sales', 'expenses') AND inv.type = 'investors' AND inv.data->>'userId' = $1
      `;
      params = [targetUserId];
    } else if (req.user.role === 'investor') {
      query = `
        SELECT * FROM data_items WHERE user_id = $1
        UNION
        SELECT * FROM data_items WHERE type = 'investors' AND data->>'id' = $1
        UNION
        SELECT * FROM data_items WHERE type = 'accounts' AND data->>'ownerId' = $1
        UNION
        SELECT d.* FROM data_items d
        INNER JOIN data_items acc ON d.data->>'accountId' = acc.data->>'id'
        WHERE d.type IN ('sales', 'expenses') AND acc.type = 'accounts' AND acc.data->>'ownerId' = $1
        UNION
        -- Общий пул: владельца (ownerId) у него нет, участники — в poolMemberIds.
        -- Без этого участник пула, вошедший под своим логином, видел пустой кабинет.
        SELECT * FROM data_items WHERE type = 'accounts' AND data->>'type' = 'POOL' AND data->'poolMemberIds' ? $1
        UNION
        SELECT d.* FROM data_items d
        INNER JOIN data_items acc ON d.data->>'accountId' = acc.data->>'id' AND acc.user_id = d.user_id
        WHERE d.type IN ('sales', 'expenses') AND acc.type = 'accounts'
          AND acc.data->>'type' = 'POOL' AND acc.data->'poolMemberIds' ? $1
        UNION
        -- Совместный договор (Sale.funding): счёт инвестора — один из финансирующих
        SELECT d.* FROM data_items d
        INNER JOIN data_items acc ON acc.user_id = d.user_id AND acc.type = 'accounts'
          AND d.data->'funding' @> jsonb_build_array(jsonb_build_object('accountId', acc.data->>'id'))
        WHERE d.type = 'sales'
          AND (acc.data->>'ownerId' = $1 OR (acc.data->>'type' = 'POOL' AND acc.data->'poolMemberIds' ? $1))
      `;
      params = [targetUserId];
    } else {
      // Для сотрудников и остальных — простой запрос
      query = 'SELECT * FROM data_items WHERE user_id = $1';
      params = [targetUserId];
    }

    const itemsResult = await pool.query(query, params);

    const result = {
      customers: [], products: [], sales: [], expenses: [],
      accounts: [], investors: [], partnerships: [], suppliers: [], tasks: [],
      stockMovements: [], retailSales: [], warehouses: [], customerRecords: [], settings: null
    };

    itemsResult.rows.forEach(row => {
      if (row.type === 'settings') {
        result.settings = row.data;
      } else if (result[row.type]) {
        // 🔑 Для инвесторов: менеджер видит только своих
        if (row.type === 'investors' && (req.user.role === 'manager' || req.user.role === 'admin')) {
          if (row.data.userId === req.user.id || row.data.userId === undefined) {
            result[row.type].push(row.data);
          }
        } else {
          result[row.type].push(row.data);
        }
      }
    });

    // Подключение WhatsApp — из users.whatsapp_settings: им пользуются рассылка,
    // отправка документов и FinUchetGPT. В общих настройках оно отставало, когда
    // подключение меняли не с экрана настроек (встроенный WhatsApp на сервере,
    // отключение в админке) — и приложение считало WhatsApp подключённым, хотя
    // его не было, или наоборот. Шаблоны сообщений — свои, если на сервере их нет.
    if ((req.user.role === 'manager' || req.user.role === 'admin') && result.settings) {
      const wa = (await pool.query('SELECT whatsapp_settings FROM users WHERE id = $1', [targetUserId])).rows[0]?.whatsapp_settings;
      const waObj = typeof wa === 'string' ? JSON.parse(wa) : wa;
      if (waObj && typeof waObj === 'object') {
        const local = result.settings.whatsapp || {};
        result.settings = { ...result.settings, whatsapp: { ...local, ...waObj, templates: waObj.templates || local.templates } };
      }
    }

    // Остальные участники пулов инвестора. Без них доля считалась бы так, будто весь
    // капитал пула — его (100% вместо реальных 30%), и кабинет показывал бы чужую
    // прибыль своей. Отдаём только то, что нужно для расчёта долей, — без имён и контактов.
    if (req.user.role === 'investor') {
      const co = await pool.query(
        `SELECT DISTINCT ON (inv.data->>'id') inv.data FROM data_items acc
         INNER JOIN data_items inv ON inv.user_id = acc.user_id AND inv.type = 'investors'
           AND acc.data->'poolMemberIds' ? (inv.data->>'id')
         WHERE acc.type = 'accounts' AND acc.data->>'type' = 'POOL'
           AND acc.data->'poolMemberIds' ? $1 AND inv.data->>'id' <> $1`,
        [targetUserId]
      );
      co.rows.forEach(({ data }) => result.investors.push({
        id: data.id,
        userId: data.userId,
        name: 'Участник пула',
        initialAmount: data.initialAmount,
        profitPercentage: data.profitPercentage,
        joinedDate: data.joinedDate,
        leftPoolDate: data.leftPoolDate,
        investmentPeriods: data.investmentPeriods,
      }));
    }

    if(req.user.role==='investor') result.accounts=result.accounts.map(a=>require('./pools/view').poolAccountForViewer(a,req.user));

    // Fetch Employees
    let employees = [];
    if (req.user.role === 'manager' || req.user.role === 'admin') {
      const usersResult = await pool.query(
        'SELECT * FROM users WHERE manager_id = $1 AND role = $2',
        [req.user.id, 'employee']
      );
      employees = usersResult.rows.map(u => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        permissions: u.permissions,
        allowedInvestorIds: u.allowed_investor_ids,
        fullAccessInvestorIds: u.full_access_investor_ids,
        // Мотивация сотрудника: процент, база расчёта и влияние на прибыль менеджера
        profitPercentage: u.profit_percentage !== null && u.profit_percentage !== undefined ? Number(u.profit_percentage) : undefined,
        profitBase: u.profit_base || undefined,
        profitReducesManager: u.profit_reduces_manager !== false,
        profitSource: u.profit_source || undefined,
        profitSince: toDateString(u.profit_since)
      }));
    }

    let finalResult = { ...result, employees };
    if(req.user.role==='investor')finalResult.customerRecords=[];

    // 🔥 ИСПРАВЛЕНО: allowed_investor_ids отсутствовал в JWT (там только id/role/managerId),
    // поэтому фильтрация раньше никогда не срабатывала — сотрудник видел весь датасет менеджера.
    // Теперь берём актуальные права доступа прямо из БД.
    if (req.user.role === 'employee') {
      const empResult = await pool.query(
        'SELECT permissions, allowed_investor_ids, full_access_investor_ids FROM users WHERE id = $1',
        [req.user.id]
      );
      const allowedIds = parseAllowedInvestorIds(empResult.rows[0]?.allowed_investor_ids);
      const fullAccessIds = parseAllowedInvestorIds(empResult.rows[0]?.full_access_investor_ids);
      const rawPerms = empResult.rows[0]?.permissions;
      const empPerms = (typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms) || {};
      finalResult = filterDataForEmployee(finalResult, allowedIds, fullAccessIds, req.user.id, empPerms);
    }

    if(req.user.role==='employee') finalResult.accounts=finalResult.accounts.map(a=>require('./pools/view').poolAccountForViewer(a,req.user));

    // 🔒 Кто из инвесторов сверх лимита тарифа. Считаем на сервере и отдаём готовым списком,
    // чтобы интерфейс и проверки при записи опирались на одно и то же правило и не разошлись.
    try {
      const { limit, lockedIds, lockedAccountIds } = await getInvestorLimitState(targetUserId);
      finalResult.investorLimit = limit;
      finalResult.lockedInvestorIds = lockedIds;
      finalResult.lockedAccountIds = lockedAccountIds || [];
    } catch (e) {
      console.error('⚠️ Не удалось вычислить лимит инвесторов:', e.message);
      finalResult.lockedInvestorIds = [];
      finalResult.lockedAccountIds = [];
    }

    res.json(finalResult);
  } catch (err) {
    console.error('❌ /api/data error:', err);
    res.status(500).send('Server Error');
  }
});





app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Окно обновления APK отключено. Endpoint сохраняем для старого веб-кода в кеше:
// 0 — сигнал не предлагать обновление при любом установленном versionCode,
// а не номер APK на раздаче. Сам файл по-прежнему можно скачать вручную с сайта.
app.get('/api/app-version', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    androidVersionCode: 0,
    apkUrl: '/downloads/finuchet.apk'
  });
});

// 🔹 Явная поддержка HEAD (для быстрого пинга без тела ответа)
app.head('/api/health', (req, res) => {
  res.status(200).end();
});


app.patch('/api/data/sales/:id/guarantor', auth, poolTransactions.middleware, require('./saleGuarantor').createGuarantorHandler({pool,getTargetUserId,canAccessUserData,getSubscriptionState,checkEmployeeWriteAccess}));

const customerRecordHandlers=require('./customerRecords').createCustomerRecordHandlers({pool,getTargetUserId,canAccessUserData,getSubscriptionState,filterDataForEmployee});
app.post('/api/data/customerRecords',auth,customerRecordHandlers.save);
app.delete('/api/data/customerRecords/:id',auth,customerRecordHandlers.remove);

app.post('/api/data/:type', auth, poolTransactions.middleware, async (req, res) => {
  try {
    const { type } = req.params;
    if (!VALID_DATA_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Недопустимый тип данных' });
    }

    const itemData = req.body;

    // 🔹 ЗАЩИТА: проверяем, что данные — объект, а не массив или пустота
    if (!itemData || typeof itemData !== 'object' || Array.isArray(itemData)) {
      return res.status(400).json({
        error: 'Неверный формат данных. Ожидался объект с полем id.'
      });
    }

    if (!itemData.id) {
      return res.status(400).json({ error: 'Отсутствует ID элемента' });
    }

    let targetUserId = getTargetUserId(req.user);
    const poolPrevious = (await pool.query('SELECT data FROM data_items WHERE user_id=$1 AND type=$2 AND id=$3', [targetUserId,type,itemData.id])).rows[0]?.data;
    await poolAccountingService.guardWrite(targetUserId,type,itemData,poolPrevious);

    if (!canAccessUserData(req.user, targetUserId)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }

    // 🔒 Без активной подписки запись данных закрыта полностью: ни новых договоров,
    // ни платежей, ни правок. Раньше это проверялось только на клиенте (checkAccess('WRITE')),
    // то есть пряталось в интерфейсе, но запрос к API всё равно проходил.
    // Настройки оставляем доступными — иначе нельзя выключить, например, авторассылку,
    // которая продолжает писать клиентам от имени пользователя.
    if (type !== 'settings') {
      const sub = await getSubscriptionState(targetUserId);
      if (sub.expired) {
        return res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          msg: 'Срок действия подписки истёк.',
          hint: 'Продлите тариф, чтобы снова вести учёт: создавать договоры и проводить платежи.'
        });
      }
    }

    // 🔒 Права сотрудника и его область счетов — проверяются здесь, а не только в интерфейсе
    const empCheck = await checkEmployeeWriteAccess({
      user: req.user, type, itemId: itemData.id, accountId: itemData.accountId, isDelete: false, item: itemData
    });
    if (!empCheck.ok) return res.status(empCheck.status).json(empCheck.body);

    // 🔒 Вторая печатная форма договора — со «Стандарта». Настройки НЕ отклоняем
    // целиком, а возвращаем форму к базовой: настройки сохраняются одним объектом,
    // и отказ из-за одного поля запер бы человеку весь экран настроек после
    // понижения тарифа. Выбор молча вернётся к «Договору 1» — ровно это и
    // покажет интерфейс.
    if (type === 'settings') {
      const tplAccess = await checkFeatureAccess(targetUserId, 'contractTemplates');
      try { await require('./contractTemplates/settings').validateCustomSettings(pool, req.user, targetUserId, itemData, tplAccess.allowed); }
      catch (e) { return res.status(e.status || 400).json({msg:e.message}); }
      if (!tplAccess.allowed) itemData.contractTemplate = 'MODERN';
    }
    if (type === 'sales') {
      try {
        const allowed = (await checkFeatureAccess(targetUserId, 'contractTemplates')).allowed;
        await require('./contractTemplates/settings').stampSaleTemplate(pool, targetUserId, itemData, allowed);
      } catch (e) { return res.status(e.status || 400).json({msg:e.message}); }
    }

    // 🔒 Модуль "Магазин и склад" — только тариф BUSINESS_PRO. Раньше проверялось
    // лишь в интерфейсе, то есть тариф обходился прямым запросом к API.
    if (SHOP_DATA_TYPES.includes(type)) {
      const shopAccess = await checkFeatureAccess(targetUserId, 'shop');
      if (!shopAccess.allowed) {
        return res.status(403).json({ msg: shopAccess.msg, hint: shopAccess.hint });
      }
    }

    // 🔒 Модуль "Партнеры" (поставщики) — только тариф BUSINESS_PRO
    if (type === 'suppliers' || (type === 'sales' && itemData.supplierId) || (type === 'expenses' && itemData.supplierId)) {
      const featureAccess = await checkFeatureAccess(targetUserId, 'suppliers');
      if (!featureAccess.allowed) {
        return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
      }
    }

    // 🔒 Лимит инвесторов по тарифу. Проверяем ЗДЕСЬ, а не только при заведении логина:
    // инвестор без e-mail логина не создаёт, и раньше лимит обходился простым незаполнением
    // почты. Правка уже существующего инвестора разрешена всегда — иначе пользователь,
    // оказавшийся сверх лимита после понижения тарифа, не смог бы ничего исправить.
    if (type === 'investors') {
      const { limit, lockedIds, plan } = await getInvestorLimitState(targetUserId);
      if (limit !== -1) {
        const existsRes = await pool.query(
          `SELECT 1 FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'investors'`,
          [itemData.id, targetUserId]
        );
        const isNew = existsRes.rowCount === 0;

        if (isNew) {
          const countRes = await pool.query(
            `SELECT COUNT(*)::int AS c FROM data_items WHERE user_id = $1 AND type = 'investors'`,
            [targetUserId]
          );
          if (countRes.rows[0].c >= limit) {
            console.log(`🚫 LIMIT_HIT investors: user=${targetUserId}, plan=${plan}, current=${countRes.rows[0].c}, limit=${limit}`);
            return res.status(403).json({
              code: 'INVESTOR_LIMIT',
              msg: `На тарифе «${plan}» доступен ${limit === 1 ? 'только 1 инвестор' : `${limit} инвесторов`}. Сейчас у вас ${countRes.rows[0].c}.`,
              hint: 'Повысьте тариф, чтобы добавить больше инвесторов.',
              details: { current: countRes.rows[0].c, limit, plan }
            });
          }
        } else if (lockedIds.includes(itemData.id)) {
          // Заблокированного инвестора менять нельзя — иначе через правку доли можно
          // продолжать им пользоваться в обход лимита
          return res.status(403).json({
            code: 'INVESTOR_LOCKED',
            msg: 'Этот инвестор заблокирован: он сверх лимита вашего тарифа.',
            hint: 'Повысьте тариф, чтобы снова работать с ним.'
          });
        }
      }
    }

    // 🔒 Операции с заблокированным инвестором и по его счёту закрыты до повышения тарифа.
    // Сами данные и история расчётов при этом сохраняются нетронутыми.
    //
    // Счёт проверяем отдельно от инвестора: без этого деньги можно было бы проводить
    // через тот же счёт, просто не указывая инвестора в операции.
    if (type === 'expenses' || type === 'sales' || type === 'accounts') {
      const { lockedIds, lockedAccountIds } = await getInvestorLimitState(targetUserId);

      if (itemData.investorId && lockedIds.includes(itemData.investorId)) {
        return res.status(403).json({
          code: 'INVESTOR_LOCKED',
          msg: 'Инвестор заблокирован: он сверх лимита вашего тарифа.',
          hint: 'Повысьте тариф, чтобы проводить операции с этим инвестором.'
        });
      }

      // Для самого счёта проверяем его id, для операций — счёт, по которому они идут
      const touchedAccount = type === 'accounts' ? itemData.id : itemData.accountId;
      if (touchedAccount && lockedAccountIds.includes(touchedAccount)) {
        return res.status(403).json({
          code: 'ACCOUNT_LOCKED',
          msg: 'Счёт заблокирован: он принадлежит инвестору сверх лимита вашего тарифа.',
          hint: 'Повысьте тариф, чтобы снова проводить операции по этому счёту.'
        });
      }
    }

    // 🔒 Общий инвестиционный пул (Account.type === 'POOL') — только тариф BUSINESS_PRO.
    // Проценты участников пула независимы друг от друга (каждый применяется только к части
    // прибыли, приходящейся на капитал именно этого инвестора — см. getAccountShares в
    // src/utils.ts), поэтому проверять их сумму на превышение 100% не нужно.
    if (type === 'accounts' && itemData.type === 'POOL') {
      const featureAccess = await checkFeatureAccess(targetUserId, 'investorPools');
      if (!featureAccess.allowed) {
        return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
      }
    }

    // 🔒 Задачи — тарифы Бизнес и Бизнес Pro. Плюс сотрудник вправе трогать только то,
    // что назначено лично ему: без этой проверки он мог бы переписать любую задачу
    // менеджера, ведь пишет он в данные менеджера (targetUserId).
    let taskNotifyContext = null;
    if (type === 'tasks') {
      const featureAccess = await checkFeatureAccess(targetUserId, 'tasks');
      if (!featureAccess.allowed) {
        return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
      }

      const existingTaskRes = await pool.query(
        `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'tasks'`,
        [itemData.id, targetUserId]
      );
      const existingTask = existingTaskRes.rows[0]?.data || null;

      if (req.user.role === 'employee') {
        const ownsIt = itemData.assigneeId === req.user.id
          && (!existingTask || existingTask.assigneeId === req.user.id);
        if (!ownsIt) {
          return res.status(403).json({ error: 'Можно изменять только свои задачи' });
        }
      }

      taskNotifyContext = { existingTask, isNew: !existingTask };
    }

    // 🔔 Контекст для уведомлений о событиях (новый договор / платёж / закрытие / расход)
    let saleNotifyContext = null;
    let expenseIsNew = false;
    if (type === 'expenses') {
      const existsExpense = await pool.query(
        `SELECT 1 FROM data_items WHERE id = $1 AND type = 'expenses'`,
        [itemData.id]
      );
      expenseIsNew = existsExpense.rows.length === 0;
    }

    // 🔥 Проверка лимита договоров
    if (type === 'sales' && itemData.status !== 'DELETED') {
      const exists = await pool.query(
        `SELECT data FROM data_items WHERE id = $1 AND type = 'sales'`,
        [itemData.id]
      );
      const action = exists.rows.length > 0 ? 'update' : 'create';
      saleNotifyContext = { action, existingSale: exists.rows[0]?.data || null };

      const limitCheck = await checkContractLimit(targetUserId, action, itemData);
      if (!limitCheck.allowed) {
        return res.status(403).json({
          msg: limitCheck.msg,
          details: limitCheck.details,
          hint: limitCheck.hint
        });
      }

      // Совместное финансирование (Sale.funding) — «Бизнес» и «Бизнес Pro».
      // Проверяем только новые или изменённые доли: платёж по договору сохраняется
      // всем договором, и после понижения тарифа уже совместные договоры должны
      // принимать платежи как раньше. Сумма основного счёта в «изменение» не
      // входит — она выводится из закупа (fundingKey в shared/funding.js).
      const F = await getFundingModule();
      const prevSaleData = exists.rows[0]?.data || null;
      const newKey = F.fundingKey(itemData);
      if (newKey !== null && newKey !== F.fundingKey(prevSaleData)) {
        const owner = await pool.query('SELECT subscription FROM users WHERE id = $1', [targetUserId]);
        const plan = getEffectivePlan(owner.rows[0]?.subscription);
        if (plan !== 'BUSINESS' && plan !== 'BUSINESS_PRO') {
          return res.status(403).json({ msg: 'Закуп с нескольких счетов доступен на тарифах «Бизнес» и «Бизнес Pro».' });
        }
        const norm = F.normalizeFunding(itemData);
        if (!norm.funding) {
          const why = {
            exceeds_purchase: 'С основного счёта должна остаться часть закупа.',
            invalid: 'Проверьте счета закупа: у каждого — сумма больше нуля, счета не повторяются.',
            primary_changed: 'Первым в финансировании должен быть основной счёт договора.',
          }[norm.reason] || 'Закуп с нескольких счетов — только для товара, купленного за свои деньги.';
          return res.status(400).json({ msg: why });
        }
        // Счета — только свои: чужой id не должен попасть в договор
        const ids = norm.funding.map(x => x.accountId);
        const own = await pool.query(
          `SELECT data->>'id' AS id FROM data_items WHERE type = 'accounts' AND user_id = $1 AND data->>'id' = ANY($2)`,
          [targetUserId, ids]
        );
        if (new Set(own.rows.map(r => r.id)).size !== new Set(ids).size) {
          return res.status(400).json({ msg: 'Счёт закупа не найден.' });
        }
        // Сотрудник тратит деньги только тех счетов, к которым у него доступ
        for (const accId of ids.slice(1)) {
          const accCheck = await checkEmployeeWriteAccess({
            user: req.user, type, itemId: itemData.id, accountId: accId, isDelete: false, item: itemData
          });
          if (!accCheck.ok) return res.status(accCheck.status).json(accCheck.body);
        }
      }
      // Доли — всегда по правилам: старая версия приложения могла сменить закуп,
      // счёт или поставщика, ничего не зная о funding
      if (itemData.funding !== undefined) {
        const norm = F.normalizeFunding(itemData);
        if (norm.funding) itemData.funding = norm.funding;
        else delete itemData.funding;
      }

      // 🔥 Проверка на дубликат платежа
      if (itemData.type === 'CUSTOMER_PAYMENT' || itemData.paymentPlan) {
        const existingSaleResult = await pool.query(
          `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'sales'`,
          [itemData.id, targetUserId]
        );

        if (existingSaleResult.rows.length > 0 && itemData.paymentPlan) {
          const existingSale = existingSaleResult.rows[0].data;

          const newPayments = (itemData.paymentPlan || []).filter(newP => {
            const wasAlreadyPaid = (existingSale.paymentPlan || []).some(
              oldP => oldP.id === newP.id && oldP.isPaid
            );
            return newP.isPaid && newP.isRealPayment && !wasAlreadyPaid;
          });

          for (const newPayment of newPayments) {
            // Человек сам подтвердил, что это отдельный платёж с той же суммой и
            // датой (клиент платит за два месяца двумя суммами в один день).
            // Повтор ТОГО ЖЕ платежа при плохой связи сюда не доходит вовсе: у него
            // тот же id, и он не попадает в newPayments.
            if (newPayment.confirmedRepeat) continue;
            const isDuplicate = await checkPaymentDuplicate(
              existingSale,
              newPayment.amount,
              newPayment.date,
              newPayment.id
            );

            if (isDuplicate) {
              return res.status(409).json({
                error: 'Дубликат платежа',
                msg: `Платёж на сумму ${newPayment.amount} ₽ от ${new Date(newPayment.date).toLocaleDateString('ru-RU')} уже был зачислен`,
                details: {
                  amount: newPayment.amount,
                  date: newPayment.date,
                  saleId: itemData.id
                }
              });
            }
          }
        }
      }
    }

    // Расход закупа совместного договора — ровно его доля закупа. Старая версия
    // приложения о долях не знает и пишет в exp_sale_<id> весь закуп: основной
    // счёт оплатил бы и часть второго счёта, и закуп ушёл бы дважды.
    if (type === 'expenses' && typeof itemData.id === 'string' && itemData.id.startsWith('exp_sale_') && itemData.isRefund !== true) {
      const rest = itemData.id.slice('exp_sale_'.length);
      const cut = rest.indexOf('__');
      const saleId = cut === -1 ? rest : rest.slice(0, cut);
      const saleRow = await pool.query(
        `SELECT data FROM data_items WHERE id = $1 AND user_id = $2 AND type = 'sales'`, [saleId, targetUserId]
      );
      const funding = saleRow.rows[0] ? (await getFundingModule()).normalizeFunding(saleRow.rows[0].data).funding : null;
      const part = funding && funding.find(f => f.accountId === (cut === -1 ? saleRow.rows[0].data.accountId : rest.slice(cut + 2)));
      if (part && part.accountId === itemData.accountId) itemData.amount = part.amount;
    }

    const id = storageIdFor(type, itemData.id, targetUserId);

    // Основной склад, сохранённый до этой правки, лежит под голым «main». Переносим
    // его под id с владельцем при первом сохранении — иначе у аккаунта появились бы
    // две строки одного склада. Чужую строку «main» не трогаем: условие user_id.
    if (id !== itemData.id) {
      await pool.query(
        `UPDATE data_items SET id = $1
         WHERE id = $2 AND user_id = $3 AND type = $4
           AND NOT EXISTS (SELECT 1 FROM data_items WHERE id = $1)`,
        [id, itemData.id, targetUserId, type]
      );
    }

    // 🔹 ИСПРАВЛЕННЫЙ ON CONFLICT — НЕ перезаписываем type и user_id!
    await pool.query(`
      INSERT INTO data_items (id, user_id, type, data, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (id) DO UPDATE SET
        data = ${require('./contractSigning/sellerSignature').protectedSettingsDataSql},
        updated_at = NOW()
      WHERE data_items.user_id = $2  -- 🔒 Защита: обновляем только свои данные
    `, [id, targetUserId, type, JSON.stringify(itemData)]);

    // 🔹 Возвращаем сохранённые данные (с серверными полями).
    // Только строку своего аккаунта: при совпадении id с чужой записью upsert
    // ничего не меняет, и чтение по одному id отдавало бы чужие данные.
    const savedResult = await pool.query(
      'SELECT data, updated_at FROM data_items WHERE id = $1 AND user_id = $2',
      [id, targetUserId]
    );
    if (savedResult.rows.length === 0) {
      return res.status(409).json({
        code: 'ID_TAKEN',
        msg: 'Запись не сохранена: такой идентификатор уже занят. Обновите приложение и повторите.'
      });
    }

    // Расходы закупа вторых счетов, которых больше нет в долях (счёт убрали, доли
    // сняты), — удаляем: иначе со счёта осталась бы трата за чужой договор.
    // Старая версия приложения сама их не тронет — она о них не знает.
    if (type === 'sales' && itemData.status !== 'DELETED' && (itemData.funding || saleNotifyContext?.existingSale?.funding)) {
      await removeStaleCoFundExpenses(targetUserId, itemData.id, itemData.funding);
    }

    // 🔔 Уведомления о событиях (ошибки внутри createNotification не пробрасываются наружу)
    if (type === 'sales' && saleNotifyContext) {
      const { action, existingSale: oldSale } = saleNotifyContext;
      const amountStr = (n) => Number(n || 0).toLocaleString('ru-RU');

      // 🔹 У Sale нет поля customerName (только customerId) — раньше текст уведомления
      // всегда падал в дефолт "клиентом"/"клиента". Подтягиваем реальное имя.
      let customerName = null;
      if (itemData.customerId) {
        const customerRes = await pool.query(
          `SELECT data->>'name' as name FROM data_items WHERE id = $1 AND type = 'customers'`,
          [itemData.customerId]
        );
        customerName = customerRes.rows[0]?.name || null;
      }

      if (action === 'create') {
        await createNotification(
          targetUserId,
          'NEW_CONTRACT',
          'Новый договор',
          `Оформлен договор с ${customerName || 'клиентом'} на сумму ${amountStr(itemData.totalAmount)} ₽`,
          { saleId: itemData.id }
        );
      } else if (oldSale) {
        const newPaidPayments = (itemData.paymentPlan || []).filter(newP => {
          const wasAlreadyPaid = (oldSale.paymentPlan || []).some(oldP => oldP.id === newP.id && oldP.isPaid);
          return newP.isPaid && newP.isRealPayment !== false && !wasAlreadyPaid;
        });
        for (const p of newPaidPayments) {
          await createNotification(
            targetUserId,
            'PAYMENT',
            'Новый платёж',
            `Зачислен платёж ${amountStr(p.amount)} ₽ от ${customerName || 'клиента'}`,
            { saleId: itemData.id, amount: p.amount }
          );
        }
        if (oldSale.status !== 'COMPLETED' && itemData.status === 'COMPLETED') {
          await createNotification(
            targetUserId,
            'CONTRACT_CLOSED',
            'Договор закрыт',
            `Договор с ${customerName || 'клиентом'} полностью оплачен`,
            { saleId: itemData.id }
          );
        }
      }
    } else if (type === 'expenses' && expenseIsNew) {
      await createNotification(
        targetUserId,
        'EXPENSE',
        'Новый расход',
        `${itemData.title || 'Расход'}: ${Number(itemData.amount || 0).toLocaleString('ru-RU')} ₽`,
        { expenseId: itemData.id }
      );
    } else if (type === 'tasks' && taskNotifyContext) {
      const { existingTask } = taskNotifyContext;
      const assignee = itemData.assigneeId || null;
      const wasAssignee = existingTask?.assigneeId || null;

      // 1. Поручение назначено (или переназначено) — уведомляем исполнителя
      if (assignee && assignee !== wasAssignee && assignee !== req.user.id) {
        await createNotification(
          assignee,
          'TASK_ASSIGNED',
          'Новая задача',
          itemData.title,
          { taskId: itemData.id, dueDate: itemData.dueDate || null }
        );
      }

      // 2. Сотрудник выполнил поручение — уведомляем менеджера.
      // targetUserId здесь и есть менеджер (данные сотрудника лежат у него).
      const justCompleted = itemData.isDone && !existingTask?.isDone;
      if (justCompleted && req.user.id !== targetUserId) {
        const doerRes = await pool.query('SELECT name FROM users WHERE id = $1', [req.user.id]);
        const doerName = doerRes.rows[0]?.name || 'Сотрудник';
        await createNotification(
          targetUserId,
          'TASK_DONE',
          'Задача выполнена',
          `${doerName}: ${itemData.title}`,
          { taskId: itemData.id }
        );
      }
    }

    res.json(savedResult.rows[0]?.data || itemData);
  } catch (err) {
    console.error('❌ POST /api/data/:type error:', err);
    res.status(err.status || 500).json({msg:err.status ? err.message : 'Не удалось сохранить данные.'});
  }
});



// ✅ ИСПРАВЛЕННЫЙ DELETE /api/data/:type/:id
app.delete('/api/data/:type/:id', auth, poolTransactions.middleware, async (req, res) => {
  try {
    const { id, type } = req.params;

    if (!VALID_DATA_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Недопустимый тип данных' });
    }

    let targetUserId = getTargetUserId(req.user);

    // ✅ Для инвесторов: удаляем только свои данные
    if (type === 'investors' && req.user.role === 'investor') {
      targetUserId = req.user.id;
    }

    if (!canAccessUserData(req.user, targetUserId)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }

    const storageId = storageIdFor(type, id, targetUserId);

    // 🔒 Права сотрудника: удаление требует canDelete и доступа к счёту записи.
    // Запись ищем в своём аккаунте — по голому id нашлась бы и чужая.
    const existingRow = await pool.query(
      'SELECT data FROM data_items WHERE id = ANY($1) AND user_id = $2',
      [[storageId, id], targetUserId]
    );
    await poolAccountingService.guardWrite(targetUserId,type,null,existingRow.rows[0]?.data,true);
    const delCheck = await checkEmployeeWriteAccess({
      user: req.user, type, itemId: id,
      accountId: existingRow.rows[0]?.data?.accountId, isDelete: true, item: existingRow.rows[0]?.data
    });
    if (!delCheck.ok) return res.status(delCheck.status).json(delCheck.body);

    // 🔒 Та же проверка, что и при записи (POST /api/data/:type): без активной подписки
    // менять данные нельзя. Удаление сюда изначально не попало — получалось, что
    // создать договор нельзя, а удалить можно. Это хуже обычной несогласованности:
    // восстановить удалённое человек не сможет до оплаты, потому что создание
    // ему как раз закрыто. Настройки исключены по той же причине, что и в POST.
    if (type !== 'settings') {
      const sub = await getSubscriptionState(targetUserId);
      if (sub.expired) {
        return res.status(403).json({
          code: 'SUBSCRIPTION_EXPIRED',
          msg: 'Срок действия подписки истёк.',
          hint: 'Продлите тариф, чтобы снова вести учёт: создавать, изменять и удалять записи.'
        });
      }
    }

    // Вместе со строкой под id с владельцем уходит и старая строка «main» этого
    // аккаунта, если перенести её ещё не успели.
    await pool.query('DELETE FROM data_items WHERE id = ANY($1) AND user_id = $2', [[storageId, id], targetUserId]);
    if(type==='customers')await pool.query("DELETE FROM data_items WHERE user_id=$1 AND type='customerRecords' AND data->>'customerId'=$2",[targetUserId,id]);
    // Договор удалён — закуп вторых счетов возвращается на них (старая версия
    // приложения удаляет только расход основного счёта)
    if (type === 'sales') await removeStaleCoFundExpenses(targetUserId, id, null);
    res.json({ success: true, id });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({msg:err.status ? err.message : 'Не удалось сохранить данные.'});
  }
});

// 🔒 Полное удаление учётной записи и всех связанных данных.
//
// Требование ст. 14 152-ФЗ (право на прекращение обработки и уничтожение данных) и
// прямое обещание, данное в Согласии на обработку и в Публичной оферте: «отзыв согласия
// через интерфейс удаления аккаунта». Раньше такой возможности не существовало —
// документы ссылались на несуществующую функцию.
//
// Удаляет всё разом, в одной транзакции: данные учёта, загруженные файлы, уведомления,
// подписки на push, переписку с поддержкой, подчинённые учётные записи (сотрудники и
// инвесторы) и самого пользователя.
app.delete('/api/user/account', auth, async (req, res) => {
  // Удалять аккаунт может только его владелец: сотрудник или инвестор снесли бы
  // данные менеджера, к которым getTargetUserId дал бы им доступ.
  if (req.user.role !== 'manager' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Удалить учётную запись может только её владелец' });
  }

  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Требуется пароль' });

  const client = await pool.connect();
  try {
    const userRes = await client.query('SELECT password FROM users WHERE id = $1', [req.user.id]);
    if (userRes.rowCount === 0) return res.status(404).json({ error: 'Пользователь не найден' });

    // Пароль подтверждает, что удаление инициировал владелец, а не тот, кто получил
    // доступ к незаблокированному устройству.
    const ok = await bcrypt.compare(password, userRes.rows[0].password);
    if (!ok) return res.status(401).json({ error: 'Неверный пароль' });

    const userId = req.user.id;

    // Файлы документов удаляем ДО транзакции: снести их внутри неё нельзя — откат
    // вернёт записи в БД, но не вернёт файлы с диска.
    let filesDeleted = 0;
    try {
      const docs = await client.query(
        `SELECT doc->>'fileUrl' AS url
           FROM data_items d, jsonb_array_elements(COALESCE(d.data->'documents','[]'::jsonb)) doc
          WHERE d.user_id = $1 AND doc->>'fileUrl' LIKE '/uploads/documents/%'`,
        [userId]
      );
      for (const row of docs.rows) {
        try {
          await fs.promises.unlink(path.join(uploadDir, path.basename(row.url)));
          filesDeleted++;
        } catch (e) { if (e.code !== 'ENOENT') console.error('unlink failed:', e.message); }
      }
    } catch (e) {
      console.error('❌ Не удалось собрать файлы для удаления:', e);
    }

    // Фото товаров — так же, до транзакции.
    try {
      const imgs = await client.query(
        `SELECT img AS url
           FROM data_items d, jsonb_array_elements_text(
             CASE WHEN jsonb_typeof(d.data->'images') = 'array' THEN d.data->'images' ELSE '[]'::jsonb END
           ) img
          WHERE d.user_id = $1 AND d.type = 'products' AND img LIKE '/uploads/products/%'`,
        [userId]
      );
      for (const row of imgs.rows) {
        try {
          await fs.promises.unlink(path.join(productImageDir, path.basename(row.url)));
          filesDeleted++;
        } catch (e) { if (e.code !== 'ENOENT') console.error('unlink failed:', e.message); }
      }
    } catch (e) {
      console.error('❌ Не удалось собрать фото товаров для удаления:', e);
    }

    await client.query('BEGIN');

    // Подчинённые учётные записи — их данные хранятся под user_id менеджера,
    // но сами записи в users надо снести, иначе останутся «висячие» логины.
    const subs = await client.query('SELECT id FROM users WHERE manager_id = $1', [userId]);
    const allIds = [userId, ...subs.rows.map(r => r.id)];

    await client.query('DELETE FROM data_items WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM notifications WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM push_subscriptions WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM native_push_tokens WHERE user_id = ANY($1)', [allIds]);
    await client.query(
      'DELETE FROM support_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE user_id = ANY($1))',
      [allIds]
    );
    await client.query('DELETE FROM support_tickets WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM verification_codes WHERE email IN (SELECT email FROM users WHERE id = ANY($1))', [allIds]);
    // Ключи и токены внешнего доступа: иначе к удалённому аккаунту можно было бы
    // обращаться по старому ключу. Автобэкап — иначе планировщик продолжил бы
    // собирать и рассылать копии.
    await client.query('DELETE FROM api_keys WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM api_idempotency WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM oauth_codes WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM oauth_tokens WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM backup_settings WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM subscription_reminders WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM contract_template_import_usage WHERE user_id = ANY($1)', [allIds]);
    await client.query('DELETE FROM users WHERE id = ANY($1)', [allIds]);

    await client.query('COMMIT');

    console.log(`🗑 Аккаунт удалён: ${userId} (учётных записей: ${allIds.length}, файлов: ${filesDeleted})`);
    return res.json({ success: true, deletedAccounts: allIds.length, deletedFiles: filesDeleted });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Account deletion failed:', e);
    return res.status(500).json({ error: 'Не удалось удалить учётную запись' });
  } finally {
    client.release();
  }
});

// Wipe User Data (Reset)
app.delete('/api/user/data', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);

    if (!canAccessUserData(req.user, targetUserId)) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }

    await pool.query('DELETE FROM data_items WHERE user_id = $1', [targetUserId]);

    const accId = `acc_main_${targetUserId}`;
    const accData = { id: accId, userId: targetUserId, name: 'Основной счет', type: 'MAIN' };
    await pool.query(
      `INSERT INTO data_items (id, user_id, type, data) VALUES ($1, $2, $3, $4)`,
      [accId, targetUserId, 'accounts', JSON.stringify(accData)]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Reset Data Error:", err);
    res.status(500).send('Server Error');
  }
});








// 🔹 Эндпоинт загрузки документа
// 🛒 Картинка товара. Отдельно от документов: каталогу не нужна сторона 1920 —
// карточка на телефоне занимает от силы 400 точек, а лишние пиксели это только
// вес и трафик. 1000 хватает и для полноэкранного просмотра.
app.post('/api/upload/product-image', auth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Файл не выбран' });
    if (!req.file.mimetype.startsWith('image/')) {
      return res.status(400).json({ error: 'Для товара нужна картинка' });
    }

    const compressed = await compressImage(req.file.buffer, req.file.mimetype, 1000, 75);
    const filename = `product-${Date.now()}-${crypto.randomUUID().slice(0, 8)}${compressed.ext}`;
    await fs.promises.writeFile(path.join(productImageDir, filename), compressed.buffer);

    res.json({
      success: true,
      fileUrl: `/uploads/products/${filename}`,
      fileSize: compressed.buffer.length,
      originalSize: req.file.size
    });
  } catch (err) {
    console.error('Product image upload error:', err);
    res.status(500).json({ error: 'Не удалось загрузить картинку' });
  }
});

app.post('/api/upload/document', auth, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не выбран' });
    }

    let fileBuffer = req.file.buffer;
    let fileExt = path.extname(req.file.originalname).toLowerCase();
    let mimeType = req.file.mimetype;
    let originalSize = req.file.size;

    // 🔹 СЖАТИЕ ИЗОБРАЖЕНИЙ
    if (mimeType.startsWith('image/')) {
      const compressed = await compressImage(fileBuffer, mimeType, 1920, 80);
      fileBuffer = compressed.buffer;
      fileExt = compressed.ext;
      mimeType = compressed.mimetype;
    }

    // 🔹 Генерация имени файла
    const safeName = req.file.originalname
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9а-яА-яЁё\-_]/g, '-')
      .substring(0, 50);
    const filename = `${Date.now()}-${crypto.randomUUID().slice(0,8)}-${safeName}${fileExt}`;

    // 🔹 Сохранение на диск
    const uploadPath = path.join(uploadDir, filename);
    await fs.promises.writeFile(uploadPath, fileBuffer);

    // 🔹 Ответ клиенту
    res.json({
      success: true,
      fileUrl: `/uploads/documents/${filename}`,
      fileName: req.file.originalname,
      fileSize: fileBuffer.length, // размер ПОСЛЕ сжатия
      originalSize,                // размер ДО сжатия (для статистики)
      fileType: mimeType.includes('pdf') ? 'pdf' : 'image',
      mimeType,
      compressed: mimeType.startsWith('image/') // флаг: было ли сжатие
    });

  } catch (error) {
    console.error('❌ Upload error:', error);
    res.status(500).json({ error: 'Ошибка сервера при загрузке файла' });
  }
});

// 🔒 Принадлежит ли файл этому пользователю. Владелец определяется по записи в БД,
// в документах которой есть ссылка на файл.
//
// Раньше на отдаче стояла проверка `filename.includes(req.user.id)`, но имена файлов
// генерируются как `<timestamp>-<uuid8>-<name>` и id пользователя не содержат никогда —
// то есть проверка не могла пройти ни у кого. Значение это имело лишь теоретическое:
// nginx перехватывал /uploads/ своим `location` и отдавал файлы с диска напрямую, вообще
// не доходя до Node, — паспорта клиентов лежали в открытом доступе по прямой ссылке.
const userOwnsDocument = async (user, filename) => {
  if (user.role === 'admin') return true;
  const targetUserId = getTargetUserId(user);
  if (!targetUserId) return false;

  // jsonb-путь надёжнее подстроки по всему объекту: имя файла не может случайно
  // совпасть с текстом заметки или названием товара.
  const owner = await pool.query(
    `SELECT 1 FROM data_items d,
            jsonb_array_elements(COALESCE(d.data->'documents', '[]'::jsonb)) doc
      WHERE d.user_id = $1
        AND doc->>'fileUrl' = $2
      LIMIT 1`,
    [targetUserId, `/uploads/documents/${filename}`]
  );
  return owner.rowCount > 0;
};

// 🔹 Отдача файлов (защищённая)
// Картинки товаров — без проверки токена: их показывает обычный <img src>,
// а он заголовки не отправляет. Кэш длинный: файл никогда не
// меняется — новая картинка получает своё имя.
app.use('/uploads/products', express.static(productImageDir, {
  maxAge: '30d',
  index: false,
  dotfiles: 'deny',
  fallthrough: false,
  // helmet по умолчанию ставит Cross-Origin-Resource-Policy: same-origin, и
  // iOS-приложение (другой источник) не смогло бы показать фото в <img>.
  // Фото товаров и так публичные — см. комментарий выше.
  setHeaders: (res) => res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'),
}));

// Личные образцы договоров обрабатываются отдельно от паспорта и чата агента.
require('./contractTemplates/routes').registerContractTemplateRoutes(app, { pool, auth, checkFeatureAccess });
contractSigningService = require('./contractSigning/routes').registerContractSigningRoutes(app, {
  pool, auth, checkEmployeeWriteAccess, getSubscriptionState, checkFeatureAccess, waTransport,
  directory: path.join(uploadDir, '..', 'contract-signing'),
  publicOrigin: process.env.PUBLIC_APP_ORIGIN || 'https://rassrochka.pro',
});
require('./customerPortal/routes').registerCustomerPortalRoutes(app,{pool,auth,getSubscriptionState,checkFeatureAccess,publicOrigin:process.env.PUBLIC_APP_ORIGIN||'https://rassrochka.pro'});
require('./personalCash').registerCashRoutes(app, { pool, auth, getSubscriptionState, getInvestorLimitState });
require('./pools/routes').registerPoolRoutes(app, { pool, auth, service: poolAccountingService });

/**
 * Поля паспорта из фотографии.
 *
 * Провайдер выбирается ключом в окружении, а не переписыванием кода: сейчас
 * это Яндекс Vision OCR (YANDEX_VISION_API_KEY) — вызов распознавания меняется в
 * одном месте, а всё, что вокруг (тариф, уменьшение снимка, чистка полей),
 * остаётся общим.
 *
 * Запрашиваем ровно те поля, которые есть в карточке клиента: место рождения и
 * код подразделения не спрашиваем вовсе, чтобы не гонять через чужой сервис
 * лишние личные данные.
 */
const PASSPORT_PROMPT = [
  'На фотографии — российский паспорт. Извлеки данные и верни ТОЛЬКО JSON без пояснений и без markdown.',
  'Формат: {"name":"","series":"","number":"","issuedBy":"","address":"","birthDate":""}',
  'name — фамилия, имя и отчество одной строкой в именительном падеже, как в паспорте.',
  'series — четыре цифры серии, number — шесть цифр номера.',
  'issuedBy — кем выдан, одной строкой. address — адрес регистрации, если страница прописки на фото.',
  'birthDate — дата рождения в формате ДД.ММ.ГГГГ.',
  'Поле, которого на фотографии нет или которое не читается, оставь пустой строкой.',
  'Ничего не выдумывай и не дополняй по смыслу.',
].join(' ');

/** Ответ модели в объект. Модели любят обрамлять JSON тройными кавычками. */
const parseModelJson = (text) => {
  const cleaned = String(text || '').replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(cleaned); } catch (e) { /* ниже вернём пустое */ }
  // Последняя попытка: выхватить первый объект из текста вокруг.
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e2) { /* сдаёмся */ } }
  return {};
};

const recognizePassportViaGemini = async (base64Jpeg) => {
  const model = process.env.GEMINI_MODEL || 'gemini-3-flash-preview';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
  const { data } = await axios.post(url, {
    contents: [{
      parts: [
        { text: PASSPORT_PROMPT },
        { inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } },
      ],
    }],
    generationConfig: { responseMimeType: 'application/json' },
  }, { timeout: 60000 });
  return parseModelJson(data && data.candidates && data.candidates[0]
    && data.candidates[0].content && data.candidates[0].content.parts
    && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text);
};

/**
 * Яндекс Vision OCR — российский сервис: данные паспорта не уходят за рубеж, и
 * с этого сервера он отвечает (зарубежные модели — 403). Каждый вызов платный.
 */
const yandexOcr = async (base64Jpeg, model) => {
  // x-data-logging-enabled: false — Яндекс не сохраняет снимок у себя (иначе
  // запросы логируются для улучшения сервиса, а это паспорт чужого человека)
  const headers = {
    Authorization: `Api-Key ${process.env.YANDEX_VISION_API_KEY}`,
    'Content-Type': 'application/json',
    'x-data-logging-enabled': 'false',
  };
  if (process.env.YANDEX_FOLDER_ID) headers['x-folder-id'] = process.env.YANDEX_FOLDER_ID;
  const { data } = await axios.post('https://ocr.api.cloud.yandex.net/ocr/v1/recognizeText',
    { mimeType: 'JPEG', languageCodes: ['ru'], model, content: base64Jpeg },
    { timeout: 30000, headers });
  return (data && data.result && data.result.textAnnotation) || {};
};

const { parsePassportPage, titleCaseRu, maskedLayout } = require('./passportParse');

/**
 * Чтение страницы («page») и разбор в server/passportParse.js: машиночитаемая
 * зона, подписи по координатам, дата рождения по датам на странице. Шаблонная
 * модель «passport» — только если после разбора нет фамилии, даты рождения или
 * номера: она дороже и «кем выдан» путает, но ФИО и дату на настоящих паспортах
 * обычно берёт — значит, второй запрос уходит лишь на трудных снимках.
 */
const recognizePassportViaYandex = async (base64Jpeg) => {
  const page = await yandexOcr(base64Jpeg, 'page');
  const { result, missing } = parsePassportPage(page);
  // Диагностика по запросу (PASSPORT_DEBUG=1 в /var/www/env/rassapp.env): раскладка
  // строк без личных данных (буквы → «А», цифры → «9»), когда «кем выдан» или
  // место рождения не нашлись — чтобы подстроить разбор под новый вид паспорта.
  // По умолчанию выключена: длина слов — тоже сведения о чужом паспорте.
  if (process.env.PASSPORT_DEBUG === '1' && result.name && (!result.issuedBy || !result.birthPlace)) {
    console.log('🔎 passport layout (masked):', JSON.stringify({ issuedBy: !!result.issuedBy, birthPlace: !!result.birthPlace, lines: maskedLayout(page) }));
  }
  if (!result.address && (missing.surname || missing.birthDate || missing.number)) {
    const ann = await yandexOcr(base64Jpeg, 'passport').catch(() => ({}));
    const ent = {};
    (ann.entities || []).forEach(e => { if (e && e.name && e.text) ent[e.name] = String(e.text).trim(); });
    if (missing.surname && ent.surname) {
      result.name = [ent.surname, ent.name, ent.middle_name].filter(Boolean).map(titleCaseRu).join(' ');
    }
    if (missing.birthDate && ent.birth_date) result.birthDate = ent.birth_date;
    const digits = String(ent.number || '').replace(/\D/g, '');
    if (missing.number && digits.length >= 10) { result.series = digits.slice(0, 4); result.number = digits.slice(4, 10); }
  }
  return result;
};

const PASSPORT_DAILY_LIMIT = 50;
// Пробный период: распознавание паспорта можно попробовать — столько раз на аккаунт
// за весь пробный период (дальше — тарифы с ИИ). Зеркало — PASSPORT_TRIAL_SCANS в App.tsx
const PASSPORT_TRIAL_SCANS = 20;

// ==========================================================
// 🤖 ИИ-АССИСТЕНТ (server/ai/assistant.js)
// ==========================================================
// Своя подписка, отдельно от основной: тарифы ИИ и пробные запросы. Запрос —
// одно сообщение человека (текст, голос или фото), сколько бы шагов ни сделал
// агент внутри.
const AI_PLANS = {
  AI_START: { name: 'ИИ Старт', price: 890, monthly: 300 },
  AI_PRO: { name: 'ИИ Про', price: 1690, monthly: 1000 },
};

/**
 * FinUchetGPT вместе с основным тарифом: на тот же срок и с той же скидкой за
 * срок, что и основной (Math.ceil на цене месяца — как calculateSubscriptionAmount).
 * @returns {number|null} сумма в рублях либо null, если тариф ИИ/срок недопустимы
 */
const calculateAiAddonAmount = (aiPlan, months) => {
  // hasOwn: ключ из запроса, «toString» и прочее из прототипа тарифом не считается
  const p = Object.hasOwn(AI_PLANS, aiPlan) ? AI_PLANS[aiPlan] : null;
  const discount = Object.hasOwn(DURATION_DISCOUNTS, months) ? DURATION_DISCOUNTS[months] : undefined;
  if (!p || discount === undefined) return null;
  return Math.ceil(p.price * (1 - discount)) * months;
};

/**
 * Продлить FinUchetGPT на months. Тот же тариф — от конца текущего срока,
 * другой (или истёкший) — с сегодняшнего дня.
 */
const extendAiSubscription = async (userId, aiPlan, months) => {
  const cur = (await pool.query('SELECT ai_subscription FROM users WHERE id = $1', [userId])).rows[0]?.ai_subscription;
  const from = cur?.plan === aiPlan && new Date(cur.expiresAt) > new Date() ? new Date(cur.expiresAt) : new Date();
  const expiresAt = addMonthsClamped(from, months);
  await pool.query('UPDATE users SET ai_subscription = $1 WHERE id = $2', [JSON.stringify({ plan: aiPlan, expiresAt: expiresAt.toISOString() }), userId]);
  console.log(`🤖 Тариф ${AI_PLANS[aiPlan].name} для ${userId} до ${expiresAt.toISOString()}`);
  return expiresAt;
};
const AI_TRIAL_REQUESTS = 20;
const { createAssistant } = require('./ai/assistant');
// Фото от агента (паспорт поручителя) — в документы, как загрузка из карточки клиента
const saveAgentDocument = async (dataUrl, label) => {
  const m = String(dataUrl || '').match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
  if (!m) return null;
  const c = await compressImage(Buffer.from(m[2], 'base64'), m[1], 1920, 80);
  const ext = /^\.(jpe?g|png|webp)$/i.test(c.ext || '') ? c.ext : '.jpg';
  const safe = String(label || 'document').replace(/[^a-zA-Z0-9а-яА-ЯёЁ\-_]/g, '-').slice(0, 50);
  const filename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safe}${ext}`;
  await fs.promises.writeFile(path.join(uploadDir, filename), c.buffer);
  return { fileUrl: `/uploads/documents/${filename}`, fileSize: c.buffer.length, mimeType: c.mimetype || 'image/jpeg' };
};
const aiAssistant = createAssistant({
  pool, jwt, jwtSecret: JWT_SECRET, port: PORT, saveDocumentImage: saveAgentDocument, checkFeatureAccess,
  poolAccountingService, checkWatchlistSubmission: watchlist.checkSubmissionAccess, searchWatchlist: watchlist.searchForAgent,
});
// Идущие запросы к агенту: `${userId}:${requestId}` → AbortController («Стоп» в чате)
const aiRunning = new Map();
const aiMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }).slice(0, 7);

/** Что может пользователь прямо сейчас: согласие, тариф, сколько осталось */
// Настройки агента (окно «Настройки» в чате). Хранятся на сервере: порог
// действует на всех устройствах, и соблюдает его сам сервер.
//  autoLimit — в «Авто» сумма от этой и больше всё равно ждёт «Подтвердить»;
//              null — без порога (по умолчанию);
//  morningDigest — утренняя сводка уведомлением (server/ai/digest.js);
//  digestHour — в котором часу по Москве (6–22, по умолчанию 9);
//  digestWeekdays — только по будням;
//  proactiveTips — подсказки агента раз в день в то же время (server/ai/proactive.js).
const AI_SETTINGS_DEFAULTS = { preferences: '', anomalyAlerts: false, autoLimit: null, morningDigest: false, digestHour: 9, digestWeekdays: false, proactiveTips: false };
const DIGEST_STAT_KEYS = ['dueCount', 'overdueCount', 'remindable', 'muted'];
const agentRules=require('./ai/rules');
const normalizeAiSettings = (raw) => {
  const s = { ...AI_SETTINGS_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  const limit = s.autoLimit === null || s.autoLimit === '' ? null : Math.round(Number(s.autoLimit));
  return {
    autoLimit: limit === null || !Number.isFinite(limit) || limit < 0 ? null : Math.min(limit, 100_000_000),
    preferences: String(s.preferences || '').slice(0, 500),
    anomalyAlerts: s.anomalyAlerts === true,
    rules:agentRules.clean(s.rules),
    agentWatches:agentRules.watches(s).map(({id,label,finished,result})=>({id,label,finished,result})),
    eveningDigest: s.eveningDigest === true,
    eveningHour: require('./ai/evening').hourOf(s.eveningHour),
    morningDigest: s.morningDigest === true,
    digestHour: Number.isInteger(Number(s.digestHour)) && Number(s.digestHour) >= 6 && Number(s.digestHour) <= 22 ? Number(s.digestHour) : 9,
    digestWeekdays: s.digestWeekdays === true,
    proactiveTips: s.proactiveTips === true,
    ...(typeof s.digestSentOn === 'string' ? { digestSentOn: s.digestSentOn } : {}),
    ...(typeof s.proactiveSentOn === 'string' ? { proactiveSentOn: s.proactiveSentOn } : {}),
    // Подсказки дня: текст и кнопки — только подписи-строки
    ...(s.proactive && typeof s.proactive.text === 'string' ? { proactive: {
      date: String(s.proactive.date), text: s.proactive.text,
      options: (Array.isArray(s.proactive.options) ? s.proactive.options : []).filter(o => o && typeof o.label === 'string').slice(0, 4).map(o => ({ label: o.label.slice(0, 120) })),
    } } : {}),
    ...(s.digest && typeof s.digest.text === 'string' ? { digest: {
      date: String(s.digest.date), text: s.digest.text,
      // Цифры для кнопок в чате — только числа
      ...(s.digest.stats && typeof s.digest.stats === 'object' ? { stats: Object.fromEntries(DIGEST_STAT_KEYS.map(k => [k, Math.max(0, Math.round(Number(s.digest.stats[k]) || 0))])) } : {}),
    } } : {}),
  };
};

// FinUchetGPT пока открыт только админу: проверяем перед тем, как открыть всем.
// Открыть владельцам аккаунтов — AI_AGENT_PUBLIC=1 в /var/www/env/rassapp.env и
// перезапуск. Закрыт — у остальных нет кнопки, тарифов ИИ и блока в оплате, а
// сервер отклоняет их запросы к агенту, даже если обратиться напрямую.
const AI_AGENT_PUBLIC = process.env.AI_AGENT_PUBLIC === '1';
const aiAgentAllowed = (role) => role === 'admin' || (AI_AGENT_PUBLIC && role === 'manager');

const aiAssistantState = async (userId) => {
  const { rows } = await pool.query('SELECT role, ai_consent_at, ai_subscription, ai_trial_used, ai_settings FROM users WHERE id = $1', [userId]);
  const u = rows[0];
  if (!u) return null;
  const sub = u.ai_subscription && new Date(u.ai_subscription.expiresAt) > new Date() ? u.ai_subscription : null;
  const plan = sub ? AI_PLANS[sub.plan] : null;
  const used = (await pool.query('SELECT requests FROM ai_assistant_usage WHERE user_id = $1 AND month = $2', [userId, aiMonth()])).rows[0]?.requests || 0;
  const admin = u.role === 'admin';
  const trialLeft = Math.max(0, AI_TRIAL_REQUESTS - (u.ai_trial_used || 0));
  return {
    allowedRole: aiAgentAllowed(u.role),
    sharedHistory: true,
    aliceEnabled: !!(process.env.ALICE_SKILL_ID && process.env.ALICE_OAUTH_CLIENT_ID),
    consent: !!u.ai_consent_at,
    plan: sub ? { key: sub.plan, name: plan?.name || sub.plan, expiresAt: sub.expiresAt, monthly: plan?.monthly || 0 } : null,
    used,
    left: admin ? 9999 : plan ? Math.max(0, plan.monthly - used) : trialLeft,
    trial: !sub && !admin,
    trialLeft,
    plans: Object.entries(AI_PLANS).map(([key, p]) => ({ key, ...p })),
    settings: (({ digestSentOn, digest, proactiveSentOn, proactive, ...pub }) => pub)(normalizeAiSettings(u.ai_settings)),
    // Сегодняшние подсказки агента — чат покажет их после сводки
    proactive: (() => {
      const p = normalizeAiSettings(u.ai_settings).proactive;
      return p && p.date === new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }) ? p : null;
    })(),
    evening: u.ai_consent_at && aiAgentAllowed(u.role) && u.ai_settings?.eveningDigest===true &&
      u.ai_settings.eveningReport?.date===new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'})
      ? u.ai_settings.eveningReport : null,
    // Сегодняшняя утренняя сводка — чат покажет её первым сообщением
    digest: (() => {
      const d = normalizeAiSettings(u.ai_settings).digest;
      return d && d.date === new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }) ? d : null;
    })(),
  };
};

// Пока агент закрыт — всё, кроме статуса (по нему приложение прячет кнопку), только админу
app.use('/api/ai/assistant', auth, (req, res, next) => {
  if (req.path === '/status' || aiAgentAllowed(req.user.role)) return next();
  res.status(403).json({ msg: 'FinUchetGPT пока недоступен.' });
});

app.put('/api/ai/assistant/settings', auth, async (req, res) => {
  try {
    const owner=(await pool.query('SELECT ai_settings,ai_consent_at FROM users WHERE id = $1 AND NOT COALESCE(blocked,false)',[req.user.id])).rows[0];
    if(!owner)return res.status(403).json({msg:'Аккаунт недоступен.'});
    const cur=owner.ai_settings;
    const body = req.body || {};
    // Неверная сумма не должна молча выключить порог: отказ, прежний остаётся
    if ('autoLimit' in body && body.autoLimit !== null && !(Number.isFinite(Number(body.autoLimit)) && Number(body.autoLimit) >= 0)) {
      return res.status(400).json({ msg: 'Порог — сумма в рублях, не меньше нуля.' });
    }
    if('eveningHour' in body && body.eveningHour!==require('./ai/evening').hourOf(body.eveningHour))
      return res.status(400).json({msg:'Выберите час с 17 до 23 по Москве.'});
    if ('digestHour' in body && !(Number.isInteger(Number(body.digestHour)) && Number(body.digestHour) >= 6 && Number(body.digestHour) <= 22)) {
      return res.status(400).json({ msg: 'Время сводки — час с 6 до 22.' });
    }
    const rules=agentRules.clean(body.rules);
    if(body.rules!==undefined){
      if(!owner.ai_consent_at)return res.status(403).json({msg:'Подтвердите согласие в чате.'});
      if(!body.rules||typeof body.rules!=='object'||Array.isArray(body.rules)||
        Object.entries(body.rules).some(([k,v])=>v!==false && rules[k]!==v))
        return res.status(400).json({msg:'Проверьте значения правил.'});
      if(rules.accountId && !(await pool.query("SELECT 1 FROM data_items WHERE user_id=$1 AND id=$2 AND type='accounts' AND data->>'isArchived' IS DISTINCT FROM 'true'",[req.user.id,rules.accountId])).rowCount)
        return res.status(409).json({msg:'Выберите доступный счёт.'});
    }
    const remove=new Set(Array.isArray(body.removeWatches)?body.removeWatches:[]);
    const agentWatches=agentRules.watches(cur).filter(w=>!remove.has(w.id));
    const next = normalizeAiSettings({
      ...normalizeAiSettings(cur),agentWatches,...(body.rules!==undefined?{rules}:{}),
      ...('preferences' in body ? { preferences: String(body.preferences || '').slice(0,500) } : {}),
      ...('anomalyAlerts' in body ? { anomalyAlerts: body.anomalyAlerts === true } : {}),
      ...('autoLimit' in body ? { autoLimit: body.autoLimit } : {}),
      ...('eveningDigest' in body ? { eveningDigest:body.eveningDigest===true } : {}),
      ...('eveningHour' in body ? { eveningHour:body.eveningHour } : {}),
      ...('morningDigest' in body ? { morningDigest: body.morningDigest === true } : {}),
      ...('digestHour' in body ? { digestHour: body.digestHour } : {}),
      ...('digestWeekdays' in body ? { digestWeekdays: body.digestWeekdays === true } : {}),
      ...('proactiveTips' in body ? { proactiveTips: body.proactiveTips === true } : {}),
    });
    // Время сводки поменяли — сегодняшняя (если ещё не ушла) придёт в новый час;
    // уже ушедшую повторно не шлём (digestSentOn остаётся)
    const saved=await pool.query('UPDATE users SET ai_settings = $1 WHERE id = $2 AND ai_settings IS NOT DISTINCT FROM $3::jsonb',
      [JSON.stringify({...cur,...next,agentWatches}), req.user.id,cur&&JSON.stringify(cur)]);
    if(!saved.rowCount)return res.status(409).json({msg:'Настройки изменились. Откройте их заново.'});
    const { digestSentOn, digest, proactiveSentOn, proactive, ...pub } = next;
    res.json({ settings: pub });
  } catch (e) { console.error('AI settings error:', e.message); res.status(500).json({ msg: 'Не удалось сохранить' }); }
});

app.get('/api/ai/assistant/status', auth, async (req, res) => {
  try { res.json(await aiAssistantState(req.user.id)); }
  catch (e) { console.error('AI status error:', e); res.status(500).json({ msg: 'Не удалось загрузить' }); }
});

// Согласие на передачу данных провайдеру модели — один раз, с отметкой времени
app.post('/api/ai/assistant/consent', auth, async (req, res) => {
  try {
    await pool.query('UPDATE users SET ai_consent_at = COALESCE(ai_consent_at, NOW()) WHERE id = $1', [req.user.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ msg: 'Не удалось сохранить' }); }
});

const aiConversations = require('./ai/conversations').createConversations(pool);
const answerFeedback=require('./ai/answerFeedback').createFeedback(pool,aiConversations);
app.put('/api/ai/assistant/feedback',auth,async(req,res)=>{
  try {
    if(!await answerFeedback.rate(req.user.id,req.body?.turnId,req.body?.rating))return res.status(400).json({msg:'Этот ответ уже нельзя оценить.'});
    res.json({ok:true});
  }catch{res.status(500).json({msg:'Не удалось сохранить оценку.'});}
});
app.post('/api/admin/ai/quality/checks/:key',adminAuth,async(req,res)=>{
  try{
    if(!await answerFeedback.approve(req.params.key))return res.status(400).json({msg:'Проверка недоступна.'});
    res.json({ok:true});
  }catch{res.status(500).json({msg:'Не удалось выполнить проверку.'});}
});
const aiClientActions = require('./ai/clientActions').createClientActions(pool);
const accountingAudits=require('./ai/accountingAuditRoutes').registerAccountingAuditRoutes(app, { pool, auth, allowed: aiAgentAllowed, conversations: aiConversations });
const { localAuditIntent } = require('./ai/auditQuestions');
const { watchlistIntent } = require('./ai/watchlistIntent');
const { poolQuestionIntent } = require('./ai/poolQuestions');
const runAssistantTurn = require('./ai/runAssistant').createAssistantRunner({
  conversations: aiConversations,
  pool, assistant: aiAssistant, state: aiAssistantState, audits: accountingAudits,
  subscriptionState: getSubscriptionState, month: aiMonth,
});

async function canSendAgentContract(userId) {
  const disabled=String(process.env.AI_DISABLED_TOOLS||'').split(',').map(s=>s.trim());
  if(disabled.includes('send_document') || disabled.includes('customer_overview'))return false;
  const row=(await pool.query('SELECT role,blocked,ai_consent_at FROM users WHERE id=$1',[userId])).rows[0];
  return !!row && !row.blocked && !!row.ai_consent_at && aiAgentAllowed(row.role)
    && (row.role==='admin' || !(await getSubscriptionState(userId)).expired)
    && (await checkFeatureAccess(userId,'whatsapp')).allowed;
}

app.post('/api/ai/assistant/client-actions/:id/contract',auth,waDocumentLimiter,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{
    if(!await canSendAgentContract(req.user.id))return res.status(403).json({msg:'Отправка договора недоступна. Проверьте доступ к WhatsApp.'});
    const result=await require('./ai/contractOutbox').send({pool,wa:waTransport,userId:req.user.id,
      id:req.params.id,base64:req.body?.base64,fileName:req.body?.fileName});
    res.json({result});
  }catch{
    res.status(503).json({msg:'Не удалось подтвердить отправку. Проверьте чат клиента перед повтором.'});
  }
});

app.post('/api/ai/assistant/client-actions/:id/claim', auth, async (req,res) => {
  try {
    if (req.user.role !== 'admin' && (await getSubscriptionState(req.user.id)).expired) return res.status(403).json({msg:'Изменения недоступны.'});
    const access=await aiAssistantState(req.user.id);
    if(!access?.allowedRole || !access.consent)return res.status(403).json({msg:'Доступ к агенту закрыт.'});
    res.set('Cache-Control','private, no-store');
    res.json(await aiClientActions.claim(req.user.id,req.params.id,{
      contractDelivery:req.body?.contractDelivery===1,receiptDelivery:req.body?.receiptDelivery===1,cancelDocument:req.body?.cancelDocument===true,
    }));
  } catch (e) { res.status(409).json({msg:e.message}); }
});
app.post('/api/ai/assistant/client-actions/:id/finish', auth, async (req,res) => {
  try { res.json({ result:await aiClientActions.finish(req.user.id,req.params.id,req.body) }); }
  catch { res.status(503).json({msg:'Не удалось подтвердить результат. Проверьте запись в приложении.'}); }
});
const loadMyDay = require('./ai/myDay').createMyDay(pool,checkFeatureAccess);
app.get('/api/ai/assistant/my-day', auth, async (req,res) => {
  res.set('Cache-Control','private, no-store');
  try {
    const state=await aiAssistantState(req.user.id);
    if(!state?.allowedRole||!state.consent||(await getSubscriptionState(req.user.id)).expired)
      return res.status(403).json({msg:'Нет доступа к сводке.'});
    res.json(await loadMyDay(req.user.id));
  } catch(e) {
    console.error('My day:',e.message);
    res.status(500).json({msg:'Не удалось получить сводку.'});
  }
});

app.get('/api/ai/assistant/history', auth, async (req, res) => {
  try {
    const history = await aiConversations.list(req.user.id);
    const ledger = new Map((await aiAssistant.actionStore.list(req.user.id)).map(a => [a.id, a]));
    const clientLedger = new Map((await aiClientActions.list(req.user.id)).map(a => [a.id,a]));
    for (const message of history.messages) for (const action of message.actions || []) {
      const client = clientLedger.get(action.id);
      if (client) {
        if (client.kind === 'contract_form') Object.assign(action,{state:client.status==='done'?'saved':'failed',result:client.result?.text || 'Операция уже начата. Проверьте результат.',saved:client.status==='done'?client.result:undefined});
        else if(client.status==='cancelled' && client.kind==='send_doc')Object.assign(action,{state:'cancelled'});
        else if(client.status==='running' && client.kind==='send_doc' && Date.now()-new Date(client.updated_at).getTime()<120000)
          Object.assign(action,{state:'busy'});
        else Object.assign(action,{state:client.status==='done'?'done':'error',...(client.kind==='send_doc'?{needsReview:client.status!=='done',queued:!!client.result?.queued}:{}),result:client.result?.text || 'Операция уже начата. Проверьте результат.'});
      }
      let entry = ledger.get(action.id);
      const seen=new Set();
      while(entry?.result?.replacement && !seen.has(action.id)){
        seen.add(action.id);
        Object.assign(action,entry.result.replacement);
        entry=ledger.get(action.id);
      }
      if (!entry) continue;
      if (entry.status === 'done') Object.assign(action, { state: 'done', result: entry.result?.text, queued:!!entry.result?.queued, undoable: entry.result?.undoable });
      else if (entry.status === 'undone') Object.assign(action, { state: 'undone', undoResult: entry.undo_result?.text, undoable: false });
      else if (['failed','stale','uncertain','cancelled'].includes(entry.status)) Object.assign(action, { state: 'error', result: entry.result?.text || 'Действие недоступно. Проверьте журнал операций.', undoable: false });
    }
    res.setHeader('Cache-Control', 'no-store'); res.json(history);
  } catch { res.status(503).json({ msg: 'Не удалось загрузить общую историю.' }); }
});
app.post('/api/ai/assistant/history/new', auth, async (req, res) => {
  try { await aiConversations.clear(req.user.id, true); res.json({ ok: true }); }
  catch (e) { res.status(409).json({ msg: e.message }); }
});
app.delete('/api/ai/assistant/history', auth, async (req, res) => {
  try { await aiConversations.clear(req.user.id); res.json({ ok: true }); }
  catch (e) { res.status(409).json({ msg: e.message }); }
});
app.post('/api/ai/assistant/statement/preview', auth, async (req,res) => {
  try {
    const service = require('./ai/reconciliation');
    const rows = await service.createReconciliation(pool).load(req.user.id);
    const transactions = require('./ai/statement').parseStatement(req.body?.csv);
    res.json({ rows: require('./ai/receiptMatch').matchTransactions(service.group(rows),transactions), written: false });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});
app.get('/api/ai/assistant/journal', auth, async (req, res) => {
  try {
    res.setHeader('Cache-Control','no-store');
    const [serverActions, clientActions,auditActions] = await Promise.all([aiAssistant.actionStore.list(req.user.id), aiClientActions.list(req.user.id),accountingAudits.repairs.list(req.user.id)]);
    const actions = [...serverActions,...auditActions, ...clientActions.map(a => ({
      id: a.id, status: a.status, result: a.result, created_at: a.created_at,
      source: 'application', summary: a.payload?.summary || ({ contract_form: 'Создание договора', send_doc: 'Отправка документа', delete_contract: 'Удаление договора', reschedule: 'Изменение графика' })[a.kind],
    }))].sort((a,b) => new Date(b.created_at) - new Date(a.created_at)).slice(0,100);
    res.json({ actions });
  }
  catch { res.status(503).json({ msg: 'Не удалось загрузить журнал.' }); }
});

const assistantMessageLimiter = rateLimit({
  windowMs:60000, max:40, keyGenerator:req=>String(req.user.id),
  message:{msg:'Слишком много запросов. Повторите через минуту.'}
});
app.post('/api/ai/assistant/message', auth, assistantMessageLimiter, async (req, res) => {
  const { text, history, image, audio, mode, requestId, stream, auditReportId } = req.body || {};
  if (auditReportId != null && (typeof auditReportId !== 'string' || auditReportId.length > 120)) return res.status(400).json({ msg: 'Некорректный отчёт.' });
  if (image && !/^data:image\/(jpeg|png|webp);base64,/.test(String(image))) return res.status(400).json({ msg: 'Фото не распознано' });
  // Несколько фото в сообщении (паспорт клиента и поручителя) — до трёх; старые сборки шлют одно image
  const images = Array.isArray(req.body?.images) ? req.body.images.slice(0, 3) : null;
  if (images && images.some(x => !/^data:image\/(jpeg|png|webp);base64,/.test(String(x)) || String(x).length > 8_000_000)) return res.status(400).json({ msg: 'Фото не распознано' });
  if (audio && !(audio.data && /^(mp3|wav|ogg|webm|m4a|aac|flac)$/.test(audio.format))) return res.status(400).json({ msg: 'Голос не распознан' });
  const stop = new AbortController();
  const reqKey = requestId ? `${req.user.id}:${String(requestId).slice(0, 64)}` : null;
  const send = obj => res.write(`${JSON.stringify(obj)}\n`);
  let streaming = false;
  try {
    // Не начинаем поток до проверки доступа: старые клиенты ждут HTTP 402/403.
    const st = await aiAssistantState(req.user.id);
    if (!st?.allowedRole) return res.status(403).json({ msg: 'Агент доступен владельцу аккаунта.' });
    if (!st.consent) return res.status(403).json({ code: 'AI_CONSENT_REQUIRED', msg: 'Нужно согласие на обработку данных агентом.' });
    const intentInput = { text, image, images, audio, auditReportId };
    if (st.left <= 0 && (!String(text || '').trim() || image || images?.length || audio || auditReportId) && !localAuditIntent(intentInput) && !watchlistIntent(intentInput) && !poolQuestionIntent(intentInput)) return res.status(402).json({ code: 'AI_LIMIT', msg: 'Запросы к агенту закончились.' });
    if (reqKey) aiRunning.set(reqKey, stop);
    if (stream === true) {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      streaming = true;
    }
    const result = await runAssistantTurn({
      userId: req.user.id, requestId, auditReportId, screen:req.body?.screen, sharedHistory: req.body?.sharedHistory === true, text, history, image: images?.[0] || image, images, audio, mode, verifiedState: st, signal: stop.signal,
      onStep: streaming ? label => send({ step: label }) : null,
      onStream: streaming ? ev => send(ev) : null,
      silent: req.get('x-ai-eval') === '1',
    });
    if (streaming) { send({ done: true, ...result }); res.end(); } else res.json(result);
  } catch (e) {
    console.error('AI assistant error:', e.message);
    const msg = e.status === 503 ? 'Агент ещё не настроен.' : e.code ? e.message : 'Агент сейчас не ответил — попробуйте ещё раз.';
    if (streaming) { send({ error: true, status: e.status || 500, code: e.code, msg }); res.end(); }
    else res.status(e.status || 500).json({ code: e.code, msg });
  } finally {
    if (reqKey && aiRunning.get(reqKey) === stop) aiRunning.delete(reqKey);
  }
});

require('./alice/routes').registerAliceRoutes(app, {
  pool, auth, runAssistantTurn, aiAssistantState, getEffectivePlan, planLimits: PLAN_LIMITS,
});

// Оплата тарифа ИИ: месяц, сумма считается здесь (как у основных тарифов)
app.post('/api/ai/assistant/buy', auth, async (req, res) => {
  const { plan, method, returnUrl } = req.body || {};
  const p = Object.hasOwn(AI_PLANS, plan) ? AI_PLANS[plan] : null;
  if (!p) return res.status(400).json({ msg: 'Недопустимый тариф' });
  if (method !== undefined && !Object.hasOwn(PAYMENT_METHODS, method)) return res.status(400).json({ msg: 'Недопустимый способ оплаты' });
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secretKey = process.env.YOOKASSA_SECRET_KEY;
  if (!shopId || !secretKey) return res.status(503).json({ msg: 'Оплата не настроена' });
  try {
    const response = await axios.post('https://api.yookassa.ru/v3/payments', {
      amount: { value: p.price.toFixed(2), currency: 'RUB' },
      capture: true,
      ...(method ? { payment_method_data: { type: PAYMENT_METHODS[method] } } : {}),
      confirmation: { type: 'redirect', return_url: /^https:\/\/rassrochka\.pro\//.test(String(returnUrl)) ? returnUrl : 'https://rassrochka.pro/' },
      description: `Оплата тарифа ${p.name} на 1 мес.`,
      metadata: { userId: req.user.id, aiPlan: plan, months: 1 },
    }, {
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${shopId}:${secretKey}`).toString('base64'),
        'Idempotence-Key': uuidv4(),
        'Content-Type': 'application/json',
      },
    });
    res.json({ id: response.data.id, status: response.data.status, confirmationUrl: response.data.confirmation.confirmation_url });
  } catch (error) {
    console.error('YooKassa AI Error:', error.response?.data || error.message);
    res.status(500).json({ msg: 'Не удалось создать оплату' });
  }
});

/**
 * Оплачен тариф ИИ (вебхук ЮKassa). Тот же тариф — продлеваем от конца текущего
 * срока, другой — с сегодняшнего дня. Идемпотентно по id платежа: повторный
 * вебхук срок второй раз не прибавит.
 */
// Один платёж — одна обработка за раз (pg_advisory_lock по id платежа ЮKassa)
const withPaymentLock = async (paymentId, fn) => {
  const db = await pool.connect();
  try {
    await db.query('SELECT pg_advisory_lock(hashtext($1))', [`payment:${paymentId}`]);
    return await fn();
  } finally {
    await db.query('SELECT pg_advisory_unlock(hashtext($1))', [`payment:${paymentId}`]).catch(() => {});
    db.release();
  }
};

const applyAiPayment = async (paymentId, payment) => {
  const { userId, aiPlan } = payment.metadata || {};
  const p = Object.hasOwn(AI_PLANS, aiPlan) ? AI_PLANS[aiPlan] : null;
  const paid = Number(payment.amount?.value);
  if (!userId || !p || !(paid >= p.price)) {
    console.error(`🚨 Оплата ИИ не соответствует тарифу: ${userId}, ${aiPlan}, ${payment.amount?.value} ₽`);
    return;
  }
  const seen = await pool.query('SELECT 1 FROM subscription_payments WHERE id = $1', [paymentId]);
  if (seen.rowCount) return;
  await extendAiSubscription(userId, aiPlan, 1);
  try {
    await recordSubscriptionPayment({ paymentId, userId, amount: paid, plan: aiPlan, months: 1 });
    await accruePartnerCommission({ paymentId, clientId: userId, amount: paid });
    npd.afterPayment(paymentId);
  } catch (e) {
    console.error('⚠️ Оплата ИИ: журнал/партнёр/чек:', e.message);
  }
};

app.post('/api/ai/assistant/actions/:id/confirm', auth, async (req, res) => {
  try {
    const access=await aiAssistantState(req.user.id);
    if(!access?.allowedRole || !access.consent)return res.status(403).json({ok:false,text:'Доступ к агенту закрыт.'});
    const r = await aiAssistant.confirmAction(req.user.id, req.params.id);
    res.status(r.ok ? 200 : 400).json({ ok: r.ok, text: r.text, replacement:r.replacement, queued:!!r.queued, undoable: !!r.undoable });
  } catch (e) { console.error('AI confirm error:', e.message); res.status(500).json({ ok: false, text: 'Результат не подтверждён. Сверьте журнал перед повтором.' }); }
});

// Админ: расход и доход FinUchetGPT — запросы, токены и стоимость модели по
// каждому пользователю за месяц, итоги по месяцам и выручка с тарифов ИИ.
// Стоимость — в долларах, как её отдаёт OpenRouter (usage.cost).
app.get('/api/admin/ai', adminAuth, async (req, res) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : aiMonth();
    const rows = (await pool.query(
      `SELECT u.id, u.email, u.name, u.ai_subscription, u.ai_trial_used, u.ai_consent_at, u.ai_settings,
              coalesce(m.requests, 0) AS requests, coalesce(m.prompt_tokens, 0) AS prompt_tokens,
              coalesce(m.completion_tokens, 0) AS completion_tokens, coalesce(m.cost_usd, 0) AS cost_usd,
              coalesce(m.cached_tokens, 0) AS cached_tokens
         FROM users u
         LEFT JOIN ai_assistant_usage m ON m.user_id = u.id AND m.month = $1
        WHERE m.user_id IS NOT NULL OR u.ai_subscription IS NOT NULL OR u.ai_consent_at IS NOT NULL
        ORDER BY coalesce(m.cost_usd, 0) DESC, coalesce(m.requests, 0) DESC`, [month])).rows;
    const months = (await pool.query(
      `SELECT month, sum(requests)::int AS requests, sum(cost_usd)::float AS cost_usd, count(*)::int AS users,
              sum(prompt_tokens)::float AS prompt_tokens, sum(cached_tokens)::float AS cached_tokens
         FROM ai_assistant_usage GROUP BY month ORDER BY month DESC LIMIT 6`)).rows;
    const revenue = (await pool.query(
      `SELECT to_char(paid_at AT TIME ZONE 'Europe/Moscow', 'YYYY-MM') AS month,
              sum(CASE WHEN plan = ANY($1) THEN amount ELSE ai_addon_amount END)::float AS rub, count(*)::int AS payments
         FROM subscription_payments WHERE (plan = ANY($1) OR ai_addon IS NOT NULL) AND refunded_at IS NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 6`, [Object.keys(AI_PLANS)])).rows;
    const activity=await Promise.all([aiConversations.ready(),aiAssistant.actionStore.ready(),aiClientActions.ready()])
      .then(()=>require('./ai/activity').weeklyActivity(pool))
      .catch(()=>null);
    const now = new Date();
    res.json({
      month, activity,
      users: rows.map(r => {
        const sub = r.ai_subscription && new Date(r.ai_subscription.expiresAt) > now ? r.ai_subscription : null;
        return {
          id: r.id, email: r.email, name: r.name,
          plan: sub ? (AI_PLANS[sub.plan]?.name || sub.plan) : null, planExpiresAt: sub?.expiresAt || null,
          trialUsed: r.ai_trial_used || 0, trialTotal: AI_TRIAL_REQUESTS, consent: !!r.ai_consent_at,
          requests: Number(r.requests), promptTokens: Number(r.prompt_tokens), completionTokens: Number(r.completion_tokens),
          costUsd: Number(r.cost_usd), cachedTokens: Number(r.cached_tokens), autoLimit: normalizeAiSettings(r.ai_settings).autoLimit, morningDigest: normalizeAiSettings(r.ai_settings).morningDigest,
        };
      }),
      months: months.map(m => ({ ...m, revenueRub: revenue.find(r => r.month === m.month)?.rub || 0, payments: revenue.find(r => r.month === m.month)?.payments || 0 })),
    });
  } catch (e) { console.error('admin ai error:', e.message); res.status(500).json({ msg: 'Не удалось загрузить' }); }
});

// Админ: самоулучшение агента — сигналы об ошибках, выводы, ночной разбор (server/ai/quality.js)
app.get('/api/admin/ai/quality', adminAuth, async (req, res) => {
  try { res.json({...await aiAssistant.quality.report(),feedback:await answerFeedback.report()}); }
  catch (e) { console.error('admin ai quality:', e.message); res.status(500).json({ msg: 'Не удалось загрузить' }); }
});
app.post('/api/admin/ai/quality/review', adminAuth, async (req, res) => {
  try { res.json(await aiAssistant.selfReview(true)); }
  catch (e) { console.error('admin ai review:', e.message); res.status(500).json({ msg: 'Разбор не получился — попробуйте позже.' }); }
});
app.post('/api/admin/ai/lessons/:id/:action', adminAuth, async (req, res) => {
  try { await aiAssistant.quality.decide(Number(req.params.id), req.params.action, req.user?.id); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ msg: e.message }); }
});
app.put('/api/admin/ai/quality/settings', adminAuth, async (req, res) => {
  try { await aiAssistant.quality.setAutoApply(req.body?.autoApply === true); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ msg: 'Не удалось сохранить' }); }
});

// «Стоп» в чате: запрос остановится в ближайшей безопасной точке и вернёт,
// что успел сделать (см. reply в server/ai/assistant.js)
app.post('/api/ai/assistant/requests/:id/cancel', auth, (req, res) => {
  const c = aiRunning.get(`${req.user.id}:${String(req.params.id).slice(0, 64)}`);
  if (c) { c.abort(); if (req.get('x-ai-eval') !== '1') aiAssistant.quality.signal(req.user.id, 'stop'); }
  res.json({ ok: true, running: !!c });
});

// «Отменить» у выполненного действия (по «Подтвердить» или в режиме «Авто»)
app.post('/api/ai/assistant/actions/:id/undo', auth, async (req, res) => {
  try {
    const r = await aiAssistant.undoAction(req.user.id, req.params.id, { silent: req.get('x-ai-eval') === '1' });
    res.status(r.ok ? 200 : 400).json({ ok: r.ok, text: r.text });
  } catch (e) { console.error('AI undo error:', e.message); res.status(500).json({ ok: false, text: 'Не удалось отменить — попробуйте ещё раз.' }); }
});

// Фото паспорта поручителя из черновика договора — к клиенту в документы (категория «Поручитель»).
// Клиента приложение знает, когда открывает форму или оформляет договор агентом
app.post('/api/ai/assistant/guarantor-photo', auth, async (req, res) => {
  try {
    const { customerId, image, name } = req.body || {};
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(String(image || '')) || String(image).length > 8_000_000) return res.status(400).json({ msg: 'Фото не распознано' });
    const userId = getTargetUserId(req.user);
    const c = (await pool.query(`SELECT data FROM data_items WHERE user_id = $1 AND type = 'customers' AND id = $2`, [userId, String(customerId || '')])).rows[0]?.data;
    if (!c) return res.status(404).json({ msg: 'Клиент не найден' });
    const who = String(name || '').trim().slice(0, 120);
    const file = await saveAgentDocument(image, `Паспорт поручителя ${who}`);
    if (!file) return res.status(400).json({ msg: 'Фото не распознано' });
    const doc = { id: `doc_${Date.now()}_${crypto.randomUUID().slice(0, 5)}`, name: who ? `Паспорт поручителя — ${who}` : 'Паспорт поручителя', category: 'guarantor',
      fileUrl: file.fileUrl, fileType: 'image', mimeType: file.mimeType, fileSize: file.fileSize, uploadedAt: new Date().toISOString() };
    await pool.query(`UPDATE data_items SET data = jsonb_set(data, '{documents}', COALESCE(data->'documents', '[]'::jsonb) || $1::jsonb), updated_at = NOW()
                       WHERE user_id = $2 AND type = 'customers' AND id = $3`, [JSON.stringify([doc]), userId, String(customerId)]);
    res.json({ ok: true, document: doc });
  } catch (e) {
    console.error('AI guarantor photo:', e.message);
    res.status(500).json({ msg: 'Не удалось сохранить фото' });
  }
});

app.post('/api/ai/assistant/actions/:id/cancel', auth, async (req, res) => {
  try { await aiAssistant.cancelAction(req.user.id, req.params.id); res.json({ ok: true }); }
  catch { res.status(503).json({ msg: 'Не удалось отменить действие.' }); }
});

app.post('/api/ai/passport', auth, async (req, res) => {
  try {
    const recognize = process.env.YANDEX_VISION_API_KEY ? recognizePassportViaYandex
      : process.env.GEMINI_API_KEY ? recognizePassportViaGemini
      : null;
    if (!recognize) {
      return res.status(503).json({
        error: 'Распознавание не подключено',
        msg: 'Администратору нужно добавить YANDEX_VISION_API_KEY в настройки сервера.',
      });
    }

    // Тариф решает тот же флаг, что и остальные возможности ИИ.
    const targetUserId = getTargetUserId(req.user);
    const subRes = await pool.query('SELECT subscription FROM users WHERE id = $1', [targetUserId]);
    const subRaw = subRes.rows[0] && subRes.rows[0].subscription;
    const sub = typeof subRaw === 'string' ? JSON.parse(subRaw) : subRaw;
    const plan = getEffectivePlan(sub) || 'TRIAL';
    // Пробный период (действующий) — PASSPORT_TRIAL_SCANS раз, чтобы попробовать
    const trialScan = !(PLAN_LIMITS[plan] && PLAN_LIMITS[plan].ai) && getEffectivePlan(sub) === 'TRIAL';
    if (!trialScan && (!PLAN_LIMITS[plan] || !PLAN_LIMITS[plan].ai)) {
      return res.status(403).json({
        error: 'Недоступно на вашем тарифе',
        msg: 'Распознавание паспорта входит в тарифы «Бизнес» и «Бизнес Pro».',
      });
    }

    const raw = String(req.body && req.body.image || '');
    const match = raw.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
    if (!match) return res.status(400).json({ error: 'Ожидается изображение' });

    // Дневной лимит на аккаунт (менеджер и его сотрудники вместе) — каждое
    // распознавание платное, и бот или зациклившаяся кнопка не должны разогнать
    // счёт. Считаем попытку до вызова сервиса: неудачные тоже стоят денег.
    const usage = await pool.query(
      `INSERT INTO ai_usage (user_id, day, count) VALUES ($1, (now() AT TIME ZONE 'Europe/Moscow')::date, 1)
       ON CONFLICT (user_id, day) DO UPDATE SET count = ai_usage.count + 1
       RETURNING count`, [targetUserId]);
    if (usage.rows[0].count > PASSPORT_DAILY_LIMIT) {
      return res.status(429).json({
        error: 'Лимит на сегодня исчерпан',
        msg: `Сегодня распознано уже ${PASSPORT_DAILY_LIMIT} паспортов — это дневной лимит. Завтра снова можно, а пока заполните поля вручную.`,
      });
    }
    const input = Buffer.from(match[2], 'base64');
    if (input.length > 12 * 1024 * 1024) {
      return res.status(413).json({ error: 'Файл слишком большой' });
    }

    // Пробная попытка — занимаем до распознавания (одним запросом: два одновременных
    // снимка не проскочат за предел); не вышло распознать — возвращаем ниже
    if (trialScan) {
      const took = await pool.query(
        `UPDATE users SET passport_trial_used = passport_trial_used + 1
          WHERE id = $1 AND passport_trial_used < $2 RETURNING passport_trial_used`, [targetUserId, PASSPORT_TRIAL_SCANS]);
      if (!took.rows.length) {
        return res.status(403).json({
          error: 'Пробные распознавания закончились',
          msg: `В пробном периоде распознано уже ${PASSPORT_TRIAL_SCANS} паспортов. Дальше распознавание — в тарифах «Бизнес» и «Бизнес Pro», а пока заполните поля вручную.`,
        });
      }
      req.passportTrialLeft = PASSPORT_TRIAL_SCANS - took.rows[0].passport_trial_used;
    }
    // Неудача не должна съедать пробную попытку: размытое фото или сбой сервиса
    const giveBackTrial = () => trialScan && req.passportTrialLeft != null
      ? pool.query('UPDATE users SET passport_trial_used = GREATEST(0, passport_trial_used - 1) WHERE id = $1', [targetUserId]).catch(() => {})
      : null;
    req.giveBackTrial = giveBackTrial;

    // Уменьшаем на сервере, а не доверяем клиенту: фотография с телефона весит
    // мегабайты, а для чтения текста паспорта хватает 2000 точек по длинной
    // стороне (при 1600 мелкие номер и «кем выдан» уже путались). Яндекс берёт
    // плату за страницу, а не за размер.
    const prepared = await sharp(input)
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();

    const parsed = await recognize(prepared.toString('base64'));

    const clean = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
    const result = {
      name: clean(parsed.name, 120),
      // Серию и номер приводим к цифрам здесь же: модель иногда отдаёт их одной
      // строкой с пробелом, и в поле формы такая строка не встанет.
      series: clean(parsed.series, 10).replace(/\D/g, '').slice(0, 4),
      number: clean(parsed.number, 10).replace(/\D/g, '').slice(0, 6),
      issuedBy: clean(parsed.issuedBy, 200),
      address: clean(parsed.address, 200),
      birthDate: clean(parsed.birthDate, 10),
      // Место рождения — приложение подставляет его в «Адрес», если адреса нет
      birthPlace: clean(parsed.birthPlace, 200),
    };

    if (Object.values(result).filter(Boolean).length === 0) {
      await giveBackTrial();
      return res.status(422).json({
        error: 'Ничего не распознано',
        msg: 'Снимите паспорт целиком при хорошем освещении, без бликов.',
      });
    }

    // Пробный период — сколько ещё попыток (приложение покажет)
    res.json(trialScan ? { ...result, trialLeft: req.passportTrialLeft } : result);
  } catch (e) {
    const status = e.response && e.response.status;
    console.error('❌ Passport OCR:', status || '', e.message);
    if (req.giveBackTrial) await req.giveBackTrial();
    res.status(502).json({
      error: 'Распознавание не удалось',
      msg: status === 429 ? 'Сервис распознавания перегружен, попробуйте через минуту.'
        : status === 401 || status === 403 ? 'Ключ распознавания не принят — проверьте настройки сервера.'
        : 'Попробуйте ещё раз или заполните поля вручную.',
    });
  }
});

app.get('/uploads/documents/:filename', auth, async (req, res) => {
  const filename = path.basename(req.params.filename); // защита от path traversal
  const filePath = path.join(uploadDir, filename);
  if (!filePath.startsWith(uploadDir)) {
    return res.status(400).json({ error: 'Недопустимый путь' });
  }

  try {
    if (!(await userOwnsDocument(req.user, filename))) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }
  } catch (e) {
    console.error('❌ Document access check failed:', e);
    return res.status(500).json({ error: 'Ошибка проверки доступа' });
  }

  res.sendFile(filePath, (err) => {
    if (err) res.status(404).json({ error: 'Файл не найден' });
  });
});

// 🔹 Удаление файла документа
//
// Вызывается ПЕРЕД тем, как документ убирают из карточки клиента: пока ссылка на файл
// ещё есть в записи, по ней проверяются права. Без этого эндпоинта файл оставался на
// диске навсегда — на проде так накопилось 16 «сирот», в том числе присланные клиентами
// фотографии паспортов, недоступные уже никому, но лежащие на диске.
app.delete('/api/upload/document', auth, async (req, res) => {
  const { fileUrl } = req.body || {};
  if (!fileUrl || typeof fileUrl !== 'string') {
    return res.status(400).json({ error: 'Не указан файл' });
  }
  // Офлайновые и старые base64-документы файла на сервере не имеют — удалять нечего
  if (!fileUrl.startsWith('/uploads/documents/')) {
    return res.json({ success: true, skipped: true });
  }

  const filename = path.basename(fileUrl);
  const filePath = path.join(uploadDir, filename);
  if (!filePath.startsWith(uploadDir)) {
    return res.status(400).json({ error: 'Недопустимый путь' });
  }

  try {
    if (!(await userOwnsDocument(req.user, filename))) {
      return res.status(403).json({ error: 'Доступ запрещён' });
    }
    await fs.promises.unlink(filePath);
    return res.json({ success: true });
  } catch (e) {
    // Файла уже нет — цель достигнута, ошибкой это не считаем
    if (e.code === 'ENOENT') return res.json({ success: true, alreadyGone: true });
    console.error('❌ Document delete failed:', e);
    return res.status(500).json({ error: 'Не удалось удалить файл' });
  }
});



// User Management (Create / Update / Delete for Sub-users)
app.post('/api/users/manage', auth, require('./profileSecurity').guardSelfCredentials, (req, res, next) => {
  const memberId = req.body?.userData?.id;
  if (req.body?.action === 'delete' && typeof memberId === 'string' && ['manager', 'admin'].includes(req.user.role)) {
    return poolTransactions.middleware(req, res, next, { memberId });
  }
  next();
}, async (req, res) => {
  const { action, userData } = req.body;

  if (req.user.role !== 'manager' && req.user.role !== 'admin') {
    return res.status(403).json({ msg: 'Permission denied' });
  }

  try {
    // ========================================
    // 🔹 ACTION: CREATE
    // ========================================
    if (action === 'create') {
      const { name, email, password, role, permissions, allowedInvestorIds, fullAccessInvestorIds, phone, profitPercentage, profitBase, profitReducesManager, profitSource, profitSince } = userData;


       if (role === 'employee' || role === 'investor') {
    try {
      // Получаем подписку менеджера
      const managerSubRes = await pool.query(
        'SELECT subscription FROM users WHERE id = $1',
        [req.user.id]
      );

      if (managerSubRes.rows.length > 0) {
        const managerSubRaw = managerSubRes.rows[0].subscription;
        const managerSub = typeof managerSubRaw === 'string'
          ? JSON.parse(managerSubRaw)
          : managerSubRaw;

        // После окончания подписки действуют лимиты START, а не оплаченного ранее тарифа
        const plan = getEffectivePlan(managerSub) || 'TRIAL';
        const limits = PLAN_LIMITS[plan];

        if (limits) {
          // 🔹 Определяем тип лимита по роли
          const limitType = role === 'employee' ? 'employees' : 'investors';
          const limitValue = limits[limitType];

          // 🔹 -1 = безлимит, пропускаем проверку
          if (limitValue !== -1) {
            // Считаем текущее количество
            const countRes = await pool.query(
              `SELECT COUNT(*) as count FROM users 
               WHERE manager_id = $1 AND role = $2`,
              [req.user.id, role]
            );
            const currentCount = parseInt(countRes.rows[0].count, 10);

            if (currentCount >= limitValue) {
              // 🔹 Логируем попытку превышения
              console.log(`🚫 LIMIT_HIT: manager=${req.user.id}, type=${limitType}, plan=${plan}, current=${currentCount}, limit=${limitValue}`);

              const roleNames = {
                'employee': 'сотрудников',
                'investor': 'инвесторов'
              };

              return res.status(403).json({
                msg: `Превышен лимит ${roleNames[role]} для тарифа "${plan}". Максимум: ${limitValue}. У вас сейчас: ${currentCount}.`,
                details: { 
                  current: currentCount, 
                  limit: limitValue,
                  type: limitType,
                  plan: plan
                },
                hint: role === 'employee' 
                  ? 'Оформите подписку Бизнес для неограниченного количества сотрудников.'
                  : 'Оформите подписку выше для увеличения лимита инвесторов.'
              });
            }
          }
        }
      }
    } catch (err) {
      // 🔹 При ошибке проверки — НЕ блокируем пользователя (fail-safe)
      console.error('❌ Limit check error:', err.message);
      // Продолжаем создание, но логируем
    }
  }

      // 🔹 Проверка email (регистронезависимая). Храним очищенным: с заглавными
      // («Sher…@») сотрудник потом не мог войти — вход искал адрес в нижнем регистре
      const subEmail = normalizeEmail(email);
      if (!isValidEmail(subEmail)) return res.status(400).json({ msg: BAD_EMAIL_MSG });
      const userCheck = await pool.query(
        'SELECT * FROM users WHERE LOWER(email) = $1',
        [subEmail]
      );
      if (userCheck.rows.length > 0) {
        return res.status(400).json({
          msg: 'Пользователь с таким Email уже существует',
          existingUserId: userCheck.rows[0].id
        });
      }

      // 🔹 Создаём ID
      const id = role === 'investor' ? `u_inv_${Date.now()}` : `u_emp_${Date.now()}`;

      // 🔹 Хэшируем пароль
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(password, salt);

      // 🔹 Создаём пользователя
      await pool.query(
        `INSERT INTO users (id, name, email, password, role, manager_id, permissions, allowed_investor_ids, full_access_investor_ids, phone, profit_percentage, profit_base, profit_reduces_manager, profit_source, profit_since)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          id,
          name,
          subEmail,
          hashedPassword,
          role,
          req.user.id,
          JSON.stringify(permissions || {}),
          JSON.stringify(allowedInvestorIds || []),
          JSON.stringify(fullAccessInvestorIds || []),
          phone || null,
          Number.isFinite(Number(profitPercentage)) ? Number(profitPercentage) : null,
          profitBase || null,
          profitReducesManager !== false,
          profitSource || null,
          // Если процент задан, а дата начала не пришла — считаем с сегодняшнего дня.
          // Без этого сотруднику разом начислялась бы премия за всю прошлую историю.
          (Number(profitPercentage) > 0 ? (profitSince || new Date().toISOString().slice(0, 10)) : null)
        ]
      );

      // 🔹 🔥 НОВОЕ: Если это инвестор — создаём профиль в data_items
      if (role === 'investor') {
        const investorData = {
          id: id,  // 🔑 Тот же ID, что у пользователя
          userId: req.user.id,  // ID менеджера-создателя
          name,
          email,
          phone: phone || '',
          initialAmount: 0,
          profitPercentage: 0,
          joinedDate: new Date().toISOString(),
          permissions: permissions || {},
          allowedInvestorIds: allowedInvestorIds || []
        };

        await pool.query(`
          INSERT INTO data_items (id, user_id, type, data, updated_at)
          VALUES ($1, $2, $3, $4, NOW())
          ON CONFLICT (id) DO UPDATE 
          SET data = EXCLUDED.data, updated_at = NOW()
        `, [id, req.user.id, 'investors', JSON.stringify(investorData)]);
      }

      return res.json({
        id, name, email, role, managerId: req.user.id, permissions, allowedInvestorIds, fullAccessInvestorIds, phone
      });
    }

    if (action === 'delete') {
  const investorId = userData.id;
  const managerId = req.user.id;
  try {
    await poolAccountingService.guardMemberDeletion(pool, managerId, investorId);
    const capital = await pool.query(`SELECT 1 FROM data_items WHERE user_id=$1 AND type='accounts'
      AND data->>'ownerId'=$2 AND data->'cashEntries'->0 IS NOT NULL LIMIT 1`,[managerId,investorId]);
    if (capital.rowCount) return res.status(409).json({msg:'Сохраните счёт с историей реинвестирования. Его можно скрыть.'});
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ code: 'POOL_MEMBER_DELETE_BLOCKED', msg: error.message });
    throw error;
  }

  // Счёт инвестора участвует в совместном договоре (Sale.funding) — удаление
  // унесло бы часть денег чужого договора. Сначала уберите счёт из договора.
  const coFunded = await pool.query(`
    SELECT 1 FROM data_items d
    INNER JOIN data_items acc ON acc.type = 'accounts' AND acc.data->>'ownerId' = $1
      AND (acc.user_id = $2 OR acc.user_id = $1)
    WHERE d.type = 'sales' AND (d.user_id = $2 OR d.user_id = $1)
      AND d.data->'funding' @> jsonb_build_array(jsonb_build_object('accountId', acc.data->>'id'))
    LIMIT 1`, [investorId, managerId]);
  if (coFunded.rowCount) {
    return res.status(409).json({ msg: 'Счёт инвестора участвует в совместных договорах. Сначала уберите его из этих договоров.' });
  }

  // 1. Удаляем из users (всегда под manager_id)
  await pool.query('DELETE FROM users WHERE id = $1 AND manager_id = $2', [investorId, managerId]);

  // 2. ✅ Удаляем профиль инвестора (ищем в обоих местах)
  await pool.query(`
    DELETE FROM data_items 
    WHERE type = 'investors' 
    AND data->>'id' = $1 
    AND (user_id = $2 OR user_id = $1)  -- ← Проверяем и manager_id, и investor_id
  `, [investorId, managerId]);

  // 3. ✅ Удаляем счёт инвестора (ищем в обоих местах)
  await pool.query(`
    DELETE FROM data_items 
    WHERE type = 'accounts' 
    AND data->>'ownerId' = $1 
    AND (user_id = $2 OR user_id = $1)
  `, [investorId, managerId]);

  // 4. ✅ Удаляем операции инвестора (универсальный поиск)
  await pool.query(`
    DELETE FROM data_items 
    WHERE (user_id = $1 OR user_id = $2)  -- ← Проверяем оба user_id
    AND type IN ('sales', 'expenses')
    AND (
      data->>'accountId' = ANY(
        SELECT data->>'id' FROM data_items 
        WHERE type = 'accounts' AND data->>'ownerId' = $3
      )
      OR data->>'customerId' = $3
    )
  `, [managerId, investorId, investorId]);

  return res.json({ success: true, id: investorId });
}

   if (action === 'update') {
  const { id, name, email, permissions, allowedInvestorIds, fullAccessInvestorIds, password, phone, profitPercentage, profitBase, profitReducesManager, profitSource, profitSince } = userData;
  const isSelfUpdate = (id === req.user.id);

  try {
    // Безопасная сериализация JSON
    const permJson = permissions !== undefined ? JSON.stringify(permissions) : null;
    const allowedJson = allowedInvestorIds !== undefined ? JSON.stringify(allowedInvestorIds) : null;
    const fullAccessJson = fullAccessInvestorIds !== undefined ? JSON.stringify(fullAccessInvestorIds) : null;

    // 🔹 Преобразуем пустые строки в NULL, чтобы COALESCE корректно очищал поля
    const safeName = name?.trim() || null;
    const safeEmail = email?.trim() || null;
    const safePhone = phone?.trim() || null;

    // 🔹 COALESCE сохраняет старое значение, если пришло null
    let query = `UPDATE users SET
      name = COALESCE($1, name),
      email = COALESCE($2, email),
      permissions = COALESCE($3, permissions),
      allowed_investor_ids = COALESCE($4, allowed_investor_ids),
      full_access_investor_ids = COALESCE($5, full_access_investor_ids),
      phone = COALESCE($6, phone),
      profit_percentage = COALESCE($8, profit_percentage),
      profit_base = COALESCE($9, profit_base),
      profit_reduces_manager = COALESCE($10, profit_reduces_manager),
      profit_source = COALESCE($11, profit_source),
      profit_since = COALESCE($12, profit_since),
      updated_at = NOW()
      WHERE id = $7`;

    let params = [
      safeName,
      safeEmail,
      permJson,
      allowedJson,
      fullAccessJson,
      safePhone,  // ✅ Пустая строка → NULL → телефон очистится
      id,
      profitPercentage === undefined || profitPercentage === null || profitPercentage === ''
        ? null : Number(profitPercentage),
      profitBase || null,
      typeof profitReducesManager === 'boolean' ? profitReducesManager : null,
      profitSource || null,
      // Дата начала: пришла явно — берём её; иначе, если процент включают впервые,
      // проставляем сегодняшний день (COALESCE не тронет уже заполненное значение).
      profitSince || (Number(profitPercentage) > 0 ? new Date().toISOString().slice(0, 10) : null)
    ];

    // Проверка manager_id только для чужих профилей
    if (!isSelfUpdate) {
      query += ` AND manager_id = $13`;
      params.push(req.user.id);
    }

    await pool.query(query, params);

    // 🔹 Смена пароля (отдельно, без COALESCE)
    if (password && password.trim().length > 0) {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(password, salt);
      // Менять пароль можно только своему пользователю или самому себе
      await pool.query(
        'UPDATE users SET password = $1 WHERE id = $2 AND (manager_id = $3 OR id = $3)',
        [hashedPassword, id, req.user.id]
      );
    }

    // 🔥 ПОЛУЧАЕМ ОБНОВЛЁННОГО ПОЛЬЗОВАТЕЛЯ С СЕРВЕРА
    const updatedUserResult = await pool.query(
      `SELECT
        id, name, email, phone, role, manager_id,
        permissions, allowed_investor_ids, full_access_investor_ids, subscription,
        created_at, updated_at
       FROM users WHERE id = $1`,
      [id]
    );

    if (updatedUserResult.rows.length === 0) {
      return res.status(404).json({ msg: 'User not found after update' });
    }

    const updatedUser = updatedUserResult.rows[0];

    // 🔥 ВОЗВРАЩАЕМ ПОЛНОГО ПОЛЬЗОВАТЕЛЯ (фронтенд обновит стейт)
    return res.json({
      success: true,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone,
        role: updatedUser.role,
        managerId: updatedUser.manager_id,
        permissions: updatedUser.permissions,
        allowedInvestorIds: updatedUser.allowed_investor_ids,
        fullAccessInvestorIds: updatedUser.full_access_investor_ids,
        profitPercentage: updatedUser.profit_percentage !== null && updatedUser.profit_percentage !== undefined ? Number(updatedUser.profit_percentage) : undefined,
        profitBase: updatedUser.profit_base || undefined,
        profitReducesManager: updatedUser.profit_reduces_manager !== false,
        profitSource: updatedUser.profit_source || undefined,
        profitSince: toDateString(updatedUser.profit_since),
        subscription: updatedUser.subscription,
        createdAt: updatedUser.created_at,
        updatedAt: updatedUser.updated_at
      }
    });

  } catch (err) {
    console.error('❌ Database error:', err.message);
    return res.status(500).json({ msg: 'Update failed', error: err.message });
  }
}

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).send('Server Error');
  }
});

// --- ADMIN ROUTES ---
app.get('/api/admin/users', adminAuth, async (req, res) => {
  try {
    const query = `
      SELECT
        u.id, u.name, u.email, u.role, u.phone, u.subscription, u.created_at, u.api_key, u.blocked, u.last_seen_at, u.last_platform,
        (SELECT COUNT(*) FROM data_items WHERE user_id = u.id AND type = 'sales') as sales_count
      FROM users u
      ORDER BY u.created_at DESC
    `;
    const result = await pool.query(query);

    const users = result.rows.map(r => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      phone: r.phone,
      subscription: r.subscription,
      salesCount: parseInt(r.sales_count || '0'),
      createdAt: r.created_at,
      apiKey: r.api_key,
      blocked: !!r.blocked,
      lastSeenAt: r.last_seen_at,
      lastPlatform: r.last_platform
    }));

    res.json(users);
  } catch (e) {
    console.error("Admin fetch users error", e);
    res.status(500).send("Server Error");
  }
});

app.post('/api/admin/set-subscription', adminAuth, async (req, res) => {
  // 🔹 unit: 'days' | 'months' (по умолчанию 'months' для обратной совместимости).
  //    unlimited: true — выставляет срок на 50 лет вперёд вместо расчёта по unit/amount.
  const { userId, plan, months, unit, amount, unlimited } = req.body;

  if (!userId || !plan) {
    return res.status(400).json({ msg: 'userId и plan обязательны' });
  }

  try {
    // let, а не const: ветка с месяцами присваивает новое значение через addMonthsClamped
    let expiresAt = new Date();
    const resolvedUnit = unit || 'months';
    const resolvedAmount = Number(amount ?? months);

    if (unlimited) {
      expiresAt.setFullYear(expiresAt.getFullYear() + 50);
    } else if (!Number.isFinite(resolvedAmount) || resolvedAmount <= 0) {
      return res.status(400).json({ msg: 'Некорректный срок действия' });
    } else if (resolvedUnit === 'days') {
      expiresAt.setDate(expiresAt.getDate() + resolvedAmount);
    } else {
      expiresAt = addMonthsClamped(expiresAt, resolvedAmount);
    }

    const subscription = {
      plan,
      expiresAt: expiresAt.toISOString()
    };

    await pool.query('UPDATE users SET subscription = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(subscription), userId]);
    logAdminAction(req.user.id, 'SET_SUBSCRIPTION', userId, { plan, unit: unlimited ? 'unlimited' : resolvedUnit, amount: unlimited ? null : resolvedAmount, expiresAt: subscription.expiresAt });
    res.json({ success: true, subscription });
  } catch (e) {
    console.error("Admin set sub error", e);
    res.status(500).send("Server Error");
  }
});

// Старый адрес выдачи ключа. Оставлен ради совместимости с уже установленными
// версиями админки: теперь он создаёт ключ в api_keys, а не пишет открытый
// текст в users.api_key.
app.post('/api/admin/generate-user-api-key', adminAuth, async (req, res) => {
  const { userId } = req.body;
  try {
    const store = require('./api/keys');
    const result = await store.createKey(pool, {
      userId, name: 'Ключ от администратора', scopes: ['read', 'write'], createdBy: req.user.id,
    });
    if (result.error) return res.status(409).json({ msg: result.message });
    logAdminAction(req.user.id, 'GENERATE_API_KEY', userId, { keyId: result.id });
    res.json({ apiKey: result.key, id: result.id, prefix: result.prefix, scopes: result.scopes });
  } catch (err) {
    console.error("Admin Generate API Key Error:", err);
    res.status(500).send('Server Error');
  }
});



// === АДМИН: СТАТИСТИКА ===
app.get('/api/admin/stats', adminAuth, async (req, res) => {
  try {
    // Всего пользователей
    const usersCount = await pool.query(
      `SELECT COUNT(*) as count FROM users WHERE role != 'admin'`
    );

    // Активные подписки
    const activeSubs = await pool.query(
      `SELECT COUNT(*) as count FROM users
       WHERE subscription IS NOT NULL
       AND (subscription->>'expiresAt')::timestamp > NOW()`
    );

    // Всего договоров
    const contractsCount = await pool.query(
      `SELECT COUNT(*) as count FROM data_items WHERE type = 'sales'`
    );

    // 🔹 Разбивка по тарифам (среди пользователей с активной подпиской)
    const planBreakdownResult = await pool.query(
      `SELECT subscription->>'plan' as plan, COUNT(*) as count FROM users
       WHERE role != 'admin' AND subscription IS NOT NULL
       AND (subscription->>'expiresAt')::timestamp > NOW()
       GROUP BY subscription->>'plan'`
    );

    // 🔹 Подписки, истекающие в ближайшие 3 дня
    const expiringSoon = await pool.query(
      `SELECT COUNT(*) as count FROM users
       WHERE role != 'admin' AND subscription IS NOT NULL
       AND (subscription->>'expiresAt')::timestamp BETWEEN NOW() AND NOW() + INTERVAL '3 days'`
    );

    // 🔹 Новые пользователи за последние 7 дней
    const newUsers = await pool.query(
      `SELECT COUNT(*) as count FROM users WHERE role != 'admin' AND created_at > NOW() - INTERVAL '7 days'`
    );

    res.json({
      totalUsers: parseInt(usersCount.rows[0].count),
      activeSubscriptions: parseInt(activeSubs.rows[0].count),
      totalContracts: parseInt(contractsCount.rows[0].count),
      planBreakdown: planBreakdownResult.rows.reduce((acc, r) => {
        if (r.plan) acc[r.plan] = parseInt(r.count);
        return acc;
      }, {}),
      expiringSoon: parseInt(expiringSoon.rows[0].count),
      newUsersLast7Days: parseInt(newUsers.rows[0].count)
    });
  } catch (err) {
    console.error('Admin stats error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Почему WhatsApp не может отправить — для ответа человеку (см. waTransport.getState)
const waStateProblemText = (state) => ({
  expired: 'В Green API закончился оплаченный период — продлите его в личном кабинете Green API или подключите WhatsApp прямо в приложении (Настройки → Интеграции).',
  invalidToken: 'Green API не принимает ключ — проверьте ID инстанса и токен в Настройки → Интеграции.',
}[state] || 'WhatsApp отключился. Подключите его заново в настройках.');

// === АДМИН: УДЕРЖАНИЕ ===
// По каждому владельцу аккаунта — всё, что нужно, чтобы понять, где он сейчас:
// дошёл ли до договоров и платежей, платил ли, когда заходил (он сам или его
// сотрудники и инвесторы), писал ли в поддержку и что ответил на опрос. Группы
// («не начал», «бросил на пробном»…) считает админка — правила видны там же.
// Сводка по владельцу аккаунта для «Удержания»: путь, оплаты, посещения, поддержка.
// userId — один человек (карточка «История» во вкладке «Пользователи»), без него — все владельцы.
const retentionRows = async (userId = null) => {
  const { rows } = await pool.query(`
      WITH data_counts AS (
        SELECT user_id,
          COUNT(*) FILTER (WHERE type = 'customers') AS customers,
          COUNT(*) FILTER (WHERE type = 'sales') AS sales,
          COUNT(*) FILTER (WHERE type = 'investors') AS investors,
          MIN(created_at) FILTER (WHERE type = 'customers') AS first_customer_at,
          MIN(created_at) FILTER (WHERE type = 'sales') AS first_sale_at,
          MAX(updated_at) FILTER (WHERE type <> 'settings') AS last_write_at,
          COUNT(*) FILTER (WHERE type = 'sales' AND created_at > NOW() - INTERVAL '30 days') AS sales_30d
        FROM data_items GROUP BY user_id
      ),
      real_payments AS (
        SELECT d.user_id, COUNT(*) AS payments, MAX(left(e->>'date', 10)) FILTER (WHERE e->>'date' ~ '^\\d{4}-\\d{2}-\\d{2}') AS last_payment_at
        FROM data_items d, jsonb_array_elements(COALESCE(d.data->'paymentPlan', '[]'::jsonb)) e
        WHERE d.type = 'sales' AND e->>'isRealPayment' = 'true'
        GROUP BY d.user_id
      ),
      subs AS (
        SELECT user_id, COUNT(*) AS paid_count, SUM(amount) AS paid_total, MIN(paid_at) AS first_paid_at, MAX(paid_at) AS last_paid_at
        FROM subscription_payments WHERE refunded_at IS NULL GROUP BY user_id
      ),
      team AS (
        SELECT manager_id, COUNT(*) AS members, MAX(last_seen_at) AS team_seen_at
        FROM users WHERE manager_id IS NOT NULL GROUP BY manager_id
      ),
      days AS (
        SELECT COALESCE(u.manager_id, u.id) AS account_id,
          COUNT(DISTINCT a.day) FILTER (WHERE a.day > CURRENT_DATE - 30) AS days_30,
          COUNT(DISTINCT a.day) AS days_total
        FROM user_activity_days a JOIN users u ON u.id = a.user_id
        GROUP BY 1
      ),
      tickets AS (
        SELECT user_id, COUNT(*) AS tickets, MAX(created_at) AS last_ticket_at FROM support_tickets GROUP BY user_id
      ),
      fb AS (
        SELECT DISTINCT ON (user_id) user_id, reason, details, created_at
        FROM churn_feedback ORDER BY user_id, created_at DESC
      )
      SELECT u.id, u.name, u.email, u.phone, u.created_at, u.subscription, u.blocked,
        u.last_seen_at, u.last_platform, u.referred_by,
        COALESCE(dc.customers, 0) AS customers, COALESCE(dc.sales, 0) AS sales, COALESCE(dc.investors, 0) AS investors,
        COALESCE(dc.sales_30d, 0) AS sales_30d,
        dc.first_customer_at, dc.first_sale_at, dc.last_write_at,
        COALESCE(rp.payments, 0) AS payments, rp.last_payment_at,
        COALESCE(s.paid_count, 0) AS paid_count, COALESCE(s.paid_total, 0) AS paid_total, s.first_paid_at, s.last_paid_at,
        COALESCE(t.members, 0) AS team, t.team_seen_at,
        COALESCE(dy.days_30, 0) AS days_30, COALESCE(dy.days_total, 0) AS days_total,
        COALESCE(tk.tickets, 0) AS tickets, tk.last_ticket_at,
        fb.reason AS feedback_reason, fb.details AS feedback_details, fb.created_at AS feedback_at
      FROM users u
      LEFT JOIN data_counts dc ON dc.user_id = u.id
      LEFT JOIN real_payments rp ON rp.user_id = u.id
      LEFT JOIN subs s ON s.user_id = u.id
      LEFT JOIN team t ON t.manager_id = u.id
      LEFT JOIN days dy ON dy.account_id = u.id
      LEFT JOIN tickets tk ON tk.user_id = u.id
      LEFT JOIN fb ON fb.user_id = u.id
      WHERE ${userId ? 'u.id = $1' : "u.role = 'manager'"}
      ORDER BY u.created_at DESC
`, userId ? [userId] : []);
  const num = (v) => Number(v) || 0;
  return rows.map(r => ({
        id: r.id, name: r.name, email: r.email, phone: r.phone, createdAt: r.created_at,
        subscription: r.subscription, blocked: !!r.blocked, referred: !!r.referred_by,
        lastSeenAt: r.last_seen_at, lastPlatform: r.last_platform, teamSeenAt: r.team_seen_at, team: num(r.team),
        customers: num(r.customers), sales: num(r.sales), investors: num(r.investors), sales30d: num(r.sales_30d),
        firstCustomerAt: r.first_customer_at, firstSaleAt: r.first_sale_at, lastWriteAt: r.last_write_at,
        payments: num(r.payments), lastPaymentAt: r.last_payment_at,
        paidCount: num(r.paid_count), paidTotal: num(r.paid_total), firstPaidAt: r.first_paid_at, lastPaidAt: r.last_paid_at,
        days30: num(r.days_30), daysTotal: num(r.days_total),
        tickets: num(r.tickets), lastTicketAt: r.last_ticket_at,
        feedback: r.feedback_reason ? { reason: r.feedback_reason, details: r.feedback_details, at: r.feedback_at } : null,
}));
};

app.get('/api/admin/retention', adminAuth, async (req, res) => {
  try {
    res.json({
      generatedAt: new Date().toISOString(),
      trackingSince: (await pool.query(`SELECT to_char(MIN(day), 'YYYY-MM-DD') AS d FROM user_activity_days`)).rows[0]?.d || null,
      users: await retentionRows(),
    });
  } catch (err) {
    console.error('Admin retention error:', err);
    res.status(500).json({ msg: 'Не удалось собрать данные' });
  }
});

// История одного пользователя — для карточки в «Удержании»
app.get('/api/admin/users/:userId/timeline', adminAuth, async (req, res) => {
  const { userId } = req.params;
  try {
    const [summary, months, payments, tickets, days, feedback, team] = await Promise.all([
      retentionRows(userId).then(r => r[0] || null),
      pool.query(`
        SELECT to_char(created_at, 'YYYY-MM') AS month,
          COUNT(*) FILTER (WHERE type = 'customers') AS customers,
          COUNT(*) FILTER (WHERE type = 'sales') AS sales
        FROM data_items WHERE user_id = $1 AND type IN ('customers', 'sales')
        GROUP BY 1 ORDER BY 1`, [userId]),
      pool.query(`SELECT plan, months, amount, paid_at, refunded_at FROM subscription_payments WHERE user_id = $1 ORDER BY paid_at DESC`, [userId]),
      pool.query(`SELECT id, subject, status, created_at FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`, [userId]),
      pool.query(`
        SELECT to_char(a.day, 'YYYY-MM-DD') AS day, a.platform FROM user_activity_days a JOIN users u ON u.id = a.user_id
        WHERE (u.id = $1 OR u.manager_id = $1) AND a.day > CURRENT_DATE - 90 ORDER BY a.day`, [userId]),
      pool.query(`SELECT reason, details, plan, created_at FROM churn_feedback WHERE user_id = $1 ORDER BY created_at DESC`, [userId]),
      pool.query(`SELECT id, name, role, last_seen_at, last_platform FROM users WHERE manager_id = $1 ORDER BY role, name`, [userId]),
    ]);
    if (!summary) return res.status(404).json({ msg: 'Пользователь не найден' });
    res.json({
      summary,
      months: months.rows.map(r => ({ month: r.month, customers: Number(r.customers), sales: Number(r.sales) })),
      payments: payments.rows,
      tickets: tickets.rows,
      days: days.rows.map(r => ({ day: r.day, platform: r.platform })),
      feedback: feedback.rows,
      team: team.rows,
    });
  } catch (err) {
    console.error('Admin timeline error:', err);
    res.status(500).json({ msg: 'Не удалось загрузить историю' });
  }
});

// Ответ на опрос «Почему не продолжили?» (показывается после окончания подписки).
// Повторный ответ в течение месяца заменяет прежний, а не копится.
const CHURN_REASONS = ['price', 'not_understood', 'missing_feature', 'other_app', 'no_business', 'temporary', 'bugs', 'other'];
app.post('/api/feedback/churn', auth, async (req, res) => {
  try {
    if (req.user.role !== 'manager') return res.status(403).json({ msg: 'Опрос — для владельца аккаунта' });
    const reason = String(req.body?.reason || '');
    if (!CHURN_REASONS.includes(reason)) return res.status(400).json({ msg: 'Неизвестная причина' });
    const details = String(req.body?.details || '').trim().slice(0, 1000) || null;
    const u = await pool.query('SELECT subscription FROM users WHERE id = $1', [req.user.id]);
    const plan = u.rows[0]?.subscription?.plan || null;
    const recent = await pool.query(
      `SELECT id FROM churn_feedback WHERE user_id = $1 AND created_at > NOW() - INTERVAL '30 days' ORDER BY created_at DESC LIMIT 1`,
      [req.user.id]);
    if (recent.rows[0]) {
      await pool.query('UPDATE churn_feedback SET reason = $2, details = $3, plan = $4, created_at = NOW() WHERE id = $1',
        [recent.rows[0].id, reason, details, plan]);
    } else {
      await pool.query('INSERT INTO churn_feedback (user_id, reason, details, plan) VALUES ($1, $2, $3, $4)',
        [req.user.id, reason, details, plan]);
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Churn feedback error:', err);
    res.status(500).json({ msg: 'Не удалось сохранить ответ' });
  }
});

// === АДМИН: ЖУРНАЛ ДЕЙСТВИЙ ===
app.get('/api/admin/audit-log', adminAuth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 100, 300);
    const result = await pool.query(
      `SELECT
         l.id, l.action, l.details, l.created_at,
         admin_u.name as admin_name, admin_u.email as admin_email,
         target_u.name as target_name, target_u.email as target_email
       FROM admin_audit_log l
       LEFT JOIN users admin_u ON admin_u.id = l.admin_id
       LEFT JOIN users target_u ON target_u.id = l.target_user_id
       ORDER BY l.created_at DESC
       LIMIT $1`,
      [limit]
    );
    res.json(result.rows.map(r => ({
      id: r.id,
      action: r.action,
      details: r.details,
      createdAt: r.created_at,
      adminName: r.admin_name || 'Неизвестно',
      adminEmail: r.admin_email,
      targetName: r.target_name,
      targetEmail: r.target_email
    })));
  } catch (err) {
    console.error('Admin audit log error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// === АДМИН: БЛОКИРОВКА ПОЛЬЗОВАТЕЛЯ ===
app.patch('/api/admin/users/:userId/status', adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { blocked } = req.body;

    // Добавляем колонку blocked если нет
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_name='users' AND column_name='blocked'
        ) THEN
          ALTER TABLE users ADD COLUMN blocked BOOLEAN DEFAULT FALSE;
        END IF;
      END $$;
    `);

    await pool.query(
      `UPDATE users SET blocked = $1, updated_at = NOW() WHERE id = $2`,
      [blocked, userId]
    );

    logAdminAction(req.user.id, blocked ? 'BLOCK_USER' : 'UNBLOCK_USER', userId, null);
    res.json({ success: true });
  } catch (err) {
    console.error('Update user status error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// === АДМИН: СБРОС ПАРОЛЯ ===
// =====================================================
// === 🧾 ПОДТВЕРЖДЕНИЕ ОПЛАТЫ И ЧЕК НПД ==============
// =====================================================
//
// Важно про терминологию. Кассовый чек по 54-ФЗ самозанятый не выдаёт — ККТ он
// не применяет. Его документ — чек НПД из «Мой налог», и формируется он там, а
// не здесь: автоматически его выпустить можно только через партнёрский API ФНС,
// это отдельная интеграция с регистрацией.
//
// Поэтому письма два:
//   1. Сразу после оплаты — ПОДТВЕРЖДЕНИЕ: что оплачено, на сколько, до какого
//      числа продлён доступ. Это то, чего люди ждут в первую очередь.
//      Кассовым чеком оно себя не называет — иначе это вводило бы в заблуждение.
//   2. Когда чек НПД выписан в «Мой налог» и его ссылка приложена в админке —
//      письмо с самим чеком.
const PLAN_TITLES = {
  TRIAL: 'Пробный',
  START: 'Старт',
  STANDARD: 'Стандарт',
  BUSINESS: 'Бизнес',
  BUSINESS_PRO: 'Бизнес Pro',
  AI_START: 'ИИ Старт',
  AI_PRO: 'ИИ Про'
};

const pluralMonths = (n) => {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return 'месяцев';
  if (last === 1) return 'месяц';
  if (last >= 2 && last <= 4) return 'месяца';
  return 'месяцев';
};

const receiptEmailHtml = ({ name, plan, months, amount, paidAt, expiresAt, paymentId, receiptUrl, aiAddon, aiExpiresAt }) => {
  const planTitle = PLAN_TITLES[plan] || plan;
  const money = Number(amount).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const row = (label, value) => `
      <tr>
        <td style="padding:8px 0;color:#64748b;font-size:14px">${label}</td>
        <td style="padding:8px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right">${value}</td>
      </tr>`;

  return `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden">
  <div style="background:linear-gradient(135deg,#4f46e5,#6366f1);padding:24px">
    <p style="margin:0;color:#e0e7ff;font-size:13px;letter-spacing:.08em;text-transform:uppercase;font-weight:700">
      ${receiptUrl ? 'Чек' : 'Оплата получена'}
    </p>
    <p style="margin:6px 0 0;color:#ffffff;font-size:28px;font-weight:800">${money} &#8381;</p>
  </div>

  <div style="padding:24px">
    <p style="margin:0 0 16px;color:#0f172a;font-size:15px">
      ${name ? `${name}, с` : 'С'}пасибо за оплату. Подписка продлена.
    </p>

    <table style="width:100%;border-collapse:collapse">
      ${row('Тариф', planTitle)}
      ${row('Срок', `${months} ${pluralMonths(months)}`)}
      ${row('Дата оплаты', paidAt)}
      ${expiresAt ? row('Доступ до', expiresAt) : ''}
      ${aiAddon ? row('FinUchetGPT', `${PLAN_TITLES[aiAddon] || aiAddon}${aiExpiresAt ? `, до ${aiExpiresAt}` : ''}`) : ''}
      ${row('Номер платежа', `<span style="font-family:ui-monospace,monospace;font-size:12px">${paymentId}</span>`)}
    </table>

    ${receiptUrl ? `
    <a href="${receiptUrl}"
       style="display:block;margin-top:20px;padding:13px;background:#4f46e5;color:#ffffff;text-align:center;text-decoration:none;border-radius:12px;font-weight:700;font-size:15px">
      Открыть чек
    </a>` : `
    <p style="margin:20px 0 0;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;color:#64748b;font-size:13px;line-height:1.5">
      Это подтверждение оплаты.
    </p>`}
  </div>

  <div style="background:#f8fafc;padding:16px 24px;text-align:center;border-top:1px solid #e2e8f0">
    <p style="margin:0;color:#94a3b8;font-size:13px">
      &copy; ${new Date().getFullYear()} FinUchet &bull;
      <a href="https://rassrochka.pro" style="color:#4f46e5;text-decoration:none">rassrochka.pro</a>
    </p>
  </div>
</div>`;
};

// Письмо об оплате. Ошибки не пробрасываем: подписка уже продлена, и падение
// почты не должно превращаться в ошибку вебхука — ЮKassa начнёт слать его снова.
const sendPaymentReceiptEmail = async (paymentId) => {
  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.amount, p.plan, p.months, p.paid_at, p.receipt_url, p.ai_addon,
              u.name, u.email, u.subscription, u.ai_subscription
         FROM subscription_payments p
         JOIN users u ON u.id = p.user_id
        WHERE p.id = $1`,
      [paymentId]
    );
    const r = rows[0];
    if (!r || !r.email) return false;

    const fmt = (d) => d ? new Date(d).toLocaleDateString('ru-RU', {
      day: 'numeric', month: 'long', year: 'numeric'
    }) : null;

    const html = receiptEmailHtml({
      name: r.name,
      plan: r.plan,
      months: r.months,
      amount: r.amount,
      paidAt: fmt(r.paid_at),
      expiresAt: fmt(r.subscription?.expiresAt),
      paymentId: r.id,
      receiptUrl: r.receipt_url,
      aiAddon: r.ai_addon,
      aiExpiresAt: r.ai_addon ? fmt(r.ai_subscription?.expiresAt) : null
    });

    const money = Number(r.amount).toLocaleString('ru-RU');
    const subject = r.receipt_url
      ? `Чек на ${money} ₽ — FinUchet`
      : `Оплата ${money} ₽ получена — FinUchet`;
    const text = [
      `${r.receipt_url ? 'Чек' : 'Подтверждение оплаты'}: ${money} ₽`,
      `Тариф: ${PLAN_TITLES[r.plan] || r.plan}${r.ai_addon ? ` + FinUchetGPT «${PLAN_TITLES[r.ai_addon] || r.ai_addon}»` : ''}, ${r.months} ${pluralMonths(r.months)}`,
      `Дата: ${fmt(r.paid_at)}`,
      r.subscription?.expiresAt ? `Доступ до: ${fmt(r.subscription.expiresAt)}` : null,
      `Номер платежа: ${r.id}`,
      r.receipt_url ? `Чек: ${r.receipt_url}` : null
    ].filter(Boolean).join('\n');

    await sendEmail(r.email, subject, text, html);
    return true;
  } catch (e) {
    console.error('⚠️ Не удалось отправить письмо об оплате:', e.message);
    return false;
  }
};

// Приложить чек НПД к оплате и отправить его человеку.
// Ссылку берут в «Мой налог» после выписки чека — автоматически её не получить
// без партнёрского API ФНС.
// 🧾 Чеки самозанятого в «Мой налог» (server/moyNalog.js): вход по СМС из
// админки, чек после каждой оплаты, повторы, аннулирование при возврате.
const notifyAllAdmins = async (title, body) => {
  try {
    const admins = await pool.query(`SELECT id FROM users WHERE role = 'admin'`);
    for (const a of admins.rows) await createNotification(a.id, 'ADMIN_BROADCAST', title, body, { reason: 'npd' });
  } catch (e) {
    console.error('❌ notifyAllAdmins:', e.message);
  }
};
const npd = createMoyNalog({ pool, notifyAdmins: notifyAllAdmins, sendPaymentEmail: sendPaymentReceiptEmail });
npd.start();

const npdRoute = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (e) {
    console.error('NPD:', e.message);
    res.status(e.status || (e.response ? 502 : 500)).json({ msg: e.response ? npd.errText(e) : e.message });
  }
};
app.get('/api/admin/npd', adminAuth, npdRoute(() => npd.status()));
app.post('/api/admin/npd/sms/start', adminAuth, npdRoute(req => npd.startSms(req.body?.phone)));
app.post('/api/admin/npd/sms/verify', adminAuth, npdRoute(async req => {
  const r = await npd.verifySms(req.body?.code);
  logAdminAction(req.user.id, 'NPD_CONNECT', null, { inn: r.inn });
  return r;
}));
app.post('/api/admin/npd/enabled', adminAuth, npdRoute(async req => {
  await npd.setEnabled(!!req.body?.enabled);
  logAdminAction(req.user.id, req.body?.enabled ? 'NPD_ENABLE' : 'NPD_DISABLE', null, null);
  return npd.status();
}));
app.post('/api/admin/npd/disconnect', adminAuth, npdRoute(async req => {
  await npd.disconnect();
  logAdminAction(req.user.id, 'NPD_DISCONNECT', null, null);
  return npd.status();
}));
// Выбить чек вручную (в том числе по оплате до включения автоматики) — и отправить письмо
app.post('/api/admin/payments/:paymentId/npd-issue', adminAuth, npdRoute(async req => {
  const r = await npd.issueReceipt(req.params.paymentId, { manual: true });
  if (r.skipped) throw Object.assign(new Error('У оплаты уже есть чек или идёт его выпуск'), { status: 409 });
  const sent = await sendPaymentReceiptEmail(req.params.paymentId);
  logAdminAction(req.user.id, 'NPD_ISSUE', null, { paymentId: req.params.paymentId, uuid: r.uuid });
  return { ...r, sent };
}));
app.post('/api/admin/payments/:paymentId/npd-cancel', adminAuth, npdRoute(async req => {
  await npd.cancelReceipt(req.params.paymentId, req.body?.reason);
  logAdminAction(req.user.id, 'NPD_CANCEL', null, { paymentId: req.params.paymentId, reason: req.body?.reason });
  return { success: true };
}));

app.post('/api/admin/payments/:paymentId/receipt', adminAuth, async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { number, url, send } = req.body;
    if (!url && !number) {
      return res.status(400).json({ msg: 'Укажите ссылку на чек или его номер' });
    }
    const upd = await pool.query(
      `UPDATE subscription_payments
          SET receipt_number = $1, receipt_url = $2,
              receipt_status = 'issued', receipt_error = NULL, receipt_at = NOW(), receipt_auto = FALSE
        WHERE id = $3
        RETURNING id`,
      [number || null, url || null, paymentId]
    );
    if (upd.rowCount === 0) return res.status(404).json({ msg: 'Платёж не найден' });

    let sent = false;
    if (send !== false) sent = await sendPaymentReceiptEmail(paymentId);

    logAdminAction(req.user.id, 'PAYMENT_RECEIPT', null, { paymentId, number, url, sent });
    res.json({ success: true, sent });
  } catch (err) {
    console.error('Attach receipt error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Журнал оплат для админки: видно, по каким платежам чек ещё не выписан.
app.get('/api/admin/payments', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT p.id, p.amount, p.plan, p.months, p.paid_at,
             p.receipt_number, p.receipt_url, p.refunded_at,
             p.receipt_status, p.receipt_error, p.receipt_auto,
             u.name AS user_name, u.email AS user_email
        FROM subscription_payments p
        LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.paid_at DESC
       LIMIT 200
    `);
    res.json(rows);
  } catch (err) {
    console.error('Payments list error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// =====================================================
// === 🤝 БИЗНЕС-ПАРТНЁРЫ: АДМИНКА =====================
// =====================================================

// Включение/выключение партнёрства и его условия.
app.patch('/api/admin/users/:userId/partner', adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { enabled, percent, termMonths } = req.body;

    if (!enabled) {
      // Процент обнуляем, но partner_since и уже сделанные начисления оставляем:
      // выключение партнёрства не должно стирать долг перед человеком.
      await pool.query(
        `UPDATE users SET partner_percent = NULL, updated_at = NOW() WHERE id = $1`,
        [userId]
      );
      logAdminAction(req.user.id, 'PARTNER_DISABLE', userId, null);
      return res.json({ success: true });
    }

    const pct = Number(percent);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      return res.status(400).json({ msg: 'Процент должен быть числом от 0 до 100' });
    }
    const term = termMonths === null || termMonths === undefined || termMonths === ''
      ? null
      : Number(termMonths);
    if (term !== null && (!Number.isInteger(term) || term <= 0)) {
      return res.status(400).json({ msg: 'Срок — целое число месяцев или пусто (бессрочно)' });
    }

    // partner_since ставим только при ПЕРВОМ включении: повторное сохранение с
    // новым процентом не должно сдвигать дату и обнулять историю начислений.
    await pool.query(
      `UPDATE users
          SET partner_percent = $1,
              partner_term_months = $2,
              partner_since = COALESCE(partner_since, NOW()),
              updated_at = NOW()
        WHERE id = $3`,
      [pct, term, userId]
    );
    logAdminAction(req.user.id, 'PARTNER_ENABLE', userId, { percent: pct, termMonths: term });
    res.json({ success: true });
  } catch (err) {
    console.error('Partner update error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Список партнёров с итогами. Заработано / выплачено / к выплате считаем из
// начислений, а не из выплат: выплата может быть округлена или разбита на части.
app.get('/api/admin/partners', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT u.id, u.name, u.email, u.phone, u.referral_code,
             u.partner_percent, u.partner_since, u.partner_term_months,
             COALESCE(c.total, 0)   AS earned,
             COALESCE(c.paid, 0)    AS paid,
             COALESCE(c.pending, 0) AS pending,
             COALESCE(c.clients, 0) AS clients
        FROM users u
        LEFT JOIN (
          SELECT partner_id,
                 SUM(amount) FILTER (WHERE status <> 'cancelled') AS total,
                 SUM(amount) FILTER (WHERE status = 'paid')       AS paid,
                 SUM(amount) FILTER (WHERE status = 'accrued')    AS pending,
                 COUNT(DISTINCT client_id)                        AS clients
            FROM partner_commissions
           GROUP BY partner_id
        ) c ON c.partner_id = u.id
       WHERE u.partner_percent IS NOT NULL OR u.partner_since IS NOT NULL
       ORDER BY COALESCE(c.pending, 0) DESC, u.name
    `);
    res.json(rows);
  } catch (err) {
    console.error('Partners list error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отметить выплату. Деньги переводятся вне системы (перевод по СБП, чек от
// самозанятого), здесь фиксируется факт: сумма, способ, номер чека.
app.post('/api/admin/partners/:partnerId/payout', adminAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const { partnerId } = req.params;
    const { amount, method, receipt, note } = req.body;
    const sum = Number(amount);
    if (!Number.isFinite(sum) || sum <= 0) {
      return res.status(400).json({ msg: 'Сумма выплаты должна быть положительной' });
    }

    await client.query('BEGIN');

    const pendingRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS pending
         FROM partner_commissions WHERE partner_id = $1 AND status = 'accrued'`,
      [partnerId]
    );
    const pending = Number(pendingRes.rows[0].pending);
    if (sum > pending + 0.01) {
      await client.query('ROLLBACK');
      return res.status(400).json({ msg: 'К выплате доступно ' + pending.toFixed(2) + ' руб.' });
    }

    const payoutId = 'po_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    await client.query(
      `INSERT INTO partner_payouts (id, partner_id, amount, method, receipt, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [payoutId, partnerId, sum, method || null, receipt || null, note || null, req.user.id]
    );

    // Гасим начисления по очереди, от самых старых. Так «к выплате» всегда
    // совпадает с суммой непогашенных строк, и видно, за какие именно платежи
    // деньги уже отданы.
    const open = await client.query(
      `SELECT id, amount FROM partner_commissions
        WHERE partner_id = $1 AND status = 'accrued'
        ORDER BY created_at`,
      [partnerId]
    );
    let left = sum;
    for (const row of open.rows) {
      if (left < 0.01) break;
      const amt = Number(row.amount);
      if (amt > left + 0.01) break;   // частично начисление не гасим
      await client.query(
        `UPDATE partner_commissions SET status = 'paid', payout_id = $1 WHERE id = $2`,
        [payoutId, row.id]
      );
      left -= amt;
    }

    // Заявка закрывается тем же переводом, что её исполнил: без связи партнёр
    // видел бы деньги пришедшими, а просьбу — всё ещё висящей.
    if (req.body.requestId) {
      await client.query(
        `UPDATE partner_payout_requests
            SET status = 'paid', payout_id = $1, reviewed_by = $2, reviewed_at = NOW()
          WHERE id = $3 AND partner_id = $4 AND status = 'pending'`,
        [payoutId, req.user.id, req.body.requestId, partnerId]
      );
    }

    await client.query('COMMIT');
    logAdminAction(req.user.id, 'PARTNER_PAYOUT', partnerId, { amount: sum, method, receipt });
    res.json({ success: true, payoutId, unallocated: Math.round(left * 100) / 100 });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Partner payout error:', err);
    res.status(500).json({ msg: 'Server error' });
  } finally {
    client.release();
  }
});

// =====================================================
// === 🤝 БИЗНЕС-ПАРТНЁР: СВОЯ СТАТИСТИКА ==============
// =====================================================

/**
 * Минимум для заявки на вывод.
 *
 * Живёт одним числом на сервере и уезжает клиенту в summary: если бы порог был
 * прописан и в интерфейсе, они разошлись бы при первой же правке, и человек
 * получал бы отказ на кнопку, которая выглядела доступной.
 */
const PARTNER_MIN_PAYOUT = 5000;

/** Сколько партнёру начислено и ещё не выплачено. */
const partnerPendingAmount = async (client, partnerId) => {
  const res = await client.query(
    `SELECT COALESCE(SUM(amount), 0) AS pending
       FROM partner_commissions WHERE partner_id = $1 AND status = 'accrued'`,
    [partnerId]
  );
  return Number(res.rows[0].pending);
};

/**
 * Заявка на вывод.
 *
 * Открытая заявка может быть только одна: иначе две заявки по 4000 при остатке
 * 5000 прошли бы обе проверки по отдельности и вместе перевалили за доступное.
 */
app.post('/api/partner/payout-request', auth, async (req, res) => {
  const client = await pool.connect();
  try {
    const me = await client.query('SELECT partner_percent FROM users WHERE id = $1', [req.user.id]);
    if (!me.rows[0] || !me.rows[0].partner_percent) {
      return res.status(403).json({ msg: 'Партнёрство не подключено' });
    }

    const amount = Number(req.body && req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ msg: 'Укажите сумму вывода' });
    }
    if (amount < PARTNER_MIN_PAYOUT) {
      return res.status(400).json({
        msg: `Минимальная сумма вывода — ${PARTNER_MIN_PAYOUT.toLocaleString('ru-RU')} ₽`,
      });
    }

    const method = String(req.body.method || '').trim().slice(0, 60);
    const details = String(req.body.details || '').trim().slice(0, 200);
    if (!details) {
      return res.status(400).json({ msg: 'Укажите, куда перевести деньги' });
    }

    await client.query('BEGIN');

    const open = await client.query(
      `SELECT id FROM partner_payout_requests
        WHERE partner_id = $1 AND status = 'pending' FOR UPDATE`,
      [req.user.id]
    );
    if (open.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ msg: 'Заявка уже отправлена — дождитесь ответа или отмените её' });
    }

    const pending = await partnerPendingAmount(client, req.user.id);
    if (amount > pending + 0.01) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        msg: `К выводу доступно ${pending.toLocaleString('ru-RU')} ₽`,
      });
    }

    const id = 'req_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    await client.query(
      `INSERT INTO partner_payout_requests (id, partner_id, amount, method, details, comment)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, req.user.id, amount, method || null, details,
       String(req.body.comment || '').trim().slice(0, 300) || null]
    );

    await client.query('COMMIT');
    res.json({ success: true, id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Partner payout request error:', err);
    res.status(500).json({ msg: 'Server error' });
  } finally {
    client.release();
  }
});

/** Отмена своей заявки, пока её не рассмотрели. */
app.post('/api/partner/payout-request/:id/cancel', auth, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE partner_payout_requests
          SET status = 'cancelled', reviewed_at = NOW()
        WHERE id = $1 AND partner_id = $2 AND status = 'pending'
        RETURNING id`,
      [req.params.id, req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ msg: 'Заявка не найдена или уже рассмотрена' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Partner payout cancel error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

/** Заявки на вывод — для админа. По умолчанию только ожидающие ответа. */
app.get('/api/admin/partner-payout-requests', adminAuth, async (req, res) => {
  try {
    const onlyPending = req.query.status !== 'all';
    const result = await pool.query(
      `SELECT r.id, r.partner_id, r.amount, r.method, r.details, r.comment,
              r.status, r.reject_reason, r.created_at, r.reviewed_at,
              u.name AS partner_name, u.email AS partner_email,
              COALESCE((SELECT SUM(amount) FROM partner_commissions
                         WHERE partner_id = r.partner_id AND status = 'accrued'), 0) AS pending
         FROM partner_payout_requests r
         LEFT JOIN users u ON u.id = r.partner_id
        ${onlyPending ? "WHERE r.status = 'pending'" : ''}
        ORDER BY r.created_at DESC
        LIMIT 100`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Partner requests list error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

/** Отказ по заявке. Причина обязательна: без неё партнёр не поймёт, что исправить. */
app.post('/api/admin/partner-payout-requests/:id/reject', adminAuth, async (req, res) => {
  try {
    const reason = String(req.body && req.body.reason || '').trim().slice(0, 300);
    if (!reason) return res.status(400).json({ msg: 'Укажите причину отказа' });

    const result = await pool.query(
      `UPDATE partner_payout_requests
          SET status = 'rejected', reject_reason = $1, reviewed_by = $2, reviewed_at = NOW()
        WHERE id = $3 AND status = 'pending'
        RETURNING partner_id, amount`,
      [reason, req.user.id, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ msg: 'Заявка не найдена или уже рассмотрена' });
    }
    logAdminAction(req.user.id, 'PARTNER_PAYOUT_REJECT', result.rows[0].partner_id,
                   { amount: result.rows[0].amount, reason });
    res.json({ success: true });
  } catch (err) {
    console.error('Partner request reject error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

app.get('/api/partner/summary', auth, async (req, res) => {
  try {
    const me = await pool.query(
      `SELECT partner_percent, partner_since, partner_term_months FROM users WHERE id = $1`,
      [req.user.id]
    );
    const row = me.rows[0];
    if (!row || !row.partner_percent) return res.json({ isPartner: false });

    // Имя клиента показываем, почту и телефон — нет: партнёр и так знает, кого
    // привёл, а система не должна раздавать контакты.
    const commissions = await pool.query(
      `SELECT c.id, c.amount, c.base_amount, c.percent, c.status, c.created_at,
              p.plan, p.months, u.name AS client_name
         FROM partner_commissions c
         JOIN subscription_payments p ON p.id = c.payment_id
         LEFT JOIN users u ON u.id = c.client_id
        WHERE c.partner_id = $1
        ORDER BY c.created_at DESC
        LIMIT 200`,
      [req.user.id]
    );
    const payouts = await pool.query(
      `SELECT id, amount, method, receipt, note, created_at
         FROM partner_payouts WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [req.user.id]
    );
    const requests = await pool.query(
      `SELECT id, amount, method, details, comment, status, reject_reason, created_at, reviewed_at
         FROM partner_payout_requests WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.user.id]
    );
    const totals = await pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE status <> 'cancelled'), 0) AS earned,
              COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)       AS paid,
              COALESCE(SUM(amount) FILTER (WHERE status = 'accrued'), 0)    AS pending,
              COUNT(DISTINCT client_id)                                     AS clients
         FROM partner_commissions WHERE partner_id = $1`,
      [req.user.id]
    );

    res.json({
      isPartner: true,
      percent: Number(row.partner_percent),
      since: row.partner_since,
      termMonths: row.partner_term_months,
      totals: {
        earned: Number(totals.rows[0].earned),
        paid: Number(totals.rows[0].paid),
        pending: Number(totals.rows[0].pending),
        clients: Number(totals.rows[0].clients)
      },
      commissions: commissions.rows,
      payouts: payouts.rows,
      payoutRequests: requests.rows,
      // Порог приезжает с сервера, чтобы интерфейс не хранил своё число.
      minPayout: PARTNER_MIN_PAYOUT
    });
  } catch (err) {
    console.error('Partner summary error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

app.post('/api/admin/users/:userId/reset-password', adminAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    const { newPassword } = req.body;

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ msg: 'Пароль должен быть минимум 6 символов' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    await pool.query(
      `UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2`,
      [hashedPassword, userId]
    );

    logAdminAction(req.user.id, 'RESET_PASSWORD', userId, null);
    res.json({ success: true });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});




// --- PAYMENTS (YooKassa) ---
// === ТАРИФНАЯ СЕТКА — ЕДИНСТВЕННЫЙ ИСТОЧНИК ПРАВДЫ ПО ЦЕНАМ ===
// Раньше сумма платежа приходила с клиента (req.body.amount) и нигде не проверялась,
// а webhook активировал тариф только по plan/months из метаданных, не сверяясь с тем,
// сколько человек реально заплатил. То есть запрос с amount = 1 и plan = BUSINESS_PRO
// давал год максимального тарифа за рубль. Теперь цену считает только сервер,
// клиент присылает исключительно plan и months, а webhook сверяет фактическую оплату.
const PLAN_PRICES = {
  START: 990,
  STANDARD: 1490,
  BUSINESS: 2290,
  BUSINESS_PRO: 2990,
};

// Скидки за длительный период. Дублируются в components/Tariffs.tsx только для
// отображения — деньги считаются здесь, поэтому расхождение не приведёт к неверному списанию.
const DURATION_DISCOUNTS = { 1: 0, 3: 0.03, 6: 0.05, 12: 0.10 };

const ALLOWED_MONTHS = Object.keys(DURATION_DISCOUNTS).map(Number);

/**
 * Стоимость подписки. Округление вверх помесячно — ровно так же, как показывает
 * интерфейс (Math.ceil на цене месяца), иначе итог в окне оплаты и реальный счёт
 * разошлись бы на несколько рублей.
 * @returns {number|null} сумма в рублях либо null, если план/срок недопустимы
 */
const calculateSubscriptionAmount = (plan, months) => {
  // hasOwn: план приходит из запроса — ключи прототипа («toString») ценой не считаются
  const base = Object.hasOwn(PLAN_PRICES, plan) ? PLAN_PRICES[plan] : undefined;
  const discount = Object.hasOwn(DURATION_DISCOUNTS, months) ? DURATION_DISCOUNTS[months] : undefined;
  if (!base || discount === undefined) return null;
  return Math.ceil(base * (1 - discount)) * months;
};

// Клиент берёт цены отсюда, чтобы витрина и счёт считались по одним и тем же числам.
// Лимиты отдаём тем же запросом: на их основе интерфейс показывает, что именно
// человек теряет при понижении тарифа. Считать это по отдельной копии таблицы
// на клиенте нельзя — предупреждение обязано совпадать с тем, что реально
// применит сервер (PLAN_LIMITS выше).
app.get('/api/payment/pricing', (req, res) => {
  res.json({
    prices: PLAN_PRICES, discounts: DURATION_DISCOUNTS, limits: PLAN_LIMITS,
    // FinUchetGPT можно добавить к оплате тарифа — на тот же срок и с той же скидкой
    // Пока агент закрыт (AI_AGENT_PUBLIC), витрина тарифов его не показывает
    ...(AI_AGENT_PUBLIC ? { aiPlans: Object.entries(AI_PLANS).map(([key, p]) => ({ key, name: p.name, price: p.price, monthly: p.monthly })) } : {}),
  });
});

// Способ оплаты, выбранный в нашем окне: ЮKassa открывает свою страницу сразу
// на нём. Порядок способов на её общей странице не настраивается, и СБП там
// прятался в «Других способах». Без method — общая страница, как раньше
// (старые сборки приложения на iPhone и компьютере его не передают).
const PAYMENT_METHODS = { sbp: 'sbp', card: 'bank_card' };

app.post('/api/payment/create', auth, async (req, res) => {
  const { description, returnUrl, plan, months, method, aiAddon } = req.body;
  if (method !== undefined && !Object.hasOwn(PAYMENT_METHODS, method)) {
    return res.status(400).json({ msg: 'Недопустимый способ оплаты' });
  }
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secretKey = process.env.YOOKASSA_SECRET_KEY;

  // 🔒 Сумма НИКОГДА не берётся из запроса — только считается здесь.
  const monthsNum = Number(months);
  if (!ALLOWED_MONTHS.includes(monthsNum)) {
    return res.status(400).json({ msg: 'Недопустимый период подписки' });
  }
  const planAmount = calculateSubscriptionAmount(plan, monthsNum);
  if (planAmount === null) {
    return res.status(400).json({ msg: 'Недопустимый тариф' });
  }
  // FinUchetGPT к тарифу — необязательно; старые сборки его не передают
  if (aiAddon && !aiAgentAllowed(req.user.role)) {
    return res.status(400).json({ msg: 'FinUchetGPT пока недоступен.' });
  }
  const addonAmount = aiAddon ? calculateAiAddonAmount(aiAddon, monthsNum) : 0;
  if (addonAmount === null) {
    return res.status(400).json({ msg: 'Недопустимый тариф FinUchetGPT' });
  }
  const amount = planAmount + addonAmount;

  if (!shopId || !secretKey) {

    return res.json({
      id: `mock_pay_${Date.now()}`,
      status: 'pending',
      confirmationUrl: returnUrl || 'https://yoomoney.ru'
    });
  }

  try {

    const idempotenceKey = uuidv4();
    const response = await axios.post('https://api.yookassa.ru/v3/payments', {
      amount: {
        value: amount.toFixed(2),
        currency: 'RUB'
      },
      capture: true,
      ...(method ? { payment_method_data: { type: PAYMENT_METHODS[method] } } : {}),
      confirmation: {
        type: 'redirect',
        return_url: returnUrl
      },
      // Описание тоже собираем сами: оно попадает в чек, и подставлять туда
      // произвольный текст из запроса не стоит.
      description: `Оплата тарифа ${PLAN_TITLES[plan] || plan}${aiAddon ? ` + FinUchetGPT «${AI_PLANS[aiAddon].name}»` : ''} на ${monthsNum} мес.`,
      // aiAddon — отдельный ключ: aiPlan в metadata означает оплату только ИИ
      metadata: {
        userId: req.user.id,
        plan: plan,
        months: monthsNum,
        ...(aiAddon ? { aiAddon } : {})
      }
    }, {
      headers: {
        'Authorization': 'Basic ' + Buffer.from(`${shopId}:${secretKey}`).toString('base64'),
        'Idempotence-Key': idempotenceKey,
        'Content-Type': 'application/json'
      }
    });
    
    res.json({
      id: response.data.id,
      status: response.data.status,
      confirmationUrl: response.data.confirmation.confirmation_url
    });
  } catch (error) {
    console.error('YooKassa Error:', error.response?.data || error.message);
    res.status(500).json({ msg: 'Payment creation failed' });
  }
});

// Статус своего платежа — для возврата в приложение мимо кнопки «Вернуться в
// магазин» (закрыли вкладку ЮKassa, переключились из приложения банка): без
// этого окно оплаты так и висело в «Переходе к оплате…». Подписку здесь не
// продлеваем — это делает только вебхук; приложение по статусу решает, ждать
// его или сказать «Оплата не завершена».
app.get('/api/payment/status/:id', auth, async (req, res) => {
  const shopId = process.env.YOOKASSA_SHOP_ID;
  const secretKey = process.env.YOOKASSA_SECRET_KEY;
  if (!shopId || !secretKey) return res.status(503).json({ msg: 'Оплата не настроена' });
  if (!/^[0-9a-f-]{20,64}$/i.test(req.params.id)) return res.status(400).json({ msg: 'Неверный платёж' });
  try {
    const { data } = await axios.get(`https://api.yookassa.ru/v3/payments/${req.params.id}`, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${shopId}:${secretKey}`).toString('base64') },
      timeout: 15000,
    });
    // Чужой платёж не показываем — даже его статус
    if (data?.metadata?.userId !== req.user.id) return res.status(404).json({ msg: 'Платёж не найден' });
    res.json({ status: data.status, paid: !!data.paid, reason: data.cancellation_details?.reason || null });
  } catch (e) {
    if (e.response?.status === 404) return res.status(404).json({ msg: 'Платёж не найден' });
    console.error('YooKassa status error:', e.response?.data || e.message);
    res.status(502).json({ msg: 'Не удалось проверить оплату' });
  }
});

// --- WEBHOOK HANDLER ---
// --- WEBHOOK HANDLER ---
// 🔥 ВАЖНО: express.raw читает исходные байты запроса до любого парсинга.
// 🎁 РЕФЕРАЛЬНАЯ ПРОГРАММА
//
// Пригласивший получает +10 дней подписки, когда приглашённый ВПЕРВЫЕ оплачивает.
// Дни, а не деньги: оператор — самозанятый, налог по НПД считается с валовой выручки
// без вычета расходов, поэтому денежная выплата уменьшала бы маржу, но не уменьшала
// налог и не освобождала лимит 2,4 млн ₽. Бесплатные дни не стоят почти ничего.
const REFERRAL_REWARD_DAYS = 10;

// =====================================================
// === 🤝 БИЗНЕС-ПАРТНЁРЫ: ЖУРНАЛ ОПЛАТ И НАЧИСЛЕНИЯ ===
// =====================================================

// Записывает оплату в журнал. Ключ — id платежа ЮKassa, поэтому повторный
// вебхук (а он в порядке вещей) не создаст второй строки.
const recordSubscriptionPayment = async ({ paymentId, userId, amount, plan, months, aiAddon = null, aiAddonAmount = null }) => {
  await pool.query(
    `INSERT INTO subscription_payments (id, user_id, amount, plan, months, ai_addon, ai_addon_amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING`,
    [paymentId, userId, amount, plan, months, aiAddon, aiAddonAmount]
  );
};

// Начисляет партнёру процент с оплаты приведённого им клиента.
//
// Процент и срок КОПИРУЮТСЯ в строку начисления. Считать их на лету из настроек
// партнёра нельзя: подняли процент — и он задним числом «заработал» больше за
// весь прошлый год, включая уже выплаченное. Деньги требуют неизменной истории.
const accruePartnerCommission = async ({ paymentId, clientId, amount }) => {
  const clientRes = await pool.query(
    `SELECT referred_by, created_at FROM users WHERE id = $1`,
    [clientId]
  );
  const client = clientRes.rows[0];
  if (!client?.referred_by) return;              // клиент пришёл сам

  const partnerRes = await pool.query(
    `SELECT id, partner_percent, partner_since, partner_term_months
       FROM users WHERE id = $1`,
    [client.referred_by]
  );
  const partner = partnerRes.rows[0];
  if (!partner) return;

  const percent = Number(partner.partner_percent);
  if (!percent || percent <= 0) return;          // не партнёр
  if (!partner.partner_since) return;            // партнёрство не активировано

  // Платежи до включения партнёрства не оплачиваем — иначе включение сегодня
  // означало бы долг за всю прошлую историю.
  if (new Date() < new Date(partner.partner_since)) return;

  // Срок считаем от РЕГИСТРАЦИИ клиента: от даты платежа он обнулялся бы с
  // каждым продлением и не заканчивался никогда.
  if (partner.partner_term_months && client.created_at) {
    const until = addMonthsClamped(new Date(client.created_at), Number(partner.partner_term_months));
    if (new Date() > until) return;              // срок вышел
  }

  const base = Number(amount);
  if (!Number.isFinite(base) || base <= 0) return;
  const commission = Math.round(base * percent) / 100;

  await pool.query(
    `INSERT INTO partner_commissions
       (id, partner_id, client_id, payment_id, base_amount, percent, amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (payment_id) DO NOTHING`,
    [`pc_${paymentId}`, partner.id, clientId, paymentId, base, percent, commission]
  );

  console.log(`🤝 Партнёру ${partner.id} начислено ${commission} ₽ (${percent}% с ${base} ₽) за клиента ${clientId}`);
};

const grantReferralReward = async (paidUserId) => {
  const paid = await pool.query(
    `SELECT id, email, phone, referred_by, referral_rewarded_at FROM users WHERE id = $1`,
    [paidUserId]
  );
  if (paid.rowCount === 0) return;
  const { referred_by: referrerId, referral_rewarded_at, email, phone } = paid.rows[0];

  if (!referrerId) return;                  // пришёл сам, не по ссылке
  if (referral_rewarded_at) return;         // за этого человека уже награждали

  const refRes = await pool.query(
    `SELECT id, email, phone, subscription FROM users WHERE id = $1 AND role = 'manager'`,
    [referrerId]
  );
  if (refRes.rowCount === 0) return;
  const referrer = refRes.rows[0];

  // Защита от самоприглашения через второй аккаунт.
  //
  // Почта: в базе есть уникальный индекс по lower(email), поэтому два аккаунта на один
  // адрес завести нельзя — проверка здесь на случай, если индекс когда-нибудь снимут.
  //
  // Телефон: уникального индекса нет, и это основной вектор накрутки. Сравнивать голые
  // цифры недостаточно — «+7 900 222-33-44» и «89002223344» это ОДИН номер, но строки
  // '79002223344' и '89002223344' не совпадают, и накрутка проходила. Приводим номера
  // общей функцией normalizePhone: она и убирает разделители, и заменяет ведущую 8 на 7.
  const sameEmail = email && referrer.email && email.toLowerCase() === referrer.email.toLowerCase();
  const normA = normalizePhone(String(phone || '')).phone;
  const normB = normalizePhone(String(referrer.phone || '')).phone;
  const samePhone = !!normA && normA === normB;
  if (sameEmail || samePhone) {
    console.warn(`⛔ Реферальная награда отклонена: ${referrerId} и ${paidUserId} имеют общий контакт`);
    // Помечаем обработанным, чтобы не пересчитывать это при каждой следующей оплате
    await pool.query(
      'UPDATE users SET referral_rewarded_at = NOW(), referral_reward_granted = FALSE WHERE id = $1',
      [paidUserId]
    );
    return;
  }

  // Дни добавляем к текущему сроку; если подписка истекла — считаем от сегодня,
  // иначе награда сгорела бы в прошлом.
  const sub = referrer.subscription || { plan: 'TRIAL', expiresAt: new Date().toISOString() };
  let expiresAt = new Date(sub.expiresAt);
  if (isNaN(expiresAt.getTime()) || expiresAt < new Date()) expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + REFERRAL_REWARD_DAYS);

  await pool.query(
    'UPDATE users SET subscription = $1, updated_at = NOW() WHERE id = $2',
    [JSON.stringify({ ...sub, expiresAt: expiresAt.toISOString() }), referrerId]
  );
  await pool.query(
    'UPDATE users SET referral_rewarded_at = NOW(), referral_reward_granted = TRUE WHERE id = $1',
    [paidUserId]
  );

  console.log(`🎁 Реферальная награда: +${REFERRAL_REWARD_DAYS} дн. пользователю ${referrerId} за оплату ${paidUserId}`);

  // Уведомление, чтобы человек увидел результат приглашения, а не гадал
  try {
    await createNotification(
      referrerId,
      'REFERRAL_BONUS',
      'Бонус за приглашение',
      `Приглашённый вами пользователь оплатил подписку — вам начислено ${REFERRAL_REWARD_DAYS} дней.`
    );
  } catch (e) { /* уведомления не критичны для начисления */ }
};

// Статистика для экрана «Пригласить друга»
app.get('/api/referral/stats', auth, async (req, res) => {
  if (req.user.role !== 'manager') {
    return res.status(403).json({ error: 'Реферальная программа доступна только владельцам аккаунта' });
  }
  try {
    const me = await pool.query('SELECT referral_code FROM users WHERE id = $1', [req.user.id]);
    let code = me.rows[0]?.referral_code;

    // Аккаунты, созданные до появления программы, кода не имеют — выдаём при первом заходе
    if (!code) {
      code = crypto.createHash('md5').update(req.user.id + 'finuchet-ref').digest('hex').slice(0, 8).toUpperCase();
      await pool.query('UPDATE users SET referral_code = $1 WHERE id = $2', [code, req.user.id]);
    }

    const stats = await pool.query(
      `SELECT COUNT(*)::int AS invited,
              COUNT(*) FILTER (WHERE referral_reward_granted = TRUE)::int AS paid
         FROM users WHERE referred_by = $1`,
      [req.user.id]
    );

    const invited = stats.rows[0].invited;
    const paid = stats.rows[0].paid;
    res.json({
      code,
      invited,
      paid,
      daysEarned: paid * REFERRAL_REWARD_DAYS,
      rewardDays: REFERRAL_REWARD_DAYS,
    });
  } catch (e) {
    console.error('❌ Referral stats error:', e);
    res.status(500).json({ error: 'Не удалось загрузить статистику' });
  }
});

// Непоказанные поздравления: сколько наград начислено с тех пор, как пользователь
// последний раз видел это окно. Возвращаем скопом — если человек не заходил неделю
// и за это время оплатили трое, показываем одно окно на 30 дней, а не три подряд.
app.get('/api/referral/pending', auth, async (req, res) => {
  if (req.user.role !== 'manager') return res.json({ count: 0, days: 0 });
  try {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS cnt
         FROM users
        WHERE referred_by = $1
          AND referral_reward_granted = TRUE
          AND referral_rewarded_at > COALESCE(
                (SELECT referral_seen_at FROM users WHERE id = $1), to_timestamp(0))`,
      [req.user.id]
    );
    const count = r.rows[0].cnt;
    res.json({ count, days: count * REFERRAL_REWARD_DAYS, rewardDays: REFERRAL_REWARD_DAYS });
  } catch (e) {
    console.error('❌ Referral pending error:', e);
    res.json({ count: 0, days: 0 });
  }
});

app.post('/api/referral/pending/seen', auth, async (req, res) => {
  try {
    await pool.query('UPDATE users SET referral_seen_at = NOW() WHERE id = $1', [req.user.id]);
    res.json({ success: true });
  } catch (e) {
    console.error('❌ Referral seen error:', e);
    res.status(500).json({ error: 'Ошибка' });
  }
});

// 👑 Админ: полная картина по реферальной программе
app.get('/api/admin/referrals', adminAuth, async (req, res) => {
  try {
    const summary = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE referred_by IS NOT NULL)::int                          AS invited_total,
        COUNT(*) FILTER (WHERE referral_reward_granted = TRUE)::int                   AS rewarded_total,
        COUNT(*) FILTER (WHERE referred_by IS NOT NULL
                           AND referral_rewarded_at IS NOT NULL
                           AND referral_reward_granted = FALSE)::int                  AS rejected_total,
        COUNT(DISTINCT referred_by) FILTER (WHERE referred_by IS NOT NULL)::int       AS referrers_total
      FROM users
    `);

    // Кто сколько привёл. Сортируем по оплатившим: привести сотню и не получить
    // ни одной оплаты — не заслуга, а повод присмотреться.
    const top = await pool.query(`
      SELECT r.id, r.name, r.email, r.referral_code,
             COUNT(u.id)::int                                            AS invited,
             COUNT(*) FILTER (WHERE u.referral_reward_granted = TRUE)::int AS paid
        FROM users r
        JOIN users u ON u.referred_by = r.id
       GROUP BY r.id, r.name, r.email, r.referral_code
       ORDER BY paid DESC, invited DESC
       LIMIT 50
    `);

    // Все пары «кто → кого» с текущим статусом
    const pairs = await pool.query(`
      SELECT u.id, u.name, u.email, u.created_at,
             u.referral_rewarded_at, u.referral_reward_granted,
             u.subscription->>'plan' AS plan,
             r.id AS referrer_id, r.name AS referrer_name, r.email AS referrer_email
        FROM users u
        JOIN users r ON r.id = u.referred_by
       ORDER BY u.created_at DESC
       LIMIT 300
    `);

    const s = summary.rows[0];
    res.json({
      summary: {
        ...s,
        daysGranted: s.rewarded_total * REFERRAL_REWARD_DAYS,
        // Доля приглашённых, которые дошли до оплаты
        conversion: s.invited_total > 0
          ? Math.round((s.rewarded_total / s.invited_total) * 100)
          : 0,
        rewardDays: REFERRAL_REWARD_DAYS,
      },
      top: top.rows,
      pairs: pairs.rows,
    });
  } catch (e) {
    console.error('❌ Admin referrals error:', e);
    res.status(500).json({ error: 'Не удалось загрузить данные' });
  }
});

/**
 * Уведомить человека, что оплата подписки не завершилась. Статус переспрашиваем
 * у ЮKassa (тело вебхука — не источник истины) и шлём одно уведомление на платёж:
 * ЮKassa может прислать событие повторно.
 */
/**
 * Возврат по оплате подписки (вебхук refund.succeeded). Данные переспрашиваем у
 * ЮKassa. Полный возврат — чек аннулируется сам («Возврат средств»); частичный —
 * чек целиком аннулировать нельзя, это решает администратор (уведомление).
 */
const handleSubscriptionRefund = async (refundId) => {
    try {
        const auth = 'Basic ' + Buffer.from(`${process.env.YOOKASSA_SHOP_ID}:${process.env.YOOKASSA_SECRET_KEY}`).toString('base64');
        const { data } = await axios.get(`https://api.yookassa.ru/v3/refunds/${refundId}`, { headers: { Authorization: auth } });
        if (data?.status !== 'succeeded' || !data.payment_id) return;
        const pay = (await pool.query(
            'SELECT id, amount, receipt_number, receipt_status, refunded_at FROM subscription_payments WHERE id = $1',
            [data.payment_id])).rows[0];
        if (!pay) return;
        const refunded = Number(data.amount?.value || 0);
        const full = refunded >= Number(pay.amount) - 0.009;
        console.warn(`↩️ Возврат ${refunded} ₽ по оплате ${pay.id} (${full ? 'полный' : 'частичный'})`);
        if (full && !pay.refunded_at) {
            await pool.query('UPDATE subscription_payments SET refunded_at = NOW() WHERE id = $1', [pay.id]);
        }
        if (pay.receipt_number && pay.receipt_status !== 'canceled') {
            if (full) {
                try { await npd.cancelReceipt(pay.id, 'Возврат средств'); }
                catch (e) {
                    await notifyAllAdmins('Чек не аннулирован после возврата',
                        `Возврат ${refunded} ₽: аннулируйте чек в «Мой налог» вручную. Ошибка: ${e.message}`);
                }
            } else {
                await notifyAllAdmins('Частичный возврат — проверьте чек',
                    `По оплате ${pay.amount} ₽ возвращено ${refunded} ₽. Чек целиком не аннулирован — решите в «Мой налог» вручную.`);
            }
        }
    } catch (e) {
        console.error('⚠️ Не удалось обработать возврат:', e.message);
    }
};

const notifyPaymentCanceled = async (paymentId) => {
    try {
        const auth = 'Basic ' + Buffer.from(`${process.env.YOOKASSA_SHOP_ID}:${process.env.YOOKASSA_SECRET_KEY}`).toString('base64');
        const { data } = await axios.get(`https://api.yookassa.ru/v3/payments/${paymentId}`, { headers: { Authorization: auth } });
        if (data?.status !== 'canceled') return;
        const { userId, plan, months } = data.metadata || {};
        const reason = data.cancellation_details?.reason || 'unknown';
        console.warn(`💳 Оплата отменена: ${paymentId}, ${userId || '—'}, ${plan || '—'}/${months || '—'} мес., ${data.amount?.value} ₽, причина: ${reason}`);
        if (!userId) return;

        const already = await pool.query(
            `SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'SUBSCRIPTION' AND data->>'paymentId' = $2 LIMIT 1`,
            [userId, paymentId]
        );
        if (already.rowCount) return;
        await createNotification(userId, 'SUBSCRIPTION', 'Оплата не завершена',
            'Подписка не продлена — попробуйте оплатить ещё раз.',
            { paymentId, reason });
    } catch (e) {
        console.error('⚠️ Не удалось обработать отмену оплаты:', e.message);
    }
};

app.post('/api/payment/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
        // 🔒 ЮKassa НЕ подписывает вебхуки заголовком "signature" в формате
        // "v1 <shopId> <keyId> <sig>" — прежняя проверка была построена на неверном
        // предположении об их API и реально ни разу не проходила: по логам продакшена
        // 100% реальных вызовов (с IP из диапазонов ЮKassa 77.75.153.*/77.75.154.* и т.п.)
        // получали 401 "Invalid shopId", то есть подписка НИКОГДА не обновлялась после
        // оплаты — платёж проходил у ЮKassa, а наш сервер отбрасывал уведомление об этом
        // до того, как код апдейта подписки вообще успевал выполниться.
        //
        // Официально рекомендуемая ЮKassa защита в отсутствие крипто-подписи — сверка
        // по IP (это уже было, но раньше только предупреждало, а не блокировало) плюс
        // переспрос статуса платежа через их же API своим авторизованным запросом —
        // тело вебхука само по себе не источник истины, доверяем только ответу ЮKassa.
        const clientIp = req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip;
        const yookassaIpRanges = ['185.71.76.', '185.71.77.', '77.75.153.', '77.75.154.', '77.75.156.', '2a02:5180:'];
        const isFromYookassa = yookassaIpRanges.some(range => clientIp?.startsWith(range));

        if (!isFromYookassa) {
            console.warn(`⚠️ Webhook отклонён: IP вне диапазона ЮKassa: ${clientIp}`);
            return res.status(403).send('Forbidden');
        }

        const bodyString = req.body.toString('utf8');
        const parsedBody = JSON.parse(bodyString);
        const { event, object } = parsedBody;

        // 🔒 Два одинаковых уведомления одновременно (повтор ЮKassa) оба проходили проверку
        // «платёж уже учтён» до записи в журнал — и подписка продлевалась дважды.
        // Обработку одного платежа выполняем строго по очереди.
        if (event === 'payment.succeeded' && object?.id) await withPaymentLock(object.id, async () => {
            const shopId = process.env.YOOKASSA_SHOP_ID;
            const secretKey = process.env.YOOKASSA_SECRET_KEY;

            // 🔒 Переспрашиваем реальный статус платежа у ЮKassa своим Basic Auth
            // запросом, а не доверяем напрямую телу вебхука (его теоретически можно
            // подделать, зная только IP-диапазон, но не секретный ключ магазина).
            const verifyResp = await axios.get(`https://api.yookassa.ru/v3/payments/${object.id}`, {
                headers: { 'Authorization': 'Basic ' + Buffer.from(`${shopId}:${secretKey}`).toString('base64') }
            });

            if (verifyResp.data?.status === 'succeeded' && verifyResp.data.metadata?.aiPlan) {
                // 🤖 Тариф ИИ-агента — своя подписка, основную не трогаем
                await applyAiPayment(object.id, verifyResp.data);
            } else if (verifyResp.data?.status === 'succeeded') {
                const { userId, plan, months, aiAddon } = verifyResp.data.metadata || {};
                if (userId && plan && months) {
                    // 🔒 Сверяем, что заплачено ровно столько, сколько стоит этот тариф
                    // на этот срок. Без проверки достаточно было создать платёж в обход
                    // интерфейса — метаданные с планом и сроком активировали подписку
                    // независимо от внесённой суммы.
                    // FinUchetGPT в той же оплате — его стоимость входит в ожидаемую сумму
                    const planExpected = calculateSubscriptionAmount(plan, Number(months));
                    const addonExpected = aiAddon ? calculateAiAddonAmount(aiAddon, Number(months)) : 0;
                    const expected = planExpected === null || addonExpected === null ? null : planExpected + addonExpected;
                    const paid = Number(verifyResp.data.amount?.value);
                    if (expected === null || !(paid >= expected)) {
                        console.error(
                            `🚨 Оплата не соответствует тарифу. Пользователь ${userId}, ${plan}/${months} мес.: ` +
                            `ожидалось ${expected} ₽, оплачено ${verifyResp.data.amount?.value}. Подписка НЕ активирована.`
                        );
                        return res.status(200).send('OK'); // 200, иначе ЮKassa будет слать вебхук повторно
                    }

                    // Повторный вебхук: подписка уже продлена этим платежом
                    const seenPayment = await pool.query('SELECT 1 FROM subscription_payments WHERE id = $1', [object.id]);
                    if (seenPayment.rowCount) return res.status(200).send('OK');

                    const userResult = await pool.query('SELECT subscription FROM users WHERE id = $1', [userId]);
                    // Остаток другого тарифа пересчитывается в дни нового по цене —
                    // тот же расчёт показывает окно оплаты (shared/subscriptionTerm.js)
                    const { termAfterPayment } = await getSubscriptionTermModule();
                    const { expiresAt: newExpiresAt, credit } = termAfterPayment({
                        current: userResult.rows[0]?.subscription, plan, months: Number(months), prices: PLAN_PRICES,
                    });
                    if (credit) {
                        console.log(`🔁 Остаток ${credit.fromPlan} ${credit.fromDays.toFixed(1)} дн. зачтён как ${credit.toDays.toFixed(1)} дн. ${plan} (${userId})`);
                    }

                    await pool.query(
                        'UPDATE users SET subscription = $1, updated_at = NOW() WHERE id = $2',
                        [JSON.stringify({ plan, expiresAt: newExpiresAt.toISOString() }), userId]
                    );
                    console.log(`✅ Subscription updated for user ${userId} to ${plan} for ${months} months`);
                    if (aiAddon) {
                        try { await extendAiSubscription(userId, aiAddon, Number(months)); }
                        catch (e) { console.error(`🚨 Оплачен FinUchetGPT ${aiAddon} к тарифу, но не продлён (${userId}):`, e.message); }
                    }

                    // 💳 Журнал оплат и доля партнёра. Обе операции идемпотентны по id
                    // платежа, поэтому повторный вебхук ничего не задваивает.
                    try {
                        await recordSubscriptionPayment({
                            paymentId: object.id, userId, amount: paid, plan, months: Number(months),
                            aiAddon: aiAddon || null, aiAddonAmount: aiAddon ? addonExpected : null
                        });
                        await accruePartnerCommission({ paymentId: object.id, clientId: userId, amount: paid });
                        // Письмо об оплате. Отправляем после записи платежа: письмо
                        // собирается из журнала, а не из переменных вебхука.
                        // Включена автоматика «Мой налог» — сначала чек, письмо уже с ним
                        npd.afterPayment(object.id);
                    } catch (e) {
                        // Как и с реферальной наградой: подписка уже продлена, и ошибка в
                        // ответе заставила бы ЮKassa слать вебхук снова.
                        console.error('⚠️ Не удалось записать оплату или начислить долю партнёра:', e.message);
                    }

                    // 🎁 Награда пригласившему — 10 дней за приглашённого, который заплатил.
                    // Начисляется один раз и только за ПЕРВУЮ оплату: повторные платежи
                    // того же человека награду не удваивают (см. referral_rewarded_at).
                    try {
                        await grantReferralReward(userId);
                    } catch (e) {
                        // Реферальная награда не должна ломать обработку платежа: подписка
                        // уже продлена, и вернуть ЮKassa ошибку означало бы повторный вебхук.
                        console.error('⚠️ Не удалось начислить реферальную награду:', e.message);
                    }
                } else {
                    console.warn('⚠️ Webhook payment.succeeded без userId/plan/months в metadata:', verifyResp.data?.metadata);
                }
            } else {
                console.warn(`⚠️ Webhook сообщил payment.succeeded, но проверка статуса в ЮKassa вернула: ${verifyResp.data?.status}`);
            }
        });
        if (res.headersSent) return;

        // Платёж отменён: не подтвердили вовремя (expired_on_confirmation), отказ
        // банка, недостаточно средств. Раньше такое уведомление молча пропускалось —
        // человек видел в банке «платёж выполнен» (сумма лишь заблокирована и потом
        // вернётся), а подписка не продлевалась, и оставалось писать в поддержку.
        if (event === 'payment.canceled' && object?.id) {
            await notifyPaymentCanceled(object.id);
        }

        // Возврат денег: отмечаем в журнале и аннулируем чек «Мой налог»
        if (event === 'refund.succeeded' && object?.id) {
            await handleSubscriptionRefund(object.id);
        }

        // Всегда отвечаем 200 OK, чтобы ЮKassa не повторяла запрос
        res.status(200).send('OK');
    } catch (err) {
        console.error('[WEBHOOK] Critical error:', err);
        res.status(500).send('Server Error');
    }
});

// --- API KEY ROUTES ---
// =====================================================
// === 🔑 API-КЛЮЧИ (управление из приложения и админки) ===
// =====================================================
// Сам ключ виден один раз — в ответе на создание. В базе только хеш:
// см. server/api/keys.js, там же объяснение, почему так.

const apiKeysStore = require('./api/keys');

const apiKeysAllowed = async (user) => {
  if (user.role === 'admin') return { allowed: true };
  if (user.role !== 'manager') {
    return { allowed: false, status: 403, msg: 'API-ключи выдаются владельцу аккаунта.' };
  }
  const access = await checkFeatureAccess(user.id, 'api');
  return access.allowed ? { allowed: true } : { allowed: false, status: 403, ...access };
};

app.get('/api/api-keys', auth, async (req, res) => {
  try {
    const gate = await apiKeysAllowed(req.user);
    if (!gate.allowed) return res.status(gate.status).json({ msg: gate.msg, hint: gate.hint });
    res.json({ keys: await apiKeysStore.listKeys(pool, req.user.id) });
  } catch (e) {
    console.error('API keys list error:', e);
    res.status(500).json({ msg: 'Не удалось загрузить ключи' });
  }
});

app.post('/api/api-keys', auth, async (req, res) => {
  try {
    const gate = await apiKeysAllowed(req.user);
    if (!gate.allowed) return res.status(gate.status).json({ msg: gate.msg, hint: gate.hint });

    const { name, scopes } = req.body || {};
    const result = await apiKeysStore.createKey(pool, {
      userId: req.user.id,
      name: typeof name === 'string' ? name.trim() : '',
      scopes: Array.isArray(scopes) ? scopes : ['read'],
      createdBy: req.user.id,
    });
    if (result.error) return res.status(409).json({ msg: result.message });
    res.status(201).json(result);
  } catch (e) {
    console.error('API key create error:', e);
    res.status(500).json({ msg: 'Не удалось создать ключ' });
  }
});

app.delete('/api/api-keys/:id', auth, async (req, res) => {
  try {
    const gate = await apiKeysAllowed(req.user);
    if (!gate.allowed) return res.status(gate.status).json({ msg: gate.msg, hint: gate.hint });
    const done = await apiKeysStore.revokeKey(pool, { userId: req.user.id, keyId: req.params.id });
    if (!done) return res.status(404).json({ msg: 'Ключ не найден или уже отозван' });
    res.json({ success: true });
  } catch (e) {
    console.error('API key revoke error:', e);
    res.status(500).json({ msg: 'Не удалось отозвать ключ' });
  }
});

// Админ выдаёт и отзывает ключи любому пользователю — например, когда
// интеграцию настраивают за клиента.
app.get('/api/admin/users/:userId/api-keys', adminAuth, async (req, res) => {
  try {
    res.json({ keys: await apiKeysStore.listKeys(pool, req.params.userId) });
  } catch (e) {
    console.error('Admin API keys list error:', e);
    res.status(500).json({ msg: 'Не удалось загрузить ключи' });
  }
});

app.post('/api/admin/users/:userId/api-keys', adminAuth, async (req, res) => {
  try {
    const { name, scopes } = req.body || {};
    const result = await apiKeysStore.createKey(pool, {
      userId: req.params.userId,
      name: typeof name === 'string' ? name.trim() : 'Ключ от администратора',
      scopes: Array.isArray(scopes) ? scopes : ['read', 'write'],
      createdBy: req.user.id,
    });
    if (result.error) return res.status(409).json({ msg: result.message });
    logAdminAction(req.user.id, 'GENERATE_API_KEY', req.params.userId, { keyId: result.id, scopes: result.scopes });
    res.status(201).json(result);
  } catch (e) {
    console.error('Admin API key create error:', e);
    res.status(500).json({ msg: 'Не удалось создать ключ' });
  }
});

app.delete('/api/admin/api-keys/:id', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT user_id FROM api_keys WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ msg: 'Ключ не найден' });
    await apiKeysStore.revokeKey(pool, { userId: rows[0].user_id, keyId: req.params.id });
    logAdminAction(req.user.id, 'REVOKE_API_KEY', rows[0].user_id, { keyId: req.params.id });
    res.json({ success: true });
  } catch (e) {
    console.error('Admin API key revoke error:', e);
    res.status(500).json({ msg: 'Не удалось отозвать ключ' });
  }
});


// =====================================================
// === 🔧 ТЕХПОДДЕРЖКА — ПОЛНЫЙ БЛОК РОУТОВ ===
// =====================================================

// === 📥 ПОЛЬЗОВАТЕЛЬСКИЕ РОУТЫ ===

// Получить список тикетов пользователя + непрочитанные + broadcast
app.get('/api/support/tickets', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const userRole = req.user.role;

    // 🔹 Админы видят все тикеты, остальные — только свои
    let ticketsResult;
    if (userRole === 'admin') {
      ticketsResult = await pool.query(`
        SELECT * FROM support_tickets ORDER BY updated_at DESC
      `);
    } else {
      ticketsResult = await pool.query(`
        SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY updated_at DESC
      `, [userId]);
    }

    // Считаем непрочитанные для каждого тикета
    const tickets = await Promise.all(ticketsResult.rows.map(async (ticket) => {
      const unreadResult = await pool.query(`
        SELECT COUNT(*) as count FROM support_messages 
        WHERE ticket_id = $1 AND is_from_user = FALSE AND is_read = FALSE
      `, [ticket.id]);
      return { ...ticket, unreadCount: parseInt(unreadResult.rows[0].count) };
    }));

    // Получаем активные broadcast-сообщения
    let broadcastResult;
    if (userRole === 'admin') {
      broadcastResult = { rows: [] }; // Админам не показываем свои же рассылки
    } else {
      broadcastResult = await pool.query(`
        SELECT * FROM broadcast_messages 
        WHERE is_active = TRUE 
        AND (target_role IS NULL OR target_role = $1)
        AND NOT (read_by_users @> $2::jsonb)
        AND ${broadcastSinceSql('$3')}
        ORDER BY created_at DESC
      `, [userRole, JSON.stringify([userId]), userId]);
    }

    const totalUnread = tickets.reduce((sum, t) => sum + t.unreadCount, 0) + broadcastResult.rows.length;
    res.json({ tickets, broadcasts: broadcastResult.rows, totalUnread });
  } catch (err) {
    console.error('Support tickets error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

require('./support/attachments').registerSupportAttachments(app, {pool,auth,adminAuth,notifyAdmins:notifyAdminsOfSupportMessage});

// Закрыть тикет (пользователь или админ)
app.patch('/api/support/tickets/:ticketId/close', auth, async (req, res) => {
  try {
    const { ticketId } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    if (userRole === 'admin') {
      await pool.query(`
        UPDATE support_tickets SET status = 'CLOSED', resolved_at = NOW() WHERE id = $1
      `, [ticketId]);
    } else {
      await pool.query(`
        UPDATE support_tickets SET status = 'CLOSED', resolved_at = NOW() WHERE id = $1 AND user_id = $2
      `, [ticketId, userId]);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Close ticket error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отметить broadcast как прочитанный
app.post('/api/support/broadcast/:broadcastId/read', auth, async (req, res) => {
  try {
    const { broadcastId } = req.params;
    const userId = req.user.id;

    await pool.query(`
      UPDATE broadcast_messages SET read_by_users = read_by_users || $1::jsonb WHERE id = $2
    `, [JSON.stringify([userId]), broadcastId]);

    res.json({ success: true });
  } catch (err) {
    console.error('Mark broadcast read error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// === 🔔 УВЕДОМЛЕНИЯ (платёж, договор, расход, whatsapp, рассылки) — тариф Стандарт+ ===

// Лента уведомлений (свои события + рассылки от администратора)
app.get('/api/notifications', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const featureAccess = await checkFeatureAccess(targetUserId, 'notifications');
    if (!featureAccess.allowed) {
      return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
    }

    const limit = Math.min(parseInt(req.query.limit) || 30, 100);
    const archived = req.query.archived === 'true';
    const unreadOnly = req.query.unread === 'true';

    // Даты передаём в запрос объектами, а не строками. created_at — timestamp
    // без пояса, и записан он в поясе этого процесса; драйвер и прочитает, и
    // запишет Date в том же поясе. Строка «...Z» превратилась бы в наивное
    // время UTC, и сравнение разъехалось бы ровно на смещение сервера — в
    // Москве на три часа, то есть страницы ленты теряли бы часть записей.
    const asDate = value => (value && !Number.isNaN(Date.parse(value)) ? new Date(value) : null);
    const cursor = asDate(req.query.cursor);
    // Окно уведомлений показывает ленту за неделю: тянуть в него всю историю
    // незачем, а у активного пользователя её за два месяца набирается под тысячу.
    const since = asDate(req.query.since);

    const params = [await notificationAudience(req.user)];
    let filters = '';
    if (cursor) {
      params.push(cursor);
      filters += ` AND created_at < $${params.length}`;
    }
    if (since) {
      params.push(since);
      filters += ` AND created_at >= $${params.length}`;
    }
    if (unreadOnly) filters += ' AND is_read = FALSE';
    params.push(limit);

    const notifResult = await pool.query(
      `SELECT id, type, title, body, data, is_read, created_at FROM notifications
       WHERE user_id = ANY($1) AND is_archived = ${archived ? 'TRUE' : 'FALSE'} ${filters}
       ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );

    // Рассылки от администратора не архивируются — у архива своего смысла для них нет,
    // поэтому они попадают только в обычную (неархивную) ленту.
    let broadcastItems = [];
    if (!archived && req.user.role !== 'admin' && !(await broadcastsMuted(req.user.id))) {
      // Те же рамки, что и у обычных уведомлений. Без курсора рассылки
      // приходили бы заново с каждой подгруженной страницей.
      const bParams = [req.user.role, req.user.id];
      let bFilters = ` AND ${broadcastSinceSql('$2')}`;
      if (cursor) {
        bParams.push(cursor);
        bFilters += ` AND created_at < $${bParams.length}`;
      }
      if (since) {
        bParams.push(since);
        bFilters += ` AND created_at >= $${bParams.length}`;
      }
      if (unreadOnly) {
        bParams.push(JSON.stringify([req.user.id]));
        bFilters += ` AND NOT (read_by_users @> $${bParams.length}::jsonb)`;
      }
      bParams.push(limit);
      const broadcastResult = await pool.query(`
        SELECT id, title, message, created_at, read_by_users FROM broadcast_messages
        WHERE is_active = TRUE AND (target_role IS NULL OR target_role = $1) ${bFilters}
        ORDER BY created_at DESC LIMIT $${bParams.length}
      `, bParams);
      broadcastItems = broadcastResult.rows.map(b => ({
        id: `broadcast_${b.id}`,
        type: 'ADMIN_BROADCAST',
        title: b.title,
        body: b.message,
        data: null,
        is_read: (b.read_by_users || []).includes(req.user.id),
        created_at: b.created_at,
      }));
    }

    const merged = [...notifResult.rows, ...broadcastItems]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, limit);

    res.json({
      items: merged.map(n => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data,
        isRead: n.is_read,
        isArchived: !!n.is_archived,
        createdAt: n.created_at,
      })),
      nextCursor: merged.length === limit ? merged[merged.length - 1].created_at : null,
    });
  } catch (err) {
    console.error('GET /api/notifications error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Счётчик непрочитанных — для бейджа на колокольчике, лёгкий и опрашивается часто
app.get('/api/notifications/unread-count', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const featureAccess = await checkFeatureAccess(targetUserId, 'notifications');
    if (!featureAccess.allowed) {
      return res.json({ count: 0 });
    }

    const notifResult = await pool.query(
      `SELECT COUNT(*) as count FROM notifications WHERE user_id = ANY($1) AND is_read = FALSE AND is_archived = FALSE`,
      [await notificationAudience(req.user)]
    );

    let broadcastCount = 0;
    if (req.user.role !== 'admin' && !(await broadcastsMuted(req.user.id))) {
      const broadcastResult = await pool.query(`
        SELECT COUNT(*) as count FROM broadcast_messages
        WHERE is_active = TRUE AND (target_role IS NULL OR target_role = $1)
        AND NOT (read_by_users @> $2::jsonb)
        AND ${broadcastSinceSql('$3')}
      `, [req.user.role, JSON.stringify([req.user.id]), req.user.id]);
      broadcastCount = parseInt(broadcastResult.rows[0].count, 10);
    }

    res.json({ count: parseInt(notifResult.rows[0].count, 10) + broadcastCount });
  } catch (err) {
    console.error('GET /api/notifications/unread-count error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отметить одно уведомление прочитанным (поддерживает и broadcast_* id)
app.post('/api/notifications/:id/read', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { id } = req.params;

    if (id.startsWith('broadcast_')) {
      const broadcastId = id.slice('broadcast_'.length);
      await pool.query(`
        UPDATE broadcast_messages SET read_by_users = read_by_users || $1::jsonb
        WHERE id = $2 AND NOT (read_by_users @> $1::jsonb)
      `, [JSON.stringify([req.user.id]), broadcastId]);
    } else {
      await pool.query(
        `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = ANY($2)`,
        [id, await notificationAudience(req.user)]
      );
    }

    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/notifications/:id/read error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отметить все уведомления прочитанными (свои события + рассылки)
app.post('/api/notifications/read-all', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);

    await pool.query(
      `UPDATE notifications SET is_read = TRUE WHERE user_id = ANY($1) AND is_read = FALSE`,
      [await notificationAudience(req.user)]
    );

    if (req.user.role !== 'admin') {
      await pool.query(`
        UPDATE broadcast_messages SET read_by_users = read_by_users || $1::jsonb
        WHERE is_active = TRUE AND (target_role IS NULL OR target_role = $2)
        AND NOT (read_by_users @> $1::jsonb)
      `, [JSON.stringify([req.user.id]), req.user.role]);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/notifications/read-all error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Архивировать уведомление (рассылки не архивируются — у них нет этого понятия)
app.post('/api/notifications/:id/archive', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { id } = req.params;
    if (id.startsWith('broadcast_')) {
      return res.status(400).json({ msg: 'Рассылки нельзя архивировать' });
    }

    await pool.query(
      `UPDATE notifications SET is_archived = TRUE WHERE id = $1 AND user_id = ANY($2)`,
      [id, await notificationAudience(req.user)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/notifications/:id/archive error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Вернуть уведомление из архива
app.post('/api/notifications/:id/unarchive', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { id } = req.params;
    if (id.startsWith('broadcast_')) {
      return res.status(400).json({ msg: 'Рассылки нельзя архивировать' });
    }

    await pool.query(
      `UPDATE notifications SET is_archived = FALSE WHERE id = $1 AND user_id = ANY($2)`,
      [id, await notificationAudience(req.user)]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/notifications/:id/unarchive error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// === 🔔📱 PUSH-УВЕДОМЛЕНИЯ НА УСТРОЙСТВО (Web Push) ===

// Публичный VAPID-ключ — нужен браузеру для pushManager.subscribe()
app.get('/api/push/public-key', auth, async (req, res) => {
  res.json({ publicKey: PUSH_ENABLED ? VAPID_PUBLIC_KEY : null });
});

// Подписать текущее устройство
app.post('/api/push/subscribe', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { endpoint, keys } = req.body;

    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({ msg: 'Некорректные данные подписки' });
    }

    const featureAccess = await checkFeatureAccess(targetUserId, 'notifications');
    if (!featureAccess.allowed) {
      return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
    }

    const id = `push_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    await pool.query(`
      INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (endpoint) DO UPDATE SET
        user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent
    `, [id, targetUserId, endpoint, keys.p256dh, keys.auth, req.headers['user-agent'] || null]);

    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/push/subscribe error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отписать устройство
app.post('/api/push/unsubscribe', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { endpoint } = req.body;
    if (!endpoint) return res.status(400).json({ msg: 'Отсутствует endpoint' });

    await pool.query(
      `DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`,
      [endpoint, targetUserId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/push/unsubscribe error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// 📱 Нативные push (iPhone): включены ли на сервере. Пока ключа APNs нет,
// приложение не показывает пункт push вовсе — нерабочая кнопка хуже, чем никакой.
// 🌙 Учётные цены ЦБ РФ на золото и серебро (₽ за грамм) — для нисаба в расчёте закята.
// Кэш на 6 часов: ЦБ обновляет цены раз в рабочий день. Если ЦБ недоступен — отдаём
// последнее полученное значение, а без него 503: клиент предложит ввести цену вручную.
let metalPricesCache = null; // { at, data }
app.get('/api/zakat/metal-prices', auth, async (req, res) => {
  if (metalPricesCache && Date.now() - metalPricesCache.at < 6 * 3600 * 1000) {
    return res.json(metalPricesCache.data);
  }
  try {
    const fmt = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const to = new Date();
    const from = new Date(to.getTime() - 14 * 86400000);
    const r = await fetch(`https://www.cbr.ru/scripts/xml_metall.asp?date_req1=${fmt(from)}&date_req2=${fmt(to)}`,
      { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`CBR HTTP ${r.status}`);
    // Ответ в windows-1251, но нужные поля — латиница и цифры
    const xml = Buffer.from(await r.arrayBuffer()).toString('latin1');
    const last = {};
    for (const m of xml.matchAll(/<Record Date="(\d\d)\.(\d\d)\.(\d{4})" Code="(\d)"><Buy>([\d,]+)<\/Buy>/g)) {
      last[m[4]] = { date: `${m[3]}-${m[2]}-${m[1]}`, price: Number(m[5].replace(',', '.')) };
    }
    if (!last['1'] || !last['2']) throw new Error('CBR: нет цен');
    const data = { gold: last['1'].price, silver: last['2'].price, date: last['1'].date, source: 'ЦБ РФ' };
    metalPricesCache = { at: Date.now(), data };
    res.json(data);
  } catch (err) {
    console.error('metal-prices:', err.message);
    if (metalPricesCache) return res.json(metalPricesCache.data);
    res.status(503).json({ error: 'Цены ЦБ сейчас недоступны' });
  }
});

app.get('/api/push/native-config', auth, async (req, res) => {
  res.json({ ios: apns.enabled });
});

// Привязать токен устройства к аккаунту. Тот же токен у другого аккаунта —
// на телефоне вошли под другим пользователем: уведомления теперь его.
app.post('/api/push/native/subscribe', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { token, platform } = req.body || {};
    if (platform !== 'ios' || typeof token !== 'string' || !/^[0-9a-fA-F]{32,200}$/.test(token)) {
      return res.status(400).json({ msg: 'Некорректный токен устройства' });
    }

    const featureAccess = await checkFeatureAccess(targetUserId, 'notifications');
    if (!featureAccess.allowed) {
      return res.status(403).json({ msg: featureAccess.msg, hint: featureAccess.hint });
    }

    await pool.query(`
      INSERT INTO native_push_tokens (token, user_id, platform)
      VALUES ($1, $2, $3)
      ON CONFLICT (token) DO UPDATE SET
        user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = CURRENT_TIMESTAMP
    `, [token.toLowerCase(), targetUserId, platform]);

    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/push/native/subscribe error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

app.post('/api/push/native/unsubscribe', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    const { token } = req.body || {};
    if (typeof token !== 'string') return res.status(400).json({ msg: 'Отсутствует токен' });
    await pool.query(
      `DELETE FROM native_push_tokens WHERE token = $1 AND user_id = $2`,
      [token.toLowerCase(), targetUserId]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('POST /api/push/native/unsubscribe error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Список подписанных устройств — для отображения в Настройках
app.get('/api/push/subscriptions', auth, async (req, res) => {
  try {
    const targetUserId = getTargetUserId(req.user);
    // Веб-подписки и токены iPhone вместе: человеку важно число устройств, а не способ доставки
    const result = await pool.query(
      `SELECT id, endpoint, user_agent, created_at FROM push_subscriptions WHERE user_id = $1
       UNION ALL
       SELECT 'native_' || left(token, 12), NULL, 'iPhone', created_at FROM native_push_tokens WHERE user_id = $1
       ORDER BY created_at DESC`,
      [targetUserId]
    );
    res.json(result.rows.map(r => ({
      id: r.id,
      endpoint: r.endpoint,
      userAgent: r.user_agent,
      createdAt: r.created_at,
    })));
  } catch (err) {
    console.error('GET /api/push/subscriptions error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// === 👑 АДМИНСКИЕ РОУТЫ ===

// Получить все тикеты с фильтрами
app.get('/api/admin/support/tickets', adminAuth, async (req, res) => {
  try {
    const { status, priority, search } = req.query;

    // 🔹 is_read у сообщения относится к ЕГО получателю:
    //    is_from_user = TRUE  → написал клиент, получатель админ  → is_read = "админ прочитал"
    //    is_from_user = FALSE → написал админ,  получатель клиент → is_read = "клиент прочитал"
    //    Раньше здесь считались сообщения САМОГО админа (is_from_user = FALSE), то есть бейдж
    //    показывал «сколько моих ответов ещё не прочитал клиент» и никогда не сбрасывался,
    //    когда админ открывал тикет. Считаем непрочитанные сообщения ОТ КЛИЕНТА.
    let query = `
      SELECT st.*, u.name as user_name, u.email as user_email,
        (SELECT COUNT(*) FROM support_messages
         WHERE ticket_id = st.id AND is_from_user = TRUE AND is_read = FALSE) as unread_count,
        (SELECT COUNT(*) FROM support_messages WHERE ticket_id = st.id) as messages_count,
        (SELECT COALESCE(NULLIF(message,''),'Вложение') FROM support_messages WHERE ticket_id = st.id
         ORDER BY created_at DESC LIMIT 1) as last_message,
        (SELECT is_from_user FROM support_messages WHERE ticket_id = st.id
         ORDER BY created_at DESC LIMIT 1) as last_message_from_user,
        (SELECT created_at FROM support_messages WHERE ticket_id = st.id
         ORDER BY created_at DESC LIMIT 1) as last_message_at
      FROM support_tickets st
      JOIN users u ON st.user_id = u.id
      WHERE 1=1
    `;
    const params = [];
    let idx = 1;

    if (status) { query += ` AND st.status = $${idx++}`; params.push(status); }
    if (priority) { query += ` AND st.priority = $${idx++}`; params.push(priority); }
    if (search) {
      query += ` AND (st.subject ILIKE $${idx} OR u.name ILIKE $${idx} OR u.email ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }

    query += ` ORDER BY st.updated_at DESC`;
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Admin tickets error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Админ переоткрывает закрытый тикет
app.patch('/api/admin/support/tickets/:ticketId/reopen', adminAuth, async (req, res) => {
  try {
    const { ticketId } = req.params;
    await pool.query(`
      UPDATE support_tickets SET status = 'IN_PROGRESS', resolved_at = NULL, updated_at = NOW()
      WHERE id = $1
    `, [ticketId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Reopen ticket error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Админ назначает себя на тикет
app.patch('/api/admin/support/tickets/:ticketId/assign', adminAuth, async (req, res) => {
  try {
    const { ticketId } = req.params;
    await pool.query(`
      UPDATE support_tickets SET assigned_admin_id = $1, status = 'IN_PROGRESS' WHERE id = $2
    `, [req.user.id, ticketId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Assign ticket error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Массовая рассылка
app.post('/api/admin/support/broadcast', adminAuth, async (req, res) => {
  try {
    const { title, message, targetRole } = req.body;
    if (!title?.trim() || !message?.trim()) {
      return res.status(400).json({ msg: 'Заполните заголовок и сообщение' });
    }

    const broadcastId = `broadcast_${Date.now()}`;
    await pool.query(`
      INSERT INTO broadcast_messages (id, admin_id, title, message, target_role)
      VALUES ($1, $2, $3, $4, $5)
    `, [broadcastId, req.user.id, title.trim(), message.trim(), targetRole || null]);

    res.json({ success: true, broadcastId });
    pushBroadcast(title.trim(), message.trim(), targetRole || null);
  } catch (err) {
    console.error('Broadcast error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отправленные рассылки: что ушло, кому и сколько прочитали. Без списка ошибочную
// рассылку нельзя было даже найти, не то что убрать.
app.get('/api/admin/support/broadcasts', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT b.id, b.title, b.message, b.target_role, b.is_active, b.created_at,
             jsonb_array_length(COALESCE(b.read_by_users, '[]'::jsonb)) AS read_count,
             (SELECT COUNT(*) FROM users u WHERE u.role <> 'admin'
                AND (b.target_role IS NULL OR u.role = b.target_role)
                AND COALESCE(u.created_at, '-infinity'::timestamp) <= b.created_at) AS audience
      FROM broadcast_messages b ORDER BY b.created_at DESC LIMIT 50
    `);
    res.json(rows.map(r => ({
      id: r.id, title: r.title, message: r.message, targetRole: r.target_role,
      isActive: r.is_active, createdAt: r.created_at,
      readCount: Number(r.read_count) || 0, audience: Number(r.audience) || 0,
    })));
  } catch (err) {
    console.error('List broadcasts error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Отозвать рассылку: у тех, кто не прочитал, она пропадает. Запись остаётся в списке.
app.post('/api/admin/support/broadcasts/:id/retract', adminAuth, async (req, res) => {
  try {
    await pool.query(`UPDATE broadcast_messages SET is_active = FALSE WHERE id = $1`, [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('Retract broadcast error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Статистика поддержки
app.get('/api/admin/support/stats', adminAuth, async (req, res) => {
  try {
    const stats = await pool.query(`
      SELECT 
        COUNT(*) as total_tickets,
        COUNT(*) FILTER (WHERE status = 'OPEN') as open_tickets,
        COUNT(*) FILTER (WHERE status = 'IN_PROGRESS') as in_progress_tickets,
        COUNT(*) FILTER (WHERE status = 'CLOSED') as closed_tickets,
        COUNT(*) FILTER (WHERE priority = 'HIGH') as high_priority,
        (SELECT COUNT(*) FROM support_messages WHERE is_from_user = TRUE AND is_read = FALSE) as unread_messages
      FROM support_tickets
    `);
    res.json(stats.rows[0]);
  } catch (err) {
    console.error('Support stats error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Удалить тикет (админ)
app.delete('/api/admin/support/tickets/:ticketId', adminAuth, async (req, res) => {
  try {
    const { ticketId } = req.params;
    await pool.query(`DELETE FROM support_messages WHERE ticket_id = $1`, [ticketId]);
    await pool.query(`DELETE FROM support_tickets WHERE id = $1`, [ticketId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Delete ticket error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});




// =====================================================
// === 🔌 ПУБЛИЧНОЕ API ПО КЛЮЧУ (v1) ===
// =====================================================
// Маршруты, проверки и формат ответов вынесены в server/api/ — здесь только
// сборка цепочки. Порядок важен: сначала идентификатор запроса и журнал (чтобы
// в журнал попали и неудачные авторизации), затем заслон от перебора ключей,
// затем сам ключ, и только после него — лимиты по ключу.

const { requestId: apiRequestId } = require('./api/http');
const { makeApiKeyAuth, perMinuteLimiter, perDayLimiter, authFailureLimiter } = require('./api/auth');
const { makeIdempotency, makeRequestLog, cleanupApiTables } = require('./api/middleware');
const { createApiV1Router } = require('./api/v1');
const atomicApiWrites = require('./api/atomicWrites').createAtomicWrites(pool);
const { openApiSpec } = require('./api/openapi');

// Описание API открыто без ключа: по нему генерируют клиентов и смотрят,
// что вообще есть, ещё до подключения.
app.get('/api/v1/openapi.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(openApiSpec);
});

app.use(
  '/api/v1',
  apiRequestId,
  makeRequestLog(pool),
  authFailureLimiter,
  makeApiKeyAuth({ pool, getEffectivePlan, planLimits: PLAN_LIMITS, verifyAgentToken: (raw) => aiAssistant.verifyAgentToken(raw) }),
  perMinuteLimiter,
  perDayLimiter,
  poolTransactions.middleware,
  atomicApiWrites.middleware,
  createApiV1Router({ pool: atomicApiWrites.db, checkContractLimit, planLimits: PLAN_LIMITS, checkFeatureAccess, poolAccountingService })
);

// Вход «Через FinUchet» для помощников: страница согласия и обмен токенов.
// Подробности — в server/api/oauth.js.
const { registerOAuthRoutes } = require('./api/oauthRoutes');
const { cleanupOAuth } = require('./api/oauth');
registerOAuthRoutes(app, {
  pool, auth, adminAuth, getEffectivePlan, planLimits: PLAN_LIMITS, logAdminAction,
});

// MCP: тот же доступ, но в виде набора инструментов для помощника.
// Проверку ключа берём ту же, что и у API, — см. server/api/mcp.js.
const { registerMcpRoutes } = require('./api/mcpRoutes');
registerMcpRoutes(app, {
  pool,
  apiKeyAuth: makeApiKeyAuth({ pool, getEffectivePlan, planLimits: PLAN_LIMITS }),
  port: PORT,
  publicUrl: process.env.PUBLIC_URL || 'https://rassrochka.pro',
  logAdminAction,
});

// Ответы идемпотентности живут сутки, журнал обращений — месяц,
// просроченные коды и токены подключений — до месяца после истечения.
setInterval(() => { cleanupApiTables(pool); cleanupOAuth(pool); }, 6 * 60 * 60 * 1000);


// =====================================================
// === 🧮 КАЛЬКУЛЯТОР — СОХРАНЕНИЕ КОНФИГОВ ===
// =====================================================

// Сохранить конфиг калькулятора → вернуть короткий ID
// Адрес ссылки калькулятора по названию компании: rassrochka.pro/c/rassrochka-plyus.
// Латиницей: русские буквы в ссылке превращаются в %D0%A0… и делают её длинной.
const CALC_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const TRANSLIT = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya' };
const calcSlugFrom = (name) => String(name || '').toLowerCase()
  .split('').map(ch => (TRANSLIT[ch] !== undefined ? TRANSLIT[ch] : ch)).join('')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
// Занят ли адрес другим продавцом
const calcSlugTaken = async (slug, userId) => (await pool.query(
  `SELECT 1 FROM data_items WHERE type = 'calculator_configs' AND data->>'slug' = $1 AND user_id <> $2 LIMIT 1`,
  [slug, userId]
)).rows.length > 0;

app.post('/api/calculator-configs', auth, async (req, res) => {
  try {
    const { defaultRate, termRates, roundStep, roundDir, markupOnRemainder, categories, downDiscounts, slug: wantedSlug, companyName: bodyCompany } = req.body;

    // 🔹 Валидация
    if (defaultRate === undefined || !Array.isArray(termRates)) {
      return res.status(400).json({ msg: 'Некорректные данные конфига' });
    }
    // Шаг и направление округления — только из списка, поддержанного калькулятором
    if (roundStep !== undefined && ![0, 100, 500, 1000].includes(Number(roundStep))) {
      return res.status(400).json({ msg: 'Некорректный шаг округления' });
    }
    if (roundDir !== undefined && !['up', 'down'].includes(roundDir)) {
      return res.status(400).json({ msg: 'Некорректное направление округления' });
    }
    const badRates = (list) => !Array.isArray(list) || list.length > 20
      || list.some(r => !(r.months >= 1 && r.months <= 60) || !(r.rate >= 0 && r.rate <= 200));
    if (badRates(termRates)) {
      return res.status(400).json({ msg: 'Некорректные значения правил' });
    }
    // Категории товара: у каждой свои ставки по срокам и примечание для клиента
    const cats = Array.isArray(categories) ? categories : [];
    if (cats.length > 20 || cats.some(c => !c || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 40
        || (c.note && String(c.note).length > 300) || badRates(c.rates || [])
        || (c.defaultRate !== undefined && c.defaultRate !== null && !(c.defaultRate >= 0 && c.defaultRate <= 200)))) {
      return res.status(400).json({ msg: 'Некорректные категории' });
    }

    // Взнос снижает наценку: «от N% взноса — ставка меньше на M%»
    const dd = Array.isArray(downDiscounts) ? downDiscounts : [];
    if (dd.length > 10 || dd.some(r => !r || !(r.fromPercent > 0 && r.fromPercent <= 95) || !(r.minus > 0 && r.minus <= 200))) {
      return res.status(400).json({ msg: 'Некорректные правила скидки за взнос' });
    }

    const payload = {
      defaultRate: parseFloat(defaultRate),
      downDiscounts: dd.map(r => ({ fromPercent: Number(r.fromPercent), minus: Number(r.minus) })).sort((a, b) => a.fromPercent - b.fromPercent),
      termRates: termRates.map(r => ({ months: Number(r.months), rate: Number(r.rate) })),
      categories: cats.map(c => ({
        id: String(c.id || '').slice(0, 40) || Math.random().toString(36).slice(2, 10),
        name: c.name.trim(),
        note: c.note ? String(c.note).trim() : undefined,
        defaultRate: c.defaultRate === undefined || c.defaultRate === null || c.defaultRate === '' ? undefined : Number(c.defaultRate),
        rates: (c.rates || []).map(r => ({ months: Number(r.months), rate: Number(r.rate) })).sort((x, y) => x.months - y.months),
      })),
      roundStep: Number(roundStep) || 0,
      roundDir: roundDir === 'down' ? 'down' : 'up',
      markupOnRemainder: !!markupOnRemainder,
      updatedAt: new Date().toISOString(),
    };

    // Одна постоянная ссылка на продавца: поменяли ставки — по той же ссылке у
    // клиентов уже новые. Раньше каждое «Копировать ссылку» заводило новую, а
    // через 30 дней она удалялась — ссылка в профиле или в рассылке переставала
    // открываться.
    const existing = await pool.query(
      `SELECT id, data FROM data_items WHERE user_id = $1 AND type = 'calculator_configs' AND data->>'stable' = 'true' LIMIT 1`,
      [req.user.id]
    );

    // Адрес ссылки: свой (если задан) или из названия компании. Свой занят —
    // говорим об этом; из названия занят — добавляем цифру.
    let slug = '';
    if (wantedSlug !== undefined && wantedSlug !== null && String(wantedSlug).trim() !== '') {
      const w = String(wantedSlug).trim().toLowerCase();
      if (!CALC_SLUG_RE.test(w)) {
        return res.status(400).json({ code: 'SLUG_INVALID', msg: 'Адрес ссылки: от 3 до 40 латинских букв, цифр и дефисов' });
      }
      if (await calcSlugTaken(w, req.user.id)) {
        return res.status(409).json({ code: 'SLUG_TAKEN', msg: `Адрес «${w}» уже занят — выберите другой` });
      }
      slug = w;
    } else {
      slug = existing.rows[0]?.data?.slug || '';
      if (!slug) {
        let company = bodyCompany;
        if (!company) {
          const st = await pool.query(
            `SELECT data->>'companyName' AS c FROM data_items WHERE user_id = $1 AND type = 'settings' ORDER BY updated_at DESC LIMIT 1`,
            [req.user.id]
          );
          company = st.rows[0]?.c;
        }
        let base = calcSlugFrom(company);
        // Названия компании нет — имя продавца из профиля, а нет и его — короткий
        // случайный адрес: rassrochka-k3x9
        if (base.length < 3) {
          const u = await pool.query(`SELECT name FROM users WHERE id = $1`, [req.user.id]);
          base = calcSlugFrom(u.rows[0]?.name);
        }
        if (base.length < 3) base = `rassrochka-${Math.random().toString(36).slice(2, 6)}`;
        for (let n = 1; n < 50; n++) {
          const candidate = n === 1 ? base : `${base.slice(0, 36)}-${n}`;
          if (!(await calcSlugTaken(candidate, req.user.id))) { slug = candidate; break; }
        }
      }
    }
    payload.slug = slug;
    if (existing.rows.length) {
      const row = existing.rows[0];
      await pool.query(
        `UPDATE data_items SET data = $2, updated_at = NOW() WHERE id = $1 AND user_id = $3`,
        [row.id, JSON.stringify({ ...row.data, ...payload, id: row.id, stable: true }), req.user.id]
      );
      return res.json({ configId: row.id.replace(/^cfg_/, ''), slug });
    }

    // 🔹 Короткий уникальный ID — 6 символов (rassrochka.pro/c/k3x9a2): ссылку
    // отправляют клиентам в мессенджер и печатают, короче — лучше. Проверяем,
    // что такой ещё не занят.
    let configId = '';
    for (let attempt = 0; attempt < 5 && !configId; attempt++) {
      const candidate = Math.random().toString(36).substring(2, 8).padEnd(6, '0');
      const taken = await pool.query(`SELECT 1 FROM data_items WHERE id = $1`, [`cfg_${candidate}`]);
      if (!taken.rows.length) configId = candidate;
    }
    if (!configId) configId = Math.random().toString(36).substring(2, 10);
    const configData = {
      id: `cfg_${configId}`,
      ...payload,
      stable: true,
      createdAt: new Date().toISOString(),
      createdBy: req.user.id
    };
    await pool.query(`
      INSERT INTO data_items (id, user_id, type, data, updated_at)
      VALUES ($1, $2, 'calculator_configs', $3, NOW())
    `, [configData.id, req.user.id, JSON.stringify(configData)]);

    res.json({ configId, slug });

  } catch (err) {
    console.error('Save calculator config error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});

// Получить конфиг по короткому ID (публичный доступ — без auth!)
app.get('/api/calculator-configs/:configId', async (req, res) => {
  try {
    const { configId } = req.params;
    const fullId = `cfg_${configId}`;

    // 1. Получаем конфиг
    let configResult = await pool.query(`
      SELECT data, user_id FROM data_items 
      WHERE id = $1 AND type = 'calculator_configs'
    `, [fullId]);
    // Ссылка по названию: rassrochka.pro/c/rassrochka-plyus
    if (configResult.rows.length === 0 && CALC_SLUG_RE.test(String(configId).toLowerCase())) {
      configResult = await pool.query(
        `SELECT data, user_id FROM data_items WHERE type = 'calculator_configs' AND data->>'slug' = $1 LIMIT 1`,
        [String(configId).toLowerCase()]
      );
    }

    if (configResult.rows.length === 0) {
      return res.status(404).json({ msg: 'Конфиг не найден' });
    }

    const config = configResult.rows[0].data;
    const ownerId = configResult.rows[0].user_id;  // ← ID владельца конфига

    // 2. 🔥 Получаем телефон владельца из таблицы users
    const userResult = await pool.query(
      `SELECT phone FROM users WHERE id = $1`,
      [ownerId]
    );

    // Телефон из профиля, а если его нет — «Телефон продавца» из настроек
    // (тот же порядок, что в договоре: getSellerPhone в src/utils.ts — профиль
    // может быть пустым, а в настройках номер магазина указан)
    // Название компании — для короткой ссылки /c/<id>, где его нет в адресе
    const st = await pool.query(
      `SELECT data->>'sellerPhone' AS phone, data->>'companyName' AS company FROM data_items WHERE user_id = $1 AND type = 'settings' ORDER BY updated_at DESC LIMIT 1`,
      [ownerId]
    );
    let sellerPhone = userResult.rows[0]?.phone || st.rows[0]?.phone || null;
    const companyName = st.rows[0]?.company || null;

    // 3. Разовые ссылки старого вида живут 30 дней; постоянная ссылка продавца —
    // пока он её не заменит (см. POST выше)
    if (!config.stable) {
      const daysOld = (Date.now() - new Date(config.createdAt).getTime()) / (1000 * 60 * 60 * 24);
      if (daysOld > 30) {
        await pool.query('DELETE FROM data_items WHERE id = $1', [config.id || fullId]);
        return res.status(410).json({ msg: 'Конфиг устарел' });
      }
    }

    // 4. 🔥 Возвращаем конфиг + телефон владельца
    res.json({
      defaultRate: config.defaultRate,
      termRates: config.termRates,
      // Ссылки, созданные до появления настройки, округления не хранят — но раньше
      // калькулятор всегда округлял вверх до 100 ₽. Отдаём им прежнее поведение,
      // иначе у клиента по уже разосланной ссылке молча поменяется сумма платежа.
      roundStep: config.roundStep === undefined ? 100 : config.roundStep,
      roundDir: config.roundDir === 'down' ? 'down' : 'up',
      markupOnRemainder: !!config.markupOnRemainder,
      categories: Array.isArray(config.categories) ? config.categories : [],
      downDiscounts: Array.isArray(config.downDiscounts) ? config.downDiscounts : [],
      companyName,
      slug: config.slug || null,
      sellerPhone: sellerPhone  // ← Новое поле
    });

  } catch (err) {
    console.error('Get calculator config error:', err);
    res.status(500).json({ msg: 'Server error' });
  }
});
// 💰 Премия сотрудника — считает СЕРВЕР.
// В браузере у сотрудника данные урезаны по доступным счетам: в общем пуле он видит
// только «своего» инвестора, из-за чего капитал-доля посчиталась бы как 100% вместо
// реальной, и премия вышла бы неверной. Здесь берутся полные данные менеджера,
// а наружу отдаются только итоговые суммы — чужих договоров сотрудник не увидит.
app.get('/api/my-bonus', auth, async (req, res) => {
  try {
    if (req.user.role !== 'employee') {
      return res.json({ enabled: false });
    }
    const meRes = await pool.query(
      'SELECT manager_id, profit_percentage, profit_base, profit_source, profit_since FROM users WHERE id = $1',
      [req.user.id]
    );
    const me = meRes.rows[0];
    if (!me || !(Number(me.profit_percentage) > 0)) {
      return res.json({ enabled: false });
    }

    const ownerId = me.manager_id;
    const rows = await pool.query(
      `SELECT type, data FROM data_items WHERE user_id = $1 AND type IN ('sales','accounts','investors','expenses','settings')`,
      [ownerId]
    );
    const byType = { sales: [], accounts: [], investors: [], expenses: [], settings: [] };
    rows.rows.forEach(r => { if (byType[r.type]) byType[r.type].push(r.data); });
    // «Прибыль только с платежей» — та же настройка, что у менеджера в приложении
    const paymentsOnly = !!byType.settings[0]?.profitFromPaymentsOnly;

    const { getEmployeeProfitAccrued, getEmployeeSalaryPaid } = await getProfitModule();
    const employee = {
      id: req.user.id,
      profitPercentage: Number(me.profit_percentage),
      profitBase: me.profit_base || 'CONTRACTS',
      profitSource: me.profit_source || 'MANAGER',
      profitSince: toDateString(me.profit_since),
    };
    // Совместные договоры — по долям счетов: доля инвесторов у каждого счёта своя
    const { expandFundedSales } = await getFundingModule();
    const accrued = getEmployeeProfitAccrued(employee, expandFundedSales(byType.sales), byType.accounts, byType.investors, undefined, paymentsOnly);
    const paid = getEmployeeSalaryPaid(req.user.id, byType.expenses);

    res.json({
      enabled: true,
      percentage: employee.profitPercentage,
      base: employee.profitBase,
      source: employee.profitSource,
      since: employee.profitSince || null,
      accrued: Math.round(accrued * 100) / 100,
      paid: Math.round(paid * 100) / 100,
      balance: Math.round((accrued - paid) * 100) / 100,
    });
  } catch (e) {
    console.error('my-bonus error:', e);
    res.status(500).json({ msg: 'Не удалось рассчитать премию' });
  }
});

// 🔹 Резервное копирование на почту (роуты + ночной планировщик), см. server/backup.js
const backupModule = require('./backup')({
  pool, transporter, auth, getEffectivePlan, generateCode,
});
backupModule.registerRoutes(app);
backupModule.startScheduler();

// 📧 Письма о конце подписки со ссылкой на оплату (см. subscription-reminders.js)
require('./subscription-reminders')({ pool, sendEmail }).start();
require('./pools/scheduler').createPoolScheduler({pool,service:poolAccountingService,onError:(id,message)=>console.error('Pool accounting:',id,message)}).start();
// Утренняя сводка FinUchetGPT (настройки агента → «Утренняя сводка»)
answerFeedback.start();
agentRules.createRuleMonitor({pool,createNotification,allowed:aiAgentAllowed}).start();
require('./ai/monitor').createMonitor({ pool, createNotification, allowed: aiAgentAllowed }).start();
require('./ai/evening').createEvening({pool,allowed:aiAgentAllowed,createNotification,aiPlans:AI_PLANS,aiTrialRequests:AI_TRIAL_REQUESTS}).start();
require('./ai/digest')({ pool, createNotification, aiTrialRequests: AI_TRIAL_REQUESTS, aiPlans: AI_PLANS }).start();
require('./ai/proactive')({ pool, createNotification, aiTrialRequests: AI_TRIAL_REQUESTS, aiPlans: AI_PLANS, checkFeatureAccess }).start();

// 🔹 Очистка старых конфигов (запускается раз в сутки)
setInterval(async () => {
  try {
    const result = await pool.query(`
      DELETE FROM data_items 
      WHERE type = 'calculator_configs' 
      AND (data->>'createdAt')::timestamp < NOW() - INTERVAL '30 days'
    `);
    if (result.rowCount > 0) {

    }
  } catch (err) {
    console.error('Cleanup calculator configs error:', err);
  }
}, 24 * 60 * 60 * 1000); // Раз в 24 часа

// --- РАЗДАЧА ФРОНТЕНДА ---
//
// Дев-сервер Vite включается ТОЛЬКО явно. Раньше было наоборот: Vite поднимался
// везде, где NODE_ENV не равен 'production'. На боевом сервере переменную не
// задали — и дев-сервер тихо проработал в проде полгода, занимая память и
// добавляя лишний слой. Забытая переменная не должна превращать боевой сервер в
// отладочный: безопасный режим обязан быть режимом по умолчанию.
//
// Флаг вместо переменной окружения — чтобы npm-скрипт работал одинаково в
// Windows и Linux без cross-env.
const isDevServer = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');

const startServer = async () => {
  if (isDevServer) {
    const viteModule = await import('vite');
    const vite = await viteModule.createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const path = require('path');
    app.use(express.static(path.join(__dirname, '../dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, '../dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    // Строка при старте — то, чего здесь не хватало: именно молчание позволило
    // проду полгода работать в отладочном режиме незамеченным.
    console.log(
      `Сервер на порту ${PORT} — режим: ` +
      (isDevServer ? 'DEV (Vite)' : 'PRODUCTION (статика из dist)') +
      `, NODE_ENV=${process.env.NODE_ENV || 'не задан'}`
    );
  });
};

startServer();



