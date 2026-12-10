import test from "node:test";
import assert from "node:assert/strict";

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
  for (const name of ["", "  ", "모닝", "가".repeat(21)]) {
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
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-26"], kind: "morning" } })).status, 200);
  const replaced = (await request(calendar, { cookie: bob.cookie })).data.shifts.find((shift) => shift.date === "2026-11-26");
  assert.equal(replaced.kind, "morning");
  assert.equal(replaced.custom_type_id, null);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-27"], kind: null } })).status, 200);
  assert.equal((await request(calendar, { cookie: bob.cookie })).data.shifts.some((shift) => shift.custom_type_id === customTypeId), false);
  assert.equal((await request("/logout", { method: "POST", cookie: bob.cookie })).status, 200);
  assert.equal((await request("/me", { cookie: bob.cookie })).status, 401);
});
