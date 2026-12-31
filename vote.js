'use strict';
(()=>{const $=id=>document.getElementById(id),c=window.SS03_CONFIG,uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,codeRe=/^(?:[0-9a-f]{24}|[0-9a-f]{64})$/,normalize=v=>String(v).toLowerCase().replace(/[\s-]/g,'');
const key='ss06-guest:'+c?.deployment_id;let room='',code='',r=null,selected=new Set(),blank=false,busy=false,uncertain=false,common=null;
const info=s=>{$('state').textContent=s;};
 // Hidden controls must be barred from native constraint validation, not just hidden visually.
 function field(id,enabled,required=false){const i=$(id);i.disabled=!enabled;i.required=!!enabled&&required;}
 function show(id,on){
  $(id).hidden=!on;
  if(id==='commonjoin'){
   const named=!!on&&!!common&&!common.anonymous,pin=!!on&&!!common&&common.pin===true;
   field('guestname',named,true);field('guestslot',named);field('guestpin',pin,true);
  }
  if(id==='join'||id==='roomfield'){
   const active=!$('join').hidden;
   field('room',active&&!$('roomfield').hidden,true);field('code',active,true);
  }
 }
const valid=()=>c?.ref==='kwgvlxlksevhsrwmrbjk'&&c.deployment_id==='3ad26bee-a54b-4565-9da0-d026d231985f'&&/^sb_publishable_[A-Za-z0-9_-]{15,200}$/.test(c.key)&&location.protocol==='https:'&&new URL('vote.html',c.site).href===location.origin+location.pathname;
async function rpc(name,body){const res=await fetch('https://'+c.ref+'.supabase.co/rest/v1/rpc/ss06_'+name,{method:'POST',headers:{apikey:c.key,'Content-Type':'application/json'},body:JSON.stringify({p_room:room,p_code:code,...body}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});if(!res.ok)throw Error('DENIED');return res.json();}
function persist(){if(common){common.uncertain=uncertain;saveCommon();return;}try{sessionStorage.setItem(key,JSON.stringify({room,code,uncertain}));}catch{}}
const roomKey=id=>key+':common:'+id, activeKey=key+':active';
const secretRe=/^[0-9a-f]{64}$/;
function newSecret(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');}
function saveCommon(){const other=JSON.parse(localStorage.getItem(roomKey(room))||'null');if(other&&other.session!==common.session&&!common.replacing)throw Error('SESSION_EXISTS_OTHER_TAB');delete common.replacing;const val=JSON.stringify(common);localStorage.setItem(roomKey(room),val);localStorage.setItem(activeKey,room);if(localStorage.getItem(roomKey(room))!==val)throw Error('LOCAL_STORAGE_REQUIRED');}
async function commonRpc(name,body){const res=await fetch('https://'+c.ref+'.supabase.co/rest/v1/rpc/'+(common.anonymous?'ss063_':'ss062_')+name,{method:'POST',headers:{apikey:c.key,'Content-Type':'application/json'},body:JSON.stringify({p_room:room,p_session:common.session,...body}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(20000)});if(!res.ok)throw Error('DENIED');return res.json();}
function commonForm(){show('join',false);show('pinfield',common.pin===true);show('namedguest',!common.anonymous);show('commonjoin',true);show('refresh',true);show('forget',true);show('refbox',false);show('newrequest',false);show('ballot',false);info(common.anonymous?'Gửi yêu cầu tham gia, sau đó trình mã nhận diện cho ban tổ chức. Không cần nhập họ tên.':'Nhập họ tên đúng danh sách, sau đó trình mã nhận diện cho ban tổ chức.');}
async function commonState(){const d=await commonRpc('status',{});if(!d||!['not_found','pending','approved','rejected','revoked','denied'].includes(d.state))throw Error('BAD_RESPONSE');show('commonjoin',false);show('join',false);show('ballot',false);show('refresh',true);show('forget',true);show('newrequest',false);
 if(d.state==='not_found'){if(uncertain){info('Chưa xác nhận phiên. Không tạo lại trước khi đối soát.');return;}if(secretRe.test(common.qr))commonForm();else info('Quét lại QR phòng để tham gia.');return;}
 if(d.state==='denied')throw Error('DENIED');
 if(!/^[A-F0-9]{12}$/.test(d.display_ref||''))throw Error('BAD_RESPONSE');
 $('guestref').textContent=d.display_ref;show('refbox',d.state==='pending'||d.state==='approved');
 if(d.state==='pending'){info('Đang chờ ban tổ chức xác minh và duyệt.');return;}
 if(d.state==='approved'){code=common.session;await inspect();return;}
 info('Yêu cầu đã bị từ chối, hết hạn hoặc thu hồi. Liên hệ ban tổ chức.');show('newrequest',!uncertain&&secretRe.test(common.qr));
}
$('commonjoin').onsubmit=e=>{e.preventDefault();if(busy||uncertain||!common||$('commonjoin').hidden||!secretRe.test(common.qr))return;
 // Read only active fields; stale autofill in an unrelated mode must not affect the RPC.
 const name=common.anonymous?null:$('guestname').value.trim();
 const slot=common.anonymous||!$('guestslot').value?null:Number($('guestslot').value);
 const pin=common.pin===true?$('guestpin').value:null;
 if(!common.anonymous&&(!name||name.length>120)){info('Nhập họ tên đúng danh sách (tối đa 120 ký tự).');$('guestname').focus?.();return;}
 if(!common.anonymous&&($('guestslot').validity?.badInput||(slot!==null&&(!Number.isInteger(slot)||slot<1||slot>500)))){info('STT phải là số nguyên từ 1 đến 500 hoặc để trống.');$('guestslot').focus?.();return;}
 if(common.pin===true&&!/^[0-9]{8}$/.test(pin)){info('PIN phòng phải gồm đúng 8 chữ số.');$('guestpin').focus?.();return;}
 $('guestpin').value='';action(async()=>{saveCommon();const d=await commonRpc('join',{p_qr:common.qr,...(common.anonymous?{}:{p_name:name,p_slot:slot}),p_pin:pin});if(d?.state==='denied'){info(common.anonymous?'Không thể tiếp nhận. Kiểm tra QR, PIN nếu có hoặc liên hệ ban tổ chức.':'Không thể tiếp nhận. Kiểm tra họ tên, STT, PIN hoặc QR và liên hệ ban tổ chức.');return;}await commonState();});};
$('newrequest').onclick=()=>{if(!common||uncertain||!confirm('Tạo phiên xin duyệt mới? Chỉ ban tổ chức mới được chuyển quyền.'))return;action(async()=>{common.replacing=true;common.session=newSecret();code='';saveCommon();commonForm();});};

function sync(){for(const i of $('choices').querySelectorAll('input')){i.checked=i.dataset.blank?blank:selected.has(i.value);i.disabled=busy||uncertain||(!i.checked&&!i.dataset.blank&&selected.size>=r.selection_limit);} $('count').textContent=blank?'Phiếu trắng':'Đã chọn '+selected.size+'/'+r.selection_limit;$('submit').disabled=busy||uncertain||!navigator.onLine||!r||r.status!=='open'||r.voted||!(blank||selected.size>0&&(r.rule!=='exact'||selected.size===r.selection_limit));}
function render(d){if(d?.id!==room||!['UAT','REAL'].includes(d.mode)||!['waiting','open','closed'].includes(d.status)||typeof d.voted!=='boolean'||!Array.isArray(d.candidates)||!Number.isInteger(d.selection_limit)||d.selection_limit<1||d.selection_limit>500||!['exact','at_most'].includes(d.rule)||typeof d.allow_blank!=='boolean')throw Error('BAD_RESPONSE');
$('election_mode').textContent=d.mode==='REAL'?'Bầu cử chính thức':'Không gian không chính thức';r=d;show('join',false);show('commonjoin',false);show('refresh',true);show('forget',true);$('title').textContent=d.title;show('ballot',false);$('choices').replaceChildren();selected.clear();blank=false;$('numbers').value='';
if(d.voted){info('Đã ghi nhận phiếu. Cảm ơn đại biểu. Không thể gửi lại.');return;}if(d.status!=='open'){info(d.status==='waiting'?'Đang chờ ban tổ chức mở phiếu.':'Cuộc bỏ phiếu đã đóng.');return;}
if(!d.candidates.length||d.candidates.some(x=>!uuid.test(x.id)||typeof x.name!=='string'||!Number.isInteger(x.ordinal))||new Set(d.candidates.map(x=>x.id)).size!==d.candidates.length)throw Error('BAD_RESPONSE');
info('Đã xác minh quyền. Kiểm tra lựa chọn trước khi gửi.');$('rule').textContent=(d.rule==='exact'?'Chọn đúng ':'Chọn tối đa ')+d.selection_limit+' ứng viên.';
for(const x of [...d.candidates,...(d.allow_blank?[{id:'blank',name:'Phiếu trắng'}]:[])]){const l=document.createElement('label'),i=document.createElement('input'),t=document.createElement('span');l.className='choice';i.type='checkbox';i.value=x.id;if(x.id==='blank')i.dataset.blank='1';t.textContent=x.id==='blank'?x.name:x.ordinal+'. '+x.name;i.onchange=()=>{if(i.dataset.blank){blank=i.checked;if(blank)selected.clear();}else{blank=false;if(i.checked&&selected.size<r.selection_limit)selected.add(x.id);else selected.delete(x.id);}sync();};l.append(i,t);$('choices').append(l);}show('ballot',true);sync();}
async function inspect(){const d=await rpc('guest_room',{});render(d);uncertain=false;persist();if(!d.voted&&!$('ballot').hidden)sync();}
async function action(f){if(busy)return;busy=true;if(r&&!$('ballot').hidden)sync();try{await f();}catch{show('ballot',false);info(uncertain?'Chưa xác nhận đã nhận phiếu. Kiểm tra trạng thái; không tự gửi lại.':'Không xác minh được quyền hoặc mạng. Kiểm tra mã / liên hệ ban tổ chức.');show('refresh',!!code||!!common);show('join',!common&&!uncertain);if(common){show('commonjoin',false);show('forget',true);}}finally{busy=false;if(r&&!$('ballot').hidden)sync();}}
$('join').onsubmit=e=>{e.preventDefault();if(uncertain)return;room=$('room').value.trim();code=normalize($('code').value);if(!uuid.test(room)||!codeRe.test(code)){info('Mã phòng hoặc mã riêng không hợp lệ.');return;}$('code').value='';persist();action(inspect);};
$('apply').onclick=()=>{if(!r||busy||uncertain)return;const a=$('numbers').value.split(',').map(x=>x.trim());if(a.some(x=>!/^\d+$/.test(x))||new Set(a.map(Number)).size!==a.length||a.length>r.selection_limit||a.some(x=>!r.candidates.some(y=>y.ordinal===Number(x)))){info('STT không hợp lệ.');return;}selected=new Set(a.map(x=>r.candidates.find(y=>y.ordinal===Number(x)).id));blank=false;sync();};
$('refresh').onclick=()=>action(common?commonState:inspect);$('submit').onclick=()=>{if($('submit').disabled||!confirm('Gửi phiếu kín? Sau khi ghi nhận không thể sửa hoặc gửi lại.'))return;const choices=blank?[]:[...selected];action(async()=>{uncertain=true;persist();const result=await rpc('vote',{p_choices:choices});if(!['SUBMITTED','ALREADY_SUBMITTED'].includes(result))throw Error('UNKNOWN');await inspect();});};
$('forget').onclick=()=>{if(busy||uncertain||!confirm(common?'Xóa phiên trên thiết bị? Nếu quay lại phải được ban tổ chức xác minh và cấp quyền lại.':'Xóa mã tại máy? Giữ link riêng để kiểm tra lại khi cần.'))return;try{if(common){localStorage.removeItem(roomKey(room));if(localStorage.getItem(activeKey)===room)localStorage.removeItem(activeKey);}sessionStorage.removeItem(key);}catch{return;}location.replace(location.pathname);};
window.addEventListener('offline',()=>{info('Mất kết nối. Không thể gửi phiếu.');if(r&&!$('ballot').hidden)sync();});window.addEventListener('online',()=>{info('Đã có mạng. Kiểm tra trạng thái trước khi gửi.');show('ballot',false);});
show('commonjoin',false);
const h=new URLSearchParams(location.hash.slice(1));history.replaceState(null,'',location.pathname);if(!valid()){info('Sai địa chỉ website. Đã chặn.');show('join',false);return;}
// QR token is public entry only; private session never appears in URL.
try{
 const scanned=h.get('room'),qr=h.get('join'),target=uuid.test(scanned||'')?scanned:(!h.has('access')?localStorage.getItem(activeKey):null);
 if(uuid.test(target||'')&&!h.has('access')){
  const saved=JSON.parse(localStorage.getItem(roomKey(target))||'null');
  if(saved&&secretRe.test(saved.session)&&secretRe.test(saved.qr)){common=saved;room=target;uncertain=saved.uncertain===true;}
  if(secretRe.test(qr||'')){room=target;common=common||{session:newSecret(),uncertain:false};if(Object.hasOwn(common,'anonymous')&&common.anonymous!==(h.get('mode')==='approval'))throw Error('QR_MODE_MISMATCH');common.anonymous=h.get('mode')==='approval';common.qr=qr;common.pin=h.get('pin')==='1';}
  if(common){saveCommon();show('join',false);show('forget',true);show('refresh',true);action(commonState);}
 }
}catch{if(h.has('join')||common){show('join',false);show('commonjoin',false);info('Thiết bị không lưu được phiên an toàn. Dùng trình duyệt thông thường và quét lại QR.');return;}}
if(common){if(typeof setInterval==='function')setInterval(()=>{if(!busy&&navigator.onLine&&!r?.voted&&(!r||r.status==='waiting'||uncertain))action(commonState);},10000);return;}
try{const old=JSON.parse(sessionStorage.getItem(key)||'null');if(old&&uuid.test(old.room)&&codeRe.test(old.code)){room=old.room;code=old.code;uncertain=old.uncertain===true;}}catch{}
if(uuid.test(h.get('room')||'')){const id=h.get('room');if(id!==room||(!h.has('access')&&!uncertain)){room=id;code='';uncertain=false;}const k=normalize(h.get('access')||'');if(codeRe.test(k||'')){if(k!==code)uncertain=false;code=k;}}
$('room').value=room;show('roomfield',!uuid.test(room));if(!code){try{sessionStorage.removeItem(key);}catch{}}if(code){persist();show('forget',true);action(inspect);}
if(typeof setInterval==='function')setInterval(()=>{if(!busy&&r?.status==='waiting'&&code&&!uncertain&&navigator.onLine)action(inspect);},10000);
})();
