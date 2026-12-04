/* ---------- icons (Lucide, the app's set) ---------- */
const P={
 mic:'<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
 kb:'<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 17h8"/><path d="M10 13h4"/>',
 clip:'<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
 sprout:'<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
 back:'<path d="m15 18-6-6 6-6"/>',x:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',check:'<path d="M20 6 9 17l-5-5"/>',
 cam:'<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
 plus:'<path d="M5 12h14"/><path d="M12 5v14"/>',help:'<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
 pencil:'<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
 trash:'<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
 lock:'<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
 alert:'<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',bag:'<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
 rupee:'<path d="M6 3h12"/><path d="M6 8h12"/><path d="m6 13 8.5 8"/><path d="M6 13h3"/><path d="M9 13c6.667 0 6.667-10 0-10"/>',flask:'<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
 cal:'<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',book:'<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
 target:'<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',flag:'<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
 down:'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',chev:'<path d="m6 9 6 6 6-6"/>',arrow:'<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
 scale:'<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
};
const I=(k,s=20,sw=2)=>`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[k]}</svg>`;
const md=n=>String(n).replace(/\d/g,d=>'०१२३४५६७८९'[d]);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id);
const TAGS={said:'तुम्ही सांगितलं',sathi:'साथीने मांडलं',unk:'माहीत नाही',meas:'मोजलेलं',est:'अंदाज · मोजलेलं नाही',auto:'आधीच्या उत्तरातून',kb:'लिहिलेलं',sample:'नमुना नोंद'};
const tag=(k,t)=>`<span class="tag ${({sathi:'ai',meas:'ms'})[k]||k}">${t||TAGS[k]}</span>`;
const PHOTO=(v)=>{let c='';for(let i=0;i<14;i++){const x=20+(i%4)*7+((i>>2)%2)*3,y=10+Math.floor(i/4)*7;c+=`<circle cx="${x}" cy="${y}" r="4.2" fill="${v?'#4d7c3a':'#5b8a44'}"/>`}return `<span class="photo" style="background-image:url('data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"><rect width="64" height="48" fill="#cfe0c3"/><path d="M32 2v8" stroke="#6b4f2a" stroke-width="2"/>${c}</svg>`)}')" role="img" aria-label="फोटो"></span>`};
const CROPS=[{id:'g',mr:'द्राक्ष',sub:'सुपर सोनाका',plots:[['p1','प्लॉट १','२ एकर'],['p2','प्लॉट २','१ एकर']]},{id:'d',mr:'डाळिंब',sub:'भगवा',plots:[['p3','प्लॉट ३','१.५ एकर']]}];
const plotName=p=>{for(const c of CROPS)for(const [id,n] of c.plots)if(id===p)return `${c.mr} · ${n}`;return ''};
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
/* why each question is asked, in the farmer's words */
const WHY={nut:{o:'अंदाज कुठून आला ते कळलं, की प्रयोग नीट मांडता येतो.',i:'नेमका बदल आणि प्रमाण लिहिलं, तरच तोच प्रयोग पुन्हा करता येतो.',c:'तुलनेशिवाय फरक प्रयोगामुळे की हवामानामुळे, ते कळत नाही.',b:'सुरुवात माहीत असली, तरच नंतरचा फरक मोजता येतो.',m:'किती फरक महत्त्वाचा, ते आधी ठरवलं तर निकाल पाहून मत बदलत नाही.',f:'अंदाज चुकीचा ठरला तर काय, हे ठरवलं की प्रयोग प्रामाणिक राहतो.',x:'एकाच वेळी दोन बदल झाले, तर फरक कशामुळे ते कळत नाही.'},
 irr:{o:'अंदाज कुठून आला ते कळलं, की प्रयोग नीट मांडता येतो.',i:'आधीची आणि नवी पद्धत दोन्ही कळल्या, तरच तुलना होते.',c:'एक व्हॉल्व्ह जुन्या वेळेवर ठेवला, तर फरक हवामानामुळे नाही हे कळतं.',b:'मोजल्याशिवाय पाणी वाचलं हे सांगता येत नाही.',m:'किती बचत महत्त्वाची, ते आधी ठरवलं तर निकाल स्पष्ट होतो.',f:'झाडाला त्रास झाला तर काय, हे ठरवलं की पीक सुरक्षित राहतं.',x:'एकाच वेळी दोन बदल झाले, तर फरक कशामुळे ते कळत नाही.'},
 mac:{o:'रचना लिहून ठेवली, तर दुसरा कोणीही ही कात्री बनवू शकेल.',i:'हाताचा वेग माहीत असला, तरच कात्रीचा फायदा मोजता येतो.',c:'तोच माणूस दोन्ही पद्धती वापरेल, तर फरक कात्रीमुळे आहे हे कळतं.',b:'यंत्र वापरणाऱ्याची सुरक्षा पहिली.',m:'किती वेळ वाचणं महत्त्वाचं, ते आधी ठरवलं तर निकाल स्पष्ट होतो.',f:'बिघाड आणि त्रास नोंदवले, तर खरा फायदा कळतो.',x:'दिवसभर चालते का, हे पाहिल्याशिवाय कात्री उपयोगी आहे का ते कळत नाही.'}};

/* ---------- state ---------- */
const SAMPLE_EXP={id:'s1',no:'०२',title:'मल्चिंगचा जमिनीतील ओलाव्यावर परिणाम',plot:'p2',status:'done',sample:true,obsCount:9,outcome:'फरक दिसतो'};
let S;
function fresh(){return{scr:'home',stack:[],crop:null,plot:null,mode:'exp',today:0,dom:'nut',c:null,mic:null,kb:null,exp:null,exps:[SAMPLE_EXP],reminders:true,linkCtx:false,notif:null,ov:null,editPlan:false,logLinked:'',logText:null,whyOpen:null,sheet:null,seen:{},go:null}}
S=fresh();
const D=()=>DOM[S.dom];
const ans=id=>S.c&&S.c.answers[id];
const said=id=>{const a=ans(id);return a&&a.k!=='unknown'&&a.k!=='skip'?a.t:null};
function hasComp(){const q=D().qs.find(x=>x.id==='c'),a=ans('c');if(!a||a.k==='unknown'||a.k==='skip')return false;return !(q.noComp||[]).includes(a.t)}
const asked=()=>D().qs.filter(q=>!(S.c.answers[q.id]&&S.c.answers[q.id].k==='auto'));
function curQ(){if(!S.c)return null;if(S.c.edit)return D().qs.find(q=>q.id===S.c.edit);return D().qs.find(q=>!S.c.answers[q.id])||null}

/* ---------- shell ---------- */
function page({title,sub,back=true,body,foot='',nav=false,top=true,pre=''}){
 return `${pre}${top?topbar(title,sub,back):''}<div class="body" id="scrollbody">${body}</div>${foot?`<div class="foot">${foot}</div>`:''}${nav?navBar():''}`}
const topbar=(title,sub,back=true,close)=>`<div class="top">${back?`<button class="iconbtn" data-act="${close?'ovClose':'back'}" aria-label="${close?'बंद':'मागे'}">${I(close?'x':'back')}</button>`:''}<div style="min-width:0"><h1>${title}</h1>${sub?`<small>${sub}</small>`:''}</div></div>`;
const navBar=()=>`<div class="nav"><span>${I('alert',22)}लक्ष द्या</span><span>${I('bag',22)}खरेदी</span><span class="mid"><i>${I('cal',24)}</i>शेड्यूल</span><span>${I('rupee',22)}उत्पन्न</span><span>${I('flask',22)}तपासण्या</span></div>`;
const face=(big)=>`<div class="face ${big?'big':''}">सा</div>`;
function go(scr,push=true){if(push&&S.scr!==scr)S.stack.push(S.scr);S.scr=scr;S.mic=null;S.kb=null;S.seen={};render();const b=$('scrollbody');if(b)b.scrollTop=0;const st=$('story');if(st)st.scrollTop=0}
function back(){const p=S.stack.pop();S.mic=null;S.kb=null;S.scr=p||'home';S.seen={};render()}
function toast(t){const el=$('toast');el.textContent=t;el.classList.add('show');clearTimeout(toast.h);toast.h=setTimeout(()=>el.classList.remove('show'),3400)}
function confetti(){if(RM)return;const box=document.createElement('div');box.className='conf';const cols=['#10B981','#F59E0B','#1448E6','#EC4899','#047857','#FBBF24'];for(let i=0;i<34;i++){const e=document.createElement('i');const a=Math.random()*Math.PI*2,d=120+Math.random()*220;e.style.left='50%';e.style.top='42%';e.style.background=cols[i%cols.length];e.style.setProperty('--dx',Math.cos(a)*d+'px');e.style.setProperty('--dy',(Math.sin(a)*d-80)+'px');e.style.setProperty('--r',(Math.random()*720-360)+'deg');e.style.animationDelay=(Math.random()*.15)+'s';box.appendChild(e)}document.querySelector('.phone').appendChild(box);setTimeout(()=>box.remove(),1600)}
function burstAt(el){if(RM||!el)return;const b=document.createElement('div');b.className='burst';b.innerHTML='<i></i>';el.appendChild(b);setTimeout(()=>b.remove(),700)}

/* ---------- the voice-first input: one big glowing mic, keyboard beside it, big answer tiles ---------- */
function vin(id,{chips=[],sel,label='बोलून सांगा',sub='',minor=true}={}){
 const on=S.mic===id,kb=S.kb===id;
 return `<div class="vin">
  ${chips.length?`<div class="tiles ${chips.length===1?'one':''}">${chips.map(c=>`<button class="tile ${sel===c?'on':''}" data-act="vChip" data-id="${id}" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>`:''}
  ${kb?`<div class="kbbox"><textarea id="kb-${id}" class="kbin" rows="3" placeholder="इथे लिहा…" aria-label="लिहून सांगा"></textarea><div class="row"><button class="btn sec sm" data-act="kbCancel">रद्द</button><button class="btn pri sm" data-act="kbSave" data-id="${id}">हे ठेवा</button></div></div>`
  :`<div class="micstage ${on?'on':''}">
     <button class="vbig ${on?'on':''}" data-act="${on?'vStop':'vStart'}" data-id="${id}" aria-label="${on?'थांबा':label}">${on?'<span class="rng"></span><span class="rng r2"></span><svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>':I('mic',38,2.2)}</button>
     <div class="miccap">${on?`<div class="wave" aria-label="ऐकतोय"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><b>ऐकतोय… झालं की थांबा</b>`:`<b>${label}</b>${sub?`<small>${sub}</small>`:''}`}</div>
     ${on?'':`<button class="kbbtn" data-act="kbOpen" data-id="${id}" aria-label="लिहून सांगा">${I('kb',22)}<span>लिहा</span></button>`}
   </div>`}
 </div>`}

/* ---------- the deck (approved schedule-day cards: full-height snap pages, progress rail) ---------- */
function deck(cards,pct){return `<div class="deckwrap"><div class="story" id="story">${cards.map(c=>{const fresh=!S.seen[c.id];return `<section class="vp ${c.cls||''} ${fresh?'enter':''}" data-card="${c.id}">${c.html}</section>`}).join('')}<div class="tail"></div></div><div class="rail ${pct>=100?'full':''}"><b style="height:${Math.min(100,pct)}%"></b></div></div>`}
const steps=(items)=>`<ol class="steps">${items.map(t=>`<li>${t}</li>`).join('')}</ol>`;
const thinkCard=(id,list,n)=>({id,cls:'think',html:`<div class="cardx center">${face(true)}<h2>श्रम साथी समजून घेत आहे</h2><div class="tk">${list.map((s,i)=>`<div class="${i<n?'ok':''}"><i>${i<n?I('check',14,3):''}</i>${s}</div>`).join('')}</div></div>`});

/* ---------- screens ---------- */
const SCR={};
SCR.home=()=>{const run=S.exps.filter(e=>e.status==='run').length,due=!!dueToday();
 return page({back:false,top:false,nav:true,pre:`<div class="board">${I('sprout',26)}<div><b>पाटील मळा</b><small>पिंपळगाव बसवंत · ३ प्लॉट</small></div></div>`,body:`
 <div class="homet">काय करायचं आहे?</div>
 <button class="door tell" data-act="startLog"><span class="ic">${I('mic',26)}</span><span><b>झालेले काम सांगा</b><small>आज शेतात काय काम झालं ते बोलून किंवा लिहून सांगा</small></span></button>
 <button class="door plan" data-act="noop"><span class="ic">${I('clip',24)}</span><span><b>नियोजन करा</b><small>पुढची कामे ठरवा आणि मुकादमाला सोपवा</small></span><span class="pill">३ कामे चालू</span></button>
 <button class="door exp" data-act="startExp"><span class="ic">${I('sprout',26)}</span><span><b>शेतीतील प्रयोग</b><small>नवीन काय करून पाहत आहात?</small></span>${run?`<span class="pill">${due?'<span class="dot"></span>आज निरीक्षण':`${md(run)} चालू`}</span>`:'<span class="pill new">नवीन</span>'}</button>
 <div class="ghostcard">हजेरी, आजचा दिवस आणि खर्चाची कार्डं इथे खाली असतात (या नमुन्यात दाखवली नाहीत).</div>`})};
SCR.place=()=>{const c=CROPS.find(x=>x.id===S.crop),log=S.mode==='log';
 return page({title:log?'झालेले काम सांगा':'शेतीतील प्रयोग',sub:'पीक आणि प्लॉट',body:`
 <div class="sathi">${face()}<p>${log?'कोणत्या पिकात काम झालं?':'कोणत्या पिकात प्रयोग?'}</p></div>
 <div class="pick">${CROPS.map(x=>`<button class="${S.crop===x.id?'on':''}" data-act="crop" data-v="${x.id}">${x.mr}<small>${x.sub}</small></button>`).join('')}</div>
 ${c?`<div class="pick">${c.plots.map(([id,n,a])=>{const k=S.exps.filter(e=>e.plot===id).length;return `<button class="${S.plot===id?'on':''}" data-act="plot" data-v="${id}">${n}<small>${a}${!log&&k?` · ${md(k)} प्रयोग`:''}</small></button>`}).join('')}</div>`:''}`,
 foot:`<button class="btn pri big" data-act="placeNext" ${S.plot?'':'disabled'}>पुढे</button>`})};
SCR.list=()=>{const list=S.exps.filter(e=>e.plot===S.plot);
 return page({title:'माझे प्रयोग',sub:plotName(S.plot),body:`${list.map(e=>`<div class="cardx xcard"><div class="erow"><span class="lbl">प्रयोग ${e.no}</span><span class="status ${e.status}">${e.status==='run'?'सुरू आहे':e.status==='done'?'पूर्ण झाला':'थांबवला'}</span></div><h3 class="xt">${e.title}</h3>${e.sample?tag('sample'):''}<small class="mut">${md(e.sample?e.obsCount:e.obs.length)} निरीक्षणे${e.outcome?` · परिणाम: ${e.outcome}`:''}</small>${e.sample?`<button class="btn sec" data-act="noop">अहवाल पहा</button>`:`<button class="btn ${e.status==='run'?'pri':'sec'}" data-act="openExp">${e.status==='run'?'उघडा':'पहा'}</button>`}</div>`).join('')}`,
 foot:`<button class="btn sec big" data-act="newExp">${I('plus',20)} नवीन प्रयोग सांगा</button>`})};

/* ---- creation deck ---- */
function createCards(){const c=S.c,d=D(),cards=[];
 if(c.stage==='idea')cards.push({id:'idea',cls:'hero',html:`<div class="cardx">
   <div class="herotop">${face(true)}<span class="kick">शेतीतील प्रयोग · ${plotName(S.plot)}</span></div>
   <h2 class="xl">तुमचा प्रयोग सांगा</h2>
   <p class="why">काय करून पाहताय, आणि काय फरक अपेक्षित आहे — एक-दोन वाक्यांत.</p>
   ${vin('idea',{label:'बोलून सांगा',sub:'साथी ऐकेल आणि लिहून घेईल'})}
   <div class="examples"><span class="lbl">नमुन्यासाठी उदाहरण</span><div class="chips">${Object.values(DOM).map(x=>`<button class="chip ${S.dom===x.key?'on':''}" data-act="pickDom" data-v="${x.key}">${x.label}</button>`).join('')}</div></div></div>`});
 else cards.push({id:'idea',html:`<div class="cardx"><span class="kick">तुमचा प्रयोग ${c.ideaKind==='kb'?tag('kb'):''}</span><blockquote class="quote">“${esc(c.idea)}”</blockquote><button class="mini" data-act="ideaRedo">${I('pencil',14)} परत सांगा</button><div class="downhint">${I('down',20)} खाली सरकवा</div></div>`});
 if(c.stage==='think1')cards.push(thinkCard('t1',['बोलणं लिहून घेतलं','प्रयोगाचा प्रकार ओळखला','फक्त गरजेचे प्रश्न ठरवले'],c.n||1));
 if(['q','think2','review'].includes(c.stage)){
  cards.push({id:'got',html:`<div class="cardx">${c.own?`<div class="notice warn">नमुना: तुमच्या शब्दांवरून नवे प्रश्न बनत नाहीत; “${d.label}” चे प्रश्न दाखवले आहेत.</div>`:''}
   <span class="kick">साथीला समजलं</span><span class="typechip">${d.type}</span>
   <div class="flow"><div class="fbox"><small>तुम्ही बदलणार</small><b>${d.heard[0][1]}</b></div><div class="farrow">${I('arrow',24,2.6)}</div><div class="fbox g"><small>तुम्हाला अपेक्षित</small><b>${d.heard[1][1]}</b></div></div>
   <div class="known"><small>आधीच माहीत, परत विचारणार नाही</small><b>${d.known}</b></div>
   <div class="startq"><span>प्रयोग</span><button class="tile sm ${c.start==='now'?'on':''}" data-act="startK" data-v="now">आता करणार</button><button class="tile sm ${c.start==='started'?'on':''}" data-act="startK" data-v="started">सुरू केलाय</button></div>
   <div class="bigcount"><b>${md(asked().length)}</b><span>छोटे प्रश्न<small>एका-एका वाक्यात उत्तर</small></span></div></div>`});
  const cq=curQ(),list=asked(),total=list.length;
  list.forEach((q,ix)=>{const a=c.answers[q.id];if(!a&&q!==cq)return;const active=q===cq&&c.stage==='q';
   const fill=a&&q.fills?Object.keys(q.fills).filter(k=>c.answers[k]&&c.answers[k].k==='auto'):[];
   cards.push({id:'q-'+q.id,cls:active?'ask':'done',html:`<div class="cardx flash">
    <div class="fhead"><span class="qnum">प्रश्न ${md(ix+1)}<i>/${md(total)}</i></span>${a&&!active?`<span class="okmark">${I('check',16,3)}</span>`:''}</div>
    <h2 class="fq">${q.q}</h2>
    ${active?`<div class="hint"><b>असं सांगा</b><span>${q.hint}</span></div>`:''}
    ${a&&!(active&&c.edit)?`<div class="stamp ${S.seen['q-'+q.id+'a']?'':'pnew'}"><small>तुमचं उत्तर ${a.k==='unknown'?tag('unk'):a.k==='kb'?tag('kb'):''}</small><b>${a.k==='skip'?'सोडला':esc(a.t)}</b></div>`:''}
    ${fill.length?`<div class="fillnote">${I('check',14,3)} या उत्तरातून “${d.qs.find(x=>x.id===fill[0]).q}” याचंही उत्तर मिळालं — ते विचारणार नाही.</div>`:''}
    ${active?vin('q:'+q.id,{chips:q.chips,sel:a&&a.t,label:'बोलून सांगा',sub:'एका वाक्यात पुरे'})+`<div class="minor"><button data-act="vUnk" data-id="q:${q.id}">माहीत नाही</button><button data-act="vSkip" data-id="q:${q.id}">सोडा</button><button data-act="why" data-v="${q.id}">${I('help',14)} का विचारतोय?</button></div>${S.whyOpen===q.id?`<div class="whytxt">${WHY[S.dom][q.id]}</div>`:''}`
     :`<button class="mini" data-act="qEdit" data-v="${q.id}">${I('pencil',14)} बदला</button>`}
   </div>`})});
 }
 if(c.stage==='think2')cards.push(thinkCard('t2',['उत्तरं जुळवली','निकष ठरवले','निरीक्षण योजना बनवली'],c.n||1));
 if(c.stage==='review'){const comp=hasComp(),retro=c.start==='started';
  cards.push({id:'r-title',cls:'reveal',html:`<div class="cardx grad">${face(true)}<span class="kick lt">तुमचा प्रयोग तयार</span><h2 class="xl lt">${d.title}</h2><span class="typechip lt">${d.type}</span><blockquote class="quote lt">“${esc(c.idea)}”</blockquote><small class="lt op">कल्पना तुमच्या नावाने · ${retro?'प्रयोग आधीच सुरू — अंदाज सुरुवातीनंतर नोंदवला':'अंदाज निकालाआधी नोंदवला'}</small><div class="downhint lt">${I('down',20)} खाली सरकवा</div></div>`});
  cards.push({id:'r-crit',html:`<div class="cardx"><span class="kick">${I('target',16)} निकाल कसा ठरणार</span><h2>तुमच्या उत्तरांवरून ${md(d.criteria.length)} निकष</h2>${steps(d.criteria.map(x=>`<b>${x.id}</b> ${x.t}`))}
   ${said('m')?`<div class="say"><small>उपयोगी फरक ${tag('said')}</small><b>“${esc(said('m'))}”</b></div>`:''}${said('f')?`<div class="say"><small>अंदाज चुकला तर ${tag('said')}</small><b>“${esc(said('f'))}”</b></div>`:''}</div>`});
  cards.push({id:'r-design',html:`<div class="cardx"><span class="kick">प्रयोगाची रचना</span><h2>${comp?'तुलनात्मक अभ्यास':'शोधक निरीक्षण'}</h2>${designPic(comp)}<p class="why">${comp?'प्रयोगाचा भाग आणि नेहमीचा भाग शेजारी-शेजारी. फरक मोजता येईल; तो फक्त याच बदलामुळे आहे, हे मात्र एका जोडीवरून सिद्ध होत नाही.':'तुलनेसाठी वेगळा भाग नाही. बदल दिसेल, पण तो कशामुळे ते सांगता येणार नाही.'}</p>
   <div class="say"><small>साथीच्या सूचना (हव्या तर) ${tag('sathi')}</small>${steps(improve())}</div></div>`});
  cards.push({id:'r-plan',html:planCard(c.plan,true)});
  cards.push({id:'r-tech',html:`<div class="cardx"><span class="kick">${I('book',16)} संशोधन आराखडा · तांत्रिक</span><h2>संस्थांसाठी इंग्रजीतलं रूप</h2>
   <div class="techsum"><div><small>Design</small><b>${comp?'Comparative, non-randomised paired':'Exploratory before/after'}</b></div><div><small>Hypothesis</small><b>${esc(techT().h1)}</b></div><div><small>Unit</small><b>${esc(techT().unitShort)}</b></div><div><small>Readiness</small><b>${READY_EN[0]}</b></div></div>
   <button class="btn sec" data-act="sheetTech">${I('book',18)} संपूर्ण आराखडा वाचा</button></div>`});
  cards.push({id:'r-go',cls:'final',html:`<div class="cardx center"><h2>हा प्रयोग सुरू करायचा?</h2><p class="why">उत्तरं, निकष आणि योजना “आवृत्ती १” म्हणून पक्की होतील. पुढचे बदल तारखेसह वेगळे दिसतील.</p><button class="gobig" data-act="confirm">${I('check',34,3)}<span>हो, सुरू करा</span></button><button class="mini" data-act="toTop">${I('pencil',14)} वर जाऊन बदला</button></div>`});
 }
 return cards}
function designPic(comp){const row=(x,col,lab,n)=>`<g>${[0,1,2,3].map(i=>`<rect x="${x+i*22}" y="22" width="12" height="78" rx="6" fill="${col}"/>${[0,1,2,3,4].map(j=>`<circle cx="${x+i*22+6}" cy="${32+j*15}" r="4" fill="#fff" opacity=".85"/>`).join('')}`).join('')}<text x="${x+40}" y="118" text-anchor="middle" font-size="12" font-weight="800" fill="#1C1917">${lab}</text></g>`;
 return `<div class="picbox" style="background:#ECFDF5"><svg viewBox="0 0 220 128" role="img" aria-label="रचना">${row(12,'#10B981','प्रयोग')}${comp?row(122,'#A8A29E','नेहमीसारखं'):`<text x="165" y="64" text-anchor="middle" font-size="12" font-weight="800" fill="#78716C">तुलना नाही</text>`}</svg></div>`}
function improve(){return {nut:['प्रत्येक भागात ५ वेलींना खूण करा; दर वेळी त्याच वेलींवरून मणी घ्या.','शक्य असल्यास आणखी एक प्रयोग-जोडी ठेवा — म्हणजे खरी पुनरावृत्ती होईल.'],irr:['दोन्ही व्हॉल्व्हचा दाब एकदा तपासा.','मीटरचा आकडा दर आठवड्याला त्याच दिवशी घ्या.'],mac:['दुसऱ्या दिवशी क्रम उलटा करा (सकाळी कात्री).','शक्य असल्यास दुसऱ्या मजुरासोबतही एक दिवस तुलना करा.']}[S.dom]}
function planCard(items,editable){return `<div class="cardx"><span class="kick">${I('cal',16)} निरीक्षण आणि पुरावा</span><h2>${md(items.filter(t=>t.day!==null).length)} ठरलेले दिवस</h2><p class="why sm">प्रत्येक निरीक्षण कोणता निकष तपासतं, ते सोबत. रोज नोंद नको.</p>
 <ol class="plansteps">${items.map((t,i)=>`<li class="${t.status||''}"><span class="dbadge">${t.day===null?'<small>नंतर</small>':`<small>दिवस</small><b>${md(t.day)}</b>`}</span><div><b>${t.what}</b>${t.status==='done'?` ${tag('meas','झालं')}`:''}<small>${t.day===null?esc(t.when)+' · ':''}${t.how}</small><div class="evrow">${t.ev.map(e=>`<span class="ev">${EVI[e]}</span>`).join('')}<span class="ev crit">तपासतं ${t.crit.join(', ')}</span></div>
  ${editable&&S.editPlan?`<div class="ops">${t.day!==null?`<button class="mini" data-act="dayM" data-v="${i}">− दिवस</button><button class="mini" data-act="dayP" data-v="${i}">+ दिवस</button>`:''}${t.auto?'':`<button class="mini" data-act="plDel" data-v="${i}">${I('trash',13)}</button>`}</div>`:''}</div></li>`).join('')}</ol>
 ${editable?`<div class="row"><button class="btn sec sm" data-act="planEdit">${I('pencil',15)} ${S.editPlan?'झालं':'दिवस बदला'}</button>${S.editPlan?`<button class="btn sec sm" data-act="plAdd">${I('plus',15)} जोडा</button>`:''}</div>
 <button class="toggle ${S.reminders?'on':''}" data-act="remT"><span class="sw"></span><span><b>त्या दिवशी फोनवर आठवण</b><small>सूचना दाबली की थेट हे निरीक्षण उघडेल.</small></span></button>`:''}</div>`}
SCR.create=()=>{const c=S.c,list=c.stage==='idea'||c.stage==='think1'?[]:asked(),done=list.filter(q=>c.answers[q.id]).length;
 const pct=c.stage==='review'?100:c.stage==='think2'?96:list.length?Math.round(done/list.length*90):c.stage==='think1'?6:2;
 return topbar('नवीन प्रयोग',plotName(S.plot))+deck(createCards(),pct)};

/* ---- experiment page (scrolling, bold) ---- */
function nextDue(){return S.exp&&S.exp.plan.find(t=>t.status==='due'&&t.day!==null&&t.day>=S.today)}
function dueToday(){return S.exp&&S.exp.plan.find(t=>t.status==='due'&&t.day===S.today)}
function readiness(){const e=S.exp;if(!e)return 0;const paired=e.obs.filter(o=>o.meas.length>=2);const base=e.obs.some(o=>o.out==='base');const after=paired.filter(o=>o.out!=='base').length;let l=e.obs.length?1:0;if(hasComp()&&paired.length)l=2;if(hasComp()&&base&&after>=2)l=3;if(e.status==='done'&&l>=3)l=4;return l}
function nextNeed(l){return ['पहिलं निरीक्षण नोंदवा.','तुलनेच्या दोन्ही भागांचं एक मोजमाप.','सुरुवातीचं मोजमाप आणि आणखी दोन तुलना-मोजमापं.','प्रयोग पूर्ण करून निष्कर्ष नोंदवा.','तज्ज्ञांकडे पाठवणं तुमच्या होकारानंतरच — पायलटमध्ये हे नाही.'][l]}
SCR.exp=()=>{const e=S.exp,d=D(),l=readiness(),nd=dueToday()||nextDue();const jr=[...e.journey].sort((a,b)=>a.day-b.day||(a.ord||0)-(b.ord||0));const missed=e.plan.filter(t=>t.status==='due'&&t.day!==null&&t.day<S.today);
 const sec=(key,title,body)=>`<details class="sec" ${S.open&&S.open[key]?'open':''} data-key="${key}"><summary>${title} ${I('chev',18)}</summary><div class="secb">${body}</div></details>`;
 return page({title:`प्रयोग ${e.no}`,sub:plotName(e.plot),body:`
 <div class="cardx hero2"><div class="erow"><span class="status ${e.status}">${e.status==='run'?'सुरू आहे':e.status==='done'?'पूर्ण झाला':'थांबवला'}</span><span class="rchip">${READY[l]}</span><span class="lbl" style="margin-left:auto">दिवस ${md(S.today)}</span></div><h2 class="xl">${e.title}</h2><small class="mut">${e.objectives.map(o=>o.t).join(' · ')}</small></div>
 ${e.status==='run'?`<button class="bigc g" data-act="obsOpen"><span class="bi">${I('mic',26)}</span><div><b>आजचं निरीक्षण सांगा</b><small>${nd?`${nd.day===null?esc(nd.when):'दिवस '+md(nd.day)}${nd.day===S.today?' · आज':''} · ${nd.what}`:'कधीही सांगता येतं'}</small>${nd?`<em>तपासतं ${nd.crit.join(', ')}</em>`:''}</div></button>`:''}
 ${missed.length?`<div class="notice warn">${missed.map(t=>`दिवस ${md(t.day)}: “${t.what}” राहिलं`).join(' · ')}. ते “राहिलं” म्हणूनच दिसेल; साथी भरून काढत नाही.</div>`:''}
 <div class="cardx"><span class="kick">प्रयोगाचा प्रवास</span><div class="jr">${jr.map(j=>`<div class="jri ${j.kind}"><i></i><div><b>दिवस ${md(j.day)} — ${j.t}</b>${j.s?`<small>${esc(j.s)}</small>`:''}${j.meas?`<div class="meas">${j.meas.map(m=>`<span>${m[0]}</span><span>${m[1]}</span>`).join('')}</div>`:''}${j.photo?PHOTO(0)+PHOTO(1):''}${j.out?`<div class="jtags">${tag(j.out==='base'?'sathi':'said',OUT[j.out])} <span class="lbl">${j.by&&j.by!=='तुम्ही'?j.by+' यांनी नोंदवलं':'तुम्ही नोंदवलं'}</span></div>`:''}</div></div>`).join('')}${missed.map(t=>`<div class="jri miss"><i></i><div><b>दिवस ${md(t.day)} — ${t.what}</b><small>राहिलं · नोंद नाही</small></div></div>`).join('')}</div></div>
 ${sec('ready',`स्थिती · ${READY[l]}`,`<div class="ladder">${READY.map((r,i)=>`<div class="${i<l?'ok':i===l?'cur':''}"><i></i>${r}</div>`).join('')}</div><div class="notice">पुढच्या पायरीसाठी: ${nextNeed(l)} ही पद्धतीची स्थिती आहे, “सिद्ध झालं” असा अर्थ नाही.</div>`)}
 ${sec('plan','निरीक्षण आणि पुरावा योजना',planCard(e.plan,false))}
 ${sec('objs','उद्दिष्टं आणि निकष',`${e.objectives.map(o=>`<div class="say"><small>${o.day?`दिवस ${md(o.day)} ला जोडलं`:'सुरुवातीपासून'}</small><b>${o.t}</b></div>`).join('')}${steps(e.criteria.map(x=>`<b>${x.id}</b> ${x.t}`))}${e.status==='run'?`<button class="btn sec" data-act="objOpen">${I('target',18)} नवीन उद्दिष्ट सांगा</button>`:''}`)}
 ${sec('sci','या प्रयोगामागचं विज्ञान · प्राथमिक',`<p class="p sm">${d.science}</p><p class="p sm"><b>पुढे काय पाहावं:</b> ${d.watch}</p><div class="notice">कोणत्याही संशोधनपत्रातून तपासलेलं नाही. साथी प्रमाण, कृती किंवा फवारणी सुचवत नाही.</div>`)}
 <button class="btn sec" data-act="sheetTech">${I('book',18)} संशोधन आराखडा (तांत्रिक)</button>
 <button class="toggle ${S.linkCtx?'on':''}" data-act="ctxT"><span class="sw"></span><span><b>पिकाच्या इतर नोंदी जोडायच्या?</b><small>${S.linkCtx?'जोडल्या: पाणी ६ · खत/औषध ३ · हवामान: नोंद नाही. फक्त दुवा, कॉपी नाही.':'पाणी, खत, फवारणी, हवामान — दुव्याने.'}</small></span></button>
 ${e.status==='run'?`<button class="btn sec" data-act="endOpen">${I('flag',18)} प्रयोग पूर्ण करा / थांबवा</button>`:''}
 <div class="notice">${I('lock',14)} फक्त तुमच्या शेतातल्या परवानगी असलेल्या लोकांना दिसतो. तुमच्या होकाराशिवाय बाहेर कोणालाही नाही.</div>`})};

/* ---- overlay decks: observation, new objective, finish ---- */
function ovCards(){const ov=S.ov,d=D(),e=S.exp,cards=[];
 if(ov.type==='obs'){const due=ov.due;
  cards.push({id:'o1',cls:ov.stage==='rec'?'ask':'done',html:`<div class="cardx flash"><div class="fhead"><span class="qnum">${due?`दिवस ${md(S.today)}`:'निरीक्षण'}</span>${due?`<span class="ev crit">तपासतं ${due.crit.join(', ')}</span>`:''}</div>
   <h2 class="fq">${due?due.what:'आज काय दिसलं?'}</h2>${due?`<div class="hint"><b>असं सांगा</b><span>${due.how}${due.unit&&due.unit!=='—'?` · आकडा ${due.unit}मध्ये`:''}</span></div>`:''}
   ${ov.stage==='rec'?vin('o',{label:'निरीक्षण बोलून सांगा',sub:'काय दिसलं, काय नाही, आकडे'})+`<button class="btn sec" data-act="photoOnly">${I('cam',18)} फक्त फोटो</button>`:`<div class="stamp"><small>तुमचं बोलणं${ov.draft&&ov.draft.by!=='तुम्ही'?' · '+ov.draft.by:''}</small><b>${esc(ov.draft?ov.draft.said:'')}</b></div>`}</div>`});
  if(ov.stage==='think')cards.push(thinkCard('o2',['बोलणं लिहून घेतलं','योजनेशी जुळवलं'],1));
  if(['follow','rev','saved'].includes(ov.stage)){const dr=ov.draft;
   if(dr.follow)cards.push({id:'of',cls:ov.stage==='follow'?'ask':'done',html:`<div class="cardx flash"><div class="fhead"><span class="qnum">छोटा प्रश्न</span><span class="ev crit">${dr.follow.why}</span></div><h2 class="fq">${dr.follow.q}</h2>${ov.stage==='follow'?`<div class="hint"><b>असं सांगा</b><span>‘तीनशे एकतीस ग्रॅम’</span></div>`+vin('of',{chips:dr.follow.chips,label:'आकडा सांगा'}):`<div class="stamp"><small>तुमचं उत्तर</small><b>${esc(ov.followText)}</b></div>`}</div>`});
   if(ov.stage!=='follow'){const out=ov.out||dr.out;cards.push({id:'or',cls:ov.stage==='rev'?'reveal':'done',html:`<div class="cardx"><span class="kick">नोंद अशी होईल</span>
    ${dr.meas.length?`<div class="measbig">${dr.meas.map(m=>`<div><small>${m[0]}</small><b>${m[1]}</b></div>`).join('')}</div><div>${tag('meas')}</div>`:''}
    ${dr.seen?`<div class="say"><small>दिसलेलं ${tag('est')}</small><b>${esc(dr.seen)}</b></div>`:''}
    <div class="lbl">परिणाम — तुम्ही निवडा</div><div class="tiles three">${Object.entries(OUT).filter(([k])=>k!=='base'||S.today===0).map(([k,v])=>`<button class="tile sm ${out===k?'on':''}" data-act="oOut" data-v="${k}">${v}</button>`).join('')}</div>
    <div>${ov.photo?PHOTO(0)+PHOTO(1)+' <span class="lbl">२ फोटो</span>':`<button class="mini" data-act="oPhoto">${I('cam',14)} फोटो जोडा</button>`}</div>
    ${dr.sathi?`<div class="sathi">${face()}<p>${dr.sathi}</p></div>`:''}
    ${ov.stage==='rev'?`<button class="gobig sm" data-act="oSave">${I('check',26,3)}<span>असं नोंदवा</span></button>`:''}</div>`})}
   if(ov.stage==='saved'){const n=e.plan.find(t=>t.status==='due'&&t.day!==null&&t.day>S.today);cards.push({id:'oe',cls:'endc',html:`<div class="cardx center endc"><div class="ok">${I('check',56,3)}</div><h2>निरीक्षण नोंदलं</h2><p class="why">आधीची निरीक्षणं तशीच आहेत.${n?`<br>पुढचं: दिवस ${md(n.day)} — ${n.what}${S.reminders?' · फोनवर आठवण येईल':''}`:''}</p><button class="btn pri big" data-act="ovClose">प्रयोगावर परत</button></div>`})}
  }}
 if(ov.type==='obj'){const n=d.newObj;
  cards.push({id:'j1',cls:ov.stage==='rec'?'ask':'done',html:`<div class="cardx flash"><span class="qnum">नवीन उद्दिष्ट</span><h2 class="fq">आणखी काय तपासायचं आहे?</h2><div class="hint"><b>असं सांगा</b><span>‘गोडवा पण वाढतो का ते बघायचंय’</span></div>${ov.stage==='rec'?vin('obj',{label:'बोलून सांगा'}):`<div class="stamp"><small>तुमचं बोलणं</small><b>${esc(ov.text)}</b></div>`}</div>`});
  if(ov.stage==='rev'||ov.stage==='saved')cards.push({id:'j2',cls:ov.stage==='rev'?'reveal':'done',html:`<div class="cardx"><span class="kick">साथीची सूचना</span><h2>${n.kind==='same'?'याच प्रयोगात जोडता येईल':'हा वेगळा प्रयोग असावा'}</h2><p class="why">${n.why}</p>
   <div class="tiles"><button class="tile ${ov.choice==='same'?'on':''}" data-act="objC" data-v="same">याच प्रयोगात</button><button class="tile ${ov.choice==='new'?'on':''}" data-act="objC" data-v="new">वेगळा प्रयोग</button></div>
   <div class="notice">${ov.choice==='same'?`नवा निकष: ${n.crit}. “दिवस ${md(S.today)} ला जोडलं” असं दिसेल; मूळ अंदाज बदलत नाही.`:'नवा प्रयोग तयार होईल आणि दुव्याने जोडला जाईल (नमुन्यात तयार होत नाही).'}</div>
   ${ov.stage==='rev'?`<button class="gobig sm" data-act="objOk">${I('check',26,3)}<span>हो, जोडा</span></button>`:''}</div>`});
  if(ov.stage==='saved')cards.push({id:'je',cls:'endc',html:`<div class="cardx center endc"><div class="ok">${I('check',56,3)}</div><h2>उद्दिष्ट जोडलं</h2><p class="why">दिवस ${md(S.today)} ची नोंद. आधीचं सगळं तसंच.</p><button class="btn pri big" data-act="ovClose">प्रयोगावर परत</button></div>`});
 }
 if(ov.type==='end'){
  cards.push({id:'k1',cls:ov.kind?'done':'ask',html:`<div class="cardx flash"><span class="qnum">प्रयोग</span><h2 class="fq">प्रयोगाचं काय झालं?</h2><div class="qbig"><button class="qy ${ov.kind==='done'?'on':''}" data-act="endK" data-v="done">पूर्ण<small>निकाल मिळाला</small></button><button class="qn ${ov.kind==='stop'?'on':''}" data-act="endK" data-v="stop">थांबवला<small>मध्येच</small></button></div></div>`});
  if(ov.kind)cards.push({id:'k2',cls:ov.stage==='rec'?'ask':'done',html:`<div class="cardx flash"><span class="qnum">तुमचा निष्कर्ष</span><h2 class="fq">${ov.kind==='done'?'या प्रयोगातून काय समजलं?':'का थांबवला?'}</h2><div class="hint"><b>असं सांगा</b><span>${ov.kind==='done'?'‘फरक दिसला पण दहा टक्के नाही; पुढच्या वर्षी परत’':'‘पावसामुळे ठिबक बंद ठेवावं लागलं’'}</span></div>${ov.stage==='rec'?vin('end',{label:'बोलून सांगा'}):`<div class="stamp"><small>तुमचे शब्द</small><b>${esc(ov.text)}</b></div>`}</div>`});
  if(ov.stage==='rev'||ov.stage==='saved'){const ms=e.obs.filter(o=>o.meas.length>=2&&o.out!=='base'),l=readiness();cards.push({id:'k3',cls:ov.stage==='rev'?'reveal':'done',html:`<div class="cardx"><span class="kick">नोंद अशी होईल</span>${ms.length?`<div class="measbig">${ms.map(o=>`<div><small>दिवस ${md(o.day)}</small><b>${o.meas.map(m=>m[1]).join(' / ')}</b></div>`).join('')}</div>`:''}
   <div class="lbl">परिणाम — तुम्ही निवडा</div><div class="tiles three">${['up','same','down','odd','maybe'].map(k=>`<button class="tile sm ${ov.out===k?'on':''}" data-act="endO" data-v="${k}">${OUT[k]}</button>`).join('')}</div>
   <div class="ladder">${READY.map((r,i)=>`<div class="${i<l?'ok':i===l?'cur':''}"><i></i>${r}</div>`).join('')}</div>
   <div class="notice">“हो” म्हटल्याने तुमचं म्हणणं बरोबर लिहिलं गेलं, एवढंच नक्की होतं — विज्ञानाने सिद्ध झालं असा अर्थ नाही.</div>${ov.stage==='rev'?`<button class="gobig sm" data-act="endOk">${I('check',26,3)}<span>हो, नोंदवा</span></button>`:''}</div>`})}
  if(ov.stage==='saved')cards.push({id:'ke',cls:'endc',html:`<div class="cardx center endc"><div class="ok">${I('flag',50,2.6)}</div><h2>${ov.kind==='done'?'प्रयोग पूर्ण':'प्रयोग थांबवला'}</h2><p class="why">तुमचा निष्कर्ष तुमच्या नावाने जतन. पुराव्यासह संपूर्ण प्रवास कधीही पाहता येईल.</p><button class="btn pri big" data-act="ovClose">प्रयोगावर परत</button></div>`});
 }
 return cards}
function overlay(){const ov=S.ov;if(!ov)return'';const cards=ovCards(),title={obs:'आजचं निरीक्षण',obj:'नवीन उद्दिष्ट',end:'प्रयोग पूर्ण करा'}[ov.type];
 const pct=Math.round(((cards.findIndex(c=>c.cls==='ask'||c.cls==='reveal'||c.cls==='endc')+1)||cards.length)/Math.max(cards.length,1)*100);
 return `<div class="ovl">${topbar(title,`प्रयोग ${S.exp.no}`,true,true)}${deck(cards,ov.stage==='saved'?100:pct)}</div>`}

/* ---- technical protocol (English) ---- */
function techT(){return {nut:{rq:'Is application of a farmer-prepared fermented soybean steep through drip associated with higher mean berry weight in Super Sonaka grapes, relative to adjacent rows under standard practice?',h1:'Treated rows show higher mean berry weight than standard rows.',h0:'No difference in mean berry weight between treated and standard rows.',iv:'Fermented soybean steep, applied via drip.',unitShort:'Row block (4 vs 4 rows), n = 1 per arm',unit:'Row block (rows 1–4 treated, 5–8 standard). n = 1 block per arm: no independent replication. Berries are sub-samples of the block (pseudo-replication caution).',dv:'Primary: mean weight of 100 berries (g) from 5 marked vines per arm. Secondary: berry size (photo), sweetness/taste, cracking, leaf and root-zone condition, cost per row (₹), yield per row (kg).',conf:'Row position, irrigation uniformity, sun exposure, disease pressure, sampling time of day.',safety:'Unknown biological preparation: possible odour, fungal growth, emitter clogging, leaf scorch. Farmer stop rule recorded.',ref:['Mark 5 vines per arm and sample the same vines each time.','Add a second treated/standard block pair to obtain replication.']},
 irr:{rq:'Does shifting drip irrigation from midday to early morning reduce weekly water use in pomegranate without reducing growth, relative to a valve kept at midday?',h1:'Early-morning valve uses less water per week with equal soil moisture and growth.',h0:'No difference in weekly water use, or growth is reduced.',iv:'Irrigation timing shifted to early morning, same duration.',unitShort:'Valve section, n = 1 per arm',unit:'Valve section (valve 1 early morning, valve 2 midday). n = 1 per arm: no independent replication.',dv:'Primary: water volume per week (L, meter). Secondary: soil moisture (hand/khurpi index), new shoot growth (photo, 5 marked trees), fruit girth (cm, 10 marked fruits), yield per tree (kg).',conf:'Weather (cloud, wind, rain), valve pressure and emitter differences, soil variability, fertigation events.',safety:'Low risk; watch for water stress (midday leaf wilting).',ref:['Check both valves for equal pressure once.','Read meters on the same weekday each week.']},
 mac:{rq:'Does the farmer-built battery pruning shear increase pruning rate (vines/hour) without reducing pruning quality or safety, relative to manual shears used by the same worker?',h1:'Vines pruned per hour are higher with the battery shear, with equal quality and no safety incidents.',h0:'No difference in rate, or quality/safety is worse.',iv:'Battery shear (drill motor + commercial shear, 12 V) vs manual shear.',unitShort:'Worker-session (3 h), same worker',unit:'Worker-session (3-hour block). Same worker; method order alternated across days (counterbalancing).',dv:'Primary: vines pruned per hour. Secondary: pruning quality (correct buds, 20 vines/method), safety incidents and near-misses, breakdowns per day, battery hours, build and running cost (₹).',conf:'Time-of-day fatigue, vine thickness and row differences, worker learning curve, battery charge state.',safety:'Powered cutting tool: hand-injury risk. Dead-man switch reported; record all near-misses.',ref:['Alternate morning/afternoon order between methods.','Repeat with a second worker if possible.']}}[S.dom]}
function protocol(){const d=D(),A=S.c?S.c.answers:{},comp=hasComp(),e=S.exp,plan=(e&&e.plan)||(S.c&&S.c.plan)||d.plan,l=readiness(),T=techT();
 const q=id=>{const a=A[id];return a?(a.k==='unknown'?'unknown':a.k==='skip'?'not answered':a.t):'—'};
 return `<div class="en">
 <h4>Title</h4><p>${esc(d.title)} <i>(${d.typeEn})</i></p>
 <h4>Contributor and attribution</h4><p>Idea originated by the farmer (Patil farm). Each observation attributed to the person who recorded it. No external sharing without consent.</p>
 <h4>Study type</h4><p>${S.c&&S.c.start==='started'?'Retrospective case documentation (hypothesis recorded after the intervention started).':'Prospective on-farm investigation (hypothesis recorded before outcomes).'} ${comp?'Comparative, non-randomised, paired.':'Exploratory, before/after; no comparison arm.'}</p>
 <h4>Origin of hypothesis</h4><p>${esc(q('o'))}</p>
 <h4>Research question</h4><p>${T.rq}</p>
 <h4>Hypotheses</h4><p><b>H1 (farmer):</b> ${T.h1}<br><b>H0:</b> ${T.h0}</p>
 <h4>Intervention</h4><p>${T.iv} Farmer's description: “${esc(q('i'))}”.</p>
 <h4>Comparator and unit</h4><p>${comp?'Standard practice, adjacent, same period.':'None. Changes cannot be separated from normal development or weather.'} ${T.unit} Farmer: “${esc(q('c'))}”.</p>
 <h4>Baseline / method</h4><p>“${esc(q('b'))}”</p>
 <h4>Outcome measures</h4><p>${T.dv}</p>
 <h4>Minimum meaningful effect (farmer)</h4><p>${esc(q('m'))}</p>
 <h4>Evaluation criteria</h4><table><tr><th>ID</th><th>Criterion</th></tr>${(e?e.criteria:d.criteria).map(c=>`<tr><td>${c.id}</td><td>${esc(c.t)}</td></tr>`).join('')}</table>
 <h4>Evidence plan</h4><div class="tw"><table><tr><th>When</th><th>Observation</th><th>Unit</th><th>Evidence</th><th>Tests</th><th>Status</th></tr>${plan.map(t=>`<tr><td>${t.day===null?esc(t.when):'Day '+t.day}</td><td>${esc(t.what)}</td><td>${esc(t.unit)}</td><td>${t.ev.map(x=>({meas:'measure',photo:'photo',voice:'voice',link:'work log link'})[x]).join(', ')}</td><td>${t.crit.join(', ')}</td><td>${t.status==='done'?'done':'due'}</td></tr>`).join('')}</table></div>
 <h4>Confounders</h4><p>${T.conf} Farmer: “${esc(q('x'))}”.</p>
 <h4>Falsification / decision rule (farmer)</h4><p>${esc(q('f'))}</p>
 <h4>Safety</h4><p>${T.safety}</p>
 <h4>Limitations</h4><p>${comp?'Single comparison pair, not randomised':'No comparison arm'}. Results show association, not cause.</p>
 <h4>AI-proposed refinements (optional)</h4><p>${T.ref.join(' ')}</p>
 <h4>Research readiness</h4><p>${READY_EN[l]} — a methodological status, not validity. No scores.</p>
 <h4>Data integrity</h4><p>Farmer statements, measurements, photos, linked records and AI text stored separately; protocol v1 locked at confirmation; later changes dated; missed observations stay missed.</p>
 <h4>Literature</h4><p>Not checked. No references claimed.</p></div>`}
const sheetHTML=()=>S.sheet==='tech'?`<div class="sheetbg" data-act="sheetClose"><div class="sheet" data-stop="1"><div class="shh"><b>संशोधन आराखडा</b><button class="iconbtn" data-act="sheetClose" aria-label="बंद">${I('x')}</button></div><div class="notice">याच उत्तरांचं इंग्रजीतलं तांत्रिक रूप, पुढे संस्थांसाठी. शेतकऱ्याला भरायचं नसतं.</div>${protocol()}</div></div>`:'';

/* ---- ordinary work log with the experiment suggestion ---- */
SCR.logMic=()=>page({title:'झालेले काम सांगा',sub:plotName(S.plot),body:`<div class="cardx"><h2>आज काय काम झालं?</h2>${vin('log',{label:'काम बोलून सांगा'})}</div>`});
SCR.logRes=()=>{const d=D(),e=S.exps.find(x=>x.plot===S.plot&&x.status==='run'&&!x.sample);
 return page({title:'झालेले काम',sub:plotName(S.plot),body:`
 <div class="cardx"><span class="kick" style="color:var(--green)">${I('check',16,3)} जतन झालं</span><blockquote class="quote sm">“${esc(S.logText||d.logSay)}”</blockquote><div class="say"><small>नोंद</small><b>${d.logRow}</b></div></div>
 ${S.logLinked?`<div class="notice">${S.logLinked}</div>`:`<div class="cardx flash askonce"><span class="qnum">साथीची सूचना</span><h2 class="fq">हा एक प्रयोग आहे का?</h2><p class="why sm">या कामातून तुम्ही काही नवीन परिणाम पाहत आहात, असं वाटतं.</p>
  ${e?`<button class="gobig sm" data-act="logLink">${I('link',24)}<span>प्रयोग ${e.no} मध्ये जोडा</span></button>`:''}<div class="tiles"><button class="tile" data-act="logNew">नवीन प्रयोग</button><button class="tile" data-act="logNo">नाही, नेहमीचं काम</button></div></div>`}`,
 foot:`<button class="btn sec big" data-act="home">होमवर जा</button>`})};
