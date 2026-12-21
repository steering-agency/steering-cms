import type { DateField } from "payload";

export const publishedAtField: DateField = {
  name: "publishedAt",
  type: "date",
  admin: {
    position: "sidebar",
    date: { pickerAppearance: "dayAndTime" },
    description: "Set automatically on first publish when empty.",
  },
  hooks: {
    beforeChange: [
      ({ value, siblingData }) => {
        if (
          !value &&
          (siblingData as { _status?: string })._status === "published"
        ) {
          return new Date().toISOString();
        }
        return value;
      },
    ],
  },
};
