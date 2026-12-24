import { describe, expect, it } from 'vitest';
import { Store, duplicate, moveBefore, remove, rotate, shift } from '../src/store';
import type { PageItem } from '../src/types';

const make = (...ids: string[]): PageItem[] =>
  ids.map((id, index) => ({ id, sourceId: 's', index, rotation: 0, marks: [] }));
const ids = (pages: readonly PageItem[]) => pages.map((p) => p.id).join('');

describe('סידור דפים', () => {
  const pages = make('a', 'b', 'c', 'd');

  it('מזיז קבוצת דפים יחד', () => {
    expect(ids(moveBefore(pages, new Set(['a', 'c']), 'd'))).toBe('bacd');
    expect(ids(moveBefore(pages, new Set(['a']), null))).toBe('bcda');
    expect(ids(moveBefore(pages, new Set(['d']), 'a'))).toBe('dabc');
  });

  it('מזיז צעד אחד ועוצר בקצוות', () => {
    expect(ids(shift(pages, new Set(['b', 'c']), 1))).toBe('adbc');
    expect(ids(shift(pages, new Set(['b', 'c']), -1))).toBe('bcad');
    expect(ids(shift(pages, new Set(['a', 'b']), -1))).toBe('abcd');
    expect(ids(shift(pages, new Set(['c', 'd']), 1))).toBe('abcd');
  });

  it('מסובב, מוחק ומשכפל', () => {
    let r = rotate(pages, new Set(['a']));
    for (let i = 0; i < 3; i++) r = rotate(r, new Set(['a']));
    expect(r[0].rotation).toBe(0);
    expect(ids(remove(pages, new Set(['b'])))).toBe('acd');
    const d = duplicate(pages, new Set(['b']));
    expect(d.map((p) => p.index)).toEqual([0, 1, 1, 2, 3]);
    expect(new Set(d.map((p) => p.id)).size).toBe(5);
  });
});

describe('ביטול וביצוע חוזר', () => {
  it('חוזר לכל מצב קודם', () => {
    const s = new Store();
    s.commit(make('a', 'b'));
    s.commit(remove(s.pages, new Set(['a'])));
    s.undo();
    expect(ids(s.pages)).toBe('ab');
    s.redo();
    expect(ids(s.pages)).toBe('b');
    s.undo();
    s.commit(make('x'));
    expect(s.canRedo).toBe(false);
  });

  it('דף שנמחק יוצא מהבחירה', () => {
    const s = new Store();
    s.commit(make('a', 'b'));
    s.select(['a', 'b']);
    s.commit(remove(s.pages, new Set(['a'])));
    expect([...s.selected]).toEqual(['b']);
  });
});
