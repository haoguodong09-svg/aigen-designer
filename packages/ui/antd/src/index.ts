import type { PluginManager } from '@aigen-designer/manager';
import type { SetupConfig } from '@aigen-designer/types';

import { watchEffect } from 'vue';

// 注册ant-design-vue ui
import { pluginManager as pManager } from '@aigen-designer/manager';
import { message, version } from 'ant-design-vue';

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

export function setupAntd(
  pluginManager: PluginManager = pManager,
  config: SetupConfig = {},
): void {
  // 版本兼容处理 start
  const versionArray = version.split('.');
  // 获取版本号第一个数字
  const firstNumber = Number.parseInt(versionArray[0]);

  // modal 相关样式已按类名 scoped 注入到 index.less，不再向 document.head 全局追加
  if (firstNumber <= 3) {
    // v3版本
    Form.config.attribute = Form.config.attribute?.filter(
      (item) => item.label !== '禁用',
    );
  }
  // 版本兼容处理 end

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

  const { uploadFile, uploadImage } = config;
  // 若配置了图片上传地址，则覆盖上传组件的默认接口地址
  if (uploadImage) UploadImage.defaultSchema.props.action = uploadImage;
  // 若配置了文件上传地址，则覆盖上传组件的默认接口地址
  if (uploadFile) UploadFile.defaultSchema.props.action = uploadFile;

  // 更新默认上传地址相关配置
  watchEffect(() => {
    // 当全局配置图片上传地址时，过滤该属性配置，默认使用全局配置
    if (pluginManager.global.uploadImage) {
      UploadImage.config.attribute = UploadImage.config.attribute?.filter(
        (item) => item.field !== 'props.action',
      );
    }
    // 当全局配置文件上传地址时，过滤该属性配置，默认使用全局配置
    if (pluginManager.global.uploadFile) {
      UploadFile.config.attribute = UploadFile.config.attribute?.filter(
        (item) => item.field !== 'props.action',
      );
    }
  });

  componentArray.forEach((item) => {
    const aiMeta = ANTD_COMPONENT_AI_METADATA[item.defaultSchema.type];
    if (aiMeta && !('ai' in item && item.ai)) {
      item.ai = aiMeta;
    }
    pluginManager.component.register(item);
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

  // ui初始化完成。
  pluginManager.designer.setInitialized(true);
}
