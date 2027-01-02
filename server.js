// ZENIXORA server: node server.js (Node 18+, tanpa dependency)
// Env: PORT, OWNERS=emailowner1,emailowner2, MAX_USERS, DB
const http=require('http'),fs=require('fs'),cr=require('crypto');
const PORT=process.env.PORT||3000,FILE=process.env.DB||'./astra-db.json',MAXU=+process.env.MAX_USERS||50000;
const OWN=(process.env.OWNERS||'').toLowerCase().split(',').filter(Boolean);
const MK=['img','vid','file','aud'];
let db={users:{},mail:{},tok:{},com:[],dm:{},next:100001};try{db=JSON.parse(fs.readFileSync(FILE))}catch(e){if(fs.existsSync(FILE))console.error('PERINGATAN: berkas data rusak ('+e.message+'), mencoba cadangan');try{db=JSON.parse(fs.readFileSync(FILE+'.tmp'))}catch{}}
const MX=()=>{for(const id in db.users){const u=db.users[id],d=u.data||{};if(!u.pl&&d.plan&&d.plan!=='free')u.pl={id:d.plan,exp:+d.planExp||0}}db.vip=db.vip||{};db.used=db.used||{};db.codes=db.codes||{};const n=Date.now();for(const t in db.tok)if(!db.tok[t].c)db.tok[t].c=n};MX();
const clean=()=>{db.zs=(db.zs||[]).filter(s=>s.exp>Date.now()&&(s.k==='text'||s.k==='link'||s.b));const f=a=>(a||[]).filter(m=>!MK.includes(m.k)||m.b);db.com=f(db.com);for(const k in db.dm)db.dm[k]=f(db.dm[k])};clean();
let dirty=0,lastUp=0,loaded=!process.env.UPSTASH_REDIS_REST_URL;const sv=()=>dirty=1,fast=()=>{dirty=1;lastUp=0};
// Penyimpanan permanen (opsional, gratis): isi env UPSTASH_REDIS_REST_URL dan UPSTASH_REDIS_REST_TOKEN
const RU=process.env.UPSTASH_REDIS_REST_URL,RT=process.env.UPSTASH_REDIS_REST_TOKEN;
const rcmd=a=>(store.cmds++,fetch(RU,{method:'POST',headers:{authorization:'Bearer '+RT,'content-type':'application/json'},body:JSON.stringify(a)}).then(r=>r.json()));
const rpipe=a=>fetch(RU+'/pipeline',{method:'POST',headers:{authorization:'Bearer '+RT,'content-type':'application/json'},body:JSON.stringify(a)}).then(r=>r.json());
const rep=function(k,v){return k==='b'&&MK.includes(this.k)?undefined:v};
/* Data dipecah jadi beberapa kunci kecil (foto profil, background, data sinkron tiap pengguna, chat komunitas, tiap chat pribadi)
   supaya tidak melewati batas ukuran satu permintaan Upstash dan tidak ada data yang hilang saat server restart. */
const HEAVY=['avatar','bg','wall','cls','btj','brn','ch0','ch1','ch2','ch3','prf','cwp'];
/* ===== file video wallpaper: disimpan di disk (hemat RAM), cadangan di Upstash per potongan ===== */
const path=require('path'),WPDIR=path.join(path.dirname(path.resolve(FILE)),'astra-wp'),WPRAW=450000,wpSent={},wpLeg=[];
try{fs.mkdirSync(WPDIR,{recursive:true})}catch{}
const wpPath=f=>path.join(WPDIR,String(f).replace(/[^\w]/g,'')),wpTmp=f=>path.join(WPDIR,'t-'+String(f).replace(/[^\w]/g,''));
const wpUnl=p=>{try{fs.unlinkSync(p)}catch{}};
/* unduh video/gambar dari link ke server (aman: hanya https, tolak alamat internal, maks 30 MB) */
const https=require('https'),dnsP=require('dns').promises,net=require('net');
const privIP=ip=>{if(net.isIPv6(ip)){const l=ip.toLowerCase();if(l==='::1'||l==='::'||/^f[cd]/.test(l)||/^fe[89ab]/.test(l))return true;const m=/^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);return m?privIP(m[1]):false}
 const p=ip.split('.').map(Number);return p[0]===0||p[0]===10||p[0]===127||p[0]>=224||(p[0]===169&&p[1]===254)||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)||(p[0]===100&&p[1]>=64&&p[1]<=127)};
const wpSniff=b=>b.length<12?'':b.slice(4,8).toString()==='ftyp'?'video/mp4':(b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)?'video/webm':(b[0]===0x89&&b.slice(1,4).toString()==='PNG')?'image/png':(b[0]===0xff&&b[1]===0xd8&&b[2]===0xff)?'image/jpeg':b.slice(0,4).toString()==='GIF8'?'image/gif':(b.slice(0,4).toString()==='RIFF'&&b.slice(8,12).toString()==='WEBP')?'image/webp':'';
let wpBusy=0;
async function wpDl(url,id){let u;try{u=new URL(url)}catch{throw new Error('Link tidak valid')}
 for(let hop=0;hop<5;hop++){
  if(u.protocol!=='https:')throw new Error('Link harus https://');if(u.username||u.password)throw new Error('Link tidak valid');
  let ad;try{ad=await dnsP.lookup(u.hostname,{all:true})}catch{throw new Error('Alamat link tidak ditemukan')}
  if(!ad.length||ad.some(x=>privIP(x.address)))throw new Error('Alamat link tidak diizinkan');
  const res=await new Promise((ok,no)=>{const rq=https.get(u,{lookup:(h,o,cb)=>cb(null,ad[0].address,ad[0].family),timeout:20000,headers:{'user-agent':'Mozilla/5.0 (compatible; AstraBot)',accept:'video/*,image/*;q=0.9,*/*;q=0.5'}},ok);rq.on('timeout',()=>rq.destroy(new Error('Server link terlalu lama merespons')));rq.on('error',no)});
  if(res.statusCode>=300&&res.statusCode<400&&res.headers.location){res.resume();try{u=new URL(res.headers.location,u)}catch{throw new Error('Pengalihan link tidak valid')}continue}
  if(res.statusCode!==200){res.resume();throw new Error('Link tidak bisa diunduh (kode '+res.statusCode+')')}
  const cl=+res.headers['content-length']||0;if(cl>WPMAX){res.resume();throw new Error('File di link lebih dari 30 MB')}
  return await new Promise((ok,no)=>{const ws=fs.createWriteStream(wpTmp(id));let n=0,head=Buffer.alloc(0),dead=0;ws.on('error',e=>fail(e));const tm=setTimeout(()=>fail(new Error('Unduhan terlalu lama (maks 90 detik)')),9e4);
   const fail=e=>{if(dead)return;dead=1;clearTimeout(tm);res.destroy();ws.destroy();wpUnl(wpTmp(id));no(e)};
   res.on('data',d=>{if(dead)return;n+=d.length;if(head.length<16)head=Buffer.concat([head,d]).subarray(0,16);if(n>WPMAX)return fail(new Error('File di link lebih dari 30 MB'));if(!ws.write(d)){res.pause();ws.once('drain',()=>res.resume())}});
   res.on('error',fail);res.on('aborted',()=>fail(new Error('Unduhan terputus')));
   res.on('end',()=>{if(dead)return;ws.end(()=>{clearTimeout(tm);const mime=wpSniff(head);if(!n||!mime){wpUnl(wpTmp(id));return no(new Error('Link ini bukan video MP4/WebM/MOV atau gambar PNG/JPG/WebP/GIF'))}ok({n,mime,name:decodeURIComponent((u.pathname.split('/').pop()||'link').slice(0,60))})})})})}
 throw new Error('Terlalu banyak pengalihan link')}
const wpErr=(m,e)=>{store.err='wallpaper '+m+': '+e.message;store.errAt=Date.now();console.error('Upstash wallpaper gagal',m,e.message)};
function shardsOf(d){const sh={},us={};
 for(const id in d.users){const l={...d.users[id]},hv=[];for(const f of HEAVY)if(l[f]){sh['astra-u:'+id+':'+f]=l[f];hv.push(f);delete l[f]}
  if(l.data&&Object.keys(l.data).length){sh['astra-u:'+id+':data']=JSON.stringify(l.data);hv.push('data')}delete l.data;
  if(l.stx&&l.stx.length){sh['astra-u:'+id+':stx']=JSON.stringify(l.stx);hv.push('stx')}delete l.stx;l._h=hv;us[id]=l}
 sh['astra-com']=JSON.stringify(d.com,rep);const dmk=Object.keys(d.dm).filter(k=>(d.dm[k]||[]).length);for(const k of dmk)sh['astra-dm:'+k]=JSON.stringify(d.dm[k],rep);
 {const{pay,wp,wpf,spin,spd,ex,mu,cat,...rest}=d;if(!xtFail&&(ex||mu))sh['astra-ex']=JSON.stringify({ex:ex||null,mu:mu||null});if(!xtFail&&cat)sh['astra-cat']=JSON.stringify(cat);sh['astra-db']=JSON.stringify({...rest,users:us,com:[],dm:{},dmk},rep);const wm={};for(const f in wpSent)if(wpf&&wpf[f])wm[f]=wpSent[f];sh['astra-cfg']=JSON.stringify({prices:d.prices||{},pay:pay||{},pv:d.payv||0,wp:wp||null,wpm:wm,wpl:Object.fromEntries(Object.entries(wpf||{}).map(([f,v])=>[f,{n:v.n,m:v.m,src:v.src||''}])),sp:spin||null,spd:spd||null})}return sh}
const sent={};let needMig=0,busy=0;const store={up:!!process.env.UPSTASH_REDIS_REST_URL,ok:0,err:'',errAt:0,cmds:0,dbKB:0,bootOk:0};
function writeLocal(){const t=JSON.stringify(db,rep);fs.writeFile(FILE+'.tmp',t,e=>!e&&fs.rename(FILE+'.tmp',FILE,()=>{}))}
async function wpPush(){let ok=true;
 while(wpLeg.length){const[f,n]=wpLeg[0];try{const ks=[];for(let i=0;i<n;i++)ks.push(['DEL','astra-wpf:'+f+':'+i]);for(let i=0;i<ks.length;i+=20){const rr=await rpipe(ks.slice(i,i+20));if(!Array.isArray(rr))throw new Error('pipeline gagal')}wpLeg.shift()}catch(e){ok=false;wpErr('hapus lama',e);break}}
 for(const f of Object.keys(wpSent))if(!db.wpf||!db.wpf[f]){const m=wpSent[f];try{for(let i=0;i<m.c;i+=20){const ks=[];for(let j=i;j<Math.min(m.c,i+20);j++)ks.push(['DEL','astra-wpb:'+f+':'+j]);const rr=await rpipe(ks);if(!Array.isArray(rr)||rr.some(x=>x&&x.error))throw new Error('hapus gagal')}delete wpSent[f]}catch(e){ok=false;wpErr('hapus '+f,e)}}
 for(const f in (db.wpf||{})){if(wpSent[f])continue;let fd=null;try{const sz=fs.statSync(wpPath(f)).size,c=Math.ceil(sz/WPRAW),buf=Buffer.alloc(WPRAW);fd=fs.openSync(wpPath(f),'r');
   for(let i=0;i<c;i++){const n=fs.readSync(fd,buf,0,WPRAW,i*WPRAW),r=await rcmd(['SET','astra-wpb:'+f+':'+i,buf.subarray(0,n).toString('base64')]);if(r.error)throw new Error(r.error)}
   fs.closeSync(fd);fd=null;wpSent[f]={c,n:sz,m:db.wpf[f].m}}catch(e){ok=false;if(fd)try{fs.closeSync(fd)}catch{}wpErr('unggah '+f,e)}}
 return ok}
async function pushUp(){if(!RU||!loaded)return true;let ok=true;if(!await wpPush())ok=false;const sh=shardsOf(db);store.dbKB=Math.round((sh['astra-db']||'').length/1024);
 {const w={};for(const id in db.users){const u=db.users[id];if(u.sal!==undefined)w[id]=[u.sal,u.wv||0,(u.stx||[]).slice(0,8)]}const wj=JSON.stringify(w);
  if(sent['astra-wal']!==wj){try{const r=await rcmd(['SET','astra-wal',wj]);if(r.error)throw new Error(r.error);sent['astra-wal']=wj}catch(e){ok=false;{store.err='astra-wal: '+e.message;store.errAt=Date.now();console.error('Upstash gagal astra-wal',e.message)}}}}
 if(!needMig){const m0=sh['astra-db'];if(sent['astra-db']!==m0){try{const r=await rcmd(['SET','astra-db',m0]);if(r.error)throw new Error(r.error);sent['astra-db']=m0}catch(e){ok=false;{store.err='astra-db: '+e.message;store.errAt=Date.now();console.error('Upstash gagal astra-db',e.message)}}}}
 for(const k of Object.keys(sh)){if(k==='astra-db'||sent[k]===sh[k])continue;try{const r=await rcmd(['SET',k,sh[k]]);if(r.error)throw new Error(r.error);sent[k]=sh[k]}catch(e){ok=false;{store.err=k+': '+e.message;store.errAt=Date.now();console.error('Upstash gagal',k,e.message)}}}
 for(const k of Object.keys(sent))if(k!=='astra-wal'&&!(k in sh)){try{await rcmd(['DEL',k]);delete sent[k]}catch(e){}}
 if(needMig&&!ok)return false;
 const m=sh['astra-db'];if(sent['astra-db']!==m){try{const r=await rcmd(['SET','astra-db',m]);if(r.error)throw new Error(r.error);sent['astra-db']=m}catch(e){ok=false;{store.err='astra-db: '+e.message;store.errAt=Date.now();console.error('Upstash gagal astra-db',e.message)}}}
 if(ok){needMig=0;store.ok=Date.now();store.err=''}return ok}
function reconcile(w,src){let n=0;for(const id in w){const u=db.users[id],x=w[id];if(!u||!x)continue;bal(u);if((x[1]||0)>(u.wv||0)){u.sal=Math.max(0,Math.floor(+x[0]||0));u.wv=x[1];if(Array.isArray(x[2])&&x[2].length)u.stx=x[2];n++}}if(n)console.log('Dompet dipulihkan dari '+src+': '+n+' akun');return n}
const wpHave=f=>{try{return fs.statSync(wpPath(f)).size===((db.wpf||{})[f]||{}).n}catch{return false}};
async function wpFetch(f,m){const p=wpPath(f);try{if(fs.statSync(p).size===m.n)return}catch{}
 const tp=wpTmp('r'+f);const fd=fs.openSync(tp,'w');try{for(let i=0;i<m.c;i+=3){let rr,err;for(let t=0;t<4;t++){try{const ks=[];for(let j=i;j<Math.min(m.c,i+3);j++)ks.push(['GET','astra-wpb:'+f+':'+j]);rr=await rpipe(ks);if(!Array.isArray(rr)||rr.some(x=>!x||x.error||x.result==null))throw new Error('wallpaper potongan gagal dimuat');err=null;break}catch(e){err=e;await new Promise(z=>setTimeout(z,600*(t+1)))}}
   if(err)throw err;for(const x of rr)fs.writeSync(fd,Buffer.from(x.result,'base64'))}}catch(e){try{fs.closeSync(fd)}catch{}wpUnl(tp);throw e}
 fs.closeSync(fd);if(fs.statSync(tp).size!==m.n){wpUnl(tp);throw new Error('wallpaper ukuran tidak cocok')}fs.renameSync(tp,p)}
const wpHeal={};
async function wpEnsure(f){const mt=db.wpf&&db.wpf[f];if(!mt)return false;if(wpHave(f))return true;if(wpHeal[f])return false;wpHeal[f]=1;
 try{const m=wpSent[f];if(m&&RU){try{await wpFetch(f,m)}catch(e){wpErr('pulihkan '+f,e)}}
  if(!wpHave(f)&&mt.src){try{const o=await wpDl(mt.src,'h'+f);fs.renameSync(wpTmp('h'+f),wpPath(f));mt.n=o.n;mt.m=o.mime;delete wpSent[f];db.wpv=Date.now();sv();console.log('Wallpaper diunduh ulang dari link sumber',f)}catch(e){wpErr('unduh ulang '+f,e)}}}
 finally{delete wpHeal[f]}return wpHave(f)}
let xtFail=0;async function loadXt(){try{const r=await rcmd(['GET','astra-ex']);if(r.error)throw new Error(r.error);if(r.result){sent['astra-ex']=r.result;const x=JSON.parse(r.result);if(x.ex)db.ex=x.ex;if(x.mu)db.mu=x.mu}const r2=await rcmd(['GET','astra-cat']);if(r2.error)throw new Error(r2.error);if(r2.result){sent['astra-cat']=r2.result;db.cat=JSON.parse(r2.result)}}catch(e){xtFail=1;console.error('loadXt:',e.message)}}
async function loadCfg(){let c=null;try{const rc=await rcmd(['GET','astra-cfg']);if(rc.error)throw new Error(rc.error);if(rc.result){sent['astra-cfg']=rc.result;c=JSON.parse(rc.result)}}catch(e){console.error('loadCfg:',e.message);return}
 if(!c)return;db.pay=c.pay||{};if(c.pv)db.payv=c.pv;if(c.prices&&Object.keys(c.prices).length&&!Object.keys(db.prices||{}).length)db.prices=c.prices;
 if(c.sp)db.spin=c.sp;if(c.spd)db.spd=c.spd;
 if(c.wp){db.wp=c.wp;db.wpf={};
  for(const f in (c.wpl||{})){const l=c.wpl[f];db.wpf[f]={n:l.n,m:l.m,...(l.src?{src:l.src}:{})}}
  for(const f in (c.wpm||{})){const m=c.wpm[f];db.wpf[f]=Object.assign({n:m.n,m:m.m},db.wpf[f]||{});wpSent[f]=m;try{await wpFetch(f,m)}catch(e){wpErr('muat '+f,e)}}
  for(const f in db.wpf)if(!wpHave(f))wpEnsure(f).catch(()=>{});
  for(const f in (c.wpc||{})){if(db.wpf[f])continue;const ks=[];for(let i=0;i<c.wpc[f];i++)ks.push(['GET','astra-wpf:'+f+':'+i]);const rr=await rpipe(ks);if(!Array.isArray(rr)||rr.some(x=>!x||x.error||x.result==null))throw new Error('wallpaper potongan lama gagal dimuat');const mm=/^data:([^;]+);base64,([\s\S]*)$/.exec(rr.map(x=>x.result).join(''));if(!mm)continue;const bf=Buffer.from(mm[2],'base64');fs.writeFileSync(wpPath(f),bf);db.wpf[f]={n:bf.length,m:mm[1]};wpLeg.push([f,c.wpc[f]])}}}
async function loadUp(){const r=await rcmd(['GET','astra-db']);if(r.error||(r.result===undefined))throw new Error(r.error||'respons Upstash tidak valid');if(!r.result)return;const m=JSON.parse(r.result);sent['astra-db']=r.result;
 const legacy=Array.isArray(m.com)&&m.com.length>0||Object.values(m.users||{}).some(u=>u&&(u.avatar||u.bg||u.wall||(u.data&&Object.keys(u.data).length)))||!m.dmk;
 if(legacy){db=m;needMig=1;MX();clean();await loadCfg();await loadXt();try{const rw=await rcmd(['GET','astra-wal']);if(rw.result)reconcile(JSON.parse(rw.result),'Upstash (cadangan)')}catch(e){}return}
 const keys=['astra-com'];for(const id in m.users)for(const f of m.users[id]._h||[])keys.push('astra-u:'+id+':'+f);for(const k of m.dmk||[])keys.push('astra-dm:'+k);
 const vals={};for(let i=0;i<keys.length;i+=20){const ch=keys.slice(i,i+20),rr=await rpipe(ch.map(k=>['GET',k]));if(!Array.isArray(rr)||rr.some(x=>x&&x.error))throw new Error('pipeline Upstash gagal');ch.forEach((k,j)=>{if(rr[j]&&rr[j].result!=null){vals[k]=rr[j].result;sent[k]=rr[j].result}})}
 m.com=vals['astra-com']?JSON.parse(vals['astra-com']):[];m.dm={};for(const k of m.dmk||[])m.dm[k]=vals['astra-dm:'+k]?JSON.parse(vals['astra-dm:'+k]):[];
 for(const id in m.users){const u=m.users[id];for(const f of u._h||[]){const v=vals['astra-u:'+id+':'+f];if(v==null)continue;u[f]=(f==='data'||f==='stx')?JSON.parse(v):v}delete u._h;if(!u.data)u.data={}}
 delete m.dmk;db=m;MX();clean();await loadCfg();await loadXt();try{const rw=await rcmd(['GET','astra-wal']);if(rw.result){sent['astra-wal']=rw.result;reconcile(JSON.parse(rw.result),'Upstash (cadangan)')}}catch(e){}}
let lastLoc=0;setInterval(async()=>{if(!dirty||busy)return;busy=1;try{const n=Date.now(),loc=n-lastLoc>(RU?45000:6000);if(loc){lastLoc=n;writeLocal()}if(RU){if(n-lastUp>12000){dirty=0;lastUp=n;if(!await pushUp())dirty=1}}else if(loc)dirty=0}catch(e){console.error(e.message)}busy=0},2000);
/* token login: buang yang sudah lama dan batasi per akun supaya data tidak membengkak */
function pruneTok(){const n=Date.now(),per={};const ks=Object.keys(db.tok).sort((a,b)=>(db.tok[b].c||0)-(db.tok[a].c||0));let ch=0;for(const t of ks){const k=db.tok[t];per[k.id]=(per[k.id]||0)+1;if(n-(k.c||0)>60*864e5||per[k.id]>8||!db.users[k.id]){delete db.tok[t];ch=1}}if(ch)sv()}
setInterval(pruneTok,36e5);
setInterval(()=>{try{if(!loaded)return;for(const f in(db.wpf||{}))if(!wpHave(f))wpEnsure(f).catch(()=>{})}catch(e){}},12e4);
const ph=(p,s)=>cr.scryptSync(p,s,32).toString('hex');
const J=(r,c,o)=>{r.writeHead(c,{'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization,x-mime','access-control-allow-methods':'GET,POST,OPTIONS'});r.end(JSON.stringify(o))};
const ER=(r,c,e)=>J(r,c,{e});
const flush=()=>{try{fs.writeFileSync(FILE,JSON.stringify(db,rep))}catch{}try{snapLocal('lite','shutdown')}catch{}return RU?Promise.race([(async()=>{walBusy=0;await walPush();await pushUp()})(),new Promise(r=>setTimeout(r,20000))]).catch(()=>{}):Promise.resolve()};
for(const sg of['SIGTERM','SIGINT'])process.on(sg,()=>flush().finally(()=>process.exit(0)));
const hits={};setInterval(()=>{for(const k in hits)delete hits[k]},60000);
const RL=['free','go25','go50','go75','go150','go250','q3','y1','y2','y5'];
/* Akses admin disimpan di server (u.adm), tidak bisa dipalsukan lewat sinkron data. Hanya hash kode yang disimpan di sini. */
const sha=s=>cr.createHash('sha256').update(s).digest('hex'),OWH='c8d8389a2310ceef7fae2fdd36927d583e45b854d42943b5b6e6a07b02729564',VIPH=new Set(["7b153f87a01031daa0c15f626f571de239879eb9def69f6bc90950c1bcca934c", "4bef8465249b0e3c62eebc7364de380231a9357aaeacde3a14e6458d33814709", "52c5d30cb54bb549a4b29e6c1ab0bfa9f19777c23fd28206f6b7445a91b9eae7", "b4cc94adfbb3e091ca801ec1973c7697e51fd9994381300c934e212a42ddf267", "08be2fac21dd2f777d8421f822eedc4d841f7647d07b59491f989f38356c7a1c"]);
const isRoot=u=>OWN.includes(u.email)||u.adm==='root',isAdm=u=>isRoot(u)||u.adm==='vip';
const CODES={"d8dbf41d08a5e515abe450bde3d8a2875c39f133310bb1a266f5c142c7d86e26": "go50", "6d373b785dd8f8e767bfddae418edaf049f55b9dfcbecd25a66f92b40bf8f248": "go50", "bc16722b9b4294814079f54a24771ed0462d499bc3454985482ead29876367cd": "go50", "dab6e225348072ca01fffe18f877745620d743fe93d4015e55d2f4bce10fa115": "go50", "dae021a9b6fe270bfa7b5ee829ce7a613387c6f9c380dc28c219b6ad052f14ab": "go50", "492c69cbdd10b825d4d48e45ba326a83893cc76a449e1dc9f008f27a42d5539b": "go50", "617ac6a6623b7cfc3b1effe300c95546d56926ec0a3fdb32224eec387f833492": "go50", "fc6bf7dc70c294a6d34b744db62ca95ba9317dec5028204b6243c39cf1854006": "go50", "7935ec0ec196da1c57b384ffaeedc9162bca99d7e57013549043494909838a6f": "go50", "03e45e98c3196587defacd8fb275dc11c82a479a48ee4f985eb11789ba36edeb": "go50", "18723216a2d22188bb41519cd20e18a20d80e3a11a439bd8e41254a3e5bbf22b": "go75", "8963558a0704f060a641cc3219fb3703f2962279bab6107746bf151b725388ec": "go75", "5d2d60b35ec700d6605d162a1623a3e6c73df221faa81670352a22615e6c5273": "go75", "5a04817d9edea916d76bcf817825e6ae2eb31277c8782b444e5828aeb017f7da": "go75", "4f86713e670aea6db2382f9dd953fe962f5c7934446627b950d35ca939204704": "go75", "e5a669bb75d4b2013d8470538d622f2624cf03554ebabeb954a7af998c81f5f4": "go75", "aa0a95af8d6fb939db51d395bc52f8a4c4659c95d719a31e276bef836e6ee41a": "go75", "8865ca7a845f1346456e4b19f2998f61a1c34cfd80cdc1d8eb69320ad3e55625": "go75", "ac21d7a89b17f8f9fe04cb8a03ccdcca5d232dc9cae1018ee961052d8907df47": "go75", "982814c50f4f5d7ea417f6a910d126d295488b5fdea9b1330f312fabe2e128b1": "go75", "40b38fadf792c9b5d032f4cff00852b8db4320956fdccb68ad248f6b4126ae3b": "go250", "5a9f13fc6da3b90d73e3447f872b4db4c4486ccea45577847014994b5a3cb967": "go250", "598d8fad1df314aeedcc493a13dd30b245d0277ac7e78591ddb35d32a7fbeee9": "go250", "8093070a3c1a81fc134e4deba59e023582bb6299e99a8bb41be42bb79b69ea3a": "go250", "5b9548c44c0a6b777baffd1c39dab44602524c2f0c6654e2deb990fa77b715fd": "go250", "76bab73d2142a2a38691cedaa2a895735237aa06b09caa3dc07c2b41de838c87": "go250", "05b2dbffe9c523646ff2dc926c1a1a5dbffb12de5ebae1a8560caa9445161cd5": "go250", "7ebbd86746ffd78406f3c39273fd4ce01d7d643fd546c8726cd99fdaf6a7b7e9": "go250", "733750262bd67fced23f310e475f2a2a9922bcec8ce9b6039033b68ae7f606cc": "go250", "29aaa31152c0259e1533bf7228215825d155a2ce37e8949abbc13ae821757e5e": "go250", "2cdb7e160497c072a3cd703c6b5b0d8f3488d26ff3a5a9301f00053e5424168a": "go50", "a0279ffb1e273f0c4513511b4057d6471acca299a2eba0f95dcfcef5e7343411": "go50", "3dfff68f718e9e9ad26c040e72115eff40cbf7960d817d41a564532e8558c258": "go50", "5d65cfb32ca0b6c49858518b66672f14f7272c85d8550af3ff5300da1fb0250a": "go50", "483a915675977b474d38a96a3f477b03a8f032facc7c80dda9f5163bfff8f2de": "go50", "9deb87d9e9ac506bf0b12e9125b66d4850767bbe2507d7ab69095e3e025255b6": "go50", "2074f572c8536d02d525626080df1e437f551c23d1af201d3e6f7664f77a678d": "go50", "b5df279b50e8a5f06b3b385bb645ca586c0801468162e9b919d5af2d48092f78": "go50", "0056773ac449f1c6d1281968fb011a7464a134f47cd3705bdf004c2ac1cafae0": "go50", "5d62cf6cd329e4a6a8fbb30d95ffce48ce6c8176467dc9694ca6d7bd75165580": "go50", "acbadea3158ebf992eadaaa4495de31f0d328993b542685165e863601570edeb": "go50", "026758aa87755cb62b853b841ba830906e17a20d3b8264697ff860fc05e03659": "go50", "3dbebd758204de7b91466918b85f6fab3599eee19cedec60e157f298dc9ab7a8": "go50", "fb4c1d84272063264f5adb586f8e0fa6e407c7734fd303d9db0fa47356fb4521": "go50", "c2d9a23291e7d8bf8daeb4ed59a53474be478fd1a2b4c111c7337e1002a3e2b1": "go50", "b994f224b852606732d6e7d9fc4747dca6102f6293fb06808a0374e149dcad9b": "go75", "7e9b14ba052e96594905be26e97dc86e549d37ab8513867afa0c0d1476308a24": "go75", "6071d3e929d9fa601d4a1386bdd5d1e9b165ab595af679cbd1ac30d0e83113a2": "go75", "b676ee2fca8a1a56d7498291442eb5a4d92fac0f6d3e4a47ff6ed7e5e5a7f6ce": "go75", "c1db06b7864f6f12408675757ca045577dd651659156a80603731f198aee93a0": "go75", "be3d4bbb3d7a25401a40a16f7cb4d6c92ea897aa7a72c161eadafbd66802b20c": "go75", "16f4fb5c1585e56e41cb19abad70290cfd2ee3468b3f2994ad82cea5903e6797": "go75", "3fd7647b154b6742119dbc17b00b3cac4728f9089c4d93fd2ceda81984888b16": "go75", "2fd33705cdce19710a3e68cda1a589027425b35d296e4e35235169b8705cceac": "go75", "9ad94471d63abd62f2f615ae0ebab7b0c38581966dd738d5744a4832f320ac18": "go75", "e22d0c3dfa391e55e38fa9c976a9ceee33a0c606be419336ebfee185a13d24e2": "go75", "6b9fa7f71cf7274e9acff3fed322b2cbb9412aa0df51cbdaaa15dc650d92534c": "go75", "2fac58c1e20df18c32e5bd3b5ccdd91bf8a030811491a32b618992cd94e7e153": "go75", "8d281cf4f0817f7890b1174b89cec2a4437029a31e4adcf0efdbf02d9c9a80e0": "go75", "55262f635f4c60ca4422b10c879f841416e1b974e5461846409355b5544d33ed": "go75", "a898bac1c05254e6356c36fa5ed12797fee022a1797fe8d4d0faccdec943e56d": "go250", "178549e44c96f89b4e7ab14c8768108e6987fca47691265a4d04871436ef7b16": "go250", "677c01486cf1a5e1b0d9e0a336af401106ce0fc7d6b35584ef66652214fcbf6e": "go250", "1ab6503117642a11a591c91259acab1c4380da2faf90eaf1f61c1f849fb89bd5": "go250", "539a73e2d0a76bce42e55600edd34765aebeb62da23e1b914a1afab6d5410cc9": "go250", "a5468f34202a5efb85d5d2baddf74ba5316c295ece2f9f110b28a619a11b8b17": "go250", "06b73fe2791bbf0e698fd98fcaa1f0fb143cd86f13f182e10b3021e8ba919747": "go250", "ab7a57651337a042eba177d139495dc22143cc4320af1d0df85231687da43313": "go250", "a51ab75c5725bbe527780e1a982eca5c8e7c7d067e7910ee11637f48cef4ee79": "go250", "315cf769c906ed235b05a023697e13a17ba4e5f3a0f52f0391dfc80b25783d26": "go250", "7f4cfc6ae6c20883a2def28819d5d16f63fa255ae4cc61297c549b6c7ab57532": "go250", "fec7a3d4a4978bc683001f68d0daf0a7497e9a0a5747e53d844e5727be9dab2f": "go250", "fc50fba832c16938748bada80eb382a59e55e3b883d0200f2978c0fbfa5ee7af": "go250", "d3e7918d4ecf80a295a49ce3ecae30ce31b447d2846a67f154ff43a7038c5803": "go250", "93469b0fe09702f5db6b130a999594eea9d05b4847aafe0e901e19306e467031": "go250", "2dc1893eefd1a8ae9acfedc62f5145231d06b7718a0aba84aaba3ad28204ae0d": "go250", "d2c688ce682492c93c0dba353d2066ab4e0f16636e9d5d79ccd4194b919c941b": "go250", "f322c17a8699b18a28a7d96fa32ae257526ad10ecb756d4fbd00a377e5403b4d": "go250", "770ffd439420d5367133c0e908c9cfb91802bee408a9634dc51287bba4b64c2b": "go250", "2d1d7cb50a22870b95955197f37b1b2cb086fefc66cda190438ca66d45762df1": "go250"},SCODES={"38e7b95986dd5f48299e8f627100f8d06e426b797e5e8465784307e24dce5878": {"a": 10000}, "0a74b19ffdfd0af5221f66c8ed189706da8362c651101bd0f63838ca9fb9cecc": {"a": 15000}, "a6294cd9d1404660b9a5d0461adce49387ba037456d142e22a9f89b2317ccbdc": {"a": 10000}, "73c52080ab2f95e2e6d7848cfbc10a60f4ae9bba05a88c29aaec9bc5d3b0dd3d": {"a": 5000}, "72dfb0c46997beb4a8fa1cca06f0099e1ad1841e4aeefc0d364da108f7213948": {"a": 10000}, "04c24ea478daa4ceee757fd281802ba08c608010c2d8599ed11b2ea3c4ac149b": {"a": 15000}, "22a44910617ceb1e08fb37bb326559d025ba5841eec156e3931ad4662a58c9b6": {"a": 10000}, "3ea4c67900f6c78c03ae07e55551f1a06f9d7d379eb924f787521d4f6844c786": {"a": 5000}, "8338ff2ba0fd9bb467cb876d0b7272c39c51e8c6de2b748c830d1e16f9967dd4": {"a": 10000}, "a8fa042be88575ddc447fc5f730874adb0d3cb07de458c39e71cbea420af9d1d": {"a": 15000}, "fb8be25942fcd5210a356903b90a9ddd51ae71e03567586d848599d99fef24af": {"a": 10000}, "a2059dd3bae8c77987241ec89ed07990f0ff681d6c2342b2ee8c90f20806ddf0": {"a": 5000}, "1634aab6aee2b2df660508ffb06b48d25f4a6117b335bf1b5a81759f259dc635": {"a": 50000}, "925b22a1663c8a24664346dcaf913c6d62e9d9d7afaadec6553131588a6503f0": {"a": 15000}, "02ff6264f7ec6c0c01c1b662470d6918e3d7bdb6d415c2966baec30968b6f2ea": {"a": 10000}, "e9c7958c363f6f5852284ef671e867d6883def569d6e6a21bfe33fba0c66deb6": {"a": 5000}, "29d231547403dd4ea78f12501e518fff3866dd1328c71988063b1daf9ec1fc30": {"a": 10000}, "cbec8e37e9774eea5a83817a068ffd44b9308c37c6c5871679b34793f6abe118": {"a": 15000}, "749dbde2fe7ff52838aab907aad16607af6f17052bc229fce89972af0fba016b": {"a": 10000}, "3b28710d5c7ff8cedbe97fda8b4f984e6ae97f6da53a79d82e844918ee75e75a": {"a": 5000}, "1c4607323397cd48ced66eecbd6136a2850c58fde0a33823a1bfe43eb2c38bfa": {"a": 10000}, "b8240cfd29b866401b4630ab7635f272cc807e82933f33f17ebc4cec6b7c5720": {"a": 15000}, "6639dd5124157a9bc1269f7372bbdb6e9d4c2c372916eeed4f1ffd28cbb83c56": {"a": 10000}, "ad8e4a38456a5dfc1af2abc6d0eb7e6cc302235c26799d21893d7503da1a0f02": {"a": 5000}, "037b4eed39a736ca1de23b5e03123f37d6b5a6974d3af1a823a1329852c3902d": {"a": 10000}, "ac607d3405a8c35df99a1288a5d6b78bdc40198c72985c0ba6e290febc7fb3ee": {"a": 15000}, "ed1563caa1253f98ec357be75a51c2e83c221abcb851c620f9c65d3fa84c5c4d": {"a": 10000}, "284b17d730e48c1edeb1f6647ae774a1a8e35842ae5cb66c485dce7cccad6a46": {"a": 5000}, "b8a5a9e91fa12c2830cb5d5a3453de27203c4f8c6f348287fe5bed68d61aa4a7": {"a": 10000}, "a36c42c19444f8efa14a697e34f72a4bec6777bb58d7273f2ed1496fd442bbeb": {"a": 15000}, "f200f94f07da8208bb1f48ec119365aad4ad73dca029a6c0e95cd77295a296a5": {"a": 10000}, "98f0e2ab361d0c0540b8e667bf04239747648207da9fc8a20e4d04e73fbb9a9a": {"a": 5000}, "656334f99d2e546c474697bc65f256741758f995a999d8ee982e4e04e34ab7e9": {"a": 10000}, "d98306fb807e670a47ed0eee51fcb1a215eeb4da5f4ee87616632a1b02e33333": {"a": 15000}, "1ef7be2ca1d248cc06faef0659146d60d563d4c51aa067f598d366f1c16a7c69": {"a": 10000}, "52e48f19ac956be5eb3826c6ed1fd04734d41cd4f76025923afbc6bb7bf5801f": {"a": 5000}, "fed85361c6847ef3d6ffb4aef728800d68db60a93a9aa3fd5f9848169b3d3343": {"a": 10000}, "534988db46a5a30ddbd89f7392d92abf4e9aee1c854a904d78f060e2fce7ed3d": {"a": 15000}, "1e2f221c1add787fd1441bc9ff5625ce8a94266a3b100418fbe77d10feb230f1": {"a": 10000}, "9313cf1b54f2b45a3412ab0e8cef01e5cce273fdff2210689c835536f9cc0003": {"a": 5000}, "0526dbb6481242b7ddbcfa1201fbd4ee47aa04cae9f64e15af8e1dda5cd88308": {"a": 10000}, "2f3b7501a675d624a6b09bd0c5e971098df1a91aea0fe330c3f86cb9bb7a0bf8": {"a": 15000}, "38ea90c159120012277257925ce294e3864b4be820689fac96fe9c256c6ffb56": {"a": 10000}, "9e3cfc8c0d47c054b0b8d54ad740ae399eea8dfad2bd01bbfde7d82920db6edc": {"a": 5000}, "e64bf9df484c93831cef879bf9711f2114177602019c736506bd2684cec77d38": {"a": 10000}, "eb623cd85e1f6f53ab8459d9d0819c484f184ce032b2cddba045a8cb14b31cd8": {"a": 15000}, "f30913e3c437e8e0e6b174e25f5d78a36aca827f3643b4ba4ec3a1bbb7638233": {"a": 10000}, "432abdddfdedec23d415ec305b351a18e680a1c38a9d1b514ed3ed4d14e82088": {"a": 5000}, "d9528d9fd8f2ca06c3362f1e3cf257c718f70e815983f921f76cf85414552aad": {"a": 10000}, "7b153f87a01031daa0c15f626f571de239879eb9def69f6bc90950c1bcca934c": {"a": 200000, "u": 1}, "4bef8465249b0e3c62eebc7364de380231a9357aaeacde3a14e6458d33814709": {"a": 200000, "u": 1}, "52c5d30cb54bb549a4b29e6c1ab0bfa9f19777c23fd28206f6b7445a91b9eae7": {"a": 200000, "u": 1}, "b4cc94adfbb3e091ca801ec1973c7697e51fd9994381300c934e212a42ddf267": {"a": 200000, "u": 1}, "08be2fac21dd2f777d8421f822eedc4d841f7647d07b59491f989f38356c7a1c": {"a": 200000, "u": 1}};
/* verifikasi 2 langkah untuk kode owner utama (hanya hash yang disimpan) */
const H2P='853bef6e71d14d253816305cbf60f05ffb2f24a83c58340a3d6699b94791619e',H2F='1243dec314688caee290d019965530cdf3fbba5d02c4d5908a2f4b0dda53d98c';
const chal={};setInterval(()=>{const n=Date.now();for(const k in chal)if(chal[k].exp<n)delete chal[k]},60000);
/* saldo disimpan di server (tidak bisa disuntik dari aplikasi) */
const bal=u=>{if(u.sal===undefined){const d=u.data||{};u.sal=Math.max(0,Math.floor(+d.saldo||0));u.stx=Array.isArray(d.tx)?d.tx.slice(0,100):[]}return u.sal};
const addTx=(u,amount,note,ref)=>{bal(u);u.wv=(u.wv||0)+1;fast();try{jrn(u,amount,note)}catch{}(db.glog=db.glog||[]).unshift({t:Date.now(),u:u.name,id:u.id,a:amount,n:String(note||'').slice(0,70)});if(db.glog.length>150)db.glog.length=150;u.stx=[{t:Date.now(),amount,note,ref},...(u.stx||[])].slice(0,100)};
const credit=(u,a,note,ref)=>{u.sal=bal(u)+a;addTx(u,a,note,ref)};
/* ===== v18: jalur cepat saldo (terpisah dari unggahan besar) + bukti saldo bertanda tangan ===== */
let walBusy=0;
async function walPush(){if(!RU||!loaded||walBusy)return;walBusy=1;try{const w={};for(const id in db.users){const u=db.users[id];if(u.sal!==undefined)w[id]=[u.sal,u.wv||0,(u.stx||[]).slice(0,8)]}const wj=JSON.stringify(w);
  if(sent['astra-wal']!==wj){const r=await rcmd(['SET','astra-wal',wj]);if(r.error)throw new Error(r.error);sent['astra-wal']=wj;store.walOk=Date.now()}
  if(jq.length){const L=jq.splice(0,200);try{const rr=await rpipe([['LPUSH','astra-jrn',...L],['LTRIM','astra-jrn',0,4999]]);if(!Array.isArray(rr)||rr.some(x=>x&&x.error))throw new Error('jurnal cloud gagal')}catch(e){jq.unshift(...L);throw e}}
  store.walErr=''}catch(e){store.walErr=e.message;store.errAt=Date.now();console.error('walPush',e.message)}finally{walBusy=0}}
setInterval(walPush,1500);
const WS=process.env.WALLET_SECRET||process.env.UPSTASH_REDIS_REST_TOKEN||'';
const epoch=()=>db.epoch||(db.epoch=cr.randomBytes(6).toString('hex'),dirty=1,db.epoch);
const rcMk=u=>{if(!WS||!loaded)return undefined;try{const p=b64u(JSON.stringify({e:cr.createHash('sha256').update(String(u.email)).digest('hex').slice(0,24),s:bal(u),w:u.wv||0,g:epoch(),t:Date.now()}));return p+'.'+cr.createHmac('sha256',WS).update(p).digest('base64url')}catch{return undefined}};
const rcVer=t=>{try{const[p,m]=String(t||'').split('.');if(!p||!m)return null;const ok=cr.createHmac('sha256',WS).update(p).digest('base64url');if(m.length!==ok.length||!cr.timingSafeEqual(Buffer.from(m),Buffer.from(ok)))return null;return JSON.parse(Buffer.from(p,'base64url').toString())}catch{return null}};
/* ===== CADANGAN BERLAPIS: jurnal saldo, snapshot lokal, snapshot Upstash, pemulihan otomatis ===== */
const zl=require('zlib'),BKD=path.join(path.dirname(path.resolve(FILE)),'astra-backups'),JRN=path.join(BKD,'ledger.log');
try{fs.mkdirSync(BKD,{recursive:true})}catch{}
const BK={hash:'',chash:'',t:{lite:0,full:0,cloud:0},cerr:'',cn:0,boot:{add:0,upd:0,src:''}};
const jq=[];const jrn=(u,a,n)=>{try{const o={t:Date.now(),id:u.id,a,b:u.sal,wv:u.wv,n:String(n||'').slice(0,60)};fs.appendFile(JRN,JSON.stringify(o)+'\n',()=>{});if(process.env.UPSTASH_REDIS_REST_URL){jq.push(JSON.stringify(o));if(jq.length>400)jq.splice(0,jq.length-400)}}catch{}};
const stampOf=t=>new Date(t+7*36e5).toISOString().slice(0,16).replace(/[-:]/g,'').replace('T','-');
const ledgerOf=()=>{const w={};for(const id in db.users){const u=db.users[id];if(u.sal!==undefined)w[id]=[u.sal,u.wv||0]}return w};
const snapBody=lite=>{const us={};for(const id in db.users){const x={...db.users[id]};for(const f of HEAVY)delete x[f];if(lite){delete x.data;if(x.stx)x.stx=x.stx.slice(0,20)}us[id]=x}return{v:1,t:Date.now(),lite:!!lite,users:us,mail:db.mail,codes:db.codes,used:db.used,vip:db.vip,prices:db.prices||{},pay:db.pay||{},words:db.words||[],next:db.next,fx:db.fx||null,dly:db.dly||null}};
const bkFiles=kind=>{try{return fs.readdirSync(BKD).filter(f=>f.startsWith(kind+'-')&&f.endsWith('.json.gz')).sort().reverse().map(f=>{const st=fs.statSync(path.join(BKD,f));return{f,sz:st.size,t:st.mtimeMs}})}catch{return[]}};
const bkPrune=(kind,keep)=>{const L=bkFiles(kind),seen=new Set();L.forEach((x,i)=>{if(i<keep)return;const d=x.f.slice(kind.length+1,kind.length+9);if(!seen.has(d)&&seen.size<14){seen.add(d);return}try{fs.unlinkSync(path.join(BKD,x.f))}catch{}})};
const snapLocal=(kind,why)=>{try{const body=snapBody(kind==='lite');body.why=why||'otomatis';const buf=zl.gzipSync(JSON.stringify(body));const f=kind+'-'+stampOf(Date.now())+(why&&why!=='otomatis'?'-m':'')+'.json.gz';fs.writeFileSync(path.join(BKD,f+'.tmp'),buf);fs.renameSync(path.join(BKD,f+'.tmp'),path.join(BKD,f));BK.t[kind]=Date.now();bkPrune(kind,kind==='lite'?48:24);try{if(fs.statSync(JRN).size>6e6)fs.renameSync(JRN,path.join(BKD,'ledger.old.log'))}catch{}return f}catch(e){console.error('snapshot lokal gagal',e.message);return null}};
const cloudIdx=async()=>{try{const r=await rcmd(['GET','astra-bk:idx']);return r&&r.result?JSON.parse(r.result):{list:[],n:0}}catch{return{list:[],n:0}}};
const snapCloud=async(why,daily)=>{if(!RU||!loaded)return{ok:0,e:'Upstash belum diatur'};try{const body=snapBody(true);body.why=why||'otomatis';const b64=zl.gzipSync(JSON.stringify(body)).toString('base64');if(b64.length>9e5)throw new Error('cadangan terlalu besar untuk Upstash gratis ('+Math.round(b64.length/1024)+' KB)');
  const ix=await cloudIdx(),n=ix.n||0,k='astra-bk:s'+(n%8),r=await rcmd(['SET',k,b64]);if(r.error)throw new Error(r.error);let tot=0,cnt=0;for(const id in db.users){tot+=db.users[id].sal||0;cnt++}
  const ent={k,t:Date.now(),why:why||'otomatis',sz:Math.round(b64.length/1024),acc:cnt,sum:tot};ix.list=[ent,...(ix.list||[]).filter(x=>x.k!==k)].slice(0,16);ix.n=n+1;
  if(daily){const dk='astra-bk:d'+new Date(Date.now()+7*36e5).getUTCDay(),r2=await rcmd(['SET',dk,b64]);if(!r2.error){ix.list=[{...ent,k:dk,why:'harian'},...ix.list.filter(x=>x.k!==dk)].slice(0,16)}}
  const r3=await rcmd(['SET','astra-bk:idx',JSON.stringify(ix)]);if(r3.error)throw new Error(r3.error);BK.t.cloud=Date.now();BK.cerr='';BK.cn++;return{ok:1,ent}}catch(e){BK.cerr=e.message;return{ok:0,e:e.message}}};
const readSnapLocal=f=>{if(!/^[a-z]+-[0-9-]+(-m)?\.json\.gz$/.test(f))throw new Error('nama berkas tidak valid');return JSON.parse(zl.gunzipSync(fs.readFileSync(path.join(BKD,f))))};
const readSnapCloud=async k=>{if(!/^astra-bk:[sd]\d$/.test(k))throw new Error('kunci tidak valid');const r=await rcmd(['GET',k]);if(!r||!r.result)throw new Error('cadangan cloud kosong');return JSON.parse(zl.gunzipSync(Buffer.from(r.result,'base64')))};
/* gabungkan snapshot ke data hidup: tidak pernah menurunkan saldo kecuali force */
const mergeSnap=(d,force,onlyWallet)=>{let add=0,upd=0,pl=0;const now=Date.now();
 for(const id in d.users){const bu=d.users[id];if(!bu||!bu.email||!bu.ph||!bu.salt)continue;const cu=db.users[id];
  if(!cu){if(onlyWallet)continue;if(db.mail[bu.email]&&db.mail[bu.email]!==id)continue;db.users[id]={...bu,avatar:'',bg:'',wall:''};db.mail[bu.email]=id;add++;continue}
  bal(cu);const bs=Math.max(0,Math.floor(+bu.sal||0));if(force?bs!==cu.sal:((bu.wv||0)>(cu.wv||0)||(!(cu.wv)&&cu.sal===0&&bs>0))){cu.sal=bs;cu.wv=Math.max(cu.wv||0,bu.wv||0)+1;if(Array.isArray(bu.stx)&&bu.stx.length)cu.stx=bu.stx;upd++}
  if(!onlyWallet&&bu.data&&(!cu.data||!Object.keys(cu.data).length))cu.data=bu.data;
  if(!onlyWallet&&bu.pl&&bu.pl.exp>now&&(!cu.pl||!cu.pl.id||cu.pl.id==='free')){cu.pl=bu.pl;pl++}}
 if(!onlyWallet){for(const k in(d.codes||{}))if(!db.codes[k])db.codes[k]=d.codes[k];for(const k in(d.used||{}))if(!db.used[k])db.used[k]=d.used[k];
  if(d.prices&&(force||!Object.keys(db.prices||{}).length))db.prices=d.prices;if(d.pay&&(force||!Object.keys(db.pay||{}).length)){db.pay=d.pay;db.payv=Date.now()}
  if(d.fx&&!db.fx)db.fx=d.fx;if(d.dly&&!db.dly)db.dly=d.dly;if(Array.isArray(d.words)&&!(db.words||[]).length)db.words=d.words;db.next=Math.max(db.next,+d.next||0)}
 if(add||upd||pl){fast();sv()}return{add,upd,pl}};
/* pemulihan otomatis saat server menyala: ambil snapshot terbaru (lokal + cloud) lalu gabungkan tanpa menurunkan saldo */
async function autoRecover(){let add=0,upd=0,src=[];
 try{const f=bkFiles('lite')[0]||bkFiles('full')[0];if(f){const r=mergeSnap(readSnapLocal(f.f),false,false);add+=r.add;upd+=r.upd;if(r.add||r.upd)src.push('lokal '+f.f)}}catch(e){console.error('autoRecover lokal',e.message)}
 if(RU)try{const ix=await cloudIdx(),e=(ix.list||[])[0];if(e){const r=mergeSnap(await readSnapCloud(e.k),false,false);add+=r.add;upd+=r.upd;if(r.add||r.upd)src.push('cloud '+e.k)}}catch(e){console.error('autoRecover cloud',e.message)}
 BK.boot={add,upd,src:src.join(', '),t:Date.now()};if(add||upd)console.log('PEMULIHAN OTOMATIS: '+add+' akun dikembalikan, '+upd+' saldo dipulihkan dari '+src.join(', '))}
setInterval(async()=>{try{if(!loaded)return;const h=cr.createHash('sha1').update(JSON.stringify(ledgerOf())).digest('hex'),n=Date.now();
 if(h!==BK.hash&&n-BK.t.lite>6e5){BK.hash=h;snapLocal('lite')}
 if(n-BK.t.full>36e5&&h!==BK.fh){BK.fh=h;snapLocal('full')}
 if(RU&&h!==BK.chash&&n-BK.t.cloud>18e5){const r=await snapCloud('otomatis',new Date(n+7*36e5).getUTCHours()===3);if(r.ok)BK.chash=h}}catch(e){console.error('bk tick',e.message)}},60000);
const snapNow=async why=>{const a=snapLocal('lite',why),b=snapLocal('full',why),c=await snapCloud(why,false);return{lite:a,full:b,cloud:c}};
const jrnRead=(id,lim)=>{try{const st=fs.statSync(JRN),len=Math.min(st.size,3e6),fd=fs.openSync(JRN,'r'),buf=Buffer.alloc(len);fs.readSync(fd,buf,0,len,st.size-len);fs.closeSync(fd);const out=[];for(const ln of buf.toString('utf8').split('\n').reverse()){if(!ln)continue;try{const o=JSON.parse(ln);if(!id||o.id===id)out.push(o)}catch{}if(out.length>=lim)break}return out}catch{return[]}};

const planOf=u=>{const p=u.pl;if(p)return(!p.exp||p.exp>Date.now())?p.id:'free';return(u.data||{}).plan||'free'};
const pexpOf=u=>{const p=u.pl;if(p)return(!p.exp||p.exp>Date.now())?(p.exp||0):0;return(u.data||{}).planExp||0};
const setPl=(u,id,days,ext)=>{const n=Date.now();if(id==='free'){u.pl={id:'free',exp:0};return}const same=ext&&u.pl&&u.pl.id===id&&u.pl.exp&&u.pl.exp>n;u.pl={id,exp:days?(same?u.pl.exp:n)+days*864e5:0}};
const plInfo=u=>({id:planOf(u),exp:pexpOf(u)});
const dat=u=>({...(u.data||{}),saldo:bal(u),tx:u.stx||[],plan:planOf(u),planExp:pexpOf(u)});
const nc=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,''),fmt=s=>(nc(s).match(/.{1,4}/g)||[]).join('-');
const seen={};
const isOn=id=>seen[id]&&Date.now()-seen[id]<120000||[...clients].some(c=>c.u.id===id);

const pub=u=>({id:u.id,name:u.name,avatar:u.avatar,status:u.status,role:isRoot(u)?'root':isAdm(u)?'owner':RL.includes(planOf(u))?planOf(u):'free',av:u.avatar?(u.avt||1):0,...(u.cs&&u.cs.eq&&csView(u)?{cs:csView(u)}:{})});
/* ===== KEAMANAN AKUN: passkey (WebAuthn), kode/QR masuk, 2FA TOTP, perangkat ===== */
const s256=x=>cr.createHash('sha256').update(x).digest(),b64u=b=>Buffer.from(b).toString('base64url'),unb64u=s=>Buffer.from(String(s||''),'base64url');
const cborDec=buf=>{let o=0;const rd=()=>{const ib=buf[o++],mt=ib>>5,ai=ib&31;let n;if(ai<24)n=ai;else if(ai===24)n=buf[o++];else if(ai===25){n=buf.readUInt16BE(o);o+=2}else if(ai===26){n=buf.readUInt32BE(o);o+=4}else if(ai===27){n=Number(buf.readBigUInt64BE(o));o+=8}else throw new Error('cbor');
 if(mt===0)return n;if(mt===1)return -1-n;if(mt===2){const v=buf.subarray(o,o+n);o+=n;return v}if(mt===3){const v=buf.toString('utf8',o,o+n);o+=n;return v}
 if(mt===4){const a=[];for(let i=0;i<n;i++)a.push(rd());return a}if(mt===5){const m=new Map();for(let i=0;i<n;i++){const k=rd();m.set(k,rd())}return m}if(mt===7)return ai===20?false:ai===21?true:null;throw new Error('cbor tipe')};return rd()};
const PKC=new Map();setInterval(()=>{const n=Date.now();for(const[k,v]of PKC)if(n-v.t>3e5)PKC.delete(k)},60000);
const ipOf=q=>String(q.headers['x-forwarded-for']||'').split(',')[0].trim()||q.socket.remoteAddress||'',orgU=q=>{try{return new URL(q.headers.origin)}catch{return null}},hostOf=q=>{const o=orgU(q);return o?o.host:String(q.headers['x-forwarded-host']||q.headers.host||'localhost').split(',')[0].trim()},rpOf=q=>hostOf(q).replace(/:\d+$/,'').replace(/^\[|\]$/g,'');
const maskIp=ip=>String(ip).replace(/^::ffff:/,'').replace(/(\d+\.\d+)\.\d+\.\d+$/,'$1.•.•').replace(/(:[0-9a-f]*){3}$/i,':•:•:•');
const devOf=q=>{const ua=String(q.headers['user-agent']||''),os=/Android/i.test(ua)?'Android':/iPhone|iPad|iPod/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Mac OS X|Macintosh/i.test(ua)?'macOS':/Linux|X11/i.test(ua)?'Linux':'Perangkat',br=/SamsungBrowser/i.test(ua)?'Samsung Internet':/Edg\//i.test(ua)?'Edge':/OPR\/|Opera/i.test(ua)?'Opera':/Firefox/i.test(ua)?'Firefox':/Chrome|CriOS/i.test(ua)?'Chrome':/Safari/i.test(ua)?'Safari':'Browser';return br+' di '+os};
const mkTok=(u,q,m)=>{const t=cr.randomBytes(24).toString('hex'),d=devOf(q),ip=ipOf(q),n=Date.now();db.tok[t]={id:u.id,ep:u.ep,c:n,ls:n,d,ip,m};const lg=u.lg||(u.lg=[]);lg.unshift({t:n,m,d,ip:maskIp(ip)});if(lg.length>20)lg.length=20;
 const dv=u.dv||(u.dv=[]);if(dv.length&&!dv.includes(d)){(u.inb=u.inb||[]).push({t:n,x:'🔐 Login baru dari '+d+' ('+({password:'password',passkey:'passkey',qr:'kode QR'}[m]||m)+'). Bukan kamu? Buka Keamanan Akun lalu keluarkan perangkat itu.'});if(u.inb.length>20)u.inb.shift()}if(!dv.includes(d)){dv.push(d);if(dv.length>12)dv.shift()}return t};
const SECF=()=>db.sec||(db.sec={qr:1,pk:1,maxq:1440});
/* WebAuthn */
const pkOrigin=(o,rp)=>{try{const u=new URL(o);return u.hostname===rp&&(u.protocol==='https:'||rp==='localhost'||rp==='127.0.0.1')}catch{return false}};
const pkClient=(b64,type,rp)=>{const cd=JSON.parse(unb64u(b64).toString('utf8'));if(cd.type!==type)throw new Error('Jenis permintaan passkey salah');const c=PKC.get(cd.challenge);if(!c||c.k!==type)throw new Error('Tantangan passkey kedaluwarsa, coba lagi');PKC.delete(cd.challenge);if(!pkOrigin(cd.origin,rp))throw new Error('Asal situs tidak cocok dengan passkey');return{c,cd,raw:unb64u(b64)}};
const pkAuth=ad=>{if(ad.length<37)throw new Error('authData rusak');const o={rp:ad.subarray(0,32),fl:ad[32],cnt:ad.readUInt32BE(33)};if(o.fl&0x40){const il=ad.readUInt16BE(53);o.aa=ad.subarray(37,53);o.id=ad.subarray(55,55+il);o.pk=cborDec(ad.subarray(55+il))}return o};
const pkKey=m=>{const kty=m.get(1),alg=m.get(3);let jwk;if(kty===2&&alg===-7){if(m.get(-1)!==1)throw new Error('Kurva passkey tidak didukung');jwk={kty:'EC',crv:'P-256',x:b64u(m.get(-2)),y:b64u(m.get(-3))}}else if(kty===3&&alg===-257)jwk={kty:'RSA',n:b64u(m.get(-1)),e:b64u(m.get(-2))};else if(kty===1&&alg===-8)jwk={kty:'OKP',crv:'Ed25519',x:b64u(m.get(-2))};else throw new Error('Jenis kunci passkey belum didukung');
 return{alg,spki:cr.createPublicKey({key:jwk,format:'jwk'}).export({type:'spki',format:'der'}).toString('base64')}};
const pkVerify=(pk,data,sig)=>{const key=cr.createPublicKey({key:Buffer.from(pk.pub,'base64'),format:'der',type:'spki'});return pk.alg===-8?cr.verify(null,data,key,sig):cr.verify('sha256',data,key,sig)};
const pkChal=(k,uid)=>{const ch=b64u(cr.randomBytes(32));PKC.set(ch,{t:Date.now(),k,uid});return ch};
/* TOTP */
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',b32e=buf=>{let bits=0,val=0,o='';for(const x of buf){val=(val<<8)|x;bits+=8;while(bits>=5){o+=B32[(val>>>(bits-5))&31];bits-=5}}if(bits>0)o+=B32[(val<<(5-bits))&31];return o},b32d=s=>{let bits=0,val=0;const o=[];for(const ch of String(s).toUpperCase().replace(/[^A-Z2-7]/g,'')){val=(val<<5)|B32.indexOf(ch);bits+=5;if(bits>=8){o.push((val>>>(bits-8))&255);bits-=8}}return Buffer.from(o)};
const totpAt=(sec,c)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(c));const h=cr.createHmac('sha1',b32d(sec)).update(b).digest(),o=h[19]&15;return String((((h[o]&0x7f)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])%1e6).padStart(6,'0')};
const t2chk=(u,code,sec)=>{const c0=Math.floor(Date.now()/3e4),s=sec||(u.t2&&u.t2.s);if(!/^\d{6}$/.test(code)||!s)return false;for(const d of[0,-1,1]){const c=c0+d;if(totpAt(s,c)===code&&(sec||c>(u.t2.lc||0))){if(!sec)u.t2.lc=c;return true}}return false};
const t2bk=(u,code)=>{const h=cr.createHash('sha256').update(String(code).toUpperCase().replace(/[^A-Z0-9]/g,'')).digest('hex'),i=((u.t2||{}).bk||[]).indexOf(h);if(i<0)return false;u.t2.bk.splice(i,1);return true};
const QA='ABCDEFGHJKMNPQRSTUVWXYZ23456789',qNorm=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^ASTRA/,'').slice(0,12),qHash=s=>cr.createHash('sha256').update('qr:'+s).digest('hex');
const qGen=()=>{let s='';const b=cr.randomBytes(12);for(let i=0;i<12;i++)s+=QA[b[i]%QA.length];return s};
/* ===== v14: Google, Brankas, Kuis, Turnamen, Jadwal Event ===== */
const X14=()=>{const c=db.x14||(db.x14={});
 const GDEF=process.env.GOOGLE_CLIENT_ID||'599142068877-cp9nucnn4q34t650maq9sskm0b946grv.apps.googleusercontent.com';
 if(!c.g)c.g={on:1,cid:GDEF};
 if(!c.g.cid&&c.g.on!==0)c.g.cid=GDEF;
 if(!c.v)c.v={on:1,max:5000000,pen:10,t:[{d:7,p:1},{d:30,p:5},{d:90,p:18}]};
 if(!c.q)c.q={on:1,n:5,r:500,b:1000,bank:[]};
 if(!c.t)c.t={on:1,p:[20000,10000,5000],paid:'',last:null};
 if(!Array.isArray(c.s))c.s=[];return c};
const GTI=()=>process.env.GTOKENINFO||'https://oauth2.googleapis.com/tokeninfo';
async function gVerify(idt){const cf=X14().g;if(!cf.on||!cf.cid)throw new Error('Login Google belum diaktifkan oleh Owner');
 const r=await fetch(GTI()+'?id_token='+encodeURIComponent(String(idt||'').slice(0,4000)),{signal:AbortSignal.timeout(9000)});if(!r.ok)throw new Error('Akun Google tidak dapat diverifikasi. Coba lagi.');const o=await r.json();
 if(o.aud!==cf.cid)throw new Error('Token Google bukan untuk aplikasi ini');if(!(o.iss==='accounts.google.com'||o.iss==='https://accounts.google.com'))throw new Error('Penerbit token tidak valid');
 if(String(o.email_verified)!=='true')throw new Error('Email Google belum terverifikasi');if(!(+o.exp*1000>Date.now()))throw new Error('Token Google kedaluwarsa, ulangi');if(!/^\S+@\S+\.\S+$/.test(o.email||''))throw new Error('Email Google tidak valid');return o}
const QBANK=[['Ibu kota Indonesia saat ini adalah...',['Jakarta','Bandung','Surabaya','Medan'],0],['Planet terdekat dari Matahari?',['Venus','Merkurius','Mars','Bumi'],1],['Siapa proklamator kemerdekaan Indonesia?',['Soekarno & Hatta','Soeharto & Habibie','Gus Dur & Megawati','Sudirman & Hatta'],0],['Hewan tercepat di darat?',['Singa','Kuda','Cheetah','Rusa'],2],['Lambang kimia air?',['CO2','H2O','O2','NaCl'],1],['Candi Buddha terbesar di dunia ada di...',['Prambanan','Borobudur','Mendut','Sewu'],1],['Berapa jumlah provinsi di pulau Jawa (tanpa DKI & DIY)?',['3','4','5','6'],1],['Bahasa pemrograman yang dipakai untuk membuat halaman web interaktif?',['JavaScript','Pascal','COBOL','Fortran'],0],['1 jam ada berapa menit?',['50','60','100','120'],1],['Gunung tertinggi di dunia?',['K2','Kilimanjaro','Everest','Semeru'],2],['Mata uang Jepang?',['Won','Yuan','Yen','Baht'],2],['Pulau terbesar di Indonesia?',['Jawa','Sumatra','Kalimantan','Papua'],2],['Organ penyaring darah pada manusia?',['Jantung','Ginjal','Paru-paru','Lambung'],1],['Siapa penemu bola lampu pijar yang terkenal?',['Tesla','Edison','Newton','Einstein'],1],['Benua terluas di dunia?',['Afrika','Eropa','Asia','Amerika'],2],['Hasil dari 12 x 12?',['124','144','154','164'],1],['Alat musik tradisional Jawa Barat dari bambu?',['Angklung','Sasando','Tifa','Gong'],0],['Samudra terbesar di dunia?',['Atlantik','Hindia','Arktik','Pasifik'],3],['Warna campuran biru dan kuning?',['Hijau','Ungu','Oranye','Cokelat'],0],['Hari Kemerdekaan Indonesia?',['17 Agustus','1 Juni','28 Oktober','10 November'],0],['Berapa sisi segi enam?',['5','6','7','8'],1],['Satuan arus listrik?',['Volt','Watt','Ampere','Ohm'],2],['Pencipta lagu Indonesia Raya?',['W.R. Supratman','Ismail Marzuki','Ki Hajar Dewantara','Kartini'],0],['Hewan khas Pulau Komodo?',['Komodo','Harimau','Badak','Orangutan'],0],['Gas yang paling banyak di atmosfer Bumi?',['Oksigen','Nitrogen','Karbon dioksida','Hidrogen'],1],['Negara dengan menara Eiffel?',['Italia','Spanyol','Prancis','Jerman'],2],['Akar dari 81?',['7','8','9','10'],2],['Bagian sel yang menghasilkan energi?',['Nukleus','Mitokondria','Ribosom','Vakuola'],1],['Danau terbesar di Indonesia?',['Toba','Singkarak','Poso','Maninjau'],0],['Sistem operasi buatan Google untuk ponsel?',['iOS','Android','Windows Phone','Symbian'],1],['Siapa pelukis Mona Lisa?',['Van Gogh','Picasso','Leonardo da Vinci','Monet'],2],['Berapa hari dalam satu minggu?',['5','6','7','8'],2],['Ibu kota Jepang?',['Osaka','Kyoto','Tokyo','Nagoya'],2],['Logam yang cair pada suhu ruang?',['Besi','Raksa','Emas','Timah'],1],['Pahlawan emansipasi wanita Indonesia?',['R.A. Kartini','Cut Nyak Dien','Dewi Sartika','Martha Tiahahu'],0],['Berapa warna pada pelangi?',['5','6','7','8'],2],['Satuan untuk mengukur kecepatan internet?',['Mbps','Kg','Hertz','Liter'],0],['Bulan terdekat dengan Bumi disebut?',['Bulan','Titan','Europa','Phobos'],0],['Rumah adat Minangkabau?',['Joglo','Gadang','Tongkonan','Honai'],1]];
const qList=()=>QBANK.concat(X14().q.bank.map(x=>[x.q,x.o,x.a]));
const fxPts=(u,n)=>{const w=fxWk(),t=wibDay();let p=u.pt;if(!p||p.w!==w)p=u.pt={w,v:0,dd:'',dn:0};if(p.dd!==t){p.dd=t;p.dn=0}n=Math.max(0,Math.floor(n));const ok=Math.min(n,Math.max(0,600-p.dn));p.dn+=ok;p.v+=ok};
const tourTop=w=>Object.values(db.users).filter(x=>x.pt&&x.pt.w===w&&x.pt.v>0).sort((a,b)=>b.pt.v-a.pt.v);
const tourSettle=()=>{const cf=X14().t;if(!cf.on)return;const pw=dyAdd(fxWk(),-7);if(cf.paid===pw)return;cf.paid=pw;const top=tourTop(pw).slice(0,3),win=[];top.forEach((x,i)=>{const pz=cf.p[i]||0;if(pz>0){credit(x,pz,'Hadiah Turnamen Mingguan juara '+(i+1));(x.inb=x.inb||[]).push({t:Date.now(),x:'🏆 Selamat! Kamu juara '+(i+1)+' Turnamen Mingguan Zenixora. Hadiah Rp'+pz.toLocaleString('id-ID')+' sudah masuk saldo.'})}win.push({n:x.name,v:x.pt.v,p:pz})});cf.last={w:pw,win};sv()};
const vtList=u=>u.vt||(u.vt=[]);
const vtLocked=u=>vtList(u).reduce((a,x)=>a+x.a,0);
/* ===== v15: Toko kosmetik + Kotak Misteri ===== */
const X15=()=>{const c=db.x15||(db.x15={});
 if(!c.shop)c.shop={on:1,items:[
  {id:'f_gold',k:'frame',n:'Bingkai Emas',p:15000,v:'linear-gradient(135deg,#f6d365,#fda085)',on:1},
  {id:'f_neon',k:'frame',n:'Bingkai Neon',p:12000,v:'linear-gradient(135deg,#00f5a0,#00d9f5)',on:1},
  {id:'f_royal',k:'frame',n:'Bingkai Royal',p:20000,v:'linear-gradient(135deg,#7f00ff,#e100ff)',on:1},
  {id:'f_fire',k:'frame',n:'Bingkai Api',p:25000,v:'linear-gradient(135deg,#f12711,#f5af19)',on:1},
  {id:'c_red',k:'color',n:'Nama Merah',p:8000,v:'#ff5c5c',on:1},
  {id:'c_cyan',k:'color',n:'Nama Cyan',p:8000,v:'#2ee6d6',on:1},
  {id:'c_gold',k:'color',n:'Nama Emas',p:12000,v:'#ffc83d',on:1},
  {id:'c_pink',k:'color',n:'Nama Pink',p:8000,v:'#ff7ac8',on:1},
  {id:'b_star',k:'badge',n:'Lencana Bintang',p:5000,v:'⭐',on:1},
  {id:'b_fire',k:'badge',n:'Lencana Api',p:7000,v:'🔥',on:1},
  {id:'b_crown',k:'badge',n:'Lencana Mahkota',p:30000,v:'👑',on:1},
  {id:'b_rocket',k:'badge',n:'Lencana Roket',p:10000,v:'🚀',on:1},
  {id:'b_diamond',k:'badge',n:'Lencana Berlian',p:40000,v:'💎',on:1}]};
 if(!c.box)c.box={on:1,free:1,cost:3000,maxPaid:10,prizes:[
  {w:40,t:'sal',v:500},{w:25,t:'sal',v:1500},{w:15,t:'sal',v:3000},{w:8,t:'sal',v:6000},{w:2,t:'sal',v:15000},{w:6,t:'pts',v:50},{w:4,t:'item',v:''}]};
 return c};
const csItem=id=>X15().shop.items.find(x=>x.id===id);
const csView=u=>{const e=u.cs&&u.cs.eq;if(!e)return null;const o={};for(const k of['frame','color','badge']){const it=e[k]&&csItem(e[k]);if(it&&it.on&&(u.cs.own||[]).includes(it.id))o[k[0]]=it.v}return Object.keys(o).length?o:null};
const bxState=u=>{const t=wibDay();if(!u.bx||u.bx.d!==t)u.bx={d:t,n:0,p:0};return u.bx};
const bxLabel=p=>p.t==='sal'?'Rp'+(+p.v).toLocaleString('id-ID'):p.t==='pts'?(+p.v)+' poin turnamen':'Item kosmetik acak';
const bxRoll=u=>{const B=X15().box,pz=B.prizes.filter(p=>p.w>0);const tot=pz.reduce((a,p)=>a+p.w,0);if(!tot)return{t:'sal',v:0};let x=cr.randomInt(tot);let p=pz[0];for(const q of pz){if(x<q.w){p=q;break}x-=q.w}return p};
const SEED_X15=1;
const seaDefault=()=>[
 {id:'s_ny',n:'Pesta Tahun Baru',y:0,m:1,d:1,len:2,mult:3,on:1},
 {id:'s_17',n:'Merdeka 17 Agustus',y:0,m:8,d:17,len:3,mult:2,on:1},
 {id:'s_1111',n:'Harbolnas 11.11',y:0,m:11,d:11,len:2,mult:2,on:1},
 {id:'s_1212',n:'Harbolnas 12.12',y:0,m:12,d:12,len:2,mult:2,on:1},
 {id:'s_rmd',n:'Spesial Ramadan (perkiraan)',y:2027,m:2,d:8,len:30,mult:1.5,on:1}];
const seaList=()=>{const c=X15();if(!c.sea)c.sea={on:1,list:seaDefault()};return c.sea};
const seaNow=()=>{const S=seaList();if(!S.on)return[];const now=Date.now(),y=new Date(now+7*36e5).getUTCFullYear(),o=[];for(const e of S.list){if(!e.on)continue;for(const yy of(e.y?[e.y]:[y-1,y,y+1])){const st=Date.UTC(yy,e.m-1,e.d)-7*36e5,en=st+e.len*864e5;if(st<=now&&en>now)o.push({start:st,end:en,mult:e.mult,label:e.n,id:'auto'})}}return o};
const me=u=>({...pub(u),rc:rcMk(u),adm:isRoot(u)?'root':u.adm||'',email:u.email,bg:u.bg,wall:u.wall,fx:u.fx,sal:bal(u),pt:u.pt||0,data:dat(u)});

/* ===== VIDEO WALLPAPER (kartu Saldo & Premium) – diatur Owner utama, tampil ke semua pengguna ===== */
const WPMAX=31457280,wpPend={};
const WPD=()=>({k:'',src:'',fid:'',mime:'',t:'',tp:'tr',ts:'iklan',z:1,x:50,y:50,st:0,en:0,mu:0});
function wpSlot(o,old){o=o||{};const d=WPD(),n=(v,a,b,df)=>{v=+v;return isFinite(v)?Math.min(b,Math.max(a,v)):df};
 const k=['file','link'].includes(o.k)?o.k:'';let src=String(o.src||'').trim();
 if(k==='link'&&!/^https:\/\/[^\s"'<>]{4,800}$/.test(src))return null;
 return{k,src:k==='link'?src:'',fid:k==='file'?String(o.fid||(old&&old.fid)||'').replace(/[^\w]/g,'').slice(0,24):'',mime:k==='file'?String(o.mime||(old&&old.mime)||'').slice(0,40):'',
  t:String(o.t||'').trim().slice(0,40),tp:['tl','tr','bl','br','tc','bc'].includes(o.tp)?o.tp:d.tp,ts:['iklan','glass','neon','plain'].includes(o.ts)?o.ts:d.ts,
  z:n(o.z,1,4,1),x:n(o.x,0,100,50),y:n(o.y,0,100,50),st:n(o.st,0,36000,0),en:n(o.en,0,36000,0),mu:o.mu?1:0}}
function wpPub(){const w=db.wp;if(!w)return null;const f=s=>s&&(s.k==='file'&&!(db.wpf&&db.wpf[s.fid])?null:s);return{mode:w.mode==='split'?'split':'same',a:f(w.a)||null,b:f(w.b)||null}}

/* ===== BROHAVEN: kota roleplay 3D multiplayer (aset & peta orisinal) ===== */
const GTOP=[[500,1000],[3000,5000],[7000,10000],[20000,25000],[50000,50000]];
const GMC=()=>db.gmc||(db.gmc={on:1,mul:1});
const gTop=cf=>Array.isArray(cf.top)&&cf.top.length?cf.top:GTOP;
const GVEH={sepeda:{n:'Sepeda Gunung',p:0,s:9},skuter:{n:'Skuter Matic',p:300,s:15},motor:{n:'Motor Sport',p:900,s:22},mobil:{n:'Mobil Sedan',p:1800,s:27},suv:{n:'SUV 4x4',p:3200,s:30},sport:{n:'Mobil Sport',p:6000,s:38},lambo:{n:'Lamborghini',p:30000,s:48}};
const GPR={hs:[0,0,100,100,200,150,180,250],tp:[0,150,250,400,200,300],bt:[0,60,100,150],ac:[0,80,120,200,150,1000,90,160,260,300]},GMX={sk:6,hs:8,hc:8,tp:6,tc:10,bt:4,bc:10,ac:10};
const gDef=()=>({sk:1,hs:1,hc:0,tp:0,tc:0,bt:0,bc:0,ac:0});
const gmOf=u=>u.gm||(u.gm={c:200,av:gDef(),own:[],veh:['sepeda'],vh:'sepeda',vc:0,job:'',xp:0,earn:0,hr:{t:0,c:0}});
const gmPub=u=>{const g=gmOf(u);return{c:g.c,av:g.av,own:g.own,veh:g.veh,vh:g.vh,vc:g.vc,job:g.job,xp:g.xp,lv:Math.floor(Math.sqrt((g.xp||0)/40))+1}};
const GW=(()=>{let sd=7;const R=()=>{sd|=0;sd=sd+0x6D2B79F5|0;let t=Math.imul(sd^sd>>>15,1|sd);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
 const rd=[-160,-80,0,80,160],bld=[],SP={'3,3,0':['hall','Balai Kota',26,22,14],'2,3,1':['clothes','Toko Baju',20,18,8],'3,2,2':['dealer','Dealer Kendaraan',22,18,8],'1,3,0':['post','Kantor Pos',20,16,8],'4,3,3':['police','Kantor Polisi',20,16,9],'3,4,1':['fire','Pos Pemadam',22,16,9]};
 const near=(v)=>rd.reduce((a,b)=>Math.abs(v-b)<Math.abs(v-a)?b:a);let n=0;
 for(let bi=0;bi<6;bi++)for(let bj=0;bj<6;bj++){if(bi===2&&bj===2)continue;const cx=-200+80*bi,cz=-200+80*bj;
  for(let l=0;l<4;l++){const x=cx+(l&1?16.5:-16.5),z=cz+(l&2?16.5:-16.5),sp=SP[bi+','+bj+','+l],rx=near(x),rz=near(z);let f;if(Math.abs(x-rx)<=Math.abs(z-rz))f=rx>x?'e':'w';else f=rz>z?'s':'n';
   const w=sp?sp[2]:14+Math.floor(R()*8),d=sp?sp[3]:14+Math.floor(R()*7),h=sp?sp[4]:6+Math.floor(R()*5),pi=Math.floor(R()*8),ri=Math.floor(R()*5);
   const dx=f==='e'?w/2:f==='w'?-w/2:0,dz=f==='s'?d/2:f==='n'?-d/2:0,nx=f==='e'?1:f==='w'?-1:0,nz=f==='s'?1:f==='n'?-1:0;
   bld.push({id:'b'+(n++),t:sp?sp[0]:'house',nm:sp?sp[1]:'Rumah',x,z,w,d,h,pi,ri,f,dx:+(x+dx+nx*2.6).toFixed(1),dz:+(z+dz+nz*2.6).toFixed(1)})}}
 const ix=[];for(const a of rd)for(const b of rd)ix.push([a,b]);
 return{seed:7,half:240,rd,rw:14,bld,park:[-40,-40,66],ix}})();
const GWJ=JSON.stringify(GW),GB={};GW.bld.forEach(b=>GB[b.id]=b);
const GM={fires:[],kick:{},ann:''};
const gClients=()=>[...clients].filter(c=>c.r==='game'&&c.g);
const gsend=(c,o)=>wsend(c,o);
function gGive(c,amt,why){const u=c.u,g=gmOf(u),hr=Math.floor(Date.now()/36e5);if(!g.hr||g.hr.t!==hr)g.hr={t:hr,c:0};
 let a=Math.round(amt*(GMC().mul||1)*fxEvI().mult);const cap=4000;if(g.hr.c+a>cap)a=Math.max(0,cap-g.hr.c);
 if(a<=0){gsend(c,{t:'pay',a:0,c:g.c,w:'Batas gaji per jam tercapai, istirahat dulu ya'});return 0}
 g.hr.c+=a;g.c+=a;g.xp=(g.xp||0)+a;{const wk=fxWk();if(!g.we||g.we.w!==wk)g.we={w:wk,c:0};g.we.c+=a}sv();gsend(c,{t:'pay',a,c:g.c,w:why,lv:Math.floor(Math.sqrt(g.xp/40))+1});return a}
const gDist=(c,x,z)=>Math.hypot(c.g.x-x,c.g.z-z);
function gOrder(c){const g=gmOf(c.u);c.g.ord=null;
 if(g.job==='kurir'){const post=GW.bld.find(b=>b.t==='post');c.g.ord={k:'kurir',st:0,tx:post.dx,tz:post.dz,t0:Date.now(),fx:c.g.x,fz:c.g.z,msg:'Ambil paket di Kantor Pos'}}
 else if(g.job==='polisi'){const pts=[];while(pts.length<4){const p=GW.ix[Math.floor(Math.random()*GW.ix.length)];if(!pts.includes(p))pts.push(p)}c.g.ord={k:'polisi',st:0,pts,tx:pts[0][0],tz:pts[0][1],t0:Date.now(),fx:c.g.x,fz:c.g.z,msg:'Patroli: kunjungi 4 titik persimpangan'}}
 gsend(c,{t:'ord',o:c.g.ord&&{k:c.g.ord.k,st:c.g.ord.st,tx:c.g.ord.tx,tz:c.g.ord.tz,msg:c.g.ord.msg,pts:c.g.ord.pts,n:c.g.ord.st}})}
function gDeliver(c){const o=c.g.ord;if(!o||c.g.rm!=='w')return;if(gDist(c,o.tx,o.tz)>9)return;const dist=Math.hypot(o.tx-o.fx,o.tz-o.fz),el=(Date.now()-o.t0)/1e3;if(el<dist/45)return gsend(c,{t:'warn',b:'Terlalu cepat, tetap di jalan ya'});
 if(o.k==='kurir'){if(o.st===0){const hs=GW.bld.filter(b=>b.t==='house'),h=hs[Math.floor(Math.random()*hs.length)];c.g.ord={k:'kurir',st:1,tx:h.dx,tz:h.dz,t0:Date.now(),fx:o.tx,fz:o.tz,msg:'Antar paket ke '+h.nm+' (ID '+h.id.slice(1)+')'};gOrderSend(c)}
  else{gGive(c,30+Math.floor(dist/4),'Paket terkirim!');fxEv(c.u,'deliv',1);gOrder(c)}}
 else if(o.k==='polisi'){const i=o.st+1;if(i>=4){gGive(c,130,'Patroli selesai!');fxEv(c.u,'patrol',1);gOrder(c)}else{c.g.ord={...o,st:i,tx:o.pts[i][0],tz:o.pts[i][1],t0:Date.now(),fx:o.tx,fz:o.tz,msg:'Titik '+(i+1)+' dari 4'};gOrderSend(c)}}}
const gOrderSend=c=>{const o=c.g.ord;gsend(c,{t:'ord',o:o&&{k:o.k,st:o.st,tx:o.tx,tz:o.tz,msg:o.msg,pts:o.pts}})};
function gFires(){const f=GM.fires.map(x=>[x.id,x.x,x.z,Math.max(0,Math.round(x.hp))]);gClients().forEach(c=>gsend(c,{t:'fires',f}))}
setInterval(()=>{const now=Date.now();let ch=0;GM.fires=GM.fires.filter(f=>{if(now-f.t>24e4){ch=1;return false}return true});
 if(GMC().on&&gClients().length&&GM.fires.length<3&&Math.random()<.5){const hs=GW.bld.filter(b=>b.t==='house'),h=hs[Math.floor(Math.random()*hs.length)];GM.fires.push({id:'f'+now.toString(36),x:h.dx,z:h.dz,hp:100,t:now,by:{}});ch=1;gClients().forEach(c=>gmOf(c.u).job==='pemadam'&&gsend(c,{t:'ann',m:'🔥 Kebakaran di '+h.nm+'! Pemadam segera ke lokasi'}))}
 if(ch)gFires()},30000);
function gInfo(c,o){const g=gmOf(o.u);gsend(c,{t:'pi',id:o.u.id,n:o.u.name,av:g.av,jb:g.job,vh:g.vh,vc:g.vc,lv:Math.floor(Math.sqrt((g.xp||0)/40))+1,tt:ttlOf(o.u),rl:isRoot(o.u)?'root':isAdm(o.u)?'owner':''})}
function gmJoin(c){const u=c.u;fxEv(u,'bh',1);if(!GMC().on){wsend(c,{t:'off'});setTimeout(()=>{try{c.sock.end()}catch{}},200);return}
 if(isAB(u)||(GM.kick[u.id]||0)>Date.now()){wsend(c,{t:'off',b:'Kamu tidak bisa masuk Brohaven sekarang'});setTimeout(()=>{try{c.sock.end()}catch{}},200);return}
 clients.forEach(o=>{if(o!==c&&o.r==='game'&&o.u.id===u.id){wsend(o,{t:'off',b:'Akunmu masuk dari perangkat lain'});try{o.sock.end()}catch{}}});
 const sp=GW.bld.find(b=>b.t==='hall');c.g={x:sp.dx,y:0,z:sp.dz+4,r:0,a:0,v:'',rm:'w',ts:Date.now(),known:new Set(),ord:null,lc:0,lf:0};
 const g=gmOf(u);if(g.job==='kurir'||g.job==='polisi')gOrder(c);
 gsend(c,{t:'hi',id:u.id,gm:gmPub(u),fires:GM.fires.map(x=>[x.id,x.x,x.z,Math.round(x.hp)]),mul:GMC().mul||1,ev:fxEvI(),race:{pts:RACE_PTS,st:RACE_ST}})}
function gmLeft(c){if(!c.g)return;gClients().forEach(o=>{if(o.g.known.delete(c.u.id))gsend(o,{t:'pl',id:c.u.id})})}
const gClean=m=>String(m||'').replace(/\s+/g,' ').trim().slice(0,90);
function gmMsg(c,m){const u=c.u,g=c.g;if(!g||!m||typeof m.t!=='string')return;if(isAB(u)){try{c.sock.end()}catch{}return}const now=Date.now(),gm=gmOf(u);
 if(m.t==='s'){const x=+m.x,y=+m.y,z=+m.z,r=+m.r;if(![x,y,z,r].every(Number.isFinite)||Math.abs(x)>400||Math.abs(z)>400)return;const rm=/^(w|b\d{1,3})$/.test(m.rm)?m.rm:'w';
  const dt=Math.min(1,Math.max(.05,(now-g.ts)/1e3));if(!process.env.GMT&&rm===g.rm&&Math.hypot(x-g.x,z-g.z)>50*dt+5){gsend(c,{t:'tp',x:g.x,z:g.z,rm:g.rm});return}
  if(rm==='w'&&g.rm==='w'){const dd=Math.hypot(x-g.x,z-g.z);if(dd<60)g.da=(g.da||0)+dd;if(g.da>=40){fxEv(u,'dist',Math.floor(g.da));g.da=0}}g.ts=now;g.x=x;g.y=Math.max(0,Math.min(30,y));g.z=z;g.r=r;g.rm=rm;g.a=(m.a|0)>=0&&(m.a|0)<=6?(m.a|0):0;
  const vm=/^([a-z]+):(\d)$/.exec(String(m.v||''));g.v=vm&&gm.veh.includes(vm[1])&&GVEH[vm[1]]?vm[1]+':'+vm[2]:'';return}
 if(m.t==='c'){const tx=gClean(m.m);if(!tx||now-g.lc<1200)return;if(u.mute&&u.mute>now&&!isRoot(u))return gsend(c,{t:'warn',b:'Kamu di-mute oleh Owner'});if(BAD.test(tx)||LINK.test(tx)||CODE.test(tx)){LINK.lastIndex=0;return gsend(c,{t:'warn',b:'Pesan ditolak: link, judi, atau kode tidak diizinkan'})}LINK.lastIndex=0;g.lc=now;fxEv(u,'gchat',1);
  const rl=isRoot(u)?'root':isAdm(u)?'owner':'';gClients().forEach(o=>gsend(o,{t:'c',id:u.id,n:u.name,m:tx,rl,nr:o.g.rm===g.rm&&(g.rm!=='w'||Math.hypot(o.g.x-g.x,o.g.z-g.z)<160)?1:0}));return}
 if(m.t==='who'){if(now-(g.lw||0)<2500)return;g.lw=now;gsend(c,{t:'who',p:gClients().slice(0,150).map(o=>{const gg=gmOf(o.u);return[o.u.id,o.u.name,Math.floor(Math.sqrt((gg.xp||0)/40))+1,gg.job||'',o.g.rm==='w'?0:1,isRoot(o.u)?'root':isAdm(o.u)?'owner':'']})});return}
 if(m.t==='jo'){if(gm.job==='kurir'||gm.job==='polisi')gOrder(c);return}
 if(m.t==='jd'){gDeliver(c);return}
 if(m.t==='fx'){if(gm.job!=='pemadam'||g.rm!=='w'||now-g.lf<140)return;g.lf=now;const f=GM.fires.find(x=>x.id===m.id);if(!f||gDist(c,f.x,f.z)>11)return;f.hp-=3.2;f.by[u.id]=(f.by[u.id]||0)+3.2;
  if(f.hp<=0){GM.fires=GM.fires.filter(x=>x!==f);clients.forEach(o=>{if(o.r==='game'&&o.g&&f.by[o.u.id]>=20){gGive(o,90,'Api padam! Kerja bagus');fxEv(o.u,'fire',1)}});gFires()}else if((f._n=(f._n||0)+1)%12===0)gFires();return}}
setInterval(()=>{const G=gClients();if(!G.length)return;const now=Date.now(),by={};G.forEach(c=>(by[c.g.rm]=by[c.g.rm]||[]).push(c));
 G.forEach(c=>{const L=by[c.g.rm].filter(o=>o!==c);let P=L;if(c.g.rm==='w'){P=L.map(o=>({o,d:Math.hypot(o.g.x-c.g.x,o.g.z-c.g.z)})).filter(x=>x.d<150).sort((a,b)=>a.d-b.d).slice(0,45).map(x=>x.o)}
  const seen=new Set();const sn=P.map(o=>{seen.add(o.u.id);if(!c.g.known.has(o.u.id)){c.g.known.add(o.u.id);gInfo(c,o)}return[o.u.id,+o.g.x.toFixed(1),+o.g.y.toFixed(1),+o.g.z.toFixed(1),+o.g.r.toFixed(2),o.g.a,o.g.v]});
  for(const id of c.g.known)if(!seen.has(id)&&(now%5000<100))c.g.known.delete(id);
  gsend(c,{t:'sn',p:sn,n:G.length})})},100);
const srv=http.createServer((q,r)=>{
 const ip=String(q.headers['x-forwarded-for']||'').split(',')[0].trim()||q.socket.remoteAddress;hits[ip]=(hits[ip]||0)+1;
 if(q.method==='OPTIONS')return J(r,204,{});
 const p0=q.url.split('?')[0];
 if(hits[ip]>600)return ER(r,429,'Terlalu banyak permintaan, tunggu sebentar');

 if(q.method==='POST'&&p0==='/api/wpup'){const k=db.tok[(q.headers.authorization||'').slice(7)],u=k&&db.users[k.id];
  if(!u||k.ep!==u.ep||!isRoot(u)){q.resume();return ER(r,403,'Hanya Owner utama')}
  const P2=new URLSearchParams(q.url.split('?')[1]||''),id=(P2.get('id')||'').replace(/[^a-f0-9]/g,'').slice(0,16),off=Math.floor(+P2.get('off'))||0,total=Math.floor(+P2.get('total'))||0,mime=String(q.headers['x-mime']||'').toLowerCase();
  if(id.length<8){q.resume();return ER(r,400,'ID upload tidak valid')}
  const parts=[];let n=0,over=0;q.on('data',d=>{if(over)return;n+=d.length;if(n>2.2e6){over=1;parts.length=0;ER(r,413,'Potongan terlalu besar');return}parts.push(d)});
  q.on('end',()=>{if(over)return;const now=Date.now();for(const f in wpPend)if(now-wpPend[f].t>18e5){wpUnl(wpTmp(f));delete wpPend[f]}
   let pd=wpPend[id];
   if(off===0){if(!/^(video\/(mp4|webm|quicktime)|image\/(png|jpeg|webp|gif))$/.test(mime))return ER(r,400,'File harus video MP4/WebM/MOV atau gambar PNG/JPG/WebP/GIF');
    if(!(total>0))return ER(r,400,'File kosong');if(total>WPMAX)return ER(r,413,'File terlalu besar (maks 30 MB)');
    const ks=Object.keys(wpPend).filter(f=>f!==id);while(ks.length>=2){const f=ks.shift();wpUnl(wpTmp(f));delete wpPend[f]}
    try{fs.writeFileSync(wpTmp(id),'')}catch(e){return ER(r,500,'Disk server tidak bisa ditulis')}pd=wpPend[id]={t:now,n:0,total,mime,done:0}}
   if(!pd)return J(r,409,{e:'Sesi upload tidak ditemukan, ulangi',size:0});
   if(off!==pd.n)return J(r,409,{e:'Urutan potongan tidak cocok',size:pd.n});
   if(pd.n+n>pd.total)return ER(r,400,'Ukuran melebihi total');
   fs.appendFile(wpTmp(id),Buffer.concat(parts),er=>{if(er)return ER(r,500,'Gagal menulis file di server');pd.n+=n;pd.t=Date.now();if(pd.n===pd.total)pd.done=1;J(r,200,{ok:1,size:pd.n,done:pd.done,fid:id})})});return}
 let b='',big=0;q.on('data',d=>{if(big)return;b+=d;if(b.length>7.4e6){big=1;b='';ER(r,413,'Ukuran file terlalu besar untuk dikirim')}});
 q.on('end',()=>{if(big)return;try{h(q,r,b?JSON.parse(b):{})}catch(e){console.error(e);ER(r,500,'Kesalahan di server')}})
});(async()=>{
 let localDb=null;try{localDb=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{}
 if(RU){let ok=0;for(let i=0;i<6&&!ok;i++){try{await loadUp();ok=1;console.log('Data dimuat dari Upstash')}catch(e){console.error('Gagal memuat Upstash (percobaan '+(i+1)+')',e.message);await new Promise(r=>setTimeout(r,2500*(i+1)))}}
  if(!ok){console.error('Upstash tidak bisa dimuat. Server berhenti agar data cloud tidak tertimpa data lama; Render akan menyalakan ulang otomatis.');process.exit(1)}loaded=true}
 if(localDb&&localDb.users){const w={};for(const id in localDb.users){const u=localDb.users[id];if(u&&u.sal!==undefined)w[id]=[u.sal,u.wv||0,u.stx]}reconcile(w,'file lokal');sv()}
 await autoRecover();snapLocal('lite','boot');
 try{for(const f of fs.readdirSync(WPDIR))if(f.startsWith('t-')||!(db.wpf&&db.wpf[f]))wpUnl(path.join(WPDIR,f))}catch{}
 srv.requestTimeout=10*60e3;srv.headersTimeout=65e3;
 srv.listen(PORT,()=>console.log('ZENIXORA server di port '+PORT))})();

/* ===== Bot keamanan + WebSocket ===== */
const BOT={id:'bot',name:'Bot Keamanan ZENIXORA',avatar:'',status:'Pemantau 24 jam',role:'owner'};
const TOS='📜 Ketentuan Layanan Komunitas ZENIXORA Live Chat\n1. Dilarang membagikan kode program.\n2. Dilarang mengirim link tidak jelas atau penipuan. Hanya link tepercaya (TikTok, Google, YouTube, dll).\n3. Situs judi, ilegal, atau haram = langsung di-BAN.\n4. Dilarang spam.\n5. Semua chat komunitas (pesan, foto, dan stiker) direset otomatis setiap 2 jam sekali (00.00, 02.00, 04.00, dst WIB). Chat pribadi dan akunmu tidak ikut direset.\n6. Kamu bisa menghapus pesanmu sendiri dengan menekan pesan lalu pilih Hapus.\nBot keamanan memantau semua obrolan 24 jam secara real-time.';
const OKD=['tiktok.com','google.com','youtube.com','youtu.be','instagram.com','facebook.com','wa.me','whatsapp.com','github.com','wikipedia.org','x.com','twitter.com','spotify.com','telegram.org','t.me'];
const BAD=/\b(slot\s?(gacor|online|maxwin|dana)|rtp\s?slot|togel|judi\s?(online|bola|slot)|sbobet|casino|maxwin|bandar\s?(togel|judi|bola)|pinjol|taruhan|bet\s?88|situs\s?(judi|slot)|bokep)\b/i;
const CODE=/```|<\/?(script|html|div|body)\b|function\s*\w*\s*\(|\b(const|let|var)\s+\w+\s*=|import\s+.+\s+from|#include|console\.log|document\.\w|def\s+\w+\(|public\s+static|SELECT\s.+\sFROM|=>\s*\{/i;
const LINK=/(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|id|xyz|top|club|bet|vip|site|online|link|ru|cc|info|shop|live|app|me)\b\S*/gi;
const clients=new Set();
const frame=(s,op=0x81)=>{const p=Buffer.isBuffer(s)?s:Buffer.from(s),l=p.length;const h=l<126?Buffer.from([op,l]):l<65536?Buffer.from([op,126,l>>8,l&255]):Buffer.concat([Buffer.from([op,127,0,0,0,0]),Buffer.from([(l>>>24)&255,(l>>>16)&255,(l>>>8)&255,l&255])]);return Buffer.concat([h,p])};
const wsend=(c,o)=>{try{c.sock.write(frame(JSON.stringify(o)))}catch{}};
const cast=o=>clients.forEach(c=>c.r==='com'&&wsend(c,o));
const castU=(ids,o)=>clients.forEach(c=>ids.includes(c.u.id)&&wsend(c,o));
function mod(t){
 if(BAD.test(t))return['ban','Konten judi/ilegal/haram'];
 {const lw=String(t).toLowerCase();if((db.words||[]).some(w=>lw.includes(w)))return['del','Kata dilarang oleh Owner']}
 for(const l of t.match(LINK)||[]){const hs=l.replace(/^https?:\/\//i,'').replace(/^www\./i,'').split(/[\/?#]/)[0].toLowerCase();if(BAD.test(l)||/\.(bet|vip)$/.test(hs))return['ban','Link situs ilegal/judi'];if(!OKD.some(d=>hs===d||hs.endsWith('.'+d)))return['del','Link tidak dikenal/berpotensi penipuan']}
 if(CODE.test(t))return['del','Dilarang membagikan kode'];
 return null}
function push(m){db.com.push(m);capMedia(db.com);if(db.com.length>300)db.com.splice(0,db.com.length-300);sv();cast({t:'m',m,u:{bot:BOT,[m.u]:db.users[m.u]?pub(db.users[m.u]):BOT}})}
const say=b=>push({i:Date.now()+Math.random(),t:Date.now(),u:'bot',k:'bot',b});

/* ===== Katalog gift live: 120 gift, dari Rp500 sampai Rp5.000.000 ===== */
const GRAW=`Jempol|👍|500;Tepuk Tangan|👏|500;Hati Kecil|❤️|500;Senyum|😊|500;Kopi|☕|1000;Permen|🍬|1000;Es Krim|🍦|1000;Bunga Matahari|🌻|1000;Kue Cubit|🧁|1000;Donat|🍩|1000;Bintang|⭐|1000;Pelangi|🌈|1000;Balon|🎈|1500;Cokelat|🍫|1500;Kupu-kupu|🦋|1500;Gelembung|🫧|1500;Es Teh Manis|🧋|1500;Pizza|🍕|2000;Burger|🍔|2000;Kentang Goreng|🍟|2000;Popcorn|🍿|2000;Tulip|🌷|2000;Kucing Lucu|🐱|2000;Anak Anjing|🐶|2000;Panda|🐼|2000;Api Semangat|🔥|2000;Petir|⚡|2000;Sakura|🌸|2000;Lollipop|🍭|2000;Pita Cantik|🎀|2000;
Mawar Merah|🌹|2500;Buket Mini|💐|3000;Teddy Bear|🧸|3000;Gitar|🎸|3000;Mikrofon|🎤|3000;Headset|🎧|3500;Kamera|📸|4000;Piala Mini|🏆|5000;Lonceng|🔔|5000;Konfeti|🎊|5000;Kembang Api|🎆|5000;Sparkler|🎇|5000;Hadiah Kecil|🎁|5000;Cincin|💍|6000;Sepatu Roda|🛼|6000;Sepeda|🚲|7000;Skateboard|🛹|7000;Bola Basket|🏀|7500;Bola Sepak|⚽|7500;Dadu|🎲|8000;Joystick|🎮|8000;Piano|🎹|8500;Drum|🥁|9000;Trompet|🎺|9000;Biola|🎻|9000;Lampu Ajaib|🪔|10000;Bola Kristal|🔮|10000;Kompas|🧭|10000;Layang-layang|🪁|10000;Roket Mini|🚀|10000;
Medali Emas|🥇|15000;Mahkota|👑|20000;Berlian Kecil|💎|20000;Sayap Malaikat|🪽|25000;Unicorn|🦄|25000;Naga Kecil|🐲|30000;Harimau|🐯|30000;Singa|🦁|30000;Elang|🦅|35000;Paus|🐳|35000;Lumba-lumba|🐬|40000;Perahu Layar|⛵|40000;Mobil Sport|🏎️|45000;Motor Balap|🏍️|45000;Helikopter|🚁|50000;Pesawat|✈️|50000;Kapal Pesiar|🛥️|55000;Pantai Pribadi|🏖️|60000;Kastil|🏰|60000;Bulan Sabit|🌙|65000;Komet|☄️|70000;Planet Cincin|🪐|70000;Matahari|🌞|75000;Pohon Emas|🌳|75000;Gunung Es|🏔️|75000;
Roket Astra|🚀|100000;Satelit|🛰️|100000;Pesta Meriah|🎉|125000;Panggung Teater|🎭|125000;Piala Emas|🏆|150000;Jam Emas|⌚|150000;Tas Mewah|👜|175000;Mobil Mewah|🚘|200000;Yacht|🛳️|200000;Jet Pribadi|🛩️|250000;Menara Astra|🗼|250000;Pulau Pribadi|🏝️|300000;Kota Astra|🏙️|300000;Pegasus|🐎|350000;Merak Kerajaan|🦚|350000;Harta Karun|💰|400000;Peti Koin Emas|🪙|400000;Galaksi|🌌|450000;Aurora|🌠|450000;Istana Kerajaan|🏯|500000;
Raja Astra|🤴|750000;Ratu Astra|👸|750000;Dewa Petir|🌩️|1000000;Naga Emas|🐉|1000000;Tsunami|🌊|1250000;Gunung Berapi|🌋|1500000;Supernova|💥|1500000;Mesin Waktu|⏳|2000000;Portal Dimensi|🌀|2000000;Bintang Jatuh|💫|2500000;Istana Langit|☁️|3000000;Mahkota Semesta|👑|3500000;Planet Astra|🪐|4000000;Alam Semesta|🌌|4500000;ASTRA LEGEND|💎|5000000`;
const tierOf=p=>p<2500?1:p<15000?2:p<100000?3:p<750000?4:5;
const GIFTS=GRAW.replace(/\n/g,'').split(';').map((x,i)=>{const [n,e,p]=x.split('|');return{id:'g'+(i+1),n,e,p:+p,tier:tierOf(+p)}});
const GMAP=Object.fromEntries(GIFTS.map(g=>[g.id,g]));
const PTAB={go25:{p:25000,d:30,n:'GO ZENIXORA Mini'},go50:{p:50000,d:30,n:'GO ZENIXORA Lite'},go75:{p:75000,d:30,n:'GO ZENIXORA Plus'},go150:{p:150000,d:30,n:'GO ZENIXORA Elite'},go250:{p:250000,d:30,n:'GO ZENIXORA Pro'},q3:{p:180000,d:90,n:'GO ZENIXORA Kuartal'},y1:{p:1000000,d:365,n:'GO ZENIXORA Tahunan'},y2:{p:2000000,d:730,n:'GO ZENIXORA 2 Tahun'},y5:{p:5000000,d:1825,n:'GO ZENIXORA Sultan'}};
const peff=id=>{const o=(db.prices||{})[id],b=PTAB[id],r=o&&o.p>=0&&(!o.until||o.until>Date.now())?o.p:b.p,s=saleOn();return s?Math.min(r,Math.floor(b.p*(1-s.pct/100))):r};
const ptab=()=>{const r={},s=saleOn();for(const id in PTAB){const o=(db.prices||{})[id];if(o&&o.p>=0&&(!o.until||o.until>Date.now()))r[id]={p:o.p,was:PTAB[id].p,note:o.note||'',until:o.until||0};if(s){const sp=Math.floor(PTAB[id].p*(1-s.pct/100));if(!r[id]||sp<r[id].p)r[id]={p:sp,was:PTAB[id].p,note:s.label+' -'+s.pct+'%',until:s.end}}}return r};
/* ===== EVENT SPIN: 1x/hari, undian di server, diatur Owner utama ===== */
const SPD=()=>({on:1,ttl:24,capBal:100000,pr:[
 {id:'d5',t:'disc',v:5,w:22,mx:0},{id:'d10',t:'disc',v:10,w:14,mx:0},{id:'d25',t:'disc',v:25,w:6,mx:50},{id:'d50',t:'disc',v:50,w:1,mx:3},
 {id:'b500',t:'bal',v:500,w:18,mx:0},{id:'b1k',t:'bal',v:1000,w:10,mx:0},{id:'b5k',t:'bal',v:5000,w:2,mx:5},
 {id:'p1',t:'plan',v:1,w:3,mx:5},{id:'z',t:'none',v:0,w:24,mx:0}]});
const wibDay=n=>new Date((n||Date.now())+7*36e5).toISOString().slice(0,10);
const toMid=()=>{const n=Date.now(),d=new Date(n+7*36e5);return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+1)-7*36e5-n};
const spCfg=()=>db.spin||(db.spin=SPD());
const dyCfg=()=>{const c=db.dly||(db.dly={on:1,amt:1000,amt7:1500});if(!Array.isArray(c.amts)||c.amts.length!==7)c.amts=[c.amt,c.amt,c.amt,c.amt,c.amt,c.amt,c.amt7].map(x=>Math.max(0,Math.floor(+x)||0));if(!c.prize||!['menit','jam','hari'].includes(c.prize.unit))c.prize={on:1,unit:'hari',val:1};return c};
const dyDiff=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/864e5);
const dyAdd=(d,n)=>new Date(Date.parse(d)+n*864e5).toISOString().slice(0,10);
const dyCyc=u=>{const t=wibDay(),c=u.dyc;if(c&&c.s){const k=dyDiff(c.s,t);if(k>=0&&k<7)return{s:c.s,c:(c.c||[]).slice()}}return{s:t,c:[]}};
const dyMs=p=>({menit:6e4,jam:36e5,hari:864e5}[p.unit]||864e5)*p.val;
/* ===== FX: misi, event, voucher, referral, flash sale, lencana, peringkat ===== */
const FXMIS=[
 {id:'chat',n:'Ngobrol dengan ZENIXORA',d:'Kirim 20 pesan ke ZENIXORA',per:'w',k:'chat',g:20,r:'sal',a:1000},
 {id:'login',n:'Rajin Login',d:'Klaim bonus harian 5 kali minggu ini',per:'w',k:'login',g:5,r:'sal',a:1500},
 {id:'bh3',n:'Warga Brohaven',d:'Masuk Brohaven 3 kali',per:'w',k:'bh',g:3,r:'coin',a:300},
 {id:'jobw',n:'Pekerja Keras',d:'Selesaikan 10 pekerjaan di Brohaven',per:'w',k:'job',g:10,r:'coin',a:800},
 {id:'n1',npc:'budi',n:'Antar Paket Pak Budi',d:'Selesaikan 2 pengantaran paket (job Kurir)',per:'d',k:'deliv',g:2,r:'coin',a:150},
 {id:'n2',npc:'sari',n:'Jalan Sehat Bu Sari',d:'Tempuh 800 meter (jalan atau berkendara)',per:'d',k:'dist',g:800,r:'coin',a:120},
 {id:'n6',npc:'sari',n:'Ngobrol Santai',d:'Kirim 3 pesan di chat Brohaven',per:'d',k:'gchat',g:3,r:'coin',a:80},
 {id:'n3',npc:'rina',n:'Patroli Warga',d:'Selesaikan 1 patroli (job Polisi)',per:'d',k:'patrol',g:1,r:'coin',a:200},
 {id:'n4',npc:'joko',n:'Pemadam Sukarela',d:'Padamkan 1 kebakaran (job Pemadam)',per:'d',k:'fire',g:1,r:'coin',a:250},
 {id:'n5',npc:'rey',n:'Lomba Balap Bang Rey',d:'Selesaikan 1 balapan keliling kota',per:'d',k:'race',g:1,r:'coin',a:300}];
const RACE_PTS=[[80,-80],[80,80],[-80,80],[-80,-80]],RACE_ST=[-80,-80];
const fxCfg=()=>{const c=db.fx||(db.fx={});
 if(!c.mo)c.mo={};
 if(!c.ev)c.ev={on:0,mult:2,wk:1,until:0,label:'Coins Ganda'};
 if(!c.sale)c.sale={on:0,pct:20,start:0,end:0,label:'Flash Sale'};
 if(!c.ref)c.ref={on:1,a:2000,b:1000,max:20};
 if(!c.rd)c.rd={on:1,p:2000};
 if(!c.race)c.race={on:1,t:45,c:300};
 if(!c.vch)c.vch={};return c};
const fxDefs=()=>{const mo=fxCfg().mo;return FXMIS.map(x=>({...x,...(mo[x.id]||{})}))};
const fxWk=()=>{const d=wibDay(),w=new Date(d+'T00:00:00Z').getUTCDay();return dyAdd(d,-((w+6)%7))};
const fxM=u=>{const m=u.ms||(u.ms={dk:'',wk:'',d:{},w:{},cd:[],cw:[]}),t=wibDay(),w=fxWk();if(m.dk!==t){m.dk=t;m.d={};m.cd=[]}if(m.wk!==w){m.wk=w;m.w={};m.cw=[]}return m};
const FXK={deliv:['deliv','job'],patrol:['patrol','job'],fire:['fire','job']};
const fxEv=(u,k,n)=>{n=Math.max(0,Math.min(5000,Math.floor(+n)||0));if(!n)return;const m=fxM(u),st=u.fxs||(u.fxs={});
 if(k==='bh'){const now=Date.now();if(now-(st.bt||0)<18e5)return;st.bt=now}
 try{fxPts(u,k==='chat'?1:Math.min(5,n))}catch(e){}
 for(const q of(FXK[k]||[k])){m.d[q]=Math.min(1e7,(m.d[q]||0)+n);m.w[q]=Math.min(1e7,(m.w[q]||0)+n);st[q]=Math.min(1e9,(st[q]||0)+n)}sv()};
const fxMis=u=>{const m=fxM(u);return fxDefs().filter(x=>x.on!==0).map(x=>({id:x.id,npc:x.npc||'',n:x.n,d:x.d.replace(/\d[\d.]*/,x.g),per:x.per,g:x.g,r:x.r,a:x.a,p:Math.min(x.g,(x.per==='d'?m.d:m.w)[x.k]||0),cl:(x.per==='d'?m.cd:m.cw).includes(x.id)}))};
const fxEvI=()=>{const e=fxCfg().ev,now=Date.now(),w=new Date(wibDay()+'T00:00:00Z').getUTCDay(),wk=!!e.wk&&(w===0||w===6),man=!!e.on&&(!e.until||e.until>now),sc=[...(X14().s||[]),...seaNow()].filter(x=>x.start<=now&&x.end>now).sort((a,b)=>b.mult-a.mult)[0],base=(man||wk)?e.mult:1,act=man||wk||!!sc,useS=!!sc&&sc.mult>=base;return{on:act,mult:act?Math.max(base,sc?sc.mult:1):1,label:useS?sc.label:e.label,until:useS?sc.end:(man?e.until:0),wk:wk&&!man&&!sc}};
const saleOn=()=>{const s=fxCfg().sale;return s.on&&s.end>Date.now()&&(!s.start||s.start<=Date.now())?s:null};
const dyDays=u=>{const s=new Set(u.dyh||[]);((u.dyc||{}).c||[]).forEach(x=>s.add(x));return s};
const dyStreak=u=>{const s=dyDays(u);let t=wibDay();if(!s.has(t))t=dyAdd(t,-1);let n=0;while(s.has(t)&&n<999){n++;t=dyAdd(t,-1)}return n};
const dyBest=u=>Math.max(u.dyb||0,dyStreak(u));
const fxDy=(u,d,login)=>{const h=u.dyh||(u.dyh=[]);if(!h.includes(d))h.push(d);if(h.length>400)h.splice(0,h.length-400);u.dyb=Math.max(u.dyb||0,dyStreak(u));if(login)fxEv(u,'login',1)};
const BADGES=[
 ['l7','Setia 7 Hari','Streak login 7 hari',u=>dyBest(u)>=7],['l30','Legenda Login','Streak login 30 hari',u=>dyBest(u)>=30],
 ['ch','Sahabat ZENIXORA','Kirim 200 pesan ke ZENIXORA',u=>((u.fxs||{}).chat||0)>=200],['mm','Misi Master','Klaim 10 misi',u=>(u.fxm||0)>=10],
 ['dt','Duta ZENIXORA','Ajak 3 teman bergabung',u=>(u.rn||0)>=3],['kr','Kurir Cepat','Antar 25 paket di Brohaven',u=>((u.fxs||{}).deliv||0)>=25],
 ['pm','Pemadam Handal','Padamkan 10 kebakaran',u=>((u.fxs||{}).fire||0)>=10],['pj','Penjelajah','Tempuh 10 km di Brohaven',u=>((u.fxs||{}).dist||0)>=1e4],
 ['rc','Pebalap','Selesaikan 1 balapan',u=>((u.fxs||{}).race||0)>=1],['rj','Raja Jalanan','Finis balapan di bawah target waktu',u=>{const b=(u.gm||{}).rb;return b>0&&b<=fxCfg().race.t}],
 ['sl','Sultan Koin','Punya 100.000 koin Brohaven',u=>((u.gm||{}).c||0)>=1e5]];
const fxBdg=u=>BADGES.map(b=>({id:b[0],n:b[1],d:b[2],ok:!!b[3](u)}));
const ttlOf=u=>{const b=BADGES.find(x=>x[0]===u.ttl);return b&&b[3](u)?b[1]:''};
const refCode=u=>{if(!u.rc){db.rix=db.rix||{};let c;do c=cr.randomBytes(3).toString('hex').toUpperCase();while(db.rix[c]);u.rc=c;db.rix[c]=u.id;sv()}return u.rc};
const LBC={};
const fxLb=k=>{const c=LBC[k];if(c&&Date.now()-c.t<30000)return c.v;const arr=[],wk=fxWk();
 for(const id in db.users){const u=db.users[id];if(!u||isAB(u)||isRoot(u))continue;const g=u.gm||{};let v=0;
  if(k==='streak')v=dyStreak(u);else if(k==='coin')v=g.we&&g.we.w===wk?g.we.c:0;else if(k==='race')v=g.rw&&g.rw.w===wk?g.rw.t:0;
  if(v>0)arr.push({id,n:u.name,v,t:ttlOf(u)})}
 arr.sort((a,b)=>k==='race'?a.v-b.v:b.v-a.v);LBC[k]={t:Date.now(),v:arr};return arr};
const dyState=u=>{const cf=dyCfg(),t=wibDay(),cy=dyCyc(u),i=dyDiff(cy.s,t),done=cy.c.includes(t),slots=[];let miss=0;
 for(let k=0;k<7;k++){const d=dyAdd(cy.s,k),st=cy.c.includes(d)?'done':k<i?'miss':k===i?'today':'future';if(st==='miss')miss++;slots.push({k:k+1,d,st,amt:cf.amts[k]})}
 return{on:!!cf.on,can:!!cf.on&&!done,done,day:i+1,slots,miss,amt:cf.amts[i],amts:cf.amts,streak:cy.c.length,prize:cf.prize.on?{n:PTAB.go25.n,p:PTAB.go25.p,dur:cf.prize.val+' '+cf.prize.unit}:null,next:toMid()}};
const spStat=()=>{const d=wibDay();if(!db.spd||db.spd.d!==d)db.spd={d,n:0,bal:0,c:{},log:(db.spd&&db.spd.log)||[]};return db.spd};
const spLabel=p=>p.l||(p.t==='disc'?'Diskon '+p.v+'%':p.t==='bal'?'Saldo Rp'+Number(p.v).toLocaleString('id-ID'):p.t==='plan'?'Premium '+p.v+' hari':'Belum beruntung');
const spView=(adm)=>{const c=spCfg();return{on:!!c.on,ttl:c.ttl,capBal:c.capBal,pr:c.pr.map(p=>({id:p.id,t:p.t,v:p.v,l:spLabel(p),...(adm?{w:p.w,mx:p.mx,cl:p.l||''}:{})}))}};
const dcOf=u=>u.dc&&u.dc.exp>Date.now()?u.dc:null;
const spState=u=>{const c=spCfg();return{on:!!c.on,can:!!c.on&&u.sp!==wibDay(),dc:dcOf(u),next:toMid()}};
const spSan=b=>{const c=SPD(),o={on:b.on?1:0,ttl:Math.min(168,Math.max(1,Math.floor(+b.ttl)||24)),capBal:Math.min(1e8,Math.max(0,Math.floor(+b.capBal)||0)),pr:[]};
 if(!Array.isArray(b.pr)||b.pr.length<2||b.pr.length>12)return null;const ids=new Set();
 for(const x of b.pr){const t=['disc','bal','plan','none'].includes(x.t)?x.t:null;if(!t)return null;let v=Math.floor(+x.v)||0;if(t==='disc')v=Math.min(90,Math.max(1,v));else if(t==='bal')v=Math.min(1e6,Math.max(1,v));else if(t==='plan')v=Math.min(30,Math.max(1,v));else v=0;
  let id=String(x.id||'').replace(/[^\w]/g,'').slice(0,10)||('p'+Math.random().toString(36).slice(2,7));while(ids.has(id))id+='x';ids.add(id);
  o.pr.push({id,t,v,w:Math.min(1000,Math.max(0,+x.w||0)),mx:Math.min(100000,Math.max(0,Math.floor(+x.mx)||0)),l:String(x.l||'').trim().slice(0,24)})}
 if(!o.pr.some(p=>p.w>0))return null;return o};
const rp0=n=>'Rp'+Number(n).toLocaleString('id-ID');
const alog=(u,a,d)=>{db.alog=db.alog||[];db.alog.unshift({t:Date.now(),by:u.name,a,d:String(d||'').slice(0,140)});if(db.alog.length>150)db.alog.length=150;sv()};
/* verifikasi langkah ke-2: password akun dicek ulang di server */
const vpw=(u,vp)=>{const n=Date.now();if(u.vl&&u.vl>n)return'Verifikasi dikunci. Coba lagi '+Math.ceil((u.vl-n)/6e4)+' menit lagi';if(typeof vp!=='string'||!vp||ph(vp,u.salt)!==u.ph){u.vf=(u.vf||0)+1;if(u.vf>=5){u.vf=0;u.vl=n+10*6e4;return'Password salah 5 kali. Verifikasi dikunci 10 menit'}return'Password salah ('+u.vf+'/5)'}u.vf=0;return null};
const isBanned=u=>{if(!u.ban)return false;if(u.bu&&u.bu<Date.now()){u.ban=0;u.ab=0;u.bw='';u.bu=0;u.st=0;sv();return false}return true};
const isAB=u=>!!(u.ab&&isBanned(u)&&!isRoot(u));
let ownC=null;const ownId=()=>{if(ownC&&db.users[ownC]&&isRoot(db.users[ownC]))return ownC;ownC=db.users['100001']&&isRoot(db.users['100001'])?'100001':(Object.keys(db.users).find(i=>isRoot(db.users[i]))||'100001');return ownC};
const banInfo=u=>isAB(u)?{u:u.bu||0,w:u.bw||'',id:ownId(),n:u.name}:0;
const hm=t=>new Date(t+7*36e5).toISOString().slice(11,16)+' WIB';
function postCom(u,k,b,nm){
 const adm=isAdm(u),n=Date.now();
 if(isBanned(u)&&!isRoot(u))return'Akunmu di-BAN dari komunitas'+(u.bu?' sampai '+hm(u.bu):' karena melanggar ketentuan');
 if(u.mute&&u.mute>n&&!isRoot(u))return'Kamu di-mute oleh Owner sampai '+hm(u.mute);
 if(db.lock&&!adm)return'Komunitas sedang dikunci oleh Owner. Hanya Owner yang bisa mengirim pesan.';
 u.rt=(u.rt||[]).filter(x=>n-x<5000);if(!adm&&u.rt.push(n)>5)return'Pelan-pelan, kamu terdeteksi spam';
 if(!adm&&db.nomedia&&k!=='text'&&k!=='stk')return'Kirim media sedang dimatikan oleh Owner';
 if(!adm&&db.novoice&&k==='aud')return'Pesan suara sedang dimatikan oleh Owner';
 if(db.slow&&!adm){const w=db.slow*1000-(n-(u.ls||0));if(w>0)return'Mode lambat aktif: tunggu '+Math.ceil(w/1000)+' detik lagi';u.ls=n}
 if(k==='aud'&&!adm){if(b.length>AUDM)return'Pesan suara member maksimal 30 detik';u.vo=(u.vo||[]).filter(x=>n-x<36e5);if(u.vo.length&&n-u.vo[u.vo.length-1]<20000)return'Tunggu 20 detik sebelum kirim pesan suara lagi';if(u.vo.length>=10)return'Batas pesan suara member 10 per jam. Coba lagi nanti';u.vo.push(n)}
 {const v=adm?null:k==='text'?mod(b):(nm&&BAD.test(nm)?['ban','Nama file berisi konten judi/ilegal']:null);if(v){if(v[0]==='ban'){u.ban=1;u.bw=v[1]}else if((u.st=(u.st||0)+1)>=3){u.ban=1;u.bw='Pelanggaran berulang di komunitas'}
  say(`🛡️ Pesan ${u.name} dihapus: ${v[1]}. ${u.ban?u.name+' telah di-BAN dari komunitas.':'Peringatan '+u.st+'/3.'}`);sv();return v[1]+(u.ban?' (kamu di-BAN)':'')}}
 push({i:Date.now()+Math.random(),t:Date.now(),u:u.id,k,b,n:nm});return''}

/* ===== LIVE STREAMING (hanya Owner utama yang siaran). Video dipancarkan lewat server (relay), tidak disimpan. ===== */
const CL=Buffer.from([0x1F,0x43,0xB6,0x75]);let live=null;
const liveV=()=>[...clients].filter(c=>c.r==='live'&&!c.host);
const lcast=(o,f)=>clients.forEach(c=>c.r==='live'&&(!f||f(c))&&wsend(c,o));
const wbin=(c,fr)=>{try{if(c.sock.writableLength>4e6){c.sock.destroy();return}c.sock.write(fr)}catch{}};
const bf=(t,b)=>frame(Buffer.concat([Buffer.from([t]),b]),0x82);
const topOf=L=>Object.entries(L.top).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([id,v])=>({id,name:(db.users[id]||{}).name||'?',v}));
const lpub=()=>live&&{on:1,fx:live.fx,title:live.title,host:live.hn,hid:live.host,t:live.t,v:liveV().length,kind:live.kind,mime:live.mime,cm:live.cm,g:live.gifts,top:topOf(live)};
function snapSync(){if(!live)return;const n=liveV().filter(c=>c.snap).length;const on=n>0&&live.kind==='webm';if(on!==live.snapOn){live.snapOn=on;clients.forEach(c=>c.host&&wsend(c,{t:'snap',on}))}}
function liveJoin(c){const u=c.u;
 if(!live){wsend(c,{t:'end',none:1});setTimeout(()=>{try{c.sock.end()}catch{}},300);return}
 if(c.host){live.hostGone=0;clients.forEach(o=>{if(o!==c&&o.host){try{o.sock.destroy()}catch{}}});wsend(c,{t:'hello',host:1,live:lpub(),mute:[...live.mute]});live.snapOn=null;snapSync();lcast({t:'resume'},x=>!x.host);return}
 if(live.kind==='jpg')c.snap=true;
 wsend(c,{t:'hello',live:lpub(),me:{id:u.id,role:pub(u).role},cmt:live.cmt.slice(-30),snap:!!c.snap,ad:live.ad,txt:live.txt,fx:live.fx,goal:live.goal,pin:live.pinc});
 if(live.kind==='webm'&&!c.snap){if(live.init){wbin(c,bf(1,live.init));if(live.cur.length)wbin(c,bf(1,live.cur));c.ready=1}}
 else if(live.jpg)wbin(c,bf(2,live.jpg));
 clients.forEach(h=>h.host&&wsend(h,{t:'j',u:{id:u.id,name:u.name,role:pub(u).role}}));snapSync()}
function liveLeft(c){if(!live)return;if(c.host){if(live)live.hostGone=Date.now();lcast({t:'pause'},x=>!x.host)}else snapSync()}
function hostBin(buf){if(!live||buf.length<2)return;const t=buf[0],p=buf.slice(1),n=Date.now();
 if(t===1&&live.kind==='webm'){
  if(!live.init){live.head=Buffer.concat([live.head||Buffer.alloc(0),p]);const k=live.head.indexOf(CL);if(k>=0){live.init=live.head.slice(0,k);live.cur=live.head.slice(k);live.head=null;
    liveV().forEach(c=>{if(!c.snap&&!c.ready){wbin(c,bf(1,live.init));wbin(c,bf(1,live.cur));c.ready=1}})}else if(live.head.length>2e6)live.head=null;return}
  const k=p.indexOf(CL);live.cur=k>=0?p.slice(k):Buffer.concat([live.cur,p]);if(live.cur.length>6e6)live.cur=Buffer.alloc(0);
  const fr=bf(1,p);liveV().forEach(c=>{if(c.ready&&!c.snap)wbin(c,fr)})}
 else if(t===2){if(n-live.lj<90)return;live.lj=n;live.jpg=p;const fr=bf(2,p);liveV().forEach(c=>{if(c.snap)wbin(c,fr)})}}
function liveText(c,m){const u=c.u,n=Date.now();if(!live||!m)return;
 if(c.host){
  if(m.t==='meta'){const kind=m.kind==='jpg'?'jpg':'webm';if(m.reset||!live.kind){live.kind=kind;live.mime=String(m.mime||'').slice(0,120);live.init=null;live.cur=Buffer.alloc(0);live.head=null;live.jpg=null;liveV().forEach(v=>{v.ready=0;if(kind==='jpg')v.snap=true});lcast({t:'reinit',kind,mime:live.mime},x=>!x.host);live.snapOn=null;snapSync()}}
  else if(m.t==='cm'){live.cm=!!m.on;lcast({t:'cm',on:live.cm})}
  else if(m.t==='title'){live.title=String(m.b||'').slice(0,60)||live.title;lcast({t:'title',b:live.title})}
  else if(m.t==='ad'){const a=m.a||{},k=['img','vid','emb'].includes(a.k)?a.k:null,src=String(a.src||'');if(!k)return;
   const dat=src.startsWith('data:');if(dat){if(src.length>2.4e6||!(k==='img'?/^data:image\//:/^data:video\//).test(src)||!/^data:[a-z]+\/[\w.+-]+(;[\w=.-]+)*;base64,[A-Za-z0-9+\/=]+$/.test(src))return wsend(c,{t:'warn',b:'File iklan tidak valid / terlalu besar'})}
   else{if(!/^https:\/\/[^\s"'<>]{4,500}$/.test(src))return wsend(c,{t:'warn',b:'Link iklan harus https'});if(k==='emb'){const hs=src.replace(/^https:\/\//,'').split(/[\/?#]/)[0].toLowerCase();if(!/(^|\.)(youtube\.com|youtube-nocookie\.com|tiktok\.com|instagram\.com|vimeo\.com|facebook\.com|dailymotion\.com|twitch\.tv|streamable\.com)$/.test(hs))return wsend(c,{t:'warn',b:'Situs tidak didukung untuk embed'})}}
   live.ad={id:n,k,src,lab:!!a.lab,title:String(a.title||'').slice(0,40),dur:Math.max(3,Math.min(300,+a.dur||10)),t:n};lcast({t:'ad',a:live.ad},x=>!x.host)}
  else if(m.t==='adend'){if(live.ad){live.ad=null;lcast({t:'adend'},x=>!x.host)}}
  else if(m.t==='txt'){const L=(Array.isArray(m.list)?m.list:[]).slice(0,8).map(x=>({id:String(x.id||'').slice(0,12),s:String(x.s||'').slice(0,90),c:/^#[0-9a-f]{6}$/i.test(x.c)?x.c:'#ffffff',z:Math.max(10,Math.min(64,+x.z||22)),x:Math.max(0,Math.min(1,+x.x||0)),y:Math.max(0,Math.min(1,+x.y||0)),b:x.b?1:0,bg:x.bg?1:0})).filter(x=>x.s);live.txt=L;lcast({t:'txt',list:L},x=>!x.host)}
  else if(m.t==='fx'){const TH=['neon','kaca','api','pelangi','es','retro'],AN=['slide','pop','glow','bounce'];live.fx={theme:TH.includes(m.theme)?m.theme:'neon',anim:AN.includes(m.anim)?m.anim:'slide'};lcast({t:'fx',fx:live.fx})}
  else if(m.t==='goal'){if(!m.goal){live.goal=null}else{const tg=Math.floor(+m.goal.target);if(!(tg>=1000)||tg>1e9)return;live.goal={title:String(m.goal.title||'Target gift').slice(0,30),target:tg,base:live.gifts}}lcast({t:'goal',goal:live.goal})}
  else if(m.t==='pin'){const cm=live.cmt.find(x=>x.t==='c'&&String(x.id)===String(m.id));live.pinc=cm?{id:cm.id,u:cm.u,b:cm.b}:null;lcast({t:'pin',c:live.pinc})}
  else if(m.t==='lslow'){live.lslow=Math.max(0,Math.min(60,Math.floor(+m.n)||0));lcast({t:'lslow',n:live.lslow})}
  else if(m.t==='c'){const b=String(m.b||'').trim().slice(0,150);if(b)lc(u,b)}
  return}
 if(m.t==='lk'){if(n-(c.lk||0)<150)return;c.lk=n;live.lkn++;if(!live.lkt)live.lkt=setTimeout(()=>{if(live){lcast({t:'lk',n:Math.min(live.lkn,30)});live.lkn=0;live.lkt=0}},600);return}
 if(m.t==='c'){const b=String(m.b||'').trim().slice(0,150);if(!b)return;
  if(!live.cm&&!isRoot(u))return wsend(c,{t:'warn',b:'Komentar sedang dimatikan oleh host'});
  if(isBanned(u)&&!isRoot(u))return wsend(c,{t:'warn',b:'Akunmu di-BAN'});
  if(((u.mute&&u.mute>n)||live.mute.has(u.id))&&!isRoot(u))return wsend(c,{t:'warn',b:'Kamu di-mute di live ini'});
  if(!isAdm(u)){if(n-(c.lc||0)<Math.max(1200,(live.lslow||0)*1000))return wsend(c,{t:'warn',b:live.lslow?'Mode lambat: tunggu '+live.lslow+' detik antar komentar':'Pelan-pelan ya'});c.lc=n;const v=mod(b);if(v)return wsend(c,{t:'warn',b:'Komentar ditolak: '+v[1]})}
  lc(u,b)}}
function lc(u,b){const o={t:'c',id:Date.now()+Math.random(),ts:Date.now(),u:{id:u.id,name:u.name,role:pub(u).role,av:pub(u).av,cs:csView(u)||undefined},b};live.cmt.push(o);if(live.cmt.length>60)live.cmt.shift();lcast(o)}
function endLive(reason){if(!live)return;const L=live;live=null;const sum={title:L.title,dur:Date.now()-L.t,gifts:L.gifts,peak:L.peak,top:topOf(L),reason};
 db.lastLive={t:L.t,dur:sum.dur,gifts:sum.gifts,peak:sum.peak,title:L.title};sv();
 clients.forEach(c=>{if(c.r==='live')wsend(c,{t:'end',sum:c.host?sum:{title:L.title,reason}})});
 setTimeout(()=>clients.forEach(c=>{if(c.r==='live'){try{c.sock.end()}catch{}}}),600);
 say('⏹️ Live "'+L.title+'" telah selesai. Terima kasih sudah menonton!')}
setInterval(()=>{if(!live)return;const n=Date.now(),v=liveV().length;live.peak=Math.max(live.peak,v);lcast({t:'v',n:v,g:live.gifts,top:topOf(live)});
 if(live.hostGone&&n-live.hostGone>45000)endLive('Siaran terputus');else if(!live.hostGone&&!clients.size)endLive('Siaran berhenti');else if(n-live.t>8*36e5)endLive('Durasi maksimum 8 jam tercapai');
 else if(!live.kind&&n-live.t>120000)endLive('Host tidak memulai siaran')},3000);
/* ===== ONTEL RIDER ===== */
const OTC=()=>db.otc||(db.otc={on:1,mul:1,cap:6000});
const OPRM={fn3:300,fn4:600,tx2:350,tx4:400,tx5:350,tx6:500,tx7:250,ft3:300,ft4:250,tr3:150,ac5:200,ac7:300,ac8:100,ac9:120};
const ODB={ft:0,fc:'#1d1d1f',c2:'#d9b44a',fn:2,tx:0,rc:'#cfd3d8',tr:0,sd:0,sc:'#5a3a22',hb:0,gc:'#2a2a2a',ac:19,dc:0,dcc:'#ffffff',nm:'',wh:0};
const ODR={sk:2,hr:0,hc:0,ht:0,hcl:'#222222',ou:0,oc:'#2f6fdb',pt:0,pc:'#2b2f3a',sh:1,sc:'#f2f2f2',ra:0,bd:1};
const OSK=[
 ['klasik','Ontel Klasik Hitam','biasa',0,{ft:0,fc:'#1d1d1f',c2:'#d9b44a',fn:2,ac:19}],
 ['tentara','Ontel Hijau Tentara','biasa',0,{ft:0,fc:'#3d4a2a',c2:'#8a7a3a',fn:0,ac:19,tr:0}],
 ['jengkired','Jengki Merah','biasa',0,{ft:2,fc:'#c4262e',c2:'#f2f2f2',fn:2,dc:1,dcc:'#f2f2f2',ac:3,sd:1,sc:'#222222'}],
 ['kumbang','Kumbang Biru','biasa',0,{ft:0,fc:'#1f3f7a',c2:'#e0e0e0',fn:2,ac:19,tr:1}],
 ['bmxjingga','BMX Oranye','biasa',0,{ft:4,fc:'#e0572a',c2:'#111111',fn:1,hb:3,ac:0,sd:3,sc:'#111111',tr:0}],
 ['fixputih','Fixie Putih','biasa',0,{ft:5,fc:'#f2f2f2',c2:'#d1342a',fn:2,hb:1,ac:0,sd:1,sc:'#222222',tr:1}],
 ['wanita','Ontel Wanita Tosca','biasa',120,{ft:1,fc:'#2fb5a6',c2:'#f2f2f2',fn:2,ac:23,tr:1,sc:'#f2f2f2'}],
 ['pink','Ontel Pink Manis','biasa',150,{ft:1,fc:'#e0508a',c2:'#f2f2f2',fn:2,ac:23,dc:7,dcc:'#ffffff',sc:'#f2f2f2'}],
 ['kawung','Batik Kawung','langka',400,{ft:0,fc:'#6a3a1c',c2:'#e8c88a',fn:2,tx:1,ac:19,sc:'#3a2410'}],
 ['kuning','Lowrider Kuning','langka',450,{ft:3,fc:'#f2c200',c2:'#111111',fn:2,hb:4,sd:2,sc:'#111111',ac:0,tr:1}],
 ['hijaudaun','Jengki Hijau Daun','langka',380,{ft:2,fc:'#2e8a4c',c2:'#f2e8c0',fn:1,dc:1,dcc:'#f2e8c0',ac:3,tr:1}],
 ['kopi','Ontel Dutch Coklat','langka',500,{ft:0,fc:'#5a3a22',c2:'#e8d4a8',fn:1,ac:27,tr:2,sc:'#c08a50',gc:'#7a4a22'}],
 ['stealth','Hitam Doff Stealth','langka',550,{ft:5,fc:'#141414',c2:'#2a2a2a',fn:0,hb:2,ac:0,rc:'#222222',sd:1,sc:'#111111'}],
 ['biru','Biru Laut Metalik','epik',900,{ft:0,fc:'#1c5cc8',c2:'#cfe3ff',fn:3,ac:19,tr:1}],
 ['merahputih','Merah Putih 17-an','epik',1000,{ft:0,fc:'#d1202a',c2:'#ffffff',fn:2,dc:5,ac:51,tr:1,sc:'#8a1018'}],
 ['parang','Batik Parang Sultan','epik',1100,{ft:0,fc:'#3a2410',c2:'#e0b868',fn:2,tx:2,ac:19,sc:'#e0b868'}],
 ['karbon','Karbon Balap','epik',1200,{ft:5,fc:'#202226',c2:'#ff3a2a',fn:2,tx:4,hb:2,ac:0,rc:'#ff3a2a',sd:1,sc:'#111111'}],
 ['api','Api Jalanan','epik',1300,{ft:4,fc:'#111111',c2:'#ff6a00',fn:2,tx:6,hb:3,ac:0,sd:3,sc:'#ff6a00'}],
 ['catur','Pasar Malam Catur','epik',900,{ft:2,fc:'#f2f2f2',c2:'#111111',fn:2,tx:7,ac:3}],
 ['loreng','Safari Loreng','epik',1000,{ft:0,fc:'#566b3a',c2:'#2e3a1e',fn:0,tx:5,ac:19}],
 ['neon','Neon Malam','legenda',2500,{ft:5,fc:'#0c0c14',c2:'#25f0ff',fn:3,hb:2,ac:128+8*0,dc:4,dcc:'#25f0ff',rc:'#25f0ff',sd:1,sc:'#25f0ff'}],
 ['krom','Krom Perak Mengkilap','legenda',3000,{ft:0,fc:'#e8ecf0',c2:'#aab2ba',fn:4,ac:19,tr:1,rc:'#ffffff'}],
 ['emas','Ontel Emas Sultan','legenda',4500,{ft:0,fc:'#e8b830',c2:'#fff0b0',fn:4,ac:147,tr:2,sc:'#5a2a10',dc:9,dcc:'#7a1f1f',gc:'#5a2a10'}],
 ['kerajaan','Sepeda Kerajaan','legenda',5000,{ft:3,fc:'#4a1d8a',c2:'#ffd24a',fn:3,tx:1,hb:4,sd:2,sc:'#ffd24a',dc:3,dcc:'#ffd24a',ac:0,tr:1}]];
const OLK=[
 ['anakkota','Anak Kota','biasa',0,{sk:2,hr:1,hc:0,ht:0,ou:0,oc:'#2f6fdb',pt:0,pc:'#2b2f3a',sh:1,sc:'#f2f2f2'}],
 ['pelajar','Si Pelajar','biasa',0,{sk:3,hr:0,ht:0,ou:4,oc:'#f2f2f2',pt:0,pc:'#b0202a',sh:1,sc:'#f2f2f2',ra:8}],
 ['petani','Pak Tani','biasa',0,{sk:5,hr:6,ht:3,ou:0,oc:'#6a7a3a',pt:1,pc:'#4a3a2a',sh:0,sc:'#444444',bd:2}],
 ['kang','Kang Ronda','biasa',100,{sk:4,hr:0,ht:2,ou:0,oc:'#e0e0e0',pt:2,pc:'#2a4a8a',sh:0,sc:'#444444'}],
 ['haji','Pak Haji','langka',300,{sk:3,hr:6,ht:2,ou:5,oc:'#f2f2f2',pt:2,pc:'#1f5a3a',sh:0,sc:'#444444',bd:2}],
 ['hijab','Mbak Hijab','langka',300,{sk:2,hr:0,ht:8,hcl:'#e0508a',ou:5,oc:'#e0508a',pt:3,pc:'#6a2a50',sh:1,sc:'#f2f2f2',bd:0}],
 ['ojol','Mas Ojol','langka',350,{sk:3,hr:0,ht:1,hcl:'#1f8a4c',ou:6,oc:'#1f8a4c',pt:0,pc:'#222222',sh:1,sc:'#222222',ra:2}],
 ['skate','Anak Skate','langka',400,{sk:2,hr:7,hc:7,ht:5,hcl:'#e0572a',ou:7,oc:'#222222',pt:0,pc:'#4a5a6a',sh:1,sc:'#e0572a'}],
 ['batik','Seniman Batik','epik',700,{sk:3,hr:2,hc:0,ht:6,hcl:'#6a3a1c',ou:2,oc:'#7a3a1c',pt:0,pc:'#222222',sh:2,sc:'#222222',ra:1}],
 ['pro','Pesepeda Pro','epik',800,{sk:2,hr:0,ht:1,hcl:'#ff3a2a',ou:1,oc:'#ff3a2a',pt:1,pc:'#111111',sh:1,sc:'#ffffff',ra:33,bd:0}],
 ['pejuang','Pejuang 17an','epik',900,{sk:3,hr:1,ht:4,hcl:'#d1202a',ou:0,oc:'#ffffff',pt:0,pc:'#d1202a',sh:1,sc:'#ffffff',ra:4}],
 ['sultan','Sultan Jawa','legenda',2000,{sk:2,hr:0,ht:6,hcl:'#3a2410',ou:2,oc:'#2a1a0a',pt:2,pc:'#e0b868',sh:2,sc:'#111111',ra:0}]];
const mkC=(arr,base,k)=>arr.map(x=>({id:x[0],n:x[1],r:x[2],p:x[3],[k]:Object.assign({},base,x[4])}));
const OCAT_PUB={skins:mkC(OSK,ODB,'b'),looks:mkC(OLK,ODR,'rd')};
const hexOK=v=>typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v);
const iN=(v,lo,hi,d)=>{v=Math.floor(+v);return v>=lo&&v<=hi?v:d};
function otImpl(b){const k=[];for(const[a,key]of[['fn','fn'],['tx','tx'],['ft','ft'],['tr','tr']]){if(OPRM[key+b[a]])k.push(key+b[a])}for(let i=0;i<10;i++)if(b.ac&(1<<i)&&OPRM['ac'+i])k.push('ac'+i);return k}
function otClean(b,r,own){b=b||{};r=r||{};const B={ft:iN(b.ft,0,5,0),fn:iN(b.fn,0,4,2),tx:iN(b.tx,0,7,0),tr:iN(b.tr,0,3,0),sd:iN(b.sd,0,3,0),hb:iN(b.hb,0,4,0),ac:iN(b.ac,0,1023,0),dc:iN(b.dc,0,9,0),wh:0};
 for(const k of['fc','c2','rc','sc','gc','dcc'])B[k]=hexOK(b[k])?b[k].toLowerCase():ODB[k];B.nm=String(b.nm||'').toUpperCase().replace(/[^A-Z0-9 ]/g,'').slice(0,10);
 const R={sk:iN(r.sk,0,7,2),hr:iN(r.hr,0,7,0),hc:iN(r.hc,0,7,0),ht:iN(r.ht,0,8,0),ou:iN(r.ou,0,7,0),pt:iN(r.pt,0,3,0),sh:iN(r.sh,0,3,1),ra:iN(r.ra,0,63,0),bd:iN(r.bd,0,2,1)};
 for(const k of['hcl','oc','pc','sc'])R[k]=hexOK(r[k])?r[k].toLowerCase():ODR[k];
 for(const k of otImpl(B))if(!own.includes(k))throw new Error('Item premium belum dibeli: '+k.toUpperCase()+' (harga '+OPRM[k]+' koin)');
 return{b:B,r:R}}
const otOf=u=>{if(!u.ot)u.ot={c:100,own:[],cur:{b:Object.assign({},ODB),r:Object.assign({},ODR)},sl:[],st:{score:0,coins:0,races:0,rb:{},dist:0},hr:{t:0,c:0},rr:{d:'',n:0}};return u.ot};
const otPub=u=>{const o=otOf(u);return{n:u.name,c:o.c,own:o.own,cur:o.cur,sl:o.sl,st:o.st}};
const otClients=()=>[...clients].filter(c=>c.r==='ont'&&c.o);
function otCap(o,a){const cf=OTC(),hr=Math.floor(Date.now()/36e5);if(!o.hr||o.hr.t!==hr)o.hr={t:hr,c:0};a=Math.round(a*(cf.mul||1)*fxEvI().mult);const room=Math.max(0,(cf.cap||6000)-o.hr.c);a=Math.min(a,room);o.hr.c+=a;return a}
function otRefresh(u){otClients().forEach(c=>{if(c.u.id===u.id)c.o.known=new Set();else c.o.known.delete(u.id)})}
const OTR={kota:{len:480,rw:260},raya:{len:600,rw:320},gp:{len:2160,rw:900}};
let otLb={t:0,v:{}};
function otTop(k){if(Date.now()-otLb.t>30000){otLb={t:Date.now(),v:{}}}if(otLb.v[k])return otLb.v[k];const arr=[];for(const id in db.users){const u=db.users[id],o=u.ot;if(!o||isAB(u))continue;const v=k==='coin'?o.st.coins:k==='score'?o.st.score:(o.st.rb&&o.st.rb.raya);if(!v)continue;arr.push({id,n:u.name,v})}arr.sort((a,b)=>k==='race'?a.v-b.v:b.v-a.v);return otLb.v[k]=arr.slice(0,15)}
function otRoute(r,u,S,m,b){const cf=OTC();if(!cf.on&&!isRoot(u))return ER(r,403,'Ontel Rider sedang ditutup Owner');const o=otOf(u),sub=S[2],now=Date.now();
 if(sub==='me'&&m==='GET')return J(r,200,{on:!!cf.on,me:otPub(u),cat:OCAT_PUB,prm:OPRM,n:otClients().length});
 if(sub==='save'&&m==='POST'){let cl;try{cl=otClean(b.b,b.r,o.own)}catch(e){return ER(r,400,e.message)}o.cur=cl;sv();otRefresh(u);return J(r,200,{ok:1,me:otPub(u)})}
 if(sub==='slot'&&m==='POST'){const i=iN(b.i,0,5,-1);if(i<0)return ER(r,400,'Slot tidak valid');let cl;try{cl=otClean(b.b,b.r,o.own)}catch(e){return ER(r,400,e.message)}o.sl[i]={n:String(b.n||'Rancangan').replace(/[<>]/g,'').slice(0,18),b:cl.b,r:cl.r};for(let k=0;k<6;k++)if(!o.sl[k])o.sl[k]=null;sv();return J(r,200,{ok:1,me:otPub(u)})}
 if(sub==='buy'&&m==='POST'){const k=String(b.k),id=String(b.id||'');let price=0,add=[id],nm='';
  if(k==='pm'){if(!OPRM[id])return ER(r,400,'Item tidak ada');price=OPRM[id]}
  else if(k==='sk'||k==='lk'){const it=(k==='sk'?OSK:OLK).find(x=>k+'_'+x[0]===id);if(!it)return ER(r,400,'Item tidak ada');price=it[3];if(k==='sk')add=add.concat(otImpl(Object.assign({},ODB,it[4])))}
  else return ER(r,400,'Jenis tidak valid');
  if(o.own.includes(id))return ER(r,400,'Sudah kamu miliki');if(o.c<price)return ER(r,400,'Koin ontel kurang. Butuh '+price+', punya '+o.c);o.c-=price;for(const a of add)if(!o.own.includes(a))o.own.push(a);sv();return J(r,200,{ok:1,me:otPub(u)})}
 if(sub==='earn'&&m==='POST'){const el=Math.max(1,(now-(o._el||now-10000))/1e3);o._el=now;let coin=iN(b.coin,0,80,0),sc=iN(b.score,0,6000,0);coin=Math.min(coin,Math.floor(el*1.4)+10);sc=Math.min(sc,Math.floor(el*80)+250);let pay=otCap(o,coin);const sp=otCap(o,Math.min(150,Math.floor(sc/45)));pay+=sp;
  o.c+=pay;o.st.coins+=pay;o.st.score+=sc;o.st.dist+=Math.min(3000,Math.max(0,Math.floor(+b.dist)||0));sv();return J(r,200,{ok:1,pay,me:otPub(u)})}
 if(sub==='race'&&m==='POST'){const R=OTR[String(b.id)];if(!R)return ER(r,400,'Balapan tidak ada');const t=Math.round(+b.t*10)/10,pos=iN(b.pos,1,6,6);if(!(t>0))return ER(r,400,'Data tidak valid');if(t<R.len/11.5)return ER(r,400,'Waktu tidak masuk akal');if(now-(o._rl||0)<20000)return ER(r,429,'Tunggu sebentar sebelum balapan lagi');o._rl=now;
  const dk=wibDay();if(!o.rr||o.rr.d!==dk)o.rr={d:dk,n:0};let pay=0;if(o.rr.n<10){o.rr.n++;pay=otCap(o,Math.round(R.rw*[1,.6,.4,.2,.1,.05][pos-1]))}o.c+=pay;o.st.coins+=pay;o.st.races++;let pb=false;if(!o.st.rb)o.st.rb={};if(!o.st.rb[b.id]||t<o.st.rb[b.id]){o.st.rb[b.id]=t;pb=true}sv();return J(r,200,{ok:1,pay,pb,me:otPub(u)})}
 if(sub==='top'&&m==='GET'){const k=['coin','score','race'].includes(S[3])?S[3]:'coin';return J(r,200,{k,top:otTop(k).map(x=>({n:x.n,v:x.v,me:x.id===u.id}))})}
 return ER(r,404,'Tidak ditemukan')}
/* WS */
function otJoin(c){const u=c.u;if(!OTC().on){wsend(c,{t:'off',b:'Ontel Rider sedang ditutup Owner'});setTimeout(()=>{try{c.sock.end()}catch{}},200);return}
 if(isAB(u)){wsend(c,{t:'off',b:'Kamu tidak bisa masuk sekarang'});setTimeout(()=>{try{c.sock.end()}catch{}},200);return}
 clients.forEach(o=>{if(o!==c&&o.r==='ont'&&o.u.id===u.id){wsend(o,{t:'off',b:'Akunmu masuk dari perangkat lain'});try{o.sock.end()}catch{}}});
 c.o={x:60,y:0,z:-30,h:0,p:0,ro:0,wr:0,cr:0,st:0,em:0,emt:0,sd:0,known:new Set(),ts:0,lc:0};wsend(c,{t:'hi',id:u.id,n:otClients().length})}
function otLeft(c){if(!c.o)return;otClients().forEach(o=>{if(o!==c)wsend(o,{t:'lf',id:c.u.id})})}
const ocl=(v,lo,hi)=>{v=+v;return Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):0};
function otMsg(c,m){const u=c.u,o=c.o;if(!o||!m||typeof m.t!=='string')return;const now=Date.now();
 if(m.t==='s'&&Array.isArray(m.p)){if(now-o.ts<60)return;o.ts=now;const p=m.p;o.x=ocl(p[0],-420,420);o.y=ocl(p[1],-5,60);o.z=ocl(p[2],-420,420);o.h=ocl(p[3],-50,50);o.p=ocl(p[4],-7,7);o.ro=ocl(p[5],-7,7);o.wr=ocl(p[6],-7,7);o.cr=ocl(p[7],-7,7);o.st=ocl(p[8],-1,1);o.em=iN(p[9],0,40,0);o.emt=ocl(p[10],0,30);o.sd=ocl(p[11],0,1)}
 else if(m.t==='who'){const t=otClients().find(x=>x.u.id===String(m.id));if(t){const ot=otOf(t.u);wsend(c,{t:'pl',id:t.u.id,n:t.u.name,b:ot.cur.b,r:ot.cur.r,lv:Math.floor(Math.sqrt((ot.st.score||0)/120))+1,rl:isRoot(t.u)?1:0})}}
 else if(m.t==='cfg'){otRefresh(u)}
 else if(m.t==='ch'){if(now-o.lc<1200)return;o.lc=now;const tx=String(m.m||'').replace(/\s+/g,' ').replace(/[<>]/g,'').trim().slice(0,60);if(!tx)return;otClients().forEach(x=>wsend(x,{t:'ch',id:u.id,n:u.name,m:tx}))}
 else if(m.t==='bell'){if(now-(o.lb||0)<800)return;o.lb=now;otClients().forEach(x=>{if(x!==c&&Math.hypot(x.o.x-o.x,x.o.z-o.z)<60)wsend(x,{t:'bell',id:u.id})})}}
setInterval(()=>{const L=otClients();if(!L.length)return;const r2=v=>Math.round(v*100)/100;for(const c of L){const near=[];for(const x of L){if(x===c)continue;const d=Math.hypot(x.o.x-c.o.x,x.o.z-c.o.z);if(d<240)near.push([d,x])}near.sort((a,b)=>a[0]-b[0]);
  wsend(c,{t:'sn',n:L.length,p:near.slice(0,24).map(([d,x])=>[x.u.id,r2(x.o.x),r2(x.o.y),r2(x.o.z),r2(x.o.h),r2(x.o.p),r2(x.o.ro),r2(x.o.wr),r2(x.o.cr),r2(x.o.st),x.o.em,r2(x.o.emt),r2(x.o.sd)])})}},100);

/* ===== UJIAN ZENIXORA ===== */
const EXB={};
EXB.umum=`Ibu kota Jepang?|Tokyo|Kyoto|Osaka|Seoul
Planet terbesar di tata surya?|Jupiter|Saturnus|Neptunus|Bumi
Samudra terluas di dunia?|Pasifik|Atlantik|Hindia|Arktik
Siapa proklamator kemerdekaan Indonesia bersama Soekarno?|Mohammad Hatta|Sutan Sjahrir|Ki Hajar Dewantara|Soedirman
Tahun kemerdekaan Indonesia?|1945|1944|1949|1950
Gunung tertinggi di dunia?|Everest|K2|Kilimanjaro|Fuji
Benua terkecil di dunia?|Australia|Eropa|Antartika|Afrika
Hewan darat tercepat di dunia?|Cheetah|Singa|Kuda|Rusa
Mata uang Jepang?|Yen|Won|Yuan|Baht
Lambang sila pertama Pancasila?|Bintang|Rantai|Pohon beringin|Kepala banteng
Alat musik tradisional Jawa Barat?|Angklung|Sasando|Tifa|Kolintang
Bahasa resmi Brasil?|Portugis|Spanyol|Inggris|Prancis
Jumlah hari dalam satu tahun kabisat?|366|365|364|367
Logam yang berwujud cair pada suhu ruang?|Raksa|Besi|Tembaga|Aluminium
Pencipta lagu Indonesia Raya?|W.R. Supratman|Ismail Marzuki|Kusbini|C. Simanjuntak
Candi Buddha terbesar di dunia?|Borobudur|Prambanan|Mendut|Sewu
Menara Eiffel terdapat di negara?|Prancis|Italia|Inggris|Jerman
Campuran warna biru dan kuning menghasilkan?|Hijau|Ungu|Oranye|Cokelat
Jumlah pemain satu tim sepak bola di lapangan?|11|9|10|12
Pahlawan wanita dari Aceh?|Cut Nyak Dien|R.A. Kartini|Dewi Sartika|Martha Christina Tiahahu
Hari Sumpah Pemuda diperingati setiap tanggal?|28 Oktober|17 Agustus|2 Mei|20 Mei
Tarian tradisional dari Bali?|Kecak|Saman|Jaipong|Piring
Ibu kota Australia?|Canberra|Sydney|Melbourne|Perth
Benda langit yang mengelilingi Bumi?|Bulan|Mars|Venus|Matahari
Rumah adat Minangkabau?|Rumah Gadang|Joglo|Honai|Tongkonan
Rumah adat Toraja?|Tongkonan|Honai|Joglo|Rumah Gadang
Mata uang Inggris?|Poundsterling|Euro|Dolar|Franc
Penemu bola lampu praktis yang umum diakui?|Thomas Edison|Nikola Tesla|Isaac Newton|Albert Einstein
Ibu kota Thailand?|Bangkok|Hanoi|Manila|Jakarta
Olahraga yang identik dengan turnamen Wimbledon?|Tenis|Golf|Kriket|Renang
Hewan khas Pulau Komodo?|Komodo|Orangutan|Harimau|Badak
Jumlah sisi pada segitiga?|3|4|5|6
Kota yang dijuluki Kota Pahlawan?|Surabaya|Bandung|Medan|Semarang
Pesawat terbang pertama dibuat oleh?|Wright bersaudara|Edison|Newton|Bell
Bunga melati disebut sebagai?|Puspa Bangsa|Puspa Pesona|Puspa Langka|Puspa Indah
Alat musik Nusa Tenggara Timur yang dipetik dari daun lontar?|Sasando|Angklung|Tifa|Gamelan
Benua tempat Mesir berada?|Afrika|Asia|Eropa|Amerika`;
EXB.ipa=`Rumus kimia air?|H2O|CO2|O2|NaCl
Gas yang dihirup manusia untuk bernapas?|Oksigen|Nitrogen|Karbon dioksida|Hidrogen
Planet terdekat dari Matahari?|Merkurius|Venus|Mars|Bumi
Organ pemompa darah?|Jantung|Paru-paru|Hati|Ginjal
Proses tumbuhan membuat makanan?|Fotosintesis|Respirasi|Transpirasi|Fermentasi
Satuan gaya?|Newton|Joule|Watt|Pascal
Titik didih air murni pada 1 atm?|100 °C|90 °C|80 °C|120 °C
Zat hijau daun?|Klorofil|Hemoglobin|Melanin|Keratin
Hewan yang bertelur sekaligus menyusui?|Platipus|Kelelawar|Paus|Lumba-lumba
Lapisan atmosfer tempat terjadinya cuaca?|Troposfer|Stratosfer|Mesosfer|Termosfer
Satuan energi?|Joule|Newton|Watt|Volt
Gas rumah kaca utama?|Karbon dioksida|Oksigen|Helium|Argon
Simbol unsur emas?|Au|Ag|Fe|Gd
Simbol unsur besi?|Fe|Ir|Be|Fr
Bagian sel yang mengatur aktivitas sel?|Inti sel|Ribosom|Vakuola|Dinding sel
Alat ukur suhu?|Termometer|Barometer|Higrometer|Amperemeter
Alat ukur tekanan udara?|Barometer|Termometer|Voltmeter|Neraca
Sumber energi utama bumi?|Matahari|Bulan|Angin|Batu bara
Benda yang dapat ditarik magnet?|Besi|Plastik|Kayu|Kaca
Perubahan wujud dari cair menjadi gas?|Menguap|Mencair|Membeku|Mengkristal
Kecepatan sama dengan jarak dibagi?|Waktu|Massa|Gaya|Luas
Proses pembelahan sel tubuh?|Mitosis|Osmosis|Difusi|Evolusi
Bagian darah pembawa oksigen?|Sel darah merah|Sel darah putih|Trombosit|Plasma
Tulang terpanjang pada manusia?|Tulang paha|Tulang betis|Tulang lengan atas|Tulang rusuk
Nilai pH netral?|7|0|14|5
Hewan pemakan tumbuhan disebut?|Herbivora|Karnivora|Omnivora|Insektivora
Gelombang bunyi memerlukan?|Medium perambatan|Ruang hampa|Cahaya|Listrik
Rotasi Bumi menyebabkan?|Siang dan malam|Pergantian musim|Gerhana|Pasang naik saja
Gaya yang menarik benda ke pusat bumi?|Gravitasi|Gesek|Magnet|Pegas
Jumlah planet di tata surya?|8|9|7|10`;
EXB.indo=`Antonim kata "rajin"?|Malas|Giat|Tekun|Ulet
Sinonim kata "cantik"?|Elok|Buruk|Jelek|Kasar
Kalimat yang menggunakan huruf kapital dengan benar?|Budi pergi ke Bandung.|budi pergi ke bandung.|Budi pergi ke bandung.|budi Pergi Ke Bandung.
Kata ulang "buku-buku" bermakna?|Banyak|Sedikit|Satu|Tidak ada
Imbuhan me- pada kata "tulis" menjadi?|Menulis|Mentulis|Metulis|Menggulis
Majas yang membandingkan memakai kata "seperti" disebut?|Simile|Hiperbola|Ironi|Metafora
Majas yang melebih-lebihkan?|Hiperbola|Litotes|Personifikasi|Ironi
Ide pokok paragraf disebut juga?|Gagasan utama|Judul|Kesimpulan|Ilustrasi
Lawan kata "tinggi"?|Rendah|Besar|Panjang|Lebar
Puisi lama yang berisi sampiran dan isi?|Pantun|Syair|Gurindam|Mantra
Penulis novel Laskar Pelangi?|Andrea Hirata|Tere Liye|Habiburrahman El Shirazy|Pramoedya Ananta Toer
Penulis novel Bumi Manusia?|Pramoedya Ananta Toer|Andrea Hirata|Chairil Anwar|Buya Hamka
Chairil Anwar dikenal sebagai?|Penyair|Pelukis|Penyanyi|Pemahat
Tanda baca di akhir kalimat tanya?|Tanda tanya|Tanda seru|Koma|Titik koma
Arti ungkapan "meja hijau"?|Pengadilan|Meja berwarna hijau|Kantin|Taman
Arti ungkapan "kepala batu"?|Keras kepala|Pintar|Penakut|Dermawan
Arti ungkapan "panjang tangan"?|Suka mencuri|Tangannya panjang|Dermawan|Rajin
Jenis kata "berlari"?|Kata kerja|Kata sifat|Kata benda|Kata tugas
Jenis kata "indah"?|Kata sifat|Kata kerja|Kata benda|Kata ganti
Kata ganti orang pertama jamak yang tidak mencakup lawan bicara?|Kami|Kita|Mereka|Kalian
Teks yang menceritakan kejadian berurutan disebut teks?|Naratif|Deskripsi|Eksposisi|Argumentasi
Singkatan "dll." berarti?|Dan lain-lain|Dan lalu lalang|Dalam lingkup luas|Di luar lingkup
Kalimat yang terdiri dari satu klausa disebut kalimat?|Tunggal|Majemuk|Kompleks|Retoris
Kata "ayah" dan "bapak" memiliki hubungan?|Sinonim|Antonim|Homonim|Hiponim`;
EXB.ing=`Arti "book"?|Buku|Meja|Pensil|Kursi
Arti "red"?|Merah|Biru|Hijau|Kuning
Bentuk lampau (past) dari "go"?|Went|Goed|Gone|Going
Bentuk jamak dari "child"?|Children|Childs|Childes|Childrens
I ___ a student.|am|is|are|be
She ___ to school every day.|goes|go|going|gone
Lawan kata "big"?|Small|Large|Huge|Tall
Jawaban untuk "Thank you"?|You're welcome|Good night|Goodbye|See you
Arti "apple"?|Apel|Jeruk|Pisang|Mangga
Arti "Monday"?|Senin|Selasa|Rabu|Minggu
Past participle dari "eat"?|Eaten|Ate|Eated|Eating
They ___ playing football now.|are|is|am|was
"Beautiful" termasuk jenis kata?|Adjective|Noun|Verb|Adverb
Lawan kata "hot"?|Cold|Warm|Hot|Boiling
Arti "water"?|Air|Api|Angin|Tanah
Angka "twelve"?|12|2|20|21
"Good morning" diucapkan pada?|Pagi hari|Siang hari|Malam hari|Sore hari
He has two ___.|brothers|brother|brothery|broths
"Where do you live?" menanyakan?|Tempat tinggal|Umur|Nama|Hobi
"Quickly" termasuk jenis kata?|Adverb|Adjective|Noun|Verb`;
EXB.astra=`Nama aplikasi AI ini?|Zenixora|Nova AI|Orion AI|Lumo AI
Game sepeda dunia terbuka di Zenixora Play?|Ontel Rider|Brohaven|Kuis|Turnamen
Menu tempat game di Zenixora disebut?|Zenixora Play|Zenixora Mart|Zenixora Care|Zenixora Bank
Pusat pengaturan khusus pemilik aplikasi disebut?|Owner Hub|Game Hub|Chat Hub|Wallet Hub
Ontel adalah sebutan untuk?|Sepeda|Mobil|Perahu|Pesawat
Kotak Misteri berisi?|Hadiah acak|Soal ujian|Lagu|Wallpaper tetap
Fitur Tagihan QR digunakan untuk?|Pembayaran|Memutar musik|Mengobrol dengan AI|Mengganti tema
Toko Kosmetik menjual?|Item tampilan|Obat|Makanan|Pulsa
Tujuan fitur Kuis?|Menguji pengetahuan|Menghapus akun|Mengunduh musik|Merekam layar
Pemain Ontel Rider mengumpulkan?|Koin|Tiket pesawat|Pulsa|Kartu SIM
Hadiah dari ujian Zenixora berupa?|Poin dan saldo|Hanya stiker|Hanya pulsa|Tidak ada
KKM singkatan dari?|Kriteria Ketuntasan Minimal|Kartu Kredit Mini|Kode Kunci Master|Kelas Khusus Matematika
Untuk mengumpulkan jawaban ujian, pemain menekan tombol?|Kirim|Hapus|Keluar|Salin
Sebelum bermain Ontel Rider di ponsel sebaiknya?|Memutar layar ke landscape|Mematikan layar|Menutup aplikasi|Mengosongkan saldo
Siapa yang mengatur ujian di Zenixora?|Owner|Tamu|Pengguna anonim|Bot lain
Waktu pada ujian berjalan secara?|Hitung mundur|Maju tanpa batas|Berhenti sendiri|Acak
Jika waktu ujian habis, jawaban akan?|Terkirim otomatis|Dihapus|Diulang gratis|Disembunyikan
Peringkat poin ditampilkan pada?|Papan peringkat|Galeri|Kamera|Kontak
Lagu bawaan Zenixora dapat didengar lewat?|Menu Musik|Menu Kamera|Menu Kalkulator|Menu Peta
Nilai di Zenixora dilaporkan dalam skala?|0 sampai 100|1 sampai 5|A sampai Z|0 sampai 10 saja
Pengguna masuk ke Zenixora dengan cepat memakai akun?|Google|Fax|Telegram lama|Surat
Saldo Zenixora dapat bertambah dari?|Hadiah ujian|Menghapus chat|Mematikan layar|Menutup tab
Pemilik lagu di Zenixora bisa mendapat saldo dari?|Jumlah pendengar|Jumlah huruf judul|Warna sampul|Ukuran layar`;
const EXLB={umum:'Pengetahuan Umum',ipa:'IPA',indo:'Bahasa Indonesia',ing:'Bahasa Inggris',astra:'Seputar Zenixora',mtk:'Matematika'};
const EXP={};for(const k in EXB)EXP[k]=EXB[k].split('\n').map(l=>{const p=l.split('|');return{q:p[0],o:p.slice(1,5),a:0,bk:k}});
const rint=(a,b)=>a+Math.floor(Math.random()*(b-a+1));
function mtkGen(){const t=rint(0,7);let q,v;
 if(t===0){const a=rint(12,99),b=rint(12,99);q=a+' + '+b+' = ?';v=a+b}
 else if(t===1){const a=rint(60,199),b=rint(11,59);q=a+' - '+b+' = ?';v=a-b}
 else if(t===2){const a=rint(6,19),b=rint(6,19);q=a+' x '+b+' = ?';v=a*b}
 else if(t===3){const b=rint(3,15),v0=rint(4,30);q=(b*v0)+' : '+b+' = ?';v=v0}
 else if(t===4){const a=rint(3,15);q='Hasil dari '+a+' pangkat 2 adalah?';v=a*a}
 else if(t===5){const p=[10,20,25,50][rint(0,3)],n=rint(2,20)*20;q=p+'% dari '+n+' adalah?';v=n*p/100}
 else if(t===6){const a=rint(2,9),x=rint(2,15),b=rint(1,20);q='Jika '+a+'x + '+b+' = '+(a*x+b)+', maka x = ?';v=x}
 else{const a=rint(3,20),b=rint(3,20);q='Luas persegi panjang dengan panjang '+a+' dan lebar '+b+' adalah?';v=a*b}
 const s=new Set([v]);let g=0;while(s.size<4&&g++<40){const d=rint(1,Math.max(4,Math.ceil(Math.abs(v)*.25)))*(Math.random()<.5?-1:1);const w=v+d;if(w!==v&&(w>=0||v<0))s.add(w)}
 while(s.size<4)s.add(v+s.size*3+1);const o=[v,...[...s].filter(x=>x!==v).slice(0,3)];return{q,o:o.map(String),a:0,bk:'mtk'}}
const GSC=[{m:90,g:'A',p:'Sangat Baik'},{m:80,g:'B',p:'Baik'},{m:70,g:'C',p:'Cukup'},{m:60,g:'D',p:'Kurang'},{m:0,g:'E',p:'Sangat Kurang'}];
const EXD=()=>{let x=db.ex;if(!x){x=db.ex={on:1,mul:1,dcap:3000,gs:GSC,list:[],res:[],uc:{},seq:0};
  const sd=(id,t,d,cat,src,n,dur,pass,sal,pt,extra)=>x.list.push({id,t,d,cat,acc:'all',ids:[],on:1,bi:1,src,n,dur,pass,sal,pt,tr:0,cd:0,shuf:1,shufo:1,neg:0,rv:1,pw:'',st:0,en:0,pb:0,q:[],...extra});
  sd('ex_astra','Ujian Penilaian Zenixora','Ujian resmi seputar Zenixora, pengetahuan umum, dan matematika dasar. Nilai tinggi = poin besar.','Resmi',['astra','umum','mtk'],50,60,70,400,1500,{pb:300});
  sd('ex_umum','Ujian Pengetahuan Umum','50 soal wawasan umum Indonesia dan dunia.','Umum',['umum'],40,45,70,250,900,{});
  sd('ex_ipa','Ujian IPA','Ilmu Pengetahuan Alam tingkat dasar.','Sekolah',['ipa'],30,35,70,200,800,{});
  sd('ex_indo','Ujian Bahasa Indonesia','Tata bahasa, majas, sastra, dan peribahasa.','Sekolah',['indo'],24,30,70,180,700,{});
  sd('ex_ing','Ujian Bahasa Inggris Dasar','Kosakata dan tata bahasa Inggris dasar.','Sekolah',['ing'],20,25,70,150,600,{});
  sd('ex_mtk','Ujian Matematika','Soal hitungan acak: tiap percobaan berbeda.','Sekolah',['mtk'],50,60,70,300,1000,{});
  sd('ex_akbar','Ujian Akbar 100 Soal','Ujian terbesar: semua mata pelajaran, 100 soal. Poin paling besar.','Resmi',['astra','umum','ipa','indo','ing','mtk'],100,120,75,1000,5000,{pb:1000,tr:3,cd:60});
  sd('ex_adm','Ujian Khusus Admin','Hanya untuk admin: 50 soal campuran.','Admin',['astra','umum','mtk','ipa'],50,50,75,500,2500,{acc:'adm'});
 }
 x.list=x.list||[];x.res=x.res||[];x.uc=x.uc||{};x.gs=Array.isArray(x.gs)&&x.gs.length?x.gs:GSC;if(!x.dcap)x.dcap=3000;if(!x.mul)x.mul=1;return x};
const EXA={};setInterval(()=>{const n=Date.now();for(const k in EXA)if(n-EXA[k].t0>6*36e5)delete EXA[k]},6e5);
const exGr=(s,x)=>{for(const g of[...x.gs].sort((a,b)=>b.m-a.m))if(s>=g.m)return g;return x.gs[x.gs.length-1]};
const exCan=(e,u)=>{const x=db.ex,n=Date.now();if(!x.on&&!isRoot(u))return'Ujian sedang ditutup Owner';if(!e.on&&!isRoot(u))return'Ujian ini dinonaktifkan';
 if(e.acc==='root'&&!isRoot(u))return'Khusus Owner';if(e.acc==='adm'&&!isAdm(u))return'Khusus admin';if(e.acc==='ids'&&!isRoot(u)&&!(e.ids||[]).some(i=>i===u.id||i===u.email))return'Khusus peserta tertentu';
 if(e.st&&n<e.st)return'Belum dibuka: '+new Date(e.st+7*36e5).toISOString().slice(0,16).replace('T',' ')+' WIB';if(e.en&&n>e.en)return'Ujian sudah ditutup';return''};
const exUc=(u,id)=>{const x=EXD(),a=x.uc[u.id]||(x.uc[u.id]={});return a[id]||(a[id]={n:0,b:0,l:0,ok:0})};
const exSan=(b,old)=>{const s=(v,n)=>String(v==null?'':v).trim().slice(0,n),num=(v,a,c,d)=>{v=+v;return isFinite(v)?Math.min(c,Math.max(a,v)):d};
 const e={id:old?old.id:'',t:s(b.t,80)||'Ujian baru',d:s(b.d,400),cat:s(b.cat,30)||'Umum',acc:['all','adm','root','ids','private'].includes(b.acc)?b.acc:'all',ids:(Array.isArray(b.ids)?b.ids:String(b.ids||'').split(/[\s,;]+/)).map(i=>s(i,80)).filter(Boolean).slice(0,300),
  on:b.on===undefined?1:b.on?1:0,bi:old?old.bi:0,src:(Array.isArray(b.src)?b.src:[]).filter(k=>EXP[k]||k==='mtk').slice(0,8),n:Math.floor(num(b.n,0,200,0)),dur:Math.floor(num(b.dur,1,360,30)),pass:Math.floor(num(b.pass,0,100,70)),
  sal:Math.floor(num(b.sal,0,1e6,0)),pt:Math.floor(num(b.pt,0,1e7,0)),pb:Math.floor(num(b.pb,0,1e7,0)),tr:Math.floor(num(b.tr,0,999,0)),cd:Math.floor(num(b.cd,0,10080,0)),
  shuf:b.shuf?1:0,shufo:b.shufo?1:0,neg:num(b.neg,0,1,0),rv:b.rv?1:0,pw:s(b.pw,40)||(b.acc==='private'?cr.randomBytes(4).toString('hex').toUpperCase().slice(0,6):''),st:Math.floor(num(b.st,0,4e12,0)),en:Math.floor(num(b.en,0,4e12,0)),q:[]};
 let tot=0;for(const q of(Array.isArray(b.q)?b.q:[]).slice(0,200)){const ty=q.ty==='fill'?'fill':q.ty==='tf'?'tf':'mc';const o={ty,q:s(q.q,500),w:Math.floor(num(q.w,1,100,1)),ex:s(q.ex,300)};
  const med=(v,mx)=>{v=s(v,mx);return /^(https?:\/\/|data:image\/)/i.test(v)?v:''};o.img=med(q.img,60000);o.vid=med(q.vid,600);o.aud=med(q.aud,600);
  if(ty==='fill'){o.ans=(Array.isArray(q.ans)?q.ans:String(q.ans||'').split('|')).map(i=>s(i,80)).filter(Boolean).slice(0,10);if(!o.q||!o.ans.length)continue}
  else if(ty==='tf'){o.o=['Benar','Salah'];o.a=+q.a===1?1:0;if(!o.q)continue}
  else{o.o=(Array.isArray(q.o)?q.o:[]).map(i=>s(i,200)).filter(Boolean).slice(0,6);o.a=Math.floor(num(q.a,0,5,0));if(o.o.length<2||o.a>=o.o.length||!o.q)continue}
  tot+=JSON.stringify(o).length;if(tot>350000)throw new Error('Gambar/soal terlalu besar. Pakai link gambar atau perkecil.');e.q.push(o)}
 if(!e.src.length&&!e.q.length)throw new Error('Isi minimal satu soal atau pilih bank soal');return e};
function exBuild(e){const out=[];const cust=e.q.map(q=>({...q}));let pool=[];for(const k of e.src)if(k!=='mtk')pool.push(...EXP[k].map(q=>({...q,o:[...q.o]})));
 for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
 const nb=Math.max(0,e.n||(e.q.length?0:30));const wantMtk=e.src.includes('mtk');
 const poolN=wantMtk&&e.src.length>1?Math.min(pool.length,Math.round(nb*(1-1/e.src.length))):Math.min(pool.length,nb);
 for(const q of pool.slice(0,poolN))out.push(q);
 let need=nb-out.length;if(need>0&&wantMtk){const seen=new Set();let g=0;while(need>0&&g++<600){const q=mtkGen();if(seen.has(q.q))continue;seen.add(q.q);out.push(q);need--}}
 else if(need>0&&!wantMtk&&pool.length)out.push(...pool.slice(poolN,poolN+need));
 out.push(...cust);if(e.shuf)for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]]}
 return out.map(q=>{q.w=q.w||1;if(q.ty==='fill')return q;const cor=q.o[q.a];if(e.shufo&&q.ty!=='tf'){const o=[...q.o];for(let i=o.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[o[i],o[j]]=[o[j],o[i]]}q.o=o;q.a=o.indexOf(cor)}return q})}
const exSal=(e,s)=>Math.floor((e.sal||0)*s/100*(db.ex.mul||1)),exPt=(e,s)=>Math.floor((e.pt||0)*s/100*(db.ex.mul||1));
const exLine=(e,u)=>{const uc=exUc(u,e.id),lock=exCan(e,u);return{id:e.id,t:e.t,d:e.d,cat:e.cat,n:(e.n||0)+e.q.length,dur:e.dur,pass:e.pass,sal:e.sal,pt:e.pt,pb:e.pb||0,tr:e.tr,cd:e.cd,pw:!!e.pw,used:uc.n,best:uc.b,ok:!!uc.ok,lock,st:e.st,en:e.en,acc:e.acc,on:e.on,src:e.src.map(k=>EXLB[k]||k)}};
function exRoute(r,u,S,m,b){const x=EXD(),sub=S[2],now=Date.now();
 if(sub==='list'&&m==='GET'){const l=x.list.filter(e=>(isRoot(u)||(e.on&&e.acc!=='private'&&(e.acc==='all'||(e.acc==='adm'&&isAdm(u))||(e.acc==='ids'&&(e.ids||[]).some(i=>i===u.id||i===u.email)))))).map(e=>exLine(e,u));
  return J(r,200,{on:!!x.on,gs:x.gs,pt:u.pt||0,list:l,mul:x.mul})}
 if(sub==='open'&&m==='POST'){const fa=(x.fa=x.fa||{}),f=fa[u.id]&&now-fa[u.id].t<6e4?fa[u.id]:(fa[u.id]={t:now,n:0});if(++f.n>12)return ER(r,429,'Terlalu banyak percobaan token. Tunggu semenit.');
  const k=String(b.k||'').trim().toLowerCase(),id=String(b.id||'');const e=x.list.find(i=>i.acc==='private'&&i.pw&&i.pw.toLowerCase()===k&&(!id||i.id===id));if(!e)return ER(r,404,'Token ujian salah atau ujian tidak ditemukan');const lk=exCan(e,u);const ln=exLine(e,u);ln.tk=e.pw;return J(r,200,{ok:1,e:ln})}
 if(sub==='start'&&m==='POST'){const e=x.list.find(i=>i.id===String(b.id));if(!e)return ER(r,404,'Ujian tidak ditemukan');const lk=exCan(e,u);if(lk)return ER(r,403,lk);
  if(e.pw&&String(b.pw||'').trim().toLowerCase()!==e.pw.toLowerCase())return ER(r,403,'Kode ujian salah');const uc=exUc(u,e.id);
  if(e.tr&&uc.n>=e.tr&&!isRoot(u))return ER(r,403,'Batas percobaan habis ('+e.tr+'x)');if(e.cd&&uc.l&&now-uc.l<e.cd*6e4)return ER(r,403,'Tunggu '+Math.ceil((e.cd*6e4-(now-uc.l))/6e4)+' menit lagi untuk mengulang');
  const qs=exBuild(e);if(!qs.length)return ER(r,400,'Ujian belum punya soal');EXA[u.id+'|'+e.id]={t0:now,qs,dur:e.dur};
  return J(r,200,{ok:1,id:e.id,t:e.t,dur:e.dur,left:e.dur*60,now,qs:qs.map((q,i)=>({i,ty:q.ty,q:q.q,o:q.o||null,img:q.img||'',vid:q.vid||'',aud:q.aud||'',w:q.w,bk:q.bk?EXLB[q.bk]:''}))})}
 if(sub==='submit'&&m==='POST'){const e=x.list.find(i=>i.id===String(b.id));if(!e)return ER(r,404,'Ujian tidak ditemukan');const k=u.id+'|'+e.id,at=EXA[k];if(!at)return ER(r,410,'Sesi ujian sudah berakhir atau server dimulai ulang. Mulai lagi (percobaan tidak terhitung).');delete EXA[k];
  const ans=Array.isArray(b.a)?b.a:[],el=Math.max(1,Math.round((now-at.t0)/1000)),late=el>at.dur*60+90;let tw=0,ew=0,c=0,w=0,bl=0;const rv=[];
  at.qs.forEach((q,i)=>{const p=ans[i];tw+=q.w;let ok=false,blank=p==null||p===''||p===-1;
   if(!blank){if(q.ty==='fill')ok=q.ans.some(a=>String(a).toLowerCase().replace(/\s+/g,' ')===String(p).toLowerCase().trim().replace(/\s+/g,' '));else ok=+p===q.a}
   if(blank)bl++;else if(ok){c++;ew+=q.w}else{w++;ew-=(e.neg||0)*q.w}
   if(e.rv)rv.push({q:q.q,o:q.o||null,a:q.ty==='fill'?q.ans[0]:q.a,p:blank?null:p,ok,ex:q.ex||'',ty:q.ty})});
  const score=Math.round(Math.max(0,Math.min(100,100*ew/Math.max(1,tw)))*10)/10,g=exGr(score,x),pass=score>=e.pass,fast=el<at.qs.length*1.5;
  const uc=exUc(u,e.id);const prev=uc.b||0;let sal=0,pt=0,note='';
  if(late)note='Terlambat mengirim: tidak ada hadiah';else if(fast)note='Terlalu cepat: tidak ada hadiah';
  else if(score>prev){sal=exSal(e,score)-exSal(e,prev);pt=exPt(e,score)-exPt(e,prev);if(pass&&!uc.ok){pt+=Math.floor((e.pb||0)*(x.mul||1))}
   const day=wibDay(),ds=uc.dd&&uc.dd.d===day?uc.dd.s:0;const dc=x.dcap||3000;const gl=(x.ud||(x.ud={}))[u.id]=((x.ud||{})[u.id]&&x.ud[u.id].d===day)?x.ud[u.id]:{d:day,s:0};
   if(gl.s+sal>dc){sal=Math.max(0,dc-gl.s);note='Batas saldo ujian harian tercapai'}gl.s+=sal;
   if(sal>0)credit(u,sal,'Hadiah ujian: '+e.t,'EX'+now.toString(36).toUpperCase());u.pt=(u.pt||0)+pt}
  else note='Nilai belum melampaui rekor terbaikmu ('+prev+'), hadiah tidak bertambah';
  uc.n++;uc.l=now;if(score>uc.b)uc.b=score;if(pass)uc.ok=1;
  const rec={id:'R'+(++x.seq).toString(36)+now.toString(36).slice(-3),t:now,u:u.id,n:u.name,e:e.id,en:e.t,s:score,g:g.g,pr:g.p,ok:pass?1:0,c,w,b:bl,tm:el,sal,pt,fl:late?'late':fast?'fast':'',nq:at.qs.length};
  x.res.unshift(rec);if(x.res.length>2500)x.res.length=2500;sv();
  return J(r,200,{ok:1,res:rec,rv,note,bal:bal(u),pt:u.pt||0,best:uc.b,gs:x.gs})}
 if(sub==='my'&&m==='GET'){const l=x.res.filter(i=>i.u===u.id).slice(0,60);return J(r,200,{list:l,pt:u.pt||0,gs:x.gs})}
 if(sub==='top'&&m==='GET'){const arr=Object.values(db.users).filter(i=>(i.pt||0)>0).sort((a,c)=>(c.pt||0)-(a.pt||0)).slice(0,20);return J(r,200,{top:arr.map(i=>({n:i.name,v:i.pt||0,me:i.id===u.id}))})}
 return ER(r,404,'Tidak ditemukan')}
function exAdmin(r,u,b){const x=EXD(),act=String(b.act||'get');
 try{
 if(act==='cfg'){x.on=b.on?1:0;x.mul=Math.min(20,Math.max(.1,+b.mul||1));x.dcap=Math.min(1e7,Math.max(0,Math.floor(+b.dcap)||0));if(Array.isArray(b.gs)){const gs=b.gs.map(i=>({m:Math.min(100,Math.max(0,+i.m||0)),g:String(i.g||'').slice(0,3),p:String(i.p||'').slice(0,24)})).filter(i=>i.g).slice(0,10);if(gs.length&&gs.some(i=>i.m===0))x.gs=gs.sort((a,c)=>c.m-a.m)}sv();alog(u,'ujian','pengaturan umum')}
 if(act==='save'){const old=x.list.find(i=>i.id===String(b.id||''));const e=exSan(b,old);if(old){Object.assign(old,e)}else{e.id='ex_'+Date.now().toString(36);x.list.push(e)}sv();alog(u,'ujian','simpan '+e.t)}
 if(act==='del'){const e=x.list.find(i=>i.id===String(b.id));if(e&&e.bi)return ER(r,400,'Ujian bawaan tidak bisa dihapus, nonaktifkan saja');x.list=x.list.filter(i=>i.id!==String(b.id));sv();alog(u,'ujian','hapus '+b.id)}
 if(act==='toggle'){const e=x.list.find(i=>i.id===String(b.id));if(e){e.on=e.on?0:1;sv()}}
 if(act==='delres'){const ids=new Set((Array.isArray(b.ids)?b.ids:[b.id]).map(String));x.res=x.res.filter(i=>!ids.has(i.id));sv();alog(u,'ujian','hapus hasil '+ids.size)}
 if(act==='reset'){const t=db.users[String(b.uid)];if(t){const a=x.uc[t.id];if(a){if(b.eid)delete a[String(b.eid)];else delete x.uc[t.id]}sv();alog(u,'ujian','reset percobaan '+t.id)}}
 if(act==='pt'){const t=db.users[String(b.uid)];if(!t)return ER(r,404,'Pengguna tidak ada');t.pt=Math.max(0,(t.pt||0)+Math.max(-1e7,Math.min(1e7,Math.floor(+b.a)||0)));sv();alog(u,'ujian','poin '+b.a+' ke '+t.id)}
 if(act==='ann'){const e=x.list.find(i=>i.id===String(b.id));if(!e)return ER(r,404,'Ujian tidak ada');const lk=String(b.link||'').slice(0,300);say('📝 UJIAN PRIVAT: "'+e.t+'" dibuka. Token: '+e.pw+(e.dur?' | Durasi '+e.dur+' menit':'')+(lk?' | Link: '+lk:'')+'. Buka menu Ujian Zenixora lalu masukkan token, atau buka link/pindai QR.');alog(u,'ujian','umumkan '+e.t)}
 if(act==='full'){const e=x.list.find(i=>i.id===String(b.id));return J(r,200,{ok:1,e})}
 }catch(e){return ER(r,400,e.message)}
 const res=x.res,st={};for(const e of x.list)st[e.id]={n:0,s:0,p:0,hi:0,lo:101,gd:{}};
 for(const i of res){const s=st[i.e];if(!s)continue;s.n++;s.s+=i.s;s.p+=i.ok;s.hi=Math.max(s.hi,i.s);s.lo=Math.min(s.lo,i.s);s.gd[i.g]=(s.gd[i.g]||0)+1}
 const rp={};for(const i of res){const o=rp[i.u]||(rp[i.u]={u:i.u,n:i.n,k:0,s:0,p:0,sal:0,pt:0});o.k++;o.s+=i.s;o.p+=i.ok;o.sal+=i.sal;o.pt+=i.pt}
 const q=String(b.q||'').toLowerCase(),fe=String(b.e||''),lim=Math.min(2500,Math.max(10,Math.floor(+b.lim)||200));
 const lst=res.filter(i=>(!fe||i.e===fe)&&(!q||i.n.toLowerCase().includes(q)||i.u===q)).slice(0,lim);
 return J(r,200,{ok:1,on:!!x.on,mul:x.mul,dcap:x.dcap,gs:x.gs,total:res.length,exams:x.list.map(e=>({id:e.id,t:e.t,cat:e.cat,acc:e.acc,on:e.on,bi:e.bi,n:(e.n||0)+e.q.length,dur:e.dur,pass:e.pass,sal:e.sal,pt:e.pt,nq:e.q.length,src:e.src,st:st[e.id]})),
  res:lst,rapor:Object.values(rp).map(o=>({...o,avg:Math.round(o.s/o.k*10)/10})).sort((a,c)=>c.avg-a.avg).slice(0,300),banks:Object.keys(EXLB).map(k=>({k,n:k==='mtk'?'acak':(EXP[k]||[]).length,l:EXLB[k]}))})}

/* ===== ZENIXORA BEAT (mesin: YouTube resmi, API Data v3 + pemutar IFrame) ===== */
const BTC=()=>{const c=db.mu||(db.mu={});if(c.on===undefined){c.on=1;c.key='';c.reg='ID';c.secs=[];c.pc={};c.ban=[];c.chips=['Relax','Feel good','Commute','Energi','Fokus','Pesta','Galau','Santai malam'];c.qd={d:'',n:0}}c.pc=c.pc||{};c.secs=c.secs||[];c.ban=c.ban||[];return c};
const BTK=()=>BTC().key||process.env.YT_API_KEY||'AIzaSyAopThn9JecNSJ6RVax73hOxFJv3_Vwyu0';
const btCache=new Map(),btRate={};
const btGet=k=>{const o=btCache.get(k);return o&&Date.now()<o.e?o.v:null},btPut=(k,v,ttl)=>{if(btCache.size>600)btCache.delete(btCache.keys().next().value);btCache.set(k,{v,e:Date.now()+ttl})};
const btDec=s=>String(s||'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
const btDur=s=>{const m=/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s||'');return m?(+m[1]||0)*3600+(+m[2]||0)*60+(+m[3]||0):0};
const btId=s=>{s=String(s||'').trim();const m=/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/|music\.youtube\.com\/watch\?v=)([\w-]{11})/.exec(s)||(/^[\w-]{11}$/.test(s)?[0,s]:null);return m?m[1]:''};
async function btApi(path,params,cost){const key=BTK();if(!key)throw new Error('YouTube API key belum dipasang Owner');const c=BTC(),d=wibDay();if(c.qd.d!==d)c.qd={d,n:0};c.qd.n+=cost;
 const u=new URL('https://www.googleapis.com/youtube/v3/'+path);for(const k in params)u.searchParams.set(k,params[k]);u.searchParams.set('key',key);
 const r=await fetch(u,{signal:AbortSignal.timeout(9000)});const j=await r.json().catch(()=>({}));if(!r.ok){const m=(j.error&&j.error.message)||('HTTP '+r.status);throw new Error(/quota/i.test(m)?'Kuota YouTube hari ini habis, coba lagi besok':'YouTube: '+m.slice(0,120))}return j}
const btTr=x=>({id:x.id,t:btDec(x.t).slice(0,120),a:btDec(x.a).replace(/ - Topic$/,'').slice(0,80),d:x.d||0,...(x.v?{v:x.v}:{})});
const btOk=t=>{const c=BTC();if(c.ban.includes(t.id))return false;const l=(t.t+' '+t.a).toLowerCase();return!c.ban.some(w=>w.length>3&&!/^[\w-]{11}$/.test(w)&&l.includes(w.toLowerCase()))};
async function btSearch(q){q=String(q||'').trim().slice(0,100);const ck='s:'+q.toLowerCase();let v=btGet(ck);if(v)return v;
 const j=await btApi('search',{part:'snippet',type:'video',videoCategoryId:'10',videoEmbeddable:'true',maxResults:'24',q,regionCode:BTC().reg||'ID'},100);
 const ids=(j.items||[]).map(i=>i.id&&i.id.videoId).filter(Boolean);let dur={};if(ids.length){try{const d=await btApi('videos',{part:'contentDetails',id:ids.join(',')},1);for(const i of d.items||[])dur[i.id]=btDur(i.contentDetails&&i.contentDetails.duration)}catch{}}
 v=(j.items||[]).filter(i=>i.id&&i.id.videoId).map(i=>btTr({id:i.id.videoId,t:i.snippet.title,a:i.snippet.channelTitle,d:dur[i.id.videoId]})).filter(btOk);btPut(ck,v,12*36e5);return v}
async function btPop(){let v=btGet('pop');if(v)return v;const j=await btApi('videos',{part:'snippet,contentDetails',chart:'mostPopular',videoCategoryId:'10',regionCode:BTC().reg||'ID',maxResults:'25'},1);
 v=(j.items||[]).map(i=>btTr({id:i.id,t:i.snippet.title,a:i.snippet.channelTitle,d:btDur(i.contentDetails&&i.contentDetails.duration)})).filter(btOk);btPut('pop',v,3*36e5);return v}
async function btMeta(id){let v=btGet('m:'+id);if(v)return v;const r=await fetch('https://www.youtube.com/oembed?format=json&url='+encodeURIComponent('https://www.youtube.com/watch?v='+id),{signal:AbortSignal.timeout(8000)});if(!r.ok)throw new Error('Video tidak ditemukan atau tidak bisa disematkan');const j=await r.json();v=btTr({id,t:j.title,a:j.author_name});btPut('m:'+id,v,24*36e5);return v}
const btUser=u=>{try{return u.btj?JSON.parse(u.btj):{}}catch{return{}}};
const btTrk=a=>(Array.isArray(a)?a:[]).map(x=>x&&/^[\w-]{11}$/.test(String(x.id))?{id:String(x.id),t:String(x.t||'').slice(0,120),a:String(x.a||'').slice(0,80),d:Math.max(0,Math.min(86400,Math.floor(+x.d)||0))}:null).filter(Boolean);
async function btRoute(r,u,S,m,b){const c=BTC(),sub=S[2];if(!c.on&&!isRoot(u))return ER(r,403,'Zenixora Beat sedang ditutup Owner');
 if(sub==='home'&&m==='GET'){let pop=[],err='';if(BTK()){try{pop=await btPop()}catch(e){err=e.message}}
  const top=Object.entries(c.pc).sort((a,b2)=>b2[1].n-a[1].n).slice(0,20).map(([id,o])=>({id,t:o.t,a:o.a,d:o.d||0}));
  return J(r,200,{on:!!c.on,key:!!BTK(),err,chips:c.chips,secs:c.secs.map(s=>({n:s.n,tr:s.tr})),pop,top})}
 if(sub==='search'&&m==='POST'){const q=String(b.q||'').trim(),id=btId(q);if(id){try{return J(r,200,{list:[await btMeta(id)],link:1})}catch(e){return ER(r,400,e.message)}}
  if(!q)return J(r,200,{list:[]});const k=u.id,n=Date.now(),h=btRate[k]=(btRate[k]||[]).filter(t=>n-t<6e4);if(h.length>=20)return ER(r,429,'Terlalu cepat mencari, tunggu sebentar');h.push(n);
  const loc=catSearch(q,24);if(loc.length>=14||!BTK())return J(r,200,{list:loc,loc:1});
  try{const ap=await btSearch(q);catAdd(ap,'S');const sn=new Set(),mg=[];for(const x of [...ap,...loc]){if(!sn.has(x.id)){sn.add(x.id);mg.push(x)}}return J(r,200,{list:mg.slice(0,30)})}catch(e){if(loc.length)return J(r,200,{list:loc,loc:1});return ER(r,400,e.message)}}
 if(sub==='mix'&&m==='POST')return J(r,200,btMix(b));
 if(sub==='rec'&&m==='POST'){const p=btProf(b);return J(r,200,{list:catRec({...p,mood:String(b.mood||'').slice(0,24),region:String(b.region||'').slice(0,2).toUpperCase(),pop:!!b.pop,sa:String(b.sa||'').slice(0,60),sk:Array.isArray(b.sk)?b.sk.slice(0,12).map(String):[],n:Math.min(40,+b.n||20),cap:b.cap?+b.cap:2,hard:!!b.hard})})}
 if(sub==='meta'&&m==='POST'){const id=btId(b.u);if(!id)return ER(r,400,'Link atau ID YouTube tidak valid');try{return J(r,200,{t:await btMeta(id)})}catch(e){return ER(r,400,e.message)}}
 if(sub==='lib'&&m==='GET'){const o=btUser(u);return J(r,200,{lk:o.lk||[],pl:o.pl||[],hs:o.hs||[],ts:o.ts||{},dl:o.dl||[],hh:o.hh||[]})}
 if(sub==='lib'&&m==='POST'){const o={dl:(Array.isArray(b.dl)?b.dl:[]).filter(x=>/^[\w-]{11}$/.test(String(x))).slice(0,300),hh:(Array.isArray(b.hh)?b.hh:[]).slice(0,24).map(x=>Math.min(1e6,Math.floor(+x)||0)),lk:btTrk(b.lk).slice(0,400),hs:btTrk(b.hs).slice(0,100),pl:(Array.isArray(b.pl)?b.pl:[]).slice(0,30).map(p=>({id:String(p.id||'').slice(0,20),n:String(p.n||'Playlist').slice(0,50),t:btTrk(p.t).slice(0,200)})),ts:{}};
  const ts=b.ts&&typeof b.ts==='object'?b.ts:{};Object.entries(ts).sort((a,b2)=>(+b2[1]||0)-(+a[1]||0)).slice(0,60).forEach(([k,v])=>{if(/^[\w-]{11}$/.test(k))o.ts[k]=Math.min(99999,Math.floor(+v)||0)});
  const j=JSON.stringify(o);if(j.length>400000)return ER(r,400,'Pustaka terlalu besar');u.btj=j;sv();return J(r,200,{ok:1})}
 if(sub==='play'&&m==='POST'){const id=String(b.id||'');if(!/^[\w-]{11}$/.test(id))return ER(r,400,'ID tidak valid');const e=c.pc[id]||(c.pc[id]={n:0,t:String(b.t||'').slice(0,120),a:String(b.a||'').slice(0,80),d:Math.floor(+b.d)||0});e.n++;e.l=Date.now();
  const ks=Object.keys(c.pc);if(ks.length>1500){ks.sort((a,b2)=>c.pc[a].n-c.pc[b2].n).slice(0,300).forEach(k=>delete c.pc[k])}sv();return J(r,200,{ok:1})}
 return ER(r,404,'Tidak ditemukan')}
async function btAdmin(r,u,b){const c=BTC(),act=String(b.act||'get');
 try{
 if(act==='set'){c.on=b.on?1:0;if(typeof b.key==='string'&&b.key.trim()){c.key=b.key.trim().slice(0,80);btCache.clear()}if(b.clearKey){c.key='';btCache.clear()}c.reg=String(b.reg||'ID').toUpperCase().slice(0,2);
  if(Array.isArray(b.chips))c.chips=b.chips.map(x=>String(x).trim().slice(0,24)).filter(Boolean).slice(0,16);if(typeof b.ban==='string')c.ban=b.ban.split(/[\n,]+/).map(x=>x.trim()).filter(Boolean).slice(0,200);sv();alog(u,'astra beat','pengaturan')}
 if(act==='sec'){const n=String(b.n||'').trim().slice(0,40);if(!n)return ER(r,400,'Nama bagian kosong');const ids=[...new Set(String(b.links||'').split(/[\s,]+/).map(btId).filter(Boolean))].slice(0,30);const tr=[];for(const id of ids){try{tr.push(await btMeta(id))}catch{}}
  const i=c.secs.findIndex(s=>s.n===n);if(i>=0)c.secs[i]={n,tr};else c.secs.push({n,tr});c.secs=c.secs.slice(0,12);sv();alog(u,'astra beat','bagian '+n+' ('+tr.length+' lagu)')}
 if(act==='delsec'){c.secs=c.secs.filter(s=>s.n!==String(b.n));sv()}
 if(act==='delplay'){delete c.pc[String(b.id)];sv()}
 if(act==='cset'){c.ca=b.ca?1:0;c.sp=Math.min(20,Math.max(0,Math.floor(+b.sp)||0));c.sd=String(b.sd||'').split(/\n/).map(x=>x.trim().slice(0,60)).filter(Boolean).slice(0,200);sv()}
 if(act==='crawl'){catCrawl(1);return J(r,200,{ok:1,started:1})}
 if(act==='catimp'){const ids=[...new Set(String(b.links||'').split(/[\s,]+/).map(btId).filter(Boolean))].slice(0,40);let n=0;for(const id of ids){try{n+=catAdd([await btMeta(id)],'M')}catch{}}}
 if(act==='catdel'){const id=String(b.id);const cc=CATC();cc.l=cc.l.filter(x=>x.i!==id);catIx=null;if(!c.ban.includes(id))c.ban.push(id);sv()}
 if(act==='test'){const t=await btSearch('lagu indonesia terbaru');return J(r,200,{ok:1,n:t.length})}
 }catch(e){return ER(r,400,e.message)}
 const top=Object.entries(c.pc).sort((a,b2)=>b2[1].n-a[1].n).slice(0,30).map(([id,o])=>({id,t:o.t,a:o.a,n:o.n}));
 return J(r,200,{ok:1,on:!!c.on,hasKey:!!BTK(),k4:BTK().slice(-4),env:!c.key&&!!process.env.YT_API_KEY,reg:c.reg,chips:c.chips,ban:c.ban.join('\n'),secs:c.secs.map(s=>({n:s.n,k:s.tr.length,links:s.tr.map(t=>'https://youtu.be/'+t.id).join('\n')})),top,qd:c.qd,cat:{n:CATC().l.length,t:CATC().t,run:!!crawling,ca:c.ca!==0,sp:c.sp==null?5:c.sp,sd:(c.sd||[]).join('\n'),tot:BTSEED.length+(c.sd||[]).length,sq:CATC().sq||0},tot:Object.values(c.pc).reduce((a,o)=>a+o.n,0)})}

/* ===== ZENIXORA MIX: katalog lagu + mesin rekomendasi selera & suasana ===== */
const BTM={'Relax':['acoustic','akustik','chill','lofi','lo-fi','piano','santai','slow','calm','relax','ambient','cafe','jazz','tenang','soft'],'Feel good':['happy','bahagia','good','love','sunshine','dance','summer','feel','fun','cinta','pop','sayang','smile','yellow'],'Commute':['drive','road','journey','perjalanan','travel','car','mix','hits','top','trip','ride'],'Energi':['remix','dj','edm','rock','bass','workout','gym','power','fire','beat','trap','hype','breakbeat','metal','punk'],'Fokus':['instrumental','focus','study','belajar','lofi','lo-fi','piano','classical','ambient','concentration','deep'],'Pesta':['party','dance','club','dj','remix','edm','funkot','disco','breakbeat','goyang','koplo','dugem','tiktok'],'Galau':['galau','sad','sedih','patah','hati','broken','rindu','tangis','lonely','air mata','kehilangan','kangen','cry','pergi','luka','heart'],'Santai malam':['night','malam','slow','acoustic','rain','hujan','midnight','sleep','jazz','lofi','tenang','dream','moon','bulan']};
const BTMN=Object.keys(BTM);
const btMask=s=>{s=String(s).toLowerCase();let m=0;BTMN.forEach((k,i)=>{if(BTM[k].some(w=>s.includes(w)))m|=1<<i});return m};
const BTSTOP=new Set('official video audio lyric lyrics lirik music musik feat with from live full album version the and for you your this that dan yang untuk dari dengan clip remastered hd'.split(' '));
const btToks=s=>String(s).toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g,' ').split(/[^a-z0-9]+/).filter(w=>w.length>2&&!BTSTOP.has(w)&&!/^\d+$/.test(w));
const btAk=a=>String(a||'').toLowerCase().replace(/vevo|- topic|\bofficial\b|\bmusic\b|\bchannel\b/g,'').replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();
const CATC=()=>{const c=db.cat||(db.cat={l:[],sq:0,t:0,rg:0});c.l=c.l||[];return c};
let catIx=null;const catTk=new Map();
function catAdd(arr,r){const c=CATC();if(!catIx)catIx=new Map(c.l.map((x,i)=>[x.i,i]));let n=0;
 for(const x of arr){if(!x||!/^[\w-]{11}$/.test(x.id||'')||!btOk(x))continue;if(x.d&&(x.d>900||x.d<45))continue;const it={i:x.id,t:String(x.t).slice(0,100),a:String(x.a).slice(0,60),d:x.d||0,v:Math.min(4e9,x.v||0),m:btMask(x.t+' '+(x.tg||'')),r:r||'X'};
  const k=catIx.get(it.i);if(k!==undefined){const o=c.l[k];if(it.v>o.v)o.v=it.v;o.m|=it.m;continue}catIx.set(it.i,c.l.length);c.l.push(it);n++}
 if(c.l.length>3600){c.l.sort((a,b)=>b.v-a.v);c.l.length=3300;catIx=null;catTk.clear()}if(n)sv();return n}
const catT=it=>{let k=catTk.get(it.i);if(!k){k=new Set(btToks(it.t+' '+it.a));catTk.set(it.i,k);if(catTk.size>6000)catTk.clear()}return k};
const catOut=it=>({id:it.i,t:it.t,a:it.a,d:it.d});
function catSearch(q,n){const qt=btToks(q);if(!qt.length)return[];const need=Math.max(1,Math.ceil(qt.length*.75)),out=[];
 for(const it of CATC().l){const h=(it.t+' '+it.a).toLowerCase();let k=0;for(const w of qt)if(h.includes(w))k++;if(k>=need)out.push([k*10+Math.log10(it.v+10),it])}
 return out.sort((a,b)=>b[0]-a[0]).slice(0,n||24).map(x=>catOut(x[1]))}
function catRec(o){const c=CATC(),A=new Map(o.A||[]),K=new Map(o.K||[]),ex=new Set(o.ex||[]),dl=new Set(o.dl||[]),dA=new Set(o.dA||[]);const n=Math.min(40,o.n||20);
 const mi=BTMN.findIndex(x=>x.toLowerCase()===String(o.mood||'').toLowerCase()),bit=mi>=0?1<<mi:0,kw=!bit&&o.mood?btToks(o.mood):[];const sk=new Set(o.sk||[]);
 const sc=[];for(const it of c.l){if(ex.has(it.i)||dl.has(it.i))continue;if(o.region&&it.r!==o.region)continue;const ak=btAk(it.a);let s=Math.log10(it.v+10)*.55;
  if(A.has(ak))s+=Math.min(6,A.get(ak))*.8;if(dA.has(ak))s-=4;if(o.sa&&ak===o.sa)s+=7;
  if(K.size||sk.size||kw.length){const t=catT(it);for(const w of t){if(K.has(w))s+=Math.min(3,K.get(w))*.3;if(sk.has(w))s+=1.4}for(const w of kw)if(t.has(w))s+=3}
  if(bit){if((it.m||(it.m=btMask(it.t+' '+it.a)))&bit)s+=4;else if(o.hard)continue;else s-=1.5}
  if(it.d&&(it.d<100||it.d>540))s-=2;if(o.pop)s+=Math.log10(it.v+10)*.6;s+=Math.random()*(o.pop?.4:1.7);sc.push([s,it])}
 sc.sort((a,b)=>b[0]-a[0]);const out=[],cnt={};for(const [s,it] of sc){const ak=btAk(it.a);if((cnt[ak]||0)>=(o.cap||2))continue;cnt[ak]=(cnt[ak]||0)+1;out.push(catOut(it));if(out.length>=n)break}
 if(out.length<n)for(const [s,it] of sc){if(out.length>=n)break;if(!out.some(x=>x.id===it.i))out.push(catOut(it))}return out}
const BTREG=['ID','US','GB','JP','KR','BR','MX','IN','DE','FR','ES','IT','TH','PH','MY','SG','VN','AU','CA','TR','SA','EG','NG','ZA','AR','CO','PL','NL','SE','RU'];
const BTSEED='Tulus;Denny Caknan;Hindia;Feast;Nadin Amizah;Raisa;Isyana Sarasvati;Tiara Andini;Rizky Febian;Pamungkas;Juicy Luicy;Sheila on 7;Dewa 19;Noah;Padi;Peterpan;Ungu;Armada;ST12;Slank;Kangen Band;Wali;D\'Masiv;Andmesh;Mahalini;Lyodra;Ziva Magnolya;NDX AKA;Guyon Waton;Happy Asmara;Difarina Indra;Lesti;Via Vallen;Nella Kharisma;Anji;Afgan;Judika;Kunto Aji;Bernadya;Rossa;Agnez Mo;Rich Brian;Niki;Sal Priadi;Fiersa Besari;Ardhito Pramono;Maudy Ayunda;Vierra;Maliq and D\'Essentials;Justin Bieber;Taylor Swift;Ed Sheeran;Billie Eilish;Bruno Mars;The Weeknd;Dua Lipa;Ariana Grande;Adele;Coldplay;Imagine Dragons;Maroon 5;Charlie Puth;Shawn Mendes;Olivia Rodrigo;Harry Styles;Sam Smith;Post Malone;Drake;Rihanna;Lady Gaga;Katy Perry;Eminem;Linkin Park;Green Day;Oasis;Queen;Michael Jackson;BTS;Blackpink;NewJeans;Twice;Stray Kids;IVE;Alan Walker;Martin Garrix;Avicii;Calvin Harris;Marshmello;The Chainsmokers;Zedd;Kygo;Lauv;Lewis Capaldi;Sabrina Carpenter;Doja Cat;SZA;Bad Bunny;Shakira;Luis Fonsi;YOASOBI;Ado;Kenshi Yonezu;Arijit Singh;Lana Del Rey;Arctic Monkeys;Nirvana;Metallica;Lofi hip hop;Sholawat terbaru;Dangdut koplo terbaru;Lagu galau Indonesia;Lagu acoustic Indonesia;Lagu pop Indonesia 2000an;Lagu daerah Jawa;Lagu viral TikTok;DJ remix terbaru;Lagu anak Indonesia;Lagu nostalgia 90an'.split(';');
const rotS=(a,i,n)=>{const o=[];for(let k=0;k<n;k++)o.push(a[(i+k)%a.length]);return o};
async function btChart(reg,tok){const j=await btApi('videos',{part:'snippet,contentDetails,statistics',chart:'mostPopular',videoCategoryId:'10',regionCode:reg,maxResults:'50',...(tok?{pageToken:tok}:{})},1);
 return{items:(j.items||[]).map(i=>({...btTr({id:i.id,t:i.snippet.title,a:i.snippet.channelTitle,d:btDur(i.contentDetails&&i.contentDetails.duration)}),v:+((i.statistics||{}).viewCount)||0,tg:(i.snippet.tags||[]).slice(0,8).join(' ')})),next:j.nextPageToken}}
let crawling=0;
async function catCrawl(full){if(crawling||!BTK())return;crawling=1;const c=BTC(),cc=CATC();try{
 const regs=full?BTREG:rotS(BTREG,cc.rg||0,8);cc.rg=((cc.rg||0)+(full?0:8))%BTREG.length;
 for(const r of regs){let tk;for(let p=0;p<4;p++){if(c.qd.n>9000)break;try{const o=await btChart(r,tk);catAdd(o.items,r);tk=o.next;if(!tk)break}catch(e){break}}}
 const seeds=[...(c.sd||[]),...BTSEED],per=full?Math.min(15,(c.sp==null?5:c.sp)+8):(c.sp==null?5:c.sp);
 for(let k=0;k<per&&c.qd.n<7000;k++){const q=seeds[(cc.sq||0)%seeds.length];cc.sq=((cc.sq||0)+1)%seeds.length;try{catAdd(await btSearch(q+' official music video'),'S')}catch(e){if(/Kuota|API key/.test(e.message))break}}
 cc.t=Date.now();sv()}catch(e){console.error('crawl',e.message)}finally{crawling=0}}
setInterval(()=>{if(BTC().ca!==0)catCrawl(0)},6*36e5);setTimeout(()=>{if(BTK()&&CATC().l.length<600)catCrawl(1)},30000);
const btProf=b=>({A:(Array.isArray(b.A)?b.A:[]).slice(0,14).map(x=>[String(x[0]).slice(0,60),+x[1]||0]),K:(Array.isArray(b.K)?b.K:[]).slice(0,30).map(x=>[String(x[0]).slice(0,30),+x[1]||0]),ex:(Array.isArray(b.ex)?b.ex:[]).slice(0,80).map(String),dl:(Array.isArray(b.dl)?b.dl:[]).slice(0,300).map(String),dA:(Array.isArray(b.dA)?b.dA:[]).slice(0,30).map(String)});
function btMix(b){const p=btProf(b),h=Math.floor(+b.h);const hr=h>=0&&h<24?h:12;const nm=hr>=5&&hr<10?'Feel good':hr<15&&hr>=10?'Fokus':hr>=15&&hr<19?'Commute':hr>=19&&hr<23?'Santai malam':'Relax';
 const has=p.A.length>0;const fy=catRec({...p,n:24,pop:!has,cap:2});const mood=catRec({...p,mood:nm,n:20});
 const mixes=p.A.slice(0,3).map((a,i)=>({n:'Campuran '+(i+1),s:a[0],list:catRec({...p,sa:a[0],n:18,cap:4,ex:[]})}));
 const arts=p.A.slice(0,8).map(a=>{const it=CATC().l.find(x=>btAk(x.a)===a[0]);return it?{k:a[0],a:it.a,id:it.i}:null}).filter(Boolean);
 return{fy,fyTitle:has?'Dibuat untukmu':'Pilihan populer',mood:{n:nm,list:mood},mixes,arts,pop:catRec({region:'ID',pop:1,n:20,cap:1}),size:CATC().l.length}}

/* ===== OTAK ASTRA: jalur AI lewat server (Gemini/Groq/OpenRouter) + memori jangka panjang ===== */
const AIC=()=>{const c=db.aic||(db.aic={});if(c.on===undefined){c.on=1;c.cap=500}c.pv=Array.isArray(c.pv)?c.pv:[];c.st=c.st||{};return c};
const aiProv=()=>{const o=[];for(const p of AIC().pv)if(p&&p.on!==0&&p.key&&p.url)o.push(p);
 if(process.env.GROQ_API_KEY)for(const md of String(process.env.GROQ_MODELS||process.env.GROQ_MODEL||'openai/gpt-oss-120b,openai/gpt-oss-20b').split(',').map(x=>x.trim()).filter(Boolean))o.push({n:'Groq:'+md,url:'https://api.groq.com/openai/v1/chat/completions',key:process.env.GROQ_API_KEY,model:md});
 if(process.env.GEMINI_API_KEY)for(const md of String(process.env.GEMINI_MODELS||process.env.GEMINI_MODEL||'gemini-3.8-flash,gemini-3.5-flash-lite').split(',').map(x=>x.trim()).filter(Boolean))o.push({n:'Gemini:'+md,url:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',key:process.env.GEMINI_API_KEY,model:md});
 if(process.env.OPENROUTER_API_KEY)o.push({n:'OpenRouter (env)',url:'https://openrouter.ai/api/v1/chat/completions',key:process.env.OPENROUTER_API_KEY,model:process.env.OPENROUTER_MODEL||'meta-llama/llama-3.3-70b-instruct:free'});
 return o};
const aiMsgs=a=>{if(!Array.isArray(a)||!a.length||a.length>80)return null;let n=0;const o=[];for(const m of a){if(!m||!['system','user','assistant'].includes(m.role))return null;let c=m.content;if(Array.isArray(c))c=c.map(x=>x&&x.type==='text'?x.text:'').join('\n');if(typeof c!=='string')return null;n+=c.length;o.push({role:m.role,content:c})}return n>6e5?null:o};
const aiFit=(msgs,lim)=>{const cut=t=>t.length>7000?t.slice(0,3500)+'\n...\n'+t.slice(-3000):t,len=a=>a.reduce((n,m)=>n+m.content.length,0);const sm=msgs.filter(m=>m.role==='system').map(m=>({...m,content:m.content.slice(0,12000)}));let r=msgs.filter(m=>m.role!=='system').map((m,i,a)=>i===a.length-1?m:{...m,content:cut(m.content)});while(r.length>1&&len(sm)+len(r)>lim)r.shift();return[...sm,...r]};
async function aiTry(p,msgs,fast,temp,stream){const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),stream?9000:30000);
 try{const res=await fetch(p.url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+p.key},body:JSON.stringify({model:p.model||'gpt-4o-mini',stream:!!stream,temperature:temp,max_tokens:fast==='long'?3500:fast==='max'?2200:fast==='small'?1000:fast?700:1500,...(/gpt-oss/.test(p.model||'')?{reasoning_effort:(fast==='max'||fast==='long')?'medium':'low',include_reasoning:false}:{}),messages:msgs}),signal:ctl.signal});
  if(!res.ok){let t='';try{t=(await res.text()).slice(0,160)}catch{}const er=new Error('HTTP '+res.status+' '+t);er.code=res.status;er.ra=+res.headers.get('retry-after')||0;throw er}
  return{res,ctl,tm}}catch(e){clearTimeout(tm);throw e}}
async function aiChat(r,u,b){const c=AIC();if(!c.on&&!isRoot(u))return ER(r,503,'Otak server sedang dimatikan Owner');
 const pv=aiProv();if(!pv.length)return ER(r,503,'Otak server belum diatur Owner');
 const msgs=aiMsgs(b.messages);if(!msgs)return ER(r,400,'Pesan tidak valid');
 const d=wibDay(),q=u.aiq&&u.aiq.d===d?u.aiq:(u.aiq={d,n:0});if(!isRoot(u)&&q.n>=c.cap)return ER(r,429,'Batas AI server hari ini habis ('+c.cap+' pesan). Zenixora memakai jalur cadangan.');
 const temp=Math.max(0,Math.min(1.5,+b.temperature||.7)),tier=(isAdm(u)?'max':['free','go25'].includes(planOf(u))?'small':planOf(u)==='go50'||planOf(u)==='go75'||planOf(u)==='go150'?'big':'max'),fast=b.long?'long':b.fast?true:tier==='max'?'max':tier==='small'?'small':false,st=c.st;let last='';const fit=aiFit(msgs,9000),tried=[];
 const order=pv.map((p,i)=>({p,k:p.n||('p'+i)}));let cand=order.filter(x=>!(st[x.k]&&st[x.k].until>Date.now()));
 {const pref=tier==='small'?/(^|\D)20b|lite/i:/120b|3\.8/i;cand.sort((a,b2)=>(pref.test(b2.k)?1:0)-(pref.test(a.k)?1:0))}
 if(!cand.length)cand=[order.slice().sort((a,b)=>((st[a.k]&&st[a.k].until)||0)-((st[b.k]&&st[b.k].until)||0))[0]];
 for(const {p,k} of cand){
  for(let at=0;at<2;at++){
   try{const {res,ctl,tm}=await aiTry(p,fit,fast,temp,true);clearTimeout(tm);q.n++;st[k]={ok:(st[k]&&st[k].ok||0)+1,until:0,err:(st[k]&&st[k].err)||0};
    r.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','access-control-allow-origin':'*','x-accel-buffering':'no','x-ai-prov':encodeURIComponent(k)});
    r.on('close',()=>{try{ctl.abort()}catch{}});
    try{for await(const ch of res.body)if(!r.write(ch))await new Promise(rs=>r.once('drain',rs))}catch{}
    return r.end()}
   catch(e){last=String(e.message||e);const code=e.code||(/abort/i.test(last)?'timeout':'err');
    if(e.code===429&&e.ra>0&&e.ra<=3&&at===0){await new Promise(rs=>setTimeout(rs,e.ra*1000+150));continue}
    tried.push(k.replace(/^Groq:/,'Groq ')+'='+code);const s2=st[k]||(st[k]={ok:0,err:0,until:0});s2.err++;s2.le=last.slice(0,120);
    if(code===429)s2.until=Date.now()+Math.min(60e3,((e.ra||20)*1000)+500);else if(code===401||code===403||code===404)s2.until=Date.now()+10*60e3;else if(code!==413)s2.until=Date.now()+20e3;
    break}}}
 return ER(r,502,'Semua jalur AI server gagal ['+tried.join(', ')+']')}
const brnLoad=u=>{try{return u.brn?JSON.parse(u.brn):{}}catch{return{}}};
const brnCl=(a,n)=>{const o=[],seen=new Set();for(const x of Array.isArray(a)?a:[]){const s=String(x==null?'':x).trim().slice(0,300);if(!s)continue;const k=s.toLowerCase();if(seen.has(k))continue;seen.add(k);o.push(s)}return o.slice(-n)};
const BRN={facts:4000,traits:300,stories:2500,eps:2500};
function brnMerge(a,b){const o={facts:brnCl([...(a.facts||[]),...(b.facts||[])],BRN.facts),traits:brnCl([...(a.traits||[]),...(b.traits||[])],BRN.traits),stories:brnCl([...(a.stories||[]),...(b.stories||[])],BRN.stories),eps:{}};
 o.style=String((b.style||a.style||'')).slice(0,200);const e={...(a.eps||{})};for(const k in(b.eps||{})){const v=b.eps[k];if(v&&typeof v==='object'&&(!e[k]||(+v.t||0)>(+e[k].t||0)))e[k]={t:+v.t||0,s:String(v.s||'').slice(0,240)}}
 const ks=Object.keys(e).sort((x,y)=>(e[y].t||0)-(e[x].t||0)).slice(0,BRN.eps);ks.forEach(k=>{if(/^[\w-]{1,40}$/.test(k))o.eps[k]=e[k]});o.u=Date.now();return o}

/* ---- pencarian web dari server (tanpa batas CORS): DuckDuckGo + Wikipedia ---- */
const WSC=new Map(),WSR=new Map();
const wsDec=t=>String(t).replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#x27;|&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
async function wsFetch(url,ms,hd){const c=new AbortController(),t=setTimeout(()=>c.abort(),ms||7000);try{const r=await fetch(url,{signal:c.signal,headers:{'user-agent':'Mozilla/5.0 (compatible; AstraBot/1.0)','accept-language':'id,en;q=0.8',...(hd||{})}});if(!r.ok)throw new Error('HTTP '+r.status);return r}finally{clearTimeout(t)}}
async function wsDdg(q,df){try{const r=await wsFetch('https://html.duckduckgo.com/html/?kl=id-id'+(df?'&df='+df:'')+'&q='+encodeURIComponent(q),7000),h=await r.text(),out=[],re=/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;let m;while((m=re.exec(h))&&out.length<8){let u=m[1].replace(/&amp;/g,'&');const g=/[?&]uddg=([^&]+)/.exec(u);if(g)try{u=decodeURIComponent(g[1])}catch(e){}if(u.startsWith('//'))u='https:'+u;if(!/^https?:\/\//.test(u))continue;out.push({title:wsDec(m[2]).slice(0,140),url:u,snippet:wsDec(m[3]).slice(0,500)})}return out}catch(e){return[]}}
async function wsWiki(q,l){try{const r=await wsFetch('https://'+l+'.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch='+encodeURIComponent(q)+'&gsrlimit=4&prop=extracts|info&exintro=1&explaintext=1&exchars=700&inprop=url&format=json',6000),o=await r.json();return Object.values((o.query&&o.query.pages)||{}).sort((a,b)=>a.index-b.index).map(p=>({title:p.title+' - Wikipedia',url:p.fullurl,snippet:String(p.extract||'').slice(0,600)})).filter(x=>x.snippet)}catch(e){return[]}}
async function wsNews(q){try{const r=await wsFetch('https://news.google.com/rss/search?q='+encodeURIComponent(q)+'&hl=id&gl=ID&ceid=ID:id',6500),h=await r.text(),out=[],re=/<item>([\s\S]*?)<\/item>/g;let m;while((m=re.exec(h))&&out.length<6){const b=m[1],t=/<title>([\s\S]*?)<\/title>/.exec(b),l=/<link>([\s\S]*?)<\/link>/.exec(b),d=/<pubDate>([\s\S]*?)<\/pubDate>/.exec(b),sc=/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/.exec(b);if(!t||!l)continue;let host='';try{host=new URL(sc?sc[1]:l[1].trim()).hostname}catch(e){}out.push({title:wsDec(t[1]).slice(0,140),url:wsDec(l[1]).trim(),host,snippet:wsDec(t[1]).slice(0,200)+(sc?' ('+wsDec(sc[2])+(d?', '+new Date(d[1]).toLocaleDateString('id-ID'):'')+')':'')})}return out}catch(e){return[]}}

const WGC=new Map();let wgLast=0;
async function wsGeo(q){const k=q.toLowerCase();const c=WGC.get(k);if(c&&Date.now()-c.t<36e5)return c.r;const w=Math.max(0,1100-(Date.now()-wgLast));wgLast=Date.now()+w;if(w)await new Promise(z=>setTimeout(z,w));
 const nq=q.replace(/\b(tolong|kasih|kasi|beri|berikan|tahu|tau|cari|carikan|alamat|lengkap|spesifik|tepatnya|tepat|lokasi|letak|terletak|dimana|di mana|di|dmn|itu|nya|apa|sih|ya|dong|gedung|tempat)\b/ig,' ').replace(/[?!.,]/g,' ').replace(/\s+/g,' ').trim();if(nq.length<3)return[];
 let out=[];try{const r=await wsFetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=4&countrycodes=id&accept-language=id&q='+encodeURIComponent(nq),7000),j=await r.json();out=j.map(x=>({name:x.name||(x.display_name||'').split(',')[0],addr:x.display_name,lat:x.lat,lon:x.lon,type:x.type}))}catch(e){}
 if(!out.length)try{const r=await wsFetch('https://photon.komoot.io/api/?limit=4&q='+encodeURIComponent(nq),7000),j=await r.json();out=(j.features||[]).filter(f=>!f.properties.countrycode||f.properties.countrycode==='ID').map(f=>{const p=f.properties,a=[p.name,[p.street,p.housenumber].filter(Boolean).join(' '),p.district,p.locality,p.city,p.county,p.state,p.postcode,p.country].filter(Boolean);return{name:p.name||'',addr:a.join(', '),lat:f.geometry.coordinates[1],lon:f.geometry.coordinates[0],type:p.osm_value}})}catch(e){}
 const res=out.filter(x=>x.addr).map(x=>({title:'Alamat: '+x.name,url:'https://www.openstreetmap.org/?mlat='+x.lat+'&mlon='+x.lon+'#map=18/'+x.lat+'/'+x.lon,host:'openstreetmap.org',snippet:'Alamat lengkap (OpenStreetMap): '+x.addr+'. Koordinat: '+(+x.lat).toFixed(5)+', '+(+x.lon).toFixed(5)+'. Peta: https://www.google.com/maps/search/?api=1&query='+x.lat+','+x.lon}));if(WGC.size>200)WGC.clear();WGC.set(k,{t:Date.now(),r:res});return res}
async function wsSearch(q){const k=q.toLowerCase();const c=WSC.get(k);const fresh=/terbaru|hari ini|sekarang|berita|kemarin|minggu ini|bulan ini|update|baru saja|viral|202[5-9]|harga|kurs|skor|jadwal|hasil|rilis/i.test(q),ig=/instagram|\big\b|\binsta\b/i.test(q),adr=/\balamat|\blokasi|\bletak|di ?mana|\bdmn\b/i.test(q);if(c&&Date.now()-c.t<(fresh?12e4:6e5))return c.r;
 const igq=ig?q.replace(/instagram|\big\b|\binsta\b/ig,' ').replace(/\s+/g,' ').trim():'';
 const [a,b,d,n,g,geo,ad2]=await Promise.all([wsDdg(q,fresh?'w':''),fresh?[]:wsWiki(q,'id'),fresh?[]:wsWiki(q,'en'),wsNews(q),ig&&igq?wsDdg('site:instagram.com '+igq):[],adr?wsGeo(q):[],adr?wsDdg(q.replace(/alamat lengkap/i,'').trim()+' alamat lengkap'):[]]);
 const order=adr?[...geo,...ad2,...a,...n.slice(0,2)]:fresh?[...n,...a,...g,...b,...d]:[...a,...g,...n.slice(0,2),...b,...d];const seen=new Set(),out=[];for(const x of order)if(x.url&&!seen.has(x.url)){seen.add(x.url);out.push(x)}if(WSC.size>300)WSC.clear();WSC.set(k,{t:Date.now(),r:out});return out}
async function aiRoute(r,u,S,m,b){const sub=S[2];
 if(sub==='search'&&m==='POST'){const q=String(b.q||'').trim().slice(0,200);if(q.length<2)return ER(r,400,'Kata kunci kosong');const now=Date.now(),w=WSR.get(u.id)||[],w2=w.filter(t=>now-t<6e4);if(w2.length>=20&&!isRoot(u))return ER(r,429,'Terlalu banyak pencarian, tunggu sebentar');w2.push(now);WSR.set(u.id,w2);return J(r,200,{results:(await wsSearch(q)).slice(0,Math.max(1,Math.min(12,+b.n||8)))})}
 if(sub==='chat'&&m==='POST')return aiChat(r,u,b);
 if(sub==='status'&&m==='GET'){const c=AIC(),d=wibDay(),q=u.aiq&&u.aiq.d===d?u.aiq.n:0;return J(r,200,{on:!!c.on&&aiProv().length>0,cap:c.cap,used:q,mem:brnLoad(u).facts?brnLoad(u).facts.length:0})}
 if(sub==='brain'&&m==='GET')return J(r,200,brnLoad(u));
 if(sub==='brain'&&m==='POST'){const cur=brnLoad(u),inc=b&&b.ll&&typeof b.ll==='object'?b.ll:{};let nx=b.replace?brnMerge({},inc):brnMerge(cur,inc);let s=JSON.stringify(nx);if(s.length>1.6e6){nx.stories=nx.stories.slice(-800);nx.facts=nx.facts.slice(-1500);nx.eps={};s=JSON.stringify(nx)}u.brn=s;sv();return J(r,200,nx)}
 return ER(r,404,'Tidak ditemukan')}
async function aiAdmin(r,u,b){const c=AIC(),act=String(b.act||'get');
 if(act==='set'){c.on=b.on?1:0;c.cap=Math.max(1,Math.min(100000,Math.floor(+b.cap)||500));sv();alog(u,'otak ai','pengaturan')}
 else if(act==='add'){const url=String(b.url||'').trim(),key=String(b.key||'').trim();if(!/^https?:\/\//.test(url)||!key)return ER(r,400,'URL dan kunci wajib diisi');if(c.pv.length>=8)return ER(r,400,'Maksimal 8 penyedia');c.pv.push({n:String(b.n||'').trim().slice(0,30)||'Penyedia '+(c.pv.length+1),url:url.slice(0,300),key:key.slice(0,200),model:String(b.model||'').trim().slice(0,80),on:1});c.st={};sv();alog(u,'otak ai','tambah penyedia')}
 else if(act==='del'){const i=Math.floor(+b.i);if(c.pv[i]){c.pv.splice(i,1);c.st={};sv();alog(u,'otak ai','hapus penyedia')}}
 else if(act==='tog'){const p=c.pv[Math.floor(+b.i)];if(p){p.on=p.on===0?1:0;c.st={};sv()}}
 else if(act==='test'){const pv=aiProv();if(!pv.length)return ER(r,400,'Belum ada penyedia');const out=[];for(const p of pv){const t=Date.now();try{const {res,tm}=await aiTry(p,[{role:'user',content:'Balas satu kata: siap'}],true,.2,false);const j=await res.json();clearTimeout(tm);out.push({n:p.n,ok:1,ms:Date.now()-t,t:String(((j.choices||[])[0]||{}).message?.content||'').slice(0,40)})}catch(e){out.push({n:p.n,ok:0,ms:Date.now()-t,t:String(e.message).slice(0,120)})}}c.st={};return J(r,200,{ok:1,test:out})}
 let tot=0,usr=0;const d=wibDay();for(const id in db.users){const x=db.users[id];if(x.aiq&&x.aiq.d===d){tot+=x.aiq.n;usr++}}
 return J(r,200,{ok:1,on:!!c.on,cap:c.cap,pv:c.pv.map(p=>({n:p.n,url:p.url,model:p.model,on:p.on!==0,k4:String(p.key).slice(-4)})),env:{gemini:!!process.env.GEMINI_API_KEY,groq:!!process.env.GROQ_API_KEY,openrouter:!!process.env.OPENROUTER_API_KEY},st:c.st,today:{n:tot,u:usr}})}

/* ===== CHAT ZIK (server) ===== */
const zpb=p=>{const o=pub(p);delete o.avatar;return o};
const zOnl=id=>{for(const c of clients)if(c.r==='zik'&&c.u.id===id)return true;return false};
const castZ=(ids,o)=>{const t=JSON.stringify(o);clients.forEach(c=>{if(c.r==='zik'&&ids.includes(c.u.id))try{wsend(c,o,t)}catch{wsend(c,o)}})};
const zKey=(a,b)=>[a,b].sort().join('-');
const zOut=(x,lite)=>{const{hu,...o}=x;if(MK.includes(o.k)&&o.b&&(lite||o.b.length>3e4)&&!(o.k==='stk')){o.sz=o.b.length;o.b='';o.mh=1}return o};
const zRL=new Map(),ZC=new Map(),ZCH=new Map();['Umum','Astronomi','Santai','Game','Musik','Belajar','Darurat','Malam'].forEach((n,i)=>ZCH.set('CH-0'+(i+1),{id:'CH-0'+(i+1),name:n,pub:1,mem:new Map(),fl:null,o:''}));
const zAct=v=>v&&(v===1||v>Date.now());
const zLogCall=(c,st)=>{const L=db.dm[zKey(c.caller,c.peer)]||=[],now=Date.now();const mm={i:now+Math.random(),t:now,u:c.caller,k:'call',b:'',vid:c.vid?1:0,cs:st,dur:st==='ok'?Math.round((now-c.t1)/1000):0};L.push(mm);if(L.length>400)L.splice(0,L.length-400);castZ([c.caller,c.peer],{t:'zm',m:mm,from:c.caller,to:c.peer,u:{}});sv()};
const zCallEnd=(uid,st,notify)=>{const c=ZC.get(uid);if(!c)return;ZC.delete(c.caller);ZC.delete(c.peer);clearTimeout(c.tm);const other=uid===c.caller?c.peer:c.caller;if(notify)castZ([other],{t:'zc',a:'end',cid:c.cid,why:st});if(c.st==='on')zLogCall(c,'ok');else if(c.log!==0)zLogCall(c,st==='rej'?'rej':'miss')};
const zSeen=(u,p)=>{const s=p.zpr||{};return s.ls===0||(u.zpr||{}).ls===0?{}:zOnl(p.id)?{on:1}:{ls:p.ls||0}};
function zJoin(c){const u=c.u,n=Date.now();u.zd||={};(u.fr||[]).forEach(f=>{u.zd[f]=n});castZ(u.fr||[],{t:'zs',p:u.id,d:n});castZ(u.fr||[],{t:'zp',p:u.id,on:1})}
function zLeft(c){const u=c.u;if(ZC.has(u.id)&&!zOnl(u.id))zCallEnd(u.id,'drop',1);if(!zOnl(u.id)){u.ls=Date.now();castZ(u.fr||[],{t:'zp',p:u.id,on:0,ls:u.ls})}}
function zStLive(){const n=Date.now();if((db.zs||[]).some(s=>s.exp<=n))db.zs=db.zs.filter(s=>s.exp>n)}
const zSan=u=>{const z=u.zm||{},o={why:z.why||''};['ban','lim','mute','nc'].forEach(k=>{if(zAct(z[k]))o[k]=z[k]});return o};
function zkRoute(r,u,m,b,S,P){
 const a=S[2],now=Date.now();u.zm||={};if(zAct(u.zm.ban)&&a!=='me')return ER(r,403,'Akun Chat Zik kamu diblokir'+(u.zm.why?': '+u.zm.why:'')+(u.zm.ban>1?' (sampai '+new Date(u.zm.ban).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB)':''));u.zd||={};u.zr||={};u.zp||={};u.zst||=[];u.zb||=[];u.zc||={};u.zpr||={};u.fr||=[];
 const isF=id=>u.fr.includes(id)&&db.users[id];
 const vis=(L,o)=>L.filter(x=>x.t>(u.zc[o]||0)&&!(x.hu&&x.hu.includes(u.id))&&!(x.ex&&x.ex<now));
 const peerInfo=p=>({pr:{d:(p.zd||{})[u.id]||0,r:(p.zpr||{}).rr===0?0:(p.zr||{})[u.id]||0},...zSeen(u,p),p:zpb(p),bl:u.zb.includes(p.id)?1:0})
 const findMsg=(L,i)=>L.find(x=>String(x.i)===String(i));
 if(m==='GET'&&a==='chats'){
  const out=[];for(const f of u.fr){const p=db.users[f];if(!p)continue;const L=db.dm[zKey(u.id,f)]||[],V=vis(L,f),last=V[V.length-1],st=u.zp[f]||{};
   out.push({p:zpb(p),last:last?zOut(last,1):null,un:V.filter(x=>x.u===f&&x.t>(u.zr[f]||0)).length,pn:st.p?1:0,mu:st.m?1:0,ar:st.a?1:0,pr:{d:(p.zd||{})[u.id]||0,r:(p.zpr||{}).rr===0?0:(p.zr||{})[u.id]||0},...zSeen(u,p),bl:u.zb.includes(f)?1:0,wp:st.w||undefined})}
  return J(r,200,{c:out,pf:{rr:u.zpr.rr!==0?1:0,ls:u.zpr.ls!==0?1:0},now,me:zpb(u),adm:isAdm(u)?1:0,zm:zSan(u)})}
 if(m==='GET'&&a==='me')return J(r,200,{zm:zSan(u),ban:zAct(u.zm.ban)?1:0,why:u.zm.why||''})
 if(m==='GET'&&a==='m'){const o=S[3],p=isF(o);if(!p)return ER(r,404,'Kontak tidak ditemukan');const V=vis(db.dm[zKey(u.id,o)]||[],o),since=+P.get('since')||0,before=+P.get('before')||0;let out;
  if(since)out=V.filter(x=>x.t>since);else{const W=before?V.filter(x=>x.t<before):V;out=W.slice(-50);var more=W.length>out.length}
  return J(r,200,{m:out.map(x=>zOut(x)),more:!!more,ttl:((db.zt||{})[zKey(u.id,o)]||0)/1000,...peerInfo(p),stars:u.zst.filter(k=>k.startsWith(o+'|')).map(k=>k.slice(o.length+1)),now})}
 if(m==='GET'&&a==='media'){const o=S[3],p=isF(o);if(!p)return ER(r,404,'Kontak tidak ditemukan');const x=findMsg(vis(db.dm[zKey(u.id,o)]||[],o),decodeURIComponent(S[4]||''));if(!x||!x.b)return ER(r,404,'Media sudah tidak tersedia (server pernah restart)');return J(r,200,{b:x.b})}
 if(m==='POST'&&a==='send'){const o=S[3],p=isF(o);if(!p)return ER(r,403,'Tambahkan dulu sebagai teman untuk chat');
  if(b.k==='mrs'){if(typeof b.b!=='string'||!/^[.\-\/ ]{1,500}$/.test(b.b)||!/[.\-]/.test(b.b))return ER(r,400,'Kode Morse tidak valid (hanya titik, garis, spasi, garis miring, maks 500 simbol)')}
  else if(!valid(b.k,b.b,b.n))return ER(r,400,why(b.k,b.b,b.n));
  if(zAct(u.zm.mute))return ER(r,403,'Kamu dibisukan oleh admin'+(u.zm.why?': '+u.zm.why:''));
  if(zAct(u.zm.lim)){if(b.k!=='text'||String(b.b).length>300)return ER(r,403,'Chat kamu dibatasi: hanya teks maksimal 300 huruf');if(now-(u.zlt||0)<10000)return ER(r,429,'Chat kamu dibatasi: 1 pesan per 10 detik');u.zlt=now}
  if(isAB(u)&&(b.k!=='text'||String(b.b).length>500))return ER(r,400,'Selama di-ban hanya bisa kirim teks (maks 500 huruf)');
  if(b.k==='aud'&&!isAdm(u)&&b.b.length>9e5)return ER(r,413,'Pesan suara terlalu panjang (maks sekitar 90 detik)');
  const q=(zRL.get(u.id)||[]).filter(t=>now-t<10000);if(q.length>=25)return ER(r,429,'Terlalu cepat, tunggu sebentar');q.push(now);zRL.set(u.id,q);
  const L=db.dm[zKey(u.id,o)]||=[];const mm={i:now+Math.random(),t:now,u:u.id,k:b.k,b:b.b,n:b.n};
  if(b.dur>0&&b.dur<=900)mm.dur=Math.round(b.dur);
  if(b.k==='mrs'){mm.wp=Math.max(5,Math.min(40,+b.wp||15));mm.hz=Math.max(300,Math.min(1200,+b.hz||650))}
  if(b.r&&typeof b.r==='object'){if(b.r.st){mm.r={st:1,u:String(b.r.u||'').slice(0,20),b:String(b.r.b||'').slice(0,100)}}else{const y=findMsg(L,b.r.i);if(y&&!y.dl)mm.r={i:y.i,u:y.u,k:y.k,b:y.k==='text'?String(y.b).slice(0,120):'',n:y.n?String(y.n).slice(0,60):undefined}}}
  if(Array.isArray(b.wv)&&b.wv.length<=64)mm.wv=b.wv.map(v=>Math.max(0,Math.min(31,v|0)));
  if(b.fw)mm.fw=1;const tt=(db.zt||{})[zKey(u.id,o)];if(tt)mm.ex=now+tt;
  L.push(mm);capMedia(L);if(L.length>400)L.splice(0,L.length-400);
  let dv=0;if(!p.zb||!p.zb.includes(u.id)){const pk=zOut(mm,mm.b&&mm.b.length>2e5);if(zOnl(o)){dv=1;(p.zd||={})[u.id]=now}castZ([o],{t:'zm',m:pk,from:u.id,to:o,u:{[u.id]:zpb(u)}});castZ([u.id],{t:'zm',m:zOut(mm,1),from:u.id,to:o,self:1});if(dv)castZ([u.id],{t:'zs',p:o,d:now})}
  sv();return J(r,200,{ok:1,i:mm.i,t:mm.t,dv})}
 if(m==='POST'&&a==='read'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');u.zr[o]=now;u.zd[o]=now;const p=db.users[o];castZ([o],{t:'zs',p:u.id,d:now,r:u.zpr.rr===0?undefined:now});castZ([u.id],{t:'zr',p:o});sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='typing'){const o=S[3];if(isF(o))castZ([o],{t:'zt',p:u.id,rec:b.rec?1:0});return J(r,200,{ok:1})}
 if(m==='POST'&&a==='react'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const L=db.dm[zKey(u.id,o)]||[],x=findMsg(L,b.i);if(!x||x.dl)return ER(r,404,'Pesan tidak ditemukan');const e=String(b.e||'').slice(0,8);x.re||={};if(!e||x.re[u.id]===e)delete x.re[u.id];else x.re[u.id]=e;if(!Object.keys(x.re).length)delete x.re;castZ([u.id,o],{t:'zx',a:u.id,b:o,i:x.i,re:x.re||{}});sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='edit'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const x=findMsg(db.dm[zKey(u.id,o)]||[],b.i);if(!x||x.u!==u.id||x.k!=='text'||x.dl)return ER(r,403,'Pesan tidak bisa diedit');if(now-x.t>9e5)return ER(r,403,'Edit hanya bisa dalam 15 menit');const t=String(b.b||'').trim();if(!t||t.length>1000)return ER(r,400,'Teks tidak valid');x.b=t;x.ed=1;castZ([u.id,o],{t:'zx',a:u.id,b:o,i:x.i,tx:t,ed:1});sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='del'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const L=db.dm[zKey(u.id,o)]||[],x=findMsg(L,b.i);if(!x)return ER(r,404,'Pesan tidak ditemukan');
  if(b.all){if(x.u!==u.id)return ER(r,403,'Hanya pesanmu sendiri');if(now-x.t>48*36e5)return ER(r,403,'Hapus untuk semua hanya dalam 48 jam');x.dl=1;x.k='text';x.b='';delete x.n;delete x.re;delete x.r;delete x.dur;delete x.fw;castZ([u.id,o],{t:'zx',a:u.id,b:o,i:x.i,dl:1})}
  else{(x.hu||=[]).push(u.id);if(x.hu.length>=2){L.splice(L.indexOf(x),1)}castZ([u.id],{t:'zx',a:u.id,b:o,i:x.i,hide:1})}
  sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='star'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const k=o+'|'+b.i,ix=u.zst.indexOf(k);if(ix>=0)u.zst.splice(ix,1);else{u.zst.push(k);if(u.zst.length>500)u.zst.shift()}sv();return J(r,200,{ok:1,on:ix<0?1:0})}
 if(m==='GET'&&a==='stars'){const out=[],us={};for(const k of u.zst){const j=k.indexOf('|'),o=k.slice(0,j),i=k.slice(j+1),p=db.users[o];if(!p||!u.fr.includes(o))continue;const x=findMsg(vis(db.dm[zKey(u.id,o)]||[],o),i);if(x&&!x.dl){out.push({o,m:zOut(x)});us[o]=zpb(p)}}return J(r,200,{s:out,us})}
 if(m==='POST'&&a==='set'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const s=u.zp[o]||={};if('p' in b){if(b.p&&!s.p&&Object.values(u.zp).filter(x=>x.p).length>=3)return ER(r,400,'Maksimal 3 chat disematkan');s.p=b.p?1:0}if('m' in b)s.m=b.m?1:0;if('a' in b)s.a=b.a?1:0;if('w' in b)s.w=String(b.w||'').slice(0,40)||undefined;sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='clear'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');u.zc[o]=now;sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='block'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const ix=u.zb.indexOf(o);if(ix>=0)u.zb.splice(ix,1);else u.zb.push(o);sv();return J(r,200,{ok:1,bl:ix<0?1:0})}
 if(m==='POST'&&a==='prefs'){if('rr' in b)u.zpr.rr=b.rr?1:0;if('ls' in b)u.zpr.ls=b.ls?1:0;sv();return J(r,200,{ok:1})}
   if(m==='POST'&&a==='wt'){const o=S[3],p=isF(o);if(!p)return ER(r,404,'Kontak tidak ditemukan');if(zAct(u.zm.mute)||zAct(u.zm.nc)||zAct(u.zm.lim))return ER(r,403,'Walkie talkie dinonaktifkan oleh admin'+(u.zm.why?': '+u.zm.why:''));if((p.zb||[]).includes(u.id)||u.zb.includes(o))return J(r,200,{off:1});
  if(b.a==='ptt'){if(zOnl(o))castZ([o],{t:'zwp',from:u.id,s:b.s?1:0});return J(r,200,{ok:1})}
  const bb=typeof b.b==='string'?b.b:'';if(!bb.startsWith('data:audio/')||bb.length>6e5||!DURL.test(bb))return ER(r,400,'Rekaman tidak valid atau terlalu panjang (maks sekitar 40 detik)');
  const q=(zRL.get('w'+u.id)||[]).filter(t=>now-t<30000);if(q.length>=14)return ER(r,429,'Terlalu cepat, tunggu sebentar');q.push(now);zRL.set('w'+u.id,q);
  if(!zOnl(o))return J(r,200,{off:1});castZ([o],{t:'zw',from:u.id,b:bb,dur:Math.max(0,Math.min(60,+b.dur||0)),i:now,u:{[u.id]:zpb(u)}});return J(r,200,{ok:1,dv:1})}

 if(a==='ch'&&m==='POST'){
  const prune=c=>{for(const [k,t] of c.mem)if(now-t>70000)c.mem.delete(k);if(c.fl&&(now-c.fl.t>40000||!c.mem.has(c.fl.u)))c.fl=null};
  const mems=c=>{prune(c);return [...c.mem.keys()].filter(zOnl)};
  const info=c=>({id:c.id,name:c.name,pub:c.pub?1:0,n:mems(c).length,mx:c.pub?0:8});
  const mUsers=c=>{const o={};mems(c).forEach(id=>{const p=db.users[id];if(p)o[id]=zpb(p)});return o};
  const blocked=()=>zAct(u.zm.mute)||zAct(u.zm.nc)||zAct(u.zm.lim)||zAct(u.zm.ban);
  for(const [k,c] of ZCH)if(!c.pub&&!mems(c).length&&now-c.t0>36e5)ZCH.delete(k);
  const t=b.a;
  if(t==='list'){const L=[];ZCH.forEach(c=>{if(c.pub||c.mem.has(u.id))L.push(info(c))});return J(r,200,{c:L})}
  if(t==='create'){if(blocked())return ER(r,403,'Kamu dibatasi admin'+(u.zm.why?': '+u.zm.why:''));let n=0;ZCH.forEach(c=>{if(c.o===u.id)n++});if(n>=3)return ER(r,400,'Maksimal 3 saluran privat aktif');let id;do{id='K'+Math.random().toString(36).slice(2,7).toUpperCase()}while(ZCH.has(id));const c={id,name:String(b.name||'').trim().slice(0,20)||'Saluran privat',pub:0,mem:new Map([[u.id,now]]),fl:null,o:u.id,t0:now};ZCH.set(id,c);return J(r,200,{ch:info(c),code:id,us:mUsers(c)})}
  const id=String(b.ch||'').trim().toUpperCase().replace(/\s+/g,''),c=ZCH.get(id);
  if(!c)return ER(r,404,'Saluran atau kode tidak ditemukan');
  if(t==='join'){if(!c.mem.has(u.id)){prune(c);if(!c.pub&&c.mem.size>=8)return ER(r,403,'Saluran privat penuh (maks 8 orang)');c.mem.set(u.id,now);castZ(mems(c).filter(x=>x!==u.id),{t:'zwm',ch:id,us:mUsers(c),j:u.id})}else c.mem.set(u.id,now);return J(r,200,{ch:info(c),us:mUsers(c),fl:c.fl?c.fl.u:null})}
  if(t==='leave'){if(c.mem.delete(u.id)){if(c.fl&&c.fl.u===u.id)c.fl=null;castZ(mems(c),{t:'zwm',ch:id,us:mUsers(c)})}return J(r,200,{ok:1})}
  if(!c.mem.has(u.id))return ER(r,403,'Kamu belum masuk saluran ini');c.mem.set(u.id,now);
  const others=mems(c).filter(x=>x!==u.id);
  if(blocked())return ER(r,403,'Walkie talkie dinonaktifkan oleh admin'+(u.zm.why?': '+u.zm.why:''));
  const q=(zRL.get('c'+u.id)||[]).filter(x=>now-x<30000);
  if(t==='ptt'){if(b.s){if(c.fl&&c.fl.u!==u.id){const p=db.users[c.fl.u];return J(r,200,{busy:1,by:p?p.name:''})}c.fl={u:u.id,t:now}}else if(c.fl&&c.fl.u===u.id)c.fl=null;castZ(others,{t:'zwcp',ch:id,from:u.id,s:b.s?1:0,u:{[u.id]:zpb(u)}});return J(r,200,{ok:1,n:others.length})}
  if(t==='clip'){const bb=typeof b.b==='string'?b.b:'';if(!bb.startsWith('data:audio/')||bb.length>6e5||!DURL.test(bb))return ER(r,400,'Rekaman tidak valid atau terlalu panjang');if(q.length>=14)return ER(r,429,'Terlalu cepat, tunggu sebentar');q.push(now);zRL.set('c'+u.id,q);if(c.fl&&c.fl.u===u.id)c.fl=null;castZ(others,{t:'zwc',ch:id,from:u.id,b:bb,dur:Math.max(0,Math.min(60,+b.dur||0)),i:now,u:{[u.id]:zpb(u)}});return J(r,200,{ok:1,n:others.length})}
  if(t==='mrs'){const mb=typeof b.b==='string'?b.b:'';if(!/^[.\-\/ ]{1,500}$/.test(mb)||!/[.\-]/.test(mb))return ER(r,400,'Kode Morse tidak valid');if(q.length>=14)return ER(r,429,'Terlalu cepat, tunggu sebentar');q.push(now);zRL.set('c'+u.id,q);castZ(others,{t:'zwcm',ch:id,from:u.id,b:mb,wp:Math.max(5,Math.min(40,+b.wp||15)),hz:Math.max(300,Math.min(1200,+b.hz||650)),i:now,u:{[u.id]:zpb(u)}});return J(r,200,{ok:1,n:others.length})}
  return ER(r,400,'Aksi tidak dikenal')}
 if(m==='POST'&&a==='ttl'){const o=S[3];if(!isF(o))return ER(r,404,'Kontak tidak ditemukan');const s=+b.s||0;if(![0,86400,604800,7776000].includes(s))return ER(r,400,'Durasi tidak valid');db.zt||={};if(s)db.zt[zKey(u.id,o)]=s*1e3;else delete db.zt[zKey(u.id,o)];castZ([u.id,o],{t:'zttl',a:u.id,b:o,s});sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='report'){const o=S[3],p=isF(o);if(!p)return ER(r,404,'Kontak tidak ditemukan');db.zr||=[];const L=(db.dm[zKey(u.id,o)]||[]).filter(x=>x.u===o&&x.k==='text'&&!x.dl).slice(-5).map(x=>({t:x.t,b:String(x.b).slice(0,200)}));db.zr.push({i:'R'+now.toString(36),t:now,by:u.id,on:o,why:String(b.why||'').slice(0,200),ev:L,done:0});if(db.zr.length>300)db.zr.shift();sv();return J(r,200,{ok:1})}
 if(m==='GET'&&a==='calls'){const out=[];for(const k in db.dm){if(!k.split('-').includes(u.id))continue;for(const x of db.dm[k])if(x.k==='call'&&x.t>(u.zc[x.u===u.id?k.split('-').find(i=>i!==u.id):x.u]||0))out.push({m:x,o:k.split('-').find(i=>i!==u.id)})}out.sort((x,y)=>y.m.t-x.m.t);const us={};const L=out.slice(0,60);L.forEach(x=>{const p=db.users[x.o];if(p)us[x.o]=zpb(p)});return J(r,200,{c:L,us})}
 if(a==='call'){const o=S[3];const t=b.a;
  if(t==='invite'){const p=isF(o);if(!p)return ER(r,404,'Kontak tidak ditemukan');if(zAct(u.zm.nc)||zAct(u.zm.mute)||zAct(u.zm.lim))return ER(r,403,'Kamu tidak diizinkan menelepon'+(u.zm.why?': '+u.zm.why:''));if(zAct(p.zm&&p.zm.ban)||zAct(p.zm&&p.zm.nc))return J(r,200,{off:1});if((p.zb||[]).includes(u.id)||u.zb.includes(o))return J(r,200,{off:1});if(ZC.has(u.id))return ER(r,409,'Kamu masih dalam panggilan');
   const c={cid:String(b.cid||now).slice(0,40),caller:u.id,peer:o,vid:b.vid?1:0,st:'ring',t0:now};
   if(!zOnl(o)){c.st='miss';zLogCall(c,'miss');return J(r,200,{off:1})}
   if(ZC.has(o)){zLogCall(c,'miss');castZ([o],{t:'zc',a:'missed',from:u.id});return J(r,200,{busy:1})}
   ZC.set(u.id,c);ZC.set(o,c);c.tm=setTimeout(()=>{const cc=ZC.get(u.id);if(cc===c&&c.st==='ring')zCallEnd(u.id,'miss',1)},45000);castZ([o],{t:'zc',a:'invite',cid:c.cid,vid:c.vid,from:u.id,u:{[u.id]:zpb(u)}});return J(r,200,{ok:1,cid:c.cid})}
  const c=ZC.get(u.id);if(!c||c.cid!==String(b.cid))return J(r,200,{gone:1});const other=u.id===c.caller?c.peer:c.caller;
  if(t==='accept'&&u.id===c.peer){c.st='on';c.t1=now;clearTimeout(c.tm);castZ([c.caller],{t:'zc',a:'accept',cid:c.cid});return J(r,200,{ok:1})}
  if(t==='reject'&&u.id===c.peer){zCallEnd(u.id,'rej',1);return J(r,200,{ok:1})}
  if(t==='sig'){const d=JSON.stringify(b.d||{});if(d.length>30000)return ER(r,413,'Data terlalu besar');castZ([other],{t:'zc',a:'sig',cid:c.cid,d:b.d});return J(r,200,{ok:1})}
  if(t==='end'){zCallEnd(u.id,c.st==='on'?'end':(u.id===c.caller?'cancel':'rej'),1);return J(r,200,{ok:1})}
  if(t==='media'){castZ([other],{t:'zc',a:'media',cid:c.cid,v:b.v?1:0,m:b.m?1:0});return J(r,200,{ok:1})}
  return ER(r,400,'Aksi tidak valid')}
 if(a==='admin'){if(!isAdm(u))return ER(r,403,'Khusus owner/admin');
  if(m==='GET'&&!S[3]){const q=String(P.get('q')||'').toLowerCase();const out=[];for(const id in db.users){const t=db.users[id];if(isRoot(t)&&!isRoot(u))continue;const nm=String(t.name||'').toLowerCase();if(q&&!(nm.includes(q)||id.includes(q)))continue;out.push({p:zpb(t),on:zOnl(id)?1:0,zm:zSan(t),fr:(t.fr||[]).length,root:isRoot(t)?1:0});if(out.length>=40)break}return J(r,200,{u:out})}
  if(m==='GET'&&S[3]==='reports')return J(r,200,{r:(db.zr||[]).slice().reverse().slice(0,80).map(x=>({...x,byp:db.users[x.by]?zpb(db.users[x.by]):{id:x.by,name:'?'},onp:db.users[x.on]?zpb(db.users[x.on]):{id:x.on,name:'?'}}))});
  if(m==='POST'&&S[3]==='report'){const x=(db.zr||[]).find(z=>z.i===b.i);if(x){x.done=1;sv()}return J(r,200,{ok:1})}
  if(m==='POST'&&!S[3]){const t=db.users[b.id];if(!t)return ER(r,404,'Pengguna tidak ditemukan');if(isRoot(t))return ER(r,403,'Owner tidak bisa dikenai sanksi');if(isAdm(t)&&!isRoot(u))return ER(r,403,'Hanya owner yang bisa menindak admin');if(t.id===u.id)return ER(r,400,'Tidak bisa ke diri sendiri');
   t.zm||={};const k=b.act;if(k==='clear'){t.zm={}}else if(['ban','lim','mute','nc'].includes(k)){const mins=+b.mins||0;t.zm[k]=mins>0?now+Math.min(mins,525600)*6e4:1;if(b.why)t.zm.why=String(b.why).slice(0,120)}else return ER(r,400,'Aksi tidak valid');
   if(k==='ban'||k==='nc'||k==='mute'){if(ZC.has(t.id))zCallEnd(t.id,'end',1)}
   castZ([t.id],{t:'zsan',zm:zSan(t)});sv();return J(r,200,{ok:1,zm:zSan(t)})}}
 if(a==='st'){zStLive();const s2=S[3];
  if(m==='GET'&&!s2){const out=[],us={[u.id]:zpb(u)};for(const s of db.zs||[]){if(s.u!==u.id){const o=db.users[s.u];if(!o||!u.fr.includes(s.u)||(o.zb||[]).includes(u.id)||u.zb.includes(s.u))continue;us[s.u]=zpb(o)}if(s.u!==u.id&&s.vis){const ids=s.vis.ids||[];if(s.vis.m==='except'&&ids.includes(u.id))continue;if(s.vis.m==='only'&&!ids.includes(u.id))continue}out.push({i:s.i,u:s.u,t:s.t,exp:s.exp,k:s.k,cap:s.cap,bg:s.bg,fc:s.fc,n:s.n,dur:s.dur,sz:s.b&&s.k!=='text'&&s.k!=='link'?s.b.length:undefined,txt:s.k==='text'?s.b:undefined,url:s.k==='link'?s.b:undefined,seen:s.u===u.id||s.v[u.id]?1:0,vc:s.u===u.id?Object.keys(s.v).length:undefined,vis:s.u===u.id&&s.vis?s.vis.m:undefined})}return J(r,200,{s:out,us,now})}
  if(m==='POST'&&s2==='new'){const k=b.k,SK={img:7e5,vid:5e6,aud:4e6,file:2.05e6};if(!['text','img','vid','aud','file','link'].includes(k))return ER(r,400,'Jenis status tidak valid');
   const bb=typeof b.b==='string'?b.b:'';
   if(k==='text'){if(!bb.trim()||bb.length>700)return ER(r,400,'Teks status 1-700 huruf')}
   else if(k==='link'){if(!/^https?:\/\/[^\s<>"']{4,480}$/i.test(bb))return ER(r,400,'Tautan harus diawali http:// atau https://')}
   else{if(!bb||bb.length>SK[k])return ER(r,413,k==='vid'?'Video status terlalu besar (maks sekitar 3,5 MB)':k==='aud'?'Lagu terlalu besar (maks sekitar 3 MB)':'File status terlalu besar');if(!DURL.test(bb))return ER(r,400,'Format file tidak valid');if((k==='img'&&!bb.startsWith('data:image/'))||(k==='vid'&&!bb.startsWith('data:video/'))||(k==='aud'&&!bb.startsWith('data:audio/')))return ER(r,400,'Jenis file tidak cocok');if(/\.(exe|apk|bat|cmd|js|vbs|scr|msi|jar|sh)$/i.test(b.n||''))return ER(r,400,'Jenis file ini diblokir')}
   if((db.zs||[]).filter(x=>x.u===u.id).length>=30)return ER(r,429,'Maksimal 30 status aktif. Hapus yang lama dulu.');
   if((db.zs||[]).filter(x=>x.u===u.id&&x.b&&x.k!=='text'&&x.k!=='link').reduce((a,x)=>a+x.b.length,0)+(bb.length||0)>2.4e7)return ER(r,413,'Kuota media statusmu penuh. Hapus status lama.');
   db.zs||=[];let tot=db.zs.reduce((a,x)=>a+(x.k==='text'||x.k==='link'?0:(x.b||'').length),0);while(tot>8e7){const o=db.zs.find(x=>x.k!=='text'&&x.k!=='link'&&x.b);if(!o)break;tot-=o.b.length;db.zs.splice(db.zs.indexOf(o),1)}
   const vis=b.vis&&['except','only'].includes(b.vis.m)?{m:b.vis.m,ids:(Array.isArray(b.vis.ids)?b.vis.ids:[]).filter(x=>u.fr.includes(x)).slice(0,300)}:undefined;
   const dur=Math.max(3,Math.min(30,+b.dur||0))||undefined;
   const s={i:'S'+now.toString(36)+Math.random().toString(36).slice(2,6),u:u.id,t:now,exp:now+864e5,k,b:bb,n:b.n?String(b.n).slice(0,120):undefined,dur,vis,cap:String(b.cap||'').slice(0,200),bg:/^[#\w(),. %-]{1,80}$/.test(b.bg||'')?b.bg:undefined,fc:/^#[0-9a-f]{3,8}$/i.test(b.fc||'')?b.fc:undefined,v:{}};db.zs.push(s);if(db.zs.length>600)db.zs.splice(0,db.zs.length-600);
   castZ(u.fr.concat(u.id),{t:'zst',u:u.id});sv();return J(r,200,{ok:1,i:s.i})}
  const s=(db.zs||[]).find(x=>x.i===s2);if(!s)return ER(r,404,'Status sudah berakhir');const own=s.u===u.id;if(!own&&!u.fr.includes(s.u))return ER(r,403,'Bukan temanmu');
  if(m==='GET'&&S[4]==='m')return J(r,200,{b:s.b||'',n:s.n});
  if(m==='POST'&&S[4]==='edit'){if(!own)return ER(r,403,'Hanya pemilik');if(s.k==='text'){const t=String(b.cap||'').trim();if(!t||t.length>700)return ER(r,400,'Teks 1-700 huruf');s.b=t}else s.cap=String(b.cap||'').slice(0,200);if(b.dur)s.dur=Math.max(3,Math.min(30,+b.dur));castZ(u.fr.concat(u.id),{t:'zst',u:u.id});sv();return J(r,200,{ok:1})}
  if(m==='POST'&&S[4]==='view'){if(!own&&!s.v[u.id]){s.v[u.id]=now;castZ([s.u],{t:'zsv',i:s.i,u:u.id});sv()}return J(r,200,{ok:1})}
  if(m==='GET'&&S[4]==='views'){if(!own)return ER(r,403,'Hanya pemilik');return J(r,200,{v:Object.entries(s.v).map(([id,t])=>({p:db.users[id]?zpb(db.users[id]):{id,name:'?'},t})).sort((x,y)=>y.t-x.t)})}
  if(m==='POST'&&S[4]==='del'){if(!own)return ER(r,403,'Hanya pemilik');db.zs=db.zs.filter(x=>x!==s);castZ(u.fr.concat(u.id),{t:'zst',u:u.id});sv();return J(r,200,{ok:1})}}
 return ER(r,404,'Tidak ditemukan')}

/* ===== CATUR ENGINE ===== */
(function(root){
const P=1,N=2,B=3,R=4,Q=5,K=6;
const KN=[-33,-31,-18,-14,14,18,31,33],KG=[-17,-16,-15,-1,1,15,16,17],BD=[-17,-15,15,17],RD=[-16,-1,1,16];
const FILES='abcdefgh',START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const sqName=s=>FILES[s&7]+((s>>4)+1),sqOf=n=>FILES.indexOf(n[0])+((+n[1]-1)<<4);
const T2C={p:P,n:N,b:B,r:R,q:Q,k:K},C2T=' pnbrqk';
function Game(fen){this.reset(fen||START)}
Game.prototype.reset=function(fen){
 this.b=new Int8Array(128);this.st=[];this.keys=[];this.sans=[];this.mv=[];
 const p=fen.split(' ');let r=7,f=0;
 for(const ch of p[0]){if(ch==='/'){r--;f=0}else if(/\d/.test(ch))f+=+ch;else{const t=T2C[ch.toLowerCase()],c=ch===ch.toUpperCase()?0:8;this.b[r*16+f]=t|c;f++}}
 this.turn=p[1]==='b'?8:0;this.cs=0;const c=p[2]||'-';if(c.includes('K'))this.cs|=1;if(c.includes('Q'))this.cs|=2;if(c.includes('k'))this.cs|=4;if(c.includes('q'))this.cs|=8;
 this.ep=p[3]&&p[3]!=='-'?sqOf(p[3]):-1;this.hm=+p[4]||0;this.fm=+p[5]||1;
 this.ks=[-1,-1];for(let s=0;s<128;s++){if(s&0x88)continue;if((this.b[s]&7)===K)this.ks[this.b[s]>>3]=s}
 this.keys.push(this.key());
};
Game.prototype.key=function(){let k='';for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}k+=this.b[s]?String.fromCharCode(64+this.b[s]):'.'}return k+this.turn+this.cs+(this.epCap()?this.ep:'-')};
Game.prototype.epCap=function(){if(this.ep<0)return false;const d=this.turn?-16:16,pw=P|this.turn;for(const o of[-1,1]){const s=this.ep-d+o;if(!(s&0x88)&&this.b[s]===pw)return true}return false};
Game.prototype.fen=function(){let o='';for(let r=7;r>=0;r--){let e=0;for(let f=0;f<8;f++){const p=this.b[r*16+f];if(!p)e++;else{if(e){o+=e;e=0}const ch=C2T[p&7];o+=p&8?ch:ch.toUpperCase()}}if(e)o+=e;if(r)o+='/'}
 return o+' '+(this.turn?'b':'w')+' '+((this.cs&1?'K':'')+(this.cs&2?'Q':'')+(this.cs&4?'k':'')+(this.cs&8?'q':'')||'-')+' '+(this.ep>=0?sqName(this.ep):'-')+' '+this.hm+' '+this.fm};
Game.prototype.attacked=function(sq,by){const b=this.b;
 const pd=by?15:-15;// pawn of color 'by' at sq-pd attacks sq... white pawn at s attacks s+15,s+17
 const pp=P|by;if(by===0){if(!((sq-15)&0x88)&&b[sq-15]===pp)return true;if(!((sq-17)&0x88)&&b[sq-17]===pp)return true}else{if(!((sq+15)&0x88)&&b[sq+15]===pp)return true;if(!((sq+17)&0x88)&&b[sq+17]===pp)return true}
 for(const d of KN){const s=sq+d;if(!(s&0x88)&&b[s]===(N|by))return true}
 for(const d of KG){const s=sq+d;if(!(s&0x88)&&b[s]===(K|by))return true}
 for(const d of BD){let s=sq+d;while(!(s&0x88)){const p=b[s];if(p){if(p===(B|by)||p===(Q|by))return true;break}s+=d}}
 for(const d of RD){let s=sq+d;while(!(s&0x88)){const p=b[s];if(p){if(p===(R|by)||p===(Q|by))return true;break}s+=d}}
 return false};
Game.prototype.inCheck=function(c){c=c===undefined?this.turn:c;return this.attacked(this.ks[c>>3?1:0],c^8)};
/* pseudo-legal. m={f,t,p:promo,c:captured,fl} fl: 1 ep,2 castleK,4 castleQ,8 double */
Game.prototype.gen=function(capsOnly){const out=[],b=this.b,us=this.turn,them=us^8,dir=us?-16:16;
 for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}const p=b[s];if(!p||(p&8)!==us)continue;const t=p&7;
  if(t===P){const r=s>>4,last=us?0:7,st=us?6:1,s1=s+dir;
   if(!(s1&0x88)&&!b[s1]){if((s1>>4)===last){for(const pr of[Q,R,B,N])out.push({f:s,t:s1,p:pr,c:0,fl:0})}else if(!capsOnly){out.push({f:s,t:s1,p:0,c:0,fl:0});const s2=s+2*dir;if(r===st&&!b[s2])out.push({f:s,t:s2,p:0,c:0,fl:8})}}
   for(const o of[-1,1]){const s2=s+dir+o;if(s2&0x88)continue;const q=b[s2];if(q&&(q&8)===them){if((s2>>4)===last){for(const pr of[Q,R,B,N])out.push({f:s,t:s2,p:pr,c:q,fl:0})}else out.push({f:s,t:s2,p:0,c:q,fl:0})}else if(s2===this.ep&&!q)out.push({f:s,t:s2,p:0,c:P|them,fl:1})}
  }else if(t===N||t===K){for(const d of t===N?KN:KG){const s2=s+d;if(s2&0x88)continue;const q=b[s2];if(!q){if(!capsOnly)out.push({f:s,t:s2,p:0,c:0,fl:0})}else if((q&8)===them)out.push({f:s,t:s2,p:0,c:q,fl:0})}
   if(t===K&&!capsOnly){const h=us?112:0;if(s===h+4){
     if((this.cs&(us?4:1))&&!b[h+5]&&!b[h+6]&&b[h+7]===(R|us)&&!this.attacked(h+4,them)&&!this.attacked(h+5,them)&&!this.attacked(h+6,them))out.push({f:s,t:h+6,p:0,c:0,fl:2});
     if((this.cs&(us?8:2))&&!b[h+3]&&!b[h+2]&&!b[h+1]&&b[h]===(R|us)&&!this.attacked(h+4,them)&&!this.attacked(h+3,them)&&!this.attacked(h+2,them))out.push({f:s,t:h+2,p:0,c:0,fl:4})}}
  }else{for(const d of t===B?BD:t===R?RD:BD.concat(RD)){let s2=s+d;while(!(s2&0x88)){const q=b[s2];if(!q){if(!capsOnly)out.push({f:s,t:s2,p:0,c:0,fl:0})}else{if((q&8)===them)out.push({f:s,t:s2,p:0,c:q,fl:0});break}s2+=d}}}
 }return out};
Game.prototype.make=function(m){const b=this.b,us=this.turn,pc=b[m.f];
 this.st.push({m,cs:this.cs,ep:this.ep,hm:this.hm,fm:this.fm,pc,k0:this.ks[0],k1:this.ks[1]});
 b[m.f]=0;if(m.fl&1)b[m.t+(us?16:-16)]=0;b[m.t]=m.p?(m.p|us):pc;
 if(m.fl&2){b[m.t-1]=b[m.t+1];b[m.t+1]=0}if(m.fl&4){b[m.t+1]=b[m.t-2];b[m.t-2]=0}
 if((pc&7)===K)this.ks[us?1:0]=m.t;
 this.ep=m.fl&8?(m.f+m.t)>>1:-1;
 const kill=s=>{if(s===4)this.cs&=~3;else if(s===116)this.cs&=~12;else if(s===0)this.cs&=~2;else if(s===7)this.cs&=~1;else if(s===112)this.cs&=~8;else if(s===119)this.cs&=~4};kill(m.f);kill(m.t);
 this.hm=((pc&7)===P||m.c)?0:this.hm+1;if(us)this.fm++;this.turn=us^8};
Game.prototype.undo=function(){const s=this.st.pop(),m=s.m,b=this.b;this.turn^=8;const us=this.turn;
 b[m.f]=s.pc;b[m.t]=0;if(m.fl&1)b[m.t+(us?16:-16)]=P|(us^8);else if(m.c)b[m.t]=m.c;
 if(m.fl&2){b[m.t+1]=b[m.t-1];b[m.t-1]=0}if(m.fl&4){b[m.t-2]=b[m.t+1];b[m.t+1]=0}
 this.cs=s.cs;this.ep=s.ep;this.hm=s.hm;this.fm=s.fm;this.ks[0]=s.k0;this.ks[1]=s.k1};
Game.prototype.legal=function(){const L=[],us=this.turn;for(const m of this.gen()){this.make(m);if(!this.attacked(this.ks[us?1:0],us^8))L.push(m);this.undo()}return L};
Game.prototype.san=function(m,L){L=L||this.legal();const p=this.b[m.f],t=p&7;let s;
 if(m.fl&2)s='O-O';else if(m.fl&4)s='O-O-O';else{
  if(t===P){s=(m.c?FILES[m.f&7]+'x':'')+sqName(m.t)+(m.p?'='+C2T[m.p].toUpperCase():'')}
  else{s=C2T[t].toUpperCase();const same=L.filter(x=>x!==m&&x.t===m.t&&(this.b[x.f]&7)===t);if(same.length){const sf=same.some(x=>(x.f&7)===(m.f&7)),sr=same.some(x=>(x.f>>4)===(m.f>>4));if(!sf)s+=FILES[m.f&7];else if(!sr)s+=((m.f>>4)+1);else s+=sqName(m.f)}s+=(m.c?'x':'')+sqName(m.t)}}
 this.make(m);const chk=this.inCheck();let suf='';if(chk){suf=this.legal().length?'+':'#'}this.undo();return s+suf};
/* public: move by {f:'e2',t:'e4',p:'q'} or {f:idx,t:idx,p:num} */
Game.prototype.move=function(o){const f=typeof o.f==='string'?sqOf(o.f):o.f,t=typeof o.t==='string'?sqOf(o.t):o.t;let pr=o.p||0;if(typeof pr==='string')pr=T2C[pr.toLowerCase()]||0;
 const L=this.legal();let m=L.find(x=>x.f===f&&x.t===t&&(x.p||0)===(pr||((this.b[f]&7)===P&&((t>>4)===0||(t>>4)===7)?Q:0)));if(!m)return null;
 const san=this.san(m,L);this.make(m);this.mv.push(m);this.sans.push(san);this.keys.push(this.key());return {m,san,from:sqName(m.f),to:sqName(m.t),promo:m.p?C2T[m.p]:'',cap:m.c?m.c&7:0,uci:sqName(m.f)+sqName(m.t)+(m.p?C2T[m.p]:'')}};
Game.prototype.undoMove=function(){if(!this.mv.length)return;this.undo();this.mv.pop();this.sans.pop();this.keys.pop()};
Game.prototype.insufficient=function(){const a=[];for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}const p=this.b[s];if(p&&(p&7)!==K)a.push([p&7,s])}
 if(!a.length)return true;if(a.some(x=>x[0]===P||x[0]===R||x[0]===Q))return false;if(a.length===1)return true;
 if(a.every(x=>x[0]===B)){const c=a.map(x=>((x[1]&7)+(x[1]>>4))&1);return c.every(x=>x===c[0])}return false};
Game.prototype.status=function(){const L=this.legal();
 if(!L.length)return this.inCheck()?{over:1,res:this.turn?'1-0':'0-1',why:'skakmat'}:{over:1,res:'1/2-1/2',why:'stalemate'};
 if(this.insufficient())return{over:1,res:'1/2-1/2',why:'material'};
 if(this.hm>=100)return{over:1,res:'1/2-1/2',why:'50'};
 const k=this.keys[this.keys.length-1];let n=0;for(const x of this.keys)if(x===k)n++;if(n>=3)return{over:1,res:'1/2-1/2',why:'3x'};
 return{over:0,check:this.inCheck()?1:0,moves:L.length}};
Game.prototype.perft=function(d){if(!d)return 1;let n=0;const us=this.turn;for(const m of this.gen()){this.make(m);if(!this.attacked(this.ks[us?1:0],us^8))n+=this.perft(d-1);this.undo()}return n};
Game.prototype.piece=function(sq){const p=this.b[typeof sq==='string'?sqOf(sq):sq];return p?{t:C2T[p&7],c:p&8?'b':'w'}:null};
Game.prototype.legalFrom=function(sq){sq=typeof sq==='string'?sqOf(sq):sq;return this.legal().filter(m=>m.f===sq).map(m=>({to:sqName(m.t),promo:m.p?1:0,cap:m.c?1:0}))};

/* ---------- bot ---------- */
const VAL=[0,100,320,330,500,900,0];
const PST={1:[0,0,0,0,0,0,0,0,50,50,50,50,50,50,50,50,10,10,20,30,30,20,10,10,5,5,10,25,25,10,5,5,0,0,0,20,20,0,0,0,5,-5,-10,0,0,-10,-5,5,5,10,10,-20,-20,10,10,5,0,0,0,0,0,0,0,0],
2:[-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,0,0,0,-20,-40,-30,0,10,15,15,10,0,-30,-30,5,15,20,20,15,5,-30,-30,0,15,20,20,15,0,-30,-30,5,10,15,15,10,5,-30,-40,-20,0,5,5,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50],
3:[-20,-10,-10,-10,-10,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,10,10,5,0,-10,-10,5,5,10,10,5,5,-10,-10,0,10,10,10,10,0,-10,-10,10,10,10,10,10,10,-10,-10,5,0,0,0,0,5,-10,-20,-10,-10,-10,-10,-10,-10,-20],
4:[0,0,0,0,0,0,0,0,5,10,10,10,10,10,10,5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,0,0,0,5,5,0,0,0],
5:[-20,-10,-10,-5,-5,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,5,5,5,0,-10,-5,0,5,5,5,5,0,-5,0,0,5,5,5,5,0,-5,-10,5,5,5,5,5,0,-10,-10,0,5,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20],
6:[-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-20,-30,-30,-40,-40,-30,-30,-20,-10,-20,-20,-20,-20,-20,-20,-10,20,20,0,0,0,0,20,20,20,30,10,0,0,10,30,20]};
const KEG=[-50,-40,-30,-20,-20,-30,-40,-50,-30,-20,-10,0,0,-10,-20,-30,-30,-10,20,30,30,20,-10,-30,-30,-10,30,40,40,30,-10,-30,-30,-10,30,40,40,30,-10,-30,-30,-10,20,30,30,20,-10,-30,-30,-30,0,0,0,0,-30,-30,-50,-30,-30,-30,-30,-30,-30,-50];
function evalPos(g){let sc=0,mat=0;const b=g.b;for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}const p=b[s];if(!p)continue;const t=p&7;if(t!==K&&t!==P)mat+=VAL[t]}
 const eg=mat<1300;
 for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}const p=b[s];if(!p)continue;const t=p&7,w=!(p&8),r=s>>4,f=s&7,i=w?(7-r)*8+f:r*8+f;let v=VAL[t]+(t===K&&eg?KEG[i]:PST[t][i]);sc+=w?v:-v}
 return g.turn?-sc:sc}
const MATE=30000;
function bot(g,o){o=o||{};const depth=o.depth||3,tl=o.time||1500,t0=Date.now(),end=t0+tl;let nodes=0,stop=false;
 const order=(L)=>{for(const m of L){m.s=(m.c?10*VAL[m.c&7]-VAL[g.b[m.f]&7]/10:0)+(m.p?800:0)+(m.fl&6?20:0)}L.sort((a,b)=>b.s-a.s)};
 function qs(a,b2,ply){nodes++;if((nodes&2047)===0&&Date.now()>end)stop=true;if(stop)return 0;const st=evalPos(g);if(st>=b2)return b2;if(st>a)a=st;if(ply>6)return a;const us=g.turn,L=g.gen(true);order(L);for(const m of L){g.make(m);if(g.attacked(g.ks[us?1:0],us^8)){g.undo();continue}const v=-qs(-b2,-a,ply+1);g.undo();if(stop)return 0;if(v>=b2)return b2;if(v>a)a=v}return a}
 function ab(d,a,b2,ply){nodes++;if((nodes&2047)===0&&Date.now()>end)stop=true;if(stop)return 0;
  const us=g.turn,chk=g.attacked(g.ks[us?1:0],us^8);if(chk)d++;if(d<=0)return qs(a,b2,0);
  if(g.hm>=100)return 0;
  const L=g.gen();order(L);let any=0,best=-MATE;
  for(const m of L){g.make(m);if(g.attacked(g.ks[us?1:0],us^8)){g.undo();continue}any=1;const v=-ab(d-1,-b2,-a,ply+1);g.undo();if(stop)return 0;if(v>best){best=v;if(v>a){a=v;if(a>=b2)break}}}
  if(!any)return chk?-MATE+ply:0;return best}
 const root=g.legal();if(!root.length)return null;if(root.length===1)return{m:root[0],score:0,depth:0,list:[{m:root[0],score:0}]};
 let bestList=root.map(m=>({m,score:0})),done=0;
 for(let d=1;d<=depth;d++){const cur=[];let a=-MATE-1;const L=bestList.map(x=>x.m);order(L);if(d>1){L.sort((x,y)=>(bestList.find(z=>z.m===y).score)-(bestList.find(z=>z.m===x).score))}
  for(const m of L){g.make(m);const v=-ab(d-1,-MATE-1,-(o.multi?-MATE-1:a),1);g.undo();if(stop)break;cur.push({m,score:v});if(!o.multi&&v>a)a=v}
  if(stop){break}cur.sort((x,y)=>y.score-x.score);bestList=cur;done=d;if(Math.abs(cur[0].score)>MATE-100)break;if(Date.now()>end)break}
 bestList.sort((x,y)=>y.score-x.score);return{m:bestList[0].m,score:bestList[0].score,depth:done,list:bestList}}
/* tingkat bot (perkiraan kekuatan, bukan rating resmi) */
const LV=[null,
 {n:'Bocil',elo:400,depth:1,rnd:.55,time:150},{n:'Pemula',elo:700,depth:1,rnd:.3,time:200},{n:'Santai',elo:1000,depth:2,rnd:.18,time:400},
 {n:'Biasa',elo:1300,depth:2,rnd:.06,time:600},{n:'Mahir',elo:1600,depth:3,rnd:.02,time:900},{n:'Ahli',elo:1900,depth:4,rnd:0,time:1400},
 {n:'Master',elo:2200,depth:5,rnd:0,time:2200},{n:'Grandmaster',elo:2500,depth:7,rnd:0,time:3500}];
function botMove(g,lvl,timeLeft){const c=LV[lvl]||LV[3];let tl=c.time;if(timeLeft!=null)tl=Math.min(tl,Math.max(80,timeLeft/25));
 if(c.rnd&&Math.random()<c.rnd){const L=g.legal();if(L.length){const caps=L.filter(m=>m.c);const pool=Math.random()<.5&&caps.length?caps:L;return pool[Math.floor(Math.random()*pool.length)]}}
 const r=bot(g,{depth:c.depth,time:tl,multi:lvl<=4});if(!r)return null;
 if(lvl<=4&&r.list.length>1){const top=r.list.slice(0,lvl<=2?5:3).filter(x=>r.list[0].score-x.score<(lvl<=2?150:60));return top[Math.floor(Math.random()*top.length)].m}
 return r.m}
/* analisis (pelatih): kembalikan 3 langkah terbaik */
function analyse(g,depth,time){const r=bot(g,{depth:depth||3,time:time||900,multi:true});return r?r.list.slice(0,5):[]}
root.Chess={Game,sqName,sqOf,START,botMove,analyse,evalPos,LV,VAL,C2T,T2C,MATE};
})(typeof self!=='undefined'?self:globalThis);

/* ===== CATUR ZENIXORA (server) ===== */
const CHC=new Map(),CHQ=[],CHR=new Map(),CHCAT=['bl','bz','rp'];
const chsOnl=id=>{for(const c of clients)if(c.r==='chs'&&c.u.id===id)return true;return false};
const castC=(ids,o)=>{const t=JSON.stringify(o);clients.forEach(c=>{if((c.r==='chs'||(c.r==='zik'&&o.t==='zcx'))&&ids.includes(c.u.id))try{wsend(c,o)}catch{}})};
const chsU=u=>(u.chs||={r:[1200,1200,1200],g:[0,0,0],w:0,l:0,d:0,bot:{}});
const chsCat=m=>m<3?0:m<=8?1:2;
const chsTC=s=>{const m=/^(\d{1,2})\+(\d{1,2})$/.exec(String(s||''));if(!m)return null;const a=+m[1],i=+m[2];if(!a||a>60||i>60)return null;return{m:a,i}};
const chsPub=(p,cat)=>{const s=chsU(p);return{id:p.id,name:p.name,av:p.avatar?(p.avt||1):0,r:s.r[cat==null?1:cat],pv:s.g[cat==null?1:cat]<20?1:0}};
function chsNew(a,b,tcs,rated,col){const tc=chsTC(tcs);if(!tc)return null;let w=a,bl=b;if(col==='b'||(col!=='w'&&Math.random()<.5)){w=b;bl=a}
 const id='C'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),now=Date.now(),cat=chsCat(tc.m);
 const g={id,w:w.id,b:bl.id,tcs,tc,cat,rated:rated?1:0,G:new Chess.Game(),uci:[],sans:[],t:[tc.m*6e4,tc.m*6e4],lt:now,ab:now+30000,over:0,res:'',why:'',draw:null,rm:{},ver:0,t0:now,d:null,rr:[chsU(w).r[cat],chsU(bl).r[cat]]};
 CHC.set(id,g);return g}
const chsState=(g,uid)=>{const W=db.users[g.w],Bk=db.users[g.b],now=Date.now();return{id:g.id,w:W?chsPub(W,g.cat):{id:g.w,name:'?'},b:Bk?chsPub(Bk,g.cat):{id:g.b,name:'?'},tc:g.tcs,cat:g.cat,rated:g.rated,mv:g.uci,sans:g.sans,t:g.t,turn:g.G.turn?1:0,lt:g.lt,now,over:g.over,res:g.res,why:g.why,draw:g.draw,ply:g.uci.length,ab:g.uci.length<2?g.ab:0,you:uid===g.w?0:uid===g.b?1:-1,d:g.d,ver:g.ver,rr:g.rr,fen:g.G.fen()}};
const chsAct=uid=>{for(const g of CHC.values())if(!g.over&&(g.w===uid||g.b===uid))return g;return null};
function chsEnd(g,res,why){if(g.over)return;g.over=1;g.res=res;g.why=why;g.ver++;
 const W=db.users[g.w],Bk=db.users[g.b];
 if(g.rated&&g.uci.length>=2&&W&&Bk&&why!=='abort'){const sw=res==='1-0'?1:res==='0-1'?0:.5,rw=chsU(W).r[g.cat],rb=chsU(Bk).r[g.cat],ew=1/(1+Math.pow(10,(rb-rw)/400)),K=p=>chsU(p).g[g.cat]<20?40:chsU(p).r[g.cat]>=2400?16:24;
  const dw=Math.round(K(W)*(sw-ew)),db2=Math.round(K(Bk)*((1-sw)-(1-ew)));W.chs.r[g.cat]=Math.max(100,rw+dw);Bk.chs.r[g.cat]=Math.max(100,rb+db2);W.chs.g[g.cat]++;Bk.chs.g[g.cat]++;g.d=[dw,db2];
  const pk=(p)=>{p.chs.pk=Math.max(p.chs.pk||0,...p.chs.r)};pk(W);pk(Bk)}
 if(W&&Bk&&why!=='abort'&&g.uci.length>=2){const up=(p,s)=>{const c=chsU(p);if(s===1)c.w++;else if(s===0)c.l++;else c.d++};const sw=res==='1-0'?1:res==='0-1'?0:.5;up(W,sw);up(Bk,1-sw)}
 db.chh||=[];db.chh.push({id:g.id,t:Date.now(),w:g.w,b:g.b,tc:g.tcs,res,why,r:g.rated,mv:g.sans.slice(0,300),d:g.d});if(db.chh.length>300)db.chh.shift();sv();
 castC([g.w,g.b],{t:'ce',id:g.id,res,why,d:g.d,r:[W?W.chs.r[g.cat]:0,Bk?Bk.chs.r[g.cat]:0]});
 setTimeout(()=>CHC.delete(g.id),30*60*1000)}
function chsClock(g,now){if(g.uci.length>=2){const i=g.G.turn?1:0;g.t[i]-=now-g.lt}g.lt=now}
const chsFlagWin=(g,loser)=>{const win=loser===0?1:0;const G=g.G;let ins=true;const own=[];for(let s=0;s<128;s++){if(s&0x88){s+=7;continue}const p=G.b[s];if(p&&(p>>3)===win&&(p&7)!==6)own.push(p&7)}if(own.some(t=>t===1||t===4||t===5)||own.length>1)ins=false;return ins?['1/2-1/2','material']:[win===0?'1-0':'0-1','waktu']};
setInterval(()=>{const now=Date.now();for(const g of CHC.values()){if(g.over)continue;
 if(g.uci.length<2){if(now>g.ab)chsEnd(g,'*','abort');continue}
 const i=g.G.turn?1:0;if(g.t[i]-(now-g.lt)<=0){g.t[i]=0;const [r,w]=chsFlagWin(g,i);chsEnd(g,r,w)}}
 for(const [k,r] of CHR)if(now-r.t>6e5)CHR.delete(k);
 for(let i=CHQ.length-1;i>=0;i--){const e=CHQ[i];if(now-e.t>120000){CHQ.splice(i,1);castC([e.uid],{t:'cq',x:1})}}
 chsPair()},2000);
function chsPair(){const now=Date.now();for(let i=0;i<CHQ.length;i++){const a=CHQ[i];for(let j=i+1;j<CHQ.length;j++){const b=CHQ[j];if(a.tc!==b.tc||a.rated!==b.rated||a.uid===b.uid)continue;const ua=db.users[a.uid],ub=db.users[b.uid];if(!ua||!ub)continue;const cat=chsCat(chsTC(a.tc).m),w=Math.max(150+40*((now-a.t)/1e3),150+40*((now-b.t)/1e3)),diff=Math.abs(chsU(ua).r[cat]-chsU(ub).r[cat]);if(diff>w&&!(now-a.t>25000&&now-b.t>25000))continue;
  CHQ.splice(j,1);CHQ.splice(i,1);const g=chsNew(ua,ub,a.tc,a.rated);if(g)castC([g.w,g.b],{t:'cg',id:g.id});return chsPair()}}}
function chsRoute(r,u,m,b,S,P){const a=S[2],now=Date.now(),me=chsU(u);
 if(m==='GET'&&a==='me'){const ag=chsAct(u.id);let on=0;clients.forEach(c=>{if(c.r==='chs')on++});return J(r,200,{id:u.id,name:u.name,s:me,ag:ag?ag.id:null,on,q:CHQ.some(e=>e.uid===u.id)?1:0})}
 if(m==='GET'&&a==='lb'){const c=Math.max(0,Math.min(2,+(P&&P.get?P.get('c'):0)||0));return J(r,200,chsLB(c,u))}
 if(m==='GET'&&a==='hist'){const out=(db.chh||[]).filter(x=>x.w===u.id||x.b===u.id).slice(-40).reverse().map(x=>{const o=db.users[x.w===u.id?x.b:x.w];return{id:x.id,t:x.t,tc:x.tc,res:x.res,why:x.why,w:x.w===u.id?1:0,opp:o?{id:o.id,name:o.name,av:o.avatar?(o.avt||1):0}:{name:'?'},r:x.r,d:x.d?x.d[x.w===u.id?0:1]:0,n:x.mv.length}});return J(r,200,{h:out})}
 if(m==='GET'&&a==='rep'){const x=(db.chh||[]).find(z=>z.id===S[3]&&(z.w===u.id||z.b===u.id));return x?J(r,200,x):ER(r,404,'Partai tidak ditemukan')}
 if(m==='POST'&&a==='botres'){const lv=Math.max(1,Math.min(8,+b.lv|0)),s=b.s==='w'?'w':b.s==='l'?'l':'d';const o=me.bot[lv]||={w:0,l:0,d:0};o[s]++;sv();return J(r,200,{ok:1})}
 if(m==='POST'&&a==='q'){const tc=chsTC(b.tc);if(!tc)return ER(r,400,'Waktu tidak valid');if(chsAct(u.id))return ER(r,409,'Kamu masih punya partai berjalan');const i=CHQ.findIndex(e=>e.uid===u.id);if(i>=0)CHQ.splice(i,1);CHQ.push({uid:u.id,tc:b.tc,rated:b.rated===0?0:1,t:now});chsPair();const g=chsAct(u.id);return J(r,200,{q:1,g:g?g.id:null})}
 if(m==='POST'&&a==='qx'){const i=CHQ.findIndex(e=>e.uid===u.id);if(i>=0)CHQ.splice(i,1);return J(r,200,{ok:1})}
 if(m==='POST'&&a==='room'){const tc=chsTC(b.tc);if(!tc)return ER(r,400,'Waktu tidak valid');if(chsAct(u.id))return ER(r,409,'Kamu masih punya partai berjalan');for(const [k,v] of CHR)if(v.uid===u.id)CHR.delete(k);let code;do{code=Math.random().toString(36).slice(2,7).toUpperCase()}while(CHR.has(code));CHR.set(code,{uid:u.id,tc:b.tc,rated:b.rated?1:0,col:['w','b'].includes(b.col)?b.col:'r',t:now});return J(r,200,{code})}
 if(m==='POST'&&a==='inv'){const o=db.users[String(S[3])];if(!o||!u.fr.includes(o.id))return ER(r,404,'Teman tidak ditemukan');const tc=chsTC(b.tc);if(!tc)return ER(r,400,'Waktu tidak valid');if(chsAct(u.id))return ER(r,409,'Kamu masih punya partai berjalan');for(const [k,v] of CHR)if(v.uid===u.id)CHR.delete(k);let code;do{code=Math.random().toString(36).slice(2,7).toUpperCase()}while(CHR.has(code));CHR.set(code,{uid:u.id,tc:b.tc,rated:b.rated?1:0,col:['w','b'].includes(b.col)?b.col:'r',t:now,to:o.id});castC([o.id],{t:'zcx',code,from:u.id,name:u.name,tc:b.tc});return J(r,200,{code,on:chsOnl(o.id)||zOnl(o.id)?1:0})}
 if(m==='POST'&&a==='join'){const code=String(b.code||'').trim().toUpperCase(),rm=CHR.get(code);if(!rm)return ER(r,404,'Kode tidak ditemukan atau sudah kedaluwarsa');if(rm.uid===u.id)return ER(r,400,'Itu kodemu sendiri. Berikan ke temanmu');if(rm.to&&rm.to!==u.id)return ER(r,403,'Ajakan ini untuk orang lain');const o=db.users[rm.uid];if(!o)return ER(r,404,'Pembuat kode tidak ada');if(chsAct(u.id)||chsAct(o.id))return ER(r,409,'Salah satu pemain masih punya partai berjalan');CHR.delete(code);const col=rm.col==='w'?'w':rm.col==='b'?'b':'r';const g=chsNew(o,u,rm.tc,rm.rated,col);if(!g)return ER(r,400,'Waktu tidak valid');castC([g.w,g.b],{t:'cg',id:g.id});return J(r,200,{g:g.id})}
 if(a==='g'){const g=CHC.get(S[3]);if(!g)return ER(r,404,'Partai tidak ditemukan atau sudah lama selesai');if(g.w!==u.id&&g.b!==u.id)return ER(r,403,'Bukan partaimu');const act=S[4];
  if(m==='GET'&&!act)return J(r,200,chsState(g,u.id));
  const col=u.id===g.w?0:1,opp=col?g.w:g.b;
  if(m==='POST'&&act==='mv'){if(g.over)return ER(r,409,'Partai sudah selesai');if((g.G.turn?1:0)!==col)return ER(r,409,'Bukan giliranmu');const us=String(b.u||'');if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(us))return ER(r,400,'Langkah tidak valid');
   chsClock(g,now);if(g.uci.length>=2&&g.t[col]<=0){g.t[col]=0;const [rs,w]=chsFlagWin(g,col);chsEnd(g,rs,w);return J(r,200,chsState(g,u.id))}
   const mv=g.G.move({f:us.slice(0,2),t:us.slice(2,4),p:us[4]||0});if(!mv){g.lt=now;return ER(r,400,'Langkah ilegal')}
   if(g.uci.length>=2)g.t[col]+=g.tc.i*1000;g.uci.push(mv.uci);g.sans.push(mv.san);g.draw=null;g.ver++;g.ab=now+30000;
   const st=g.G.status();if(st.over){chsEnd(g,st.res,st.why)}else castC([opp],{t:'cm',id:g.id,uci:mv.uci,san:mv.san,tt:g.t,ver:g.ver,lt:now,now});
   return J(r,200,chsState(g,u.id))}
  if(m==='POST'&&act==='act'){const x=b.a;
   if(g.over){if(x==='rematch'){const og=db.users[opp];if(!og)return ER(r,404,'Lawan tidak ada');g.rm[u.id]=1;if(g.rm[opp]){if(chsAct(u.id)||chsAct(opp))return J(r,200,{ok:1});const n=chsNew(db.users[g.b],db.users[g.w],g.tcs,g.rated,'w');castC([n.w,n.b],{t:'cg',id:n.id});return J(r,200,{g:n.id})}castC([opp],{t:'cr',id:g.id,name:u.name});return J(r,200,{ok:1,w:1})}return ER(r,409,'Partai sudah selesai')}
   if(x==='resign'){chsEnd(g,col?'1-0':'0-1','menyerah');return J(r,200,chsState(g,u.id))}
   if(x==='abort'){if(g.uci.length>=2)return ER(r,400,'Terlalu terlambat untuk membatalkan');chsEnd(g,'*','abort');return J(r,200,chsState(g,u.id))}
   if(x==='draw'){if(g.uci.length<2)return ER(r,400,'Tawaran remis baru bisa setelah 2 langkah');if(g.draw===u.id)return J(r,200,{ok:1});if(g.draw===opp){chsEnd(g,'1/2-1/2','sepakat');return J(r,200,chsState(g,u.id))}g.draw=u.id;g.ver++;castC([opp],{t:'cd',id:g.id,by:u.id});return J(r,200,{ok:1})}
   if(x==='accept'){if(g.draw===opp){chsEnd(g,'1/2-1/2','sepakat');return J(r,200,chsState(g,u.id))}return ER(r,400,'Tidak ada tawaran remis')}
   if(x==='decline'){if(g.draw===opp){g.draw=null;g.ver++;castC([opp],{t:'cd',id:g.id,by:null,no:1})}return J(r,200,{ok:1})}
   if(x==='msg'){const MS=['Semoga beruntung!','Permainan bagus!','Langkah bagus!','Wah, hampir saja!','Sebentar ya','Terima kasih!','Ayo main lagi?','Hati-hati!'];const i=+b.i;if(!(i>=0&&i<MS.length))return ER(r,400,'Pesan tidak valid');const q=(zRL.get('x'+u.id)||[]).filter(t=>now-t<10000);if(q.length>=4)return ER(r,429,'Terlalu cepat');q.push(now);zRL.set('x'+u.id,q);castC([opp],{t:'cx',id:g.id,i,name:u.name});return J(r,200,{ok:1})}
   return ER(r,400,'Aksi tidak dikenal')}}
 return ER(r,404,'Tidak ditemukan')}
function chsLB(c,u){const rows=[];for(const p of Object.values(db.users)){const s=p.chs;if(!s||!s.g[c])continue;rows.push({id:p.id,name:p.name,av:p.avatar?(p.avt||1):0,r:s.r[c],g:s.g[c],w:s.w,l:s.l,d:s.d})}
 rows.sort((a,b)=>b.r-a.r||b.g-a.g);const i=rows.findIndex(x=>x.id===u.id);return{c,top:rows.slice(0,50),me:i>=0?{rank:i+1,...rows[i]}:null,n:rows.length}}
/* ===== /CATUR ===== */

srv.on('upgrade',(q,sock)=>{
 const U=new URL(q.url,'http://x'),k=db.tok[U.searchParams.get('t')],u=k&&db.users[k.id];
 if(U.pathname!=='/ws'||!u||k.ep!==u.ep||!q.headers['sec-websocket-key']){sock.destroy();return}
 sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+cr.createHash('sha1').update(q.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
 try{sock.setNoDelay(true)}catch{}
 const rr=U.searchParams.get('r'),c={sock,u,r:rr};
 if(rr==='live'){c.host=U.searchParams.get('host')==='1'&&isRoot(u)&&!!live&&live.host===u.id;c.snap=U.searchParams.get('snap')==='1'}
 clients.add(c);if(c.r==='com'){if(!u.tos){u.tos=1;sv();say('👋 Selamat datang '+u.name+' di Komunitas ZENIXORA Live Chat!\n\n'+TOS)}wsend(c,{t:'tos',b:TOS})}
 if(c.r==='zik')zJoin(c);
 if(c.r==='live')liveJoin(c);
 if(c.r==='game')gmJoin(c);
 if(c.r==='ont')otJoin(c);
 let buf=Buffer.alloc(0),frag=null;const LIM=c.host?32e5:4e6;
 sock.on('data',d=>{try{buf=Buffer.concat([buf,d]);while(buf.length>=2){
  const fin=buf[0]&128;let op=buf[0]&15,o=buf[1]&127,off=2;if(o===126){if(buf.length<4)break;o=buf.readUInt16BE(2);off=4}else if(o===127){if(buf.length<10)break;o=buf.readUInt32BE(6);off=10}
  if(o>LIM){wsend(c,{t:'warn',b:'File terlalu besar'});sock.destroy();return}const msk=buf[1]&128?buf.slice(off,off+4):null;if(msk)off+=4;if(buf.length<off+o)break;
  let pl=buf.slice(off,off+o);buf=buf.slice(off+o);if(msk)for(let i=0;i<pl.length;i++)pl[i]^=msk[i&3];
  if(op===0){if(!frag)continue;frag.p.push(pl);frag.n+=pl.length;if(frag.n>LIM){sock.destroy();return}if(!fin)continue;pl=Buffer.concat(frag.p);op=frag.op;frag=null}
  else if((op===1||op===2)&&!fin){frag={op,p:[pl],n:pl.length};continue}
  if(op===8){sock.end();return}
  if(op===9){try{sock.write(frame(pl,0x8A))}catch{}continue}
  if(op===1&&c.r==='com'){try{const m=JSON.parse(pl.toString());if(!valid(m.k,m.b,m.n)){wsend(c,{t:'warn',b:why(m.k,m.b,m.n)});continue}const e=postCom(u,m.k,m.b,m.n);if(e)wsend(c,{t:'warn',b:e})}catch{}}
  else if(op===1&&c.r==='live'){try{liveText(c,JSON.parse(pl.toString()))}catch{}}
  else if(op===1&&c.r==='game'){try{gmMsg(c,JSON.parse(pl.toString()))}catch{}}
  else if(op===1&&c.r==='ont'){try{otMsg(c,JSON.parse(pl.toString()))}catch{}}
  else if(op===2&&c.r==='live'&&c.host)hostBin(pl)}}catch(e){console.error('ws',e.message)}});
 const gone=()=>{if(clients.delete(c)){if(c.r==='live')liveLeft(c);if(c.r==='game')gmLeft(c);if(c.r==='ont')otLeft(c);if(c.r==='zik')zLeft(c)}};sock.on('close',gone);sock.on('error',gone)});
setInterval(()=>clients.forEach(c=>{try{c.sock.write(Buffer.from([0x89,0]))}catch{}}),25000);
/* reset chat komunitas tiap 2 jam sekali (batas genap WIB: 00.00, 02.00, ...). Hanya komunitas; akun, chat pribadi, dan pengaturan tidak disentuh */
const wib=()=>String(Math.floor((Date.now()+7*36e5)/72e5));
function reset(){const d=wib();if(db.cday===d)return;const first=!db.cday;db.cday=d;if(first){sv();return}db.com=[];sv();cast({t:'clear',day:d});say('🧹 Chat komunitas sudah direset otomatis (tiap 2 jam sekali) supaya server tetap ringan.')}
reset();setInterval(reset,30000);
/* status otomatis hilang setelah 24 jam, dibuang dari penyimpanan supaya tidak menumpuk */
function purgeStat(){let ch=0;for(const k in db.users){const s=db.users[k].stat;if(s&&Date.now()-s.t>864e5){db.users[k].stat=null;ch=1}}if(ch)sv()}
purgeStat();setInterval(purgeStat,6e5);
const ok=(s,n)=>typeof s==='string'&&s.length<=n;
const KINDS={text:1e3,stk:3e5,img:12e5,vid:28e5,file:205e4,aud:3e6},AUDM=4e5,DURL=/^data:[a-z]+\/[\w.+-]+(;[\w=.-]+)*;base64,[A-Za-z0-9+\/=]+$/;
const why=(k,b,n)=>!KINDS[k]?'Jenis pesan tidak dikenal':!b?'Pesan kosong':!ok(b,KINDS[k])?'Ukuran terlalu besar (maks '+(KINDS[k]/1e6*.75).toFixed(1)+' MB)':k!=='text'&&!DURL.test(b)?'Format file tidak valid':(k==='img'||k==='stk')&&!b.startsWith('data:image/')?'File bukan gambar':k==='vid'&&!b.startsWith('data:video/')?'File bukan video':k==='aud'&&!b.startsWith('data:audio/')?'Bukan rekaman suara':/\.(exe|apk|bat|cmd|js|vbs|scr|msi|jar|sh)$/i.test(n||'')?'Jenis file ini diblokir':'Pesan tidak valid';
const valid=(k,b,n)=>KINDS[k]&&b&&ok(b,KINDS[k])&&(k==='text'||DURL.test(b)&&(k==='file'||b.startsWith(k==='vid'?'data:video/':k==='aud'?'data:audio/':'data:image/')))&&(n==null||ok(n,120))&&!/\.(exe|apk|bat|cmd|js|vbs|scr|msi|jar|sh)$/i.test(n||'');
const capMedia=L=>{let m=L.filter(x=>MK.includes(x.k)),tot=m.reduce((a,x)=>a+(x.b?x.b.length:0),0);while(m.length>30||(tot>25e6&&m.length>1)){tot-=m[0].b?m[0].b.length:0;L.splice(L.indexOf(m[0]),1);m.shift()}};
function redeemCode(u,raw){
 const n=Date.now();u.ra=(u.ra||[]).filter(t=>n-t<6e5);if(u.ra.length>=15)return[429,{e:'Terlalu banyak percobaan, tunggu beberapa menit'}];u.ra.push(n);
 const code=String(raw||'').trim();if(code.length<4||code.length>120)return[400,{e:'Kode tidak valid'}];
 const up=code.toUpperCase(),done=(o)=>{sv();return[200,{ok:1,bal:bal(u),tx:u.stx||[],...o}]};
 const hv=sha('astra-saldo-v1|'+up);
 if(VIPH.has(hv)){const o=db.vip[hv];if(o&&o!==u.id&&db.users[o])return[409,{e:'Kode ini sudah dipakai akun lain'}];
  if(!o||!db.users[o]){db.vip[hv]=u.id;credit(u,200000,'Redeem kode Owner')}
  if(u.adm!=='root')u.adm='vip';return done({kind:'owner',unlimited:1,adm:u.adm})}
 const sc=SCODES[hv];if(sc){if(db.used[hv])return[409,{e:'Kode redeem saldo Zenixora ini telah dipakai dan tidak bisa dipakai lagi.'}];db.used[hv]=u.id;credit(u,sc.a,'Redeem kode saldo');return done({kind:'saldo',amount:sc.a})}
 const hp=sha('astra-v1|'+up),pid=CODES[hp];if(pid){if(db.used[hp])return[409,{e:'Kode ini sudah dipakai.'}];db.used[hp]=u.id;setPl(u,pid,(PTAB[pid]||{}).d||30,true);return done({kind:'plan',plan:pid,days:null})}
 const c=db.codes[nc(code)];if(!c)return[400,{e:'Kode tidak valid.'}];
 if(c.used)return[409,{e:'Kode ini sudah dipakai dan tidak bisa dipakai lagi.'}];
 if(c.exp&&c.exp<n)return[410,{e:'Kode ini sudah kedaluwarsa.'}];
 c.used={u:u.id,t:n};
 if(c.t==='saldo'){credit(u,c.a,'Redeem kode saldo');return done({kind:'saldo',amount:c.a})}
 setPl(u,c.plan,c.days==null?((PTAB[c.plan]||{}).d||30):c.days,true);return done({kind:'plan',plan:c.plan,days:c.days})}
/* ===== TTS EasyVoice (kunci hanya dari env EASYVOICE_API_KEY) ===== */
const ttsHit={};
async function ttsRoute(r,u,b){
 const key=process.env.EASYVOICE_API_KEY;if(!key)return ER(r,503,'Suara server belum diatur (EASYVOICE_API_KEY)');
 if(typeof fetch!=='function')return ER(r,503,'Versi Node server terlalu lama untuk TTS');
 const n=Date.now(),a=(ttsHit[u.id]||[]).filter(t=>n-t<6e4);if(a.length>=12)return ER(r,429,'Terlalu banyak permintaan suara, tunggu sebentar');a.push(n);ttsHit[u.id]=a;
 const text=String(b.text||'').replace(/\s+/g,' ').trim().slice(0,+process.env.TTS_MAX_CHARS||700);if(!text)return ER(r,400,'Teks kosong');
 const fem=/^(f|female|cewek|perempuan|wanita)/i.test(String(b.gender||'')),
  want=fem?(process.env.EASYVOICE_VOICE_F||'id_f1'):(process.env.EASYVOICE_VOICE_M||'id_m1'),
  alt=fem?(process.env.EASYVOICE_FALLBACK_F||'af_heart'):(process.env.EASYVOICE_FALLBACK_M||'am_adam'),
  url=process.env.EASYVOICE_URL||'https://easyvoice.ae/api/v1/audio/speech';
 const call=async v=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),20000);try{return await fetch(url,{method:'POST',headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'kokoro-82m',input:text,voice:v,response_format:'mp3'}),signal:c.signal})}finally{clearTimeout(t)}};
 try{let v=want,x=await call(v);
  if(!x.ok&&[400,403,404,422].includes(x.status)&&alt&&alt!==want){v=alt;x=await call(v)}
  if(!x.ok){const e=await x.text().catch(()=>'');console.error('tts',x.status,e.slice(0,200));return ER(r,x.status===429?429:502,x.status===429?'Batas suara EasyVoice tercapai':'Layanan suara menolak permintaan ('+x.status+')')}
  const buf=Buffer.from(await x.arrayBuffer());
  r.writeHead(200,{'content-type':'audio/mpeg','content-length':buf.length,'cache-control':'no-store','x-voice':v,'access-control-allow-origin':'*','access-control-expose-headers':'x-voice'});r.end(buf)
 }catch(e){console.error('tts',e.message);return ER(r,502,'Layanan suara tidak terjangkau')}}
function h(q,r,b){
 const[p,qs]=q.url.split('?'),P=new URLSearchParams(qs||''),S=p.split('/').filter(Boolean),c=S[1],m=q.method;
 if(S[0]!=='api')return ER(r,404,'Tidak ditemukan');
 if(c==='ping')return J(r,200,{ok:1,v:11});
 /* ===== rute login tanpa token: passkey, kode QR ===== */
 if(c==='passkey'&&S[2]==='login'&&m==='POST'){const sf=SECF();if(!sf.pk)return ER(r,403,'Login passkey sedang dimatikan Owner');const rp=rpOf(q);
  if(S[3]==='begin'){const em=String(b.email||'').trim().toLowerCase(),tu=db.users[db.mail[em]],al=tu&&tu.pk?tu.pk.map(x=>x.id):[];return J(r,200,{ch:pkChal('webauthn.get',''),rp,allow:al})}
  if(S[3]==='finish'){const ip=ipOf(q);hits['p'+ip]=(hits['p'+ip]||0)+1;if(hits['p'+ip]>20)return ER(r,429,'Terlalu banyak percobaan, tunggu semenit');
   try{const id=String(b.id||''),uid=db.pki&&db.pki[id],u=db.users[uid],pk=u&&(u.pk||[]).find(x=>x.id===id);if(!pk)throw new Error('Passkey ini tidak terdaftar di server');
    const rs=b.response||{},cl=pkClient(rs.clientDataJSON,'webauthn.get',rp),ad=unb64u(rs.authenticatorData),a=pkAuth(ad);if(!a.rp.equals(s256(rp)))throw new Error('Passkey bukan untuk situs ini');if(!(a.fl&1))throw new Error('Passkey tidak mengonfirmasi kehadiranmu');
    if(!pkVerify(pk,Buffer.concat([ad,s256(cl.raw)]),unb64u(rs.signature)))throw new Error('Tanda tangan passkey tidak valid');
    if((a.cnt||pk.cnt)&&a.cnt<=pk.cnt)throw new Error('Passkey ditolak (penghitung mundur, kemungkinan duplikat)');pk.cnt=a.cnt;pk.last=Date.now();const t=mkTok(u,q,'passkey');sv();return J(r,200,{token:t,user:me(u),data:dat(u)})}
   catch(e){return ER(r,401,e.message||'Login passkey gagal')}}}
 if(c==='qrlogin'&&S[2]==='use'&&m==='POST'){const sf=SECF();if(!sf.qr)return ER(r,403,'Login dengan QR/kode sedang dimatikan Owner');const ip=ipOf(q);hits['q'+ip]=(hits['q'+ip]||0)+1;if(hits['q'+ip]>10)return ER(r,429,'Terlalu banyak percobaan, tunggu semenit');
  const code=qNorm(b.code);if(code.length!==12)return ER(r,400,'Kode harus 12 karakter (contoh ABCD-EFGH-JKMN)');const h=qHash(code),e=(db.qc||{})[h];if(!e||e.exp<Date.now())return ER(r,401,'Kode salah atau sudah kedaluwarsa');const u=db.users[e.id];if(!u)return ER(r,401,'Akun tidak ditemukan');
  delete db.qc[h];const t=mkTok(u,q,'qr');sv();return J(r,200,{token:t,user:me(u),data:dat(u)})}
 if(c==='gconfig'&&m==='GET'){const g=X14().g;return J(r,200,{on:!!(g.on&&g.cid),cid:g.on?g.cid:''})}
 if(c==='glogin'&&m==='POST'){const ip=ipOf(q);hits['g'+ip]=(hits['g'+ip]||0)+1;if(hits['g'+ip]>15)return ER(r,429,'Terlalu banyak percobaan, tunggu semenit');
  return gVerify(b.credential).then(o=>{const em=String(o.email).toLowerCase();let u=db.users[db.mail[em]],nw=false;
   if(!u){if(db.regClosed)return ER(r,403,'Pendaftaran akun baru sedang ditutup oleh Owner');if(Object.keys(db.users).length>=MAXU)return ER(r,503,'Server penuh, pendaftaran ditutup sementara');
    const salt=cr.randomBytes(16).toString('hex');u=db.users[db.next]={id:String(db.next),email:em,name:String(o.given_name||o.name||em.split('@')[0]).slice(0,24),salt,ph:ph(cr.randomBytes(24).toString('hex'),salt),avatar:'',bg:'',wall:'',fx:'',status:'',fr:[],data:{},ep:0,cr:Date.now(),gOnly:1};db.mail[em]=db.next++;nw=true}
   else if(u.g&&u.g.sub&&u.g.sub!==o.sub)return ER(r,403,'Akun Google ini tidak cocok dengan akun yang tertaut');
   u.g={sub:o.sub,t:Date.now()};const t=mkTok(u,q,'google');sv();return J(r,200,{token:t,user:me(u),data:dat(u),isNew:nw,gOnly:!!u.gOnly})}).catch(e=>ER(r,401,e.message||'Gagal verifikasi Google'))}
 if(c==='register'||c==='login'){
  const em=String(b.email||'').trim().toLowerCase(),pw=String(b.pass||'');
  if(!/^\S+@\S+\.\S+$/.test(em)||pw.length<6||pw.length>200)return ER(r,400,'Email atau password tidak valid (password minimal 6 karakter)');
  let u=db.users[db.mail[em]];
  if(c==='register'){
   if(u)return ER(r,409,'Email sudah terdaftar, silakan masuk');
   if(db.regClosed)return ER(r,403,'Pendaftaran akun baru sedang ditutup oleh Owner');
   if(Object.keys(db.users).length>=MAXU)return ER(r,503,'Server penuh, pendaftaran ditutup sementara');
   const salt=cr.randomBytes(16).toString('hex');u=db.users[db.next]={id:String(db.next),email:em,name:em.split('@')[0].slice(0,24),salt,ph:ph(pw,salt),avatar:'',bg:'',wall:'',fx:'',status:'',fr:[],data:{},ep:0,cr:Date.now()};db.mail[em]=db.next++;
  }else if(!u||ph(pw,u.salt)!==u.ph)return ER(r,401,'Email atau password salah');
  if(c==='login'&&u.t2&&u.t2.on){const otp=String(b.otp||'').replace(/\s/g,'');if(!otp)return J(r,428,{e:'Masukkan kode verifikasi 6 digit dari aplikasi authenticator (atau kode cadangan).',need2fa:1});hits['o'+u.id]=(hits['o'+u.id]||0)+1;if(hits['o'+u.id]>8)return ER(r,429,'Terlalu banyak percobaan kode, tunggu semenit');if(!(t2chk(u,otp)||t2bk(u,otp)))return ER(r,401,'Kode verifikasi salah atau sudah dipakai')}
  const t=mkTok(u,q,'password');sv();return J(r,200,{token:t,user:me(u),data:dat(u)});
 }
 if(c==='avatar'&&m==='GET'){const x=db.users[S[2]],mm=x&&x.avatar&&/^data:(image\/[\w.+-]+);base64,(.+)$/.exec(x.avatar);if(!mm)return ER(r,404,'Tidak ada foto');r.writeHead(200,{'content-type':mm[1],'cache-control':'public,max-age=86400','access-control-allow-origin':'*'});return r.end(Buffer.from(mm[2],'base64'))}

 if(c==='wallpaper'&&m==='GET')return J(r,200,{wp:wpPub(),v:db.wpv||0});

 if(c==='wpprev'&&m==='GET'){const k=db.tok[P.get('t')||''],u=k&&db.users[k.id],id=String(S[2]||'').replace(/[^\w]/g,''),pd=wpPend[id];
  if(!u||k.ep!==u.ep||!isRoot(u)||!pd||!pd.done)return ER(r,404,'Tidak ada file');let st;try{st=fs.statSync(wpTmp(id))}catch{return ER(r,404,'File belum siap')}
  const tot=st.size,H={'content-type':pd.mime,'accept-ranges':'bytes','cache-control':'no-store','access-control-allow-origin':'*'},rg=/^bytes=(\d*)-(\d*)$/.exec(q.headers.range||'');let a=0,e=tot-1,code=200;
  if(rg&&(rg[1]||rg[2])){a=rg[1]?+rg[1]:Math.max(0,tot-+rg[2]);e=rg[1]&&rg[2]?Math.min(+rg[2],tot-1):tot-1;if(a>e||a>=tot){r.writeHead(416,{'content-range':'bytes */'+tot});return r.end()}code=206;H['content-range']=`bytes ${a}-${e}/${tot}`}
  H['content-length']=e-a+1;r.writeHead(code,H);const rs=fs.createReadStream(wpTmp(id),{start:a,end:e});rs.on('error',()=>r.destroy());r.on('close',()=>rs.destroy());rs.pipe(r);return}
 if(c==='wpfile'&&m==='GET'){const fid=String(S[2]||'').replace(/[^\w]/g,''),mt=db.wpf&&db.wpf[fid];if(!mt)return ER(r,404,'Tidak ada file');let st;try{st=fs.statSync(wpPath(fid))}catch{wpEnsure(fid).catch(()=>{});return ER(r,503,'File sedang dipulihkan, coba lagi sebentar')}
  const tot=st.size,H={'content-type':mt.m,'accept-ranges':'bytes','cache-control':'public,max-age=31536000,immutable','access-control-allow-origin':'*'},rg=/^bytes=(\d*)-(\d*)$/.exec(q.headers.range||'');let a=0,e=tot-1,code=200;
  if(rg&&(rg[1]||rg[2])){a=rg[1]?+rg[1]:Math.max(0,tot-+rg[2]);e=rg[1]&&rg[2]?Math.min(+rg[2],tot-1):tot-1;if(a>e||a>=tot){r.writeHead(416,{'content-range':'bytes */'+tot});return r.end()}code=206;H['content-range']=`bytes ${a}-${e}/${tot}`}
  H['content-length']=e-a+1;r.writeHead(code,H);const rs=fs.createReadStream(wpPath(fid),{start:a,end:e});rs.on('error',()=>r.destroy());r.on('close',()=>rs.destroy());rs.pipe(r);return}
 const k=db.tok[(q.headers.authorization||'').slice(7)],u=k&&db.users[k.id];
 if(!u||k.ep!==u.ep)return ER(r,401,'Sesi habis, silakan masuk lagi');
 if(Date.now()-(k.ls||0)>6e4)k.ls=Date.now();
 if(isAB(u)&&!(c==='hb'||c==='me'||c==='ping'||c==='logoutall'||(c==='dm'&&S[2]===ownId()&&S.length<=3)))return J(r,403,{e:'Akunmu di-BAN',ab:banInfo(u)});
  seen[u.id]=Date.now();
 if(db.maint&&!isAdm(u)&&c!=='hb')return ER(r,503,'Server sedang pemeliharaan: '+db.maint);
 if(c==='pay'&&m==='GET')return J(r,200,{pay:db.pay||{}});
 /* ===== FX routes ===== */
 if(c==='daily'&&S[2]==='redeem'&&m==='POST'){const cf=dyCfg(),rd=fxCfg().rd;if(!cf.on||!rd.on)return ER(r,403,'Tebus hari bolong sedang tidak aktif');
  const d=String(b.d||''),st=dyState(u),sl=st.slots.find(x=>x.d===d);if(!sl||sl.st!=='miss')return ER(r,400,'Tanggal ini tidak bisa ditebus');
  if(bal(u)<rd.p)return ER(r,400,'Saldo tidak cukup. Tebus butuh Rp'+rd.p.toLocaleString('id-ID'));
  u.sal=bal(u)-rd.p;addTx(u,-rd.p,'Tebus hari bolong '+d,'TB'+Date.now().toString(36).toUpperCase());const cy=dyCyc(u);cy.c.push(d);u.dyc={s:cy.s,c:cy.c};fxDy(u,d,false);sv();
  return J(r,200,{ok:1,bal:bal(u),tx:u.stx,rd,...dyState(u)})}
 if(c==='fx'&&S[2]==='tour'&&m==='GET'){tourSettle();const cf=X14().t,w=fxWk(),top=tourTop(w),i=top.findIndex(x=>x.id===u.id);return J(r,200,{on:!!cf.on,prizes:cf.p,wk:w,end:Date.parse(dyAdd(w,7)+'T00:00:00Z')-7*36e5,top:top.slice(0,10).map(x=>({n:x.name,v:x.pt.v,me:x.id===u.id,cs:csView(x)||undefined})),me:i>=0?{rank:i+1,v:top[i].pt.v}:{rank:0,v:0},last:cf.last||null})}
 if(c==='fx'){const cf=fxCfg();
  if(S[2]==='me'&&m==='GET'){const sl=saleOn();return J(r,200,{mis:fxMis(u),reset:{d:toMid(),w:toMid()+Math.max(0,6-((new Date(wibDay()+'T00:00:00Z').getUTCDay()+6)%7))*864e5},ref:{code:refCode(u),n:u.rn||0,used:!!u.rb,cfg:cf.ref},badges:fxBdg(u),ttl:u.ttl||'',streak:dyStreak(u),best:dyBest(u),rd:cf.rd,sale:sl?{pct:sl.pct,end:sl.end,label:sl.label}:null,ev:fxEvI(),race:cf.race})}
  if(S[2]==='pull'&&m==='GET'){try{tourSettle()}catch(e){}const an=cf.ann&&cf.ann.until>Date.now()?{id:cf.ann.id,text:cf.ann.text}:null,inb=u.inb||[];{const nw=Date.now();for(const v of(u.vt||[]))if(v.u<=nw&&!v.nt){v.nt=1;inb.push({t:nw,x:'🔐 Brankas "'+(v.nm||'Brankas')+'" sudah jatuh tempo. Cairkan sekarang dan ambil bonusnya.'});u.inb=inb}}if(inb.length){u.inb=[];sv()}return J(r,200,{ann:an,inb,sale:saleOn()?{pct:saleOn().pct,end:saleOn().end,label:saleOn().label}:null,ev:fxEvI()})}
  if(S[2]==='ev'&&m==='POST'){const k=String(b.k);if(!['chat','bh'].includes(k))return ER(r,400,'Event tidak valid');const now=Date.now();if(now-(u._fe||0)<1500)return J(r,200,{ok:1,skip:1});u._fe=now;fxEv(u,k,1);return J(r,200,{ok:1})}
  if(S[2]==='claim'&&m==='POST'){const x=fxMis(u).find(q=>q.id===String(b.id));if(!x)return ER(r,404,'Misi tidak ada');if(x.cl)return ER(r,429,'Misi ini sudah diklaim');if(x.p<x.g)return ER(r,400,'Misi belum selesai');
   const mm=fxM(u);(x.per==='d'?mm.cd:mm.cw).push(x.id);u.fxm=(u.fxm||0)+1;let msg;
   if(x.r==='sal'){credit(u,x.a,'Misi: '+x.n,'MS'+Date.now().toString(36).toUpperCase());msg='+Rp'+x.a.toLocaleString('id-ID')+' masuk saldo'}else{gmOf(u).c+=x.a;msg='+'+x.a.toLocaleString('id-ID')+' koin Brohaven'}
   sv();return J(r,200,{ok:1,msg,bal:bal(u),tx:u.stx,gm:gmPub(u),mis:fxMis(u),badges:fxBdg(u)})}
  if(S[2]==='vch'&&m==='POST'){const k=(u._vh=(u._vh||0)+1);if(hits['v'+u.id]>8)return ER(r,429,'Terlalu sering mencoba, tunggu semenit');hits['v'+u.id]=(hits['v'+u.id]||0)+1;
   const code=String(b.code||'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,24),v=cf.vch[code];if(!v||!v.on)return ER(r,404,'Kode tidak valid');
   if(v.exp&&v.exp<Date.now())return ER(r,410,'Kode sudah kedaluwarsa');if(v.max&&(v.n||0)>=v.max)return ER(r,410,'Kuota kode habis');v.by=v.by||{};if(v.by[u.id])return ER(r,409,'Kamu sudah memakai kode ini');
   v.by[u.id]=1;v.n=(v.n||0)+1;let msg;if(v.k==='sal'){credit(u,v.a,'Voucher '+code,'VC'+Date.now().toString(36).toUpperCase());msg='+Rp'+v.a.toLocaleString('id-ID')+' masuk saldo'}else{gmOf(u).c+=v.a;msg='+'+v.a.toLocaleString('id-ID')+' koin Brohaven'}
   sv();return J(r,200,{ok:1,msg,bal:bal(u),tx:u.stx,gm:gmPub(u)})}
  if(S[2]==='ref'&&m==='POST'){const rf=cf.ref;if(!rf.on)return ER(r,403,'Program ajak teman sedang tidak aktif');if(u.rb)return ER(r,409,'Kamu sudah pernah memakai kode ajakan');
   const code=String(b.code||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12),inv=db.users[String((db.rix||{})[code])];if(!inv||inv.id===u.id)return ER(r,404,'Kode ajakan tidak ditemukan');if((inv.rn||0)>=rf.max)return ER(r,410,'Kode ini sudah mencapai batas ajakan');
   u.rb=inv.id;inv.rn=(inv.rn||0)+1;if(rf.b>0)credit(u,rf.b,'Bonus kode ajakan','RF'+Date.now().toString(36).toUpperCase());if(rf.a>0)credit(inv,rf.a,'Bonus ajak teman: '+u.name,'RF'+Date.now().toString(36).toUpperCase());sv();
   return J(r,200,{ok:1,msg:'Kode diterima! +Rp'+rf.b.toLocaleString('id-ID')+' masuk saldo',bal:bal(u),tx:u.stx})}
  if(S[2]==='title'&&m==='POST'){const id=String(b.id||'');if(!id){u.ttl='';sv();return J(r,200,{ok:1,ttl:''})}const bd=BADGES.find(x=>x[0]===id);if(!bd||!bd[3](u))return ER(r,400,'Lencana belum kamu dapatkan');u.ttl=id;sv();return J(r,200,{ok:1,ttl:id})}
  if(S[2]==='lb'&&m==='GET'){const k=['streak','coin','race'].includes(S[3])?S[3]:'streak',arr=fxLb(k),wk=fxWk(),i=arr.findIndex(x=>x.id===u.id);return J(r,200,{k,top:arr.slice(0,10).map(x=>({n:x.n,v:x.v,t:x.t,me:x.id===u.id})),me:i>=0?{rank:i+1,v:arr[i].v}:null,wk})}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='ex')return exRoute(r,u,S,m,b);
 if(c==='tts'&&m==='POST')return ttsRoute(r,u,b).catch(e=>ER(r,500,'Gagal'));
 if(c==='ai')return aiRoute(r,u,S,m,b).catch(e=>ER(r,500,e.message||'Gagal'));
 if(c==='bt')return btRoute(r,u,S,m,b).catch(e=>ER(r,500,e.message||'Gagal'));
 if(c==='ont')return otRoute(r,u,S,m,b);
 if(c==='gm'&&S[2]==='race'&&m==='POST'){const cf=fxCfg().race;if(!cf.on)return ER(r,403,'Balapan sedang ditutup');const oc=gClients().find(o=>o.u.id===u.id);if(!oc)return ER(r,400,'Masuk dulu ke Brohaven');const g=gmOf(u),now=Date.now();
  if(S[3]==='start'){if(oc.g.rm!=='w'||gDist(oc,RACE_ST[0],RACE_ST[1])>28)return ER(r,400,'Dekati garis start dulu');oc.g.rs=now;return J(r,200,{ok:1,pts:RACE_PTS})}
  if(S[3]==='finish'){const el=(now-(oc.g.rs||0))/1e3;if(!oc.g.rs||el>600)return ER(r,400,'Balapan belum dimulai');if(gDist(oc,RACE_ST[0],RACE_ST[1])>30)return ER(r,400,'Kamu belum sampai garis finis');oc.g.rs=0;
   if(el<12)return ER(r,400,'Waktu tidak masuk akal');const t=Math.round(el*10)/10,wk=fxWk();fxEv(u,'race',1);if(!g.rb||t<g.rb)g.rb=t;if(!g.rw||g.rw.w!==wk)g.rw={w:wk,t:0};if(!g.rw.t||t<g.rw.t)g.rw.t=t;
   const dk=wibDay();if(!g.rr||g.rr.d!==dk)g.rr={d:dk,n:0};let pay=0;if(t<=cf.t&&g.rr.n<5){g.rr.n++;pay=gGive(oc,cf.c,'Juara balap! '+t+' dtk')}sv();return J(r,200,{ok:1,t,best:g.rb,pay,target:cf.t,gm:gmPub(u)})}}
 if(c==='gm'){const cf=GMC();if(!cf.on&&!isRoot(u))return ER(r,403,'Brohaven sedang ditutup Owner');const g=gmOf(u),sub=S[2];
  if(sub==='world'&&m==='GET'){r.writeHead(200,{'content-type':'application/json','cache-control':'public,max-age=3600','access-control-allow-origin':'*'});return r.end(GWJ)}
  if(sub==='me'&&m==='GET')return J(r,200,{on:!!cf.on,gm:gmPub(u),pr:GPR,veh:GVEH,mul:cf.mul||1,top:gTop(cf),sal:bal(u),ev:fxEvI(),race:{pts:RACE_PTS,st:RACE_ST,cfg:fxCfg().race},mis:fxMis(u)});
  if(sub==='top'&&m==='POST'){const L=gTop(cf),i=Math.floor(+b.i),p=L[i];if(!p)return ER(r,400,'Paket tidak ada');if(bal(u)<p[1])return ER(r,400,'Saldo Zenixora tidak cukup. Butuh Rp'+p[1].toLocaleString('id-ID')+', saldomu Rp'+bal(u).toLocaleString('id-ID'));if(g.c+p[0]>1e9)return ER(r,400,'Koin terlalu banyak');const ref='GM'+Date.now().toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();u.sal=bal(u)-p[1];addTx(u,-p[1],'Top up '+p[0]+' koin Brohaven',ref);g.c+=p[0];sv();return J(r,200,{ok:1,gm:gmPub(u),sal:u.sal,bal:u.sal,tx:u.stx,add:p[0],ref})}
  if(sub==='av'&&m==='POST'){const a=b.av||{},o={};for(const k in GMX){const v=Math.floor(+a[k]);if(!(v>=0&&v<GMX[k]))return ER(r,400,'Pilihan tidak valid');if(GPR[k]&&GPR[k][v]>0&&!g.own.includes(k+v))return ER(r,403,'Item belum kamu beli');o[k]=v}g.av=o;sv();gClients().forEach(x=>x.g.known.delete(u.id));return J(r,200,{ok:1,gm:gmPub(u)})}
  if(sub==='buy'&&m==='POST'){const k=String(b.k),v=b.v;let pr,key;if(k==='veh'){if(!GVEH[v])return ER(r,400,'Kendaraan tidak ada');if(g.veh.includes(v))return ER(r,400,'Sudah kamu miliki');pr=GVEH[v].p;key=v}
   else if(GPR[k]&&Number.isInteger(+v)&&GPR[k][+v]!=null){pr=GPR[k][+v];key=k+(+v);if(g.own.includes(key)||pr===0)return ER(r,400,'Item ini gratis atau sudah kamu miliki')}else return ER(r,400,'Item tidak valid');
   if(g.c<pr)return ER(r,402,'Koin kurang '+(pr-g.c)+'. Kerja dulu di Brohaven!');g.c-=pr;if(k==='veh')g.veh.push(v);else g.own.push(key);sv();return J(r,200,{ok:1,gm:gmPub(u)})}
  if(sub==='veh'&&m==='POST'){const v=String(b.v),cc=Math.floor(+b.c);if(!g.veh.includes(v))return ER(r,403,'Kendaraan belum kamu miliki');g.vh=v;if(cc>=0&&cc<8)g.vc=cc;sv();gClients().forEach(x=>x.g.known.delete(u.id));return J(r,200,{ok:1,gm:gmPub(u)})}
  if(sub==='job'&&m==='POST'){const j=String(b.j||'');if(j&&!['kurir','polisi','pemadam'].includes(j))return ER(r,400,'Pekerjaan tidak ada');g.job=j;sv();gClients().forEach(x=>{x.g.known.delete(u.id);if(x.u.id===u.id){x.g.ord=null;if(j==='kurir'||j==='polisi')gOrder(x);else gsend(x,{t:'ord',o:null})}});return J(r,200,{ok:1,gm:gmPub(u)})}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='daily'&&m==='GET')return J(r,200,{...dyState(u),rd:fxCfg().rd,ev:fxEvI()});
 if(c==='daily'&&S[2]==='claim'&&m==='POST'){const cf=dyCfg();if(!cf.on)return ER(r,403,'Bonus harian sedang tidak aktif');const t=wibDay(),cy=dyCyc(u);if(cy.c.includes(t))return ER(r,429,'Bonus hari ini sudah diklaim. Reset tengah malam WIB');
  const i=dyDiff(cy.s,t),amt=cf.amts[i]||0,perfect=i===6&&[0,1,2,3,4,5].every(k=>cy.c.includes(dyAdd(cy.s,k)));
  if(amt>0){bal(u);u.sal=bal(u)+amt;addTx(u,amt,'Bonus login harian hari ke-'+(i+1),'DL'+Date.now().toString(36).toUpperCase())}
  cy.c.push(t);u.dyc={s:cy.s,c:cy.c};fxDy(u,t,true);u.dyl={d:t,st:cy.c.length};let pz='';
  if(i===6&&cf.prize.on){if(!perfect)pz='Hadiah GO ZENIXORA Mini hanya untuk yang login 7 hari penuh tanpa bolong. Coba lagi di putaran berikutnya!';else if(isRoot(u))pz='Premium tidak berlaku untuk Owner (sudah unlimited)';else{const ms=dyMs(cf.prize),cur=planOf(u);if(cur==='free'||!PTAB[cur])u.pl={id:'go25',exp:Date.now()+ms};else{const ex=pexpOf(u);if(ex)u.pl.exp=ex+ms}pz='Selamat! Kamu dapat '+PTAB.go25.n+' selama '+cf.prize.val+' '+cf.prize.unit;alog(u,'bonus harian','hadiah '+PTAB.go25.n+' '+cf.prize.val+' '+cf.prize.unit)}}
  sv();return J(r,200,{ok:1,add:amt,pz,bal:bal(u),tx:u.stx,pl:plInfo(u),...dyState(u)})}
 if(c==='spin'&&m==='GET')return J(r,200,{...spView(false),...spState(u),hist:spStat().log.slice(0,8)});
 if(c==='spin'&&S[2]==='go'&&m==='POST'){const cf=spCfg();if(!cf.on)return ER(r,403,'Event Spin sedang tidak aktif');const today=wibDay();
  if(u.sp===today)return ER(r,429,'Jatah spin hari ini sudah dipakai. Reset tengah malam WIB');
  const st=spStat();u.sp=today;
  let el=cf.pr.map((p,i)=>({p,i})).filter(({p})=>p.w>0&&!(p.mx&&(st.c[p.id]||0)>=p.mx)&&!(p.t==='bal'&&cf.capBal&&st.bal+p.v>cf.capBal));
  if(!el.length)el=cf.pr.map((p,i)=>({p,i})).filter(({p})=>p.t==='none');if(!el.length)el=[{p:{id:'z',t:'none',v:0},i:Math.max(0,cf.pr.findIndex(p=>p.t==='none'))}];
  const tot=el.reduce((a,x)=>a+(x.p.w||1),0);let pk=cr.randomInt(1e9)/1e9*tot,ch=el[el.length-1];for(const x of el){pk-=(x.p.w||1);if(pk<0){ch=x;break}}
  const p=ch.p,lab=spLabel(p);let msg='';
  if(p.t==='bal'){credit(u,p.v,'Hadiah Spin: '+lab,'SP'+Date.now().toString(36).toUpperCase());st.bal+=p.v;msg='Saldo '+rp0(p.v)+' masuk ke saldomu'}
  else if(p.t==='plan'){if(isRoot(u))msg='Premium tidak berlaku untuk Owner (sudah unlimited)';else{const cur=planOf(u);if(cur==='free'||!PTAB[cur]){setPl(u,'go25',p.v,false);msg=PTAB.go25.n+' gratis '+p.v+' hari'}else{const ex=pexpOf(u);if(ex){setPl(u,cur,0,false);u.pl.exp=ex+p.v*864e5}msg='Masa aktif '+PTAB[cur].n+' +'+p.v+' hari'}}}
  else if(p.t==='disc'){const ex=dcOf(u);u.dc={pct:Math.max(p.v,ex?ex.pct:0),exp:Math.max(Date.now()+cf.ttl*36e5,ex?ex.exp:0)};msg='Diskon '+u.dc.pct+' persen untuk pembelian role, berlaku '+cf.ttl+' jam'}
  else msg='Belum beruntung hari ini. Coba lagi besok!';
  u.sl={t:Date.now(),l:lab};st.n++;st.c[p.id]=(st.c[p.id]||0)+1;if(p.t!=='none')st.log.unshift({t:Date.now(),u:u.name,id:u.id,l:lab});if(st.log.length>40)st.log.length=40;
  sv();fast();return J(r,200,{ok:1,idx:ch.i,prize:{id:p.id,t:p.t,v:p.v,l:lab},msg,dc:dcOf(u),bal:bal(u),tx:u.stx||[],pl:plInfo(u),next:toMid()})}
 if(c==='hb')return J(r,200,{ok:1,rc:rcMk(u),maint:db.maint||'',pl:plInfo(u),adm:isRoot(u)?'root':u.adm||'',pr:ptab(),payv:db.payv||0,wpv:db.wpv||0,sp:spState(u),bal:bal(u),tx:u.stx||[],live:lpub()||null,gift:u.gift||null,ban:isBanned(u)?(u.bu||1):0,ab:banInfo(u)});
 if(c==='gift'&&S[2]==='ack'&&m==='POST'){u.gift=null;sv();return J(r,200,{ok:1})}
 /* ===== rute keamanan akun (butuh login) ===== */
 if(c==='security'&&m==='GET'){const cur=(q.headers.authorization||'').slice(7),ss=Object.entries(db.tok).filter(([t,k])=>k.id===u.id&&k.ep===u.ep).map(([t,k])=>({sid:s256(t).toString('hex').slice(0,12),d:k.d||'Perangkat lama',ip:maskIp(k.ip||''),m:k.m||'password',c:k.c,ls:k.ls||k.c,cur:t===cur})).sort((a,b2)=>b2.ls-a.ls).slice(0,20),now=Date.now();
  return J(r,200,{go:u.gOnly?1:0,email:u.email,pk:(u.pk||[]).map(x=>({id:x.id,n:x.n,t:x.t,last:x.last||0})),t2:!!(u.t2&&u.t2.on),bk:u.t2&&u.t2.bk?u.t2.bk.length:0,qr:Object.entries(db.qc||{}).filter(([h,e])=>e.id===u.id&&e.exp>now).map(([h,e])=>({h:h.slice(0,12),exp:e.exp,d:e.d})),ss,lg:(u.lg||[]).slice(0,12),sf:SECF(),host:rpOf(q)})}
 if(c==='passkey'&&m==='POST'){const sf=SECF();if(!sf.pk)return ER(r,403,'Passkey sedang dimatikan Owner');const rp=rpOf(q);
  if(S[2]==='reg'&&S[3]==='begin'){if((u.pk||[]).length>=8)return ER(r,400,'Maksimal 8 passkey per akun');return J(r,200,{ch:pkChal('webauthn.create',u.id),rp,uid:b64u(Buffer.from('astra:'+u.id)),email:u.email,name:u.name,ex:(u.pk||[]).map(x=>x.id)})}
  if(S[2]==='reg'&&S[3]==='finish'){try{const rs=b.response||{},cl=pkClient(rs.clientDataJSON,'webauthn.create',rp);if(cl.c.uid!==u.id)throw new Error('Tantangan bukan untuk akun ini');const att=cborDec(unb64u(rs.attestationObject)),ad=att.get('authData'),a=pkAuth(ad);if(!a.rp.equals(s256(rp)))throw new Error('Passkey bukan untuk situs ini');if(!(a.fl&1)||!a.id)throw new Error('Data passkey tidak lengkap');
    const k=pkKey(a.pk),id=b64u(a.id);if(db.pki&&db.pki[id])throw new Error('Passkey ini sudah terdaftar');db.pki=db.pki||{};(u.pk=u.pk||[]).push({id,pub:k.spki,alg:k.alg,cnt:a.cnt,n:String(b.name||'').trim().slice(0,30)||devOf(q),t:Date.now(),last:0});db.pki[id]=u.id;sv();return J(r,200,{ok:1,id})}catch(e){return ER(r,400,e.message||'Gagal menyimpan passkey')}}
  if(S[2]==='del'){const i=(u.pk||[]).findIndex(x=>x.id===String(b.id));if(i<0)return ER(r,404,'Passkey tidak ditemukan');delete db.pki[u.pk[i].id];u.pk.splice(i,1);sv();return J(r,200,{ok:1})}
  if(S[2]==='rename'){const p=(u.pk||[]).find(x=>x.id===String(b.id));if(!p)return ER(r,404,'Passkey tidak ditemukan');p.n=String(b.name||'').trim().slice(0,30)||p.n;sv();return J(r,200,{ok:1})}}
 if(c==='qrlogin'&&m==='POST'&&S[2]!=='use'){const sf=SECF();
  if(S[2]==='create'){if(!sf.qr)return ER(r,403,'Login QR sedang dimatikan Owner');hits['qc'+u.id]=(hits['qc'+u.id]||0)+1;if(hits['qc'+u.id]>10)return ER(r,429,'Terlalu sering membuat kode, tunggu semenit');db.qc=db.qc||{};const now=Date.now();for(const h in db.qc)if(db.qc[h].exp<now)delete db.qc[h];
   if(Object.values(db.qc).filter(e=>e.id===u.id).length>=5)return ER(r,400,'Maksimal 5 kode aktif. Hapus yang lama dulu');const mins=Math.max(1,Math.min(sf.maxq||1440,Math.floor(+b.mins)||10)),code=qGen(),pretty=code.replace(/(.{4})(?=.)/g,'$1-');db.qc[qHash(code)]={id:u.id,exp:now+mins*6e4,d:devOf(q)};sv();
   const proto=orgU(q)?orgU(q).protocol.replace(':',''):String(q.headers['x-forwarded-proto']||'').split(',')[0]||(rpOf(q)==='localhost'||rpOf(q)==='127.0.0.1'?'http':'https');return J(r,200,{code:pretty,url:proto+'://'+hostOf(q)+'/#qr='+code,exp:now+mins*6e4,mins})}
  if(S[2]==='revoke'){let n=0;for(const h in db.qc)if(db.qc[h].id===u.id&&(!b.h||h.startsWith(String(b.h))))delete db.qc[h],n++;sv();return J(r,200,{ok:1,n})}}
 if(c==='2fa'&&m==='POST'){
  if(S[2]==='setup'){if(u.t2&&u.t2.on)return ER(r,400,'2FA sudah aktif');const sec=b32e(cr.randomBytes(20));u.t2tmp=sec;sv();return J(r,200,{secret:sec.replace(/(.{4})/g,'$1 ').trim(),uri:'otpauth://totp/ASTRA%20AI:'+encodeURIComponent(u.email)+'?secret='+sec+'&issuer=ZENIXORA&digits=6&period=30'})}
  if(S[2]==='enable'){if(!u.t2tmp)return ER(r,400,'Mulai dari menu Aktifkan 2FA dulu');if(!t2chk(u,String(b.code||'').replace(/\s/g,''),u.t2tmp))return ER(r,401,'Kode salah, cek jam HP dan coba lagi');const codes=[];for(let i=0;i<8;i++){let s='';const rb=cr.randomBytes(10);for(let j=0;j<10;j++)s+=QA[rb[j]%QA.length];codes.push(s.slice(0,5)+'-'+s.slice(5))}
   u.t2={s:u.t2tmp,on:1,lc:Math.floor(Date.now()/3e4),bk:codes.map(x=>cr.createHash('sha256').update(x.replace('-','')).digest('hex'))};delete u.t2tmp;sv();return J(r,200,{ok:1,codes})}
  if(S[2]==='disable'){if(!(u.t2&&u.t2.on))return ER(r,400,'2FA belum aktif');if(ph(String(b.pass||''),u.salt)!==u.ph)return ER(r,403,'Password salah');const cd=String(b.code||'').replace(/\s/g,'');if(!(t2chk(u,cd)||t2bk(u,cd)))return ER(r,401,'Kode verifikasi salah');delete u.t2;sv();return J(r,200,{ok:1})}
  if(S[2]==='codes'){if(!(u.t2&&u.t2.on))return ER(r,400,'2FA belum aktif');if(!t2chk(u,String(b.code||'').replace(/\s/g,'')))return ER(r,401,'Kode verifikasi salah');const codes=[];for(let i=0;i<8;i++){let s='';const rb=cr.randomBytes(10);for(let j=0;j<10;j++)s+=QA[rb[j]%QA.length];codes.push(s.slice(0,5)+'-'+s.slice(5))}u.t2.bk=codes.map(x=>cr.createHash('sha256').update(x.replace('-','')).digest('hex'));sv();return J(r,200,{ok:1,codes})}}
 if(c==='session'&&S[2]==='revoke'&&m==='POST'){const sid=String(b.sid||'');let n=0;for(const t in db.tok){const k=db.tok[t];if(k.id===u.id&&s256(t).toString('hex').slice(0,12)===sid){if(t===(q.headers.authorization||'').slice(7))return ER(r,400,'Ini perangkat yang sedang kamu pakai. Gunakan Keluar biasa');delete db.tok[t];n++}}sv();return J(r,200,{ok:1,n})}
 if(c==='me')return J(r,200,me(u));
 /* ===== LIVE ===== */
 if(c==='live'){
  const a=S[2];
  if(a==='gifts')return J(r,200,{list:GIFTS});
  if(a==='status')return J(r,200,{live:lpub()||null});
  if(m!=='POST')return ER(r,404,'Tidak ditemukan');
  if(a==='gift'){
   if(!live)return ER(r,409,'Live sedang tidak berlangsung');
   if(u.id===live.host)return ER(r,400,'Host tidak bisa mengirim gift ke diri sendiri');
   const g=GMAP[String(b.gid)],q=Math.floor(+b.qty)||1;if(!g||q<1||q>99)return ER(r,400,'Gift tidak valid');
   const n=Date.now();u.gr=(u.gr||[]).filter(t=>n-t<1e4);if(u.gr.length>=15)return ER(r,429,'Terlalu cepat, tunggu sebentar');
   const total=g.p*q;if(total>2e7)return ER(r,400,'Maksimal Rp20.000.000 per pengiriman');
   if(bal(u)<total)return ER(r,400,'Saldo tidak cukup');
   const hh=db.users[live.host];if(!hh)return ER(r,400,'Host tidak ditemukan');
   u.gr.push(n);u.sal=bal(u)-total;addTx(u,-total,'Gift '+g.n+(q>1?' ×'+q:'')+' di live '+hh.name);
   credit(hh,total,'Gift '+g.n+(q>1?' ×'+q:'')+' dari '+u.name);live.gifts+=total;live.top[u.id]=(live.top[u.id]||0)+total;sv();
   const ev={t:'g',id:n+Math.random(),ts:n,u:{id:u.id,name:u.name,role:pub(u).role,av:pub(u).av},g,q,total};live.cmt.push(ev);if(live.cmt.length>60)live.cmt.shift();
   lcast(ev);lcast({t:'v',n:liveV().length,g:live.gifts,top:topOf(live)});
   return J(r,200,{ok:1,bal:u.sal,tx:u.stx,total})}
  if(!isRoot(u))return ER(r,403,'Hanya Owner utama yang bisa mengelola live');
  if(a==='start'){
   if(live)return ER(r,409,'Sudah ada live yang berjalan');
   const title=String(b.title||'').trim().slice(0,60)||'Live ZENIXORA';
   live={host:u.id,hn:u.name,title,t:Date.now(),kind:null,mime:'',init:null,cur:Buffer.alloc(0),head:null,jpg:null,ad:null,txt:[],fx:{theme:'neon',anim:'slide'},goal:null,pinc:null,lslow:0,lkn:0,gifts:0,top:{},peak:0,cm:true,mute:new Set(),cmt:[],lj:0,hostGone:Date.now(),snapOn:null};
   say('🔴 '+u.name+' sedang LIVE: "'+title+'". Ketuk tombol LIVE merah di atas layar atau tombol Tonton di bawah ini!');alog(u,'live mulai',title);
   return J(r,200,{ok:1,live:lpub()})}
  if(a==='stop'){endLive('Siaran selesai');alog(u,'live selesai','');return J(r,200,{ok:1})}
  if(a==='mod'){
   if(!live)return ER(r,409,'Live tidak berlangsung');const id=String(b.id),t=db.users[id];if(!t||isRoot(t))return ER(r,400,'Tidak bisa');
   if(b.act==='unmute')live.mute.delete(id);else live.mute.add(id);
   if(b.act==='kick')clients.forEach(c=>{if(c.r==='live'&&c.u.id===id){try{c.sock.end()}catch{}}});
   alog(u,'live '+b.act,t.name+' (ID '+t.id+')');return J(r,200,{ok:1})}
  return ER(r,404,'Tidak ditemukan')}
 /* ===== REDEEM (semua jenis kode diperiksa di server, sekali pakai) ===== */
 if(c==='redeem'&&m==='POST'){const [st,o]=redeemCode(u,b.code);return J(r,st,o)}
 /* ===== DOMPET ===== */
 if(c==='wallet'&&S[2]==='req'){const PR=db.preq||(db.preq={}),now=Date.now();
  for(const k in PR)if(PR[k].exp<now-864e5*7)delete PR[k];
  const view=(q,id)=>{const o=db.users[q.to]||{};return{id,to:{id:o.id,name:o.name,cs:csView(o)||undefined},amt:q.amt,note:q.note,exp:q.exp,paid:!!q.paid,expired:!q.paid&&q.exp<now,cancel:!!q.cx,mine:q.to===u.id}};
  if(!S[3]){if(m==='GET')return J(r,200,{list:Object.entries(PR).filter(([k,q])=>q.to===u.id).sort((a,b)=>b[1].t-a[1].t).slice(0,20).map(([k,q])=>view(q,k))});
   if(m==='POST'){const a=Math.floor(+b.amt),note=String(b.note||'').trim().slice(0,40);if(!(a>=1000))return ER(r,400,'Minimal tagihan Rp1.000');if(a>1e7)return ER(r,400,'Maksimal Rp10.000.000 per tagihan');if(note&&mod(note))return ER(r,403,'Catatan ditolak oleh bot keamanan');
    if(Object.values(PR).filter(q=>q.to===u.id&&!q.paid&&!q.cx&&q.exp>now).length>=10)return ER(r,429,'Maksimal 10 tagihan aktif');
    let id;do{id=cr.randomBytes(4).toString('hex').toUpperCase()}while(PR[id]);PR[id]={to:u.id,amt:a,note,t:now,exp:now+864e5,paid:0};sv();return J(r,200,{ok:1,id,exp:PR[id].exp})}}
  else{const id=String(S[3]).toUpperCase().replace(/[^A-F0-9]/g,''),q=PR[id];if(!q)return ER(r,404,'Tagihan tidak ditemukan');
   if(!S[4]&&m==='GET')return J(r,200,view(q,id));
   if(S[4]==='cancel'&&m==='POST'){if(q.to!==u.id)return ER(r,403,'Bukan tagihanmu');if(q.paid)return ER(r,409,'Tagihan sudah dibayar');q.cx=1;sv();return J(r,200,{ok:1})}
   if(S[4]==='pay'&&m==='POST'){if(q.to===u.id)return ER(r,400,'Tidak bisa membayar tagihan sendiri');if(q.paid)return ER(r,409,'Tagihan ini sudah dibayar');if(q.cx)return ER(r,410,'Tagihan dibatalkan');if(q.exp<now)return ER(r,410,'Tagihan sudah kedaluwarsa');
    const n=now;u.tr=(u.tr||[]).filter(t=>n-t<6e4);if(u.tr.length>=5)return ER(r,429,'Terlalu sering, tunggu sebentar');{const ve=vpw(u,b.vp);if(ve)return ER(r,403,ve)}
    const t=db.users[q.to];if(!t)return ER(r,404,'Penerima tidak ditemukan');if(bal(u)<q.amt)return ER(r,400,'Saldo tidak cukup');
    q.paid=n;q.by=u.id;const ref='RQ'+n.toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();u.tr.push(n);
    u.sal=bal(u)-q.amt;addTx(u,-q.amt,'Bayar tagihan '+t.name+' (ID '+t.id+')'+(q.note?' · '+q.note:''),ref);
    credit(t,q.amt,'Tagihan dibayar oleh '+u.name+' (ID '+u.id+')'+(q.note?' · '+q.note:''),ref);(t.inb=t.inb||[]).push({t:n,x:u.name+' membayar tagihanmu Rp'+q.amt.toLocaleString('id-ID')+(q.note?' ('+q.note+')':'')});sv();
    return J(r,200,{ok:1,ref,bal:u.sal,tx:u.stx,amt:q.amt,to:{id:t.id,name:t.name}})}
   return ER(r,404,'Tidak ditemukan')}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='wallet'&&S[2]==='vault'){const cf=X14().v;
  if(m==='GET')return J(r,200,{go:u.gOnly?1:0,on:!!cf.on,max:cf.max,pen:cf.pen,t:cf.t,list:vtList(u),locked:vtLocked(u),bal:bal(u),now:Date.now()});
  if(m==='POST'&&S[3]==='add'){if(!cf.on)return ER(r,403,'Brankas sedang dimatikan');if(!u.gOnly){const ve=vpw(u,b.vp);if(ve)return ER(r,403,ve)}
   const a=Math.floor(+b.amt),tr=cf.t.find(x=>x.d===+b.d);if(!tr)return ER(r,400,'Pilih durasi yang tersedia');if(!(a>=10000))return ER(r,400,'Minimal Rp10.000');if(vtLocked(u)+a>cf.max)return ER(r,400,'Batas total brankas Rp'+cf.max.toLocaleString('id-ID'));if(vtList(u).length>=10)return ER(r,400,'Maksimal 10 brankas aktif');if(bal(u)<a)return ER(r,400,'Saldo tidak cukup');
   const id='V'+Date.now().toString(36).toUpperCase()+cr.randomBytes(1).toString('hex').toUpperCase(),n=Date.now();u.sal=bal(u)-a;addTx(u,-a,'Simpan ke Brankas '+tr.d+' hari',id);vtList(u).push({id,a,d:tr.d,p:tr.p,t:n,u:n+tr.d*864e5,nm:String(b.nm||'').trim().slice(0,24)});sv();return J(r,200,{ok:1,bal:u.sal,tx:u.stx,list:u.vt})}
  if(m==='POST'&&S[3]==='take'){const i=vtList(u).findIndex(x=>x.id===String(b.id));if(i<0)return ER(r,404,'Brankas tidak ditemukan');const v=u.vt[i],n=Date.now();let get=v.a,bonus=0,pen=0;
   if(n>=v.u){bonus=Math.floor(v.a*v.p/100);get=v.a+bonus}else{pen=Math.floor(v.a*cf.pen/100);get=v.a-pen}
   u.vt.splice(i,1);credit(u,get,n>=v.u?'Brankas cair (+bonus Rp'+bonus.toLocaleString('id-ID')+')':'Brankas dibuka lebih awal (denda Rp'+pen.toLocaleString('id-ID')+')',v.id);sv();return J(r,200,{ok:1,get,bonus,pen,bal:u.sal,tx:u.stx,list:u.vt})}
  return ER(r,404,'Tidak ada')}
 if(c==='quiz'){const cf=X14().q,t=wibDay(),L=qList();let z=u.qz;if(!z||z.d!==t){const idx=L.map((_,i)=>i);for(let i=idx.length-1;i>0;i--){const j=cr.randomInt(i+1);[idx[i],idx[j]]=[idx[j],idx[i]]}z=u.qz={d:t,i:0,ok:0,seq:idx.slice(0,Math.max(1,cf.n)),paid:0}}
  const view=()=>{const done=z.i>=z.seq.length,qq=done?null:L[z.seq[z.i]];return{on:!!cf.on,n:z.seq.length,i:z.i,ok:z.ok,done,r:cf.r,b:cf.b,mult:fxEvI().mult,q:qq?{q:qq[0],o:qq[1]}:null,reset:toMid(),bal:bal(u)}};
  if(m==='GET')return J(r,200,view());
  if(m==='POST'&&S[2]==='answer'){if(!cf.on)return ER(r,403,'Kuis sedang tidak aktif');if(z.i>=z.seq.length)return ER(r,429,'Kuis hari ini sudah selesai');const now=Date.now();if(now-(u._qa||0)<700)return ER(r,429,'Jangan terlalu cepat');u._qa=now;
   const qq=L[z.seq[z.i]],pick=Math.floor(+b.a),right=pick===qq[2],mu=fxEvI().mult;let rw=0,bn=0;z.i++;if(right){z.ok++;rw=Math.floor(cf.r*mu);if(rw>0)credit(u,rw,'Kuis harian benar',''); fxPts(u,10)}
   if(z.i>=z.seq.length&&z.ok===z.seq.length&&!z.paid){z.paid=1;bn=Math.floor(cf.b*mu);if(bn>0)credit(u,bn,'Bonus kuis sempurna','');fxPts(u,20)}
   sv();return J(r,200,{right,ans:qq[2],reward:rw,bonus:bn,...view()})}
  return ER(r,404,'Tidak ada')}
 if(c==='password'&&S[2]==='init'&&m==='POST'){if(!u.gOnly)return ER(r,400,'Akun ini sudah punya password');const pw=String(b.pass||'');if(pw.length<6||pw.length>200)return ER(r,400,'Password minimal 6 karakter');u.salt=cr.randomBytes(16).toString('hex');u.ph=ph(pw,u.salt);u.gOnly=0;sv();return J(r,200,{ok:1})}
 if(c==='shop'){const S5=X15().shop,own=(u.cs&&u.cs.own)||[],eq=(u.cs&&u.cs.eq)||{};
  if(m==='GET')return J(r,200,{on:!!S5.on,items:S5.items.filter(x=>x.on).map(x=>({id:x.id,k:x.k,n:x.n,p:x.p,v:x.v,own:own.includes(x.id)})),eq,bal:bal(u)});
  if(!S5.on)return ER(r,403,'Toko sedang tutup');
  if(S[2]==='buy'&&m==='POST'){const it=csItem(String(b.id||''));if(!it||!it.on)return ER(r,404,'Item tidak ada');if(own.includes(it.id))return ER(r,409,'Item sudah kamu miliki');if(bal(u)<it.p)return ER(r,400,'Saldo tidak cukup');
   const ref='SH'+Date.now().toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();u.sal=bal(u)-it.p;addTx(u,-it.p,'Beli '+it.n,ref);u.cs=u.cs||{own:[],eq:{}};u.cs.own.push(it.id);if(!u.cs.eq[it.k])u.cs.eq[it.k]=it.id;sv();return J(r,200,{ok:1,bal:u.sal,tx:u.stx,own:u.cs.own,eq:u.cs.eq})}
  if(S[2]==='equip'&&m==='POST'){const k=String(b.k||'');if(!['frame','color','badge'].includes(k))return ER(r,400,'Jenis tidak valid');u.cs=u.cs||{own:[],eq:{}};const id=String(b.id||'');if(!id)delete u.cs.eq[k];else{const it=csItem(id);if(!it||it.k!==k||!u.cs.own.includes(id))return ER(r,403,'Kamu belum memiliki item ini');u.cs.eq[k]=id}sv();return J(r,200,{ok:1,eq:u.cs.eq})}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='box'){const B=X15().box,z=bxState(u);const st=()=>({on:!!B.on,free:Math.max(0,B.free-z.n),freeMax:B.free,cost:B.cost,paidLeft:Math.max(0,B.maxPaid-z.p),prizes:B.prizes.filter(p=>p.w>0).map(p=>({l:bxLabel(p),t:p.t})),mult:fxEvI().mult,bal:bal(u),reset:toMid()});
  if(m==='GET')return J(r,200,st());
  if(S[2]==='open'&&m==='POST'){if(!B.on)return ER(r,403,'Kotak Misteri sedang tidak aktif');let paid=0;if(z.n<B.free)z.n++;else{if(z.p>=B.maxPaid)return ER(r,429,'Batas kotak berbayar hari ini habis');if(bal(u)<B.cost)return ER(r,400,'Saldo tidak cukup');paid=1;z.p++}
   const ref='BX'+Date.now().toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();if(paid){u.sal=bal(u)-B.cost;addTx(u,-B.cost,'Kotak Misteri',ref)}
   const pz=bxRoll(u);let res={t:pz.t,l:bxLabel(pz)},got=0;
   if(pz.t==='sal'){got=Math.floor(pz.v*(paid?1:fxEvI().mult));credit(u,got,'Hadiah Kotak Misteri',ref);res.v=got;res.l='Rp'+got.toLocaleString('id-ID')}
   else if(pz.t==='pts'){fxPts(u,+pz.v);res.v=+pz.v}
   else{const own=(u.cs&&u.cs.own)||[],pool=X15().shop.items.filter(x=>x.on&&!own.includes(x.id));if(pool.length){const it=pool[cr.randomInt(pool.length)];u.cs=u.cs||{own:[],eq:{}};u.cs.own.push(it.id);if(!u.cs.eq[it.k])u.cs.eq[it.k]=it.id;res={t:'item',l:it.n,id:it.id,k:it.k,v:it.v}}else{got=2500;credit(u,got,'Kotak Misteri (semua item sudah dimiliki)',ref);res={t:'sal',v:got,l:'Rp2.500 (semua item sudah kamu miliki)'}}}
   sv();return J(r,200,{ok:1,res,paid,st:st(),tx:u.stx})}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='wallet'){
  if(S[2]==='restore'&&m==='POST'){if(!WS)return ER(r,403,'Pemulihan saldo belum aktif di server (WALLET_SECRET belum diatur)');const x=rcVer(b.rc);if(!x)return ER(r,400,'Bukti saldo tidak valid');
   if(x.e!==cr.createHash('sha256').update(String(u.email)).digest('hex').slice(0,24))return ER(r,403,'Bukti saldo ini bukan milik akunmu');
   if(x.g===epoch())return ER(r,409,'Data server masih utuh, bukti saldo tidak diperlukan');if(Date.now()-x.t>90*864e5)return ER(r,410,'Bukti saldo sudah lebih dari 90 hari');
   u.rr=u.rr||{};if((u.rr[x.g]||0)>=x.w)return ER(r,409,'Bukti saldo ini sudah pernah dipakai');
   const a=Math.max(0,Math.min(1e9,Math.floor(+x.s)));u.rr[x.g]=Math.max(1,x.w);if(a>0){const ref='RC'+Date.now().toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();credit(u,a,'Pemulihan saldo setelah server kehilangan data',ref)}sv();fast();return J(r,200,{ok:1,restored:a,bal:u.sal,tx:u.stx})}
  if(S[2]==='spend'&&m==='POST'){const a=Math.floor(+b.amount);if(!(a>0)||a>1e9)return ER(r,400,'Jumlah tidak valid');if(bal(u)<a)return ER(r,400,'Saldo tidak cukup');u.sal=bal(u)-a;addTx(u,-a,String(b.note||'Pembayaran').slice(0,60));sv();return J(r,200,{ok:1,bal:u.sal,tx:u.stx})}
  if(S[2]==='topup'&&m==='POST'){if(process.env.AUTOTOPUP!=='1')return ER(r,403,'Top up otomatis belum diaktifkan di server. Hubungi admin untuk menambah saldo.');const a=Math.floor(+b.amount);if(!(a>0)||a>1e8)return ER(r,400,'Jumlah tidak valid');credit(u,a,'Top up '+String(b.ref||'').slice(0,20));sv();return J(r,200,{ok:1,bal:u.sal,tx:u.stx})}
  if(S[2]==='buyplan'&&m==='POST'){const id=String(b.plan),pl=PTAB[id];if(!pl)return ER(r,400,'Paket tidak valid');const pe=peff(id),dc=dcOf(u),dp=dc?Math.max(0,Math.floor(pl.p*(1-dc.pct/100))):Infinity,price=Math.min(pe,dp),usedDc=!!dc&&dp<pe;
   if(bal(u)<price)return ER(r,400,'Saldo tidak cukup');const ref='PL'+Date.now().toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();
   u.sal=bal(u)-price;addTx(u,-price,'Beli '+pl.n,ref);setPl(u,id,pl.d,true);if(usedDc)u.dc=null;sv();return J(r,200,{ok:1,ref,bal:u.sal,tx:u.stx,days:pl.d,price,name:pl.n,pl:plInfo(u),dc:dcOf(u),usedDc})}
  if(S[2]==='giftrole'&&m==='POST'){
   const n=Date.now();u.tr=(u.tr||[]).filter(t=>n-t<6e4);if(u.tr.length>=5)return ER(r,429,'Terlalu sering, tunggu sebentar');
   {const ve=vpw(u,b.vp);if(ve)return ER(r,403,ve)}
   const t=db.users[String(b.to)],pl0=PTAB[String(b.plan)];if(!t||t.id===u.id)return ER(r,404,'Penerima tidak ditemukan');if(!pl0)return ER(r,400,'Paket tidak valid');if(isAdm(t))return ER(r,400,'Akun Owner tidak bisa dihadiahi role');const pl={...pl0,p:peff(String(b.plan))};
   if(bal(u)<pl.p)return ER(r,400,'Saldo tidak cukup');
   const ref='RL'+n.toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();u.tr.push(n);
   u.sal=bal(u)-pl.p;addTx(u,-pl.p,'Hadiah role '+pl.n+' untuk '+t.name+' (ID '+t.id+')',ref);t.gift={plan:String(b.plan),days:pl.d,from:u.name,t:n};setPl(t,String(b.plan),pl.d,true);sv();
   return J(r,200,{ok:1,ref,t:n,bal:u.sal,tx:u.stx,plan:pl.n,days:pl.d,price:pl.p,to:{id:t.id,name:t.name,role:pub(t).role,av:pub(t).av}})}
  if(S[2]==='transfer'&&m==='POST'){
   const n=Date.now();u.tr=(u.tr||[]).filter(t=>n-t<6e4);if(u.tr.length>=5)return ER(r,429,'Terlalu sering transfer, tunggu sebentar');{const ve=vpw(u,b.vp);if(ve)return ER(r,403,ve)}
   const a=Math.floor(+b.amount),t=db.users[String(b.to)],note=String(b.note||'').trim().slice(0,40);
   if(!t||t.id===u.id)return ER(r,404,'Penerima tidak ditemukan');
   if(!(a>=1000))return ER(r,400,'Minimal transfer Rp1.000');if(a>1e7)return ER(r,400,'Maksimal Rp10.000.000 per transfer');
   if(note&&mod(note))return ER(r,403,'Catatan ditolak oleh bot keamanan');
   if(bal(u)<a)return ER(r,400,'Saldo tidak cukup');
   const ref='TF'+n.toString(36).toUpperCase()+cr.randomBytes(2).toString('hex').toUpperCase();u.tr.push(n);
   u.sal=bal(u)-a;addTx(u,-a,'Transfer ke '+t.name+' (ID '+t.id+')'+(note?' · '+note:''),ref);
   credit(t,a,'Terima dari '+u.name+' (ID '+u.id+')'+(note?' · '+note:''),ref);sv();
   return J(r,200,{ok:1,ref,t:n,amount:a,note,bal:u.sal,tx:u.stx,to:{id:t.id,name:t.name,role:pub(t).role,av:pub(t).av}})}
  return J(r,200,{bal:bal(u),tx:u.stx||[]})}
 /* ===== DAFTAR PENGGUNA (untuk transfer): f=all|on|off, q=cari nama/ID ===== */
 if(c==='users'){const qq=(P.get('q')||'').trim().toLowerCase(),f=P.get('f')||'all',off=Math.max(0,+P.get('off')||0),lim=Math.min(40,+P.get('lim')||30);
  let L=Object.values(db.users).filter(x=>x.id!==u.id).map(x=>({x,on:isOn(x.id)}));const tot={all:L.length,on:L.filter(y=>y.on).length};tot.off=tot.all-tot.on;
  if(f==='on')L=L.filter(y=>y.on);else if(f==='off')L=L.filter(y=>!y.on);
  if(qq)L=L.filter(y=>y.x.id===qq||(y.x.name||'').toLowerCase().includes(qq));
  L.sort((a,b)=>(b.on-a.on)||((seen[b.x.id]||0)-(seen[a.x.id]||0))||(a.x.name||'').localeCompare(b.x.name||''));
  return J(r,200,{list:L.slice(off,off+lim).map(y=>{const p=pub(y.x);return{id:p.id,name:p.name,role:p.role,av:p.av,cs:p.cs,on:y.on,seen:y.on?0:(seen[y.x.id]||0)}}),total:L.length,count:tot})}
 /* ===== ADMIN ===== */
 if(c==='admin'&&m==='POST'){
  const a=S.slice(2).join('/');
  if(a==='redeem'){
   const code=String(b.code||'').trim();
   if(sha('astra-owner-v1|'+code)!==OWH){const [st,o]=redeemCode(u,code);return J(r,st,o)}
   const n=Date.now();if(u.lk&&u.lk>n)return ER(r,429,'Terkunci karena terlalu banyak percobaan. Coba lagi '+Math.ceil((u.lk-n)/6e4)+' menit lagi');
   const ch=cr.randomBytes(16).toString('hex');chal[ch]={u:u.id,st:1,f:0,exp:n+5*6e4};return J(r,200,{need:'pin',ch})}
  if(a==='verify'){
   const n=Date.now(),x=chal[String(b.ch||'')];if(!x||x.u!==u.id||x.exp<n)return ER(r,400,'Sesi verifikasi habis, masukkan kode redeem lagi');
   if(u.lk&&u.lk>n){delete chal[b.ch];return ER(r,429,'Terkunci. Coba lagi '+Math.ceil((u.lk-n)/6e4)+' menit lagi')}
   const v=String(b.v||'').trim().toLowerCase().replace(/^te[sk]{1,2}k?\s+/,'');
   const good=x.st===1?sha('astra-2fa-pin|'+String(b.v||'').trim())===H2P:sha('astra-2fa-final|'+v)===H2F;
   if(!good){x.f++;if(x.f>=3){delete chal[b.ch];u.lk=n+15*6e4;return ER(r,429,'Terlalu banyak salah. Akun dikunci 15 menit')}return ER(r,403,'Verifikasi salah ('+x.f+'/3)')}
   if(x.st===1){x.st=2;x.exp=n+5*6e4;return J(r,200,{need:'final'})}
   delete chal[b.ch];u.adm='root';u.lk=0;if(!u.rootCr){u.rootCr=1;credit(u,200000,'Redeem kode Owner')}sv();return J(r,200,{ok:1,kind:'owner',unlimited:1,adm:'root',bal:bal(u),tx:u.stx})}
  if(!isRoot(u))return ER(r,403,'Akses ditolak');
  if(a==='codes'){const L=Object.values(db.codes).sort((x,y)=>y.at-x.at).slice(0,400).map(c=>({c:c.c,t:c.t,a:c.a,plan:c.plan,days:c.days,exp:c.exp||0,at:c.at,note:c.note||'',used:c.used?{t:c.used.t,id:c.used.u,name:(db.users[c.used.u]||{}).name||'(akun dihapus)'}:null}));return J(r,200,{list:L,now:Date.now()})}
  if(a==='code/new'){
   const t=b.t==='plan'?'plan':'saldo',cnt=Math.max(1,Math.min(50,Math.floor(+b.count)||1)),n=Date.now();
   const o={t,at:n,note:String(b.note||'').slice(0,40)};
   if(t==='saldo'){o.a=Math.floor(+b.a);if(!(o.a>=1000&&o.a<=1e9))return ER(r,400,'Nominal saldo minimal Rp1.000')}
   else{o.plan=String(b.plan||'');if(!RL.includes(o.plan)||o.plan==='free')return ER(r,400,'Paket tidak valid');o.days=Math.floor(+b.days);if(!(o.days>=0&&o.days<=3650))return ER(r,400,'Masa aktif tidak valid');}
   const h=Math.floor(+b.expH)||0;if(h<0||h>24*3650)return ER(r,400,'Masa berlaku kode tidak valid');if(h)o.exp=n+h*36e5;
   const cu=nc(b.custom);if(cu&&(cnt>1||cu.length<4||cu.length>40))return ER(r,400,cu&&cnt>1?'Kode custom hanya untuk satu kode':'Kode custom 4-40 huruf/angka');
   const out=[];for(let i=0;i<cnt;i++){let k=cu;if(!k){do{k=Array.from({length:16},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[cr.randomInt(32)]).join('')}while(db.codes[k])}
    if(db.codes[k])return ER(r,409,'Kode '+fmt(k)+' sudah ada');db.codes[k]={...o,c:fmt(k)};out.push(fmt(k))}
   sv();return J(r,200,{ok:1,codes:out})}
  if(a==='code/del'){const k=nc(b.c);if(!db.codes[k])return ER(r,404,'Kode tidak ditemukan');delete db.codes[k];sv();return J(r,200,{ok:1})}
  const t=db.users[String(b.id)];
  if(a==='ban'){if(!t)return ER(r,404,'ID tidak ditemukan');if(isRoot(t))return ER(r,403,'Akun Owner tidak bisa di-ban');
   const dur=Math.max(0,Math.floor(+b.dur)||0),why=String(b.reason||'').trim().slice(0,60);
   t.ban=b.on?1:0;t.ab=b.on?1:0;t.bw=b.on?why:'';t.bu=b.on&&dur?Date.now()+dur*6e4:0;if(!b.on)t.st=0;sv();castU([t.id],{t:'ban',ab:banInfo(t)});
   alog(u,b.on?'ban':'buka ban',t.name+' (ID '+t.id+')'+(b.on?(dur?' · '+dur+' menit':' · permanen')+(why?' · '+why:''):''));
   say(b.on?'🛡️ '+t.name+' di-BAN dari komunitas oleh Owner'+(dur?' selama '+(dur>=1440?Math.round(dur/1440)+' hari':dur>=60?Math.round(dur/60)+' jam':dur+' menit'):' (permanen)')+(why?'. Alasan: '+why:'.'):'✅ Ban '+t.name+' dibuka oleh Owner.');
   return J(r,200,{ok:1,ban:!!t.ban})}
  if(a==='mute'){if(!t)return ER(r,404,'ID tidak ditemukan');if(isRoot(t))return ER(r,403,'Akun Owner tidak bisa di-mute');const dur=Math.max(0,Math.floor(+b.dur)||0);t.mute=dur?Date.now()+dur*6e4:0;sv();alog(u,dur?'mute':'buka mute',t.name+' (ID '+t.id+')'+(dur?' · '+dur+' menit':''));return J(r,200,{ok:1,mute:t.mute})}
  if(a==='saldo'){if(!t)return ER(r,404,'ID tidak ditemukan');const v=Math.trunc(+b.amount);if(!v||Math.abs(v)>1e9)return ER(r,400,'Nominal tidak valid');const d=v<0?-Math.min(-v,bal(t)):v;if(!d)return ER(r,400,'Saldo pengguna sudah 0');
   if(d>0)credit(t,d,String(b.note||'Penambahan saldo oleh Owner').slice(0,50));else{t.sal=bal(t)+d;addTx(t,d,String(b.note||'Pengurangan saldo oleh Owner').slice(0,50))}sv();alog(u,'saldo',t.name+' (ID '+t.id+') '+(d>0?'+':'')+d);return J(r,200,{ok:1,bal:t.sal})}
  if(a==='plan'){if(!t)return ER(r,404,'ID tidak ditemukan');const p=String(b.plan||'');if(p!=='free'&&!RL.includes(p))return ER(r,400,'Paket tidak valid');const days=Math.max(0,Math.min(3650,Math.floor(+b.days)||0));t.gift={plan:p,days,from:'Owner',t:Date.now(),rev:p==='free'};setPl(t,p,days,false);sv();alog(u,p==='free'?'cabut premium':'beri premium',t.name+' (ID '+t.id+') '+p+(days?' '+days+' hari':' unlimited'));return J(r,200,{ok:1})}
  if(a==='user/del'){if(!t)return ER(r,404,'ID tidak ditemukan');if(isRoot(t))return ER(r,403,'Akun Owner tidak bisa dihapus');alog(u,'hapus akun',t.name+' (ID '+t.id+')');delete db.users[t.id];delete db.mail[t.email];clients.forEach(c=>{if(c.u.id===t.id){try{c.sock.destroy()}catch{}}});sv();return J(r,200,{ok:1})}
  if(a==='users'){const qq=String(b.q||'').trim().toLowerCase(),off=Math.max(0,+b.off||0),lim=Math.min(40,+b.lim||25),n=Date.now();
   let L=Object.values(db.users);if(qq)L=L.filter(x=>x.id===qq||(x.name||'').toLowerCase().includes(qq)||(x.email||'').includes(qq));
   if(b.f==='ban')L=L.filter(x=>isBanned(x));else if(b.f==='on')L=L.filter(x=>isOn(x.id));else if(b.f==='adm')L=L.filter(x=>isAdm(x));
   if(b.sort==='sal')L.sort((x,y)=>bal(y)-bal(x));else L.sort((x,y)=>(isOn(y.id)-isOn(x.id))||((y.cr||0)-(x.cr||0)));
   return J(r,200,{total:L.length,list:L.slice(off,off+lim).map(x=>({id:x.id,name:x.name,email:x.email,role:pub(x).role,adm:x.adm||'',plan:planOf(x),pexp:pexpOf(x),sal:bal(x),ban:isBanned(x),ab:x.ab?1:0,bw:x.bw||'',bu:x.bu||0,mute:x.mute>n?x.mute:0,on:isOn(x.id),seen:seen[x.id]||0,cr:x.cr||0,av:pub(x).av}))})}
  if(a==='stats'){const us=Object.values(db.users),n=Date.now(),cs=Object.values(db.codes);
   return J(r,200,{users:us.length,online:us.filter(x=>isOn(x.id)).length,banned:us.filter(x=>isBanned(x)).length,muted:us.filter(x=>x.mute>n).length,admins:us.filter(x=>isAdm(x)).length,saldo:us.reduce((a,x)=>a+bal(x),0),com:db.com.length,codes:{free:cs.filter(c=>!c.used&&!(c.exp&&c.exp<n)).length,used:cs.filter(c=>c.used).length},live:lpub()||null,lastLive:db.lastLive||null,slow:db.slow||0,lock:!!db.lock,pin:db.pin||null,maint:db.maint||'',nomedia:!!db.nomedia,novoice:!!db.novoice,store:{...store,loaded},regClosed:!!db.regClosed,words:(db.words||[]).length,up:Math.round(process.uptime()),mem:Math.round(process.memoryUsage().rss/1e6),gifts:GIFTS.length})}
  if(a==='com'){let ch=[];
   if(b.slow!=null){db.slow=Math.max(0,Math.min(600,Math.floor(+b.slow)||0));ch.push('mode lambat '+db.slow+'s')}
   if(b.lock!=null){db.lock=!!b.lock;ch.push(db.lock?'komunitas dikunci':'komunitas dibuka')}
   if(b.pin!=null){const p=String(b.pin).trim().slice(0,300);db.pin=p?{b:p,t:Date.now()}:null;ch.push(p?'pin pengumuman':'hapus pin')}
   if(b.nomedia!=null){db.nomedia=!!b.nomedia;ch.push(db.nomedia?'media dimatikan':'media dibuka')}
   if(b.novoice!=null){db.novoice=!!b.novoice;ch.push(db.novoice?'suara dimatikan':'suara dibuka')}
   if(b.announce){say('📢 PENGUMUMAN OWNER: '+String(b.announce).trim().slice(0,400));ch.push('pengumuman')}
   sv();alog(u,'komunitas',ch.join(', '));return J(r,200,{ok:1,slow:db.slow||0,lock:!!db.lock,pin:db.pin||null})}
  if(a==='purge'){if(!t)return ER(r,404,'ID tidak ditemukan');if(isRoot(t))return ER(r,403,'Tidak bisa');const del=db.com.filter(x=>x.u===t.id);db.com=db.com.filter(x=>x.u!==t.id);del.forEach(x=>cast({t:'del',i:x.i}));sv();alog(u,'hapus semua chat',t.name+' ('+del.length+' pesan)');return J(r,200,{ok:1,n:del.length})}
  if(a==='price'){const id=String(b.plan);if(!PTAB[id])return ER(r,400,'Paket tidak valid');db.prices=db.prices||{};if(b.off){delete db.prices[id];alog(u,'harga normal',id)}else{const p=Math.floor(+b.p);if(!(p>=0)||p>1e8)return ER(r,400,'Harga tidak valid');const mins=Math.max(0,Math.floor(+b.mins)||0);db.prices[id]={p,note:String(b.note||'').trim().slice(0,90),until:mins?Date.now()+mins*6e4:0};alog(u,'harga',id+' '+PTAB[id].p+' → '+p+(mins?' · '+mins+' menit':''));if(p<PTAB[id].p)say('🏷️ PROMO! '+PTAB[id].n+' turun dari Rp'+PTAB[id].p.toLocaleString('id-ID')+' jadi Rp'+p.toLocaleString('id-ID')+(db.prices[id].note?' · '+db.prices[id].note:'')+'. Cek menu Upgrade!')}sv();return J(r,200,{ok:1,pr:ptab()})}
  if(a==='pay'){const id=String(b.plan);if(!PTAB[id])return ER(r,400,'Paket tidak valid');db.pay=db.pay||{};
   if(b.off){delete db.pay[id]}else{const link=String(b.link||'').trim();if(link&&!/^https:\/\/[^\s"'<>]{4,600}$/.test(link))return ER(r,400,'Link pembayaran harus diawali https://');
    let qr=b.qr===undefined?(db.pay[id]||{}).qr||'':String(b.qr||'');if(qr&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(qr)||qr.length>4e5))return ER(r,400,'Gambar QR harus PNG/JPG/WebP dan maks ±290 KB');
    if(!link&&!qr)delete db.pay[id];else db.pay[id]={link,qr,note:String(b.note||'').slice(0,80)}}
   db.payv=Date.now();sv();alog(u,'pembayaran',id+(b.off?' dihapus':' diperbarui'));return J(r,200,{ok:1,pay:db.pay})}
  if(a==='wpfetch'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');if(wpBusy)return ER(r,429,'Masih mengunduh video lain, tunggu sebentar');
   const id=cr.randomBytes(8).toString('hex'),now=Date.now();for(const f in wpPend)if(now-wpPend[f].t>18e5){wpUnl(wpTmp(f));delete wpPend[f]}
   const ks=Object.keys(wpPend);while(ks.length>=2){const f=ks.shift();wpUnl(wpTmp(f));delete wpPend[f]}
   wpBusy=1;wpDl(String(b.url||'').trim(),id).then(o=>{wpPend[id]={t:Date.now(),n:o.n,total:o.n,mime:o.mime,done:1,src:String(b.url||'').trim().slice(0,2000)};J(r,200,{ok:1,fid:id,size:o.n,mime:o.mime,name:o.name})}).catch(e=>ER(r,400,e.message||'Gagal mengunduh link')).finally(()=>{wpBusy=0});return}
  if(a==='ai'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');return aiAdmin(r,u,b).catch(e=>ER(r,500,e.message))}
  if(a==='bt'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');return btAdmin(r,u,b).catch(e=>ER(r,500,e.message))}
  if(a==='ex'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');return exAdmin(r,u,b)}
  if(a==='ot'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const cf=OTC(),act=String(b.act||'get');
   if(act==='set'){cf.on=b.on?1:0;cf.mul=Math.min(10,Math.max(.1,+b.mul||1));cf.cap=Math.min(100000,Math.max(100,Math.floor(+b.cap)||6000));sv();if(!cf.on)otClients().forEach(c=>{wsend(c,{t:'off',b:'Ontel Rider ditutup oleh Owner'});try{c.sock.end()}catch{}});alog(u,'ontel rider',cf.on?'dibuka x'+cf.mul+' batas '+cf.cap:'ditutup')}
   if(act==='give'){const t=db.users[String(b.id)];if(!t)return ER(r,404,'Pengguna tidak ada');const a2=Math.max(-1e6,Math.min(1e6,Math.floor(+b.a)||0)),o2=otOf(t);o2.c=Math.max(0,o2.c+a2);sv();alog(u,'ontel rider','koin '+a2+' ke '+t.id)}
   if(act==='kick'){const id=String(b.id);otClients().forEach(c=>{if(c.u.id===id){wsend(c,{t:'off',b:'Kamu dikeluarkan dari Ontel Rider oleh Owner'});try{c.sock.end()}catch{}}});alog(u,'ontel rider','kick '+id)}
   if(act==='ann'){const m2=gClean(b.m);if(m2){otClients().forEach(c=>wsend(c,{t:'ann',m:'Pengumuman: '+m2}));alog(u,'ontel rider','pengumuman: '+m2.slice(0,40))}}
   return J(r,200,{ok:1,on:!!cf.on,mul:cf.mul,cap:cf.cap,n:otClients().length,list:otClients().slice(0,30).map(c=>({id:c.u.id,n:c.u.name}))})}
  if(a==='gm'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const cf=GMC();
   if(b.act==='set'){cf.on=b.on?1:0;cf.mul=Math.min(10,Math.max(.1,+b.mul||1));sv();if(!cf.on)gClients().forEach(c=>{wsend(c,{t:'off',b:'Brohaven ditutup oleh Owner'});try{c.sock.end()}catch{}});alog(u,'brohaven',cf.on?'dibuka x'+cf.mul:'ditutup')}
   if(b.act==='top'){const L=(Array.isArray(b.top)?b.top:[]).slice(0,8).map(x=>[Math.floor(+x[0]),Math.floor(+x[1])]);if(!L.length||L.some(x=>!(x[0]>=1&&x[0]<=1e7&&x[1]>=100&&x[1]<=1e7)))return ER(r,400,'Paket tidak valid: koin 1-10.000.000, harga Rp100-10.000.000');cf.top=L;sv();alog(u,'brohaven','paket top up '+L.length)}
   if(b.act==='ann'){const m2=gClean(b.m);if(m2){gClients().forEach(c=>gsend(c,{t:'ann',m:'📢 '+m2}));alog(u,'brohaven','pengumuman: '+m2.slice(0,40))}}
   if(b.act==='kick'){const id=String(b.id);GM.kick[id]=Date.now()+3e5;clients.forEach(c=>{if(c.r==='game'&&c.u.id===id){wsend(c,{t:'off',b:'Kamu dikeluarkan dari Brohaven oleh Owner'});try{c.sock.end()}catch{}}});alog(u,'brohaven','kick '+id)}
   if(b.act==='give'){const t=db.users[String(b.id)];if(!t)return ER(r,404,'Pengguna tidak ada');const a2=Math.max(-1e6,Math.min(1e6,Math.floor(+b.a)||0)),g2=gmOf(t);g2.c=Math.max(0,g2.c+a2);sv();clients.forEach(c=>{if(c.r==='game'&&c.u.id===t.id)gsend(c,{t:'pay',a:a2,c:g2.c,w:a2>=0?'Hadiah dari Owner':'Koin dikurangi Owner'})});alog(u,'brohaven','koin '+a2+' ke '+t.id)}
   return J(r,200,{cfg:{on:!!cf.on,mul:cf.mul||1,top:gTop(cf)},online:gClients().map(c=>({id:c.u.id,name:c.u.name,rm:c.g.rm,x:Math.round(c.g.x),z:Math.round(c.g.z),job:gmOf(c.u).job,c:gmOf(c.u).c,v:c.g.v})),fires:GM.fires.length})}
  if(['purge','restore','airdrop','clear','saldo'].includes(a)&&Date.now()-(BK.pre||0)>6e4){BK.pre=Date.now();snapLocal('lite','sebelum-'+a)}
  if(a==='bk'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const act=b.act||'status';
   const stat=async()=>{const ix=RU?await cloudIdx():{list:[]};let tot=0,cnt=0;for(const id in db.users){tot+=db.users[id].sal||0;cnt++}let js=0;try{js=fs.statSync(JRN).size}catch{}
    return{up:!!RU,loaded,acc:cnt,sum:tot,lite:bkFiles('lite').slice(0,14),full:bkFiles('full').slice(0,8),cloud:ix.list||[],jr:js,t:BK.t,cerr:BK.cerr,boot:BK.boot,store:{ok:store.ok,err:store.err,errAt:store.errAt},dir:BKD}};
   if(act==='status')return stat().then(x=>J(r,200,x)).catch(e=>ER(r,500,e.message));
   if(act==='now')return snapNow('manual oleh '+u.name).then(async x=>{alog(u,'cadangan manual',(x.lite?'lokal ':'')+(x.cloud&&x.cloud.ok?'+cloud':''));J(r,200,{res:x,...await stat()})}).catch(e=>ER(r,500,e.message));
   if(act==='restore')return Promise.resolve().then(()=>b.src==='cloud'?readSnapCloud(String(b.k)):readSnapLocal(String(b.k))).then(async d=>{const pre=snapLocal('lite','sebelum-pulih'),res=mergeSnap(d,!!b.force,b.mode==='wallet');alog(u,'pulihkan dari cadangan server',(b.force?'PAKSA ':'')+(b.mode==='wallet'?'saldo ':'penuh ')+res.add+' akun, '+res.upd+' saldo');J(r,200,{ok:1,...res,pre,...await stat()})},e=>ER(r,400,'Gagal membaca cadangan: '+e.message));
   if(act==='jr'){const id=String(b.id||'');const t2=db.users[id];return J(r,200,{id,name:t2?t2.name:'?',sal:t2?bal(t2):null,list:jrnRead(id,40)})}
   if(act==='jrecover'){const id=String(b.id||''),t2=db.users[id];if(!t2)return ER(r,404,'ID tidak ditemukan');const l=jrnRead(id,1)[0];if(!l)return ER(r,404,'Tidak ada catatan jurnal untuk akun ini');const old=bal(t2);t2.sal=Math.max(0,Math.floor(l.b));addTx(t2,t2.sal-old,'Pemulihan dari jurnal (oleh Owner)');sv();alog(u,'pulihkan saldo dari jurnal',t2.name+' '+old+' → '+t2.sal);return J(r,200,{ok:1,old,sal:t2.sal})}
   return ER(r,400,'Aksi tidak dikenal')}
  if(a==='own'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const cf=fxCfg(),act=b.act;
   if(act==='audit'){const us=Object.values(db.users);let tot=0,neg=0,weak=0,zero=0;const top=[];for(const x of us){const s=bal(x);if(!(s>=0)||!Number.isFinite(s))neg++;if(s>0&&!x.wv)weak++;if(!s)zero++;tot+=Number.isFinite(s)?s:0;top.push(x)}top.sort((p,q)=>bal(q)-bal(p));
    return J(r,200,{acc:us.length,tot,neg,weak,zero,top:top.slice(0,10).map(x=>({id:x.id,n:x.name,s:bal(x)})),glog:(db.glog||[]).slice(0,25),ann:cf.ann||null})}
   if(act==='find'){const q=String(b.q||'').trim().toLowerCase();if(q.length<2)return ER(r,400,'Ketik minimal 2 huruf');const L=[];for(const x of Object.values(db.users)){if(String(x.id)===q||(x.email||'').toLowerCase().includes(q)||(x.name||'').toLowerCase().includes(q)){L.push({id:x.id,n:x.name,e:x.email,s:bal(x),wv:x.wv||0,pl:planOf(x),ban:!!isBanned(x),st:dyStreak(x),tx:(x.stx||[]).slice(0,12),jr:jrnRead(x.id,8)});if(L.length>=6)break}}return J(r,200,{list:L})}
   if(act==='ann'){const t2=String(b.text||'').trim().slice(0,300);if(!b.on||!t2){delete cf.ann;sv();alog(u,'pengumuman','dihapus');return J(r,200,{ann:null})}const h=Math.max(1,Math.min(720,Math.floor(+b.hrs)||24));cf.ann={id:Date.now(),text:t2,until:Date.now()+h*36e5,by:u.name};sv();alog(u,'pengumuman',t2.slice(0,60));return J(r,200,{ann:cf.ann})}
   if(act==='notif'){const t2=String(b.text||'').trim().slice(0,200),to=String(b.to||'').trim();if(!t2)return ER(r,400,'Isi pesan dulu');const tu=db.users[to];if(!tu)return ER(r,404,'ID pengguna tidak ditemukan');(tu.inb=tu.inb||[]).push({t:Date.now(),x:t2});if(tu.inb.length>20)tu.inb.shift();sv();alog(u,'notifikasi pribadi',tu.name+': '+t2.slice(0,50));return J(r,200,{ok:1,to:tu.name})}
   if(act==='resetlb'){for(const x of Object.values(db.users)){if(x.gm){delete x.gm.we;delete x.gm.rw}}for(const k in LBC)delete LBC[k];sv();alog(u,'reset peringkat mingguan','');return J(r,200,{ok:1})}
   return ER(r,400,'Aksi tidak dikenal')}
  if(a==='x15'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const X=X15(),act=String(b.act||'get'),N=(v,lo,hi)=>Math.max(lo,Math.min(hi,Math.floor(+v)||0));
   if(act==='shop'){X.shop.on=b.on?1:0;alog(u,'toko',X.shop.on?'buka':'tutup')}
   else if(act==='iadd'){const k=String(b.k||''),n=String(b.n||'').trim().slice(0,28),v=String(b.v||'').trim();if(!['frame','color','badge'].includes(k)||!n)return ER(r,400,'Data item tidak lengkap');
    if(k==='frame'&&!/^[#\w(),.% -]{3,90}$/.test(v))return ER(r,400,'Nilai bingkai: warna atau gradient CSS');if(k==='color'&&!/^#[0-9a-fA-F]{6}$/.test(v))return ER(r,400,'Warna harus format #rrggbb');if(k==='badge'&&(!v||[...v].length>3))return ER(r,400,'Lencana: 1-3 emoji');
    if(X.shop.items.length>=60)return ER(r,400,'Maksimal 60 item');X.shop.items.push({id:'x'+Date.now().toString(36)+cr.randomBytes(1).toString('hex'),k,n,p:N(b.p,0,10000000),v,on:1});alog(u,'item toko',n)}
   else if(act==='iset'){const it=csItem(String(b.id||''));if(!it)return ER(r,404,'Item tidak ada');if(b.p!=null)it.p=N(b.p,0,10000000);if(b.on!=null)it.on=b.on?1:0;alog(u,'edit item',it.n)}
   else if(act==='idel'){X.shop.items=X.shop.items.filter(x=>x.id!==String(b.id||''));alog(u,'hapus item',b.id)}
   else if(act==='box'){X.box.on=b.on?1:0;X.box.free=N(b.free,0,10);X.box.cost=N(b.cost,100,1000000);X.box.maxPaid=N(b.maxPaid,0,100);alog(u,'kotak misteri',X.box.on?'aktif':'mati')}
   else if(act==='bprize'){const L=(Array.isArray(b.prizes)?b.prizes:[]).slice(0,12).map(p=>({w:N(p.w,0,1000),t:['sal','pts','item'].includes(p.t)?p.t:'sal',v:p.t==='item'?'':N(p.v,0,100000000)})).filter(p=>p.w>0);if(!L.length)return ER(r,400,'Minimal satu hadiah');X.box.prizes=L;alog(u,'hadiah kotak','')}
   else if(act==='sadd'){const L=seaList();const n=String(b.n||'').trim().slice(0,32);if(!n)return ER(r,400,'Nama event wajib');if(L.list.length>=30)return ER(r,400,'Maksimal 30 event musiman');L.list.push({id:'s'+Date.now().toString(36),n,y:N(b.y,0,2100),m:N(b.m,1,12),d:N(b.d,1,31),len:N(b.len,1,60)||1,mult:Math.max(1.1,Math.min(10,+b.mult||2)),on:1});alog(u,'event musiman',n)}
   else if(act==='sset'){const L=seaList();if(b.all!=null)L.on=b.all?1:0;const e=L.list.find(x=>x.id===String(b.id||''));if(e){if(b.on!=null)e.on=b.on?1:0;if(b.mult!=null)e.mult=Math.max(1.1,Math.min(10,+b.mult||e.mult));if(b.len!=null)e.len=N(b.len,1,60)||1}alog(u,'edit event musiman','')}
   else if(act==='sdel'){const L=seaList();L.list=L.list.filter(x=>x.id!==String(b.id||''));alog(u,'hapus event musiman','')}
   else if(act==='stats'||act==='get'){}
   else return ER(r,400,'Aksi tidak dikenal');
   sv();const now=Date.now(),act24=new Set(),act7=new Set();for(const t in db.tok){const k=db.tok[t];if(now-(k.c||0)<864e5)act24.add(k.id);if(now-(k.c||0)<7*864e5)act7.add(k.id)}
   let sal=0,own=0,cnt=0,boxes=0;for(const id in db.users){const y=db.users[id];cnt++;sal+=y.sal||0;own+=((y.cs&&y.cs.own)||[]).length;if(y.bx&&y.bx.d===wibDay())boxes+=y.bx.n+y.bx.p}
   const EV=(()=>{const pz=X.box.prizes,tot=pz.reduce((s,p)=>s+p.w,0)||1;return Math.round(pz.reduce((s,p)=>s+(p.t==='sal'?p.w*p.v:0),0)/tot)})();
   return J(r,200,{wal:{up:!!RU,rc:!!WS,ok:store.walOk||0,err:store.walErr||'',jq:jq.length},shop:X.shop,box:X.box,sea:seaList(),seaNow:seaNow(),ev:EV,stats:{users:cnt,a24:act24.size,a7:act7.size,sal,own,boxes}})}
  if(a==='x14'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const X=X14(),act=String(b.act||'get'),N=(v,lo,hi)=>Math.max(lo,Math.min(hi,Math.floor(+v)||0));
   if(act==='g'){const cid=String(b.cid||'').trim().slice(0,200);if(b.on&&!/^[\w-]+\.apps\.googleusercontent\.com$/.test(cid))return ER(r,400,'Client ID harus berakhiran .apps.googleusercontent.com');X.g={on:b.on?1:0,cid};alog(u,'login google',X.g.on?'aktif':'mati')}
   else if(act==='v'){X.v={on:b.on?1:0,max:N(b.max,10000,1e9),pen:N(b.pen,0,50),t:(Array.isArray(b.t)?b.t:[]).slice(0,6).map(x=>({d:N(x.d,1,365),p:N(x.p,0,100)})).filter(x=>x.d>0)};if(!X.v.t.length)X.v.t=[{d:7,p:1}];alog(u,'brankas','atur')}
   else if(act==='q'){X.q.on=b.on?1:0;X.q.n=N(b.n,1,15);X.q.r=N(b.r,0,1e6);X.q.b=N(b.b,0,1e6);alog(u,'kuis','atur')}
   else if(act==='qadd'){const o=(Array.isArray(b.o)?b.o:[]).map(x=>String(x).trim().slice(0,60)).filter(Boolean);const qq=String(b.q||'').trim().slice(0,160),ai=Math.floor(+b.a);if(!qq||o.length<2||!(ai>=0&&ai<o.length))return ER(r,400,'Isi pertanyaan, minimal 2 pilihan, dan jawaban benar');if(X.q.bank.length>=200)return ER(r,400,'Maksimal 200 soal kustom');X.q.bank.push({q:qq,o,a:ai});alog(u,'kuis','tambah soal')}
   else if(act==='qdel'){const i=Math.floor(+b.i);if(i>=0&&i<X.q.bank.length)X.q.bank.splice(i,1)}
   else if(act==='t'){X.t.on=b.on?1:0;X.t.p=[0,1,2].map(i=>N((b.p||[])[i],0,1e8));alog(u,'turnamen','atur hadiah')}
   else if(act==='tpay'){const pw=dyAdd(fxWk(),-7);X.t.paid='';tourSettle();alog(u,'turnamen','bayar hadiah minggu lalu');}
   else if(act==='s'){const lb=String(b.label||'').trim().slice(0,30),mu=N(b.mult,2,10),h=N(b.hrs,1,720),st=b.at?Math.max(Date.now(),Date.parse(b.at)||Date.now()):Date.now();if(!lb)return ER(r,400,'Isi nama event');if(X.s.length>=30)X.s.shift();X.s.push({id:'E'+Date.now().toString(36),label:lb,mult:mu,start:st,end:st+h*36e5});if(b.ann){const cf=fxCfg();cf.ann={id:Date.now(),text:'🎉 '+lb+'! Reward x'+mu+' berlaku '+h+' jam. Yuk ikutan!',until:st+h*36e5}}alog(u,'jadwal event',lb+' x'+mu)}
   else if(act==='sdel'){X.s=X.s.filter(x=>x.id!==String(b.id))}
   sv();const now=Date.now(),us=Object.values(db.users);let sal=0,lock=0,act7=0,vol=0,cnt=0;us.forEach(x=>{sal+=bal(x);lock+=vtLocked(x);if(x.pt&&x.pt.w===fxWk())act7++;(x.stx||[]).forEach(t=>{if(t.t>now-7*864e5&&t.amount>0){vol+=t.amount;cnt++}})});
   const top=us.sort((x,y)=>bal(y)-bal(x)).slice(0,5).map(x=>({n:x.name,id:x.id,v:bal(x)}));
   return J(r,200,{g:X.g,v:X.v,q:{on:X.q.on,n:X.q.n,r:X.q.r,b:X.q.b,bank:X.q.bank},t:{on:X.t.on,p:X.t.p,last:X.t.last,paid:X.t.paid,top:tourTop(fxWk()).slice(0,5).map(x=>({n:x.name,v:x.pt.v}))},s:X.s,now:fxEvI(),econ:{users:us.length,sal,lock,players:act7,vol,cnt,top},base:(b.origin||'')})}
  if(a==='sec'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const sf=SECF();if(b.act==='set'){sf.qr=b.qr?1:0;sf.pk=b.pk?1:0;sf.maxq=Math.max(5,Math.min(10080,Math.floor(+b.maxq)||1440));alog(u,'keamanan login','qr='+sf.qr+' passkey='+sf.pk+' maks='+sf.maxq);sv()}
   let pk=0,t2=0,qa=0;for(const x of Object.values(db.users)){pk+=(x.pk||[]).length;if(x.t2&&x.t2.on)t2++}for(const e of Object.values(db.qc||{}))if(e.exp>Date.now())qa++;return J(r,200,{...sf,pk_n:pk,t2_n:t2,qr_n:qa,tok_n:Object.keys(db.tok).length})}
  if(a==='fx'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const cf=fxCfg(),act=b.act,N=(v,lo,hi)=>Math.max(lo,Math.min(hi,Math.floor(+v)||0));
   const out=()=>({mis:fxDefs(),ev:{...cf.ev,now:fxEvI()},sale:{...cf.sale,live:!!saleOn()},ref:cf.ref,rd:cf.rd,race:cf.race,vch:Object.entries(cf.vch).map(([k,v])=>({code:k,k:v.k,a:v.a,max:v.max||0,n:v.n||0,exp:v.exp||0,on:v.on?1:0}))});
   if(act==='mis'){for(const q of(Array.isArray(b.mis)?b.mis:[])){const d=FXMIS.find(x=>x.id===q.id);if(!d)continue;cf.mo[d.id]={g:N(q.g,1,1e6),a:N(q.a,0,1e6),on:q.on===0?0:1,r:q.r==='sal'?'sal':'coin'}}alog(u,'misi','ubah misi')}
   else if(act==='ev'){const e=b.ev||{};cf.ev={on:e.on?1:0,mult:N(e.mult,1,10)||2,wk:e.wk?1:0,until:e.hrs>0?Date.now()+N(e.hrs,1,720)*36e5:(e.keep?cf.ev.until:0),label:String(e.label||'Coins Ganda').slice(0,30)};alog(u,'event brohaven',(cf.ev.on?'aktif x':'mati x')+cf.ev.mult)}
   else if(act==='sale'){const s=b.sale||{},mins=N(s.mins,0,43200);const st0=+s.at>Date.now()?+s.at:Date.now();cf.sale={on:s.on?1:0,pct:N(s.pct,1,90)||20,start:st0,end:s.on?(mins>0?st0+mins*6e4:cf.sale.end):0,label:String(s.label||'Flash Sale').slice(0,30)};if(cf.sale.on&&!(cf.sale.end>Date.now()))return ER(r,400,'Isi durasi flash sale (menit)');alog(u,'flash sale',cf.sale.on?'-'+cf.sale.pct+'% '+mins+' menit':'mati')}
   else if(act==='ref'){const x=b.ref||{};cf.ref={on:x.on?1:0,a:N(x.a,0,1e5),b:N(x.b,0,1e5),max:N(x.max,1,500)};alog(u,'ajak teman','ubah')}
   else if(act==='rd'){const x=b.rd||{};cf.rd={on:x.on?1:0,p:N(x.p,0,1e5)};alog(u,'tebus hari','Rp'+cf.rd.p)}
   else if(act==='race'){const x=b.race||{};cf.race={on:x.on?1:0,t:N(x.t,15,600),c:N(x.c,0,1e5)};alog(u,'balap','ubah')}
   else if(act==='vch'){const x=b.v||{},code=String(x.code||'').trim().toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,24);if(code.length<3)return ER(r,400,'Kode minimal 3 karakter (huruf/angka)');if(!['sal','coin'].includes(x.k))return ER(r,400,'Jenis hadiah tidak valid');const am=N(x.a,1,1e6);if(!(am>=1))return ER(r,400,'Nominal 1 - 1.000.000');
    const old=cf.vch[code]||{};cf.vch[code]={k:x.k,a:am,max:N(x.max,0,1e6),exp:N(x.days,0,3650)>0?Date.now()+N(x.days,0,3650)*864e5:0,on:x.on===0?0:1,n:old.n||0,by:old.by||{}};alog(u,'voucher',code+' '+x.k+' '+am)}
   else if(act==='vchdel'){delete cf.vch[String(b.code||'').toUpperCase()];alog(u,'voucher','hapus '+b.code)}
   sv();return J(r,200,out())}
  if(a==='daily'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');const cf=dyCfg();
   if(b.act==='set'){const am=(Array.isArray(b.amts)?b.amts:[]).slice(0,7).map(x=>Math.floor(+x));if(am.length!==7||am.some(x=>!(x>=0&&x<=1e6)))return ER(r,400,'Nominal tiap hari harus 0 - 1.000.000');const pz=b.prize||{},un=['menit','jam','hari'].includes(pz.unit)?pz.unit:'hari',mx={menit:525600,jam:8760,hari:365}[un],val=Math.floor(+pz.val);if(pz.on&&!(val>=1&&val<=mx))return ER(r,400,'Durasi hadiah harus 1 - '+mx+' '+un);
    cf.on=b.on?1:0;cf.amts=am;cf.amt=am[0];cf.amt7=am[6];cf.prize={on:pz.on?1:0,unit:un,val:val>=1?Math.min(mx,val):1};sv();alog(u,'bonus harian',(cf.on?'aktif ':'mati ')+am.join('/')+' · hadiah '+(cf.prize.on?cf.prize.val+' '+un:'mati'))}
   return J(r,200,{cfg:{on:!!cf.on,amts:cf.amts,prize:cf.prize}})}
  if(a==='spin'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');
   if(b.act==='set'){const o=spSan(b);if(!o)return ER(r,400,'Pengaturan tidak valid: butuh 2-12 hadiah dan minimal satu hadiah dengan peluang di atas 0');db.spin=o;sv();fast();alog(u,'spin',(o.on?'aktif':'mati')+' · '+o.pr.length+' hadiah');}
   if(b.act==='reset'){db.spin=SPD();sv();fast();alog(u,'spin','pengaturan dikembalikan ke bawaan')}
   if(b.act==='clear'){db.spd=null;sv()}
   const st=spStat();return J(r,200,{cfg:spView(true),stat:{d:st.d,n:st.n,bal:st.bal,c:st.c,log:st.log.slice(0,20)},users:Object.values(db.users).filter(x=>x.sp===st.d).length})}
  if(a==='wallpaper'){if(!isRoot(u))return ER(r,403,'Hanya Owner utama');
   if(b.act==='status'||b.act==='resync'||b.act==='verify'){const act=b.act;
    (async()=>{
     if(act==='resync'){for(const f in(db.wpf||{}))await wpEnsure(f);for(const f in wpSent)delete wpSent[f];sv();try{await pushUp()}catch(e){wpErr('resync',e)}}
     const files=[];for(const f in(db.wpf||{})){const v=db.wpf[f],o={id:f,n:v.n,disk:wpHave(f),cloud:!!wpSent[f],src:!!v.src};
      if(act==='verify'&&RU&&wpSent[f]){try{const m=wpSent[f],ks=[];for(let i=0;i<m.c;i++)ks.push(['STRLEN','astra-wpb:'+f+':'+i]);let good=true;for(let i=0;i<ks.length;i+=20){const rr=await rpipe(ks.slice(i,i+20));rr.forEach((x,k)=>{const idx=i+k,raw=idx<m.c-1?WPRAW:m.n-(m.c-1)*WPRAW;if(!x||x.result!==4*Math.ceil(raw/3))good=false})}o.cloudOk=good}catch(e){o.cloudOk=false}}
      files.push(o)}
     return{up:!!RU,ok:store.ok,err:store.err,errAt:store.errAt,files}})().then(o=>J(r,200,o)).catch(e=>ER(r,500,e.message||'Gagal'));return}
   if(b.act==='get')return J(r,200,{wp:wpPub(),v:db.wpv||0,files:Object.fromEntries(Object.entries(db.wpf||{}).map(([k,v])=>[k,v.n]))});
   if(b.act==='reset'){for(const f in (db.wpf||{}))wpUnl(wpPath(f));db.wp=null;db.wpf={};db.wpv=Date.now();sv();alog(u,'wallpaper','kembali ke bawaan');return J(r,200,{ok:1,wp:null,v:db.wpv})}
   const old=db.wp||{},nf=Object.assign({},db.wpf||{}),mk=(o,od)=>{if(!o||o.k===''||o.k==null)return null;
    if(o.k==='file'&&o.file)return'bad';
    if(o.k==='file'&&o.fid&&wpPend[o.fid]&&wpPend[o.fid].done){const pd=wpPend[o.fid];nf[o.fid]={n:pd.n,m:pd.mime,tmp:1,src:pd.src||''};return wpSlot({...o,mime:pd.mime})}
    if(o.k==='file'&&!(o.fid&&nf[o.fid]))return'nofile';return wpSlot(o,od)};
   const A=mk(b.a,old.a),B=b.mode==='split'?mk(b.b,old.b):null;
   if(A==='bad'||B==='bad')return ER(r,400,'File harus video MP4/WebM/MOV atau gambar PNG/JPG/WebP/GIF');if(A==='big'||B==='big')return ER(r,413,'File terlalu besar. Pangkas/kompres dulu atau pakai link.');
   if(A==='nofile'||B==='nofile')return ER(r,400,'File tidak ditemukan, unggah ulang');
   if(b.a&&b.a.k==='link'&&!A||b.mode==='split'&&b.b&&b.b.k==='link'&&!B)return ER(r,400,'Link harus diawali https://');
   const keep=new Set([A&&A.fid,B&&B.fid].filter(Boolean));try{for(const k of keep)if(nf[k]&&nf[k].tmp){fs.renameSync(wpTmp(k),wpPath(k));delete nf[k].tmp}}catch(e){console.error('wallpaper pindah file',e.message);return ER(r,500,'Gagal menyimpan file di server')}
   for(const k in nf)if(!keep.has(k)){wpUnl(wpPath(k));delete nf[k]}
   if(!A&&!B){db.wp=null;db.wpf={}}else{db.wpf=nf;db.wp={mode:b.mode==='split'?'split':'same',a:A,b:B}}
   for(const f of [A&&A.fid,B&&B.fid])if(f)delete wpPend[f];for(const f in wpPend)if(Date.now()-wpPend[f].t>18e5){wpUnl(wpTmp(f));delete wpPend[f]}db.wpv=Date.now();sv();fast();alog(u,'wallpaper','video lama dihapus dari server · '+(db.wp?db.wp.mode+' · '+[A,B].filter(Boolean).map(x=>x.k).join('/'):'bawaan'));return J(r,200,{ok:1,wp:wpPub(),v:db.wpv})}
  if(a==='backup'){const us={};for(const id in db.users){const x={...db.users[id]};for(const f of HEAVY)delete x[f];us[id]=x}alog(u,'unduh cadangan','');return J(r,200,{v:1,t:Date.now(),users:us,mail:db.mail,codes:db.codes,used:db.used,vip:db.vip,prices:db.prices||{},pay:db.pay||{},words:db.words||[],next:db.next})}
  if(a==='restore'){const d=b.data;if(!d||d.v!==1||typeof d.users!=='object')return ER(r,400,'File cadangan tidak valid');let add=0,upd=0;
   for(const id in d.users){const bu=d.users[id];if(!bu||!bu.email||!bu.ph||!bu.salt)continue;const cu=db.users[id];
    if(!cu){if(db.mail[bu.email]&&db.mail[bu.email]!==id)continue;db.users[id]={...bu,avatar:'',bg:'',wall:''};db.mail[bu.email]=id;add++;continue}
    bal(cu);const bs=Math.max(0,Math.floor(+bu.sal||0));if(b.force?bs!==cu.sal:((bu.wv||0)>(cu.wv||0)||(!(cu.wv)&&cu.sal===0&&bs>0))){cu.sal=bs;cu.wv=Math.max(cu.wv||0,bu.wv||0)+1;if(Array.isArray(bu.stx)&&bu.stx.length)cu.stx=bu.stx;upd++}
    if(bu.data&&(!cu.data||!Object.keys(cu.data).length))cu.data=bu.data}
   for(const k in (d.codes||{}))if(!db.codes[k])db.codes[k]=d.codes[k];for(const k in (d.used||{}))if(!db.used[k])db.used[k]=d.used[k];
   if(d.prices&&(b.force||!Object.keys(db.prices||{}).length))db.prices=d.prices;if(d.pay&&(b.force||!Object.keys(db.pay||{}).length)){db.pay=d.pay;db.payv=Date.now()}
   if(Array.isArray(d.words)&&!(db.words||[]).length)db.words=d.words;db.next=Math.max(db.next,+d.next||0);fast();sv();alog(u,'pulihkan cadangan',add+' akun baru, '+upd+' saldo');return J(r,200,{ok:1,add,upd})}
  if(a==='prices')return J(r,200,{base:Object.fromEntries(Object.entries(PTAB).map(([k,v])=>[k,{p:v.p,n:v.n,d:v.d}])),pr:ptab(),raw:db.prices||{},pay:db.pay||{}})
  if(a==='txlog')return J(r,200,{list:(db.glog||[]).slice(0,100)})
  if(a==='words'){db.words=db.words||[];const w=String(b.w||'').trim().toLowerCase().slice(0,30);
   if(b.act==='add'&&w.length>=2&&!db.words.includes(w)&&db.words.length<200){db.words.push(w);alog(u,'kata dilarang +',w)}else if(b.act==='del'){db.words=db.words.filter(x=>x!==w);alog(u,'kata dilarang -',w)}sv();return J(r,200,{ok:1,list:db.words})}
  if(a==='maint'){db.maint=b.on?(String(b.msg||'Mohon tunggu sebentar').trim().slice(0,120)):'';sv();alog(u,'pemeliharaan',db.maint||'selesai');return J(r,200,{ok:1,maint:db.maint})}
  if(a==='logout'){if(!t)return ER(r,404,'ID tidak ditemukan');if(isRoot(t))return ER(r,403,'Tidak bisa');t.ep=(t.ep||0)+1;clients.forEach(c=>{if(c.u.id===t.id){try{c.sock.destroy()}catch{}}});sv();alog(u,'paksa keluar',t.name+' (ID '+t.id+')');return J(r,200,{ok:1})}
  if(a==='airdrop'){const v=Math.floor(+b.amount);if(!(v>=100)||v>1e7)return ER(r,400,'Nominal 100 - 10.000.000 per akun');let L=Object.values(db.users).filter(x=>!isRoot(x)&&!isBanned(x));if(b.who!=='all')L=L.filter(x=>isOn(x.id));if(L.length>2000)return ER(r,400,'Terlalu banyak penerima');
   if(b.dry)return J(r,200,{n:L.length,total:L.length*v});const note=String(b.note||'Bagi-bagi saldo dari Owner').slice(0,40);L.forEach(x=>credit(x,v,note));sv();alog(u,'bagi saldo',L.length+' akun × '+v);say('🎁 OWNER membagikan saldo '+v.toLocaleString('id-ID')+' ke '+L.length+' akun'+(b.who==='all'?'':' yang sedang online')+'!');return J(r,200,{ok:1,n:L.length,total:L.length*v})}
  if(a==='export'){const us=Object.values(db.users);return J(r,200,{list:us.map(x=>({id:x.id,name:x.name,email:x.email,role:pub(x).role,saldo:bal(x),ban:isBanned(x)?1:0,dibuat:x.cr||0}))})}
  if(a==='reg'){db.regClosed=!b.open;sv();alog(u,'pendaftaran',db.regClosed?'ditutup':'dibuka');return J(r,200,{ok:1,regClosed:!!db.regClosed})}
  if(a==='log')return J(r,200,{list:db.alog||[]})
  if(a==='clear'){db.com=[];sv();cast({t:'clear',day:db.cday,force:1});say('🧹 Chat komunitas direset oleh Owner.');return J(r,200,{ok:1})}
  if(a==='status/del'){if(!t)return ER(r,404,'ID tidak ditemukan');t.stat=null;sv();return J(r,200,{ok:1})}
  return ER(r,404,'Tidak ditemukan')}
 if(c==='profile'&&m==='POST'){
  if(b.name!=null){const n=String(b.name).trim();if(n.length<1||n.length>24)return ER(r,400,'Nama 1-24 karakter');u.name=n}
  for(const[f,l]of[['avatar',4e5],['bg',6e5],['wall',6e5],['status',80],['fx',20]])if(b[f]!=null){if(!ok(b[f],l))return ER(r,413,'Data '+f+' terlalu besar');u[f]=b[f];if(f==='avatar')u.avt=Date.now()}
  sv();return J(r,200,me(u));
 }
 if(c==='password'&&m==='POST'){if(ph(String(b.old||''),u.salt)!==u.ph)return ER(r,403,'Password lama salah');const n=String(b.new||'');if(n.length<6)return ER(r,400,'Password baru minimal 6 karakter');u.salt=cr.randomBytes(16).toString('hex');u.ph=ph(n,u.salt);sv();return J(r,200,{ok:1})}
 if(c==='sync'&&m==='POST'){if(JSON.stringify(b.data||{}).length>6e5)return ER(r,413,'Data sinkron terlalu besar');bal(u);const d={...(b.data||{})};delete d.saldo;delete d.tx;if(!u.pl&&d.plan&&d.plan!=='free'&&RL.includes(d.plan))u.pl={id:d.plan,exp:+d.planExp||0};d.plan=planOf(u);d.planExp=pexpOf(u);u.data=d;sv();return J(r,200,{ok:1})}
 if(c==='cloud'){
  let cl={};try{cl=JSON.parse(u.cls||'{}')}catch(e){}
  const chGet=()=>{let a=[];for(let i=0;i<4;i++){try{const x=JSON.parse(u['ch'+i]||'[]');if(Array.isArray(x))a=a.concat(x)}catch(e){}}if(!a.length&&Array.isArray(cl.chats))a=cl.chats.slice();return a};
  const chPut=list=>{list.sort((a,b)=>(b.ts||0)-(a.ts||0));const out=[[],[],[],[]];let i=0,len=2;for(const c of list.slice(0,400)){const t=JSON.stringify(c);if(t.length>5.5e5)continue;if(len+t.length+1>5.8e5){i++;len=2}if(i>3)break;out[i].push(c);len+=t.length+1}for(let k=0;k<4;k++)u['ch'+k]=out[k].length?JSON.stringify(out[k]):'';delete cl.chats};
  const tb=()=>{try{return u.tomb&&typeof u.tomb==='object'?u.tomb:(u.tomb={})}catch(e){return u.tomb={}}};
  if(S[2]==='wall'){if(m==='POST'){if(b.cwp===''||b.cwp===null){u.cwp='';sv();return J(r,200,{ok:1})}if(typeof b.cwp!=='string'||b.cwp.length>9e5||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(b.cwp))return ER(r,400,'Gambar wallpaper tidak valid atau terlalu besar (maks sekitar 650 KB)');u.cwp=b.cwp;sv();return J(r,200,{ok:1})}return J(r,200,{cwp:u.cwp||''})}
  if(m==='POST'){
   if(b.chats!=null){if(!Array.isArray(b.chats))return ER(r,400,'Format chats salah');if(JSON.stringify(b.chats).length>3e6)return ER(r,413,'Data chats terlalu besar');
    const T=tb(),mp=new Map();for(const c of chGet())if(c&&c.id&&!T[c.id])mp.set(String(c.id),c);
    for(const c of b.chats){if(!c||c.id==null||!Array.isArray(c.msgs))continue;const id=String(c.id);if(T[id]&&T[id]>=(+c.ts||0))continue;const o=mp.get(id);if(!o||(+c.ts||0)>=(+o.ts||0)||c.msgs.length>(o.msgs||[]).length)mp.set(id,c)}
    if(Array.isArray(b.del))for(const x of b.del.slice(0,500)){const id=String(x).slice(0,60);T[id]=Date.now();mp.delete(id)}
    const ks=Object.keys(T);if(ks.length>800)ks.sort((a,c)=>T[a]-T[c]).slice(0,ks.length-800).forEach(k=>delete T[k]);
    chPut([...mp.values()])}
   else if(Array.isArray(b.del)&&b.del.length){const T=tb(),mp=new Map(chGet().map(c=>[String(c.id),c]));for(const x of b.del.slice(0,500)){const id=String(x).slice(0,60);T[id]=Date.now();mp.delete(id)}chPut([...mp.values()])}
   for(const[k,l,ty]of[['stk',3e5,'a'],['ai',4e3,'o']]){if(b[k]==null)continue;if(ty==='a'?!Array.isArray(b[k]):(typeof b[k]!=='object'||Array.isArray(b[k])))return ER(r,400,'Format '+k+' salah');if(JSON.stringify(b[k]).length>l)return ER(r,413,'Data '+k+' terlalu besar');cl[k]=b[k]}
   if(b.prefs&&typeof b.prefs==='object'&&!Array.isArray(b.prefs)){let pf={};try{pf=JSON.parse(u.prf||'{}')}catch(e){}
    for(const k in b.prefs){if(!/^[A-Za-z0-9_:\-@.]{1,70}$/.test(k))continue;const x=b.prefs[k];if(!x||typeof x!=='object')continue;const t=+x.t||0;if(!pf[k]||t>=(+pf[k].t||0)){if(JSON.stringify(x.v===undefined?null:x.v).length>60000)continue;pf[k]={v:x.v===undefined?null:x.v,t}}}
    const ks=Object.keys(pf);if(ks.length>120)ks.sort((a,c)=>(pf[a].t||0)-(pf[c].t||0)).slice(0,ks.length-120).forEach(k=>delete pf[k]);
    let js=JSON.stringify(pf);if(js.length>4e5)return ER(r,413,'Pengaturan terlalu besar');u.prf=js}
   cl.t=Date.now();u.cls=JSON.stringify(cl);sv();return J(r,200,{ok:1,t:cl.t,n:chGet().length})}
  let pf={};try{pf=JSON.parse(u.prf||'{}')}catch(e){}
  return J(r,200,{...cl,chats:chGet(),prefs:pf,del:Object.keys(tb()),cw:!!u.cwp})}
 if(c==='logoutall'){u.ep++;sv();return J(r,200,{ok:1})}
 if(c==='delete'&&m==='POST'){delete db.users[u.id];delete db.mail[u.email];sv();return J(r,200,{ok:1})}
 if(c==='status'){
  if(S[2]==='del'){u.stat=null;sv();return J(r,200,{ok:1})}
  if(S[2]==='like'||S[2]==='view'){const t=db.users[String(b.id)];if(!t||!t.stat||Date.now()-t.stat.t>864e5)return ER(r,404,'Status sudah tidak ada');const L=S[2]==='like'?(t.stat.likes||=[]):(t.stat.views||=[]);const i=L.indexOf(u.id);
   if(S[2]==='like'){if(i>=0)L.splice(i,1);else L.push(u.id)}else if(i<0&&t.id!==u.id&&L.length<500)L.push(u.id);sv();return J(r,200,{liked:(t.stat.likes||[]).includes(u.id),nl:(t.stat.likes||[]).length,nv:(t.stat.views||[]).length})}
  if(m==='POST'){const k=b.k;if(k==='text'){if(!ok(b.b,200)||!b.b)return ER(r,400,'Teks status kosong atau terlalu panjang');if(mod(b.b)||mod(b.cap||''))return ER(r,403,'Status ditolak oleh bot keamanan')}else if(k==='img'){if(!ok(b.b,4e5)||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(b.b))return ER(r,400,'Foto status tidak valid');if(!ok(b.cap||'',200))return ER(r,400,'Keterangan terlalu panjang');if(mod(b.cap||''))return ER(r,403,'Keterangan ditolak')}else return ER(r,400,'Jenis status tidak valid');
   u.stat={k,b:b.b,bg:Math.max(0,Math.min(5,+b.bg|0)),fs:Math.max(0,Math.min(3,+b.fs|0)),cap:b.cap||'',t:Date.now(),likes:[],views:[]};sv();return J(r,200,{ok:1})}}
 if(c==='statuses'){const fr=x=>x&&x.stat&&Date.now()-x.stat.t<864e5,sd=x=>{const{likes=[],views=[],...r}=x.stat;return{...r,id:x.id,nl:likes.length,nv:views.length,liked:likes.includes(u.id)}};
  const me=fr(u)?{...sd(u),vn:(u.stat.views||[]).map(i=>db.users[i]&&db.users[i].name).filter(Boolean).slice(0,30)}:null;
  const list=u.fr.map(i=>db.users[i]).filter(fr).map(x=>({u:pub(x),s:sd(x)})),g=Object.values(db.users).filter(x=>x.id!==u.id&&!u.fr.includes(x.id)&&fr(x)).sort((a,b)=>b.stat.t-a.stat.t).slice(0,60).map(x=>({u:pub(x),s:sd(x)}));
  return J(r,200,{me,list,global:g})}
 if(c==='user'){const x=db.users[S[2]];return x?J(r,200,pub(x)):ER(r,404,'ID tidak ditemukan')}
 if(c==='friend'&&m==='POST'){const x=db.users[String(b.id)];if(!x||x.id===u.id)return ER(r,404,'ID tidak ditemukan');if(!u.fr.includes(x.id))u.fr.push(x.id);if(!x.fr.includes(u.id))x.fr.push(u.id);sv();return J(r,200,pub(x))}
 if(c==='unfriend'&&m==='POST'){const x=db.users[String(b.id)];u.fr=u.fr.filter(i=>i!==String(b.id));if(x)x.fr=x.fr.filter(i=>i!==u.id);sv();return J(r,200,{ok:1})}
 if(c==='chats')return J(r,200,u.fr.map(i=>db.users[i]).filter(Boolean).map(x=>{const L=db.dm[[u.id,x.id].sort().join('-')]||[],l=L[L.length-1],rd=(u.rd||{})[x.id]||0;const pv=!l?'':l.k==='text'?String(l.b).slice(0,60):l.k==='img'?'📷 Foto':l.k==='vid'?'🎥 Video':l.k==='stk'?'🌟 Stiker':l.k==='aud'?'🎤 Pesan suara':'📎 '+(l.n||'File');return{u:pub(x),p:pv,t:l?l.t:0,me:l?l.u===u.id:false,un:L.filter(m=>m.u===x.id&&m.t>rd).length}}).sort((a,b)=>b.t-a.t))
 if(c==='friends')return J(r,200,u.fr.map(i=>db.users[i]).filter(Boolean).map(pub));
 /* hapus pesan: POST /api/com/del atau /api/dm/<id>/del  body {i} */
 if(c==='zk')return zkRoute(r,u,m,b,S,P);
 if(c==='chs')return chsRoute(r,u,m,b,S,P);
 if(m==='POST'&&(c==='com'&&S[2]==='del'||c==='dm'&&S[3]==='del')){
  const id=+b.i,o=c==='dm'?S[2]:null;if(!isFinite(id))return ER(r,400,'ID pesan tidak valid');
  let L,key;if(c==='com')L=db.com;else{if(!db.users[o])return ER(r,404,'ID tidak ditemukan');key=[u.id,o].sort().join('-');L=db.dm[key]||[]}
  const ix=L.findIndex(x=>x.i===id);if(ix<0)return J(r,200,{ok:1,gone:1});
  const x=L[ix];if(x.u!==u.id&&!(c==='com'&&isRoot(u)))return ER(r,403,'Kamu hanya bisa menghapus pesanmu sendiri');
  L.splice(ix,1);sv();
  if(c==='com')cast({t:'del',i:id});else castU([u.id,o],{t:'del',p:key,i:id});
  return J(r,200,{ok:1})}
 if(c==='com'||c==='dm'){
  let L;if(c==='com')L=db.com;else{const o=S[2];if(!db.users[o])return ER(r,404,'ID tidak ditemukan');const tg=db.users[o],ap=isAB(u)&&isRoot(tg),rp2=isRoot(u)&&isAB(tg);
   if(ap&&m==='POST'){const n=Date.now();if(b.k!=='text'||String(b.b||'').length>500)return ER(r,400,'Selama di-ban hanya bisa kirim teks (maks 500 huruf)');u.bm=(u.bm||[]).filter(x=>n-x<36e5);if(u.bm.length>=20)return ER(r,429,'Terlalu banyak pesan, coba lagi nanti');if(u.bm.length&&n-u.bm[u.bm.length-1]<2000)return ER(r,429,'Pelan-pelan, tunggu 2 detik');u.bm.push(n)}
   if((ap||rp2)&&!u.fr.includes(o)){u.fr.push(o);tg.fr.includes(u.id)||tg.fr.push(u.id);sv()}
   if(!u.fr.includes(o))return ER(r,403,'Tambahkan dulu sebagai teman untuk chat pribadi');L=db.dm[[u.id,o].sort().join('-')]||=[]}
  if(m==='POST'){
   if(!valid(b.k,b.b,b.n))return ER(r,400,why(b.k,b.b,b.n));
   if(c==='com'){const e=postCom(u,b.k,b.b,b.n);if(e)return ER(r,403,e)}else{if(b.k==='aud'&&!isAdm(u)&&b.b.length>AUDM)return ER(r,413,'Pesan suara member maksimal 30 detik');const mm={i:Date.now()+Math.random(),t:Date.now(),u:u.id,k:b.k,b:b.b,n:b.n};L.push(mm);capMedia(L);castU([u.id,S[2]],{t:'dm',from:u.id,to:S[2],m:mm,u:{[u.id]:pub(u)}});if(L.length>300)L.splice(0,L.length-300);sv()}
   return J(r,200,{ok:1,m:[],u:{},ids:undefined,now:Date.now()})
  }
  if(c==='dm')(u.rd||={})[S[2]]=Date.now();
  const s=+P.get('since')||0,ms=L.filter(x=>x.t>s),us={};ms.forEach(x=>us[x.u]=pub(db.users[x.u]||{id:x.u,name:'?',role:'free'}));
  us.bot=BOT;return J(r,200,{m:ms,u:us,ids:L.map(x=>x.i),now:Date.now(),tos:c==='com'&&!s?TOS:undefined,day:c==='com'?db.cday:undefined,...(c==='com'?{slow:db.slow||0,lock:!!db.lock,pin:db.pin||null}:{})});
 }
 ER(r,404,'Tidak ditemukan');
}
