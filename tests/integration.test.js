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
  const groupId = groups.data.groups[0].id;
  const calendar = `/groups/${groupId}/calendar?month=2026-11`;
  assert.equal((await request(calendar, { cookie: outsider.cookie })).status, 403);
  const invite = await request(`/groups/${groupId}/invite`, { method: "POST", cookie: alice.cookie });
  assert.equal(invite.status, 201);
  assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: invite.data.token } })).status, 200);
  assert.equal((await request("/join", { method: "POST", cookie: bob.cookie, body: { token: "0".repeat(64) } })).status, 404);

  const shifts = `/groups/${groupId}/shifts`;
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24", "2026-11-25"], kind: "morning" } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-11-24"], kind: "night" } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: bob.cookie, body: { dates: ["2026-02-30"], kind: "off" } })).status, 400);
  assert.equal((await request(shifts, { method: "POST", cookie: outsider.cookie, body: { dates: ["2026-11-24"], kind: "off" } })).status, 403);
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
  assert.equal((await request(events, { method: "DELETE", cookie: alice.cookie, body: { id: event.data.id } })).status, 200);
  assert.equal((await request(shifts, { method: "POST", cookie: alice.cookie, body: { dates: ["2026-11-24"], kind: null } })).status, 200);
  const after = await request(calendar, { cookie: bob.cookie });
  assert.equal(after.data.shifts.length, 2);
  assert.equal(after.data.events.length, 0);
  assert.equal((await request("/logout", { method: "POST", cookie: bob.cookie })).status, 200);
  assert.equal((await request("/me", { cookie: bob.cookie })).status, 401);
});
