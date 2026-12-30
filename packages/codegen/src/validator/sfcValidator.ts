import type { BindingMetadata } from 'vue/compiler-sfc';

import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc';

export interface SfcValidationResult {
  compiledScript?: string;
  compiledTemplate?: string;
  errors: string[];
  ok: boolean;
}

/**
 * 基于 `@vue/compiler-sfc`（经 `vue/compiler-sfc` 入口）的严格静态语法与编译门禁。
 * 仅供 Node / Vitest 自动化门禁调用，不从包主入口导出，确保绝不打入浏览器 bundle。
 */
export function validateVueSfc(
  sfcSource: string,
  filename = 'GeneratedPage.vue',
): SfcValidationResult {
  const errors: string[] = [];
  const parsed = parse(sfcSource, { filename });

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors) {
      errors.push(
        `[SFC parse] ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return { errors, ok: false };
  }

  const descriptor = parsed.descriptor;
  const id = filename.replaceAll(/[^A-Z0-9]/gi, '_');

  let compiledScript: string | undefined;
  let bindings: BindingMetadata | undefined;

  if (descriptor.script || descriptor.scriptSetup) {
    try {
      const scriptRes = compileScript(descriptor, {
        id,
        inlineTemplate: false,
      });
      compiledScript = scriptRes.content;
      bindings = scriptRes.bindings;
    } catch (error) {
      errors.push(
        `[SFC compileScript] ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let compiledTemplate: string | undefined;
  if (descriptor.template) {
    try {
      const tplRes = compileTemplate({
        compilerOptions: {
          bindingMetadata: bindings,
        },
        filename,
        id,
        source: descriptor.template.content,
      });
      compiledTemplate = tplRes.code;
      if (tplRes.errors.length > 0) {
        for (const err of tplRes.errors) {
          errors.push(
            `[SFC compileTemplate] ${typeof err === 'string' ? err : err.message}`,
          );
        }
      }
    } catch (error) {
      errors.push(
        `[SFC compileTemplate] ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    compiledScript,
    compiledTemplate,
    errors,
    ok: errors.length === 0,
  };
}
