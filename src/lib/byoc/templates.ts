import type { BYOCModuleInput } from "./types";

export interface BYOCTemplate extends BYOCModuleInput {
  id: string;
  categoryLabel: string;
}

export const BYOC_DOMAIN_TEMPLATES: readonly BYOCTemplate[] = [];
