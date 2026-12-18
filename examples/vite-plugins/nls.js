import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import MagicString from 'magic-string';

const requireFromHere = createRequire(import.meta.url);
let monacoEsmLocalePaths;

/**
 * 收集 monaco-editor ESM 目录下真实存在的模块路径。
 * localize(path...) 的 path 由源文件路径生成，未对应的语言包分组永远不会被查询。
 */
function getMonacoEsmLocalePaths() {
  if (monacoEsmLocalePaths !== undefined) return monacoEsmLocalePaths;
  const paths = new Set();
  try {
    const nlsFile = requireFromHere.resolve('monaco-editor/esm/vs/nls.js');
    const esmRoot = path.resolve(path.dirname(nlsFile), '..');
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.name.endsWith('.js')) {
          const rel = path
            .relative(esmRoot, fullPath)
            .replaceAll('\\', '/')
            .replace(/\.js$/, '');
          paths.add(rel);
        }
      }
    };
    walk(esmRoot);
  } catch {
    monacoEsmLocalePaths = null;
    return null;
  }
  monacoEsmLocalePaths = paths;
  return paths;
}

/**
 * 裁掉不会被任何 monaco 模块引用的语言包分组，避免把整份 VS Code 语言包
 * （约 60 万字符）塞进浏览器 chunk；缺失分组只影响从未被调用的文案。
 */
function filterLocaleData(localeData) {
  const reachablePaths = getMonacoEsmLocalePaths();
  const contents = localeData?.contents;
  if (
    !reachablePaths ||
    !contents ||
    typeof contents !== 'object' ||
    Array.isArray(contents)
  ) {
    return localeData;
  }
  const filteredContents = {};
  for (const [key, value] of Object.entries(contents)) {
    if (reachablePaths.has(key)) {
      filteredContents[key] = value;
    }
  }
  return { ...localeData, contents: filteredContents };
}

// eslint-disable-next-line no-var, import/no-mutable-exports, vars-on-top
export var Languages;
(function (Languages) {
  Languages.bg = 'bg';
  Languages.cs = 'cs';
  Languages.de = 'de';
  Languages.en_gb = 'en-gb';
  Languages.es = 'es';
  Languages.fr = 'fr';
  Languages.hu = 'hu';
  Languages.id = 'id';
  Languages.it = 'it';
  Languages.ja = 'ja';
  Languages.ko = 'ko';
  Languages.nl = 'nl';
  Languages.pl = 'pl';
  Languages.ps = 'ps';
  Languages.pt_br = 'pt-br';
  Languages.ru = 'ru';
  Languages.tr = 'tr';
  Languages.uk = 'uk';
  Languages.zh_hans = 'zh-hans';
  Languages.zh_hant = 'zh-hant';
})(Languages || (Languages = {}));
/**
 * 在vite中dev模式下会使用esbuild对node_modules进行预编译，导致找不到映射表中的filepath，
 * 需要在预编译之前进行替换
 * @param options 替换语言包
 * @returns
 */
export function esbuildPluginMonacoEditorNls(options) {
  options = Object.assign({ locale: Languages.en_gb }, options);
  const CURRENT_LOCALE_DATA = getLocalizeMapping(
    options.locale,
    options.localeData,
  );
  return {
    name: 'esbuild-plugin-monaco-editor-nls',
    setup(build) {
      build.onLoad({ filter: /esm[/\\]vs[/\\]nls\.js/ }, async () => {
        return {
          contents: getLocalizeCode(CURRENT_LOCALE_DATA),
          loader: 'js',
        };
      });
      build.onLoad(
        { filter: /monaco-editor[/\\]esm[/\\]vs.+\.js/ },
        async (args) => {
          return {
            contents: transformLocalizeFuncCode(args.path, CURRENT_LOCALE_DATA),
            loader: 'js',
          };
        },
      );
    },
  };
}
/**
 * 使用了monaco-editor-nls的语言映射包，把原始localize(data, message)的方法，替换成了localize(path, data, defaultMessage)
 * vite build 模式下，使用rollup处理
 * @param options 替换语言包
 */
export default function monacoEditorNlsPlugin(options) {
  options = Object.assign({ locale: Languages.en_gb }, options);
  const CURRENT_LOCALE_DATA = getLocalizeMapping(
    options.locale,
    options.localeData,
  );
  return {
    enforce: 'pre',
    load(filepath) {
      if (/esm[/\\]vs[/\\]nls\.js/.test(filepath)) {
        return getLocalizeCode(CURRENT_LOCALE_DATA);
      }
    },
    name: 'rollup-plugin-monaco-editor-nls',
    transform(code, filepath) {
      if (
        /monaco-editor[/\\]esm[/\\]vs.+\.js/.test(filepath) &&
        !/esm[/\\]vs[/\\].*nls\.js/.test(filepath)
      ) {
        // eslint-disable-next-line regexp/no-unused-capturing-group
        const re = /monaco-editor[/\\]esm[/\\](.+)(?=\.js)/;
        if (re.test(filepath) && code.includes('localize(')) {
          // eslint-disable-next-line regexp/no-legacy-features
          let path = RegExp.$1;
          path = path.replaceAll('\\', '/');
          code = code.replaceAll('localize(', `localize('${path}', `);
          return {
            code,
            /** 使用magic-string 生成 source map */
            map: new MagicString(code).generateMap({
              hires: true,
              includeContent: true,
              source: filepath,
            }),
          };
        }
      }
    },
  };
}
/**
 * 替换调用方法接口参数，替换成相应语言包语言
 * @param filepath 路径
 * @param _CURRENT_LOCALE_DATA 替换规则
 */
function transformLocalizeFuncCode(filepath, _CURRENT_LOCALE_DATA) {
  let code = fs.readFileSync(filepath, 'utf8');
  // eslint-disable-next-line regexp/no-unused-capturing-group
  const re = /monaco-editor[/\\]esm[/\\](.+)(?=\.js)/;
  if (re.test(filepath)) {
    // eslint-disable-next-line regexp/no-legacy-features
    let path = RegExp.$1;
    path = path.replaceAll('\\', '/');
    // if (filepath.includes('contextmenu')) {
    //     console.log(filepath);
    //     console.log(JSON.parse(CURRENT_LOCALE_DATA)[path]);
    // }
    // console.log(path, JSON.parse(CURRENT_LOCALE_DATA)[path])
    code = code.replaceAll('localize(', `localize('${path}', `);
  }
  return code;
}
/**
 * 获取语言包
 * @param locale 语言
 * @param localeData
 * @returns
 */
function getLocalizeMapping(locale, localeData = undefined) {
  if (!localeData) {
    // eslint-disable-next-line unicorn/prefer-module
    const locale_data_path = path.join(__dirname, `./locale/${locale}.json`);
    localeData = JSON.parse(fs.readFileSync(locale_data_path, 'utf8'));
  }
  return JSON.stringify(filterLocaleData(localeData));
}
/**
 * 替换代码
 * @param CURRENT_LOCALE_DATA 语言包
 * @returns
 */
function getLocalizeCode(CURRENT_LOCALE_DATA) {
  return `
    /*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// eslint-disable-next-line local/code-import-patterns
import { getNLSLanguage, getNLSMessages } from './nls.messages.js';
// eslint-disable-next-line local/code-import-patterns
export { getNLSLanguage, getNLSMessages } from './nls.messages.js';
const isPseudo = getNLSLanguage() === 'pseudo' || (typeof document !== 'undefined' && document.location && document.location.hash.indexOf('pseudo=true') >= 0);
function _format(message, args) {
    let result;
    if (args.length === 0) {
        result = message;
    }
    else {
        result = message.replace(/\\{(\\d+)\\}/g, (match, rest) => {
            const index = rest[0];
            const arg = args[index];
            let result = match;
            if (typeof arg === 'string') {
                result = arg;
            }
            else if (typeof arg === 'number' || typeof arg === 'boolean' || arg === void 0 || arg === null) {
                result = String(arg);
            }
            return result;
        });
    }
    if (isPseudo) {
        // FF3B and FF3D is the Unicode zenkaku representation for [ and ]
        result = '\uFF3B' + result.replace(/[aouei]/g, '$&$&') + '\uFF3D';
    }
    return result;
}
/**
 * @skipMangle
 */
// export function localize(data /* | number when built */, message /* | null when built */, ...args) {
//     if (typeof data === 'number') {
//         return _format(lookupMessage(data, message), args);
//     }
//     return _format(message, args);
// }
// ------------------------invoke----------------------------------------
    const LOCALE_DATA = ${CURRENT_LOCALE_DATA} || {};
    export function localize(path, data, defaultMessage, ...args) {
        if (typeof data === 'number') {
            return _format(lookupMessage(data, message), args);
        }
        var key = typeof data === 'object' && data !== null ? data.key : data;
        var message = (LOCALE_DATA[path] || LOCALE_DATA?.contents?.[path] || {})[key];
        if (!message) {
            message = defaultMessage;
        }
        return _format(message, args);
    }
// ------------------------invoke----------------------------------------
/**
 * Only used when built: Looks up the message in the global NLS table.
 * This table is being made available as a global through bootstrapping
 * depending on the target context.
 */
function lookupMessage(index, fallback) {
    const message = getNLSMessages()?.[index];
    if (typeof message !== 'string') {
        if (typeof fallback === 'string') {
            return fallback;
        }
        throw new Error(\`!!! NLS MISSING: \${index} !!!\`);
    }
    return message;
}
/**
 * @skipMangle
 */
export function localize2(data /* | number when built */, originalMessage, ...args) {
    let message;
    if (typeof data === 'number') {
        message = lookupMessage(data, originalMessage);
    }
    else {
        message = originalMessage;
    }
    const value = _format(message, args);
    return {
        value,
        original: originalMessage === message ? value : _format(originalMessage, args)
    };
}
  
    `;
}
