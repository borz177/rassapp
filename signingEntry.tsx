import './src/index.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import PublicContractSigning from './components/PublicContractSigning';
// На клиентском документе разрешено увеличивать страницу жестом браузера.
document.querySelector('meta[name="viewport"]')?.setAttribute('content','width=device-width, initial-scale=1, viewport-fit=cover');
// Отдельный вход: без учёта, ИИ, авторизации владельца, IndexedDB и service worker.
const referrer=document.createElement('meta');referrer.name='referrer';referrer.content='no-referrer';document.head.append(referrer);
const robots=document.createElement('meta');robots.name='robots';robots.content='noindex,nofollow,noarchive';document.head.append(robots);
document.title='Подписание договора — FinUchet';
const splash=document.getElementById('static-splash');if(splash)splash.remove();
const root=document.getElementById('root');if(root)ReactDOM.createRoot(root).render(<React.StrictMode><PublicContractSigning/></React.StrictMode>);
