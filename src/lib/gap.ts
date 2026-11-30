import { InvariantError } from "@/lib/invariants";
import { groupedProfile, listTransitions } from "@/lib/queries";

export type GapSnapshotItem = {
  competencyId: string;
  competencyName: string;
  requiredLevel: number | null;
};

export function gapSnapshot(currentJobId: string, targetJobId: string): GapSnapshotItem[] {
  const target = groupedProfile(targetJobId);
  if (!target) {
    throw new InvariantError("У целевой должности нет профиля");
  }
  const currentGrouped = groupedProfile(currentJobId);
  const current = new Map(
    (currentGrouped ? currentGrouped.technical.concat(currentGrouped.personal) : []).map((row) => [
      row.competency.id,
      row,
    ]),
  );
  const items: GapSnapshotItem[] = [];
  for (const row of target.technical.concat(target.personal)) {
    const have = current.get(row.competency.id);
    if (!have) {
      items.push({
        competencyId: row.competency.id,
        competencyName: row.competency.name,
        requiredLevel: row.skill.level,
      });
      continue;
    }
    const need = row.skill.level ?? 0;
    const got = have.skill.level ?? 0;
    if (need > got) {
      items.push({
        competencyId: row.competency.id,
        competencyName: row.competency.name,
        requiredLevel: row.skill.level,
      });
    }
  }
  return items;
}

/** Должности, из которых в графе карьеры можно дойти до этой. Сама должность не входит. */
export function ancestorJobIds(jobId: string): string[] {
  const incoming = new Map<string, string[]>();
  for (const edge of listTransitions()) {
    const list = incoming.get(edge.toJobId) ?? [];
    list.push(edge.fromJobId);
    incoming.set(edge.toJobId, list);
  }
  const found: string[] = [];
  const seen = new Set<string>([jobId]);
  const queue = [...(incoming.get(jobId) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    found.push(id);
    queue.push(...(incoming.get(id) ?? []));
  }
  return found;
}

function skillLevels(jobId: string) {
  const grouped = groupedProfile(jobId);
  const levels = new Map<string, { name: string; level: number | null }>();
  if (!grouped) return levels;
  for (const row of grouped.technical.concat(grouped.personal)) {
    levels.set(row.competency.id, { name: row.competency.name, level: row.skill.level });
  }
  return levels;
}

/**
 * Навыки предыдущих должностей, которых нет в разрыве.
 * Планка — уровень на текущей должности, если навык там есть, иначе максимум на предыдущих.
 */
export function previousCompetencies(sourceJobId: string, targetJobId: string): GapSnapshotItem[] {
  const gapIds = new Set(gapSnapshot(sourceJobId, targetJobId).map((item) => item.competencyId));
  const current = skillLevels(sourceJobId);
  const byId = new Map<string, { name: string; levels: number[] }>();
  for (const jobId of ancestorJobIds(sourceJobId)) {
    for (const [id, skill] of skillLevels(jobId)) {
      if (gapIds.has(id)) continue;
      const entry = byId.get(id) ?? { name: skill.name, levels: [] };
      if (skill.level != null) entry.levels.push(skill.level);
      entry.name = skill.name;
      byId.set(id, entry);
    }
  }
  const items: GapSnapshotItem[] = [];
  for (const [competencyId, entry] of byId) {
    const onCurrent = current.get(competencyId);
    const requiredLevel = onCurrent
      ? onCurrent.level
      : entry.levels.length > 0
        ? Math.max(...entry.levels)
        : null;
    items.push({ competencyId, competencyName: entry.name, requiredLevel });
  }
  items.sort((a, b) => a.competencyName.localeCompare(b.competencyName, "ru"));
  return items;
}
