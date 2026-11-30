import type { Page } from "@playwright/test";
import { expect, login, test } from "./fixtures";

test.describe.configure({ mode: "serial" });

test.use({ asAdmin: true });

const STAMP = Date.now();
const STAFF = { login: `e2e.earlier.${STAMP}`, name: `Ранняя ${STAMP}`, password: "e2e-earlier-password" };
const EARLIER = "ООП и алгоритмы";
const EARLIER_LABEL = `${EARLIER} · ур. 1`;
const ONLY_CURRENT = "Управление командой";
const GAP = "Архитектура решения: границы систем и контуров";
const GAP_LABEL = `${GAP} · ур. 3`;
const DUTY_ID = "comp-obuchenie-razrabotke-na-yazyke-1s-pod-kontrolem-nastavnika";
const OUTSIDE_ID = "comp-infrastruktura-kollektivnoi-razrabotki";
const ROW = `Ранняя строка ${STAMP}`;
const GAP_ROW = `Строка разрыва ${STAMP}`;
const BUTTON = "Обновить доступные компетенции";
const REJECTED = "Эту компетенцию нельзя добавить в этот план";
let idpPath = "";

function addForm(page: Page) {
  return page.locator("form", { has: page.getByRole("heading", { name: "Добавить задание" }) });
}

async function fillNew(page: Page, name: string) {
  const add = addForm(page);
  await add.getByLabel("Название (если новое)").fill(name);
  await add.getByLabel("Узнать").fill("Узнать");
  await add.getByLabel(/^Проверить/).fill("Проверить");
  return add;
}

test("руководитель добавляет задание по компетенции предыдущей должности", async ({ page }) => {
  await page.goto("/people");
  const person = page.locator("form", { has: page.getByRole("heading", { name: "Новый сотрудник" }) });
  await person.getByLabel("Логин").fill(STAFF.login);
  await person.getByLabel("Имя").fill(STAFF.name);
  await person.getByLabel("Пароль").fill(STAFF.password);
  await person.getByLabel(/^Должность/).selectOption("lead");
  await person.getByRole("button", { name: "Создать" }).click();
  await expect(page.getByRole("link", { name: STAFF.name, exact: true })).toBeVisible();

  await page.goto("/idps");
  await page.getByLabel(/^Сотрудник/).selectOption({ label: STAFF.name });
  await page.getByLabel(/^Цель/).selectOption("architect");
  await page.getByLabel("Начало").fill("2026-03-01");
  await page.getByLabel("Конец").fill("2026-09-30");
  await page.getByRole("button", { name: "Создать" }).click();
  await page
    .locator("li", { hasText: STAFF.name })
    .getByRole("link", { name: "Ведущий программист → Системный архитектор" })
    .click();
  idpPath = new URL(page.url()).pathname;

  const add = addForm(page);
  const competency = add.getByLabel(/^Компетенция/);
  await expect(competency.locator('optgroup[label="Предыдущие должности"] option', { hasText: EARLIER })).toHaveCount(1);
  await expect(competency.locator("option", { hasText: ONLY_CURRENT })).toHaveCount(0);
  await expect(competency.locator("option", { hasText: "Обучение разработке на языке 1С" })).toHaveCount(0);

  await competency.selectOption({ label: EARLIER_LABEL });
  await expect(add.locator('select[name="level"] option')).toHaveText(["1 · базовый"]);
  await fillNew(page, ROW);
  await add.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByRole("row", { name: new RegExp(ROW) })).toBeVisible();
  await expect(competency.locator('optgroup[label="Разрыв"] option', { hasText: EARLIER })).toHaveCount(1);
  await expect(competency.locator('optgroup[label="Предыдущие должности"] option', { hasText: EARLIER })).toHaveCount(0);
});

test("обновление пула оставляет предыдущую компетенцию и строку", async ({ page }) => {
  await page.goto(idpPath);
  const add = addForm(page);
  const gap = add.locator('optgroup[label="Разрыв"] option');
  const before = await gap.count();
  await page.getByRole("button", { name: BUTTON }).click();
  await expect(gap).toHaveCount(before);
  await expect(gap.filter({ hasText: EARLIER })).toHaveCount(1);
  await expect(gap.filter({ hasText: GAP })).toHaveCount(1);
  await expect(page.getByRole("row", { name: new RegExp(ROW) })).toBeVisible();
});

test("задание из разрыва целевой должности добавляется как раньше", async ({ page }) => {
  await page.goto(idpPath);
  const add = addForm(page);
  await add.getByLabel(/^Компетенция/).selectOption({ label: GAP_LABEL });
  await fillNew(page, GAP_ROW);
  await add.getByRole("button", { name: "Добавить" }).click();
  await expect(page.getByRole("row", { name: new RegExp(GAP_ROW) })).toBeVisible();
});

test("обязанность, чужая компетенция и уровень выше планки не попадают в план", async ({ page }) => {
  await page.goto(idpPath);
  const add = await fillNew(page, `Планка ${STAMP}`);
  await add.getByLabel(/^Компетенция/).selectOption({ label: EARLIER_LABEL });
  await add.evaluate((form) => {
    if (!(form instanceof HTMLFormElement)) return;
    const level = form.querySelector('select[name="level"]');
    if (!(level instanceof HTMLSelectElement)) return;
    const option = document.createElement("option");
    option.value = "2";
    option.text = "2";
    level.append(option);
    level.value = "2";
    form.requestSubmit();
  });
  await expect(add.locator(".form-error[role='alert']")).toHaveText("Задание выше планки этой компетенции");
  await expect(page.getByRole("row", { name: new RegExp(`Планка ${STAMP}`) })).toHaveCount(0);

  for (const competencyId of [DUTY_ID, OUTSIDE_ID]) {
    await fillNew(page, `Чужая ${competencyId}`);
    await add.evaluate((form, id) => {
      if (!(form instanceof HTMLFormElement)) return;
      const select = form.querySelector('select[name="competencyId"]');
      if (!(select instanceof HTMLSelectElement)) return;
      const option = document.createElement("option");
      option.value = id;
      option.text = id;
      select.append(option);
      select.value = id;
      form.requestSubmit();
    }, competencyId);
    await expect(add.locator(".form-error[role='alert']")).toHaveText(REJECTED);
    await expect(page.getByRole("row", { name: new RegExp(`Чужая ${competencyId}`) })).toHaveCount(0);
  }
});

test("сотрудник плана не добавляет задание", async ({ page }) => {
  await login(page, STAFF);
  await page.goto(idpPath);
  await expect(page.getByRole("heading", { name: "Добавить задание" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: BUTTON })).toHaveCount(0);
  await login(page);
});
