import 'virtual:uno.css';
import './index.less';
// builder
export { AigenBuilder } from './components/builder/';
// designer
export { AigenDesigner } from './components/designer/';
export { default as AigenNodeItem } from './components/designer/src/modules/editContainer/nodeItem.vue';
// 兼容旧版组件名

// preview
export { AigenPreviewPage } from './components/preview/';

// 注册全局组件
// const AigenDesignr = {
