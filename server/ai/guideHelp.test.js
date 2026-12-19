const test = require('node:test');
const assert = require('node:assert/strict');
const {guideHelp} = require('./guideHelp');
const {HELP_ARTICLES} = require('../../shared/helpArticles');

test('подсказки ведут на существующий шаг или ответ действующего руководства',()=>{
  for (const a of HELP_ARTICLES) a.faq.forEach((f,i)=>{
    const answer = guideHelp(f.q, a.id);
    assert.equal(answer?.target, a.id+'/q'+(i+1), f.q);
    assert.equal(answer.text, f.a);
  });
  for (const [text,step] of [
    ['Подскажите, как мне подключить ватсап?', 'wa-connect'],
    ['Как добавить свою подпись?', 'sign-seller'],
    ['Где кабинет клиента?', 'portal-open'],
    ['Как принять платёж?', 'receive-open'],
    ['Как добавить клиента?', 'client-open'],
    ['Как оформить рассрочку?', 'deal-open'],
    ['Как добавить документы клиенту?', 'client-docs'],
    ['Как настроить резервные копии на почту?', 'backup-open'],
  ]) {
    const answer = guideHelp(text);
    const [topic,part=1] = answer.target.split('/');
    const found = HELP_ARTICLES.find(a=>a.id===topic).steps[part-1];
    assert.equal(found.image,'/guide/steps/'+step+'.webp',text);
    assert.ok(answer.text.includes(found.text));
  }
});
test('краткий вопрос о продолжении требует подходящей темы, команды не считаются справкой',()=>{
  assert.equal(guideHelp('А поручителю?', 'signature').target,'signature/q1');
  assert.equal(guideHelp('А вручную?', 'signature').target,'signature/q3');
  assert.equal(guideHelp('А чек?', 'payment').target,'payment/q5');
  assert.equal(guideHelp('А для одного клиента?', 'portal').target, 'portal/2');
  for (const text of ['А поручителю?', 'А вручную?', 'Удали платёж','Добавь клиента', 'Прими 5 000', 'Как принять платёж? И отправь чек', 'Как добавить клиента Иванова?', 'Как оформить рассрочку https://example.com', 'Покажи прибыль вчера'])
    assert.equal(guideHelp(text,'customer'),null,text);
  assert.equal(guideHelp('А поручителю?', '__proto__'),null);
});
