export default {
 async fetch(request) {
  const sources={
   Bitget:"https://api.bitget.com/api/v2/mix/market/candles?symbol=BTCUSDT&productType=USDT-FUTURES&granularity=5m&limit=10",
   Gate:"https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=BTC_USDT&interval=5m&limit=10",
   OKX:"https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=5m&limit=10"
  };
  const results=await Promise.all(Object.entries(sources).map(async ([exchange,url])=>{
   try {
    const res=await fetch(url,{signal:AbortSignal.timeout(8000)});
    const raw=await res.text(); let data;
    try {data=JSON.parse(raw)} catch {data=raw.slice(0,300)}
    const rows=exchange==="Gate"?data:data?.data;
    const success=res.ok&&Array.isArray(rows)&&rows.length>0;
    return {exchange,status:res.status,success,candles:success?rows.length:0,data};
   } catch(e){return {exchange,success:false,error:String(e)}}
  }));
  return Response.json({system:"YJ Market Data Center",mode:"API connection test",time:new Date().toISOString(),results});
 }
};