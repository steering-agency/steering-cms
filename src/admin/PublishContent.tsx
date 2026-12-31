"use client";

import {
  FormSubmit,
  useConfig,
  useDocumentInfo,
  useForm,
  useFormModified,
  useFormProcessing,
  useLocale,
  useTranslation,
} from "@payloadcms/ui";

export function PublishContent() {
  const {
    config: { routes },
  } = useConfig();
  const { submit } = useForm();
  const modified = useFormModified();
  const processing = useFormProcessing();
  const locale = useLocale();
  const { t } = useTranslation();
  const {
    collectionSlug,
    id,
    hasPublishPermission,
    hasPublishedDoc,
    uploadStatus,
    unpublishedVersionCount,
    setUnpublishedVersionCount,
    setHasPublishedDoc,
    setMostRecentVersionIsAutosaved,
  } = useDocumentInfo();
  if (!hasPublishPermission || !collectionSlug) return null;

  const query = new URLSearchParams({ depth: "0", locale: locale.code });
  const path = `${routes.api}/${collectionSlug}${id == null ? "" : `/${id}`}`;
  const disabled =
    processing ||
    uploadStatus === "uploading" ||
    (!modified && unpublishedVersionCount === 0 && hasPublishedDoc);
  return (
    <FormSubmit
      buttonId="action-save"
      disabled={disabled}
      onClick={async () => {
        const result = await submit({
          action: `${path}?${query}`,
          overrides: { _status: "published" },
        });
        if (result) {
          setUnpublishedVersionCount(0);
          setMostRecentVersionIsAutosaved(false);
          setHasPublishedDoc(true);
        }
      }}
    >
      {t("version:publishChanges")}
    </FormSubmit>
  );
}
