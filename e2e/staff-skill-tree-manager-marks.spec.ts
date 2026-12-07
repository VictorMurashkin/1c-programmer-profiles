/**
 * Пометки прямого подчинённого на дереве карточки (issue #170, ADR 0007).
 *
 * Файл работает от админа: сессия одна на воркер (см. `e2e/fixtures.ts`). Руководитель, сотрудник
 * и чужой руководитель создаются этими же тестами, поэтому база воркера не зависит от seed.
 * Проверки смотрят и экран, и строки `employee_competency_marks`: видно, что записалось, а не только
 * что показано. Право чтения — прямой руководитель, а не всякий, кому видна карточка: админ без
 * подчинения и чужой руководитель личного слоя не получают.
 */
import type { Page, Request, TestInfo } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { workerDbPath } from "./env";
import { expect, login, logout, test } from "./fixtures";

test.describe.configure({ mode: "serial" });

test.use({ asAdmin: true });

const STAMP = Date.now();
const PASSWORD = "e2e-manager-marks-password";

function account(tag: string, name: string) {
  return { login: `e2e.mgrmarks.${tag}.${STAMP}`, name: `${name} ${STAMP}`, password: PASSWORD };
}

const MANAGER = account("m", "Руководитель пометок");
const STAFF = account("s", "Сотрудник с пометками");
const OTHER_MANAGER = account("o", "Другой руководитель пометок");

/** Навык профиля junior: на нём сотрудник ставит пометку «есть» с пояснением. */
const MARKED = "comp-obuchaemost";
/** Второй навык профиля: пометка «в процессе» без пояснения. */
const PROGRESS = "comp-znanie-tipovyh-konfiguracii";

const STAFF_NOTE = `Личная заметка руководителю E2E ${STAMP}`;
const DENIED = "Пометку ставит только сам сотрудник";
const PRIVACY = "Пометки сотрудника видны только ему.";

/** id сотрудника: его готовит критерий 1, остальные проверки идут следом. */
let staffId = "";

/** Снятый с формы POST: действие и тело настоящие, запись в базу не проходит. */
type CapturedPost = { url: string; headers: Record<string, string>; body: Buffer };

type Mark = { competency_id: string; status: string; note: string };

/** База воркера этого теста: у каждого воркера своя, см. `e2e/env.ts`. */
function dbFile(testInfo: TestInfo) {
  return workerDbPath(testInfo.parallelIndex);
}

/** Личные пометки сотрудника по логину: по ним видно, кто именно записал строку. */
function marks(testInfo: TestInfo, loginName: string): Mark[] {
  const db = new DatabaseSync(dbFile(testInfo), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT m.competency_id, m.status, m.note
         FROM employee_competency_marks m
         JOIN employees e ON e.id = m.employee_id
         WHERE e.login = ?
         ORDER BY m.competency_id`,
      )
      .all(loginName) as Mark[];
  } finally {
    db.close();
  }
}

/** Заводит сотрудника админской формой `/people`; возвращает его id. */
async function createPerson(
  page: Page,
  person: { login: string; name: string; password: string },
  managerName?: string,
) {
  await page.goto("/people");
  const form = page.locator("form", { has: page.getByRole("heading", { name: "Новый сотрудник" }) });
  await form.getByLabel("Логин").fill(person.login);
  await form.getByLabel("Имя").fill(person.name);
  await form.getByLabel("Пароль").fill(person.password);
  await form.getByLabel(/^Должность/).selectOption("junior");
  if (managerName) await form.getByLabel(/^Руководитель/).selectOption({ label: managerName });
  await form.getByRole("button", { name: "Создать" }).click();
  const link = page.getByRole("link", { name: person.name, exact: true });
  await expect(link).toBeVisible();
  return new URL((await link.getAttribute("href")) ?? "", "http://127.0.0.1").pathname.split("/").pop() ?? "";
}

/** Узел холста: его ищут по `data-testid`, а не по классам оформления. */
function skillNode(page: Page, competencyId: string) {
  return page.getByTestId(`skill-node-${competencyId}`);
}

/** Панель узла: в ней живут форма пометки и текст пометки руководителю. */
function nodePanel(page: Page) {
  return page.getByTestId("skill-node-panel");
}

/** Открывает дерево сотрудника и ждёт холст: без него проверять нечего. */
async function openTree(page: Page, employee: string) {
  await page.goto(`/people/${employee}/skills`);
  await expect(page.getByTestId("skill-tree-layout")).toBeVisible();
}

/** Открывает узел в дереве и ждёт панель. */
async function openNode(page: Page, competencyId: string) {
  const node = skillNode(page, competencyId);
  await expect(node).toBeVisible();
  await node.click();
  const panel = nodePanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/** Панель перекрывает правый край холста: перед кликом по другому узлу её закрывают. */
async function closeNodePanel(page: Page) {
  await page.keyboard.press("Escape");
  await expect(nodePanel(page)).toHaveCount(0);
}

/** `data-mark` всех узлов холста: по нему видно, что личный слой дошёл до заливки. */
async function nodeMarks(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid^="skill-node-"][data-skill]')].map(
      (element) => element.dataset.mark ?? "",
    ),
  );
}

/** Ждёт отправки и завершения одиночного POST от селекта или ухода из поля. */
async function savePost(page: Page, run: () => Promise<unknown>) {
  const done: Promise<void>[] = [];
  const onRequest = (request: Request) => {
    if (request.method() !== "POST") return;
    done.push(
      new Promise((resolve) => {
        const finish = (finished: Request) => {
          if (finished !== request) return;
          page.off("requestfinished", finish);
          page.off("requestfailed", finish);
          resolve();
        };
        page.on("requestfinished", finish);
        page.on("requestfailed", finish);
      }),
    );
  };
  page.on("request", onRequest);
  try {
    await run();
    await expect.poll(() => done.length).toBeGreaterThan(0);
    await Promise.all(done);
  } finally {
    page.off("request", onRequest);
  }
}

/**
 * Снимает тело настоящего POST формы пометки, не давая ему дойти до сервера.
 * Нужно, чтобы повторить запись за подчинённого и проверить отказ сервера.
 */
async function capturePost(
  page: Page,
  pattern: string,
  prepare: () => Promise<void>,
  submit: () => Promise<void>,
): Promise<CapturedPost> {
  let release!: (value: CapturedPost) => void;
  const captured = new Promise<CapturedPost>((resolve) => {
    release = resolve;
  });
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
    await prepare();
    await submit();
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

/** Повтор снятого POST от текущей учётки: сервер проверяет права сам. */
async function replayCaptured(page: Page, captured: CapturedPost) {
  return page.request.post(captured.url, {
    headers: {
      "next-action": captured.headers["next-action"],
      "content-type": captured.headers["content-type"],
      accept: captured.headers.accept ?? "text/x-component",
    },
    data: captured.body,
    maxRedirects: 0,
  });
}

/**
 * Подкладывает в тело снятого POST чужого владельца пометки: значение поля `employeeId` заменяется
 * на id подчинённого. Границы частей и заголовки не меняются, поэтому тело остаётся корректным.
 */
function withMarkOwner(captured: CapturedPost, employeeId: string): CapturedPost {
  const text = captured.body.toString("utf8");
  // Имя поля у серверного действия идёт с префиксом порядка связанных аргументов: `_1_employeeId`.
  const field = /(name="_[0-9]+_employeeId"\r\n\r\n)[^\r]*/;
  expect(text, "поле employeeId найдено в теле запроса").toMatch(field);
  return { ...captured, body: Buffer.from(text.replace(field, `$1${employeeId}`), "utf8") };
}

test("критерий 1: прямой руководитель видит пометки подчинённого без полей ввода", async ({
  page,
}, testInfo) => {
  await login(page);
  const manager = await createPerson(page, MANAGER);
  staffId = await createPerson(page, STAFF, MANAGER.name);
  const outsider = await createPerson(page, OTHER_MANAGER);
  expect(manager, "id руководителя найден").not.toBe("");
  expect(staffId, "id подчинённого найден").not.toBe("");
  expect(outsider, "id чужого руководителя найден").not.toBe("");

  // Пометки ставит сам сотрудник на своём дереве: два статуса, у одного — пояснение.
  await logout(page);
  await login(page, STAFF);
  await page.goto("/me/skills");

  const hasPanel = await openNode(page, MARKED);
  await savePost(page, () => hasPanel.getByLabel(/^Статус:/).selectOption("has"));
  const noteField = hasPanel.getByLabel(/^Пояснение:/);
  await expect(noteField).toBeVisible();
  await savePost(page, async () => {
    await noteField.fill(STAFF_NOTE);
    await noteField.blur();
  });

  await closeNodePanel(page);
  const progressPanel = await openNode(page, PROGRESS);
  await savePost(page, () => progressPanel.getByLabel(/^Статус:/).selectOption("in_progress"));

  expect(marks(testInfo, STAFF.login), "обе пометки записаны сотруднику").toEqual(
    expect.arrayContaining([
      expect.objectContaining({ competency_id: MARKED, status: "has", note: STAFF_NOTE }),
      expect.objectContaining({ competency_id: PROGRESS, status: "in_progress" }),
    ]),
  );

  // Дерево карточки открывает прямой руководитель: статусы и пояснение те же, что у сотрудника.
  await logout(page);
  await login(page, MANAGER);
  await openTree(page, staffId);

  await expect(skillNode(page, MARKED), "отмеченный навык на холсте").toBeVisible();
  await expect
    .poll(async () => (await nodeMarks(page)).includes("has"), { message: "узел залит пометкой «есть»" })
    .toBe(true);

  // Счётчик «Освоено» и легенда пометок есть: личный слой пришёл в снимок.
  await expect(page.getByTestId("skill-stat-mastered"), "счётчик «Освоено» учитывает пометку").toHaveText("1");
  await expect(page.getByTestId("skill-stat-progress"), "счётчик прогресса есть").toBeVisible();
  await expect(page.getByTestId("skill-legend-has"), "легенда «есть» есть").toBeVisible();
  await expect(page.getByTestId("skill-stat-privacy"), "подписи о приватности нет").toHaveCount(0);

  const markedPanel = await openNode(page, MARKED);
  await expect(markedPanel.getByTestId("skill-panel-mark"), "блок пометки сотрудника есть").toBeVisible();
  await expect(markedPanel.getByTestId("skill-panel-mark-status"), "статус виден текстом").toHaveText("есть");
  await expect(markedPanel.getByTestId("skill-panel-mark-note"), "пояснение сотрудника видно").toHaveText(STAFF_NOTE);
  await expect(markedPanel.getByLabel(/^Статус:/), "полей ввода у руководителя нет").toHaveCount(0);
  await expect(
    markedPanel.getByRole("link", { name: "Все пометки по компетенциям" }),
    "ссылки на чужой список пометок нет",
  ).toHaveCount(0);

  await closeNodePanel(page);
  const progressPanelView = await openNode(page, PROGRESS);
  await expect(progressPanelView.getByTestId("skill-panel-mark-status"), "второй статус виден").toHaveText("в процессе");
  await expect(progressPanelView.getByTestId("skill-panel-mark"), "пояснения нет, блок на месте").toContainText(
    "Пояснения нет.",
  );

  // Пометка не становится подтверждением: звезды нет.
  await expect(page.getByTestId(`skill-badge-${MARKED}`), "пометка не зажгла звезду").toHaveCount(0);
});

test("критерий 2 (негативный): POST смены пометки подчинённого сервер отклоняет", async ({
  page,
}, testInfo) => {
  expect(staffId, "сотрудник из критерия 1 есть").not.toBe("");

  await login(page, MANAGER);

  // Тело настоящей формы пометки снимается на своём дереве руководителя: в поле владельца его id.
  const capturedMark = await capturePost(
    page,
    "**/me/skills",
    async () => {
      await page.goto("/me/skills");
      await openNode(page, MARKED);
    },
    async () => {
      await nodePanel(page).getByLabel(/^Статус:/).selectOption("has");
    },
  );

  const before = marks(testInfo, STAFF.login);

  // Тот же POST, но с подложенным владельцем: сервер обязан отказать, а строки — остаться прежними.
  const forged = await replayCaptured(page, withMarkOwner(capturedMark, staffId));
  expect(await forged.text(), "сервер отказал записи за подчинённого").toContain(DENIED);
  expect(marks(testInfo, STAFF.login), "пометки сотрудника не изменились").toEqual(before);

  // Руководитель открывает дерево подчинённого: текст пометки на месте, форма не появилась.
  await openTree(page, staffId);
  const panel = await openNode(page, MARKED);
  await expect(panel.getByTestId("skill-panel-mark-status"), "статус прежний").toHaveText("есть");
  await expect(panel.getByLabel(/^Статус:/), "формы пометки нет").toHaveCount(0);
});

test("критерий 3 (негативный): админ без подчинения и чужой руководитель пометок не видят", async ({
  page,
}) => {
  expect(staffId, "сотрудник из критерия 1 есть").not.toBe("");

  // Админ сессии не является руководителем сотрудника: карточка видна, личного слоя нет.
  await page.goto(`/people/${staffId}/skills`);
  await expect(page.getByTestId("skill-tree-layout"), "холст открыт").toBeVisible();
  await expect(skillNode(page, MARKED), "профильный навык на холсте").toBeVisible();
  await expect(page.getByTestId("skill-stat-privacy"), "подпись о приватности есть").toHaveText(PRIVACY);
  await expect(page.getByTestId("skill-stat-mastered"), "счётчика «Освоено» нет").toHaveCount(0);
  await expect(page.getByTestId("skill-legend-has"), "легенды пометок нет").toHaveCount(0);
  expect(new Set(await nodeMarks(page)), "ни одного узла с пометкой").toEqual(new Set(["none"]));
  await expect(page.getByText(STAFF_NOTE), "пояснение сотрудника не показано").toHaveCount(0);

  const panel = await openNode(page, MARKED);
  await expect(panel.getByTestId("skill-panel-mark"), "блока пометки сотрудника нет").toHaveCount(0);
  await expect(panel.getByLabel(/^Статус:/), "формы пометки нет").toHaveCount(0);

  // Чужой руководитель карточку не видит вовсе: 404, холста нет.
  await logout(page);
  await login(page, OTHER_MANAGER);
  const response = await page.goto(`/people/${staffId}/skills`);
  expect(response?.status(), "чужое дерево недоступно").toBe(404);
  await expect(page.getByTestId("skill-tree-layout"), "холста чужого дерева нет").toHaveCount(0);
});

test("критерий 4: сотрудник по-прежнему ставит и меняет свои пометки", async ({ page }, testInfo) => {
  await login(page, STAFF);
  await page.goto("/me/skills");

  const panel = await openNode(page, MARKED);
  await expect(panel.getByLabel(/^Статус:/), "форма пометки у сотрудника есть").toBeVisible();
  await savePost(page, () => panel.getByLabel(/^Статус:/).selectOption("lacks"));

  expect(marks(testInfo, STAFF.login), "статус изменён сотрудником").toEqual(
    expect.arrayContaining([expect.objectContaining({ competency_id: MARKED, status: "lacks" })]),
  );

  await page.reload();
  await expect
    .poll(async () => (await nodeMarks(page)).includes("lacks"), { message: "узел залит пометкой «нет»" })
    .toBe(true);
});
