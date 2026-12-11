import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, Eye, EyeOff, KeyRound, LoaderCircle, LogOut, Mail, ShieldCheck, UserRound } from 'lucide-react';
import { User } from '../types';
import { api } from '../services/api';
import { sessionOwnerId } from '../services/offlineStorage';
import { cleanCode, codeError, MIN_PASSWORD, newPasswordError, passwordStrength, STRENGTH_LABEL } from '../src/authValidation';
import { friendlyError } from '../src/friendlyError';
import { toast } from '../src/toast';
import TopBarBack from './TopBarBack';

interface ProfileProps {
  user: User;
  onUpdateProfile: (data: { name: string; phone: string }) => Promise<void>;
  onBack: () => void;
  onLogout: () => void;
}

const FIELD = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-base text-slate-900 outline-none transition-shadow focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
const LABEL = 'mb-1.5 block text-sm font-medium text-slate-600 dark:text-slate-300';
const PRIMARY = 'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-800';
const CARD = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800';
const ROLE = { admin: 'Администратор', manager: 'Владелец аккаунта', employee: 'Сотрудник', investor: 'Инвестор' };

const Profile: React.FC<ProfileProps> = ({ user, onUpdateProfile, onBack, onLogout }) => {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || '');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [step, setStep] = useState<'start' | 'code' | 'done'>('start');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const codeRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(false), profileLock = useRef(false), passwordLock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && sessionOwnerId() === user.id;
  const resendSeconds = Math.max(0, Math.ceil((retryAt - clock) / 1000));
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => {
      const time = Date.now(); setClock(time);
      if (time >= retryAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  useEffect(() => { if (step === 'code') codeRef.current?.focus(); }, [step]);
  const dirty = name.trim() !== user.name || phone.trim() !== (user.phone || '');
  const strength = passwordStrength(newPassword);
  const strengthLevel = strength === 'strong' ? 3 : strength === 'medium' ? 2 : 1;
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'П';
  const clearPassword = () => { setCode(''); setNewPassword(''); setConfirmation(''); setShowPasswords(false); setPasswordError(''); };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileLock.current || !dirty || !current()) return;
    if (!name.trim()) { setProfileError('Укажите имя.'); return; }
    if (phone.trim() && (!/^[+\d\s()\-]+$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15)) {
      setProfileError('Проверьте номер телефона.'); return;
    }
    profileLock.current = true; setProfileBusy(true); setProfileError('');
    try { await onUpdateProfile({ name: name.trim(), phone: phone.trim() }); if (current()) toast.success('Профиль сохранён'); }
    catch (e) { if (current()) setProfileError(friendlyError(e, 'Не удалось сохранить профиль.')); }
    finally { profileLock.current = false; if (current()) setProfileBusy(false); }
  };
  const sendCode = async () => {
    if (passwordLock.current || resendSeconds > 0 || !current()) return;
    passwordLock.current = true; setSending(true); setPasswordError('');
    try {
      const result = await api.requestPasswordCode();
      if (!current()) return;
      setRetryAt(Date.parse(result.retryAt)); setClock(Date.now()); setCode(''); setStep('code');
      toast.success('Код отправлен на почту');
    } catch (e: any) {
      if (!current()) return;
      if (e.retryAt) { setRetryAt(Date.parse(e.retryAt)); setClock(Date.now()); setStep('code'); }
      setPasswordError(friendlyError(e, 'Не удалось отправить код.'));
    } finally { passwordLock.current = false; if (current()) setSending(false); }
  };
  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordLock.current || !current()) return;
    const problem = codeError(code) || newPasswordError(newPassword)
      || (new TextEncoder().encode(newPassword).length > 72 ? 'Пароль слишком длинный. Сократите его.' : null)
      || (newPassword !== confirmation ? 'Пароли не совпадают.' : null);
    if (problem) { setPasswordError(problem); return; }
    passwordLock.current = true; setPasswordBusy(true); setPasswordError('');
    try {
      await api.changePasswordWithCode(code, newPassword);
      if (!current()) return;
      clearPassword(); setRetryAt(0); setStep('done'); toast.success('Пароль изменён');
    } catch (e) { if (current()) setPasswordError(friendlyError(e, 'Не удалось сменить пароль.')); }
    finally { passwordLock.current = false; if (current()) setPasswordBusy(false); }
  };

  return <div className="mx-auto max-w-4xl space-y-5 pb-24 animate-fade-in">
    <header className="flex items-center gap-3"><TopBarBack onClick={onBack}/><h2 className="text-2xl font-bold text-slate-800 dark:text-white">Мой профиль</h2></header>
    <section className={`${CARD} flex items-center gap-4`} aria-label="Аккаунт">
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-lg font-semibold text-indigo-600 dark:bg-slate-700 dark:text-indigo-300" aria-hidden="true">{initials}</div>
      <div className="min-w-0"><p className="break-words text-lg font-semibold text-slate-900 dark:text-white">{user.name}</p><p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{ROLE[user.role]}</p></div>
    </section>
    <div className="grid items-start gap-5 md:grid-cols-2">
      <form aria-label="Личные данные" onSubmit={saveProfile} className={`${CARD} space-y-4`}>
        <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800 dark:text-white"><UserRound size={19} className="text-slate-400" aria-hidden="true"/>Личные данные</h3>
        <div><label htmlFor="profile-name" className={LABEL}>Имя</label><input id="profile-name" name="name" autoComplete="name" value={name} onChange={e => setName(e.target.value)} maxLength={160} required disabled={profileBusy} className={FIELD}/></div>
        <div><label htmlFor="profile-phone" className={LABEL}>Телефон</label><input id="profile-phone" name="tel" type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={40} disabled={profileBusy} placeholder="+7 900 000-00-00" className={FIELD}/></div>
        <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-900/50">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Почта для входа</span>
          <div className="mt-1 flex items-center gap-2"><Mail size={15} className="shrink-0 text-slate-400" aria-hidden="true"/><span className="min-w-0 flex-1 break-all text-sm font-medium text-slate-800 dark:text-slate-200">{user.email}</span><button type="button" aria-label="Скопировать почту" onClick={async () => { try { await navigator.clipboard.writeText(user.email); if (current()) toast.success('Почта скопирована'); } catch { if (current()) toast.error('Не удалось скопировать почту'); } }} className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:hover:bg-slate-700"><Copy size={16} aria-hidden="true"/></button></div>
        </div>
        {profileError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{profileError}</p>}
        <button type="submit" disabled={profileBusy || !dirty} className={PRIMARY}>{profileBusy ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true"/> : <Check size={17} aria-hidden="true"/>}{profileBusy ? 'Сохраняем…' : 'Сохранить изменения'}</button>
      </form>
      <section aria-label="Безопасность" className={`${CARD} space-y-4`}>
        <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800 dark:text-white"><ShieldCheck size={19} className="text-slate-400" aria-hidden="true"/>Безопасность</h3>
        {step === 'start' && <>
          <div><p className="text-sm font-semibold text-slate-800 dark:text-white">Пароль</p><p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Смените пароль без ввода старого. Подтверждение — кодом на вашу почту.</p></div>
          <button type="button" onClick={() => { if (resendSeconds > 0) setStep('code'); else void sendCode(); }} disabled={sending} className={PRIMARY}>{sending ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true"/> : <KeyRound size={17} aria-hidden="true"/>}{sending ? 'Отправляем код…' : resendSeconds > 0 ? 'Продолжить смену пароля' : 'Изменить пароль'}</button>
        </>}
        {step === 'code' && <form aria-label="Смена пароля" onSubmit={changePassword} className="space-y-4">
          <input type="hidden" name="username" autoComplete="username" value={user.email}/>
          <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">Код отправлен на <span className="break-all font-medium text-slate-700 dark:text-slate-200">{user.email}</span>. Действует 10 минут.</p>
          <div><label htmlFor="profile-code" className={LABEL}>Код из письма</label><input ref={codeRef} id="profile-code" name="verification-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(cleanCode(e.target.value))} disabled={passwordBusy || sending} required placeholder="000000" className={`${FIELD} font-mono tracking-[0.3em]`}/>
            <button type="button" onClick={sendCode} disabled={sending || passwordBusy || resendSeconds > 0} className="mt-2 py-1 text-xs font-medium text-indigo-600 disabled:text-slate-400 dark:text-indigo-300 dark:disabled:text-slate-500">{sending ? 'Отправляем…' : resendSeconds > 0 ? `Отправить повторно через ${resendSeconds} с` : 'Отправить код повторно'}</button>
          </div>
          <div><label htmlFor="profile-new-password" className={LABEL}>Новый пароль</label><div className="relative"><input id="profile-new-password" name="new-password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" minLength={MIN_PASSWORD} maxLength={72} required value={newPassword} onChange={e => setNewPassword(e.target.value)} disabled={passwordBusy} placeholder="Не менее 8 символов" className={`${FIELD} pr-12`}/><button type="button" aria-label={showPasswords ? 'Скрыть пароли' : 'Показать пароли'} aria-pressed={showPasswords} onClick={() => setShowPasswords(value => !value)} className="absolute inset-y-0 right-1 flex w-10 items-center justify-center rounded-lg text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">{showPasswords ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}</button></div>
            {newPassword && <div className="mt-2"><div className="flex gap-1" aria-hidden="true">{[1, 2, 3].map(level => <span key={level} className={`h-1 flex-1 rounded-full ${level <= strengthLevel ? 'bg-indigo-400' : 'bg-slate-100 dark:bg-slate-700'}`}/>)}</div><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{STRENGTH_LABEL[strength]}</p></div>}
          </div>
          <div><label htmlFor="profile-confirm-password" className={LABEL}>Повторите пароль</label><input id="profile-confirm-password" name="confirm-password" type={showPasswords ? 'text' : 'password'} autoComplete="new-password" maxLength={72} required value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={passwordBusy} className={FIELD}/></div>
          {passwordError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{passwordError}</p>}
          <button type="submit" disabled={passwordBusy || sending} className={PRIMARY}>{passwordBusy && <LoaderCircle size={17} className="animate-spin" aria-hidden="true"/>}{passwordBusy ? 'Сохраняем пароль…' : 'Сохранить новый пароль'}</button>
          <button type="button" disabled={passwordBusy || sending} onClick={() => { clearPassword(); setStep('start'); }} className="w-full py-2 text-sm font-medium text-slate-500 disabled:opacity-50 dark:text-slate-400">Отмена</button>
        </form>}
        {step === 'done' && <div role="status" className="space-y-3"><CheckCircle2 size={26} className="text-emerald-500" aria-hidden="true"/><p className="font-semibold text-slate-800 dark:text-white">Пароль изменён</p><p className="text-sm text-slate-500 dark:text-slate-400">При следующем входе используйте новый пароль.</p><button type="button" onClick={() => setStep('start')} className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">Готово</button></div>}
        {step === 'start' && passwordError && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{passwordError}</p>}
      </section>
    </div>
    <div className="border-t border-slate-200 pt-4 dark:border-slate-700"><button type="button" onClick={onLogout} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 dark:text-rose-400 dark:hover:bg-slate-800"><LogOut size={18} aria-hidden="true"/>Выйти из аккаунта</button></div>
  </div>;
};

export default Profile;
