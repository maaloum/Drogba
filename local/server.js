const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
let sqlite;
try{sqlite=require('node:sqlite')}catch(e){
  if(e.code!=='ERR_UNKNOWN_BUILTIN_MODULE'||process.execArgv.includes('--experimental-sqlite'))throw e;
  const child=require('node:child_process').spawn(process.execPath,['--experimental-sqlite',...process.execArgv,__filename],{stdio:'inherit'});
  const stop=()=>{child.kill();process.exit(0)};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
  child.on('error',err=>{console.error(err.message);process.exit(1)});
  child.on('exit',(code,signal)=>{if(signal)process.kill(process.pid,signal);else process.exit(code??1)});
}
if(sqlite){
const {DatabaseSync}=sqlite;
const root=path.resolve(__dirname,'..');
const envFile=path.join(root,'.env');
if(fs.existsSync(envFile))for(const line of fs.readFileSync(envFile,'utf8').split(/\r?\n/)){
  const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if(!m||line.trim().startsWith('#'))continue;
  let v=m[2];
  if(v.length>=2&&(v[0]==='"'||v[0]==="'")&&v.at(-1)===v[0])v=v.slice(1,-1);
  if(!process.env[m[1]])process.env[m[1]]=v;
}
const dir=process.env.DATA_DIR||path.join(root,'data');fs.mkdirSync(dir,{recursive:true});const db=new DatabaseSync(path.join(dir,'ledger.db'));db.exec(`CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,kind TEXT,amount INTEGER,day TEXT,note TEXT,status TEXT,attachment TEXT,mime TEXT,weeks INTEGER);CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT);`);if(!db.prepare('PRAGMA table_info(records)').all().some(column=>column.name==='weeks'))db.exec('ALTER TABLE records ADD COLUMN weeks INTEGER');
const passwords={owner:process.env.OWNER_PASSWORD,driver:process.env.DRIVER_PASSWORD};if(Object.values(passwords).some(x=>!x||x.length<12)||passwords.owner===passwords.driver)throw Error('Set two distinct passwords of at least 12 characters');
const TOTAL=5250000, WEEKLY_RATE=45000, BIWEEKLY_RATE=WEEKLY_RATE*2, PAYMENT_PERIOD_DAYS=14, TERM_WEEKS=Math.ceil(TOTAL/WEEKLY_RATE);const sessions=new Map(), attempts=new Map();
const query=(sql,...args)=>db.prepare(sql).all(...args);const run=(sql,...args)=>db.prepare(sql).run(...args);const paid=()=>db.prepare("SELECT COALESCE(SUM(amount),0) AS n FROM records WHERE kind='payment' AND status='approved'").get().n;
const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
const body=async req=>{
  if(req.headers['content-length']&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>8e6))throw Error('File too large');
  let a=[],n=0;
  for await(const c of req){n+=c.length;if(n>8e6)throw Error('File too large');a.push(c)}
  if(req.headers['content-type']&&!req.headers['content-type'].toLowerCase().startsWith('application/json'))throw Error('Invalid request');
  return JSON.parse(Buffer.concat(a).toString()||'null');
};
const dateOk=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const server=http.createServer(async(req,res)=>{try{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');let u=new URL(req.url,'http://localhost'),p=u.pathname;let token=(req.headers.cookie||'').match(/(?:^|; )sid=([a-f0-9]+)/)?.[1],session=sessions.get(token);if(session&&session.until<=Date.now()){sessions.delete(token);session=null}let role=session?session.role:null;
if(p==='/favicon.ico'){res.writeHead(204);return res.end()}
if(p==='/api/health'&&req.method==='GET')return send(res,200,{ok:true});
if(p==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(fs.readFileSync(path.join(root,'public','index.html')));return}
if(p==='/app.js'&&req.method==='GET'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(fs.readFileSync(path.join(root,'public','app.js')));return}
if(p==='/api/login'&&req.method==='POST'){let ip=req.socket.remoteAddress, a=attempts.get(ip)||{n:0,until:Date.now()+600000};if(a.until<Date.now())a={n:0,until:Date.now()+600000};if(a.n>=15)return send(res,429,{error:'Try later'});let b=await body(req);if(!b||typeof b!=='object'||!Object.hasOwn(passwords,b.role)||typeof b.password!=='string'||!crypto.timingSafeEqual(crypto.createHash('sha256').update(b.password).digest(),crypto.createHash('sha256').update(passwords[b.role]).digest())){a.n++;attempts.set(ip,a);return send(res,401,{error:'Invalid login'})}attempts.delete(ip);token=crypto.randomBytes(32).toString('hex');sessions.set(token,{role:b.role,until:Date.now()+86400000});res.setHeader('Set-Cookie',`sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${process.env.RENDER?'; Secure':''}`);return send(res,200,{ok:true})}
if(!role)return send(res,401,{error:'Login required'});
if(p==='/api/logout'&&req.method==='POST'){sessions.delete(token);res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(res,200,{ok:true})}
if(p==='/api/data'&&req.method==='GET'){return send(res,200,{role,start:db.prepare("SELECT value FROM config WHERE key='start'").get()?.value||'',total:TOTAL,weeklyRate:WEEKLY_RATE,biweeklyRate:BIWEEKLY_RATE,paymentPeriodDays:PAYMENT_PERIOD_DAYS,termWeeks:TERM_WEEKS,records:query('SELECT id,kind,amount,day,note,status,weeks,attachment IS NOT NULL AS hasFile FROM records ORDER BY day DESC,id DESC')})}
if(p==='/api/start'&&req.method==='POST'&&role==='owner'){let b=await body(req);if(!b||!dateOk(b.start))throw Error('Invalid date');run("INSERT INTO config VALUES('start',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",b.start);return send(res,200,{ok:true})}
if(p==='/api/seed-demo'&&req.method==='POST'&&role==='owner'){
  const dateString=date=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
  const todayString=dateString(new Date()),insert=db.prepare('INSERT INTO records(kind,amount,day,note,status,attachment,mime,weeks) VALUES(?,?,?,?,?,?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  try{
    if(db.prepare("SELECT value FROM config WHERE key='demo_prepaid_pause_seeded'").get()?.value){db.exec('COMMIT');return send(res,200,{ok:true,seeded:false})}
    const alreadySeeded=db.prepare("SELECT value FROM config WHERE key='demo_seeded'").get()?.value;
    const existingRows=query('SELECT note FROM records');
    if(existingRows.some(record=>typeof record.note!=='string'||!record.note.startsWith('[بيانات تجريبية]')))throw Error('Demo seeding requires a demo-only ledger');
    if(!alreadySeeded){
      run("INSERT INTO config VALUES('start',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",'2026-11-02');
      const seed=[['payment',90000,'2026-11-16','[بيانات تجريبية] قسط أول لأسبوعين','approved'],['payment',90000,'2026-11-30','[بيانات تجريبية] قسط ثانٍ لأسبوعين','approved'],['payment',180000,'2026-12-07','[بيانات تجريبية] دفعة مقدمة لتغطية القسط القادم وتوقف أسبوعين','approved'],['payment',90000,'2026-12-14','[بيانات تجريبية] القسط التالي كل أسبوعين','pending'],['maintenance',0,'2026-11-20','[بيانات تجريبية] تغيير زيت وفلاتر','approved'],['leave',0,todayString,'[بيانات تجريبية] توقف مدفوع مسبقاً لأسبوعين يبدأ اليوم','approved',2],['incident',0,'2026-11-03','[بيانات تجريبية] فحص مصباح المحرك','rejected']];
      for(const row of seed)insert.run(row[0],row[1],row[2],row[3],row[4],null,null,row[5]||null);
      run("INSERT INTO config VALUES('demo_seeded','1')");
    }else{
      if(paid()+BIWEEKLY_RATE*2>TOTAL)throw Error('Payment exceeds remaining amount');
      insert.run('payment',BIWEEKLY_RATE*2,todayString,'[بيانات تجريبية] دفعة مقدمة لتغطية القسط القادم وتوقف أسبوعين','approved',null,null,null);
      insert.run('leave',0,todayString,'[بيانات تجريبية] توقف مدفوع مسبقاً لأسبوعين يبدأ اليوم','approved',null,null,2);
    }
    run("INSERT INTO config VALUES('demo_prepaid_pause_seeded','1')");
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error}
  return send(res,200,{ok:true,seeded:true});
}
if(p==='/api/submit'&&req.method==='POST'){let b=await body(req);if(!b||!['payment','maintenance','leave','incident'].includes(b.kind)||!dateOk(b.day)||typeof b.note!=='string'||b.note.length>1500)throw Error('Invalid record');let weeks=b.kind==='leave'?Number(b.weeks):null;if(b.kind==='leave'&&(!Number.isSafeInteger(weeks)||weeks<1||weeks>TERM_WEEKS))throw Error('Invalid leave duration');let amount=b.kind==='payment'?Number(b.amount):0;if(!Number.isSafeInteger(amount)||amount<0||amount>TOTAL||(b.kind==='payment'&&amount===0))throw Error('Invalid amount');let attachment=null,mime=null;if(b.file){if(typeof b.file!=='string')throw Error('Invalid attachment');let m=b.file.match(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/);if(!m)throw Error('Invalid attachment');let decoded;try{decoded=Buffer.from(m[2],'base64');}catch{throw Error('Invalid attachment')}if(decoded.length>5e6||decoded.toString('base64')!==m[2])throw Error('Invalid attachment');mime=m[1];attachment=decoded.toString('base64')}if(b.kind==='payment'&&!attachment&&role!=='owner')throw Error('Payment proof required');let status='pending';run('INSERT INTO records(kind,amount,day,note,status,attachment,mime,weeks) VALUES(?,?,?,?,?,?,?,?)',b.kind,amount,b.day,b.note,status,attachment,mime,weeks);return send(res,200,{ok:true})}
if(p==='/api/review'&&req.method==='POST'&&role==='owner'){let b=await body(req),id=Number(b&&b.id),r=Number.isInteger(id)?db.prepare('SELECT * FROM records WHERE id=?').get(id):null;if(!r||r.status!=='pending'||!['approved','rejected'].includes(b.status))throw Error('Invalid review');if(b.status==='approved'&&r.kind==='payment'&&paid()+r.amount>TOTAL)throw Error('Payment exceeds remaining amount');run('UPDATE records SET status=? WHERE id=?',b.status,r.id);return send(res,200,{ok:true})}
if(p==='/api/delete'&&req.method==='POST'&&role==='owner'){let b=await body(req),id=Number(b&&b.id);if(!Number.isInteger(id)||id<1)throw Error('Invalid record');let result=run('DELETE FROM records WHERE id=?',id);if(result.changes!==1)throw Error('Not found');return send(res,200,{ok:true})}
if(p.startsWith('/api/file/')&&req.method==='GET'){let id=Number(p.split('/').pop());if(!Number.isInteger(id))return send(res,404,{error:'Not found'});let r=db.prepare('SELECT attachment,mime FROM records WHERE id=?').get(id);if(!r?.attachment)return send(res,404,{error:'Not found'});let ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'}[r.mime];if(!ext)return send(res,404,{error:'Not found'});res.writeHead(200,{'Content-Type':r.mime,'Content-Disposition':'attachment; filename="proof.'+ext+'"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(Buffer.from(r.attachment,'base64'))}send(res,403,{error:'Not allowed'})}catch(e){if(!res.headersSent)send(res,400,{error:e.message||'Invalid request'})}});
const port=process.env.PORT||3000;server.on('error',e=>{console.error(e.message);process.exit(1)});server.listen(port,'0.0.0.0',()=>console.log('Drogba tracker listening on http://localhost:'+port));
}
