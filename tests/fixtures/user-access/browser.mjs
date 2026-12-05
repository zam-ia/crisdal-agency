// Run only against crisdal_access_review on loopback. The Auth provider and inbox are in-memory fixtures.
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";

const load = createRequire(import.meta.url);
const root = "http://127.0.0.1:3000";
const gateway = "http://127.0.0.1:55493";
const rest = "http://127.0.0.1:55494";
const audit = "e".repeat(64);
const secret = randomBytes(48).toString("base64url");
const password = "Password-sintetico-QA-1!";
const changedPassword = "Password-nuevo-sintetico-QA-2!";
const suffix = randomUUID().slice(0, 8);
const output = process.env.ACCESS_CAPTURE_DIR || path.join(tmpdir(), "crisdal-user-access-captures");
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ["PATH", "SYSTEMROOT", "COMSPEC", "PATHEXT", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "WINDIR"].includes(key.toUpperCase())));
const db = "crisdal_access_review";
const pg = process.env.ACCESS_PSQL || "psql";
const quoted = value => "'" + String(value).replaceAll("'", "''") + "'";
const json = value => quoted(JSON.stringify(value)) + "::jsonb";
const profiles = new Map();
const emailLinks = new Map();
let loseAuthReply = false;
let postgrest, next, browser;

function sql(statement) {
  const result = spawnSync(pg, ["-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "55492", "-U", "postgres", "-d", db],
    { input: statement, encoding: "utf8", windowsHide: true, env: clean });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return result.stdout.trim();
}
function token(input) {
  const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
  const unsigned = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({ exp: Math.floor(Date.now() / 1000) + 3600, ...input });
  return unsigned + "." + createHmac("sha256", secret).update(unsigned).digest("base64url");
}
const service = token({ role: "service_role" });
const anon = token({ role: "anon" });
const userView = user => ({ id: user.auth, email: user.email, aud: "authenticated", role: "authenticated",
  app_metadata: { provider: "email" }, user_metadata: {}, created_at: new Date().toISOString() });
function providerSession(user, provider = randomUUID()) {
  return { access_token: token({ role: "authenticated", sub: user.auth, session_id: provider }),
    refresh_token: randomUUID(), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: userView(user) };
}
function decode(request) {
  const [head, payload, signature] = String(request.headers.authorization || "").replace(/^Bearer /, "").split(".");
  if (!head || !payload || !signature || createHmac("sha256", secret).update(head + "." + payload).digest("base64url") !== signature) return null;
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}
function make(name, role, caps = null, mode = "profile") {
  const actor = { id: randomUUID(), auth: randomUUID(), provider: randomUUID(), name, password,
    email: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + suffix + "@access.example.test" };
  profiles.set(actor.email, actor);
  sql(`insert into auth.users(id,email) values('${actor.auth}',${quoted(actor.email)});
    insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code,access_mode,access_role,access_caps)
    values('${actor.id}','${actor.auth}',${quoted(actor.email)},${quoted(name)},${quoted(caps ? "managed" : role)},${quoted(caps ? mode : "legacy")},
    ${caps ? quoted(role) : "null"},
    ${caps ? "array[" + caps.map(quoted).join(",") + "]" : "null"});
    insert into public.crisdal_os_sessions(user_id,provider_session_id,expires_at,ip_hash)
    values('${actor.id}','${actor.provider}',now()+interval '1 hour','${audit}');`);
  return actor;
}

const proxy = createServer(async (request, response) => {
  const reply = (data, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  try {
    const url = new URL(request.url, gateway);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (url.pathname.startsWith("/rest/v1/")) {
      const headers = { ...request.headers };
      for (const key of ["host", "connection", "content-length", "accept-encoding"]) delete headers[key];
      const result = await fetch(rest + url.pathname.slice("/rest/v1".length) + url.search, {
        method: request.method, headers, body: ["GET", "HEAD"].includes(request.method) ? undefined : body,
      });
      response.writeHead(result.status, Object.fromEntries([...result.headers].filter(([key]) =>
        !["connection", "content-encoding", "content-length", "transfer-encoding"].includes(key))));
      return response.end(Buffer.from(await result.arrayBuffer()));
    }
    const claims = decode(request);
    const input = body.length ? JSON.parse(body.toString("utf8")) : {};
    const subject = [...profiles.values()].find(user => user.auth === claims?.sub);
    if (url.pathname === "/auth/v1/user" && subject) {
      if (request.method === "PUT") subject.password = input.password;
      return reply(userView(subject));
    }
    if (url.pathname === "/auth/v1/token") {
      const user = profiles.get(input.email);
      return user && user.password === input.password ? reply(providerSession(user)) : reply({ message: "Invalid fixture credentials" }, 400);
    }
    if (url.pathname === "/auth/v1/logout") return response.writeHead(204).end();
    if (url.pathname === "/auth/v1/admin/users" && claims?.role === "service_role") {
      if (profiles.has(input.email)) return reply({ message: "Fixture duplicate" }, 422);
      const user = { auth: randomUUID(), email: input.email, password: input.password };
      sql(`begin; insert into auth.users(id,email) values('${user.auth}',${quoted(user.email)});
        update auth.users set raw_app_meta_data=${json(input.app_metadata)} where id='${user.auth}'; commit;`);
      profiles.set(user.email, user);
      if (loseAuthReply) { loseAuthReply = false; return reply({ message: "Synthetic lost response after commit" }, 500); }
      return reply(userView(user));
    }
    if (url.pathname === "/auth/v1/recover" && profiles.has(input.email)) {
      assert.equal(url.searchParams.get("redirect_to"), root + "/panel/activar");
      emailLinks.set(input.email, randomBytes(32).toString("base64url"));
      return reply({});
    }
    if (url.pathname === "/auth/v1/verify") {
      const email = [...emailLinks].find(([, code]) => code === input.token_hash)?.[0];
      if (!email || input.type !== "recovery") return reply({ message: "Fixture token missing" }, 400);
      emailLinks.delete(email);
      return reply(providerSession(profiles.get(email)));
    }
    return reply({ message: "Need a fixture session" }, 401);
  } catch { return reply({ message: "Fixture service failed" }, 500); }
});

async function ready(url) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { await fetch(url); return; } catch { await new Promise(resolve => setTimeout(resolve, 350)); }
  }
  throw new Error("Fixture service unavailable: " + url);
}
async function openSession(actor, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  await context.addCookies([{ name: "sb-127-auth-token", url: root,
    value: "base64-" + Buffer.from(JSON.stringify(providerSession(actor, actor.provider))).toString("base64url") }]);
  await context.route("**/*", route => new URL(route.request().url()).origin === root ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(35000);
  return page;
}
async function open(page, target) {
  await page.goto(root + target, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
async function call(page, pathname, data) {
  return page.evaluate(async ({ pathname, data }) => {
    const res = await fetch(pathname, data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {});
    return { status: res.status, raw: await res.text() };
  }, { pathname, data });
}
const shot = (page, name) => page.screenshot({ path: path.join(output, name + ".jpg"), type: "jpeg", quality: 68, animations: "disabled" });
const input = fields => ({ password, confirmed: true, requestId: randomUUID(), ...fields });
const defaultFields = {
  name: "Invitación de ensayo", email: "invite-" + suffix + "@access.example.test", position: "Apoyo", phone: "",
  collaboratorType: "external", role: "administration", mode: "custom", profile: null, capabilities: ["clients.read", "calendar.read"],
};

async function main() {
  assert(![".env", ".env.local", ".env.development", ".env.development.local"].some(file => existsSync(file)), "Usa un checkout sin conexión productiva");
  mkdirSync(output, { recursive: true });
  sql("alter table auth.users add column if not exists email text; alter table auth.users add column if not exists raw_app_meta_data jsonb;");
  const owner = make("Propietario ensayo", "owner");
  const photographer = make("Fotografa ensayo", "production", ["projects.assigned", "projects.tasks.assigned", "calendar.assigned"], "assigned");
  const editor = make("Editor ensayo", "production", ["projects.assigned", "projects.tasks.assigned"], "assigned");
  const accountant = make("Contadora consulta", "finance", ["finance.read", "finance.export"]);
  const sales = make("Asesor comercial", "commercial", ["quotes.read", "quotes.manage", "calendar.read", "packages.read"]);
  const delegate = make("Administradora delegada", "administration", ["users.manage", "clients.read", "calendar.read", "projects.read", "projects.write"], "delegate");
  const fullCaps = JSON.parse(sql(`select jsonb_agg(code order by code) from public.crisdal_os_capabilities
    where code not in ('users.manage','audit.read','site.manage','projects.assigned','projects.tasks.assigned','calendar.assigned');`));
  const fullDelegate = make("Administradora total", "administration", fullCaps, "delegate");
  const restricted = make("Clientes y agenda", "administration", ["clients.read", "calendar.read"], "custom");
  const expenses = make("Gastos generales", "finance", ["finance.expense.record"], "custom");
  const drafts = make("Texto portafolio", "commercial", ["portfolio.drafts"], "custom");
  const ops = (actor, action, payload) => sql(`select public.crisdal_ops_write('${actor.id}',gen_random_uuid(),${quoted(action)},${json(payload)},'${audit}');`);
  const client = ops(owner, "client", { name: "Cliente privado " + suffix, phone: "000" + String(Number.parseInt(suffix, 16)).padStart(10, "0") });
  function accepted(title, eventOn) {
    const id = ops(owner, "quote", { clientId: client, title, eventOn, currency: "PEN", lines: [{}],
      pricing: { currency: "PEN", totalMinor: 10000, globalDiscountMinor: 0 }, totalMinor: 10000, terms: "Ensayo", expiresOn: "2099-12-28" });
    ops(owner, "quote_send", { id, revision: 1 });
    ops(owner, "quote_accept", { id, reference: "Ensayo sintético" });
    return { quote: id, id: sql(`select id from public.crisdal_production_projects where quote_id='${id}';`) };
  }
  const a = accepted("Cobertura de ensayo A " + suffix, "2027-03-15");
  const b = accepted("Producción de ensayo B " + suffix, "2027-03-16");
  const other = accepted("Proyecto ajeno " + suffix, "2027-03-17");
  const activity = sql(`insert into public.calendar_activities(title,category,starts_at,ends_at,status,created_by,updated_by)
    values('Agenda operativa de ensayo ${suffix}','produccion','2027-03-15T14:00:00-05','2027-03-15T18:00:00-05','confirmed','${owner.id}','${owner.id}') returning id;`);
  const ownerSession = sql(`select id from public.crisdal_os_sessions where provider_session_id='${owner.provider}';`);
  function staff(project, actor, role, extra = {}) {
    assert.equal(sql(`select public.crisdal_access_assign_project('${owner.id}','${ownerSession}','${project.id}','${actor.id}',
      gen_random_uuid(),0,${json({ role, ...extra })},'${audit}');`), "ok");
  }
  staff(a, editor, "video_edit");
  staff(b, editor, "video_edit");
  const editorTask = ops(owner, "task", { projectId: b.id, title: "Revisar versión de ensayo", assignedTo: editor.id });
  const otherTask = ops(owner, "task", { projectId: other.id, title: "Tarea ajena" });
  sql(`update public.crisdal_production_projects set notes='NOTA PRIVADA DE ENSAYO' where id='${a.id}';`);

  postgrest = spawn(process.env.ACCESS_POSTGREST || "postgrest", [], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true,
    env: { ...clean, Path: path.dirname(pg) + path.delimiter + process.env.Path,
      PGRST_DB_URI: "postgresql://postgres@127.0.0.1:55492/" + db, PGRST_DB_SCHEMA: "public", PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: "55494", PGRST_LOG_LEVEL: "warn" } });
  await ready(rest);
  await new Promise(resolve => proxy.listen(55493, "127.0.0.1", resolve));
  next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3000"], {
    stdio: ["ignore", "inherit", "inherit"], windowsHide: true, env: { ...clean, NEXT_TELEMETRY_DISABLED: "1", SUPABASE_URL: gateway,
      SUPABASE_SECRET_KEY: service, SUPABASE_PUBLISHABLE_KEY: anon, OS_AUDIT_PEPPER: audit, CRISDAL_OS_ACCESS_ORIGIN: root } });
  await ready(root + "/panel/login");
  browser = await load(process.env.ACCESS_PLAYWRIGHT || "playwright").chromium.launch({ executablePath: process.env.ACCESS_CHROMIUM || undefined });
  const admin = await openSession(owner, { width: 1440, height: 900 });
  await open(admin, "/panel/usuarios");
  await admin.getByRole("heading", { name: "Usuarios y accesos" }).waitFor();
  await admin.getByText(owner.email, { exact: true }).waitFor();
  await shot(admin, "01-directorio");
  await button(admin, "Crear usuario").click();
  await admin.getByLabel("Nombre completo").fill(defaultFields.name);
  await admin.getByLabel("Correo electrónico").fill(defaultFields.email);
  await admin.getByLabel("Cargo o puesto").fill(defaultFields.position);
  await shot(admin, "02-crear");
  await button(admin, "Continuar").click();
  await admin.getByLabel("Perfil inicial").selectOption("sales");
  await shot(admin, "03-perfil");
  await admin.getByLabel("Tipo de acceso").selectOption("custom");
  const scopes = admin.getByRole("region", { name: "Crear usuario" });
  for (const check of await scopes.getByRole("checkbox").all()) if (await check.isChecked()) await check.uncheck();
  await admin.getByLabel("Consultar directorio de clientes").check();
  await admin.getByLabel("Consultar agenda general").check();
  for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    await admin.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    assert(await admin.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "Overflow at " + width);
  }
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.evaluate(() => { localStorage.setItem("crisdal-os-theme", "dark"); window.dispatchEvent(new Event("crisdal-os-theme-change")); });
  await admin.locator('[data-os-theme="dark"]').waitFor();
  await admin.getByText("Marca las acciones autorizadas.", { exact: false }).scrollIntoViewIfNeeded();
  await shot(admin, "04-permisos-movil");
  await button(admin, "Continuar").click();
  await admin.getByLabel("Confirma tu contraseña").fill(password);
  await admin.getByLabel("Confirmo este cambio de acceso").check();
  loseAuthReply = true;
  await button(admin, "Crear cuenta").click();
  await admin.getByText("El proveedor de correo falló", { exact: false }).waitFor();
  const record = JSON.parse(sql(`select to_jsonb(u) from public.crisdal_os_users u where email=${quoted(defaultFields.email)};`));
  assert(!record.active && record.auth_user_id && record.email_state === "failed");
  assert.equal(sql(`select count(*) from auth.users where email=${quoted(defaultFields.email)};`), "1");
  sql(`update public.crisdal_os_users set email_attempt_at=now()-interval '2 minutes' where id='${record.id}';`);
  const resend = await call(admin, "/api/panel/users", input({ action: "send", id: record.id, revision: record.access_revision }));
  assert.equal(resend.status, 200, resend.raw);
  assert.equal(JSON.parse(resend.raw).mailState, "sent");
  const firstCode = emailLinks.get(defaultFields.email);
  assert(firstCode);
  const activation = await browser.newPage();
  await open(activation, "/panel/activar#token_hash=" + firstCode);
  await activation.getByLabel("Contraseña nueva").fill(changedPassword);
  await activation.getByLabel("Confirma la contraseña").fill(changedPassword);
  await button(activation, "Guardar contraseña").click();
  await activation.getByText("Contraseña guardada. Ya puedes ingresar.").waitFor();
  assert.equal(sql(`select invitation_state from public.crisdal_os_users where id='${record.id}';`), "accepted");
  assert.equal((await call(activation, "/api/panel/access-password", { token: firstCode, password: changedPassword })).status, 400);
  await open(activation, "/panel/login");
  await activation.getByLabel("Correo nominal").fill(defaultFields.email);
  await activation.getByLabel("Contraseña", { exact: true }).fill(changedPassword);
  await button(activation, "Ingresar").click();
  await activation.waitForURL("**/panel");
  assert.equal((await call(activation, "/api/panel/operations?view=clients")).status, 200);
  assert.equal((await call(activation, "/api/panel/users")).status, 403);
  const selected = input({ action: "create", fields: { ...defaultFields, name: "Concurrente", email: "concurrente-" + suffix + "@access.example.test" } });
  const pair = await Promise.all([call(admin, "/api/panel/users", selected),
    call(admin, "/api/panel/users", { ...selected, requestId: randomUUID() })]);
  assert.deepEqual(pair.map(item => item.status).sort(), [200, 409]);
  const edit = input({ action: "edit", id: record.id, revision: 2, fields: defaultFields });
  const versions = await Promise.all([call(admin, "/api/panel/users", edit), call(admin, "/api/panel/users", { ...edit, requestId: randomUUID() })]);
  assert.deepEqual(versions.map(item => item.status).sort(), [200, 409]);

  await admin.setViewportSize({ width: 1440, height: 900 });
  await open(admin, "/panel/produccion?equipo=" + a.id);
  await admin.getByLabel("Colaborador").selectOption(photographer.id);
  await admin.getByLabel("Horario de agenda").selectOption(activity);
  await admin.getByLabel("Ubicación operativa").fill("Auditorio de ensayo");
  await admin.getByLabel("Indicaciones").fill("Confirmar baterías y luces");
  await button(admin, "Guardar asignación").click();
  await admin.getByText("Asignación guardada.").waitFor();
  await shot(admin, "06-asignacion");
  const photoPage = await openSession(photographer, { width: 390, height: 844 });
  await open(photoPage, "/panel/agenda");
  await photoPage.getByRole("heading", { name: "Mis eventos" }).waitFor();
  await photoPage.getByText("Auditorio de ensayo").waitFor();
  await photoPage.getByText("Horario de Lima").waitFor();
  await shot(photoPage, "05-cuenta-restringida");
  assert.equal((await call(photoPage, "/api/panel/assigned-work?view=mine&project=" + other.id)).status, 404);
  assert.equal((await call(photoPage, "/api/panel/finance")).status, 403);
  assert.equal((await call(photoPage, "/api/panel/agenda")).status, 403);
  const projection = await call(photoPage, "/api/panel/assigned-work?view=mine");
  assert(!/NOTA PRIVADA|Cliente privado|total_minor|pricing|Proyecto ajeno/.test(projection.raw));
  assert.equal(JSON.parse(projection.raw).projects.length, 1);
  await open(photoPage, "/panel/produccion?proyecto=" + other.id);
  await photoPage.getByText("Proyecto no disponible.", { exact: true }).waitFor();
  const editorPage = await openSession(editor, { width: 1440, height: 900 });
  await open(editorPage, "/panel/produccion");
  await editorPage.getByText("Revisar versión de ensayo", { exact: true }).waitFor();
  assert.equal(JSON.parse((await call(editorPage, "/api/panel/assigned-work?view=mine")).raw).projects.length, 2);
  assert.equal((await call(editorPage, "/api/panel/assigned-work", { action: "task", task: editorTask, done: true, requestId: randomUUID() })).status, 200);
  assert.equal((await call(editorPage, "/api/panel/assigned-work", { action: "task", task: otherTask, done: true, requestId: randomUUID() })).status, 404);
  assert.equal((await call(editorPage, "/api/panel/deliveries")).status, 503);

  const finance = await openSession(accountant, { width: 1280, height: 900 });
  await open(finance, "/panel/finanzas");
  assert.equal((await call(finance, "/api/panel/finance")).status, 200);
  const month = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "America/Lima" }).format(new Date()).replace("/", "-");
  const report = await finance.context().request.get(root + "/api/panel/finance/export?currency=PEN&kind=workbook&month=" + month);
  assert.equal(report.status(), 200);
  for (const action of ["movement", "correct_voucher", "void_movement"])
    assert.equal((await call(finance, "/api/panel/finance", { action, requestId: randomUUID() })).status, 403);

  const expensePage = await openSession(expenses, { width: 390, height: 844 });
  await open(expensePage, "/panel/finanzas");
  await expensePage.getByRole("heading", { name: "Registrar gasto" }).waitFor();
  await expensePage.getByLabel("Importe", { exact: true }).fill("15.00");
  await expensePage.getByLabel("Concepto", { exact: true }).fill("Gasto de ensayo " + suffix);
  await button(expensePage, "Guardar gasto").click();
  await expensePage.getByText("Gasto registrado.", { exact: true }).waitFor();
  assert.equal((await call(expensePage, "/api/panel/finance")).status, 403);
  assert.equal((await call(expensePage, "/api/panel/finance/export?currency=PEN&kind=workbook&month=" + month)).status, 403);

  const draftPage = await openSession(drafts, { width: 1280, height: 900 });
  await open(draftPage, "/panel/portafolio");
  await button(draftPage, "Nuevo borrador").click();
  await draftPage.getByLabel("Título").fill("Borrador de ensayo");
  await draftPage.getByLabel("Código breve").fill("borrador-" + suffix);
  await draftPage.getByLabel("Categoría").selectOption({ label: "Bodas" });
  await draftPage.getByLabel("Servicio").fill("Fotografía");
  await draftPage.getByLabel("Descripción").fill("Texto ficticio para validar el flujo de un borrador.");
  await button(draftPage, "Guardar borrador").click();
  await draftPage.getByText("Borrador guardado.", { exact: true }).waitFor();
  assert.equal((await call(draftPage, "/api/panel/portfolio/projects")).status, 403);
  assert.equal((await call(draftPage, "/api/panel/portfolio/uploads", {})).status, 403);

  const commercial = await openSession(sales, { width: 1280, height: 900 });
  await open(commercial, "/panel/cotizaciones");
  assert.equal((await call(commercial, "/api/panel/operations?view=quotes")).status, 200);
  assert.equal((await call(commercial, "/api/panel/finance")).status, 403);
  assert.equal((await call(commercial, "/api/panel/operations", { action: "quote_accept", id: a.quote,
    reference: "Ensayo", requestId: randomUUID() })).status, 403);
  const partial = await openSession(restricted, { width: 1280, height: 900 });
  await open(partial, "/panel/clientes");
  const directory = await call(partial, "/api/panel/operations?view=clients");
  assert.equal(directory.status, 200);
  assert(!/"phone"|"email"|"notes"|contact_phone/.test(directory.raw));
  assert.equal((await call(partial, "/api/panel/operations?view=clients&clientId=" + client)).status, 403);
  for (const pathname of ["/api/panel/users", "/api/panel/finance", "/api/panel/operations?view=production", "/api/panel/operations?view=quotes"])
    assert.equal((await call(partial, pathname)).status, 403);
  await open(partial, "/panel/finanzas");
  await partial.waitForURL("**/panel?error=sin-permiso");

  const delegated = await openSession(delegate, { width: 1280, height: 900 });
  await open(delegated, "/panel/usuarios");
  assert.equal((await call(delegated, "/api/panel/users")).status, 200);
  assert.equal((await call(delegated, "/api/panel/users", input({ action: "deactivate", id: owner.id, revision: 1 }))).status, 403);
  assert.equal((await call(delegated, "/api/panel/users", input({ action: "edit", id: delegate.id, revision: 1, fields: defaultFields }))).status, 403);
  const full = await openSession(fullDelegate, { width: 1440, height: 900 });
  await open(full, "/panel");
  assert.equal((await call(full, "/api/panel/operations?view=production")).status, 200);
  assert.equal((await call(full, "/api/panel/finance")).status, 200);
  assert.equal((await call(full, "/api/panel/users", input({ action: "deactivate", id: owner.id, revision: 1 }))).status, 403);
  await open(admin, "/panel/usuarios");
  const photoCard = admin.getByRole("article", { name: photographer.name, exact: true }).filter({ hasText: photographer.email });
  await photoCard.getByText("Más acciones", { exact: false }).click();
  await button(photoCard, "Desactivar acceso").click();
  await admin.getByLabel("Confirma tu contraseña").fill(password);
  await admin.getByLabel("Confirmo este cambio de acceso").check();
  await shot(admin, "07-desactivacion");
  await button(admin.getByRole("region", { name: "Desactivar acceso" }), "Desactivar acceso").click();
  await photoCard.getByText("Desactivado", { exact: true }).waitFor();
  assert.equal((await call(photoPage, "/api/panel/assigned-work?view=mine")).status, 401);
  console.log(JSON.stringify({ result: "USER_ACCESS_BROWSER_OK", browser: browser.version(), screenshots: output }));
}

async function stop() {
  if (browser) await browser.close();
  if (next?.pid) {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(next.pid), "/T", "/F"], { windowsHide: true });
    else next.kill();
  }
  if (postgrest) postgrest.kill();
  if (proxy.listening) { proxy.closeAllConnections(); proxy.close(); }
}
main().then(stop, error => { console.error(error); process.exitCode = 1; return stop(); });
