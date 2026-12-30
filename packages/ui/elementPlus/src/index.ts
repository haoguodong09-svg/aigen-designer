import type { PluginManager } from '@aigen-designer/manager';
import type { ComponentConfigModel, SetupConfig } from '@aigen-designer/types';

// 注册element-plus ui
import { pluginManager as pManager } from '@aigen-designer/manager';
import {
  ElCollapse,
  ElCollapseItem,
  ElFormItem,
  ElMessage,
  ElMessageBox,
} from 'element-plus';

import { ELEMENT_PLUS_COMPONENT_AI_METADATA } from './aiMetadata';
import Button from './button';
import Card from './card';
import Cascader from './cascader';
import Checkbox from './checkbox';
import Col from './col';
import Collapse from './collapse';
import CollapseItem from './collapse-item';
import ColorPicker from './color-picker';
import DatePicker from './date-picker';
import Form from './form';
import FormItem from './formItem';
import Input from './input';
import InputNumber from './input-number';
import Modal from './modal';
import Radio from './radio';
import Row from './row';
import Select from './select';
import Slider from './slider';
import Statistic from './statistic';
import Switch from './switch';
import TabsPane from './tab-pane';
import Table from './table';
import Tabs from './tabs';
import Textarea from './textarea';
import TimePicker from './time-picker';
import TreeTable from './tree-table';
import UploadFile from './upload-file';
import UploadImage from './upload-image';

// 引入样式
import './index.less';

/**
 * 为单次 setupElementPlus 调用派生不可变组件配置：
 * - 不原地修改模块单例（ai、defaultSchema.props.action、config.attribute）
 * - 将上传组件的 props.action show() 绑定到当前传入的 pluginManager 实例
 */
function prepareComponentConfig(
  item: ComponentConfigModel,
  aiMeta: ComponentConfigModel['ai'] | undefined,
  pluginManager: PluginManager,
  config: SetupConfig,
): ComponentConfigModel {
  const type = item.defaultSchema.type;
  const uploadOverride =
    type === 'upload-image'
      ? { action: config.uploadImage, globalKey: 'uploadImage' as const }
      : type === 'upload-file'
        ? { action: config.uploadFile, globalKey: 'uploadFile' as const }
        : null;

  const shouldAttachAi = Boolean(aiMeta && !item.ai);
  if (!shouldAttachAi && !uploadOverride) {
    return item;
  }

  return {
    ...item,
    ...(shouldAttachAi ? { ai: aiMeta } : {}),
    ...(uploadOverride
      ? {
          config: {
            ...item.config,
            attribute: item.config.attribute?.map((attr) =>
              attr.field === 'props.action'
                ? {
                    ...attr,
                    show: () => !pluginManager.global[uploadOverride.globalKey],
                  }
                : attr,
            ),
          },
          defaultSchema: {
            ...item.defaultSchema,
            props: {
              ...item.defaultSchema.props,
              ...(uploadOverride.action
                ? { action: uploadOverride.action }
                : {}),
            },
          },
        }
      : {}),
  };
}

export function setupElementPlus(
  pluginManager: PluginManager = pManager,
  config: SetupConfig = {},
): void {
  pluginManager.component.add('FormItem', ElFormItem);
  pluginManager.component.add('Collapse', ElCollapse);
  pluginManager.component.add('CollapseItem', ElCollapseItem);

  const componentArray = [
    Form,
    FormItem,
    Input,
    Textarea,
    InputNumber,
    Radio,
    Checkbox,
    DatePicker,
    Select,
    TimePicker,
    Switch,
    ColorPicker,
    Cascader,
    Slider,
    UploadFile,
    UploadImage,
    Button,
    Card,
    Row,
    Col,
    Collapse,
    CollapseItem,
    Modal,
    Tabs,
    TabsPane,
    Statistic,
    Table,
    TreeTable,
  ];

  componentArray.forEach((item) => {
    const aiMeta = ELEMENT_PLUS_COMPONENT_AI_METADATA[item.defaultSchema.type];
    const resolvedConfig = prepareComponentConfig(
      item,
      aiMeta,
      pluginManager,
      config,
    );
    pluginManager.component.register(resolvedConfig);
    pluginManager.component.addBaseComponentType(item.defaultSchema.type);
  });

  // 扩展组件分组顺序（与 Antd 适配器保持一致）
  pluginManager.component.setSortedGroups([
    '基础元素',
    '表单',
    '布局',
    '数据展示',
    '反馈',
    '导航',
    '高级',
    '其他',
  ]);

  // 注册全局提示函数
  pluginManager.global.$message = {
    error: ElMessage.error,
    info: ElMessage.info,
    success: ElMessage.success,
    warning: ElMessage.warning,
  };

  // 注册全局确认弹窗（返回 Promise<boolean>）
  pluginManager.global.$confirm = (
    opts:
      | string
      | {
          cancelText?: string;
          content?: string;
          danger?: boolean;
          okText?: string;
          title?: string;
        },
  ): Promise<boolean> => {
    const options = typeof opts === 'string' ? { content: opts } : (opts ?? {});
    return ElMessageBox.confirm(
      options.content ?? '',
      options.title ?? '提示',
      {
        cancelButtonText: options.cancelText ?? '取消',
        confirmButtonText: options.okText ?? '确定',
        type: options.danger ? 'warning' : 'info',
      },
    )
      .then(() => true)
      .catch(() => false);
  };

  // 记录当前画布使用的 UI 组件库标识（供出码等扩展能力自动识别）
  pluginManager.global.uiLibrary = 'element-plus';

  // ui初始化完成。
  pluginManager.designer.setInitialized(true);
}

/**
 * 设置element GlobalConfig
 */
export function provideGlobalConfig(args: any) {
  import('element-plus').then(({ provideGlobalConfig }) => {
    provideGlobalConfig(args);
  });
}
