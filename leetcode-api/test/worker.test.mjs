import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.ts';

function database() {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE problems(id INTEGER PRIMARY KEY,title TEXT,url TEXT,difficulty TEXT,acceptance REAL);
    CREATE TABLE company_problems(company_name TEXT,problem_id INTEGER,frequency REAL);
    CREATE TABLE problem_topics(problem_id INTEGER,topic TEXT);`);
  const problem=db.prepare('INSERT INTO problems VALUES(?,?,?,?,?)');
  for (let id=1;id<=3;id++) problem.run(id,'Problem '+id,'https://example.test/'+id,'Easy',50+id);
  const mapping=db.prepare('INSERT INTO company_problems VALUES(?,?,?)');
  for (const row of [['Arista Networks',1,60],['arista-networks',1,90],['arista-networks',2,80],['arista',3,20],
    ['Blue Origin',2,50],['Blue-Origin',2,75],['Blue Origin',3,40],['Blue-Origin',3,30],['Blue-Origin',999,100]]) mapping.run(...row);
  db.exec("INSERT INTO problem_topics VALUES(1,'Array'),(1,'Hash Table'),(2,'Linked List'),(3,'String');");
  const calls=[];
  const DB={prepare(sql){calls.push(sql);return{bind(...args){return{all:async()=>({results:db.prepare(sql).all(...args)})};},all:async()=>({results:db.prepare(sql).all()})};}};
  return {db,calls,env:{DB},ctx:{waitUntil:()=>{}}};
}
async function get(f,path){return worker.fetch(new Request('https://test.example'+path),f.env,f.ctx);}
test('canonical company list reports unique questions across raw aliases',async()=>{
  const f=database();const rows=await(await get(f,'/api/companies')).json();
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.name==='Arista Networks').count,3);
  assert.equal(rows.find(row=>row.name==='Blue Origin').count,2);
  assert.ok(rows.every(row=>row.canonical));f.db.close();
});
test('company query unions alias questions, takes maximum frequency, and includes topics',async()=>{
  const f=database();const rows=await(await get(f,'/api/company?name=Arista%20Networks')).json();
  assert.equal(rows.length,3);assert.equal(rows[0].id,1);assert.equal(rows[0].frequency,90);
  assert.deepEqual(new Set(rows[0].topics_str.split(',')),new Set(['Array','Hash Table']));
  const alias=await(await get(f,'/api/company?name=arista-networks')).json();
  assert.deepEqual(rows,alias);f.db.close();
});
test('company endpoint does not silently stop at the former 1000-question cap',async()=>{
  const f=database();const p=f.db.prepare('INSERT INTO problems VALUES(?,?,?,?,?)');
  const cp=f.db.prepare('INSERT INTO company_problems VALUES(?,?,?)');
  f.db.exec('BEGIN');for(let id=10;id<1015;id++){p.run(id,'Question '+id,'https://example.test/'+id,'Medium',50);cp.run('Amazon',id,60);}f.db.exec('COMMIT');
  const rows=await(await get(f,'/api/company?name=Amazon')).json();assert.equal(rows.length,1005);f.db.close();
});
test('company input is resolved and bound, not interpolated into SQL',async()=>{
  const f=database();const rows=await(await get(f,"/api/company?name="+encodeURIComponent("' OR 1=1 --"))).json();
  assert.deepEqual(rows,[]);assert.ok(f.calls.every(sql=>!sql.includes('OR 1=1')));f.db.close();
});
test('unavailable data returns a retryable error with CORS and no database internals',async()=>{
  const response=await worker.fetch(new Request('https://test.example/api/all_problems'),{DB:{prepare(){throw new Error('private database detail');}}},{waitUntil(){}});
  assert.equal(response.status,503);assert.equal(response.headers.get('Access-Control-Allow-Origin'),'*');
  assert.ok(!(await response.text()).includes('private database detail'));
});
test('retired job endpoints stay unavailable without an unrelated database binding',async()=>{
  const f=database();
  for (const path of ['/api/all_jobs','/api/big_company_jobs']) {
    assert.equal((await get(f,path)).status,404);
  }
  assert.equal(f.calls.length,0);f.db.close();
});
test('legal company suffixes combine unique IDs while every original label still opens the complete set',async()=>{
  const f=database();
  const statement=f.db.prepare('INSERT INTO company_problems VALUES(?,?,?)');
  statement.run('AQR Capital Management',1,50);statement.run('aqr-capital-management-llc',2,75);
  statement.run('Aqr Capital Management LLC',2,70);
  const companies=await(await get(f,'/api/companies')).json();
  const matches=companies.filter(company=>company.name==='AQR Capital Management');
  assert.equal(matches.length,1);assert.equal(matches[0].count,2);
  for (const name of ['AQR Capital Management','aqr-capital-management-llc','Aqr Capital Management LLC']) {
    const rows=await(await get(f,'/api/company?name='+encodeURIComponent(name))).json();
    assert.deepEqual(new Set(rows.map(row=>row.id)),new Set([1,2]));
  }
  f.db.close();
});
