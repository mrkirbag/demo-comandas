import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTable, listTables, updateTablePositions } from '@/lib/db/tables';
import { setupTestDatabase, teardownTestDatabase } from '@/test/db';

describe('table layout positions', () => {
  beforeEach(async () => {
    await setupTestDatabase();
  });

  afterEach(() => {
    teardownTestDatabase();
  });

  it('persists pos_x and pos_y for tables in batch', async () => {
    const t1 = await createTable({ number: '1', capacity: 4 });
    const t2 = await createTable({ number: '2', capacity: 2 });

    expect(t1.pos_x).toBeNull();
    expect(t1.pos_y).toBeNull();

    const updated = await updateTablePositions([
      { id: t1.id, pos_x: 32, pos_y: 48 },
      { id: t2.id, pos_x: 192, pos_y: 48 },
    ]);

    expect(updated).toHaveLength(2);
    const saved1 = updated.find((t) => t.id === t1.id);
    const saved2 = updated.find((t) => t.id === t2.id);

    expect(saved1?.pos_x).toBe(32);
    expect(saved1?.pos_y).toBe(48);
    expect(saved2?.pos_x).toBe(192);
    expect(saved2?.pos_y).toBe(48);

    const listed = await listTables();
    expect(listed.find((t) => t.id === t1.id)?.pos_x).toBe(32);
    expect(listed.find((t) => t.id === t2.id)?.pos_y).toBe(48);
  });
});
