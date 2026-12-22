import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import App from "./App";
import { loadCategories, loadTasks, saveTasks, type Category, type Task } from "./store";

/**
 * CAT-1 — component surface for categories.
 *
 * All new component tests live in this CREATE file; the pre-existing
 * App.test.tsx is byte-identical (untouched-tests gate). The legacy
 * accessible names are load-bearing: the add-task button stays "Add" and
 * the new-task textbox stays "New task".
 */

const CATEGORY_KEY = "todo-demo:categories";

// The real stylesheet, read from disk and injected only where computed style
// is asserted (vitest runs with css:false — see App.test.tsx).
const themeCss = readFileSync(join(__dirname, "index.css"), "utf8");

const task = (id: string, title: string, createdAt: number, extra: Partial<Task> = {}): Task => ({
  id,
  title,
  completed: false,
  createdAt,
  ...extra,
});

const seedCategories = (categories: Category[]) =>
  localStorage.setItem(CATEGORY_KEY, JSON.stringify(categories));

const seedTasks = (tasks: Task[]) => saveTasks(tasks);

const group = (name: string) =>
  screen.getByRole("region", { name: new RegExp(`^${name},`) });

const queryGroup = (name: string) =>
  screen.queryByRole("region", { name: new RegExp(`^${name},`) });

const groupNames = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent ?? "");

/** Task titles inside a group, DOM order (newest-first contract). */
const titlesIn = (scope: HTMLElement) =>
  within(scope)
    .queryAllByRole("checkbox")
    .map((box) => box.closest("li")?.querySelector("label")?.textContent ?? "");

const addTaskInput = () => screen.getByRole("textbox", { name: /new task/i });
const addSubmit = () => screen.getByRole("button", { name: /^add$/i });
const addCategorySelect = () =>
  screen.getByRole("combobox", { name: "Category for new task" }) as HTMLSelectElement;

const openManage = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: /manage categories/i }));
};

const panel = () => screen.getByTestId("category-panel");
const categoryInput = () =>
  screen.getByRole("textbox", { name: "New category name" }) as HTMLInputElement;
const addCategoryButton = () =>
  screen.getByRole("button", { name: "Add category" });

const raiseDuplicateAlert = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.clear(categoryInput());
  await user.type(categoryInput(), "errands");
  await user.click(addCategoryButton());
  expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CAT-1 AC2/AC1 — add with a category", () => {
  it("lands the task in the chosen group and announces the category", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const user = userEvent.setup();
    render(<App />);

    expect(addCategorySelect().value).toBe(""); // default: Uncategorized
    await user.type(addTaskInput(), "Buy oat milk");
    await user.selectOptions(addCategorySelect(), "c1");
    await user.click(addSubmit());

    expect(groupNames()).toEqual(["Errands (1)"]);
    expect(titlesIn(group("Errands"))).toEqual(["Buy oat milk"]);
    expect(queryGroup("Uncategorized")).toBeNull();
    expect(loadTasks()[0].categoryId).toBe("c1");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Added Buy oat milk to Errands.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps Uncategorized as the default for a plain add", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const user = userEvent.setup();
    render(<App />);

    await user.type(addTaskInput(), "Renew passport{Enter}");

    expect(groupNames()).toEqual(["Uncategorized (1)"]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Added Renew passport. 1 task shown.",
    );
    expect("categoryId" in loadTasks()[0]).toBe(false);
  });
});

describe("CAT-1 AC2/AC3 — per-task reassignment and ordering", () => {
  it("moves the task and updates both group counts", async () => {
    seedCategories([
      { id: "c1", name: "Errands" },
      { id: "c2", name: "Home" },
    ]);
    seedTasks([
      task("a", "Buy oat milk", 1, { categoryId: "c1" }),
      task("b", "Fix the tap", 2, { categoryId: "c2" }),
      task("c", "Renew passport", 3),
    ]);
    const user = userEvent.setup();
    render(<App />);

    expect(groupNames()).toEqual(["Errands (1)", "Home (1)", "Uncategorized (1)"]);

    const select = screen.getByRole("combobox", {
      name: "Category for Buy oat milk",
    });
    await user.selectOptions(select, "c2");

    expect(queryGroup("Errands")).toBeNull(); // empty groups hidden
    expect(titlesIn(group("Home"))).toEqual(["Fix the tap", "Buy oat milk"]);
    expect(titlesIn(group("Uncategorized"))).toEqual(["Renew passport"]);
    expect(loadTasks().find((t) => t.id === "a")?.categoryId).toBe("c2");
    expect(screen.getByRole("status")).toHaveTextContent(/Moved Buy oat milk to Home/);
    expect(screen.queryByRole("alert")).toBeNull();
    // Keyboard focus follows the row into its new group instead of dropping.
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Category for Buy oat milk" }),
    );
  });

  it("orders user categories alphabetically with Uncategorized last", () => {
    seedCategories([
      { id: "z", name: "Zoo" },
      { id: "e", name: "Errands" },
    ]);
    seedTasks([
      task("a", "Zebra", 1, { categoryId: "z" }),
      task("b", "Milk", 2, { categoryId: "e" }),
      task("c", "Loose", 3),
    ]);
    render(<App />);
    expect(groupNames()).toEqual(["Errands (1)", "Zoo (1)", "Uncategorized (1)"]);
  });

  it("counts only the tasks visible under the active filter", async () => {
    seedCategories([
      { id: "e", name: "Errands" },
      { id: "h", name: "Home" },
    ]);
    seedTasks([
      task("a", "Buy oat milk", 1, { categoryId: "e" }),
      task("b", "Return parcel", 2, { categoryId: "e", completed: true }),
      task("c", "Renew passport", 3),
      task("d", "Fix the tap", 4, { categoryId: "h", completed: true }),
    ]);
    const user = userEvent.setup();
    render(<App />);

    expect(groupNames()).toEqual(["Errands (2)", "Home (1)", "Uncategorized (1)"]);

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(groupNames()).toEqual(["Errands (1)", "Uncategorized (1)"]);
    expect(queryGroup("Home")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(groupNames()).toEqual(["Errands (1)", "Home (1)"]);
    expect(queryGroup("Uncategorized")).toBeNull();
  });
});

describe("CAT-1 AC1 — manage categories", () => {
  it("adds a category on the fly and offers it in both selects", async () => {
    const user = userEvent.setup();
    render(<App />);

    await openManage(user);
    await user.type(categoryInput(), "  Errands  ");
    await user.click(addCategoryButton());

    expect(within(panel()).getByText("Errands")).toBeInTheDocument();
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(
      within(addCategorySelect()).getByRole("option", { name: "Errands" }),
    ).toBeInTheDocument();
    expect(categoryInput().value).toBe("");
    expect(screen.getByRole("status")).toHaveTextContent(/Added category Errands/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("rejects blank names with accessible feedback and keeps the draft", async () => {
    const user = userEvent.setup();
    render(<App />);

    await openManage(user);
    await user.type(categoryInput(), "   ");
    await user.click(addCategoryButton());

    expect(screen.getByRole("alert")).toHaveTextContent(/give the category a name/i);
    expect(localStorage.getItem(CATEGORY_KEY)).toBeNull();
    expect(categoryInput().value).toBe("   ");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("rejects case-insensitive duplicate names with accessible feedback", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const user = userEvent.setup();
    render(<App />);

    await openManage(user);
    await user.type(categoryInput(), "  errANDS ");
    await user.click(addCategoryButton());

    expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    expect(loadCategories()).toHaveLength(1);
    expect(
      within(panel()).queryAllByRole("button", { name: /^remove category/i }),
    ).toHaveLength(1);
    expect(categoryInput().value).toBe("  errANDS ");
  });

  it("shows Uncategorized as fixed, with no remove control", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const user = userEvent.setup();
    render(<App />);

    await openManage(user);

    const fixedRow = within(panel()).getByText("Uncategorized").closest("li");
    if (!fixedRow) throw new Error("Uncategorized row missing");
    expect(fixedRow).toHaveTextContent(/fixed/i);
    expect(
      within(panel()).queryByRole("button", { name: /remove category uncategorized/i }),
    ).toBeNull();
    expect(
      within(panel()).getAllByRole("button", { name: /^remove category/i }),
    ).toHaveLength(1);
  });

  it("removing a category moves its tasks to Uncategorized and updates both counts", async () => {
    seedCategories([
      { id: "c1", name: "Errands" },
      { id: "c2", name: "Home" },
    ]);
    seedTasks([
      task("a", "Buy oat milk", 1, { categoryId: "c1" }),
      task("b", "Fix the tap", 2, { categoryId: "c2" }),
      task("c", "Renew passport", 3),
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);

    await user.click(screen.getByRole("button", { name: "Remove category Errands" }));

    expect(queryGroup("Errands")).toBeNull();
    expect(titlesIn(group("Uncategorized"))).toEqual(["Renew passport", "Buy oat milk"]);
    expect(titlesIn(group("Home"))).toEqual(["Fix the tap"]);
    expect(screen.getByTestId("task-count")).toHaveTextContent("3 tasks");
    expect(loadTasks()).toHaveLength(3); // no task deleted
    const moved = loadTasks().find((t) => t.id === "a");
    if (!moved) throw new Error("task vanished");
    expect("categoryId" in moved).toBe(false);
    expect(loadCategories().map((c) => c.name)).toEqual(["Home"]);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Removed category Errands\. 1 task moved to Uncategorized/,
    );
    // Focus lands on a surviving control, not the body.
    expect(document.activeElement).toBe(categoryInput());
  });

  it("grouped view and assignments survive a reload", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    await user.type(addTaskInput(), "Buy oat milk");
    await user.selectOptions(addCategorySelect(), "c1");
    await user.click(addSubmit());
    unmount();

    render(<App />);
    expect(groupNames()).toEqual(["Errands (1)"]);
    expect(titlesIn(group("Errands"))).toEqual(["Buy oat milk"]);
    expect(
      screen.getByRole("combobox", { name: "Category for Buy oat milk" }),
    ).toHaveValue("c1");
  });
});

describe("CAT-1 AC6 — malformed stored category data", () => {
  it("sanitizes invalid JSON and orphaned assignments without crashing", () => {
    localStorage.setItem(CATEGORY_KEY, "{definitely not json");
    seedTasks([
      task("a", "Orphaned", 1, { categoryId: "ghost" }),
      task("b", "Plain", 2),
    ]);
    render(<App />);

    expect(screen.getByRole("heading", { name: /to-do/i })).toBeInTheDocument();
    expect(groupNames()).toEqual(["Uncategorized (2)"]);
    expect(titlesIn(group("Uncategorized"))).toEqual(["Plain", "Orphaned"]);
  });

  it("drops wrong-typed and duplicate-name entries, orphaning their assignments", () => {
    seedCategories([
      { id: 1, name: "not an id" } as unknown as Category,
      { id: "c1", name: "Home" },
      { id: "c2", name: "home" },
    ]);
    seedTasks([
      task("a", "In home", 1, { categoryId: "c1" }),
      task("b", "Duped", 2, { categoryId: "c2" }),
    ]);
    render(<App />);

    expect(groupNames()).toEqual(["Home (1)", "Uncategorized (1)"]);
    expect(titlesIn(group("Home"))).toEqual(["In home"]);
    expect(titlesIn(group("Uncategorized"))).toEqual(["Duped"]);
  });
});

describe("CAT-1 AC5 — storage failures", () => {
  it("alerts on a failed addCategory, writes nothing, and keeps the draft", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    await user.type(categoryInput(), "Errands");

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(addCategoryButton());

    expect(screen.getByRole("alert")).toHaveTextContent(/category couldn’t be saved/i);
    expect(localStorage.getItem(CATEGORY_KEY)).toBeNull();
    expect(categoryInput().value).toBe("Errands");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("alerts on a failed removeCategory and loses no task", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([task("a", "Buy oat milk", 1, { categoryId: "c1" })]);
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: "Remove category Errands" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/category couldn’t be saved/i);
    expect(loadTasks()).toHaveLength(1);
    expect(loadTasks()[0].categoryId).toBe("c1");
    expect(loadCategories()).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("alerts on a failed reassignment and reverts the select to the committed value", async () => {
    seedCategories([
      { id: "c1", name: "Errands" },
      { id: "c2", name: "Home" },
    ]);
    seedTasks([task("a", "Buy oat milk", 1, { categoryId: "c1" })]);
    const user = userEvent.setup();
    render(<App />);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Buy oat milk" }),
      "c2",
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(loadTasks()[0].categoryId).toBe("c1");
    expect(
      screen.getByRole("combobox", { name: "Category for Buy oat milk" }),
    ).toHaveValue("c1");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});

describe("CAT-1 stale-alert flags (probe: every success path clears them)", () => {
  it("clears a category rejection alert after every kind of successful mutation", async () => {
    seedCategories([{ id: "c1", name: "Errands" }]);
    seedTasks([task("a", "Existing", 1, { categoryId: "c1" })]);
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);

    // 1) task add success
    await raiseDuplicateAlert(user);
    await user.type(addTaskInput(), "New task{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();

    // 2) toggle success
    await raiseDuplicateAlert(user);
    await user.click(screen.getByRole("checkbox", { name: "New task" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 3) delete success
    await raiseDuplicateAlert(user);
    await user.click(screen.getByRole("button", { name: "Delete New task" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 4) filter success
    await raiseDuplicateAlert(user);
    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 5) reassignment success
    await raiseDuplicateAlert(user);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Existing" }),
      "",
    );
    expect(screen.queryByRole("alert")).toBeNull();

    // 6) category removal success
    await raiseDuplicateAlert(user);
    await user.click(screen.getByRole("button", { name: "Remove category Errands" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 7) category add success
    await user.type(categoryInput(), "Garden");
    await user.click(addCategoryButton());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful category add clears a stale task storage-failure alert", async () => {
    const user = userEvent.setup();
    render(<App />);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.type(addTaskInput(), "Doomed{Enter}");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    vi.restoreAllMocks();
    await openManage(user);
    await user.type(categoryInput(), "Errands");
    await user.click(addCategoryButton());

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added category Errands/);
  });

  it("a successful task add clears a stale category storage-failure alert", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    await user.type(categoryInput(), "Errands");

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(addCategoryButton());
    expect(screen.getByRole("alert")).toBeInTheDocument();

    vi.restoreAllMocks();
    await user.type(addTaskInput(), "Recovery{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added Recovery/);
  });
});

describe("CAT-1 announcements", () => {
  it("differs per operation and per repetition", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);

    const seen: string[] = [];
    await user.type(categoryInput(), "Zed");
    await user.click(addCategoryButton());
    seen.push(screen.getByRole("status").textContent ?? "");

    await user.click(screen.getByRole("button", { name: "Remove category Zed" }));
    seen.push(screen.getByRole("status").textContent ?? "");

    await user.type(categoryInput(), "Zed");
    await user.click(addCategoryButton());
    seen.push(screen.getByRole("status").textContent ?? "");

    await user.click(screen.getByRole("button", { name: "Remove category Zed" }));
    seen.push(screen.getByRole("status").textContent ?? "");

    expect(new Set(seen).size).toBe(4);
  });
});

describe("CAT-1 visual acceptance — themed opaque focus rings", () => {
  it("new selects, the category input and the remove control carry the ring", async () => {
    const style = document.createElement("style");
    style.textContent = themeCss;
    document.head.appendChild(style);
    try {
      seedCategories([{ id: "c1", name: "Errands" }]);
      seedTasks([task("a", "Buy oat milk", 1, { categoryId: "c1" })]);
      const user = userEvent.setup();
      render(<App />);

      // The add-time select sits BEFORE the textbox, so Shift+Tab from the
      // autofocused input lands on it (keyboard modality → :focus-visible).
      await user.tab({ shift: true });
      const addSelect = addCategorySelect();
      expect(addSelect).toHaveFocus();
      let computed = getComputedStyle(addSelect);
      expect(computed.outlineStyle).toBe("solid");
      expect(computed.outlineColor).toBe("rgb(178, 62, 2)");

      // Forward through the pinned order: input → Add → filters → row
      // checkbox → per-task select.
      await user.tab(); // new-task input
      await user.tab(); // Add
      await user.tab(); // All
      await user.tab(); // Active
      await user.tab(); // Completed
      await user.tab(); // row checkbox
      await user.tab(); // per-task category select
      const rowSelect = screen.getByRole("combobox", {
        name: "Category for Buy oat milk",
      });
      expect(rowSelect).toHaveFocus();
      computed = getComputedStyle(rowSelect);
      expect(computed.outlineStyle).toBe("solid");
      expect(computed.outlineColor).toBe("rgb(178, 62, 2)");

      // On to Manage categories (after the rows), open it from the keyboard.
      await user.tab(); // Delete Buy oat milk
      const manage = screen.getByRole("button", { name: /manage categories/i });
      await user.tab();
      expect(manage).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(panel()).toBeInTheDocument();
      await user.tab(); // category name input
      expect(categoryInput()).toHaveFocus();
      expect(getComputedStyle(categoryInput()).outlineStyle).toBe("solid");
      await user.tab(); // Add category
      await user.tab(); // Remove category Errands
      const remove = screen.getByRole("button", {
        name: "Remove category Errands",
      });
      expect(remove).toHaveFocus();
      computed = getComputedStyle(remove);
      expect(computed.outlineStyle).toBe("solid");
      expect(computed.outlineColor).toBe("rgb(178, 62, 2)");
    } finally {
      style.remove();
    }
  });
});

describe("CAT-1 AC1 — reserved Uncategorized name", () => {
  it("sanitizes a stored reserved row: ONE Uncategorized region, no removable duplicate", async () => {
    seedCategories([
      { id: "reserved", name: "uncategorized" },
      { id: "c1", name: "Home" },
    ]);
    seedTasks([
      task("a", "Orphan", 1, { categoryId: "reserved" }),
      task("b", "Fix the tap", 2, { categoryId: "c1" }),
    ]);
    const user = userEvent.setup();
    render(<App />);

    // The user row is dropped at the boundary; its task falls back to the
    // fixed group, so there is exactly ONE region named Uncategorized.
    expect(groupNames()).toEqual(["Home (1)", "Uncategorized (1)"]);
    expect(screen.getAllByRole("region", { name: /uncategorized/i })).toHaveLength(1);
    expect(titlesIn(group("Uncategorized"))).toEqual(["Orphan"]);
    expect(loadCategories()).toEqual([{ id: "c1", name: "Home" }]);

    await openManage(user);
    // The fixed row is the only "Uncategorized" in the panel and offers no
    // remove control — the stored row never becomes a manageable category.
    expect(within(panel()).getAllByText("Uncategorized")).toHaveLength(1);
    expect(
      within(panel()).queryByRole("button", { name: /remove category uncategorized/i }),
    ).toBeNull();
    expect(
      within(panel()).getAllByRole("button", { name: /^remove category/i }),
    ).toHaveLength(1);
  });

  it("rejects creating a category named Uncategorized with the existing feedback and no write", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);

    for (const reserved of ["uncategorized", " Uncategorized "]) {
      await user.clear(categoryInput());
      await user.type(categoryInput(), reserved);
      await user.click(addCategoryButton());
      expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
      expect(localStorage.getItem(CATEGORY_KEY)).toBeNull();
      expect(categoryInput().value).toBe(reserved); // draft retained
    }
    expect(loadCategories()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});