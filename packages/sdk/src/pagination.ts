export interface Page<T, Cursor> {
  items: T[];
  nextCursor: Cursor | null;
}

/**
 * Walks a cursor-paginated collection until the server reports the last page.
 * The cursor shape is preserved, so string and numeric cursors both work.
 */
export async function* paginate<T, Cursor extends string | number>(
  load: (cursor: Cursor | undefined) => Promise<Page<T, Cursor>>,
): AsyncGenerator<T, void, void> {
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await load(cursor);
    yield* page.items;
    const next = page.nextCursor;
    if (next === null || next === undefined || next === cursor) return;
    cursor = next;
  }
}

/** Collects every item from a cursor-paginated collection. */
export async function collect<T, Cursor extends string | number>(
  load: (cursor: Cursor | undefined) => Promise<Page<T, Cursor>>,
): Promise<T[]> {
  const items: T[] = [];
  for await (const item of paginate(load)) items.push(item);
  return items;
}
