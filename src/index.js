const bars={"1m":60000,"5m":300000,"15m":900000,"1H":3600000,"4H":14400000,"1Dutc":86400000};
const inst="BTC-USDT-SWAP";
async function init(db){
 await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS candles (exchange TEXT, instrument TEXT, bar TEXT, ts INTEGER, o REAL,h REAL,l REAL,c REAL,vol REAL,base_vol REAL,quote_vol REAL, PRIMARY KEY(exchange,instrument,bar,ts))"),db.prepare("CREATE TABLE IF NOT EXISTS collector_status (bar TEXT PRIMARY KEY, checked INTEGER, success INTEGER, message TEXT)")]);
}
async function collect(env,now){
 const db=env.DB; await init(db);
 for(const [bar,ms] of Object.entries(bars)){
  const old=await db.prepare("SELECT MAX(ts) AS latest FROM candles WHERE exchange='OKX' AND instrument=? AND bar=?").bind(inst,bar).first();
  const expected=Math.floor(now/ms)*ms-ms;
  if(old?.latest>=expected) continue;
  try{
   const res=await fetch("https://www.okx.com/api/v5/market/candles?instId="+inst+"&bar="+bar+"&limit=100",{signal:AbortSignal.timeout(8000)});
   if(!res.ok)throw Error("HTTP "+res.status);
   const j=await res.json(); if(j.code!=="0"||!Array.isArray(j.data))throw Error("API "+j.code);
   const rows=j.data.filter(r=>Array.isArray(r)&&r[8]==="1"&&r.slice(0,8).every(v=>v!==""&&Number.isFinite(Number(v)))&&Number(r[0])+ms<=now);
   if(!rows.length)throw Error("No confirmed candles");
   const q=db.prepare("INSERT OR IGNORE INTO candles VALUES ('OKX',?,?,?,?,?,?,?,?,?,?)");
   const pending=rows.filter(r=>!old?.latest||Number(r[0])>old.latest-2*ms);
   for(let i=0;i<pending.length;i+=40)await db.batch(pending.slice(i,i+40).map(r=>q.bind(inst,bar,...r.slice(0,8).map(Number))));
   const latest=Math.max(...rows.map(r=>Number(r[0])));
   const gap=old?.latest&&Math.min(...rows.map(r=>Number(r[0])))>old.latest+ms;
   await db.prepare("INSERT OR REPLACE INTO collector_status VALUES (?,?,?,?)").bind(bar,now,latest>=expected&&!gap?1:0,gap?"歷史缺口待補":latest<expected?"行情延遲":"已收盤K線已保存").run();
  }catch(e){await db.prepare("INSERT OR REPLACE INTO collector_status VALUES (?,?,0,?)").bind(bar,now,String(e).slice(0,180)).run();}
 }
}
const headers={"Cache-Control":"no-store"};
export default {
 async scheduled(event,env,ctx){ctx.waitUntil(collect(env,Date.now()));},
 async fetch(request,env){
  try{
   const u=new URL(request.url);
   if(!env.DB)return Response.json({error:"DB binding missing"},{status:503});
   const db=env.DB;
   await init(db);
   const stats=await db.prepare("SELECT bar,COUNT(*) AS total,MIN(ts) AS first,MAX(ts) AS latest FROM candles WHERE exchange='OKX' AND instrument=? GROUP BY bar").bind(inst).all();
   const status=await db.prepare("SELECT * FROM collector_status").all();
   const now=Date.now();
   const data=Object.entries(bars).map(([bar,ms])=>{
    const s=stats.results.find(x=>x.bar===bar)||{};const t=status.results.find(x=>x.bar===bar)||{};
    const expected=Math.floor(now/ms)*ms-ms;
    return {bar,total:s.total||0,first:s.first||null,latest:s.latest||null,expected,coverage:s.total?Math.min(100,100*s.total/(1+(s.latest-s.first)/ms)):0,lag_ms:s.latest?Math.max(0,expected-s.latest):null,checked:t.checked||null,message:t.message||"等待排程",success:t.success===1};
   });
   if(u.pathname==="/api/status")return Response.json({exchange:"OKX",instrument:inst,time:new Date(now).toISOString(),data},{headers});
   if(u.pathname==="/api/candles"){
    const bar=u.searchParams.get("bar")||"5m";if(!Object.hasOwn(bars,bar))return Response.json({error:"Invalid bar"},{status:400});
    const limit=Math.min(300,Math.max(1,Number(u.searchParams.get("limit"))||100));
    const r=await db.prepare("SELECT * FROM candles WHERE exchange='OKX' AND instrument=? AND bar=? ORDER BY ts DESC LIMIT ?").bind(inst,bar,Math.floor(limit)).all();
    return Response.json({exchange:"OKX",instrument:inst,bar,data:r.results.reverse()},{headers});
   }
   if(u.pathname!=="/")return new Response("Not found",{status:404});
   const esc=x=>String(x).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
   const fmt=x=>x?new Date(x).toLocaleString("zh-TW",{timeZone:"Asia/Taipei"}):"尚無";
   return new Response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="60"><title>YJ Market Data Center</title><style>body{background:#10201f;color:#e9f5f1;font:16px system-ui;padding:16px;max-width:760px;margin:auto}article{background:#19332f;padding:16px;margin:12px 0;border-radius:12px}small{color:#a9c9c0}a{color:#68e4c2}</style><h1>YJ Market Data Center</h1><p>OKX BTC-USDT-SWAP｜唯讀行情｜每分鐘排程</p><p>Bitget 403、Gate 429：暫停高頻請求。未接實盤。</p>'+data.map(x=>'<article><b>'+x.bar+' ｜ '+x.total+' 根</b><p>最後收盤K線起點：'+fmt(x.latest)+'</p><p>已存區間完整率：'+x.coverage.toFixed(1)+'%｜延遲：'+(x.lag_ms===null?'未知':x.lag_ms/60000+' 分鐘')+'</p><small>'+esc(x.message)+'｜檢查 '+fmt(x.checked)+'</small></article>').join('')+'<p><a href="/api/status">JSON 狀態</a> · <a href="/api/candles?bar=5m">5M K線</a></p><p>目前僅收集K線；長期歷史補抓、OI、CVD及其他資金面尚未啟用。</p></html>',{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
  }catch(e){return Response.json({status:"initializing or database error",message:String(e).slice(0,180)},{status:503,headers});}
 }
};