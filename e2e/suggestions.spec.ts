import type { Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { expect, login, test } from "./fixtures";
import { E2E_ADMIN, workerDbPath } from "./env";

test.use({ asAdmin: true });

const LIST = "/admin/suggestions";
const OPEN = "Предложить улучшение";
const MANAGER = { name: "Руководитель предложений", login: "suggestions.manager", password: "suggestions-password" };
const STAFF = { name: "Автор предложений", login: "suggestions.staff", password: "suggestions-password" };

async function addEmployee(page: Page, account: typeof STAFF, manager?: string) {
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Новый сотрудник" }) });
  await create.getByLabel("Имя").fill(account.name);
  await create.getByLabel("Логин").fill(account.login);
  await create.getByLabel("Пароль").fill(account.password);
  await create.getByLabel(/^Должность/).selectOption("junior");
  if (manager) await create.getByLabel(/^Руководитель/).selectOption({ label: manager });
  await create.getByRole("button", { name: "Создать" }).click();
  await expect(page.getByRole("link", { name: account.name, exact: true })).toBeVisible();
}

async function openForm(page: Page, path: string) {
  await page.goto(path);
  const button = page.getByRole("button", { name: OPEN });
  await expect(button).toBeVisible();
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Предложение" });
  await expect(dialog.getByLabel("Адрес страницы")).toHaveValue(path);
  return dialog;
}

function catalog(dbPath: string) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return ["jobs", "profiles", "profile_skills", "competencies", "idp_assignments", "competency_links"]
      .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  } finally {
    db.close();
  }
}

test("сотрудник, руководитель и админ отправляют предложения со своих страниц", async ({ page, browser, baseURL }, testInfo) => {
  await page.goto("/people");
  await addEmployee(page, MANAGER);
  await addEmployee(page, STAFF, MANAGER.name);
  const dbPath = workerDbPath(testInfo.parallelIndex);
  const before = catalog(dbPath);
  const adminExample = { account: E2E_ADMIN, path: "/", area: "Граф", kind: "Новый материал", body: "Добавить ссылку на статью." };
  const examples = [
    adminExample,
    { account: STAFF, path: "/compare?from=junior#fragment", area: "Сравнение", kind: "Новая компетенция", body: "Расширить навык работы с документами." },
    { account: MANAGER, path: "/assignments", area: "Задания", kind: "Новое задание", body: "Проверить проведение документа." },
  ];

  for (const example of examples) {
    const author = example.account === E2E_ADMIN ? page : await browser.newPage({ baseURL });
    try {
      if (author !== page) await login(author, example.account);
      const form = await openForm(author, example.path);
      await form.getByLabel("Функциональность").fill(example.area);
      await form.getByRole("combobox", { name: "Вид" }).selectOption({ label: example.kind });
      await form.getByLabel("Текст предложения").fill(example.body);
      await form.getByRole("button", { name: "Отправить" }).click();
      await expect(author.getByRole("status")).toHaveText("Предложение отправлено");
      await author.getByRole("button", { name: "Закрыть" }).click();

      if (author !== page) {
        await expect(author.getByRole("link", { name: "Предложения", exact: true })).toHaveCount(0);
        await author.goto(LIST);
        await expect(author).not.toHaveURL(new RegExp(`${LIST}$`));
        await expect(author.getByText(example.body, { exact: true })).toHaveCount(0);
        await expect(author.getByText(adminExample.body, { exact: true })).toHaveCount(0);
      }
    } finally {
      if (author !== page) await author.close();
    }
  }

  await page.getByRole("link", { name: "Предложения", exact: true }).click();
  for (const example of examples) {
    const row = page.getByRole("row").filter({ has: page.getByRole("cell", { name: example.body, exact: true }) });
    await expect(row.getByRole("cell")).toHaveText([
      example.account.name, /\d{2}\.\d{2}\.\d{4}/, example.path, example.area, example.kind, example.body,
    ]);
  }
  expect(catalog(dbPath)).toEqual(before);
});

test("пустая функциональность и пустой текст дают ошибки без записи", async ({ page }) => {
  const marker = "Предложение с пустым полем";
  const form = await openForm(page, "/me");
  await form.getByRole("combobox", { name: "Вид" }).selectOption({ label: "Изменение" });
  await form.getByLabel("Текст предложения").fill(marker);
  await form.getByRole("button", { name: "Отправить" }).click();
  await expect(form.getByRole("alert")).toHaveText("Укажите функциональность");
  await form.getByLabel("Функциональность").fill(marker);
  await form.getByLabel("Текст предложения").fill("  ");
  await form.getByRole("button", { name: "Отправить" }).click();
  await expect(form.getByRole("alert")).toHaveText("Введите текст предложения");
  await page.goto(LIST);
  await expect(page.getByRole("cell", { name: marker, exact: true })).toHaveCount(0);
});

test("гость не видит форму и не может повторить POST предложения", async ({ page, browser, baseURL }) => {
  const form = await openForm(page, "/");
  await form.getByRole("combobox", { name: "Вид" }).selectOption({ label: "Другое" });
  await form.getByLabel("Функциональность").fill("Гостевая проверка");
  await form.getByLabel("Текст предложения").fill("Одна запись от администратора");
  const [post] = await Promise.all([
    page.waitForRequest((request) => request.method() === "POST"),
    form.getByRole("button", { name: "Отправить" }).click(),
  ]);
  await expect(page.getByRole("status")).toHaveText("Предложение отправлено");

  const guest = await browser.newPage({ baseURL });
  try {
    await guest.goto("/");
    await expect(guest.getByRole("button", { name: OPEN })).toHaveCount(0);
    const headers = await post.allHeaders();
    delete headers.cookie;
    const response = await guest.request.post(post.url(), { headers, data: post.postDataBuffer()! });
    expect(await response.text()).toContain("Нужна сессия сотрудника");
  } finally {
    await guest.close();
  }

  await page.goto(LIST);
  await expect(page.getByRole("cell", { name: "Одна запись от администратора", exact: true })).toHaveCount(1);
});
