const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const fail = message => Object.assign(new Error(message), { status: 503 });
function createStorage({ directory, keyFile, key, hasRecords }) {
  let ready;
  async function secret() {
    return ready ||= (async () => {
      if (key) { if (!Buffer.isBuffer(key) || key.length !== 32) throw fail('Неверный ключ хранения подписей.'); return key; }
      await fs.mkdir(path.dirname(keyFile), { recursive: true, mode: 0o700 });
      try { await fs.lstat(keyFile); }
      catch (e) {
        if (e.code !== 'ENOENT') throw e;
        if (await hasRecords()) throw fail('Ключ подписей отсутствует. Восстановите сохранённый ключ; новый не создаётся.');
        const temporary=keyFile+'.'+crypto.randomUUID()+'.tmp';
        try {
          const file=await fs.open(temporary,'wx',0o600);
          try{await file.writeFile(crypto.randomBytes(32));await file.sync();}finally{await file.close();}
          // link создаёт ключ атомарно и никогда не заменяет существующий.
          try{await fs.link(temporary,keyFile);}catch(e){if(e.code!=='EEXIST')throw e;}
        }finally{await fs.unlink(temporary).catch(()=>{});}
      }
      const st = await fs.lstat(keyFile);
      if (!st.isFile() || st.isSymbolicLink() || st.mode & 0o077) throw fail('Проверьте права ключа подписей: требуется закрытый файл 0600.');
      const bytes = await fs.readFile(keyFile);
      if (bytes.length !== 32) throw fail('Ключ подписей повреждён.');
      return bytes;
    })().catch(e => { ready = null; throw e; });
  }
  async function seal(id, kind, value) {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', await secret(), iv);
    c.setAAD(Buffer.from(`finuchet-contract-signing:v1:${id}:${kind}`));
    const data = Buffer.concat([c.update(value), c.final()]);
    return Buffer.concat([Buffer.from('FCS1'),iv,c.getAuthTag(),data]);
  }
  async function open(id, kind, value) {
    if (!value || value.subarray(0,4).toString() !== 'FCS1') throw fail('Защищённый документ недоступен.');
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', await secret(), value.subarray(4,16));
      d.setAAD(Buffer.from(`finuchet-contract-signing:v1:${id}:${kind}`));d.setAuthTag(value.subarray(16,32));
      return Buffer.concat([d.update(value.subarray(32)),d.final()]);
    } catch { throw fail('Не удалось проверить сохранённый документ.'); }
  }
  const file = (id,kind) => {
    if (!/^[a-f0-9-]{36}$/.test(id) || !(['original','signed'].includes(kind)||/^signed-[a-f0-9]{64}$/.test(kind))) throw fail('Неверный идентификатор документа.');
    return path.join(directory, `${id}.${kind}.enc`);
  };
  return {
    hash: value => crypto.createHash('sha256').update(value).digest('hex'),
    fingerprint: async value => crypto.createHmac('sha256',await secret()).update(value).digest('hex'),
    box: async (id,kind,value) => (await seal(id,kind,Buffer.from(JSON.stringify(value)))).toString('base64'),
    unbox: async (id,kind,value) => JSON.parse((await open(id,kind,Buffer.from(value,'base64'))).toString('utf8')),
    async write(id,kind,value) {
      await fs.mkdir(directory,{recursive:true,mode:0o700});
      const bytes=await seal(id,kind,value), target=file(id,kind), temporary=target+'.'+crypto.randomUUID()+'.tmp';
      try {
        const handle=await fs.open(temporary,'wx',0o600);
        try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
        await fs.rename(temporary,target);
        const parent=await fs.open(directory,'r');try{await parent.sync();}finally{await parent.close();}
      }
      finally { await fs.unlink(temporary).catch(()=>{}); }
    },
    async read(id,kind) { return open(id,kind,await fs.readFile(file(id,kind))); },
  };
}
module.exports={createStorage};
