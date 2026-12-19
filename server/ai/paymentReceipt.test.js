const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createConversations } = require('./conversations');
const { createClientActions } = require('./clientActions');
const { createActionStore } = require('./actionStore');
const outbox = require('./contractOutbox');

const url = process.env.DATABASE_URL;
const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
test('Чек под платежом в чате', { skip: !local }, async t => {
  const { Pool } = require('pg');
  const admin = new Pool({ connectionString: url });
  const schema = 'receipts_' + randomUUID().replace(/-/g, '');
  let pool;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: url, options: '-c search_path=' + schema });
    await pool.query(`
      CREATE TABLE users(id text PRIMARY KEY,whatsapp_settings jsonb);
      INSERT INTO users VALUES('owner','{"enabled":true}');
      CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb);
      INSERT INTO data_items VALUES
        ('s','owner','sales','{"id":"s","customerId":"c","productName":"Товар","paymentPlan":[]}'),
        ('c','owner','customers','{"id":"c","name":"Клиент","phone":"+79001234567"}');
    `);
    const chat = createConversations(pool);
    const payments = createActionStore(pool);
    const clients = createClientActions(pool);
    const userId = 'owner';
    const claim = (id, retry) => clients.claimPaymentReceipt(userId, id, retry);
    const card = async id => (await chat.list(userId)).messages.flatMap(m => m.actions || []).find(a => a.id === id);
    const add = async (id, kind, separate = false) => {
      const tool = 'create_payment';
      const action = { id, kind, tool, contractId:'s', title:'Платёж', summary:'500 ₽', ok:true };
      await chat.run({ userId, requestId: 'request_' + id, text:'Внеси платёж' }, async () => {
        await payments.prepare(id, { userId, tool, args:{contractId:'s',amount:500} });
        return { reply:'Платёж', actions:separate ? [action,{kind:'send_doc',doc:'receipt',dependsOn:id,id:'doc'}] : [action] };
      });
      await payments.run(userId, id, async () => {
        const ref = 'real_' + id;
        const payment = {id:ref,amount:500,isRealPayment:true,isPaid:true};
        await pool.query(`UPDATE data_items SET data=jsonb_set(data,'{paymentPlan}',data->'paymentPlan' || $1::jsonb) WHERE id='s'`,[JSON.stringify([payment])]);
        await payments.rememberUndo(id,{userId,tool,ref});
        return {ok:true,text:'Платёж принят',undoable:true};
      });
    };
    let calls = 0;
    const dispatch = (id,state) => outbox.send({pool,userId,id,base64:Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),fileName:'Чек.pdf',
      wa:{isConfigured:async()=>true,getState:async()=>'authorized',sendDocument:async()=>{
        calls++;
        return {state,ok:state==='sent',queued:state==='queued'};
      }}});
    await t.test('Два устройства, очередь, подтверждение и обновление общей истории',async()=>{
      await add('pay1','confirm');
      const before = await payments.get(userId,'pay1');
      await assert.rejects(clients.claimPaymentReceipt('other','pay1'),/не найден/);
      const results = await Promise.all([claim('pay1'),claim('pay1')]);
      assert.equal(results.filter(r=>r.claimed).length,1);
      const id = results[0].receiptId;
      assert.equal(results[1].receiptId,id);
      assert.equal((await card('pay1')).receipt,'busy');
      await dispatch(id,'queued');
      assert.equal((await card('pay1')).receipt,'queued');
      assert.equal((await claim('pay1')).receipt,'queued');
      await outbox.record(pool,userId,id,outbox.outcome({state:'sent'}),true);
      for (let i=0;i<2;i++) {
        const a = await card('pay1');
        assert.equal(a.receipt,'done');
        assert.equal(a.receiptId,id);
        assert.equal(a.state,'done');
        assert.equal(a.result,'Платёж принят');
        assert.equal((await claim('pay1',id)).claimed,false);
      }
      assert.match((await chat.history(userId,await chat.thread(userId))).at(-1).text,/Чек отправлен/);
      const after = await payments.get(userId,'pay1');
      assert.deepEqual(after.updated_at,before.updated_at);
      assert.deepEqual(after.undo_data,before.undo_data);
      await dispatch(id,'sent');
      assert.equal(calls,1);
    });
    await t.test('Следующий платёж по тому же договору, повтор только после подтверждённого отказа',async()=>{
      await add('pay2','done');
      assert.equal((await card('pay1')).receipt,'done');
      assert.equal((await card('pay2')).receipt,undefined);
      const first = await claim('pay2');
      await dispatch(first.receiptId,'failed');
      assert.equal((await card('pay2')).receipt,'error');
      assert.equal((await claim('pay2')).claimed,false);
      const retry = await claim('pay2',first.receiptId);
      assert.ok(retry.claimed);
      assert.notEqual(retry.receiptId,first.receiptId);
      await dispatch(retry.receiptId,'unknown');
      assert.equal((await card('pay2')).receipt,'uncertain');
      assert.equal((await claim('pay2',retry.receiptId)).claimed,false);
      assert.equal(calls,3);
      assert.equal((await pool.query("SELECT jsonb_array_length(data->'paymentPlan') AS count FROM data_items WHERE id='s'")).rows[0].count,2);
    });
    await t.test('При наличии отдельной карточки и при отмене платежа отправка из строки заблокирована',async()=>{
      await add('pay3','confirm',true);
      await assert.rejects(claim('pay3'),/не найден/);
      await add('pay4','confirm');
      await payments.run(userId,'pay4',async()=>({ok:true,text:'Отменено'}),{undo:true});
      await assert.rejects(claim('pay4'),/отменён/);
      assert.equal((await card('pay4')).state,'undone');
    });
  } finally {
    await pool?.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  }
});
