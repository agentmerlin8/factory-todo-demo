/// <reference types="node" />
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import App from "./App";
import {
  addCategory,
  loadCategories,
  loadTasks,
  saveTasks,
  type Category,
} from "./store";

const CATS_KEY = "todo-demo:categories";
const TASKS_KEY = "todo-demo:tasks";
const themeCss = readFileSync(join(__dirname, "index.css"), "utf8");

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

type User = ReturnType<typeof userEvent.setup>;

async function openManage(user: User) {
  await user.click(screen.getByRole("button", { name: "Manage categories" }));
}

function groupHeading(pattern: RegExp) {
  return screen.getByRole("heading", { name: pattern });
}

describe("CAT-1 — add with category", () => {
  it("adds a task into the category chosen at add time (default Uncategorized)", async () => {
    const errands = seedCategory("Errands");
    const user = userEvent.setup();
    render(<App />);

    const select = screen.getByRole("combobox", { name: "Category for new task" });
    expect(select).toHaveValue(""); // default: Uncategorized
    await user.selectOptions(select, errands.id);
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Buy oat milk",
    );
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(screen.getByRole("listitem")).toHaveTextContent("Buy oat milk");
    expect(loadTasks()[0].categoryId).toBe(errands.id);
    expect(screen.getByRole("status")).toHaveTextContent(/Added Buy oat milk/);

    // The select resets to Uncategorized: the next add lands there.
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Plain one{Enter}",
    );
    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(1)");
  });
});

describe("CAT-1 — per-task reassignment", () => {
  it("moves the task and updates both group counts", async () => {
    const errands = seedCategory("Errands");
    const home = seedCategory("Home");
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 1, categoryId: errands.id },
      { id: "b", title: "Fix the tap", completed: false, createdAt: 2 },
    ]);
    const user = userEvent.setup();
    render(<App />);

    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(1)");

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Fix the tap" }),
      home.id,
    );
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(groupHeading(/^home/i)).toHaveTextContent("(1)");
    expect(screen.queryByRole("heading", { name: /^uncategorized/i })).toBeNull();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Buy milk" }),
      home.id,
    );
    expect(groupHeading(/^home/i)).toHaveTextContent("(2)");
    expect(screen.queryByRole("heading", { name: /^errands/i })).toBeNull();
    expect(loadTasks().find((t) => t.id === "a")?.categoryId).toBe(home.id);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Moved Buy milk to Home\./,
    );
  });
});

describe("CAT-1 — manage categories", () => {
  it("adds and removes categories on the fly; Uncategorized is fixed with no remove control", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    const manage = screen.getByRole("region", { name: "Categories" });

    await user.type(
      within(manage).getByRole("textbox", { name: "New category name" }),
      "Errands",
    );
    await user.click(within(manage).getByRole("button", { name: "Add category" }));

    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(within(manage).getByText("Errands")).toBeInTheDocument();
    expect(within(manage).getByText("fixed")).toBeInTheDocument();
    expect(
      within(manage).queryByRole("button", {
        name: /remove category uncategorized/i,
      }),
    ).toBeNull();

    await user.click(
      within(manage).getByRole("button", { name: "Remove category Errands" }),
    );
    expect(loadCategories()).toEqual([]);
    expect(within(manage).queryByText("Errands")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Removed category Errands/);
  });

  it("rejects blank and duplicate names with accessible feedback; success clears the alert", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    const catInput = screen.getByRole("textbox", { name: "New category name" });

    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/blank categories/i);
    expect(catInput).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("");

    await user.type(catInput, "Errands");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands"]);
    expect(screen.queryByRole("alert")).toBeNull();

    await user.type(
      screen.getByRole("textbox", { name: "New category name" }),
      "errands",
    );
    await user.click(screen.getByRole("button", { name: "Add category" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    expect(screen.getByRole("textbox", { name: "New category name" })).toHaveValue(
      "errands",
    );

    // A successful task add clears the stale category-rejection flag.
    await user.type(
      screen.getByRole("textbox", { name: /new task/i }),
      "Fresh{Enter}",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/Added Fresh/);
  });

  it("removing a category moves its tasks to Uncategorized — no task deleted", async () => {
    const errands = seedCategory("Errands");
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 1, categoryId: errands.id },
      { id: "b", title: "Renew passport", completed: false, createdAt: 2 },
    ]);
    const user = userEvent.setup();
    render(<App />);
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(1)");

    await openManage(user);
    await user.click(
      screen.getByRole("button", { name: "Remove category Errands" }),
    );

    expect(screen.queryByRole("heading", { name: /^errands/i })).toBeNull();
    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(2)");
    expect(
      within(screen.getByRole("region", { name: "Tasks" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(loadTasks()).toHaveLength(2);
    expect(loadTasks().every((t) => !("categoryId" in t))).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Removed category Errands\. 1 task moved to Uncategorized\./,
    );
  });

  it("the grouped view, categories and assignments survive a reload", () => {
    const home = seedCategory("Home");
    const errands = seedCategory("Errands");
    saveTasks([
      { id: "a", title: "Errand task", completed: false, createdAt: 1, categoryId: errands.id },
      { id: "b", title: "Home task", completed: false, createdAt: 2, categoryId: home.id },
      { id: "c", title: "Loose task", completed: false, createdAt: 3 },
    ]);
    const { unmount } = render(<App />);
    const expected = ["Errands (1)", "Home (1)", "Uncategorized (1)"];
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(expected);
    unmount();
    render(<App />);
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(expected);
    expect(screen.getByRole("combobox", { name: "Category for Errand task" })).toHaveValue(
      errands.id,
    );
  });

  it("group headers count the filtered set and hide empty groups", async () => {
    const errands = seedCategory("Errands");
    const home = seedCategory("Home");
    saveTasks([
      { id: "e1", title: "Errand open", completed: false, createdAt: 1, categoryId: errands.id },
      { id: "e2", title: "Errand done", completed: true, createdAt: 2, categoryId: errands.id },
      { id: "h1", title: "Home done", completed: true, createdAt: 3, categoryId: home.id },
    ]);
    const user = userEvent.setup();
    render(<App />);

    expect(groupHeading(/^errands/i)).toHaveTextContent("(2)");
    expect(groupHeading(/^home/i)).toHaveTextContent("(1)");
    expect(screen.queryByRole("heading", { name: /^uncategorized/i })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(screen.queryByRole("heading", { name: /^home/i })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent("Errand open");

    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(groupHeading(/^home/i)).toHaveTextContent("(1)");
  });
});

describe("CAT-1 — failure paths", () => {
  it("addCategory storage failure: accessible error, draft kept, nothing written", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    const input = screen.getByRole("textbox", { name: "New category name" });
    await user.type(input, "Errands");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: "Add category" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(input).toHaveValue("Errands");
    expect(input).toHaveFocus();
    expect(localStorage.getItem(CATS_KEY)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("removeCategory storage failure: category and assignments stay", async () => {
    const errands = seedCategory("Errands");
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 1, categoryId: errands.id },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.click(
      screen.getByRole("button", { name: "Remove category Errands" }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(loadCategories().map((c) => c.id)).toEqual([errands.id]);
    expect(loadTasks()[0].categoryId).toBe(errands.id);
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("setTaskCategory storage failure: the select reverts and the alert fires", async () => {
    const errands = seedCategory("Errands");
    const home = seedCategory("Home");
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 1, categoryId: errands.id },
    ]);
    const user = userEvent.setup();
    render(<App />);
    const select = screen.getByRole("combobox", { name: "Category for Buy milk" });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await user.selectOptions(select, home.id);

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t be saved/i);
    expect(select).toHaveValue(errands.id);
    expect(loadTasks()[0].categoryId).toBe(errands.id);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("malformed stored category payloads are sanitized — no crash, orphans fall back", () => {
    localStorage.setItem(
      CATS_KEY,
      JSON.stringify([
        null,
        { id: 42, name: "numeric id" },
        { id: "ok", name: "  Errands " },
        { id: "ok", name: "Duplicate id" },
        { id: "y", name: "errands" },
      ]),
    );
    // Seed the RAW payload (saveTasks would sanitize): the third entry is an
    // object with a unique string id, so every other clause of the strict
    // read keeps it — only `isTask` rejects it (completed is not boolean).
    // Deleting that guard renders it and the count/absence assertions go red.
    localStorage.setItem(
      TASKS_KEY,
      JSON.stringify([
        { id: "a", title: "Filed task", completed: false, createdAt: 1, categoryId: "ok" },
        { id: "b", title: "Orphan task", completed: false, createdAt: 2, categoryId: "gone" },
        { id: "bad-task", title: "Ghost task", completed: "no", createdAt: 3 },
      ]),
    );
    render(<App />);

    expect(screen.getByRole("heading", { name: /to-do/i })).toBeInTheDocument();
    expect(groupHeading(/^errands/i)).toHaveTextContent("(1)");
    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(1)");
    expect(screen.getByRole("combobox", { name: "Category for Orphan task" })).toHaveValue(
      "",
    );
    // The guard-rejected task must be absent from the render and the count.
    expect(screen.queryByText("Ghost task")).toBeNull();
    expect(screen.getByTestId("task-count")).toHaveTextContent("2 tasks");
  });

  it("invalid stored category JSON renders the app without crashing", () => {
    localStorage.setItem(CATS_KEY, "{not json");
    saveTasks([{ id: "a", title: "Loose", completed: false, createdAt: 1 }]);
    render(<App />);

    expect(groupHeading(/^uncategorized/i)).toHaveTextContent("(1)");
    expect(
      screen.queryByRole("combobox", { name: "Category for new task" }),
    ).toBeNull();
  });
});

describe("CAT-1 — announcements and accessible names", () => {
  it("announces category operations distinctly", async () => {
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    const catInput = screen.getByRole("textbox", { name: "New category name" });

    await user.type(catInput, "Alpha");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const first = screen.getByRole("status").textContent ?? "";
    await user.type(catInput, "Beta");
    await user.click(screen.getByRole("button", { name: "Add category" }));
    const second = screen.getByRole("status").textContent ?? "";
    expect(first).toMatch(/Added category Alpha/);
    expect(second).toMatch(/Added category Beta/);
    expect(second).not.toBe(first);

    await user.click(screen.getByRole("button", { name: "Remove category Alpha" }));
    const third = screen.getByRole("status").textContent ?? "";
    expect(third).toMatch(/Removed category Alpha/);
    expect(third).toMatch(/0 tasks moved to Uncategorized/);
    expect(third).not.toBe(second);
  });

  it("keeps pre-existing accessible names unique and names the new controls", async () => {
    seedCategory("Errands");
    const user = userEvent.setup();
    render(<App />);
    // Backward compatibility: exactly one button named "Add" (task submit).
    expect(screen.getAllByRole("button", { name: /^add$/i })).toHaveLength(1);
    await openManage(user);
    expect(screen.getAllByRole("button", { name: /^add$/i })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Add category" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /new task/i })).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "New category name" }),
    ).toBeInTheDocument();
  });

  it("category controls carry the theme's opaque focus ring", async () => {
    const style = document.createElement("style");
    style.textContent = themeCss;
    document.head.appendChild(style);
    try {
      seedCategory("Errands");
      render(<App />);
      const user = userEvent.setup();
      await user.tab(); // new-task input -> add-form category select
      const select = screen.getByRole("combobox", { name: "Category for new task" });
      expect(select).toHaveFocus();
      const s = getComputedStyle(select);
      expect(s.outlineStyle).toBe("solid");
      expect(s.outlineColor).toBe("rgb(178, 62, 2)");
    } finally {
      style.remove();
    }
  });
});

describe("CAT-1 — stale-alert-flag gate", () => {
  it("clears the assertive alert on every mutation success path", async () => {
    const errands = seedCategory("Errands");
    const home = seedCategory("Home");
    saveTasks([
      { id: "a", title: "Buy milk", completed: false, createdAt: 1, categoryId: errands.id },
      { id: "b", title: "Fix the tap", completed: false, createdAt: 2, categoryId: home.id },
    ]);
    const user = userEvent.setup();
    render(<App />);
    await openManage(user);
    const catInput = screen.getByRole("textbox", { name: "New category name" });
    const addCat = screen.getByRole("button", { name: "Add category" });

    // Raise the shared assertive alert (case-insensitive duplicate draft).
    async function raiseStale() {
      await user.clear(catInput);
      await user.type(catInput, "errands");
      await user.click(addCat);
      expect(screen.getByRole("alert")).toHaveTextContent(/already exists/i);
    }

    // 1. toggle: a stale alert must not survive a successful completion.
    await raiseStale();
    await user.click(screen.getByRole("checkbox", { name: "Buy milk" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 2. filter switch.
    await raiseStale();
    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "All" }));

    // 3. per-task reassignment.
    await raiseStale();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category for Fix the tap" }),
      errands.id,
    );
    expect(screen.queryByRole("alert")).toBeNull();

    // 4. delete.
    await raiseStale();
    await user.click(screen.getByRole("button", { name: "Delete Fix the tap" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // 5. add a task.
    await raiseStale();
    await user.type(screen.getByRole("textbox", { name: /new task/i }), "Another{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();

    // 6. add a category.
    await raiseStale();
    await user.clear(catInput);
    await user.type(catInput, "Bills");
    await user.click(addCat);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(loadCategories().map((c) => c.name)).toEqual(["Errands", "Home", "Bills"]);

    // 7. remove a category.
    await raiseStale();
    await user.click(screen.getByRole("button", { name: "Remove category Home" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});