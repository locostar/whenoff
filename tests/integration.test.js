import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const base = process.env.TEST_BASE_URL;

test("가입, 공유, 근무와 일정의 접근 권한", { skip: !base }, async () => {
  const suffix = crypto.randomUUID();
  async function request(path, { method = "GET", body, cookie, origin = base } = {}) {
    const headers = {};
    if (method !== "GET") headers.Origin = origin;
    if (body) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const result = await fetch(`${base}/api${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: result.status, data: await result.json(), cookie: result.headers.get("set-cookie")?.split(";")[0] };
  }
  async function register(name) {
    return request("/register", { method: "POST", body: { name, email: `${name}-${suffix}@example.test`, password: "a-very-long-password" } });
  }
  const alice = await register("alice");
  const bob = await register("bob");
  const outsider = await register("outsider");
  assert.equal(alice.status, 201);
  assert.equal(bob.status, 201);
  assert.equal(outsider.status, 201);
  assert.equal((await request("/me")).status, 401);
  assert.equal((await request("/login", { method: "POST", body: { email: `alice-${suffix}@example.test`, password: "wrong-password" } })).status, 401);
  assert.equal((await request("/groups", { method: "POST", cookie: alice.cookie, origin: "https://evil.example", body: { name: "test" } })).status, 403);

  const groups = await request("/groups", { cookie: alice.cookie });
  const alicePersonal = groups.data.groups[0].id;
  const bobPersonal = (await request("/groups", { cookie: bob.cookie })).data.groups[0].id;
  assert.equal((await request(`/groups/${bobPersonal}/shifts`, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-20"], kind: "day" } })).status, 200);
  const beforeJoinEvent = await request(`/groups/${bobPersonal}/events`, { method: "POST", cookie: bob.cookie, body: { date: "2026-11-20", title: "가입 전 일정" } });
  assert.equal(beforeJoinEvent.status, 201);
  assert.equal((await request(`/groups/${alicePersonal}/calendar?month=2026-11`, { cookie: outsider.cookie })).status, 403);
  const invite = await request(`/groups/${alicePersonal}/invite`, { method: "POST", cookie: alice.cookie });
  assert.equal(invite.status, 201);
  assert.equal((await request("/join", { method: "POST", cookie: alice.cookie, body: { token: invite.data.token } })).status, 400);
  const joined = await request("/join", { method: "POST", cookie: bob.cookie, body: { token: invite.data.token } });
  assert.equal(joined.status, 200);
  const groupId = joined.data.groupId;
  const calendar = `/groups/${groupId}/calendar?month=2026-11`;
  assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: invite.data.token } })).data.groupId, groupId);
  assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: "0".repeat(64) } })).status, 404);
  const bobGroups = await request("/groups", { cookie: bob.cookie });
  assert.deepEqual(bobGroups.data.groups.find((group) => group.id === groupId).member_names.split(", ").sort(), ["alice", "bob"]);
  assert.equal((await request("/me", { method: "PUT", body: { name: "no session" } })).status, 401);
  assert.equal((await request("/me", { method: "PUT", cookie: alice.cookie, origin: "https://evil.example", body: { name: "bad" } })).status, 403);
  for (const name of ["", "   ", "a".repeat(31), 123]) {
    assert.equal((await request("/me", { method: "PUT", cookie: alice.cookie, body: { name } })).status, 400);
  }
  const renamed = await request("/me", { method: "PUT", cookie: alice.cookie, body: { name: "  새 이름  ", id: bob.data.user.id } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.user.name, "새 이름");
  assert.equal((await request("/me", { cookie: alice.cookie })).data.user.name, "새 이름");
  assert.equal((await request("/me", { cookie: bob.cookie })).data.user.name, "bob");
  assert.equal((await request("/calendar?month=2026-11", { cookie: bob.cookie })).data.members.find((member) => member.id === alice.data.user.id).name, "새 이름");
  assert.equal((await request(calendar, { cookie: bob.cookie })).data.members.find((member) => member.id === alice.data.user.id).name, "새 이름");
  assert.equal((await request(`/groups/${alicePersonal}/calendar?month=2026-11`, { cookie: alice.cookie })).data.members[0].name, "새 이름");
  assert.equal((await request("/me", { method: "PUT", cookie: alice.cookie, body: { name: "alice" } })).status, 200);
  const outsiderJoin = await request("/join", { method: "POST", cookie: outsider.cookie, body: { token: invite.data.token } });
  assert.equal(outsiderJoin.status, 200);
  assert.notEqual(outsiderJoin.data.groupId, groupId);
  assert.equal((await request(calendar, { cookie: outsider.cookie })).status, 403);
  assert.deepEqual((await request(`/groups/${outsiderJoin.data.groupId}/calendar?month=2026-11`, { cookie: outsider.cookie })).data.members.map((member) => member.name).sort(), ["alice", "outsider"]);
  const existing = await request(calendar, { cookie: alice.cookie });
  assert.equal(existing.data.shifts[0].kind, "day");
  assert.equal(existing.data.events[0].title, "가입 전 일정");
  assert.equal((await request(`/groups/${groupId}/events`, { method: "PUT", cookie: alice.cookie, body: { id: beforeJoinEvent.data.id, date: "2026-11-20", title: "변경" } })).status, 404);
  assert.equal((await request(`/groups/${groupId}/shifts`, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-20"], kind: "night" } })).status, 200);
  const personalCalendar = `/groups/${bobPersonal}/calendar?month=2026-11`;
  assert.equal((await request(personalCalendar, { cookie: bob.cookie })).data.shifts[0].kind, "night");
  assert.equal((await request(`/groups/${bobPersonal}/events`, { method: "DELETE", cookie: bob.cookie, body: { id: beforeJoinEvent.data.id } })).status, 200);
  assert.equal((await request(`/groups/${groupId}/shifts`, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-20"], kind: null } })).status, 200);

  const shifts = `/groups/${groupId}/shifts`;
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24", "2026-11-25"], kind: "morning" } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-24"], kind: "night" } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-02-30"], kind: "off" } })).status, 400);
  assert.equal((await request(shifts, { method: "POST", cookie: outsider.cookie, body: { dates: ["2026-11-24"], kind: "off" } })).status, 403);
  const shiftsWithoutEvents = await request(calendar, { cookie: bob.cookie });
  assert.equal(shiftsWithoutEvents.data.shifts.length, 3);
  assert.equal(shiftsWithoutEvents.data.events.length, 0);
  const unified = await request("/calendar?month=2026-11", { cookie: bob.cookie });
  assert.equal(unified.status, 200);
  assert.deepEqual(unified.data.members.map((member) => member.name).sort(), ["alice", "bob"]);
  assert.equal(unified.data.shifts.length, 3);
  const byUser = (data, id, date) => data.shifts.find((shift) => shift.user_id === id && shift.date === date);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-24"], kind: "day", user_id: alice.data.user.id } })).status, 200);
  const afterBobUpdate = (await request("/calendar?month=2026-11", { cookie: alice.cookie })).data;
  assert.equal(byUser(afterBobUpdate, alice.data.user.id, "2026-11-24").kind, "morning");
  assert.equal(byUser(afterBobUpdate, bob.data.user.id, "2026-11-24").kind, "day");
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24"], kind: "night" } })).status, 200);
  const afterAliceUpdate = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data;
  assert.equal(byUser(afterAliceUpdate, alice.data.user.id, "2026-11-24").kind, "night");
  assert.equal(byUser(afterAliceUpdate, bob.data.user.id, "2026-11-24").kind, "day");
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-24"], kind: null } })).status, 200);
  const afterBobClear = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data;
  assert.equal(byUser(afterBobClear, alice.data.user.id, "2026-11-24").kind, "night");
  assert.equal(byUser(afterBobClear, bob.data.user.id, "2026-11-24"), undefined);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24"], kind: "morning" } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-24"], kind: "night" } })).status, 200);
  assert.equal((await request("/calendar?month=invalid", { cookie: bob.cookie })).status, 400);
  assert.equal((await request("/calendar?month=2026-11")).status, 401);
  const events = `/groups/${groupId}/events`;
  const event = await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-11-24", title: "약속", time: "14:30", memo: "메모" } });
  assert.equal(event.status, 201);
  assert.equal((await request(events, { method: "PUT", cookie: bob.cookie, body: { id: event.data.id, date: "2026-11-24", title: "변경" } })).status, 404);
  assert.equal((await request(events, { method: "DELETE", cookie: bob.cookie, body: { id: event.data.id } })).status, 404);
  assert.equal((await request(events, { method: "PUT", cookie: alice.cookie, body: { id: event.data.id, date: "2026-11-24", title: "변경" } })).status, 200);
  const shared = await request(calendar, { cookie: bob.cookie });
  assert.equal(shared.data.members.length, 2);
  assert.equal(shared.data.shifts.length, 3);
  assert.equal(shared.data.events[0].title, "변경");
  const unifiedShared = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data;
  assert.equal(unifiedShared.events.length, 1);
  assert.equal(unifiedShared.events[0].title, "변경");
  const outsiderUnified = (await request("/calendar?month=2026-11", { cookie: outsider.cookie })).data;
  assert.deepEqual(outsiderUnified.members.map((member) => member.name).sort(), ["alice", "outsider"]);
  assert.equal(outsiderUnified.shifts.some((shift) => shift.user_id === bob.data.user.id), false);
  assert.equal(outsiderUnified.events[0].title, "변경");
  const outsiderGroup = (await request("/groups", { cookie: outsider.cookie })).data.groups[0].id;
  const outsiderCalendar = await request(`/groups/${outsiderGroup}/calendar?month=2026-11`, { cookie: outsider.cookie });
  assert.deepEqual(outsiderCalendar.data.shifts, []);
  assert.deepEqual(outsiderCalendar.data.events, []);
  assert.equal((await request(events, { method: "DELETE", cookie: alice.cookie, body: { id: event.data.id } })).status, 200);
  const range = await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-11-29", endDate: "2026-12-02", color: "pink", title: "여행" } });
  assert.equal(range.status, 201);
  const november = await request(calendar, { cookie: bob.cookie });
  const december = await request(`/groups/${groupId}/calendar?month=2026-12`, { cookie: bob.cookie });
  assert.deepEqual([november.data.events[0].date, december.data.events[0].end_date, december.data.events[0].color], ["2026-11-29", "2026-12-02", "pink"]);
  assert.equal(december.data.events[0].display_color, null);
  for (const displayColor of ["blue", "pink", "green", "orange", "purple", "gray"]) {
    assert.equal((await request(events, { method: "PUT", cookie: alice.cookie, body: { id: range.data.id, date: "2026-11-29", endDate: "2026-12-02", color: "pink", displayColor, title: "여행" } })).status, 200);
    const sharedRange = (await request("/calendar?month=2026-12", { cookie: bob.cookie })).data.events.find((item) => item.id === range.data.id);
    assert.equal(sharedRange.display_color, displayColor);
  }
  assert.equal((await request(events, { method: "PUT", cookie: alice.cookie, body: { id: range.data.id, date: "2026-11-29", endDate: "2026-12-02", title: "여행" } })).status, 200);
  assert.equal((await request(`/groups/${groupId}/calendar?month=2026-12`, { cookie: bob.cookie })).data.events[0].display_color, "gray");
  assert.equal((await request(events, { method: "PUT", cookie: alice.cookie, body: { id: range.data.id, date: "2026-11-29", endDate: "2026-12-02", displayColor: null, title: "여행" } })).status, 200);
  assert.equal((await request(`/groups/${groupId}/calendar?month=2026-12`, { cookie: bob.cookie })).data.events[0].display_color, null);
  assert.equal((await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-11-29", displayColor: "invalid", title: "잘못된 색상" } })).status, 400);
  const colored = await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-12-05", displayColor: "purple", title: "색상 일정" } });
  assert.equal(colored.status, 201);
  assert.equal((await request("/calendar?month=2026-12", { cookie: bob.cookie })).data.events.find((item) => item.id === colored.data.id).display_color, "purple");
  assert.equal((await request(events, { method: "DELETE", cookie: alice.cookie, body: { id: colored.data.id } })).status, 200);
  assert.equal((await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-12-02", endDate: "2026-11-29", color: "blue", title: "잘못된 기간" } })).status, 400);
  assert.equal((await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-12-02", endDate: "2026-12-02", color: "invalid", title: "잘못된 색상" } })).status, 400);
  assert.equal((await request(events, { method: "PUT", cookie: bob.cookie, body: { id: range.data.id, date: "2026-11-29", endDate: "2026-12-03", color: "green", title: "변경" } })).status, 404);
  assert.equal((await request(events, { method: "PUT", cookie: alice.cookie, body: { id: range.data.id, date: "2026-12-01", endDate: "2026-12-03", color: "green", title: "변경" } })).status, 200);
  assert.equal((await request(calendar, { cookie: bob.cookie })).data.events.length, 0);
  assert.equal((await request(`/groups/${groupId}/calendar?month=2026-12`, { cookie: bob.cookie })).data.events[0].color, "green");
  assert.equal((await request(events, { method: "DELETE", cookie: alice.cookie, body: { id: range.data.id } })).status, 200);
  assert.equal((await request(`/groups/${groupId}/calendar?month=2026-12`, { cookie: bob.cookie })).data.events.length, 0);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24"], kind: null } })).status, 200);
  const after = await request(calendar, { cookie: bob.cookie });
  assert.equal(after.data.shifts.length, 2);
  assert.equal(after.data.events.length, 0);
  const typeEndpoint = "/shift-types";
  assert.equal((await request(typeEndpoint)).status, 401);
  for (const name of ["", "  ", "모닝", "M", "D", "N", "DO", "가".repeat(21)]) {
    assert.equal((await request(typeEndpoint, { method: "POST", cookie: alice.cookie, body: { name } })).status, 400);
  }
  assert.equal((await request(typeEndpoint, { method: "POST", cookie: alice.cookie, body: { name: " 교육 " } })).status, 201);
  assert.equal((await request(typeEndpoint, { method: "POST", cookie: alice.cookie, body: { name: "교육" } })).status, 409);
  const aliceTypes = (await request(typeEndpoint, { cookie: alice.cookie })).data.types;
  assert.equal(aliceTypes.length, 1);
  assert.equal(aliceTypes[0].name, "교육");
  assert.deepEqual((await request(typeEndpoint, { cookie: bob.cookie })).data.types, []);
  const customTypeId = aliceTypes[0].id;
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-26"], kind: null, customTypeId } })).status, 400);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-26"], kind: "day", customTypeId } })).status, 400);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-26", "2026-11-27"], kind: null, customTypeId } })).status, 200);
  const sharedCustom = (await request(calendar, { cookie: bob.cookie })).data.shifts.filter((shift) => shift.custom_type_id === customTypeId);
  assert.deepEqual(sharedCustom.map((shift) => [shift.date, shift.custom_name]).sort(), [["2026-11-26", "교육"], ["2026-11-27", "교육"]]);
  assert.equal((await request(typeEndpoint, { method: "DELETE", cookie: bob.cookie, body: { id: customTypeId } })).status, 404);
  assert.equal((await request(typeEndpoint, { method: "DELETE", cookie: alice.cookie, body: {} })).status, 400);
  assert.equal((await request(typeEndpoint, { method: "DELETE", cookie: alice.cookie, body: { id: customTypeId } })).status, 200);
  assert.deepEqual((await request(typeEndpoint, { cookie: alice.cookie })).data.types, []);
  assert.equal((await request(typeEndpoint, { method: "DELETE", cookie: alice.cookie, body: { id: customTypeId } })).status, 404);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-28"], kind: null, customTypeId } })).status, 400);
  const archived = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data.shifts.filter((shift) => shift.custom_type_id === customTypeId);
  assert.deepEqual(archived.map((shift) => [shift.date, shift.custom_name]).sort(), [["2026-11-26", "교육"], ["2026-11-27", "교육"]]);
  assert.equal((await request(typeEndpoint, { method: "POST", cookie: alice.cookie, body: { name: "교육" } })).status, 201);
  assert.equal((await request(typeEndpoint, { cookie: alice.cookie })).data.types[0].id, customTypeId);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-28"], kind: null, customTypeId } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-28"], kind: null } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-26"], kind: "morning" } })).status, 200);
  const replaced = (await request(calendar, { cookie: bob.cookie })).data.shifts.find((shift) => shift.date === "2026-11-26");
  assert.equal(replaced.kind, "morning");
  assert.equal(replaced.custom_type_id, null);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-27"], kind: null } })).status, 200);
  assert.equal((await request(calendar, { cookie: bob.cookie })).data.shifts.some((shift) => shift.custom_type_id === customTypeId), false);
  const legacyDb = process.env.TEST_D1_PERSIST;
  if (legacyDb) {
    execFileSync("npx", ["wrangler", "d1", "execute", "whenoff", "--local", "--persist-to", legacyDb, "--command",
      `INSERT INTO memberships (group_id, user_id, joined_at) VALUES ('${groupId}', '${outsider.data.user.id}', 1)`], { stdio: "pipe" });
  }
  const protectedEvent = await request(events, { method: "POST", cookie: alice.cookie, body: { date: "2026-11-25", title: "유지되는 일정" } });
  assert.equal(protectedEvent.status, 201);
  const beforeAlice = (await request("/calendar?month=2026-11", { cookie: alice.cookie })).data;
  const beforeBob = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data;
  const oldBobInvite = await request(`/groups/${bobPersonal}/invite`, { method: "POST", cookie: bob.cookie });
  if (legacyDb) {
    const outsiderInvite = await request(`/groups/${outsiderJoin.data.groupId}/invite`, { method: "POST", cookie: outsider.cookie });
    assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: outsiderInvite.data.token } })).status, 200);
  }
  assert.equal((await request("/sharing", { method: "DELETE", body: { userId: bob.data.user.id } })).status, 401);
  assert.equal((await request("/sharing", { method: "DELETE", cookie: alice.cookie, body: { userId: alice.data.user.id } })).status, 400);
  assert.equal((await request("/sharing", { method: "DELETE", cookie: alice.cookie, body: { userId: bob.data.user.id }, origin: "https://evil.example" })).status, 403);
  assert.equal((await request("/sharing", { method: "DELETE", cookie: alice.cookie, body: { userId: bob.data.user.id } })).status, 200);
  assert.equal((await request("/sharing", { method: "DELETE", cookie: bob.cookie, body: { userId: alice.data.user.id } })).status, 404);
  for (const [viewer, hidden] of [[alice, bob], [bob, alice]]) {
    const data = (await request("/calendar?month=2026-11", { cookie: viewer.cookie })).data;
    assert.equal(data.members.some((item) => item.id === hidden.data.user.id), false);
    assert.equal(data.shifts.some((item) => item.user_id === hidden.data.user.id), false);
    assert.equal(data.events.some((item) => item.user_id === hidden.data.user.id), false);
    const legacy = (await request(calendar, { cookie: viewer.cookie })).data;
    assert.equal(legacy.members.some((item) => item.id === hidden.data.user.id), false);
    assert.equal(legacy.shifts.some((item) => item.user_id === hidden.data.user.id), false);
    assert.equal(legacy.events.some((item) => item.user_id === hidden.data.user.id), false);
    const listed = (await request("/groups", { cookie: viewer.cookie })).data.groups;
    assert.equal(listed.find((group) => group.id === groupId).member_names.split(", ").includes(hidden.data.user.name), false);
  }
  const remaining = (await request("/calendar?month=2026-11", { cookie: outsider.cookie })).data;
  assert.equal(remaining.members.some((item) => item.id === alice.data.user.id), true);
  if (legacyDb) {
    assert.equal(remaining.members.some((item) => item.id === bob.data.user.id), true);
    assert.equal((await request(calendar, { cookie: alice.cookie })).data.members.some((item) => item.id === outsider.data.user.id), true);
  }
  assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: invite.data.token } })).status, 403);
  assert.equal((await request("/join", { method: "POST", cookie: alice.cookie, body: { token: oldBobInvite.data.token } })).status, 403);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const freshInvite = await request(`/groups/${bobPersonal}/invite`, { method: "POST", cookie: bob.cookie });
  assert.equal((await request("/join", { method: "POST", cookie: alice.cookie, body: { token: freshInvite.data.token } })).status, 200);
  const restoredAlice = (await request("/calendar?month=2026-11", { cookie: alice.cookie })).data;
  const restoredBob = (await request("/calendar?month=2026-11", { cookie: bob.cookie })).data;
  assert.equal(restoredAlice.members.some((item) => item.id === bob.data.user.id), true);
  assert.deepEqual(restoredAlice.shifts.filter((item) => item.user_id === alice.data.user.id), beforeAlice.shifts.filter((item) => item.user_id === alice.data.user.id));
  assert.deepEqual(restoredBob.shifts.filter((item) => item.user_id === bob.data.user.id), beforeBob.shifts.filter((item) => item.user_id === bob.data.user.id));
  assert.equal(restoredBob.events.some((item) => item.id === protectedEvent.data.id && item.title === "유지되는 일정"), true);
  assert.equal((await request("/logout", { method: "POST", cookie: bob.cookie })).status, 200);
  assert.equal((await request("/me", { cookie: bob.cookie })).status, 401);
});
