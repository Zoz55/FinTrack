import type { EntryKind, Ledger } from './finance';

export type SavedCategories = Record<EntryKind, string[]>;
export const defaults: SavedCategories = {
  expense: ['Food & drinks', 'Groceries', 'Bills', 'Rent', 'Transport', 'Shopping', 'Fun',
    'Health', 'Education', 'Subscriptions', 'Travel', 'Personal care', 'Gifts', 'Other'],
  income: ['Salary', 'Freelance', 'Business', 'Bonus', 'Gift', 'Refund', 'Other']
};

export function categoryName(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid category name.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60) throw new Error('Enter a category name up to 60 characters.');
  return name;
}
export const categoryKey = (name: string) => name.trim().replace(/\s+/g, ' ').normalize().toLowerCase();

function uniqueNames(values: string[], exclude: string[] = []) {
  const seen = new Set(exclude.map(categoryKey));
  return values.filter(name => {
    const key = categoryKey(name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Older backups have no saved lists. The original transaction labels stay untouched.
export function validateCategories(raw: unknown): SavedCategories {
  if (raw === undefined) return { expense: [], income: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid saved categories.');
  const read = (kind: EntryKind) => {
    const values = (raw as Record<string, unknown>)[kind];
    if (!Array.isArray(values) || values.length > 100_000) throw new Error('Invalid saved categories.');
    return uniqueNames(values.map(categoryName), defaults[kind]);
  };
  return { expense: read('expense'), income: read('income') };
}

export function categoryOptions(ledger: Ledger, kind: EntryKind) {
  const saved = ledger.savedCategories[kind];
  const previous = ledger.entries.filter(e => e.kind === kind).map(e => e.category);
  if (kind === 'expense') for (const schedule of ledger.recurringExpenses) previous.push(schedule.category);
  return uniqueNames([...defaults[kind], ...saved, ...previous]);
}

export function saveCategory(ledger: Ledger, kind: EntryKind, value: string): Ledger {
  const name = categoryName(value);
  const lists = ledger.savedCategories;
  return { ...ledger, savedCategories: { ...lists, [kind]: uniqueNames([...lists[kind], name], defaults[kind]) } };
}
