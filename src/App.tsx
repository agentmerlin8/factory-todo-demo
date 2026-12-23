import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  addCategory,
  addTaskWithSnapshot,
  deleteTask,
  filterTasks,
  groupTasks,
  loadCategories,
  loadFilter,
  loadTasks,
  removeCategory,
  saveFilter,
  setTaskCategory,
  sortNewestFirst,
  toggleTask,
  UNCATEGORIZED_NAME,
  type Category,
  type Filter,
  type Task,
} from "./store";

/**
 * TOD-1 — add a task; TOD-2 — list tasks; TOD-3 — complete/uncomplete;
 * TOD-4 — delete a task; TOD-5 — filter view; CAT-1 — categories, grouped
 * view, and category management. Form + list on the store seam (src/store.ts
 * is the only module touching localStorage).
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "completed", label: "Completed" },
];

function viewLabel(filter: Filter): string {
  return filter === "all" ? "all tasks" : `${filter} tasks`;
}

function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Category <option> list shared by the add-task select, per-task selects, and
 * nothing else. Options carry their names via `label`/`aria-label` instead of
 * text children: the per-task select lives inside a list item, and the
 * baseline suite asserts exact listitem textContent (title only). `label`
 * drives the visible option text; aria-label exposes the same accessible name.
 */
function CategoryOptions({ categories }: { categories: Category[] }) {
  return (
    <>
      <option
        value=""
        label={UNCATEGORIZED_NAME}
        aria-label={UNCATEGORIZED_NAME}
      />
      {categories.map((category) => (
        <option
          key={category.id}
          value={category.id}
          label={category.name}
          aria-label={category.name}
        />
      ))}
    </>
  );
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>(() => sortNewestFirst(loadTasks()));
  const [categories, setCategories] = useState<Category[]>(() => loadCategories());
  const [filter, setFilter] = useState<Filter>(() => loadFilter());
  const [title, setTitle] = useState("");
  const [rejected, setRejected] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const [categoryRejected, setCategoryRejected] = useState<string | null>(null);
  const [categoryStorageFailed, setCategoryStorageFailed] = useState(false);
  const [addCategoryId, setAddCategoryId] = useState("");
  const [categoryDraft, setCategoryDraft] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  // Polite live region: every successful mutation is announced, not just
  // errors. A sighted user sees the list change; a screen-reader user must
  // be told, or the action is silent (round-5 finding).
  const [announcement, setAnnouncement] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);
  // Focus target applied after the DOM reflects a mutation (a reassigned
  // task's select moves to a new group, so the old element unmounts).
  const pendingFocusRef = useRef<string | null>(null);
  // Monotonic addition sequence: under a filter that HIDES new tasks
  // (Completed), the visible count never changes on add, so same-title
  // adds would produce identical live-region text and the second success
  // would never re-announce (round-2 finding). The sequence guarantees
  // distinct text per add regardless of view.
  const addSeq = useRef(0);
  // Monotonic sequence for category mutations: guarantees live-region text
  // differs per repetition even when the same move happens twice.
  const changeSeq = useRef(0);
  // TOD-5 AC2: the visible list is the filtered subset; the count reflects
  // it. `tasks` stays the FULL committed list so filtering never touches
  // task data (AC4) and hidden tasks survive mutations.
  const visible = filterTasks(tasks, filter);
  // CAT-1 AC3: grouped view over the FILTERED set; counts reflect the
  // visible tasks, empty groups hidden, Uncategorized always last.
  const groups = groupTasks(tasks, categories, filter);
  const orderedCategories = sortCategories(categories);
  // A stale selection (category removed elsewhere) falls back to Uncategorized.
  const effectiveAddCategoryId = orderedCategories.some(
    (c) => c.id === addCategoryId,
  )
    ? addCategoryId
    : "";

  useEffect(() => {
    const targetId = pendingFocusRef.current;
    if (!targetId) return;
    pendingFocusRef.current = null;
    const target = document.getElementById(targetId);
    if (target) {
      target.focus();
    } else {
      inputRef.current?.focus();
    }
  }, [tasks, categories]);

  // Every success path clears ALL alert-gating flags so a stale assertive
  // message never outlives the operation that raised it.
  function clearAlertFlags() {
    setRejected(false);
    setCategoryRejected(null);
    setStorageFailed(false);
    setCategoryStorageFailed(false);
  }

  const alertMessage = rejected
    ? "Give the task a name — blank tasks don’t count."
    : categoryRejected !== null
      ? categoryRejected
      : storageFailed
        ? "Task couldn’t be saved. Check browser storage and try again."
        : categoryStorageFailed
          ? "Category change couldn’t be saved. Check browser storage and try again."
          : null;

  function taskCategoryValue(task: Task): string {
    return typeof task.categoryId === "string" &&
      orderedCategories.some((c) => c.id === task.categoryId)
      ? task.categoryId
      : "";
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const categoryId = effectiveAddCategoryId || null;
      const result = addTaskWithSnapshot(title, categoryId);
      if (!result) {
        // AC2: empty/whitespace rejected — no task created, input keeps focus.
        clearAlertFlags();
        setRejected(true);
        inputRef.current?.focus();
        return;
      }
      const task = result.task;
      // Render from the COMMITTED snapshot the store just wrote — no
      // post-write readback. Order at the view boundary so adds and reloads
      // both render newest-first (TOD-2 AC1).
      const next = sortNewestFirst(result.tasks);
      setTasks(next);
      setTitle("");
      clearAlertFlags();
      // Include the running total: identical live-region text does NOT
      // re-trigger an announcement, so two tasks with the same title would
      // otherwise announce only once. Under a filter the spoken count must
      // match the VISIBLE count, not the full total (round-1 MINOR-1).
      // The addition sequence keeps text distinct even when the visible
      // count cannot change (Completed view hides new active tasks).
      const shown = filterTasks(next, filter).length;
      addSeq.current += 1;
      setAnnouncement(
        `Added ${task.title}. ${shown} ${shown === 1 ? "task" : "tasks"} shown. Addition ${addSeq.current}.`,
      );
      inputRef.current?.focus();
    } catch {
      clearAlertFlags();
      setStorageFailed(true);
      inputRef.current?.focus();
    }
  }

  function handleToggle(id: string) {
    try {
      const result = toggleTask(id);
      if (!result) return;
      const toggled = result.task;
      // Render from the COMMITTED snapshot the store just wrote — a
      // post-write readback is a fresh fallible I/O that can fail after a
      // successful save and wipe the visible list (round-3 finding).
      const next = sortNewestFirst(result.tasks);
      setTasks(next);
      clearAlertFlags();
      // Include the completed count: direction-specific wording alone does
      // NOT distinguish completing two DIFFERENT tasks with the same title
      // (identical live-region text never re-announces — round-2 finding,
      // same class as the TOD-1 add announcement). Counts reflect the
      // VISIBLE (filtered) set so spoken and displayed numerics agree
      // (round-1 MINOR-1).
      const inView = filterTasks(next, filter);
      const done = inView.filter((t) => t.completed).length;
      setAnnouncement(
        toggled.completed
          ? `Completed ${toggled.title}. ${done} of ${inView.length} shown done.`
          : `Marked ${toggled.title} as active. ${done} of ${inView.length} shown done.`,
      );
      // TOD-5: under a filter the toggled row may leave the view (completing
      // under Active, un-completing under Completed). Its checkbox unmounts
      // and focus would drop to the body — move to a surviving IN-VIEW
      // control, or the input when the lookup misses (TOD-4's pattern).
      if (!inView.some((t) => t.id === id)) {
        const survivor = inView[0];
        const survivorBtn = survivor
          ? document.getElementById(`task-delete-${survivor.id}`)
          : null;
        if (survivorBtn) {
          survivorBtn.focus();
        } else {
          inputRef.current?.focus();
        }
      }
    } catch {
      // AC5: `tasks` is untouched, so the controlled checkbox reverts to the
      // persisted state on re-render — the UI never shows an unsaved flip.
      // Shared assertive alert; clear other flags first so none can mask the
      // storage error.
      clearAlertFlags();
      setStorageFailed(true);
    }
  }

  function handleDelete(id: string) {
    try {
      const result = deleteTask(id);
      if (!result) {
        // Another tab already deleted this task. Drop the obsolete row from
        // local state — no storage read/write, no deletion announcement
        // (nothing was deleted HERE). Round-2 finding: the early return
        // left a stale row and count, even for the last task.
        setTasks((prev) => prev.filter((t) => t.id !== id));
        inputRef.current?.focus();
        return;
      }
      // Render from the COMMITTED snapshot — no post-write readback, same
      // contract as toggle (a fallible read after a successful save can
      // wipe the visible list).
      const next = sortNewestFirst(result.tasks);
      setTasks(next);
      clearAlertFlags();
      // Operation-specific wording plus the remaining count: two deletes
      // of same-title tasks must still re-announce (identical live-region
      // text never fires twice — same class as the add/toggle findings).
      // The count reflects the VISIBLE (filtered) set (round-1 MINOR-1).
      const shown = filterTasks(next, filter).length;
      setAnnouncement(
        `Deleted ${result.task.title}. ${shown} ${shown === 1 ? "task" : "tasks"} left in view.`,
      );
      // The deleted row's button may have owned keyboard focus; removing
      // it drops focus to the body. Move to a surviving IN-VIEW delete
      // control (a task hidden by the filter has no mounted button), or
      // the new-task input as the stable fallback (round-2 finding). The
      // survivor may be a task another tab just added — its button is not
      // mounted yet (React batches setTasks), so fall back whenever the
      // lookup misses, not only when the committed list is empty (round-3).
      const survivor = filterTasks(next, filter).find((t) => t.id !== id);
      const survivorBtn = survivor
        ? document.getElementById(`task-delete-${survivor.id}`)
        : null;
      if (survivorBtn) {
        survivorBtn.focus();
      } else {
        inputRef.current?.focus();
      }
    } catch {
      // AC5: `tasks` is untouched, so the row stays visible while the store
      // still holds it — no silent loss. Shared assertive alert; clear other
      // flags first so none can mask the storage error.
      clearAlertFlags();
      setStorageFailed(true);
    }
  }

  function handleFilter(next: Filter) {
    try {
      // AC4: persist ONLY the filter key — never the task data. The visible
      // subset is derived from the full `tasks` state at render time.
      saveFilter(next);
      setFilter(next);
      clearAlertFlags();
      // Announce the new view and its filtered count (polite region). The
      // label + count differ per selection, so switches always re-announce.
      const count = filterTasks(tasks, next).length;
      setAnnouncement(
        `Showing ${viewLabel(next)}. ${count} ${count === 1 ? "task" : "tasks"}.`,
      );
    } catch {
      // A failed persist leaves the selection unchanged — no unsaved view
      // is ever shown. Shared assertive alert; clear other flags first so
      // none can mask the storage error.
      clearAlertFlags();
      setStorageFailed(true);
    }
  }

  function handleAddCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = categoryDraft.trim();
    if (!name) {
      clearAlertFlags();
      setCategoryRejected(
        "Give the category a name — blank categories don’t count.",
      );
      categoryInputRef.current?.focus();
      return;
    }
    try {
      const result = addCategory(categoryDraft);
      if (!result) {
        clearAlertFlags();
        setCategoryRejected(`A category named “${name}” already exists.`);
        categoryInputRef.current?.focus();
        return;
      }
      setCategories(result.categories);
      setCategoryDraft("");
      clearAlertFlags();
      changeSeq.current += 1;
      const total = result.categories.length;
      setAnnouncement(
        `Added category ${result.category.name}. ${total} ${total === 1 ? "category" : "categories"} total. Change ${changeSeq.current}.`,
      );
      categoryInputRef.current?.focus();
    } catch {
      clearAlertFlags();
      setCategoryStorageFailed(true);
      categoryInputRef.current?.focus();
    }
  }

  function handleRemoveCategory(id: string) {
    try {
      const result = removeCategory(id);
      if (!result) return;
      setCategories(result.categories);
      setTasks(sortNewestFirst(result.tasks));
      if (!result.categories.some((c) => c.id === addCategoryId)) {
        setAddCategoryId("");
      }
      clearAlertFlags();
      changeSeq.current += 1;
      setAnnouncement(
        `Removed category ${result.category.name}. ${result.moved} ${result.moved === 1 ? "task" : "tasks"} moved to Uncategorized. Change ${changeSeq.current}.`,
      );
      // The remove button unmounts; land focus on a surviving control (the
      // category input, or the new-task input as the stable fallback).
      if (categoryInputRef.current) {
        categoryInputRef.current.focus();
      } else {
        inputRef.current?.focus();
      }
    } catch {
      clearAlertFlags();
      setCategoryStorageFailed(true);
      if (categoryInputRef.current) {
        categoryInputRef.current.focus();
      } else {
        inputRef.current?.focus();
      }
    }
  }

  function handleSetCategory(id: string, categoryId: string | null) {
    try {
      const result = setTaskCategory(id, categoryId);
      if (!result) return;
      const next = sortNewestFirst(result.tasks);
      setTasks(next);
      clearAlertFlags();
      const targetName = result.category
        ? result.category.name
        : UNCATEGORIZED_NAME;
      // Spoken count reflects the VISIBLE (filtered) set, matching the
      // displayed headers (TOD-5 filtered-count contract).
      const inView = filterTasks(next, filter);
      const inGroup = result.category
        ? inView.filter((t) => t.categoryId === result.category!.id).length
        : inView.filter(
            (t) =>
              !(
                typeof t.categoryId === "string" &&
                orderedCategories.some((c) => c.id === t.categoryId)
              ),
          ).length;
      changeSeq.current += 1;
      setAnnouncement(
        `Moved ${result.task.title} to ${targetName}. ${inGroup} ${inGroup === 1 ? "task" : "tasks"} shown in ${targetName}. Change ${changeSeq.current}.`,
      );
      // The reassigned row mounts under its new group; focus its select
      // once React has committed the new tree (input fallback on a miss).
      pendingFocusRef.current = `task-category-${id}`;
    } catch {
      clearAlertFlags();
      setStorageFailed(true);
    }
  }

  return (
    <main className="app">
      <header className="app-header">
        <p className="eyebrow">local-first · no account</p>
        <h1>To-Do</h1>
        <p className="tagline">Small steps, written down.</p>
      </header>

      <form className="add-form" onSubmit={handleSubmit} noValidate>
        <label className="visually-hidden" htmlFor="new-task">
          New task
        </label>
        <div className={rejected ? "add-row add-row--rejected" : "add-row"}>
          {/* Sits before the input in DOM order so the baseline tab-order
              contract (input → Add → filters → task controls) is preserved;
              it is still visually beside the new-task input. */}
          <select
            className="category-select"
            aria-label="Category for new task"
            value={effectiveAddCategoryId}
            onChange={(event) => setAddCategoryId(event.target.value)}
          >
            <CategoryOptions categories={orderedCategories} />
          </select>
          <input
            id="new-task"
            ref={inputRef}
            className="add-input"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              clearAlertFlags();
            }}
            placeholder="What needs doing?"
            autoComplete="off"
            autoFocus
            aria-invalid={rejected}
            aria-describedby="add-hint"
          />
          <button className="add-button" type="submit">
            Add
          </button>
        </div>
        <p
          id="add-hint"
          className={alertMessage ? "add-hint add-hint--error" : "add-hint"}
          role={alertMessage ? "alert" : undefined}
        >
          {alertMessage ?? "Press Enter or hit Add. Everything stays in this browser."}
        </p>
      </form>

      {/* Always mounted: a live region added at the same time as its text is
          frequently missed by screen readers. */}
      <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      {/* TOD-5 AC1: All / Active / Completed. Toggle buttons carry
          aria-pressed so the selection is exposed to assistive tech; the
          group is labelled for screen readers. */}
      <div className="filter-bar" role="group" aria-label="Filter tasks">
        {FILTERS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className="filter-button"
            aria-pressed={filter === value}
            onClick={() => handleFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="list-section" aria-label="Tasks">
        <p data-testid="task-count" className="task-count">
          {visible.length === 1 ? "1 task" : `${visible.length} tasks`}
        </p>
        {visible.length > 0 ? (
          groups.map((group) => (
            <section
              key={group.key}
              className="group-section"
              aria-label={`${group.name}, ${group.count} ${group.count === 1 ? "task" : "tasks"}`}
            >
              <h2 className="group-heading">
                {group.name}{" "}
                <span className="group-count">({group.count})</span>
              </h2>
              <ul className="task-list">
                {group.tasks.map((task) => (
                  <li
                    key={task.id}
                    className={
                      task.completed
                        ? "task-item task-item--completed"
                        : "task-item"
                    }
                  >
                    {/* TOD-3 AC1: the checkbox takes the marker slot the decorative
                        dot held. Controlled by the store-backed state, so a failed
                        persist reverts it (AC5) instead of showing an unsaved flip.
                        The title is a real <label>, so clicking the text toggles
                        too (round-1 MINOR-3). */}
                    <input
                      id={`task-toggle-${task.id}`}
                      type="checkbox"
                      checked={task.completed}
                      onChange={() => handleToggle(task.id)}
                    />
                    <label className="task-title" htmlFor={`task-toggle-${task.id}`}>
                      {task.title}
                    </label>
                    {/* TOD-4 AC1: per-task delete, named for screen readers via
                        aria-label; the ✕ glyph is CSS content so the row's text
                        stays the task title alone. type="button" — never submits
                        the add form. */}
                    <button
                      id={`task-delete-${task.id}`}
                      type="button"
                      className="task-delete"
                      aria-label={`Delete ${task.title}`}
                      onClick={() => handleDelete(task.id)}
                    />
                    {/* CAT-1 AC2: per-task category select. Placed after the
                        delete button in DOM order so the baseline tab-order
                        assertions (checkbox → delete) stay valid. */}
                    <select
                      id={`task-category-${task.id}`}
                      className="category-select task-category"
                      aria-label={`Category for ${task.title}`}
                      value={taskCategoryValue(task)}
                      onChange={(event) =>
                        handleSetCategory(task.id, event.target.value || null)
                      }
                    >
                      <CategoryOptions categories={orderedCategories} />
                    </select>
                  </li>
                ))}
              </ul>
            </section>
          ))
        ) : (
          // TOD-2 AC2/AC5: empty (or corrupt) store renders a friendly line,
          // never a blank section. Reuses the theme's .tagline — no new CSS.
          // TOD-5 round-1 MINOR-2: tasks hidden behind the filter are NOT
          // "nothing here yet" — say what the view is missing.
          <p data-testid="empty-state" className="tagline">
            {tasks.length === 0
              ? "Nothing here yet — add your first task above."
              : `No ${filter} tasks right now.`}
          </p>
        )}
      </section>

      {/* CAT-1 AC1: compact manage-categories affordance. Closed by default
          (keeps the baseline list a task list); manage controls live below
          the list in DOM order to preserve the baseline tab-order contract. */}
      <section className="manage-section" aria-label="Manage categories">
        <button
          type="button"
          className="filter-button"
          aria-expanded={manageOpen}
          aria-controls="manage-panel"
          onClick={() => setManageOpen((open) => !open)}
        >
          {manageOpen ? "Hide categories" : "Manage categories"}
        </button>
        {manageOpen && (
          <div id="manage-panel" className="manage-panel">
            <form className="manage-add-form" onSubmit={handleAddCategory} noValidate>
              <label className="visually-hidden" htmlFor="new-category">
                New category name
              </label>
              <div className="add-row">
                <input
                  id="new-category"
                  ref={categoryInputRef}
                  className="add-input"
                  type="text"
                  value={categoryDraft}
                  onChange={(event) => {
                    setCategoryDraft(event.target.value);
                    clearAlertFlags();
                  }}
                  placeholder="New category name"
                  autoComplete="off"
                  aria-invalid={categoryRejected !== null}
                />
                <button className="add-button" type="submit">
                  Add category
                </button>
              </div>
            </form>
            <ul className="manage-list">
              {orderedCategories.map((category) => (
                <li key={category.id} className="manage-item">
                  <span>{category.name}</span>
                  <button
                    id={`category-remove-${category.id}`}
                    type="button"
                    className="task-delete"
                    aria-label={`Remove category ${category.name}`}
                    onClick={() => handleRemoveCategory(category.id)}
                  />
                </li>
              ))}
              <li className="manage-item">
                <span>{UNCATEGORIZED_NAME}</span>
                <span className="manage-fixed">fixed</span>
              </li>
            </ul>
          </div>
        )}
      </section>

      <footer className="app-footer">
        <p>Saved to this browser only — reload-safe, account-free.</p>
      </footer>
    </main>
  );
}
