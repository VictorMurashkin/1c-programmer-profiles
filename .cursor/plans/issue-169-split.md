# 169 · строка ИПР по компетенции без задания и без теста

Ветка `issue-169-competency-row` от `origin/main` (`ea8754d`). Схема меняется одной колонкой
`idp_items.kind` (`assignment` | `competency`), старые строки не переписываются.

| # | Блок | Исполнитель | Проверка |
|---|---|---|---|
| 1 | `src/db/schema.ts` + `src/db/migrate.ts`: колонка `kind`, признак пересборки по `assignment_name`, заполнение `scripts/upgrade-base.ts` | родитель | `npm run check:schema`, `npm run check:indexes` |
| 2 | `addIdpItemAction` и `updateIdpItemAction`: ветка строки по компетенции, справочник не трогается | родитель | `e2e/staff-idp-competency-row.spec.ts` |
| 3 | `AddIdpItemForm` (вид строки) и `IdpItemEdit`/`IdpBlock` (ячейки строки, компактная группа) | родитель | критерии 1 и 5 |
| 4 | `CONTEXT.md`, ADR 0006, новый ADR 0012, `docs/engineering-decisions.md` | родитель | чтение документов |
| 5 | Спека приёмки | родитель | `e2e/staff-idp-competency-row.spec.ts` |
| 6 | `npm run verify` | родитель | таблица pull request |

Причина без субагентов: правки блоков 1–3 связаны одним контрактом (`kind` в строке, форма и
карточка читают его же), а спека блока 5 завязана на разметку блока 3 — разводить их по разным
исполнителям пришлось бы через пересказ одного и того же контракта. Родитель сделал все блоки.
