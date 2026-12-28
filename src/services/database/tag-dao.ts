import type { Tag } from '@/types';
import { getDatabase } from './index';

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

interface TagRow {
  id: string;
  name: string;
  color: string | null;
  created_at: number;
}

function mapTagRow(row: TagRow): Tag {
  return {
    id: row.id,
    name: row.name,
    color: row.color || undefined,
    createdAt: row.created_at,
  };
}

export async function getAllTags(): Promise<Tag[]> {
  const db = getDatabase();
  const rows = await db.getAllAsync<TagRow>('SELECT * FROM tags ORDER BY name ASC');
  return rows.map(mapTagRow);
}

export async function getOrCreateTag(name: string, color?: string): Promise<Tag> {
  const db = getDatabase();
  const cleanName = name.trim().toLowerCase().replace(/^#/, '');
  if (!cleanName) throw new Error('Tag name cannot be empty');

  const existing = await db.getFirstAsync<TagRow>('SELECT * FROM tags WHERE LOWER(name) = ?', [cleanName]);
  if (existing) {
    return mapTagRow(existing);
  }

  const id = generateId();
  const now = Math.floor(Date.now() / 1000);
  await db.runAsync(
    'INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)',
    [id, cleanName, color || null, now]
  );

  return {
    id,
    name: cleanName,
    color,
    createdAt: now,
  };
}

export async function setTransactionTags(transactionId: string, tagNames: string[]): Promise<void> {
  const db = getDatabase();
  const validNames = (tagNames ?? [])
    .map((n) => n.trim().toLowerCase().replace(/^#/, ''))
    .filter((n) => n.length > 0);
  const resolvedTags: Tag[] = [];
  for (const name of new Set(validNames)) {
    resolvedTags.push(await getOrCreateTag(name));
  }

  const replace = async () => {
    await db.runAsync('DELETE FROM transaction_tags WHERE transaction_id = ?', [transactionId]);
    for (const tag of resolvedTags) {
      await db.runAsync(
        'INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)',
        [transactionId, tag.id]
      );
    }
  };

  if (typeof db.withTransactionAsync === 'function') {
    await db.withTransactionAsync(replace);
  } else {
    await replace();
  }
}

export async function getTagsForTransaction(transactionId: string): Promise<string[]> {
  const db = getDatabase();
  const rows = await db.getAllAsync<{ name: string }>(
    `SELECT t.name 
     FROM tags t
     JOIN transaction_tags tt ON t.id = tt.tag_id
     WHERE tt.transaction_id = ?
     ORDER BY t.name ASC`,
    [transactionId]
  );
  return rows.map((r) => r.name);
}

function buildTagsMap(rows: { transaction_id: string; name: string }[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const row of rows) {
    if (!map[row.transaction_id]) {
      map[row.transaction_id] = [];
    }
    map[row.transaction_id].push(row.name);
  }
  return map;
}

export async function getAllTransactionTagsMap(): Promise<Record<string, string[]>> {
  const db = getDatabase();
  const rows = await db.getAllAsync<{ transaction_id: string; name: string }>(
    `SELECT tt.transaction_id, t.name
     FROM transaction_tags tt
     JOIN tags t ON tt.tag_id = t.id
     ORDER BY t.name ASC`
  );
  return buildTagsMap(rows);
}

export async function getTransactionTagsMapForIds(
  transactionIds: string[]
): Promise<Record<string, string[]>> {
  if (transactionIds.length === 0) return {};
  if (transactionIds.length > 500) {
    return getAllTransactionTagsMap();
  }
  const db = getDatabase();
  const placeholders = transactionIds.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ transaction_id: string; name: string }>(
    `SELECT tt.transaction_id, t.name
     FROM transaction_tags tt
     JOIN tags t ON tt.tag_id = t.id
     WHERE tt.transaction_id IN (${placeholders})
     ORDER BY t.name ASC`,
    transactionIds
  );
  return buildTagsMap(rows);
}
