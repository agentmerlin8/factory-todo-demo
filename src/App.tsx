import { useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  addCategory,
  addTask,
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
 * TOD-4 — delete a task; TOD-5 — filter view; CAT-1 — task categories
 * (grouped list, manage panel, per-task category selects). Form + list on
 * the store seam (src/store.ts is the only module touching localStorage).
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
  const [filter, setFilter] = useState<Filter>(() => loadFilter());
  const [categories, setCategories] = useState<Category[]>(() => loadCategories());
  const [addCategoryId, setAddCategoryId] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  // Category rejection shares the assertive alert; "" = no error.
  const [categoryError, setCategoryError] = useState<"" | "blank" | "duplicate">("");
  const [manageOpen, setManageOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [rejected, setRejected] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  // Polite live region: every successful mutation is announced, not just
  // errors. A sighted user sees the list change; a screen-reader user must
  // be told, or the action is silent (round-5 finding).
  const [announcement, setAnnouncement] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);
  // Monotonic addition sequence: under a filter that HIDES new tasks
  // (Completed), the visible count never changes on add, so same-title
  // adds would produce identical live-region text and the second success
  // would never re-announce (round-2 finding). The sequence guarantees
  // distinct text per add regardless of view.
  const addSeq = useRef(0);
  // TOD-5 AC2: the visible list is the filtered subset; the count reflects
  // it. `tasks` stays the FULL committed list so filtering never touches
  // task data (AC4) and hidden tasks survive mutations.
  const visible = filterTasks(tasks, filter);
  // CAT-1 AC3: grouped view; group sizes already reflect the active filter.
  const groups = groupTasks(tasks, categories, filter);
  const sortedCategories = [...categories].sort((a, b) => a.name.localeCompare(b.name));

  // Alert gating: every success path clears ALL three flags (stale-alert-flag gate).
  function clearAlerts() { setRejected(false); setCategoryError(""); setStorageFailed(false); }
  function failStorage() { setRejected(false); setCategoryError(""); setStorageFailed(true); }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const task = addTask(title, addCategoryId || null);
      if (!task) {
        // AC2: empty/whitespace rejected — no task created, input keeps focus.
        setRejected(true);
        inputRef.current?.focus();
        return;
      }
      // Read back from the store, not from React state: another tab may have
      // persisted tasks since this component last rendered. Spreading stale
      // `tasks` would silently drop them until reload. Order at the view
      // boundary so adds and reloads both render newest-first (TOD-2 AC1).
      const next = sortNewestFirst(loadTasks());
      setTasks(next);
      setTitle("");
      setRejected(false);
      setCategoryError("");
      setStorageFailed(false);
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
      setAddCategoryId("");
      inputRef.current?.focus();
    } catch {
      setRejected(false);
      setCategoryError("");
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
      setStorageFailed(false);
      // A successful mutation also clears any pending blank-input rejection:
      // the shared alert prioritizes `rejected`, which would otherwise keep
      // showing "Give the task a name" after a successful toggle (round-1
      // finding; same class as the failure-path masking fixed in TOD-3).
      setRejected(false);
      setCategoryError("");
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
      setCategoryError("");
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
      setStorageFailed(false);
      // Clear a pending blank-input rejection on success too — a stale
      // assertive "Give the task a name" after a successful delete is
      // misleading (round-1 finding, same class as the toggle path).
      setRejected(false);
      setCategoryError("");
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
      // still holds it — no silent loss. Shared assertive alert; clear the
      // blank-input flag first so it cannot mask the storage error.
      setRejected(false);
      setCategoryError("");
      setStorageFailed(true);
    }
  }

  function handleFilter(next: Filter) {
    try {
      // AC4: persist ONLY the filter key — never the task data. The visible
      // subset is derived from the full `tasks` state at render time.
      saveFilter(next);
      setFilter(next);
      setRejected(false);
      setCategoryError("");
      setStorageFailed(false);
      // Announce the new view and its filtered count (polite region). The
      // label + count differ per selection, so switches always re-announce.
      const count = filterTasks(tasks, next).length;
      setAnnouncement(
        `Showing ${viewLabel(next)}. ${count} ${count === 1 ? "task" : "tasks"}.`,
      );
    } catch {
      // A failed persist leaves the selection unchanged — no unsaved view
      // is ever shown. Shared assertive alert; clear the blank-input flag
      // first so it cannot mask the storage error.
      setRejected(false);
      setCategoryError("");
      setStorageFailed(true);
    }
  }

  function handleAddCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const result = addCategory(newCategoryName);
      if (!result) {
        // AC1: blank and case-insensitive duplicates are rejected; the draft
        // stays in the input for editing.
        setCategoryError(newCategoryName.trim() ? "duplicate" : "blank");
        categoryInputRef.current?.focus();
        return;
      }
      setCategories(result.categories);
      setNewCategoryName("");
      clearAlerts();
      setAnnouncement(`Added category ${result.category.name}. ${result.categories.length} ${result.categories.length === 1 ? "category" : "categories"}.`);
      categoryInputRef.current?.focus();
    } catch {
      failStorage();
      categoryInputRef.current?.focus();
    }
  }

  function handleRemoveCategory(id: string) {
    try {
      const result = removeCategory(id);
      if (!result) {
        // Another tab already removed it: drop the stale row silently.
        setCategories((prev) => prev.filter((c) => c.id !== id));
        if (addCategoryId === id) setAddCategoryId("");
        return;
      }
      // Render from the COMMITTED snapshots (two-store write) — no readback.
      setCategories(result.categories);
      setTasks(sortNewestFirst(result.tasks));
      if (addCategoryId === id) setAddCategoryId("");
      clearAlerts();
      setAnnouncement(`Removed category ${result.category.name}. ${result.movedTasks} ${result.movedTasks === 1 ? "task" : "tasks"} moved to ${UNCATEGORIZED_NAME}. ${result.categories.length} ${result.categories.length === 1 ? "category" : "categories"} left.`);
      // The remove control just unmounted: land on a surviving control.
      (categoryInputRef.current ?? inputRef.current)?.focus();
    } catch {
      failStorage();
    }
  }

  function handleSetTaskCategory(id: string, value: string) {
    try {
      const result = setTaskCategory(id, value === "" ? null : value);
      if (!result) return; // no-op or stale row: nothing happened, stay silent
      setTasks(sortNewestFirst(result.tasks));
      clearAlerts();
      const name = categories.find((c) => c.id === result.task.categoryId)?.name ?? UNCATEGORIZED_NAME;
      const inGroup = result.tasks.filter((t) => (t.categoryId ?? null) === (result.task.categoryId ?? null)).length;
      setAnnouncement(`Moved ${result.task.title} to ${name}. ${inGroup} ${inGroup === 1 ? "task" : "tasks"} in ${name}.`);
      // The row may remount under another group: re-focus its select, else the input.
      queueMicrotask(() => (document.getElementById(`task-category-${id}`) ?? inputRef.current)?.focus());
    } catch {
      failStorage();
    }
  }

  function alertMessage(): string {
    if (rejected) return "Give the task a name — blank tasks don’t count.";
    if (categoryError === "blank") return "Give the category a name — blank categories don’t count.";
    if (categoryError === "duplicate") return "That category already exists — names are case-insensitive.";
    return storageFailed ? "Task couldn’t be saved. Check browser storage and try again." : "Press Enter or hit Add. Everything stays in this browser.";
  }

  const alertActive = rejected || categoryError !== "" || storageFailed;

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
          {/* CAT-1 AC2: category at add time, default Uncategorized. Only
              mounted when a category exists — with none, Uncategorized is
              the only possible group and the control would be meaningless. */}
          {categories.length > 0 && (
            <select className="category-select" aria-label="Category for new task" value={addCategoryId} onChange={(event) => setAddCategoryId(event.target.value)}>
              <option value="">{UNCATEGORIZED_NAME}</option>{sortedCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <button className="add-button" type="submit">
            Add
          </button>
        </div>
        <p id="add-hint" className={alertActive ? "add-hint add-hint--error" : "add-hint"} role={alertActive ? "alert" : undefined}>{alertMessage()}</p>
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
        {groups.length > 0 ? (
          groups.map((group) => (
            <section key={group.categoryId ?? "uncategorized"} className="task-group" aria-label={`${group.name}, ${group.tasks.length} ${group.tasks.length === 1 ? "task" : "tasks"}`}>
              <h2 className="group-heading">{group.name}{" "}<span className="group-count">({group.tasks.length})</span></h2>
              <ul className="task-list">
                {/* ONE row per task: controlled checkbox (reverts on a failed persist, AC5),
                    clickable title label, named delete button, and CAT-1's
                    per-task select — an orphaned assignment reads Uncategorized. */}
                {group.tasks.map((task) => (
                  <li key={task.id} className={task.completed ? "task-item task-item--completed" : "task-item"}>
                    <input id={`task-toggle-${task.id}`} type="checkbox" checked={task.completed} onChange={() => handleToggle(task.id)} />
                    <label className="task-title" htmlFor={`task-toggle-${task.id}`}>{task.title}</label>
                    {categories.length > 0 && (
                      <select id={`task-category-${task.id}`} className="category-select" aria-label={`Category for ${task.title}`} value={categories.find((c) => c.id === task.categoryId)?.id ?? ""} onChange={(event) => handleSetTaskCategory(task.id, event.target.value)}>
                        <option value="">{UNCATEGORIZED_NAME}</option>{sortedCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    )}
                    <button id={`task-delete-${task.id}`} type="button" className="task-delete" aria-label={`Delete ${task.title}`} onClick={() => handleDelete(task.id)} />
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

      {/* CAT-1 — manage categories: add on the fly, remove one (its tasks fall
          back to Uncategorized), Uncategorized shown as fixed. After the list
          in DOM order so the pre-existing keyboard-order tests hold. */}
      <section className="manage-section" aria-label="Categories">
        <button type="button" className="filter-button manage-toggle" aria-expanded={manageOpen} onClick={() => setManageOpen((open) => !open)}>
          {manageOpen ? "Hide categories" : "Manage categories"}
        </button>
        {manageOpen && (
          <div className="manage-panel">
            <form className="manage-add-form" onSubmit={handleAddCategory} noValidate>
              <label className="visually-hidden" htmlFor="new-category">New category name</label>
              <div className="add-row manage-add-row">
                <input id="new-category" ref={categoryInputRef} className="add-input" type="text" value={newCategoryName} onChange={(event) => { setNewCategoryName(event.target.value); if (categoryError) setCategoryError(""); }} placeholder="New category name" autoComplete="off" aria-invalid={categoryError !== ""} aria-describedby="add-hint" />
                <button className="add-button" type="submit">Add category</button>
              </div>
            </form>
            <ul className="category-list">
              {sortedCategories.map((c) => (
                <li key={c.id} className="category-item"><span className="category-name">{c.name}</span><button type="button" className="task-delete" aria-label={`Remove category ${c.name}`} onClick={() => handleRemoveCategory(c.id)} /></li>
              ))}
              <li className="category-item category-item--fixed"><span className="category-name">{UNCATEGORIZED_NAME}</span><span className="category-fixed-note">fixed</span></li>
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