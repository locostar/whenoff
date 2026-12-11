const $ = (selector) => document.querySelector(selector);
const kinds = { morning: "M", day: "D", night: "N", off: "DO", vacation: "휴가" };
const shiftColors = {
  morning: ["#fff0c2", "#785100"], day: ["#d9edff", "#17537d"],
  night: ["#e6ddfa", "#563986"], off: ["#e5e9ef", "#465369"],
  vacation: ["#d9f3df", "#235f38"], custom: ["#ffe1e7", "#83364a"],
};
const eventColors = {
  blue: ["#d9edff", "#17537d"], pink: ["#ffe1e7", "#83364a"],
  green: ["#d9f3df", "#235f38"], orange: ["#fff0c2", "#785100"],
  purple: ["#e6ddfa", "#563986"], gray: ["#e5e9ef", "#465369"],
};
const state = {
  user: null, groups: [], groupId: "", members: [], shifts: [], events: [], customTypes: [],
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: "", shiftDate: "", calendarRequest: 0, view: "all",
};

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthString(date) {
  return localDate(date).slice(0, 7);
}

let noticeTimer;
function notice(message) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => element.classList.remove("show"), 5000);
}

async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("서버 응답을 확인할 수 없습니다.");
  }
  if (!response.ok) {
    const error = new Error(data.error || "요청을 처리하지 못했습니다.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function handle(action) {
  return async (event) => {
    try {
      await action(event);
    } catch (error) {
      notice(error.message || "오류가 발생했습니다. 다시 시도해 주세요.");
    }
  };
}

function memberName(userId) {
  return state.members.find((member) => member.id === userId)?.name || "그룹원";
}

function shiftLabel(shift) {
  return shift.custom_type_id ? shift.custom_name : kinds[shift.kind];
}

function colorShift(node, kind, customTypeId) {
  if (!kind && !customTypeId) return;
  const [background, foreground] = shiftColors[customTypeId ? "custom" : kind];
  node.style.backgroundColor = background;
  node.style.color = foreground;
}

function memberNumber(userId) {
  const index = state.members.findIndex((member) => member.id === userId);
  return index < 0 ? "?" : String(index + 1);
}

function memberColors(userId) {
  const index = Math.max(0, state.members.findIndex((member) => member.id === userId));
  const hue = Math.round((index * 137.508 + 250) % 360);
  return [`hsl(${hue} 75% 90%)`, `hsl(${hue} 60% 25%)`];
}

function eventColor(userId, displayColor) {
  return displayColor ? eventColors[displayColor] : memberColors(userId);
}

function selectEventColor(inputs, color) {
  for (const input of inputs) input.checked = input.value === (color || "");
}

function moveDate(value, offset) {
  const [year, month, day] = value.split("-").map(Number);
  return localDate(new Date(year, month - 1, day + offset));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showAuth(register = false) {
  $("#loading").hidden = true;
  $("#app").hidden = true;
  $("#auth").hidden = false;
  $("#name-label").hidden = !register;
  $("#auth-form").elements.name.required = register;
  $("#auth-form").elements.password.autocomplete = register ? "new-password" : "current-password";
  $("#auth-submit").textContent = register ? "회원가입" : "로그인";
  $("#login-tab").classList.toggle("active", !register);
  $("#register-tab").classList.toggle("active", register);
  $("#invite-auth-hint").hidden = !sessionStorage.getItem("pendingInvite");
}

async function loadGroups() {
  const { groups } = await api("/groups");
  state.groups = groups;
  if (!groups.length) throw new Error("참여 중인 그룹이 없습니다.");
  if (!groups.some((group) => group.id === state.groupId)) state.groupId = groups[0].id;
  await loadCalendar();
}

async function loadCalendar() {
  const requestId = ++state.calendarRequest;
  const data = await api(`/calendar?month=${monthString(state.month)}`);
  if (requestId !== state.calendarRequest) return;
  state.members = data.members;
  state.shifts = data.shifts;
  state.events = data.events;
  const self = state.members.find((member) => member.id === state.user.id);
  if (self) state.user.name = self.name;
  renderCalendar();
}

function visibleOwner(userId) {
  return state.view === "all" || userId === state.user.id;
}

function renderCalendar() {
  $("#month-title").textContent = `${state.month.getFullYear()}년 ${state.month.getMonth() + 1}월`;
  const members = $("#members");
  members.replaceChildren();
  for (const member of state.members.filter((member) => visibleOwner(member.id))) {
    const item = element("span", "member");
    const number = element("span", "member-number", memberNumber(member.id));
    const [background, foreground] = memberColors(member.id);
    number.style.backgroundColor = background;
    number.style.color = foreground;
    item.append(number, document.createTextNode(member.name + (member.id === state.user.id ? " (나)" : "")));
    members.append(item);
  }
  if ($("#sharing-dialog").open) renderSharingList();

  const calendar = $("#calendar");
  calendar.replaceChildren();
  const firstDay = (new Date(state.month.getFullYear(), state.month.getMonth(), 1).getDay() + 6) % 7;
  const days = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 0).getDate();
  const cellCount = Math.ceil((firstDay + days) / 7) * 7;
  const today = localDate(new Date());
  for (let start = 0; start < cellCount; start += 7) {
    const week = element("div", "calendar-week");
    const dates = Array.from({ length: 7 }, (_, column) => {
      const day = start + column - firstDay + 1;
      return day >= 1 && day <= days ? `${monthString(state.month)}-${String(day).padStart(2, "0")}` : null;
    });
    const segments = [];
    for (const member of state.members.filter((member) => visibleOwner(member.id))) {
      for (let column = 0; column < 7; column++) {
        const date = dates[column];
        const shift = date && state.shifts.find((s) => s.user_id === member.id && s.date === date);
        if (shift) segments.push({ userId: member.id, colorKind: shift.kind, customTypeId: shift.custom_type_id, text: shiftLabel(shift), start: column, end: column });
      }
    }
    for (const event of state.events.filter((event) => visibleOwner(event.user_id))) {
      const columns = dates.map((date, index) => date && event.date <= date && date <= event.end_date ? index : -1).filter((index) => index >= 0);
      if (columns.length) segments.push({ userId: event.user_id, text: event.title, color: event.display_color, start: columns[0], end: columns[columns.length - 1], event: true });
    }
    for (let i = 0; i < segments.length; i++) {
      if (!segments[i].event) continue;
      for (let j = i + 1; j < segments.length; j++) {
        const a = segments[i];
        const b = segments[j];
        if (b.event && a.userId === b.userId && a.text === b.text && a.color === b.color && (a.end + 1 === b.start || b.end + 1 === a.start)) {
          a.start = Math.min(a.start, b.start);
          a.end = Math.max(a.end, b.end);
          segments.splice(j, 1);
          j = i;
        }
      }
    }
    segments.sort((a, b) => Number(!!a.event) - Number(!!b.event) || a.start - b.start || a.end - b.end || a.userId.localeCompare(b.userId) || a.text.localeCompare(b.text));
    const lanes = [];
    let eventLaneStart = null;
    for (const segment of segments) {
      if (segment.event && eventLaneStart === null) eventLaneStart = lanes.length;
      const startLane = segment.event ? eventLaneStart : 0;
      let lane = lanes.findIndex((end, index) => index >= startLane && end < segment.start);
      if (lane === -1) lane = lanes.length;
      lanes[lane] = segment.end;
      segment.lane = lane;
    }
    week.style.setProperty("--week-height", `${Math.max(87, 38 + lanes.length * 34)}px`);
    dates.forEach((date) => {
      if (!date) { week.append(element("div", "day empty")); return; }
      const button = element("button", "day");
      button.type = "button";
      button.classList.toggle("today", date === today);
      button.classList.toggle("selected", !$("#shift-entry").hidden && date === state.shiftDate);
      if (!$("#shift-entry").hidden) button.setAttribute("aria-pressed", String(date === state.shiftDate));
      button.append(element("span", "day-number", String(Number(date.slice(-2)))));
      const items = [
        ...state.shifts.filter((shift) => visibleOwner(shift.user_id) && shift.date === date).map((shift) => `${memberName(shift.user_id)} ${shiftLabel(shift)}`),
        ...state.events.filter((event) => visibleOwner(event.user_id) && event.date <= date && event.end_date >= date).map((event) => event.title),
      ];
      button.setAttribute("aria-label", `${date}${date === today ? " 오늘" : ""}${items.length ? `, ${items.join(", ")}` : ""}`);
      button.addEventListener("click", () => {
        if (!$("#shift-entry").hidden) {
          if (shiftSaving) { notice("저장이 끝난 후 날짜를 변경해 주세요."); return; }
          state.shiftDate = date;
          renderShiftEntry();
          renderCalendar();
          return;
        }
        state.selectedDate = date;
        $("#day-shift-section").hidden = false;
        $("#day-done").hidden = false;
        $("#event-entry-cancel").hidden = true;
        resetEventForm();
        renderDay();
        $("#day-dialog").showModal();
      });
      week.append(button);
    });
    const bars = element("div", "week-bars");
    bars.setAttribute("aria-hidden", "true");
    for (const segment of segments) {
      const bar = element("span", "week-bar");
      bar.append(element("span", "week-bar-label", segment.text));
      if (!segment.event && segment.userId !== state.user.id) bar.append(element("span", "week-bar-owner", memberName(segment.userId)));
      const [background, foreground] = segment.event ? eventColor(segment.userId, segment.color) : memberColors(segment.userId);
      bar.style.backgroundColor = background;
      bar.style.color = foreground;
      if (!segment.event) colorShift(bar, segment.colorKind, segment.customTypeId);
      bar.style.gridColumn = `${segment.start + 1} / ${segment.end + 2}`;
      bar.style.gridRow = String(segment.lane + 1);
      bar.title = segment.event ? segment.text : `${memberName(segment.userId)} · ${segment.text}`;
      bars.append(bar);
    }
    week.append(bars);
    calendar.append(week);
  }
}

function renderSharingList() {
  const list = $("#sharing-list");
  list.replaceChildren();
  const members = state.members.filter((member) => member.id !== state.user.id);
  if (!members.length) {
    list.append(element("p", "empty-events", "공유 중인 사람이 없어요."));
    return;
  }
  for (const member of members) {
    const row = element("div", "sharing-row");
    const number = memberNumber(member.id);
    row.append(element("span", "", `${number} · ${member.name}`));
    const button = element("button", "outline", "공유 해제");
    button.type = "button";
    button.setAttribute("aria-label", `${member.name} (${number}번) 공유 해제`);
    button.addEventListener("click", handle(async () => {
      if (!window.confirm(`${member.name} (${number}번)님과 공유를 해제할까요?\n서로의 근무와 일정이 보이지 않으며, 다시 공유하려면 새 초대가 필요합니다.`)) return;
      button.disabled = true;
      try {
        await api("/sharing", { method: "DELETE", body: { userId: member.id } });
        notice(`${member.name}님과 공유를 해제했어요.`);
        await loadCalendar();
      } finally {
        button.disabled = false;
      }
    }));
    row.append(button);
    list.append(row);
  }
}

$("#sharing-manage").addEventListener("click", () => {
  renderSharingList();
  $("#profile-dialog").close();
  $("#sharing-dialog").showModal();
});

function resetEventForm() {
  const form = $("#event-form");
  form.reset();
  for (const input of form.elements.displayColor) {
    const [background, foreground] = eventColor(state.user.id, input.value);
    input.nextElementSibling.style.backgroundColor = background;
    input.nextElementSibling.style.color = foreground;
  }
  form.elements.id.value = "";
  form.elements.date.value = state.selectedDate;
  form.elements.endDate.value = state.selectedDate;
  $("#event-submit").textContent = "일정 추가";
  $("#cancel-edit").hidden = true;
}

function renderDay() {
  const [year, month, day] = state.selectedDate.split("-");
  $("#day-title").textContent = `${year}년 ${Number(month)}월 ${Number(day)}일`;
  const shifts = $("#shift-buttons");
  shifts.replaceChildren();
  const current = state.shifts.find((shift) => shift.date === state.selectedDate && shift.user_id === state.user.id);
  const options = [...Object.entries(kinds).map(([kind, label]) => ({ kind, label })), ...state.customTypes.map((type) => ({ kind: null, customTypeId: type.id, label: type.name })), { kind: null, label: "지우기" }];
  for (const option of options) {
    const { kind, label, customTypeId } = option;
    const button = element("button", "", label);
    button.type = "button";
    colorShift(button, kind, customTypeId);
    const active = !!current && (customTypeId ? current.custom_type_id === customTypeId : kind !== null && !current.custom_type_id && current.kind === kind);
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.addEventListener("click", handle(async () => {
      await api(`/groups/${state.groupId}/shifts`, { method: "POST", body: { dates: [state.selectedDate], kind, customTypeId: customTypeId || null } });
      await loadCalendar();
      renderDay();
      notice("근무가 저장되었어요.");
    }));
    shifts.append(button);
  }
  const dayShifts = $("#day-shifts");
  dayShifts.replaceChildren();
  const groupShifts = state.shifts.filter((shift) => visibleOwner(shift.user_id) && shift.date === state.selectedDate);
  if (!groupShifts.length) dayShifts.append(element("p", "empty-events", "등록된 근무가 없어요."));
  for (const shift of groupShifts) {
    const item = element("div", "event-item", `${memberName(shift.user_id)} · ${shiftLabel(shift)}`);
    colorShift(item, shift.kind, shift.custom_type_id);
    dayShifts.append(item);
  }
  const list = $("#day-events");
  list.replaceChildren();
  const events = state.events.filter((event) => visibleOwner(event.user_id) && event.date <= state.selectedDate && event.end_date >= state.selectedDate);
  if (!events.length) list.append(element("p", "empty-events", "등록된 일정이 없어요."));
  for (const event of events) {
    const item = element("div", "event-item");
    const [background, foreground] = eventColor(event.user_id, event.display_color);
    item.style.backgroundColor = background;
    item.style.color = foreground;
    item.append(element("strong", "", event.title));
    item.append(element("p", "", `${event.date}${event.end_date !== event.date ? ` ~ ${event.end_date}` : ""}`));
    if (event.user_id === state.user.id) {
      const actions = element("div", "event-actions");
      const edit = element("button", "", "수정");
      edit.type = "button";
      edit.addEventListener("click", () => {
        const form = $("#event-form");
        form.elements.id.value = event.id;
        form.elements.date.value = event.date;
        form.elements.endDate.value = event.end_date;
        form.elements.color.value = event.color;
        selectEventColor(form.elements.displayColor, event.display_color);
        form.elements.title.value = event.title;
        form.elements.time.value = event.time || "";
        form.elements.memo.value = event.memo || "";
        $("#event-submit").textContent = "수정 저장";
        $("#cancel-edit").hidden = false;
        form.elements.title.focus();
      });
      const remove = element("button", "", "삭제");
      remove.type = "button";
      remove.addEventListener("click", handle(async () => {
        if (!window.confirm(event.date === event.end_date ? "이 일정을 삭제할까요?" : "이 일정을 전체 기간에서 삭제할까요?")) return;
        await api(`/groups/${state.groupId}/events`, { method: "DELETE", body: { id: event.id } });
        resetEventForm();
        await loadCalendar();
        renderDay();
        notice("일정을 삭제했어요.");
      }));
      actions.append(edit, remove);
      item.append(actions);
    }
    list.append(item);
  }
}

async function enterApp(user) {
  state.user = user;
  state.customTypes = (await api("/shift-types")).types;
  renderShiftButtons();
  const invite = sessionStorage.getItem("pendingInvite");
  if (invite) {
    try {
      await api("/join", { method: "POST", body: { token: invite } });
      sessionStorage.removeItem("pendingInvite");
      notice("공유 그룹에 참여했어요.");
    } catch (error) {
      if (error.status === 400 || error.status === 404) sessionStorage.removeItem("pendingInvite");
      notice(error.message);
    }
  }
  await loadGroups();
  $("#loading").hidden = true;
  $("#auth").hidden = true;
  $("#app").hidden = false;
}

$("#login-tab").addEventListener("click", () => showAuth(false));
$("#register-tab").addEventListener("click", () => showAuth(true));
$("#refresh").addEventListener("click", () => {
  if (shiftSaving || customSaving) { notice("저장이 끝난 후 새로고침해 주세요."); return; }
  location.reload();
});
$("#profile-open").addEventListener("click", () => {
  $("#profile-form").elements.name.value = state.user.name;
  $("#profile-dialog").showModal();
});
$("#profile-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.name.value.trim();
  if (!name || name.length > 30) { notice("이름을 1~30자로 입력해 주세요."); return; }
  const controls = $("#profile-dialog").querySelectorAll("button");
  controls.forEach((button) => { button.disabled = true; });
  try {
    const { user } = await api("/me", { method: "PUT", body: { name } });
    state.calendarRequest++;
    state.user = user;
    const self = state.members.find((member) => member.id === user.id);
    if (self) self.name = user.name;
    form.elements.name.value = user.name;
    renderCalendar();
    if ($("#day-dialog").open) renderDay();
    notice("이름을 변경했어요.");
  } finally {
    controls.forEach((button) => { button.disabled = false; });
  }
}));
$("#profile-dialog").addEventListener("cancel", (event) => {
  if ($("#profile-save").disabled) event.preventDefault();
});
for (const [selector, view] of [["#view-mine", "mine"], ["#view-all", "all"]]) {
  $(selector).addEventListener("click", () => {
    state.view = view;
    $("#view-mine").setAttribute("aria-pressed", String(view === "mine"));
    $("#view-all").setAttribute("aria-pressed", String(view === "all"));
    renderCalendar();
    if ($("#day-dialog").open) renderDay();
  });
}
$("#event-entry-open").addEventListener("click", () => {
  if (shiftSaving) { notice("근무 저장이 끝난 후 일정을 입력해 주세요."); return; }
  const today = localDate(new Date());
  state.selectedDate = !$("#shift-entry").hidden && state.shiftDate
    ? state.shiftDate
    : monthString(state.month) === today.slice(0, 7) ? today : `${monthString(state.month)}-01`;
  $("#day-shift-section").hidden = true;
  $("#day-done").hidden = true;
  $("#event-entry-cancel").hidden = false;
  resetEventForm();
  renderDay();
  $("#day-dialog").showModal();
});
$("#auth-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const register = !$("#name-label").hidden;
  const body = { email: form.elements.email.value, password: form.elements.password.value };
  if (register) body.name = form.elements.name.value;
  $("#auth-submit").disabled = true;
  try {
    const { user } = await api(register ? "/register" : "/login", { method: "POST", body });
    form.reset();
    await enterApp(user);
  } finally {
    $("#auth-submit").disabled = false;
  }
}));
$("#logout").addEventListener("click", handle(async () => {
  if (shiftSaving || customSaving) { notice("저장이 끝난 후 로그아웃해 주세요."); return; }
  await api("/logout", { method: "POST" });
  $("#profile-dialog").close();
  state.user = null;
  state.groupId = "";
  state.calendarRequest++;
  $("#shift-entry").hidden = true;
  $("#app").classList.remove("shift-entry-opened");
  $("#shift-entry-open").setAttribute("aria-expanded", "false");
  showAuth();
}));
$("#invite").addEventListener("click", handle(async () => {
  const { token } = await api(`/groups/${state.groupId}/invite`, { method: "POST" });
  $("#invite-link").value = `${location.origin}/#invite=${token}`;
  $("#profile-dialog").close();
  $("#invite-dialog").showModal();
}));
$("#copy-invite").addEventListener("click", handle(async () => {
  if (!navigator.clipboard) throw new Error("복사를 지원하지 않는 환경입니다. 링크를 직접 선택해 복사해 주세요.");
  await navigator.clipboard.writeText($("#invite-link").value);
  notice("초대 링크를 복사했어요.");
}));
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => $(`#${button.dataset.close}`).close()));
async function changeMonth(offset) {
  if (shiftSaving) { notice("근무 저장이 끝난 후 월을 변경해 주세요."); return; }
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + offset, 1);
  if (!$("#shift-entry").hidden) state.shiftDate = `${monthString(state.month)}-01`;
  await loadCalendar();
  if (!$("#shift-entry").hidden) renderShiftEntry();
}
$("#previous").addEventListener("click", handle(() => changeMonth(-1)));
$("#next").addEventListener("click", handle(() => changeMonth(1)));
let touchStart = null;
$("#calendar").addEventListener("touchstart", (event) => {
  if (event.touches.length !== 1) { touchStart = null; return; }
  const touch = event.touches[0];
  touchStart = { x: touch.clientX, y: touch.clientY };
}, { passive: true });
$("#calendar").addEventListener("touchcancel", () => { touchStart = null; }, { passive: true });
$("#calendar").addEventListener("touchend", handle(async (event) => {
  if (!touchStart || event.touches.length !== 0 || event.changedTouches.length !== 1) { touchStart = null; return; }
  const dx = event.changedTouches[0].clientX - touchStart.x;
  const dy = event.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    if (event.cancelable) event.preventDefault();
    await changeMonth(dx < 0 ? 1 : -1);
  }
}), { passive: false });
$("#today").addEventListener("click", handle(async () => {
  if (shiftSaving) { notice("근무 저장이 끝난 후 날짜를 변경해 주세요."); return; }
  const now = new Date();
  state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  if (!$("#shift-entry").hidden) state.shiftDate = localDate(now);
  await loadCalendar();
  if (!$("#shift-entry").hidden) renderShiftEntry();
}));
const shiftQueue = [];
let shiftSaving = false;
let customSaving = false;
function renderShiftEntry() {
  const date = state.shiftDate;
  const shift = state.shifts.find((item) => item.user_id === state.user.id && item.date === date);
  $("#shift-entry-current").textContent = shift ? `기존 근무: ${shiftLabel(shift)}` : "선택한 날짜에 저장된 근무가 없어요.";
  $("#shift-entry-pending").textContent = shiftSaving ? `저장 중 · 대기 ${shiftQueue.length}건` : "";
  $("#shift-entry-done").disabled = shiftSaving || customSaving;
  $("#shift-entry-cancel").disabled = shiftSaving || customSaving;
  document.querySelectorAll("#custom-shift-list button").forEach((button) => { button.disabled = shiftSaving || customSaving; });
}

async function saveQueuedShifts() {
  if (shiftSaving) return;
  shiftSaving = true;
  renderShiftEntry();
  try {
    while (shiftQueue.length) {
      const date = state.shiftDate;
      if (!date) throw new Error("입력할 날짜를 선택해 주세요.");
      const option = shiftQueue.shift();
      await api(`/groups/${state.groupId}/shifts`, { method: "POST", body: { dates: [date], ...option } });
      const next = moveDate(date, 1);
      state.shiftDate = next;
      const [year, month] = next.split("-").map(Number);
      state.month = new Date(year, month - 1, 1);
      await loadCalendar();
      renderShiftEntry();
    }
  } catch (error) {
    shiftQueue.length = 0;
    notice(`연속 입력이 중단됐어요. 현재 날짜와 저장된 근무를 확인해 주세요. ${error.message || ""}`);
  } finally {
    shiftSaving = false;
    renderShiftEntry();
  }
}

function renderShiftButtons() {
  const buttons = $("#shift-entry-buttons");
  buttons.replaceChildren();
  renderCustomShiftList();
  const options = [...Object.entries(kinds).map(([kind, label]) => ({ kind, label })), ...state.customTypes.map((type) => ({ kind: null, customTypeId: type.id, label: type.name }))];
  for (const { kind, label, customTypeId } of options) {
    const button = element("button", "", label);
    button.type = "button";
    colorShift(button, kind, customTypeId);
    button.addEventListener("click", () => {
      if (customSaving) { notice("근무 종류 변경이 끝난 후 입력해 주세요."); return; }
      if (!state.shiftDate) { notice("달력에서 날짜를 선택해 주세요."); return; }
      shiftQueue.push({ kind, customTypeId: customTypeId || null });
      renderShiftEntry();
      saveQueuedShifts();
    });
    buttons.append(button);
  }
  const add = element("button", "", "＋");
  add.type = "button";
  add.setAttribute("aria-label", "근무 종류 추가");
  add.addEventListener("click", () => {
    $("#custom-shift-form").hidden = false;
    $("#custom-shift-form").elements.name.focus();
  });
  buttons.append(add);
}
function renderCustomShiftList() {
  const list = $("#custom-shift-list");
  list.replaceChildren();
  if (!state.customTypes.length) {
    list.append(element("p", "muted", "추가한 근무가 없어요."));
    return;
  }
  for (const type of state.customTypes) {
    const row = element("div", "custom-shift-row");
    const remove = element("button", "text-button", "삭제");
    remove.type = "button";
    remove.setAttribute("aria-label", `${type.name} 근무 종류 삭제`);
    remove.disabled = shiftSaving || customSaving;
    remove.addEventListener("click", handle(async () => {
      if (shiftSaving || customSaving) { notice("저장이 끝난 후 삭제해 주세요."); return; }
      if (!window.confirm(`"${type.name}"을 입력 목록에서 삭제할까요? 이미 저장한 근무는 그대로 남습니다.`)) return;
      customSaving = true;
      renderShiftEntry();
      renderCustomShiftList();
      try {
        await api("/shift-types", { method: "DELETE", body: { id: type.id } });
        state.customTypes = state.customTypes.filter((item) => item.id !== type.id);
        renderShiftButtons();
        notice("근무 종류를 삭제했어요. 기존 근무는 그대로 남습니다.");
      } finally {
        customSaving = false;
        renderShiftEntry();
        renderCustomShiftList();
      }
    }));
    row.append(element("span", "", type.name), remove);
    list.append(row);
  }
}
$("#custom-shift-manage").addEventListener("click", () => {
  const list = $("#custom-shift-list");
  list.hidden = !list.hidden;
  $("#custom-shift-manage").setAttribute("aria-expanded", String(!list.hidden));
});
$("#shift-entry-open").addEventListener("click", () => {
  if (!$("#shift-entry").hidden) return;
  const today = localDate(new Date());
  state.shiftDate = monthString(state.month) === today.slice(0, 7) ? today : `${monthString(state.month)}-01`;
  $("#shift-entry").hidden = false;
  $("#app").classList.add("shift-entry-opened");
  $("#shift-entry-open").setAttribute("aria-expanded", "true");
  renderShiftEntry();
  renderCalendar();
});
function closeShiftEntry() {
  $("#shift-entry").hidden = true;
  $("#custom-shift-form").hidden = true;
  $("#custom-shift-form").reset();
  $("#custom-shift-list").hidden = true;
  $("#custom-shift-manage").setAttribute("aria-expanded", "false");
  $("#app").classList.remove("shift-entry-opened");
  $("#shift-entry-open").setAttribute("aria-expanded", "false");
  renderCalendar();
}
$("#shift-entry-done").addEventListener("click", closeShiftEntry);
$("#shift-entry-cancel").addEventListener("click", closeShiftEntry);
$("#custom-shift-cancel").addEventListener("click", () => { $("#custom-shift-form").hidden = true; });
$("#custom-shift-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  if (shiftSaving || customSaving) { notice("저장이 끝난 후 추가해 주세요."); return; }
  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  customSaving = true;
  renderShiftEntry();
  try {
    await api("/shift-types", { method: "POST", body: { name: form.elements.name.value } });
    state.customTypes = (await api("/shift-types")).types;
    renderShiftButtons();
    form.reset();
    form.hidden = true;
    notice("새 근무 종류를 추가했어요.");
  } finally {
    submit.disabled = false;
    customSaving = false;
    renderShiftEntry();
  }
}));
$("#cancel-edit").addEventListener("click", resetEventForm);
$("#day-dialog").addEventListener("cancel", (event) => {
  if ($("#event-submit").disabled) event.preventDefault();
});
$("#event-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  $("#event-submit").disabled = true;
  const closeButtons = $("#day-dialog").querySelectorAll('[data-close="day-dialog"]');
  closeButtons.forEach((button) => { button.disabled = true; });
  $("#cancel-edit").disabled = true;
  try {
    await api(`/groups/${state.groupId}/events`, {
      method: id ? "PUT" : "POST",
      body: { id, date: form.elements.date.value, endDate: form.elements.endDate.value, color: form.elements.color.value, displayColor: form.elements.displayColor.value || null, title: form.elements.title.value, time: form.elements.time.value, memo: form.elements.memo.value },
    });
    state.selectedDate = form.elements.date.value;
    const [year, month] = state.selectedDate.split("-").map(Number);
    state.month = new Date(year, month - 1, 1);
    if (!$("#shift-entry").hidden) state.shiftDate = state.selectedDate;
    resetEventForm();
    await loadCalendar();
    renderDay();
    if (!$("#shift-entry").hidden) renderShiftEntry();
    if ($("#day-done").hidden) $("#day-dialog").close();
    notice(id ? "일정을 수정했어요." : "일정을 추가했어요.");
  } finally {
    $("#event-submit").disabled = false;
    closeButtons.forEach((button) => { button.disabled = false; });
    $("#cancel-edit").disabled = false;
  }
}));

setInterval(() => {
  if (!state.user || !state.groupId || document.hidden) return;
  loadGroups().then(() => {
    if ($("#day-dialog").open) renderDay();
  }).catch((error) => notice(`달력을 새로고침하지 못했어요: ${error.message}`));
}, 30000);

function captureInvite() {
  const token = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (!token) return false;
  sessionStorage.setItem("pendingInvite", token);
  history.replaceState(null, "", location.pathname + location.search);
  return true;
}

function promptInviteAccount() {
  $("#invite-account-message").textContent = `${state.user.name}님으로 참여하거나 다른 계정으로 로그인할 수 있어요. 참여하면 서로의 기존 및 새 일정과 근무가 공유됩니다.`;
  if (!$("#invite-account-dialog").open) $("#invite-account-dialog").showModal();
}

$("#invite-use-account").addEventListener("click", handle(async () => {
  if (shiftSaving || customSaving) { notice("저장이 끝난 후 초대에 참여해 주세요."); return; }
  $("#invite-account-dialog").close();
  await enterApp(state.user);
}));
$("#invite-switch-account").addEventListener("click", handle(async () => {
  if (shiftSaving || customSaving) { notice("저장이 끝난 후 계정을 변경해 주세요."); return; }
  await api("/logout", { method: "POST" });
  $("#invite-account-dialog").close();
  state.user = null;
  state.groupId = "";
  state.calendarRequest++;
  $("#shift-entry").hidden = true;
  $("#app").classList.remove("shift-entry-opened");
  $("#shift-entry-open").setAttribute("aria-expanded", "false");
  showAuth();
}));
$("#invite-cancel").addEventListener("click", () => {
  sessionStorage.removeItem("pendingInvite");
  $("#invite-account-dialog").close();
});
$("#invite-account-dialog").addEventListener("cancel", () => sessionStorage.removeItem("pendingInvite"));

window.addEventListener("hashchange", handle(async () => {
  if (!captureInvite()) return;
  if (state.user) promptInviteAccount();
  else $("#invite-auth-hint").hidden = false;
}));

async function start() {
  const invited = captureInvite();
  let user;
  try {
    ({ user } = await api("/me"));
  } catch (error) {
    if (error.message !== "로그인이 필요합니다.") notice(error.message);
    showAuth();
    return;
  }
  if (invited || sessionStorage.getItem("pendingInvite")) {
    state.user = user;
    await loadGroups();
    $("#loading").hidden = true;
    $("#auth").hidden = true;
    $("#app").hidden = false;
    state.customTypes = (await api("/shift-types")).types;
    renderShiftButtons();
    promptInviteAccount();
  } else {
    await enterApp(user);
  }
}

start().catch((error) => { $("#loading").hidden = true; showAuth(); notice(error.message); });
