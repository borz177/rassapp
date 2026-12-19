import React, { useState, useEffect, useRef } from 'react';
import Sheet from './Sheet';
import { api } from '../services/api';
import { ICONS } from '../constants';
import { appConfirm } from '../src/dialogs';
import {useSupportDraft,SupportFilePicker,SupportFileDrafts,SupportMessageFiles} from './SupportAttachments';
import type {SupportAttachment} from '../src/supportAttachments';

interface SupportChatProps {
  user: any;
  onClose: () => void;
  onUnreadChange: (count: number) => void;
}

interface Ticket {
  id: string;
  subject: string;
  status: string;
  priority: string;
  unreadCount: number;
  created_at: string;
  updated_at: string;
}

interface Message {
  attachments?:SupportAttachment[];
  id: string;
  message: string;
  is_from_user: boolean;
  created_at: string;
}

interface Broadcast {
  id: string;
  title: string;
  message: string;
  created_at: string;
}

const SupportChat: React.FC<SupportChatProps> = ({ user, onClose, onUnreadChange }) => {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [showNewTicketForm, setShowNewTicketForm] = useState(false);
  const [newTicketSubject, setNewTicketSubject] = useState('');
  const [newTicketMessage, setNewTicketMessage] = useState('');
  const [newTicketPriority, setNewTicketPriority] = useState('NORMAL');
  const [isLoading, setIsLoading] = useState(false);
  const draft=useSupportDraft(selectedTicket?.id||'none');
  const ticketDraft=useSupportDraft('new-ticket');
  const sending=useRef(false);
  const selectedId=useRef<string|null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Загрузка данных
  const loadData = async () => {
    try {
      const response = await api.get<{tickets:Ticket[];broadcasts:Broadcast[];totalUnread:number}>('/support/tickets');
      setTickets(response.tickets);
      const fresh=response.tickets.find(ticket=>ticket.id===selectedId.current);
      if(fresh)setSelectedTicket(previous=>previous?.id===fresh.id?fresh:previous);
      setBroadcasts(response.broadcasts);
      onUnreadChange(response.totalUnread);
    } catch (error) {
      console.error('Failed to load support data:', error);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 30000); // Обновление каждые 30 сек
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
  // При открытии чата — обновляем счётчик (сбрасываем непрочитанные)
  onUnreadChange(0);

  return () => {
    // При закрытии — перезагружаем актуальный счётчик
    // Это можно сделать через reload или просто оставить 0
  };
}, []);

  // Открыть тикет
  const openTicket = async (ticket: Ticket) => {
    const changed=selectedId.current!==ticket.id;
    selectedId.current=ticket.id;setSelectedTicket(ticket);
    if(changed){setMessages([]);setNewMessage('');}
    try {
      const response = await api.get<Message[]>(`/support/tickets/${ticket.id}/messages`);
      if(selectedId.current===ticket.id)setMessages(response);
      loadData(); // Обновить счётчик непрочитанных
    } catch (error) {
      console.error('Failed to load messages:', error);
    }
  };

  useEffect(()=>{
    const id=selectedTicket?.id;if(!id)return;
    const timer=setInterval(()=>{if(document.visibilityState!=='visible')return;
      api.get<Message[]>(`/support/tickets/${id}/messages`).then(rows=>{if(selectedId.current===id)setMessages(previous=>JSON.stringify(previous)===JSON.stringify(rows)?previous:rows);}).catch(()=>{});
    },10000);
    return()=>clearInterval(timer);
  },[selectedTicket?.id]);

  const sendMessage = async () => {
    if ((!newMessage.trim()&&!draft.files.length)||!selectedTicket||sending.current) return;
    sending.current=true;setIsLoading(true);draft.setError('');
    const ticket=selectedTicket;
    try {
      await api.support.send({ticketId:ticket.id,message:newMessage,files:draft.files,requestId:draft.requestId(newMessage)});
      setNewMessage('');draft.clear();
      await openTicket(ticket);void loadData();
    } catch (error) {draft.setError(error instanceof Error?error.message:'Не удалось отправить сообщение.');}
    finally {sending.current=false;setIsLoading(false);}
  };

  // Создать новый тикет
  const createTicket = async () => {
    if(sending.current)return;
    if(!newTicketSubject.trim()||(!newTicketMessage.trim()&&!ticketDraft.files.length)){ticketDraft.setError('Укажите тему и добавьте сообщение или файл.');return;}
    sending.current=true;setIsLoading(true);ticketDraft.setError('');
    try{
      const response=await api.support.send({subject:newTicketSubject,priority:newTicketPriority,message:newTicketMessage,files:ticketDraft.files,
        requestId:ticketDraft.requestId(JSON.stringify([newTicketSubject,newTicketPriority,newTicketMessage]))});
      const ticket:Ticket={id:response.ticketId,subject:newTicketSubject.trim(),priority:newTicketPriority,status:'OPEN',unreadCount:0,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
      setShowNewTicketForm(false);setNewTicketSubject('');setNewTicketMessage('');setNewTicketPriority('NORMAL');ticketDraft.clear();await openTicket(ticket);void loadData();
    }catch(error){ticketDraft.setError(error instanceof Error?error.message:'Не удалось создать обращение.');}
    finally{sending.current=false;setIsLoading(false);}
  };

  // Закрыть тикет
  const closeTicket = async () => {
    if (!selectedTicket) return;
    if (!await appConfirm('Закрыть этот тикет?')) return;

    try {
      await api.patch(`/support/tickets/${selectedTicket.id}/close`);
      selectedId.current=null;setSelectedTicket(null);
      loadData();
    } catch (error) {
      console.error('Failed to close ticket:', error);
    }
  };

  // Отметить broadcast как прочитанный
  const markBroadcastRead = async (broadcastId: string) => {
    try {
      await api.post(`/support/broadcast/${broadcastId}/read`);
      loadData();
    } catch (error) {
      console.error('Failed to mark broadcast read:', error);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'OPEN': return 'bg-green-500';
      case 'IN_PROGRESS': return 'bg-blue-500';
      case 'CLOSED': return 'bg-gray-500';
      default: return 'bg-gray-500';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'HIGH': return 'text-red-500';
      case 'MEDIUM': return 'text-orange-500';
      default: return 'text-gray-500';
    }
  };

  return (
    <Sheet onClose={onClose} dismissible={!isLoading} className="sm:w-[600px] md:w-[var(--container-lg)] sm:max-w-none h-[90vh] sm:h-[700px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 border-b flex items-center justify-between bg-blue-500 text-white rounded-t-2xl">
          <div className="flex items-center gap-3">
            {ICONS.Chat}
            <h2 className="text-lg font-bold">Техподдержка</h2>
          </div>
          <button disabled={isLoading} onClick={onClose} className="p-2 hover:bg-white/20 rounded-full">
            {ICONS.Close}
          </button>
        </div>

        {/* Broadcast Messages */}
        {broadcasts.length > 0 && (
          <div className="p-4 bg-yellow-50 dark:bg-yellow-900/30 border-b dark:border-slate-700">
            <h3 className="font-semibold text-yellow-800 dark:text-yellow-400 mb-2">📢 Важные уведомления</h3>
            {broadcasts.map(broadcast => (
              <div key={broadcast.id} className="bg-white dark:bg-slate-800 p-3 rounded-lg mb-2 border border-yellow-200 dark:border-yellow-900/50">
                <div className="flex justify-between items-start">
                  <h4 className="font-semibold text-yellow-900 dark:text-yellow-300">{broadcast.title}</h4>
                  <button
                    onClick={() => markBroadcastRead(broadcast.id)}
                    className="text-xs text-yellow-600 dark:text-yellow-400 hover:underline"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-sm text-gray-700 dark:text-slate-300 mt-1 whitespace-pre-line">{broadcast.message}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400 mt-2">
                  {new Date(broadcast.created_at).toLocaleDateString('ru-RU')}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Content */}
        <div className="flex-1 flex overflow-hidden">
          {/* Tickets List */}
          {!selectedTicket && (
            <div className="flex-1 overflow-y-auto p-4">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold text-gray-700 dark:text-slate-300">Мои обращения</h3>
                <button
                  onClick={() => setShowNewTicketForm(true)}
                  className="bg-blue-500 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-600 flex items-center gap-2"
                >
                  {ICONS.Add}
                  Новый тикет
                </button>
              </div>

              {tickets.length === 0 ? (
                <div className="text-center text-gray-500 dark:text-slate-400 py-8">
                  <p>У вас нет активных обращений</p>
                  <p className="text-sm">Создайте новый тикет для связи с поддержкой</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {tickets.map(ticket => (
                    <button
                      key={ticket.id}
                      onClick={() => openTicket(ticket)}
                      className="app-card w-full text-left p-4 bg-gray-50 dark:bg-slate-700/50 rounded-2xl hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors border dark:border-slate-700 relative"
                    >
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-semibold text-gray-800 dark:text-white">{ticket.subject}</h4>
                          <p className="text-sm text-gray-500 dark:text-slate-400 mt-1">
                            {new Date(ticket.created_at).toLocaleDateString('ru-RU')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-1 rounded text-xs text-white ${getStatusColor(ticket.status)}`}>
                            {ticket.status === 'OPEN' ? 'Открыт' : ticket.status === 'IN_PROGRESS' ? 'В работе' : 'Закрыт'}
                          </span>
                          {ticket.unreadCount > 0 && (
                            <span className="bg-red-500 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                              {ticket.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`text-xs ${getPriorityColor(ticket.priority)}`}>
                        {ticket.priority === 'HIGH' ? '🔴 Высокий' : ticket.priority === 'MEDIUM' ? '🟠 Средний' : '⚪ Обычный'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Chat View */}
          {selectedTicket && (
            <div className="min-h-0 min-w-0 flex-1 flex flex-col">
              {/* Chat Header */}
              <div className="p-4 border-b dark:border-slate-700 flex items-center justify-between">
                <button disabled={isLoading} onClick={() => {selectedId.current=null;setSelectedTicket(null);}} className="text-blue-500 flex items-center gap-2">
                  {ICONS.ArrowLeft}
                  Назад
                </button>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-1 rounded text-xs text-white ${getStatusColor(selectedTicket.status)}`}>
                    {selectedTicket.status==='OPEN'?'Открыт':selectedTicket.status==='IN_PROGRESS'?'В работе':'Закрыт'}
                  </span>
                  <button disabled={isLoading} onClick={closeTicket} className="text-gray-500 dark:text-slate-400 hover:text-red-500 text-sm">
                    Закрыть
                  </button>
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50 dark:bg-slate-900">
                {messages.map(msg => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.is_from_user ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`support-message min-w-0 max-w-[80%] p-3 rounded-2xl ${
                        msg.is_from_user
                          ? 'bg-blue-600 dark:bg-blue-700 text-white rounded-br-none'
                          : 'bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-slate-100 rounded-bl-none shadow-sm ring-1 ring-slate-200 dark:ring-slate-600'
                      }`}
                    >
                      <SupportMessageFiles files={msg.attachments} own={msg.is_from_user}/>
                      {!!msg.message&&<p className="text-sm break-words whitespace-pre-wrap leading-relaxed">{msg.message}</p>}
                      <p className={`text-xs mt-1 ${msg.is_from_user ? 'text-blue-100' : 'text-slate-500 dark:text-slate-300'}`}>
                        {new Date(msg.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Input */}
              <div className="p-4 border-t dark:border-slate-700 bg-white dark:bg-slate-800">
                <SupportFileDrafts draft={draft} disabled={isLoading}/>
                <div className="flex items-end gap-2">
                  <SupportFilePicker draft={draft} disabled={isLoading||selectedTicket.status==='CLOSED'}/>
                  <input
                      type="text"
                      value={newMessage}
                      onChange={(e) => {setNewMessage(e.target.value);draft.setError('');}}
                      onPaste={draft.onPaste}
                      maxLength={10000}
                      onKeyDown={(e) => {if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void sendMessage();}}}
                      placeholder="Введите сообщение..."
                      className="min-w-0 flex-1 px-4 py-3 border dark:border-slate-600 dark:bg-slate-900 dark:text-white rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                      disabled={isLoading || selectedTicket.status === 'CLOSED'}
                  />
                  <button
                      onClick={sendMessage}
                      disabled={isLoading || (!newMessage.trim()&&!draft.files.length) || selectedTicket.status === 'CLOSED'}
                      aria-label="Отправить сообщение"
                      className="flex size-12 shrink-0 items-center justify-center bg-blue-500 text-white rounded-xl hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isLoading?<span className="text-xs">…</span>:ICONS.Send}
                  </button>
                </div>
                {selectedTicket.status === 'CLOSED' && (
                    <p className="text-xs text-gray-500 dark:text-slate-400 mt-2 text-center">
                      Тикет закрыт. Создайте новый для продолжения общения.
                    </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* New Ticket Form Modal */}
        {showNewTicketForm && (
          <div className="absolute inset-0 bg-black bg-opacity-50 flex items-center justify-center rounded-2xl">
            <div className="max-h-full overflow-y-auto bg-white dark:bg-slate-800 p-6 rounded-2xl w-[90%] max-w-md">
              <h3 className="text-lg font-bold mb-4 text-slate-800 dark:text-white">Новое обращение</h3>

              <input
                type="text"
                value={newTicketSubject}
                maxLength={160}
                disabled={isLoading}
                onChange={(e) => setNewTicketSubject(e.target.value)}
                placeholder="Тема"
                className="w-full px-4 py-3 border dark:border-slate-600 dark:bg-slate-900 dark:text-white rounded-xl mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <select
                value={newTicketPriority}
                disabled={isLoading}
                onChange={(e) => setNewTicketPriority(e.target.value)}
                className="w-full px-4 py-3 border dark:border-slate-600 dark:bg-slate-900 dark:text-white rounded-xl mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="NORMAL">⚪ Обычный</option>
                <option value="MEDIUM">🟠 Средний</option>
                <option value="HIGH">🔴 Высокий</option>
              </select>

              <textarea
                value={newTicketMessage}
                maxLength={10000}
                disabled={isLoading}
                onPaste={ticketDraft.onPaste}
                onChange={(e) => setNewTicketMessage(e.target.value)}
                placeholder="Опишите проблему..."
                rows={4}
                className="w-full px-4 py-3 border dark:border-slate-600 dark:bg-slate-900 dark:text-white rounded-xl mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <SupportFileDrafts draft={ticketDraft} disabled={isLoading}/>
              <div className="mb-4"><SupportFilePicker draft={ticketDraft} disabled={isLoading} label="Фото или файл"/></div>
              <div className="flex gap-2">
                <button disabled={isLoading}
                  onClick={() => setShowNewTicketForm(false)}
                  className="flex-1 px-4 py-3 border dark:border-slate-600 dark:text-slate-300 rounded-xl hover:bg-gray-50 dark:hover:bg-slate-700"
                >
                  Отмена
                </button>
                <button
                  onClick={createTicket}
                  disabled={isLoading}
                  className="flex-1 px-4 py-3 bg-blue-500 text-white rounded-xl hover:bg-blue-600 disabled:opacity-50"
                >
                  {isLoading ? 'Отправка...' : 'Создать'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Sheet>
  );
};

export default SupportChat;
