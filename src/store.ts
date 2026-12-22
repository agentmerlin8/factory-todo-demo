/**
 * store.ts — the ONLY module that touches localStorage (design §3).
 *
 * SKEL-1 scaffold: types + persistence helpers + subscription seam.
 * Story TOD-1 adds the first real operations; each story extends this
 * module. No story reads/writes localStorage directly.
 */

export interface Task {
  id: string;
  title: string;
  completed: boolean;
  createdAt: number;
  /**
   * CAT-1: OPTIONAL, and ABSENT on legacy/unassigned tasks — never
   * materialized as null (the legacy 4-field shape is load-bearing for the
   * pre-existing store tests). An id that is not in the category store
   * renders as Uncategorized; it is never a crash.
   */
  categoryId?: string | null;
}

/**
 * CAT-1: a user-defined category. Uncategorized is NOT a stored row — it is
 * the fixed fallback group (`UNCATEGORIZED_ID`/`UNCATEGORIZED_NAME`), so it
 * can never be removed or renamed.
 */
export interface Category {
  id: string;
  name: string;
}

export type Filter = "all" | "active" | "completed";

const STORAGE_KEY = "todo-demo:tasks";
const FILTER_KEY = "todo-demo:filter";
const CATEGORY_KEY = "todo-demo:categories";

export const UNCATEGORIZED_ID = "uncategorized";
export const UNCATEGORIZED_NAME = "Uncategorized";

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of listeners) fn();
}

/**
 * Runtime guard for one stored entry. Storage is an UNTRUSTED boundary: the
 * JSON may be written by an older version, another tab, or a user with
 * devtools. `Array.isArray` alone lets `[null]` or `[{}]` reach the render
 * and throw during mount, so every field is validated here, once.
 */
export function isTask(value: unknown): value is Task {
  if (typeof value !== "object" || value === null) return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === "string" &&
    t.id.length > 0 &&
    typeof t.title === "string" &&
    typeof t.completed === "boolean" &&
    typeof t.createdAt === "number" &&
    Number.isFinite(t.createdAt)
  );
}

/**
 * Strict read for MUTATION paths: storage-access errors propagate so the
 * caller can surface them (round-2 finding: a read failure during toggle
 * was swallowed into "unknown id" and the UI stayed silent). Corrupt JSON
 * and malformed entries are still tolerated — that is data validation,
 * not an access failure.
 */
function readTasksStrict(): Task[] {
  const raw = localStorage.getItem(STORAGE_KEY); // throws on access failure
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const tasks: Task[] = [];
  for (const entry of parsed) {
    if (!isTask(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    tasks.push(entry);
  }
  return tasks;
}

export function loadTasks(): Task[] {
  try {
    return readTasksStrict();
  } catch {
    // Tolerant load for initial rendering: an unreadable store renders the
    // empty state instead of crashing the mount (TOD-2 AC5).
    return [];
  }
}

export function saveTasks(tasks: Task[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  emit();
}

/**
 * TOD-2 — newest-first ordering. Pure: returns a new array, never mutates
 * the input (loadTasks hands out fresh arrays, but callers may hold their
 * own). Array.prototype.sort is stable (ES2019+), so tasks sharing a
 * createdAt keep their stored order — no secondary tiebreaker needed.
 */
export function sortNewestFirst(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Append records with the read and the write in ONE synchronous step.
 *
 * A caller that reads, does work, then writes always has a window where
 * another tab can commit; merging BEFORE the write does not close it (the
 * window is between the merge-read and setItem). Here the current state is
 * read immediately before setItem with nothing in between, so a concurrent
 * commit is either already visible (and preserved) or lands after ours.
 *
 * localStorage has no compare-and-swap, so this narrows the window to the
 * minimum the platform allows rather than eliminating it. Cross-tab
 * atomicity would need the Web Locks API; that is a deliberate follow-up,
 * not something this function claims to provide.
 */
export function appendTasks(incoming: Task[]): Task[] {
  // Strict read: an ACCESS failure must propagate (CAT-1 extends addTask to
  // the mutation contract) — a tolerant read here would treat the store as
  // empty and the following setItem would clobber every existing task.
  const current = readTasksStrict();
  const byId = new Map(current.map((t) => [t.id, t]));
  for (const t of incoming) {
    if (!byId.has(t.id)) byId.set(t.id, t);
  }
  const merged = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  emit();
  return merged;
}

export function loadFilter(): Filter {
  // N3 carry-forward (TOD-2 review): a throwing getItem must not crash the
  // mount. Tolerant load mirrors loadTasks — an unreadable filter falls back
  // to "all" (TOD-5 AC5) instead of propagating.
  try {
    const raw = localStorage.getItem(FILTER_KEY);
    return raw === "active" || raw === "completed" ? raw : "all";
  } catch {
    return "all";
  }
}

export function saveFilter(filter: Filter): void {
  localStorage.setItem(FILTER_KEY, filter);
  emit();
}

/**
 * TOD-5 — pure view filter over tasks + selection. Returns a NEW array and
 * never mutates the input or the store (AC4: switching filters writes no
 * task data). "all" is the identity subset; active/completed partition by
 * the completed flag.
 */
export function filterTasks(tasks: Task[], filter: Filter): Task[] {
  if (filter === "active") return tasks.filter((t) => !t.completed);
  if (filter === "completed") return tasks.filter((t) => t.completed);
  return [...tasks];
}

/* ── CAT-1: categories — same boundary discipline as tasks: validate every
   field, dedupe by id, tolerant read for rendering, strict read for
   mutations. Uncategorized is a fixed fallback, never a stored row. */

function hasCategoryName(categories: Category[], name: string): boolean {
  return categories.some((c) => c.name.toLowerCase() === name.toLowerCase());
}

/**
 * The fixed fallback group's name is RESERVED (CAT-1 AC1). A user row with
 * that name in any casing would render a second group indistinguishable from
 * the fixed one — and, being a normal row, could be removed, which amounts
 * to removing Uncategorized. Compared trimmed and case-insensitively.
 */
function isReservedCategoryName(name: string): boolean {
  return name.trim().toLowerCase() === UNCATEGORIZED_NAME.toLowerCase();
}

/** Runtime guard for one stored category (see isTask for the rationale). */
export function isCategory(value: unknown): value is Category {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.id === "string" &&
    c.id.length > 0 &&
    typeof c.name === "string" &&
    c.name.trim().length > 0
  );
}

function readCategoriesStrict(): Category[] {
  const raw = localStorage.getItem(CATEGORY_KEY); // throws on access failure
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const categories: Category[] = [];
  for (const entry of parsed) {
    if (!isCategory(entry) || ids.has(entry.id)) continue;
    const name = entry.name.trim();
    // AC1 reservation: a stored row named "Uncategorized" (any casing) is
    // invalid at the boundary — it would render a second, removable group
    // indistinguishable from the fixed fallback. Dropping it orphans its
    // assignments, which fall back to the fixed group by construction (AC6).
    if (isReservedCategoryName(name)) continue;
    const key = name.toLowerCase();
    if (names.has(key)) continue; // AC6: never render two "errands"
    ids.add(entry.id);
    names.add(key);
    categories.push({ id: entry.id, name });
  }
  return categories;
}

export function loadCategories(): Category[] {
  try {
    return readCategoriesStrict();
  } catch {
    return []; // tolerant load for rendering only (mirrors loadTasks)
  }
}

export type AddCategoryResult =
  | { ok: true; category: Category; categories: Category[] }
  | { ok: false; reason: "empty" | "duplicate" };

export function addCategory(name: string): AddCategoryResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  // Reserved-name check before anything is written (AC1): "Uncategorized"
  // is the fixed fallback, not a user row. Same "duplicate" reason, so the
  // existing "That category already exists." feedback covers it.
  if (isReservedCategoryName(trimmed) || hasCategoryName(readCategoriesStrict(), trimmed)) {
    return { ok: false, reason: "duplicate" };
  }
  const category: Category = { id: newId(), name: trimmed };
  // Write-boundary re-read: another tab may have added the same name (or
  // other categories) since the check above; the commit is the authority.
  // The reserved-name test is repeated here on purpose: the fresh list is
  // sanitized, so a reserved row a concurrent tab commits is already gone
  // from it — the boundary decision must not depend on that sanitized view.
  const fresh = readCategoriesStrict();
  if (isReservedCategoryName(trimmed) || hasCategoryName(fresh, trimmed)) {
    return { ok: false, reason: "duplicate" };
  }
  const committed = [...new Map([...fresh, category].map((c) => [c.id, c])).values()];
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(committed));
  emit();
  return { ok: true, category, categories: committed };
}

export interface RemoveCategoryResult {
  category: Category;
  categories: Category[];
  tasks: Task[];
  /** How many tasks this removal moved to Uncategorized (for the announcement). */
  moved: number;
}

/** Copy without the optional field: absent, never null (legacy shape rule). */
function withoutCategory(task: Task): Task {
  const { categoryId: _omitted, ...rest } = task;
  return rest;
}

/**
 * Remove a category and move its tasks to Uncategorized — a TWO-STORE write.
 * Tasks go first: a failed task write leaves both stores untouched, and a
 * failed category write leaves only an empty, retryable category — never a
 * lost task (orphans render as Uncategorized, AC2/AC6). Each write re-reads
 * at its own boundary and merges by id, so concurrent commits survive.
 */
export function removeCategory(id: string): RemoveCategoryResult | null {
  const category = readCategoriesStrict().find((c) => c.id === id);
  if (!category) return null;
  let moved = 0;
  const committedTasks = readTasksStrict().map((t) => {
    if (t.categoryId !== id) return t;
    moved += 1;
    return withoutCategory(t);
  });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committedTasks));
  const committedCategories = readCategoriesStrict().filter((c) => c.id !== id);
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(committedCategories));
  emit();
  return { category, categories: committedCategories, tasks: committedTasks, moved };
}

export interface SetTaskCategoryResult {
  task: Task;
  tasks: Task[];
}

/**
 * Assign (or clear, with null) one task's category. Unknown task ids and
 * unknown category ids are no-ops (null, no write, no notification) — the
 * latter keeps a deliberately stale reference out of the store, while an
 * EXISTING stale reference still renders as Uncategorized. Same write
 * boundary as toggleTask: strict read, re-read + merge by id, committed
 * snapshot returned.
 */
export function setTaskCategory(
  taskId: string,
  categoryId: string | null,
): SetTaskCategoryResult | null {
  if (categoryId !== null) {
    const categories = readCategoriesStrict();
    if (!categories.some((c) => c.id === categoryId)) return null;
  }
  if (!readTasksStrict().some((t) => t.id === taskId)) return null;
  const fresh = readTasksStrict();
  const base = fresh.find((t) => t.id === taskId);
  if (!base) return null; // removed by another tab between reads
  const updated: Task =
    categoryId === null ? withoutCategory(base) : { ...base, categoryId };
  const byId = new Map(fresh.map((t) => [t.id, t]));
  byId.set(taskId, updated);
  const committed = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task: updated, tasks: committed };
}

export interface TaskGroup {
  id: string;
  name: string;
  tasks: Task[];
}

/**
 * CAT-1 grouping — PURE over tasks + categories + filter. User categories
 * alphabetical (localeCompare), Uncategorized last, newest-first inside each
 * group, empty groups hidden; a group's length IS the count visible under the
 * active filter (TOD-5 filtered-count contract). Tasks without a category,
 * with a null/non-string categoryId, or pointing at an absent category fall
 * into Uncategorized.
 */
export function groupTasks(
  tasks: Task[],
  categories: Category[],
  filter: Filter,
): TaskGroup[] {
  const known = new Set(categories.map((c) => c.id));
  const buckets = new Map<string, Task[]>();
  // filterTasks copies, sortNewestFirst copies again and is stable, so
  // pushing in this order makes every bucket newest-first for free.
  for (const t of sortNewestFirst(filterTasks(tasks, filter))) {
    const bucketId =
      typeof t.categoryId === "string" && known.has(t.categoryId)
        ? t.categoryId
        : UNCATEGORIZED_ID;
    const bucket = buckets.get(bucketId);
    if (bucket) bucket.push(t);
    else buckets.set(bucketId, [t]);
  }
  const order = [...categories].sort((a, b) => a.name.localeCompare(b.name));
  order.push({ id: UNCATEGORIZED_ID, name: UNCATEGORIZED_NAME });
  const groups: TaskGroup[] = [];
  const emitted = new Set<string>();
  for (const entry of order) {
    const bucket = buckets.get(entry.id);
    if (emitted.has(entry.id) || !bucket || bucket.length === 0) continue;
    emitted.add(entry.id);
    groups.push({ id: entry.id, name: entry.name, tasks: bucket });
  }
  return groups;
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * TOD-1 — add a task. Trims the title; empty/whitespace-only titles are
 * rejected (returns null, store untouched, no notification). Persistence
 * and notification go through the same seam every later story extends.
 * Returns the created task so callers can update their view immediately.
 */
/**
 * Append a task without clobbering a concurrent writer.
 *
 * localStorage has no compare-and-swap, so a plain read-modify-write loses
 * updates when two tabs interleave (both read the same list, both write, the
 * second erases the first). We cannot make the pair atomic, but we can make
 * the WRITE a merge: re-read immediately before persisting and union by id.
 * That narrows the window to a single synchronous read+write and, crucially,
 * never drops a record another tab already committed.
 */
export interface AddTaskResult {
  task: Task;
  /** The exact list committed by this write; callers render from THIS. */
  tasks: Task[];
}

/**
 * CAT-1 — add a task with an OPTIONAL category. Trims the title; empty or
 * whitespace-only titles are rejected (null, store untouched, no emit). A
 * category id absent from the category store is sanitized away rather than
 * stored as a dangling reference. Returns the COMMITTED snapshot so callers
 * never need a fallible post-write readback.
 */
export function addTaskWithSnapshot(
  title: string,
  categoryId?: string | null,
): AddTaskResult | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const assigned =
    typeof categoryId === "string" &&
    categoryId.length > 0 &&
    readCategoriesStrict().some((c) => c.id === categoryId)
      ? categoryId
      : null;
  const task: Task = {
    id: newId(),
    title: trimmed,
    completed: false,
    createdAt: Date.now(),
    // Absent, never null: the legacy 4-field shape is asserted byte-for-byte.
    ...(assigned ? { categoryId: assigned } : {}),
  };
  return { task, tasks: appendTasks([task]) };
}

/** Pinned public shape (existing callers/tests): the created task or null. */
export function addTask(title: string, categoryId?: string | null): Task | null {
  return addTaskWithSnapshot(title, categoryId)?.task ?? null;
}

/**
 * TOD-3 — flip one task's `completed` flag. Same merge discipline as
 * appendTasks: re-read immediately before the write and union by id, so a
 * task another tab committed is never dropped. Our toggle is applied to
 * the FRESH copy (last-writer-wins for the flag itself — localStorage has
 * no compare-and-swap; the window is narrowed, not eliminated). Returns
 * the updated task, or null when the id is unknown (no write, no
 * notification). A storage failure propagates BEFORE emit and before any
 * caller can render the new state — nothing unsaved is ever announced
 * (TOD-3 AC5).
 */
export interface ToggleResult {
  task: Task;
  /** The exact list committed by this write. Callers render from THIS
   * snapshot — a post-write readback is a fresh fallible I/O that can fail
   * after a successful save and wipe the visible list (round-3 finding). */
  tasks: Task[];
}

export function toggleTask(id: string): ToggleResult | null {
  const current = readTasksStrict();
  if (!current.some((t) => t.id === id)) return null;
  // Re-read + merge immediately before setItem (see appendTasks). A plain
  // array overwrite here would drop a concurrent tab's committed task —
  // mutation-proven in the round-1 review probe.
  const fresh = readTasksStrict();
  const byId = new Map(fresh.map((t) => [t.id, t]));
  const base = byId.get(id);
  if (!base) return null; // removed by another tab between reads
  const toggled: Task = { ...base, completed: !base.completed };
  byId.set(id, toggled);
  const committed = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task: toggled, tasks: committed };
}

/**
 * TOD-4 — remove one task by id. Same write-boundary discipline as
 * toggleTask: strict read for the existence check (access errors
 * propagate), re-read immediately before setItem so a concurrent tab's
 * committed task survives, and the COMMITTED snapshot is returned for
 * rendering — no post-write readback. Returns null when the id is unknown
 * (no write, no notification). A storage failure propagates BEFORE emit,
 * so the task is never gone from the UI while still in the store, or vice
 * versa (AC5).
 */
export interface DeleteResult {
  task: Task;
  /** The exact list committed by this write; callers render from THIS. */
  tasks: Task[];
}

export function deleteTask(id: string): DeleteResult | null {
  const current = readTasksStrict();
  if (!current.some((t) => t.id === id)) return null;
  const fresh = readTasksStrict();
  const removed = fresh.find((t) => t.id === id);
  if (!removed) return null; // removed by another tab between reads
  const committed = fresh.filter((t) => t.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task: removed, tasks: committed };
}
