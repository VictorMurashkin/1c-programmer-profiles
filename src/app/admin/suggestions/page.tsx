import { desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { employees, suggestions } from "@/db/schema";
import { isAdmin } from "@/lib/auth";
import { formatUnixDate } from "@/lib/dates";
import { SUGGESTION_KIND_LABELS } from "@/lib/suggestions";

export default async function SuggestionsPage() {
  if (!(await isAdmin())) redirect("/admin/login");

  const rows = getDb()
    .select({
      id: suggestions.id,
      author: employees.name,
      createdAt: suggestions.createdAt,
      pagePath: suggestions.pagePath,
      feature: suggestions.feature,
      kind: suggestions.kind,
      body: suggestions.body,
    })
    .from(suggestions)
    .innerJoin(employees, eq(suggestions.authorId, employees.id))
    .orderBy(desc(suggestions.createdAt), desc(suggestions.id))
    .all();

  return (
    <div className="space-y-4">
      <div className="page-kicker">
        <span className="pulse-dot" />
        <h1 className="page-title">Предложения</h1>
      </div>
      {rows.length === 0 ? (
        <p className="muted">Предложений пока нет</p>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="compare-table w-full">
            <thead>
              <tr>
                <th scope="col">Автор</th>
                <th scope="col">Дата</th>
                <th scope="col">Адрес страницы</th>
                <th scope="col">Функциональность</th>
                <th scope="col">Вид</th>
                <th scope="col">Текст</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.author}</td>
                  <td>{formatUnixDate(row.createdAt)}</td>
                  <td className="break-all">{row.pagePath}</td>
                  <td className="wrap-anywhere">{row.feature}</td>
                  <td>{SUGGESTION_KIND_LABELS[row.kind]}</td>
                  <td className="whitespace-pre-wrap wrap-anywhere">{row.body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
