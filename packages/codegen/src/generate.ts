import type {
  CodegenOptions,
  CodegenPlugin,
  CodegenResult,
  PageSchema,
} from '@aigen-designer/types';

import { CodeGenerator } from './core/codeGenerator';
import { createFormatCodePlugin } from './plugins/formatCodePlugin';
import { createGenDependenciesPlugin } from './plugins/genDependenciesPlugin';
import { createGenPagePlugin } from './plugins/genPagePlugin';
import { createGenProjectTemplatePlugin } from './plugins/genProjectTemplatePlugin';

export interface GenerateCodeOptions extends CodegenOptions {
  /** 追加自定义三阶段插件 */
  plugins?: CodegenPlugin[];
}

/**
 * 创建内置标准四插件流水线（页面生成 -> 工程模板 -> 按需依赖扫描 -> Prettier v3 异步格式化）
 */
export function createDefaultCodeGenerator(
  extraPlugins: CodegenPlugin[] = [],
): CodeGenerator {
  return new CodeGenerator([
    createGenPagePlugin(),
    createGenProjectTemplatePlugin(),
    createGenDependenciesPlugin(),
    createFormatCodePlugin(),
    ...extraPlugins,
  ]);
}

/**
 * 统一出码入口（同时支持 mode: 'sfc' 与 mode: 'project'）
 */
export async function generateCode(
  schema: PageSchema,
  options: GenerateCodeOptions = {},
): Promise<CodegenResult> {
  const { plugins = [], ...restOptions } = options;
  const generator = createDefaultCodeGenerator(plugins);
  return await generator.generate(schema, restOptions);
}

/**
 * 快捷生成单页纯净 Vue 3 SFC（零 @aigen-designer 运行时依赖）
 */
export async function generatePageSfc(
  schema: PageSchema,
  options: Omit<GenerateCodeOptions, 'mode'> = {},
): Promise<CodegenResult & { sfcContent: string }> {
  const result = await generateCode(schema, { ...options, mode: 'sfc' });
  const entry =
    result.files.find((f) => f.fileName === result.entryFile) ??
    result.files[0];
  return {
    ...result,
    sfcContent: entry?.fileContent ?? '',
  };
}

/**
 * 快捷生成完整可运行的 Vite + Vue 3 工程虚拟文件集
 */
export async function generateProject(
  schema: PageSchema,
  options: Omit<GenerateCodeOptions, 'mode'> = {},
): Promise<CodegenResult> {
  return await generateCode(schema, { ...options, mode: 'project' });
}
