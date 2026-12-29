'use strict';
(() => {
 const $=id=>document.getElementById(id), show=(id,on=true)=>{$(id).hidden=!on;}, text=(id,v)=>{$(id).textContent=v;};
 const c=window.SS03_CONFIG, uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
 const ref=/^[a-z0-9]{20}$/, blocked=new Set(['aczkaeqonltxpzvaysar']);
 let token=null,ctx=null,room=null,busy=false,epoch=0,selection=undefined,desired=null;
 const msg=s=>text('message',s);
 const safeConfig=()=>c&&ref.test(c.ref)&&!blocked.has(c.ref)&&uuid.test(c.deployment_id)&&/^sb_publishable_[A-Za-z0-9_-]{15,200}$/.test(c.key)&&c.site===location.origin+location.pathname&&location.protocol==='https:';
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
 async function rpc(name,body={}){if(!token)throw error('LOGIN_REQUIRED');return fetchJson('/rest/v1/rpc/ss03_'+name,'POST',body);}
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
   if(ctx.deployment_id!==c.deployment_id||ctx.project_ref!==c.ref||typeof ctx.admin!=='boolean')throw error('PROJECT_MISMATCH');
   show('login',false);show('workspace');show('logout');show('new',ctx.admin);show('modefield',ctx.admin&&ctx.real_enabled===true);if(ctx.real_enabled===true)text('createnotice','Chọn đúng loại cuộc bầu cử; REAL chỉ dùng khi đã được phê duyệt.');text('identity',ctx.email);text('role',ctx.admin?'QUẢN TRỊ':'CỬ TRI');
   await rooms();if(uuid.test(desired||''))await loadRoom(desired);
 }
 function resetSession(){token=null;ctx=null;room=null;epoch++;try{del('token');del('pkce');}catch{}show('workspace',false);show('login');show('logout',false);text('identity','');}
 function handle(err){const e=err?.message;const messages={SESSION_EXPIRED:'Phiên hết hạn. Vui lòng đăng nhập lại.',ACCESS_DENIED:'Tài khoản không đủ quyền hoặc chưa có trong danh sách.',PROJECT_MISMATCH:'Sai dự án hoặc mã triển khai. Đã chặn.',OAUTH_RESTART:'Phiên Google không hợp lệ hoặc đã dùng. Vui lòng đăng nhập lại.',REQUEST_REJECTED:'Máy chủ từ chối yêu cầu. Kiểm tra trạng thái phòng và dữ liệu nhập.',CONFIG_REQUIRED:'Chưa cấu hình website HTTPS và dự án sạch.'};msg(messages[e]||'Không thể hoàn tất. Kiểm tra kết nối và thử cập nhật trạng thái phòng.');if(['SESSION_EXPIRED','PROJECT_MISMATCH','OAUTH_RESTART'].includes(e))resetSession();}
 async function action(fn){if(busy)return;busy=true;try{await fn();}catch(e){handle(e);}finally{busy=false;}}
 function el(tag,value,cls){const n=document.createElement(tag);if(value!==undefined)n.textContent=value;if(cls)n.className=cls;return n;}
 function table(id,headers,rows){const t=el('table'),head=el('tr');headers.forEach(v=>head.append(el('th',v)));t.append(head);for(const row of rows){const tr=el('tr');row.forEach(v=>tr.append(el('td',String(v))));t.append(tr);}$(id).replaceChildren(t);}
 const status=s=>({draft:'Phòng nháp',open:'Đang bỏ phiếu',closed:'Đã đóng phiếu'}[s]||'Không rõ');
 async function rooms(){const list=await rpc('list');$('roomlist').replaceChildren();if(!list.length)$('roomlist').append(el('p','Chưa có phòng được cấp quyền.','muted'));for(const r of list){const b=el('button',undefined,'roomcard');b.append(el('strong',r.title),el('span',r.mode+' · '+status(r.status)));b.onclick=()=>action(()=>loadRoom(r.id));$('roomlist').append(b);}}
 async function loadRoom(id){const e=++epoch;const r=await rpc('room',{p_room:id});if(e!==epoch)return;room=r;selection=undefined;show('create',false);show('detail');show('qrbox',false);text('roomtitle',r.title);text('roommode',r.mode==='UAT'?'KIỂM THỬ · UAT':'BẦU CỬ THỰC TẾ');text('status',status(r.status));show('adminpanel',r.admin);show('voterpanel',r.eligible);show('results',false);
   if(r.admin){$('metrics').replaceChildren();for(const [label,value] of [['Thành viên',r.eligible_count],['Đã bỏ phiếu',r.submitted_count],['Chưa bỏ phiếu',r.eligible_count-r.submitted_count]]){const n=el('div',label,'metric');n.append(el('strong',value));$('metrics').append(n);}
     table('roster',['Họ tên','Email Google'],r.roster.map(v=>[v.name,v.email]));
     show('open',r.status==='draft');show('close',r.status==='open');show('share',r.status!=='closed');
     if(r.status==='closed'){show('results');table('resulttable',['Ứng viên','Số phiếu'],[...r.results.map(x=>[x.name,x.votes]),['Phiếu trắng',r.blank_count],['Tổng phiếu',r.ballot_count]]);
       const match=r.ballot_count===r.submitted_count&&r.results.reduce((a,x)=>a+x.votes,0)+r.blank_count===r.ballot_count;
       text('reportmeta','Mã phòng: '+r.id+' · Mở: '+new Date(r.opened_at).toLocaleString('vi-VN')+' · Đóng: '+new Date(r.closed_at).toLocaleString('vi-VN'));text('reconcile',match?'Đối soát: khớp tổng phiếu và số người đã bỏ phiếu.':'CẢNH BÁO: đối soát không khớp. Không sử dụng báo cáo.');$('csv').disabled=$('print').disabled=!match;
     }
   }
   $('ballot').replaceChildren();show('submitvote',false);
   if(r.eligible){if(r.voted)$('ballot').append(el('p','Phiếu của bạn đã được ghi nhận. Không thể gửi lại.','notice'));else if(r.status!=='open')$('ballot').append(el('p','Chưa mở hoặc đã đóng phiếu.'));else{for(const candidate of [...r.candidates,{id:null,name:'Phiếu trắng'}]){const l=el('label',undefined,'choice'),inp=el('input');inp.type='radio';inp.name='choice';inp.onchange=()=>{selection=candidate.id;$('submitvote').disabled=false;};l.append(inp,el('span',candidate.name));$('ballot').append(l);}show('submitvote');$('submitvote').disabled=true;}}
 }
 function drawQr(value){const qr=new window.KPQR(-1,1);qr.addData(value);qr.make();const n=qr.getModuleCount(), scale=Math.max(3,Math.floor(330/(n+8)));const cv=$('qr');cv.width=cv.height=(n+8)*scale;const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.fillStyle='#000';for(let y=0;y<n;y++)for(let k=0;k<n;k++)if(qr.isDark(y,k))x.fillRect((k+4)*scale,(y+4)*scale,scale,scale);}
 function csvCell(x){let s=String(x??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
 function exportCsv(){if(!room?.admin||room.status!=='closed'||$('csv').disabled)return;const rows=[['BẦU CỬ PRO V3.0',room.mode],['Tên cuộc bầu cử',room.title],['Mã phòng',room.id],['Mở phiếu',room.opened_at],['Đóng phiếu',room.closed_at],['Đủ điều kiện',room.eligible_count],['Đã bỏ phiếu',room.submitted_count],['Tổng phiếu',room.ballot_count],['Ứng viên','Số phiếu'],...room.results.map(x=>[x.name,x.votes]),['Phiếu trắng',room.blank_count],['Ghi chú','Chưa xác lập người trúng cử; căn cứ quy chế cuộc bầu cử']];const u=URL.createObjectURL(new Blob(['\ufeff'+rows.map(x=>x.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=el('a');a.href=u;a.download='BAU_CU_'+room.id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
 $('google').onclick=()=>action(beginLogin);
 $('logout').onclick=()=>action(async()=>{try{await fetchJson('/auth/v1/logout?scope=local','POST');msg('Đã đăng xuất.');}catch{msg('Đã xóa phiên tại máy. Chưa xác nhận thu hồi phiên trên máy chủ.');}finally{resetSession();}});
 $('reload').onclick=()=>action(async()=>{await rooms();if(room)await loadRoom(room.id);});
 $('new').onclick=()=>{show('create');show('detail',false);};$('cancel').onclick=()=>show('create',false);
 $('creator').onsubmit=ev=>{ev.preventDefault();action(async()=>{const candidates=$('candidates').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);const voters=$('voters').value.split(/\r?\n/).filter(x=>x.trim()).map(x=>{const a=x.split(';');if(a.length!==2)throw error('REQUEST_REJECTED');return {name:a[0].trim(),email:a[1].trim()};});const mode=ctx.real_enabled===true?$('mode').value:'UAT';if(!confirm('Tạo phòng '+mode+' với '+voters.length+' thành viên?'))return;const id=await rpc('create',{p_title:$('title').value,p_mode:mode,p_candidates:candidates,p_voters:voters});$('creator').reset();await rooms();await loadRoom(id);});};
 $('refreshroom').onclick=()=>action(()=>loadRoom(room.id));
 for(const act of ['open','close'])$(act).onclick=()=>action(async()=>{if(!confirm(act==='open'?'Mở bỏ phiếu?':'Đóng phiếu vĩnh viễn? Không thể mở lại.'))return;await rpc('transition',{p_room:room.id,p_action:act});await rooms();await loadRoom(room.id);});
 $('share').onclick=()=>{const url=c.site+'#room='+room.id;$('link').value=url;drawQr(url);show('qrbox');};
 $('copy').onclick=()=>action(async()=>{await navigator.clipboard.writeText($('link').value);msg('Đã sao chép link phòng.');});
 $('submitvote').onclick=()=>action(async()=>{if(selection===undefined||!confirm('Xác nhận gửi phiếu? Không thể sửa lựa chọn sau khi nộp.'))return;const id=room.id;try{const v=await rpc('vote',{p_room:id,p_candidate:selection});if(!['SUBMITTED','ALREADY_SUBMITTED'].includes(v))throw error('REQUEST_REJECTED');msg('Phiếu đã được ghi nhận.');}catch(e){msg('Chưa xác nhận kết quả gửi. Kiểm tra trạng thái trước khi thử lại.');throw e;}finally{try{await loadRoom(id);}catch{}}});
 $('csv').onclick=exportCsv;$('print').onclick=()=>{if(room?.status==='closed'&&!$('print').disabled)window.print();};
 if(!safeConfig()){text('configuration','Chưa có cấu hình dự án mới. Chạy công cụ chuẩn bị sau khi được phê duyệt.');return;}
 $('google').disabled=false;action(restore);
})();
