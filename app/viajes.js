'use strict';
const $ = id => document.getElementById(id);
const fmt = n => Number(n).toLocaleString('es-CO', {maximumFractionDigits:2});
const money = n => '$' + fmt(n) + ' COP';
const kg = n => fmt(n) + ' kg';
const date = t => new Date(t).toLocaleString('es-CO', {dateStyle:'short',timeStyle:'short'});
const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
const normalized = s => (s || '').normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
const decimal = s => /^\d+(?:[.,]\d{1,2})?$/.test(String(s).trim()) ? Number(String(s).replace(',','.')) : NaN;
let db = {}, profile, activeId, detailId, historyId, view = 'anotar', busy = false;
let editAction, reportLimit = 40;
const find = (table,id) => db[table].find(r => r.id === id);
const clientName = trip => find('clients',trip?.client_id)?.name || 'Cliente';
const workerName = id => find('people',id)?.name || 'Usuario';
const tripRows = id => db.weighings.filter(w => w.trip_id === id);
const storageKey = suffix => 'recSV:' + config.url + ':' + profile.id + ':' + suffix;
function node(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(label, fn) {
  const b = node('button',label); b.type='button'; b.onclick=fn; return b;
}
function row(title, sub, ...actions) {
  const r=node('div',null,'row'), info=node('div');
  info.append(node('strong',title));
  if(sub) info.append(node('small',sub));
  r.append(info,...actions); return r;
}
function options(select, pairs, placeholder, value = select.value) {
  const list = pairs.map(([label,id]) => new Option(label,id));
  if (placeholder) list.unshift(new Option(placeholder,''));
  select.replaceChildren(...list);
  if (list.some(o => o.value === value)) select.value = value;
}
function message(text='',target=$('message')) {
  target.textContent=text; target.hidden=!text;
}
async function run(action) {
  if (busy) return;
  busy=true;
  const controls=[$('workspace'),$('nav'),$('editForm'),$('account'),$('login')];
  controls.forEach(n=>n.inert=true);
  message(''); message('', $('formMessage'));
  try { await action(); }
  catch (e) { message(e.message, $('editor').open ? $('formMessage') : $('message')); }
  finally { busy=false; controls.forEach(n=>n.inert=false); }
}
function navigate(next) {
  view=next;
  document.querySelectorAll('#workspace > section').forEach(s=>s.hidden=s.id!==view);
  document.querySelectorAll('nav button').forEach(b=>{
    if(b.dataset.view===view) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  });
  window.scrollTo(0,0);
}
async function load(forView=view, selected=sessionStorage.getItem('recSV:'+config.url+':'+cloudSession.user.id+':viaje')) {
  const keys={people:'id',clients:'id',trips:'id',materials:'name',tares:'name',sites:'name'};
  const weights=['viajes','clientes'].includes(forView) ? readRows('weighings') :
    selected ? readRows('weighings','id','&trip_id=eq.'+encodeURIComponent(selected)) : Promise.resolve([]);
  const entries=await Promise.all([...Object.entries(keys).map(async ([table,key])=>[table,await readRows(table,key)]),
    weights.then(rows=>['weighings',rows])]);
  const next=Object.fromEntries(entries);
  const account=next.people.find(p=>p.id===cloudSession.user.id && p.active);
  if(!account){
    rememberSession(null); profile=null; db={}; $('login').hidden=false;
    for(const id of ['workspace','account','nav']) $(id).hidden=true;
    throw new Error('La cuenta no tiene un perfil activo.');
  }
  db=next; profile=account;
  db.trips.sort((a,b)=>b.started_at.localeCompare(a.started_at));
  db.weighings.sort((a,b)=>a.recorded_at.localeCompare(b.recorded_at)||a.id.localeCompare(b.id));
  db.clients.sort((a,b)=>a.name.localeCompare(b.name,'es'));
  activeId=sessionStorage.getItem(storageKey('viaje'));
  if(activeId && find('trips',activeId)?.status!=='abierto') selectTrip(null);
  $('accountName').textContent=profile.name;
  $('login').hidden=true;
  for(const id of ['workspace','account','nav']) $(id).hidden=false;
  paint();
}
function selectTrip(id) {
  activeId=id;
  if(id) sessionStorage.setItem(storageKey('viaje'),id);
  else {
    sessionStorage.removeItem(storageKey('viaje'));
    selectClient(null); setOperation('compra');
  }
  $('weightForm').reset(); $('discounts').open=false;

}
function enterTrip(id) { selectTrip(id); navigate('anotar'); paint(); }
function resumeTrip(id) {
  return run(async()=>{
    await load('anotar',id);
    if(find('trips',id)?.status==='abierto') enterTrip(id);
    else { enterTrip(null); message('Este viaje ya está finalizado.'); }
  });
}
function matching(c,search) {
  const q=normalized(search);
  return normalized(c.name).includes(q) || normalized(c.document).includes(q);
}
let selectedClient = null, operation = 'compra';
function selectClient(client) {
  selectedClient=client?.id || null;
  $('lookup').value=client ? client.name+(client.document?' · '+client.document:'') : '';
  $('suggestions').hidden=true;
}
function suggestClients() {
  const list=$('suggestions');
  const clients=db.clients.filter(c=>c.active && matching(c,$('lookup').value));
  list.replaceChildren(...clients.map(c=>button(c.name+' · '+(c.document || c.id),()=>{
    selectClient(c);
    $('lookup').focus();
    list.hidden=true;
  })));
  if(!clients.length) list.append(node('small','Sin coincidencias.'));
  list.hidden=false;
}
function setOperation(value) {
  operation=value;
  for(const id of ['compra','venta']) $(id).setAttribute('aria-pressed',String(id===value));
}
function siteError(sites) {
  if(!sites.length) return 'Error de configuración: no hay ninguna sede activa. Activa una sede para iniciar viajes.';
  if(sites.length>1) return 'Error de configuración: hay varias sedes activas. Debe quedar una sola para iniciar viajes.';
  return '';
}
function paint() {
  if(selectedClient) selectClient(db.clients.find(c=>c.active && c.id===selectedClient));
  $('suggestions').hidden=true;
  message(siteError(db.sites.filter(s=>s.active)), $('siteError'));
  options($('worker'),db.people.filter(p=>p.active).map(p=>[p.name,p.id]),null,$('worker').value||profile.id);
  const mats=[...db.materials].sort((a,b)=>Number(b.featured)-Number(a.featured)||a.name.localeCompare(b.name,'es'));
  options($('material'),mats.map(m=>[m.name,m.name]),'Elige material');
  const fixed=db.tares.filter(t=>t.active && !t.is_bag);
  options($('fixed'),fixed.map(t=>[t.name+' · '+kg(t.kg),t.name]),'—');
  $('fixedWrap').hidden=!fixed.length;
  restoreDiscounts();
  paintWorking(); paintTrips(); paintClients(); paintSettings(); paintReport();
}
const bagKg=()=>Number(db.tares.find(t=>t.is_bag)?.kg ?? 2);
function discountKey(){return storageKey('descuentos:'+activeId);}
function restoreDiscounts(){
  const saved=activeId ? JSON.parse(localStorage.getItem(discountKey()) || '{}') : {};
  $('material').value=saved.material || '';
  const d=saved.items?.[$('material').value] || {};
  $('fixed').value=d.fixed || '';
  $('bags').checked=!!d.bags;
  $('count').value=d.count || 1;
  $('otherKg').value=d.other || '0';
  $('percent').checked=!!d.percent;
  $('bagRate').textContent=kg(bagKg())+' por tula';
}
function rememberDiscounts(changeMaterial=false){
  if(!activeId) return;
  const saved=JSON.parse(localStorage.getItem(discountKey()) || '{}');
  const material=$('material').value;
  saved.material=material;
  if(!changeMaterial) saved.items={...saved.items,[material]:{fixed:$('fixed').value,bags:$('bags').checked,
    count:Number($('count').value),other:$('otherKg').value,percent:$('percent').checked}};
  localStorage.setItem(discountKey(),JSON.stringify(saved));
  if(changeMaterial) restoreDiscounts();
  paintWeight();
}
function weight() {
  const gross=decimal($('gross').value), material=db.materials.find(m=>m.name===$('material').value);
  const extra=decimal($('otherKg').value||0), fixed=db.tares.find(t=>t.active && !t.is_bag && t.name===$('fixed').value);
  let discount=extra, parts=[];
  if(extra) parts.push('Otros '+kg(extra));
  if(fixed){discount+=Number(fixed.kg);parts.push(fixed.name+' ('+kg(fixed.kg)+')');}
  if($('bags').checked){
    const count=Number($('count').value);
    discount+=Number.isSafeInteger(count) && count>=1 ? count*bagKg() : NaN;
    parts.push(count+' × tula ('+kg(bagKg())+')');
  }
  if($('percent').checked && material){
    discount+=round(gross*Number(material.discount_percent)/100);
    parts.push(fmt(material.discount_percent)+' %');
  }
  return {gross,discount:round(discount),net:round(gross-round(discount)),material,detail:parts.join(', ')};
}
function paintWeight() {
  const w=weight();
  $('counter').hidden=!$('bags').checked;
  $('minus').disabled=Number($('count').value)<=1;
  $('totalDiscount').textContent='Descuento total · '+(Number.isFinite(w.discount)?kg(w.discount):'—');
  $('net').textContent=Number.isFinite(w.net)?kg(w.net):'—';
  $('estimate').textContent=w.material?.price_kg!=null && w.net>0 ? money(round(w.net*w.material.price_kg))+' estimados' : '';
  $('estimate').hidden=!$('estimate').textContent;
}
function totals(rows) {
  const sum={gross:0,discount:0,net:0,by:new Map()};
  for(const w of rows) {
    sum.gross+=Math.round(w.gross_kg*100); sum.discount+=Math.round(w.discount_kg*100); sum.net+=Math.round(w.net_kg*100);
    sum.by.set(w.material,(sum.by.get(w.material)||0)+Math.round(w.net_kg*100));
  }
  return sum;
}
function summary(rows) {
  const sum=totals(rows), block=node('div');
  block.append(row('Total neto · '+kg(sum.net/100),rows.length+' pesajes · Bruto '+kg(sum.gross/100)+' · Descuentos '+kg(sum.discount/100)));
  for(const [mat,net] of sum.by) block.append(row(mat,kg(net/100)+' netos'));
  return block;
}
const sectionState=new Map();
function tripWeights(trip,rows,admin=false){
  const state=sectionState.get(trip.id) || {filter:'',open:true};
  sectionState.set(trip.id,state);
  const block=node('div'), panel=node('details'), tabs=node('div',null,'tabs'), list=node('div',null,'compact');
  const describe=items=>{
    const t=totals(items);
    return items.length+' pesajes · Bruto '+kg(t.gross/100)+' · Descuentos '+kg(t.discount/100)+' · Neto '+kg(t.net/100);
  };
  block.append(node('p',describe(rows)),panel);
  panel.open=state.open; panel.ontoggle=()=>{if(panel.isConnected) state.open=panel.open;};
  const subtotal=node('small');
  panel.append(node('summary','Pesajes del viaje'),tabs,subtotal,list);
  const materials=[...new Set(rows.map(w=>w.material))];
  if(!materials.includes(state.filter)) state.filter='';
  function show(filter){
    state.filter=filter;
    const visible=rows.map((w,i)=>({w,n:i+1})).filter(({w})=>!filter || w.material===filter);
    subtotal.textContent=filter?describe(visible.map(x=>x.w)):'';
    const table=node('table'), head=table.createTHead().insertRow();
    for(const label of ['Nº','Material','Bruto','Desc.','Neto']) head.append(node('th',label));
    const body=table.createTBody();
    for(const {w,n} of visible.reverse()){
      const tr=body.insertRow();
      for(const value of [n,w.material,kg(w.gross_kg),kg(w.discount_kg),kg(w.net_kg)]) tr.append(node('td',value));
      const info=node('details'), caption=node('summary',w.material);
      info.append(caption,node('small',[date(w.recorded_at),w.detail,w.price_kg!=null?money(w.price_kg)+'/kg · '+money(w.total_cop):''].filter(Boolean).join(' · ')));
      if(admin && profile.administrator) info.append(button('Corregir',()=>correct(w)));
      tr.cells[1].replaceChildren(info);
    }
    list.replaceChildren(table);
    for(const b of tabs.children) b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
  }
  for(const m of ['',...materials]){
    const b=button((m||'General')+' ('+(m?rows.filter(w=>w.material===m).length:rows.length)+')',()=>show(m));
    b.dataset.filter=m;tabs.append(b);
  }
  show(state.filter);return block;
}
function weighingRows(rows,allowCorrection=false) {
  return [...rows].reverse().map(w=>{
    const actions=allowCorrection && profile.administrator ? [button('Corregir',()=>correct(w))] : [];
    const notes=[date(w.recorded_at),'Bruto '+kg(w.gross_kg),'Descuento '+kg(w.discount_kg),w.detail];
    if(w.price_kg!=null) notes.push(money(w.price_kg)+'/kg',money(w.total_cop));
    if(allowCorrection) notes.push('Responsable '+workerName(w.weighed_by),'Registró '+workerName(w.recorded_by),
      w.trip_id?clientName(find('trips',w.trip_id)):w.provider);
    return row(w.material+' · '+kg(w.net_kg),notes.filter(Boolean).join(' · '),...actions);
  });
}
function tripCard(t) {
  const a=button('Ver viaje',()=>run(async()=>{
    if(view!=='viajes' && view!=='clientes') await load('viajes');
    detailId=t.id; navigate('viajes'); paintTrips(); $('tripDetail').scrollIntoView();
  }));
  return row(clientName(t),[t.operation,t.status,date(t.started_at)].join(' · '),a);
}
function paintWorking() {
  const t=find('trips',activeId);
  $('setup').hidden=!!t; $('activeTrip').hidden=!t;
  const open=db.trips.filter(x=>x.status==='abierto');
  $('openTrips').replaceChildren(...(open.length?[node('h2','Continuar un viaje abierto')]:[]),...open.map(x=>
    row(clientName(x),[x.operation,workerName(x.responsible_id),date(x.started_at)].join(' · '),button('Continuar',()=>resumeTrip(x.id)))));
  if(t){
    $('activeClient').textContent=clientName(t);
    $('tripContext').textContent=[t.operation,workerName(t.responsible_id),date(t.started_at)].join(' · ');
    const rows=tripRows(t.id);
    $('workingRows').replaceChildren(tripWeights(t,rows));
  }
  paintWeight(); paintPending();
}
function paintTrips() {
  const list=db.trips.filter(t=>!$('tripFilter').value||t.status===$('tripFilter').value);
  $('tripList').replaceChildren(...(list.length?list.map(tripCard):[node('p','No hay viajes con este estado.')]));
  const area=$('tripDetail'), t=find('trips',detailId);
  area.replaceChildren(); $('generalTrips').hidden=!!t; if(!t) return;
  area.append(button(historyId?'Volver al cliente':'Volver a viajes',()=>{
    detailId=null; navigate(historyId?'clientes':'viajes'); paint();
  }));
  const rows=tripRows(t.id);
  area.append(node('h2',clientName(t)),node('p',[t.operation,t.status].join(' · ')),
    node('small','Viaje '+t.id),node('p','Responsable '+workerName(t.responsible_id)+' · Registró '+workerName(t.recorded_by)),
    node('p','Inicio '+date(t.started_at)+(t.finished_at?' · Fin '+date(t.finished_at):'')),tripWeights(t,rows,true));
  if(t.status==='abierto') area.append(button('Continuar viaje',()=>resumeTrip(t.id)));
}
function paintClients() {
  const rows=db.clients.filter(c=>matching(c,$('clientSearch').value));
  $('clientsList').replaceChildren(...rows.map(c=>row(c.name,[c.kind,c.document,c.phone,c.active?'':'Inactivo'].filter(Boolean).join(' · '),
    button('Editar',()=>clientEditor(c)),button('Historial',()=>{historyId=c.id;for(const id of ['fromDate','toDate','histOp','histMat']) $(id).value='';paintClients();window.scrollTo(0,0);}))));
  const client=find('clients',historyId);
  $('clientListView').hidden=!!client; $('clientHistory').hidden=!client;
  $('history').replaceChildren(); if(!client) return;
  $('historyName').textContent=client.name;
  const owned=db.trips.filter(t=>t.client_id===client.id);
  const materials=new Set(owned.flatMap(t=>tripRows(t.id).map(w=>w.material)));
  options($('histMat'),[...materials].sort().map(m=>[m,m]),'Todos');
  const mat=$('histMat').value;
  const rowsFor=t=>tripRows(t.id).filter(w=>!mat || w.material===mat);
  const trips=owned.filter(t=>{
    const day=new Date(t.started_at).toLocaleDateString('sv-SE');
    return (!$('histOp').value || t.operation===$('histOp').value) &&
      (!$('fromDate').value || day>=$('fromDate').value) && (!$('toDate').value || day<=$('toDate').value) &&
      (!mat || rowsFor(t).length);
  });
  $('history').append(node('p',trips.length+' viajes'));
  for(const op of ['compra','venta']){
    const group=trips.filter(t=>t.operation===op);
    if(group.length) $('history').append(node('h2',op==='compra'?'Compras':'Ventas'),summary(group.flatMap(rowsFor)));
  }
  $('history').append(...trips.map(tripCard));
}
function reportRows() {
  const days=Number($('period').value), start=new Date();
  start.setHours(0,0,0,0); start.setDate(start.getDate()-days+1);
  return db.weighings.filter(w=>(!days||new Date(w.recorded_at)>=start) &&
    (!$('reportMaterial').value||w.material===$('reportMaterial').value) && (!$('origin').value||!w.trip_id));
}
function paintReport() {
  options($('reportMaterial'),[...new Set(db.weighings.map(w=>w.material))].sort().map(n=>[n,n]),'Todos');
  const rows=reportRows();
  $('report').replaceChildren(summary(rows));
  $('reportRows').replaceChildren(...weighingRows(rows.slice(-reportLimit),true));
  if(rows.length>reportLimit) $('reportRows').append(button('Ver más pesajes',()=>{reportLimit+=40;paintReport();}));
}
function exportCSV() {
  const data=[['Viaje','Cliente / proveedor','Operación','Sede','Responsable','Registró','Fecha y hora','Material','Bruto kg','Descuento kg','Detalle','Neto kg','Precio COP/kg','Total COP']];
  for(const w of reportRows()) {
    const t=find('trips',w.trip_id);
    data.push([w.trip_id,t?clientName(t):w.provider,t?.operation,w.site,workerName(w.weighed_by),workerName(w.recorded_by),
      date(w.recorded_at),w.material,+w.gross_kg,+w.discount_kg,w.detail,+w.net_kg,w.price_kg==null?'':+w.price_kg,w.total_cop==null?'':+w.total_cop]);
  }
  const cell=v=>{
    let s=typeof v==='number'?String(v).replace('.',','):String(v??'');
    if(/^\s*[=+@-]/.test(s)) s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  const url=URL.createObjectURL(new Blob(['\ufeff'+data.map(r=>r.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=node('a'); a.href=url; a.download='viajes-reciclaje.csv'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);

}

// Un envío pendiente conserva el UUID y el viaje originales, incluso tras cerrar sesión.
function pendingItems() {
  const prefix=storageKey('envio:');
  return Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>JSON.parse(localStorage.getItem(k))).filter(Boolean);
}
function paintPending() {
  const list=pendingItems(), p=list[0];
  $('pending').hidden=!p;
  $('startTrip').inert=$('weightForm').inert=!!p; $('finish').disabled=!!p;
  if(p) {
    const t=find('trips',p.args.p_trip);
    const client=t?clientName(t):find('clients',p.args.p_client)?.name;
    $('pendingText').textContent=[p.label,client,p.args.p_material,p.args.p_gross?kg(p.args.p_gross):''].filter(Boolean).join(' · ')+'. Pendiente de confirmar.';
  }
}
async function deliver(p) {
  const key=storageKey('envio:'+p.id);
  try { await rpc(p.method,p.args); }
  catch(e) {
    // Un rechazo de PostgreSQL revierte la transacción. Un corte de red es ambiguo.
    if(e.status>=400 && e.status<500 && ![401,408,429].includes(e.status)){
      localStorage.removeItem(key);
      await load().catch(()=>{});
    }
    paintPending(); throw e;
  }
  // Si falla la lectura posterior, queda la misma operación para reconciliarla.
  if(p.method==='add_trip_weighing') {
    const tripId=p.args.p_trip;
    const [trips,rows]=await Promise.all([
      cloudRequest('trips?id=eq.'+tripId+'&select=*'),
      readRows('weighings','id','&trip_id=eq.'+tripId)
    ]);
    if(!trips.length || !rows.some(w=>w.id===p.args.p_id)) throw new Error('El pesaje aún está pendiente de verificar.');
    db.trips=db.trips.map(t=>t.id===tripId?trips[0]:t);
    db.weighings=db.weighings.filter(w=>w.trip_id!==tripId).concat(rows).sort((a,b)=>a.recorded_at.localeCompare(b.recorded_at)||a.id.localeCompare(b.id));
    if(activeId===tripId && trips[0].status!=='abierto') selectTrip(null);
    paint();
  } else await load(p.method==='finish_trip'?'viajes':view);
  localStorage.removeItem(key);
  const tripId=p.args.p_trip || p.args.p_id;
  if(p.method==='start_trip' && find('trips',tripId)?.status==='abierto') enterTrip(tripId);
  if(p.method==='add_trip_weighing' && activeId===tripId){
    $('gross').value=''; paintWeight();
    requestAnimationFrame(()=>$('gross').focus());
  }
  if(p.method==='finish_trip'){
    if(activeId===tripId) selectTrip(null);
    detailId=tripId; navigate('viajes'); paint();
  }
  paintPending(); message(p.label+' confirmado.');
}
async function send(method,args,label) {
  if(pendingItems().length){paintPending(); throw new Error('Confirma primero el envío pendiente.');}
  const p={id:crypto.randomUUID(),method,args,label};
  localStorage.setItem(storageKey('envio:'+p.id),JSON.stringify(p)); paintPending();
  await deliver(p);
}
function field(id,label,value='',type='text',required=false) {
  const wrap=node('label',label), input=node(type==='textarea'?'textarea':'input');
  if(input.tagName==='INPUT') input.type=type;
  input.id=id; input.required=required;
  if(type==='checkbox') input.checked=!!value; else input.value=value??'';
  wrap.append(input); return wrap;
}
function dialog(title,fields,submit) {
  $('editTitle').textContent=title; $('fields').replaceChildren(...fields);
  editAction=submit; message('',$('formMessage')); $('editor').showModal();
}
async function afterEdit() {
  $('editor').close();
  await load(); message('Cambios guardados.');
}
function clientEditor(client=null,quick=false) {
  const id=client?.id||crypto.randomUUID();
  const kind=node('label','Tipo'), select=node('select'); select.id='kind';
  options(select,[['Persona','persona'],['Empresa','empresa']],null,client?.kind||'persona'); kind.append(select);
  const name=field('clientName','Nombre',client?.name || (quick && !selectedClient?$('lookup').value:''),'text',true);
  const hint=node('small');
  const checkName=()=>{
    const value=normalized($('clientName').value);
    const matches=db.clients.filter(c=>c.id!==client?.id && value.length>=2 &&
      (normalized(c.name).includes(value)||value.includes(normalized(c.name))));
    hint.textContent=matches.length?'Posible duplicado: '+matches.map(c=>c.name+(c.document?' · '+c.document:'')).join(', '):'';
    return matches;
  };
  dialog(client?'Editar cliente':'Crear cliente',[name,hint,kind,field('phone','Teléfono',client?.phone,'tel'),
    field('document','Documento',client?.document),field('notes','Observaciones',client?.notes,'textarea'),
    ...(client?[field('enabled','Cliente activo',client.active,'checkbox')]:[])],async()=>{
    if(checkName().length && !confirm('Hay nombres parecidos. ¿Guardar este cliente de todos modos?')) return;
    const values={name:$('clientName').value.trim(),kind:select.value,phone:$('phone').value.trim()||null,
      document:$('document').value.trim()||null,notes:$('notes').value.trim()||null,active:client?$('enabled').checked:true};
    try { await changeRow('clients','id',client,client?values:{...values,id}); }
    catch(error) {
      if(client || error.status!==409) throw error;
      // Una primera alta pudo confirmarse antes de perderse la respuesta.
      const [saved]=await cloudRequest('clients?id=eq.'+id+'&select=*');
      if(!saved || !Object.keys(values).every(key=>saved[key]===values[key])) throw error;
    }
    await afterEdit();
    if(quick) selectClient(find('clients',id));
  });
  $('clientName').oninput=checkName; checkName();
}
function catalogEditor(table,previous=null) {
  const material=table==='materials', noun=material?'material':'peso fijo';
  const fields=[field('itemName','Nombre',previous?.name,'text',true)];
  if(material) fields.push(field('pct','Descuento (%)',previous?.discount_percent??0),
    field('price','Precio por kg en COP (opcional)',previous?.price_kg),field('featured','Destacado',previous?.featured??true,'checkbox'));
  else fields.push(field('tareKg','Peso (kg)',previous?.kg,'text',true));
  if(previous) fields.push(button((material?'Quitar ':'Desactivar ')+noun,()=>run(async()=>{
    if(!confirm('¿Quitar '+previous.name+' del catálogo?')) return;
    if(material) await cloudRequest(table+'?name=eq.'+filterValue(previous.name),{method:'DELETE'});
    else await changeRow(table,'name',previous,{active:false}); await afterEdit();
  })));
  dialog((previous?'Editar ':'Añadir ')+noun,fields,async()=>{
    const values={name:$('itemName').value.trim()};
    if(material){
      values.discount_percent=decimal($('pct').value); values.price_kg=$('price').value.trim()?decimal($('price').value):null;
      values.featured=$('featured').checked;
      if(!Number.isFinite(values.discount_percent)||values.discount_percent>100||Number.isNaN(values.price_kg))
        throw new Error('Revisa el porcentaje (0 a 100) y el precio en COP.');
    } else {
      values.kg=decimal($('tareKg').value);
      if(!(values.kg>0)) throw new Error('Escribe un peso mayor que cero.');
    }
    await changeRow(table,'name',previous,values); await afterEdit();
  });
}
function paintSettings() {
  $('materialList').replaceChildren(...db.materials.map(m=>row(m.name,fmt(m.discount_percent)+' % · '+(m.price_kg==null?'Sin precio':money(m.price_kg)+'/kg'),button('Editar',()=>catalogEditor('materials',m)))));
  $('tareList').replaceChildren(...db.tares.filter(t=>t.active && !t.is_bag).map(t=>row(t.name,kg(t.kg),button('Editar',()=>catalogEditor('tares',t)))));
  $('users').hidden=!profile.administrator;
  $('userList').replaceChildren(); if(!profile.administrator) return;
  for(const p of db.people){
    const r=row(p.name,null);
    for(const [key,label] of Object.entries({administrator:'Administrador',weigher:'Pesador',recorder:'Apuntador',active:'Activo'})){
      const control=field('role-'+p.id+'-'+key,label,p[key]===true,'checkbox'), input=control.lastChild;
      input.onchange=()=>run(async()=>{
        const checked=input.checked;
        input.checked=p[key]===true;
        if(!confirm('¿Cambiar '+label+' para '+p.name+'?')) return;
        await changeRow('people','id',p,{[key]:checked}); await load();
      });
      r.append(control);
    }
    $('userList').append(r);
  }
}
function correct(w) {
  dialog('Corregir pesaje de '+w.material,[field('correctGross','Peso bruto (kg)',w.gross_kg),
    field('correctDiscount','Descuento (kg)',w.discount_kg),field('reason','Motivo','','text',true)],async()=>{
    const gross=decimal($('correctGross').value), discount=decimal($('correctDiscount').value);
    if(!(gross>discount && discount>=0)) throw new Error('Revisa el peso y el descuento.');
    await rpc('correct_weighing',{p_id:w.id,p_material:w.material,p_gross:gross,p_discount:discount,p_site:w.site,
      p_weighed_by:w.weighed_by,p_reason:$('reason').value.trim()});
    await afterEdit();
  });
}
$('cancel').onclick=()=>$('editor').close();
$('editForm').onsubmit=e=>{e.preventDefault();run(editAction);};
$('quickClient').onclick=()=>clientEditor(null,true);
$('newClient').onclick=()=>clientEditor();
$('newMaterial').onclick=()=>catalogEditor('materials');
$('newTare').onclick=()=>catalogEditor('tares');
$('lookup').oninput=()=>{selectedClient=null; suggestClients();};
$('lookup').onfocus=()=>{if(!selectedClient) suggestClients();};
$('lookup').parentElement.parentElement.onfocusout=e=>{
  if(!e.currentTarget.contains(e.relatedTarget)) $('suggestions').hidden=true;
};
$('lookup').onkeydown=e=>{
  if(e.key==='Escape') $('suggestions').hidden=true;
  if(e.key==='ArrowDown'){
    e.preventDefault(); suggestClients(); $('suggestions').querySelector('button')?.focus();
  }
};
for(const id of ['compra','venta']) $(id).onclick=()=>setOperation(id);
$('backClients').onclick=()=>{historyId=null;paintClients();};
for(const id of ['histMat','histOp','fromDate','toDate']) $(id).onchange=paintClients;
$('clientSearch').oninput=paintClients;
$('tripFilter').onchange=paintTrips;
for(const id of ['period','origin','reportMaterial']) $(id).onchange=()=>{reportLimit=40;paintReport();};
$('export').onclick=exportCSV;
$('copy').onclick=()=>run(async()=>{
  await navigator.clipboard.writeText($('report').innerText); message('Resumen copiado.');
});
$('weightForm').oninput=e=>{
  if(e.target.id==='gross') paintWeight();
  else rememberDiscounts(e.target.id==='material');
};
for(const [id,delta] of [['plus',1],['minus',-1]]) $(id).onclick=()=>{
  $('count').value=Math.max(1,Number($('count').value)+delta); rememberDiscounts();
};
$('bagSettings').onclick=()=>{
  const previous=db.tares.find(t=>t.is_bag);
  dialog('Peso por tula',[field('bagKg','Kilogramos por tula',bagKg())],async()=>{
    const value=decimal($('bagKg').value);
    if(!(value>0)) throw new Error('Escribe un peso mayor que cero.');
    await changeRow('tares','name',previous,previous?{kg:value}:{name:'Tula · '+crypto.randomUUID(),kg:value,is_bag:true});
    await afterEdit();
  });
};
$('startTrip').onsubmit=e=>{e.preventDefault();run(async()=>{
  const sites=(await readRows('sites','name')).filter(s=>s.active);
  const error=siteError(sites);
  message(error,$('siteError'));
  if(error) return;
  if(!selectedClient) throw new Error('Selecciona un cliente de las coincidencias o crea uno nuevo.');
  await send('start_trip',{p_id:crypto.randomUUID(),p_client:selectedClient,p_operation:operation,
    p_site:sites[0].name,p_responsible:$('worker').value},'Inicio de viaje');
});};
$('weightForm').onsubmit=e=>{e.preventDefault();run(async()=>{
  const w=weight();
  if(!activeId||!w.material||!(w.gross>0 && w.net>0 && w.discount>=0)) throw new Error('Revisa el material, el peso y el descuento.');
  await send('add_trip_weighing',{p_id:crypto.randomUUID(),p_trip:activeId,p_material:w.material.name,p_gross:w.gross,
    p_discount:w.discount,p_detail:w.detail},'Pesaje');
});};
$('switchTrip').onclick=()=>enterTrip(null);
$('finish').onclick=()=>run(async()=>{
  const t=find('trips',activeId);
  if(t && confirm('¿Finalizar el viaje de '+clientName(t)+' con '+tripRows(t.id).length+' pesajes y '+kg(totals(tripRows(t.id)).net/100)+' netos?'))
    await send('finish_trip',{p_trip:t.id},'Cierre de viaje');
});
$('retry').onclick=()=>run(async()=>{const p=pendingItems()[0];if(p) await deliver(p);else await load();});
window.addEventListener('storage',()=>{if(profile) paintPending();});
$('nav').onclick=e=>{
  const next=e.target.dataset.view;
  if(next) run(async()=>{detailId=null;historyId=null;await load(next); navigate(next);});
};
$('login').onsubmit=e=>{e.preventDefault();run(async()=>{
  rememberSession(await authRequest('token?grant_type=password',{email:$('email').value.trim(),password:$('password').value}));
  $('password').value=''; await load();
});};
$('signOut').onclick=()=>run(async()=>{
  try{await authRequest('logout',null,cloudSession.access_token);}
  finally{rememberSession(null);location.reload();}
});
navigate('anotar');
run(async()=>{
  const stored=sessionStorage.getItem('recCloudSession');
  if(stored){cloudSession=JSON.parse(stored);await load();}
});
