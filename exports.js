'use strict';
(function(root){
const enc=new TextEncoder(),esc=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const table=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0);return i>>>0;});
function crc(b){let n=0xffffffff;for(const c of b)n=(n>>>8)^table[(n^c)&255];return (n^0xffffffff)>>>0;}
function zip(files){const chunks=[],cent=[];let off=0;for(const [name,value] of Object.entries(files)){const n=enc.encode(name),b=enc.encode(value),sum=crc(b),h=new Uint8Array(30+n.length),d=new DataView(h.buffer);d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint16(12,33,true);d.setUint32(14,sum,true);d.setUint32(18,b.length,true);d.setUint32(22,b.length,true);d.setUint16(26,n.length,true);h.set(n,30);chunks.push(h,b);const c=new Uint8Array(46+n.length),v=new DataView(c.buffer);v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint16(14,33,true);v.setUint32(16,sum,true);v.setUint32(20,b.length,true);v.setUint32(24,b.length,true);v.setUint16(28,n.length,true);v.setUint32(42,off,true);c.set(n,46);cent.push(c);off+=h.length+b.length;}const size=cent.reduce((s,c)=>s+c.length,0),tail=new Uint8Array(22),v=new DataView(tail.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,cent.length,true);v.setUint16(10,cent.length,true);v.setUint32(12,size,true);v.setUint32(16,off,true);const out=new Uint8Array(off+size+22);let p=0;for(const x of [...chunks,...cent,tail]){out.set(x,p);p+=x.length;}return out;}
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ct='http://schemas.openxmlformats.org/package/2006/content-types',rel='http://schemas.openxmlformats.org/package/2006/relationships',or='http://schemas.openxmlformats.org/officeDocument/2006/relationships',sn='http://schemas.openxmlformats.org/spreadsheetml/2006/main',wn='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const rootrel=target=>xml+'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+or+'/officeDocument" Target="'+target+'"/></Relationships>';
// Single aggregate report snapshot. No voter identifiers, room ID, or QR material.
const missing='Chưa cung cấp';
const pct=(n,d)=>d?Number((100*n/d).toFixed(2)):'Không xác định';
const plain=v=>typeof v==='string'&&v.trim()?v.trim():missing;
const display=v=>typeof v==='number'&&!Number.isInteger(v)?String(v).replace('.',','):String(v??'');
// Room mode must come from the validated server snapshot, never from report metadata.
// Official formatting requires immutable server provenance and the production contract.
function modeInfo(mode,realEnabled=false){
 if(mode==='UAT')return {label:'NGHIỆM THU',scope:'Hồ sơ lưu trữ từ giai đoạn nghiệm thu; không phải kết quả bầu cử chính thức.'};
 if(mode==='REAL'&&realEnabled===true)return {label:'BẦU CỬ CHÍNH THỨC',scope:null};
 throw Error('REPORT_DATA_INVALID');
}
// Official reports require supplied organization data. No defaults or inference.
const supplied=v=>typeof v==='string'&&v.trim().length>0&&!/^(?:chưa (?:cung cấp|xác định|có)(?: thông tin)?|không (?:rõ|có(?: thông tin)?)|n\/?a|tbd|[-–—_.]+)$/iu.test(v.trim());
function organizationMissing(r,meta={}){
 const fields=[['Đơn vị',r?.unit],['Tên cuộc bầu cử',r?.title],['Địa điểm',meta?.place],['Căn cứ tổ chức',meta?.basis],['Trưởng ban kiểm phiếu',meta?.chair],['Thư ký',meta?.secretary]];
 const absent=fields.filter(([,v])=>!supplied(v)).map(([label])=>label);
 const members=typeof meta?.members==='string'?meta.members.split(/\r?\n/).map(v=>v.trim()).filter(Boolean):[];
 if(!members.length||members.some(v=>!supplied(v))||(members.includes('Không có thành viên khác')&&(members.length!==1||meta.signMembers===true)))absent.push('Thành viên ban kiểm phiếu (hoặc ghi rõ Không có thành viên khác; không yêu cầu chữ ký thành viên nếu không có)');
 return absent;
}
function officialMissing(r,meta={}){
 const absent=organizationMissing(r,meta);
 const timestamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)?Date.parse(v):NaN;
 const opened=timestamp(r?.opened_at);
 const closed=timestamp(r?.closed_at);
 if(!Number.isFinite(opened))absent.push('Thời điểm mở bỏ phiếu');
 if(!Number.isFinite(closed)||closed<opened)absent.push('Thời điểm kết thúc bỏ phiếu');
 return absent;
}
function reportFilename(mode,realEnabled=false){
 modeInfo(mode,realEnabled);
 return mode==='REAL'?'BIEN_BAN_KIEM_PHIEU':'HO_SO_LUU_TRU_KIEM_PHIEU';
}
function model(r,meta={},formatDate=v=>v?new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):missing,authorization={}){
 const provenance=modeInfo(r?.mode,authorization?.realEnabled===true);
 const check=(ok)=>{if(!ok)throw Error('REPORT_DATA_INVALID');};
 const integer=n=>Number.isSafeInteger(n)&&n>=0;
 check(r.status==='closed'&&r.reconciled===true&&r.admin===true);
 if(r.mode==='REAL'){
   const absent=officialMissing(r,meta);
   if(absent.length){const err=Error('REPORT_METADATA_REQUIRED');err.fields=absent;throw err;}
 }
 const {eligible_count:e,submitted_count:n,ballot_count:b,blank_count:z,den_count:d,seats,selection_limit:limit}=r;
 check([e,n,b,z,d,seats,limit].every(integer)&&n===b&&z<=n&&n<=e&&seats>0&&limit>0&&Array.isArray(r.results)&&r.results.length>0);
 const den={eligible:e,submitted:n,valid:n-z}[r.denominator];
 check(d===den&&['gt','ge'].includes(r.comparator)&&['at_most','exact'].includes(r.rule)&&Number.isFinite(r.threshold)&&r.threshold>=0&&r.threshold<=100);
 check(r.results.every(x=>integer(x.ordinal)&&x.ordinal>0&&typeof x.name==='string'&&x.name.trim()&&integer(x.votes)&&x.votes<=n-z&&typeof x.qualified==='boolean')&&new Set(r.results.map(x=>x.ordinal)).size===r.results.length);
 const sorted=r.results.slice().sort((a,b)=>b.votes-a.votes||a.ordinal-b.ordinal),total=sorted.reduce((sum,x)=>sum+x.votes,0);
 check(total>=n-z&&total<=(n-z)*limit&&(!z||r.allow_blank===true)&&(r.rule!=='exact'||total===(n-z)*limit));
 // Preserve server qualification; do not independently change the election algorithm.
 const q=sorted.filter(x=>x.qualified),cut=d>0&&q.length>seats?q[seats-1].votes:null;
 const tie=cut!==null&&q[seats].votes===cut;
 const proposed=d>0?q.slice(0,seats).filter(x=>!tie||x.votes>cut):[];
 const rank=x=>sorted.findIndex(y=>y.votes===x.votes)+1;
 const result=x=>!d?'Chưa xét':proposed.includes(x)?'Đề nghị xem xét':tie&&x.qualified&&x.votes===cut?'Chờ xử lý đồng phiếu':x.qualified?'Đạt ngưỡng, ngoài số suất':'Chưa đạt ngưỡng';
 const header=['Hạng','STT danh sách','Họ và tên','Số phiếu','Tỷ lệ (%)','Kết quả'];
 const row=x=>[rank(x),x.ordinal,x.name,x.votes,pct(x.votes,d),result(x)];
 let dist=[['Phiếu trắng',z,pct(z,n)]], detail='';
 if(r.mode==='REAL'){
   check(Array.isArray(r.distribution)&&r.distribution.every(x=>integer(x.choices)&&x.choices<=limit&&integer(x.count)&&x.count>0)&&new Set(r.distribution.map(x=>x.choices)).size===r.distribution.length);
   check(r.distribution.reduce((sum,x)=>sum+x.count,0)===n&&r.distribution.reduce((sum,x)=>sum+x.choices*x.count,0)===total&&(r.distribution.find(x=>x.choices===0)?.count||0)===z);
   dist.push(...r.distribution.filter(x=>x.choices>0).sort((a,b)=>a.choices-b.choices).map(x=>[x.choices+' lựa chọn',x.count,pct(x.count,n)]));
 }else if(limit===1||r.rule==='exact'||total===(n-z)*limit||total===n-z){
   let k=total===n-z?1:limit;if(n-z)dist.push([k+' lựa chọn',n-z,pct(n-z,n)]);
 }else {dist.push(['Có lựa chọn (chưa tách theo số lựa chọn)',n-z,pct(n-z,n)]);detail='Chưa có bảng phân bố chi tiết theo số lựa chọn; không suy ra từ tổng lượt bầu.';}
 dist.push(['Tổng cộng',n,pct(n,n)]);
 const memberNames=typeof meta.members==='string'?meta.members.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):[];
 const signGroups=[[['TRƯỞNG BAN KIỂM PHIẾU','THƯ KÝ'],['(Ký, ghi rõ họ tên)','(Ký, ghi rõ họ tên)'],[meta.chair?.trim()||'________________',meta.secretary?.trim()||'________________']]];
 if(meta.signMembers===true){const names=memberNames.length?memberNames:['________________'];for(let i=0;i<names.length;i+=2){const pair=names.slice(i,i+2);signGroups.push([pair.map(()=> 'THÀNH VIÊN'),pair.map(()=> '(Ký, ghi rõ họ tên)'),pair]);}}
 const conclusion='Đã đối soát '+n+' phiếu đã nộp trên '+e+' đại biểu đủ điều kiện; '+(n-z)+' phiếu có lựa chọn, '+z+' phiếu trắng. '+(d?((r.mode==='REAL'?'Căn cứ điều kiện xét kết quả của cuộc bầu cử, Ban kiểm phiếu đề nghị xem xét ':'Theo điều kiện xét kết quả đã cấu hình, đề nghị xem xét ')+proposed.length+'/'+seats+' nhân sự'+(proposed.length>5?' (theo danh sách tại mục V)':proposed.length?': '+proposed.map(x=>x.name+' ('+x.votes+' phiếu; '+display(pct(x.votes,d))+'%)').join('; '):'')+'. Còn thiếu '+(seats-proposed.length)+' suất.'+(tie?' Có đồng phiếu tại ranh giới, cần xử lý theo quy chế.':'')):'Mẫu số bằng 0, chưa đủ căn cứ xét kết quả.')+(r.mode==='UAT'?' Đây là hồ sơ lưu trữ không chính thức, không dùng để công nhận chức danh.':' Ban kiểm phiếu lập biên bản, báo cáo kết quả để cấp có thẩm quyền xem xét, công nhận theo quy chế áp dụng.');
 const sections=[
 {title:'I. Thông tin tổ chức',rows:[['Địa điểm',plain(meta.place)],['Mở bỏ phiếu',formatDate(r.opened_at)],['Kết thúc bỏ phiếu',formatDate(r.closed_at)],['Căn cứ tổ chức',plain(meta.basis)],['Trưởng ban kiểm phiếu',plain(meta.chair)],['Thư ký',plain(meta.secretary)],['Thành viên',memberNames.length?memberNames.join('; '):missing]]},
 {title:'II. Số liệu kiểm phiếu',rows:[['Số ứng viên',sorted.length],['Số người cần bầu',seats],['Giới hạn lựa chọn',limit],['Cách chọn',r.rule==='exact'?'Chọn đúng':'Chọn tối đa'],['Phiếu trắng',r.allow_blank?'Được phép':'Không được phép'],['Điều kiện xét kết quả',(r.comparator==='gt'?'Trên ':'Từ ')+display(r.threshold)+'%'],['Căn cứ mẫu số', {eligible:'Đại biểu đủ điều kiện',submitted:'Phiếu đã nộp',valid:'Phiếu có lựa chọn'}[r.denominator]],['Đại biểu đủ điều kiện',e],['Phiếu đã nộp / đã kiểm',n],['Phiếu có lựa chọn',n-z],['Phiếu trắng đã nộp',z],['Đại biểu chưa nộp',e-n],['Phiếu phát ra (phiếu giấy)','Không áp dụng cho bỏ phiếu trực tuyến'],['Phiếu đã ghi nhận không hợp lệ',r.mode==='REAL'?0:'Chưa có số liệu riêng'],['Tổng lượt lựa chọn',total],['Mẫu số xét kết quả',d]]},
 {title:'III. Kết quả từng ứng viên',header,rows:sorted.map(row)},
 {title:'IV. Phân bố phiếu',header:['Số lựa chọn trên phiếu','Số phiếu','Tỷ lệ (%)'],rows:dist,note:detail},
 {title:'V. Danh sách đề nghị xem xét',header,rows:proposed.map(row),note:'Số người đề nghị xem xét: '+proposed.length+'/'+seats+'. Số suất còn thiếu: '+(seats-proposed.length)+'.'+(tie?' Có đồng phiếu tại ranh giới; chờ xử lý theo quy chế.':!d?' Mẫu số bằng 0; chưa đủ căn cứ xét kết quả.':'')},
 {title:'VI. Kết luận và ý kiến',rows:[['Kết luận',conclusion],...(r.mode==='REAL'&&!meta.notes?.trim()?[]:[['Ý kiến / diễn biến khác',plain(meta.notes)]])]}
 ];
 return {unit:plain(r.unit),title:plain(r.title),heading:'BIÊN BẢN KIỂM PHIẾU',scope:provenance.scope,sections,signatures:signGroups.flat()};
}
function flat(m){
 let a=[{kind:'unit',values:[m.unit]},{kind:'title',values:[m.heading]},{kind:'unit',values:[m.title]}];if(m.scope)a.push({kind:'note',values:[m.scope]});
 for(const s of m.sections){a.push({kind:'section',values:[s.title]});if(s.header)a.push({kind:'header',values:s.header});for(const r of s.rows)a.push({kind:s.header?'data':'meta',values:r});if(s.note)a.push({kind:'note',values:[s.note]});}
 for(const r of m.signatures)a.push({kind:'sig',values:r});return a;
}
function xlsx(m){
 const rr=flat(m),font=(size,b)=>'<font>'+(b?'<b/>':'')+'<sz val="'+size+'"/><name val="Times New Roman"/></font>',xf=(id,align)=>'<xf numFmtId="0" fontId="'+id+'" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="'+align+'" vertical="center" wrapText="1"/></xf>';
 const styles=xml+'<styleSheet xmlns="'+sn+'"><fonts count="4">'+font(13,false)+font(13,true)+font(16,true)+font(12,false)+'</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">'+xf(0,'left')+xf(1,'left')+xf(2,'center')+xf(3,'center')+xf(1,'center')+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
 const merges=[],cells=rr.map(({kind,values:r},i)=>{
 const row=i+1;let cols=r.length===1?[0]:kind==='meta'||kind==='sig'?[0,3]:r.length===3?[0,3,4]:[0,1,2,3,4,5];
 if(r.length===1)merges.push('A'+row+':F'+row);else if(kind==='meta'||kind==='sig')merges.push('A'+row+':C'+row,'D'+row+':F'+row);else if(r.length===3)merges.push('A'+row+':C'+row,'E'+row+':F'+row);
 const lines=Math.max(...r.map((x,j)=>Math.ceil(String(x).length/(r.length===1?85:kind==='meta'||kind==='sig'?42:r.length===3?34:[6,8,26,10,11,19][j]))));const height=kind==='title'?29:kind==='header'?39:kind==='sig'&&r[0]==='(Ký, ghi rõ họ tên)'?66:Math.min(400,Math.max(25,lines*16+7));
 return '<row r="'+row+'" ht="'+height+'" customHeight="1">'+r.map((v,j)=>{let a=String.fromCharCode(65+cols[j])+row,st=kind==='title'?2:kind==='section'?1:kind==='header'||kind==='unit'||kind==='sig'?4:kind==='data'&&j!==2?3:0;return typeof v==='number'?'<c r="'+a+'" s="'+st+'"><v>'+v+'</v></c>':'<c r="'+a+'" s="'+st+'" t="inlineStr"><is><t xml:space="preserve">'+esc(v)+'</t></is></c>';}).join('')+'</row>';}).join('');
 return zip({'[Content_Types].xml':xml+'<Types xmlns="'+ct+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>','_rels/.rels':rootrel('xl/workbook.xml'),'xl/workbook.xml':xml+'<workbook xmlns="'+sn+'" xmlns:r="'+or+'"><sheets><sheet name="Kiem phieu" sheetId="1" r:id="rId1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+or+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+or+'/styles" Target="styles.xml"/></Relationships>','xl/styles.xml':styles,'xl/worksheets/sheet1.xml':xml+'<worksheet xmlns="'+sn+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>'+[8,13,26,11,12,20].map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+cells+'</sheetData><mergeCells count="'+merges.length+'">'+merges.map(m=>'<mergeCell ref="'+m+'"/>').join('')+'</mergeCells><pageMargins left="1.18" right="0.79" top="0.79" bottom="0.79" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/><rowBreaks count="1" manualBreakCount="1"><brk id="'+(rr.findIndex(x=>x.values[0]==='III. Kết quả từng ứng viên'))+'" min="0" max="16383" man="1"/></rowBreaks></worksheet>'});
}
function docx(m){
 const p=(s,b=false,center=false,size=26,keep=false,after=70)=>'<w:p><w:pPr>'+(keep?'<w:keepNext/>':'')+'<w:spacing w:after="'+after+'" w:line="240" w:lineRule="auto"/>'+(center?'<w:jc w:val="center"/>':'')+'</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="'+size+'"/>'+(b?'<w:b/>':'')+'</w:rPr><w:t xml:space="preserve">'+esc(display(s))+'</w:t></w:r></w:p>';
 const tbl=(rs,widths,head=false,borders=true)=>'<w:tbl><w:tblPr><w:tblW w:w="9072" w:type="dxa"/><w:tblLayout w:type="fixed"/>'+(borders?'<w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(k=>'<w:'+k+' w:val="single" w:sz="4"/>').join('')+'</w:tblBorders>':'')+(borders?'<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>':'')+'</w:tblPr><w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+rs.map((r,i)=>'<w:tr><w:trPr><w:cantSplit/>'+(head&&i===0?'<w:tblHeader/>':'')+'</w:trPr>'+widths.map((w,j)=>'<w:tc><w:tcPr><w:tcW w:w="'+w+'" w:type="dxa"/>'+(borders?'<w:vAlign w:val="center"/>':'')+'</w:tcPr>'+p(r[j]??'',head&&i===0,(head&&(widths.length!==6||j!==2))||(borders&&widths.length===2&&j===1&&typeof r[j]==='number'),24,false,borders?0:70)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
 const width=n=>n===6?[950,1300,2520,1000,1250,2052]:[5072,1900,2100];
 let body=p(m.unit,true,true)+p(m.heading,true,true,32)+p(m.title,true,true)+(m.scope?p(m.scope,false,true):'');
 for(const s of m.sections){if(s.title.startsWith('III.'))body+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';body+=p(s.title,true,false,26,true);if(s.header)body+=tbl([s.header,...s.rows],width(s.header.length),true);else if(s.title.startsWith('II.'))body+=tbl(s.rows,[4500,4572]);else body+=s.rows.map(r=>p(r.join(': '))).join('');if(s.note)body+=p(s.note);}
 for(let i=0;i<m.signatures.length;i+=3){const g=m.signatures.slice(i,i+3),count=g[0].length;body+=tbl([...g.slice(0,2),Array(count).fill(''),Array(count).fill(''),g[2]],count===1?[9072]:[4536,4536],true,false);}
 return zip({'[Content_Types].xml':xml+'<Types xmlns="'+ct+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>','_rels/.rels':rootrel('word/document.xml'),'word/document.xml':xml+'<w:document xmlns:w="'+wn+'"><w:body>'+body+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1701"/></w:sectPr></w:body></w:document>'});
}
function printReport(m,target){
 const d=target.ownerDocument,el=(tag,value)=>{const n=d.createElement(tag);if(value!==undefined)n.textContent=display(value);return n;};
 const table=(rs,head)=>{const t=el('table'),b=el('tbody');if(head){const h=el('thead'),tr=el('tr');rs[0].forEach(x=>tr.append(el('th',x)));h.append(tr);t.append(h);}for(const row of rs.slice(head?1:0)){const tr=el('tr');row.forEach(x=>tr.append(el('td',x)));b.append(tr);}t.append(b);return t;};
 const h=el('p',m.unit);h.className='report-center';const sub=el('p',m.title);sub.className='report-center';
 const items=[h,el('h1',m.heading),sub];if(m.scope)items.push(el('p',m.scope));
 for(const s of m.sections){const head=el('h2',s.title);if(s.title.startsWith('III.'))head.className='report-page-break';items.push(head);if(s.header)items.push(table([s.header,...s.rows],true));else if(s.title.startsWith('II.'))items.push(table(s.rows,false));else items.push(...s.rows.map(r=>el('p',r.join(': '))));if(s.note)items.push(el('p',s.note));}
 for(let i=0;i<m.signatures.length;i+=3){const sig=el('div');sig.className='report-sign';for(let j=0;j<m.signatures[i].length;j++){const a=el('div');a.append(el('strong',m.signatures[i][j]),el('p',m.signatures[i+1][j]),el('p',m.signatures[i+2][j]));sig.append(a);}items.push(sig);}target.replaceChildren(...items);
}
function csv(report){const rows=flat(report).map(x=>x.values);return '\ufeff'+rows.map(r=>r.map(v=>{let s=display(v);if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}).join(',')).join('\r\n');}
function download(type,rows,name){const map={csv:[csv,'text/csv;charset=utf-8'],xlsx:[xlsx,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],docx:[docx,'application/vnd.openxmlformats-officedocument.wordprocessingml.document']};const [fn,mime]=map[type];const url=URL.createObjectURL(new Blob([fn(rows)],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name+'.'+type;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
root.SS04Exports=Object.freeze({modeInfo,organizationMissing,officialMissing,reportFilename,model,flat,xlsx,docx,csv,download,printReport,display});
})(typeof window==='undefined'?globalThis:window);

