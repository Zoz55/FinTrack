import { expect, test } from 'bun:test';
import { configuration, metadata, permitted } from '../server/config';
import { handleMcp } from '../server/mcp';
import { emptyLedger, type Ledger } from '../src/lib/finance';

const config = configuration({ VITE_SUPABASE_URL:'https://example.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_example',
  FINTRACK_ORIGIN:'https://example.org' })!;
const at = '2026-11-30T22:30:00.000Z';
const entry = {id:'1', note:'Sensitive memo', amountMinor:1234, category:'Food', kind:'expense', occurredAt:at, createdAt:at, updatedAt:at};
const ledger = { ...emptyLedger(), entries:[entry, {...entry,id:'2',kind:'income',amountMinor:4000},
  {...entry,id:'3',amountMinor:2000,occurredAt:'2026-11-14T18:00:00.000Z'}] };
const read = async () => ({ revision: 7, document:ledger });
const request = (method: string, params: object, token = '', origin = '') => new Request(config.resource, {
  method:'POST', headers:{accept:'application/json, text/event-stream','content-type':'application/json',
    ...(token ? { authorization:'Bearer '+token } : {}), ...(origin ? {origin} : {})},
  body:JSON.stringify({jsonrpc:'2.0', id:5, method, params})
});
const call = async (name: string, args: object) => {
  const response = await handleMcp(request('tools/call',{name, arguments:args},'a.b.c'), config, read);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return (await response.json() as any).result;
};

test('MCP discovery works without financial access, distinguishes reads from writes', async () => {
  expect(configuration({})).toBeNull();
  expect(metadata(config).resource).toBe('https://example.org/mcp');
  const init = await handleMcp(request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'tests',version:'1'}}),config);
  expect(init.status).toBe(200);
  expect((await init.json() as any).result.serverInfo.name).toBe('fintrack');
  const list = await handleMcp(request('tools/list',{}),config);
  const tools = (await list.json() as any).result.tools;
  expect(tools.filter((t:any)=>t.annotations.readOnlyHint).map((t:any)=>t.name)).toEqual(['get_plan','monthly_cash_flow','spending_insights','list_transactions','investment_results']);
  expect(tools.filter((t:any)=>t.annotations.readOnlyHint===false).map((t:any)=>t.name)).toEqual(['preview_spending','preview_expense_edit','preview_plan_change','confirm_change']);
});

test('OAuth challenge, token boundaries, invalid origins and failed ledger reads', async () => {
  const params = {name:'list_transactions',arguments:{month:'2026-12'}};
  const response = await handleMcp(request('tools/call',params),config);
  expect(response.status).toBe(401);
  expect(response.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');
  expect((await handleMcp(request('tools/call',params,'a.b.c','https://other.example'),config,read)).status).toBe(403);
  expect((await handleMcp(request('tools/call',params,'a.b.c'),config,async()=>null)).status).toBe(401);
  expect((await handleMcp(request('tools/call',params,'a.b.c'),config,async()=>({revision:3,document:{}}))).status).toBe(503);
  const claims = {iss:config.issuer,aud:config.resource,role:'authenticated',sub:'owner',client_id:'chat',fintrack_access:'read',exp:Date.now()/1000+60};
  expect(permitted(claims,config)).toBe(true);
  expect(permitted({...claims,client_id:''},config)).toBe(false);
  for (const change of [{aud:'authenticated'},{client_id:null},{iss:'other'},{exp:1},{fintrack_access:'write'},{sub:''},{is_anonymous:true}])
    expect(permitted({...claims,...change},config)).toBe(false);
});

test('Cairo boundaries, comparisons, bounded transaction results and private notes',async()=>{
  const month = '2026-12';
  const flow = (await call('monthly_cash_flow',{month,months:2})).structuredContent;
  expect(flow.months[1]).toMatchObject({incomeMinor:4000,spendingMinor:1234,netMinor:2766});
  expect(flow.months[0].incomeRecorded).toBe(false);
  expect((await call('spending_insights',{month})).structuredContent).toMatchObject({previousMinor:2000,changeMinor:-766});
  const rows = await call('list_transactions',{month,limit:1});
  expect(rows.structuredContent.transactions).toHaveLength(1);
  expect(rows.structuredContent.transactions[0]).toMatchObject({id:'1',editable:true});
  expect(JSON.stringify(rows)).not.toContain(entry.note);
  expect((await call('list_transactions',{month,includeNotes:true})).structuredContent.transactions[0].note).toBe(entry.note);
  expect((await call('list_transactions',{month,owner_id:'other'})).isError).toBe(true);
  expect((await call('list_transactions',{month,limit:51})).isError).toBe(true);
  expect((await call('monthly_cash_flow',{month:'2026-13'})).isError).toBe(true);
  expect((await call('investment_results',{})).structuredContent.positions).toEqual([]);
});

const ticket = '00000000-0000-4000-a000-000000000005';
const draft = {source:'receipt', currency:'EGP', merchant:'Cafe', category:'Food',
  occurredAt:'2026-12-02T21:15:00+02:00', totalEgp:'105.50',bucket:'life',
  receiptBreakdown:{subtotalEgp:'100',taxEgp:'10',feesEgp:'0',discountEgp:'4.50'}};
function simulated() {
  const writes: any[] = [];
  const invoke = async (name:string,args:object) => {
    const result = await handleMcp(request('tools/call',{name,arguments:args},'a.b.c'),config,read,
      ()=>async(revision,args)=>{
        writes.push({revision,...args});
        return 'draft' in args ? {confirmationId:ticket} : {revision:revision+1,savedId:'one'};
      });
    return (await result.json() as any).result;
  };
  return {writes,invoke};
}
test('receipt total creates one preview, then only explicit approval can commit the ticket',async()=>{
  const {writes,invoke}=simulated();
  const result=await invoke('preview_spending',draft);
  expect(result.structuredContent.confirmationId).toBe(ticket);
  expect(writes[0]).toMatchObject({revision:7,draft:{kind:'expense',account:'wallet',bucket:'life',
    note:'Cafe',amountMinor:10550,occurredAt:'2026-12-02T19:15:00.000Z'}});
  for (const change of [{currency:'USD'},{totalEgp:'105.501'},{totalEgp:'100'},{totalEgp:'-3'},
    {bucket:'savings'},{account:'bad'},{image:'data:no'},{occurredAt:'2026-12-02'},
    {merchant:'Sensitive memo',receiptBreakdown:undefined,occurredAt:at,totalEgp:'12.34'}])
    expect((await invoke('preview_spending',{...draft,...change})).isError).toBe(true);
  for (const change of [{approved:false},{approved:true,amountMinor:200},{approved:true,confirmationId:'bad'}])
    expect((await invoke('confirm_change',{confirmationId:ticket,...change})).isError).toBe(true);
  expect(writes).toHaveLength(1);
  expect((await invoke('confirm_change',{confirmationId:ticket,approved:true})).structuredContent.revision).toBe(8);
  expect(writes[1]).toEqual({revision:7,confirmation:ticket});
});
test('plan preview keeps untouched buckets, exact piastres and prior unallocated amounts visible',async()=>{
  const {writes,invoke}=simulated();
  const month='2026-12';
  const before=(await invoke('get_plan',{month})).structuredContent;
  expect(before.unallocatedPercentBeforeFixed).toBe(10);
  const result=await invoke('preview_plan_change',{month,changes:[{id:'savings',percent:'16.25'},{name:'Gym',fixedEgp:'12.34'}]});
  expect(result.structuredContent.before).toEqual(expect.objectContaining({unallocatedPercentBeforeFixed:10}));
  expect(result.structuredContent.after.overallocatedMinor).toBe(884);
  expect(writes[0].draft).toMatchObject({effectiveMonth:month,revision:1,shares:{life:5500,fun:500,savings:1625,investment:1500}});
  expect(writes[0].draft.allocations.at(-1)).toMatchObject({name:'Gym',amountMinor:1234,share:0});
  for (const changes of [[{id:'life',percent:'100'}],[{id:'life',percent:'10',fixedEgp:'10'}],
    [{id:'unallocated',percent:'1'}],[{id:'fun',remove:true},{id:'fun',percent:'1'}],[{id:'fun',percent:'5'}]])
    expect((await invoke('preview_plan_change',{month,changes})).isError).toBe(true);
  expect(writes).toHaveLength(1);
});

test('expense edit stages a replacement, preserves unchanged values and refuses invalid targets',async()=>{
  const {writes,invoke}=simulated();
  const result=await invoke('preview_expense_edit',{id:'1',totalEgp:'13.34'});
  expect(result.structuredContent.before).toMatchObject({id:'1',totalEgp:'12.34',note:entry.note});
  expect(result.structuredContent.after).toMatchObject({id:'1',totalEgp:'13.34',occurredAt:at,category:entry.category});
  expect(writes[0]).toMatchObject({revision:7,draft:{id:'1',kind:'expense_edit',record:{
    ...entry,amountMinor:1334,updatedAt:expect.any(String)}}});
  expect(ledger.entries[0].amountMinor).toBe(1234);
  for(const args of [{id:'2',totalEgp:'1'},{id:'wrong',totalEgp:'1'},{id:'1',totalEgp:'0'},
    {id:'1',totalEgp:'12.34'},{id:'1',bucket:'savings'},{id:'1',account:'bad'},
    {id:'1',kind:'income'},{id:'1',owner_id:'other'},{id:'1',totalEgp:'-5'}])
    expect((await invoke('preview_expense_edit',args)).isError).toBe(true);
  expect(writes).toHaveLength(1);
  expect((await invoke('confirm_change',{confirmationId:ticket,approved:true})).structuredContent.revision).toBe(8);
  expect(writes[1]).toEqual({revision:7,confirmation:ticket});
});

test('linked cash records are not offered or accepted for standalone expense edits',async()=>{
  const linked:Ledger={...emptyLedger(),entries:[{...entry,kind:'expense',account:'wallet'}],
    recurringExpenses:[{id:'schedule',name:'Rent',amountMinor:1234,category:'Food',account:'wallet',
      startMonth:'2026-12',createdAt:at,updatedAt:at}],
    recurringPayments:[{id:'payment',recurringId:'schedule',month:'2026-12',entryId:'1',createdAt:at,updatedAt:at}]};
  let attempted=0;
  const run=async(name:string,args:object)=>(await (await handleMcp(request('tools/call',{name,arguments:args},'a.b.c'),config,
    async()=>({revision:7,document:linked}),()=>async()=>{attempted++;return {confirmationId:ticket};})).json() as any).result;
  expect((await run('list_transactions',{month:'2026-12'})).structuredContent.transactions[0]).toMatchObject({id:'1',editable:false});
  expect((await run('preview_expense_edit',{id:'1',totalEgp:'13.34'})).isError).toBe(true);
  expect(attempted).toBe(0);
});
