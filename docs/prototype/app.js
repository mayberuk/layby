const I=%%ICONS%%;
const $=(q,r=document)=>r.querySelector(q),$$=(q,r=document)=>[...r.querySelectorAll(q)];
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ico=n=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const FAV={cal:['calendar-days','#1d7a5f'],pr:['git-pull-request-arrow','#d9541e'],doc:['file-text','#2f6fd0'],web:['book-open','#24808c'],find:['search','#5f6b7a'],shop:['shopping-bag','#8b3fa8'],loc:['square-terminal','#3f4a5a'],bill:['receipt','#a8560b'],chart:['chart-line','#b8640c'],set:['list-filter','#5f6b7a'],lock:['lock','#5f6b7a']};
const fav=k=>`<span class="fav" style="--f:${FAV[k][1]}">${ico(FAV[k][0])}</span>`;
const TINT=['#f0b27a','#b9a5ea','#8fbcf0','#eda0c4','#8fd0b0','#e6cf6e'];
const GREY='#b3b9c0';
const PROFILES=['Acme','Freelance','Home'];

const NAME='Layby';
const mark=()=>'<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6.500" fill="var(--ac)"/><path d="M20.500 16.500h-17M17.500 16.500c-4 0-3.500-8-8-8h-6" fill="none" stroke="var(--on)" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* Hours are counted from midnight on a Tuesday, and the demo opens at 2:10 pm that day. */
const DAY=['Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday','Monday'];
const day=h=>Math.floor(h/24),today=()=>day(S.now);
const clock=h=>{const m=Math.round(h*60)%1440,q=Math.floor(m/60);return `${q%12||12}:${String(m%60).padStart(2,'0')} ${q<12?'am':'pm'}`};
const dayOf=h=>{const d=day(h)-today();return d==0?'today':d==1?'tomorrow':(d>6?'next ':'')+DAY[day(h)%7]};
const when=h=>`${dayOf(h)}, ${clock(h)}`,cap=s=>s.replace(/^./,c=>c.toUpperCase());
const LIFE={0.3333:'20 minutes',2:'2 hours',12:'12 hours',24:'1 day',72:'3 days',336:'2 weeks'};
const left=h=>h<1?`${Math.max(1,Math.round(h*60))} min`:h<36?`${Math.round(h)} h`:`${Math.round(h/24)} days`;

let rid=0;
const R=(on,any,c,act)=>({id:'r'+rid++,on,any,c,do:act});
const fresh=()=>{rid=0;return{now:14+1/6,screen:'tabs',view:'tabs',q:'',w:'',cell:'1.9',cur:'m1',note:null,join:false,rest:72,sleep:12,nap:false,open:true,
 tabs:[{id:'m1',k:'pr',t:'!471 Retry backoff',u:'gitlab.acme.example/pay/471',idle:0},
 {id:'m2',k:'pr',t:'!482 Fix flaky test',u:'gitlab.acme.example/pay/482',idle:9},
 {id:'m3',k:'pr',t:'!479 Rate limits',u:'gitlab.acme.example/pay/479',idle:58},
 {id:'c1',k:'loc',t:'localhost:4100',u:'localhost:4100',idle:3},
 {id:'d1',k:'doc',t:'Retry design doc',u:'docs.example.com/retry-design',idle:40},
 {id:'k1',k:'shop',t:'Q1 keyboard, on sale',u:'keebshop.example/q1',idle:31},
 {id:'s1',k:'find',t:'jitter vs backoff',u:'search.example/?q=jitter',idle:1.3},
 {id:'d2',k:'web',t:'Backoff in Go, explained',u:'goblog.example/backoff',idle:16,from:'m1'},
 {id:'d3',k:'web',t:'Go time package',u:'pkg.example/time',idle:30},
 {id:'cal',k:'cal',t:'Calendar, this week',u:'calendar.example/week',idle:5}],
 later:[],
 old:[{id:'o1',k:'web',t:'Connection pool limits, explained',u:'pgnotes.example/pools',why:'Unused for 2 weeks'},
 {id:'o2',k:'pr',t:'!465 Idempotency keys',u:'gitlab.acme.example/pay/465',why:'Unused for 3 days'},
 {id:'o3',k:'bill',t:'Invoice 2041 for Bright Co',u:'billing.example/2041',why:'Unused for 1 day'},
 {id:'o4',k:'chart',t:'Checkout error rate',u:'metrics.acme.example/checkout',why:'Same address as another tab'}],
 rules:[R('open',0,[{f:'like',v:'gitlab.acme.example/pay/*',ex:'gitlab.acme.example/pay/471'}],[{a:'group',v:'g0'},{a:'close',v:72}]),
 R('open',0,[{f:'site',v:'localhost'}],[{a:'group',v:'g1'},{a:'close',v:12}]),
 R('open',1,[{f:'site',v:'docs.example.com'},{f:'site',v:'pgnotes.example'}],[{a:'group',v:'g2'},{a:'close',v:336}]),
 R('open',0,[{f:'title',v:'on sale'}],[{a:'group',v:'g3'},{a:'close',v:72}]),
 R('open',0,[{f:'site',v:'search.example'}],[{a:'close',v:2}]),
 R('link',0,[{f:'site',v:'keebshop.example'}],[{a:'profile',v:'Home'}]),
 R('link',0,[{f:'site',v:'gitlab.acme.example'}],[{a:'profile',v:'Acme'}]),
 R('open',0,[{f:'site',v:'calendar.example'}],[{a:'pin'}])],
 order:['g0','g1','g2','g3','rest','nap'],
 groups:['Reviews','Claude','Reading','Errands'].map((n,i)=>({id:'g'+i,n,c:TINT[i]})),naming:'',
 links:true,step:'',helper:'ok',card:true,offer:null,edit:'',start:false,tip:'r4',lastP:'Acme',other:'last',sent:{},to:'',lk:null}};
let S=fresh();

const tab=id=>S.tabs.find(t=>t.id==id),cur=()=>tab(S.cur),rule=id=>S.rules.find(r=>r.id==id),of=on=>S.rules.filter(r=>r.on==on),grp=id=>S.groups.find(g=>g.id==id);
const host=u=>u.split(/[/:]/)[0].toLowerCase();
const glob=v=>new RegExp('^'+v.toLowerCase().split('*').map(s=>s.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$');
function test(c,t){const v=c.v.trim(),l=v.toLowerCase();if(!v)return false;
 if(c.f=='site')return host(t.u)==l;if(c.f=='like')return glob(v).test(t.u.toLowerCase());if(c.f=='title')return t.t.toLowerCase().includes(l);
 try{return new RegExp(v,'i').test(c.f=='regex'?t.u:t.t)}catch{return false}}
const broken=c=>{if(!/regex/.test(c.f))return false;try{new RegExp(c.v);return false}catch{return true}};
const hits=(r,t)=>r.c.length>0&&(r.any?r.c.some(c=>test(c,t)):r.c.every(c=>test(c,t)));
const act=(r,a)=>r.do.find(d=>d.a==a);
/* Each action is settled on its own: the highest matching rule that has that action decides it, link rules first. */
function decide(t,a,link){const own=[...(link?of('link'):[]),...of('open')].find(r=>act(r,a)&&hits(r,t));if(own||a!='group'||!S.join)return own;const f=t.from&&tab(t.from);return f?S.rules.find(r=>r.on=='open'&&act(r,a)&&hits(r,f)):own}
const pinned=t=>t.pin??!!decide(t,'pin',t.app);
const spot=t=>{const r=decide(t,'place',t.app);return r?act(r,'place').v:''};
/* Chrome keeps pinned tabs first and never inside a group, so a pin beats any group. */
const group=t=>{if(pinned(t))return '';const r=decide(t,'group',t.app);return r&&grp(act(r,'group').v)?.n.trim()||''};
const life=t=>{const r=decide(t,'close',t.app);return +(r?act(r,'close').v:S.rest)};
const stays=t=>!!t.keep||pinned(t)||!!decide(t,'keep',t.app);
/* A rule edit can make a tab overdue at once. The floor leaves 15 minutes to notice. */
const rem=t=>stays(t)?Infinity:Math.max(.25,life(t)-t.idle);
const lifeName=l=>LIFE[l]||left(l);
/* Only tabs that no rule speaks for go dormant, so a rule always wins. */
const dormant=t=>t.id!=S.cur&&!t.back&&!stays(t)&&!covered(t)&&!group(t)&&!decide(t,'close',t.app)&&t.idle+.01>=S.sleep;

const val=(x,c='')=>`<span class="w ${c}">${x}</span>`;
const row=(t,end,a='go',sub='')=>`<li><button class="hit" data-a="${a}" data-v="${t.id}" title="${esc(t.t)}">${fav(t.k)}<span class="n"><span class="tt">${esc(t.t)}</span>${sub}</span>${end}</button></li>`;
const sec=(h,l)=>l.length?`<section><h4>${h}</h4><ul>${l.join('')}</ul></section>`:'';
const snoozed=()=>[...S.later].sort((a,b)=>a.at-b.at);
const lateRow=t=>row(t,val(t.pipe?'After pipeline':`${cap(dayOf(t.at)).replace(/^(?!Today)(\w{3})\w*day$/,'$1')} ${clock(t.at).replace(':00','')}`),'wake');
const bk='<button class="bk" data-a="view" data-v="tabs" aria-label="Back to tabs">';
const covered=t=>S.rules.find(r=>r.on=='open'&&hits(r,t));

const V={
tabs(){const c=cur(),g=group(c),o=S.tabs.filter(t=>t!=c&&!t.back).sort((x,y)=>rem(x)-rem(y)),end=t=>day(S.now+Math.min(rem(t),1e6))-today(),one=t=>row(t,val(pinned(t)?'Pinned':stays(t)?'Kept':rem(t)==Infinity?'No limit':left(rem(t)),rem(t)<10?'soon':''),'go',dormant(t)?'<small>Dormant</small>':'');
 return `<div class="now"><div class="id">${fav(c.k)}<div><b title="${esc(c.t)}">${esc(c.t)}</b><small>${g?`${esc(g)}, `:pinned(c)?'Pinned, ':''}${rem(c)==Infinity?'stays open':`closes after ${lifeName(life(c))} unused`}</small></div><button class="u" data-a="ruleFor">${covered(c)?'Edit rule':'Make a rule'}</button></div>
 <div class="acts"><button class="btn main" data-a="view" data-v="snooze" title="Alt+S">${ico('alarm-clock')}Snooze</button><button class="btn" data-a="keep" aria-pressed="${!!c.keep}" title="Never close this tab" ${pinned(c)?'disabled':''}>${ico('timer-off')}${c.keep?'Kept':'Keep'}</button><button class="btn" data-a="pin" aria-pressed="${pinned(c)}" title="Pin to the start of the tab bar">${ico('pin')}${pinned(c)?'Pinned':'Pin'}</button><button class="btn" data-a="view" data-v="move">${ico('arrow-right-left')}Move</button></div></div>
 <div class="scroll">${sec('Just back',S.tabs.filter(t=>t.back&&t!=c).map(t=>row(t,val('Snoozed until now'))))}${sec('Coming back',snoozed().map(lateRow))}${sec('Closes today',o.filter(t=>end(t)==0).map(one))}${sec('Closes tomorrow',o.filter(t=>end(t)==1).map(one))}${sec('Later',o.filter(t=>end(t)>1).map(one))}</div>
 <button class="foot" data-a="view" data-v="closed"><span>Closed tabs</span>${val(S.old.length)}${ico('chevron-right')}</button>`},
snooze(){const at=target(),H=[['9 am',9],['2 pm',14],['6 pm',18]],D=[0,1,2,3,4,5,6];
 return `<div class="scroll wk"><p class="say">${fav(cur().k)}<span class="tt">${esc(cur().t)}</span></p><div class="grid" role="group" aria-label="Day and time"><span></span>${D.map(d=>`<span>${DAY[(today()+d)%7].slice(0,3)}</span>`).join('')}${H.map(([n,h])=>`<span>${n}</span>${D.map(d=>{const x=(today()+d)*24+h;return `<button data-a="cell" data-v="${d}.${h}" aria-label="${cap(when(x))}" aria-pressed="${x==at}" ${x<=S.now?'disabled':''}></button>`}).join('')}`).join('')}</div>
 ${at?`<button class="btn main wide" data-a="snooze">Snooze until ${when(at)}</button>`:'<p class="none">Try “fri 2pm”, “tomorrow” or “in 3 hours”.</p>'}${S.cur=='m1'&&S.now<14.4?`<button class="btn wide" data-a="pipe">${ico('git-pull-request-arrow')}When its pipeline finishes</button>`:''}</div>`},
closed:()=>`<div class="hd">${bk}${ico('arrow-left')}</button><h3>Closed tabs</h3>${S.old.length?'<button class="u" data-a="clear">Clear all</button>':''}</div><div class="scroll">${S.old.length?`<ul class="rm">${S.old.map(t=>row(t,val('Reopen','do'),'reopen',`<small>${esc(t.why)}</small>`).replace('</li>',`<button class="bk" data-a="forget" data-v="${t.id}" aria-label="Remove ${esc(t.t)} from this list" title="Remove from this list">${ico('x')}</button></li>`)).join('')}</ul>`:'<p class="none">Tabs you or the timer close are kept here.</p>'}</div>`,
move:()=>`<div class="hd">${bk}${ico('arrow-left')}</button><h3>Move to another profile</h3></div><div class="scroll">${S.helper!='ok'?`<p class="none">Moving a tab needs Layby’s helper, which ${S.helper=='none'?'isn’t installed':'isn’t answering'}.</p><button class="btn wide" data-a="toHelper">${S.helper=='none'?'Set up the helper':'See what to do'}</button></div>`:`<p class="none">${esc(cur().t)} closes in Acme and opens there.</p>${['Freelance','Home'].map(p=>`<button class="hit tall" data-a="move" data-v="${p}">${ico('user-round')}<span class="n">${p}</span></button>`).join('')}</div>`}`,
find(){const q=S.q.trim().toLowerCase(),mk=s=>{const i=s.toLowerCase().indexOf(q);return i<0?esc(s):esc(s.slice(0,i))+'<mark>'+esc(s.slice(i,i+q.length))+'</mark>'+esc(s.slice(i+q.length))};
 const l=[...S.tabs.map(t=>[t,'go',dormant(t)?'Dormant':'Open']),...S.later.map(t=>[t,'wake','Snoozed']),...S.old.map(t=>[t,'reopen','Closed'])].filter(([t])=>[t.t,t.u,group(t)].join(' ').toLowerCase().includes(q));
 return `<div class="scroll">${l.length?`<ul>${l.map(([t,a,w])=>`<li><button class="hit" data-a="${a}" data-v="${t.id}">${fav(t.k)}<span class="n"><span class="tt">${mk(t.t)}</span><small>${mk(t.u)}</small></span>${val(w)}</button></li>`).join('')}</ul>`:`<p class="none">Nothing matches “${esc(S.q)}”. Try a word from the title or the address.</p>`}</div>`}};

function parse(s){s=s.trim().toLowerCase();let m=s.match(/^in (\d+)\s*(m|h|d)/);if(m)return S.now+m[1]*{m:1/60,h:1,d:24}[m[2]];
 let d=null;if(/^tod|^ton/.test(s))d=0;else if(/^tom/.test(s))d=1;else{const i=DAY.findIndex(x=>s.startsWith(x.slice(0,3).toLowerCase()));if(i>=0)d=(i-today()%7+7)%7||7}
 m=s.replace(/^[a-z]+/,'').match(/(\d{1,2})(?::(\d\d))?\s*(am|pm)?/);let h=/^ton/.test(s)?20:9;
 if(m){h=+m[1];if(h>23||+(m[2]||0)>59)return null;if(m[3]){if(h>12||!h)return null;h=h%12+(m[3]=='pm'?12:0)}else if(h<7)h+=12;h+=(m[2]||0)/60}else if(d==null)return null;
 const base=today()*24;if(d==null)d=base+h>S.now?0:1;const at=base+d*24+h;return at>S.now?at:null}
const target=()=>{if(S.w.trim())return parse(S.w);const [d,h]=S.cell.split('.').map(Number);return (today()+d)*24+h};

const pageOf=t=>t.k=='pr'?`<h2>${esc(t.t)}</h2><p>${t.id=='m1'?`Opened by you, waiting for Dana. ${S.now<14.4?'Pipeline running, about 14 minutes left.':'Pipeline passed.'}`:'Opened by Dana, waiting for you. Pipeline passed.'}</p><pre>internal/retry/backoff.go

func Next(attempt int) time.Duration {
<del>-   return base * time.Duration(attempt)</del>
<ins>+   d := base &lt;&lt; attempt</ins>
<ins>+   if d &gt; maxDelay {</ins>
<ins>+     d = maxDelay</ins>
<ins>+   }</ins>
<ins>+   return d/2 + jitter(d/2)</ins>
}</pre>`:`<h2>${esc(t.t)}</h2><p>${esc(t.u)}</p>`;
const chrome=(tabs,addr,who,tool,page,extra='')=>`<div class="strip">${tabs}</div><div class="cbar"><div class="addr">${esc(addr)}</div>${tool}<span class="who" title="${who} profile">${who}</span></div>${extra}<div class="cpage">${page}</div>`;
const one=(k,t)=>`<div class="ct on">${fav(k)}<span>${esc(t)}</span></div>`;
const tool=(lit,a='')=>`<button class="tool${lit?' lit':''}" ${a||'tabindex="-1"'} aria-label="${NAME}">${mark()}</button>`;
function strip(){const ct=t=>`<button class="ct${pinned(t)?' pin':''}${t.id==S.cur?' on':''}" data-a="go" data-v="${t.id}" title="${esc(t.t)}">${fav(t.k)}<span>${esc(t.t)}</span></button>`;
 const rank=t=>({start:0,end:2})[spot(t)]??1,nap=S.tabs.filter(dormant),free=S.tabs.filter(t=>!pinned(t)&&!group(t)&&!nap.includes(t)),at=n=>free.filter(t=>rank(t)==n).map(ct).join('');
 return S.tabs.filter(pinned).map(ct).join('')+at(0)+S.order.map(id=>{if(id=='rest')return `<div class="free" data-ord="rest">${at(1)}</div>`;
  if(id=='nap')return nap.length?`<div class="cg" data-ord="nap" style="--t:${GREY}"><button class="cl" draggable="true" data-drag="nap" data-a="nap" aria-expanded="${S.nap}"><b>Dormant ${nap.length}</b></button>${S.nap?nap.map(ct).join(''):''}</div>`:'';
  const g=grp(id),n=g?.n.trim(),l=n?S.tabs.filter(t=>group(t)==n).sort((a,b)=>rank(a)-rank(b)):[];
  return l.length?`<div class="cg" data-ord="${id}" style="--t:${g.c}"><span class="cl" draggable="true" data-drag="${id}"><b>${esc(n)}</b></span>${l.map(ct).join('')}</div>`:''}).join('')+at(2)}

const LINKS={a:{k:'pr',t:'!482 Fix flaky test',u:'gitlab.acme.example/pay/482'},b:{k:'shop',t:'Switches, back in stock',u:'keebshop.example/switches'},c:{k:'doc',t:'Offsite ideas',u:'docs.example.com/offsite'},d:{k:'doc',t:'Payments roadmap',u:'docs.example.com/payments-roadmap',only:'Freelance'}};
const F={site:'site is',like:'address is like',title:'title contains',regex:'address matches regex',tregex:'title matches regex'};
const DO={group:'put it in the group',pin:'pin it',place:'place it at the',close:'close it after',keep:'never close it',profile:'open it in the profile'};
const opts=(o,v)=>o.map(([k,t])=>`<option value="${k}"${k==v?' selected':''}>${t}</option>`).join('');
const lives=()=>Object.entries(LIFE).sort((a,b)=>a[0]-b[0]),lifes=v=>opts(lives(),v);

const ifText=r=>{const l=r.c.map((c,i)=>`${i&&r.c[i-1].f==c.f?'':F[c.f]+' '}<b>${esc(c.v.trim()||'…')}</b>`);return cap(l.join(r.any?' or ':' and '))};
const doText=r=>r.do.map(d=>d.a=='group'?(grp(d.v)?.n.trim()?`<span class="chip" style="--t:${grp(d.v).c}">${esc(grp(d.v).n)}</span>`:''):d.a=='close'?`<span>closes after ${lifeName(d.v)}</span>`:d.a=='keep'?'<span>never closes</span>':d.a=='pin'?`<span class="pn">${ico('pin')}pinned</span>`:d.a=='place'?`<span>at the ${d.v}</span>`:`<span>opens in ${esc(d.v)}</span>`).filter(Boolean).join('')||'<span class="m">Nothing yet</span>';
const seen=r=>S.tabs.filter(t=>hits(r,t));

/* The address is shown in parts only while it still lines up with the example it came from. */
function parts(c){if(c.f!='like'||!c.ex||c.text)return null;const v=c.v.split('/'),e=c.ex.split('/');return v.length==e.length&&v.every((s,i)=>s=='*'||s==e[i])?e.map((s,i)=>[s,v[i]=='*']):null}
function cond(r,c,i){const p=parts(c),ph={site:'docs.example.com',like:'example.com/docs/*',title:'invoice',regex:'pay/\\d+',tregex:'PAY-\\d+'}[c.f];
 return `<div class="ln">${i?`<select class="join" data-re data-in="${r.id}.any" aria-label="And or or">${opts([['','and'],['1','or']],r.any?'1':'')}</select>`:'<span class="kw">where</span>'}
 <select data-re data-in="${r.id}.c.${i}.f" aria-label="What to look at">${opts(Object.entries(F),c.f)}</select>
 ${p?`<span class="parts" role="group" aria-label="Address parts. Press one to match anything there.">${p.map(([s,any],j)=>`${j?'<i>/</i>':''}<button data-a="part" data-v="${r.id}.${i}.${j}" aria-pressed="${any}" title="${any?`Was ${esc(s)}. Click to match it exactly`:'Click to match anything here'}">${any?'anything':esc(s)}</button>`).join('')}</span><button class="u" data-a="text" data-v="${r.id}.${i}">Type it</button>`:`<input class="v${/regex|like/.test(c.f)?' code':''}" data-in="${r.id}.c.${i}.v" value="${esc(c.v)}" placeholder="${esc(ph)}" aria-label="Value" spellcheck="false">`}
 ${r.c.length>1?`<button class="bk" data-a="uncond" data-v="${r.id}.${i}" aria-label="Remove this condition">${ico('x')}</button>`:''}<small class="bad" data-bad="${r.id}.${i}"></small></div>`}
function groupPick(r,d,i){const g=grp(d.v),dot=`<i style="--t:${g?.c||'var(--line)'}"></i>`;
 if(g&&S.naming==g.id)return `<span class="gp">${dot}<input class="v" data-in="g.${g.id}.n" value="${esc(g.n)}" placeholder="Name" aria-label="Group name"></span><button class="u" data-a="pickGroup" data-v="${r.id}.${i}">Choose from list</button>`;
 return `<span class="gp">${dot}<select data-group="${r.id}.${i}" data-in="${r.id}.do.${i}.v" aria-label="Group">${g?'':'<option value="">Choose a group</option>'}${opts(S.groups.map(x=>[x.id,esc(x.n)]),d.v)}<option value="+">New group…</option></select></span>${g?`<button class="u" data-a="rename" data-v="${g.id}">Rename</button>`:''}`}
function doLine(r,d,i){return `<div class="ln"><span class="kw">${i?'and':'Then'}</span><span>${DO[d.a]}</span>${d.a=='group'?groupPick(r,d,i):d.a=='close'?`<select data-in="${r.id}.do.${i}.v" aria-label="Time unused">${lifes(d.v)}</select><span>unused</span>`:d.a=='profile'?`<select data-in="${r.id}.do.${i}.v" aria-label="Profile">${opts(PROFILES.map(p=>[p,p]),d.v)}</select>`:d.a=='place'?`<select data-in="${r.id}.do.${i}.v" aria-label="Where">${opts([['start','start'],['end','end']],d.v)}</select><span>of ${act(r,'group')?'its group':'the tab bar'}</span>`:''}<button class="bk" data-a="undo1" data-v="${r.id}.${i}" aria-label="Remove this action">${ico('x')}</button>${d.a=='pin'?'<small class="bad">Pinned tabs come first, sit outside groups, and never close.</small>':''}</div>`}
function editor(r,i,n){const more=Object.keys(DO).filter(a=>!act(r,a)&&!(a=='profile'&&r.on=='open')&&!(a!='profile'&&act(r,'pin'))&&!(a=='keep'&&act(r,'close'))&&!(a=='close'&&act(r,'keep')));
 return `<div class="ed" data-ed="${r.id}"><div class="say2"><div class="ln"><span class="kw">When</span><span>I open</span><select data-re data-in="${r.id}.on" aria-label="What starts this rule">${opts([['open','a tab'],['link','a link from another app']],r.on)}</select></div>
 ${r.c.map((c,j)=>cond(r,c,j)).join('')}<div class="ln"><span class="kw"></span><button class="u" data-a="cond" data-v="${r.id}">Add a condition</button></div>
 <div class="then">${r.do.map((d,j)=>doLine(r,d,j)).join('')}
 ${more.length?`<div class="ln"><span class="kw">${r.do.length?'':'Then'}</span><select class="add" data-add="${r.id}" aria-label="Add an action"><option value="">Add an action</option>${opts(more.map(a=>[a,cap(DO[a])]),'')}</select></div>`:''}</div></div>
 <div class="try"><h4>Matches</h4><div data-try="${r.id}"></div></div>
 <div class="edf"><button class="btn main" data-a="edit" data-v="">Done</button><button class="btn" data-a="up" data-v="${r.id}" ${i?'':'disabled'}>${ico('arrow-up')}Move up</button><button class="btn" data-a="down" data-v="${r.id}" ${i<n-1?'':'disabled'}>${ico('arrow-down')}Move down</button><button class="btn" data-a="drop" data-v="${r.id}">Delete</button></div></div>`}
const starter=()=>{const l=[...S.tabs].sort((a,b)=>!!covered(a)-!!covered(b));return `<div class="ed new"><div class="say2"><b>Start from a tab</b><ul class="pick">${l.map(t=>`<li><button class="hit" data-a="from" data-v="${t.id}">${fav(t.k)}<span class="n"><span class="tt">${esc(t.t)}</span><small>${esc(t.u)}</small></span>${covered(t)?val('Has a rule'):''}</button></li>`).join('')}</ul></div><div class="edf"><button class="btn" data-a="blank">Start blank</button><button class="btn" data-a="cancel">Cancel</button></div></div>`};

const INSTALL='brew install layby-helper && layby-helper setup';
const box=(h,body,btns)=>`<div class="box"><b>${h}</b>${body}<div class="edf">${btns}</div></div>`;
const btn=(a,t,c='')=>`<button class="btn${c&&' '+c}" data-a="${a}">${t}</button>`;
/* Chrome's own warning is alarming, so this is read before Chrome shows it. */
const STEP={
 off:()=>box('Open each link in the right profile','<p>Chrome opens links from chat and email in whichever profile you used last. Layby can follow your rules instead, and ask when none fits.</p>',btn('linksOn','Turn on','main')),
 helper:()=>box(S.links?'Install the helper again':'First, install the helper',`<p>Chrome keeps profiles apart, so a small app on your computer passes links between them. It never uses the internet.</p><p>Run this in a terminal:</p><div class="cmd"><code>${esc(INSTALL)}</code><button class="btn" data-a="copyCmd">${ico('copy')}Copy</button></div><p>Layby carries on by itself once the helper is there.</p>`,btn('helperOk','Check now','main')+btn('stepBack','Cancel')),
 ask:()=>box('Chrome will ask about all your websites','<p>It will say Layby can “read and change all your data on all websites”. Layby needs that to show a small card on the page, asking whether a link opened in the wrong profile.</p><ul><li>The card appears only on a page you’ve just opened from another app. Nothing runs on other pages.</li><li>Layby doesn’t read what you type, and nothing leaves your computer.</li><li>Without the card, link rules still work. Questions become a mark on Layby’s icon.</li></ul>',btn('cardYes','Continue to Chrome’s question','main')+btn('cardNo','Turn on without the card')+btn('stepBack','Cancel'))};
const lost=()=>S.helper=='ok'?'':`<div class="tip lost"><span><b>The helper isn’t answering.</b> Links open in the profile you used last until it’s back. Your rules are kept.</span><button class="btn" data-a="helperOk">Try again</button><button class="btn" data-a="reinstall">Install it again</button></div>`;
const noCard=()=>S.card?'':'<p class="m">Questions about links show as a mark on Layby’s icon. <button class="u" data-a="allowCard">Show a card on the page instead</button></p>';
const picked=()=>S.offer.filter((r,i)=>S['pick'+i]);

const P={
welcome(){const n=picked().length;return `<div class="strip">${one('set','Welcome to '+NAME)}</div><div class="sheet"><h2>Welcome to ${NAME}</h2><p class="m">Tabs you stop using close by themselves, and you can find them again. For the first week, Layby only shows what it would have closed.</p>
 <div class="top2"><h3>Name this profile</h3></div><p class="m">Layby can’t see what Chrome calls it. You’ll see this name in link rules, such as “opens in Acme”.</p><p class="fld"><input data-in="me" value="${esc(S.me)}" placeholder="Work" aria-label="Profile name" spellcheck="false"></p>
 <div class="top2"><h3>Pick a few rules to start with</h3></div><p class="m">These come from the tabs you have open. You can change them at any time.</p>
 <ul class="rl">${S.offer.map((r,i)=>`<li><label class="rr offer"><span class="if chk"><input type="checkbox" data-re data-in="pick${i}" ${S['pick'+i]?'checked':''}><span>${ifText(r)}</span></span>${ico('arrow-right')}<span class="do">${doText(r)}</span><small>${seen(r).length} open</small></label></li>`).join('')}</ul>
 <div class="top2"><h3>Links from other apps</h3></div><p class="m">Links from chat and email can open in the right profile. This needs a small helper app, and Layby in each profile.</p>
 <label class="chk"><input type="checkbox" data-re data-in="want" ${S.want?'checked':''}>Set this up next</label>
 <div class="edf go">${btn('begin',(n?`Add ${n} rule${n>1?'s':''}`:'Start without rules')+(S.want?' and set up links':n?' and start':''),'main')}</div></div>`},
tabs(){return chrome(strip(),cur().u,'Acme',tool(S.open||S.tabs.some(t=>t.back),`data-a="toggle" aria-expanded="${S.open}"`),pageOf(cur()))},
links(){const x=S.lk,l=x&&LINKS[x.k];if(!x)return chrome(strip(),cur().u,'Acme',tool(0),pageOf(cur()));
 const others=PROFILES.filter(p=>p!=x.p),stuck=l.only&&l.only!=x.p;
 const body={wrong:()=>`<b>Wrong profile?</b><p>${stuck?`${x.p} can’t open this page.`:`This opened in ${x.p}.`} Move it to:</p><div class="acts"><select data-in="to" aria-label="Profile">${opts(others.map(p=>[p,p]),S.to)}</select><button class="btn main" data-a="to">Move</button></div>`,
  moved:()=>`<b>Moved to ${x.p}</b><p>Open this page there every time?</p><div class="acts"><button class="btn main" data-a="always">Always</button><button class="btn" data-a="hush">Just this once</button></div>`,
  saved:()=>`<b>Rule saved</b><p>This page opens in ${x.p} from now on.</p><div class="acts"><button class="btn" data-a="seeRule">Edit rule</button></div>`,
  dup:()=>'<b>This was already open</b><p>You’re on that tab now, where you left it.</p><div class="acts"><button class="btn" data-a="copy">Open another copy</button></div>'}[x.pop];
 const n=body?`<div class="pop note1" role="status">${body()}${x.pop=='wrong'&&stuck?'':'<i class="tick"></i>'}</div>`:'';
 return chrome(x.p=='Acme'?strip():one(stuck?'lock':l.k,stuck?'Request access':l.t),l.u,x.p,tool(n),stuck?'<h2>You need access</h2><p>Ask for access, or switch accounts.</p>':pageOf(l),n)},
rules(){const list=(on,rest)=>`<ul class="rl">${of(on).map((r,i,l)=>S.edit==r.id?`<li>${editor(r,i,l.length)}</li>`:`<li><button class="rr" data-a="edit" data-v="${r.id}"><span class="if">${ifText(r)}</span>${ico('arrow-right')}<span class="do">${doText(r)}</span><small ${on=='open'?`data-n="${r.id}"`:''}></small></button>${S.tip==r.id?`<div class="tip"><span><b>Close these sooner?</b> 118 closed last week and you reopened none.</span><button class="btn" data-a="tipYes">Use 20 minutes</button><button class="btn" data-a="tipNo">No thanks</button></div>`:''}</li>`).join('')}<li class="rest">${rest}</li></ul>`;
 return `<div class="strip">${one('set',NAME+' rules')}</div><div class="sheet"><h2>Rules</h2><p class="m">If two rules disagree, the higher one wins.</p>
 <div class="top2"><h3>Links from other apps</h3>${S.links?`<button class="u off" data-a="linksOff">Turn off</button><button class="btn" data-a="newLink">${ico('plus')}New link rule</button>`:''}</div>
 ${S.step?STEP[S.step]():S.links?lost():STEP.off()}${S.links?list('link',`<span class="if">Any other link</span>${ico('arrow-right')}<span class="do"><span>opens in</span><select data-in="other" aria-label="Open any other link in">${opts([['last','the profile I used last'],...PROFILES.map(p=>[p,p])],S.other)}</select></span><small></small>`)+noCard():''}
 <div class="top2"><h3>Tabs</h3><button class="btn" data-a="new">${ico('plus')}New tab rule</button></div>
 ${S.start?starter():''}${list('open',`<span class="if">Any other tab<small>Dormant tabs wait in a collapsed group until you click one.</small></span>${ico('arrow-right')}<span class="do"><label>dormant after<select data-re data-in="sleep">${lifes(S.sleep)}<option value="Infinity"${S.sleep==Infinity?' selected':''}>never</option></select></label><label>closes after<select data-in="rest">${opts(lives().filter(([k])=>S.sleep==Infinity||+k>+S.sleep),S.rest)}<option value="Infinity"${S.rest==Infinity?' selected':''}>never</option></select></label></span><small data-n="rest"></small>`)}
 <label class="chk"><input type="checkbox" data-in="join" ${S.join?'checked':''}>Links join the group of the tab that opened them</label>
 <div class="top2"><h3>Tab order</h3></div><p class="m">Drag to reorder, or use the arrow keys. Dragging a group in the tab bar works too.</p>
 <div class="ords"><span class="ord fix">${ico('pin')}Pinned</span>${S.order.map(id=>{const g=grp(id);return `<button class="ord" draggable="true" data-drag="${id}" data-ord="${id}">${ico('grip-vertical')}${id=='rest'?'Other tabs':`<span class="chip" style="--t:${g?.c||GREY}">${esc(g?g.n:'Dormant')}</span>`}</button>`}).join('')}</div>
 ${note()}</div>`}};
const note=()=>S.note?`<div class="note" role="status"><span>${esc(S.note.t)}</span>${S.note.more?`<button data-a="${S.note.more[0]}">${S.note.more[1]}</button>`:''}${S.note.was?'<button data-a="undo">Undo</button>':''}</div>`:'';

function live(){$$('[data-n]').forEach(e=>{const l=e.dataset.n=='rest'?S.tabs.filter(t=>!covered(t)):seen(rule(e.dataset.n));e.textContent=l.length?`${l.length} open`:''});
 $$('[data-try]').forEach(e=>{const r=rule(e.dataset.try),o=seen(r),c=S.old.filter(t=>hits(r,t)),line=(t,w)=>{const g=act(r,'group')&&decide(t,'group',true),up=g&&g!=r?'Grouped by a higher rule':w;return `<li>${fav(t.k)}<span class="tt" title="${esc(t.t)}">${esc(t.t)}</span>${val(up)}</li>`};
  e.innerHTML=o.length+c.length?`<ul>${o.map(t=>line(t,'Open')).join('')}${c.map(t=>line(t,'Closed')).join('')}</ul>`:'<p class="m">No tabs yet. Matches appear here as you type.</p>'});
 $$('[data-bad]').forEach(e=>{const [id,i]=e.dataset.bad.split('.');e.textContent=broken(rule(id).c[i])?'Unfinished pattern. It matches nothing until it’s complete.':''})}
const fit=()=>{const c=$$('#frame .strip button.ct');c.forEach(e=>e.classList.remove('tiny'));c.map(e=>e.clientWidth<64).forEach((x,i)=>c[i].classList.toggle('tiny',x))};
let shown='';
function paint(){const f=document.activeElement,key=f?.dataset?.a?['a',f.dataset.a,f.dataset.v]:f?.dataset?.in?['in',f.dataset.in]:null;
 $('#frame').innerHTML=P[S.screen]();$('#frame').dataset.s=S.screen;fit();live();
 const pop=$('#pop');pop.hidden=S.screen!='tabs'||!S.open;
 const v=S.q.trim()&&S.view=='tabs'?'find':S.view,z=v=='snooze',y=shown==v?$('.scroll',pop)?.scrollTop||0:0;shown=v;
 $('#body').innerHTML=V[v]()+note();$('.scroll',pop).scrollTop=y;
 $('#lead').innerHTML=z?`${bk}${ico('arrow-left')}</button>`:ico('search');const i=$('#q'),t=z?S.w:S.q;if(i.value!=t)i.value=t;i.placeholder=z?'Snooze until when? Try fri 2pm':'Find any tab, open or closed';i.setAttribute('aria-label',i.placeholder);
 $('#logo').innerHTML=`${mark()}<b>${NAME}</b>`;
 $('#time').textContent=`${DAY[today()%7]} ${clock(S.now)}`;$('#clock').hidden=S.screen!='tabs';$('#apps').hidden=S.screen!='links';$('#setup').hidden=!['rules','welcome'].includes(S.screen);$$('#setup [data-a=demo]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==(S.screen=='welcome'?'first':S.step||(!S.links?'off':S.helper=='ok'?'on':'lost'))));
 $$('#apps [data-a=link]').forEach(b=>b.setAttribute('aria-pressed',S.lk?.k==b.dataset.v));$('#quiet').innerHTML=S.lk?.quiet?`${esc(S.lk.quiet)} <button class="u" data-a="${S.lk.rule?'seeRule':'seeOther'}">${S.lk.rule?'See the rule':'Change this'}</button>`:'';
 $$('.nav button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==S.screen));
 if(key&&!document.contains(f))$$(`[data-${key[0]}]`).find(b=>b.dataset[key[0]]==key[1]&&(key[0]=='in'||b.dataset.v==key[2]))?.focus({preventScroll:true})}

const snap=()=>structuredClone({tabs:S.tabs,later:S.later,old:S.old,cur:S.cur,now:S.now,rules:S.rules,groups:S.groups,order:S.order,edit:S.edit,tip:S.tip,links:S.links,step:S.step,helper:S.helper,card:S.card});
const home=()=>{S.view='tabs';S.q=S.w=''};
const take=id=>{const t=tab(id);S.tabs=S.tabs.filter(x=>x!=t);if(S.cur==id){S.cur=S.tabs[0].id;cur().idle=0;cur().back=0}return t};
const last=()=>S.tabs.length<2&&(S.note={t:'That’s your last open tab, so it stays.'});
const show=id=>{cur().idle=0;S.cur=id;Object.assign(cur(),{idle:0,back:0})};
function sleep(at,x={}){if(last())return home();const was=snap(),t=take(S.cur);S.later.push({...t,at,...x});S.note={t:x.pipe?'Snoozed until the pipeline finishes.':`Snoozed until ${when(at)}.`,was};home()}
function advance(to){const was=snap(),dt=to-S.now,slept=S.tabs.filter(dormant).map(t=>t.id),shut=S.tabs.filter(t=>t.id!=S.cur&&!stays(t)&&rem(t)<=dt),due=S.later.filter(t=>t.at<=to);
 S.old.unshift(...shut.map(t=>({...t,why:`Unused for ${lifeName(life(t))}`})));S.tabs=S.tabs.filter(t=>!shut.includes(t));S.tabs.forEach(t=>{if(t.id!=S.cur)t.idle+=dt;t.back=0});
 S.later=S.later.filter(t=>!due.includes(t));S.tabs.push(...due.map(({at,pipe,...t})=>({...t,idle:to-at,back:1})));S.now=to;home();
 const nap=S.tabs.filter(t=>dormant(t)&&!slept.includes(t.id)).length,n=[due.length&&`${due.length} back`,shut.length&&`${shut.length} closed`,nap&&`${nap} dormant`].filter(Boolean).join(', ');S.note={t:n?cap(n)+'.':'Nothing changed.',was};S.open=true}
function land(k,p,pop,quiet='',id0){const l=LINKS[k],id='link-'+k;if(tab(id))take(id);if(p=='Acme'){S.tabs.push({id,k:l.k,t:l.t,u:l.u,idle:0,app:1});show(id)}S.lk={k,p,pop,quiet,rule:id0};const o=PROFILES.filter(x=>x!=p),s=S.sent[host(l.u)];S.to=o.includes(s)?s:o[0]}
function addRule(c,a,on='open',top=false){const r=R(on,0,c,a);S.rules[top?'unshift':'push'](r);return r}
const guess=u=>u.split('/').map((s,i)=>i&&(/\d/.test(s)||s.startsWith('?'))?'*':s).join('/');
const pair=v=>{const [id,...n]=v.split('.');return [rule(id),...n.map(Number)]};
const swap=(id,d)=>{const l=of(rule(id).on),b=l[l.indexOf(rule(id))+d];if(!b)return;const i=S.rules.indexOf(rule(id)),j=S.rules.indexOf(b);[S.rules[i],S.rules[j]]=[S.rules[j],S.rules[i]]};
const point=(from,to)=>S.rules.forEach(r=>r.do.forEach(d=>{if(d.a=='group'&&d.v==from)d.v=to}));
/* Two groups with one name would look like one group in the tab strip, so they become one. */
const settle=()=>{const g=grp(S.naming);S.naming='';if(!g)return;const n=g.n.trim(),same=S.groups.find(x=>x!=g&&x.n.trim()==n);if(n&&!same)return;point(g.id,same?.id||'');S.groups=S.groups.filter(x=>x!=g);S.order=S.order.filter(x=>x!=g.id)};
function reorder(id,j){const i=S.order.indexOf(id);if(i<0||j<0||j>=S.order.length||i==j)return;const was=snap();S.order.splice(j,0,...S.order.splice(i,1));S.note={t:'Tab order saved.',was}}
const tidy=()=>{settle();const r=rule(S.edit);if(r&&!r.c.some(c=>c.v.trim())&&r.blank)S.rules=S.rules.filter(x=>x!=r)};
const A={
 screen(v){tidy();S.screen=v;S.note=null;S.lk=null;S.edit='';S.start=false;home()},toggle(){S.open=!S.open;S.note=null;home()},
 view(v){home();S.view=v;S.note=null;S.cell='1.9'},cell(v){S.cell=v;S.w=''},
 nap(){S.nap=!S.nap},
 go(v){show(v);S.nap=false;S.note=null;if(S.screen=='links')S.lk=null;home()},
 pin(){const c=cur(),was=snap();c.pin=!pinned(c);S.note={t:c.pin?'Pinned.':'Unpinned.',was,more:c.pin&&!decide(c,'pin')&&['pinRule','Always pin this site']}},
 pinRule(){const c=cur(),was=snap();delete c.pin;addRule([{f:'site',v:host(c.u)}],[{a:'pin'}],'open',true);S.note={t:'This site is always pinned now.',was}},
 keep(){cur().keep=!cur().keep},snooze(){const t=target();if(t)sleep(t)},pipe(){sleep(14.4,{pipe:1})},
 wake(v){const was=snap(),{at,pipe,...t}=S.later.find(x=>x.id==v);S.later=S.later.filter(x=>x.id!=v);S.tabs.push({...t,idle:0});S.note={t:`${t.t} is open again.`,was};home()},
 reopen(v){const was=snap(),{why,...t}=S.old.find(x=>x.id==v);S.old=S.old.filter(x=>x.id!=v);S.tabs.push({...t,idle:0});S.note={t:`${t.t} is open again.`,was};home()},
 move(v){if(last())return home();const was=snap(),t=take(S.cur);S.note={t:`${t.t} moved to ${v}.`,was};home()},
 undo(){Object.assign(S,S.note.was);S.note=null},later(){advance(S.now+3)},morning(){advance((today()+1)*24+9)},reset(){S=fresh()},
 link(k){if(!S.links||S.helper!='ok')return land(k,S.lastP,null,`${S.links?'The helper isn’t answering':'Links from other apps are off'}, so it opened in ${S.lastP}, the profile you used last.`);
  const l=LINKS[k],t=S.tabs.find(t=>t.u==l.u&&t.id!='link-'+k);if(t){show(t.id);S.lk={k,p:'Acme',pop:'dup'};return}
  const r=decide(l,'profile',true);if(r){const p=act(r,'profile').v;land(k,p,null,`A rule sends this to ${p}, so nothing pops up.`,r.id)}else{const p=S.other=='last'?S.lastP:S.other;land(k,p,S.card?'wrong':null,`No rule matches this link, so it opened in ${p}${S.other=='last'?', the profile you used last':''}.${S.card?'':' Layby’s icon is marked, and clicking it asks “Wrong profile?”.'}`)}},
 to(){const p=S.to;S.lastP=p;S.sent[host(LINKS[S.lk.k].u)]=p;land(S.lk.k,p,'moved')},hush(){S.lk.pop=null},copy(){const l=LINKS[S.lk.k],id='copy'+S.tabs.length;S.tabs.push({id,k:l.k,t:l.t,u:l.u,idle:0});show(id);S.lk.pop=null},
 always(){const l=LINKS[S.lk.k],r=addRule([{f:'like',v:l.u,ex:l.u}],[{a:'profile',v:S.lk.p}],'link',true);S.lk.pop='saved';S.lk.rule=r.id},
 seeRule(){const id=S.lk.rule;A.screen('rules');S.edit=id},seeOther(){A.screen('rules')},
 forget(v){const was=snap(),t=S.old.find(x=>x.id==v);S.old=S.old.filter(x=>x!=t);S.note={t:`${t.t} removed.`,was}},
 clear(){const was=snap(),n=S.old.length;S.old=[];S.note={t:`${n} closed tab${n>1?'s':''} cleared.`,was}},
 linksOn(){S.note=null;S.step=S.helper=='ok'?'ask':'helper'},linksOff(){tidy();const was=snap();S.edit='';S.links=false;S.step='';S.note={t:'Links open in the profile you used last.',was}},
 stepBack(){S.step=''},allowCard(){S.step='ask'},reinstall(){S.step='helper'},copyCmd(){navigator.clipboard?.writeText(INSTALL).catch(()=>{});S.note={t:'Command copied.'}},
 helperOk(){S.helper='ok';S.step=S.links?'':'ask';S.note={t:'The helper is connected.'}},
 cardYes(){S.links=S.card=true;S.step='';S.note={t:'Link handling is on.'}},cardNo(){S.links=true;S.card=false;S.step='';S.note={t:'Link handling is on, without the card.'}},
 toHelper(){A.screen('rules');if(S.helper=='none')S.step='helper'},
 demo(v){if(S.offer)S=fresh();if(v=='first')return A.first();A.screen('rules');S.links=['on','lost'].includes(v);S.step=['helper','ask'].includes(v)?v:'';S.helper={off:'none',helper:'none',lost:'lost'}[v]||'ok'},
 first(){S=fresh();Object.assign(S,{screen:'welcome',rules:[],old:[],tip:'',links:false,helper:'none',me:'Acme',want:false,groups:[{id:'g0',n:'Gitlab',c:TINT[0]}],order:['g0','rest','nap'],
  offer:[['gitlab.acme.example',[{a:'group',v:'g0'},{a:'close',v:72}]],['localhost',[{a:'close',v:12}]],['search.example',[{a:'close',v:2}]],['calendar.example',[{a:'pin'}]]].map(([v,a])=>R('open',0,[{f:'site',v}],a))});S.offer.forEach((r,i)=>S['pick'+i]=true)},
 begin(){const n=picked().length,want=S.want;S.rules=picked();if(!S.pick0){S.groups=[];S.order=['rest','nap']}S.offer=null;A.screen(want?'rules':'tabs');if(want)S.step='helper';S.open=true;S.note=n?{t:`${n} rule${n>1?'s':''} added.`}:null},
 newLink(){tidy();const r=addRule([{f:'site',v:''}],[{a:'profile',v:S.lastP}],'link',true);r.blank=1;S.edit=r.id;S.start=false;S.note=null},
 rename(v){settle();S.naming=v},pickGroup(){settle()},
 ruleFor(){const t=cur(),r=covered(t);A.screen('rules');if(r)S.edit=r.id;else A.from(t.id)},
 edit(v){tidy();S.edit=rule(v)?v:'';S.start=false;S.note=null},new(){tidy();S.edit='';S.start=true;S.note=null},cancel(){S.start=false},
 from(v){const t=tab(v),r=addRule([{f:'like',v:guess(t.u),ex:t.u}],[{a:'group',v:''},{a:'close',v:72}],'open',true);S.edit=r.id;S.start=false},
 blank(){const r=addRule([{f:'site',v:''}],[{a:'group',v:''}],'open',true);r.blank=1;S.edit=r.id;S.start=false},
 cond(v){rule(v).c.push({f:'title',v:''})},uncond(v){const [r,i]=pair(v);r.c.splice(i,1)},undo1(v){const [r,i]=pair(v);r.do.splice(i,1)},
 part(v){const [r,i,j]=pair(v),c=r.c[i],p=c.v.split('/');p[j]=p[j]=='*'?c.ex.split('/')[j]:'*';c.v=p.join('/')},text(v){const [r,i]=pair(v);r.c[i].text=1},
 up(v){swap(v,-1)},down(v){swap(v,1)},drop(v){const was=snap();S.rules=S.rules.filter(r=>r.id!=v);S.edit='';S.note={t:'Rule deleted.',was}},
 tipYes(){const was=snap(),r=rule(S.tip);act(r,'close').v=.3333;S.tip='';S.note={t:'These now close after 20 minutes.',was}},tipNo(){S.tip=''}};
const focusQ=()=>$('#q').focus({preventScroll:true});
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;A[a](b.dataset.v);paint();
 if(a=='view'&&b.dataset.v=='snooze')focusQ();if(['from','ruleFor'].includes(a))$('.ed [data-group]')?.focus();if(['blank','newLink'].includes(a))$('.ed input.v')?.focus();if(a=='rename')$('.gp input')?.select();if(a=='pickGroup')$('.ed [data-group]')?.focus();if(a=='seeOther')$('[data-in=other]')?.focus();if(['linksOn','reinstall','allowCard','toHelper','helperOk'].includes(a))$('.box .main')?.focus({preventScroll:true});if(['forget','clear'].includes(a))($('#body .rm .bk')||$('#body [data-a=undo]')).focus();if(a=='cond')$$('.ed input.v').filter(i=>/\.c\./.test(i.dataset.in)).at(-1).focus();if(a=='text')$('.ed input.code')?.focus();if(a=='edit'&&b.dataset.v)$('.ed select')?.focus({preventScroll:true});if(a=='new')$('.ed .hit')?.focus()});
function set(t){const p=t.dataset.in.split('.'),z=p.pop();let v=t.type=='checkbox'?t.checked:t.value,o=S;if(p[0]=='g'){o=grp(p[1])}else if(p.length){o=rule(p.shift());p.forEach(k=>o=o[k])}if(z=='any')v=!!v;o[z]=v}
document.addEventListener('input',e=>{const t=e.target;if(t.id=='q'){if(S.view=='snooze')S.w=t.value;else{S.view='tabs';S.q=t.value}S.note=null;return paint()}
 if(t.dataset.add!=null){const a=t.value;const r=rule(t.dataset.add);if(a=='pin')r.do=r.do.filter(d=>d.a=='profile');if(a)r.do.push({a,v:{group:'',place:'end',close:72,profile:'Acme'}[a]??''});return paint()}
 if(t.dataset.group&&t.value=='+'){const [r,i]=pair(t.dataset.group),id='g'+Date.now();settle();S.groups.push({id,n:'',c:TINT.find(c=>!S.groups.some(g=>g.c==c))||TINT[S.groups.length%TINT.length]});S.order.splice(S.order.indexOf('rest'),0,id);r.do[i].v=S.naming=id;paint();return $('.gp input').focus()}
 if(!t.dataset.in)return;set(t);S.sleep=+S.sleep;S.rest=+S.rest;if(S.sleep<Infinity&&S.rest<=S.sleep)S.rest=+(lives().find(([k])=>+k>S.sleep)?.[0]??Infinity);if(t.dataset.group)return paint();
 if(t.dataset.in.endsWith('.on')){const r=rule(t.dataset.in.split('.')[0]);if(r.on=='open')r.do=r.do.filter(d=>d.a!='profile');else if(!act(r,'profile'))r.do.unshift({a:'profile',v:S.lastP})}
 t.dataset.re!=null?paint():live()});
let held='';
const over=e=>held&&e.target.closest?.('[data-ord]'),clear=()=>$$('.over').forEach(x=>x.classList.remove('over'));
document.addEventListener('dragstart',e=>{held=e.target.dataset?.drag||'';if(held)e.dataTransfer?.setData('text/plain',held)});
document.addEventListener('dragover',e=>{const o=over(e);if(!o)return;e.preventDefault();clear();if(o.dataset.ord!=held)(o.matches('.ord')?o:o.firstElementChild)?.classList.add('over')});
document.addEventListener('drop',e=>{const o=over(e);if(!o)return;e.preventDefault();reorder(held,S.order.indexOf(o.dataset.ord));held='';paint()});
document.addEventListener('dragend',()=>{held='';clear()});
document.addEventListener('animationend',e=>{if(e.target.matches('.tick')&&S.lk){S.lk.pop=null;paint()}});
document.addEventListener('keydown',e=>{const o=e.target.closest('.ord[data-drag]');if(o&&/^Arrow(Left|Right)$/.test(e.key)){e.preventDefault();const id=o.dataset.drag;reorder(id,S.order.indexOf(id)+(e.key=='ArrowRight'?1:-1));paint();return $(`.ord[data-drag="${id}"]`).focus()}
 if(e.key=='Escape'&&S.screen=='links'&&S.lk?.pop){S.lk.pop=null;return paint()}
 if(S.screen=='rules'&&e.target.closest('.ed')&&(e.key=='Escape'||e.key=='Enter'&&e.target.matches('input'))){const id=S.edit;A.edit('');paint();return $(`[data-a=edit][data-v="${id}"]`)?.focus()}
 if(S.screen!='tabs')return;if(e.altKey&&e.code=='KeyS'){e.preventDefault();S.open=true;A.view('snooze');paint();return focusQ()}
 if(!e.target.closest('#pop'))return;
 if(e.key=='Escape'){home();S.note=null;paint();focusQ()}
 else if(e.key=='Enter'&&e.target.id=='q'){e.preventDefault();if(S.view=='snooze'){A.snooze();paint()}else if(S.q.trim())$('#pop .hit')?.click()}
 else if(e.key=='ArrowDown'||e.key=='ArrowUp'){e.preventDefault();const l=[$('#q'),...$$('#pop .hit')],i=l.indexOf(document.activeElement);l[Math.max(0,Math.min(l.length-1,i+(e.key=='ArrowDown'?1:-1)))].focus()}});
const root=document.documentElement,dark=on=>{root.dataset.theme=on?'dark':'light';$('#dark').setAttribute('aria-checked',on)};
dark(matchMedia('(prefers-color-scheme: dark)').matches);$('#dark').onclick=()=>{dark(root.dataset.theme!='dark');paint()};
addEventListener('resize',fit);document.fonts.ready.then(fit);paint();
