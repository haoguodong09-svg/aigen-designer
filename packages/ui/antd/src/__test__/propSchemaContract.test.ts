/// <reference types="vite/client" />

import type { ComponentConfigModel } from '@aigen-designer/types';

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import { createPluginManager } from '@aigen-designer/manager';
import {
  Button,
  CheckboxGroup,
  DatePicker,
  Form,
  InputNumber,
  Modal,
  RadioGroup,
  Slider,
  Tag,
  Typography,
} from 'ant-design-vue';
import { describe, expect, it } from 'vitest';

import ButtonConfig from '../button';
import CheckboxConfig from '../checkbox';
import AntdDatePicker from '../date-picker/date-picker';
import FormConfig from '../form';
import { setupAntd } from '../index';
import InputNumberConfig from '../input-number';
import LinkConfig from '../link';
import AntdLink from '../link/link.vue';
import AntdModal from '../modal/modal.vue';
import RadioConfig from '../radio';
import SliderConfig from '../slider';
import TagConfig from '../tag';
import UploadFileConfig from '../upload-file';
import UploadImageConfig from '../upload-image';

/** 设计器层统一消费、不会直接下传给原生 Antd 组件的元属性 */
const DESIGNER_META_PROPS = new Set([
  'className',
  'defaultValue',
  'hidden',
  'labelLayout',
  'labelWidth',
  'readonly',
  'style',
]);

function extractComponentPropKeys(comp: unknown): Set<string> {
  const keys = new Set<string>();
  const raw = (comp as { props?: Record<string, unknown> | string[] })?.props;
  if (!raw) return keys;
  if (Array.isArray(raw)) {
    for (const k of raw) keys.add(k);
    return keys;
  }
  for (const k of Object.keys(raw)) keys.add(k);
  return keys;
}

function getTopLevelPropFields(config: ComponentConfigModel): string[] {
  return (config.config.attribute ?? [])
    .map((item) => item.field)
    .filter(
      (field): field is string =>
        typeof field === 'string' && field.startsWith('props.'),
    )
    .map((field) => field.slice('props.'.length).split('.')[0]!)
    .filter((key) => !DESIGNER_META_PROPS.has(key));
}

const allAntdConfigs = import.meta.glob('../**/index.ts', { eager: true });

describe('antd prop schema & config immutability contracts', () => {
  it('forbids mismatched control props across all Antd component configs', () => {
    const violations: string[] = [];
    for (const [path, mod] of Object.entries(allAntdConfigs)) {
      const cfg = (mod as { default?: ComponentConfigModel })?.default;
      const type = cfg?.defaultSchema?.type;
      if (!type) continue;
      for (const item of cfg.config?.attribute ?? []) {
        if (
          item.type === 'radio' &&
          (item.props?.allowClear || item.props?.clearable)
        ) {
          violations.push(`${path} (${type}) ${item.field}: radio clear prop`);
        }
        if (item.type === 'select' && item.props?.clearable) {
          violations.push(
            `${path} (${type}) ${item.field}: select clearable (EP prop)`,
          );
        }
        if (item.type === 'switch' && item.props?.allowClear) {
          violations.push(`${path} (${type}) ${item.field}: switch allowClear`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('strips string defaultValue before forwarding to Antd DatePicker', () => {
    const wrapper = mount(AntdDatePicker, {
      attrs: {
        defaultValue: '2026-12-22',
        valueFormat: 'YYYY-MM-DD',
      },
    });
    expect(wrapper.findComponent(DatePicker).props('defaultValue')).toBe(
      undefined,
    );
    wrapper.unmount();
  });

  it('only exposes valid props for audited Antd 4 components', () => {
    const pairs: Array<{
      component: unknown;
      config: ComponentConfigModel;
      extraAllowed?: string[];
      name: string;
    }> = [
      {
        component: InputNumber,
        config: InputNumberConfig,
        name: 'input-number',
      },
      { component: CheckboxGroup, config: CheckboxConfig, name: 'checkbox' },
      { component: RadioGroup, config: RadioConfig, name: 'radio' },
      { component: Slider, config: SliderConfig, name: 'slider' },
      { component: Tag, config: TagConfig, name: 'tag' },
      {
        component: Typography.Link,
        config: LinkConfig,
        // Typography.Link 透传原生 <a> 的 href / target 属性
        extraAllowed: ['href', 'target'],
        name: 'link',
      },
      { component: Button, config: ButtonConfig, name: 'button' },
      { component: Form, config: FormConfig, name: 'form' },
    ];

    for (const { component, config, extraAllowed = [], name } of pairs) {
      const validKeys = extractComponentPropKeys(component);
      for (const extra of extraAllowed) validKeys.add(extra);
      const invalidFields = getTopLevelPropFields(config).filter(
        (key) => !validKeys.has(key),
      );
      expect(
        invalidFields,
        `${name} contains invalid Antd props: ${invalidFields.join(', ')}`,
      ).toEqual([]);
    }
  });

  it('uses valid Antd 4 enum values for radio, form, button, link and slider rules', () => {
    const radioSize = RadioConfig.config.attribute?.find(
      (item) => item.field === 'props.size',
    );
    const radioSizeValues = (
      radioSize?.props?.options as Array<{ value: string }> | undefined
    )?.map((o) => o.value);
    expect(radioSizeValues).toContain('default');
    expect(radioSizeValues).not.toContain('middle');

    const formLayout = FormConfig.config.attribute?.find(
      (item) => item.field === 'props.layout',
    );
    expect(formLayout?.props?.allowClear).toBeUndefined();

    const formSize = FormConfig.config.attribute?.find(
      (item) => item.field === 'props.size',
    );
    expect(formSize?.defaultValue).toBe('middle');

    const formDisabled = FormConfig.config.attribute?.find(
      (item) => item.field === 'props.disabled',
    );
    expect(typeof formDisabled?.show).toBe('function');

    const buttonType = ButtonConfig.config.attribute?.find(
      (item) => item.field === 'props.type',
    );
    const buttonTypeValues = (
      buttonType?.props?.options as Array<{ value: string }> | undefined
    )?.map((o) => o.value);
    expect(buttonTypeValues).not.toContain('ghost');

    const buttonSize = ButtonConfig.config.attribute?.find(
      (item) => item.field === 'props.size',
    );
    const buttonSizeValues = (
      buttonSize?.props?.options as Array<{ value: string }> | undefined
    )?.map((o) => o.value);
    expect(buttonSizeValues).toContain('middle');
    expect(buttonSizeValues).not.toContain('default');

    const linkType = LinkConfig.config.attribute?.find(
      (item) => item.field === 'props.type',
    );
    expect(linkType?.defaultValue).toBeUndefined();
    const linkTypeValues = (
      linkType?.props?.options as Array<{ value: string }> | undefined
    )?.map((o) => o.value);
    expect(linkTypeValues).toEqual([
      'secondary',
      'success',
      'warning',
      'danger',
    ]);

    const sliderRules =
      SliderConfig.config.attribute?.filter((item) => item.field === 'rules') ??
      [];
    expect(sliderRules).toHaveLength(2);
    const singleRule = sliderRules.find(
      (item) => item.props?.ruleType === 'number',
    );
    const rangeRule = sliderRules.find(
      (item) => item.props?.ruleType === 'array',
    );
    expect(singleRule && rangeRule).toBeTruthy();
    expect(
      (singleRule?.show as (p: unknown) => boolean)({
        values: { props: { range: false } },
      }),
    ).toBe(true);
    expect(
      (singleRule?.show as (p: unknown) => boolean)({
        values: { props: { range: true } },
      }),
    ).toBe(false);
    expect(
      (rangeRule?.show as (p: unknown) => boolean)({
        values: { props: { range: true } },
      }),
    ).toBe(true);
  });

  it('filters invalid legacy link type values before passing to Typography.Link', () => {
    const legacyWrapper = mount(AntdLink, {
      props: {
        componentSchema: {
          label: '旧链接',
          props: {
            href: 'https://example.com',
            type: 'primary',
          },
          type: 'link',
        },
      },
    });
    const legacyAnchor = legacyWrapper.find('a');
    expect(legacyAnchor.exists()).toBe(true);
    expect(legacyAnchor.attributes('href')).toBe('https://example.com');
    expect(legacyAnchor.classes()).not.toContain('ant-typography-primary');
    legacyWrapper.unmount();

    const validWrapper = mount(AntdLink, {
      props: {
        componentSchema: {
          label: '危险链接',
          props: {
            href: 'https://example.com',
            type: 'danger',
          },
          type: 'link',
        },
      },
    });
    const validAnchor = validWrapper.find('a');
    expect(validAnchor.exists()).toBe(true);
    expect(validAnchor.classes()).toContain('ant-typography-danger');
    validWrapper.unmount();
  });

  it('passes valid bodyStyle prop declared by ant-design-vue 4.2.x Modal (not React-only styles)', () => {
    const modalPropKeys = extractComponentPropKeys(Modal);
    expect(modalPropKeys.has('bodyStyle')).toBe(true);
    expect(modalPropKeys.has('styles')).toBe(false);

    const wrapper = mount(AntdModal, {
      props: {
        componentSchema: {
          children: [],
          props: { title: '测试弹窗' },
          type: 'modal',
        },
        defaultOpen: true,
      },
    });
    const innerModal = wrapper.findComponent(Modal);
    expect(innerModal.exists()).toBe(true);
    expect(innerModal.props('bodyStyle')).toEqual({
      height: 'calc(100vh - 108px)',
      padding: 0,
    });
    wrapper.unmount();
  });

  it('keeps upload module singletons immutable and binds props.action show() per PluginManager instance', async () => {
    const pmA = createPluginManager();
    const pmB = createPluginManager();
    setupAntd(pmA, { uploadFile: '/a-file', uploadImage: '/a-img' });
    setupAntd(pmB, { uploadFile: '/b-file', uploadImage: '/b-img' });

    // 模块单例不得被 setupAntd 原地修改
    expect(UploadFileConfig.defaultSchema.props.action).toBe(
      '/api/common/upload',
    );
    expect(UploadImageConfig.defaultSchema.props.action).toBe(
      '/api/common/upload',
    );
    expect(
      UploadFileConfig.config.attribute?.find(
        (item) => item.field === 'props.action',
      )?.show,
    ).toBeUndefined();
    expect(
      UploadImageConfig.config.attribute?.find(
        (item) => item.field === 'props.action',
      )?.show,
    ).toBeUndefined();

    // 各实例注册的配置彼此隔离
    const fileA = pmA.component.getConfigByType('upload-file');
    const fileB = pmB.component.getConfigByType('upload-file');
    const imgA = pmA.component.getConfigByType('upload-image');
    const imgB = pmB.component.getConfigByType('upload-image');
    expect(fileA?.defaultSchema.props.action).toBe('/a-file');
    expect(fileB?.defaultSchema.props.action).toBe('/b-file');
    expect(imgA?.defaultSchema.props.action).toBe('/a-img');
    expect(imgB?.defaultSchema.props.action).toBe('/b-img');

    const showFileA = fileA?.config.attribute?.find(
      (item) => item.field === 'props.action',
    )?.show as (p: never) => boolean;
    const showFileB = fileB?.config.attribute?.find(
      (item) => item.field === 'props.action',
    )?.show as (p: never) => boolean;
    const dummyParams = { values: {} } as never;

    expect(showFileA(dummyParams)).toBe(true);
    expect(showFileB(dummyParams)).toBe(true);

    // 仅修改 pmA.global.uploadFile，不应影响 pmB 或模块单例
    pmA.global.uploadFile = '/global-a-file';
    await nextTick();
    expect(showFileA(dummyParams)).toBe(false);
    expect(showFileB(dummyParams)).toBe(true);

    // 清空后必须可逆恢复
    pmA.global.uploadFile = undefined;
    await nextTick();
    expect(showFileA(dummyParams)).toBe(true);
  });
});
