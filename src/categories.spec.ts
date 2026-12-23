import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  addCategory,
  addTask,
  addTaskWithSnapshot,
  groupTasks,
  isCategory,
  isTask,
  loadCategories,
  loadTasks,
  removeCategory,
  setTaskCategory,
  subscribe,
  UNCATEGORIZED_NAME,
  type Category,
  type Task,
} from "./store";

const CATS_KEY = "todo-demo:categories";
const TASKS_KEY = "todo-demo:tasks";

const cat = (id: string, name: string): Category => ({ id, name });

function seedCategoriesRaw(raw: string): void {
  localStorage.setItem(CATS_KEY, raw);
}

function seedCategories(categories: Category[]): void {
  seedCategoriesRaw(JSON.stringify(categories));
}

function serializeCategories(categories: Category[]): string {
  return JSON.stringify(categories);
}

function seedGhostTask(): void {
  localStorage.setItem(
    TASKS_KEY,
    JSON.stringify([{ id: "ghost-task", name: "Ghost" }]),
  );
}

function seedRemoveWorld(): void {
  seedCategories([cat("home", "Home"), cat("work", "Work")]);
  localStorage.setItem(
    TASKS_KEY,
    JSON.stringify([
      { id: "t1", title: "Fix tap", completed: false, createdAt: 3, categoryId: "home" },
      { id: "t2", title: "Buy milk", completed: false, createdAt: 2, categoryId: "work" },
      { id: "t3", title: "Legacy", completed: true, createdAt: 1 },
    ]),
  );
}

function seedSetWorld(): void {
  seedCategories([cat("home", "Home"), cat("work", "Work")]);
  localStorage.setItem(
    TASKS_KEY,
    JSON.stringify([
      { id: "t1", title: "Fix tap", completed: false, createdAt: 3, categoryId: "home" },
      { id: "t2", title: "Legacy", completed: false, createdAt: 2 },
    ]),
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CAT-1 storage boundary — loadCategories", () => {
  it("returns [] when nothing is stored", () => {
    expect(loadCategories()).toEqual([]);
  });

  it("returns [] on invalid JSON", () => {
    seedCategoriesRaw("{not json");
    expect(loadCategories()).toEqual([]);
  });

  it("returns [] when the stored value is not an array", () => {
    seedCategoriesRaw(JSON.stringify(cat("a", "Home")));
    expect(loadCategories()).toEqual([]);
  });

  // Guard-only-rejected seeds: every entry below is an object that passes
  // every OTHER clause of readCategoriesStrict (unique id shape, dedupe,
  // trim/name checks where applicable) and is rejected ONLY by the named
  // guard. Each test deep-equals the clean result so the bad entry is
  // asserted ABSENT.

  it("drops an entry rejected only by the category guard (missing name)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, { id: "ghost" }]));
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops an entry with a non-string name (isCategory type guard)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, { id: "ghost", name: 42 }]));
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops an entry with an empty name (isCategory trim guard)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, { id: "ghost", name: "" }]));
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops an entry with a whitespace-only name (isCategory trim guard)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, { id: "ghost", name: "   " }]));
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops an entry with an empty id (id.length guard)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, { id: "", name: "Ghost" }]));
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops an entry whose id is not a string even with a length property", () => {
    // Rejected ONLY by typeof c.id === "string": the array has length > 0,
    // so deleting the type check lets it through.
    const good = cat("ok", "Errands");
    seedCategoriesRaw(
      JSON.stringify([good, { id: ["ghost"], name: "Ghost" }]),
    );
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("drops null entries without crashing (object/null guard)", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(JSON.stringify([good, null]));
    expect(loadCategories()).toEqual([good]);
  });

  it("drops duplicate ids, keeping the first", () => {
    seedCategories([
      cat("a", "Home"),
      cat("a", "Work"),
    ]);
    expect(loadCategories()).toEqual([cat("a", "Home")]);
  });

  it("drops case-insensitive duplicate names, keeping the first", () => {
    seedCategories([
      cat("a", "Home"),
      cat("b", "home"),
    ]);
    expect(loadCategories()).toEqual([cat("a", "Home")]);
  });

  it("trims stored names at the boundary", () => {
    seedCategories([cat("a", "  Errands  ")]);
    expect(loadCategories()).toEqual([cat("a", "Errands")]);
  });

  it("drops duplicate names that collide only after trimming and casing", () => {
    seedCategories([
      cat("a", "Home"),
      cat("b", "  home  "),
    ]);
    expect(loadCategories()).toEqual([cat("a", "Home")]);
  });

  it("keeps valid entries and drops only the malformed ones", () => {
    const good = cat("ok", "Errands");
    seedCategoriesRaw(
      JSON.stringify([good, { id: "ghost", name: "" }, cat("ok", "Home")]),
    );
    seedGhostTask();
    expect(loadCategories()).toEqual([good]);
    expect(loadTasks()).toEqual([]);
  });

  it("isCategory accepts a valid category and rejects guard-only shapes", () => {
    expect(isCategory(cat("a", "Home"))).toBe(true);
    expect(isCategory({ id: "a", name: "" })).toBe(false);
    expect(isCategory({ id: "a", name: 42 })).toBe(false);
    expect(isCategory({ id: "", name: "Home" })).toBe(false);
    expect(isCategory({ name: "Home" })).toBe(false);
    expect(isCategory(null)).toBe(false);
  });

  it("isTask still accepts legacy tasks without categoryId (unchanged)", () => {
    expect(
      isTask({ id: "a", title: "Legacy", completed: false, createdAt: 1 }),
    ).toBe(true);
    seedCategoriesRaw("[]");
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([{ id: "a", title: "Legacy", completed: false, createdAt: 1 }]),
    );
    expect(loadTasks()).toEqual([
      { id: "a", title: "Legacy", completed: false, createdAt: 1 },
    ]);
  });
});

describe("CAT-1 — addCategory", () => {
  it("trims the name, persists it, and returns the committed snapshot", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const result = addCategory("  Errands  ");
    expect(result).not.toBeNull();
    expect(result?.category.name).toBe("Errands");
    expect(result?.category.id.length).toBeGreaterThan(0);
    expect(result?.categories).toEqual([result?.category]);
    expect(loadCategories()).toEqual([result?.category]);
    expect(JSON.parse(localStorage.getItem(CATS_KEY) ?? "[]")).toEqual(
      result?.categories,
    );
    expect(calls).toBe(1);
    unsubscribe();
  });

  it("rejects empty and whitespace-only names: null, no write, no notification", () => {
    const writes = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(addCategory("")).toBeNull();
    expect(addCategory("   ")).toBeNull();
    expect(addCategory("\t\n ")).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(loadCategories()).toEqual([]);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("rejects case-insensitive duplicates of existing names", () => {
    const first = addCategory("Errands");
    const writes = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(addCategory("  ERRANDS ")).toBeNull();
    expect(addCategory("errands")).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(loadCategories()).toEqual([first?.category]);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("preserves a category another tab committed before our write", () => {
    seedCategories([cat("other", "FromOtherTab")]);
    const result = addCategory("Mine");
    expect(result?.categories.map((c) => c.name).sort()).toEqual([
      "FromOtherTab",
      "Mine",
    ]);
    expect(loadCategories().map((c) => c.name).sort()).toEqual([
      "FromOtherTab",
      "Mine",
    ]);
  });

  it("merges a commit landing between the first read and the write", () => {
    seedCategories([cat("a", "Home")]);
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let gets = 0;
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (key === CATS_KEY) {
          gets += 1;
          if (gets === 2) {
            const other = cat("other-tab", "theirs");
            const current = JSON.parse(realGet.call(this, key) || "[]");
            realSet.call(this, key, JSON.stringify([...current, other]));
          }
        }
        return realGet.call(this, key);
      });
    const result = addCategory("Mine");
    spy.mockRestore();
    expect(result?.categories.map((c) => c.name).sort()).toEqual([
      "Home",
      "Mine",
      "theirs",
    ]);
    expect(loadCategories().map((c) => c.name).sort()).toEqual([
      "Home",
      "Mine",
      "theirs",
    ]);
  });

  it("propagates storage WRITE failures without mutating storage or notifying", () => {
    const original = cat("a", "Home");
    seedCategories([original]);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => addCategory("New")).toThrow();
    expect(loadCategories()).toEqual([original]);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ errors (addCategory strict read)", () => {
    seedCategories([cat("a", "Home")]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadCategories()).toEqual([]);
    expect(() => addCategory("New")).toThrow();
  });
});

describe("CAT-1 — removeCategory", () => {
  const seedWorld = seedRemoveWorld;

  it("removes the category and moves its tasks to Uncategorized in the same committed snapshot", () => {
    seedWorld();
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const result = removeCategory("home");
    expect(result).not.toBeNull();
    expect(result?.category).toEqual(cat("home", "Home"));
    expect(result?.moved).toBe(1);
    expect(result?.categories).toEqual([cat("work", "Work")]);
    // No task is deleted; the assigned task's field is removed (not set to null).
    const moved = result?.tasks.find((t) => t.id === "t1");
    expect(moved).toEqual({ id: "t1", title: "Fix tap", completed: false, createdAt: 3 });
    expect(moved && "categoryId" in moved).toBe(false);
    const untouched = result?.tasks.find((t) => t.id === "t2");
    expect(untouched?.categoryId).toBe("work");
    expect(result?.tasks.find((t) => t.id === "t3")).toEqual({
      id: "t3", title: "Legacy", completed: true, createdAt: 1,
    });
    expect(result?.tasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    // The committed snapshot IS what was persisted — no post-write readback.
    expect(loadTasks()).toEqual(result?.tasks);
    expect(loadCategories()).toEqual(result?.categories);
    expect(calls).toBe(1);
    unsubscribe();
  });

  it("moves zero tasks without touching task data", () => {
    seedCategories([cat("home", "Home")]);
    const tasks = [{ id: "t1", title: "Legacy", completed: false, createdAt: 1 }];
    localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
    const result = removeCategory("home");
    expect(result?.moved).toBe(0);
    expect(result?.tasks).toEqual(tasks);
    expect(loadTasks()).toEqual(tasks);
    expect(loadCategories()).toEqual([]);
  });

  it("unknown id is a no-op: null, no write, no notification", () => {
    seedWorld();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(removeCategory("ghost")).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("merges a concurrent category and task commit landing between reads", () => {
    seedWorld();
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let catGets = 0;
    let taskGets = 0;
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (key === CATS_KEY) {
          catGets += 1;
          if (catGets === 2) {
            const other = cat("other", "Other");
            const current = JSON.parse(realGet.call(this, key) || "[]");
            realSet.call(this, key, JSON.stringify([...current, other]));
          }
        }
        if (key === TASKS_KEY) {
          taskGets += 1;
          if (taskGets === 1) {
            const other = {
              id: "t4", title: "FromOtherTab", completed: false, createdAt: 9,
              categoryId: "home",
            };
            const current = JSON.parse(realGet.call(this, key) || "[]");
            realSet.call(this, key, JSON.stringify([...current, other]));
          }
        }
        return realGet.call(this, key);
      });
    const result = removeCategory("home");
    spy.mockRestore();
    expect(result?.categories.map((c) => c.id).sort()).toEqual(["other", "work"]);
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["t1", "t2", "t3", "t4"]);
    const concurrent = result?.tasks.find((t) => t.id === "t4");
    expect(concurrent).toEqual({
      id: "t4", title: "FromOtherTab", completed: false, createdAt: 9,
    });
    expect(loadCategories()).toEqual(result?.categories);
    expect(loadTasks()).toEqual(result?.tasks);
  });

  it("returns null when another tab removed the target between reads", () => {
    seedWorld();
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let catGets = 0;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage, key: string,
    ) {
      if (key === CATS_KEY) {
        catGets += 1;
        if (catGets === 2) {
          realSet.call(this, key, serializeCategories([cat("work", "Work")]));
        }
      }
      return realGet.call(this, key);
    });
    expect(removeCategory("home")).toBeNull();
  });

  it("propagates WRITE failures leaving both stores unchanged (no partial write)", () => {
    seedWorld();
    const tasksBefore = loadTasks();
    const catsBefore = loadCategories();
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => removeCategory("home")).toThrow();
    expect(loadCategories()).toEqual(catsBefore);
    expect(loadTasks()).toEqual(tasksBefore);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("rolls back the first store when the second write fails", () => {
    seedWorld();
    const catsRawBefore = localStorage.getItem(CATS_KEY);
    const tasksRawBefore = localStorage.getItem(TASKS_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const realSet = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage, key: string, value: string,
    ) {
      if (key === TASKS_KEY) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return realSet.call(this, key, value);
    });
    expect(() => removeCategory("home")).toThrow();
    expect(localStorage.getItem(CATS_KEY)).toBe(catsRawBefore);
    expect(localStorage.getItem(TASKS_KEY)).toBe(tasksRawBefore);
    expect(loadCategories()).toEqual([cat("home", "Home"), cat("work", "Work")]);
    expect(loadTasks().find((t) => t.id === "t1")?.categoryId).toBe("home");
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ errors (removeCategory strict read)", () => {
    seedWorld();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadCategories()).toEqual([]);
    expect(() => removeCategory("home")).toThrow();
  });
});

describe("CAT-1 — setTaskCategory", () => {
  const seedWorld = seedSetWorld;

  it("round-trips an assignment and returns the committed snapshot", () => {
    seedWorld();
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    const result = setTaskCategory("t1", "work");
    expect(result).not.toBeNull();
    expect(result?.category).toEqual(cat("work", "Work"));
    expect(result?.task).toEqual({
      id: "t1", title: "Fix tap", completed: false, createdAt: 3, categoryId: "work",
    });
    expect(result?.tasks.find((t) => t.id === "t1")?.categoryId).toBe("work");
    expect(loadTasks()).toEqual(result?.tasks);
    expect(result?.tasks.find((t) => t.id === "t2")).toEqual({
      id: "t2", title: "Legacy", completed: false, createdAt: 2,
    });
    expect(calls).toBe(1);
    unsubscribe();
  });

  it("clears the assignment by removing the field (never materializing null)", () => {
    seedWorld();
    const result = setTaskCategory("t1", null);
    expect(result).not.toBeNull();
    expect(result?.category).toBeNull();
    const updated = result?.task as Task;
    expect(updated).toEqual({
      id: "t1", title: "Fix tap", completed: false, createdAt: 3,
    });
    expect("categoryId" in updated).toBe(false);
    expect(loadTasks().find((t) => t.id === "t1")).toEqual(updated);
  });

  it("normalizes an unknown category id to Uncategorized", () => {
    seedWorld();
    const result = setTaskCategory("t1", "ghost");
    expect(result).not.toBeNull();
    expect(result?.category).toBeNull();
    expect(result?.task.categoryId).toBeUndefined();
    const normalized = result?.task;
    expect(normalized && "categoryId" in normalized).toBe(false);
    expect(loadTasks().find((t) => t.id === "t1")?.categoryId).toBeUndefined();
  });

  it("unknown task id is a no-op: null, no write, no notification", () => {
    seedWorld();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    expect(setTaskCategory("missing", "work")).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("merges a concurrent task commit landing between reads", () => {
    seedWorld();
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let taskGets = 0;
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (key === TASKS_KEY) {
          taskGets += 1;
          if (taskGets === 2) {
            const other = {
              id: "t3", title: "FromOtherTab", completed: false, createdAt: 9,
            };
            const current = JSON.parse(realGet.call(this, key) || "[]");
            realSet.call(this, key, JSON.stringify([...current, other]));
          }
        }
        return realGet.call(this, key);
      });
    const result = setTaskCategory("t1", "work");
    spy.mockRestore();
    expect(result?.tasks.map((t) => t.id).sort()).toEqual(["t1", "t2", "t3"]);
    expect(result?.tasks.find((t) => t.id === "t1")?.categoryId).toBe("work");
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("propagates storage WRITE failures without mutating storage or notifying", () => {
    seedWorld();
    const before = loadTasks();
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => setTaskCategory("t1", "work")).toThrow();
    expect(loadTasks()).toEqual(before);
    expect(calls).toBe(0);
    unsubscribe();
  });

  it("propagates storage READ errors (setTaskCategory strict read)", () => {
    seedWorld();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(loadTasks()).toEqual([]);
    expect(() => setTaskCategory("t1", "work")).toThrow();
  });
});

describe("CAT-1 — extended addTask / addTaskWithSnapshot", () => {
  it("does not materialize categoryId when no category is chosen", () => {
    const snapshot = addTaskWithSnapshot("Plain");
    if (!snapshot) throw new Error("addTaskWithSnapshot rejected a valid title");
    expect(snapshot.task).toEqual({
      id: snapshot.task.id,
      title: "Plain",
      completed: false,
      createdAt: snapshot.task.createdAt,
    });
    expect("categoryId" in snapshot.task).toBe(false);
    const legacy = addTask("Older path");
    expect(legacy).not.toBeNull();
    expect(legacy && "categoryId" in legacy).toBe(false);
    expect(loadTasks()).toEqual([snapshot.task, legacy]);
  });

  it("stores categoryId when a category is chosen and returns the committed snapshot", () => {
    seedCategories([cat("home", "Home")]);
    const snapshot = addTaskWithSnapshot("Fix tap", "home");
    expect(snapshot?.task.categoryId).toBe("home");
    expect(snapshot?.tasks).toEqual([snapshot?.task]);
    expect(loadTasks()).toEqual(snapshot?.tasks);
    const second = addTask("Buy milk", "home");
    expect(second?.categoryId).toBe("home");
  });

  it("rejects empty/whitespace titles even with a category", () => {
    const writes = vi.spyOn(Storage.prototype, "setItem");
    expect(addTaskWithSnapshot("   ", "home")).toBeNull();
    expect(addTask("", "home")).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(loadTasks()).toEqual([]);
  });

  it("propagates storage READ errors (addTask strict read)", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    expect(() => addTask("Doomed")).toThrow();
  });

  it("merges a task another tab commits between the strict read and the write", () => {
    const existing: Task = {
      id: "t1", title: "Already here", completed: false, createdAt: 1,
    };
    localStorage.setItem(TASKS_KEY, JSON.stringify([existing]));
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    let taskGets = 0;
    const spy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (key === TASKS_KEY) {
          taskGets += 1;
          if (taskGets === 1) {
            const other = {
              id: "t-other", title: "FromOtherTab", completed: true, createdAt: 9,
            };
            const current = JSON.parse(realGet.call(this, key) || "[]");
            realSet.call(this, key, JSON.stringify([...current, other]));
          }
        }
        return realGet.call(this, key);
      });
    const result = addTaskWithSnapshot("Mine");
    spy.mockRestore();
    if (!result) throw new Error("addTaskWithSnapshot rejected a valid title");
    expect(result.tasks.map((t) => t.id).sort()).toEqual(
      [existing.id, "t-other", result.task.id].sort(),
    );
    expect(result.task.title).toBe("Mine");
    expect(result.tasks.find((t) => t.id === result.task.id)).toEqual(result.task);
    expect(result.tasks.find((t) => t.id === existing.id)).toEqual(existing);
    const concurrent = result.tasks.find((t) => t.id === "t-other");
    expect(concurrent).toEqual({
      id: "t-other", title: "FromOtherTab", completed: true, createdAt: 9,
    });
    expect(concurrent && "categoryId" in concurrent).toBe(false);
    // The committed snapshot IS what was persisted — no post-write readback.
    expect(loadTasks()).toEqual(result.tasks);
  });

  it("propagates a write failure leaving the store unchanged (addTaskWithSnapshot)", () => {
    const before: Task[] = [
      { id: "t1", title: "Existing", completed: false, createdAt: 1 },
    ];
    localStorage.setItem(TASKS_KEY, JSON.stringify(before));
    const rawBefore = localStorage.getItem(TASKS_KEY);
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() => addTaskWithSnapshot("Mine")).toThrow();
    expect(loadTasks()).toEqual(before);
    expect(localStorage.getItem(TASKS_KEY)).toBe(rawBefore);
    expect(calls).toBe(0);
    unsubscribe();
  });
});

describe("CAT-1 — groupTasks (pure)", () => {
  const categories: Category[] = [
    cat("home", "Home"),
    cat("errands", "Errands"),
    cat("work", "Work"),
  ];
  const tasks: Task[] = [
    { id: "t1", title: "Errand old", completed: false, createdAt: 1, categoryId: "errands" },
    { id: "t2", title: "Errand new", completed: true, createdAt: 5, categoryId: "errands" },
    { id: "t3", title: "Home task", completed: false, createdAt: 3, categoryId: "home" },
    { id: "t4", title: "Legacy task", completed: false, createdAt: 4 },
    { id: "t5", title: "Null cat", completed: true, createdAt: 2, categoryId: null },
    { id: "t6", title: "Orphan", completed: false, createdAt: 6, categoryId: "ghost" },
  ];

  it("orders user categories alphabetically and Uncategorized last, hiding empty groups", () => {
    const groups = groupTasks(tasks, categories, "all");
    expect(groups.map((g) => g.name)).toEqual([
      "Errands",
      "Home",
      UNCATEGORIZED_NAME,
    ]);
    // Empty user category "Work" is hidden.
    expect(groups.map((g) => g.key)).toEqual([
      "cat:errands",
      "cat:home",
      "uncategorized",
    ]);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["t2", "t1"]);
    expect(groups[0].count).toBe(2);
    expect(groups[1].tasks.map((t) => t.id)).toEqual(["t3"]);
    expect(groups[1].count).toBe(1);
    // Uncategorized: orphan + legacy + null, newest-first.
    expect(groups[2].tasks.map((t) => t.id)).toEqual(["t6", "t4", "t5"]);
    expect(groups[2].count).toBe(3);
    expect(groups[2].categoryId).toBeNull();
  });

  it("counts reflect the active filter", () => {
    const active = groupTasks(tasks, categories, "active");
    expect(active.map((g) => g.name)).toEqual([
      "Errands",
      "Home",
      UNCATEGORIZED_NAME,
    ]);
    expect(active[0].tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(active[0].count).toBe(1);
    expect(active[1].count).toBe(1);
    expect(active[2].tasks.map((t) => t.id)).toEqual(["t6", "t4"]);
    expect(active[2].count).toBe(2);

    const completed = groupTasks(tasks, categories, "completed");
    expect(completed.map((g) => g.name)).toEqual([
      "Errands",
      UNCATEGORIZED_NAME,
    ]);
    expect(completed[0].count).toBe(1);
    expect(completed[1].tasks.map((t) => t.id)).toEqual(["t5"]);
    expect(completed[1].count).toBe(1);
  });

  it("hides the Uncategorized group when everything is categorized", () => {
    const categorized = tasks.slice(0, 3);
    const groups = groupTasks(categorized, categories, "all");
    expect(groups.map((g) => g.name)).toEqual(["Errands", "Home"]);
  });

  it("falls back to Uncategorized for a non-string categoryId", () => {
    const weird = [
      { id: "w1", title: "Weird", completed: false, createdAt: 1, categoryId: 42 as unknown as string },
    ];
    const groups = groupTasks(weird, categories, "all");
    expect(groups.map((g) => g.name)).toEqual([UNCATEGORIZED_NAME]);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["w1"]);
  });

  it("returns [] for no tasks under every filter", () => {
    expect(groupTasks([], categories, "all")).toEqual([]);
    expect(groupTasks([], categories, "active")).toEqual([]);
    expect(groupTasks([], categories, "completed")).toEqual([]);
  });

  it("is pure: does not mutate the input arrays and returns new task arrays", () => {
    const tasksCopy = JSON.parse(JSON.stringify(tasks));
    const catsCopy = JSON.parse(JSON.stringify(categories));
    const groups = groupTasks(tasks, categories, "all");
    expect(tasks).toEqual(tasksCopy);
    expect(categories).toEqual(catsCopy);
    expect(groups[0].tasks).not.toBe(tasks);
  });
});
