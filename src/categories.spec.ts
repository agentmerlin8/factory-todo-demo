import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  UNCATEGORIZED_NAME,
  addCategory,
  addTask,
  groupTasks,
  isTask,
  loadCategories,
  loadTasks,
  removeCategory,
  saveTasks,
  setTaskCategory,
  subscribe,
  type Category,
  type Task,
} from "./store";

const CATS_KEY = "todo-demo:categories";
const TASKS_KEY = "todo-demo:tasks";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seedCategory(name: string): Category {
  const created = addCategory(name);
  if (!created) throw new Error(`seed failed for category "${name}"`);
  return created.category;
}

function makeTask(over: Partial<Task> & Pick<Task, "id">): Task {
  return { title: over.id, completed: false, createdAt: 1, ...over };
}

describe("addCategory", () => {
  it("trims the name and persists under the new categories key", () => {
    const result = addCategory("  Errands  ");
    expect(result?.category.name).toBe("Errands");
    expect(loadCategories()).toEqual([result?.category]);
    expect(JSON.parse(localStorage.getItem(CATS_KEY) ?? "[]")).toEqual([
      result?.category,
    ]);
  });

  it("rejects empty and whitespace-only names: null, nothing stored", () => {
    expect(addCategory("")).toBeNull();
    expect(addCategory("   ")).toBeNull();
    expect(addCategory("\t\n ")).toBeNull();
    expect(loadCategories()).toEqual([]);
    expect(localStorage.getItem(CATS_KEY)).toBeNull();
  });

  it("rejects case-insensitive duplicate names without writing", () => {
    seedCategory("Errands");
    const setSpy = vi.spyOn(Storage.prototype, "setItem");
    expect(addCategory("errands")).toBeNull();
    expect(addCategory("  ERRANDS ")).toBeNull();
    expect(setSpy).not.toHaveBeenCalled();
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
  });

  it("notifies subscribers once per successful add, never on rejection", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    addCategory("Errands");
    expect(calls).toBe(1);
    addCategory("errands");
    expect(calls).toBe(1);
    unsubscribe();
  });

  it("propagates storage WRITE failures without notifying", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => addCategory("Errands")).toThrow();
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ failures (strict mutation read)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    // Tolerant load still renders empty; the mutation path must surface it.
    expect(loadCategories()).toEqual([]);
    expect(() => addCategory("Errands")).toThrow();
  });
});

describe("loadCategories boundary validation", () => {
  it("returns empty for missing, corrupt, or non-array payloads", () => {
    expect(loadCategories()).toEqual([]);
    localStorage.setItem(CATS_KEY, "{definitely not json");
    expect(loadCategories()).toEqual([]);
    localStorage.setItem(CATS_KEY, "{}");
    expect(loadCategories()).toEqual([]);
  });

  it("drops bad entries, trims names, dedupes ids and case-insensitive names", () => {
    localStorage.setItem(
      CATS_KEY,
      JSON.stringify([
        null,
        42,
        "str",
        [],
        { id: 42, name: "numeric id" },
        { id: "a" },
        { id: "", name: "empty id" },
        { id: "b", name: 7 },
        { id: "c", name: "   " },
        { id: "ok1", name: "  Errands " },
        { id: "ok1", name: "Duplicate id" },
        { id: "ok2", name: "errands" },
      ]),
    );
    expect(loadCategories()).toEqual([{ id: "ok1", name: "Errands" }]);

    // Task boundary, same AC6 discipline: this object is a unique, non-null
    // object with a string id, so it survives every other clause in the
    // strict read — ONLY the `isTask` guard rejects it (completed is not a
    // boolean). Deleting that guard must make this assertion go red.
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([
        { id: "good-task", title: "Real", completed: false, createdAt: 2 },
        { id: "bad-task", title: "Ghost", completed: "no", createdAt: 1 },
      ]),
    );
    expect(loadTasks()).toEqual([
      { id: "good-task", title: "Real", completed: false, createdAt: 2 },
    ]);
  });

  it("tolerates an unreadable store at mount", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadCategories()).toEqual([]);
  });
});

describe("legacy task compatibility", () => {
  it("isTask still accepts tasks without categoryId", () => {
    expect(
      isTask({ id: "a", title: "t", completed: false, createdAt: 1 }),
    ).toBe(true);
  });

  it("loadTasks keeps legacy 4-field objects byte-identical (no materialized categoryId)", () => {
    const legacy = { id: "a", title: "Legacy", completed: false, createdAt: 1 };
    saveTasks([legacy]);
    expect(loadTasks()).toEqual([legacy]);
    expect("categoryId" in loadTasks()[0]).toBe(false);
  });

  it("addTask stores categoryId only for an existing category, absent otherwise", () => {
    const errands = seedCategory("Errands");
    const filed = addTask("Buy oat milk", errands.id);
    expect(filed?.categoryId).toBe(errands.id);
    expect(loadTasks()[0].categoryId).toBe(errands.id);

    const plain = addTask("Plain task");
    expect(plain && "categoryId" in plain).toBe(false);

    const bogus = addTask("Bogus category", "missing-id");
    expect(bogus && "categoryId" in bogus).toBe(false);
    expect(loadTasks().find((t) => t.title === "Bogus category")?.categoryId).toBeUndefined();
  });
});

describe("setTaskCategory", () => {
  it("assigns and unassigns, persisting a round-trip (absent, never null)", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", title: "Buy oat milk" })]);

    const assigned = setTaskCategory("a", errands.id);
    expect(assigned?.task.categoryId).toBe(errands.id);
    expect(loadTasks()[0].categoryId).toBe(errands.id);

    const unassigned = setTaskCategory("a", null);
    expect(unassigned && "categoryId" in unassigned.task).toBe(false);
    expect("categoryId" in loadTasks()[0]).toBe(false);
  });

  it("returns null for unknown task, unknown category, and no-op assignment", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    const setSpy = vi.spyOn(Storage.prototype, "setItem");

    expect(setTaskCategory("missing", errands.id)).toBeNull();
    expect(setTaskCategory("a", "missing-category")).toBeNull();
    expect(setTaskCategory("a", errands.id)).toBeNull();
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("merges a task another tab committed before the write", () => {
    const errands = seedCategory("Errands");
    seedCategory("Home");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let reads = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASKS_KEY) {
        reads += 1;
        if (reads === 2) {
          const other = {
            id: "other-tab", title: "theirs", completed: false, createdAt: 99,
          };
          const current = JSON.parse(realGet.call(this, key) || "[]");
          realSet.call(this, key, JSON.stringify([...current, other]));
        }
      }
      return realGet.call(this, key);
    });
    const result = setTaskCategory("a", null);
    vi.restoreAllMocks();
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["a", "other-tab"]);
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["a", "other-tab"]);
  });

  it("propagates storage failures without notifying or writing", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a" })]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    calls = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => setTaskCategory("a", errands.id)).toThrow();
    expect(calls).toBe(0);
    unsubscribe();
    vi.restoreAllMocks();
    expect("categoryId" in loadTasks()[0]).toBe(false);
  });

  it("propagates a categories READ failure while validating the target", () => {
    saveTasks([makeTask({ id: "a" })]);
    const realGet = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATS_KEY) {
        throw new DOMException("Storage disabled", "SecurityError");
      }
      return realGet.call(this, key);
    });
    expect(() => setTaskCategory("a", "some-id")).toThrow();
  });
});

describe("removeCategory", () => {
  it("moves its tasks to Uncategorized in the committed snapshot — no task deleted", () => {
    const errands = seedCategory("Errands");
    const home = seedCategory("Home");
    const a = addTask("Buy milk", errands.id);
    const b = addTask("Fix the tap", home.id);
    const c = addTask("Plain");

    const result = removeCategory(errands.id);
    expect(result?.category).toEqual(errands);
    expect(result?.movedTasks).toBe(1);
    // Categories store no longer has it; the other category survived.
    expect(loadCategories().map((x) => x.id)).toEqual([home.id]);
    // The committed task snapshot: assignment ABSENT, not null.
    const moved = result?.tasks.find((t) => t.id === a?.id);
    expect(moved && "categoryId" in moved).toBe(false);
    expect(result?.tasks.find((t) => t.id === b?.id)?.categoryId).toBe(home.id);
    expect(result?.tasks.find((t) => t.id === c?.id)).toBeTruthy();
    // Persisted store agrees; nothing deleted.
    expect(loadTasks().map((t) => t.id)).toEqual([a?.id, b?.id, c?.id]);
    expect("categoryId" in loadTasks()[0]).toBe(false);
  });

  it("is a no-op for an unknown id: null, no write, no notification", () => {
    seedCategory("Errands");
    const setSpy = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(removeCategory("missing")).toBeNull();
    expect(setSpy).not.toHaveBeenCalled();
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("merges a task another tab committed between the category read and the tasks write", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let catReads = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATS_KEY) {
        catReads += 1;
        if (catReads === 1) {
          const other = {
            id: "other-tab", title: "theirs", completed: false, createdAt: 99,
          };
          const current = JSON.parse(realGet.call(this, TASKS_KEY) || "[]");
          realSet.call(this, TASKS_KEY, JSON.stringify([...current, other]));
        }
      }
      return realGet.call(this, key);
    });
    const result = removeCategory(errands.id);
    vi.restoreAllMocks();
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["a", "other-tab"]);
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["a", "other-tab"]);
  });

  it("preserves a category another tab committed before the categories write", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let taskReads = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASKS_KEY) {
        taskReads += 1;
        if (taskReads === 1) {
          const current = JSON.parse(realGet.call(this, CATS_KEY) || "[]");
          const other = { id: "other-cat", name: "Other" };
          realSet.call(this, CATS_KEY, JSON.stringify([...current, other]));
        }
      }
      return realGet.call(this, key);
    });
    removeCategory(errands.id);
    vi.restoreAllMocks();
    expect(loadCategories().map((c) => c.id)).toEqual(["other-cat"]);
  });

  it("propagates a WRITE failure on the tasks store with both stores unchanged", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    calls = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => removeCategory(errands.id)).toThrow();
    expect(calls).toBe(0);
    unsubscribe();
    vi.restoreAllMocks();
    expect(loadCategories().map((c) => c.id)).toEqual([errands.id]);
    expect(loadTasks()[0].categoryId).toBe(errands.id);
  });

  it("a categories-write failure leaves the safe intermediate: tasks render as Uncategorized", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === CATS_KEY) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      realSet.call(this, key, value);
    });
    expect(() => removeCategory(errands.id)).toThrow();
    vi.restoreAllMocks();
    // Task write committed without the category write: the task has no
    // dangling reference and the categories store is intact (retry-able).
    expect("categoryId" in loadTasks()[0]).toBe(false);
    expect(loadCategories().map((c) => c.id)).toEqual([errands.id]);
  });

  it("propagates a categories READ failure before any write", () => {
    const errands = seedCategory("Errands");
    saveTasks([makeTask({ id: "a", categoryId: errands.id })]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => removeCategory(errands.id)).toThrow();
  });
});

describe("groupTasks (pure)", () => {
  const cats: Category[] = [
    { id: "home", name: "Home" },
    { id: "errands", name: "Errands" },
    { id: "bills", name: "Bills" },
  ];
  const tasks: Task[] = [
    { id: "t1", title: "t1", completed: false, createdAt: 1, categoryId: "errands" },
    { id: "t2", title: "t2", completed: true, createdAt: 3, categoryId: "errands" },
    { id: "t3", title: "t3", completed: false, createdAt: 2, categoryId: "home" },
    { id: "t4", title: "t4", completed: false, createdAt: 4 },
    { id: "t5", title: "t5", completed: true, createdAt: 5, categoryId: "bills" },
  ];

  it("orders user categories alphabetically with Uncategorized last", () => {
    const groups = groupTasks(tasks, cats, "all");
    expect(groups.map((g) => g.name)).toEqual([
      "Bills", "Errands", "Home", UNCATEGORIZED_NAME,
    ]);
    expect(groups.every((g) => g.tasks.length > 0)).toBe(true);
  });

  it("sorts newest-first inside a group", () => {
    const groups = groupTasks(tasks, cats, "all");
    expect(groups.find((g) => g.name === "Errands")?.tasks.map((t) => t.id)).toEqual([
      "t2", "t1",
    ]);
  });

  it("counts reflect the active filter and empty groups are hidden", () => {
    const active = groupTasks(tasks, cats, "active");
    expect(active.map((g) => g.name)).toEqual([
      "Errands", "Home", UNCATEGORIZED_NAME,
    ]);
    expect(active.find((g) => g.name === "Errands")?.tasks).toHaveLength(1);
    const completed = groupTasks(tasks, cats, "completed");
    expect(completed.map((g) => g.name)).toEqual(["Bills", "Errands"]);
    expect(completed.find((g) => g.name === "Bills")?.tasks).toHaveLength(1);
  });

  it("hides groups whose category has no tasks at all", () => {
    const groups = groupTasks(tasks.filter((t) => t.id !== "t3"), cats, "all");
    expect(groups.map((g) => g.name)).not.toContain("Home");
  });

  it("orphaned assignments and legacy null fall back to Uncategorized", () => {
    const orphan = makeTask({ id: "o", createdAt: 9, categoryId: "missing" });
    const legacyNull = makeTask({ id: "n", createdAt: 8, categoryId: null });
    const groups = groupTasks([...tasks, orphan, legacyNull], cats, "all");
    const uncategorized = groups.find((g) => g.categoryId === null);
    expect(uncategorized?.name).toBe(UNCATEGORIZED_NAME);
    expect(uncategorized?.tasks.map((t) => t.id)).toEqual(["o", "n", "t4"]);
  });

  it("is pure: does not mutate the inputs or their order", () => {
    const tasksBefore = tasks.map((t) => t.id);
    const catsBefore = cats.map((c) => c.id);
    const groups = groupTasks(tasks, cats, "all");
    expect(tasks.map((t) => t.id)).toEqual(tasksBefore);
    expect(cats.map((c) => c.id)).toEqual(catsBefore);
    expect(groups.find((g) => g.name === "Errands")?.tasks).not.toBe(tasks);
  });

  it("returns no groups when nothing is visible", () => {
    expect(groupTasks([], cats, "all")).toEqual([]);
    expect(
      groupTasks(
        [{ id: "x", title: "x", completed: false, createdAt: 1 }],
        cats,
        "completed",
      ),
    ).toEqual([]);
  });
});