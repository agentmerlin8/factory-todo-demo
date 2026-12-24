import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  addCategory,
  addTask,
  groupTasks,
  isTask,
  loadCategories,
  loadTasks,
  removeCategory,
  setTaskCategory,
  subscribe,
  type Category,
  type Task,
} from "./store";

const TASKS_KEY = "todo-demo:tasks";
const CATEGORIES_KEY = "todo-demo:categories";

const legacyTask = (id: string, createdAt: number, extra: Partial<Task> = {}): Task => ({
  id,
  title: `Title ${id}`,
  completed: false,
  createdAt,
  ...extra,
});

const seedTasks = (tasks: Task[]) =>
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
const seedCategories = (categories: unknown[]) =>
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));

const stored = (key: string) => localStorage.getItem(key);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("category store (CAT-1)", () => {
  it("addCategory trims the name and persists a new category", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const cat = addCategory("  Groceries  ");
    unsubscribe();
    expect(cat).not.toBeNull();
    expect(cat?.name).toBe("Groceries");
    expect(typeof cat?.id).toBe("string");
    expect((cat?.id ?? "").length).toBeGreaterThan(0);
    expect(loadCategories()).toEqual([cat]);
    expect(calls).toBe(1);
  });

  it("addCategory rejects empty, whitespace, and reserved Uncategorized names without writing", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(addCategory("")).toBeNull();
    expect(addCategory("   ")).toBeNull();
    expect(addCategory("\t\n ")).toBeNull();
    expect(addCategory("Uncategorized")).toBeNull();
    expect(addCategory(" uncategorized ")).toBeNull();
    unsubscribe();
    expect(spy).not.toHaveBeenCalled();
    expect(loadCategories()).toEqual([]);
    expect(calls).toBe(0);
  });

  it("addCategory rejects case-insensitive duplicates without writing", () => {
    const first = addCategory("Groceries");
    expect(first).not.toBeNull();
    const before = stored(CATEGORIES_KEY);
    const spy = vi.spyOn(Storage.prototype, "setItem");
    expect(addCategory("groceries")).toBeNull();
    expect(addCategory("  GROCERIES ")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(stored(CATEGORIES_KEY)).toBe(before);
    expect(loadCategories()).toEqual([first]);
  });

  it("addCategory rejects a duplicate that another tab committed after our render snapshot", () => {
    expect(addCategory("Errands")).not.toBeNull();
    // Another tab commits a category with the same name (different case).
    localStorage.setItem(
      CATEGORIES_KEY,
      JSON.stringify([
        ...(JSON.parse(stored(CATEGORIES_KEY) || "[]") as Category[]),
        { id: "other-tab", name: "errands" },
      ]),
    );
    expect(addCategory("ERRANDS")).toBeNull();
    expect(loadCategories().map((c) => c.name.toLowerCase())).toEqual(["errands"]);
  });

  it("removeCategory moves its tasks to Uncategorized in the committed snapshot", () => {
    seedCategories([
      { id: "c1", name: "Errands" },
      { id: "c2", name: "Work" },
    ]);
    const assigned = legacyTask("t1", 1, { categoryId: "c1" });
    const otherAssigned = legacyTask("t2", 2, { categoryId: "c2" });
    const legacy = legacyTask("t3", 3);
    seedTasks([assigned, otherAssigned, legacy]);

    const result = removeCategory("c1");
    expect(result).not.toBeNull();
    expect(result?.category).toEqual({ id: "c1", name: "Errands" });
    expect(result?.categories).toEqual([{ id: "c2", name: "Work" }]);
    expect(result?.movedTasks).toHaveLength(1);
    expect(result?.movedTasks[0]).toEqual({
      id: "t1",
      title: "Title t1",
      completed: false,
      createdAt: 1,
    });
    expect("categoryId" in (result?.movedTasks[0] ?? {})).toBe(false);
    expect(result?.tasks).toEqual([
      {
        id: "t1",
        title: "Title t1",
        completed: false,
        createdAt: 1,
      },
      otherAssigned,
      legacy,
    ]);
    expect(loadCategories()).toEqual([{ id: "c2", name: "Work" }]);
    expect(loadTasks()).toEqual(result?.tasks);
  });

  it("removeCategory of an unknown id leaves categories and tasks untouched", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    const spy = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(removeCategory("nope")).toBeNull();
    unsubscribe();
    expect(spy).not.toHaveBeenCalled();
    expect(calls).toBe(0);
    expect(loadCategories()).toHaveLength(1);
    expect(loadTasks()[0].categoryId).toBe("c1");
  });

  it("removeCategory merges a cross-tab commit between the read and the write", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const mine = legacyTask("t1", 1, { categoryId: "c1" });
    seedTasks([mine]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let catGets = 0;
    let taskGets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATEGORIES_KEY) {
        catGets += 1;
        if (catGets === 2) {
          const current = JSON.parse(realGet.call(this, key) || "[]") as unknown[];
          realSet.call(
            this,
            key,
            JSON.stringify([...current, { id: "c-other", name: "OtherTab" }]),
          );
        }
      }
      if (key === TASKS_KEY) {
        taskGets += 1;
        if (taskGets === 1) {
          const current = JSON.parse(realGet.call(this, key) || "[]") as unknown[];
          realSet.call(
            this,
            key,
            JSON.stringify([
              ...current,
              {
                id: "t-other",
                title: "Other tab task",
                completed: false,
                createdAt: 9,
                categoryId: "c1",
              },
            ]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = removeCategory("c1");
    vi.restoreAllMocks();
    expect(result).not.toBeNull();
    // The concurrently added category survives; only the removed one is gone.
    expect(result?.categories).toEqual([{ id: "c-other", name: "OtherTab" }]);
    // The concurrently added task survives AND loses its dangling assignment.
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["t-other", "t1"]);
    for (const task of result?.tasks ?? []) {
      expect("categoryId" in task).toBe(false);
    }
    expect(loadCategories()).toEqual(result?.categories);
    expect(loadTasks()).toEqual(result?.tasks);
  });

  it("removeCategory preserves a task another tab commits during the categories write", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      realSet.call(this, key, value);
      if (key === CATEGORIES_KEY) {
        const current = JSON.parse(realGet.call(this, TASKS_KEY) || "[]") as unknown[];
        realSet.call(
          this,
          TASKS_KEY,
          JSON.stringify([
            ...current,
            {
              id: "t-tab-b",
              title: "Other tab task",
              completed: false,
              createdAt: 5,
              categoryId: "c1",
            },
          ]),
        );
      }
    });
    const result = removeCategory("c1");
    vi.restoreAllMocks();
    expect(result).not.toBeNull();
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["t-tab-b", "t1"]);
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["t-tab-b", "t1"]);
    for (const task of loadTasks()) {
      expect("categoryId" in task).toBe(false);
    }
    for (const task of result?.tasks ?? []) {
      expect("categoryId" in task).toBe(false);
    }
  });

  it("removeCategory preserves a category another tab commits during the tasks read", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let taskGets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASKS_KEY) {
        taskGets += 1;
        if (taskGets === 1) {
          const current = JSON.parse(realGet.call(this, CATEGORIES_KEY) || "[]") as unknown[];
          realSet.call(
            this,
            CATEGORIES_KEY,
            JSON.stringify([...current, { id: "c-tab", name: "OtherTab" }]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = removeCategory("c1");
    vi.restoreAllMocks();
    expect(result).not.toBeNull();
    expect(result?.categories).toEqual([{ id: "c-tab", name: "OtherTab" }]);
    expect(loadCategories()).toEqual([{ id: "c-tab", name: "OtherTab" }]);
  });

  it("removeCategory tasks-write failure leaves no partial write", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const original = legacyTask("t1", 1, { categoryId: "c1" });
    seedTasks([original]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const realSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === TASKS_KEY) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      realSet.call(this, key, value);
    });
    expect(() => removeCategory("c1")).toThrow();
    unsubscribe();
    spy.mockRestore();
    expect(calls).toBe(0);
    expect(loadCategories()).toEqual([{ id: "c1", name: "Errands" }]);
    expect(loadTasks()).toEqual([original]);
  });

  it("removeCategory categories-write failure after tasks write leaves the safe intermediate", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const realSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === CATEGORIES_KEY) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      realSet.call(this, key, value);
    });
    expect(() => removeCategory("c1")).toThrow();
    unsubscribe();
    spy.mockRestore();
    expect(calls).toBe(0);
    // Safe intermediate by construction: the TASKS write already committed, so
    // the task is moved to Uncategorized while the category row still lists.
    // Orphaned assignments render as Uncategorized (AC2/AC6), so the partial
    // state is never a removed category with live assignments.
    expect(loadCategories()).toEqual([{ id: "c1", name: "Errands" }]);
    const tasks = loadTasks();
    expect(tasks.map((t) => t.id)).toEqual(["t1"]);
    expect("categoryId" in tasks[0]).toBe(false);
  });

  it("removeCategory propagates storage READ errors without mutating the stores", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => removeCategory("c1")).toThrow();
    spy.mockRestore();
    expect(loadCategories()).toEqual([{ id: "c1", name: "Errands" }]);
    expect(loadTasks()[0].categoryId).toBe("c1");
  });

  it("removeCategory propagates storage WRITE failures without notifying or altering tasks", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1, { categoryId: "c1" })]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => removeCategory("c1")).toThrow();
    unsubscribe();
    spy.mockRestore();
    expect(calls).toBe(0);
    expect(loadCategories()).toEqual([{ id: "c1", name: "Errands" }]);
    expect(loadTasks()[0].categoryId).toBe("c1");
  });

  it("setTaskCategory assigns and clears a category round-trip", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const original = legacyTask("t1", 1);
    seedTasks([original]);

    const assigned = setTaskCategory("t1", "c1");
    expect(assigned).not.toBeNull();
    expect(assigned?.task.categoryId).toBe("c1");
    expect(assigned?.task).toEqual({ ...original, categoryId: "c1" });
    expect(assigned?.tasks).toEqual([{ ...original, categoryId: "c1" }]);
    expect(loadTasks()).toEqual([{ ...original, categoryId: "c1" }]);

    const cleared = setTaskCategory("t1", null);
    expect(cleared).not.toBeNull();
    expect(cleared?.task).toEqual(original);
    expect("categoryId" in (cleared?.task ?? {})).toBe(false);
    expect(loadTasks()).toEqual([original]);
  });

  it("setTaskCategory preserves siblings and a concurrent commit at the write boundary", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const a = legacyTask("a", 1);
    const b = legacyTask("b", 2);
    seedTasks([a, b]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let taskGets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASKS_KEY) {
        taskGets += 1;
        if (taskGets === 2) {
          const current = JSON.parse(realGet.call(this, key) || "[]") as unknown[];
          realSet.call(
            this,
            key,
            JSON.stringify([
              ...current,
              {
                id: "other-tab",
                title: "Other tab task",
                completed: false,
                createdAt: 3,
              },
            ]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = setTaskCategory("a", "c1");
    vi.restoreAllMocks();
    expect(result?.tasks.map((t) => t.id).sort()).toEqual([
      "a",
      "b",
      "other-tab",
    ]);
    expect(result?.tasks.find((t) => t.id === "a")?.categoryId).toBe("c1");
    expect(loadTasks()).toEqual(result?.tasks);
  });

  it("setTaskCategory treats an unknown category id as Uncategorized", () => {
    const original = legacyTask("t1", 1);
    seedTasks([original]);
    const result = setTaskCategory("t1", "missing-category");
    expect(result).not.toBeNull();
    expect(result?.task).toEqual(original);
    expect("categoryId" in (result?.task ?? {})).toBe(false);
    expect(loadTasks()).toEqual([original]);
  });

  it("setTaskCategory returns null for an unknown task id without writing", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1)]);
    const spy = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(setTaskCategory("missing", "c1")).toBeNull();
    unsubscribe();
    expect(spy).not.toHaveBeenCalled();
    expect(calls).toBe(0);
  });

  it("setTaskCategory propagates storage READ errors (strict mutation read)", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([legacyTask("t1", 1)]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => setTaskCategory("t1", "c1")).toThrow();
  });

  it("setTaskCategory propagates storage WRITE failures without notifying", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const original = legacyTask("t1", 1);
    seedTasks([original]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => setTaskCategory("t1", "c1")).toThrow();
    unsubscribe();
    spy.mockRestore();
    expect(calls).toBe(0);
    expect(loadTasks()).toEqual([original]);
  });

  it("loadCategories tolerates a storage READ error and returns an empty list", () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadCategories()).toEqual([]);
  });

  it("loadTasks keeps legacy tasks without categoryId byte-identical", () => {
    const legacy = {
      id: "a",
      title: "Legacy",
      completed: false,
      createdAt: 1,
    };
    seedTasks([legacy as Task]);
    const loaded = loadTasks();
    expect(loaded).toEqual([legacy]);
    expect("categoryId" in loaded[0]).toBe(false);
  });

  it("isTask still accepts legacy four-field tasks and category-bearing tasks", () => {
    const base = { id: "x", title: "t", completed: false, createdAt: 1 };
    expect(isTask(base)).toBe(true);
    expect(isTask({ ...base, categoryId: "c1" })).toBe(true);
    expect(isTask({ ...base, categoryId: null })).toBe(true);
  });

  it("addTask with an existing categoryId persists the assignment", () => {
    const cat = addCategory("Work");
    if (!cat) throw new Error("category creation failed");
    const task = addTask("File the report", cat.id);
    expect(task).not.toBeNull();
    expect(task?.categoryId).toBe(cat.id);
    expect(loadTasks()).toEqual([task]);
  });

  it("addTask without a category omits the categoryId property", () => {
    const task = addTask("Plain task");
    expect(task).not.toBeNull();
    expect(task && "categoryId" in task).toBe(false);
    const loaded = loadTasks();
    expect(loaded).toEqual([
      {
        id: task?.id,
        title: "Plain task",
        completed: false,
        createdAt: task?.createdAt,
      },
    ]);
    expect("categoryId" in loaded[0]).toBe(false);
  });

  it("addTask with an unknown categoryId omits the assignment", () => {
    const task = addTask("Orphan", "missing");
    expect(task).not.toBeNull();
    expect(task && "categoryId" in task).toBe(false);
    expect("categoryId" in (loadTasks()[0] ?? {})).toBe(false);
  });

  it("addTask propagates storage READ errors at the write boundary when a category is chosen", () => {
    seedCategories([{ id: "c1", name: "Work" }]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => addTask("Chosen", "c1")).toThrow();
    unsubscribe();
    expect(calls).toBe(0);
  });
});

describe("category storage boundary sanitization (CAT-1 AC6)", () => {
  it("loadCategories tolerates invalid JSON and drops guard-only malformed entries in both stores", () => {
    // Invalid JSON must not crash and must fall back to no categories.
    localStorage.setItem(CATEGORIES_KEY, "{not json");
    // Guard-only probes: each passes every other loop clause and is rejected
    // ONLY by its own type guard (!isCategory / !isTask).
    localStorage.setItem(TASKS_KEY, JSON.stringify([{ id: "ghost-task", name: "Ghost" }]));
    expect(loadCategories()).toEqual([]);
    expect(loadTasks()).toEqual([]);

    const goodCat = { id: "good", name: "Groceries" };
    const ghostCat = { id: "ghost", name: "" };
    const goodTask = legacyTask("ok", 1);
    localStorage.setItem(
      CATEGORIES_KEY,
      JSON.stringify([goodCat, ghostCat]),
    );
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([
        goodTask,
        { id: "ghost-task", name: "Ghost" },
      ]),
    );
    expect(loadCategories()).toEqual([goodCat]);
    expect(loadTasks()).toEqual([goodTask]);
  });

  it("loadCategories drops wrong field types and dedupes ids and names with paired guard-only probes", () => {
    localStorage.setItem(
      CATEGORIES_KEY,
      JSON.stringify([
        { id: "c1", name: "Errands" },
        { id: "c1", name: "Duplicate id" },
        { id: "c2", name: "ERRANDS" },
        { id: 7, name: "Bad id" },
        { id: "c3", name: 42 },
        { id: "ghost", name: "" },
      ]),
    );
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([
        legacyTask("ok", 1),
        { id: "ghost-task", name: "Ghost" },
      ]),
    );
    expect(loadCategories()).toEqual([{ id: "c1", name: "Errands" }]);
    expect(loadTasks()).toEqual([legacyTask("ok", 1)]);
  });
});

describe("groupTasks (CAT-1 pure grouping)", () => {
  const cats: Category[] = [
    { id: "c-z", name: "Zebra" },
    { id: "c-a", name: "Alpha" },
    { id: "c-m", name: "Mango" },
  ];

  it("groupTasks orders user categories alphabetically with Uncategorized last", () => {
    const tasks: Task[] = [
      legacyTask("t1", 1, { categoryId: "c-z" }),
      legacyTask("t2", 2, { categoryId: "c-a" }),
      legacyTask("t3", 3, { categoryId: "c-m" }),
      legacyTask("t4", 4),
    ];
    const groups = groupTasks(tasks, cats, "all");
    expect(groups.map((g) => g.name)).toEqual([
      "Alpha",
      "Mango",
      "Zebra",
      "Uncategorized",
    ]);
  });

  it("groupTasks counts reflect the active filter", () => {
    const tasks: Task[] = [
      legacyTask("w1", 1, { categoryId: "c-a" }),
      legacyTask("w2", 2, { categoryId: "c-a", completed: true }),
      legacyTask("u1", 3),
      legacyTask("u2", 4, { completed: true }),
    ];
    const categories: Category[] = [{ id: "c-a", name: "Alpha" }];
    const all = groupTasks(tasks, categories, "all");
    expect(all.map((g) => [g.name, g.count])).toEqual([
      ["Alpha", 2],
      ["Uncategorized", 2],
    ]);
    const active = groupTasks(tasks, categories, "active");
    expect(active.map((g) => [g.name, g.count])).toEqual([
      ["Alpha", 1],
      ["Uncategorized", 1],
    ]);
    const completed = groupTasks(tasks, categories, "completed");
    expect(completed.map((g) => [g.name, g.count])).toEqual([
      ["Alpha", 1],
      ["Uncategorized", 1],
    ]);
  });

  it("groupTasks sorts tasks newest-first inside each group", () => {
    const tasks: Task[] = [
      legacyTask("old", 1, { categoryId: "c-a" }),
      legacyTask("new", 3, { categoryId: "c-a" }),
      legacyTask("mid", 2, { categoryId: "c-a" }),
      legacyTask("u-old", 4),
      legacyTask("u-new", 9),
    ];
    const categories: Category[] = [{ id: "c-a", name: "Alpha" }];
    const groups = groupTasks(tasks, categories, "all");
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["new", "mid", "old"]);
    expect(groups[1].tasks.map((t) => t.id)).toEqual(["u-new", "u-old"]);
  });

  it("groupTasks hides empty groups", () => {
    const tasks: Task[] = [
      legacyTask("t1", 1, { categoryId: "c-a" }),
      legacyTask("t2", 2),
    ];
    const groups = groupTasks(tasks, cats, "all");
    expect(groups.map((g) => g.name)).toEqual(["Alpha", "Uncategorized"]);
  });

  it("groupTasks returns no groups when the filter matches nothing or tasks are empty", () => {
    const tasks: Task[] = [legacyTask("t1", 1, { completed: true })];
    expect(groupTasks(tasks, cats, "active")).toEqual([]);
    expect(groupTasks([], cats, "all")).toEqual([]);
    expect(groupTasks([], cats, "completed")).toEqual([]);
  });

  it("groupTasks falls back to Uncategorized for orphaned and absent category assignments", () => {
    const tasks: Task[] = [
      legacyTask("t1", 1, { categoryId: "c-a" }),
      legacyTask("t2", 2, { categoryId: "gone-category" }),
      legacyTask("t3", 3),
    ];
    const categories: Category[] = [{ id: "c-a", name: "Alpha" }];
    const groups = groupTasks(tasks, categories, "all");
    expect(groups.map((g) => g.name)).toEqual(["Alpha", "Uncategorized"]);
    expect(groups[1].tasks.map((t) => t.id)).toEqual(["t3", "t2"]);
  });

  it("groupTasks treats legacy tasks without categoryId as Uncategorized", () => {
    const tasks: Task[] = [legacyTask("a", 1), legacyTask("b", 2)];
    const groups = groupTasks(tasks, cats, "all");
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Uncategorized");
    expect(groups[0].count).toBe(2);
  });

  it("groupTasks is pure and does not mutate its inputs", () => {
    const inputTasks: Task[] = [
      legacyTask("old", 1, { categoryId: "c-z" }),
      legacyTask("new", 2, { categoryId: "c-z" }),
    ];
    const inputCats: Category[] = [
      { id: "c-z", name: "Zebra" },
      { id: "c-a", name: "Alpha" },
    ];
    const taskCopy = [...inputTasks];
    const catCopy = [...inputCats];
    const groups = groupTasks(inputTasks, inputCats, "all");
    expect(inputTasks).toEqual(taskCopy);
    expect(inputCats).toEqual(catCopy);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["new", "old"]);
  });
});
