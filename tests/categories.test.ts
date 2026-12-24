import { expect, test } from 'bun:test';
import { categoryOptions, saveCategory } from '../src/lib/categories';
import { emptyLedger, mergeLedgers, validateLedger } from '../src/lib/finance';
import { CloudLedger, type Snapshot } from '../src/lib/storage';

test('saved categories survive a new cloud session without any transaction', async () => {
  let state: Snapshot | null = null;
  const open = () => new CloudLedger(async (rpc, args) => {
    if (rpc === 'fintrack_read') return { data: state ?? { revision: 0, document: null }, error: null };
    const revision = (state?.revision ?? 0) + 1;
    state = { revision, document: structuredClone(args.next_document as Snapshot['document']) };
    return { data: revision, error: null };
  });
  const session = open();
  await session.open();
  await session.update(l => saveCategory(l, 'expense', '  Pet   care '));
  await session.update(l => saveCategory(l, 'income', 'Consulting'));
  const loaded = await open().open();
  expect(loaded.entries).toEqual([]);
  expect(loaded.savedCategories).toEqual({ expense: ['Pet care'], income: ['Consulting'] });
  expect(categoryOptions(loaded, 'expense')).toContain('Pet care');
  expect(categoryOptions(loaded, 'income')).not.toContain('Pet care');
  expect(categoryOptions(emptyLedger(), 'expense')).not.toContain('Pet care');
});

test('previous spending and monthly categories stay available without modifying history', () => {
  const {savedCategories, ...old} = emptyLedger();
  const stamp = '2026-12-01T00:00:00.000Z';
  const row = {id: 'one', createdAt: stamp, updatedAt: stamp, amountMinor: 900, account: 'wallet'};
  const ledger = validateLedger({...old,
    entries: [{...row, category: 'bills', note:'Water', kind:'expense', occurredAt:stamp},
      {...row, id:'two', category:'Parking',note:'City',kind:'expense',occurredAt:stamp}],
    recurringExpenses: [{...row, id:'three', category:'Insurance', name:'Home',startMonth:'2026-12'}]});
  const choices = categoryOptions(ledger, 'expense');
  expect(ledger.savedCategories).toEqual(savedCategories);
  expect(choices).toContain('Parking');
  expect(choices).toContain('Insurance');
  expect(choices.filter(s=>s.toLowerCase()==='bills')).toEqual(['Bills']);
  expect(ledger.entries[0].category).toBe('bills');
  expect(categoryOptions(ledger,'income')).not.toContain('Insurance');
});

test('backup roundtrip and merge retain custom names without case or spacing duplicates', () => {
  const a = saveCategory(emptyLedger(),'expense','Pet care');
  const b = saveCategory(saveCategory(emptyLedger(),'expense','PET   CARE'),'income','Tutoring');
  const restored = validateLedger(JSON.parse(JSON.stringify(a)));
  const merged = mergeLedgers(restored,b);
  expect(merged.savedCategories).toEqual({expense:['Pet care'],income:['Tutoring']});
  expect(mergeLedgers(merged,b)).toEqual(merged);
  expect(saveCategory(merged,'expense','Food & DRINKS')).toEqual(merged);
  expect(saveCategory(merged,'expense','pet care')).toEqual(merged);
});

test('invalid category names cannot enter from the picker or a backup', () => {
  for (const name of ['  ', 'x'.repeat(61)]) expect(()=>saveCategory(emptyLedger(),'income',name)).toThrow();
  for (const expense of [null, 'Bad', [null], ['  '], ['x'.repeat(61)]])
    expect(()=>validateLedger({...emptyLedger(),savedCategories:{expense,income:[]}})).toThrow();
});
