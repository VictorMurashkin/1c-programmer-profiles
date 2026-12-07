import { notFound, redirect } from "next/navigation";
import { SkillTree } from "@/components/SkillTree";
import { getSessionEmployee } from "@/lib/auth";
import { canManageEmployee, canReadEmployeeMarks, canViewEmployee } from "@/lib/invariants";
import { getEmployee } from "@/lib/queries";
import { SKILL_TREE_MOTTO, loadSkillTreeSnapshot } from "@/lib/skill-tree-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Дерево навыков сотрудника в контексте карточки: профиль, цель ИПР, предпосылки и подтверждения.
 * Личные пометки видит прямой руководитель сотрудника — только на чтение (ADR 0007, issue #170).
 * Админ, который не является прямым руководителем, пометок не видит. Сам сотрудник на этом маршруте
 * тоже видит дерево без личного слоя: свои пометки он ведёт на `/me/skills`.
 * Права те же, что у карточки: остальным 404, гостю — вход.
 */
export default async function EmployeeSkillTreePage({ params }: { params: Promise<{ employeeId: string }> }) {
  const actor = await getSessionEmployee();
  if (!actor) redirect("/login");
  const { employeeId } = await params;
  const row = getEmployee(employeeId);
  if (!row) notFound();
  if (!canViewEmployee(actor, employeeId)) notFound();

  const manage = canManageEmployee(actor, row.id);
  // Прямой руководитель читает пометки подчинённого; маршрут самого сотрудника личного слоя не даёт.
  const marksRead = actor.id !== row.id && canReadEmployeeMarks(actor, row.id);
  const snapshot = loadSkillTreeSnapshot(row.id, row.jobId, marksRead ? "manager" : "review");
  const empty = !snapshot.hasProfile && !snapshot.hasConfirmed && !snapshot.hasMarks;

  return (
    <article className="space-y-6">
      <div className="page-kicker">
        <a href={`/people/${row.id}`} className="link-accent">
          {row.name}
        </a>
        <h1 className="page-title">Дерево навыков</h1>
      </div>
      {empty ? (
        <p className="muted" data-testid="skill-tree-no-profile">
          У должности сотрудника нет профиля с навыками, подтверждений тоже нет — дерево появится, когда профиль
          заполнят или компетенцию подтвердят.
        </p>
      ) : (
        <SkillTree
          data={snapshot.data}
          motto={SKILL_TREE_MOTTO}
          review={{ employeeId: row.id, canManage: manage, confirmations: snapshot.confirmations }}
          markAccess={marksRead ? "read" : "hidden"}
        />
      )}
      <div className="skill-notes" data-testid="skill-notes">
        {!snapshot.data.planId ? (
          <p className="muted" data-testid="skill-tree-no-plan">
            Активного ИПР нет — дерево покажет только текущую должность. План открывает руководитель в разделе{" "}
            <a href="/idps" className="link-accent">
              ИПР
            </a>
            .
          </p>
        ) : null}
        <p className="muted">
          {marksRead
            ? "Пометки сотрудника видит его прямой руководитель — только на чтение. Звезда — подтверждение приёмкой ИПР или вручную; у ручной записи в панели навыка видны основание, дата и автор, у приёмки — ссылка на план."
            : "Личные пометки сотрудника здесь не показываются: их видит он сам и его прямой руководитель. Звезда — подтверждение приёмкой ИПР или вручную; у ручной записи в панели навыка видны основание, дата и автор, у приёмки — ссылка на план."}
        </p>
      </div>
    </article>
  );
}
