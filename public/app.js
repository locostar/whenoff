const $ = (selector) => document.querySelector(selector);
const kinds = { morning: "모닝", day: "데이", night: "나이트", off: "휴무", vacation: "휴가" };
const shiftColors = {
  morning: ["#fff1d4", "#805400"], day: ["#e4f6df", "#286a30"],
  night: ["#eae6ff", "#5045a2"], off: ["#e0f2f3", "#12616a"],
  vacation: ["#ffe4eb", "#9d3e61"],
};
const eventColors = {
  blue: ["#e2eeff", "#245795"], pink: ["#ffe1f1", "#9b2765"],
  green: ["#d9f5e8", "#176844"], orange: ["#ffe9d9", "#96450b"],
  purple: ["#f2e3fa", "#773998"], gray: ["#e9edf2", "#495568"],
};
const state = {
  user: null, groups: [], groupId: "", members: [], shifts: [], events: [],
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: "", batch: false, dates: new Set(), calendarRequest: 0,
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

function memberNumber(userId) {
  const index = state.members.findIndex((member) => member.id === userId);
  return index < 0 ? "?" : String(index + 1);
}

function selectedGroupKey() {
  return `selectedGroup:${state.user.id}`;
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
}

async function loadGroups(preferred) {
  const { groups } = await api("/groups");
  state.groups = groups;
  if (!groups.length) throw new Error("참여 중인 그룹이 없습니다.");
  const selected = preferred || localStorage.getItem(selectedGroupKey());
  state.groupId = groups.some((group) => group.id === selected) ? selected : groups[0].id;
  const select = $("#group-select");
  select.replaceChildren();
  for (const group of groups) {
    const option = element("option", "", `${group.name} · ${group.member_names}`);
    option.value = group.id;
    select.append(option);
  }
  select.value = state.groupId;
  await loadCalendar();
  localStorage.setItem(selectedGroupKey(), state.groupId);
}

async function loadCalendar() {
  const requestId = ++state.calendarRequest;
  const data = await api(`/groups/${state.groupId}/calendar?month=${monthString(state.month)}`);
  if (requestId !== state.calendarRequest) return;
  state.members = data.members;
  state.shifts = data.shifts;
  state.events = data.events;
  renderCalendar();
}

function renderCalendar() {
  $("#month-title").textContent = `${state.month.getFullYear()}년 ${state.month.getMonth() + 1}월`;
  const members = $("#members");
  members.replaceChildren();
  for (const member of state.members) {
    const item = element("span", "member");
    item.append(element("span", "member-number", memberNumber(member.id)), document.createTextNode(member.name + (member.id === state.user.id ? " (나)" : "")));
    members.append(item);
  }

  const calendar = $("#calendar");
  calendar.replaceChildren();
  const firstDay = new Date(state.month.getFullYear(), state.month.getMonth(), 1).getDay();
  const days = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 0).getDate();
  const cellCount = Math.ceil((firstDay + days) / 7) * 7;
  const today = localDate(new Date());
  for (let index = 0; index < cellCount; index++) {
    const day = index - firstDay + 1;
    if (day < 1 || day > days) {
      calendar.append(element("div", "day empty"));
      continue;
    }
    const date = `${monthString(state.month)}-${String(day).padStart(2, "0")}`;
    const button = element("button", "day");
    button.type = "button";
    button.setAttribute("aria-label", `${date}${date === today ? " 오늘" : ""}`);
    if (state.batch) button.setAttribute("aria-pressed", String(state.dates.has(date)));
    button.classList.toggle("today", date === today);
    button.classList.toggle("selected", state.dates.has(date));
    button.append(element("span", "day-number", String(day)));
    const items = [
      ...state.shifts.filter((shift) => shift.date === date).map((shift) => ({ ...shift, text: kinds[shift.kind] })),
      ...state.events.filter((event) => event.date <= date && event.end_date >= date).map((event) => ({ ...event, text: event.title, event: true })),
    ];
    button.setAttribute("aria-label", `${date}${date === today ? " 오늘" : ""}${items.length ? `, ${items.map((item) => `${memberName(item.user_id)} ${item.text}`).join(", ")}` : ""}`);
    for (const item of items) {
      const chip = element("span", "chip");
      chip.append(element("span", "chip-number", memberNumber(item.user_id)), element("span", "chip-text", item.text));
      chip.title = `${memberName(item.user_id)} · ${item.text}`;
      const [background, foreground] = item.event ? eventColors[item.color] : shiftColors[item.kind];
      chip.style.setProperty("--chip-bg", background);
      chip.style.setProperty("--chip-color", foreground);
      button.append(chip);
    }
    button.addEventListener("click", () => {
      if (state.batch) {
        if (state.dates.has(date)) state.dates.delete(date);
        else if (state.dates.size < 100) state.dates.add(date);
        else notice("한 번에 최대 100일을 선택할 수 있어요.");
        renderBatch();
        renderCalendar();
      } else {
        state.selectedDate = date;
        resetEventForm();
        renderDay();
        $("#day-dialog").showModal();
      }
    });
    calendar.append(button);
  }
}

function renderBatch() {
  $("#batch-bar").hidden = !state.batch;
  $("#batch-toggle").hidden = state.batch;
  $("#batch-count").textContent = state.dates.size ? `${state.dates.size}일 선택됨` : "날짜를 선택해 주세요";
  $("#batch-apply").disabled = state.dates.size === 0;
}

function resetEventForm() {
  const form = $("#event-form");
  form.reset();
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
  for (const [kind, label] of [...Object.entries(kinds), ["clear", "지우기"]]) {
    const button = element("button", "", label);
    button.type = "button";
    button.classList.toggle("active", current?.kind === kind);
    button.setAttribute("aria-pressed", String(current?.kind === kind));
    button.addEventListener("click", handle(async () => {
      await api(`/groups/${state.groupId}/shifts`, { method: "POST", body: { dates: [state.selectedDate], kind: kind === "clear" ? null : kind } });
      await loadCalendar();
      renderDay();
      notice("근무가 저장되었어요.");
    }));
    shifts.append(button);
  }
  const dayShifts = $("#day-shifts");
  dayShifts.replaceChildren();
  const groupShifts = state.shifts.filter((shift) => shift.date === state.selectedDate);
  if (!groupShifts.length) dayShifts.append(element("p", "empty-events", "등록된 근무가 없어요."));
  for (const shift of groupShifts) {
    dayShifts.append(element("div", "event-item", `${memberName(shift.user_id)} · ${kinds[shift.kind]}`));
  }
  const list = $("#day-events");
  list.replaceChildren();
  const events = state.events.filter((event) => event.date <= state.selectedDate && event.end_date >= state.selectedDate);
  if (!events.length) list.append(element("p", "empty-events", "등록된 일정이 없어요."));
  for (const event of events) {
    const item = element("div", "event-item");
    const [background, foreground] = eventColors[event.color];
    item.style.backgroundColor = background;
    item.style.color = foreground;
    item.append(element("strong", "", `${event.time ? `${event.time} · ` : ""}${event.title}`));
    item.append(element("p", "", `${memberName(event.user_id)} · ${event.date}${event.end_date !== event.date ? ` ~ ${event.end_date}` : ""}${event.memo ? ` · ${event.memo}` : ""}`));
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
  const invite = sessionStorage.getItem("pendingInvite");
  let preferred;
  if (invite) {
    try {
      const result = await api("/join", { method: "POST", body: { token: invite } });
      preferred = result.groupId;
      sessionStorage.removeItem("pendingInvite");
      notice("공유 그룹에 참여했어요.");
    } catch (error) {
      if (error.status === 400 || error.status === 404) sessionStorage.removeItem("pendingInvite");
      notice(error.message);
    }
  }
  $("#user-name").textContent = `${user.name}님`;
  await loadGroups(preferred);
  $("#loading").hidden = true;
  $("#auth").hidden = true;
  $("#app").hidden = false;
}

$("#login-tab").addEventListener("click", () => showAuth(false));
$("#register-tab").addEventListener("click", () => showAuth(true));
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
  await api("/logout", { method: "POST" });
  state.user = null;
  state.dates.clear();
  state.batch = false;
  showAuth();
}));
$("#group-select").addEventListener("change", handle(async (event) => {
  state.groupId = event.target.value;
  state.dates.clear();
  state.batch = false;
  renderBatch();
  await loadCalendar();
  localStorage.setItem(selectedGroupKey(), state.groupId);
}));
$("#new-group").addEventListener("click", () => $("#group-dialog").showModal());
$("#group-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  const { group } = await api("/groups", { method: "POST", body: { name: event.currentTarget.elements.name.value } });
  event.currentTarget.reset();
  $("#group-dialog").close();
  state.dates.clear();
  state.batch = false;
  renderBatch();
  await loadGroups(group.id);
  notice("새 그룹을 만들었어요.");
}));
$("#invite").addEventListener("click", handle(async () => {
  const { token } = await api(`/groups/${state.groupId}/invite`, { method: "POST" });
  $("#invite-link").value = `${location.origin}/#invite=${token}`;
  $("#invite-dialog").showModal();
}));
$("#copy-invite").addEventListener("click", handle(async () => {
  if (!navigator.clipboard) throw new Error("복사를 지원하지 않는 환경입니다. 링크를 직접 선택해 복사해 주세요.");
  await navigator.clipboard.writeText($("#invite-link").value);
  notice("초대 링크를 복사했어요.");
}));
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => $(`#${button.dataset.close}`).close()));
async function changeMonth(offset) {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + offset, 1);
  await loadCalendar();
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
  const now = new Date();
  state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  await loadCalendar();
}));
$("#batch-toggle").addEventListener("click", () => { state.batch = true; renderBatch(); renderCalendar(); });
$("#batch-cancel").addEventListener("click", () => { state.batch = false; state.dates.clear(); renderBatch(); renderCalendar(); });
$("#batch-apply").addEventListener("click", handle(async () => {
  const kind = $("#batch-kind").value;
  await api(`/groups/${state.groupId}/shifts`, { method: "POST", body: { dates: [...state.dates], kind: kind === "clear" ? null : kind } });
  state.batch = false;
  state.dates.clear();
  renderBatch();
  await loadCalendar();
  notice("선택한 날짜에 적용했어요.");
}));
$("#cancel-edit").addEventListener("click", resetEventForm);
$("#event-form").addEventListener("submit", handle(async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  $("#event-submit").disabled = true;
  try {
    await api(`/groups/${state.groupId}/events`, {
      method: id ? "PUT" : "POST",
      body: { id, date: form.elements.date.value, endDate: form.elements.endDate.value, color: form.elements.color.value, title: form.elements.title.value, time: form.elements.time.value, memo: form.elements.memo.value },
    });
    resetEventForm();
    await loadCalendar();
    renderDay();
    notice(id ? "일정을 수정했어요." : "일정을 추가했어요.");
  } finally {
    $("#event-submit").disabled = false;
  }
}));

setInterval(() => {
  if (!state.user || !state.groupId || document.hidden) return;
  loadCalendar().then(() => {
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

window.addEventListener("hashchange", handle(async () => {
  if (captureInvite() && state.user) await enterApp(state.user);
}));

async function start() {
  captureInvite();
  let user;
  try {
    ({ user } = await api("/me"));
  } catch (error) {
    if (error.message !== "로그인이 필요합니다.") notice(error.message);
    showAuth();
    return;
  }
  await enterApp(user);
}

start().catch((error) => { $("#loading").hidden = true; showAuth(); notice(error.message); });
