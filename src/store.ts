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
  /** Optional and ABSENT on legacy/unassigned tasks (never materialized null). */
  categoryId?: string | null;
}

export interface Category {
  id: string;
  name: string;
}

export const UNCATEGORIZED_NAME = "Uncategorized";

export type Filter = "all" | "active" | "completed";

const STORAGE_KEY = "todo-demo:tasks";
const FILTER_KEY = "todo-demo:filter";
const CATEGORY_KEY = "todo-demo:categories";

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

export function isCategory(value: unknown): value is Category {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  return typeof c.id === "string" && c.id.length > 0 &&
    typeof c.name === "string" && c.name.trim().length > 0;
}

/** Strict read for category mutations; dedupes id + case-insensitive trimmed name. */
function readCategoriesStrict(): Category[] {
  const raw = localStorage.getItem(CATEGORY_KEY);
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const seenId = new Set<string>(), seenName = new Set<string>(), out: Category[] = [];
  for (const entry of parsed) {
    if (!isCategory(entry) || seenId.has(entry.id)) continue;
    const name = entry.name.trim(), key = name.toLowerCase();
    if (seenName.has(key)) continue;
    seenId.add(entry.id); seenName.add(key); out.push({ id: entry.id, name });
  }
  return out;
}

export function loadCategories(): Category[] {
  try { return readCategoriesStrict(); } catch { return []; }
}

export interface AddCategoryResult { category: Category; categories: Category[]; }

export function addCategoryWithSnapshot(name: string): AddCategoryResult | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.toLowerCase() === UNCATEGORIZED_NAME.toLowerCase()) return null;
  // Re-read right before writing: merge concurrent categories, reject duplicate against fresh state.
  const fresh = readCategoriesStrict();
  if (fresh.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) return null;
  const category: Category = { id: newId(), name: trimmed }, committed = [...fresh, category];
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(committed));
  emit();
  return { category, categories: committed };
}

export function addCategory(name: string): Category | null {
  return addCategoryWithSnapshot(name)?.category ?? null;
}

export interface RemoveCategoryResult { category: Category; categories: Category[]; tasks: Task[]; movedTasks: Task[]; }

/**
 * AC4 two-store write, in deliberate order:
 * 1. TASKS FIRST — if the categories write fails, the safe intermediate holds
 *    (tasks moved, category still listed; orphans render Uncategorized by
 *    construction, AC2/AC6), never a removed category with live assignments.
 * 2. Fresh categories read immediately before the categories write, removing
 *    ONLY the target id, so a category another tab committed survives.
 * 3. Tasks re-read AFTER the categories write and moved on the FRESH copy
 *    (merge by id), so a concurrent task commit survives and is moved too.
 * Null = unknown id, no write/emit; errors propagate before emit.
 */
export function removeCategory(id: string): RemoveCategoryResult | null {
  const category = readCategoriesStrict().find((c) => c.id === id);
  if (!category) return null;
  const move = (tasks: Task[]): { tasks: Task[]; moved: Task[] } => {
    const moved: Task[] = [];
    const out = tasks.map((task) => {
      if (task.categoryId !== id) return task;
      const updated: Task = { ...task };
      delete updated.categoryId;
      moved.push(updated);
      return updated;
    });
    return { tasks: out, moved };
  };
  const first = move(readTasksStrict());
  localStorage.setItem(STORAGE_KEY, JSON.stringify(first.tasks));
  const freshCats = readCategoriesStrict();
  const committedCats = freshCats.filter((c) => c.id !== id);
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(committedCats));
  const final = move(readTasksStrict());
  localStorage.setItem(STORAGE_KEY, JSON.stringify(final.tasks));
  const movedById = new Map<string, Task>();
  for (const t of first.moved) movedById.set(t.id, t);
  for (const t of final.moved) movedById.set(t.id, t);
  emit();
  return {
    category,
    categories: committedCats,
    tasks: final.tasks,
    movedTasks: [...movedById.values()],
  };
}

export interface SetTaskCategoryResult { task: Task; tasks: Task[]; }

/** AC2 — reassign/clear a task's category. Unknown category -> Uncategorized (property absent); null = unknown task id. */
export function setTaskCategory(id: string, categoryId: string | null): SetTaskCategoryResult | null {
  if (!readTasksStrict().some((t) => t.id === id)) return null;
  let assignId: string | null = null;
  if (categoryId != null && readCategoriesStrict().some((c) => c.id === categoryId)) assignId = categoryId;
  const fresh = readTasksStrict();
  const base = fresh.find((t) => t.id === id);
  if (!base) return null;
  const updated: Task = { ...base };
  if (assignId !== null) updated.categoryId = assignId; else delete updated.categoryId;
  const committed = fresh.map((t) => (t.id === id ? updated : t));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task: updated, tasks: committed };
}

export interface AddTaskResult { task: Task; tasks: Task[]; }

/** TOD-1/CAT-1 — trim/reject blank; optional category validated strictly; write-boundary merge; committed snapshot. */
export function addTaskWithSnapshot(title: string, categoryId?: string | null): AddTaskResult | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  let assigned: string | null = null;
  if (categoryId != null && readCategoriesStrict().some((c) => c.id === categoryId)) assigned = categoryId;
  const task: Task = { id: newId(), title: trimmed, completed: false, createdAt: Date.now() };
  if (assigned !== null) task.categoryId = assigned;
  const fresh = readTasksStrict();
  const byId = new Map(fresh.map((t) => [t.id, t]));
  if (!byId.has(task.id)) byId.set(task.id, task);
  const committed = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(committed));
  emit();
  return { task, tasks: committed };
}

export function addTask(title: string, categoryId?: string | null): Task | null {
  return addTaskWithSnapshot(title, categoryId)?.task ?? null;
}

export interface TaskGroup { key: string; name: string; categoryId: string | null; tasks: Task[]; count: number; }

/** AC3 PURE grouping: alphabetical user categories, Uncategorized last, newest-first per group, empty hidden, counts = filtered visible set. */
export function groupTasks(tasks: Task[], categories: Category[], filter: Filter): TaskGroup[] {
  const visible = filterTasks(tasks, filter);
  const knownIds = new Set(categories.map((c) => c.id));
  const groups: TaskGroup[] = [];
  for (const category of [...categories].sort((a, b) => a.name.localeCompare(b.name))) {
    const inGroup = sortNewestFirst(visible.filter((t) => t.categoryId === category.id));
    if (inGroup.length > 0) {
      groups.push({ key: `category:${category.id}`, name: category.name, categoryId: category.id, tasks: inGroup, count: inGroup.length });
    }
  }
  const uncategorized = sortNewestFirst(visible.filter((t) => t.categoryId == null || !knownIds.has(t.categoryId)));
  if (uncategorized.length > 0) {
    groups.push({ key: "uncategorized", name: UNCATEGORIZED_NAME, categoryId: null, tasks: uncategorized, count: uncategorized.length });
  }
  return groups;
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
