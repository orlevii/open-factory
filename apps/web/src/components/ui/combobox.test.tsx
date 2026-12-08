import * as React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { type ComboOption, Combobox } from "./combobox";

let off = () => {};
beforeEach(() => {
  off = installInputModality();
});
afterEach(() => off());

const OPTIONS: ComboOption[] = [
  { value: "", label: "None", fixed: true },
  { value: "alpha", label: "Alpha", keywords: ["first"] },
  { value: "beta", label: "Beta" },
  { value: "gamma", label: "Gamma", group: "Ended" },
];

function setup(props: Partial<React.ComponentProps<typeof Combobox>> = {}) {
  const onValueChange = vi.fn();
  render(
    <Combobox
      value=""
      onValueChange={onValueChange}
      options={OPTIONS}
      placeholder="Pick one"
      emptyText="No match."
      aria-label="Manager"
      {...props}
    />,
  );
  const trigger = screen.getByRole("combobox", { name: "Manager" });
  return { trigger, onValueChange };
}

const content = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
/** Each row's visible text (the current value's screen-reader ", selected" left out). */
const optionNames = () =>
  screen.getAllByRole("option").map((o) => {
    const copy = o.cloneNode(true) as HTMLElement;
    for (const sr of copy.querySelectorAll(".sr-only")) sr.remove();
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
  });
const highlighted = () =>
  screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true");

test("arrows move the highlight but never commit; Enter commits; click commits", async () => {
  const { trigger, onValueChange } = setup();
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  const before = highlighted();
  await userEvent.keyboard("{ArrowDown}");
  expect(highlighted()).not.toBe(before);
  await userEvent.keyboard("{ArrowDown}{ArrowUp}{ArrowDown}");
  expect(onValueChange).not.toHaveBeenCalled();
  expect(content()).not.toBeNull();
  await userEvent.keyboard("{Enter}");
  expect(onValueChange).toHaveBeenCalledTimes(1);
  expect(onValueChange).toHaveBeenCalledWith("beta");
  await vi.waitFor(() => expect(content()).toBeNull());

  await userEvent.click(trigger);
  await userEvent.click(await screen.findByRole("option", { name: "Alpha" }));
  expect(onValueChange).toHaveBeenLastCalledWith("alpha");
  await vi.waitFor(() => expect(content()).toBeNull());
});

test("filters by label and keywords; fixed options stay while filtering", async () => {
  const { trigger } = setup();
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  await userEvent.keyboard("first");
  await vi.waitFor(() => expect(optionNames()).toEqual(["None", "Alpha"]));
  await userEvent.clear(screen.getByRole("combobox", { name: "Search" }));
  await userEvent.keyboard("gam");
  await vi.waitFor(() => expect(optionNames()).toEqual(["None", "Gamma"]));
  await userEvent.keyboard("zzzz");
  await vi.waitFor(() => expect(optionNames()).toEqual(["None"]));
});

test("shows the empty text when nothing matches and there is no fixed option", async () => {
  const { trigger } = setup({ options: OPTIONS.filter((o) => !o.fixed) });
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  await userEvent.keyboard("zzzz");
  expect(await screen.findByText("No match.")).toBeInTheDocument();
});

test("order: fixed options, then the current value, then the rest; the current value is highlighted", async () => {
  const { trigger } = setup({ value: "beta" });
  await userEvent.click(trigger);
  const listbox = await screen.findByRole("listbox");
  expect(optionNames()).toEqual(["None", "Beta", "Alpha", "Gamma"]);
  expect(highlighted()?.textContent).toContain("Beta");
  expect(within(listbox).getByText("Ended")).toBeInTheDocument();
});

describe("trigger", () => {
  test("an empty trigger shows its placeholder and a chevron", () => {
    const { trigger } = setup({ options: OPTIONS.filter((o) => !o.fixed) });
    expect(trigger).toHaveAttribute("data-placeholder");
    expect(trigger).toHaveTextContent("Pick one");
    expect(trigger.querySelector("svg")).not.toBeNull();
  });

  test("shows the selected label; an unknown value renders as itself or through renderValue", () => {
    const { unmount } = render(
      <Combobox value="alpha" onValueChange={() => {}} options={OPTIONS} aria-label="A" />,
    );
    expect(screen.getByRole("combobox", { name: "A" })).toHaveTextContent("Alpha");
    expect(screen.getByRole("combobox", { name: "A" })).not.toHaveAttribute("data-placeholder");
    unmount();
    const { unmount: u2 } = render(
      <Combobox value="@ghost" onValueChange={() => {}} options={OPTIONS} aria-label="B" />,
    );
    expect(screen.getByRole("combobox", { name: "B" })).toHaveTextContent("@ghost");
    u2();
    render(
      <Combobox
        value="ghost"
        onValueChange={() => {}}
        options={OPTIONS}
        aria-label="C"
        renderValue={(v) => <b>chip {v}</b>}
      />,
    );
    expect(screen.getByRole("combobox", { name: "C" })).toHaveTextContent("chip ghost");
  });
});

test("the popover keeps the side it opened on while the filter narrows", async () => {
  const { trigger } = setup();
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  const c = content();

  // The side chosen at open stays: simulate the open landing on top, then narrow the filter.
  const wrapper = c?.parentElement as HTMLElement;
  await vi.waitFor(() => expect(wrapper.style.transform).not.toMatch(/-200%/));
  const placedBelow = wrapper.style.transform;
  c?.setAttribute("data-side", "top");
  await userEvent.keyboard("a");
  await vi.waitFor(() => expect(wrapper.style.transform).not.toBe(placedBelow));
  expect(c).toHaveAttribute("data-side", "top");
});

test("keyboard-opened popover is stamped data-instant", async () => {
  const { trigger } = setup();
  trigger.focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(content()).toHaveAttribute("data-instant"));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(content()).toBeNull());
  await userEvent.click(trigger);
  await vi.waitFor(() => expect(content()).not.toBeNull());
  expect(content()).not.toHaveAttribute("data-instant");
});

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON() {} }) as DOMRect;
const translateX = (el: HTMLElement) => /translate\(([-\d.]+)px/.exec(el.style.transform)?.[1];

test("locking the side keeps the popover's horizontal place (a shifted popover doesn't snap back)", async () => {
  const { trigger } = setup();
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect(300, 0, 100, 32));
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  const c = content() as HTMLElement;
  const wrapper = c.parentElement as HTMLElement;
  await vi.waitFor(() => expect(translateX(wrapper)).toBe("300"));
  // Simulate collision shift having moved the open popover 60px left to stay in the viewport.
  vi.spyOn(c, "getBoundingClientRect").mockReturnValue(rect(240, 36, 384, 330));
  await userEvent.keyboard("a");
  await vi.waitFor(() => expect(translateX(wrapper)).toBe("240"));
});

test("ArrowDown or ArrowUp on the closed trigger opens it, stamped data-instant, without committing", async () => {
  const { trigger, onValueChange } = setup();
  for (const key of ["{ArrowDown}", "{ArrowUp}"]) {
    trigger.focus();
    await userEvent.keyboard(key);
    await vi.waitFor(() => expect(content()).toHaveAttribute("data-instant"));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(content()).toBeNull());
  }
  expect(onValueChange).not.toHaveBeenCalled();
});

test("typing then Enter commits the best match, not the fixed option kept on top", async () => {
  const { trigger, onValueChange } = setup();
  await userEvent.click(trigger);
  await userEvent.type(await screen.findByRole("combobox", { name: "Search" }), "bet");
  await vi.waitFor(() => expect(highlighted()).toHaveTextContent("Beta"));
  await userEvent.keyboard("{Enter}");
  expect(onValueChange).toHaveBeenCalledWith("beta");
});

test("one renderOption draws every non-trigger row; id, disabled and describedby reach the trigger", async () => {
  const renderOption = (o: ComboOption) => <b data-testid="row">{o.label.toUpperCase()}</b>;
  const { trigger } = setup({ renderOption, id: "f-mgr", "aria-describedby": "h", "aria-invalid": true });
  expect(trigger).toHaveAttribute("id", "f-mgr");
  expect(trigger).toHaveAttribute("aria-describedby", "h");
  expect(trigger).toHaveAttribute("aria-invalid", "true");
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  expect(screen.getAllByTestId("row").map((r) => r.textContent)).toEqual(
    expect.arrayContaining(["ALPHA", "BETA", "GAMMA", "NONE"]),
  );
});

test("disabled cannot be opened by click or keyboard", async () => {
  const { trigger, onValueChange } = setup({ disabled: true });
  expect(trigger).toBeDisabled();
  await userEvent.click(trigger);
  expect(screen.queryByRole("listbox")).toBeNull();
  trigger.focus();
  await userEvent.keyboard("{Enter}{ArrowDown} ");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(onValueChange).not.toHaveBeenCalled();
});

test("a long value renders whole in the trigger's value slot", () => {
  const long = "A very long option label that cannot possibly fit in the trigger".repeat(3);
  const { trigger } = setup({ options: [{ value: "x", label: long }], value: "x" });
  const slot = trigger.querySelector<HTMLElement>('[data-slot="combobox-value"]');
  expect(slot).not.toBeNull();
  const text = slot?.firstElementChild;
  expect(text).toHaveTextContent(long);
});

test("a rendered value is a direct child of the slot, so it shrinks with it", () => {
  const { trigger } = setup({
    options: [{ value: "x", label: "X" }],
    value: "x",
    renderValue: () => <span data-testid="chip">chip</span>,
  });
  const slot = trigger.querySelector('[data-slot="combobox-value"]');
  expect(screen.getByTestId("chip").parentElement).toBe(slot);
});

test("the popover and its listbox are named after the combobox", async () => {
  const { trigger } = setup();
  await userEvent.click(trigger);
  expect(await screen.findByRole("listbox", { name: "Manager" })).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Manager" })).toBeInTheDocument();
});

test("the current value's row says it is selected to a screen reader, not only with a check", async () => {
  const { trigger } = setup({ value: "beta" });
  await userEvent.click(trigger);
  const row = await screen.findByRole("option", { name: /^Beta/ });
  expect(row).toHaveAccessibleName("Beta, selected");
  expect(screen.getByRole("option", { name: "Alpha" })).toBeInTheDocument();
});

function multi() {
  const announce = vi.fn();
  const onValueChange = vi.fn();
  const options: ComboOption[] = [
    { value: "tdd", label: "tdd" },
    { value: "review", label: "review" },
    { value: "debug", label: "debug" },
  ];
  function Host({ names }: { names: string[] }) {
    const added = React.useMemo(() => new Set(names), [names.join("\0")]);
    return (
      <Combobox
        value=""
        onValueChange={(v) => {
          onValueChange(v);
          setNames((n) => [...n, v]);
        }}
        options={options}
        aria-label="Skills"
        multiple={{ added, announce }}
        trigger={<button type="button">Add skill</button>}
      />
    );
  }
  let setNames: React.Dispatch<React.SetStateAction<string[]>> = () => {};
  function Wrap() {
    const [names, set] = React.useState<string[]>([]);
    setNames = set;
    return <Host names={names} />;
  }
  render(<Wrap />);
  return { announce, onValueChange };
}

test("multi: Enter adds, stays open, marks Added, moves the highlight, announces", async () => {
  const { announce, onValueChange } = multi();
  await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
  const list = await screen.findByRole("listbox");
  expect(list).not.toHaveAttribute("aria-multiselectable");
  await userEvent.keyboard("{Enter}");
  expect(onValueChange).toHaveBeenCalledWith("tdd");
  expect(announce).toHaveBeenCalledWith("Added tdd");
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  const [first] = screen.getAllByRole("option");
  expect(first).toHaveAttribute("aria-disabled", "true");
  expect(first).toHaveTextContent("Added");
  expect(highlighted()).toHaveTextContent("review");
  await userEvent.keyboard("{Enter}");
  expect(announce).toHaveBeenLastCalledWith("Added review");
});

test("multi: options added before the popover opens are left out", async () => {
  multi();
  await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
  await screen.findByRole("listbox");
  await userEvent.keyboard("{Enter}{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
  await screen.findByRole("listbox");
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["review", "debug"]);
});

test("multi with a caller trigger: the first pick keeps the popover's horizontal place", async () => {
  multi();
  const trigger = screen.getByRole("button", { name: "Add skill" });
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect(300, 0, 100, 32));
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  const c = content() as HTMLElement;
  const wrapper = c.parentElement as HTMLElement;
  await vi.waitFor(() => expect(translateX(wrapper)).toBe("300"));
  // Collision shift had moved the open popover 60px left; the first pick locks it where it is.
  vi.spyOn(c, "getBoundingClientRect").mockReturnValue(rect(240, 36, 384, 330));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(translateX(wrapper)).toBe("240"));
});

test("multi: a filter with no match says so, instead of the empty-list text", async () => {
  multi();
  await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
  await screen.findByRole("listbox");
  await userEvent.keyboard("zzz");
  expect(screen.getByText("No matches.")).toBeInTheDocument();
});

test("filter ranks the exact name, then a prefix, then a substring; a description matches only as a substring", async () => {
  const skills: ComboOption[] = [
    { value: "a", label: "write-docs", keywords: ["Turns tdd notes into docs"] },
    { value: "b", label: "my-tdd-helper" },
    { value: "c", label: "tdd-guard" },
    { value: "d", label: "tdd" },
    { value: "e", label: "test-driven-deploy", keywords: ["Tests dependencies, then deploys"] },
    { value: "f", label: "lint" },
  ];
  const { trigger } = setup({ options: skills });
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  await userEvent.keyboard("tdd");
  // Exact, prefix, name substring, then fuzzy name; the description hit (write-docs) comes after them and
  // "lint" (no match anywhere) is gone.
  await vi.waitFor(() =>
    expect(optionNames()).toEqual(["tdd", "tdd-guard", "my-tdd-helper", "test-driven-deploy", "write-docs"]),
  );
});

test("without group rows, the group name is not matched: a single-select keeps today's filter", async () => {
  const { trigger } = setup();
  await userEvent.click(trigger);
  await screen.findByRole("listbox");
  await userEvent.keyboard("ended");
  await vi.waitFor(() => expect(optionNames()).toEqual(["None"]));
});

describe("group rows", () => {
  const LONG = "acme/a-very-long-source-name-that-keeps-going";
  const OPTIONS_G: ComboOption[] = [
    { value: "tdd", label: "tdd", keywords: ["Write the test first"], group: "Host" },
    { value: "review", label: "review", keywords: ["Ask for a review"], group: "Host" },
    ...Array.from({ length: 25 }, (_, i) => ({
      value: `s${i}`,
      label: `skill-${i}`,
      keywords: [i === 3 ? "Deploys previews" : "Does a thing"],
      group: LONG,
    })),
    { value: "lint", label: "lint", group: "tools" },
  ];

  function groups(onRefuse?: (v: string) => boolean) {
    const announce = vi.fn();
    const onValueChange = vi.fn();
    let setNames: React.Dispatch<React.SetStateAction<string[]>> = () => {};
    function Wrap() {
      const [names, set] = React.useState<string[]>([]);
      setNames = set;
      const added = React.useMemo(() => new Set(names), [names]);
      return (
        <Combobox
          value=""
          onValueChange={(v) => {
            onValueChange(v);
            if (!onRefuse?.(v)) setNames((n) => [...n, v]);
          }}
          options={OPTIONS_G}
          aria-label="Skills"
          multiple={{
            added,
            announce,
            groupRows: true,
            noun: { one: "skill", many: "skills" },
            remove: (v) => setNames((n) => n.filter((x) => x !== v)),
          }}
          trigger={<button type="button">Add skill</button>}
        />
      );
    }
    render(<Wrap />);
    return { announce, onValueChange, set: (n: string[]) => setNames(n) };
  }
  const openIt = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
    return screen.findByRole("listbox");
  };
  const rowOf = (group: string) =>
    within(screen.getByRole("group", { name: group })).getAllByRole("option")[0] as HTMLElement;
  const skillsIn = (group: string) =>
    within(screen.getByRole("group", { name: group }))
      .getAllByRole("option")
      .slice(1)
      .map((o) => o.querySelector("[data-slot=option-label]")?.textContent);
  const checkOf = (row: HTMLElement) => row.querySelector<HTMLElement>("[data-slot=group-check]") as HTMLElement;
  const chevronOf = (row: HTMLElement) => row.querySelector<HTMLElement>("[data-slot=group-toggle]") as HTMLElement;
  const search = () => screen.getByRole("combobox", { name: "Search" });

  test("opens with every group collapsed: one row each, with its count; the first group row is highlighted", async () => {
    groups();
    await openIt();
    expect(screen.getAllByRole("option")).toHaveLength(3);
    for (const g of ["Host", LONG, "tools"]) expect(rowOf(g)).toHaveAttribute("data-expanded", "false");
    expect(rowOf("Host")).toHaveTextContent("0 of 2");
    expect(rowOf(LONG)).toHaveTextContent("0 of 25");
    expect(highlighted()).toBe(rowOf("Host"));
  });

  test("a click on the chevron or the name opens and closes a group without ticking it", async () => {
    const { onValueChange } = groups();
    await openIt();
    await userEvent.click(chevronOf(rowOf("Host")));
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "true");
    expect(skillsIn("Host")).toEqual(["tdd", "review"]);
    await userEvent.click(within(rowOf("Host")).getByText("Host"));
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "false");
    expect(skillsIn("Host")).toEqual([]);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  test("Right and Left open and close the highlighted group, Enter toggles it; none of them ticks", async () => {
    const { onValueChange } = groups();
    await openIt();
    await userEvent.keyboard("{ArrowRight}");
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "true");
    await userEvent.keyboard("{ArrowLeft}");
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "false");
    await userEvent.keyboard("{Enter}");
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "true");
    expect(highlighted()).toBe(rowOf("Host"));
    await userEvent.keyboard("{Enter}");
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "false");
    expect(onValueChange).not.toHaveBeenCalled();
    expect(search()).toHaveValue("");
  });

  test("Up and Down move over visible rows only; Enter on a skill adds it", async () => {
    const { onValueChange } = groups();
    await openIt();
    await userEvent.keyboard("{ArrowDown}");
    expect(highlighted()).toBe(rowOf(LONG));
    await userEvent.keyboard("{ArrowUp}{ArrowRight}{ArrowDown}");
    expect(highlighted()).toHaveTextContent("tdd");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(highlighted()).toBe(rowOf(LONG));
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("review");
  });

  test("groups opened by hand stay open while it is open; every opening starts collapsed", async () => {
    groups();
    await openIt();
    await userEvent.click(chevronOf(rowOf("tools")));
    await userEvent.keyboard("tdd");
    await vi.waitFor(() => expect(screen.queryByRole("group", { name: "tools" })).toBeNull());
    await userEvent.clear(search());
    await vi.waitFor(() => expect(rowOf("tools")).toHaveAttribute("data-expanded", "true"));
    expect(rowOf("Host")).toHaveAttribute("data-expanded", "false");
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(content()).toBeNull());
    await openIt();
    expect(rowOf("tools")).toHaveAttribute("data-expanded", "false");
  });

  test("a skill match opens its group with only the matching skills; other groups are hidden", async () => {
    groups();
    await openIt();
    await userEvent.keyboard("preview");
    await vi.waitFor(() => expect(rowOf(LONG)).toHaveAttribute("data-expanded", "true"));
    expect(skillsIn(LONG)).toEqual(["skill-3"]);
    expect(screen.queryByRole("group", { name: "Host" })).toBeNull();
    expect(highlighted()).toHaveTextContent("skill-3");
  });

  test("a group-name match opens the group with all of its skills; a word's middle doesn't match", async () => {
    groups();
    await openIt();
    await userEvent.keyboard("host");
    await vi.waitFor(() => expect(rowOf("Host")).toHaveAttribute("data-expanded", "true"));
    expect(skillsIn("Host")).toEqual(["tdd", "review"]);
    // The highlight is a skill, never the group's row, so Enter adds one skill.
    expect(highlighted()).toHaveTextContent("tdd");
    await userEvent.clear(search());
    await userEvent.keyboard("source");
    await vi.waitFor(() => expect(skillsIn(LONG)).toHaveLength(25));
    await userEvent.clear(search());
    await userEvent.keyboard("ools");
    await vi.waitFor(() => expect(screen.queryByRole("group", { name: "tools" })).toBeNull());
  });

  test("clearing the filter collapses the groups it opened", async () => {
    groups();
    await openIt();
    await userEvent.keyboard("tdd");
    await vi.waitFor(() => expect(rowOf("Host")).toHaveAttribute("data-expanded", "true"));
    await userEvent.clear(search());
    await vi.waitFor(() => expect(rowOf("Host")).toHaveAttribute("data-expanded", "false"));
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  test("while filtering, the group's box ticks the whole group, hidden skills too, and says how many", async () => {
    const { announce, onValueChange } = groups();
    await openIt();
    await userEvent.keyboard("preview");
    await vi.waitFor(() => expect(rowOf(LONG)).toHaveTextContent("0 of 25"));
    await userEvent.click(checkOf(rowOf(LONG)));
    expect(onValueChange).toHaveBeenCalledTimes(25);
    expect(announce).toHaveBeenLastCalledWith("Added 25 skills");
    expect(rowOf(LONG)).toHaveTextContent("25 of 25");
    expect(highlighted()).toBe(rowOf(LONG));
    expect(rowOf(LONG)).toHaveAttribute("data-expanded", "true");
    await userEvent.click(checkOf(rowOf(LONG)));
    expect(announce).toHaveBeenLastCalledWith("Removed 25 skills");
    expect(rowOf(LONG)).toHaveTextContent("0 of 25");
  });

  test("the box is mixed while some of the group is added, and a tick adds the rest", async () => {
    const { onValueChange } = groups();
    await openIt();
    await userEvent.keyboard("review");
    await vi.waitFor(() => expect(highlighted()).toHaveTextContent("review"));
    await userEvent.keyboard("{Enter}");
    expect(rowOf("Host")).toHaveTextContent("1 of 2");
    expect(checkOf(rowOf("Host")).querySelector("[data-mixed]")).not.toBeNull();
    await userEvent.click(checkOf(rowOf("Host")));
    expect(onValueChange).toHaveBeenLastCalledWith("tdd");
    expect(checkOf(rowOf("Host")).querySelector("[data-checked]")).not.toBeNull();
  });

  test("Space ticks the highlighted group; while typing a filter it is just a space", async () => {
    const { announce } = groups();
    await openIt();
    await userEvent.keyboard(" ");
    expect(announce).toHaveBeenLastCalledWith("Added 2 skills");
    expect(highlighted()).toBe(rowOf("Host"));
    expect(search()).toHaveValue("");
    announce.mockClear();
    await userEvent.keyboard("skill ");
    expect(search()).toHaveValue("skill ");
    expect(announce).not.toHaveBeenCalled();
  });

  test("a group's state is in its row's accessible name", async () => {
    groups();
    await openIt();
    expect(rowOf("Host")).toHaveAccessibleName("Host, 2 skills, none added, collapsed");
    // ARIA has no aria-expanded on an option: the state is in the name.
    expect(rowOf("Host")).not.toHaveAttribute("aria-expanded");
    expect(rowOf("Host")).toHaveAccessibleDescription("Space adds 2 skills");
    await userEvent.keyboard("{ArrowRight}");
    expect(rowOf("Host")).toHaveAccessibleName("Host, 2 skills, none added, expanded");
    await userEvent.keyboard(" ");
    expect(rowOf("Host")).toHaveAccessibleName("Host, 2 skills, all added, expanded");
    expect(rowOf("Host")).toHaveAccessibleDescription("Space removes 2 skills");
  });

  test("a group-name match hands renderGroup the matched range, so the match can stay in view", async () => {
    const renderGroup = vi.fn((g: string, match?: [number, number]) => (
      <span data-testid="heading">{match ? `${g.slice(0, match[0])}[${g.slice(...match)}]${g.slice(match[1])}` : g}</span>
    ));
    function Wrap() {
      const [names] = React.useState<string[]>([]);
      return (
        <Combobox
          value=""
          onValueChange={() => {}}
          options={OPTIONS_G}
          aria-label="Skills"
          renderGroup={renderGroup}
          multiple={{ added: new Set(names), announce: () => {}, groupRows: true }}
          trigger={<button type="button">Add skill</button>}
        />
      );
    }
    render(<Wrap />);
    await openIt();
    await userEvent.keyboard("Source");
    await vi.waitFor(() =>
      expect(within(rowOf(LONG)).getByTestId("heading")).toHaveTextContent(
        "acme/a-very-long-[source]-name-that-keeps-going",
      ),
    );
    expect(rowOf(LONG)).toHaveAttribute("title", LONG);
  });

  test("a highlight on a group's first skill keeps the group's row in view", async () => {
    groups();
    await openIt();
    const into = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    await userEvent.keyboard("host");
    await vi.waitFor(() => expect(highlighted()).toHaveTextContent("tdd"));
    await vi.waitFor(() => expect(into.mock.contexts).toContain(rowOf("Host")));
    into.mockRestore();
  });

  test("hovering a group's first skill never scrolls the list; a filter's best match below the fold is scrolled to", async () => {
    groups();
    await openIt();
    await userEvent.click(chevronOf(rowOf("Host")));
    const into = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    await userEvent.hover(screen.getByRole("option", { name: /^tdd/ }));
    await userEvent.hover(screen.getByRole("option", { name: /^review/ }));
    expect(into).not.toHaveBeenCalled();
    await userEvent.type(search(), "skill-20");
    await vi.waitFor(() => expect(highlighted()).toHaveTextContent("skill-20"));
    await vi.waitFor(() => expect(into.mock.contexts).toContain(highlighted()));
    into.mockRestore();
  });

  test("no results says so", async () => {
    groups();
    await openIt();
    await userEvent.keyboard("zzzz");
    expect(await screen.findByText("No matches.")).toBeInTheDocument();
  });
});
