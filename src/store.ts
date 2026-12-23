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
  /** Optional single category assignment. ABSENT on legacy/unassigned
   * tasks — never materialized as null. */
  categoryId?: string | null;
}

export interface Category {
  id: string;
  name: string;
}

/** Fixed fallback group — never a stored row. */
export const UNCATEGORIZED_NAME = "Uncategorized";

export interface TaskGroup {
  /** Stable React key (prefixed so a stored id can never collide). */
  key: string;
  /** Category id, or null for the fixed Uncategorized group. */
  categoryId: string | null;
  name: string;
  tasks: Task[];
  /** Number of tasks VISIBLE in this group under the active filter. */
  count: number;
}

export type Filter = "all" | "active" | "completed";

const STORAGE_KEY = "todo-demo:tasks";
const CATEGORIES_KEY = "todo-demo:categories";
const FILTER_KEY = "todo-demo:filter";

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
  const current = loadTasks();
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
  /** The exact list committed by this write. Callers render from THIS
   * snapshot — no post-write readback. */
  tasks: Task[];
}

/**
 * CAT-1 — extended addTask. Same strict-read + write-boundary merge
 * discipline as toggleTask/deleteTask; returns the COMMITTED snapshot so
 * the UI never depends on a post-write readback. `categoryId` is optional:
 * absent (not null) on tasks that have no category, keeping legacy
 * 4-field task records byte-identical.
 */
export function addTaskWithSnapshot(
  title: string,
  categoryId: string | null = null,
): AddTaskResult | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const task: Task = {
    id: newId(),
    title: trimmed,
    completed: false,
    createdAt: Date.now(),
  };
  if (typeof categoryId === "string" && categoryId.length > 0) {
    task.categoryId = categoryId;
  }
  const current = readTasksStrict(); // strict: access errors propagate
  const byId = new Map(current.map((t) => [t.id, t]));
  if (!byId.has(task.id)) byId.set(task.id, task);
  const committed = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task, tasks: committed };
}

export function addTask(
  title: string,
  categoryId: string | null = null,
): Task | null {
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

/**
 * CAT-1 — category store. Same boundary discipline as tasks: every field is
 * validated once at the storage boundary, duplicate ids and case-insensitive
 * duplicate names are dropped (first wins), names are trimmed, and render
 * reads are tolerant while mutation reads propagate access errors.
 */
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
  const raw = localStorage.getItem(CATEGORIES_KEY); // throws on access failure
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const categories: Category[] = [];
  for (const entry of parsed) {
    if (!isCategory(entry)) continue;
    const name = entry.name.trim();
    const nameKey = name.toLowerCase();
    if (seenIds.has(entry.id) || seenNames.has(nameKey)) continue;
    seenIds.add(entry.id);
    seenNames.add(nameKey);
    categories.push({ id: entry.id, name });
  }
  return categories;
}

export function loadCategories(): Category[] {
  try {
    return readCategoriesStrict();
  } catch {
    // Tolerant render read: an unreadable category store renders as no user
    // categories (every task falls back to Uncategorized) instead of
    // crashing the mount.
    return [];
  }
}

export interface AddCategoryResult {
  category: Category;
  /** The committed category list; render from THIS snapshot. */
  categories: Category[];
}

export function addCategory(name: string): AddCategoryResult | null {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) return null;
  const nameKey = trimmed.toLowerCase();
  const current = readCategoriesStrict(); // strict: access errors propagate
  if (current.some((c) => c.name.toLowerCase() === nameKey)) return null;
  // Re-read + merge at the write boundary; reject a duplicate that another
  // tab committed between the first read and now.
  const fresh = readCategoriesStrict();
  if (fresh.some((c) => c.name.toLowerCase() === nameKey)) return null;
  const byId = new Map(fresh.map((c) => [c.id, c]));
  let id = newId();
  while (byId.has(id)) id = newId();
  const category: Category = { id, name: trimmed };
  byId.set(id, category);
  const committed = [...byId.values()];
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(committed));
  emit();
  return { category, categories: committed };
}

export interface RemoveCategoryResult {
  category: Category;
  /** Committed category list after the write. */
  categories: Category[];
  /** Committed task list after the write — no task is ever deleted. */
  tasks: Task[];
  /** How many tasks were moved to Uncategorized. */
  moved: number;
}

/**
 * CAT-1 — remove a category and move its tasks to Uncategorized in one
 * operation. Two-store write: re-read BOTH stores at the write boundary so a
 * concurrent tab's commits are merged, not clobbered. If the second write
 * fails the first is rolled back best-effort so no partial removal is left
 * behind (AC5). The intermediate state is safe by construction regardless:
 * orphaned assignments render as Uncategorized.
 */
export function removeCategory(id: string): RemoveCategoryResult | null {
  const current = readCategoriesStrict();
  if (!current.some((c) => c.id === id)) return null;
  const freshCategories = readCategoriesStrict();
  const target = freshCategories.find((c) => c.id === id);
  if (!target) return null; // removed by another tab between reads
  const freshTasks = readTasksStrict();
  const committedCategories = freshCategories.filter((c) => c.id !== id);
  let moved = 0;
  const committedTasks = freshTasks.map((t) => {
    if (t.categoryId !== id) return t;
    moved += 1;
    const { categoryId: _omit, ...rest } = t;
    return rest;
  });
  try {
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(committedCategories));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(committedTasks));
  } catch (error) {
    try {
      localStorage.setItem(CATEGORIES_KEY, JSON.stringify(freshCategories));
    } catch {
      // Best-effort rollback; surface the original failure.
    }
    throw error;
  }
  emit();
  return {
    category: target,
    categories: committedCategories,
    tasks: committedTasks,
    moved,
  };
}

export interface SetTaskCategoryResult {
  task: Task;
  /** The committed task list; render from THIS snapshot. */
  tasks: Task[];
  /** The category the assignment resolved to, or null for Uncategorized. */
  category: Category | null;
}

/**
 * CAT-1 — assign (or clear) one task's category. Same write-boundary merge
 * discipline as toggleTask. A categoryId that is null/absent/non-string — or
 * that does not exist in the category store — resolves to Uncategorized, and
 * the key is REMOVED from the task rather than materialized as null.
 */
export function setTaskCategory(
  id: string,
  categoryId: string | null,
): SetTaskCategoryResult | null {
  const current = readTasksStrict(); // strict: access errors propagate
  if (!current.some((t) => t.id === id)) return null;
  let category: Category | null = null;
  if (categoryId !== null && typeof categoryId === "string") {
    const categories = readCategoriesStrict();
    category = categories.find((c) => c.id === categoryId) ?? null;
  }
  const normalized = category ? category.id : null;
  const fresh = readTasksStrict();
  const byId = new Map(fresh.map((t) => [t.id, t]));
  const base = byId.get(id);
  if (!base) return null; // removed by another tab between reads
  const { categoryId: _omit, ...rest } = base;
  const updated: Task =
    normalized === null ? rest : { ...rest, categoryId: normalized };
  byId.set(id, updated);
  const committed = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task: updated, tasks: committed, category };
}

/**
 * CAT-1 — PURE grouping helper (no React, no storage). User categories sort
 * alphabetically (localeCompare), the fixed Uncategorized group is always
 * last, groups with no tasks visible under the active filter are hidden, and
 * tasks are newest-first inside each group. Tasks with no category, a null
 * categoryId, a malformed categoryId, or an assignment pointing at a missing
 * category all render under Uncategorized.
 */
export function groupTasks(
  tasks: Task[],
  categories: Category[],
  filter: Filter,
): TaskGroup[] {
  const visible = filterTasks(tasks, filter);
  const sorted = [...categories].sort((a, b) => a.name.localeCompare(b.name));
  const known = new Set(sorted.map((c) => c.id));
  const buckets = new Map<string, Task[]>();
  for (const c of sorted) buckets.set(c.id, []);
  const uncategorized: Task[] = [];
  for (const task of visible) {
    const id = typeof task.categoryId === "string" ? task.categoryId : null;
    if (id !== null && known.has(id)) {
      buckets.get(id)!.push(task);
    } else {
      uncategorized.push(task);
    }
  }
  const groups: TaskGroup[] = [];
  for (const category of sorted) {
    const bucket = sortNewestFirst(buckets.get(category.id) ?? []);
    if (bucket.length === 0) continue;
    groups.push({
      key: `cat:${category.id}`,
      categoryId: category.id,
      name: category.name,
      tasks: bucket,
      count: bucket.length,
    });
  }
  const uncategorizedSorted = sortNewestFirst(uncategorized);
  if (uncategorizedSorted.length > 0) {
    groups.push({
      key: "uncategorized",
      categoryId: null,
      name: UNCATEGORIZED_NAME,
      tasks: uncategorizedSorted,
      count: uncategorizedSorted.length,
    });
  }
  return groups;
}
