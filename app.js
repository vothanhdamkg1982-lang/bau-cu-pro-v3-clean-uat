'use strict';
(() => {
 const $=id=>document.getElementById(id), show=(id,on=true)=>{const n=$(id);if(n.hidden===!!on)n.hidden=!on;}, text=(id,v)=>{const n=$(id),value=String(v);if(n.textContent!==value)n.textContent=value;};
 const c=window.SS03_CONFIG, uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const ref=/^[a-z0-9]{20}$/, blocked=new Set(['aczkaeqonltxpzvaysar']);
 let token=null,ctx=null,room=null,busy=false,polling=false,pollVersion=0,epoch=0,selection=new Set(),desired=null,qrState=null,drawnQr=null;
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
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
   if(!response.ok){
     if(response.status===401)throw error('SESSION_EXPIRED');
     let code;try{code=JSON.parse(await response.text())?.message;}catch{}
     if(['REVIEW_ACCESS_NOT_APPROVED','REVIEW_ROOM_ACTIVE','REVIEW_ACCESS_DENIED','REVIEW_IDENTITY_CHANGED','SC01_LICENSE_REQUIRED'].includes(code))throw error(code);
     throw error(response.status===403?'ACCESS_DENIED':'REQUEST_REJECTED');
   }
   const value=await response.text();return value?JSON.parse(value):null;
 }
 async function rpc(name,body={}){if(!token)throw error('LOGIN_REQUIRED');if(ctx?.reviewer===true&&['save_real','report_metadata','review_access'].includes(name))throw error('ACCESS_DENIED');return fetchJson('/rest/v1/rpc/'+(['save_real','report_metadata'].includes(name)?'ss07_':['save_anon','requests_anon','enable_anon','decide_anon','bulk_anon'].includes(name)?'ss063_':['enable','requests','decide'].includes(name)?'ss062_':['context','delete_draft','review_access','issue'].includes(name)?'ss061_':'ss06_')+name.replace(/_anon$/,''),'POST',body);}
 // Context is checked again before council actions and periodically while the tab is visible.
 async function verifyCouncil(){
   const next=await rpc('context');
   if(next?.deployment_id!==c.deployment_id||next?.project_ref!==c.ref)throw error('PROJECT_MISMATCH');
   if(!scopeAllowed(next,'council')||next.email!==ctx?.email)throw error('REVIEW_ACCESS_NOT_APPROVED');
 }
 function cleanUrl(){history.replaceState(null,'',location.pathname);}
 const loginScopes=new Set(['admin','council']);
 function scopeAllowed(context,scope){
   return context?.admin===true && (
     scope==='council' ? context.reviewer===true && context.real_enabled===false && context.production_contract===true :
     scope==='admin' ? context.reviewer===false : false
   );
 }
 async function beginLogin(scope){
   if(!loginScopes.has(scope))throw error('ACCESS_DENIED');
   if(!safeConfig())throw error('CONFIG_REQUIRED');
   const verifier=b64(crypto.getRandomValues(new Uint8Array(32)));
   const challenge=b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
   set('pkce',JSON.stringify({verifier,created:Date.now(),scope}));del('token');del('login_scope');token=null;
   const p=new URLSearchParams({provider:'google',redirect_to:c.site,code_challenge:challenge,code_challenge_method:'s256',prompt:'select_account'});
   location.assign(base()+'/auth/v1/authorize?'+p.toString());
 }
 async function restore(){
   const q=new URLSearchParams(location.search), code=q.get('code');
   const entry=q.get('access')==='council'?'admin':q.get('access');
   if(q.get('license')==='center'&&!code){sessionStorage.setItem('sc01:center-intent:BC','1');del('token');del('pkce');del('login_scope');cleanUrl();return;}

   let requestedScope=null;
   // A portal link selects a sign-in entrance, never a permission. Do not reuse a previous account.
   if(!q.has('code')&&!q.has('error')&&!q.has('error_code')&&q.getAll('access').length===1&&loginScopes.has(entry)){
     del('token');del('pkce');del('login_scope');del('room');token=null;cleanUrl();
     $('access-'+entry).classList.add('up02-selected');
     $('access-'+entry).querySelector('button').focus();
     return;
   }
   if(location.hash){const h=new URLSearchParams(location.hash.slice(1)),id=h.get('room');if(uuid.test(id||''))set('room',id);}
   desired=get('room');
   if(code||q.has('error')||q.has('error_code')){
     // Single exchange: consume verifier and clear callback before network call.
     const raw=get('pkce');del('pkce');del('token');cleanUrl();
     if(!code||q.getAll('code').length!==1||code.length>2048||!raw)throw error('OAUTH_RESTART');
     const p=JSON.parse(raw);requestedScope=p.scope;if(!loginScopes.has(requestedScope))throw error('OAUTH_RESTART');
     if(!/^[A-Za-z0-9_-]{43}$/.test(p.verifier)||Date.now()-p.created>600000||Date.now()<p.created)throw error('OAUTH_RESTART');
     const result=await fetchJson('/auth/v1/token?grant_type=pkce','POST',{auth_code:code,code_verifier:p.verifier},null);
     if(typeof result?.access_token!=='string')throw error('OAUTH_RESTART');
     // Refresh/provider tokens deliberately not persisted. Request new Google session on expiry.
     token=result.access_token;set('token',token);set('login_scope',requestedScope);
   } else {cleanUrl();token=get('token');requestedScope=get('login_scope');}
   if(!token)return;
   const u=await fetchJson('/auth/v1/user');
   if(!u?.id||!Array.isArray(u.identities)||!u.identities.some(i=>i.provider==='google'))throw error('ACCESS_DENIED');
   let lic=null;
   try{lic=await fetchJson('/rest/v1/rpc/sc01_license_session','POST',{});}catch{}
   if(lic?.app==='BC'&&lic?.version===1&&lic?.ready===true&&lic.scope==='activation_required'){
     show('sc01Activation');show('logout');text('sc01Status',u.email||'');return;
   }
   ctx=await rpc('context');
   if(ctx.reviewer!==false||ctx.admin!==true||(lic&& !['owner','customer'].includes(lic.scope)))throw error('ORGANIZER_NOT_APPROVED');
   if(lic?.scope==='customer'&&!(lic.ready===true&&lic.app==='BC'&&lic.version===1))throw error('ACCESS_DENIED');
   requestedScope='admin';
   show('sc01Activation',false);show('sc01Center',lic?.scope==='owner'||!lic);
   if(sessionStorage.getItem('sc01:center-intent:BC')==='1'){
      sessionStorage.removeItem('sc01:center-intent:BC');
      if(lic?.scope!=='owner')throw error('ACCESS_DENIED');
      sessionStorage.setItem('sc01:center-token:BC',token);location.assign('https://vothanhdamkg1982-lang.github.io/kiem-phieu-pro-v11/portal/license.html');return;
   }
   if(ctx.deployment_id!==c.deployment_id||ctx.project_ref!==c.ref )throw error('PROJECT_MISMATCH');
   if(ctx.admin!==true)throw error(requestedScope==='council'?'COUNCIL_NOT_APPROVED':'ORGANIZER_NOT_APPROVED');
   // Server context is the only authority; local intent never grants a role.
   // Existing sessions without a role marker are resolved from the server.
   if(requestedScope===null)requestedScope=ctx.reviewer===true?'council':'admin';
   if(!scopeAllowed(ctx,requestedScope))throw error(requestedScope==='council'?'COUNCIL_NOT_APPROVED':'ADMIN_SCOPE_REQUIRED');
   set('login_scope',requestedScope);
   if(typeof ctx.real_enabled!=='boolean'||(ctx.real_enabled===true&&ctx.production_contract!==true))throw error('PROJECT_MISMATCH');await rooms();show('login',false);show('workspace');show('logout');show('new',canCreate());show('sidebar',ctx.admin);show('autoarea',ctx.admin);if(!ctx.admin)$('workspace').classList.add('voter-only');text('identity',ctx.email);text('workspace_mode',ctx.reviewer?'Không gian độc lập của hội đồng':canCreate()?'Điều hành bầu cử':'Chưa được cấp quyền tạo cuộc bầu cử chính thức. Hồ sơ cũ vẫn có thể tra cứu.');$('navnew').disabled=!canCreate();show('navhistory',!ctx.reviewer);text('role',ctx.reviewer?'KHÔNG GIAN TRẢI NGHIỆM':'QUẢN TRỊ');show('reviewadmin',false);
   if(uuid.test(desired||'')&&activeList().some(r=>r.id===desired))await loadRoom(desired);
 }
 let list=[],view='overview',editing=null,blank=false,imported=null,creationUncertain=false;
 const status=s=>({draft:'Chưa mở',waiting:'Chờ bỏ phiếu',open:'Đang bỏ phiếu',closed:'Đã khóa'}[s]||'Không rõ');
 const el=(tag,value,cls)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);if(cls)n.className=cls;return n;};
 function resetSession(){show('sc01Activation',false);show('sc01Center',false);$('sc01Code').value='';sessionStorage.removeItem('sc01:center-token:BC');sessionStorage.removeItem('sc01:center-intent:BC');clearReportMeta();token=null;ctx=null;room=null;qrState=null;drawnQr=null;show('qrbox',false);$('link').value='';epoch++;list=[];desired=null;editing=null;imported=null;creationUncertain=false;selection.clear();blank=false;view='overview';show('detail',false);show('create',false);for(const id of ['roomlist','stats','charts','progress','approvalrows','approvalcounts','roster','metrics','resulttable','reportbars','ballot','importnames','printreport'])$(id).replaceChildren();for(const id of ['title','unit','candidates','voters','votercount','reviewemail','search','approvalsearch','numbers'])$(id).value='';$('qr').width=0;try{del('token');del('pkce');del('room');del('login_scope');}catch{}clearCodes();show('workspace',false);show('login');show('logout',false);text('identity','');}
 function handle(err){const e=err?.message;const messages={INVALID_VOTER_COUNT:'Nhập tổng số đại biểu là số nguyên từ 1 đến 500.',ROOM_CAPACITY_FULL:'Đã hết suất đại biểu. Chỉ có thể chuyển quyền hoặc thu hồi quyền cũ hợp lệ.',SESSION_EXPIRED:'Phiên hết hạn. Đăng nhập lại.',SC01_LICENSE_REQUIRED:'Bản quyền không còn hiệu lực.',ORGANIZER_NOT_APPROVED:'Tài khoản Google đã xác minh nhưng chưa được cấp quyền điều hành. Liên hệ tác giả để cấp không gian riêng.',COUNCIL_NOT_APPROVED:'Tài khoản này chưa có quyền hội đồng. Hãy sử dụng tài khoản độc lập đã được tác giả cấp quyền.',ADMIN_SCOPE_REQUIRED:'Tài khoản này không thuộc không gian quản trị. Hãy chọn lối vào hội đồng hoặc đăng nhập lại bằng tài khoản quản trị.',ACCESS_DENIED:'Không đủ quyền hoặc chưa có tên trong danh sách.',PROJECT_MISMATCH:'Không xác minh được cấu hình hệ thống. Đã chặn.',OAUTH_RESTART:'Phiên Google không hợp lệ. Đăng nhập lại.',REVIEW_ACCESS_NOT_APPROVED:'Quyền hội đồng không còn hiệu lực. Vui lòng liên hệ tác giả.',REVIEW_ROOM_ACTIVE:'Không thể thu hồi khi còn phòng chờ hoặc đang mở. Yêu cầu hội đồng đóng hoặc xử lý phòng trước.',REVIEW_ACCESS_DENIED:'Không thể cấp quyền cho tài khoản này.',REVIEW_IDENTITY_CHANGED:'Định danh Google không khớp. Dừng cấp quyền.',REVIEW_RESULT_UNCONFIRMED:'Máy chủ chưa xác nhận thay đổi quyền. Không coi thao tác là thành công.',REQUEST_REJECTED:'Máy chủ từ chối. Kiểm tra quyền, trạng thái phòng và kết nối.',CONFIG_REQUIRED:'Chỉ chấp nhận website HTTPS SS06 đúng cấu hình.',INVALID_FORM:'Kiểm tra số lượng, tên đại biểu và danh sách ứng viên.',CREATE_UNKNOWN:'Làm mới danh sách phòng để đối soát lần lưu trước.',VOTE_UNKNOWN:'Chưa xác nhận kết quả gửi. Cập nhật phòng trước khi thử lại.'};msg(messages[e]||'Không thể hoàn tất. Kiểm tra kết nối và làm mới.');if(['SC01_LICENSE_REQUIRED','SESSION_EXPIRED','PROJECT_MISMATCH','OAUTH_RESTART','ORGANIZER_NOT_APPROVED','COUNCIL_NOT_APPROVED','ADMIN_SCOPE_REQUIRED','REVIEW_ACCESS_NOT_APPROVED'].includes(e))resetSession();}
 async function action(fn,check=true){if(busy)return;busy=true;epoch++;msg('');try{if(check&&ctx?.reviewer===true)await verifyCouncil();await fn();}catch(e){handle(e);}finally{busy=false;}}
 function table(id,headers,rows){const t=el('table'),h=el('thead'),hr=el('tr'),b=el('tbody');headers.forEach(x=>hr.append(el('th',x)));h.append(hr);for(const row of rows){const tr=el('tr');row.forEach(x=>tr.append(el('td',x)));b.append(tr);}t.append(h,b);$(id).replaceChildren(t);}
 function metrics(id,rows){$(id).replaceChildren();for(const [k,v] of rows){const d=el('div',k,'metric');d.append(el('strong',v));$(id).append(d);}}
 function bar(id,label,n,total){const d=el('div',undefined,'barrow'),p=el('progress');p.max=Math.max(total,1);p.value=n;p.setAttribute('aria-label',label);d.append(el('span',label),p,el('strong',n+' / '+total));$(id).append(d);}
 const canCreate=()=>ctx?.admin===true&&(ctx.reviewer===true||(ctx.production_contract===true&&ctx.real_enabled===true));
 const isHistorical=r=>r.mode==='UAT'&&ctx?.reviewer!==true;
 const activeList=()=>list.filter(r=>ctx?.reviewer===true?r.mode==='UAT':r.mode==='REAL');
 function renderCatalog(){const a=(view==='history'?list.filter(isHistorical):activeList()).filter(r=>view==='history'?true:view==='hidden'?r.hidden:view==='archived'?r.archived&&!r.hidden:view==='closed'?r.status==='closed'&&!r.archived&&!r.hidden:view==='draft'?r.status==='draft'&&!r.hidden:view==='active'?['open','waiting'].includes(r.status)&&!r.hidden:!r.hidden);const q=$('search').value.trim().toLocaleLowerCase('vi');$('roomlist').replaceChildren();for(const r of a.filter(r=>(r.title+' '+r.id).toLocaleLowerCase('vi').includes(q))){const b=el('button',undefined,'roomcard');b.append(el('strong',r.title),el('span',status(r.status)+' · '+r.id.slice(0,8)+(ctx.admin?' · '+r.submitted_count+'/'+r.eligible_count+' phiếu':'')));b.onclick=()=>action(()=>loadRoom(r.id));$('roomlist').append(b);}if(!$('roomlist').children.length)$('roomlist').append(el('p','Chưa có phòng phù hợp.','muted'));}
 function dashboard(){show('overview',ctx.admin&&view==='overview');show('catalog');if(ctx.admin){const list=activeList(),eligible=list.reduce((s,r)=>s+Number(r.eligible_count),0),submitted=list.reduce((s,r)=>s+Number(r.submitted_count),0);metrics('stats',[['Tổng phòng',list.length],['Đang hoạt động',list.filter(r=>['open','waiting'].includes(r.status)).length],['Chưa mở',list.filter(r=>r.status==='draft').length],['Tổng suất đại biểu',eligible],['Phiếu đã nhận',submitted]]);$('charts').replaceChildren();for(const s of ['draft','waiting','open','closed'])bar('charts',status(s),list.filter(r=>r.status===s).length,list.length);$('progress').replaceChildren();bar('progress','Đã nộp phiếu',submitted,eligible);bar('progress','Chưa nộp phiếu',eligible-submitted,eligible);}renderCatalog();}
 async function rooms(){const next=await rpc('list');if(!Array.isArray(next)||next.some(r=>!['REAL','UAT'].includes(r.mode)||r.mode==='REAL'&&ctx.reviewer))throw error('REQUEST_REJECTED');list=next;dashboard();}
 function nav(v){if(!ctx||busy)return;epoch++;msg('');clearCodes();view=v;show('create',false);show('detail',false);show('catalog');text('catalogtitle',({overview:'Phòng gần đây',active:'Phòng hoạt động',draft:'Phòng đã lưu',closed:'Đã khóa / chưa lưu',archived:'Hồ sơ đã lưu',hidden:'Phòng đã ẩn',history:'Hồ sơ lưu trữ trước đây'})[v]);document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('active',b.dataset.nav===v));dashboard();}
 // The backend supplies immutable provenance; historical records never become official.
 const roomModeLabel=r=>r.mode==='UAT'?'HỒ SƠ KHÔNG CHÍNH THỨC':r.mode==='REAL'?'BẦU CỬ CHÍNH THỨC':'Không xác định';
 const roomReportScope=r=>r.mode==='UAT'?'Hồ sơ lưu trữ từ giai đoạn nghiệm thu, không phải kết quả bầu cử chính thức.':'';
 const ruleLabel=r=>(r.rule==='exact'?'Chọn đúng ':'Chọn tối đa ')+r.selection_limit+' · Bầu '+r.seats+' người · '+(r.allow_blank?'Cho phép phiếu trắng':'Không cho phép phiếu trắng')+' · Ngưỡng '+(r.comparator==='gt'?'>': '≥')+r.threshold+'% / '+({eligible:'đại biểu đủ điều kiện',submitted:'phiếu đã nộp',valid:'phiếu có lựa chọn'}[r.denominator]);
 function evaluate(r){const qualified=r.results.filter(x=>x.qualified),cut=qualified[r.seats-1]?.votes;const tie=qualified.length>r.seats&&cut===qualified[r.seats]?.votes;return {tie,notice:r.den_count===0?'Mẫu số bằng 0; chưa thể xét kết quả.':tie?'Đồng phiếu tại ranh giới ghế; cần quyết định theo quy chế, không tự xác lập người trúng cử.':'Có '+qualified.length+' ứng viên đạt ngưỡng; '+(qualified.length<r.seats?'chưa đủ số ghế. ':'')+'Tổ bầu cử xem xét và xác nhận theo quy chế.'};}
 // Fetch a complete, validated read snapshot before touching the visible room.
 async function roomSnapshot(id,valid=()=>true){
   const r=await rpc('room',{p_room:id});
   if(!valid())return null;
   if(!r||r.id!==id||list.find(x=>x.id===id)?.mode!==r.mode||!['UAT','REAL'].includes(r.mode)||r.mode==='REAL'&&(ctx.reviewer===true||ctx.production_contract!==true)||r.admin!==true||r.eligible!==false)throw error('PROJECT_MISMATCH');
   if(!Array.isArray(r.roster)||!Array.isArray(r.candidates))throw error('REQUEST_REJECTED');
   const q=isHistorical(r)?{enabled:false,anonymous:false,items:[]}:await rpc('requests_anon',{p_room:id});
   if(!valid())return null;
   if(!q||typeof q.enabled!=='boolean'||!Array.isArray(q.items)||q.enabled&&!/^[0-9a-f]{64}$/.test(q.qr_token))throw error('REQUEST_REJECTED');
   return {r,q};
 }
 const metricData=r=>[['Đại biểu',r.eligible_count],['Đã nộp',r.submitted_count],['Chưa nộp',r.eligible_count-r.submitted_count],['Ứng viên',r.candidates.length]];
 const rosterData=(r,q)=>[r.status,r.roster,q.enabled,q.anonymous];
 const approvalData=(r,q)=>[r.status,r.eligible_count,r.roster,q.enabled,q.anonymous,q.items,q.expires_at,r.revision,q.qr_token];
 function adminControls(r){
   if(isHistorical(r)){for(const k of ['edit','deletedraft','prepare','backdraft','open','close','share','archive','hide'])show(k,false);return;}
   show('edit',r.status==='draft');show('deletedraft',r.status==='draft'&&!r.opened_at&&r.submitted_count===0&&r.roster.every(v=>!v.used&&!v.issued&&!v.expires_at));show('prepare',r.status==='draft');show('backdraft',r.status==='waiting');show('open',r.status==='waiting');$('open').disabled=r.roster.some(v=>!v.issued)||(r.mode==='REAL'&&!canCreate());show('close',r.status==='open');show('share',r.status==='waiting'||r.status==='open');show('archive',r.status==='closed');show('hide',r.status==='closed');text('archive',r.archived?'Bỏ lưu hồ sơ':'Lưu hồ sơ');text('hide',r.hidden?'Hiện phòng':'Ẩn phòng');
 }
 function applyRoom({r,q}){
   const previous=room,priorQr=qrState;
   const incremental=!isHistorical(r)&&previous?.id===r.id&&previous.status===r.status&&['waiting','open'].includes(r.status)&&priorQr&&!$('detail').hidden&&$('create').hidden;
   room=r;qrState=q;
   if(incremental){
     text('roomtitle',r.title);text('roomrule',ruleLabel(r));text('status',status(r.status));
     if(!same(metricData(previous),metricData(r)))metrics('metrics',metricData(r));
     show('rostersection',!q.anonymous);
     if(!same(rosterData(previous,priorQr),rosterData(r,q)))renderRoster(r);
     if(!same(approvalData(previous,priorQr),approvalData(r,q)))renderApprovals();
     syncBulkButton();adminControls(r);showCommonQr();return;
   }
   if(previous?.id!==r.id)clearReportMeta();if(r.mode==='REAL')loadReportMeta(r.report_metadata);show('report_metadata_section',r.mode==='REAL'||r.status==='closed');if(r.mode==='REAL'&&r.status==='draft'&&previous?.id!==r.id)$('report_metadata_section').open=true;show('report_save_metadata',r.mode==='REAL'&&['draft','closed'].includes(r.status));text('report_metadata_help',r.mode==='REAL'?'Lưu thông tin tổ chức trước khi chuẩn bị phòng. Sau khi khóa phiếu, có thể bổ sung ý kiến và lưu lại trước khi xuất biên bản.':'Thông tin bổ sung vào bản lưu trữ trên thiết bị này; không xác lập kết quả chính thức.');for(const k of [...reportMetaIds,'sign_members'])$('report_'+k).disabled=r.mode==='REAL'&&!['draft','closed'].includes(r.status);selection=new Set();blank=false;show('create',false);show('detail');clearCodes();
   if(previous?.id!==r.id||!['waiting','open'].includes(r.status)){show('qrbox',false);$('link').value='';drawnQr=null;}
   text('roomtitle',r.title);text('roomrule',ruleLabel(r));text('roommode',roomModeLabel(r)+' · '+r.id.slice(0,8));text('status',status(r.status));show('adminpanel',r.admin);show('voterpanel',r.eligible);show('results',false);
   if(r.admin){metrics('metrics',metricData(r));if(isHistorical(r)){show('rostersection',false);show('approvalpanel',false);show('qrbox',false);adminControls(r);}else{show('rostersection',!q.anonymous);renderRoster(r);renderApprovals();adminControls(r);if(['waiting','open'].includes(r.status))showCommonQr();}
 if(r.status==='closed'){show('results');const ok=r.reconciled===true&&r.ballot_count===r.submitted_count;text('reconcile',ok?'Đối soát khớp: '+r.ballot_count+' phiếu, '+r.blank_count+' phiếu trắng, '+r.eligible_count+' đại biểu.':'Đối soát không khớp. Khóa xuất báo cáo.');text('report_scope',roomReportScope(r));show('report_scope',!!roomReportScope(r));text('reportmeta',r.unit+' · '+r.title+' · Mở '+date(r.opened_at)+' · Đóng '+date(r.closed_at)+' · '+ruleLabel(r));table('resulttable',['STT','Ứng viên','Số phiếu','Tỷ lệ','Đạt ngưỡng'],r.results.map(x=>[x.ordinal,x.name,x.votes,r.den_count?window.SS04Exports.display(Number((100*x.votes/r.den_count).toFixed(2)))+'%':'—',x.qualified?'Đạt':'Chưa đạt']));text('decision',evaluate(r).notice);$('reportbars').replaceChildren();for(const x of r.results)bar('reportbars',x.name,x.votes,r.den_count);for(const k of ['xlsx','csv','docx','print'])$(k).disabled=!ok;}}
 $('ballot').replaceChildren();show('submitvote',false);show('numberbox',false);$('numbers').value='';
 if(r.eligible){text('votehelp',ruleLabel(r));if(r.voted)$('ballot').append(el('p','Phiếu của bạn đã được ghi nhận. Không thể gửi lại.','notice'));else if(r.status!=='open')$('ballot').append(el('p','Chưa mở hoặc đã đóng phiếu.'));else{for(const x of r.candidates){const l=el('label',undefined,'choice'),i=el('input');i.type='checkbox';i.dataset.candidate=x.id;i.onchange=()=>{if(i.checked){if(selection.size>=r.selection_limit){i.checked=false;msg('Đã đạt số ứng viên tối đa.');return;}selection.add(x.id);blank=false;}else selection.delete(x.id);syncChoices();};l.append(i,el('span',x.ordinal+'. '+x.name));$('ballot').append(l);}if(r.allow_blank){const l=el('label',undefined,'choice'),i=el('input');i.type='checkbox';i.dataset.blank='yes';i.onchange=()=>{blank=i.checked;if(blank)selection.clear();syncChoices();};l.append(i,el('span','Phiếu trắng'));$('ballot').append(l);}show('submitvote');show('numberbox');syncChoices();}}
 }
 async function loadRoom(id){const e=++epoch;const data=await roomSnapshot(id,()=>e===epoch);if(data&&e===epoch)applyRoom(data);}
 $('numberapply').onclick=()=>{if(!room?.eligible||room.voted||room.status!=='open')return;const a=$('numbers').value.split(',').map(x=>x.trim());if(a.some(x=>!/^\d+$/.test(x))||new Set(a.map(Number)).size!==a.length||a.length>room.selection_limit||a.some(x=>!room.candidates.some(c=>c.ordinal===Number(x)))){msg('STT không hợp lệ hoặc trùng.');return;}selection=new Set(a.map(x=>room.candidates.find(c=>c.ordinal===Number(x)).id));blank=false;syncChoices();};
 function syncChoices(){for(const i of $('ballot').querySelectorAll('input'))i.checked=i.dataset.blank?blank:selection.has(i.dataset.candidate);$('submitvote').disabled=!(blank||selection.size>0&&(room.rule!=='exact'||selection.size===room.selection_limit));}
 function date(v){return v?new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';}
 let anonymousForm=true;
 function form(r){if(!canCreate()||r&&isHistorical(r))return;epoch++;msg('');if(creationUncertain){msg('Chưa xác nhận lần lưu trước. Làm mới danh sách phòng trước khi tạo lại.');return;}clearCodes();editing=r||null;imported=null;show('importpreview',false);show('detail',false);show('create');$('creator').reset();anonymousForm=!r||qrState?.anonymous===true;show('countfield',anonymousForm);show('namedfields',!anonymousForm);$('voters').required=!anonymousForm;$('votercount').required=anonymousForm;$('votercount').value=anonymousForm&&r?String(r.eligible_count??''):'';text('formtitle',r?'Sửa phòng chưa mở':'Tạo phòng bầu cử');if(r){for(const k of ['title','unit','seats','rule','threshold','comparator','denominator'])$(k).value=r[k];$('limit').value=r.selection_limit;$('blank').checked=r.allow_blank;$('candidates').value=r.candidates.map(x=>x.name).join('\n');$('voters').value=r.roster.map(x=>x.name).join('\n');}$('create').scrollIntoView({block:'start'});}
 function payload(){const candidates=$('candidates').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),voters=anonymousForm?[]:$('voters').value.split(/\r?\n/).filter(s=>s.trim()).map(s=>({name:s.trim()})),rawCount=$('votercount').value.trim(),count=Number(rawCount);if(anonymousForm&&(!/^[0-9]+$/.test(rawCount)||!Number.isSafeInteger(count)||count<1||count>500))throw error('INVALID_VOTER_COUNT');const seats=Number($('seats').value),limit=Number($('limit').value),threshold=Number($('threshold').value);if(candidates.length<1||candidates.length>500||(anonymousForm?(!Number.isInteger(count)||count<1||count>500):(voters.length<1||voters.length>500))||new Set(candidates.map(x=>x.toLowerCase())).size!==candidates.length||voters.some(x=>!x.name||x.name.length>120)||!Number.isInteger(seats)||!Number.isInteger(limit)||seats<1||limit<seats||limit>candidates.length||!Number.isInteger(threshold)||threshold<0||threshold>100)throw error('INVALID_FORM');return {p_room:editing?.id||null,p_revision:editing?.revision||null,p_title:$('title').value,p_unit:$('unit').value,p_seats:seats,p_limit:limit,p_rule:$('rule').value,p_blank:$('blank').checked,p_threshold:threshold,p_comparator:$('comparator').value,p_denominator:$('denominator').value,p_candidates:candidates,...(anonymousForm?{p_count:count}:{p_voters:voters})};}
 function drawQr(value,canvas=$('qr')){const qr=new window.KPQR(-1,1);qr.addData(value);qr.make();const n=qr.getModuleCount(),sc=Math.max(3,Math.floor(380/(n+8))),cv=canvas;cv.width=cv.height=(n+8)*sc;const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.fillStyle='#000';for(let y=0;y<n;y++)for(let k=0;k<n;k++)if(qr.isDark(y,k))x.fillRect((k+4)*sc,(y+4)*sc,sc,sc);}
 function clearCodes() { $('privatecodes').replaceChildren();show('codepanel',false); }
 function renderRoster(r){
   const t=el('table'),h=el('thead'),hr=el('tr'),b=el('tbody');
   for(const k of ['STT','Họ tên','Trạng thái','Quyền bỏ phiếu'])hr.append(el('th',k));h.append(hr);
   const can=['waiting','open'].includes(r.status);show('batchissue',r.status==='waiting'&&!qrState?.enabled&&!qrState?.anonymous);show('ttlarea',can&&!qrState?.enabled&&!qrState?.anonymous);
   for(const v of r.roster){const tr=el('tr');for(const k of [v.slot,v.name,v.used?'Đã nộp':v.issued?'Đã xác nhận quyền':'Chưa xác nhận / hết hạn'])tr.append(el('td',k));const td=el('td');
    if(can&&!v.used&&!qrState?.enabled&&!qrState?.anonymous){for(const [label,act] of [[v.issued?'Cấp lại':'Cấp mã',v.expires_at?'reissue':'issue'],['Thu hồi','revoke']]){if(act==='revoke'&&!v.expires_at)continue;const btn=el('button',label,'secondary');btn.onclick=()=>action(()=>issue(v.slot,act));td.append(btn);}}tr.append(td);b.append(tr);}
   t.append(h,b);$('roster').replaceChildren(t);
 }
 async function issue(slot,act){
   if(!room?.admin||qrState?.anonymous||qrState?.enabled||!confirm(act==='batch'?'Cấp mã riêng cho tất cả suất chưa có mã?':act==='reissue'?'Đã xác minh đúng đại biểu? Mã cũ sẽ bị vô hiệu.':'Xác nhận thao tác cấp/thu hồi quyền?'))return;
   const ttl=Number($('ttl').value);if(!Number.isInteger(ttl)||ttl<5||ttl>1440)throw error('INVALID_FORM');
   const id=room.id, codes=await rpc('issue',{p_room:id,p_slot:slot,p_ttl:ttl,p_action:act});await loadRoom(id);
   clearCodes();if(!Array.isArray(codes))throw error('REQUEST_REJECTED');if(!codes.length){msg('Đã cập nhật quyền.');return;}
   const host=$('privatecodes');for(const item of codes){if(!Number.isInteger(item.slot)||!/^(?:[0-9a-f]{24}|[0-9a-f]{64})$/.test(item.code))throw error('REQUEST_REJECTED');
    const d=el('article',undefined,'privatecard'),url=new URL('vote.html',c.site).href+'#room='+id+'&access='+item.code;
    d.append(el('strong','Đại biểu số '+item.slot+' · '+(room.roster.find(v=>v.slot===item.slot)?.name||'')));const input=el('input');input.readOnly=true;input.value=item.code.toUpperCase().match(/.{1,4}/g).join('-');input.setAttribute('aria-label','Mã riêng đại biểu '+item.slot);d.append(input);
    const copy=el('button','Sao chép link riêng','secondary'),copyCode=el('button','Sao chép mã riêng','secondary'),qr=el('button','Hiện QR riêng','secondary');copy.onclick=()=>action(async()=>{await navigator.clipboard.writeText(url);msg('Đã sao chép link riêng. Chỉ gửi đúng đại biểu.');});copyCode.onclick=()=>action(async()=>{await navigator.clipboard.writeText(item.code);msg('Đã sao chép mã riêng.');});qr.onclick=()=>{const canvas=el('canvas');drawQr(url,canvas);qr.replaceWith(canvas);};d.append(copyCode,copy,qr);host.append(d);}
   show('codepanel');$('codepanel').scrollIntoView({block:'start'});
 }
 $('deletedraft').onclick=()=>action(async()=>{if(!room?.admin||isHistorical(room)||room.status!=='draft'||!confirm('Xóa vĩnh viễn phòng chưa mở '+room.title+'? Chỉ phòng chưa có phiếu và không còn mã được phép xóa.'))return;const id=room.id;if(prompt('Nhập 8 ký tự đầu mã phòng '+id.slice(0,8))!==id.slice(0,8))return;const ok=await rpc('delete_draft',{p_room:id,p_revision:room.revision,p_confirmation:id});if(ok!==true)throw error('REQUEST_REJECTED');room=null;await rooms();nav('overview');msg('Đã xóa phòng chưa mở trống.');});
 $('reviewgrant').onclick=()=>action(async()=>{if(ctx?.admin!==true||ctx.reviewer!==false)return;const e=$('reviewemail').value.trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)||!confirm('Cấp quyền trải nghiệm độc lập cho '+e+'? Không cấp quyền vào phòng của thầy.'))return;if(await rpc('review_access',{p_email:e,p_enable:true})!==true)throw error('REVIEW_RESULT_UNCONFIRMED');$('reviewemail').value='';msg('Đã cấp quyền trải nghiệm cho tài khoản Google đã xác minh.');});
 $('reviewrevoke').onclick=()=>action(async()=>{if(ctx?.admin!==true||ctx.reviewer!==false)return;const e=$('reviewemail').value.trim().toLowerCase();if(!e||!confirm('Thu hồi quyền điều hành trải nghiệm của '+e+'?'))return;if(await rpc('review_access',{p_email:e,p_enable:false})!==true)throw error('REVIEW_RESULT_UNCONFIRMED');$('reviewemail').value='';msg('Đã thu hồi quyền trải nghiệm.');});
 $('batchissue').onclick=()=>action(()=>issue(null,'batch'));$('clearcodes').onclick=clearCodes;
 const reportMetaIds=['place','basis','chair','secretary','members','notes'];
 function clearReportMeta(){for(const k of reportMetaIds){const f=$('report_'+k);if(f)f.value='';}const f=$('report_sign_members');if(f)f.checked=false;}
 function currentMeta(){return {...Object.fromEntries(reportMetaIds.map(k=>[k,$('report_'+k)?.value.trim()||''])),signMembers:$('report_sign_members')?.checked===true};}
 function loadReportMeta(m){for(const k of reportMetaIds)$('report_'+k).value=typeof m?.[k]==='string'?m[k]:'';$('report_sign_members').checked=m?.signMembers===true;}
 function metaSaved(r){return same(currentMeta(),Object.fromEntries([...reportMetaIds.map(k=>[k,r.report_metadata?.[k]||'']),['signMembers',r.report_metadata?.signMembers===true]]));}
 function reportRows(r){if(r.mode==='REAL'&&!metaSaved(r))throw error('REPORT_METADATA_UNSAVED');return window.SS04Exports.model(r,r.mode==='REAL'?r.report_metadata:currentMeta(),date,{realEnabled:ctx?.production_contract===true});}
 $('report_save_metadata').onclick=()=>action(async()=>{if(room?.mode!=='REAL'||!['draft','closed'].includes(room.status))return;const m=currentMeta(),missing=window.SS04Exports.organizationMissing(room,m);if(missing.length){msg('Chưa đủ thông tin: '+missing.join('; '));return;}const ok=await rpc('report_metadata',{p_room:room.id,p_revision:room.revision,p_metadata:m});if(ok!==true)throw error('REQUEST_REJECTED');await loadRoom(room.id);msg('Đã lưu thông tin biên bản vào hồ sơ.');});
 function reportReady(type){return room?.admin===true&&['UAT','REAL'].includes(room.mode)&&room.status==='closed'&&room.reconciled===true&&room.ballot_count===room.submitted_count&&!$('detail').hidden&&!$('results').hidden&&!$(type).disabled;}
 function reportError(e){msg(e?.message==='REPORT_METADATA_UNSAVED'?'Hãy lưu thông tin biên bản trước khi xuất.':e?.message==='REPORT_METADATA_REQUIRED'?'Chưa đủ thông tin biên bản: '+e.fields.join('; ')+'.':'Chưa thể xuất biên bản: dữ liệu đối soát không đầy đủ hoặc không nhất quán.');}
 function reportName(){return window.SS04Exports.reportFilename(room.mode,ctx?.production_contract===true);}
 function report(type){if(!reportReady(type))return;try{window.SS04Exports.download(type,reportRows(room),reportName());}catch(e){reportError(e);}}
 $('sc01Redeem').onclick=()=>action(async()=>{const p_code=$('sc01Code').value.trim();if(!/^[a-f0-9]{64}$/.test(p_code)){text('sc01Status','Mã không hợp lệ.');return;}try{const r=await fetchJson('/rest/v1/rpc/sc01_redeem','POST',{p_code});if(r?.scope!=='customer'||r.ready!==true)throw Error();$('sc01Code').value='';await restore();}catch{text('sc01Status','Không thể kích hoạt. Kiểm tra mã, tài khoản hoặc liên hệ tác giả.');}},false);
 $('sc01Cancel').onclick=()=>resetSession();
 $('google').onclick=()=>action(()=>beginLogin('admin'));$('googleCouncil').onclick=()=>action(()=>beginLogin('council'));
 $('logout').onclick=()=>action(async()=>{try{await fetchJson('/auth/v1/logout?scope=local','POST');msg('Đã đăng xuất.');}catch{msg('Đã xóa phiên tại máy; chưa xác nhận thu hồi trên máy chủ.');}finally{resetSession();}},false);
 $('reload').onclick=()=>action(async()=>{await rooms();creationUncertain=false;if(room&&!$('detail').hidden)await loadRoom(room.id);});$('refreshroom').onclick=()=>action(()=>loadRoom(room.id));
 $('new').onclick=$('navnew').onclick=()=>{if(ctx?.admin&&!busy)form(null);};$('cancel').onclick=()=>show('create',false);$('edit').onclick=()=>{if(room?.admin&&!busy)form(room);};
 $('creator').onsubmit=ev=>{ev.preventDefault();action(async()=>{if(!canCreate()||editing&&isHistorical(editing))return;if(creationUncertain)throw error('CREATE_UNKNOWN');const p=payload();if(!ctx.reviewer&&!p.p_unit.trim()){msg('Nhập đầy đủ tên đơn vị.');return;}if(!confirm('Lưu cuộc bầu cử với '+(anonymousForm?p.p_count:p.p_voters.length)+' đại biểu và '+p.p_candidates.length+' ứng viên?'))return;creationUncertain=true;const id=ctx.reviewer?await rpc(anonymousForm?'save_anon':'save',p):await rpc('save_real',{...p,p_voters:anonymousForm?null:p.p_voters,p_count:anonymousForm?p.p_count:null});await rooms();creationUncertain=false;await loadRoom(id);if(!ctx.reviewer&&room.mode!=='REAL')throw error('PROJECT_MISMATCH');msg('Đã lưu phòng thành công.');});};
 const transitions={prepare:'prepare',backdraft:'edit',open:'open',close:'close',archive:null,hide:null};for(const k of Object.keys(transitions))$(k).onclick=()=>action(async()=>{if(!room?.admin||isHistorical(room))return;let a=transitions[k]||(k==='archive'?(room.archived?'unarchive':'archive'):(room.hidden?'unhide':'hide'));if(room.mode==='REAL'&&['prepare','open'].includes(a)&&(!canCreate()||!metaSaved(room)||window.SS04Exports.organizationMissing(room,room.report_metadata).length)){msg('Chưa đủ điều kiện: lưu thông tin tổ chức trước khi chuẩn bị và mở phòng.');return;}if(!confirm(a==='close'?'Đóng phiếu vĩnh viễn? Không thể mở lại.':'Xác nhận: '+$(k).textContent+'?'))return;const id=room.id;await rpc('transition',{p_room:id,p_action:a,p_revision:room.revision});await rooms();await loadRoom(id);if(a==='prepare'&&qrState?.anonymous&&!qrState.enabled){await rpc('enable_anon',{p_room:id,p_revision:room.revision,p_pin:null});await loadRoom(id);}});
 function showCommonQr(){if(!room?.admin)return;const url=new URL('vote.html',c.site).href+'#room='+room.id+(qrState?.enabled?'&join='+qrState.qr_token+(qrState.anonymous?'&mode=approval':'')+(qrState.pin_required?'&pin=1':''):'');if(qrState?.enabled&&!/^[0-9a-f]{64}$/.test(qrState.qr_token))throw error('REQUEST_REJECTED');if($('link').value!==url)$('link').value=url;if(drawnQr!==url){drawQr(url);drawnQr=url;}text('qrhelp',qrState?.enabled?(qrState.anonymous?'Quét QR, gửi yêu cầu và trình mã nhận diện. Không nhập họ tên hoặc Gmail.':'Quét QR, nhập họ tên, trình mã nhận diện để ban tổ chức duyệt. Không cần Gmail.'):'Phòng dùng mã riêng đã cấp. Với phòng mới, bật xét duyệt QR chung để không cần phát mã.');show('qrbox',!qrState?.anonymous||qrState?.enabled===true);}
 function pin8(){const b=new Uint32Array(1);do{crypto.getRandomValues(b);}while(b[0]>=4200000000);return String(b[0]%100000000).padStart(8,'0');}
 function bulkPlan(){
   const r=room,q=qrState;
   if(!r?.admin||r.status!=='waiting'||r.id.slice(0,8).toUpperCase()==='BBCF214C'||q?.anonymous!==true||q.enabled!==true||!Number.isInteger(r.revision)||!Number.isInteger(r.eligible_count)||r.eligible_count<1||r.eligible_count>500||!Array.isArray(r.roster)||r.roster.length!==r.eligible_count||!Array.isArray(q.items)||!/^[0-9a-f]{64}$/.test(q.qr_token)||!(Date.parse(q.expires_at)>Date.now())||r.submitted_count!==0)return null;
   const active=q.items.filter(x=>x.state==='approved'||x.state==='pending'),pending=active.filter(x=>x.state==='pending'),approved=active.filter(x=>x.state==='approved');
   const unique=(xs)=>new Set(xs).size===xs.length;
   if(!pending.length||active.length!==r.eligible_count||!unique(active.map(x=>x.id))||!unique(active.map(x=>x.display_ref))||active.some(x=>!uuid.test(x.id)||!/^[A-F0-9]{12}$/.test(x.display_ref))||pending.some(x=>x.slot!==null)||!unique(r.roster.map(v=>v.slot))||r.roster.some(v=>!Number.isInteger(v.slot)||v.slot<1||v.slot>500||v.used))return null;
   const valid=r.roster.filter(v=>v.issued===true&&Date.parse(v.expires_at)>Date.now()),occupied=r.roster.filter(v=>v.issued||v.used||v.expires_at);
   if(valid.length!==approved.length||occupied.length!==valid.length||!unique(approved.map(x=>x.slot))||approved.some(x=>!valid.some(v=>v.slot===x.slot)))return null;
   return {p_room:r.id,p_revision:r.revision,p_qr:q.qr_token,p_total:r.eligible_count,p_pending:pending.map(x=>x.id),p_approved:approved.map(x=>x.id),p_confirmed:true};
 }
 function syncBulkButton(){const plan=bulkPlan(),b=$('bulkapprove');show('bulkapprove',!!plan);b.disabled=!plan||!!$('approvalsearch').value.trim();b.title=b.disabled&&plan?'Xóa bộ lọc để đối chiếu toàn bộ yêu cầu.':'';if(plan)text('bulkapprove','Duyệt tất cả ('+plan.p_pending.length+')');}
 async function bulkApprove(){
   const plan=bulkPlan();if(!plan||$('approvalsearch').value.trim()){syncBulkButton();msg('Danh sách chưa đủ điều kiện. Cập nhật yêu cầu và đối chiếu lại.');return;}
   if(!confirm('Duyệt '+plan.p_pending.length+' yêu cầu chờ; tổng quyền sau duyệt: '+plan.p_total+'.\n\nTôi xác nhận đã đối chiếu trực tiếp TỪNG người đủ điều kiện và từng mã nhận diện trên thiết bị, kể cả người đã được duyệt; mỗi người chỉ có một quyền. Không duyệt nếu có người trùng hoặc chưa xác minh.'))return;
   const latest=bulkPlan();if(!latest||!same(plan,latest)){msg('Danh sách đã thay đổi. Cập nhật và đối chiếu lại.');return;}
   let result;
   try{result=await rpc('bulk_anon',plan);}
   catch(e){try{await loadRoom(plan.p_room);}catch(_){}msg('Chưa xác nhận duyệt tất cả. Kiểm tra danh sách mới; không tự gửi lại.');return;}
   try{await loadRoom(plan.p_room);}catch(_){msg('Máy chủ đã phản hồi; cần cập nhật danh sách để đối soát. Không gửi lại.');return;}
   if(result!==plan.p_pending.length){msg('Phản hồi không khớp. Kiểm tra danh sách; không gửi lại.');return;}
   msg('Đã duyệt '+result+' yêu cầu. Chưa mở bỏ phiếu.');
 }
 $('bulkapprove').onclick=()=>action(bulkApprove);
 function renderApprovals(){syncBulkButton();const enabled=qrState?.enabled===true,waiting=room.status==='waiting';show('approvalpanel',waiting||enabled);show('enableqr',waiting&&room.id.slice(0,8).toUpperCase()!=='BBCF214C'&&(enabled||room.roster.every(v=>!v.expires_at&&!v.used)));text('enableqr',enabled?'Đổi QR / PIN':'Bật QR chung');show('pinoption',!$('enableqr').hidden);show('refreshrequests',enabled);show('approvalrows',enabled);text('approvalnote',enabled?'Đối chiếu trực tiếp họ tên, suất đại biểu và mã nhận diện trên điện thoại trước khi duyệt. Chỉ một phiên có quyền cho mỗi suất.':'Bật QR chung cho phòng chưa cấp mã riêng. Không thay đổi các phòng cũ.');$('approvalrows').replaceChildren();if(!enabled)return;
 const counts={pending:0,approved:0,rejected:0,revoked:0};for(const x of qrState.items){if(Object.hasOwn(counts,x.state))counts[x.state]++;}
 text('approvalcounts','Chờ duyệt: '+counts.pending+' · Quyền hợp lệ: '+room.roster.filter(v=>v.issued||v.used).length+'/'+room.eligible_count+' · Từ chối: '+counts.rejected+' · Thu hồi: '+counts.revoked+' · QR hết hạn: '+date(qrState.expires_at));
 const filter=$('approvalsearch').value.trim().toLocaleLowerCase('vi');
 if(qrState.anonymous){
  text('approvalnote','Đối chiếu trực tiếp người tham gia và mã trên điện thoại. Đánh dấu danh sách điểm danh riêng, không ghi mã nhận diện vào danh sách. Không duyệt cùng người hai lần.');
  const filled=room.roster.filter(v=>v.issued||v.used||v.expires_at).length;
  for(const x of qrState.items.filter(x=>String(x.display_ref).toLowerCase().includes(filter))){
   if(!uuid.test(x.id)||!/^[A-F0-9]{12}$/.test(x.display_ref))continue;
   const line=el('div',undefined,'approvalrow'),desc=el('div'),controls=el('div',undefined,'actions');
   desc.append(el('strong',x.display_ref),el('p',({pending:'Chờ duyệt',approved:'Đã duyệt',rejected:'Từ chối',revoked:'Đã thu hồi / hết hạn'}[x.state]||'Không rõ')));line.append(desc);
   const v=room.roster.find(y=>y.slot===x.slot);
   const add=(label,act,disabled=false)=>{const b=el('button',label,'secondary');b.disabled=disabled;b.onclick=()=>action(()=>decide(x,act));controls.append(b);};
   if(waiting&&x.state==='pending'){add('Duyệt','approve',filled>=room.eligible_count);add('Từ chối','reject');add('Chuyển quyền','transfer');}
   if(waiting&&x.state==='approved'&&!v?.used)add('Thu hồi','revoke');
   line.append(controls);$('approvalrows').append(line);
  }
  return;
 }for(const x of qrState.items.filter(x=>(x.name+' '+x.slot+' '+x.display_ref).toLocaleLowerCase('vi').includes(filter))){if(!uuid.test(x.id)||!/^[A-F0-9]{12}$/.test(x.display_ref)||!Number.isInteger(x.slot))continue;const line=el('div',undefined,'approvalrow');const desc=el('div');desc.append(el('strong',x.slot+'. '+x.name),el('p',x.display_ref+' · '+({pending:'Chờ duyệt',approved:'Đã duyệt',rejected:'Từ chối',revoked:'Đã thu hồi'}[x.state]||'Không rõ')));line.append(desc);const controls=el('div',undefined,'actions');const v=room.roster.find(y=>y.slot===x.slot);
 if(waiting&&x.state==='pending'){for(const [label,act] of [[v?.expires_at?'Chuyển quyền':'Duyệt',v?.expires_at?'transfer':'approve'],['Từ chối','reject']]){const b=el('button',label,'secondary');b.onclick=()=>action(()=>decide(x,act));controls.append(b);}}
 if(waiting&&x.state==='approved'&&!v?.used){const b=el('button','Thu hồi','secondary');b.onclick=()=>action(()=>decide(x,'revoke'));controls.append(b);}line.append(controls);$('approvalrows').append(line);}
 }
 async function decide(x,act){if(!room?.admin||room.status!=='waiting')return;if(qrState?.anonymous){
 if(act==='approve'&&room.roster.filter(v=>v.issued||v.used||v.expires_at).length>=room.eligible_count)throw error('ROOM_CAPACITY_FULL');
 let old=null;if(act==='transfer'){old=prompt('Nhập mã nhận diện cũ của cùng đại biểu. Phiên cũ sẽ bị thu hồi.');if(!old)return;old=old.trim().toUpperCase();if(!/^[A-F0-9]{12}$/.test(old))throw error('INVALID_FORM');}
 if(!confirm(act==='approve'||act==='transfer'?'Đã xác minh trực tiếp đúng đại biểu, mã '+x.display_ref+' và người này chưa được cấp quyền khác?':'Xác nhận '+(act==='reject'?'từ chối ':'thu hồi ')+x.display_ref+'?'))return;
 const id=room.id;const ok=await rpc('decide_anon',{p_room:id,p_request:x.id,p_ref:x.display_ref,p_action:act,p_ttl:120,p_old_ref:old});if(ok!==true)throw error('REQUEST_REJECTED');await loadRoom(id);msg('Đã cập nhật xét duyệt.');return;}
 const ask=act==='approve'||act==='transfer'?'Đã trực tiếp đối chiếu đại biểu '+x.name+' và mã '+x.display_ref+' trên thiết bị? '+(act==='transfer'?'Phiên cũ sẽ mất quyền.':''): 'Xác nhận '+(act==='reject'?'từ chối':'thu hồi')+' '+x.display_ref+'?';if(!confirm(ask))return;const id=room.id;const ok=await rpc('decide',{p_room:id,p_request:x.id,p_ref:x.display_ref,p_action:act,p_ttl:120});if(ok!==true)throw error('REQUEST_REJECTED');await loadRoom(id);msg('Đã cập nhật xét duyệt.');}
 $('enableqr').onclick=()=>action(async()=>{if(!room?.admin||room.status!=='waiting'||!confirm(qrState?.enabled?'Đổi QR và thiết lập PIN mới? QR cũ hết hiệu lực, quyền đã duyệt được giữ.':'Bật QR chung và xét duyệt trực tiếp?'))return;const pin=$('usepin').checked?pin8():null;const id=room.id;const v=await rpc(qrState?.anonymous?'enable_anon':'enable',{p_room:id,p_revision:room.revision,p_pin:pin});if(v?.room!==id)throw error('REQUEST_REJECTED');await loadRoom(id);$('usepin').checked=false;if(pin)alert('PIN phòng (hiển thị một lần, thông báo trực tiếp cho đại biểu): '+pin);msg('Đã cập nhật QR chung.');});

 $('refreshrequests').onclick=()=>action(()=>loadRoom(room.id));$('approvalsearch').oninput=()=>{if(room&&qrState)renderApprovals();};
 
 $('share').onclick=()=>{showCommonQr();$('qrbox').scrollIntoView({block:'start'});};$('copy').onclick=()=>action(async()=>{await navigator.clipboard.writeText($('link').value);msg('Đã sao chép link phòng.');});$('downloadqr').onclick=()=>{const a=el('a');a.href=$('qr').toDataURL('image/png');a.download='QR_'+room.id+'.png';a.click();};
 $('submitvote').onclick=()=>action(async()=>{if($('submitvote').disabled||!confirm('Xác nhận gửi phiếu kín? Không thể sửa hoặc gửi lại.'))return;const id=room.id;try{const v=await rpc('vote',{p_room:id,p_choices:blank?[]:[...selection]});if(!['SUBMITTED','ALREADY_SUBMITTED'].includes(v))throw error('VOTE_UNKNOWN');msg('Phiếu đã được ghi nhận.');}catch(e){if(e.message==='SESSION_EXPIRED')throw e;throw error('VOTE_UNKNOWN');}finally{try{await loadRoom(id);}catch{}}});
 for(const k of ['csv','xlsx','docx'])$(k).onclick=()=>report(k);$('print').onclick=()=>{if(!reportReady('print'))return;const target=$('printreport'),previousTitle=document.title;try{window.SS04Exports.printReport(reportRows(room),target);document.title=reportName();document.body.classList.add('report-print-ready');window.print();}catch(e){reportError(e);}finally{document.title=previousTitle;document.body.classList.remove('report-print-ready');target.replaceChildren();}};
 $('toggle').onclick=()=>{const compact=$('workspace').classList.toggle('compact');$('toggle').setAttribute('aria-expanded',String(!compact));text('toggle',compact?'›':'‹');};document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>nav(b.dataset.nav));$('search').oninput=renderCatalog;
 $('navdetail').onclick=()=>{if(room){show('detail');$('detail').scrollIntoView();}else msg('Chọn một phòng trước.');};$('navqr').onclick=()=>{if(room?.admin&&!isHistorical(room)){show('detail');$(qrState?.anonymous?'approvalpanel':'rostersection').scrollIntoView();}else msg('Chọn một phòng trước.');};$('navreport').onclick=()=>{if(room?.admin&&room.status==='closed'){show('detail');$('results').scrollIntoView();}else msg('Chọn một phòng đã khóa.');};
 $('xlsxpreview').onclick=()=>action(async()=>{const f=$('xlsxinput').files[0];if(!f)throw error('INVALID_FORM');const r=await window.RC84Excel.parse(f);imported=r.names; $('importnames').replaceChildren(...imported.map((n,i)=>el('div',(i+1)+'. '+n)));text('importcount','Đọc '+imported.length+' ứng viên. Kiểm tra trước khi thay danh sách.');show('importpreview');});$('importapply').onclick=()=>{if(imported&&confirm('Thay danh sách ứng viên trong biểu mẫu?')){$('candidates').value=imported.join('\n');show('importpreview',false);}};
 $('rosterimport').onclick=()=>action(async()=>{const f=$('rosterfile').files[0];if(!f||f.size>1000000)throw error('INVALID_FORM');const s=await f.text();if(confirm('Thay danh sách đại biểu bằng nội dung tệp?'))$('voters').value=s.replace(/^\uFEFF/,'');});
 if(!safeConfig()){text('configuration','Chỉ mở bản đã cấu hình đúng website HTTPS.');return;}
 // One opt-in poll, independent of foreground actions. Discard stale responses.
 // Never replace a focused interactive row or an open editor/private code panel.
 const focusedRow=()=>['roomlist','approvalrows','roster'].some(id=>$(id).contains?.(document.activeElement));
 const canPoll=()=>ctx?.admin&&$('auto').checked&&!busy&&$('create').hidden&&$('codepanel').hidden&&!document.hidden&&!focusedRow();
 $('auto').onchange=()=>{pollVersion++;};
 async function checkCouncilSession(){
   if(ctx?.customer!==true||busy||polling||document.hidden)return;
   const e=epoch;polling=true;
   try{const r=await fetchJson('/rest/v1/rpc/sc01_license_session','POST',{});if(r?.scope!=='customer'||r?.ready!==true||r?.app!=='BC'||r?.version!==1){if(e===epoch){resetSession();msg('Bản quyền không còn hiệu lực.');}}}catch(err){if(e===epoch&&['SESSION_EXPIRED','ACCESS_DENIED'].includes(err?.message)){resetSession();msg('Phiên bản quyền không còn hiệu lực.');}}finally{polling=false;}
 }
 async function poll(){
   if(polling||!canPoll())return;
   polling=true;const e=epoch,pv=pollVersion,id=room?.id,visible=!$('detail').hidden;
   const valid=()=>e===epoch&&pv===pollVersion&&canPoll()&&room?.id===id&&visible===!$('detail').hidden;
   try{
     const next=await rpc('list');
     if(!valid())return;
     if(!Array.isArray(next)||next.some(r=>!['UAT','REAL'].includes(r.mode)||r.mode==='REAL'&&ctx.reviewer))throw error('REQUEST_REJECTED');
     // Snapshot separately; no full room reload or QR clear during polling.
     const data=visible&&id&&!isHistorical(room)&&['waiting','open'].includes(room.status)?await roomSnapshot(id,valid):null;
     if(!valid())return;
     const scroll=typeof window.scrollTo==='function'?[window.scrollX,window.scrollY]:null;
     const rosterScroll=$('roster').scrollLeft;
     if(!same(list,next)){list=next;dashboard();}
     if(data)applyRoom(data);
     if(scroll&&(window.scrollX!==scroll[0]||window.scrollY!==scroll[1]))window.scrollTo(...scroll);
     if($('roster').scrollLeft!==rosterScroll)$('roster').scrollLeft=rosterScroll;
   }catch(err){
     if(valid()&&['SESSION_EXPIRED','PROJECT_MISMATCH','ACCESS_DENIED','REVIEW_ACCESS_NOT_APPROVED'].includes(err?.message)){
       handle(err);if(ctx)resetSession();
     }
     // Transient read failures leave the last complete display intact.
   }finally{polling=false;}
 }
 $('google').disabled=false;$('googleCouncil').disabled=false;action(async()=>{try{await restore();}catch(e){resetSession();throw e;}});if(typeof setInterval==='function'){setInterval(poll,10000);setInterval(checkCouncilSession,15000);}
})();

