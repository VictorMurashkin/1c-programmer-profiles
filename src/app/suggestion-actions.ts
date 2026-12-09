"use server";

import { revalidatePath } from "next/cache";
import { getDb, now } from "@/db";
import { suggestions } from "@/db/schema";
import type { ActionResult } from "@/lib/action-result";
import { getSessionEmployee } from "@/lib/auth";
import { SUGGESTION_KINDS } from "@/lib/suggestions";

function readText(data: FormData, field: string) {
  const value = data.get(field);
  return typeof value === "string" ? value.trim() : "";
}

export async function submitSuggestion(_prev: ActionResult, data: FormData): Promise<ActionResult> {
  const author = await getSessionEmployee();
  if (!author) return { error: "Нужна сессия сотрудника" };

  const pagePath = readText(data, "pagePath");
  const feature = readText(data, "feature");
  const body = readText(data, "body");
  const kind = SUGGESTION_KINDS.find((value) => value === data.get("kind"));
  if (!feature) return { error: "Укажите функциональность" };
  if (!body) return { error: "Введите текст предложения" };
  if (!kind) return { error: "Выберите вид предложения" };
  if (!pagePath.startsWith("/") || pagePath.startsWith("//") || pagePath.includes("\\")) {
    return { error: "Не удалось определить адрес страницы" };
  }

  getDb().insert(suggestions).values({ authorId: author.id, pagePath, feature, kind, body, createdAt: now() }).run();
  revalidatePath("/admin/suggestions");
  return null;
}
