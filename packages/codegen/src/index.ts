export { ANTD_COMPONENT_TYPES, createAntdAdapters } from './adapters/antd';
export { BUILTIN_ADAPTERS, BUILTIN_COMPONENT_TYPES } from './adapters/builtin';
export { buildColorPickerComponent } from './adapters/components/colorPickerTemplate';
export { buildUploadFieldComponent } from './adapters/components/uploadFieldTemplate';
export {
  createElementPlusAdapters,
  ELEMENT_PLUS_NATIVE_TYPES,
} from './adapters/elementPlus';
export { createAdapterRegistry } from './adapters/registry';
export {
  compileAigenReadyHooks,
  compileEventActions,
} from './compilers/actionPipelineCompiler';
export {
  compileConditionGroup,
  emitConditionHelpers,
} from './compilers/conditionCompiler';
export {
  compileBoundExpression,
  compileDeepValueToExpression,
  emitFormulaHelpers,
} from './compilers/expressionCompiler';
export {
  analyzeDeabstraction,
  type DeabstractionAnalysis,
  desugarMethodToNative,
} from './compilers/methodDesugarer';
export { compileReactiveRules } from './compilers/reactiveRulesCompiler';
export {
  assemblePageSfc,
  type AssembleSfcOptions,
  type AssembleSfcResult,
} from './compilers/sfcAssembler';
export {
  compileClassAttr,
  compilePageStyleBlock,
  compileStyleAttr,
} from './compilers/styleCompiler';
export {
  analyzeTemplateExpression,
  collectRepeatedConditions,
  extractTemplateTernaryCondition,
  hoistDynamicObjectProp,
  hoistTemplateExpression,
  type HoistTemplateExpressionOptions,
  type TemplateExpressionAnalysis,
} from './compilers/templateExpressionHoister';
export {
  buildInlineUsePageContext,
  buildUsePageContextModule,
} from './compilers/usePageContextTemplate';
export {
  compileFormsVarsAndMethods,
  emitNodeFacadeRegistrations,
  sortVarEntriesTopologically,
} from './compilers/varsAndMethodsCompiler';
export { CodeGenerator, detectTargetUi } from './core/codeGenerator';
export {
  type FormScopeIR,
  type NodeMetaIR,
  type NormalizedPageIR,
  normalizePageSchemaToIR,
} from './core/irNormalizer';
export {
  buildMemberAccess,
  buildOptionalMemberAccess,
  escapeAttr,
  escapeTemplateText,
  sanitizeIdentifier,
  toCamelCase,
  toJsLiteral,
  toKebabCase,
  toPascalCase,
  UniqueNameAllocator,
} from './core/naming';
export { SfcBuildContext } from './core/sfcBuildContext';
export {
  buildVirtualFileTree,
  createVirtualFile,
  getFullVirtualFilePath,
  inferLanguageFromFileName,
  normalizeVirtualPath,
  VirtualFileSystem,
  type VirtualTreeNode,
} from './core/virtualFs';
export {
  exportVirtualFiles,
  type FileSystemDirectoryHandleLike,
  type FileSystemFileHandleLike,
  type FileSystemWritableLike,
  supportsFileSystemAccess,
  type WriteFilesResult,
  writeFilesToDirectory,
} from './fs/writer';
export {
  buildZipUint8Array,
  computeCrc32,
  createZipBlob,
  downloadSingleFile,
  downloadZipFiles,
} from './fs/zip';
export {
  createDefaultCodeGenerator,
  generateCode,
  type GenerateCodeOptions,
  generatePageSfc,
  generateProject,
} from './generate';
export { createFormatCodePlugin } from './plugins/formatCodePlugin';
export { createGenDependenciesPlugin } from './plugins/genDependenciesPlugin';
export { createGenPagePlugin } from './plugins/genPagePlugin';
export { createGenProjectTemplatePlugin } from './plugins/genProjectTemplatePlugin';
export {
  CODEGEN_HEADER_ACTION_ID,
  CODEGEN_MODAL_OVERLAY_ID,
  setupCodegen,
} from './setupCodegen';
export {
  getInstalledCodegenOptions,
  setInstalledCodegenOptions,
  type SetupCodegenOptions,
  useCodegenModalState,
} from './ui/runtime';
