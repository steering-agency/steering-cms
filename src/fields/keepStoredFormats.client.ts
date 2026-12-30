"use client";

import { createClientFeature } from "@payloadcms/richtext-lexical/client";
import {
  COMMAND_PRIORITY_CRITICAL,
  FORMAT_TEXT_COMMAND,
  TEXT_TYPE_TO_FORMAT,
  type TextFormatType,
} from "@payloadcms/richtext-lexical/lexical";
import { useLexicalComposerContext } from "@payloadcms/richtext-lexical/lexical/react/LexicalComposerContext";
import { useEffect } from "react";

/** Every text format the restricted editor does not offer. */
const OTHER_FORMATS: TextFormatType[] = (
  Object.keys(TEXT_TYPE_TO_FORMAT) as TextFormatType[]
).filter((format) => format !== "bold" && format !== "italic");

/** No shortcut applies one of them. */
function RefuseOtherFormats() {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        FORMAT_TEXT_COMMAND,
        (format: TextFormatType) => OTHER_FORMATS.includes(format),
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor],
  );
  return null;
}

/**
 * The editor removes every format that no feature declares, from the whole
 * body, as soon as any of it is edited. Declaring them keeps what a document
 * already holds; the server decides what a save may add.
 */
export const KeepStoredFormatsFeatureClient = createClientFeature({
  enableFormats: OTHER_FORMATS,
  plugins: [{ Component: RefuseOtherFormats, position: "normal" }],
});
