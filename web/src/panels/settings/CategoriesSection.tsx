import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { newId } from '@shared';
import type { Category, TripState } from '@shared';
import { AttrRow, Capsule, IconButton, SectionHeading, Tooltip } from '../../ui/index.ts';
import { eventsInCategory, plural } from './derive.ts';
import { BoundText, Line, useRequired } from './fields.tsx';
import { PaintPicker } from './PaintPicker.tsx';
import { firstUnusedPaint } from './parse.ts';
import { notifyUndoable, setCategories } from '../../store/actions.ts';
import { useCanEdit } from '../../store/live.ts';
import { Swatch } from '../event/bits.tsx';

/** Each category's name and paint. A trip may have none: a block need not have a category. On a trip that may only be looked at, to read. */
export function CategoriesSection({ state }: { state: TripState }) {
  const { categories } = state.trip;
  const canEdit = useCanEdit();
  const addRef = useRef<HTMLButtonElement>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  const add = () => {
    const cat: Category = { id: newId('cat'), name: 'New category', paint: firstUnusedPaint(categories) };
    if (setCategories([...categories, cat], 'Add a category')) setFresh(cat.id);
  };
  const remove = (cat: Category) => {
    const rest = categories.filter((c) => c.id !== cat.id);
    const n = eventsInCategory(state, cat.id);
    if (!setCategories(rest, 'Remove a category')) return;
    notifyUndoable(n ? `Removed ${cat.name}. ${plural(n, 'event')} ${n === 1 ? 'has' : 'have'} no category now.` : `Removed ${cat.name}.`, state, 'Restore a category');
    addRef.current?.focus();
  };

  if (!canEdit) {
    return (
      <>
        <SectionHeading>Categories</SectionHeading>
        {categories.length === 0 && <Line>No categories.</Line>}
        <ul aria-label="Categories">
          {categories.map((cat, i) => (
            <li key={cat.id}>
              <AttrRow
                label={
                  <span className="inline-flex items-center gap-2 text-ink">
                    <Swatch paint={cat.paint} />
                    {cat.name || `Category ${i + 1}`}
                  </span>
                }
                last={i === categories.length - 1}
              >
                <span className="text-[11.5px] text-text-2">{plural(eventsInCategory(state, cat.id), 'event')}</span>
              </AttrRow>
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      <SectionHeading>Categories</SectionHeading>
      <ul aria-label="Categories">
        {categories.map((cat, i) => (
          <CategoryRow
            key={cat.id}
            cat={cat}
            index={i}
            categories={categories}
            used={eventsInCategory(state, cat.id)}
            fresh={fresh === cat.id}
            onRemove={() => remove(cat)}
          />
        ))}
      </ul>
      {categories.length === 0 && <Line>No categories. Blocks are added without one.</Line>}
      <Capsule ref={addRef} className="mt-3" icon={<Plus />} onClick={add}>
        Add a category
      </Capsule>
    </>
  );
}

function CategoryRow({
  cat,
  index,
  categories,
  used,
  fresh,
  onRemove,
}: {
  cat: Category;
  index: number;
  categories: Category[];
  used: number;
  fresh: boolean;
  onRemove: () => void;
}) {
  const name = useRequired();
  const label = cat.name || `Category ${index + 1}`;
  const edit = (patch: Partial<Category>, what: string, field: string) =>
    setCategories(
      categories.map((c) => (c.id === cat.id ? { ...c, ...patch } : c)),
      what,
      `category:${cat.id}:${field}`,
    );
  const removeButton = (
    <IconButton label={`Remove ${label}`} title={used ? undefined : `Remove ${label}`} size={26} onClick={onRemove}>
      <X />
    </IconButton>
  );

  return (
    <li className="rule-dash py-2">
      <div className="flex items-center gap-2">
        <BoundText
          aria-label={`Name of category ${index + 1}`}
          value={cat.name}
          onValue={(v) => edit({ name: v }, 'Rename a category', 'name')}
          {...name.bind}
          autoFocus={fresh}
          onFocus={fresh ? (e) => e.currentTarget.select() : undefined}
          className="w-0 flex-1"
        />
        <span className="w-[4.5em] shrink-0 text-right text-[11.5px] text-text-2 tnum">{plural(used, 'event')}</span>
        {used ? <Tooltip content={`${plural(used, 'event')} will be left with no category.`}>{removeButton}</Tooltip> : removeButton}
      </div>
      {name.blank && (
        <Line tone="error" id={name.errorId}>
          Give the category a name.
        </Line>
      )}
      <PaintPicker label={`Paint for ${label}`} value={cat.paint} onChange={(paint) => edit({ paint }, 'Change a paint', 'paint')} className="mt-1.5 -ml-1.5 lg:-ml-1.5" />
    </li>
  );
}
