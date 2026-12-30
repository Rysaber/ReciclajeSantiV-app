/* Base PostgreSQL en memoria para las pruebas. La entrada/salida usa stdin/stdout. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
const {PGlite}=await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE).href : '@electric-sql/pglite');
const pg=new PGlite();
const admin='00000000-0000-0000-0000-000000000001', operator='00000000-0000-0000-0000-000000000002', inactive='00000000-0000-0000-0000-000000000003';
const sqlFile=async file=>pg.exec(await readFile(new URL('../sql/'+file,import.meta.url),'utf8'));
await pg.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;`);
await sqlFile('01-esquema.sql');
await pg.exec(`insert into auth.users values ('${admin}'),('${operator}'),('${inactive}');
insert into public.people values ('${admin}','Admin Prueba',true,true,true,true),('${operator}','Operador Prueba',false,false,false,true),('${inactive}','Inactivo',false,true,true,false);
insert into public.sites values ('Patio',true);
insert into public.materials values ('PET',10,1000,true);
insert into public.weighings(material,gross_kg,discount_kg,price_kg,site,weighed_by,recorded_by,provider)
values ('PET',40,2,700,'Patio','${admin}','${admin}','Proveedor anterior');`);
await sqlFile('03-clientes-y-viajes.sql');
await sqlFile('04-descuentos.sql');
const q=async (sql,args=[]) => (await pg.query(sql,args)).rows;
async function as(id,action) {
  await pg.exec('set role authenticated');
  try { await q("select set_config('test.uid',$1,false)",[id]); return await action(); }
  finally { await pg.exec('reset role'); }
}
const legacy=(await q('select * from weighings'))[0];
assert.equal(legacy.trip_id,null); assert.equal(Number(legacy.total_cop),26600);
await as(operator,async()=>{
  assert.equal((await q('select * from weighings')).length,1);
  assert.equal((await q('update people set administrator=true where id=$1 returning id',[operator])).length,0);
  await assert.rejects(q('select correct_weighing($1,$2,40,2,$3,$4,$5)',[legacy.id,'PET','Patio',admin,'prueba']),/administrador/);
  await assert.rejects(q('update trips set finished_at=now()'),/permission denied/);
  await assert.rejects(q('select insert_weighing($1,2,0,$2,$3)', ['PET','Patio',operator]),/permission denied/);
});
await as(inactive,async()=>{
  assert.equal((await q('select * from weighings')).length,0);
  await assert.rejects(q("insert into clients(name,kind) values ('Sin acceso','persona')"),/row-level security/);
  await assert.rejects(q('select finish_trip($1)',[legacy.id]),/cuenta activa/);
});
await pg.exec('set role anon');
await assert.rejects(q('select * from clients'),/permission denied/);
await assert.rejects(q('select finish_trip($1)',[legacy.id]),/permission denied/);
await pg.exec('reset role');
console.log(JSON.stringify({ready:true}));

// Adaptador de prueba para el subconjunto REST que utiliza la interfaz.
const tables={clients:['id','name','kind','phone','document','notes','active'],trips:['id'],people:['id','administrator','weigher','recorder','active'],
  sites:['name'],tares:['name','kg','active','is_bag'],materials:['name','discount_percent','price_kg','featured'],weighings:['id','trip_id'],weighing_history:['id']};
const funcs={start_trip:['p_id','p_client','p_operation','p_site','p_responsible'],
  add_trip_weighing:['p_id','p_trip','p_material','p_gross','p_discount','p_detail'],finish_trip:['p_trip'],
  correct_weighing:['p_id','p_material','p_gross','p_discount','p_site','p_weighed_by','p_reason']};
const bind=(args,val)=>{args.push(val);return '$'+args.length;};
async function dispatch({url,method,body,user,representation}) {
  assert([admin,operator,inactive].includes(user));
  const u=new URL(url), path=u.pathname.replace('/rest/v1/','');
  return as(user,async()=>{
    if(path.startsWith('rpc/')){
      const name=path.slice(4), args=funcs[name].map(k=>body[k]);
      const result=await q('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as value',args);
      return {status:200,data:result[0].value};
    }
    const cols=tables[path],args=[],conds=[];
    assert(cols);
    for(const [k,v] of u.searchParams){
      if(['select','order','limit'].includes(k)) continue;
      assert(cols.includes(k));
      const dot=v.indexOf('.'), op=v.slice(0,dot), raw=v.slice(dot+1);
      assert(['eq','gt'].includes(op));
      conds.push(k+(op==='gt'?' > ':' = ')+bind(args,raw));
    }
    const where=conds.length?' where '+conds.join(' and '):'';
    if(method==='GET'){
      const key=u.searchParams.get('order')?.split('.')[0]||cols[0];
      assert(cols.includes(key));
      // Forzar páginas cortas para cubrir más de una página de resultados.
      return {status:200,data:await q('select * from '+path+where+' order by '+key+' limit 4',args)};
    }
    let sql, status=204;
    if(method==='DELETE') sql='delete from '+path+where;
    else {
      const keys=Object.keys(body); assert(keys.every(k=>cols.includes(k)));
      const params=keys.map(k=>bind(args,body[k]));
      if(method==='POST'){
        sql='insert into '+path+'('+keys.join(',')+') values ('+params.join(',')+')';
        status=201;
      } else {
        assert.equal(method,'PATCH');
        sql='update '+path+' set '+keys.map((k,i)=>k+'='+params[i]).join(',')+where;
        if(representation) status=200;
      }
    }
    const rows=await q(sql+' returning *',args);
    return {status,data:representation?rows:null};
  });
}
for await (const line of createInterface({input:process.stdin})){
  try{console.log(JSON.stringify(await dispatch(JSON.parse(line))));}
  catch(e){console.log(JSON.stringify({status:e.code==='42501'?403:400,data:{message:e.message,code:e.code}}));}
}
await pg.close();
