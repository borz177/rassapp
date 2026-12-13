import './src/customerPortal.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import PublicCustomerPortal from './components/PublicCustomerPortal';
document.title='Моя рассрочка — FinUchet';
document.documentElement.lang='ru';
document.querySelector('meta[name="viewport"]')?.setAttribute('content','width=device-width, initial-scale=1, viewport-fit=cover');
for(const [name,content]of [['referrer','no-referrer'],['robots','noindex,nofollow,noarchive']]){const meta=document.createElement('meta');meta.name=name;meta.content=content;document.head.append(meta);}
document.getElementById('static-splash')?.remove();
const root=document.getElementById('root');if(root)ReactDOM.createRoot(root).render(<React.StrictMode><PublicCustomerPortal/></React.StrictMode>);
