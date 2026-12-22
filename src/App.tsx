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
 * TOD-4 — delete a task; TOD-5 — filter view; CAT-1 — categories: grouped
 * list, add-time category, per-task reassignment, manage panel. Form + list
 * on the store seam (src/store.ts is the only module touching localStorage).
 * Ordering, grouping, the empty state and filtering live here; the store owns
 * persistence.
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "completed", label: "Completed" },
];

function viewLabel(filter: Filter): string {
  return filter === "all" ? "all tasks" : `${filter} tasks`;
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>(() => sortNewestFirst(loadTasks()));
  const [categories, setCategories] = useState<Category[]>(() => loadCategories());
  const [filter, setFilter] = useState<Filter>(() => loadFilter());
  const [title, setTitle] = useState("");
  const [addCategoryId, setAddCategoryId] = useState(""); // "" = Uncategorized
  const [manageOpen, setManageOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [rejected, setRejected] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  // CAT-1: category failures get their own assertive region (role=alert only
  // while set). Every failure path clears the competing flags, so exactly one
  // assertive alert is live at a time.
  const [categoryError, setCategoryError] = useState<
    null | "empty" | "duplicate" | "save"
  >(null);
  // Polite live region: every successful mutation is announced, not just
  // errors. A sighted user sees the list change; a screen-reader user must
  // be told, or the action is silent (round-5 finding).
  const [announcement, setAnnouncement] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);
  // Monotonic sequences: identical live-region text never re-announces, so a
  // repeated operation must still differ by count or sequence (round-2
  // findings). addSeq covers adds; categorySeq covers category mutations.
  const addSeq = useRef(0);
  const categorySeq = useRef(0);
  // A removed category row (or a reassigned row that moves groups) unmounts
  // with focus inside it; record the target and focus it after the commit.
  const pendingFocusId = useRef<string | null>(null);
  // TOD-5 AC2: the visible list is the filtered subset; the count reflects
  // it. `tasks` stays the FULL committed list so filtering never touches
  // task data (AC4) and hidden tasks survive mutations.
  const visible = filterTasks(tasks, filter);
  // CAT-1 AC3: grouped view over tasks + categories + filter (pure helper).
  const groups = groupTasks(tasks, categories, filter);
  const sortedCategories = [...categories].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  useEffect(() => {
    const id = pendingFocusId.current;
    if (!id) return;
    pendingFocusId.current = null;
    const target = document.getElementById(id);
    if (target) target.focus();
    else inputRef.current?.focus();
  });

  /** Clear every alert-gating flag (the stale-alert-flag contract). */
  function clearAlerts() {
    setRejected(false);
    setStorageFailed(false);
    setCategoryError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const result = addTaskWithSnapshot(title, addCategoryId || null);
      if (!result) {
        // AC2: empty/whitespace rejected — no task created, input keeps focus.
        setCategoryError(null);
        setStorageFailed(false);
        setRejected(true);
        inputRef.current?.focus();
        return;
      }
      // Render from the COMMITTED snapshot the store just wrote — a
      // post-write readback is a fresh fallible I/O that can fail after a
      // successful save (round-3 finding).
      const next = sortNewestFirst(result.tasks);
      setTasks(next);
      setTitle("");
      clearAlerts();
      // Include the running total: identical live-region text does NOT
      // re-trigger an announcement, so two tasks with the same title would
      // otherwise announce only once. Under a filter the spoken count must
      // match the VISIBLE count, not the full total (round-1 MINOR-1).
      // The addition sequence keeps text distinct even when the visible
      // count cannot change (Completed view hides new active tasks).
      const shown = filterTasks(next, filter).length;
      addSeq.current += 1;
      const assigned = categories.find((c) => c.id === result.task.categoryId);
      setAnnouncement(
        `Added ${result.task.title}${assigned ? ` to ${assigned.name}` : ""}. ${shown} ${shown === 1 ? "task" : "tasks"} shown. Addition ${addSeq.current}.`,
      );
      inputRef.current?.focus();
    } catch {
      // AC5: the store is untouched (nothing unsaved is announced) and the
      // draft stays in the input.
      setRejected(false);
      setCategoryError(null);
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
      clearAlerts();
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
      // The failure surfaces on the same assertive alert the add form uses.
      setRejected(false);
      setCategoryError(null);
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
      clearAlerts();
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
      // still holds it — no silent loss. Shared assertive alert.
      setRejected(false);
      setCategoryError(null);
      setStorageFailed(true);
    }
  }

  function handleFilter(next: Filter) {
    try {
      // AC4: persist ONLY the filter key — never the task data. The visible
      // subset is derived from the full `tasks` state at render time.
      saveFilter(next);
      setFilter(next);
      clearAlerts();
      // Announce the new view and its filtered count (polite region). The
      // label + count differ per selection, so switches always re-announce.
      const count = filterTasks(tasks, next).length;
      setAnnouncement(
        `Showing ${viewLabel(next)}. ${count} ${count === 1 ? "task" : "tasks"}.`,
      );
    } catch {
      // A failed persist leaves the selection unchanged — no unsaved view
      // is ever shown. Shared assertive alert.
      setRejected(false);
      setCategoryError(null);
      setStorageFailed(true);
    }
  }

  function handleAddCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const result = addCategory(categoryName);
      if (!result.ok) {
        // AC1: blank and case-insensitive duplicate names are rejected with
        // accessible feedback; the draft stays for correction.
        setRejected(false);
        setStorageFailed(false);
        setCategoryError(result.reason);
        categoryInputRef.current?.focus();
        return;
      }
      setCategories(result.categories);
      setCategoryName("");
      clearAlerts();
      categorySeq.current += 1;
      const count = result.categories.length;
      setAnnouncement(
        `Added category ${result.category.name}. ${count} ${count === 1 ? "category" : "categories"}. Change ${categorySeq.current}.`,
      );
      categoryInputRef.current?.focus();
    } catch {
      // AC5: nothing was written; the draft stays.
      setRejected(false);
      setStorageFailed(false);
      setCategoryError("save");
      categoryInputRef.current?.focus();
    }
  }

  function handleRemoveCategory(id: string) {
    try {
      const result = removeCategory(id);
      if (!result) {
        // Another tab already removed it: drop the stale row, announce
        // nothing (nothing was removed HERE), keep focus on a survivor.
        setCategories((prev) => prev.filter((c) => c.id !== id));
        pendingFocusId.current = "new-category";
        return;
      }
      // AC4: render the COMMITTED snapshots — its tasks are Uncategorized in
      // the same operation, no task deleted, both counts updated together.
      setTasks(sortNewestFirst(result.tasks));
      setCategories(result.categories);
      clearAlerts();
      categorySeq.current += 1;
      setAnnouncement(
        `Removed category ${result.category.name}. ${result.moved} ${result.moved === 1 ? "task" : "tasks"} moved to ${UNCATEGORIZED_NAME}. Change ${categorySeq.current}.`,
      );
      pendingFocusId.current = "new-category"; // the remove button is gone
    } catch {
      // AC5: a failed task write changed neither store; a failed category
      // write leaves only an empty, retryable category. No task is lost.
      setRejected(false);
      setStorageFailed(false);
      setCategoryError("save");
    }
  }

  function handleReassign(taskId: string, value: string) {
    try {
      const result = setTaskCategory(taskId, value || null);
      if (!result) return; // unknown task/category: no write, no announcement
      setTasks(sortNewestFirst(result.tasks));
      clearAlerts();
      categorySeq.current += 1;
      const name =
        sortedCategories.find((c) => c.id === value)?.name ?? UNCATEGORIZED_NAME;
      setAnnouncement(
        `Moved ${result.task.title} to ${name}. Change ${categorySeq.current}.`,
      );
      // The row may have moved to another group's list (a new DOM parent),
      // so the select the user just used can be recreated. Follow it.
      pendingFocusId.current = `task-category-${taskId}`;
    } catch {
      // AC5: `tasks` is untouched, so the controlled select reverts to the
      // committed value — the UI never shows an unsaved assignment.
      setRejected(false);
      setStorageFailed(false);
      setCategoryError("save");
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
          {/* CAT-1 AC2: chosen at add time, default Uncategorized. The select
              sits BEFORE the textbox so forward Tab from the input still
              reaches Add, then the filter group (pinned tab-order tests). */}
          <select
            className="add-select"
            value={addCategoryId}
            aria-label="Category for new task"
            onChange={(event) => setAddCategoryId(event.target.value)}
          >
            <option value="">{UNCATEGORIZED_NAME}</option>
            {sortedCategories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
          <input
            id="new-task"
            ref={inputRef}
            className="add-input"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (rejected) setRejected(false);
              if (storageFailed) setStorageFailed(false);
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
          className={
            rejected || storageFailed
              ? "add-hint add-hint--error"
              : "add-hint"
          }
          role={rejected || storageFailed ? "alert" : undefined}
        >
          {rejected
            ? "Give the task a name — blank tasks don’t count."
            : storageFailed
              ? "Task couldn’t be saved. Check browser storage and try again."
              : "Press Enter or hit Add. Everything stays in this browser."}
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
          <div className="task-groups">
            {groups.map((group) => (
              <section
                key={group.id}
                className="task-group"
                aria-label={`${group.name}, ${group.tasks.length} ${group.tasks.length === 1 ? "task" : "tasks"}`}
              >
                {/* AC3: the header count is the visible (filtered) count. */}
                <h2 className="task-group-title">
                  {group.name}{" "}
                  <span className="task-group-count">({group.tasks.length})</span>
                </h2>
                <ul className="task-list">
                  {group.tasks.map((task) => (
                    <li
                      key={task.id}
                      className={
                        task.completed ? "task-item task-item--completed" : "task-item"
                      }
                    >
                      {/* TOD-3 AC1: the checkbox takes the marker slot the
                          decorative dot held. Controlled by the store-backed
                          state, so a failed persist reverts it (AC5) instead
                          of showing an unsaved flip. The title is a real
                          <label>, so clicking the text toggles too. */}
                      <input
                        id={`task-toggle-${task.id}`}
                        type="checkbox"
                        checked={task.completed}
                        onChange={() => handleToggle(task.id)}
                      />
                      <label className="task-title" htmlFor={`task-toggle-${task.id}`}>
                        {task.title}
                      </label>
                      {/* CAT-1 AC2: per-task category control, only when a
                          user category exists — with none the only option is
                          Uncategorized and the legacy row text must stay
                          exactly the task title (untouched-tests gate). */}
                      {sortedCategories.length > 0 && (
                        <select
                          id={`task-category-${task.id}`}
                          className="task-category"
                          value={
                            sortedCategories.some((c) => c.id === task.categoryId)
                              ? (task.categoryId as string)
                              : ""
                          }
                          aria-label={`Category for ${task.title}`}
                          onChange={(event) => handleReassign(task.id, event.target.value)}
                        >
                          <option value="">{UNCATEGORIZED_NAME}</option>
                          {sortedCategories.map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                        </select>
                      )}
                      {/* TOD-4 AC1: per-task delete, named for screen readers
                          via aria-label; the ✕ glyph is CSS content so the
                          row's text stays the task title alone.
                          type="button" — never submits the add form. */}
                      <button
                        id={`task-delete-${task.id}`}
                        type="button"
                        className="task-delete"
                        aria-label={`Delete ${task.title}`}
                        onClick={() => handleDelete(task.id)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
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

      {/* CAT-1 AC1: manage affordance, add on the fly + per-category remove;
          Uncategorized is fixed (not a row, so it can never be removed or
          renamed). Placed AFTER the task list so the pinned tab-order tests
          (input → Add → filters → row controls) keep their exact sequence. */}
      <div className="category-bar">
        <button
          type="button"
          className="filter-button"
          aria-expanded={manageOpen}
          onClick={() => setManageOpen((open) => !open)}
        >
          {manageOpen ? "Hide categories" : "Manage categories"}
        </button>
        {/* Shared assertive alert for EVERY category failure (add, remove,
            reassign); hint text otherwise. */}
        <p
          id="category-hint"
          className={categoryError ? "add-hint add-hint--error" : "add-hint"}
          role={categoryError ? "alert" : undefined}
        >
          {categoryError === "empty"
            ? "Give the category a name — blank categories don’t count."
            : categoryError === "duplicate"
              ? "That category already exists."
              : categoryError === "save"
                ? "Category couldn’t be saved. Check browser storage and try again."
                : "Removing a category moves its tasks to Uncategorized — tasks are never deleted."}
        </p>
      </div>
      {manageOpen && (
        <div id="category-panel" className="category-panel" data-testid="category-panel">
          <form className="category-form" onSubmit={handleAddCategory} noValidate>
            <label className="visually-hidden" htmlFor="new-category">
              New category name
            </label>
            <input
              id="new-category"
              ref={categoryInputRef}
              className="category-input"
              type="text"
              value={categoryName}
              placeholder="New category name"
              autoComplete="off"
              aria-describedby="category-hint"
              onChange={(event) => {
                setCategoryName(event.target.value);
                if (categoryError) setCategoryError(null);
              }}
            />
            {/* Accessible name is "Add category" — distinct from the task
                form's "Add" (existing tests query /^add$/i exactly). */}
            <button className="add-button" type="submit">
              Add category
            </button>
          </form>
          <ul className="category-list">
            {sortedCategories.map((category) => (
              <li key={category.id} className="category-row">
                <span className="category-name">{category.name}</span>
                <button
                  type="button"
                  className="category-remove"
                  aria-label={`Remove category ${category.name}`}
                  onClick={() => handleRemoveCategory(category.id)}
                >
                  Remove
                </button>
              </li>
            ))}
            <li className="category-row">
              <span className="category-name">{UNCATEGORIZED_NAME}</span>
              <span className="category-fixed">fixed</span>
            </li>
          </ul>
        </div>
      )}

      <footer className="app-footer">
        <p>Saved to this browser only — reload-safe, account-free.</p>
      </footer>
    </main>
  );
}