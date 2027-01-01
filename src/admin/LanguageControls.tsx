"use client";

import {
  Button,
  useAuth,
  useConfig,
  useDocumentInfo,
  useForm,
  useFormModified,
  useFormProcessing,
  useLocale,
  useTranslation,
} from "@payloadcms/ui";
import { useEffect, useState } from "react";

type LanguageState = {
  fingerprint: string;
  complete: boolean;
  approved: boolean;
  approvedBy: number | string | null;
  approvedAt: string | null;
  missing: { path: string; message: string }[];
};

const wording = {
  en: {
    approved: "Persian approved",
    complete: "Persian needs approval",
    incomplete: "Persian needs more information",
    approve: "Approve Persian",
    revert: "Return Persian to the live version",
    confirm: "Save and approve Persian",
    error: "The language action could not be completed.",
    load: "Could not read the Persian approval.",
  },
  fa: {
    approved: "فارسی تأیید شده است",
    complete: "فارسی نیاز به تأیید دارد",
    incomplete: "اطلاعات فارسی ناقص است",
    approve: "تأیید فارسی",
    revert: "بازگرداندن فارسی به نسخهٔ منتشرشده",
    confirm: "ذخیره و تأیید فارسی",
    error: "انجام عملیات زبان ممکن نشد.",
    load: "خواندن وضعیت تأیید فارسی ممکن نشد.",
  },
};

export function LanguageControls() {
  const {
    config: { routes },
  } = useConfig();
  const { collectionSlug, id, hasPublishedDoc, uploadStatus } =
    useDocumentInfo();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { code } = useLocale();
  const { submit } = useForm();
  const modified = useFormModified();
  const processing = useFormProcessing();
  const words = i18n.language === "fa" ? wording.fa : wording.en;
  const [value, setValue] = useState<LanguageState>();
  const [author, setAuthor] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const write = user?.role === "super-admin" || user?.role === "site-admin";
  const immediate =
    collectionSlug === "media" || collectionSlug === "categories";
  const path = collectionSlug
    ? `${routes.api}/${collectionSlug}${id == null ? "" : `/${id}`}`
    : null;

  useEffect(() => {
    if (!path || id == null || modified) return;
    const control = new AbortController();
    async function load() {
      try {
        const response = await fetch(`${path}/language-state?locale=fa`, {
          signal: control.signal,
        });
        if (!response.ok) throw new Error(words.load);
        const state = (await response.json()) as LanguageState;
        setValue(state);
        if (state.approvedBy != null) {
          const author = await fetch(
            `${routes.api}/users/${state.approvedBy}?depth=0`,
            { signal: control.signal },
          );
          if (author.ok) {
            const user = (await author.json()) as {
              name?: string;
              email?: string;
            };
            setAuthor(user.name ?? user.email);
          }
        }
      } catch {
        if (!control.signal.aborted) setError(words.load);
      }
    }
    void load();
    return () => control.abort();
  }, [id, modified, path, routes.api, words.load]);

  if (!path || (!value && !error && !(write && immediate))) return null;

  async function action(name: "approve-language" | "revert-language") {
    setSaving(true);
    setError(undefined);
    try {
      const response = await fetch(`${path}/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "fa", fingerprint: value?.fingerprint }),
      });
      if (!response.ok) {
        setError(words.error);
        return;
      }
      window.location.reload();
    } catch {
      setError(words.error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="language-controls">
      {value && (
        <div role="status">
          {value.approved
            ? words.approved
            : value.complete
              ? words.complete
              : words.incomplete}
          {value.approved && value.approvedAt && (
            <span>{` · ${author ?? value.approvedBy ?? ""} · ${new Date(value.approvedAt).toLocaleString(i18n.language)}`}</span>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {write && id != null && value && (
        <Button
          type="button"
          buttonStyle="secondary"
          size="small"
          disabled={modified || saving || !value.complete || value.approved}
          onClick={() => void action("approve-language")}
        >
          {words.approve}
        </Button>
      )}
      {write && !immediate && hasPublishedDoc && value && (
        <Button
          type="button"
          buttonStyle="secondary"
          size="small"
          disabled={modified || saving}
          onClick={() => void action("revert-language")}
        >
          {words.revert}
        </Button>
      )}
      {write && immediate && code === "fa" && (
        <Button
          type="button"
          buttonStyle="secondary"
          size="small"
          disabled={
            processing ||
            uploadStatus === "uploading" ||
            (!modified && id != null)
          }
          onClick={() =>
            void submit({
              action: `${path}?locale=fa&depth=0`,
              overrides: { confirmLanguages: ["fa"] },
            })
          }
        >
          {words.confirm}
        </Button>
      )}
    </div>
  );
}
