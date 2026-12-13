const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const url=process.env.DATABASE_URL,local=url&&['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname);
test('исторический API: только чтение, область владельца и чужой счёт недоступны',{skip:!local},async()=>{
  const {Pool}=require('pg'),express=require('express'),admin=new Pool({connectionString:url}),schema=`threshold_${crypto.randomBytes(6).toString('hex')}`;let pool,server;
  try{
    await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:url,options:`-c search_path=${schema}`});
    await pool.query('CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,updated_at timestamptz DEFAULT NOW())');
    for(const user of ['one','two']){
      const a={id:user,name:'Счёт '+user,initialBalance:user==='two'?1000000:0};
      await pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,'accounts',$3)",[a.id,user,a]);
    }
    const app=express();app.use(express.json());app.use('/api/v1',(req,res,next)=>{req.apiAuth={userId:'one',scopes:req.get('x-no-read')?[]:['read']};next();},require('./v1').createApiV1Router({pool,planLimits:{}}));
    server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base=`http://127.0.0.1:${server.address().port}/api/v1/reports/threshold`;
    const before=(await pool.query('SELECT * FROM data_items ORDER BY id')).rows;
    const response=await fetch(base+'?metric=cash&threshold=1');assert.equal(response.status,200);const r=(await response.json()).data;
    assert.equal(r.scope,'Счёт one');assert.equal(r.date,null);assert.equal(r.reachedBeforeHistory,false);
    assert.equal((await fetch(base+'?metric=cash&threshold=1&accountId=two')).status,400);
    assert.equal((await fetch(base+'?metric=cash&threshold=1&userId=two')).status,400);
    assert.equal((await fetch(base+'?metric=cash&threshold=1',{headers:{'x-no-read':'1'}})).status,403);
    assert.equal((await fetch(base+'?metric=cash&threshold=NaN')).status,400);
    assert.deepEqual((await pool.query('SELECT * FROM data_items ORDER BY id')).rows,before);
  }finally{if(server)await new Promise(r=>server.close(r));if(pool)await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}
});
