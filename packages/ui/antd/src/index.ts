import type { PluginManager } from '@aigen-designer/manager';
import type { ComponentConfigModel, SetupConfig } from '@aigen-designer/types';

// 注册ant-design-vue ui
import { pluginManager as pManager } from '@aigen-designer/manager';
import { Modal as AntdModal, message } from 'ant-design-vue';

import { ANTD_COMPONENT_AI_METADATA } from './aiMetadata';
// Phase 1 新增组件
import Alert from './alert';
import Badge from './badge';
import Breadcrumb from './breadcrumb';
import Button from './button';
import Card from './card';
import Cascader from './cascader';
import Checkbox from './checkbox';
import Col from './col';
import Collapse from './collapse';
import CollapseItem from './collapse-item';
import colorPicker from './color-picker';
import DatePicker from './date-picker';
import Descriptions from './descriptions';
import Divider from './divider';
import Empty from './empty';
import Form from './form';
import FormItem from './form-item';
import Input from './input';
import InputNumber from './input-number';
import Link from './link';
import Modal from './modal';
import Pagination from './pagination';
import Progress from './progress';
import Radio from './radio';
import Rate from './rate';
import Row from './row';
import Select from './select';
import Slider from './slider';
import Space from './space';
import Statistic from './statistic';
import Steps from './steps';
import Switch from './switch';
import TabsPane from './tab-pane';
import Table from './table';
import Tabs from './tabs';
import Tag from './tag';
import Textarea from './textarea';
import TimePicker from './time-picker';
import Tree from './tree';
import TreeSelect from './tree-select';
import TreeTable from './tree-table';
import UploadFile from './upload-file';
import UploadImage from './upload-image';

// 引入样式
import './index.less';

/**
 * 为单次 setupAntd 调用派生不可变组件配置：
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

export function setupAntd(
  pluginManager: PluginManager = pManager,
  config: SetupConfig = {},
): void {
  // modal 相关样式已按类名 scoped 注入到 index.less，不再向 document.head 全局追加
  // Form 禁用项显隐已由 form/index.ts 通过声明式 show() 按 Antd 主版本控制

  // 加载组件
  pluginManager.component.add(
    'Collapse',
    async () => (await import('ant-design-vue')).Collapse,
  );
  pluginManager.component.add(
    'CollapseItem',
    async () => (await import('ant-design-vue')).CollapsePanel,
  );

  pluginManager.component.add(
    'aigenTable',
    async () => (await import('ant-design-vue')).Table,
  );

  const componentArray = [
    Form,
    FormItem,
    Input,
    Textarea,
    InputNumber,
    Radio,
    Checkbox,
    Select,
    Slider,
    TimePicker,
    DatePicker,
    Cascader,
    Switch,
    UploadImage,
    UploadFile,
    colorPicker,
    Button,
    Card,
    Row,
    Col,
    Modal,
    Tabs,
    TabsPane,
    // Phase 1 新增组件
    Alert,
    Divider,
    Link,
    Pagination,
    Table,
    Tag,
    TreeTable,
    // 高频常用组件补充
    Badge,
    Breadcrumb,
    Collapse,
    CollapseItem,
    Descriptions,
    Empty,
    Progress,
    Rate,
    Space,
    Statistic,
    Steps,
    Tree,
    TreeSelect,
  ];

  componentArray.forEach((item) => {
    const aiMeta = ANTD_COMPONENT_AI_METADATA[item.defaultSchema.type];
    const resolvedConfig = prepareComponentConfig(
      item,
      aiMeta,
      pluginManager,
      config,
    );
    pluginManager.component.register(resolvedConfig);
    pluginManager.component.addBaseComponentType(item.defaultSchema.type);
  });

  // Phase 1：扩展组件分组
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
    error: message.error,
    info: message.info,
    success: message.success,
    warning: message.warning,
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
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (result: boolean) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      AntdModal.confirm({
        cancelText: options.cancelText ?? '取消',
        content: options.content ?? '',
        okText: options.okText ?? '确定',
        okType: options.danger ? 'danger' : 'primary',
        onCancel: () => done(false),
        onOk: () => done(true),
        title: options.title ?? '提示',
      });
    });
  };

  // 记录当前画布使用的 UI 组件库标识（供出码等扩展能力自动识别）
  pluginManager.global.uiLibrary = 'antd';

  // ui初始化完成。
  pluginManager.designer.setInitialized(true);
}
