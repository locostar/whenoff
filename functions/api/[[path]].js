const encoder = new TextEncoder();
const DAY = 86400000;
const SESSION_TIME = 30 * DAY;
const KINDS = new Set(["morning", "day", "night", "off", "vacation"]);
const KIND_LABELS = new Set(["모닝", "데이", "나이트", "휴무", "휴가", "M", "D", "N", "DO"]);
const EVENT_COLORS = new Set(["blue", "pink", "green", "orange", "purple", "gray"]);

function response(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function fail(message, status = 400) {
  return response({ error: message }, status);
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function digest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameHash(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function cookie(token, maxAge) {
  return `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function getUser(request, db) {
  const token = request.headers.get("Cookie")?.match(/(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return null;
  return db.prepare(
    "SELECT users.id, users.name, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?",
  ).bind(await digest(token), Date.now()).first();
}

async function isMember(db, groupId, userId) {
  return !!(await db.prepare("SELECT 1 FROM memberships WHERE group_id = ? AND user_id = ?").bind(groupId, userId).first());
}

function notRevoked(viewer, peer) {
  return `NOT EXISTS (SELECT 1 FROM sharing_revocations AS revoked WHERE revoked.user_low = MIN(${viewer}, ${peer}) AND revoked.user_high = MAX(${viewer}, ${peer}))`;
}

async function readBody(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) return null;
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function createSession(db, userId) {
  const token = randomToken();
  await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await digest(token), userId, Date.now() + SESSION_TIME).run();
  return token;
}

async function throttle(db, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const key = await digest(ip);
  const now = Date.now();
  await db.prepare(
    "INSERT INTO auth_attempts (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END, expires_at = CASE WHEN expires_at <= ? THEN ? ELSE expires_at END",
  ).bind(key, now + 15 * 60000, now, now, now + 15 * 60000).run();
  const attempt = await db.prepare("SELECT count FROM auth_attempts WHERE key = ?").bind(key).first();
  return attempt.count <= 20;
}

export async function onRequest({ request, env }) {
  try {
    const db = env.DB;
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method;

    if (method !== "GET") {
      if (request.headers.get("Origin") !== url.origin) return fail("요청 출처를 확인할 수 없습니다.", 403);
    }

    if (method === "POST" && (path === "/api/register" || path === "/api/login")) {
      if (!(await throttle(db, request))) return fail("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", 429);
      const body = await readBody(request);
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body?.password === "string" ? body.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 128) {
        return fail("올바른 이메일과 10~128자의 비밀번호를 입력해 주세요.");
      }

      if (path === "/api/register") {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!name || name.length > 30) return fail("이름을 1~30자로 입력해 주세요.");
        if (await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first()) return fail("이미 가입된 이메일입니다.", 409);
        const id = crypto.randomUUID();
        const groupId = crypto.randomUUID();
        const salt = randomToken();
        const now = Date.now();
        await db.batch([
          db.prepare("INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(id, email, name, await hashPassword(password, salt), salt, now),
          db.prepare("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)").bind(groupId, "나의 캘린더", now),
          db.prepare("INSERT INTO memberships (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(groupId, id, now),
        ]);
        const token = await createSession(db, id);
        return response({ user: { id, email, name } }, 201, { "Set-Cookie": cookie(token, SESSION_TIME / 1000) });
      }

      const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
      const hash = await hashPassword(password, user?.password_salt || "0000000000000000000000000000000000000000000000000000000000000000");
      if (!user || !sameHash(hash, user.password_hash)) return fail("이메일 또는 비밀번호가 올바르지 않습니다.", 401);
      const token = await createSession(db, user.id);
      return response({ user: { id: user.id, email: user.email, name: user.name } }, 200, { "Set-Cookie": cookie(token, SESSION_TIME / 1000) });
    }

    const user = await getUser(request, db);
    if (!user) return fail("로그인이 필요합니다.", 401);

    if (method === "GET" && path === "/api/me") return response({ user });
    if (method === "PUT" && path === "/api/me") {
      const body = await readBody(request);
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 30) return fail("이름을 1~30자로 입력해 주세요.");
      await db.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, user.id).run();
      return response({ user: { ...user, name } });
    }
    if (method === "GET" && path === "/api/calendar") {
      const month = url.searchParams.get("month");
      if (!month || !/^\d{4}-\d{2}$/.test(month) || !validDate(`${month}-01`)) return fail("올바른 월을 선택해 주세요.");
      const visibleUsers = `SELECT DISTINCT peer.user_id FROM memberships AS mine JOIN memberships AS peer ON peer.group_id = mine.group_id WHERE mine.user_id = ? AND ${notRevoked("mine.user_id", "peer.user_id")}`;
      const members = await db.prepare(`SELECT id, name FROM users WHERE id IN (${visibleUsers}) ORDER BY id`).bind(user.id).all();
      const shifts = await db.prepare(`SELECT s.user_id, s.date, s.kind, s.custom_type_id, t.name AS custom_name FROM personal_shifts AS s LEFT JOIN custom_shift_types AS t ON t.id = s.custom_type_id AND t.user_id = s.user_id WHERE s.user_id IN (${visibleUsers}) AND s.date >= ? AND s.date <= ?`)
        .bind(user.id, `${month}-01`, `${month}-31`).all();
      const events = await db.prepare(`SELECT e.id, e.user_id, e.date, e.end_date, e.color, e.display_color, e.title, e.time, e.memo FROM personal_events AS e WHERE e.user_id IN (${visibleUsers}) AND e.date <= ? AND e.end_date >= ? ORDER BY e.date, e.time, e.created_at, e.id`)
        .bind(user.id, `${month}-31`, `${month}-01`).all();
      return response({ members: members.results, shifts: shifts.results, events: events.results });
    }
    if (path === "/api/sharing" && method === "DELETE") {
      const body = await readBody(request);
      if (typeof body?.userId !== "string" || !/^[0-9a-f-]{36}$/.test(body.userId) || body.userId === user.id) return fail("공유를 해제할 상대를 선택해 주세요.");
      const [low, high] = [user.id, body.userId].sort();
      const result = await db.prepare(`INSERT INTO sharing_revocations (user_low, user_high, revoked_at)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM memberships AS a JOIN memberships AS b ON a.group_id = b.group_id WHERE a.user_id = ? AND b.user_id = ?)
        ON CONFLICT(user_low, user_high) DO NOTHING`)
        .bind(low, high, Date.now(), user.id, body.userId).run();
      if (!result.meta.changes) return fail("공유 중인 사람을 찾을 수 없습니다.", 404);
      return response({ ok: true });
    }
    if (path === "/api/shift-types" && method === "GET") {
      const types = await db.prepare("SELECT id, name FROM custom_shift_types WHERE user_id = ? AND archived_at IS NULL ORDER BY created_at, id")
        .bind(user.id).all();
      return response({ types: types.results });
    }
    if (path === "/api/shift-types" && method === "POST") {
      const body = await readBody(request);
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 20 || KIND_LABELS.has(name)) return fail("기본 근무와 다른 이름을 1~20자로 입력해 주세요.");
      const result = await db.prepare("INSERT INTO custom_shift_types (id, user_id, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, name) DO UPDATE SET archived_at = NULL WHERE archived_at IS NOT NULL")
        .bind(crypto.randomUUID(), user.id, name, Date.now()).run();
      if (!result.meta.changes) return fail("이미 추가한 근무 이름입니다.", 409);
      return response({ ok: true }, 201);
    }
    if (path === "/api/shift-types" && method === "DELETE") {
      const body = await readBody(request);
      if (typeof body?.id !== "string") return fail("삭제할 근무 종류를 선택해 주세요.");
      const result = await db.prepare("UPDATE custom_shift_types SET archived_at = ? WHERE id = ? AND user_id = ? AND archived_at IS NULL")
        .bind(Date.now(), body.id, user.id).run();
      if (!result.meta.changes) return fail("근무 종류를 찾을 수 없거나 삭제 권한이 없습니다.", 404);
      return response({ ok: true });
    }
    if (method === "POST" && path === "/api/logout") {
      const token = request.headers.get("Cookie")?.match(/(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/)?.[1];
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(token)).run();
      return response({ ok: true }, 200, { "Set-Cookie": cookie("", 0) });
    }
    if (method === "GET" && path === "/api/groups") {
      const groups = await db.prepare(
        `SELECT groups.id, groups.name, (SELECT group_concat(name, ', ') FROM (SELECT users.name FROM memberships AS members JOIN users ON users.id = members.user_id WHERE members.group_id = groups.id AND ${notRevoked("memberships.user_id", "members.user_id")} ORDER BY members.joined_at, users.id)) AS member_names FROM groups JOIN memberships ON memberships.group_id = groups.id WHERE memberships.user_id = ? ORDER BY memberships.joined_at, groups.id`,
      ).bind(user.id).all();
      return response({ groups: groups.results });
    }
    if (method === "POST" && path === "/api/groups") {
      const body = await readBody(request);
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 40) return fail("그룹 이름을 1~40자로 입력해 주세요.");
      const id = crypto.randomUUID();
      const now = Date.now();
      await db.batch([
        db.prepare("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, now),
        db.prepare("INSERT INTO memberships (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(id, user.id, now),
      ]);
      return response({ group: { id, name } }, 201);
    }
    if (method === "POST" && path === "/api/join") {
      const body = await readBody(request);
      if (typeof body?.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token)) return fail("초대 링크가 올바르지 않습니다.");
      const invitation = await db.prepare("SELECT group_id, created_by, expires_at FROM invitations WHERE token_hash = ? AND expires_at > ?")
        .bind(await digest(body.token), Date.now()).first();
      if (!invitation) return fail("초대 링크가 만료되었거나 올바르지 않습니다.", 404);
      if (invitation.created_by === user.id) return fail("본인이 만든 초대 링크입니다.");
      const [low, high] = [invitation.created_by, user.id].sort();
      const revoked = await db.prepare("SELECT revoked_at FROM sharing_revocations WHERE user_low = ? AND user_high = ?").bind(low, high).first();
      if (revoked) {
        const result = await db.prepare("DELETE FROM sharing_revocations WHERE user_low = ? AND user_high = ? AND revoked_at < ?")
          .bind(low, high, invitation.expires_at - 7 * DAY).run();
        if (!result.meta.changes) return fail("공유 해제 전의 초대 링크입니다. 새로운 초대 링크가 필요합니다.", 403);
      }
      const existing = await db.prepare("SELECT a.group_id FROM memberships AS a JOIN memberships AS b ON a.group_id = b.group_id WHERE a.user_id = ? AND b.user_id = ? LIMIT 1")
        .bind(invitation.created_by, user.id).first();
      if (existing) return response({ groupId: existing.group_id });
      const groupId = crypto.randomUUID();
      const now = Date.now();
      await db.batch([
        db.prepare("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)").bind(groupId, "공유 캘린더", now),
        db.prepare("INSERT INTO memberships (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(groupId, invitation.created_by, now),
        db.prepare("INSERT INTO memberships (group_id, user_id, joined_at) VALUES (?, ?, ?)").bind(groupId, user.id, now),
      ]);
      return response({ groupId });
    }

    const match = path.match(/^\/api\/groups\/([0-9a-f-]+)\/(invite|calendar|shifts|events)$/);
    if (!match) return fail("요청한 기능을 찾을 수 없습니다.", 404);
    const [, groupId, resource] = match;
    if (!(await isMember(db, groupId, user.id))) return fail("이 그룹에 접근할 수 없습니다.", 403);

    if (resource === "invite" && method === "POST") {
      const token = randomToken();
      await db.prepare("INSERT INTO invitations (token_hash, group_id, created_by, expires_at) VALUES (?, ?, ?, ?)")
        .bind(await digest(token), groupId, user.id, Date.now() + 7 * DAY).run();
      return response({ token, expiresInDays: 7 }, 201);
    }
    if (resource === "calendar" && method === "GET") {
      const month = url.searchParams.get("month");
      if (!month || !/^\d{4}-\d{2}$/.test(month) || !validDate(`${month}-01`)) return fail("올바른 월을 선택해 주세요.");
      const members = await db.prepare(
        `SELECT users.id, users.name FROM memberships JOIN users ON users.id = memberships.user_id WHERE memberships.group_id = ? AND ${notRevoked("?", "memberships.user_id")} ORDER BY memberships.joined_at, users.id`,
      ).bind(groupId, user.id, user.id).all();
      const shifts = await db.prepare(`SELECT s.user_id, s.date, s.kind, s.custom_type_id, t.name AS custom_name FROM personal_shifts AS s JOIN memberships AS m ON m.user_id = s.user_id LEFT JOIN custom_shift_types AS t ON t.id = s.custom_type_id AND t.user_id = s.user_id WHERE m.group_id = ? AND ${notRevoked("?", "s.user_id")} AND s.date >= ? AND s.date <= ?`)
        .bind(groupId, user.id, user.id, `${month}-01`, `${month}-31`).all();
      const events = await db.prepare(`SELECT e.id, e.user_id, e.date, e.end_date, e.color, e.display_color, e.title, e.time, e.memo FROM personal_events AS e JOIN memberships AS m ON m.user_id = e.user_id WHERE m.group_id = ? AND ${notRevoked("?", "e.user_id")} AND e.date <= ? AND e.end_date >= ? ORDER BY e.date, e.time, e.created_at, e.id`)
        .bind(groupId, user.id, user.id, `${month}-31`, `${month}-01`).all();
      return response({ members: members.results, shifts: shifts.results, events: events.results });
    }
    if (resource === "shifts" && method === "POST") {
      const body = await readBody(request);
      if (!Array.isArray(body?.dates) || body.dates.length < 1 || body.dates.length > 100 || !body.dates.every(validDate)) return fail("날짜를 1~100개 선택해 주세요.");
      const customTypeId = body.customTypeId ?? null;
      if (customTypeId !== null) {
        if (typeof customTypeId !== "string" || body.kind !== null ||
          !(await db.prepare("SELECT 1 FROM custom_shift_types WHERE id = ? AND user_id = ? AND archived_at IS NULL").bind(customTypeId, user.id).first())) {
          return fail("내가 추가한 근무 종류를 선택해 주세요.");
        }
      } else if (body.kind !== null && !KINDS.has(body.kind)) return fail("근무 종류를 선택해 주세요.");
      const dates = [...new Set(body.dates)];
      const statements = dates.map((date) => {
        if (body.kind === null && customTypeId === null) return db.prepare("DELETE FROM personal_shifts WHERE user_id = ? AND date = ?").bind(user.id, date);
        if (customTypeId !== null) {
          return db.prepare("INSERT INTO personal_shifts (user_id, date, kind, custom_type_id) SELECT ?, ?, 'off', id FROM custom_shift_types WHERE id = ? AND user_id = ? AND archived_at IS NULL ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind, custom_type_id = excluded.custom_type_id")
            .bind(user.id, date, customTypeId, user.id);
        }
        return db.prepare("INSERT INTO personal_shifts (user_id, date, kind, custom_type_id) VALUES (?, ?, ?, NULL) ON CONFLICT(user_id, date) DO UPDATE SET kind = excluded.kind, custom_type_id = excluded.custom_type_id").bind(user.id, date, body.kind);
      });
      const results = await db.batch(statements);
      if (customTypeId !== null && results.some((result) => !result.meta.changes)) return fail("내가 추가한 근무 종류를 선택해 주세요.");
      return response({ ok: true });
    }
    if (resource === "events" && (method === "POST" || method === "PUT")) {
      const body = await readBody(request);
      const title = typeof body?.title === "string" ? body.title.trim() : "";
      const time = body?.time || null;
      const memo = typeof body?.memo === "string" ? body.memo.trim() : "";
      const endDate = body?.endDate === undefined ? body?.date : body.endDate;
      const color = body?.color === undefined ? "blue" : body.color;
      const displayColor = body?.displayColor;
      if (!validDate(body?.date) || !validDate(endDate) || endDate < body.date || !EVENT_COLORS.has(color) || (displayColor !== undefined && displayColor !== null && !EVENT_COLORS.has(displayColor)) || !title || title.length > 100 || memo.length > 1000 || (time !== null && (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) {
        return fail("시작일, 종료일, 색상, 제목, 시간 또는 메모를 확인해 주세요.");
      }
      if (method === "PUT") {
        if (typeof body.id !== "string") return fail("일정을 선택해 주세요.");
        const result = await db.prepare("UPDATE personal_events SET date = ?, end_date = ?, color = ?, display_color = CASE WHEN ? THEN ? ELSE display_color END, title = ?, time = ?, memo = ? WHERE id = ? AND user_id = ?")
          .bind(body.date, endDate, color, displayColor !== undefined ? 1 : 0, displayColor ?? null, title, time, memo || null, body.id, user.id).run();
        if (!result.meta.changes) return fail("일정을 찾을 수 없거나 수정 권한이 없습니다.", 404);
        return response({ ok: true });
      }
      const id = crypto.randomUUID();
      await db.prepare("INSERT INTO personal_events (id, user_id, date, end_date, color, display_color, title, time, memo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, user.id, body.date, endDate, color, displayColor ?? null, title, time, memo || null, Date.now()).run();
      return response({ id }, 201);
    }
    if (resource === "events" && method === "DELETE") {
      const body = await readBody(request);
      if (typeof body?.id !== "string") return fail("일정을 선택해 주세요.");
      const result = await db.prepare("DELETE FROM personal_events WHERE id = ? AND user_id = ?")
        .bind(body.id, user.id).run();
      if (!result.meta.changes) return fail("일정을 찾을 수 없거나 삭제 권한이 없습니다.", 404);
      return response({ ok: true });
    }
    return fail("지원하지 않는 요청입니다.", 405);
  } catch (error) {
    console.error("API error:", error);
    return fail("처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.", 500);
  }
}
