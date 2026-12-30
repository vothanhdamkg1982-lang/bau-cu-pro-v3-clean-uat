'use strict';
(() => {
 const $=id=>document.getElementById(id), show=(id,on=true)=>{$(id).hidden=!on;}, text=(id,v)=>{$(id).textContent=v;};
 const c=window.SS03_CONFIG, uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const ref=/^[a-z0-9]{20}$/, blocked=new Set(['aczkaeqonltxpzvaysar']);
 let token=null,ctx=null,room=null,busy=false,epoch=0,selection=new Set(),desired=null;
 const msg=s=>text('message',s);
 const safeConfig=()=>c&&c.ref==='kwgvlxlksevhsrwmrbjk'&&c.deployment_id==='3ad26bee-a54b-4565-9da0-d026d231985f'&&uuid.test(c.deployment_id)&&/^sb_publishable_[A-Za-z0-9_-]{15,200}$/.test(c.key)&&c.site===location.origin+location.pathname&&location.protocol==='https:';
 const storage=()=> 'ss03:'+c.ref+':'+c.deployment_id+':';
 const base=()=> 'https://'+c.ref+'.supabase.co';
 function get(k){try{return sessionStorage.getItem(storage()+k);}catch{return null;}}
 function set(k,v){sessionStorage.setItem(storage()+k,v);}
 function del(k){sessionStorage.removeItem(storage()+k);}
 const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 function error(code){return new Error(code);}
 async function fetchJson(path,method='GET',body,access=token) {
   const h={apikey:c.key,Accept:'application/json'};
   if(access)h.Authorization='Bearer '+access;
   if(body!==undefined)h['Content-Type']='application/json';
   const response=await fetch(base()+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw error(response.status===401?'SESSION_EXPIRED':response.status===403?'ACCESS_DENIED':'REQUEST_REJECTED');
   const value=await response.text();return value?JSON.parse(value):null;
 }
 async function rpc(name,body={}){if(!token)throw error('LOGIN_REQUIRED');return fetchJson('/rest/v1/rpc/'+(name==='context'?'ss03_':'ss06_')+name,'POST',body);}
 function cleanUrl(){history.replaceState(null,'',location.pathname);}
 async function beginLogin(){
   if(!safeConfig())throw error('CONFIG_REQUIRED');
   const verifier=b64(crypto.getRandomValues(new Uint8Array(32)));
   const challenge=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
   set('pkce',JSON.stringify({verifier,created:Date.now()}));del('token');token=null;
   const p=new URLSearchParams({provider:'google',redirect_to:c.site,code_challenge:challenge,code_challenge_method:'s256',prompt:'select_account'});
   location.assign(base()+'/auth/v1/authorize?'+p.toString());
 }
 async function restore(){
   const q=new URLSearchParams(location.search), code=q.get('code');
   if(location.hash){const h=new URLSearchParams(location.hash.slice(1)),id=h.get('room');if(uuid.test(id||''))set('room',id);}
   desired=get('room');
   if(code||q.has('error')||q.has('error_code')){
     // Single exchange: consume verifier and clear callback before network call.
     const raw=get('pkce');del('pkce');del('token');cleanUrl();
     if(!code||q.getAll('code').length!==1||code.length>2048||!raw)throw error('OAUTH_RESTART');
     const p=JSON.parse(raw);
     if(!/^[A-Za-z0-9_-]{43}$/.test(p.verifier)||Date.now()-p.created>600000||Date.now()<p.created)throw error('OAUTH_RESTART');
     const result=await fetchJson('/auth/v1/token?grant_type=pkce','POST',{auth_code:code,code_verifier:p.verifier},null);
     if(typeof result?.access_token!=='string')throw error('OAUTH_RESTART');
     // Refresh/provider tokens deliberately not persisted. Request new Google session on expiry.
     token=result.access_token;set('token',token);
   } else {cleanUrl();token=get('token');}
   if(!token)return;
   const u=await fetchJson('/auth/v1/user');
   if(!u?.id||!Array.isArray(u.identities)||!u.identities.some(i=>i.provider==='google'))throw error('ACCESS_DENIED');
   ctx=await rpc('context');
   if(ctx.deployment_id!==c.deployment_id||ctx.project_ref!==c.ref||ctx.admin!==true)throw error('PROJECT_MISMATCH');
   if(ctx.real_enabled!==false)throw error('PROJECT_MISMATCH');show('login',false);show('workspace');show('logout');show('new',ctx.admin);if(ctx.real_enabled!==false)throw error('PROJECT_MISMATCH');show('sidebar',ctx.admin);show('autoarea',ctx.admin);if(!ctx.admin)$('workspace').classList.add('voter-only');text('identity',ctx.email);text('role',ctx.admin?'QUẢN TRỊ':'CỬ TRI');
   await rooms();if(uuid.test(desired||''))await loadRoom(desired);
 }
 let list=[],view='overview',editing=null,blank=false,imported=null,creationUncertain=false;
 const status=s=>({draft:'Bản nháp',waiting:'Chờ bỏ phiếu',open:'Đang bỏ phiếu',closed:'Đã khóa'}[s]||'Không rõ');
 const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(cls)n.className=cls;return n;};
 function resetSession(){token=null;ctx=null;room=null;epoch++;list=[];try{del('token');del('pkce');del('room');}catch{}clearCodes();show('workspace',false);show('login');show('logout',false);text('identity','');}
 function handle(err){const e=err?.message;const messages={SESSION_EXPIRED:'Phiên hết hạn. Đăng nhập lại.',ACCESS_DENIED:'Không đủ quyền hoặc chưa có tên trong danh sách.',PROJECT_MISMATCH:'Sai dự án hoặc khóa UAT không còn hợp lệ. Đã chặn.',OAUTH_RESTART:'Phiên Google không hợp lệ. Đăng nhập lại.',REQUEST_REJECTED:'Máy chủ từ chối. Kiểm tra phòng, dữ liệu hoặc SQL SS06 đã được cài đặt chưa.',CONFIG_REQUIRED:'Chỉ chấp nhận website HTTPS SS06 đúng cấu hình.',INVALID_FORM:'Kiểm tra số lượng, tên đại biểu và danh sách ứng viên.',CREATE_UNKNOWN:'Làm mới danh sách phòng để đối soát lần lưu trước.',VOTE_UNKNOWN:'Chưa xác nhận kết quả gửi. Cập nhật phòng trước khi thử lại.'};msg(messages[e]||'Không thể hoàn tất. Kiểm tra kết nối và làm mới.');if(['SESSION_EXPIRED','PROJECT_MISMATCH','OAUTH_RESTART'].includes(e))resetSession();}
 async function action(fn){if(busy)return;busy=true;try{await fn();}catch(e){handle(e);}finally{busy=false;}}
 function table(id,headers,rows){const t=el('table'),h=el('thead'),hr=el('tr'),b=el('tbody');headers.forEach(x=>hr.append(el('th',x)));h.append(hr);for(const row of rows){const tr=el('tr');row.forEach(x=>tr.append(el('td',x)));b.append(tr);}t.append(h,b);$(id).replaceChildren(t);}
 function metrics(id,rows){$(id).replaceChildren();for(const [k,v] of rows){const d=el('div',k,'metric');d.append(el('strong',v));$(id).append(d);}}
 function bar(id,label,n,total){const d=el('div',undefined,'barrow'),p=el('progress');p.max=Math.max(total,1);p.value=n;p.setAttribute('aria-label',label);d.append(el('span',label),p,el('strong',n+' / '+total));$(id).append(d);}
 function renderCatalog(){const a=list.filter(r=>view==='hidden'?r.hidden:view==='archived'?r.archived&&!r.hidden:view==='closed'?r.status==='closed'&&!r.archived&&!r.hidden:view==='active'?r.status!=='closed'&&!r.hidden:!r.hidden);const q=$('search').value.trim().toLocaleLowerCase('vi');$('roomlist').replaceChildren();for(const r of a.filter(r=>(r.title+' '+r.id).toLocaleLowerCase('vi').includes(q))){const b=el('button',undefined,'roomcard');b.append(el('strong',r.title),el('span',status(r.status)+' · '+r.id.slice(0,8)+(ctx.admin?' · '+r.submitted_count+'/'+r.eligible_count+' phiếu':'')));b.onclick=()=>action(()=>loadRoom(r.id));$('roomlist').append(b);}if(!$('roomlist').children.length)$('roomlist').append(el('p','Chưa có phòng phù hợp.','muted'));}
 function dashboard(){show('overview',ctx.admin&&view==='overview');show('catalog');if(ctx.admin){const eligible=list.reduce((s,r)=>s+Number(r.eligible_count),0),submitted=list.reduce((s,r)=>s+Number(r.submitted_count),0);metrics('stats',[['Tổng phòng',list.length],['Phòng đang hoạt động',list.filter(r=>r.status!=='closed').length],['Tổng suất đại biểu',eligible],['Phiếu đã nhận',submitted]]);$('charts').replaceChildren();for(const s of ['draft','waiting','open','closed'])bar('charts',status(s),list.filter(r=>r.status===s).length,list.length);$('progress').replaceChildren();bar('progress','Đã nộp phiếu',submitted,eligible);bar('progress','Chưa nộp phiếu',eligible-submitted,eligible);}renderCatalog();}
 async function rooms(){list=await rpc('list');if(!Array.isArray(list))throw error('REQUEST_REJECTED');dashboard();}
 function nav(v){if(!ctx)return;clearCodes();view=v;show('create',false);show('detail',false);show('catalog');text('catalogtitle',({overview:'Phòng gần đây',active:'Phòng hoạt động',closed:'Đã khóa / chưa lưu',archived:'Hồ sơ đã lưu',hidden:'Phòng đã ẩn'})[v]);document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('active',b.dataset.nav===v));dashboard();}
 const ruleLabel=r=>(r.rule==='exact'?'Chọn đúng ':'Chọn tối đa ')+r.selection_limit+' · Bầu '+r.seats+' người · '+(r.allow_blank?'Cho phép phiếu trắng':'Không cho phép phiếu trắng')+' · Ngưỡng '+(r.comparator==='gt'?'>': '≥')+r.threshold+'% / '+({eligible:'đại biểu đủ điều kiện',submitted:'phiếu đã nộp',valid:'phiếu có lựa chọn'}[r.denominator]);
 function evaluate(r){const qualified=r.results.filter(x=>x.qualified),cut=qualified[r.seats-1]?.votes;const tie=qualified.length>r.seats&&cut===qualified[r.seats]?.votes;return {tie,notice:r.den_count===0?'Mẫu số bằng 0; chưa thể xét kết quả.':tie?'Đồng phiếu tại ranh giới ghế; cần quyết định theo quy chế, không tự xác lập người trúng cử.':'Có '+qualified.length+' ứng viên đạt ngưỡng; '+(qualified.length<r.seats?'chưa đủ số ghế. ':'')+'Tổ bầu cử xem xét và xác nhận theo quy chế.'};}
 async function loadRoom(id){const e=++epoch;const r=await rpc('room',{p_room:id});if(e!==epoch)return;if(!r||r.id!==id||r.mode!=='UAT'||r.admin!==true||r.eligible!==false)throw error('PROJECT_MISMATCH');room=r;selection=new Set();blank=false;show('create',false);show('detail');clearCodes();show('qrbox',false);text('roomtitle',r.title);text('roomrule',ruleLabel(r));text('roommode','NGHIỆM THU UAT · '+r.id.slice(0,8));text('status',status(r.status));show('adminpanel',r.admin);show('voterpanel',r.eligible);show('results',false);
 if(r.admin){metrics('metrics',[['Đại biểu',r.eligible_count],['Đã nộp',r.submitted_count],['Chưa nộp',r.eligible_count-r.submitted_count],['Ứng viên',r.candidates.length]]);renderRoster(r);show('edit',r.status==='draft');show('prepare',r.status==='draft');show('backdraft',r.status==='waiting');show('open',r.status==='waiting');$('open').disabled=r.roster.some(v=>!v.issued);show('close',r.status==='open');show('share',r.status==='waiting'||r.status==='open');show('archive',r.status==='closed');show('hide',r.status==='closed');text('archive',r.archived?'Bỏ lưu hồ sơ':'Lưu hồ sơ');text('hide',r.hidden?'Hiện phòng':'Ẩn phòng');
 if(r.status==='closed'){show('results');const ok=r.reconciled===true&&r.ballot_count===r.submitted_count;text('reconcile',ok?'Đối soát khớp: '+r.ballot_count+' phiếu, '+r.blank_count+' phiếu trắng, '+r.eligible_count+' đại biểu.':'Đối soát không khớp. Khóa xuất báo cáo.');text('reportmeta',r.unit+' · '+r.title+' · '+r.id+' · Mở '+date(r.opened_at)+' · Đóng '+date(r.closed_at)+' · '+ruleLabel(r));table('resulttable',['STT','Ứng viên','Số phiếu','Tỷ lệ','Đạt ngưỡng'],r.results.map(x=>[x.ordinal,x.name,x.votes,r.den_count?(100*x.votes/r.den_count).toFixed(2)+'%':'—',x.qualified?'Đạt':'Chưa đạt']));text('decision',evaluate(r).notice);$('reportbars').replaceChildren();for(const x of r.results)bar('reportbars',x.name,x.votes,r.den_count);for(const k of ['xlsx','csv','docx','print'])$(k).disabled=!ok;}}
 $('ballot').replaceChildren();show('submitvote',false);show('numberbox',false);$('numbers').value='';
 if(r.eligible){text('votehelp',ruleLabel(r));if(r.voted)$('ballot').append(el('p','Phiếu của bạn đã được ghi nhận. Không thể gửi lại.','notice'));else if(r.status!=='open')$('ballot').append(el('p','Chưa mở hoặc đã đóng phiếu.'));else{for(const x of r.candidates){const l=el('label',undefined,'choice'),i=el('input');i.type='checkbox';i.dataset.candidate=x.id;i.onchange=()=>{if(i.checked){if(selection.size>=r.selection_limit){i.checked=false;msg('Đã đạt số ứng viên tối đa.');return;}selection.add(x.id);blank=false;}else selection.delete(x.id);syncChoices();};l.append(i,el('span',x.ordinal+'. '+x.name));$('ballot').append(l);}if(r.allow_blank){const l=el('label',undefined,'choice'),i=el('input');i.type='checkbox';i.dataset.blank='yes';i.onchange=()=>{blank=i.checked;if(blank)selection.clear();syncChoices();};l.append(i,el('span','Phiếu trắng'));$('ballot').append(l);}show('submitvote');show('numberbox');syncChoices();}}
 }
 $('numberapply').onclick=()=>{if(!room?.eligible||room.voted||room.status!=='open')return;const a=$('numbers').value.split(',').map(x=>x.trim());if(a.some(x=>!/^\d+$/.test(x))||new Set(a.map(Number)).size!==a.length||a.length>room.selection_limit||a.some(x=>!room.candidates.some(c=>c.ordinal===Number(x)))){msg('STT không hợp lệ hoặc trùng.');return;}selection=new Set(a.map(x=>room.candidates.find(c=>c.ordinal===Number(x)).id));blank=false;syncChoices();};
 function syncChoices(){for(const i of $('ballot').querySelectorAll('input'))i.checked=i.dataset.blank?blank:selection.has(i.dataset.candidate);$('submitvote').disabled=!(blank||selection.size>0&&(room.rule!=='exact'||selection.size===room.selection_limit));}
 function date(v){return v?new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';}
 function form(r){if(creationUncertain){msg('Chưa xác nhận lần lưu trước. Làm mới danh sách phòng trước khi tạo lại.');return;}clearCodes();editing=r||null;imported=null;show('importpreview',false);show('detail',false);show('create');$('creator').reset();text('formtitle',r?'Sửa phòng nháp':'Tạo phòng bầu cử');if(r){for(const k of ['title','unit','seats','rule','threshold','comparator','denominator'])$(k).value=r[k];$('limit').value=r.selection_limit;$('blank').checked=r.allow_blank;$('candidates').value=r.candidates.map(x=>x.name).join('\n');$('voters').value=r.roster.map(x=>x.name).join('\n');}$('create').scrollIntoView({block:'start'});}
 function payload(){const candidates=$('candidates').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),voters=$('voters').value.split(/\r?\n/).filter(s=>s.trim()).map(s=>({name:s.trim()}));const seats=Number($('seats').value),limit=Number($('limit').value),threshold=Number($('threshold').value);if(candidates.length<1||candidates.length>500||voters.length<1||voters.length>500||new Set(candidates.map(x=>x.toLowerCase())).size!==candidates.length||voters.some(x=>!x.name||x.name.length>120)||!Number.isInteger(seats)||!Number.isInteger(limit)||seats<1||limit<seats||limit>candidates.length||!Number.isInteger(threshold)||threshold<0||threshold>100)throw error('INVALID_FORM');return {p_room:editing?.id||null,p_revision:editing?.revision||null,p_title:$('title').value,p_unit:$('unit').value,p_seats:seats,p_limit:limit,p_rule:$('rule').value,p_blank:$('blank').checked,p_threshold:threshold,p_comparator:$('comparator').value,p_denominator:$('denominator').value,p_candidates:candidates,p_voters:voters};}
 function drawQr(value,canvas=$('qr')){const qr=new window.KPQR(-1,1);qr.addData(value);qr.make();const n=qr.getModuleCount(),sc=Math.max(3,Math.floor(380/(n+8))),cv=canvas;cv.width=cv.height=(n+8)*sc;const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.fillStyle='#000';for(let y=0;y<n;y++)for(let k=0;k<n;k++)if(qr.isDark(y,k))x.fillRect((k+4)*sc,(y+4)*sc,sc,sc);}
 function clearCodes() { $('privatecodes').replaceChildren();show('codepanel',false);$('link').value='';const cv=$('qr');cv.getContext('2d').clearRect(0,0,cv.width,cv.height); }
 function renderRoster(r){
   const t=el('table'),h=el('thead'),hr=el('tr'),b=el('tbody');
   for(const k of ['STT','Họ tên','Trạng thái','Quyền bỏ phiếu'])hr.append(el('th',k));h.append(hr);
   const can=['waiting','open'].includes(r.status);show('batchissue',r.status==='waiting');show('ttlarea',can);
   for(const v of r.roster){const tr=el('tr');for(const k of [v.slot,v.name,v.used?'Đã nộp':v.issued?'Đã cấp mã':'Chưa có mã / hết hạn'])tr.append(el('td',k));const td=el('td');
    if(can&&!v.used){for(const [label,act] of [[v.issued?'Cấp lại':'Cấp mã',v.expires_at?'reissue':'issue'],['Thu hồi','revoke']]){if(act==='revoke'&&!v.expires_at)continue;const btn=el('button',label,'secondary');btn.onclick=()=>action(()=>issue(v.slot,act));td.append(btn);}}tr.append(td);b.append(tr);}
   t.append(h,b);$('roster').replaceChildren(t);
 }
 async function issue(slot,act){
   if(!room?.admin||!confirm(act==='batch'?'Cấp mã riêng cho tất cả suất chưa có mã?':act==='reissue'?'Đã xác minh đúng đại biểu? Mã cũ sẽ bị vô hiệu.':'Xác nhận thao tác cấp/thu hồi quyền?'))return;
   const ttl=Number($('ttl').value);if(!Number.isInteger(ttl)||ttl<5||ttl>1440)throw error('INVALID_FORM');
   const id=room.id, codes=await rpc('issue',{p_room:id,p_slot:slot,p_ttl:ttl,p_action:act});await loadRoom(id);
   if(!Array.isArray(codes))throw error('REQUEST_REJECTED');if(!codes.length){msg('Đã cập nhật quyền.');return;}
   const host=$('privatecodes');for(const item of codes){if(!Number.isInteger(item.slot)||!/^[0-9a-f]{64}$/.test(item.code))throw error('REQUEST_REJECTED');
    const d=el('article',undefined,'privatecard'),url=new URL('vote.html',c.site).href+'#room='+id+'&access='+item.code;
    d.append(el('strong','Đại biểu số '+item.slot));const input=el('input');input.readOnly=true;input.value=url;input.setAttribute('aria-label','Link riêng đại biểu '+item.slot);d.append(input);
    const copy=el('button','Sao chép link riêng','secondary'),copyCode=el('button','Sao chép mã riêng','secondary'),qr=el('button','Hiện QR riêng','secondary');copy.onclick=()=>action(async()=>{await navigator.clipboard.writeText(url);msg('Đã sao chép link riêng. Chỉ gửi đúng đại biểu.');});copyCode.onclick=()=>action(async()=>{await navigator.clipboard.writeText(item.code);msg('Đã sao chép mã riêng.');});qr.onclick=()=>{const canvas=el('canvas');drawQr(url,canvas);qr.replaceWith(canvas);};d.append(copy,copyCode,qr);host.append(d);}
   show('codepanel');$('codepanel').scrollIntoView({block:'start'});
 }
 $('batchissue').onclick=()=>action(()=>issue(null,'batch'));$('clearcodes').onclick=clearCodes;
 function reportRows(r){return [['BẦU CỬ PRO V3.0','UAT — KHÔNG PHẢI BẦU CỬ THẬT'],['Đơn vị',r.unit],['Tên cuộc bầu cử',r.title],['Mã phòng',r.id],['Mở phiếu',date(r.opened_at)],['Đóng phiếu',date(r.closed_at)],['Quy tắc',ruleLabel(r)],['Đại biểu',r.eligible_count],['Phiếu đã nộp',r.submitted_count],['Phiếu trắng',r.blank_count],['Phiếu có lựa chọn',r.ballot_count-r.blank_count],['Chưa nộp',r.eligible_count-r.submitted_count],['Mẫu số',r.den_count],['Đối soát','Khớp'],['STT','Ứng viên','Số phiếu','Tỷ lệ (%)','Đạt ngưỡng'],...r.results.map(x=>[x.ordinal,x.name,x.votes,r.den_count?Number((100*x.votes/r.den_count).toFixed(2)):'—',x.qualified?'Đạt':'Chưa đạt']),['Ghi chú',evaluate(r).notice],['Phạm vi','Nghiệm thu kỹ thuật; không xác lập chức danh hoặc thay quyết định của cấp có thẩm quyền.'],['Trưởng ban','________________'],['Thư ký','________________']];}
 function report(type){if(!room?.admin||room.status!=='closed'||room.reconciled!==true||room.ballot_count!==room.submitted_count||$(type).disabled)return;window.SS04Exports.download(type,reportRows(room),'BAU_CU_UAT_'+room.id);}
 $('google').onclick=()=>action(beginLogin);
 $('logout').onclick=()=>action(async()=>{try{await fetchJson('/auth/v1/logout?scope=local','POST');msg('Đã đăng xuất.');}catch{msg('Đã xóa phiên tại máy; chưa xác nhận thu hồi trên máy chủ.');}finally{resetSession();}});
 $('reload').onclick=()=>action(async()=>{await rooms();creationUncertain=false;if(room&&!$('detail').hidden)await loadRoom(room.id);});$('refreshroom').onclick=()=>action(()=>loadRoom(room.id));
 $('new').onclick=$('navnew').onclick=()=>{if(ctx?.admin&&!busy)form(null);};$('cancel').onclick=()=>show('create',false);$('edit').onclick=()=>{if(room?.admin&&!busy)form(room);};
 $('creator').onsubmit=ev=>{ev.preventDefault();action(async()=>{if(creationUncertain)throw error('CREATE_UNKNOWN');const p=payload();if(!confirm('Lưu phòng UAT với '+p.p_voters.length+' đại biểu và '+p.p_candidates.length+' ứng viên?'))return;creationUncertain=true;const id=await rpc('save',p);await rooms();creationUncertain=false;await loadRoom(id);});};
 const transitions={prepare:'prepare',backdraft:'edit',open:'open',close:'close',archive:null,hide:null};for(const k of Object.keys(transitions))$(k).onclick=()=>action(async()=>{if(!room?.admin)return;let a=transitions[k]||(k==='archive'?(room.archived?'unarchive':'archive'):(room.hidden?'unhide':'hide'));if(!confirm(a==='close'?'Đóng phiếu vĩnh viễn? Không thể mở lại.':'Xác nhận: '+$(k).textContent+'?'))return;await rpc('transition',{p_room:room.id,p_action:a,p_revision:room.revision});await rooms();await loadRoom(room.id);});
 $('share').onclick=()=>{if(!room?.admin)return;const url=new URL('vote.html',c.site).href+'#room='+room.id;$('link').value=url;drawQr(url);show('qrbox');};$('copy').onclick=()=>action(async()=>{await navigator.clipboard.writeText($('link').value);msg('Đã sao chép link phòng.');});$('downloadqr').onclick=()=>{const a=el('a');a.href=$('qr').toDataURL('image/png');a.download='QR_'+room.id+'.png';a.click();};
 $('submitvote').onclick=()=>action(async()=>{if($('submitvote').disabled||!confirm('Xác nhận gửi phiếu kín? Không thể sửa hoặc gửi lại.'))return;const id=room.id;try{const v=await rpc('vote',{p_room:id,p_choices:blank?[]:[...selection]});if(!['SUBMITTED','ALREADY_SUBMITTED'].includes(v))throw error('VOTE_UNKNOWN');msg('Phiếu đã được ghi nhận.');}catch(e){if(e.message==='SESSION_EXPIRED')throw e;throw error('VOTE_UNKNOWN');}finally{try{await loadRoom(id);}catch{}}});
 for(const k of ['csv','xlsx','docx'])$(k).onclick=()=>report(k);$('print').onclick=()=>{if(room?.admin&&!$('print').disabled&&room.status==='closed')window.print();};
 $('toggle').onclick=()=>{const compact=$('workspace').classList.toggle('compact');$('toggle').setAttribute('aria-expanded',String(!compact));text('toggle',compact?'›':'‹');};document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>nav(b.dataset.nav));$('search').oninput=renderCatalog;
 $('navdetail').onclick=()=>{if(room){show('detail');$('detail').scrollIntoView();}else msg('Chọn một phòng trước.');};$('navqr').onclick=()=>{if(room?.admin){show('detail');$('rostersection').scrollIntoView();}else msg('Chọn một phòng trước.');};$('navreport').onclick=()=>{if(room?.admin&&room.status==='closed'){show('detail');$('results').scrollIntoView();}else msg('Chọn một phòng đã khóa.');};
 $('xlsxpreview').onclick=()=>action(async()=>{const f=$('xlsxinput').files[0];if(!f)throw error('INVALID_FORM');const r=await window.RC84Excel.parse(f);imported=r.names; $('importnames').replaceChildren(...imported.map((n,i)=>el('div',(i+1)+'. '+n)));text('importcount','Đọc '+imported.length+' ứng viên. Kiểm tra trước khi thay danh sách.');show('importpreview');});$('importapply').onclick=()=>{if(imported&&confirm('Thay danh sách ứng viên trong biểu mẫu?')){$('candidates').value=imported.join('\n');show('importpreview',false);}};
 $('rosterimport').onclick=()=>action(async()=>{const f=$('rosterfile').files[0];if(!f||f.size>1000000)throw error('INVALID_FORM');const s=await f.text();if(confirm('Thay danh sách đại biểu bằng nội dung tệp?'))$('voters').value=s.replace(/^\uFEFF/,'');});
 if(!safeConfig()){text('configuration','Chỉ mở bản đã cấu hình đúng website HTTPS.');return;}
 $('google').disabled=false;action(restore);if(typeof setInterval==='function')setInterval(()=>{if(ctx?.admin&&$('auto').checked&&!busy&&$('create').hidden&&(!room||!room.eligible||room.voted)&&$('qrbox').hidden&&$('codepanel').hidden)action(async()=>{await rooms();if(room&&!$('detail').hidden&&['waiting','open'].includes(room.status))await loadRoom(room.id);});},10000);
})();

