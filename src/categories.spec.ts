import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  addCategory,
  addTask,
  addTaskWithSnapshot,
  groupTasks,
  isTask,
  loadCategories,
  loadTasks,
  removeCategory,
  saveTasks,
  setTaskCategory,
  subscribe,
  UNCATEGORIZED_ID,
  UNCATEGORIZED_NAME,
  type Category,
  type Task,
} from "./store";

/**
 * CAT-1 — category store + pure grouping.
 *
 * New tests live here (the CREATE file); the pre-existing test files are
 * byte-identical and the untouched-tests gate enforces that. The legacy
 * 4-field task shape is load-bearing: every test that does not opt in to a
 * category must keep seeing tasks WITHOUT a `categoryId` key.
 */

const CATEGORY_KEY = "todo-demo:categories";
const TASK_KEY = "todo-demo:tasks";

const task = (id: string, createdAt: number, extra: Partial<Task> = {}): Task => ({
  id,
  title: id,
  completed: false,
  createdAt,
  ...extra,
});

const cat = (id: string, name: string): Category => ({ id, name });

const seedCategories = (categories: Category[]) =>
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(categories));

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isTask backward compatibility (CAT-1 AC2)", () => {
  it("still accepts a legacy task without categoryId", () => {
    const legacy = { id: "a", title: "Legacy", completed: false, createdAt: 1 };
    expect(isTask(legacy)).toBe(true);
  });

  it("loadTasks returns legacy objects byte-for-byte (no categoryId materialized)", () => {
    const legacy = { id: "a", title: "Legacy", completed: false, createdAt: 1 };
    saveTasks([legacy]);
    const loaded = loadTasks();
    expect(loaded).toEqual([legacy]);
    expect("categoryId" in loaded[0]).toBe(false);
  });
});

describe("loadCategories sanitizes the storage boundary (CAT-1 AC6)", () => {
  it("returns [] when nothing is stored", () => {
    expect(loadCategories()).toEqual([]);
  });

  it("returns [] on invalid JSON", () => {
    localStorage.setItem(CATEGORY_KEY, "{not json");
    expect(loadCategories()).toEqual([]);
  });

  it("returns [] when the payload is not an array", () => {
    localStorage.setItem(CATEGORY_KEY, JSON.stringify({ id: "x", name: "X" }));
    expect(loadCategories()).toEqual([]);
  });

  it("drops entries with missing fields or wrong field types", () => {
    // Boundary-mutation probes (AC6): each probe entry is OBJECT-shaped with
    // a string id and is rejected ONLY by its store's per-entry guard, so
    // deleting that guard surfaces the entry instead of throwing into the
    // tolerant catch (a throw would mask the difference entirely).
    localStorage.setItem(TASK_KEY, JSON.stringify([{ id: "not-a-task", name: "Garden" }]));
    expect(loadTasks()).toEqual([]);
    localStorage.setItem(CATEGORY_KEY, JSON.stringify([{ id: "ghost", name: "" }]));
    expect(loadCategories()).toEqual([]);
    // Original mixed-shape payload: non-objects and nulls must still be
    // dropped without crashing (they throw into the tolerant read, which is
    // why the object-shaped probes above carry the guard claim).
    localStorage.setItem(
      CATEGORY_KEY,
      JSON.stringify([
        null,
        42,
        "str",
        [],
        { id: "no-name" },
        { name: "no id" },
        { id: 1, name: "wrong id type" },
        { id: "ok-id", name: 7 },
        { id: "", name: "empty id" },
        { id: "blank", name: "   " },
      ]),
    );
    expect(loadCategories()).toEqual([]);
  });

  it("keeps valid entries and drops only the malformed ones", () => {
    // Boundary-mutation probes (AC6): guard-only-rejected entries, one per
    // store, must be absent from the load result.
    localStorage.setItem(TASK_KEY, JSON.stringify([{ id: "not-a-task", name: "Garden" }]));
    expect(loadTasks()).toEqual([]);
    localStorage.setItem(CATEGORY_KEY, JSON.stringify([{ id: "ghost", name: "" }]));
    expect(loadCategories()).toEqual([]);
    const good = cat("c1", "Errands");
    localStorage.setItem(
      CATEGORY_KEY,
      JSON.stringify([null, good, { id: "bad" }, { id: 2, name: "x" }]),
    );
    expect(loadCategories()).toEqual([good]);
  });

  it("dedupes by id", () => {
    const first = cat("dup", "Errands");
    const second = cat("dup", "Home");
    localStorage.setItem(CATEGORY_KEY, JSON.stringify([first, second]));
    expect(loadCategories()).toEqual([first]);
  });

  it("dedupes case-insensitive duplicate names so the UI cannot show two 'errands'", () => {
    const first = cat("c1", "Errands");
    const second = cat("c2", " errands ");
    localStorage.setItem(CATEGORY_KEY, JSON.stringify([first, second]));
    expect(loadCategories()).toEqual([first]);
  });

  it("tolerates an unreadable store for rendering (render path only)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadCategories()).toEqual([]);
  });
});

describe("addCategory (CAT-1 AC1/AC5)", () => {
  it("trims the name, generates an id, and persists the committed snapshot", () => {
    const result = addCategory("  Errands  ");
    if (!result.ok) throw new Error("addCategory rejected a valid name");
    expect(result.category.name).toBe("Errands");
    expect(result.category.id.length).toBeGreaterThan(0);
    expect(result.categories).toEqual([result.category]);
    expect(JSON.parse(localStorage.getItem(CATEGORY_KEY) ?? "[]")).toEqual([
      result.category,
    ]);
    expect(loadCategories()).toEqual([result.category]);
  });

  it("rejects empty and whitespace-only names with a reason and no write", () => {
    for (const bad of ["", "   ", "\t\n "]) {
      expect(addCategory(bad)).toEqual({ ok: false, reason: "empty" });
    }
    expect(localStorage.getItem(CATEGORY_KEY)).toBeNull();
  });

  it("rejects case-insensitive duplicates (trimmed) with a reason and no write", () => {
    addCategory("Errands");
    const before = localStorage.getItem(CATEGORY_KEY);
    expect(addCategory("  errANDS ")).toEqual({ ok: false, reason: "duplicate" });
    expect(localStorage.getItem(CATEGORY_KEY)).toBe(before);
    expect(loadCategories()).toHaveLength(1);
  });

  it("preserves a category another tab committed before our write", () => {
    seedCategories([cat("other", "Home")]);
    const result = addCategory("Errands");
    if (!result.ok) throw new Error("addCategory rejected a valid name");
    expect(result.categories.map((c) => c.name).sort()).toEqual(["Errands", "Home"]);
    expect(loadCategories().map((c) => c.name).sort()).toEqual(["Errands", "Home"]);
  });

  it("rejects a duplicate another tab commits between the check and the write boundary", () => {
    // TOCTOU probe: the first read sees an empty store, the boundary re-read
    // sees the other tab's "Errands". A stale-snapshot implementation writes
    // a second Errands; the boundary check must refuse with no write.
    // Boundary-mutation probe (AC6): a category-shaped entry seeded as a task
    // is rejected only by isTask; it must never surface from loadTasks.
    localStorage.setItem(TASK_KEY, JSON.stringify([{ id: "not-a-task", name: "Garden" }]));
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATEGORY_KEY) {
        gets += 1;
        if (gets === 2) {
          // The concurrent payload ALSO carries a guard-only-rejected category,
          // so the final sanitized read proves isCategory ran.
          realSet.call(
            this,
            key,
            JSON.stringify([cat("theirs", "Errands"), { id: "ghost", name: "" }]),
          );
        }
      }
      return realGet.call(this, key);
    });
    expect(addCategory("Errands")).toEqual({ ok: false, reason: "duplicate" });
    expect(loadTasks()).toEqual([]);
    expect(loadCategories()).toEqual([cat("theirs", "Errands")]);
  });

  it("notifies subscribers once per success, never on a rejection", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    addCategory("Errands");
    expect(calls).toBe(1);
    addCategory("errands");
    addCategory("   ");
    expect(calls).toBe(1);
    unsubscribe();
    addCategory("Home");
    expect(calls).toBe(1);
  });

  it("propagates storage WRITE failures without mutating the store", () => {
    seedCategories([cat("c1", "Home")]);
    const before = localStorage.getItem(CATEGORY_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => addCategory("Errands")).toThrow();
    expect(localStorage.getItem(CATEGORY_KEY)).toBe(before);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ errors on the mutation path (strict read)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    // Tolerant render read still degrades; the mutation must not stay silent.
    expect(loadCategories()).toEqual([]);
    expect(() => addCategory("Errands")).toThrow();
  });
});

describe("reserved Uncategorized name (CAT-1 AC1)", () => {
  it("rejects 'uncategorized' in any casing or padding with reason 'duplicate' and no write", () => {
    for (const reserved of [
      "uncategorized",
      "UNCATEGORIZED",
      " Uncategorized ",
      "uNcAtEgOrIzEd",
    ]) {
      expect(addCategory(reserved)).toEqual({ ok: false, reason: "duplicate" });
      expect(localStorage.getItem(CATEGORY_KEY)).toBeNull();
      expect(loadCategories()).toEqual([]);
    }
  });

  it("writes nothing on rejection when the store already holds categories", () => {
    seedCategories([cat("c1", "Home")]);
    const before = localStorage.getItem(CATEGORY_KEY);
    expect(addCategory(" Uncategorized ")).toEqual({ ok: false, reason: "duplicate" });
    expect(localStorage.getItem(CATEGORY_KEY)).toBe(before);
    expect(loadCategories()).toEqual([cat("c1", "Home")]);
  });

  it("still accepts names that merely CONTAIN the reserved word", () => {
    const result = addCategory("Uncategorized-ish");
    if (!result.ok) throw new Error("addCategory over-blocked a non-reserved name");
    expect(result.category.name).toBe("Uncategorized-ish");
  });

  it("rejects the reserved name a concurrent tab commits between the check and the write boundary", () => {
    // TOCTOU probe: the other tab commits its reserved-name row AFTER we
    // enter addCategory but BEFORE the boundary re-read. The sanitized
    // re-read drops that row, so the fresh list alone cannot witness it —
    // the boundary needs the reserved-name check itself. Without it this
    // call writes a fresh "uncategorized" row.
    const concurrent = [cat("c1", "Home"), cat("theirs", "UNCATEGORIZED")];
    seedCategories([cat("c1", "Home")]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATEGORY_KEY) {
        gets += 1;
        if (gets === 1) {
          realSet.call(this, key, JSON.stringify(concurrent));
        }
      }
      return realGet.call(this, key);
    });
    expect(addCategory("uncategorized")).toEqual({ ok: false, reason: "duplicate" });
    // Nothing was committed: the concurrent payload is byte-identical.
    expect(JSON.parse(localStorage.getItem(CATEGORY_KEY) ?? "[]")).toEqual(concurrent);
  });

  it("drops a stored reserved-name row on load, orphaning its tasks to Uncategorized", () => {
    seedCategories([
      cat("reserved", "Uncategorized"),
      cat("c1", "Home"),
      cat("reserved2", "  uncategorized  "),
    ]);
    saveTasks([
      task("a", 1, { categoryId: "reserved" }),
      task("b", 2, { categoryId: "reserved2" }),
      task("c", 3, { categoryId: "c1" }),
    ]);
    expect(loadCategories()).toEqual([cat("c1", "Home")]);

    const groups = groupTasks(loadTasks(), loadCategories(), "all");
    expect(groups.map((g) => g.name)).toEqual(["Home", UNCATEGORIZED_NAME]);
    const fallback = groups.find((g) => g.id === UNCATEGORIZED_ID);
    if (!fallback) throw new Error("Uncategorized group missing");
    expect(fallback.tasks.map((t) => t.id)).toEqual(["b", "a"]);
  });
});

describe("removeCategory (CAT-1 AC4/AC5)", () => {
  const seedTwo = () => {
    seedCategories([cat("c1", "Errands"), cat("c2", "Home")]);
    saveTasks([
      task("a", 1, { categoryId: "c1" }),
      task("b", 2, { categoryId: "c2" }),
      task("c", 3),
    ]);
  };

  it("moves its tasks to Uncategorized in the COMMITTED snapshot, deleting nothing", () => {
    seedTwo();
    const result = removeCategory("c1");
    if (!result) throw new Error("removeCategory missed an existing category");
    expect(result.category).toEqual(cat("c1", "Errands"));
    expect(result.moved).toBe(1);
    expect(result.categories).toEqual([cat("c2", "Home")]);
    expect(result.tasks).toHaveLength(3); // AC4: no task deleted
    const moved = result.tasks.find((t) => t.id === "a");
    if (!moved) throw new Error("task vanished");
    expect("categoryId" in moved).toBe(false); // absent, never null
    // The returned snapshot IS what was committed — callers render from it.
    expect(result.tasks).toEqual(loadTasks());
    expect(loadCategories()).toEqual([cat("c2", "Home")]);
  });

  it("returns null for an unknown id: no write, no notification", () => {
    seedTwo();
    const beforeCats = localStorage.getItem(CATEGORY_KEY);
    const beforeTasks = localStorage.getItem(TASK_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(removeCategory("missing")).toBeNull();
    expect(localStorage.getItem(CATEGORY_KEY)).toBe(beforeCats);
    expect(localStorage.getItem(TASK_KEY)).toBe(beforeTasks);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("merges a task another tab committed at the task write boundary", () => {
    seedTwo();
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASK_KEY) {
        gets += 1;
        if (gets === 1) {
          const current = JSON.parse(realGet.call(this, key) || "[]");
          realSet.call(
            this,
            key,
            JSON.stringify([
              ...current,
              { id: "other", title: "theirs", completed: false, createdAt: 99 },
            ]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = removeCategory("c1");
    if (!result) throw new Error("removeCategory missed an existing category");
    expect(result.tasks.map((t) => t.id).sort()).toEqual(["a", "b", "c", "other"]);
    expect(loadTasks().map((t) => t.title)).toContain("theirs");
  });

  it("preserves a category another tab added at the category write boundary", () => {
    seedTwo();
    // Boundary-mutation probe (AC6): a category-shaped task entry is rejected
    // only by isTask; it must not survive the task write boundary.
    const seededTasks: Task[] = JSON.parse(localStorage.getItem(TASK_KEY) ?? "[]");
    localStorage.setItem(
      TASK_KEY,
      JSON.stringify([...seededTasks, { id: "not-a-task", name: "Garden" }]),
    );
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === CATEGORY_KEY) {
        gets += 1;
        if (gets === 2) {
          const current = JSON.parse(realGet.call(this, key) || "[]");
          // ...plus a guard-only-rejected category: the removal write must
          // sanitize, never merge raw malformed entries through.
          realSet.call(
            this,
            key,
            JSON.stringify([...current, cat("other", "Garden"), { id: "ghost", name: "" }]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = removeCategory("c1");
    if (!result) throw new Error("removeCategory missed an existing category");
    expect(result.categories.map((c) => c.name).sort()).toEqual(["Garden", "Home"]);
    expect(loadCategories().map((c) => c.name).sort()).toEqual(["Garden", "Home"]);
    // The malformed task seed is excluded from the committed snapshot too.
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("propagates a TASK write failure without touching either store", () => {
    seedTwo();
    const beforeCats = localStorage.getItem(CATEGORY_KEY);
    const beforeTasks = localStorage.getItem(TASK_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => removeCategory("c1")).toThrow();
    expect(localStorage.getItem(CATEGORY_KEY)).toBe(beforeCats);
    expect(localStorage.getItem(TASK_KEY)).toBe(beforeTasks);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ errors on the mutation path", () => {
    seedTwo();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => removeCategory("c1")).toThrow();
  });
});

describe("setTaskCategory (CAT-1 AC2/AC5)", () => {
  const seedOne = () => {
    seedCategories([cat("c1", "Errands"), cat("c2", "Home")]);
    saveTasks([task("a", 1), task("b", 2)]);
  };

  it("round-trips an assignment and returns the committed snapshot", () => {
    seedOne();
    const result = setTaskCategory("a", "c1");
    if (!result) throw new Error("setTaskCategory rejected a valid assignment");
    expect(result.task.categoryId).toBe("c1");
    expect(result.tasks).toEqual(loadTasks());
    expect(loadTasks().find((t) => t.id === "a")?.categoryId).toBe("c1");
    // The untouched sibling keeps NO categoryId key.
    const sibling = loadTasks().find((t) => t.id === "b");
    if (!sibling) throw new Error("sibling vanished");
    expect("categoryId" in sibling).toBe(false);
  });

  it("clearing with null removes the field instead of persisting null", () => {
    seedOne();
    setTaskCategory("a", "c1");
    const cleared = setTaskCategory("a", null);
    if (!cleared) throw new Error("setTaskCategory failed to clear");
    expect("categoryId" in cleared.task).toBe(false);
    const stored = loadTasks().find((t) => t.id === "a");
    if (!stored) throw new Error("task vanished");
    expect("categoryId" in stored).toBe(false);
  });

  it("returns null for an unknown task: no write, no notification", () => {
    seedOne();
    const before = localStorage.getItem(TASK_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(setTaskCategory("missing", "c1")).toBeNull();
    expect(localStorage.getItem(TASK_KEY)).toBe(before);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("returns null for an unknown category id (stale reference) with no write", () => {
    seedOne();
    const before = localStorage.getItem(TASK_KEY);
    expect(setTaskCategory("a", "ghost")).toBeNull();
    expect(localStorage.getItem(TASK_KEY)).toBe(before);
  });

  it("preserves a task another tab committed at the write boundary", () => {
    seedOne();
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === TASK_KEY) {
        gets += 1;
        if (gets === 2) {
          const current = JSON.parse(realGet.call(this, key) || "[]");
          realSet.call(
            this,
            key,
            JSON.stringify([
              ...current,
              { id: "other", title: "theirs", completed: false, createdAt: 99 },
            ]),
          );
        }
      }
      return realGet.call(this, key);
    });
    const result = setTaskCategory("a", "c1");
    if (!result) throw new Error("setTaskCategory failed");
    expect(result.tasks.map((t) => t.id).sort()).toEqual(["a", "b", "other"]);
  });

  it("propagates storage WRITE failures without mutating or notifying", () => {
    seedOne();
    const before = localStorage.getItem(TASK_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => setTaskCategory("a", "c1")).toThrow();
    expect(localStorage.getItem(TASK_KEY)).toBe(before);
    expect(calls).toBe(0);
    unsubscribe();
  });
});

describe("addTask category extension (CAT-1 AC2)", () => {
  it("stores categoryId when given and keeps the field ABSENT otherwise", () => {
    seedCategories([cat("c1", "Errands")]);
    const assigned = addTask("Buy oat milk", "c1");
    const plain = addTask("Renew passport");
    if (!assigned || !plain) throw new Error("addTask rejected a valid title");
    expect(assigned.categoryId).toBe("c1");
    expect("categoryId" in plain).toBe(false);
    expect(loadTasks().find((t) => t.id === assigned.id)?.categoryId).toBe("c1");
    const storedPlain = loadTasks().find((t) => t.id === plain.id);
    if (!storedPlain) throw new Error("plain task vanished");
    expect("categoryId" in storedPlain).toBe(false);
  });

  it("sanitizes an unknown category id to no category instead of failing the add", () => {
    const created = addTask("Buy oat milk", "ghost");
    if (!created) throw new Error("addTask rejected a valid title");
    expect("categoryId" in created).toBe(false);
  });

  it("addTaskWithSnapshot returns the committed list, including another tab's task", () => {
    saveTasks([task("other", 1)]);
    const result = addTaskWithSnapshot("Mine");
    if (!result) throw new Error("addTaskWithSnapshot rejected a valid title");
    expect(result.tasks.map((t) => t.id)).toContain("other");
    expect(result.tasks).toContainEqual(result.task);
    expect(result.tasks).toEqual(loadTasks());
  });

  it("propagates storage READ errors instead of clobbering the store", () => {
    // appendTasks re-reads at the write boundary; a read ACCESS failure must
    // propagate rather than be treated as "empty store" and overwrite.
    saveTasks([task("a", 1)]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => addTask("Mine")).toThrow();
  });
});

describe("groupTasks (CAT-1 AC3, pure)", () => {
  const categories = [cat("h", "home"), cat("e", "Errands"), cat("z", "Zoo")];

  it("orders user categories alphabetically (localeCompare) with Uncategorized last", () => {
    const groups = groupTasks(
      [
        task("t1", 1),
        task("t2", 2, { categoryId: "z" }),
        task("t3", 3, { categoryId: "e" }),
        task("t4", 4, { categoryId: "h" }),
      ],
      categories,
      "all",
    );
    expect(groups.map((g) => g.name)).toEqual([
      "Errands",
      "home",
      "Zoo",
      UNCATEGORIZED_NAME,
    ]);
    expect(groups[groups.length - 1].id).toBe(UNCATEGORIZED_ID);
  });

  it("sorts newest-first within each group and never mutates the input", () => {
    const input = [
      task("old", 1, { categoryId: "e" }),
      task("new", 3, { categoryId: "e" }),
      task("mid", 2, { categoryId: "e" }),
    ];
    const groups = groupTasks(input, categories, "all");
    expect(groups.find((g) => g.id === "e")?.tasks.map((t) => t.id)).toEqual([
      "new",
      "mid",
      "old",
    ]);
    expect(input.map((t) => t.id)).toEqual(["old", "new", "mid"]);
  });

  it("hides empty groups (no categories and no visible tasks)", () => {
    const groups = groupTasks([task("only", 1)], categories, "all");
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe(UNCATEGORIZED_ID);
    expect(groupTasks([], categories, "all")).toEqual([]);
  });

  it("reflects the active filter in group membership and counts", () => {
    const tasks = [
      task("a", 1, { categoryId: "e" }),
      task("b", 2, { categoryId: "e", completed: true }),
      task("c", 3),
      task("d", 4, { completed: true }),
    ];
    expect(groupTasks(tasks, categories, "all").map((g) => [g.id, g.tasks.length])).toEqual([
      ["e", 2],
      [UNCATEGORIZED_ID, 2],
    ]);
    expect(groupTasks(tasks, categories, "active").map((g) => [g.id, g.tasks.length])).toEqual([
      ["e", 1],
      [UNCATEGORIZED_ID, 1],
    ]);
    expect(groupTasks(tasks, categories, "completed").map((g) => [g.id, g.tasks.length])).toEqual([
      ["e", 1],
      [UNCATEGORIZED_ID, 1],
    ]);
  });

  it("routes tasks without a category AND orphaned assignments to Uncategorized", () => {
    const groups = groupTasks(
      [
        task("no-cat", 1),
        task("ghost", 2, { categoryId: "deleted-category" }),
        task("null-cat", 3, { categoryId: null }),
      ],
      categories,
      "all",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe(UNCATEGORIZED_ID);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["null-cat", "ghost", "no-cat"]);
  });

  it("tolerates malformed categoryId values without crashing", () => {
    const groups = groupTasks(
      [{ ...task("bad", 1), categoryId: 7 as unknown as string }],
      categories,
      "all",
    );
    expect(groups.map((g) => g.id)).toEqual([UNCATEGORIZED_ID]);
  });

  it("is stable for duplicate category ids in the input (no duplicate groups)", () => {
    const groups = groupTasks(
      [task("a", 1, { categoryId: "e" })],
      [cat("e", "Errands"), cat("e", "Errands")],
      "all",
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["a"]);
  });
});