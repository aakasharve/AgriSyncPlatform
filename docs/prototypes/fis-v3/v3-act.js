/* ---------- actions ---------- */
let timers=[];const later=(f,ms)=>timers.push(setTimeout(f,ms));
function startCreate(text,kind,own){S.c={stage:'think1',idea:text,ideaKind:kind,own,start:'now',answers:{},n:1,edit:null,plan:null};S.go='t1';render();
 later(()=>{if(S.c&&S.c.stage==='think1'){S.c.n=2;render()}},650);later(()=>{if(S.c&&S.c.stage==='think1'){S.c.n=3;render()}},1300);
 later(()=>{if(S.c&&S.c.stage==='think1'){S.c.stage='q';S.go='got';render();later(()=>{if(S.c&&S.c.stage==='q'){S.go='q-'+curQ().id;render()}},1400)}},1850)}
function answer(qid,t,k){const c=S.c,q=D().qs.find(x=>x.id===qid);c.answers[qid]={t,k};
 if(q.fills&&k!=='unknown'&&k!=='skip')for(const [to,txt] of Object.entries(q.fills))if(!c.answers[to]||c.answers[to].k==='auto')c.answers[to]={t:txt,k:'auto',from:qid};
 c.edit=null;S.whyOpen=null;S.mic=null;S.kb=null;
 const nq=curQ();render();burstAt(document.querySelector(`[data-card="q-${qid}"] .cardx`));
 if(!nq){later(()=>{c.stage='think2';c.n=1;S.go='t2';render();later(()=>{c.n=2;render()},600);later(()=>{c.n=3;render()},1150);later(()=>{c.plan=D().plan.map(x=>({...x,status:x.auto?'auto':'due'}));c.stage='review';S.go='r-title';render()},1700)},550);return}
 later(()=>{S.go='q-'+nq.id;render()},480)}
function routeInput(id,t,k){S.mic=null;S.kb=null;
 if(id==='idea'){let own=false;if(k==='kb'){own=true;if(/ठिबक|पाणी|व्हॉल्व्ह/.test(t))S.dom='irr';else if(/कात्री|यंत्र|मशीन|बनवल/.test(t))S.dom='mac'}else t=D().idea;S.plot=S.plot||D().plot;return startCreate(t,k,own)}
 if(id.startsWith('q:'))return answer(id.slice(2),t,k);
 const ov=S.ov;
 if(id==='o'){const sc=D().obs[S.today];ov.stage='think';ov.kind=k;S.go='o2';render();
  later(()=>{let dr=sc&&k!=='kb'?JSON.parse(JSON.stringify(sc)):null;
   if(!dr)dr={said:k==='kb'?t:'आज विशेष फरक दिसला नाही.',meas:[],seen:k==='kb'?t:'विशेष फरक दिसला नाही.',out:'same',sathi:k==='kb'?'लिहिलेलं निरीक्षण तसंच ठेवलं. खऱ्या ॲपमध्ये यातले आकडे वेगळे काढले जातील.':'“फरक नाही” हीसुद्धा उपयोगी नोंद आहे.'};
   if(!dr.by)dr.by='तुम्ही';ov.draft=dr;ov.out=null;ov.stage=dr.follow?'follow':'rev';S.go=dr.follow?'of':'or';render()},1100);return}
 if(id==='of'){const f=ov.draft.follow;if(k==='chip'&&/मोजलं नाही/.test(t)){ov.followText='मोजलं नाही';ov.draft.sathi='नेहमीच्या भागाचं वजन नसल्याने C1 तपासता येत नाही; हे मोजमाप “अपूर्ण” म्हणून दिसेल.'}else{ov.draft.meas.push(f.add);ov.out=f.out;ov.followText=k==='kb'?t:f.ex}ov.stage='rev';S.go='or';render();return}
 if(id==='obj'){ov.text=k==='kb'?t:D().newObj.said;ov.choice=D().newObj.kind;ov.stage='rev';S.go='j2';render();return}
 if(id==='end'){ov.text=k==='kb'?t:(ov.kind==='done'?D().end:'पावसामुळे काम थांबवावं लागलं, म्हणून प्रयोग थांबवला.');ov.stage='rev';S.go='k3';render();return}
 if(id==='log'){S.logText=k==='kb'?t:null;S.logLinked='';return go('logRes')}
}
function makeExp(){const d=D();S.exp={id:'e1',no:'०१',title:d.title,plot:S.plot||d.plot,status:'run',plan:S.c.plan.map(x=>({...x})),objectives:d.objectives.map(o=>({...o})),criteria:d.criteria.map(c=>({...c})),obs:[],journey:[{kind:'start',day:0,t:'प्रयोग सुरू केला',s:'मूळ अंदाज, उत्तरं आणि योजना “आवृत्ती १” म्हणून पक्की केली.'}]};S.exps=S.exps.filter(e=>e.id!=='e1');S.exps.unshift(S.exp)}
const ACT={
 back,noop:()=>toast('हा भाग या नमुन्यात नाही; खऱ्या ॲपमध्ये आजसारखाच आहे.'),home:()=>{S.stack=[];go('home',false)},
 startExp:()=>{S.mode='exp';go('place')},startLog:()=>{S.mode='log';go('place')},
 crop:v=>{S.crop=v;S.plot=null;render()},plot:v=>{S.plot=v;render()},
 placeNext:()=>{if(S.mode==='log'){S.dom=S.crop==='d'?'irr':S.plot==='p2'?'mac':'nut';return go('logMic')}if(S.exps.some(e=>e.plot===S.plot))return go('list');ACT.newExp()},
 newExp:()=>{S.dom=S.crop==='d'?'irr':S.plot==='p2'?'mac':'nut';S.c={stage:'idea',start:'now',answers:{}};go('create')},
 openExp:()=>{if(S.exp)go('exp')},
 pickDom:v=>{S.dom=v;S.crop=DOM[v].crop;S.plot=DOM[v].plot;render()},
 ideaRedo:()=>{timers.forEach(clearTimeout);S.c={stage:'idea',start:'now',answers:{}};S.seen={};render();const st=$('story');if(st)st.scrollTop=0},
 vStart:(v,el)=>{S.mic=el.dataset.id;S.kb=null;render()},
 vStop:(v,el)=>routeInput(el.dataset.id,null,'voice'),
 kbOpen:(v,el)=>{S.kb=el.dataset.id;S.mic=null;render();const t=$('kb-'+S.kb);if(t)t.focus({preventScroll:true})},
 kbCancel:()=>{S.kb=null;render()},
 kbSave:(v,el)=>{const id=el.dataset.id,t=($('kb-'+id)||{}).value||'';if(!t.trim()){toast('आधी काहीतरी लिहा.');return}routeInput(id,t.trim(),'kb')},
 vChip:(v,el)=>{const id=el.dataset.id;if(id.startsWith('q:'))return answer(id.slice(2),v,'chip');routeInput(id,v,'chip')},
 vUnk:(v,el)=>answer(el.dataset.id.slice(2),'माहीत नाही','unknown'),vSkip:(v,el)=>answer(el.dataset.id.slice(2),'','skip'),
 why:v=>{S.whyOpen=S.whyOpen===v?null:v;render()},
 startK:v=>{S.c.start=v;render()},
 qEdit:v=>{if(S.c.stage!=='q'&&S.c.stage!=='review')return;S.c.edit=v;S.c.stage='q';S.go='q-'+v;render()},
 toTop:()=>{const st=$('story');if(st)st.scrollTo({top:0,behavior:RM?'auto':'smooth'})},
 sheetTech:()=>{S.sheet='tech';render()},sheetClose:()=>{S.sheet=null;render()},
 planEdit:()=>{S.editPlan=!S.editPlan;render()},
 dayM:v=>{const t=S.c.plan[+v];t.day=Math.max(0,t.day-1);render()},dayP:v=>{S.c.plan[+v].day++;render()},
 plDel:v=>{S.c.plan.splice(+v,1);render()},
 plAdd:()=>{const days=S.c.plan.filter(t=>t.day!==null).map(t=>t.day);S.c.plan.splice(S.c.plan.length-1,0,{id:'rx'+Date.now(),day:Math.max(0,...days)+7,what:'आणखी निरीक्षण',how:'फोटो · काय दिसलं ते सांगा',unit:'—',ev:['photo','voice'],crit:[D().criteria[0].id],status:'due'});render()},
 remT:()=>{S.reminders=!S.reminders;render()},ctxT:()=>{S.linkCtx=!S.linkCtx;render()},
 confirm:()=>{makeExp();confetti();burstAt(document.querySelector('[data-card="r-go"] .cardx'));later(()=>{S.stack=['home'];S.editPlan=false;go('exp',false);toast(S.reminders?'प्रयोग सुरू झाला. निरीक्षणाच्या दिवशी फोनवर आठवण येईल.':'प्रयोग सुरू झाला.')},950)},
 obsOpen:()=>{S.ov={type:'obs',stage:'rec',due:dueToday()||null};S.seen={};render()},
 photoOnly:()=>{const ov=S.ov;ov.photo=true;ov.draft={said:'(फक्त फोटो)',meas:[],seen:'',out:'maybe',by:'तुम्ही',sathi:'फोटो जोडला. काय दिसलं ते सांगितलं, तर तुलना सोपी होईल.'};ov.stage='rev';S.go='or';render()},
 oOut:v=>{S.ov.out=v;render()},oPhoto:()=>{S.ov.photo=true;render()},
 oSave:()=>{const ov=S.ov,dr=ov.draft,e=S.exp,out=ov.out||dr.out,due=dueToday();e.obs.push({day:S.today,meas:dr.meas,out});if(due)due.status='done';
  e.journey.push({kind:'obs',day:S.today,ord:e.journey.length,t:due?due.what:'निरीक्षण',s:dr.seen||(!dr.meas.length?dr.said:''),meas:dr.meas.length?dr.meas:null,photo:ov.photo,out,by:dr.by});
  ov.stage='saved';S.go='oe';S.notif=null;showNotif();render()},
 objOpen:()=>{S.ov={type:'obj',stage:'rec'};S.seen={};render()},objC:v=>{S.ov.choice=v;render()},
 objOk:()=>{const e=S.exp,n=D().newObj;if(S.ov.choice==='same'){e.objectives.push({id:'O'+(e.objectives.length+1),t:n.t,day:S.today});e.criteria.push({id:'C'+(e.criteria.length+1),t:n.crit.replace(/^C\d+ · /,'')});e.journey.push({kind:'obj',day:S.today,ord:e.journey.length,t:'नवीन उद्दिष्ट जोडलं',s:n.t+' · मूळ अंदाज तसाच'})}else toast('वेगळा प्रयोग नमुन्यात तयार होत नाही; खऱ्या ॲपमध्ये दुव्याने तयार होईल.');S.ov.stage='saved';S.go='je';render()},
 endOpen:()=>{S.ov={type:'end',stage:'kind'};S.seen={};render()},
 endK:v=>{S.ov.kind=v;S.ov.out=v==='done'?'up':'maybe';S.ov.stage='rec';S.go='k2';render()},endO:v=>{S.ov.out=v;render()},
 endOk:()=>{const e=S.exp,ov=S.ov;e.status=ov.kind;e.outcome=OUT[ov.out];e.journey.push({kind:'end',day:S.today,ord:e.journey.length,t:ov.kind==='done'?'प्रयोग पूर्ण केला':'प्रयोग थांबवला',s:`निष्कर्ष: “${ov.text}” · परिणाम: ${OUT[ov.out]}`});ov.stage='saved';S.go='ke';render();if(ov.kind==='done')confetti()},
 ovClose:()=>{S.ov=null;S.seen={};render()},
 logLink:()=>{const e=S.exps.find(x=>x.plot===S.plot&&x.status==='run'&&!x.sample);e.journey.push({kind:'link',day:S.today,ord:e.journey.length,t:'कामाची नोंद जोडली',s:D().logRow+' (दुवा)'});S.logLinked=`प्रयोग ${e.no} मध्ये जोडलं. काम एकदाच नोंदलं आहे; प्रयोगात फक्त दुवा. खर्च आणि प्रमाण दुप्पट मोजलं जाणार नाही.`;render()},
 logNew:()=>{if(S.exp){toast('नमुन्यात एकच नवा प्रयोग आहे; तोच उघडतो.');return go('exp')}S.mode='exp';S.stack=['home'];S.scr='create';startCreate(S.logText||D().logSay,'voice',false)},
 logNo:()=>{S.logLinked='ठीक आहे. हे नेहमीचं काम म्हणून राहिलं; काहीच बदललं नाही.';render()},
 jump:()=>{if(!S.exp){toast('आधी प्रयोग सुरू करा.');return}const nx=S.exp.plan.find(t=>t.status==='due'&&t.day!==null&&t.day>S.today);if(!nx){toast('पुढचं निरीक्षण उरलेलं नाही.');return}S.today=nx.day;S.ov=null;S.notif={what:nx.what};showNotif();render();toast(`दिवस ${md(S.today)}: फोनवर आठवण आली.`)},
 notifOpen:()=>{S.notif=null;showNotif();S.stack=['home'];S.scr='exp';S.ov={type:'obs',stage:'rec',due:dueToday()||null};S.seen={};render()},
 notifLater:()=>{S.notif=null;showNotif();toast('ठीक आहे. निरीक्षण “बाकी” म्हणून राहिलं.')},
};
function showNotif(){const n=S.notif,el=$('notif');if(!n){el.classList.remove('show');return}
 el.innerHTML=`<div class="nbox" role="alert"><div class="h"><i></i>श्रमसफल · आता</div><b>प्रयोग ${S.exp.no} — आज निरीक्षणाचा दिवस</b><p>${n.what} (${plotName(S.exp.plot)}). दाबलं की थेट निरीक्षण उघडेल.</p><div class="a"><button style="background:var(--green);color:#fff" data-act="notifOpen">नोंद करा</button><button style="background:#eef1ec" data-act="notifLater">नंतर</button></div></div>`;
 requestAnimationFrame(()=>el.classList.add('show'))}

/* ---------- founder panel ---------- */
const JUMPS=[['home','Home: third card'],['idea','Speak the idea'],['questions','Flashcard questions'],['review','Your experiment (cards)'],['tech','Technical protocol'],['exp','Experiment page'],['notif','Reminder on the phone'],['obs','Observation + follow-up'],['objective','Add an objective'],['complete','Finish the experiment'],['entryB','From an ordinary work log'],['list','माझे प्रयोग list'],['irr','Other kind: irrigation'],['mac','Other kind: machine']];
function curKey(){if(S.sheet)return'tech';if(S.notif)return'notif';if(S.ov)return {obs:'obs',obj:'objective',end:'complete'}[S.ov.type];if(S.scr==='create'){const st=S.c&&S.c.stage;return st==='idea'||st==='think1'?'idea':st==='review'?'review':'questions'}
 return {home:'home',place:'home',list:'list',exp:'exp',logMic:'entryB',logRes:'entryB'}[S.scr]||'home'}
const FB={screens:{},general:''};let DB=null,dbState='connecting';
function autoAnswer(){const d=D();S.c={stage:'review',idea:d.idea,ideaKind:'voice',own:false,start:'now',answers:{},edit:null};d.qs.forEach(q=>{if(S.c.answers[q.id])return;S.c.answers[q.id]={t:q.ex.replace(/\.$/,''),k:'voice'};if(q.fills)for(const [to,t] of Object.entries(q.fills))S.c.answers[to]={t,k:'auto',from:q.id}});S.c.plan=d.plan.map(x=>({...x,status:x.auto?'auto':'due'}))}
function ensureExp(dom){if(dom&&dom!==S.dom){S.dom=dom;S.exp=null}const d=D();S.crop=d.crop;S.plot=d.plot;if(!S.exp){autoAnswer();makeExp()}}
function clearAll(){timers.forEach(clearTimeout);timers=[];S.mic=null;S.kb=null;S.ov=null;S.sheet=null;S.notif=null;S.seen={};showNotif()}
function jumpTo(k){clearAll();
 if(k==='home'){S.scr='home';S.stack=[]}
 else if(k==='idea'){S.dom='nut';S.crop='g';S.plot='p1';S.c={stage:'idea',start:'now',answers:{}};S.stack=['home','place'];S.scr='create'}
 else if(k==='questions'||k==='irr'||k==='mac'){const dm=k==='questions'?'nut':k;if(k!=='questions'){S.exp=null;S.exps=S.exps.filter(e=>e.id!=='e1')}S.dom=dm;S.crop=DOM[dm].crop;S.plot=DOM[dm].plot;S.c={stage:'q',idea:DOM[dm].idea,ideaKind:'voice',own:false,start:'now',answers:{},edit:null};S.stack=['home','place'];S.scr='create';S.go='got';render();later(()=>{S.go='q-'+curQ().id;render()},900);return closeP()}
 else if(k==='review'){const d=D();S.crop=d.crop;S.plot=d.plot;autoAnswer();S.stack=['home','place'];S.scr='create';S.go='r-title'}
 else if(k==='tech'){ensureExp();S.stack=['home'];S.scr='exp';S.sheet='tech'}
 else if(k==='exp'){ensureExp();S.stack=['home'];S.scr='exp'}
 else if(k==='notif'){ensureExp();S.stack=['home'];S.scr='exp';render();ACT.jump();return closeP()}
 else if(k==='obs'){ensureExp('nut');S.stack=['home'];S.scr='exp';const e=S.exp;
  const rec=(day,cb)=>{S.today=day;S.ov={type:'obs',stage:'rec',due:dueToday()||null};routeInput('o',null,'voice');later(cb,1300)};
  if(!e.obs.length){render();rec(0,()=>{ACT.oSave();rec(7,()=>{ACT.oSave();rec(14,()=>{})})});return closeP()}
  const nx=e.plan.find(t=>t.status==='due'&&t.day!==null);if(nx)S.today=nx.day;S.ov={type:'obs',stage:'rec',due:dueToday()||null}}
 else if(k==='objective'){ensureExp();S.stack=['home'];S.scr='exp';S.ov={type:'obj',stage:'rec'}}
 else if(k==='complete'){ensureExp();S.stack=['home'];S.scr='exp';S.ov={type:'end',stage:'kind'}}
 else if(k==='entryB'){ensureExp();S.mode='log';S.logLinked='';S.logText=null;S.stack=['home'];S.scr='logRes'}
 else if(k==='list'){S.crop=S.exp?D().crop:'g';S.plot=S.exp?S.exp.plot:'p2';S.stack=['home','place'];S.scr='list'}
 render();closeP()}
function closeP(){if(innerWidth<=900)$('panel').classList.remove('open')}
function renderPanel(){const k=curKey(),f=FB.screens[k]||{},name=(JUMPS.find(j=>j[0]===k)||['',k])[1];
 $('panel').innerHTML=`<button class="btn sec closep" data-pact="close">${I('x',16)} ॲपकडे परत</button>
 <span class="tagline">Prototype v3 · not the live app</span>
 <h2>शेतीतील प्रयोग, with प्रयोग साथी</h2>
 <p>Swipe up through the cards as a farmer. Questions are flashcards in the approved schedule-day style. The mic is the big button; the keyboard beside it types for real.</p>
 <div class="pbox"><h3>This screen: ${esc(name)}</h3>
  <div class="verd"><button class="ok ${f.v==='ok'?'on':''}" data-pact="v" data-v="ok">OK as is</button><button class="ch ${f.v==='ch'?'on':''}" data-pact="v" data-v="ch">Needs a change</button></div>
  <textarea id="fbNote" placeholder="What should change here? (saved for me to read)">${esc(f.note||'')}</textarea>
  <button class="btn pri sm" data-pact="save">Save note</button><span class="savel" id="saveL">${dbState==='ok'?'Notes save to this page; I read them from here.':dbState==='off'?'Saving works only when this page is opened on claude.ai.':'Connecting…'}</span></div>
 <div class="pbox"><h3>Jump to</h3><div class="jumps">${JUMPS.map(([key,label])=>{const v=(FB.screens[key]||{}).v;return `<button class="${key===k?'cur':''}" data-pact="jump" data-v="${key}"><em class="${v||''}"></em>${esc(label)}</button>`}).join('')}</div></div>
 <div class="pbox"><h3>Demo controls</h3><div class="demo"><button data-pact="days">Next observation day (fires the reminder)</button><button data-pact="reset">Start over</button></div><p class="small">Demo day: ${S.today}. Example: ${esc(D().label)}.</p></div>
 <div class="pbox"><h3>What changed in v3</h3><ul class="facts">
  <li>Full-height snap cards, copied from the approved schedule-day screen: 24px white panels, black-weight titles, the right-hand progress rail that turns shimmering green, numbered steps sliding in, the amber-ring pop for the active question.</li>
  <li>Enhanced: one bold flashcard per question, an answer that stamps onto the card with a burst, automatic slide to the next card, a glowing mic with rings while listening, confetti and a popping tick when the experiment starts or finishes.</li>
  <li>Questions cut to 6 pointed ones (7 for the machine), each with “असं सांगा” and an example answer, so one short reply carries what, how much and how often. One answer that covers a later question skips it.</li>
  <li>“Started already?” is one tap on the summary card, so retrospective records are marked without a question.</li>
  <li>Observation, new objective and finishing open as their own short card decks over the experiment page; the reminder opens the observation deck directly.</li></ul></div>
 <div class="pbox"><h3>Decided</h3><ul class="facts"><li>D-207: observation reminders reach the pilot farmer's phone (plugin, Android 13+ permission ask, new APK).</li><li>Home rule D-150: two big doors, so experiments are a smaller third card.</li></ul></div>
 <div class="pbox"><h3>Any other note</h3><textarea id="fbGen" placeholder="Anything about the whole flow">${esc(FB.general||'')}</textarea><button class="btn sec sm" data-pact="saveGen">Save</button></div>`}
async function saveFB(){if(!DB){$('saveL').textContent='Not saved: open this page on claude.ai to save notes.';return}
 try{await DB.doc('feedback/founder').set({screens:FB.screens,general:FB.general,at:new Date().toISOString(),version:3});$('saveL').textContent='Saved.'}catch(e){$('saveL').textContent='Could not save ('+(e&&e.code||'error')+'). Try again.'}}
document.addEventListener('click',e=>{
 const p=e.target.closest('[data-pact]');
 if(p){const a=p.dataset.pact,k=curKey();FB.screens[k]=FB.screens[k]||{};
  if(a==='v'){FB.screens[k].v=p.dataset.v;renderPanel();saveFB()}
  else if(a==='save'){FB.screens[k].note=$('fbNote').value;FB.screens[k].at=new Date().toISOString();saveFB();renderPanel()}
  else if(a==='saveGen'){FB.general=$('fbGen').value;saveFB()}
  else if(a==='jump')jumpTo(p.dataset.v);
  else if(a==='days'){if(!S.exp)ensureExp();if(S.scr!=='exp'){S.stack=['home'];S.scr='exp'}ACT.jump();closeP()}
  else if(a==='reset'){clearAll();S=fresh();render()}
  else if(a==='close')$('panel').classList.remove('open');
  return}
 const b=e.target.closest('[data-act]');if(!b||b.disabled)return;if(b.classList.contains('sheetbg')&&e.target.closest('[data-stop]'))return;const f=ACT[b.dataset.act];if(f)f(b.dataset.v,b)});
document.addEventListener('input',e=>{const k=curKey();if(e.target.id==='fbNote'){FB.screens[k]=FB.screens[k]||{};FB.screens[k].note=e.target.value}else if(e.target.id==='fbGen')FB.general=e.target.value});
document.addEventListener('toggle',e=>{const d=e.target;if(d.matches&&d.matches('details[data-key]')){S.open=S.open||{};S.open[d.dataset.key]=d.open}},true);
$('openPanel').addEventListener('click',()=>{renderPanel();$('panel').classList.add('open')});
let obs=null,lastKey='';
function render(){
 const stories=document.querySelectorAll('#screen .story'),old=stories[stories.length-1],oldTop=old?old.scrollTop:0;
 const key=S.ov?'ov-'+S.ov.type:S.scr;
 $('screen').innerHTML=(SCR[S.scr]||SCR.home)()+overlay()+sheetHTML();renderPanel();
 const all=document.querySelectorAll('#screen .story'),st=all[all.length-1];
 if(st){if(key===lastKey)st.scrollTop=oldTop;
  if(obs)obs.disconnect();obs=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting&&en.intersectionRatio>.5)en.target.classList.add('live')}),{root:st,threshold:[.5,.8]});
  st.querySelectorAll('.vp').forEach(v=>{obs.observe(v);if(S.seen[v.dataset.card+'L'])v.classList.add('live','lived')});
  if(S.go){const t=st.querySelector(`[data-card="${S.go}"]`);S.go=null;if(t)requestAnimationFrame(()=>st.scrollTo({top:t.offsetTop,behavior:RM?'auto':'smooth'}))}
  st.querySelectorAll('.vp').forEach(v=>{S.seen[v.dataset.card]=true;const id=v.dataset.card;if(id.startsWith('q-'))S.seen[id+'a']=!!(S.c&&S.c.answers[id.slice(2)]);setTimeout(()=>{if(v.classList.contains('live'))S.seen[id+'L']=true},1800)})}
 lastKey=key;
 const box=$('scrollbody');if(box&&!st){}}
render();
(async()=>{try{DB=window.claude&&window.claude.use?await window.claude.use('db'):null}catch(e){DB=null}
 if(!DB){dbState='off';renderPanel();return}
 try{const s=await DB.doc('feedback/founder').get();if(s.exists){const d=s.data();FB.screens=JSON.parse(JSON.stringify(d.screens||{}));FB.general=d.general||''}}catch(e){}
 dbState='ok';renderPanel()})();
