import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Подстановка версии приложения в index.html на сборке.
 *
 * Версия живёт в constants.tsx (APP_VERSION) — оттуда её берут экран настроек и
 * React-сплеш. В index.html импортировать константу неоткуда: это обычный HTML,
 * который обязан отрисоваться до загрузки бандла, поэтому сплеш-экран показывал
 * прописанную руками строку, и её приходилось помнить обновлять в двух местах.
 *
 * Напрямую импортировать constants.tsx сюда нельзя — это TSX с JSX-иконками,
 * конфиг такое не соберёт. Поэтому достаём значение регуляркой и роняем сборку,
 * если формат объявления изменится: молча подставить пустую строку хуже.
 *
 * Плейсхолдер намеренно в фигурных скобках, а не в процентах: синтаксис %VAR%
 * Vite использует для подстановки переменных окружения в HTML, и пересекаться с ним не нужно.
 */
const appVersionPlugin = (): Plugin => {
  const readVersion = () => {
    const file = path.resolve(__dirname, 'constants.tsx');
    const match = fs.readFileSync(file, 'utf-8').match(/APP_VERSION\s*=\s*["'`]([^"'`]+)["'`]/);
    if (!match) {
      throw new Error('vite.config: не удалось найти APP_VERSION в constants.tsx — проверьте объявление константы');
    }
    return match[1];
  };

  return {
    name: 'inject-app-version',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace(/\{\{APP_VERSION\}\}/g, readVersion()),
    },
  };
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');

  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },

    plugins: [
      appVersionPlugin(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon-192.png'],
        manifestFilename: 'manifest.json',
        devOptions: {
          enabled: true
        },
        manifest: {
          name: 'FinUchet',
          short_name: 'FinUchet',
          description: 'Управление рассрочками и продажами',
          theme_color: '#f8fafc',
          background_color: '#ffffff',
          display: 'standalone',
          // Запуск сразу в приложение, а не на «/»: по корню отдаётся рекламный лендинг,
          // и человек, добавивший приложение на экран «Домой», каждый раз видел страницу
          // с предложением скачать APK — в том числе на iPhone, где APK бесполезен.
          start_url: '/app',
          // scope оставляем корневым, иначе он вывелся бы из start_url ('/app/') и
          // переходы на другие пути считались бы выходом за пределы приложения.
          scope: '/',
          orientation: 'portrait',
          icons: [
            {
              src: 'icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable'
            },
            {
              src: 'icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable'
            }
          ]
        },
        workbox: {
          // 🔔 Подключаем обработчики Web Push (push/notificationclick) к автогенерируемому SW
          importScripts: ['/push-sw.js'],
          // woff2 обязателен: без него шрифт не попадает в офлайн-кэш, и при
          // запуске без сети текст подменялся бы системным начертанием.
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          // увеличиваем лимит файла для PWA
  maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          // игнорируем electron сборки
  globIgnores: [
    '**/win-unpacked/**',
    '**/release/**',
    '**/android/**',
    '**/electron.cjs'
  ],
          navigateFallback: '/index.html',
          // Публичный калькулятор (/c/…, /calc/…) — всегда из сети, мимо сохранённой
          // копии приложения: у продавца, открывшего ссылку в своём браузере, старая
          // копия не знала новых адресов и показывала вход вместо калькулятора.
          navigateFallbackDenylist: [/^\/downloads\//, /^\/c\//, /^\/calc/, /^\/(?:s|sign|my)\/?$/],
          // 🔒 Ответы /api НАМЕРЕННО не кэшируются Service Worker'ом.
          // Здесь стоял NetworkFirst с networkTimeoutSeconds: 2 и хранением до недели. На
          // медленной связи (LTE, VPN) запрос за 2 секунды не укладывался — у тяжёлых аккаунтов
          // ответ /api/data весит сотни килобайт — и Workbox молча отдавал ответ недельной
          // давности, неотличимый от свежего. Приложение считало его актуальным: писало
          // устаревший снимок поверх рабочего кэша в IndexedDB (см. setCache('all_data') в
          // services/api.ts) и откатывало свежие правки в mergeServerData. Дальше пользователь
          // работал с устаревшим договором, а при сохранении этот снимок уходил на сервер целиком.
          // Офлайн от этого не зависит: и данные, и пользователь, и очередь несинхронизированных
          // изменений живут в IndexedDB (services/offlineStorage.ts) и читаются оттуда при любой
          // ошибке сети. Кэш приложения (HTML/JS/CSS) обеспечивается precache выше и не меняется.
          //
          // 🖼 Фото товаров — другое дело: у каждого файла своё неизменное имя
          // (новая картинка получает новое), поэтому сохранённая копия верна навсегда
          // и её можно отдавать без сети. CacheFirst: сначала кеш, в сеть — только за
          // тем, чего там нет. Имя кеша совпадает с PRODUCT_IMAGE_CACHE в
          // src/productImageCache.ts — оттуда каталог докачивается заранее.
          runtimeCaching: [
            {
              urlPattern: /\/uploads\/products\//,
              handler: 'CacheFirst',
              options: {
                cacheName: 'product-images-v1',
                expiration: {
                  maxEntries: 3000,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                  // Место на устройстве кончилось — браузер вправе очистить этот кеш
                  // первым, а не отказать приложению в работе
                  purgeOnQuotaError: true,
                },
                cacheableResponse: { statuses: [200] },
              },
            },
          ]
        }
      })
    ],

    // ИИ-функции отключены. Раньше здесь ключ Gemini подставлялся прямо в публичный
    // бандл — то есть любой мог достать его из исходников страницы. Возвращать этот
    // блок нельзя: ключ должен жить на сервере, а не в браузере.

    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      }
    },

    // 🔹 Настройки сборки
    // xlsx больше не помечен как external/CDN-глобал: раньше сборка полагалась на то, что
    // cdn.sheetjs.com успеет загрузиться в рантайме (см. index.html), а если сеть блокировала
    // или тормозила этот CDN — DataExport падал с "не удалось загрузить библиотеку", хотя пакет
    // уже установлен в node_modules. Раз DataExport.tsx использует `await import('xlsx')`,
    // Vite/Rollup и так вынесет его в отдельный чанк по требованию (та же лень загрузки без
    // раздувания основного бандла) — просто из собственного бандла, а не с внешнего CDN.
    build: {
      chunkSizeWarningLimit: 1000
    }
  };
});
