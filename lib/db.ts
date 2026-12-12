import 'server-only';
import { db } from './db-pool';
export { db };

export async function queryPageWithTotal<Item extends { id: string }>({ filteredFrom, pageSql, orderBy, values }: {
  filteredFrom: string;
  pageSql: string;
  orderBy: string;
  values: unknown[];
}) {
  // The count and rows share a statement snapshot. The left join retains the count on an empty page.
  const { rows } = await db.query<{ total_count: number } & (Item | { id: null })>(`
    SELECT counted.total_count, listed.*
    FROM (SELECT count(*)::int AS total_count FROM ${filteredFrom}) counted
    LEFT JOIN (${pageSql}) listed ON true
    ORDER BY ${orderBy}`, values);
  const total = rows[0].total_count;
  const items: Item[] = [];
  for (const row of rows) {
    if (row.id === null) continue;
    const item: Item & { total_count?: number } = row;
    delete item.total_count;
    items.push(item);
  }
  return { items, total };
}
