// Pure rules of the class and race progression. No engine access, so Node can test them directly.

/**
 * The grant rows of a progression table that are due at `level` and that the actor does not own yet.
 *
 * `ownedNames` are the names of the items the actor already has. Names are compared without case, and a
 * name is granted at most once even when two rows grant it. Rows above `level`, rows without grants and
 * grants without a name are skipped. Returns `[{ name, itemId, type }]` in table order.
 */
export function dueGrants(progression, level, ownedNames = []) {
  const seen = new Set(Array.from(ownedNames, (name) => String(name ?? '').toLowerCase()));
  const due = [];
  if (!Array.isArray(progression)) return due;
  for (const row of progression) {
    if (!row || !Array.isArray(row.grants) || Number(row.level) > level) continue;
    for (const grant of row.grants) {
      const name = typeof grant?.name === 'string' ? grant.name : '';
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      due.push({ name, itemId: grant.itemId || '', type: grant.type || '' });
    }
  }
  return due;
}
