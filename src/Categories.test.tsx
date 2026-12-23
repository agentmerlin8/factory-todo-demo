/// <reference types="node" />
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import App from "./App";
import { loadCategories, loadTasks, saveTasks, type Category } from "./store";

const themeCss = readFileSync(join(__dirname, "index.css"), "utf8");

const CATS_KEY = "todo-demo:categories";
const TASKS_KEY = "todo-demo:tasks";

function seedCategories(categories: Category[]): void {
  localStorage.setItem(CATS_KEY, JSON.stringify(categories));
}

async function openManagePanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /manage categories/i }));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CAT-1 — grouped view and add-with-category", () => {
  it("add-with-category lands in the right group; default is Uncategorized", async () => {
    seedCategories([{ id: "errands", name: "Errands" }]);
    const user = userEvent.setup();
    render(<App />);

    const addSelect = screen.getByRole("combobox", {
      name: "Category for new task",
    });
    expect(addSelect).toHaveValue("");
    await user.selectOptions(addSelect, "errands");
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Buy oat milk{Enter}",
    );

    const errands = screen.getByRole("region", { name: "Errands, 1 task" });
    expect(within(errands).getByRole("listitem")).toHaveTextContent("Buy oat milk");
    expect(screen.queryByRole("heading", { name: /uncategorized/i })).toBeNull();
    expect(loadTasks()[0].categoryId).toBe("errands");

    // Default (no category chosen) lands under Uncategorized.
    await user.selectOptions(addSelect, "");
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Plain task{Enter}",
    );
    const uncategorized = screen.getByRole("region", {
      name: "Uncategorized, 1 task",
    });
    expect(within(uncategorized).getByRole("listitem")).toHaveTextContent(
      "Plain task",
    );
    expect(
      screen.getByRole("region", { name: "Errands, 1 task" }),
    ).toBeInTheDocument();
  });

  it("per-task reassign moves the task and updates both counts", async () => {
    seedCategories([
      { id: "home", name: "Home" },
      { id: "errands", name: "Errands" },
    ]);
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 2, categoryId: "home" },
      { id: "b", title: "Call plumber", completed: false, createdAt: 1 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Call plumber" }),
      "home",
    );
    expect(screen.getByRole("region", { name: "Home, 2 tasks" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /uncategorized/i })).toBeNull();
    expect(loadTasks().find((t) => t.id === "b")?.categoryId).toBe("home");

    // Reassign back to Uncategorized: both counts update, legacy shape kept.
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Buy milk" }),
      "",
    );
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();
    const moved = loadTasks().find((t) => t.id === "a");
    expect(moved?.categoryId).toBeUndefined();
    expect(moved && "categoryId" in moved).toBe(false);
  });

  it("group header counts reflect the active filter", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    saveTasks([
      { id: "a", title: "Active home", completed: false, createdAt: 2, categoryId: "home" },
      { id: "b", title: "Done home", completed: true, createdAt: 1, categoryId: "home" },
      { id: "c", title: "Active plain", completed: false, createdAt: 3 },
    ]);
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole("region", { name: "Home, 2 tasks" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /uncategorized/i })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});

describe("CAT-1 — manage categories panel", () => {
  it("adds categories on the fly and rejects empty or duplicate names accessibly", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);

    const input = screen.getByRole("textbox", { name: /new category name/i });
    await user.type(input, "   ");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/give the category a name/i);
    expect(loadCategories()).toEqual([]);
    expect(input).toHaveValue("   "); // draft retained
    expect(input).toHaveFocus();

    await user.clear(input);
    await user.type(input, "Errands");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(input).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added category Errands/);
    expect(
      screen.getByRole("button", { name: "Remove category Errands" }),
    ).toBeInTheDocument();

    // Case-insensitive duplicate: rejected accessibly, draft retained, no second row.
    await user.type(input, "  errands ");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    expect(loadCategories()).toHaveLength(1);
    expect(input).toHaveValue("  errands ");
    expect(input).toHaveFocus();

    // Typing clears the stale validation alert.
    await user.type(input, "x");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers remove controls for user categories only — Uncategorized is fixed", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);

    expect(
      screen.getByRole("button", { name: "Remove category Home" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /remove.*uncategorized/i }),
    ).toBeNull();
    const manage = screen.getByRole("region", { name: "Manage categories" });
    expect(within(manage).getByText("Uncategorized")).toBeInTheDocument();
    expect(within(manage).getByText("fixed")).toBeInTheDocument();
  });

  it("removing a category moves its tasks to Uncategorized, updates counts, keeps focus in a control", async () => {
    seedCategories([
      { id: "home", name: "Home" },
      { id: "work", name: "Work" },
    ]);
    saveTasks([
      { id: "a", title: "Fix tap", completed: false, createdAt: 2, categoryId: "home" },
      { id: "b", title: "Legacy", completed: false, createdAt: 1 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();

    const removeHome = screen.getByRole("button", { name: "Remove category Home" });
    removeHome.focus();
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("heading", { name: /home/i })).toBeNull();
    const uncategorized = screen.getByRole("region", {
      name: "Uncategorized, 2 tasks",
    });
    expect(within(uncategorized).getByText("Fix tap")).toBeInTheDocument();
    expect(within(uncategorized).getByText("Legacy")).toBeInTheDocument();
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["a", "b"]);
    expect(loadTasks().find((t) => t.id === "a")?.categoryId).toBeUndefined();
    expect(loadCategories().map((c) => c.name)).toEqual(["Work"]);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Removed category Home.*1 task moved to Uncategorized/,
    );
    // Focus lands on a surviving control, never the body.
    expect(document.activeElement).not.toBe(document.body);
    expect(
      screen.getByRole("textbox", { name: /new category name/i }),
    ).toHaveFocus();
  });

  it("grouped view, categories, and assignments survive reload", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for new task" }),
      "home",
    );
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Fix tap{Enter}",
    );
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();

    // Simulate a page reload: tear down, mount fresh from the store.
    unmount();
    render(<App />);
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("Fix tap");
    expect(
      screen.getByRole("combobox", { name: "Category for Fix tap" }),
    ).toHaveValue("home");
    expect(loadCategories().map((c) => c.name)).toEqual(["Home"]);
  });

  it("announces category mutations distinctly per operation and repetition", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    const input = screen.getByRole("textbox", { name: /new category name/i });
    const seen = new Set<string>();
    const record = () => {
      const text = screen.getByRole("status").textContent ?? "";
      expect(text.length).toBeGreaterThan(0);
      seen.add(text);
      return text;
    };

    await user.type(input, "Errands");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const addedErrands = record();
    expect(addedErrands).toMatch(/Added category Errands/);

    await user.type(input, "Home");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const addedHome = record();
    expect(addedHome).toMatch(/Added category Home/);

    await user.click(screen.getByRole("button", { name: "Remove category Home" }));
    const removed = record();
    expect(removed).toMatch(/Removed category Home/);

    // Add a task and reassign it twice: each announcement differs.
    const errandsId = loadCategories().find((c) => c.name === "Errands")!.id;
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Thing{Enter}",
    );
    record(); // task add
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Thing" }),
      errandsId,
    );
    const movedToErrands = record();
    expect(movedToErrands).toMatch(/Moved Thing to Errands/);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Thing" }),
      "",
    );
    const movedToUncat = record();
    expect(movedToUncat).toMatch(/Moved Thing to Uncategorized/);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Thing" }),
      errandsId,
    );
    const movedAgain = record();
    expect(movedAgain).toMatch(/Moved Thing to Errands/);

    // Every recorded announcement is distinct (per operation AND repetition).
    // (The task add text is also part of the set.)
    expect(seen.size).toBe(7);
    expect(movedToErrands).not.toBe(movedAgain);
  });
});

describe("CAT-1 — failure paths", () => {
  it("addCategory storage failure alerts accessibly, retains the draft, writes nothing", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    const input = screen.getByRole("textbox", { name: /new category name/i });
    await user.type(input, "Errands");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: "Add category" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(input).toHaveValue("Errands");
    expect(input).toHaveFocus();
    expect(loadCategories()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("");
    expect(
      screen.queryByRole("button", { name: "Remove category Errands" }),
    ).toBeNull();
  });

  it("removeCategory storage failure alerts and keeps category and tasks intact", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    saveTasks([
      { id: "a", title: "Fix tap", completed: false, createdAt: 1, categoryId: "home" },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: "Remove category Home" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(loadCategories()).toEqual([{ id: "home", name: "Home" }]);
    expect(loadTasks()[0].categoryId).toBe("home");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("setTaskCategory storage failure alerts, reverts the select, keeps the task in place", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    saveTasks([
      { id: "a", title: "Fix tap", completed: false, createdAt: 1 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const select = screen.getByRole("combobox", { name: "Category for Fix tap" });
    await user.selectOptions(select, "home");

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(select).toHaveValue("");
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();
    expect(loadTasks()[0].categoryId).toBeUndefined();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("invalid stored category JSON falls back without crashing", async () => {
    localStorage.setItem(CATS_KEY, "{definitely not json");
    saveTasks([
      { id: "a", title: "Orphan task", completed: false, createdAt: 1, categoryId: "ghost" },
    ]);
    render(<App />);
    expect(screen.getByRole("heading", { name: /to-do/i })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("Orphan task");
  });

  it("malformed stored category entries are dropped and orphans fall back to Uncategorized", async () => {
    localStorage.setItem(
      CATS_KEY,
      JSON.stringify([{ id: "ghost", name: "" }, { id: "home", name: "Home" }]),
    );
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([
        { id: "a", title: "Real cat", completed: false, createdAt: 2, categoryId: "home" },
        { id: "b", title: "Ghost cat", completed: false, createdAt: 1, categoryId: "ghost" },
        { id: "bad-task", name: "Ghost task" },
      ]),
    );
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("region", { name: "Home, 1 task" })).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Uncategorized, 1 task" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(loadTasks().map((t) => t.id).sort()).toEqual(["a", "b"]);
    await openManagePanel(user);
    expect(
      screen.getByRole("button", { name: "Remove category Home" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /remove category ghost/i }),
    ).toBeNull();
  });
});

describe("CAT-1 — stale alert flags clear on every success path (probe)", () => {
  it("task blank-input alert is cleared by a successful addCategory", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    const catInput = screen.getByRole("textbox", { name: /new category name/i });
    await user.type(catInput, "Errands");
    // Raise the alert: blank task submit.
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/give the task a name/i);
    // Successful category add must clear the stale alert flag.
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added category Errands/);
  });

  it("task storage-failure alert is cleared by a successful addCategory", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    await user.type(
      screen.getByRole("textbox", { name: /new category name/i }),
      "Errands",
    );
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Doomed{Enter}",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    spy.mockRestore();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
  });

  it("task blank-input alert is cleared by a successful removeCategory", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    saveTasks([
      { id: "a", title: "Fix tap", completed: false, createdAt: 1, categoryId: "home" },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/give the task a name/i);
    await user.click(screen.getByRole("button", { name: "Remove category Home" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Removed category Home/);
  });

  it("task blank-input alert is cleared by a successful setTaskCategory", async () => {
    seedCategories([{ id: "home", name: "Home" }]);
    saveTasks([
      { id: "a", title: "Fix tap", completed: false, createdAt: 1 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/give the task a name/i);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Fix tap" }),
      "home",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Moved Fix tap to Home/);
  });

  it("a category validation alert is cleared by a successful category add", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManagePanel(user);
    const input = screen.getByRole("textbox", { name: /new category name/i });
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/give the category a name/i);
    await user.type(input, "Work");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadCategories().map((c) => c.name)).toEqual(["Work"]);
  });
});

describe("CAT-1 — focus rings on new controls", () => {
  it("add-form category select and manage toggle carry the opaque theme focus ring", async () => {
    const style = document.createElement("style");
    style.textContent = themeCss;
    document.head.appendChild(style);
    try {
      render(<App />);
      const user = userEvent.setup();
      // The new-task input is autofocused; Shift+Tab moves back to the
      // add-form category select (the first focusable control in the form).
      await user.tab({ shift: true });
      const addSelect = screen.getByRole("combobox", {
        name: "Category for new task",
      });
      expect(addSelect).toHaveFocus();
      const selectStyle = getComputedStyle(addSelect);
      expect(selectStyle.outlineStyle).toBe("solid");
      expect(selectStyle.outlineColor).toBe("rgb(178, 62, 2)");

      // Forward tab order from the input: Add, All, Active, Completed, Manage.
      (document.activeElement as HTMLElement).blur();
      screen.getByRole("textbox", { name: /new task/i }).focus();
      await user.tab(); // Add
      await user.tab(); // All
      await user.tab(); // Active
      await user.tab(); // Completed
      await user.tab(); // Manage categories
      const manage = screen.getByRole("button", { name: /manage categories/i });
      expect(manage).toHaveFocus();
      const manageStyle = getComputedStyle(manage);
      expect(manageStyle.outlineStyle).toBe("solid");
      expect(manageStyle.outlineColor).toBe("rgb(178, 62, 2)");
    } finally {
      style.remove();
    }
  });

  it("per-task category select carries the opaque theme focus ring", async () => {
    const style = document.createElement("style");
    style.textContent = themeCss;
    document.head.appendChild(style);
    try {
      saveTasks([
        { id: "a", title: "Only task", completed: false, createdAt: 1 },
      ]);
      render(<App />);
      const user = userEvent.setup();
      await user.tab(); // Add
      await user.tab(); // All
      await user.tab(); // Active
      await user.tab(); // Completed
      await user.tab(); // task checkbox
      await user.tab(); // task delete
      await user.tab(); // task category select
      const select = screen.getByRole("combobox", {
        name: "Category for Only task",
      });
      expect(select).toHaveFocus();
      const s = getComputedStyle(select);
      expect(s.outlineStyle).toBe("solid");
      expect(s.outlineColor).toBe("rgb(178, 62, 2)");
    } finally {
      style.remove();
    }
  });
});
