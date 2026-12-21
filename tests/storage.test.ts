import 'fake-indexeddb/auto';
import { expect, test } from 'bun:test';
import { emptyLedger, type Ledger } from '../src/lib/finance';
import { CloudLedger, readLegacyLedger, snapshot, type Rpc } from '../src/lib/storage';
import { recordRecurringPayment } from '../src/lib/recurring';
import { recordInvestmentEvent } from '../src/lib/investments';

const at = '2026-11-01T08:00:00.000Z';
const entry = { id:'legacy', kind:'income' as const, amountMinor:1050, category:'Salary', note:'Test', occurredAt:at, createdAt:at, updatedAt:at };
function database() {
  let revision = 0, document: Ledger | null = null;
  const rpc: Rpc = async (name, args) => {
    if (name === 'fintrack_read') return { data:{revision, document}, error:null };
    expect(name).toBe('fintrack_save');
    if (args.expected_revision !== revision) return { data:null, error:{code:'PT409'} };
    document = structuredClone(args.next_document as Ledger);
    return {data:++revision, error:null};
  };
  return () => new CloudLedger(rpc);
}

test('a stale tab cannot overwrite changes, even after exporting the latest snapshot', async () => {
  const create = database(), a = create(), b = create();
  await expect(a.open()).resolves.toEqual(emptyLedger());
  await b.open();
  await a.update(l => ({...l, entries:[entry]}));
  expect((await b.read()).document.entries).toEqual([entry]);
  await expect(b.update(emptyLedger)).rejects.toThrow('elsewhere');
  await expect(a.update(l => { l.entries[0].amountMinor = -10; return l; })).rejects.toThrow();
  await expect(a.update(l => l)).resolves.toEqual({...emptyLedger(),entries:[entry]});
  await a.update(emptyLedger);
  expect(await b.open()).toEqual(emptyLedger());
});

test('only an explicit empty response opens a new ledger', async () => {
  for (const invalid of [null, {}, {revision:1,document:null}, {revision:0,document:{}}, {revision:2,document:{schemaVersion:10}}])
    expect(() => snapshot(invalid)).toThrow();
  const broken = new CloudLedger(async () => ({data:null, error:{code:'network'}}));
  await expect(broken.open()).rejects.toThrow();
  await expect(broken.update(emptyLedger)).rejects.toThrow('first');
});

test('concurrent recurring payments commit once, and linked investments and planning survive validation', async () => {
  const create = database(), a = create(), b = create();
  await a.open();
  await a.update(l => recordInvestmentEvent({ ...l,
    recurringExpenses:[{id:'rent',name:'Rent',amountMinor:50000,category:'Bills',account:'wallet',startMonth:'2026-11',createdAt:at,updatedAt:at}],
    expectedIncomes:[{id:'expected',month:'2026-12',amountMinor:100000,note:'Expected',createdAt:at,updatedAt:at}],
    wishlist:[{id:'goal',name:'GPU',priceMinor:30000,priority:1,createdAt:at,updatedAt:at}],
    investments:[{id:'software',name:'Software',label:'Software',note:'',status:'open',createdAt:at,updatedAt:at}]
  },{investmentId:'software',kind:'cost',amountMinor:2000,note:'License',localTime:'2026-11-01T10:00'}));
  await b.open();
  const pay = (l: Ledger) => recordRecurringPayment(l,'rent','2026-11',{amountMinor:50000,note:'Rent',category:'Bills',account:'wallet',bucket:'life',localTime:'2026-11-10T12:00'});
  const results = await Promise.allSettled([a.update(pay), b.update(pay)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const saved = await a.open();
  expect(saved.entries).toHaveLength(2);
  expect(saved.recurringPayments).toHaveLength(1);
  await expect(a.update(l=>({...l, entries:[]}))).rejects.toThrow();
  expect(await b.open()).toEqual(saved);
});

test('explicit legacy recovery preserves the original v1 database and timestamps', async () => {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const req = indexedDB.open('fintrack',1);
    req.onupgradeneeded = () => req.result.createObjectStore('ledger');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const original = {schemaVersion:1,currency:'EGP',entries:[entry]};
  db.transaction('ledger','readwrite').objectStore('ledger').put(original,'current');
  expect(await readLegacyLedger()).toEqual({...emptyLedger(),entries:[entry]});
  const raw = await new Promise(resolve=>{
    const req = db.transaction('ledger').objectStore('ledger').get('current');
    req.onsuccess = () => resolve(req.result);
  });
  expect(raw).toEqual(original);
  db.close();
});
