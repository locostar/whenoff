import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Node {
  constructor(tag = "") {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = { toggle() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener() {}
}

test("달력은 월요일부터 날짜와 여러 날의 일정을 배치한다", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /class="weekdays"><span>월<\/span><span>화<\/span><span>수<\/span><span>목<\/span><span>금<\/span><span>토<\/span><span>일<\/span>/);

  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const renderSource = source.slice(0, source.indexOf("function renderSharingList()"));
  const elements = Object.fromEntries(["#month-title", "#members", "#sharing-dialog", "#calendar", "#shift-entry"].map((id) => [id, new Node()]));
  elements["#shift-entry"].hidden = true;
  const document = {
    querySelector: (selector) => elements[selector],
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => ({ textContent: text }),
  };
  for (const [year, month] of [[2026, 11], [2026, 12], [2027, 2], [2024, 2], [2027, 5]]) {
    runInNewContext(`${renderSource}
      state.user = { id: "user", name: "사용자" };
      state.members = [state.user];
      state.month = new Date(${year}, ${month - 1}, 1);
      state.events = [{ user_id: "user", date: "2026-11-01", end_date: "2026-11-03", title: "일정" }];
      renderCalendar();`, { document });
    const weeks = elements["#calendar"].children;
    const cells = weeks.flatMap((week) => week.children.filter((child) => child.className?.includes("day")));
    const days = new Date(year, month, 0).getDate();
    const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
    assert.equal(cells.length, Math.ceil((offset + days) / 7) * 7);
    for (let day = 1; day <= days; day++) {
      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      assert.equal(cells[offset + day - 1].attributes["aria-label"]?.slice(0, 10), date);
      assert.equal((offset + day - 1) % 7, (new Date(year, month - 1, day).getDay() + 6) % 7);
    }
    if (year === 2026 && month === 11) {
      const firstBar = weeks[0].children.at(-1).children[0];
      const secondBar = weeks[1].children.at(-1).children[0];
      assert.equal(firstBar.style.gridColumn, "7 / 8");
      assert.equal(secondBar.style.gridColumn, "1 / 3");
    }
  }
});

test("선택한 일정 색상을 표시하고 다른 색상의 연속 일정은 합치지 않는다", () => {
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const renderSource = source.slice(0, source.indexOf("function renderSharingList()"));
  const elements = Object.fromEntries(["#month-title", "#members", "#sharing-dialog", "#calendar", "#shift-entry"].map((id) => [id, new Node()]));
  elements["#shift-entry"].hidden = true;
  const document = {
    querySelector: (selector) => elements[selector],
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => ({ textContent: text }),
  };
  runInNewContext(`${renderSource}
    state.user = { id: "user", name: "사용자" };
    state.members = [state.user];
    state.month = new Date(2026, 11, 1);
    state.events = [
      { user_id: "user", date: "2026-12-01", end_date: "2026-12-01", title: "일정", display_color: "blue" },
      { user_id: "user", date: "2026-12-02", end_date: "2026-12-02", title: "일정", display_color: "pink" },
      { user_id: "user", date: "2026-12-03", end_date: "2026-12-03", title: "일정", display_color: "pink" },
      { user_id: "user", date: "2026-12-04", end_date: "2026-12-04", title: "기존", display_color: null },
    ];
    renderCalendar();`, { document });
  const bars = elements["#calendar"].children[0].children.at(-1).children;
  assert.equal(bars.length, 3);
  assert.equal(bars[0].style.backgroundColor, "#d9edff");
  assert.equal(bars[1].style.backgroundColor, "#ffe1e7");
  assert.equal(bars[1].style.gridColumn, "3 / 5");
  assert.match(bars[2].style.backgroundColor, /^hsl\(/);
});

test("일정 수정 시 저장된 색상과 작성자 색상을 선택한다", () => {
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const renderSource = source.slice(0, source.indexOf("function renderSharingList()"));
  const inputs = [{ value: "blue", checked: true }, { value: "pink", checked: false }, { value: "", checked: false }];
  const select = runInNewContext(`${renderSource}\nselectEventColor`, {});
  select(inputs, "pink");
  assert.deepEqual(inputs.map((input) => input.checked), [false, true, false]);
  select(inputs, null);
  assert.deepEqual(inputs.map((input) => input.checked), [false, false, true]);
});
