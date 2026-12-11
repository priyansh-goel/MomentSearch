import companies from "./company-workspaces.json";
export { companies };
export type Company = (typeof companies)[number];
export const companyForPreset = (preset?: string | null) =>
  companies.find((c) => c.preset === preset);
