import type { SkillDefinition } from '@aigen-designer/types';

import { FORM_VALIDATION_SKILL } from './formValidation';
import { FRONTEND_DESIGN_SKILL } from './frontendDesign';
import { MODAL_DETAIL_UI_SKILL } from './modalDetailUi';
import { PAGE_METHODS_VARS_SKILL } from './pageMethodsVars';
import { REACTIVE_LINKAGE_SKILL } from './reactiveLinkage';
import { TABLE_PAGINATION_SKILL } from './tablePagination';
import { UI_UX_PRO_MAX_SKILL } from './uiUxProMax';

export const BUILTIN_SKILLS: SkillDefinition[] = [
  FORM_VALIDATION_SKILL,
  TABLE_PAGINATION_SKILL,
  PAGE_METHODS_VARS_SKILL,
  REACTIVE_LINKAGE_SKILL,
  MODAL_DETAIL_UI_SKILL,
  FRONTEND_DESIGN_SKILL,
  UI_UX_PRO_MAX_SKILL,
];

export {
  FORM_VALIDATION_SKILL,
  FRONTEND_DESIGN_SKILL,
  MODAL_DETAIL_UI_SKILL,
  PAGE_METHODS_VARS_SKILL,
  REACTIVE_LINKAGE_SKILL,
  TABLE_PAGINATION_SKILL,
  UI_UX_PRO_MAX_SKILL,
};
