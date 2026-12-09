export const SUGGESTION_KINDS = ["change", "competency", "assignment", "material", "other"] as const;

export const SUGGESTION_KIND_LABELS: Record<(typeof SUGGESTION_KINDS)[number], string> = {
  change: "Изменение",
  competency: "Новая компетенция",
  assignment: "Новое задание",
  material: "Новый материал",
  other: "Другое",
};
