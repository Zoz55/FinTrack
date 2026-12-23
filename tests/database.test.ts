import { PGlite } from '@electric-sql/pglite';
import { expect, test } from 'bun:test';
import { emptyLedger } from '../src/lib/finance';

test('Postgres isolates users, rejects stale revisions and limits OAuth to reads', async () => {
  const db = new PGlite();
  const alice = '00000000-0000-4000-a000-000000000001';
  const bob = '00000000-0000-4000-a000-000000000002';
  const chat = '11111111-0000-4000-a000-000000000001';
  const second = '11111111-0000-4000-a000-000000000002';
  const invalid = '11111111-0000-4000-a000-000000000003';
  const resource = 'https://example.org/mcp';
  try {
    // Emulate the Supabase gateway's verified claims and built-in roles.
    await db.exec(`
      create role authenticated;
      create role anon;
      create role supabase_auth_admin;
      create schema auth;
      grant usage on schema auth to authenticated;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${alice}'), ('${bob}');
      create function auth.jwt() returns jsonb language sql as $$
        select current_setting('request.jwt.claims')::jsonb $$;
      create function auth.uid() returns uuid language sql as $$
        select (auth.jwt()->>'sub')::uuid $$;`);
    await db.exec(await Bun.file('supabase/migrations/202612210001_fintrack.sql').text());
    await db.exec(await Bun.file('supabase/migrations/202612210002_chat_changes.sql').text());
    await db.exec(await Bun.file('supabase/migrations/202612220003_chat_client_discovery.sql').text());
    await db.exec(await Bun.file('supabase/migrations/202612220004_mcp_expense_edit.sql').text());
    const discover = async () => (await db.query<{id:string|null}>('select public.fintrack_mcp_client_id() as id')).rows[0].id;
    await db.query('insert into fintrack_private.mcp_config(client_id,resource) values ($1,$2)', [chat,resource]);
    await db.exec(`create table auth.oauth_clients(id uuid primary key, registration_type text, redirect_uris text, deleted_at timestamptz);
      create table auth.oauth_consents(id uuid default gen_random_uuid() primary key, user_id uuid, client_id uuid, revoked_at timestamptz);
      create table auth.oauth_authorizations(authorization_id text, user_id uuid, client_id uuid, status text);
      insert into auth.oauth_clients values
        ('${chat}','manual','https://chatgpt.com/connector/oauth/original',null),
        ('${second}','dynamic','https://chatgpt.com/connector/oauth/other_B-1',null),
        ('${invalid}','dynamic','https://chatgpt.com/connector/oauth/x,https://example.org',null);
      insert into auth.oauth_consents(user_id,client_id) values ('${alice}','${chat}');
`);
    await db.exec(await Bun.file('supabase/migrations/202612240005_account_connections.sql').text());
    const login = (sub: string, extra = {}) =>
      db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub, aud: 'authenticated', ...extra })]);
    const read = async (aud: string | null = null) =>
      (await db.query<{data: unknown}>('select public.fintrack_read($1) as data',[aud])).rows[0].data;
    const save = (version: number) => db.query('select public.fintrack_save($1,$2)', [version,JSON.stringify(emptyLedger())]);
    await db.exec('set role anon');
    await expect(read()).rejects.toThrow();
    await expect(discover()).rejects.toThrow();
    await db.exec('set role authenticated');
    await expect(db.query('select write_key_hash from fintrack_private.mcp_config')).rejects.toThrow();
    expect((await db.query('select client_id from fintrack_private.mcp_config')).rows).toEqual([{client_id:chat}]);
    await login(alice);
    await expect(discover()).resolves.toBe(chat);
    await expect(read()).resolves.toEqual({ revision: 0, document: null });
    await save(0);
    await expect(save(0)).rejects.toThrow('Stale');
    await save(1);
    await expect(save(1)).rejects.toThrow('Stale');
    await expect(read(resource)).rejects.toThrow();
    await login(bob);
    await expect(read()).resolves.toEqual({ revision: 0, document: null });
    await expect(save(2)).rejects.toThrow('Stale');
    await save(0);
    expect((await db.query('select revision from fintrack_private.ledgers')).rows).toEqual([{ revision: 1 }]);
    await login(alice, {client_id: 'other', aud: resource, fintrack_access: 'read'});
    await expect(discover()).rejects.toThrow();
    await expect(read(resource)).rejects.toThrow();
    await expect(save(2)).rejects.toThrow();
    await db.exec('set role supabase_auth_admin');
    const hook = await db.query<{token: {claims: object}}>('select public.fintrack_token_hook($1) as token',
      [JSON.stringify({claims:{sub:alice, aud:'authenticated', client_id:chat}})]);
    await db.exec('set role authenticated');
    await login(alice, hook.rows[0].token.claims);
    await expect(discover()).rejects.toThrow();
    await expect(read(resource)).resolves.toEqual({ revision: 2, document: emptyLedger() });
    await expect(read('https://other.example/mcp')).rejects.toThrow();
    await expect(read()).rejects.toThrow();
    await expect(save(2)).rejects.toThrow();
    expect((await db.query('update fintrack_private.ledgers set revision=5 returning revision')).rows).toEqual([]);
    await expect(db.query('delete from fintrack_private.ledgers')).rejects.toThrow();
    await db.exec("reset role; update fintrack_private.mcp_config set write_key_hash=encode(sha256(convert_to('test','UTF8')),'hex'); set role authenticated;");
    const permissions = (enable: boolean) => db.query('select public.fintrack_mcp_permissions($1)', [enable]);
    const claims = {...hook.rows[0].token.claims, session_id:'session'};
    const at = '2026-12-01T12:00:00.000Z';
    const expense = {id:'one', kind:'expense', amountMinor:1234, occurredAt:at,createdAt:at,updatedAt:at,category:'Food',note:'Lunch',account:'wallet'};
    const change = async (draft: unknown, id: string | null = null, key='test', revision=2) =>
      (await db.query<{result: {confirmationId:string; savedId:string}}>('select public.fintrack_mcp_change($1,$2,$3,$4) as result',
        [key,revision,draft ? JSON.stringify(draft) : null,id])).rows[0].result;
    await login(alice, claims);
    await expect(permissions(true)).rejects.toThrow();
    await expect(change(expense)).rejects.toThrow();
    await login(alice);
    await permissions(true);
    await expect(change(expense)).rejects.toThrow();
    await login(alice, claims);
    await expect(change(expense,null,'incorrect')).rejects.toThrow();
    await expect(change({...expense, kind:'income'})).rejects.toThrow();
    await expect(change({...expense, amountMinor:12.5})).rejects.toThrow();
    const first = await change(expense);
    const preview = await change(expense);
    await expect(change(null,first.confirmationId)).rejects.toThrow();
    await expect(change(expense,preview.confirmationId)).rejects.toThrow();
    await login(alice,{...claims,session_id:'other'});
    await expect(change(null,preview.confirmationId)).rejects.toThrow();
    await login(alice,claims);
    expect((await change(null,preview.confirmationId)).savedId).toBe('one');
    await expect(change(null,preview.confirmationId,'test',3)).rejects.toThrow();
    await expect(read(resource)).resolves.toEqual({revision:3,document:{...emptyLedger(),entries:[expense]}});
    const replacement = {...expense,amountMinor:1334,updatedAt:'2026-12-02T12:00:00.000Z'};
    const correction = {kind:'expense_edit',id:'one',record:replacement};
    const invalids = [
      {...correction,id:'missing'},
      {...correction,record:{...replacement,id:'new'}},
      {...correction,record:{...replacement,kind:'income'}},
      {...correction,record:{...replacement,createdAt:'2026-12-02T12:00:00.000Z'}},
      {...correction,record:{...replacement,amountMinor:0}}
    ];
    for (const invalid of invalids) await expect(change(invalid,null,'test',3)).rejects.toThrow();
    const edited = await change(correction,null,'test',3);
    await expect(read(resource)).resolves.toEqual({revision:3,document:{...emptyLedger(),entries:[expense]}});
    await login(alice,{...claims,session_id:'different'});
    await expect(change(null,edited.confirmationId,'test',3)).rejects.toThrow();
    await login(bob,{...claims,sub:bob});
    await expect(change(null,edited.confirmationId,'test',1)).rejects.toThrow();
    await login(alice,claims);
    expect((await change(null,edited.confirmationId,'test',3)).savedId).toBe('one');
    await expect(read(resource)).resolves.toEqual({revision:4,document:{...emptyLedger(),entries:[replacement]}});
    await expect(change(null,edited.confirmationId,'test',4)).rejects.toThrow();
    const stale = await change({...correction,record:{...replacement,amountMinor:2000}},null,'test',4);
    await login(alice);
    await save(4);
    await login(alice,claims);
    await expect(change(null,stale.confirmationId,'test',5)).rejects.toThrow();
    await login(alice);
    await permissions(false);
    await login(alice,claims);
    await expect(change(expense,null,'test',5)).rejects.toThrow();
    const pair = async (id: string|null) => (await db.query<{id:string}>(
      "select public.fintrack_connect_chatgpt('approved-request',$1) as id",[id])).rows[0].id;
    await expect(pair(second)).rejects.toThrow();
    await login(bob);
    expect(await discover()).toBeNull();
    await expect(pair(second)).rejects.toThrow();
    await expect(permissions(true)).rejects.toThrow();
    await db.exec(`reset role;
      insert into auth.oauth_consents(user_id,client_id) values
        ('${bob}','${invalid}'),('${bob}','${second}'),('${bob}','${chat}'),('${alice}','${second}');
      insert into auth.oauth_authorizations values ('approved-request','${bob}','${second}','approved');
      set role authenticated;`);
    await expect(pair(invalid)).rejects.toThrow();
    await expect(pair(chat)).rejects.toThrow();
    expect(await pair(null)).toBe(second);
    expect(await pair(second)).toBe(second);
    expect(await discover()).toBe(second);
    await login(alice);
    await expect(pair(second)).rejects.toThrow();
    expect(await discover()).toBe(chat);
    await db.exec('set role supabase_auth_admin');
    const issue = async (sub:string, client_id:string) => (await db.query<{token:{claims:object}}>(
      'select public.fintrack_token_hook($1) as token', [JSON.stringify({claims:{sub,aud:'authenticated',client_id}})])).rows[0].token.claims;
    await expect(issue(alice,second)).rejects.toThrow();
    await expect(issue(bob,chat)).rejects.toThrow();
    const bobClaims = {...await issue(bob,second),session_id:'bob-session'};
    await db.exec('set role authenticated');
    await login(bob,{...claims,sub:bob});
    await expect(read(resource)).rejects.toThrow();
    await login(bob,bobClaims);
    expect(await read(resource)).toEqual({revision:1,document:emptyLedger()});
    await expect(change(expense,null,'test',1)).rejects.toThrow();
    await expect(pair(second)).rejects.toThrow();
    await login(bob);
    await permissions(true);
    await login(bob,bobClaims);
    const bobTicket = await change(expense,null,'test',1);
    expect((await change(null,bobTicket.confirmationId,'test',1)).savedId).toBe('one');
    const pending = await change({...expense,id:'two'},null,'test',2);
    await db.exec(`reset role; update auth.oauth_consents set revoked_at=now() where user_id='${bob}' and client_id='${second}'; set role authenticated;`);
    await expect(read(resource)).rejects.toThrow();
    await expect(change(null,pending.confirmationId,'test',2)).rejects.toThrow();
    expect((await db.query('select * from fintrack_private.ledgers')).rows).toHaveLength(0);
    await login(alice,claims);
    expect(await read(resource)).toEqual({revision:5,document:emptyLedger()});
    await login(bob);
    expect(await discover()).toBeNull();
    await db.exec(`reset role; insert into auth.oauth_consents(user_id,client_id) values ('${bob}','${second}'); set role authenticated;`);
    expect(await pair(second)).toBe(second);
    await login(bob,bobClaims);
    await expect(change(null,pending.confirmationId,'test',2)).rejects.toThrow();

  } finally { await db.close(); }
}, 30000);
