"use client";

import { useRef, useState } from "react";
import { submitSuggestion } from "@/app/suggestion-actions";
import { ActionForm } from "@/components/ActionForm";
import { SUGGESTION_KINDS, SUGGESTION_KIND_LABELS } from "@/lib/suggestions";

function SuggestionFields({ pagePath, close }: { pagePath: string; close: () => void }) {
  const [feature, setFeature] = useState("");
  const [kind, setKind] = useState("");
  const [body, setBody] = useState("");
  const [sent, setSent] = useState(false);

  if (sent) {
    return (
      <div className="space-y-4">
        <p role="status">Предложение отправлено</p>
        <button type="button" className="btn-primary" onClick={close}>Закрыть</button>
      </div>
    );
  }

  return (
    <ActionForm action={submitSuggestion} onSuccess={() => setSent(true)} className="space-y-4">
      <label className="lbl">
        Адрес страницы
        <input className="field" name="pagePath" value={pagePath} readOnly />
      </label>
      <label className="lbl">
        Функциональность
        <input className="field" name="feature" required value={feature} onChange={(event) => setFeature(event.target.value)} />
      </label>
      <div>
        <label className="lbl" htmlFor="suggestion-kind">Вид</label>
        <select className="field" id="suggestion-kind" name="kind" required value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">Выберите вид</option>
          {SUGGESTION_KINDS.map((value) => <option key={value} value={value}>{SUGGESTION_KIND_LABELS[value]}</option>)}
        </select>
      </div>
      <label className="lbl">
        Текст предложения
        <textarea className="field" name="body" rows={5} required value={body} onChange={(event) => setBody(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary">Отправить</button>
        <button type="button" className="btn-ghost" onClick={close}>Отмена</button>
      </div>
    </ActionForm>
  );
}

export function SuggestionDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pagePath, setPagePath] = useState("");

  function open() {
    const { pathname, search, hash } = window.location;
    setPagePath(pathname + search + hash);
    dialog.current?.showModal();
  }

  return (
    <>
      <button type="button" className="nav-link" onClick={open}>Предложить улучшение</button>
      <dialog ref={dialog} aria-labelledby="suggestion-title" className="suggestion-dialog panel panel-pad" onClose={() => setPagePath("")}>
        <h2 id="suggestion-title" className="page-title mb-4">Предложение</h2>
        {pagePath ? <SuggestionFields pagePath={pagePath} close={() => dialog.current?.close()} /> : null}
      </dialog>
    </>
  );
}
