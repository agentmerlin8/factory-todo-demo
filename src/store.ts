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
  /** CAT-1: optional; ABSENT (never null) on legacy/unassigned tasks. */
  categoryId?: string | null;
}

/** CAT-1: a user category. Uncategorized is the fixed fallback, never a row. */
export interface Category { id: string; name: string }

export type Filter = "all" | "active" | "completed";

const STORAGE_KEY = "todo-demo:tasks";
const FILTER_KEY = "todo-demo:filter";
const CATEGORIES_KEY = "todo-demo:categories";

/** Fixed fallback group: always exists, can never be removed or renamed. */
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

/** Untrusted-boundary guard for one stored category (same discipline as `isTask`). */
export function isCategory(v: unknown): v is Category {
  if (typeof v !== "object" || v === null) return false;
  const c = v as Record<string, unknown>;
  return typeof c.id === "string" && c.id.length > 0 && typeof c.name === "string" && c.name.trim().length > 0;
}

/** Strict read for MUTATION paths: ACCESS errors propagate; corrupt JSON and
 * malformed entries are tolerated, then deduped by id and name (AC6). */
function readCategoriesStrict(): Category[] {
  const raw = localStorage.getItem(CATEGORIES_KEY); // throws on access failure
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const ids = new Set<string>(), names = new Set<string>(), out: Category[] = [];
  for (const entry of parsed) {
    if (!isCategory(entry) || ids.has(entry.id)) continue;
    const name = entry.name.trim();
    if (names.has(name.toLowerCase())) continue;
    ids.add(entry.id); names.add(name.toLowerCase());
    out.push({ id: entry.id, name });
  }
  return out;
}

/** Tolerant read for RENDERING — an unreadable store renders no categories. */
export function loadCategories(): Category[] {
  try { return readCategoriesStrict(); } catch { return []; }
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
export function addTask(title: string, categoryId?: string | null): Task | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const task: Task = {
    id: newId(),
    title: trimmed,
    completed: false,
    createdAt: Date.now(),
  };
  // CAT-1 strict read: access errors surface; an id that no longer exists is
  // dropped, leaving the field ABSENT (AC6).
  if (categoryId && readCategoriesStrict().some((c) => c.id === categoryId)) task.categoryId = categoryId;
  // Single synchronous read+merge+write; see appendTasks for the guarantee
  // and its limit.
  appendTasks([task]);
  return task;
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

/** CAT-1 — add a category. Blank names and case-insensitive duplicates are
 * rejected (null, no write); the write re-reads so another tab's survives. */
export interface CategoryCreated { category: Category; categories: Category[] }

export function addCategory(name: string): CategoryCreated | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  const taken = (list: Category[]) => list.some((c) => c.name.toLowerCase() === key);
  if (taken(readCategoriesStrict())) return null;
  // Write boundary: re-read immediately before setItem.
  const fresh = readCategoriesStrict();
  if (taken(fresh)) return null;
  const category: Category = { id: newId(), name: trimmed };
  const categories = [...fresh, category];
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
  emit();
  return { category, categories };
}

/** Drop the optional assignment without materializing a `null` field. */
function withoutCategory(task: Task): Task {
  const copy = { ...task };
  delete copy.categoryId;
  return copy;
}

/** CAT-1 — remove one category. TWO-store write: affected tasks are unassigned
 * first (never deleted), then the row goes. An orphaned assignment renders as
 * Uncategorized, so a failure between the writes cannot strand a task (AC2/AC6). */
export interface CategoryRemoval { category: Category; categories: Category[]; tasks: Task[]; movedTasks: number }

export function removeCategory(id: string): CategoryRemoval | null {
  const target = readCategoriesStrict().find((c) => c.id === id);
  if (!target) return null;
  // Tasks write boundary: re-read immediately before setItem (see appendTasks).
  const fresh = readTasksStrict();
  let movedTasks = 0;
  const tasks = fresh.map((t) => { if (t.categoryId !== id) return t; movedTasks += 1; return withoutCategory(t); });
  if (movedTasks > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  // Categories write boundary: re-read so another tab's category survives.
  const categories = readCategoriesStrict().filter((c) => c.id !== id);
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
  emit();
  return { category: target, categories, tasks, movedTasks };
}

/** CAT-1 — move one task to a category (null = Uncategorized). Strict reads,
 * write-boundary re-read + merge, COMMITTED snapshot returned; unknown ids and
 * no-ops return null; storage failures propagate before emit (AC5). */
export interface AssignResult { task: Task; tasks: Task[] }

export function setTaskCategory(id: string, categoryId: string | null): AssignResult | null {
  if (!readTasksStrict().some((t) => t.id === id)) return null;
  // Strict read: access errors propagate; an unknown category is rejected.
  if (categoryId !== null && !readCategoriesStrict().some((c) => c.id === categoryId)) return null;
  // Write-boundary re-read + merge by id (see appendTasks).
  const byId = new Map(readTasksStrict().map((t) => [t.id, t] as const));
  const base = byId.get(id);
  if (!base) return null; // removed by another tab between reads
  if ((base.categoryId ?? null) === categoryId) return null; // no-op
  const updated: Task = categoryId === null ? withoutCategory(base) : { ...base, categoryId };
  byId.set(id, updated);
  const tasks = [...byId.values()];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  emit();
  return { task: updated, tasks };
}

/** CAT-1 — one rendered group (categoryId null = the fixed Uncategorized fallback). */
export interface TaskGroup { name: string; categoryId: string | null; tasks: Task[] }

/** CAT-1 — PURE grouping. Filters FIRST so header counts reflect the filtered
 * set (TOD-5 contract), buckets by category, sorts user groups alphabetically
 * (localeCompare) with Uncategorized last, newest-first inside a group, and
 * omits empty groups. Orphans/legacy tasks fall into Uncategorized. */
export function groupTasks(tasks: Task[], categories: Category[], filter: Filter): TaskGroup[] {
  const known = new Set(categories.map((c) => c.id));
  const buckets = new Map<string | null, Task[]>();
  for (const task of filterTasks(tasks, filter)) {
    const key = task.categoryId && known.has(task.categoryId) ? task.categoryId : null;
    buckets.set(key, [...(buckets.get(key) ?? []), task]);
  }
  const groups: TaskGroup[] = [...categories].sort((a, b) => a.name.localeCompare(b.name)).flatMap((c) => {
    const members = buckets.get(c.id);
    return members?.length ? [{ name: c.name, categoryId: c.id, tasks: sortNewestFirst(members) }] : [];
  });
  const loose = buckets.get(null);
  if (loose?.length) groups.push({ name: UNCATEGORIZED_NAME, categoryId: null, tasks: sortNewestFirst(loose) });
  return groups;
}