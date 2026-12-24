import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { loadCategories, loadTasks, type Category, type Task } from "./store";

const TASKS_KEY = "todo-demo:tasks";
const CATEGORIES_KEY = "todo-demo:categories";

const task = (
  id: string,
  title: string,
  createdAt: number,
  extra: Partial<Task> = {},
): Task => ({ id, title, completed: false, createdAt, ...extra });

const seed = (categories: Category[], tasks: Task[]) => {
  localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CAT-1 — category management UI", () => {
  it("manage panel adds a category and announces it distinctly", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new category/i });
    await user.type(input, "Groceries");
    await user.click(screen.getByRole("button", { name: /^add category$/i }));

    expect(
      screen.getByRole("button", { name: "Remove category Groceries" }),
    ).toBeInTheDocument();
    expect(loadCategories().map((c) => c.name)).toEqual(["Groceries"]);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Added category Groceries/i,
    );
    expect(input).toHaveValue("");
  });

  it("manage panel rejects a blank category with accessible feedback and focus", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new category/i });
    await user.type(input, "   ");
    await user.click(screen.getByRole("button", { name: /^add category$/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/category.*name/i);
    expect(input).toHaveFocus();
    expect(loadCategories()).toEqual([]);
  });

  it("manage panel rejects a case-insensitive duplicate category with accessible feedback", async () => {
    seed([{ id: "c1", name: "Groceries" }], []);
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new category/i });
    await user.type(input, "  groceries ");
    await user.click(screen.getByRole("button", { name: /^add category$/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    expect(loadCategories().map((c) => c.name)).toEqual(["Groceries"]);
    expect(input).toHaveValue("  groceries ");
  });

  it("Uncategorized is fixed and has no remove control", () => {
    seed([{ id: "c1", name: "Groceries" }], []);
    render(<App />);
    const manage = screen.getByRole("region", { name: /manage categories/i });
    expect(within(manage).getByText("Uncategorized")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /remove.*uncategorized/i }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /^remove category/i }),
    ).toHaveLength(1);
  });

  it("removing a category moves its tasks to Uncategorized and updates both group counts", async () => {
    seed(
      [
        { id: "c1", name: "Errands" },
        { id: "c2", name: "Work" },
      ],
      [
        task("t1", "Buy stamps", 1, { categoryId: "c1" }),
        task("t2", "Ship demo", 2, { categoryId: "c2" }),
      ],
    );
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("heading", { name: /errands/i })).toHaveTextContent(
      "1",
    );
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent("1");

    await user.click(
      screen.getByRole("button", { name: "Remove category Errands" }),
    );

    expect(loadCategories().map((c) => c.name)).toEqual(["Work"]);
    const stored = loadTasks();
    expect(stored.find((t) => t.id === "t1" && "categoryId" in t)).toBeUndefined();
    expect(stored.map((t) => t.id).sort()).toEqual(["t1", "t2"]);
    expect(screen.queryByRole("heading", { name: /errands/i })).toBeNull();
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent("1");
    expect(
      screen.getByRole("heading", { name: /uncategorized/i }),
    ).toHaveTextContent("1");
    expect(screen.getByRole("status")).toHaveTextContent(
      /Removed category Errands/i,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/moved to Uncategorized/i);
    // Focus lands on a surviving control, not the body.
    expect(
      screen.getByRole("button", { name: "Remove category Work" }),
    ).toHaveFocus();
  });

  it("removing the last category moves focus to the category input", async () => {
    seed([{ id: "c1", name: "Errands" }], []);
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      screen.getByRole("button", { name: "Remove category Errands" }),
    );
    expect(screen.getByRole("textbox", { name: /new category/i })).toHaveFocus();
    expect(loadCategories()).toEqual([]);
  });

  it("adding a task with a chosen category lands in that group", async () => {
    seed([{ id: "c-work", name: "Work" }], []);
    const user = userEvent.setup();
    render(<App />);
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Buy milk",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: /category for new task/i }),
      "c-work",
    );
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    expect(
      screen.getByRole("heading", { name: /work/i }),
    ).toHaveTextContent("1");
    expect(screen.getByRole("listitem")).toHaveTextContent("Buy milk");
    expect(loadTasks()[0].categoryId).toBe("c-work");
    expect(
      screen.getByRole("combobox", { name: /category for new task/i }),
    ).toHaveValue("");
  });

  it("per-task reassign moves the task and updates both group counts", async () => {
    seed(
      [
        { id: "c-work", name: "Work" },
        { id: "c-home", name: "Home" },
      ],
      [
        task("t1", "Fix sink", 1, { categoryId: "c-work" }),
        task("t2", "Write memo", 2, { categoryId: "c-work" }),
        task("t3", "Buy milk", 3),
      ],
    );
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent(
      "2",
    );
    expect(screen.queryByRole("heading", { name: /home/i })).toBeNull();

    await user.selectOptions(
      screen.getByRole("combobox", { name: /category for fix sink/i }),
      "c-home",
    );

    expect(loadTasks().find((t) => t.id === "t1")?.categoryId).toBe("c-home");
    expect(screen.getByRole("heading", { name: /home/i })).toHaveTextContent(
      "1",
    );
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent(
      "1",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /Moved Fix sink to Home/i,
    );
  });

  it("reassigning a task to Uncategorized removes the stored categoryId property", async () => {
    seed(
      [{ id: "c-work", name: "Work" }],
      [task("t1", "Fix sink", 1, { categoryId: "c-work" })],
    );
    const user = userEvent.setup();
    render(<App />);
    await user.selectOptions(
      screen.getByRole("combobox", { name: /category for fix sink/i }),
      "",
    );
    const stored = loadTasks()[0];
    expect("categoryId" in stored).toBe(false);
    expect(screen.queryByRole("heading", { name: /work/i })).toBeNull();
    expect(
      screen.getByRole("heading", { name: /uncategorized/i }),
    ).toHaveTextContent("1");
    expect(screen.getByRole("status")).toHaveTextContent(
      /Moved Fix sink to Uncategorized/i,
    );
  });

  it("grouped view survives reload with categories, assignments, and grouping", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    await user.type(
      screen.getByRole("textbox", { name: /new category/i }),
      "Errands",
    );
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    const catId = loadCategories()[0].id;
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Post letter",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: /category for new task/i }),
      catId,
    );
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    unmount();
    render(<App />);
    expect(
      screen.getByRole("heading", { name: /errands/i }),
    ).toHaveTextContent("1");
    expect(screen.getByRole("listitem")).toHaveTextContent("Post letter");
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(loadTasks()[0].categoryId).toBe(catId);
  });

  it("group counts reflect the active filter and empty groups stay hidden", async () => {
    seed(
      [{ id: "c-work", name: "Work" }],
      [
        task("t1", "Active work", 1, { categoryId: "c-work" }),
        task("t2", "Done work", 2, { categoryId: "c-work", completed: true }),
        task("t3", "Active other", 3),
      ],
    );
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent(
      "2",
    );
    expect(
      screen.getByRole("heading", { name: /uncategorized/i }),
    ).toHaveTextContent("1");

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent(
      "1",
    );
    expect(
      screen.getByRole("heading", { name: /uncategorized/i }),
    ).toHaveTextContent("1");

    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.getByRole("heading", { name: /work/i })).toHaveTextContent(
      "1",
    );
    expect(screen.queryByRole("heading", { name: /uncategorized/i })).toBeNull();
  });
});

describe("CAT-1 — failure paths", () => {
  it("storage failure on add category shows an alert, keeps the draft, and applies nothing", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new category/i });
    await user.type(input, "Groceries");
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });
    await user.click(screen.getByRole("button", { name: /^add category$/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(input).toHaveValue("Groceries");
    expect(loadCategories()).toEqual([]);
    spy.mockRestore();
    // Retrying the retained draft succeeds and clears the stale alert.
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadCategories().map((c) => c.name)).toEqual(["Groceries"]);
  });

  it("storage read failure on category add shows an alert and retains the draft", async () => {
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new category/i });
    await user.type(input, "Groceries");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError");
    });
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(input).toHaveValue("Groceries");
  });

  it("storage failure on remove category shows an alert and leaves category and tasks intact", async () => {
    seed(
      [{ id: "c1", name: "Errands" }],
      [task("t1", "Buy stamps", 1, { categoryId: "c1" })],
    );
    const user = userEvent.setup();
    render(<App />);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(
      screen.getByRole("button", { name: "Remove category Errands" }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(screen.getByRole("heading", { name: /errands/i })).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("Buy stamps");
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(loadTasks()[0].categoryId).toBe("c1");
  });

  it("storage failure on reassign shows an alert and reverts the select", async () => {
    seed(
      [
        { id: "c1", name: "Errands" },
        { id: "c2", name: "Work" },
      ],
      [task("t1", "Buy stamps", 1, { categoryId: "c1" })],
    );
    const user = userEvent.setup();
    render(<App />);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const select = screen.getByRole("combobox", {
      name: /category for buy stamps/i,
    });
    await user.selectOptions(select, "c2");

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(select).toHaveValue("c1");
    expect(loadTasks()[0].categoryId).toBe("c1");
    expect(screen.getByRole("heading", { name: /errands/i })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /work/i })).toBeNull();
  });

  it("storage failure on add task with a chosen category keeps draft and choice", async () => {
    seed([{ id: "c1", name: "Work" }], []);
    const user = userEvent.setup();
    render(<App />);
    const input = screen.getByRole("textbox", { name: /new task/i });
    await user.type(input, "Pay rent");
    const select = screen.getByRole("combobox", {
      name: /category for new task/i,
    });
    await user.selectOptions(select, "c1");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(input).toHaveValue("Pay rent");
    expect(select).toHaveValue("c1");
    expect(loadTasks()).toEqual([]);
  });

  it("invalid stored category payload falls back without crashing or leaking malformed entries", () => {
    const goodTask = task("good-task", "Good task", 1);
    localStorage.setItem(CATEGORIES_KEY, "{not json");
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([goodTask, { id: "ghost-task", name: "Ghost" }]),
    );
    const first = render(<App />);
    expect(screen.getByRole("heading", { name: /to-do/i })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("Good task");
    expect(loadTasks()).toEqual([goodTask]);
    first.unmount();

    const goodCat: Category = { id: "good-cat", name: "Groceries" };
    const categorized = task("good-task", "Good task", 1, {
      categoryId: "good-cat",
    });
    seed(
      [goodCat, { id: "ghost", name: "" } as Category],
      [categorized, { id: "ghost-task", name: "Ghost" } as unknown as Task],
    );
    render(<App />);
    expect(screen.getByRole("heading", { name: /groceries/i })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(loadCategories()).toEqual([goodCat]);
    expect(loadTasks()).toEqual([categorized]);
  });
});

describe("CAT-1 — stale alert flags clear on every success path", () => {
  it("a successful category add clears a pending blank-task alert", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.type(
      screen.getByRole("textbox", { name: /new category/i }),
      "Groceries",
    );
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful task add clears a pending blank-category alert", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Recover{Enter}",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added Recover/);
  });

  it("a successful reassignment clears a pending blank-category alert", async () => {
    seed(
      [{ id: "c1", name: "Work" }],
      [task("t1", "Fix sink", 1)],
    );
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: /category for fix sink/i }),
      "c1",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful category removal clears a pending blank-task alert", async () => {
    seed([{ id: "c1", name: "Work" }], []);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Remove category Work" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful category removal clears a prior storage-failure alert", async () => {
    seed([{ id: "c1", name: "Work" }], []);
    const user = userEvent.setup();
    render(<App />);
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });
    await user.click(
      screen.getByRole("button", { name: "Remove category Work" }),
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    spy.mockRestore();
    await user.click(
      screen.getByRole("button", { name: "Remove category Work" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful toggle clears a pending blank-category alert", async () => {
    seed([], [task("t1", "Toggle me", 1)]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Toggle me" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful delete clears a pending blank-category alert", async () => {
    seed([], [task("t1", "Delete me", 1)]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete Delete me" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a successful filter switch clears a pending blank-category alert", async () => {
    seed([], [task("t1", "Keep me", 1)]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: /^add category$/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
