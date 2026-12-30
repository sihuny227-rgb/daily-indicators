// 매일 평가 갱신: node tools/update.mjs input.json  → data.json을 새로 쓴다.
// input: {today, per:{points:[["2026-12-29",17.52],...]}, cnn:{date,value,week,month}, mm:{date,value,prev}, us10y:{date,value},
//         headline, body:[문단...], watch:[...]}
// per/cnn/mm/us10y를 못 읽었으면 그 키를 뺀다. 지난 값이 원래 날짜 그대로 남는다.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const F=new URL('../data.json',import.meta.url);
const inp=JSON.parse(readFileSync(process.argv[2],'utf8')),old=existsSync(F)?JSON.parse(readFileSync(F,'utf8')):{raw:{},history:[]};
const isDay=s=>/^\d{4}-\d\d-\d\d$/.test(s),f=(x,d=2)=>+x.toFixed(d),back=d=>`${d.slice(0,4)-5}${d.slice(4)}`;
const need=(c,m)=>{if(!c)throw Error(m)};
need(isDay(inp.today),'today');need(inp.headline&&inp.body?.length&&inp.watch?.length,'headline/body/watch 필요');
async function fred(id){
  const r=await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${back(inp.today)}`,{signal:AbortSignal.timeout(30000)});
  need(r.ok,`FRED ${id} ${r.status}`);
  const p=(await r.text()).trim().split('\n').slice(1).map(l=>l.trim().split(',')).filter(x=>x[1]&&x[1]!=='.').map(x=>[x[0],+x[1]]);
  need(p.length>1000,`FRED ${id} 표본 ${p.length}`);
  const [date,value]=p.at(-1),at=n=>{const t=new Date(new Date(date)-n*864e5).toISOString().slice(0,10);return p.filter(x=>x[0]<=t).at(-1)[1]};
  return{date,value:f(value),month:f(at(30)),year:f(at(365)),pct:Math.round(p.filter(x=>x[1]<value).length/p.length*100)};
}
function sigma(points){
  let p=points.map(([d,v])=>[d,+v]).sort((a,b)=>a[0]<b[0]?-1:1);const last=p.at(-1);
  // 최신값과 14일 안으로 붙은 점은 겹치는 표본이라 뺀다
  p=p.filter(x=>x[0]>=back(last[0])&&(x===last||new Date(last[0])-new Date(x[0])>14*864e5));
  const v=p.map(x=>x[1]),n=v.length;need(n>=25&&v.every(x=>x>5&&x<50),`선행 PER 표본 이상 (${n})`);
  const mean=v.reduce((a,b)=>a+b)/n,sd=Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/(n-1));
  return{date:last[0],value:f(last[1]),mean:f(mean),sd:f(sd),z:f((last[1]-mean)/sd),n};
}
const raw={...old.raw},warn=[];
await Promise.all([['curve','T10Y2Y'],['tp','THREEFYTP10'],['real','DFII10']].map(async([k,id])=>{try{raw[k]=await fred(id)}catch(e){warn.push(e.message)}}));
if(inp.per)raw.per=sigma(inp.per.points);
for(const k of['cnn','mm','us10y'])if(inp[k]){need(isDay(inp[k].date)&&Number.isFinite(inp[k].value),k);raw[k]=inp[k]}
for(const k of['cnn','mm'])need(raw[k]?.value>=0&&raw[k].value<=100,k+' 범위');
for(const k of['curve','tp','real','per'])need(raw[k],k+' 없음');
const s=(good,bad)=>good?1:bad?-1:0,sg=x=>(x>0?'+':x<0?'−':'')+Math.abs(x),{per,curve,tp,real,cnn,mm}=raw;
const items=[
 {name:'선행 PER',value:`${per.value}배`,note:`5년 평균 대비 ${sg(per.z)}σ`,date:per.date,score:s(per.z<=-1,per.z>=1)},
 {name:'실질금리(TIPS 10년)',value:`${real.value}%`,note:`최근 5년의 ${real.pct}%보다 높음, 1년 전 ${real.year}%`,date:real.date,score:s(real.pct<=40,real.pct>=80)},
 {name:'기간 프리미엄',value:`${tp.value}%`,note:`최근 5년의 ${tp.pct}%보다 높음, 1년 전 ${tp.year}%`,date:tp.date,score:s(tp.pct<=40,tp.pct>=80)},
 {name:'10년–2년 금리차',value:`${sg(curve.value)}%p`,note:`1년 전 ${sg(curve.year)}%p`,date:curve.date,score:s(curve.value>.5,curve.value<0)},
 {name:'CNN 공포·탐욕',value:`${cnn.value}`,note:cnn.month!=null?`1달 전 ${cnn.month}`:'',date:cnn.date,score:s(cnn.value<=25,cnn.value>=75)},
 {name:'MacroMicro 미국 심리',value:`${mm.value}`,note:mm.prev!=null?`직전 ${mm.prev}`:'',date:mm.date,score:s(mm.value<=20,mm.value>=80)}];
const score=items.reduce((a,i)=>a+i.score,0),verdict=score>=2?'우호적':score<=-2?'부담':'중립';
const history=[...old.history.filter(h=>h.date!==inp.today),{date:inp.today,verdict,score,z:per.z}].sort((a,b)=>a.date<b.date?-1:1).slice(-60);
writeFileSync(F,JSON.stringify({date:inp.today,verdict,score,headline:inp.headline,body:inp.body,watch:inp.watch,items,raw,history},null,1)+'\n');
console.log(verdict,score,JSON.stringify(raw),warn.length?'경고: '+warn.join('; '):'');
