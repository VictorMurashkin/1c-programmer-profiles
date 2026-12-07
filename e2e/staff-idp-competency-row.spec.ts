/**
 * Строка ИПР по компетенции без задания и без теста (issue #169, ADR 0012).
 *
 * Файл работает от админа: сессия одна на воркер (см. `e2e/fixtures.ts`). Сотрудника и план
 * заводят эти же тесты, поэтому база воркера не зависит от seed. Критерии 1, 3 и 5 смотрят и экран,
 * и строки `idp_assignments` в базе воркера: видно, что справочник не растёт, а не только что скрыто.
 * Строку сотрудника принимает админ — та же оргсвязь, что и у задания.
 */
import type { Page, TestInfo } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { E2E_ADMIN, workerDbPath } from "./env";
import { expect, login, test } from "./fixtures";

test.describe.configure({ mode: "serial" });

test.use({ asAdmin: true });

const STAMP = Date.now();
const STAFF = { login: `e2e.comprow.${STAMP}`, name: `Строка компетенции ${STAMP}`, password: "e2e-comprow-password" };
const TEXT = `Практика на проекте ${STAMP}`;
const NEW_ASSIGNMENT = `Новое задание ${STAMP}`;
let idpPath = "";
let competencyId = "";
let competencyName = "";

/** База воркера этого теста: у каждого воркера своя, см. `e2e/env.ts`. */
function dbFile(testInfo: TestInfo) {
  return workerDbPath(testInfo.parallelIndex);
}

/** Заданий с таким названием в справочнике: строка по компетенции их не создаёт. */
function catalogRows(testInfo: TestInfo, name: string): number {
  const db = new DatabaseSync(dbFile(testInfo), { readOnly: true });
  try {
    return (db.prepare("SELECT COUNT(*) AS n FROM idp_assignments WHERE name = ?").get(name) as { n: number }).n;
  } finally {
    db.close();
  }
}

/** Строк плана сотрудника по компетенции: по ним видно, что запись не создана. */
function planRows(testInfo: TestInfo, loginName: string, competency: string): number {
  const db = new DatabaseSync(dbFile(testInfo), { readOnly: true });
  try {
    return (
      db
        .prepare(
          `SELECT COUNT(*) AS n
           FROM idp_items ii
           JOIN idps p ON p.id = ii.idp_id
           JOIN employees e ON e.id = p.employee_id
           WHERE e.login = ? AND ii.competency_id = ?`,
        )
        .get(loginName, competency) as { n: number }
    ).n;
  } finally {
    db.close();
  }
}

function addForm(page: Page) {
  return page.locator("form", { has: page.getByRole("heading", { name: "Добавить задание" }) });
}

/** Группа компетенции в карточке плана: заголовок с её названием и таблица под ним. */
function group(page: Page) {
  const escaped = competencyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return page.getByRole("heading", { level: 3, name: new RegExp(escaped) }).locator("xpath=..");
}

/** Выбирает вид строки «строка по компетенции» и заполняет текст; срок не трогает. */
async function fillCompetencyRow(page: Page, text: string) {
  const add = addForm(page);
  await add.getByLabel(/^Вид строки/).selectOption("competency");
  await add.getByLabel(/^Текст/).fill(text);
  return add;
}

type CapturedPost = { url: string; headers: Record<string, string>; body: Buffer };

/** Снимает настоящий POST формы, не давая ему дойти до сервера: им проверяется отказ сотруднику. */
async function captureAddPost(page: Page): Promise<CapturedPost> {
  let release!: (value: CapturedPost) => void;
  const captured = new Promise<CapturedPost>((resolve) => {
    release = resolve;
  });
  const pattern = `**/idps/**`;
  await page.route(pattern, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.continue();
      return;
    }
    const body = request.postDataBuffer();
    const headers = request.headers();
    if (!body || !headers["next-action"]) {
      await route.continue();
      return;
    }
    release({ url: request.url(), headers, body });
    await route.abort();
  });
  try {
    const add = await fillCompetencyRow(page, `${TEXT} перехват`);
    await add.getByRole("button", { name: "Добавить" }).click();
    return await Promise.race([
      captured,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("форма не отправила POST")), 20_000),
      ),
    ]);
  } finally {
    await page.unroute(pattern);
  }
}

test("критерий 1: строка по компетенции видна в плане, теста нет, справочник не растёт", async ({
  page,
}, testInfo) => {
  await page.goto("/people");
  const person = page.locator("form", { has: page.getByRole("heading", { name: "Новый сотрудник" }) });
  await person.getByLabel("Логин").fill(STAFF.login);
  await person.getByLabel("Имя").fill(STAFF.name);
  await person.getByLabel("Пароль").fill(STAFF.password);
  await person.getByLabel(/^Должность/).selectOption("junior");
  await person.getByLabel(/^Руководитель/).selectOption({ label: E2E_ADMIN.name });
  await person.getByRole("button", { name: "Создать" }).click();
  await expect(page.getByRole("link", { name: STAFF.name, exact: true })).toBeVisible();

  await page.goto("/idps");
  await page.getByLabel(/^Сотрудник/).selectOption({ label: STAFF.name });
  await page.getByLabel(/^Цель/).selectOption("programmer");
  await page.getByLabel("Начало").fill("2026-03-01");
  await page.getByLabel("Конец").fill("2026-09-30");
  await page.getByRole("button", { name: "Создать" }).click();
  await page
    .locator("li", { hasText: STAFF.name })
    .getByRole("link", { name: "Младший программист → Программист" })
    .click();
  idpPath = new URL(page.url()).pathname;

  const add = addForm(page);
  const competency = add.getByLabel(/^Компетенция/);
  competencyId = (await competency.locator("option").nth(0).getAttribute("value")) ?? "";
  competencyName = ((await competency.locator("option").nth(0).innerText()) ?? "").replace(/\s·\sур\.\s\d+$/, "");
  expect(competencyId).not.toBe("");

  const before = catalogRows(testInfo, TEXT);
  await fillCompetencyRow(page, TEXT);
  await add.getByRole("button", { name: "Добавить" }).click();

  const row = page.getByRole("row", { name: new RegExp(TEXT) });
  await expect(row).toBeVisible();
  await expect(row.getByText(TEXT, { exact: true })).toBeVisible();
  await expect(group(page).getByText("не подтверждена", { exact: true })).toBeVisible();

  const headers = group(page).getByRole("columnheader");
  await expect(headers).toHaveText(["Цель", "Срок", "Статус", "Подтверждение", "Действия"]);

  expect(catalogRows(testInfo, TEXT), "строка по компетенции не создаёт задание").toBe(before);
  expect(planRows(testInfo, STAFF.login, competencyId), "строка плана записана").toBe(1);
});

test("критерий 2: приёмка без теста подтверждает компетенцию", async ({ page }) => {
  await page.goto(idpPath);
  await login(page, STAFF);
  await page.goto(idpPath);
  const own = page.getByRole("row", { name: new RegExp(TEXT) });
  const posted = page.waitForResponse((response) => response.request().method() === "POST");
  await own.getByLabel("Статус").selectOption("in_progress");
  await posted;
  await expect(own.getByLabel("Статус")).toHaveValue("in_progress");
  await expect(page.getByRole("button", { name: "Подтвердить" })).toHaveCount(0);

  await login(page);
  await page.goto(idpPath);
  const row = page.getByRole("row", { name: new RegExp(TEXT) });
  await expect(row.getByText("принято", { exact: true }).filter({ visible: true })).toHaveCount(0);
  await row.getByRole("button", { name: "Подтвердить" }).click();
  await expect(row.getByText("принято", { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(group(page).getByText("компетенция подтверждена", { exact: true })).toBeVisible();
});

test("критерий 3: пустой текст и пустая компетенция отклоняются, справочник не меняется", async ({
  page,
}, testInfo) => {
  await page.goto(idpPath);
  const before = planRows(testInfo, STAFF.login, competencyId);
  const catalogBefore = catalogRows(testInfo, TEXT);

  const add = addForm(page);
  await add.getByLabel(/^Вид строки/).selectOption("competency");
  await add.getByRole("button", { name: "Добавить" }).click();
  await expect(add.locator(".form-error[role='alert']")).toHaveText("Нужен текст строки");

  await add.evaluate((form) => {
    if (!(form instanceof HTMLFormElement)) return;
    const select = form.querySelector('select[name="competencyId"]');
    if (!(select instanceof HTMLSelectElement)) return;
    select.value = "";
    form.requestSubmit();
  });
  await expect(add.locator(".form-error[role='alert']")).toHaveText("Нужна компетенция строки");

  await page.reload();
  await expect(page.getByRole("row", { name: new RegExp(TEXT) })).toHaveCount(1);
  expect(planRows(testInfo, STAFF.login, competencyId), "строка не создана").toBe(before);
  expect(catalogRows(testInfo, TEXT), "справочник не изменился").toBe(catalogBefore);
});

test("критерий 4: сотрудник плана строку не добавляет, повтор POST отклонён", async ({ page }) => {
  await page.goto(idpPath);
  const captured = await captureAddPost(page);

  await login(page, STAFF);
  await page.goto(idpPath);
  await expect(page.getByRole("heading", { name: "Добавить задание" })).toHaveCount(0);

  const replay = await page.request.post(captured.url, {
    headers: {
      "next-action": captured.headers["next-action"],
      "content-type": captured.headers["content-type"],
      accept: captured.headers.accept ?? "text/x-component",
    },
    data: captured.body,
    maxRedirects: 0,
  });
  expect(await replay.text(), "сервер отказал сотруднику").toContain("Нельзя править этот ИПР");

  await login(page);
  await page.goto(idpPath);
  await expect(page.getByRole("row", { name: /перехват/ })).toHaveCount(0);
});

test("критерий 5: обычное задание из справочника и новое с «узнать» и «проверить» работают как раньше", async ({
  page,
}, testInfo) => {
  await page.goto(idpPath);
  const before = catalogRows(testInfo, NEW_ASSIGNMENT);

  const add = addForm(page);
  await add.getByLabel(/^Вид строки/).selectOption("assignment");
  await add.getByLabel(/^Компетенция/).selectOption(competencyId);
  await add.getByLabel("Название (если новое)").fill(NEW_ASSIGNMENT);
  await add.getByLabel("Узнать").fill("Как сделать");
  await add.getByLabel("Проверить").fill("Есть результат");
  await add.getByRole("button", { name: "Добавить" }).click();

  const row = page.getByRole("row", { name: new RegExp(NEW_ASSIGNMENT) });
  await expect(row).toBeVisible();
  await expect(row.getByText("Как сделать", { exact: true })).toBeVisible();
  await expect(row.getByText("Есть результат", { exact: true })).toBeVisible();
  expect(catalogRows(testInfo, NEW_ASSIGNMENT), "задание появилось в справочнике").toBe(before + 1);

  await page.goto("/assignments");
  await expect(page.getByRole("link", { name: NEW_ASSIGNMENT })).toBeVisible();
});
